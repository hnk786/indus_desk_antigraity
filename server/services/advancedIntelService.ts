import type { MarketDataset } from '../../src/types/market.ts';
import { getIstDateStr } from '../db/maintenanceService.ts';
import { runReadOnlyQuery } from '../db/readPool.ts';
import {
  classifyExpectancySlices,
  computeFourLayerConviction,
  evaluateAlphaDrift,
  scoreSmartMoneyConvergence,
  type AlphaDriftRow,
  type ExpectancySliceRow,
  type FourLayerConvictionResult,
  type SmartMoneyRow,
} from '../engines/advancedIntelEngine.ts';
import { getGiftNiftyIntelSnapshot } from './giftNiftyService.ts';

export async function getExpectancyMatrix(params?: {
  engine?: string;
  timeframe?: string;
}): Promise<{
  ok: true;
  asOfIso: string;
  totalSlices: number;
  topEdges: ExpectancySliceRow[];
  avoidEdges: ExpectancySliceRow[];
  slices: ExpectancySliceRow[];
}> {
  const conds = ['is_win IS NOT NULL'];
  const values: Array<string | number | null> = [];
  if (params?.engine && (params.engine === 'ALTRON' || params.engine === 'HILEGA')) {
    conds.push('engine = ?');
    values.push(params.engine);
  }
  if (params?.timeframe && ['15m', '1h', '4h', '1d', '1w'].includes(params.timeframe)) {
    conds.push('timeframe = ?');
    values.push(params.timeframe);
  }

  const rows = await runReadOnlyQuery<Record<string, unknown>>({
    dbKey: 'setup_analytics',
    sql: `
      SELECT
        engine, timeframe, side,
        COALESCE(vgm_grade, 'NA') AS vgm_grade,
        COALESCE(rrg_quadrant, 'NA') AS rrg_quadrant,
        COUNT(*) AS total_count,
        SUM(CASE WHEN is_win IS NOT NULL THEN 1 ELSE 0 END) AS evaluated_count,
        SUM(CASE WHEN is_win = 1 THEN 1 ELSE 0 END) AS wins_count,
        AVG(r_multiple) AS avg_r,
        AVG(mfe_pct) AS avg_mfe,
        AVG(mae_pct) AS avg_mae
      FROM setup_signals
      WHERE ${conds.join(' AND ')}
      GROUP BY engine, timeframe, side, vgm_grade, rrg_quadrant
      HAVING evaluated_count >= 15
      ORDER BY evaluated_count DESC
      LIMIT 120
    `,
    values,
    timeoutMs: 8000,
  });

  const classified = classifyExpectancySlices(
    rows.map((r) => ({
      engine: String(r.engine),
      timeframe: String(r.timeframe),
      side: String(r.side),
      vgmGrade: r.vgm_grade ? String(r.vgm_grade) : null,
      rrgQuadrant: r.rrg_quadrant ? String(r.rrg_quadrant) : null,
      totalCount: Number(r.total_count ?? 0),
      evaluatedCount: Number(r.evaluated_count ?? 0),
      winsCount: Number(r.wins_count ?? 0),
      avgR: r.avg_r === null ? null : Number(r.avg_r),
      avgMfePct: r.avg_mfe === null ? null : Number(r.avg_mfe),
      avgMaePct: r.avg_mae === null ? null : Number(r.avg_mae),
    })),
  );

  return {
    ok: true,
    asOfIso: new Date().toISOString(),
    totalSlices: classified.slices.length,
    ...classified,
  };
}

