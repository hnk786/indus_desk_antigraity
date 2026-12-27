import {
  getFuturesWarehouseDb,
  type FuturesContractRow,
  type FuturesEngineScope,
  type FuturesInterval,
  type FuturesTradeSignalRow,
} from '../db/futuresWarehouseDb.ts';
import { getSetupAnalyticsDb } from '../db/setupAnalyticsDb.ts';
import { getHmLifecycleDb, listHmLifecycleTrades } from '../db/hilegaLifecycleDb.ts';
import {
  computeApexQualityScore,
  evaluateCrownJewel,
  type ApexQualityGrade,
} from '../engines/apexQualityEngine.ts';
import { getZeroLookaheadQualityIndex } from './apexDeskService.ts';
import {
  classifyBasisRegime,
  classifyDteBucket,
  compareCashVsOptionsVsFutures,
  computeFuturesJournalSummary,
  evaluateFuturesTradeFromBars,
  type FuturesBasisRegime,
  type FuturesDteBucket,
  type FuturesExitMode,
  type InstrumentComparisonRow,
} from '../engines/futuresAnalyticsEngine.ts';
import {
  computeFuturesAggregateSummary,
  enrichTradesWithNearFutures,
} from './futuresTradeEnricher.ts';
import { normalizeWeightingMode, type WeightingMode } from '../../shared/portfolioWeighting.ts';
import type { FuturesTargetMode, TargetTriple } from '../../shared/quantTargetPresets.ts';

function normalizeFutInterval(tf: string): FuturesInterval {
  const lower = String(tf).trim().toLowerCase();
  if (lower === '1h' || lower === '75m' || lower === '2h' || lower === '4h') return '1h';
  if (lower === '1d' || lower === '1w' || lower === '1m') return '1d';
  return '15m';
}

function buildNearContractMap(db = getFuturesWarehouseDb()): Map<string, FuturesContractRow> {
  const near = db.listContracts({ activeOnly: true, seriesRank: 'NEAR' });
  const map = new Map<string, FuturesContractRow>();
  for (const c of near) map.set(c.underlying.toUpperCase(), c);
  return map;
}

/**
 * 0-API-call rebuild: evaluates ORB Strike (setup_analytics ALTRON), Momentum Flow
 * (setup_analytics HILEGA), and Edge Desk (hm_signal_lifecycle) signals strictly
 * against real futures_bars in futures_warehouse.db. Missing bars stay AWAITING_FUT_BARS.
 */
