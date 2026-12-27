/**
 * Index Point Contributors ("What-If excl. Top N" & From-Time Scrubber)
 * + Advance/Decline 5D Avg & Divergence Analyzer (VectorEdge)
 *
 * Uses local ohlcv_warehouse.db 15m & 1d bars + indicative Nifty 50 free-float weights.
 * Zero HTTP calls.
 */
import { getOhlcvWarehouseDb } from '../db/ohlcvWarehouseDb.ts';
import { getHmLifecycleDb } from '../db/hilegaLifecycleDb.ts';
import { IST_OFFSET_MS } from '../services/nseMarketClock.ts';

// Approximate NIFTY 50 constituent free-float index weights (normalized cleanly at runtime)
const NIFTY50_WEIGHTS: Record<string, number> = {
  HDFCBANK: 12.1,
  RELIANCE: 8.6,
  ICICIBANK: 8.4,
  INFY: 5.9,
  BHARTIARTL: 4.5,
  ITC: 4.1,
  LT: 3.9,
  TCS: 3.8,
  SBIN: 3.2,
  AXISBANK: 3.0,
  KOTAKBANK: 2.8,
  M_M: 2.6,
  'M&M': 2.6,
  HINDUNILVR: 2.1,
  BAJFINANCE: 2.0,
  NTPC: 1.7,
  SUNPHARMA: 1.7,
  TATAMOTORS: 1.6,
  HCLTECH: 1.6,
  MARUTI: 1.5,
  TITAN: 1.4,
  ULTRACEMCO: 1.3,
  ONGC: 1.2,
  POWERGRID: 1.2,
  ASIANPAINT: 1.1,
  TATASTEEL: 1.0,
  ADANIPORTS: 1.0,
  BAJAJFINSV: 0.95,
  COALINDIA: 0.95,
  JSWSTEEL: 0.9,
  HINDALCO: 0.9,
  WIPRO: 0.85,
  NESTLEIND: 0.85,
  GRASIM: 0.85,
  TECHM: 0.8,
  'BAJAJ-AUTO': 0.8,
  TRENT: 0.8,
  BEL: 0.8,
  CIPLA: 0.75,
  DRREDDY: 0.75,
  EICHERMOT: 0.7,
  APOLLOHOSP: 0.7,
  SBILIFE: 0.7,
  HDFCLIFE: 0.65,
  TATACONSUM: 0.6,
  ADANIENT: 0.6,
  HEROMOTOCO: 0.55,
  INDUSINDBK: 0.55,
  BRITANNIA: 0.55,
  SHRIRAMFIN: 0.55,
};

export interface IndexContributorRow {
  ticker: string;
  sector: string;
  weightPct: number;
  basePx: number;
  curPx: number;
  chgPct: number;
  points: number;
}