export async function getAlphaDecayReport(recentDays = 30): Promise<{
  ok: true;
  asOfIso: string;
  cutoffDateIst: string;
  rows: AlphaDriftRow[];
}> {
  const cutoffDateIst = getIstDateStr(Date.now() - Math.max(7, Math.min(180, recentDays)) * 86_400_000);
  const raw = await runReadOnlyQuery<Record<string, unknown>>({
    dbKey: 'setup_analytics',
    sql: `
      SELECT
        engine, timeframe, side,
        COUNT(*) AS base_n,
        SUM(CASE WHEN is_win = 1 THEN 1 ELSE 0 END) AS base_wins,
        AVG(r_multiple) AS base_r,
        SUM(CASE WHEN trade_date_ist >= ? THEN 1 ELSE 0 END) AS rec_n,
        SUM(CASE WHEN trade_date_ist >= ? AND is_win = 1 THEN 1 ELSE 0 END) AS rec_wins,
        AVG(CASE WHEN trade_date_ist >= ? THEN r_multiple ELSE NULL END) AS rec_r
      FROM setup_signals
      WHERE is_win IS NOT NULL
      GROUP BY engine, timeframe, side
      ORDER BY engine ASC, timeframe ASC, side ASC
    `,
    values: [cutoffDateIst, cutoffDateIst, cutoffDateIst],
    timeoutMs: 8000,
  });

  const rows = evaluateAlphaDrift(
    raw.map((r) => {
      const baseN = Number(r.base_n ?? 0);
      const recN = Number(r.rec_n ?? 0);
      return {
        engine: String(r.engine),
        timeframe: String(r.timeframe),
        side: String(r.side),
        baselineCount: baseN,
        baselineWinRatePct: baseN > 0 ? Math.round((Number(r.base_wins ?? 0) / baseN) * 1000) / 10 : 0,
        baselineAvgR: r.base_r === null ? null : Math.round(Number(r.base_r) * 100) / 100,
        recentCount: recN,
        recentWinRatePct: recN > 0 ? Math.round((Number(r.rec_wins ?? 0) / recN) * 1000) / 10 : 0,
        recentAvgR: r.rec_r === null ? null : Math.round(Number(r.rec_r) * 100) / 100,
      };
    }),
  );

  return { ok: true, asOfIso: new Date().toISOString(), cutoffDateIst, rows };
}

export async function getFourLayerTickerConviction(
  tickerRaw: string,
  dataset: MarketDataset | null,
): Promise<FourLayerConvictionResult | null> {
  const ticker = tickerRaw.trim().toUpperCase();
  const stock = dataset?.stocks?.find((s) => s.ticker.toUpperCase() === ticker);
  if (!stock) return null;

  // Layer 1: Technicals
  let techScore = 50;
  if (stock.above50Dma) techScore += 16;
  else techScore -= 12;
  if (stock.above200Dma) techScore += 14;
  else techScore -= 10;
  if (stock.change1mPct > 4) techScore += 10;
  else if (stock.change1mPct < -5) techScore -= 10;
  if (stock.change1dPct > 1) techScore += 6;
  else if (stock.change1dPct < -1.5) techScore -= 6;
  const techNote = `${stock.above50Dma ? '>50DMA' : '<50DMA'} · ${stock.above200Dma ? '>200DMA' : '<200DMA'} · 1M ${stock.change1mPct >= 0 ? '+' : ''}${stock.change1mPct.toFixed(1)}%`;

  // Layer 2: Derivatives (Futures Warehouse)
  let derivScore = 50;
  let derivNote = 'Cash stock / no recent futures bar';
  try {
    const fRows = await runReadOnlyQuery<{ buildup_tag?: string; basis_pct?: number; oi_change_pct?: number; trade_date_ist?: string }>({
      dbKey: 'futures_warehouse',
      sql: `SELECT buildup_tag, basis_pct, oi_change_pct, trade_date_ist
            FROM futures_bars
            WHERE contract_key LIKE ? AND interval = '1d'
            ORDER BY ts_ms DESC LIMIT 1`,
      values: [`${ticker}|%`],
    });
    const f = fRows[0];
    if (f) {
      if (f.buildup_tag === 'LONG_BUILDUP') derivScore = 82;
      else if (f.buildup_tag === 'SHORT_COVERING') derivScore = 66;
      else if (f.buildup_tag === 'SHORT_BUILDUP') derivScore = 24;
      else if (f.buildup_tag === 'LONG_UNWINDING') derivScore = 38;
      derivNote = `${f.buildup_tag ?? 'NEUTRAL'} · Basis ${Number(f.basis_pct ?? 0).toFixed(2)}% (${f.trade_date_ist ?? ''})`;
    }
  } catch {
    // non-fatal
  }

  // Layer 3: Historical Empirical Edge (setup_analytics.db)
  let histScore = 50;
  let histNote = 'Insufficient setup history';
  try {
    const sRows = await runReadOnlyQuery<{ n?: number; wins?: number; avg_r?: number }>({
      dbKey: 'setup_analytics',
      sql: `SELECT COUNT(*) AS n, SUM(CASE WHEN is_win = 1 THEN 1 ELSE 0 END) AS wins, AVG(r_multiple) AS avg_r
            FROM setup_signals WHERE symbol = ? AND is_win IS NOT NULL`,
      values: [ticker],
    });
    const s = sRows[0];
    const n = Number(s?.n ?? 0);
    if (n >= 10) {
      const wr = (Number(s?.wins ?? 0) / n) * 100;
      histScore = Math.round(Math.max(15, Math.min(95, wr * 1.15 + Number(s?.avg_r ?? 0) * 12)));
      histNote = `${n} historical setups · ${wr.toFixed(1)}% win · Avg R ${Number(s?.avg_r ?? 0).toFixed(2)}`;
    }
  } catch {
    // non-fatal
  }

  // Layer 4: Macro / Global / ADR Parity
  let macroScore = 50;
  let macroNote = 'Neutral global context';
  try {
    const gift = await getGiftNiftyIntelSnapshot(() => dataset, false);
    macroScore = Math.round(50 + gift.globalRiskScore * 0.35 + (gift.divergenceLabel === 'RESILIENT' ? 12 : gift.divergenceLabel === 'HEADWIND' ? -12 : 0));
    const adr = gift.adrParity.find((a) => a.indiaTicker === ticker && a.ok);
    if (adr && adr.impliedInrGapPct !== null) {
      macroScore += adr.impliedInrGapPct * 6;
      macroNote = `ADR ${adr.adrSymbol} INR gap ${adr.impliedInrGapPct >= 0 ? '+' : ''}${adr.impliedInrGapPct.toFixed(2)}% · Global ${gift.globalRiskScore}`;
    } else {
      macroNote = `GIFT ${gift.trueGapPts >= 0 ? '+' : ''}${gift.trueGapPts} pts (${gift.divergenceLabel}) · SMIN−INDA ${gift.etfBreadth.sminMinusIndaPct ?? 'n/a'}%`;
    }
  } catch {
    // non-fatal
  }

  return computeFourLayerConviction({
    ticker,
    technicalScore: techScore,
    derivativesScore: derivScore,
    historicalEdgeScore: histScore,
    macroGlobalScore: macroScore,
    notes: {
      technical: techNote,
      derivatives: derivNote,
      historicalEdge: histNote,
      macroGlobal: macroNote,
    },
  });
}