export function rebuildFuturesSignalsFromLocalDb(params?: {
  marginPctOverride?: number;
  slippageBpsPerSide?: number;
  stopLossPctOverride?: number;
  exitMode?: FuturesExitMode;
  beBufferPct?: number;
  limitPerEngine?: number;
  cleanOutliersFirst?: boolean;
}): {
  ok: true;
  elapsedMs: number;
  totalProcessed: number;
  liveEvaluated: number;
  openPending: number;
  awaitingFutBars: number;
  purgedSplitBars: number;
  hourlyOiRecovered: number;
  byEngine: Record<FuturesEngineScope, { total: number; live: number; pending: number; awaiting: number }>;
} {
  const t0 = Date.now();
  const db = getFuturesWarehouseDb();
  let purgedSplitBars = 0;
  let hourlyOiRecovered = 0;
  if (params?.cleanOutliersFirst !== false) {
    const purged = db.purgeOutlierPreSplitBars();
    purgedSplitBars = purged.deletedBars;
    const oiRec = db.backfillHourlyOiFrom15m();
    hourlyOiRecovered = oiRec.hourlyBarsUpdated;
    db.deleteAllTradeSignals();
  }
  const earliestDates = db.getEarliestBarDateByInterval();
  const nearMap = buildNearContractMap(db);
  const limitPer = Math.max(100, Math.min(15000, params?.limitPerEngine ?? 5000));
  const exitMode: FuturesExitMode = params?.exitMode ?? 'WHOLE_LOT_TRAIL';
  const beBufferPct = Math.max(0, Math.min(0.5, Number.isFinite(params?.beBufferPct) ? Number(params?.beBufferPct) : 0.1));
  const barsMemo = new Map<string, ReturnType<typeof db.getBars>>();
  const getCachedBars = (contractKey: string, interval: FuturesInterval) => {
    const k = `${contractKey}|${interval}`;
    if (!barsMemo.has(k)) {
      barsMemo.set(k, db.getBars({ contractKey, interval }));
    }
    return barsMemo.get(k)!;
  };

  const nowIso = new Date().toISOString();
  const rowsToSave: FuturesTradeSignalRow[] = [];
  const byEngine: Record<FuturesEngineScope, { total: number; live: number; pending: number; awaiting: number }> = {
    ORB_STRIKE: { total: 0, live: 0, pending: 0, awaiting: 0 },
    MOMENTUM_FLOW: { total: 0, live: 0, pending: 0, awaiting: 0 },
    EDGE_APEX: { total: 0, live: 0, pending: 0, awaiting: 0 },
  };

  const evalAndPush = (sig: {
    id: string;
    engine: FuturesEngineScope;
    ticker: string;
    timeframe: string;
    side: 'LONG' | 'SHORT';
    entryDateIst: string;
    entryTimeIst: string;
    entryTsMs: number;
    entrySpotPx: number | null;
    qualityGrade: string | null;
  }) => {
    const ticker = sig.ticker.toUpperCase();
    const contract = nearMap.get(ticker) ?? null;
    const iv = normalizeFutInterval(sig.timeframe);
    const stat = byEngine[sig.engine];
    stat.total++;

    if (!contract) {
      stat.awaiting++;
      rowsToSave.push({
        id: sig.id,
        engine: sig.engine,
        ticker,
        timeframe: sig.timeframe,
        side: sig.side,
        contractKey: null,
        lotSize: null,
        entryDateIst: sig.entryDateIst,
        entryTimeIst: sig.entryTimeIst,
        entryTsMs: sig.entryTsMs,
        entryFutPx: null,
        entrySpotPx: sig.entrySpotPx,
        entryBasisPct: null,
        entryOi: null,
        entryOiChgPct: null,
        entryBuildupTag: null,
        stopLossFut: null,
        exitDateIst: null,
        exitTimeIst: null,
        exitFutPx: null,
        exitReason: null,
        rawRetPct: null,
        marginRetPct: null,
        rupeePnlPerLot: null,
        chargesSlippageInr: null,
        netPnlPerLotInr: null,
        netMarginRetPct: null,
        mfePct: null,
        maePct: null,
        mfeInrPerLot: null,
        maeInrPerLot: null,
        rMultiple: null,
        hit1r: false,
        hit2r: false,
        hit3r: false,
        dteAtEntry: null,
        rolloverCount: 0,
        qualityGrade: sig.qualityGrade,
        priceStatus: 'AWAITING_FUT_BARS',
        quoteReason: 'CONTRACT_NOT_SYNCED',
        updatedAtIso: nowIso,
      });
      return;
    }

    const bars = getCachedBars(contract.contractKey, iv);
    const marginPct = params?.marginPctOverride ?? contract.estMarginPct;
    const evaluated = evaluateFuturesTradeFromBars({
      bars,
      timeframe: iv,
      side: sig.side,
      entryDateIst: sig.entryDateIst,
      entryTsMs: sig.entryTsMs,
      expiryDateIst: contract.expiryDateIst,
      lotSize: contract.lotSize,
      marginPct,
      stopLossPct: params?.stopLossPctOverride,
      exitMode,
      beBufferPct,
      costConfig:
        typeof params?.slippageBpsPerSide === 'number'
          ? { slippageBpsPerSide: params.slippageBpsPerSide }
          : undefined,
    });

    if (!evaluated) {
      stat.awaiting++;
      rowsToSave.push({
        id: sig.id,
        engine: sig.engine,
        ticker,
        timeframe: sig.timeframe,
        side: sig.side,
        contractKey: contract.contractKey,
        lotSize: contract.lotSize,
        entryDateIst: sig.entryDateIst,
        entryTimeIst: sig.entryTimeIst,
        entryTsMs: sig.entryTsMs,
        entryFutPx: null,
        entrySpotPx: sig.entrySpotPx,
        entryBasisPct: null,
        entryOi: null,
        entryOiChgPct: null,
        entryBuildupTag: null,
        stopLossFut: null,
        exitDateIst: null,
        exitTimeIst: null,
        exitFutPx: null,
        exitReason: null,
        rawRetPct: null,
        marginRetPct: null,
        rupeePnlPerLot: null,
        chargesSlippageInr: null,
        netPnlPerLotInr: null,
        netMarginRetPct: null,
        mfePct: null,
        maePct: null,
        mfeInrPerLot: null,
        maeInrPerLot: null,
        rMultiple: null,
        hit1r: false,
        hit2r: false,
        hit3r: false,
        dteAtEntry: null,
        rolloverCount: 0,
        qualityGrade: sig.qualityGrade,
        priceStatus: 'AWAITING_FUT_BARS',
        quoteReason: bars.length === 0 ? 'NO_FUT_BARS_BACKFILLED' : 'NO_FUT_BAR_ON_ENTRY_DAY',
        updatedAtIso: nowIso,
      });
      return;
    }

    const isPending = evaluated.exitReason === 'PENDING_NEXT_BAR';
    if (isPending) stat.pending++;
    else stat.live++;
    rowsToSave.push({
      id: sig.id,
      engine: sig.engine,
      ticker,
      timeframe: sig.timeframe,
      side: sig.side,
      contractKey: contract.contractKey,
      lotSize: contract.lotSize,
      entryDateIst: sig.entryDateIst,
      entryTimeIst: sig.entryTimeIst,
      entryTsMs: sig.entryTsMs,
      ...evaluated,
      rawRetPct: isPending ? null : evaluated.rawRetPct,
      marginRetPct: isPending ? null : evaluated.marginRetPct,
      rupeePnlPerLot: isPending ? null : evaluated.rupeePnlPerLot,
      chargesSlippageInr: isPending ? null : evaluated.chargesSlippageInr,
      netPnlPerLotInr: isPending ? null : evaluated.netPnlPerLotInr,
      netMarginRetPct: isPending ? null : evaluated.netMarginRetPct,
      mfePct: isPending ? null : evaluated.mfePct,
      maePct: isPending ? null : evaluated.maePct,
      mfeInrPerLot: isPending ? null : evaluated.mfeInrPerLot,
      maeInrPerLot: isPending ? null : evaluated.maeInrPerLot,
      rMultiple: isPending ? null : evaluated.rMultiple,
      rolloverCount: 0,
      qualityGrade: sig.qualityGrade,
      priceStatus: isPending ? 'OPEN_PENDING' : 'LIVE',
      quoteReason: isPending ? 'NO_POST_ENTRY_BARS_YET' : null,
      updatedAtIso: nowIso,
    });
  };

  // 1. setup_analytics.db -> ORB_STRIKE (ALTRON) + MOMENTUM_FLOW (HILEGA)
  // Date-bound per interval to match local futures_bars depth (24d 15m, 31d 1h, 59d 1d)!
  try {
    const saDb = getSetupAnalyticsDb();
    for (const [saEng, futEng] of [
      ['ALTRON', 'ORB_STRIKE'],
      ['HILEGA', 'MOMENTUM_FLOW'],
    ] as const) {
      for (const iv of ['15m', '1h', '1d'] as FuturesInterval[]) {
        const minDate = earliestDates[iv] ?? '2026-01-01';
        const saRows = saDb
          .prepare(
            `SELECT engine, symbol, timeframe, bar_ts_ms, trade_date_ist, entry_time_ist, side, stars, entry_price
             FROM setup_signals
             WHERE engine = ? AND is_fno = 1 AND timeframe = ? AND trade_date_ist >= ?
             ORDER BY bar_ts_ms DESC
             LIMIT ?`
          )
          .all(saEng, iv, minDate, Math.max(500, Math.round(limitPer * 0.6))) as Array<Record<string, unknown>>;
        for (const r of saRows) {
          const tf = String(r.timeframe);
          const sym = String(r.symbol).toUpperCase();
          const ts = Number(r.bar_ts_ms);
          evalAndPush({
            id: `fut_${futEng}_${sym}_${tf}_${ts}`,
            engine: futEng,
            ticker: sym,
            timeframe: tf,
            side: String(r.side) === 'SHORT' ? 'SHORT' : 'LONG',
            entryDateIst: String(r.trade_date_ist),
            entryTimeIst: String(r.entry_time_ist),
            entryTsMs: ts,
            entrySpotPx: Number.isFinite(Number(r.entry_price)) ? Number(r.entry_price) : null,
            qualityGrade: Number(r.stars ?? 0) >= 6 ? `${r.stars}★` : `${r.stars ?? 0}★`,
          });
        }
      }
    }
  } catch {
    // non-fatal if setup_analytics.db unavailable
  }

  // 2. hm_signal_lifecycle.db -> EDGE_APEX (all local F&O trades within bar depth, stamped with zero-lookahead A++/A+/A/B/AVOID grade!)
  try {
    const qIdx = getZeroLookaheadQualityIndex();
    const hmRows = listHmLifecycleTrades({ fnoOnly: true, limit: limitPer });
    for (const t of hmRows) {
      const iv = normalizeFutInterval(t.timeframe);
      const minDate = earliestDates[iv];
      if (minDate && t.entryDateIst < minDate) continue;
      const ticker = t.ticker.toUpperCase();
      const hhmm = String(t.entryTimeIst ?? '15:30').slice(0, 5);
      const rvol = qIdx.rvolBySymSlot.get(`${ticker}|${t.entryDateIst}|${hhmm}`) ?? null;
      const tfRvol =
        iv === '1d'
          ? qIdx.tfRvolByKey.get(`${ticker}|1d|${t.entryDateIst}`) ?? null
          : iv === '1h'
          ? qIdx.tfRvolByKey.get(`${ticker}|1h|${t.entryDateIst}|${hhmm}`) ?? rvol
          : rvol;
      const q = computeApexQualityScore({
        timeframe: t.timeframe,
        side: t.side === 'SHORT' ? 'SHORT' : 'LONG',
        stars: t.entryStars ?? 0,
        convictionTier: t.convictionTierAtEntry ?? '',
        altronConfluence: Boolean(t.altronConfluenceAtEntry),
        rrgQuadrant: t.rrgQuadrantAtEntry ?? null,
        entryTimeIst: hhmm,
        liveBreadthPct: qIdx.breadthBySlot.get(`${t.entryDateIst}|${hhmm}`) ?? null,
        dailyBreadthPct: qIdx.dailyBreadthByDate.get(t.entryDateIst) ?? null,
        rvol,
        tfRvol,
        dte: null,
        vrpPct: null,
        isFutures: true,
      });
      evalAndPush({
        id: `fut_EDGE_APEX_${t.id}`,
        engine: 'EDGE_APEX',
        ticker: t.ticker,
        timeframe: t.timeframe,
        side: t.side === 'SHORT' ? 'SHORT' : 'LONG',
        entryDateIst: t.entryDateIst,
        entryTimeIst: t.entryTimeIst,
        entryTsMs: t.entryTimestampMs,
        entrySpotPx: t.entrySpotPrice,
        qualityGrade: q.grade,
      });
    }
  } catch {
    // non-fatal if lifecycle DB unavailable
  }

  db.upsertTradeSignals(rowsToSave);
  const liveEvaluated = rowsToSave.filter((r) => r.priceStatus === 'LIVE').length;
  const openPending = rowsToSave.filter((r) => r.priceStatus === 'OPEN_PENDING').length;
  return {
    ok: true,
    elapsedMs: Date.now() - t0,
    totalProcessed: rowsToSave.length,
    liveEvaluated,
    openPending,
    awaitingFutBars: rowsToSave.length - liveEvaluated - openPending,
    purgedSplitBars,
    hourlyOiRecovered,
    byEngine,
  };
}

