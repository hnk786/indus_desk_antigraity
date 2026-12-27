/**
 * Historical Earnings Result Move Analyzer & Monthly Volatility Seasonality Engine (VectorEdge)
 *
 * Uses local 2-year ohlcv_warehouse.db bars strictly to measure T-5, T0 (gap + close),
 * T+1, and T+5 reaction statistics plus 12-month realized volatility / return seasonality.
 * Zero HTTP calls.
 */
import { getOhlcvWarehouseDb } from '../db/ohlcvWarehouseDb.ts';
import { IST_OFFSET_MS } from '../services/nseMarketClock.ts';

export interface EarningsReactionRow {
  dateIst: string;
  pre5dPct: number;
  gapPct: number;
  day0Pct: number;
  post1dPct: number;
  post5dPct: number;
  absMovePct: number;
}

export interface MonthlySeasonalityRow {
  month: number;
  label: string;
  avgRetPct: number;
  winRatePct: number;
  avgRvPct: number;
  samples: number;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function getResultAndSeasonalityAnalysis(ticker: string, earningsDatesIst: string[]) {
  const sym = ticker.trim().toUpperCase();
  const bars: Array<{ d: string; o: number; h: number; l: number; c: number }> = [];
  try {
    const wh = getOhlcvWarehouseDb();
    for (const r of wh
      .prepare(`SELECT ts_ms, open, high, low, close FROM ohlcv_bars WHERE interval='1d' AND symbol=? AND close>0 ORDER BY ts_ms ASC`)
      .all(sym) as Array<Record<string, unknown>>) {
      bars.push({
        d: new Date(Number(r.ts_ms) + IST_OFFSET_MS).toISOString().slice(0, 10),
        o: Number(r.open || r.close),
        h: Number(r.high || r.close),
        l: Number(r.low || r.close),
        c: Number(r.close),
      });
    }
  } catch {
    // empty fallback
  }

  const reactions: EarningsReactionRow[] = [];
  for (const rawD of earningsDatesIst) {
    const idx = bars.findIndex((b) => b.d >= rawD);
    if (idx < 1 || idx >= bars.length) continue;
    const prev = bars[idx - 1];
    const cur = bars[idx];
    const p5 = bars[Math.max(0, idx - 5)];
    const t1 = bars[Math.min(bars.length - 1, idx + 1)];
    const t5 = bars[Math.min(bars.length - 1, idx + 5)];
    const gapPct = Number((((cur.o - prev.c) / prev.c) * 100).toFixed(2));
    const day0Pct = Number((((cur.c - prev.c) / prev.c) * 100).toFixed(2));
    reactions.push({
      dateIst: cur.d,
      pre5dPct: Number((((prev.c - p5.c) / p5.c) * 100).toFixed(2)),
      gapPct,
      day0Pct,
      post1dPct: Number((((t1.c - cur.c) / cur.c) * 100).toFixed(2)),
      post5dPct: Number((((t5.c - cur.c) / cur.c) * 100).toFixed(2)),
      absMovePct: Number(Math.abs(day0Pct).toFixed(2)),
    });
  }

  // Monthly Price + Realized Vol Seasonality (12 months)
  const monthBuckets = Array.from({ length: 12 }, () => ({ rets: [] as number[], rvs: [] as number[] }));
  const byYm = new Map<string, typeof bars>();
  for (const b of bars) {
    const ym = b.d.slice(0, 7);
    const arr = byYm.get(ym) ?? [];
    arr.push(b);
    byYm.set(ym, arr);
  }
  for (const [ym, arr] of byYm.entries()) {
    if (arr.length < 10) continue;
    const mIdx = Number(ym.slice(5, 7)) - 1;
    const mRet = ((arr[arr.length - 1].c - arr[0].c) / arr[0].c) * 100;
    const lr: number[] = [];
    for (let i = 1; i < arr.length; i++) lr.push(Math.log(arr[i].c / arr[i - 1].c));
    const mean = lr.reduce((a, x) => a + x, 0) / lr.length;
    const v = lr.reduce((a, x) => a + (x - mean) ** 2, 0) / Math.max(1, lr.length - 1);
    const rv = Math.sqrt(v) * Math.sqrt(252) * 100;
    monthBuckets[mIdx].rets.push(mRet);
    monthBuckets[mIdx].rvs.push(rv);
  }
  const seasonality: MonthlySeasonalityRow[] = monthBuckets.map((b, i) => ({
    month: i + 1,
    label: MONTHS[i],
    avgRetPct: b.rets.length ? Number((b.rets.reduce((a, x) => a + x, 0) / b.rets.length).toFixed(2)) : 0,
    winRatePct: b.rets.length ? Number(((b.rets.filter((x) => x > 0).length / b.rets.length) * 100).toFixed(0)) : 0,
    avgRvPct: b.rvs.length ? Number((b.rvs.reduce((a, x) => a + x, 0) / b.rvs.length).toFixed(1)) : 0,
    samples: b.rets.length,
  }));

  const avgAbsMove = reactions.length
    ? Number((reactions.reduce((a, r) => a + r.absMovePct, 0) / reactions.length).toFixed(2))
    : null;
  const maxGap = reactions.length ? Number(Math.max(...reactions.map((r) => Math.abs(r.gapPct))).toFixed(2)) : null;

  return {
    ok: true as const,
    ticker: sym,
    avgAbsMovePct: avgAbsMove,
    maxAbsGapPct: maxGap,
    reactions,
    seasonality,
  };
}
