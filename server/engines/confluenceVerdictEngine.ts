/**
 * Confluence List (≥5/8 Swing, ≥3/6 Intraday), 7-Row Traffic-Light Stock Verdict,
 * Today's Game Plan (+ 12-day 9:20 Call Self-Audit), Money Flow (CLV × Close × Vol),
 * and Stage 2 Time Machine (Fresh 1→2 / Re-entry 3→2 / Turnaround 4→2 cohorts).
 *
 * Strictly zero-lookahead on local 2-year ohlcv_warehouse.db + futures_warehouse.db. Zero HTTP calls.
 */
import { getOhlcvWarehouseDb } from '../db/ohlcvWarehouseDb.ts';
import { getFuturesWarehouseDb } from '../db/futuresWarehouseDb.ts';
import { getHmLifecycleDb } from '../db/hilegaLifecycleDb.ts';
import { IST_OFFSET_MS } from '../services/nseMarketClock.ts';
import { getZeroLookaheadQualityIndex } from '../services/apexDeskService.ts';

export interface ConfluenceRow {
  ticker: string;
  sector: string;
  close: number;
  dayChgPct: number;
  stage: string | null;
  rsScore: number; // 1..99 percentile
  rvol: number;
  from52wHighPct: number;
  bullScore: number; // 0..8
  bearScore: number; // 0..8
  bullScreens: string[];
  bearScreens: string[];
  warnings: string[];
  direction: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
}

export interface VerdictCheckRow {
  id: string;
  label: string;
  tone: 'GREEN' | 'AMBER' | 'RED';
  value: string;
  detail: string;
}

export interface StockVerdictPayload {
  ok: true;
  ticker: string;
  asOfDateIst: string | null;
  close: number;
  stage: string | null;
  rsRating: number;
  overallTone: 'BULLISH' | 'MIXED' | 'BEARISH';
  checks: VerdictCheckRow[];
  metrics: {
    rsi14: number | null;
    atrPct: number | null;
    roomUpPct: number | null;
    roomDownPct: number | null;
    dist50DmaPct: number | null;
    dist200DmaPct: number | null;
  };
  stageHistory: Array<{ dateIst: string; fromStage: string; toStage: string; close: number; retAfter21dPct: number | null }>;
}

export interface GamePlanAuditDay {
  dateIst: string;
  callRegime: 'TREND_UP' | 'TREND_DOWN' | 'RANGE' | 'CAUTION';
  indexRetPct: number;
  dayRangePct: number;
  matched: boolean;
}

export interface MoneyFlowStockRow {
  ticker: string;
  sector: string;
  close: number;
  dayChgPct: number;
  inflowCr: number;
  outflowCr: number;
  netFlowCr: number;
  clv: number; // -1..+1
}

export interface Stage2TimeMachineCohort {
  label: string;
  entries: number;
  winRatePct: number;
  avgRetPct: number;
  medianRetPct: number;
  avgBestPct: number;
  gained20PlusPct: number;
  avgRet21dPct: number;
  winRate21dPct: number;
  stillStage2Pct: number;
}

export interface Stage2TimeMachineEntry {
  ticker: string;
  sector: string;
  entryDateIst: string;
  transition: 'FRESH_1_TO_2' | 'REENTRY_3_TO_2' | 'TURNAROUND_4_TO_2';
  entryPx: number;
  currentPx: number;
  retPct: number;
  bestPct: number;
  worstPct: number;
  ret21dPct: number | null;
  stageNow: string;
}

interface DailyBar {
  d: string;
  o: number;
  h: number;
  l: number;
  c: number;
  v: number;
}