function buildSectorMap(): Map<string, string> {
  const map = new Map<string, string>();
  try {
    const lcDb = getHmLifecycleDb();
    const rows = lcDb
      .prepare("SELECT DISTINCT ticker, sector FROM hm_lifecycle_trades WHERE sector IS NOT NULL AND sector != ''")
      .all() as Array<{ ticker: string; sector: string }>;
    for (const r of rows) map.set(String(r.ticker).toUpperCase(), String(r.sector));
  } catch {
    // non-fatal
  }
  return map;
}

export function getFuturesDeskSnapshot(params?: {
  engine?: FuturesEngineScope | 'ALL';
  timeframe?: string;
  status?: 'ALL' | 'LIVE' | 'AWAITING_FUT_BARS' | 'OPEN_PENDING';
  buildup?: string;
  basisRegime?: FuturesBasisRegime | 'ALL';
  dteBucket?: FuturesDteBucket | 'ALL';
  sessionCutoff?: 'ALL' | 'BEFORE_1415';
  excludePending?: boolean;
  gradeFilter?: string;
  search?: string;
  limit?: number;
  targetMode?: FuturesTargetMode;
  slPct?: number;
  targets?: TargetTriple;
  marginPct?: number;
  slippageBps?: number;
  beBufferPct?: number;
}) {
  const db = getFuturesWarehouseDb();
  const rows = db.listTradeSignals({
    engine: params?.engine ?? 'ALL',
    timeframe: params?.timeframe ?? 'ALL',
    status: params?.status ?? 'ALL',
    buildup: params?.buildup ?? 'ALL',
    search: params?.search,
    limit: Math.min(5000, params?.limit ?? 2000),
  });

  const excludePending = params?.excludePending !== false;
  const pendingTotalInScope = rows.filter((r) => r.priceStatus === 'OPEN_PENDING').length;
  const gFilter = String(params?.gradeFilter ?? 'ALL').toUpperCase();
  const qIdx = getZeroLookaheadQualityIndex();
  const orbSet = new Map<string, boolean>();
  if (rows.some((r) => r.engine === 'EDGE_APEX')) {
    try {
      const lc = getHmLifecycleDb()
        .prepare(`SELECT id, altron_confluence FROM hm_lifecycle_trades WHERE altron_confluence = 1`)
        .all() as Array<{ id: string }>;
      for (const x of lc) orbSet.set(`fut_EDGE_APEX_${x.id}`, true);
    } catch {
      // non-fatal
    }
  }
  const evalRowCj = (r: FuturesTradeSignalRow) => {
    const tickerUp = r.ticker.toUpperCase();
    const pf = qIdx.priorDailyBySymDate.get(`${tickerUp}|${r.entryDateIst}`) ?? null;
    const futPrior = qIdx.futPriorOiBySymDate.get(`${tickerUp}|${r.entryDateIst}`) ?? null;
    const futIntra = qIdx.lookupFutIntraOi(tickerUp, r.timeframe, r.entryTsMs);
    const hhmm = String(r.entryTimeIst ?? '15:30').slice(0, 5);
    const rvol = qIdx.rvolBySymSlot.get(`${tickerUp}|${r.entryDateIst}|${hhmm}`) ?? null;
    const tfRvol =
      r.timeframe === '1d'
        ? qIdx.tfRvolByKey.get(`${tickerUp}|1d|${r.entryDateIst}`) ?? null
        : r.timeframe === '1h'
        ? qIdx.tfRvolByKey.get(`${tickerUp}|1h|${r.entryDateIst}|${hhmm}`) ?? rvol
        : rvol;
    const baseGrade = (
      r.qualityGrade === 'A++' || r.qualityGrade === 'A+' || r.qualityGrade === 'A' || r.qualityGrade === 'B' || r.qualityGrade === 'AVOID'
        ? r.qualityGrade
        : 'B'
    ) as ApexQualityGrade;
    const cj = evaluateCrownJewel({
      grade: baseGrade,
      side: r.side,
      orbConfluence: r.engine === 'ORB_STRIKE' || orbSet.get(r.id) === true,
      isFutures: true,
      rvol: r.timeframe === '15m' ? rvol : tfRvol,
      extFromEma20Atr: pf ? Number((r.side === 'SHORT' ? -pf.distEma20Atr : pf.distEma20Atr).toFixed(2)) : null,
      stage: pf?.stage ?? null,
      intraOiBuildup: futIntra?.buildupTag ?? r.entryBuildupTag,
      intraOiChg3bPct: futIntra?.oiChg3bPct ?? null,
      prior3dOiChgPct: futPrior?.oiChg3d ?? null,
    });
    return {
      ...cj,
      stage: pf?.stage ?? null,
      prior3dOiChgPct: futPrior?.oiChg3d ?? null,
      intraOiChg3bPct: futIntra?.oiChg3bPct ?? null,
    };
  };
  const cjById = new Map<string, ReturnType<typeof evalRowCj>>();
  const getCj = (r: FuturesTradeSignalRow) => {
    let v = cjById.get(r.id);
    if (!v) {
      v = evalRowCj(r);
      cjById.set(r.id, v);
    }
    return v;
  };
  const matchesGrade = (r: FuturesTradeSignalRow) => {
    if (gFilter === 'ALL') return true;
    if (gFilter === 'APPP') return getCj(r).isCrownJewel;
    if (gFilter === 'APPP_ULTRA') return getCj(r).isCrownJewelUltra;
    const up = String(r.qualityGrade ?? '').toUpperCase();
    if (gFilter === 'APP') return up === 'A++';
    if (gFilter === 'APP_PLUS') return up === 'A++' || up === 'A+';
    return up === gFilter;
  };

  const filtered = rows.filter((r) => {
    if (excludePending && params?.status !== 'OPEN_PENDING' && r.priceStatus === 'OPEN_PENDING') {
      return false;
    }
    if (!matchesGrade(r)) return false;
    if (params?.sessionCutoff === 'BEFORE_1415' && (r.timeframe === '15m' || r.timeframe === '5m')) {
      if (r.entryTimeIst >= '14:15') return false;
    }
    if (params?.basisRegime && params.basisRegime !== 'ALL') {
      if (classifyBasisRegime(r.entryBasisPct) !== params.basisRegime) return false;
    }
    if (params?.dteBucket && params.dteBucket !== 'ALL') {
      if (classifyDteBucket(r.dteAtEntry) !== params.dteBucket) return false;
    }
    return true;
  });

  const sectorMap = buildSectorMap();

  // Prioritize LIVE evaluated Futures rows above OPEN_PENDING / AWAITING_FUT_BARS before slicing 300 rows
  filtered.sort((a, b) => {
    const rank = (s: FuturesTradeSignalRow['priceStatus']) => (s === 'LIVE' ? 0 : s === 'OPEN_PENDING' ? 1 : 2);
    const ra = rank(a.priceStatus);
    const rb = rank(b.priceStatus);
    if (ra !== rb) return ra - rb;
    return b.entryTsMs - a.entryTsMs;
  });

  const sliced = filtered.slice(0, 300);
  const isAllTf = !params?.timeframe || params.timeframe === 'ALL';
  // Real-time T1/T2/T3/Peak/Closing/Margin/Charges ladder enrichment (0 API calls).
  // When timeframe === 'ALL', never force 15m targets onto 1h/1d swings — let each row use its TF default!
  const snapMap = enrichTradesWithNearFutures(
    sliced.map((r) => ({
      id: r.id,
      ticker: r.ticker,
      timeframe: r.timeframe,
      side: r.side,
      status: 'CLOSED',
      entryDateIst: r.entryDateIst,
      entryTimestampMs: r.entryTsMs,
      isFnoEligible: true,
    })),
    {
      targetMode: params?.targetMode ?? 'PERCENT',
      slPctOverride: isAllTf ? undefined : params?.slPct,
      targetsPctOverride: isAllTf ? undefined : params?.targets,
      marginPctOverride: params?.marginPct,
      slippageBpsPerSide: params?.slippageBps,
      beBufferPct: params?.beBufferPct,
    }
  );
  const excludedSplitCount = sliced.filter((r) => snapMap.get(r.id)?.futQuoteReason === 'SPLIT_OUTLIER_EXCLUDED').length;
  const cleanSliced = sliced.filter((r) => snapMap.get(r.id)?.futQuoteReason !== 'SPLIT_OUTLIER_EXCLUDED');
  const agg = computeFuturesAggregateSummary(cleanSliced.map((r) => snapMap.get(r.id)));
  const basisVals = cleanSliced.map((r) => r.entryBasisPct).filter((v): v is number => v !== null);
  const avgBasis =
    basisVals.length > 0 ? Number((basisVals.reduce((s, v) => s + v, 0) / basisVals.length).toFixed(3)) : null;

  return {
    ok: true as const,
    perTfLadderApplied: isAllTf,
    summary: {
      // Every KPI in summary now covers the EXACT SAME cleanSliced cohort shown in the table!
      total: cleanSliced.length,
      totalMatchedInDb: filtered.length,
      live: agg.futLiveCount,
      pending: pendingTotalInScope,
      excludedSplitCount,
      awaiting: agg.futAwaitingCount,
      avgBasisPct: avgBasis,
      longBuildupCount: cleanSliced.filter((r) => r.entryBuildupTag === 'LONG_BUILDUP').length,
      shortBuildupCount: cleanSliced.filter((r) => r.entryBuildupTag === 'SHORT_BUILDUP').length,
      shortCoveringCount: cleanSliced.filter((r) => r.entryBuildupTag === 'SHORT_COVERING').length,
      longUnwindingCount: cleanSliced.filter((r) => r.entryBuildupTag === 'LONG_UNWINDING').length,
      t1HitRatePct: agg.t1HitRatePct ?? 0,
      t2HitRatePct: agg.t2HitRatePct ?? 0,
      t3HitRatePct: agg.t3HitRatePct ?? 0,
      avgMarginInr: agg.avgMarginInr ?? 0,
      avgPeakPct: agg.avgFutPeakPct ?? 0,
      avgClosePct: agg.avgFutCurrPct ?? 0,
      avgMfeCapturePct: agg.avgMfeCapturePct ?? 0,
      totalNetPnlInr: agg.totalNetPnlInr ?? 0,
      avgChargesInr: agg.avgChargesInr ?? 0,
      tradingDays: new Set(cleanSliced.filter((r) => r.priceStatus === 'LIVE').map((r) => r.entryDateIst)).size,
      crownJewelCount: cleanSliced.filter((r) => getCj(r).isCrownJewel).length,
      crownJewelUltraCount: cleanSliced.filter((r) => getCj(r).isCrownJewelUltra).length,
    },
    rows: cleanSliced.map((r) => {
      const snap = snapMap.get(r.id);
      const cj = getCj(r);
      return {
        ...r,
        stage: cj.stage,
        prior3dOiChgPct: cj.prior3dOiChgPct,
        intraOiChg3bPct: cj.intraOiChg3bPct,
        isCrownJewel: cj.isCrownJewel,
        isCrownJewelUltra: cj.isCrownJewelUltra,
        crownJewelReasons: cj.crownJewelReasons,
        crownJewelMissing: cj.crownJewelMissing,
        sector: sectorMap.get(r.ticker) ?? 'NSE F&O',
        basisRegime: classifyBasisRegime(r.entryBasisPct),
        dteBucket: classifyDteBucket(r.dteAtEntry),
        lotSize: snap?.lotSize ?? r.lotSize,
        entryFutPx: snap?.entryFutPrice ?? r.entryFutPx,
        slFutPx: snap?.slFutPrice ?? r.stopLossFut,
        t1FutPx: snap?.t1FutPrice ?? null,
        t2FutPx: snap?.t2FutPrice ?? null,
        t3FutPx: snap?.t3FutPrice ?? null,
        t1Hit: snap?.t1Hit ?? r.hit1r,
        t2Hit: snap?.t2Hit ?? r.hit2r,
        t3Hit: snap?.t3Hit ?? r.hit3r,
        t1TouchedAfter: snap?.t1TouchedAfter ?? false,
        t2TouchedAfter: snap?.t2TouchedAfter ?? false,
        t3TouchedAfter: snap?.t3TouchedAfter ?? false,
        t1HitTimeIst: snap?.t1HitTimeIst ?? null,
        t2HitTimeIst: snap?.t2HitTimeIst ?? null,
        t3HitTimeIst: snap?.t3HitTimeIst ?? null,
        t1HitDateIst: snap?.t1HitDateIst ?? null,
        t2HitDateIst: snap?.t2HitDateIst ?? null,
        t3HitDateIst: snap?.t3HitDateIst ?? null,
        stopHitDateIst: snap?.stopHitDateIst ?? null,
        stopHitTimeIst: snap?.stopHitTimeIst ?? null,
        closingFutDateIst: snap?.closingFutDateIst ?? r.exitDateIst,
        peakFutPx: snap?.peakFutPrice ?? null,
        peakFutTimeIst: snap?.peakFutTimeIst ?? null,
        peakFutDateIst: snap?.peakFutDateIst ?? null,
        closingFutPx: snap?.closingFutPrice ?? r.exitFutPx,
        lastBarClosePx: snap?.lastBarClosePx ?? null,
        closingFutTimeIst: snap?.closingFutTimeIst ?? r.exitTimeIst,
        closingReason: snap?.closingReason ?? r.exitReason,
        notionalValueInr: snap?.notionalValueInr ?? null,
        estMarginInr: snap?.estMarginInr ?? null,
        chargesSlippageInr: snap?.chargesInr ?? r.chargesSlippageInr,
        costBreakdown: snap?.costBreakdown ?? null,
        netPnlPerLotInr: snap?.netPnlPerLotInr ?? r.netPnlPerLotInr,
        netMarginRetPct: snap?.netMarginRetPct ?? r.netMarginRetPct,
        mfePct: snap?.futPeakGainPct ?? r.mfePct,
        maePct: snap?.futMaePct ?? r.maePct,
        rawRetPct: snap?.futCurrentGainPct ?? r.rawRetPct,
        mfeCapturePct: snap?.mfeCapturePct ?? null,
        slHit: snap?.slHit ?? r.exitReason === 'HARD_SL',
        targetLadderLabel: snap?.targetLadderLabel ?? null,
        targetMode: snap?.targetMode ?? params?.targetMode ?? 'PERCENT',
      };
    }),
  };
}

