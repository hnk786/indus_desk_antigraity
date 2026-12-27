/**
 * Statistical Pair Trading Lab (VectorEdge)
 *
 * Scans same-sector F&O pairs for Pearson return correlation, OLS beta hedge ratio,
 * log-ratio Z-score SD deviations, and mean-reversion backtest strictly on local
 * 2-year ohlcv_warehouse.db. Zero HTTP calls.
 */
import { getOhlcvWarehouseDb } from '../db/ohlcvWarehouseDb.ts';
import { getHmLifecycleDb } from '../db/hilegaLifecycleDb.ts';
import { IST_OFFSET_MS } from '../services/nseMarketClock.ts';

export interface PairCandidateRow {
  symA: string;
  symB: string;
  sector: string;
  correlation: number;
  betaHedge: number;
  zScore: number;
  spreadPct: number;
  signal: 'SHORT_A_LONG_B' | 'LONG_A_SHORT_B' | 'NEUTRAL';
  obsCount: number;
  lastPxA: number;
  lastPxB: number;
}

export interface PairBacktestResult {
  ok: true;
  symA: string;
  symB: string;
  lookback: number;
  entrySd: number;
  exitSd: number;
  stopSd: number;
  correlation: number;
  betaHedge: number;
  currentZScore: number;
  trades: number;
  wins: number;
  winRatePct: number;
  totalRetPct: number;
  maxDrawdownPct: number;
  curve: Array<{ dateIst: string; zScore: number; cumRetPct: number }>;
}

function pearson(x: number[], y: number[]): { corr: number; beta: number } {
  const n = x.length;
  if (n < 10) return { corr: 0, beta: 1 };
  const mx = x.reduce((a, v) => a + v, 0) / n;
  const my = y.reduce((a, v) => a + v, 0) / n;
  let cov = 0;
  let vx = 0;
  let vy = 0;
  for (let i = 0; i < n; i++) {
    const dx = x[i] - mx;
    const dy = y[i] - my;
    cov += dx * dy;
    vx += dx * dx;
    vy += dy * dy;
  }
  const denom = Math.sqrt(vx * vy);
  return {
    corr: denom > 0 ? Number((cov / denom).toFixed(3)) : 0,
    beta: vy > 0 ? Number((cov / vy).toFixed(3)) : 1,
  };
}

function alignCloses(a: Map<string, number>, b: Map<string, number>) {
  const dates: string[] = [];
  const pa: number[] = [];
  const pb: number[] = [];
  for (const d of Array.from(a.keys()).sort()) {
    const vb = b.get(d);
    const va = a.get(d);
    if (va && vb && va > 0 && vb > 0) {
      dates.push(d);
      pa.push(va);
      pb.push(vb);
    }
  }
  return { dates, pa, pb };
}

export function backtestPairFromSeries(params: {
  symA: string;
  symB: string;
  closesA: Map<string, number>;
  closesB: Map<string, number>;
  lookback?: number;
  entrySd?: number;
  exitSd?: number;
  stopSd?: number;
}): PairBacktestResult | null {
  const lookback = Math.max(20, Math.min(180, params.lookback ?? 60));
  const entrySd = Math.max(1.0, params.entrySd ?? 2.0);
  const exitSd = Math.max(0, params.exitSd ?? 0.3);
  const stopSd = Math.max(entrySd + 0.5, params.stopSd ?? 3.5);

  const { dates, pa, pb } = alignCloses(params.closesA, params.closesB);
  if (dates.length < lookback + 10) return null;

  const logSpread = pa.map((x, i) => Math.log(x / pb[i]));
  const retA: number[] = [];
  const retB: number[] = [];
  for (let i = 1; i < pa.length; i++) {
    retA.push((pa[i] - pa[i - 1]) / pa[i - 1]);
    retB.push((pb[i] - pb[i - 1]) / pb[i - 1]);
  }
  const { corr, beta } = pearson(retA.slice(-lookback), retB.slice(-lookback));

  let pos: 0 | 1 | -1 = 0; // +1 = LONG A / SHORT B, -1 = SHORT A / LONG B
  let entryPxA = 0;
  let entryPxB = 0;
  let cum = 0;
  let peak = 0;
  let maxDd = 0;
  let trades = 0;
  let wins = 0;
  let lastZ = 0;
  const curve: PairBacktestResult['curve'] = [];

  for (let i = lookback; i < dates.length; i++) {
    const win = logSpread.slice(i - lookback, i);
    const mean = win.reduce((s, v) => s + v, 0) / win.length;
    const variance = win.reduce((s, v) => s + (v - mean) ** 2, 0) / (win.length - 1);
    const sd = Math.sqrt(variance) || 1e-6;
    const z = (logSpread[i] - mean) / sd;
    lastZ = z;

    if (pos === 0) {
      if (z >= entrySd) {
        pos = -1;
        entryPxA = pa[i];
        entryPxB = pb[i];
      } else if (z <= -entrySd) {
        pos = 1;
        entryPxA = pa[i];
        entryPxB = pb[i];
      }
    } else {
      const exitMean = (pos === -1 && z <= exitSd) || (pos === 1 && z >= -exitSd);
      const hitStop = (pos === -1 && z >= stopSd) || (pos === 1 && z <= -stopSd);
      if (exitMean || hitStop) {
        const ra = ((pa[i] - entryPxA) / entryPxA) * 100;
        const rb = ((pb[i] - entryPxB) / entryPxB) * 100;
        const tradeRet = (pos === 1 ? (ra - rb) / 2 : (rb - ra) / 2) - 0.16; // est. round-trip futures cost
        cum += tradeRet;
        trades++;
        if (tradeRet > 0) wins++;
        pos = 0;
      }
    }

    if (cum > peak) peak = cum;
    const dd = peak - cum;
    if (dd > maxDd) maxDd = dd;
    if (i >= dates.length - 120) {
      curve.push({ dateIst: dates[i], zScore: Number(z.toFixed(2)), cumRetPct: Number(cum.toFixed(2)) });
    }
  }

  return {
    ok: true,
    symA: params.symA,
    symB: params.symB,
    lookback,
    entrySd,
    exitSd,
    stopSd,
    correlation: corr,
    betaHedge: beta,
    currentZScore: Number(lastZ.toFixed(2)),
    trades,
    wins,
    winRatePct: trades > 0 ? Number(((wins / trades) * 100).toFixed(1)) : 0,
    totalRetPct: Number(cum.toFixed(2)),
    maxDrawdownPct: Number(maxDd.toFixed(2)),
    curve,
  };
}