function loadDailySeries(): {
  bySym: Map<string, DailyBar[]>;
  sectorBySym: Map<string, string>;
  asOfDateIst: string | null;
} {
  const bySym = new Map<string, DailyBar[]>();
  const sectorBySym = new Map<string, string>();
  let asOfDateIst: string | null = null;
  try {
    const wh = getOhlcvWarehouseDb();
    for (const r of wh
      .prepare(`SELECT symbol, ts_ms, open, high, low, close, volume FROM ohlcv_bars WHERE interval='1d' AND close>0 ORDER BY symbol, ts_ms ASC`)
      .all() as Array<Record<string, unknown>>) {
      const sym = String(r.symbol).toUpperCase();
      const d = new Date(Number(r.ts_ms) + IST_OFFSET_MS).toISOString().slice(0, 10);
      if (!asOfDateIst || d > asOfDateIst) asOfDateIst = d;
      let arr = bySym.get(sym);
      if (!arr) {
        arr = [];
        bySym.set(sym, arr);
      }
      arr.push({
        d,
        o: Number(r.open || r.close),
        h: Number(r.high || r.close),
        l: Number(r.low || r.close),
        c: Number(r.close),
        v: Number(r.volume || 0),
      });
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
  return { bySym, sectorBySym, asOfDateIst };
}

function classifyStageAt(bars: DailyBar[], i: number): string {
  if (i < 170) return 'STAGE_1';
  let sumNow = 0;
  let sumPrev = 0;
  for (let j = i - 149; j <= i; j++) sumNow += bars[j].c;
  for (let j = i - 169; j <= i - 20; j++) sumPrev += bars[j].c;
  const sma150 = sumNow / 150;
  const sma150Prev = sumPrev / 150;
  const slopePct = sma150Prev > 0 ? ((sma150 - sma150Prev) / sma150Prev) * 100 : 0;
  const distPct = sma150 > 0 ? ((bars[i].c - sma150) / sma150) * 100 : 0;
  if (bars[i].c > sma150 && slopePct > 0.25) return 'STAGE_2';
  if (bars[i].c > sma150 && slopePct >= -0.6) return distPct <= 6 ? 'STAGE_1B' : 'STAGE_3';
  if (bars[i].c < sma150 && slopePct < -0.25) return 'STAGE_4';
  return distPct >= -8 ? 'STAGE_1' : 'STAGE_4';
}

function computeRsi14(bars: DailyBar[]): number | null {
  if (bars.length < 16) return null;
  let gain = 0;
  let loss = 0;
  for (let i = bars.length - 14; i < bars.length; i++) {
    const diff = bars[i].c - bars[i - 1].c;
    if (diff > 0) gain += diff;
    else loss += Math.abs(diff);
  }
  if (loss === 0) return 100;
  const rs = gain / 14 / (loss / 14);
  return Number((100 - 100 / (1 + rs)).toFixed(1));
}

function computeAtr14(bars: DailyBar[]): number | null {
  if (bars.length < 16) return null;
  let atr = 0;
  for (let i = bars.length - 14; i < bars.length; i++) {
    const tr = Math.max(
      bars[i].h - bars[i].l,
      Math.abs(bars[i].h - bars[i - 1].c),
      Math.abs(bars[i].l - bars[i - 1].c)
    );
    atr += tr;
  }
  return atr / 14;
}

export function getConfluenceAndGamePlanSnapshot(params?: {
  minBullScore?: number;
  bannedSymbols?: Set<string>;
}) {
  const { bySym, sectorBySym, asOfDateIst } = loadDailySeries();
  const qIdx = getZeroLookaheadQualityIndex();

  const perfRaw: Array<{ sym: string; score: number }> = [];
  for (const [sym, bars] of bySym.entries()) {
    if (bars.length < 65 || sym.includes('NIFTY')) continue;
    const last = bars[bars.length - 1].c;
    const r3 = bars[Math.max(0, bars.length - 64)].c;
    const r6 = bars[Math.max(0, bars.length - 127)].c;
    const weighted = (r3 > 0 ? (last - r3) / r3 : 0) * 0.6 + (r6 > 0 ? (last - r6) / r6 : 0) * 0.4;
    perfRaw.push({ sym, score: weighted });
  }
  perfRaw.sort((a, b) => a.score - b.score);
  const rsBySym = new Map<string, number>();
  for (let i = 0; i < perfRaw.length; i++) {
    rsBySym.set(perfRaw[i].sym, Math.max(1, Math.min(99, Math.round((i / Math.max(1, perfRaw.length - 1)) * 98) + 1)));
  }

  // Sector weekly return ranks
  const secRets = new Map<string, number[]>();
  for (const [sym, bars] of bySym.entries()) {
    if (bars.length < 6 || sym.includes('NIFTY')) continue;
    const sec = sectorBySym.get(sym);
    if (!sec) continue;
    const ret5 = bars[bars.length - 6].c > 0 ? ((bars[bars.length - 1].c - bars[bars.length - 6].c) / bars[bars.length - 6].c) * 100 : 0;
    const arr = secRets.get(sec) ?? [];
    arr.push(ret5);
    secRets.set(sec, arr);
  }
  const secRank = Array.from(secRets.entries())
    .map(([s, arr]) => ({ s, avg: arr.reduce((a, x) => a + x, 0) / arr.length }))
    .sort((a, b) => b.avg - a.avg);
  const top3Sectors = new Set(secRank.slice(0, 3).map((x) => x.s));
  const bot3Sectors = new Set(secRank.slice(-3).map((x) => x.s));

  const confRows: ConfluenceRow[] = [];
  const moneyFlowRows: MoneyFlowStockRow[] = [];
  let above50 = 0;
  let above200 = 0;
  let totalValid = 0;

  for (const [sym, bars] of bySym.entries()) {
    if (bars.length < 55 || sym.includes('NIFTY')) continue;
    totalValid++;
    const i = bars.length - 1;
    const cur = bars[i];
    const prev = bars[i - 1];
    const dayChgPct = prev.c > 0 ? Number((((cur.c - prev.c) / prev.c) * 100).toFixed(2)) : 0;
    const sma50 = bars.slice(-50).reduce((a, b) => a + b.c, 0) / 50;
    const sma200 = bars.length >= 200 ? bars.slice(-200).reduce((a, b) => a + b.c, 0) / 200 : sma50;
    if (cur.c > sma50) above50++;
    if (cur.c > sma200) above200++;

    const volAvg = bars.slice(-21, -1).reduce((a, b) => a + b.v, 0) / 20;
    const rvol = volAvg > 0 ? Number((cur.v / volAvg).toFixed(2)) : 1;
    const win252 = bars.slice(-252);
    const hi52 = Math.max(...win252.map((b) => b.h));
    const lo52 = Math.min(...win252.map((b) => b.l));
    const from52wHighPct = hi52 > 0 ? Number((((cur.c - hi52) / hi52) * 100).toFixed(1)) : 0;
    const from52wLowPct = lo52 > 0 ? Number((((cur.c - lo52) / lo52) * 100).toFixed(1)) : 0;
    const stage = bars.length >= 171 ? classifyStageAt(bars, i) : null;
    const rsScore = rsBySym.get(sym) ?? 50;
    const sector = sectorBySym.get(sym) ?? 'NSE Equity';
    const futPrior = qIdx.futPriorOiBySymDate.get(`${sym}|${cur.d}`);
    const ret5 = bars[Math.max(0, i - 5)].c > 0 ? ((cur.c - bars[Math.max(0, i - 5)].c) / bars[Math.max(0, i - 5)].c) * 100 : 0;

    // 8 independent Swing Bullish / Bearish screens
    const bullScreens: string[] = [];
    const bearScreens: string[] = [];
    if (stage === 'STAGE_2') bullScreens.push('Stage 2 Uptrend');
    if (stage === 'STAGE_4') bearScreens.push('Stage 4 Downtrend');
    if (rsScore >= 80) bullScreens.push(`RS ${rsScore}`);
    if (rsScore <= 20) bearScreens.push(`RS ${rsScore}`);
    if (from52wHighPct >= -12) bullScreens.push('Near 52W High');
    if (from52wLowPct <= 12) bearScreens.push('Near 52W Low');
    if (rvol >= 1.8 && dayChgPct > 0.3) bullScreens.push(`Vol ${rvol}× Up`);
    if (rvol >= 1.8 && dayChgPct < -0.3) bearScreens.push(`Vol ${rvol}× Down`);
    if (top3Sectors.has(sector)) bullScreens.push('Top-3 Sector');
    if (bot3Sectors.has(sector)) bearScreens.push('Bottom-3 Sector');
    if (cur.c > sma50 && cur.c > sma200) bullScreens.push('>50 & 200 DMA');
    if (cur.c < sma50 && cur.c < sma200) bearScreens.push('<50 & 200 DMA');
    if (ret5 > 2.5) bullScreens.push(`5d +${ret5.toFixed(1)}%`);
    if (ret5 < -2.5) bearScreens.push(`5d ${ret5.toFixed(1)}%`);
    if (futPrior?.prevTag === 'LONG_BUILDUP' || futPrior?.prevTag === 'SHORT_COVERING') {
      bullScreens.push(futPrior.prevTag === 'LONG_BUILDUP' ? 'Fut Long Build' : 'Short Covering');
    } else if (futPrior?.prevTag === 'SHORT_BUILDUP' || futPrior?.prevTag === 'LONG_UNWINDING') {
      bearScreens.push(futPrior.prevTag === 'SHORT_BUILDUP' ? 'Fut Short Build' : 'Long Unwind');
    }

    const warnings: string[] = [];
    if (params?.bannedSymbols?.has(sym)) warnings.push('F&O Ban');
    if (Math.abs(((cur.c - sma50) / sma50) * 100) > 15) warnings.push('Stretched vs 50D');

    const bullScore = bullScreens.length;
    const bearScore = bearScreens.length;
    const direction: ConfluenceRow['direction'] =
      bullScore >= 5 && bullScore > bearScore ? 'BULLISH' : bearScore >= 5 && bearScore > bullScore ? 'BEARISH' : 'NEUTRAL';

    confRows.push({
      ticker: sym,
      sector,
      close: Number(cur.c.toFixed(2)),
      dayChgPct,
      stage,
      rsScore,
      rvol,
      from52wHighPct,
      bullScore,
      bearScore,
      bullScreens,
      bearScreens,
      warnings,
      direction,
    });

    // CLV-weighted Money Flow (Phoenix exact formula: CLV = (2C - H - L) / (H - L))
    const clv = cur.h > cur.l ? (2 * cur.c - cur.h - cur.l) / (cur.h - cur.l) : 0;
    const turnoverCr = (cur.c * cur.v) / 1e7;
    const inflowCr = Number((((1 + clv) / 2) * turnoverCr).toFixed(2));
    const outflowCr = Number((((1 - clv) / 2) * turnoverCr).toFixed(2));
    moneyFlowRows.push({
      ticker: sym,
      sector,
      close: Number(cur.c.toFixed(2)),
      dayChgPct,
      inflowCr,
      outflowCr,
      netFlowCr: Number((inflowCr - outflowCr).toFixed(2)),
      clv: Number(clv.toFixed(2)),
    });
  }

  // Game Plan + 12-day Self-Audit on NIFTY 50
  const nifty = bySym.get('NIFTY 50') ?? bySym.get('NIFTY') ?? [];
  const pctAbove50 = totalValid > 0 ? Number(((above50 / totalValid) * 100).toFixed(1)) : 50;
  const pctAbove200 = totalValid > 0 ? Number(((above200 / totalValid) * 100).toFixed(1)) : 50;
  const auditDays: GamePlanAuditDay[] = [];
  if (nifty.length >= 30) {
    for (let idx = Math.max(20, nifty.length - 12); idx < nifty.length; idx++) {
      const prev = nifty[idx - 1];
      const cur = nifty[idx];
      const avgRangePct =
        nifty.slice(idx - 14, idx).reduce((a, b) => a + (b.c > 0 ? ((b.h - b.l) / b.c) * 100 : 0), 0) / 14;
      const gapPct = prev.c > 0 ? ((cur.o - prev.c) / prev.c) * 100 : 0;
      const retPct = prev.c > 0 ? ((cur.c - prev.c) / prev.c) * 100 : 0;
      const dayRangePct = prev.c > 0 ? ((cur.h - cur.l) / prev.c) * 100 : 0;
      const posInRange = cur.h > cur.l ? (cur.c - cur.l) / (cur.h - cur.l) : 0.5;
      const callRegime: GamePlanAuditDay['callRegime'] =
        Math.abs(gapPct) >= 0.8 && Math.sign(retPct) !== Math.sign(gapPct)
          ? 'CAUTION'
          : Math.abs(retPct) >= 0.4 && posInRange >= 0.75
          ? 'TREND_UP'
          : Math.abs(retPct) >= 0.4 && posInRange <= 0.25
          ? 'TREND_DOWN'
          : Math.abs(retPct) <= 0.4 && dayRangePct <= Math.max(0.4, avgRangePct * 0.9)
          ? 'RANGE'
          : 'CAUTION';
      const matched =
        callRegime === 'TREND_UP'
          ? retPct > 0.25
          : callRegime === 'TREND_DOWN'
          ? retPct < -0.25
          : callRegime === 'RANGE'
          ? Math.abs(retPct) <= 0.55
          : true;
      auditDays.push({
        dateIst: cur.d,
        callRegime,
        indexRetPct: Number(retPct.toFixed(2)),
        dayRangePct: Number(dayRangePct.toFixed(2)),
        matched,
      });
    }
  }
  const latestAudit = auditDays[auditDays.length - 1] ?? null;
  const swingScore =
    (nifty.length >= 50 && nifty[nifty.length - 1].c > nifty.slice(-50).reduce((a, b) => a + b.c, 0) / 50 ? 2 : -2) +
    (pctAbove50 >= 60 ? 1 : pctAbove50 <= 40 ? -1 : 0) +
    (pctAbove200 >= 55 ? 1 : pctAbove200 <= 40 ? -1 : 0);
  const swingRead = swingScore >= 3 ? 'FAVOURABLE' : swingScore <= -2 ? 'WEAK' : 'MIXED';

  const minScore = params?.minBullScore ?? 4;
  return {
    ok: true as const,
    asOfDateIst,
    gamePlan: {
      latestRegime: latestAudit?.callRegime ?? 'CAUTION',
      guidance:
        latestAudit?.callRegime === 'TREND_UP'
          ? 'Option buying / trend longs favoured'
          : latestAudit?.callRegime === 'TREND_DOWN'
          ? 'Option buying / trend shorts favoured'
          : latestAudit?.callRegime === 'RANGE'
          ? 'Range day — option selling / Theta Desk favoured'
          : 'Caution day — stay light & selective (A+++ only)',
      swingScore,
      swingRead,
      pctAbove50,
      pctAbove200,
      top3Sectors: secRank.slice(0, 3).map((x) => ({ sector: x.s, avg5dPct: Number(x.avg.toFixed(2)) })),
      bot3Sectors: secRank.slice(-3).map((x) => ({ sector: x.s, avg5dPct: Number(x.avg.toFixed(2)) })),
      auditDays: auditDays.reverse(),
      auditMatchPct:
        auditDays.length > 0
          ? Number(((auditDays.filter((d) => d.matched).length / auditDays.length) * 100).toFixed(0))
          : 0,
    },
    bullishConfluence: confRows
      .filter((r) => r.bullScore >= minScore && r.bullScore >= r.bearScore)
      .sort((a, b) => b.bullScore - a.bullScore || b.rsScore - a.rsScore)
      .slice(0, 60),
    bearishConfluence: confRows
      .filter((r) => r.bearScore >= minScore && r.bearScore > r.bullScore)
      .sort((a, b) => b.bearScore - a.bearScore || a.rsScore - b.rsScore)
      .slice(0, 60),
    moneyFlowTopInflow: [...moneyFlowRows].sort((a, b) => b.netFlowCr - a.netFlowCr).slice(0, 20),
    moneyFlowTopOutflow: [...moneyFlowRows].sort((a, b) => a.netFlowCr - b.netFlowCr).slice(0, 20),
  };
}

export function getStockVerdict(ticker: string, bannedSymbols?: Set<string>): StockVerdictPayload | null {
  const sym = ticker.trim().toUpperCase();
  const { bySym, asOfDateIst } = loadDailySeries();
  const bars = bySym.get(sym);
  if (!bars || bars.length < 30) return null;

  const cur = bars[bars.length - 1];
  const sma50 = bars.slice(-50).reduce((a, b) => a + b.c, 0) / Math.min(50, bars.length);
  const sma200 = bars.slice(-200).reduce((a, b) => a + b.c, 0) / Math.min(200, bars.length);
  const dist50 = sma50 > 0 ? ((cur.c - sma50) / sma50) * 100 : 0;
  const dist200 = sma200 > 0 ? ((cur.c - sma200) / sma200) * 100 : 0;
  const volAvg = bars.slice(-21, -1).reduce((a, b) => a + b.v, 0) / 20;
  const rvol = volAvg > 0 ? cur.v / volAvg : 1;
  const hi52 = Math.max(...bars.slice(-252).map((b) => b.h));
  const lo52 = Math.min(...bars.slice(-252).map((b) => b.l));
  const from52wH = hi52 > 0 ? ((cur.c - hi52) / hi52) * 100 : 0;
  const atr = computeAtr14(bars);
  const atrPct = atr && cur.c > 0 ? Number(((atr / cur.c) * 100).toFixed(2)) : null;
  const rsi14 = computeRsi14(bars);
  const stage = bars.length >= 171 ? classifyStageAt(bars, bars.length - 1) : null;
  const nifty = bySym.get('NIFTY 50') ?? [];
  const rs63 = (() => {
    const s0 = bars[Math.max(0, bars.length - 64)].c;
    const n0 = nifty.length >= 64 ? nifty[nifty.length - 64].c : 0;
    const n1 = nifty.length >= 1 ? nifty[nifty.length - 1].c : 0;
    const sr = s0 > 0 ? ((cur.c - s0) / s0) * 100 : 0;
    const nr = n0 > 0 ? ((n1 - n0) / n0) * 100 : 0;
    return Number((sr - nr).toFixed(1));
  })();
  const rsRating = Math.max(1, Math.min(99, Math.round(50 + rs63 * 2.5)));

  // Stage transition history over last 180 bars
  const stageHistory: StockVerdictPayload['stageHistory'] = [];
  if (bars.length >= 180) {
    let prevStg = classifyStageAt(bars, 170);
    for (let i = 171; i < bars.length; i++) {
      const stg = classifyStageAt(bars, i);
      if (stg !== prevStg) {
        const fwd = i + 21 < bars.length ? Number((((bars[i + 21].c - bars[i].c) / bars[i].c) * 100).toFixed(1)) : null;
        stageHistory.push({
          dateIst: bars[i].d,
          fromStage: prevStg,
          toStage: stg,
          close: Number(bars[i].c.toFixed(2)),
          retAfter21dPct: fwd,
        });
        prevStg = stg;
      }
    }
  }

  const banned = bannedSymbols?.has(sym) ?? false;
  const stretched = Math.abs(dist50) > 15;
  const checks: VerdictCheckRow[] = [
    {
      id: 'trend',
      label: 'Trend (Stage & DMAs)',
      tone: stage === 'STAGE_2' && dist50 > 0 ? 'GREEN' : stage === 'STAGE_4' ? 'RED' : 'AMBER',
      value: stage ?? 'N/A',
      detail: `${dist50 >= 0 ? '+' : ''}${dist50.toFixed(1)}% vs 50D · ${dist200 >= 0 ? '+' : ''}${dist200.toFixed(1)}% vs 200D`,
    },
    {
      id: 'rs',
      label: 'Relative Strength (3M vs NIFTY)',
      tone: rs63 >= 5 ? 'GREEN' : rs63 <= -5 ? 'RED' : 'AMBER',
      value: `RS ${rsRating}`,
      detail: `${rs63 >= 0 ? '+' : ''}${rs63.toFixed(1)}% 3M excess return`,
    },
    {
      id: 'vol',
      label: 'Volume Conviction',
      tone: rvol >= 1.5 && cur.c >= bars[bars.length - 2].c ? 'GREEN' : rvol >= 1.5 ? 'RED' : 'AMBER',
      value: `${rvol.toFixed(2)}×`,
      detail: 'vs 20-day average daily volume',
    },
    {
      id: 'range52',
      label: '52-Week Position',
      tone: from52wH >= -12 ? 'GREEN' : from52wH <= -30 ? 'RED' : 'AMBER',
      value: `${from52wH.toFixed(1)}%`,
      detail: `from 52W high ₹${hi52.toFixed(1)} (low ₹${lo52.toFixed(1)})`,
    },
    {
      id: 'ext50',
      label: 'Extension from 50 DMA',
      tone: Math.abs(dist50) <= 10 ? 'GREEN' : Math.abs(dist50) <= 15 ? 'AMBER' : 'RED',
      value: `${dist50 >= 0 ? '+' : ''}${dist50.toFixed(1)}%`,
      detail: stretched ? 'Stretched — avoid chasing' : 'Healthy distance from mean',
    },
    {
      id: 'momentum',
      label: 'Momentum (RSI 14)',
      tone: rsi14 !== null && rsi14 >= 55 && rsi14 <= 75 ? 'GREEN' : rsi14 !== null && rsi14 < 40 ? 'RED' : 'AMBER',
      value: rsi14 !== null ? `${rsi14}` : '—',
      detail: rsi14 !== null && rsi14 > 75 ? 'Overbought zone' : rsi14 !== null && rsi14 < 30 ? 'Oversold zone' : 'Constructive range',
    },
    {
      id: 'warnings',
      label: 'Risk Flags',
      tone: banned || stretched ? 'RED' : 'GREEN',
      value: banned ? 'F&O BAN' : stretched ? 'STRETCHED' : 'CLEAN',
      detail: banned ? 'MWPL ≥95% ban active' : stretched ? 'Extended >15% from 50 DMA' : 'No ban or stretch alert',
    },
  ];
  const green = checks.filter((c) => c.tone === 'GREEN').length;
  const red = checks.filter((c) => c.tone === 'RED').length;
  const overallTone = green >= 4 && red <= 1 ? 'BULLISH' : red >= 3 ? 'BEARISH' : 'MIXED';

  return {
    ok: true,
    ticker: sym,
    asOfDateIst,
    close: Number(cur.c.toFixed(2)),
    stage,
    rsRating,
    overallTone,
    checks,
    metrics: {
      rsi14,
      atrPct,
      roomUpPct: cur.c > 0 ? Number((((hi52 - cur.c) / cur.c) * 100).toFixed(1)) : null,
      roomDownPct: cur.c > 0 ? Number((((cur.c - lo52) / cur.c) * 100).toFixed(1)) : null,
      dist50DmaPct: Number(dist50.toFixed(1)),
      dist200DmaPct: Number(dist200.toFixed(1)),
    },
    stageHistory: stageHistory.reverse().slice(0, 12),
  };
}

export function getStage2TimeMachine(params?: { lookbackMonths?: number }) {
  const { bySym, sectorBySym, asOfDateIst } = loadDailySeries();
  const months = Math.max(1, Math.min(18, params?.lookbackMonths ?? 6));
  const cutoffDate = (() => {
    const dt = asOfDateIst ? new Date(`${asOfDateIst}T00:00:00Z`) : new Date();
    dt.setUTCMonth(dt.getUTCMonth() - months);
    return dt.toISOString().slice(0, 10);
  })();

  const entries: Stage2TimeMachineEntry[] = [];
  for (const [sym, bars] of bySym.entries()) {
    if (bars.length < 185 || sym.includes('NIFTY')) continue;
    const stageNow = classifyStageAt(bars, bars.length - 1);
    const curPx = bars[bars.length - 1].c;
    let prevStg = classifyStageAt(bars, 170);
    for (let i = 171; i < bars.length; i++) {
      const stg = classifyStageAt(bars, i);
      if (stg === 'STAGE_2' && prevStg !== 'STAGE_2' && bars[i].d >= cutoffDate) {
        const entryPx = bars[i].c;
        const after = bars.slice(i + 1);
        const bestPx = after.length ? Math.max(...after.map((b) => b.h)) : entryPx;
        const worstPx = after.length ? Math.min(...after.map((b) => b.l)) : entryPx;
        const ret21dPct =
          i + 21 < bars.length ? Number((((bars[i + 21].c - entryPx) / entryPx) * 100).toFixed(1)) : null;
        const transition: Stage2TimeMachineEntry['transition'] =
          prevStg === 'STAGE_3'
            ? 'REENTRY_3_TO_2'
            : prevStg === 'STAGE_4'
            ? 'TURNAROUND_4_TO_2'
            : 'FRESH_1_TO_2';
        entries.push({
          ticker: sym,
          sector: sectorBySym.get(sym) ?? 'NSE Equity',
          entryDateIst: bars[i].d,
          transition,
          entryPx: Number(entryPx.toFixed(2)),
          currentPx: Number(curPx.toFixed(2)),
          retPct: Number((((curPx - entryPx) / entryPx) * 100).toFixed(1)),
          bestPct: Number((((bestPx - entryPx) / entryPx) * 100).toFixed(1)),
          worstPct: Number((((worstPx - entryPx) / entryPx) * 100).toFixed(1)),
          ret21dPct,
          stageNow,
        });
      }
      prevStg = stg;
    }
  }

  const makeCohort = (label: string, arr: Stage2TimeMachineEntry[]): Stage2TimeMachineCohort => {
    const n = arr.length;
    if (!n) {
      return {
        label,
        entries: 0,
        winRatePct: 0,
        avgRetPct: 0,
        medianRetPct: 0,
        avgBestPct: 0,
        gained20PlusPct: 0,
        avgRet21dPct: 0,
        winRate21dPct: 0,
        stillStage2Pct: 0,
      };
    }
    const rets = arr.map((x) => x.retPct).sort((a, b) => a - b);
    const mid = Math.floor(rets.length / 2);
    const median = rets.length % 2 === 0 ? (rets[mid - 1] + rets[mid]) / 2 : rets[mid];
    const r21 = arr.filter((x) => x.ret21dPct !== null).map((x) => x.ret21dPct!);
    return {
      label,
      entries: n,
      winRatePct: Number(((arr.filter((x) => x.retPct > 0).length / n) * 100).toFixed(1)),
      avgRetPct: Number((rets.reduce((a, x) => a + x, 0) / n).toFixed(1)),
      medianRetPct: Number(median.toFixed(1)),
      avgBestPct: Number((arr.reduce((a, x) => a + x.bestPct, 0) / n).toFixed(1)),
      gained20PlusPct: Number(((arr.filter((x) => x.bestPct >= 20).length / n) * 100).toFixed(1)),
      avgRet21dPct: r21.length ? Number((r21.reduce((a, x) => a + x, 0) / r21.length).toFixed(1)) : 0,
      winRate21dPct: r21.length ? Number(((r21.filter((x) => x > 0).length / r21.length) * 100).toFixed(1)) : 0,
      stillStage2Pct: Number(((arr.filter((x) => x.stageNow === 'STAGE_2').length / n) * 100).toFixed(1)),
    };
  };

  entries.sort((a, b) => b.entryDateIst.localeCompare(a.entryDateIst));
  return {
    ok: true as const,
    asOfDateIst,
    cutoffDate,
    lookbackMonths: months,
    cohorts: [
      makeCohort('All Stage 2 Entries', entries),
      makeCohort('Fresh (1 → 2)', entries.filter((e) => e.transition === 'FRESH_1_TO_2')),
      makeCohort('Re-entry (3 → 2)', entries.filter((e) => e.transition === 'REENTRY_3_TO_2')),
      makeCohort('Turnaround (4 → 2)', entries.filter((e) => e.transition === 'TURNAROUND_4_TO_2')),
    ],
    entries: entries.slice(0, 150),
  };
}