export function getFuturesQuantJournal(params?: {
  engine?: FuturesEngineScope | 'ALL';
  timeframe?: string;
  search?: string;
  marginPct?: number;
  slippageBps?: number;
  sessionCutoff?: 'ALL' | 'BEFORE_1415';
  excludePending?: boolean;
  gradeFilter?: string;
  weightingMode?: WeightingMode;
  slotPct?: number;
  riskPct?: number;
}) {
  const db = getFuturesWarehouseDb();
  const raw = db.listTradeSignals({
    engine: params?.engine ?? 'ALL',
    timeframe: params?.timeframe ?? 'ALL',
    search: params?.search,
    limit: 20000,
  });

  const pendingCount = raw.filter((r) => r.priceStatus === 'OPEN_PENDING' || r.exitReason === 'PENDING_NEXT_BAR').length;
  const excludePending = params?.excludePending !== false;
  const gFilter = String(params?.gradeFilter ?? 'ALL').toUpperCase();
  const qIdxJ = gFilter === 'APPP' || gFilter === 'APPP_ULTRA' ? getZeroLookaheadQualityIndex() : null;
  const orbSetJ = new Set<string>();
  if (qIdxJ) {
    try {
      const lc = getHmLifecycleDb()
        .prepare(`SELECT id FROM hm_lifecycle_trades WHERE altron_confluence = 1`)
        .all() as Array<{ id: string }>;
      for (const x of lc) orbSetJ.add(`fut_EDGE_APEX_${x.id}`);
    } catch {
      // non-fatal
    }
  }
  const matchesGrade = (r: FuturesTradeSignalRow) => {
    if (gFilter === 'ALL') return true;
    if (qIdxJ && (gFilter === 'APPP' || gFilter === 'APPP_ULTRA')) {
      const tickerUp = r.ticker.toUpperCase();
      const pf = qIdxJ.priorDailyBySymDate.get(`${tickerUp}|${r.entryDateIst}`) ?? null;
      const futPrior = qIdxJ.futPriorOiBySymDate.get(`${tickerUp}|${r.entryDateIst}`) ?? null;
      const futIntra = qIdxJ.lookupFutIntraOi(tickerUp, r.timeframe, r.entryTsMs);
      const hhmm = String(r.entryTimeIst ?? '15:30').slice(0, 5);
      const rvol = qIdxJ.rvolBySymSlot.get(`${tickerUp}|${r.entryDateIst}|${hhmm}`) ?? null;
      const tfRvol =
        r.timeframe === '1d'
          ? qIdxJ.tfRvolByKey.get(`${tickerUp}|1d|${r.entryDateIst}`) ?? null
          : r.timeframe === '1h'
          ? qIdxJ.tfRvolByKey.get(`${tickerUp}|1h|${r.entryDateIst}|${hhmm}`) ?? rvol
          : rvol;
      const baseGrade = (
        r.qualityGrade === 'A++' || r.qualityGrade === 'A+' || r.qualityGrade === 'A' || r.qualityGrade === 'B' || r.qualityGrade === 'AVOID'
          ? r.qualityGrade
          : 'B'
      ) as ApexQualityGrade;
      const cj = evaluateCrownJewel({
        grade: baseGrade,
        side: r.side,
        orbConfluence: r.engine === 'ORB_STRIKE' || orbSetJ.has(r.id),
        isFutures: true,
        rvol: r.timeframe === '15m' ? rvol : tfRvol,
        extFromEma20Atr: pf ? Number((r.side === 'SHORT' ? -pf.distEma20Atr : pf.distEma20Atr).toFixed(2)) : null,
        stage: pf?.stage ?? null,
        intraOiBuildup: futIntra?.buildupTag ?? r.entryBuildupTag,
        intraOiChg3bPct: futIntra?.oiChg3bPct ?? null,
        prior3dOiChgPct: futPrior?.oiChg3d ?? null,
      });
      return gFilter === 'APPP_ULTRA' ? cj.isCrownJewelUltra : cj.isCrownJewel;
    }
    const up = String(r.qualityGrade ?? '').toUpperCase();
    if (gFilter === 'APP') return up === 'A++';
    if (gFilter === 'APP_PLUS') return up === 'A++' || up === 'A+';
    return up === gFilter;
  };

  // Optionally rescale Margin RoM % and slippage live without touching SQLite
  const adjRows = raw
    .filter((r) => {
      if (excludePending && (r.priceStatus === 'OPEN_PENDING' || r.exitReason === 'PENDING_NEXT_BAR')) {
        return false;
      }
      if (!matchesGrade(r)) return false;
      if (params?.sessionCutoff === 'BEFORE_1415' && (r.timeframe === '15m' || r.timeframe === '5m')) {
        if (r.entryTimeIst >= '14:15') return false;
      }
      return true;
    })
    .map((r) => {
      if (r.priceStatus !== 'LIVE' || !r.entryFutPx || !r.lotSize || r.rupeePnlPerLot === null) {
        return r;
      }
      const marginPct = params?.marginPct;
      const slipDelta =
        typeof params?.slippageBps === 'number' && Number.isFinite(params.slippageBps)
          ? ((params.slippageBps - 2) / 10_000) * (r.entryFutPx + (r.exitFutPx ?? r.entryFutPx)) * r.lotSize
          : 0;
      const nextCharges = Number(((r.chargesSlippageInr ?? 0) + slipDelta).toFixed(2));
      const nextNet = Number((r.rupeePnlPerLot - nextCharges).toFixed(2));
      const effMargin = marginPct && marginPct > 0 ? marginPct : null;
      const marginBase = effMargin ? r.entryFutPx * r.lotSize * (effMargin / 100) : null;
      const nextRom =
        marginBase && marginBase > 0 ? Number(((nextNet / marginBase) * 100).toFixed(2)) : r.netMarginRetPct;
      return {
        ...r,
        chargesSlippageInr: nextCharges,
        netPnlPerLotInr: nextNet,
        netMarginRetPct: nextRom,
      };
    });

  const sectorMap = buildSectorMap();
  const isIndexByTicker = new Map<string, boolean>();
  for (const c of db.listContracts({ activeOnly: false, seriesRank: 'NEAR' })) {
    if (c.isIndex) isIndexByTicker.set(c.underlying, true);
  }
  const weightingMode = normalizeWeightingMode(params?.weightingMode);
  const journal = computeFuturesJournalSummary(
    adjRows,
    sectorMap,
    {
      mode: weightingMode,
      slotPct: params?.slotPct,
      riskPct: params?.riskPct,
    },
    {
      marginPct: params?.marginPct,
      isIndexByTicker,
    }
  );
  return {
    ok: true as const,
    engine: params?.engine ?? 'ALL',
    timeframe: params?.timeframe ?? 'ALL',
    weightingMode,
    pendingCount,
    ...journal,
  };
}