function loadCloseMaps() {
  const closeBySym = new Map<string, Map<string, number>>();
  const sectorBySym = new Map<string, string>();
  try {
    const wh = getOhlcvWarehouseDb();
    for (const r of wh
      .prepare(`SELECT symbol, ts_ms, close FROM ohlcv_bars WHERE interval='1d' AND close>0 AND ts_ms >= ? ORDER BY ts_ms ASC`)
      .all(Date.now() - 320 * 86_400_000) as Array<{ symbol: string; ts_ms: number; close: number }>) {
      const sym = String(r.symbol).toUpperCase();
      if (sym.includes('NIFTY')) continue;
      const d = new Date(Number(r.ts_ms) + IST_OFFSET_MS).toISOString().slice(0, 10);
      let m = closeBySym.get(sym);
      if (!m) {
        m = new Map();
        closeBySym.set(sym, m);
      }
      m.set(d, Number(r.close));
    }
  } catch {
    // empty fallback
  }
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
  return { closeBySym, sectorBySym };
}

export function scanPairOpportunities(params?: { minCorr?: number; minAbsZ?: number; lookback?: number }) {
  const minCorr = params?.minCorr ?? 0.65;
  const minAbsZ = params?.minAbsZ ?? 1.5;
  const lookback = Math.max(20, Math.min(180, params?.lookback ?? 60));
  const { closeBySym, sectorBySym } = loadCloseMaps();

  const bySec = new Map<string, string[]>();
  for (const [sym, sec] of sectorBySym.entries()) {
    if (!closeBySym.has(sym)) continue;
    const arr = bySec.get(sec) ?? [];
    arr.push(sym);
    bySec.set(sec, arr);
  }

  const pairs: PairCandidateRow[] = [];
  for (const [sector, syms] of bySec.entries()) {
    const list = syms.slice(0, 14);
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const symA = list[i];
        const symB = list[j];
        const { pa, pb } = alignCloses(closeBySym.get(symA)!, closeBySym.get(symB)!);
        if (pa.length < lookback + 5) continue;
        const ra: number[] = [];
        const rb: number[] = [];
        for (let k = pa.length - lookback; k < pa.length; k++) {
          ra.push((pa[k] - pa[k - 1]) / pa[k - 1]);
          rb.push((pb[k] - pb[k - 1]) / pb[k - 1]);
        }
        const { corr, beta } = pearson(ra, rb);
        if (corr < minCorr) continue;
        const spreadWin = pa.slice(-lookback).map((x, idx) => Math.log(x / pb[pb.length - lookback + idx]));
        const mean = spreadWin.reduce((a, v) => a + v, 0) / spreadWin.length;
        const variance = spreadWin.reduce((a, v) => a + (v - mean) ** 2, 0) / (spreadWin.length - 1);
        const sd = Math.sqrt(variance) || 1e-6;
        const curSpread = spreadWin[spreadWin.length - 1];
        const z = (curSpread - mean) / sd;
        if (Math.abs(z) < minAbsZ) continue;
        pairs.push({
          symA,
          symB,
          sector,
          correlation: corr,
          betaHedge: beta,
          zScore: Number(z.toFixed(2)),
          spreadPct: Number(((curSpread - mean) * 100).toFixed(2)),
          signal: z >= minAbsZ ? 'SHORT_A_LONG_B' : z <= -minAbsZ ? 'LONG_A_SHORT_B' : 'NEUTRAL',
          obsCount: pa.length,
          lastPxA: Number(pa[pa.length - 1].toFixed(2)),
          lastPxB: Number(pb[pb.length - 1].toFixed(2)),
        });
      }
    }
  }
  pairs.sort((a, b) => Math.abs(b.zScore) - Math.abs(a.zScore));
  return { ok: true as const, scannedSectors: bySec.size, pairs: pairs.slice(0, 60) };
}

export function runPairBacktest(params: {
  symA: string;
  symB: string;
  lookback?: number;
  entrySd?: number;
  exitSd?: number;
  stopSd?: number;
}) {
  const { closeBySym } = loadCloseMaps();
  const a = closeBySym.get(params.symA.toUpperCase());
  const b = closeBySym.get(params.symB.toUpperCase());
  if (!a || !b) return null;
  return backtestPairFromSeries({
    symA: params.symA.toUpperCase(),
    symB: params.symB.toUpperCase(),
    closesA: a,
    closesB: b,
    lookback: params.lookback,
    entrySd: params.entrySd,
    exitSd: params.exitSd,
    stopSd: params.stopSd,
  });
}