export function getIndexContributionAndAdSnapshot(params?: { fromTimeIst?: string }) {
  let latestDateIst: string | null = null;
  let slots: string[] = [];
  let niftyLevel = 24000;
  const sectorBySym = new Map<string, string>();
  const rows: IndexContributorRow[] = [];
  let adSeries: Array<{ dateIst: string; advances: number; declines: number; net: number; niftyRetPct: number }> = [];
  let adAvg5d = 0;
  let positiveDaysPct = 0;
  let divergence: 'BULLISH_DIVERGENCE' | 'BEARISH_DIVERGENCE' | 'NONE' = 'NONE';

  try {
    const lc = getHmLifecycleDb();
    for (const r of lc
      .prepare(`SELECT DISTINCT ticker, sector FROM hm_lifecycle_trades WHERE sector IS NOT NULL AND sector != ''`)
      .all() as Array<{ ticker: string; sector: string }>) {
      sectorBySym.set(String(r.ticker).toUpperCase(), String(r.sector));
    }
  } catch {
    // non-fatal
  }

  try {
    const wh = getOhlcvWarehouseDb();
    // 1) Nifty level + 15m latest day slots
    const nRows = wh
      .prepare(`SELECT ts_ms, close FROM ohlcv_bars WHERE interval='1d' AND symbol='NIFTY 50' AND close>0 ORDER BY ts_ms DESC LIMIT 45`)
      .all() as Array<{ ts_ms: number; close: number }>;
    if (nRows.length > 0) niftyLevel = Number(nRows[0].close);

    const maxTsRow = wh
      .prepare(`SELECT MAX(ts_ms) m FROM ohlcv_bars WHERE interval='15m' AND symbol='RELIANCE'`)
      .get() as { m: number | null };
    if (maxTsRow?.m) {
      latestDateIst = new Date(Number(maxTsRow.m) + IST_OFFSET_MS).toISOString().slice(0, 10);
      const dayStartMs = Date.parse(`${latestDateIst}T00:00:00Z`) - IST_OFFSET_MS;
      const m15 = wh
        .prepare(`SELECT symbol, ts_ms, close FROM ohlcv_bars WHERE interval='15m' AND ts_ms >= ? AND close>0 ORDER BY ts_ms ASC`)
        .all(dayStartMs) as Array<{ symbol: string; ts_ms: number; close: number }>;

      const slotSet = new Set<string>();
      const bySymSlots = new Map<string, Array<{ hhmm: string; c: number }>>();
      for (const r of m15) {
        const sym = String(r.symbol).toUpperCase();
        if (!NIFTY50_WEIGHTS[sym]) continue;
        const hhmm = new Date(Number(r.ts_ms) + IST_OFFSET_MS).toISOString().slice(11, 16);
        slotSet.add(hhmm);
        let arr = bySymSlots.get(sym);
        if (!arr) {
          arr = [];
          bySymSlots.set(sym, arr);
        }
        arr.push({ hhmm, c: Number(r.close) });
      }
      slots = Array.from(slotSet).sort();
      const fromTime = params?.fromTimeIst && slots.includes(params.fromTimeIst) ? params.fromTimeIst : slots[0] ?? '09:15';

      // Prev close from 1d when comparing from 09:15 open
      const prevCloseMap = new Map<string, number>();
      if (fromTime === slots[0]) {
        const dPrev = wh
          .prepare(`SELECT symbol, close FROM ohlcv_bars WHERE interval='1d' AND close>0 AND ts_ms < ? GROUP BY symbol HAVING ts_ms = MAX(ts_ms)`)
          .all(dayStartMs) as Array<{ symbol: string; close: number }>;
        for (const r of dPrev) prevCloseMap.set(String(r.symbol).toUpperCase(), Number(r.close));
      }

      const activeSyms = Array.from(bySymSlots.keys());
      const wSum = activeSyms.reduce((a, s) => a + (NIFTY50_WEIGHTS[s] ?? 0), 0) || 100;
      for (const sym of activeSyms) {
        const arr = bySymSlots.get(sym)!;
        const curPx = arr[arr.length - 1].c;
        const baseBar = arr.find((x) => x.hhmm >= fromTime) ?? arr[0];
        const basePx = (fromTime === slots[0] ? prevCloseMap.get(sym) : undefined) ?? baseBar.c;
        const weightPct = Number((((NIFTY50_WEIGHTS[sym] ?? 0) / wSum) * 100).toFixed(2));
        const chgPct = basePx > 0 ? ((curPx - basePx) / basePx) * 100 : 0;
        const points = Number((niftyLevel * (weightPct / 100) * (chgPct / 100)).toFixed(2));
        rows.push({
          ticker: sym,
          sector: sectorBySym.get(sym) ?? 'NIFTY 50',
          weightPct,
          basePx: Number(basePx.toFixed(2)),
          curPx: Number(curPx.toFixed(2)),
          chgPct: Number(chgPct.toFixed(2)),
          points,
        });
      }
    }

    // 2) Advance/Decline last 30 sessions across warehouse
    const dRows = wh
      .prepare(`SELECT symbol, ts_ms, close FROM ohlcv_bars WHERE interval='1d' AND close>0 AND ts_ms >= ? ORDER BY symbol, ts_ms ASC`)
      .all(Date.now() - 95 * 86_400_000) as Array<{ symbol: string; ts_ms: number; close: number }>;
    const byD = new Map<string, { adv: number; dec: number }>();
    const niftyRetByD = new Map<string, number>();
    let prevSym = '';
    let prevC = 0;
    for (const r of dRows) {
      const sym = String(r.symbol).toUpperCase();
      const d = new Date(Number(r.ts_ms) + IST_OFFSET_MS).toISOString().slice(0, 10);
      const c = Number(r.close);
      if (sym === prevSym && prevC > 0) {
        const ret = ((c - prevC) / prevC) * 100;
        if (sym === 'NIFTY 50') niftyRetByD.set(d, Number(ret.toFixed(2)));
        else {
          const st = byD.get(d) ?? { adv: 0, dec: 0 };
          if (ret > 0.05) st.adv++;
          else if (ret < -0.05) st.dec++;
          byD.set(d, st);
        }
      }
      prevSym = sym;
      prevC = c;
    }
    adSeries = Array.from(byD.entries())
      .sort((a, b) => a[0].localeCompare(b[0]))
      .slice(-30)
      .map(([dateIst, st]) => ({
        dateIst,
        advances: st.adv,
        declines: st.dec,
        net: st.adv - st.dec,
        niftyRetPct: niftyRetByD.get(dateIst) ?? 0,
      }));
    const last5 = adSeries.slice(-5);
    adAvg5d = last5.length ? Math.round(last5.reduce((a, x) => a + x.net, 0) / last5.length) : 0;
    positiveDaysPct = adSeries.length
      ? Number(((adSeries.filter((x) => x.net > 0).length / adSeries.length) * 100).toFixed(0))
      : 0;
    const nifty5d = last5.reduce((a, x) => a + x.niftyRetPct, 0);
    if (nifty5d > 0.5 && adAvg5d < -25) divergence = 'BEARISH_DIVERGENCE';
    else if (nifty5d < -0.5 && adAvg5d > 25) divergence = 'BULLISH_DIVERGENCE';
  } catch {
    // empty fallback
  }

  const pullingUp = Number(rows.filter((r) => r.points > 0).reduce((a, r) => a + r.points, 0).toFixed(2));
  const draggingDown = Number(rows.filter((r) => r.points < 0).reduce((a, r) => a + r.points, 0).toFixed(2));
  const totalPoints = Number((pullingUp + draggingDown).toFixed(2));
  const byAbs = [...rows].sort((a, b) => Math.abs(b.points) - Math.abs(a.points));
  const excl = (n: number) => Number((totalPoints - byAbs.slice(0, n).reduce((a, r) => a + r.points, 0)).toFixed(2));

  const secMap = new Map<string, number>();
  for (const r of rows) secMap.set(r.sector, (secMap.get(r.sector) ?? 0) + r.points);
  const bySector = Array.from(secMap.entries())
    .map(([sector, points]) => ({ sector, points: Number(points.toFixed(2)) }))
    .sort((a, b) => b.points - a.points);

  return {
    ok: true as const,
    latestDateIst,
    fromTimeIst: params?.fromTimeIst && slots.includes(params.fromTimeIst) ? params.fromTimeIst : slots[0] ?? '09:15',
    slots,
    niftyLevel: Number(niftyLevel.toFixed(2)),
    totalPoints,
    pullingUp,
    draggingDown,
    upCount: rows.filter((r) => r.points > 0).length,
    downCount: rows.filter((r) => r.points < 0).length,
    whatIfExclTop1: excl(1),
    whatIfExclTop3: excl(3),
    whatIfExclTop5: excl(5),
    topDraggers: byAbs.slice(0, 5).map((r) => r.ticker),
    bySector,
    rows: [...rows].sort((a, b) => b.points - a.points),
    advanceDecline: {
      adAvg5d,
      positiveDaysPct,
      divergence,
      series: adSeries,
    },
  };
}