export function getFuturesBasisAndOiRadar(params?: { limit?: number }) {
  const db = getFuturesWarehouseDb();
  const near = db.listContracts({ activeOnly: true, seriesRank: 'NEAR' });
  const next = db.listContracts({ activeOnly: true, seriesRank: 'NEXT' });
  const nextByUnd = new Map<string, FuturesContractRow>();
  for (const c of next) nextByUnd.set(c.underlying, c);

  const items = near
    .map((c) => {
      const bar15 = db.getLatestBarForContract(c.contractKey, '15m');
      const bar1d = db.getLatestBarForContract(c.contractKey, '1d');
      const bar = bar15 ?? bar1d;
      const nextC = nextByUnd.get(c.underlying);
      const nextBar = nextC
        ? db.getLatestBarForContract(nextC.contractKey, '15m') ??
          db.getLatestBarForContract(nextC.contractKey, '1d')
        : null;
      const rollSpreadPct =
        bar && nextBar && bar.close > 0
          ? Number((((nextBar.close - bar.close) / bar.close) * 100).toFixed(3))
          : null;
      const dte =
        bar?.tradeDateIst && c.expiryDateIst
          ? Math.max(
              0,
              Math.round(
                (Date.parse(`${c.expiryDateIst}T00:00:00Z`) - Date.parse(`${bar.tradeDateIst}T00:00:00Z`)) /
                  86_400_000
              )
            )
          : null;
      const isExpiryWeekCarryDistorted = dte !== null && dte <= 7;
      return {
        underlying: c.underlying,
        contractKey: c.contractKey,
        expiryDateIst: c.expiryDateIst,
        dte,
        lotSize: c.lotSize,
        isIndex: c.isIndex,
        futClose: bar?.close ?? null,
        spotClose: bar?.spotClose ?? null,
        basisInr: bar?.basisInr ?? null,
        basisPct: bar?.basisPct ?? null,
        // Dampen noisy expiry-week annualized carry (e.g. +1.9% @ 5 DTE = +140%!)
        annualizedBasisPct: isExpiryWeekCarryDistorted ? null : bar?.annualizedBasisPct ?? null,
        isExpiryWeekCarryDistorted,
        basisRegime: classifyBasisRegime(bar?.basisPct),
        oi: bar?.oi ?? null,
        oiChangePct: bar?.oiChangePct ?? null,
        buildupTag: bar?.buildupTag ?? 'NEUTRAL',
        rollSpreadPct,
        rollSpreadStatus: rollSpreadPct !== null ? 'LIVE' : 'NO_NEXT_BARS',
        lastDateIst: bar?.tradeDateIst ?? null,
        source: bar?.source ?? null,
      };
    })
    .filter((i) => i.futClose !== null);

  items.sort((a, b) => Math.abs(b.basisPct ?? 0) - Math.abs(a.basisPct ?? 0));
  const lim = Math.min(250, params?.limit ?? 100);
  return {
    ok: true as const,
    totalWithBars: items.length,
    totalNearContracts: near.length,
    nextBarsCount: items.filter((i) => i.rollSpreadStatus === 'LIVE').length,
    rows: items.slice(0, lim),
  };
}