export async function getSmartMoneyConvergenceReport(
  dataset: MarketDataset | null,
  limit = 40,
): Promise<{ ok: true; asOfIso: string; rows: SmartMoneyRow[] }> {
  const stocks = dataset?.stocks ?? [];
  const insiderBuyMap = new Map<string, number>();
  for (const d of dataset?.reg30Disclosures ?? []) {
    if (d.category === 'KMP & Promoter Trades' && d.insiderTrade?.action === 'OPEN MARKET BUY') {
      const t = String(d.ticker || '').toUpperCase();
      if (t) insiderBuyMap.set(t, (insiderBuyMap.get(t) ?? 0) + 1);
    }
  }

  const buildupMap = new Map<string, string>();
  try {
    const fRows = await runReadOnlyQuery<{ contract_key?: string; buildup_tag?: string }>({
      dbKey: 'futures_warehouse',
      sql: `SELECT contract_key, buildup_tag FROM futures_bars
            WHERE interval = '1d'
            GROUP BY contract_key
            HAVING ts_ms = MAX(ts_ms)`,
    });
    for (const r of fRows) {
      const u = String(r.contract_key || '').split('|')[0];
      if (u && r.buildup_tag) buildupMap.set(u, String(r.buildup_tag));
    }
  } catch {
    // non-fatal
  }

  const scored = scoreSmartMoneyConvergence(
    stocks.map((s) => ({
      ticker: s.ticker,
      sector: s.sector || 'Others',
      deliveryPct: Number(s.deliveryPct ?? 0),
      vgmScore: Number(s.vgmScore ?? 50),
      change1mPct: Number(s.change1mPct ?? 0),
      above50Dma: Boolean(s.above50Dma),
      insiderBuyCount: insiderBuyMap.get(s.ticker.toUpperCase()) ?? 0,
      futuresBuildup: buildupMap.get(s.ticker.toUpperCase()) ?? null,
    })),
  );

  return {
    ok: true,
    asOfIso: new Date().toISOString(),
    rows: scored.slice(0, Math.max(5, Math.min(100, limit))),
  };
}