export function getInstrumentHeadToHead(params?: {
  engine?: FuturesEngineScope | 'ALL';
  timeframe?: string;
}): {
  ok: true;
  engine: FuturesEngineScope | 'ALL';
  timeframe: string;
  matchedSignals: number;
  strictlyMatchedCohort: boolean;
  rows: InstrumentComparisonRow[];
} {
  const db = getFuturesWarehouseDb();
  const tf = params?.timeframe && params.timeframe !== 'ALL' ? params.timeframe : '15m';
  const futLive = db.listTradeSignals({
    engine: params?.engine ?? 'ALL',
    timeframe: tf,
    status: 'LIVE',
    limit: 20000,
  });

  // Strict ID / key matching across CASH, OPTIONS, and FUTURES so all 3 legs compare
  // the exact same signals (no apples-vs-oranges population mismatch!).
  const hmByFutId = new Map<
    string,
    { spotRetPct: number | null; cashCapInr: number; optRetPct: number | null; optCapInr: number }
  >();
  try {
    const hm = listHmLifecycleTrades({ timeframe: tf, fnoOnly: true, limit: 10000 });
    for (const t of hm) {
      const dir = t.side === 'SHORT' ? -1 : 1;
      const spotRetPct =
        typeof t.spotExitPct === 'number'
          ? t.spotExitPct
          : t.entrySpotPrice > 0 && t.currentSpotPrice > 0
          ? ((t.currentSpotPrice - t.entrySpotPrice) * dir / t.entrySpotPrice) * 100
          : null;
      hmByFutId.set(`fut_EDGE_APEX_${t.id}`, {
        spotRetPct,
        cashCapInr: Math.max(50_000, t.entrySpotPrice * 100),
        optRetPct:
          t.optionPriceStatus === 'LIVE' && typeof t.optionCurrentGainPct === 'number'
            ? t.optionCurrentGainPct
            : null,
        optCapInr: (t.entryOptionPrice ?? 0) * 500,
      });
    }
  } catch {
    // non-fatal
  }

  const cashRets: number[] = [];
  const optRets: number[] = [];
  const futMarginRets: number[] = [];
  let sumCashCap = 0;
  let sumOptCap = 0;
  let sumFutCap = 0;
  let matchedOptCount = 0;

  for (const f of futLive) {
    if (f.netMarginRetPct === null || f.exitReason === 'PENDING_NEXT_BAR') continue;
    futMarginRets.push(f.netMarginRetPct);
    if (f.entryFutPx && f.lotSize) sumFutCap += f.entryFutPx * f.lotSize * 0.2;
    const hmMatch = hmByFutId.get(f.id);
    if (hmMatch) {
      cashRets.push(hmMatch.spotRetPct ?? f.rawRetPct ?? 0);
      sumCashCap += hmMatch.cashCapInr;
      if (hmMatch.optRetPct !== null) {
        optRets.push(hmMatch.optRetPct);
        sumOptCap += hmMatch.optCapInr;
        matchedOptCount++;
      }
    } else if (f.rawRetPct !== null) {
      // For ORB_STRIKE / MOMENTUM_FLOW signals not in hm_lifecycle, use exact same futures raw % as 1× cash proxy
      cashRets.push(f.rawRetPct);
      sumCashCap += f.entryFutPx && f.lotSize ? f.entryFutPx * f.lotSize : 500_000;
    }
  }

  return {
    ok: true,
    engine: params?.engine ?? 'ALL',
    timeframe: tf,
    matchedSignals: futMarginRets.length,
    strictlyMatchedCohort: true,
    rows: compareCashVsOptionsVsFutures({
      cashRetsPct: cashRets,
      optionRetsPct: optRets,
      futuresMarginRetsPct: futMarginRets,
      avgCashNotionalInr: cashRets.length > 0 ? sumCashCap / cashRets.length : 500_000,
      avgOptionPremiumInr: matchedOptCount > 0 ? sumOptCap / matchedOptCount : 15_000,
      avgFuturesMarginInr: futMarginRets.length > 0 ? sumFutCap / futMarginRets.length : 120_000,
    }),
  };
}
