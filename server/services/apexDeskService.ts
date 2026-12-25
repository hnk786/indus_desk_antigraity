import { getHmLifecycleDb, listHmLifecycleTrades } from '../db/hilegaLifecycleDb.ts';
import { BRAND } from '../../shared/brand.ts';
import {
  getSessionWindowMeta,
  isBeforeCutoff,
  normalizeSessionCutoff,
  type SessionBucket,
  type SessionCutoff,
} from '../../shared/sessionWindow.ts';
import { getSetupAnalyticsDb } from '../db/setupAnalyticsDb.ts';
import { getAltronOptionStatsDb } from '../db/altronOptionStatsDb.ts';
import { getOhlcvWarehouseDb } from '../db/ohlcvWarehouseDb.ts';
import { evaluateHmIntel } from '../engines/hilegaIntelEngine.ts';
import {
  computeApexQualityScore,
  evaluateChronologicalFirstHit,
  type ApexQualityGrade,
} from '../engines/apexQualityEngine.ts';
import {
  computeAttributionMatrices,
  computeDailyRollup,
  computeJournalSummary,
  computeTimeOfDayHeatmap,
  generateJournalInsights,
  replayChronologicalTradeDetail,
  type AttributionRow,
  type EquityPoint,
  type JournalDailyRow,
  type JournalInsightCard,
  type JournalSummaryMetrics,
  type JournalTradeRecord,
  type TimeOfDaySlotRow,
} from '../engines/apexQuantJournalEngine.ts';
import { computeApproxAtmIvPct } from '../engines/ivScannerEngine.ts';
import { getDefaultOptionSlPct, getOptionTargetLadder } from '../engines/initialStopLossEngine.ts';
import { queryAltronHilegaConfluence } from './localAnalyticsQueryService.ts';
import { getIstClockNow, IST_OFFSET_MS } from './nseMarketClock.ts';

export type SlExitSplitPreset = 'EVEN_THIRDS' | 'FRONT_LOADED' | 'TWO_STEP' | 'ALL_AT_T1';

const SL_EXIT_SPLIT_W1: Record<SlExitSplitPreset, number> = {
  EVEN_THIRDS: 33.33,
  FRONT_LOADED: 50,
  TWO_STEP: 50,
  ALL_AT_T1: 100,
};

const SL_EXIT_SPLIT_TRIPLE: Record<SlExitSplitPreset, [number, number, number]> = {
  EVEN_THIRDS: [1 / 3, 1 / 3, 1 / 3],
  FRONT_LOADED: [0.5, 0.3, 0.2],
  TWO_STEP: [0.5, 0.5, 0],
  ALL_AT_T1: [1, 0, 0],
};

export interface MarketRegimeSnapshot {
  dateIst: string | null;
  timeIst: string | null;
  pctGreen: number | null;
  label: 'BULLISH' | 'BEARISH' | 'NEUTRAL' | 'UNKNOWN';
  preferredSide: 'LONG' | 'SHORT' | 'BOTH';
}

interface SlotQualityIndex {
  expiresAtMs: number;
  hv20BySymDate: Map<string, number>;
  breadthBySlot: Map<string, number>; // date|hhmm -> pctAbovePrev
  rvolBySymSlot: Map<string, number>; // sym|date|hhmm -> ratio
  latestRegime: MarketRegimeSnapshot;
}

let cachedQualityIndex: SlotQualityIndex | null = null;

function getZeroLookaheadQualityIndex(): SlotQualityIndex {
  const now = Date.now();
  if (cachedQualityIndex && cachedQualityIndex.expiresAtMs > now) return cachedQualityIndex;

  const hv20BySymDate = new Map<string, number>();
  const breadthBySlot = new Map<string, number>();
  const rvolBySymSlot = new Map<string, number>();
  let latestRegime: MarketRegimeSnapshot = {
    dateIst: null,
    timeIst: null,
    pctGreen: null,
    label: 'UNKNOWN',
    preferredSide: 'BOTH',
  };

  try {
    const whDb = getOhlcvWarehouseDb();
    const d1Rows = whDb
      .prepare(
        `SELECT symbol, ts_ms, close
         FROM ohlcv_bars
         WHERE interval = '1d' AND close > 0
         ORDER BY symbol, ts_ms ASC`
      )
      .all() as Array<Record<string, unknown>>;

    const prevCloseBySymDate = new Map<string, number>();
    const lastCloseBySym = new Map<string, number>();
    const dailyBySym = new Map<string, Array<{ date: string; close: number }>>();
    for (const r of d1Rows) {
      const sym = String(r.symbol ?? '').toUpperCase();
      if (!sym) continue;
      const d = new Date(Number(r.ts_ms) + IST_OFFSET_MS).toISOString().slice(0, 10);
      const c = Number(r.close);
      const prev = lastCloseBySym.get(sym);
      if (prev !== undefined) prevCloseBySymDate.set(`${sym}|${d}`, prev);
      lastCloseBySym.set(sym, c);
      let arr = dailyBySym.get(sym);
      if (!arr) {
        arr = [];
        dailyBySym.set(sym, arr);
      }
      arr.push({ date: d, close: c });
    }

    for (const [sym, arr] of dailyBySym.entries()) {
      for (let i = 21; i < arr.length; i++) {
        let sum = 0;
        const rets: number[] = [];
        for (let j = i - 20; j < i; j++) {
          const r = Math.log(arr[j].close / arr[j - 1].close);
          rets.push(r);
          sum += r;
        }
        const mean = sum / rets.length;
        const variance = rets.reduce((a, x) => a + (x - mean) ** 2, 0) / (rets.length - 1);
        const hv20 = Math.sqrt(variance) * Math.sqrt(252) * 100;
        if (Number.isFinite(hv20) && hv20 > 0) {
          hv20BySymDate.set(`${sym}|${arr[i].date}`, hv20);
        }
      }
    }

    // Last 35 days of 15m bars -> real-time slot breadth & same-slot prior-days RVOL
    const cutoffTs = Date.now() - 35 * 86_400_000;
    const m15Rows = whDb
      .prepare(
        `SELECT symbol, ts_ms, close, volume
         FROM ohlcv_bars
         WHERE interval = '15m' AND close > 0 AND ts_ms >= ?
         ORDER BY ts_ms ASC`
      )
      .all(cutoffTs) as Array<Record<string, unknown>>;

    const slotCounts = new Map<string, { total: number; abovePrev: number }>();
    const volHistory = new Map<string, number[]>();

    for (const r of m15Rows) {
      const sym = String(r.symbol ?? '').toUpperCase();
      if (!sym) continue;
      const iso = new Date(Number(r.ts_ms) + IST_OFFSET_MS).toISOString();
      const d = iso.slice(0, 10);
      const hhmm = iso.slice(11, 16);
      const close = Number(r.close);
      const vol = Number(r.volume ?? 0);
      const pc = prevCloseBySymDate.get(`${sym}|${d}`);
      const slotKey = `${d}|${hhmm}`;
      let st = slotCounts.get(slotKey);
      if (!st) {
        st = { total: 0, abovePrev: 0 };
        slotCounts.set(slotKey, st);
      }
      st.total++;
      if (pc !== undefined && close > pc) st.abovePrev++;

      const vhKey = `${sym}|${hhmm}`;
      const hist = volHistory.get(vhKey);
      if (hist && hist.length >= 3 && vol > 0) {
        const avg = hist.reduce((a, x) => a + x, 0) / hist.length;
        if (avg > 0) {
          rvolBySymSlot.set(`${sym}|${d}|${hhmm}`, Number((vol / avg).toFixed(2)));
        }
      }
      if (vol > 0) {
        if (!hist) volHistory.set(vhKey, [vol]);
        else hist.push(vol);
      }
    }

    let lastValidSlotKey: string | null = null;
    for (const [k, st] of slotCounts.entries()) {
      if (st.total < 40) continue;
      const pct = Number(((st.abovePrev / st.total) * 100).toFixed(1));
      breadthBySlot.set(k, pct);
      if (!lastValidSlotKey || k > lastValidSlotKey) lastValidSlotKey = k;
    }

    if (lastValidSlotKey) {
      const [dateIst, timeIst] = lastValidSlotKey.split('|');
      const pctGreen = breadthBySlot.get(lastValidSlotKey) ?? null;
      const label =
        pctGreen === null
          ? 'UNKNOWN'
          : pctGreen >= 58
          ? 'BULLISH'
          : pctGreen <= 42
          ? 'BEARISH'
          : 'NEUTRAL';
      const preferredSide = label === 'BULLISH' ? 'LONG' : label === 'BEARISH' ? 'SHORT' : 'BOTH';
      latestRegime = { dateIst, timeIst, pctGreen, label, preferredSide };
    }
  } catch {
    // Non-fatal: Apex Desk still renders gracefully without warehouse quality enrichments
  }

  cachedQualityIndex = {
    expiresAtMs: now + 5 * 60_000,
    hv20BySymDate,
    breadthBySlot,
    rvolBySymSlot,
    latestRegime,
  };
  return cachedQualityIndex;
}

export interface SectorBiasItem {
  sector: string;
  total: number;
  longCount: number;
  shortCount: number;
}

export type SizingRecommendation = '1.5x' | '1.0x' | '0.5x' | 'SKIP';

export interface ApexDeskSetup {
  id: string;
  ticker: string;
  sector: string;
  timeframe: string;
  side: 'LONG' | 'SHORT';
  status: string;
  entryDateIst: string;
  entryTimeIst: string;
  entryTimestampMs: number;
  entrySignal: string;
  stars: number;
  convictionTier: string;
  intelScore: number;
  vgmGrade: string | null;
  rrgQuadrant: string | null;
  oiBuildup: string | null;
  altronConfluence: boolean;
  entrySpotPrice: number;
  currentSpotPrice: number;
  entryOptionPrice: number | null;
  currentOptionPrice: number | null;
  optionCurrentGainPct: number | null;
  peakOptionGainPct: number | null;
  optionPriceStatus: string;
  sizingMultiplier: SizingRecommendation;
  sizingReason: string;
  rankScore: number;
  targetLadder: [number, number, number];
  defaultSlPct: number;
  apexGrade: ApexQualityGrade;
  apexScore: number;
  rvol: number | null;
  vrpPct: number | null;
  liveBreadthPct: number | null;
  regimeAligned: boolean | null;
  recommendedSlPct: number;
  passedGates: string[];
  failedGates: string[];
  contractKey?: string | null;
  expiryDateIst?: string | null;
}

export interface HeadToHeadRow {
  timeframe: string;
  altronSignals: number;
  altronWinRatePct: number;
  altronHit1rPct: number;
  altronAvgFwd5bPct: number;
  altronAvgMfePct: number;
  hilegaSignals: number;
  hilegaWinRatePct: number;
  hilegaHit1rPct: number;
  hilegaAvgFwd5bPct: number;
  hilegaAvgMfePct: number;
  winner: 'ALTRON' | 'HILEGA' | 'TIE';
}

export interface ConvictionEdgeRow {
  tier: string;
  trades: number;
  openCount: number;
  liveOptCount: number;
  avgPeakOptGainPct: number;
  t1HitRatePct: number;
  recommendedSize: SizingRecommendation;
}

export function computeSizingRecommendation(params: {
  convictionTier?: string | null;
  stars: number;
  altronConfluence: boolean;
  intelScore: number;
}): { multiplier: SizingRecommendation; reason: string } {
  const tier = String(params.convictionTier ?? '').toUpperCase();
  if (tier === 'CONFLICT') {
    return { multiplier: 'SKIP', reason: 'Counter-trend conflict â€” skip or halve risk.' };
  }
  if (tier === 'DOUBLE_ALIGNED_PLUS' && params.stars >= 6 && params.altronConfluence) {
    return { multiplier: '1.5x', reason: `Edge triple alignment (VGM + RRG + ${BRAND.engines.orb.name} + 6â˜…+).` };
  }
  if (tier === 'DOUBLE_ALIGNED_PLUS' || tier === 'ALIGNED' || (params.altronConfluence && params.stars >= 6)) {
    return { multiplier: '1.0x', reason: 'Full conviction tailwind â€” standard position size.' };
  }
  return { multiplier: '0.5x', reason: 'Split/early setup (Sector Ride or Contrarian) â€” starter size.' };
}

export function getApexDeskSnapshot(params?: {
  timeframe?: string;
  status?: 'OPEN' | 'ALL';
  sizingFilter?: SizingRecommendation | 'ALL';
  limit?: number;
}): {
  ok: true;
  elapsedMs: number;
  summary: {
    totalSetups: number;
    apexCount: number;
    size15x: number;
    size10x: number;
    size05x: number;
    skipCount: number;
    oiCoverageCount: number;
    confluenceTodayCount: number;
    latestEntryDateIst: string | null;
    latestEntryTimeIst: string | null;
    latestUpdatedAtIso: string | null;
    sectorBias: SectorBiasItem[];
    apexPpCount: number;
    latestRegime: MarketRegimeSnapshot;
  };
  setups: ApexDeskSetup[];
  confluenceSamples: ReturnType<typeof queryAltronHilegaConfluence>['rows'];
} {
  const t0 = Date.now();
  const tf = params?.timeframe && params.timeframe !== 'ALL' ? params.timeframe : undefined;
  const status = params?.status === 'ALL' ? undefined : 'OPEN';

  const trades = listHmLifecycleTrades({
    timeframe: tf,
    status,
    fnoOnly: false,
    limit: 5000,
  });

  const allTotal = listHmLifecycleTrades({ limit: 5000 });
  const oiCoverageCount = allTotal.filter((t) => Boolean(t.oiBuildupAtEntry)).length;

  const conf = queryAltronHilegaConfluence({
    timeframe: tf ?? 'ALL',
    limit: 25,
  });

  const qIdx = getZeroLookaheadQualityIndex();

  const mapped: ApexDeskSetup[] = trades.map((t) => {
    const altronConf = Boolean(t.altronConfluenceAtEntry);
    const intelScore = t.intelScoreAtEntry ?? 50;
    const tier = t.convictionTierAtEntry ?? 'SECTOR_RIDE';
    const sizing = computeSizingRecommendation({
      convictionTier: tier,
      stars: t.entryStars,
      altronConfluence: altronConf,
      intelScore,
    });
    const hhmm5 = t.entryTimeIst ? String(t.entryTimeIst).slice(0, 5) : '';
    const liveBreadthPct =
      qIdx.breadthBySlot.get(`${t.entryDateIst}|${hhmm5}`) ??
      (t.timeframe !== '15m' ? qIdx.latestRegime.pctGreen : null);
    const rvol = qIdx.rvolBySymSlot.get(`${t.ticker.toUpperCase()}|${t.entryDateIst}|${hhmm5}`) ?? null;
    const hv20 = qIdx.hv20BySymDate.get(`${t.ticker.toUpperCase()}|${t.entryDateIst}`) ?? null;
    const dte =
      t.expiry && t.entryDateIst
        ? Math.max(1, Math.round((Date.parse(`${t.expiry}T00:00:00Z`) - Date.parse(`${t.entryDateIst}T00:00:00Z`)) / 86_400_000))
        : null;
    const iv =
      t.entryOptionPrice && t.entryOptionPrice > 0 && t.entrySpotPrice > 0 && dte
        ? computeApproxAtmIvPct({ optionPrice: t.entryOptionPrice, spotPrice: t.entrySpotPrice, dte })
        : null;
    const vrpPct = iv !== null && hv20 !== null ? Number((iv - hv20).toFixed(1)) : null;

    const quality = computeApexQualityScore({
      timeframe: t.timeframe,
      side: t.side,
      stars: t.entryStars,
      convictionTier: tier,
      altronConfluence: altronConf,
      rrgQuadrant: t.rrgQuadrantAtEntry ?? null,
      entryTimeIst: t.entryTimeIst,
      liveBreadthPct,
      rvol,
      vrpPct,
    });

    const rankScore =
      (quality.grade === 'A++' ? 50 : quality.grade === 'A+' ? 35 : quality.grade === 'A' ? 20 : quality.grade === 'B' ? 8 : 0) +
      (sizing.multiplier === '1.5x' ? 40 : sizing.multiplier === '1.0x' ? 25 : sizing.multiplier === '0.5x' ? 10 : 0) +
      t.entryStars * 5 +
      (altronConf ? 15 : 0) +
      Math.round(intelScore * 0.25);

    return {
      id: t.id,
      ticker: t.ticker,
      sector: t.sector,
      timeframe: t.timeframe,
      side: t.side,
      status: t.status,
      entryDateIst: t.entryDateIst,
      entryTimeIst: t.entryTimeIst,
      entryTimestampMs: t.entryTimestampMs,
      entrySignal: t.entrySignal,
      stars: t.entryStars,
      convictionTier: tier,
      intelScore,
      vgmGrade: t.vgmGradeAtEntry ?? null,
      rrgQuadrant: t.rrgQuadrantAtEntry ?? null,
      oiBuildup: t.oiBuildupAtEntry ?? null,
      altronConfluence: altronConf,
      entrySpotPrice: t.entrySpotPrice,
      currentSpotPrice: t.currentSpotPrice,
      entryOptionPrice: t.entryOptionPrice,
      currentOptionPrice: t.currentOptionPrice,
      optionCurrentGainPct: t.optionCurrentGainPct ?? null,
      peakOptionGainPct: t.peakOptionGainPct,
      optionPriceStatus: t.optionPriceStatus,
      sizingMultiplier: sizing.multiplier,
      sizingReason: sizing.reason,
      rankScore,
      targetLadder: getOptionTargetLadder(t.timeframe),
      defaultSlPct: getDefaultOptionSlPct(t.timeframe),
      apexGrade: quality.grade,
      apexScore: quality.score,
      rvol,
      vrpPct,
      liveBreadthPct: liveBreadthPct !== null && liveBreadthPct !== undefined ? Number(liveBreadthPct.toFixed(1)) : null,
      regimeAligned: quality.regimeAligned,
      recommendedSlPct: quality.recommendedSlPct,
      passedGates: quality.passedGates,
      failedGates: quality.failedGates,
      contractKey:
        t.optionType && t.strike && t.expiry
          ? `${t.ticker.toUpperCase()}|${String(t.optionType).toUpperCase()}|${Number(t.strike)}|${String(t.expiry).slice(0, 10)}`
          : null,
      expiryDateIst: t.expiry ? String(t.expiry).slice(0, 10) : null,
    };
  });

  mapped.sort((a, b) => b.rankScore - a.rankScore || b.intelScore - a.intelScore);

  const sizingFilter = params?.sizingFilter && params.sizingFilter !== 'ALL' ? params.sizingFilter : null;
  const filtered = sizingFilter
    ? mapped.filter((m) => m.sizingMultiplier === sizingFilter)
    : mapped;

  const limit = Math.max(10, Math.min(1000, params?.limit ?? 300));
  const latestByEntry = [...trades].sort((a, b) => b.entryTimestampMs - a.entryTimestampMs)[0];
  const latestUpdatedAtIso =
    allTotal
      .map((t) => t.updatedAtIso)
      .filter((v): v is string => Boolean(v))
      .sort()
      .pop() ?? null;

  const sectorMap = new Map<string, { total: number; longCount: number; shortCount: number }>();
  for (const m of mapped) {
    if (!m.sector) continue;
    const prev = sectorMap.get(m.sector) ?? { total: 0, longCount: 0, shortCount: 0 };
    prev.total++;
    if (m.side === 'LONG') prev.longCount++;
    else prev.shortCount++;
    sectorMap.set(m.sector, prev);
  }
  const sectorBias: SectorBiasItem[] = Array.from(sectorMap.entries())
    .map(([sector, v]) => ({ sector, ...v }))
    .sort((a, b) => b.total - a.total)
    .slice(0, 6);

  return {
    ok: true,
    elapsedMs: Date.now() - t0,
    summary: {
      totalSetups: mapped.length,
      apexCount: mapped.filter((m) => m.convictionTier === 'DOUBLE_ALIGNED_PLUS').length,
      size15x: mapped.filter((m) => m.sizingMultiplier === '1.5x').length,
      size10x: mapped.filter((m) => m.sizingMultiplier === '1.0x').length,
      size05x: mapped.filter((m) => m.sizingMultiplier === '0.5x').length,
      skipCount: mapped.filter((m) => m.sizingMultiplier === 'SKIP').length,
      oiCoverageCount,
      confluenceTodayCount: conf.rows.length,
      latestEntryDateIst: latestByEntry?.entryDateIst ?? null,
      latestEntryTimeIst: latestByEntry?.entryTimeIst ?? null,
      latestUpdatedAtIso,
      sectorBias,
      apexPpCount: mapped.filter((m) => m.apexGrade === 'A++').length,
      latestRegime: qIdx.latestRegime,
    },
    setups: filtered.slice(0, limit),
    confluenceSamples: conf.rows,
  };
}

export function getHeadToHeadAnalytics(): {
  ok: true;
  elapsedMs: number;
  byTimeframe: HeadToHeadRow[];
  byConviction: ConvictionEdgeRow[];
} {
  const t0 = Date.now();
  const adb = getSetupAnalyticsDb();
  const rows = adb
    .prepare(
      `SELECT engine, timeframe,
              COUNT(*) AS signals,
              SUM(CASE WHEN is_win IS NOT NULL THEN 1 ELSE 0 END) AS evaluated,
              SUM(CASE WHEN is_win = 1 THEN 1 ELSE 0 END) AS wins,
              SUM(hit_1r) AS hit_1r_cnt,
              AVG(fwd_5b_pct) AS avg_fwd5,
              AVG(mfe_pct) AS avg_mfe
       FROM setup_signals
       GROUP BY engine, timeframe`
    )
    .all() as Array<Record<string, unknown>>;

  const tfSet = new Set<string>();
  const map = new Map<string, { signals: number; wr: number; hit1r: number; fwd5: number; mfe: number }>();
  for (const r of rows) {
    const tf = String(r.timeframe);
    tfSet.add(tf);
    const sigs = Number(r.signals ?? 0);
    const ev = Number(r.evaluated ?? 0);
    const wins = Number(r.wins ?? 0);
    const h1r = Number(r.hit_1r_cnt ?? 0);
    map.set(`${String(r.engine)}|${tf}`, {
      signals: sigs,
      wr: ev > 0 ? Number(((wins / ev) * 100).toFixed(1)) : 0,
      hit1r: ev > 0 ? Number(((h1r / ev) * 100).toFixed(1)) : 0,
      fwd5: Number(Number(r.avg_fwd5 ?? 0).toFixed(2)),
      mfe: Number(Number(r.avg_mfe ?? 0).toFixed(2)),
    });
  }

  const order = ['5m', '15m', '1h', '4h', '1d', '1w', '1M'];
  const byTimeframe: HeadToHeadRow[] = Array.from(tfSet)
    .sort((a, b) => (order.indexOf(a) === -1 ? 99 : order.indexOf(a)) - (order.indexOf(b) === -1 ? 99 : order.indexOf(b)))
    .map((tf) => {
      const al = map.get(`ALTRON|${tf}`) ?? { signals: 0, wr: 0, hit1r: 0, fwd5: 0, mfe: 0 };
      const hm = map.get(`HILEGA|${tf}`) ?? { signals: 0, wr: 0, hit1r: 0, fwd5: 0, mfe: 0 };
      const winner: HeadToHeadRow['winner'] =
        Math.abs(al.hit1r - hm.hit1r) < 0.5 ? 'TIE' : al.hit1r > hm.hit1r ? 'ALTRON' : 'HILEGA';
      return {
        timeframe: tf,
        altronSignals: al.signals,
        altronWinRatePct: al.wr,
        altronHit1rPct: al.hit1r,
        altronAvgFwd5bPct: al.fwd5,
        altronAvgMfePct: al.mfe,
        hilegaSignals: hm.signals,
        hilegaWinRatePct: hm.wr,
        hilegaHit1rPct: hm.hit1r,
        hilegaAvgFwd5bPct: hm.fwd5,
        hilegaAvgMfePct: hm.mfe,
        winner,
      };
    });

  // Conviction edge straight from hm_signal_lifecycle.db
  const lc = listHmLifecycleTrades({ limit: 10000 });
  const tierMap = new Map<string, typeof lc>();
  for (const t of lc) {
    const k = t.convictionTierAtEntry || 'UNRATED';
    const arr = tierMap.get(k) ?? [];
    arr.push(t);
    tierMap.set(k, arr);
  }
  const tierOrder = ['DOUBLE_ALIGNED_PLUS', 'ALIGNED', 'SECTOR_RIDE', 'CONTRARIAN_TURN', 'CONFLICT', 'UNRATED'];
  const byConviction: ConvictionEdgeRow[] = Array.from(tierMap.entries())
    .sort((a, b) => (tierOrder.indexOf(a[0]) === -1 ? 99 : tierOrder.indexOf(a[0])) - (tierOrder.indexOf(b[0]) === -1 ? 99 : tierOrder.indexOf(b[0])))
    .map(([tier, list]) => {
      const liveOpt = list.filter((t) => t.optionPriceStatus === 'LIVE' && typeof t.peakOptionGainPct === 'number');
      const avgPeak =
        liveOpt.length > 0
          ? Number((liveOpt.reduce((a, t) => a + (t.peakOptionGainPct ?? 0), 0) / liveOpt.length).toFixed(1))
          : 0;
      const t1Hits = liveOpt.filter((t) => t.t1Hit).length;
      const rec: SizingRecommendation =
        tier === 'DOUBLE_ALIGNED_PLUS'
          ? '1.5x'
          : tier === 'ALIGNED'
            ? '1.0x'
            : tier === 'CONFLICT'
              ? 'SKIP'
              : '0.5x';
      return {
        tier,
        trades: list.length,
        openCount: list.filter((t) => t.status === 'OPEN').length,
        liveOptCount: liveOpt.length,
        avgPeakOptGainPct: avgPeak,
        t1HitRatePct: liveOpt.length > 0 ? Number(((t1Hits / liveOpt.length) * 100).toFixed(1)) : 0,
        recommendedSize: rec,
      };
    });

  return { ok: true, elapsedMs: Date.now() - t0, byTimeframe, byConviction };
}

export function generateApexBrief(mode: 'morning' | 'post'): {
  ok: true;
  mode: 'morning' | 'post';
  dateIst: string;
  title: string;
  headline: string;
  bullets: string[];
  telegramText: string;
} {
  const clock = getIstClockNow();
  // Pull full open book (500) so Top Sectors counts accurately instead of truncating at 10
  const desk = getApexDeskSnapshot({ status: 'OPEN', limit: 500 });
  const h2h = getHeadToHeadAnalytics();
  const topSetups = desk.setups.filter((s) => s.sizingMultiplier !== 'SKIP').slice(0, 5);

  const sectorCounts = new Map<string, number>();
  for (const s of desk.setups) {
    if (s.sizingMultiplier !== 'SKIP' && s.sector) {
      sectorCounts.set(s.sector, (sectorCounts.get(s.sector) ?? 0) + 1);
    }
  }
  const topSectors = Array.from(sectorCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([sec, n]) => `${sec} (${n})`);

  const isMorning = mode === 'morning';
  const title = isMorning
    ? `Pre-Market Gameplan Â· ${clock.dateKey}`
    : `Post-Market Scorecard Â· ${clock.dateKey}`;
  const headline = isMorning
    ? `${desk.summary.apexCount} Edge Setups ready Â· ${desk.summary.size15x} at 1.5Ã— Â· ${desk.summary.skipCount} conflicts filtered out`
    : `${desk.summary.totalSetups} open tracked Â· ${desk.summary.confluenceTodayCount} dual-engine matches Â· ${desk.summary.oiCoverageCount} with OI`;

  const bullets: string[] = [
    topSectors.length > 0
      ? `Top Sectors: ${topSectors.join(', ')}`
      : 'Top Sectors: Run Enrich Intel to refresh sector flow.',
    ...topSetups.map(
      (s) =>
        `${s.sizingMultiplier} | ${s.ticker} (${s.timeframe.toUpperCase()} ${s.side}) â€” ${s.convictionTier.replace(/_/g, ' ')} Â· ${s.stars}â˜…${
          s.peakOptionGainPct != null ? ` Â· Peak ${s.peakOptionGainPct > 0 ? '+' : ''}${s.peakOptionGainPct.toFixed(1)}%` : ''
        }`
    ),
  ];

  if (!isMorning && h2h.byConviction.length > 0) {
    const apex = h2h.byConviction.find((c) => c.tier === 'DOUBLE_ALIGNED_PLUS');
    const conf = h2h.byConviction.find((c) => c.tier === 'CONFLICT');
    if (apex && conf) {
      bullets.push(
        `Edge Spread: ${BRAND.engines.desk.name} avg peak ${apex.avgPeakOptGainPct > 0 ? '+' : ''}${apex.avgPeakOptGainPct}% (${apex.t1HitRatePct}% T1) vs Conflict ${conf.avgPeakOptGainPct > 0 ? '+' : ''}${conf.avgPeakOptGainPct}% (${conf.t1HitRatePct}% T1)`
      );
    }
  }

  const telegramText = [
    `*${BRAND.name} Â· ${title}*`,
    headline,
    '',
    ...bullets.map((b) => `â€¢ ${b}`),
  ].join('\n');

  return { ok: true, mode, dateIst: clock.dateKey, title, headline, bullets, telegramText };
}

/**
 * Stamps live OI buildup snapshots into hm_signal_lifecycle.db and recomputes
 * each trade's 4-pillar Conviction Score (VGM 30 + RRG 30 + OI 25 + Altron 15 = 100).
 */
export function applyOiSnapshotToLifecycle(
  oiMap: Record<string, { buildup?: string; oiChangePct?: number; pcr?: number | null }>
): { ok: true; updated: number } {
  const db = getHmLifecycleDb();
  const trades = listHmLifecycleTrades({ status: 'OPEN', limit: 1000 });
  const stmt = db.prepare(
    `UPDATE hm_lifecycle_trades
     SET oi_buildup_at_entry = ?,
         oi_change_pct_at_entry = ?,
         pcr_at_entry = ?,
         intel_score_at_entry = ?,
         intel_alignment_at_entry = ?,
         conviction_tier = ?
     WHERE id = ?`
  );

  let updated = 0;
  db.exec('BEGIN');
  try {
    for (const t of trades) {
      const info = oiMap[t.ticker.trim().toUpperCase()];
      if (!info?.buildup) continue;
      const intel = evaluateHmIntel({
        side: t.side,
        vgmScore: t.vgmScoreAtEntry,
        vgmGrade: t.vgmGradeAtEntry,
        rrgQuadrant: t.rrgQuadrantAtEntry,
        sector: t.sector,
        oiBuildup: info.buildup,
        oiChangePct: info.oiChangePct,
        pcr: info.pcr,
        altronConfluence: t.altronConfluenceAtEntry ?? null,
      });
      stmt.run(
        intel.oiBuildup,
        typeof info.oiChangePct === 'number' ? info.oiChangePct : null,
        typeof info.pcr === 'number' ? info.pcr : null,
        intel.intelScore,
        intel.alignment,
        intel.convictionTier,
        t.id
      );
      updated++;
    }
    db.exec('COMMIT');
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // ignore
    }
    throw err;
  }

  return { ok: true, updated };
}

export interface SlSweepRow {
  slLabel: string;
  slPct: number | null; // null = no stop loss
  trades: number;
  winRatePct: number;
  avgNetPct: number;
  avgWinPct: number;
  avgLossPct: number;
  expectancyPct: number;
  profitFactor: number;
  worstLossPct: number;
  cappedLossCount: number;
}

/**
 * Pure local SQL SL sweep (0 broker API calls) across both hm_option_stats.db
 * and altron_option_stats.db. Compares hard option SL caps + BE-after-T1 trail
 * against uncapped No SL.
 */
export interface SessionWindowStatRow {
  bucket: SessionBucket;
  label: string;
  trades: number;
  hit10Pct: number;
  hit20Pct: number;
  avgPeakPct: number;
  eodWinRatePct: number;
  avgClosePct: number;
}

export function getSessionWindowAnalytics(engineParam?: 'HILEGA' | 'ALTRON'): {
  ok: true;
  engine: 'HILEGA' | 'ALTRON';
  elapsedMs: number;
  totalTrades: number;
  rows: SessionWindowStatRow[];
} {
  const t0 = Date.now();
  const engine = engineParam === 'HILEGA' ? 'HILEGA' : 'ALTRON';

  let raw: Array<{ t: string | null; maxG: number; closeG: number }> = [];
  if (engine === 'ALTRON') {
    const adb = getAltronOptionStatsDb();
    const sqlite = (adb as unknown as { db?: { prepare: (s: string) => { all: () => Array<Record<string, unknown>> } } }).db;
    if (sqlite) {
      const qRows = sqlite
        .prepare(
          `SELECT second_close_time_ist AS t, max_same_day_gain_pct AS max_g, day_close_gain_pct AS close_g
           FROM daily_option_signals
           WHERE status = 'EVALUATED'
             AND max_same_day_gain_pct IS NOT NULL
             AND day_close_gain_pct IS NOT NULL`
        )
        .all();
      raw = qRows.map((r) => ({
        t: r.t ? String(r.t) : null,
        maxG: Number(r.max_g ?? 0),
        closeG: Number(r.close_g ?? 0),
      }));
    }
  } else {
    const db = getHmLifecycleDb();
    const qRows = db
      .prepare(
        `SELECT entry_time_ist AS t, peak_option_gain_pct AS max_g,
                COALESCE(option_exit_gain_pct, option_current_gain_pct, 0) AS close_g
         FROM hm_lifecycle_trades
         WHERE timeframe = '15m'
           AND option_price_status = 'LIVE'
           AND peak_option_gain_pct IS NOT NULL`
      )
      .all() as Array<Record<string, unknown>>;
    raw = qRows.map((r) => ({
      t: r.t ? String(r.t) : null,
      maxG: Number(r.max_g ?? 0),
      closeG: Number(r.close_g ?? 0),
    }));
  }

  const order: SessionBucket[] = ['MORNING_PRIME', 'MID_MORNING', 'MIDDAY', 'LATE', 'FINAL_HOUR'];
  const labels: Record<SessionBucket, string> = {
    MORNING_PRIME: '09:15â€“10:29 Â· Morning Prime',
    MID_MORNING: '10:30â€“11:59 Â· Mid-Morning',
    MIDDAY: '12:00â€“13:29 Â· Midday Scalp',
    LATE: '13:30â€“14:29 Â· Late Session',
    FINAL_HOUR: '14:30â€“15:30 Â· Final Hour',
    UNKNOWN: 'Unknown Time',
  };

  const buckets = new Map<
    SessionBucket,
    { n: number; t1: number; t2: number; sumMax: number; sumClose: number; eodWin: number }
  >();
  for (const b of order) {
    buckets.set(b, { n: 0, t1: 0, t2: 0, sumMax: 0, sumClose: 0, eodWin: 0 });
  }

  for (const r of raw) {
    const meta = getSessionWindowMeta(r.t);
    if (!buckets.has(meta.bucket)) continue;
    const s = buckets.get(meta.bucket)!;
    s.n++;
    if (r.maxG >= 10) s.t1++;
    if (r.maxG >= 20) s.t2++;
    s.sumMax += r.maxG;
    s.sumClose += r.closeG;
    if (r.closeG > 0) s.eodWin++;
  }

  const rows: SessionWindowStatRow[] = order.map((b) => {
    const s = buckets.get(b)!;
    const n = s.n;
    return {
      bucket: b,
      label: labels[b],
      trades: n,
      hit10Pct: n > 0 ? Number(((s.t1 / n) * 100).toFixed(1)) : 0,
      hit20Pct: n > 0 ? Number(((s.t2 / n) * 100).toFixed(1)) : 0,
      avgPeakPct: n > 0 ? Number((s.sumMax / n).toFixed(2)) : 0,
      eodWinRatePct: n > 0 ? Number(((s.eodWin / n) * 100).toFixed(1)) : 0,
      avgClosePct: n > 0 ? Number((s.sumClose / n).toFixed(2)) : 0,
    };
  });

  return {
    ok: true,
    engine,
    elapsedMs: Date.now() - t0,
    totalTrades: raw.length,
    rows,
  };
}

export function computeSlSweepMetrics(
  records: Array<{ maxGain: number; closeGain: number; timeIst: string | null }>,
  options?: {
    beAfterT1?: boolean;
    includeCosts?: boolean;
    costPct?: number;
    cutoff?: SessionCutoff;
    exitSplit?: SlExitSplitPreset;
  }
): { bestSlLabel: string; filteredCount: number; rows: SlSweepRow[] } {
  const beAfterT1 = options?.beAfterT1 ?? true;
  const includeCosts = options?.includeCosts ?? false;
  const cutoff = normalizeSessionCutoff(options?.cutoff, 'ALL');
  const exitSplit: SlExitSplitPreset =
    options?.exitSplit && options.exitSplit in SL_EXIT_SPLIT_W1 ? options.exitSplit : 'EVEN_THIRDS';
  const w1Frac = SL_EXIT_SPLIT_W1[exitSplit] / 100;
  const costPct = includeCosts
    ? Math.max(0, Math.min(5, Number.isFinite(options?.costPct) ? Number(options?.costPct) : 0.5))
    : 0;

  const filtered = cutoff === 'ALL' ? records : records.filter((r) => isBeforeCutoff(r.timeIst, cutoff));

  const levels: Array<number | null> = [8, 10, 12, 15, 20, 25, 30, null];
  const rows: SlSweepRow[] = levels.map((slPct) => {
    let wins = 0;
    let losses = 0;
    let grossWin = 0;
    let grossLossAbs = 0;
    let sumNet = 0;
    let worst = 0;
    let capped = 0;

    for (const r of filtered) {
      let net = r.closeGain;
      const hitT1 = r.maxGain >= 10;
      if (beAfterT1 && hitT1 && net < 0) {
        // Bank w1 slice at +10% T1, rest stopped at breakeven (0%)
        net = Number((10 * w1Frac).toFixed(2));
      } else if (slPct !== null && net < -slPct) {
        net = -slPct;
        capped++;
      }

      if (includeCosts && costPct > 0) {
        net -= costPct;
      }

      if (net > 0) {
        wins++;
        grossWin += net;
      } else if (net < 0) {
        losses++;
        grossLossAbs += Math.abs(net);
      }
      sumNet += net;
      if (net < worst) worst = net;
    }

    const n = filtered.length;
    const avgWinPct = wins > 0 ? grossWin / wins : 0;
    const avgLossPct = losses > 0 ? grossLossAbs / losses : 0;
    const winFrac = n > 0 ? wins / n : 0;
    const lossFrac = n > 0 ? losses / n : 0;
    const expectancyPct = winFrac * avgWinPct - lossFrac * avgLossPct;
    const pf = grossLossAbs > 0 ? grossWin / grossLossAbs : grossWin > 0 ? 99.9 : 0;
    return {
      slLabel: slPct === null ? 'No SL' : `-${slPct}%`,
      slPct,
      trades: n,
      winRatePct: n > 0 ? Number((winFrac * 100).toFixed(1)) : 0,
      avgNetPct: n > 0 ? Number((sumNet / n).toFixed(2)) : 0,
      avgWinPct: Number(avgWinPct.toFixed(2)),
      avgLossPct: Number((-avgLossPct).toFixed(2)),
      expectancyPct: Number(expectancyPct.toFixed(2)),
      profitFactor: Number(pf.toFixed(2)),
      worstLossPct: Number(worst.toFixed(2)),
      cappedLossCount: capped,
    };
  });

  const best = [...rows].sort((a, b) => b.profitFactor - a.profitFactor)[0];
  return { bestSlLabel: best?.slLabel ?? 'No SL', filteredCount: filtered.length, rows };
}

export function runOptionSlSweep(params?: {
  engine?: 'HILEGA' | 'ALTRON';
  beAfterT1?: boolean;
  includeCosts?: boolean;
  costPct?: number;
  cutoff?: SessionCutoff;
  exitSplit?: SlExitSplitPreset;
}): {
  ok: true;
  engine: 'HILEGA' | 'ALTRON';
  beAfterT1: boolean;
  includeCosts: boolean;
  costPct: number;
  cutoff: SessionCutoff;
  exitSplit: SlExitSplitPreset;
  elapsedMs: number;
  totalTrades: number;
  bestSlLabel: string;
  rows: SlSweepRow[];
} {
  const t0 = Date.now();
  const engine = params?.engine === 'ALTRON' ? 'ALTRON' : 'HILEGA';
  const beAfterT1 = params?.beAfterT1 ?? true;
  const includeCosts = params?.includeCosts ?? false;
  const cutoff = normalizeSessionCutoff(params?.cutoff, 'ALL');
  const exitSplit: SlExitSplitPreset =
    params?.exitSplit && params.exitSplit in SL_EXIT_SPLIT_W1 ? params.exitSplit : 'EVEN_THIRDS';
  const costPct = includeCosts
    ? Math.max(0, Math.min(5, Number.isFinite(params?.costPct) ? Number(params?.costPct) : 0.5))
    : 0;

  let records: Array<{ maxGain: number; closeGain: number; timeIst: string | null }> = [];
  if (engine === 'HILEGA') {
    // Use real 15m entry_time_ist from hm_lifecycle_trades so Cutoff & Session Windows match 1:1
    const db = getHmLifecycleDb();
    const raw = db
      .prepare(
        `SELECT entry_time_ist AS time_ist,
                peak_option_gain_pct AS max_g,
                COALESCE(option_exit_gain_pct, option_current_gain_pct, 0) AS close_g
         FROM hm_lifecycle_trades
         WHERE timeframe = '15m'
           AND option_price_status = 'LIVE'
           AND peak_option_gain_pct IS NOT NULL`
      )
      .all() as Array<Record<string, unknown>>;
    records = raw.map((r) => ({
      maxGain: Number(r.max_g ?? 0),
      closeGain: Number(r.close_g ?? 0),
      timeIst: r.time_ist ? String(r.time_ist) : null,
    }));
  } else {
    const adb = getAltronOptionStatsDb();
    const sqlite = (adb as unknown as { db?: { prepare: (s: string) => { all: () => Array<Record<string, unknown>> } } }).db;
    if (sqlite) {
      const qRows = sqlite
        .prepare(
          `SELECT second_close_time_ist AS time_ist, max_same_day_gain_pct AS max_g, day_close_gain_pct AS close_g
           FROM daily_option_signals
           WHERE status = 'EVALUATED'
             AND max_same_day_gain_pct IS NOT NULL
             AND day_close_gain_pct IS NOT NULL`
        )
        .all();
      records = qRows.map((r) => ({
        maxGain: Number(r.max_g ?? 0),
        closeGain: Number(r.close_g ?? 0),
        timeIst: r.time_ist ? String(r.time_ist) : null,
      }));
    }
  }

  const out = computeSlSweepMetrics(records, { beAfterT1, includeCosts, costPct, cutoff, exitSplit });
  return {
    ok: true,
    engine,
    beAfterT1,
    includeCosts,
    costPct,
    cutoff,
    exitSplit,
    elapsedMs: Date.now() - t0,
    totalTrades: out.filteredCount,
    bestSlLabel: out.bestSlLabel,
    rows: out.rows,
  };
}

export interface ChronoAuditRow {
  cohort: string;
  n: number;
  touch10Pct: number;
  realWinPct: number; // T1 (+10%) strictly before SL
  slFirstPct: number;
  avgNetPct: number;
  profitFactor: number;
  isRegimeHint?: boolean;
}

export function getChronologicalApexAudit(params?: {
  slPct?: number;
  exitSplit?: SlExitSplitPreset;
  costPct?: number;
}): {
  ok: true;
  elapsedMs: number;
  slPct: number;
  exitSplit: SlExitSplitPreset;
  costPct: number;
  matchedContracts: number;
  rows: ChronoAuditRow[];
} {
  const t0 = Date.now();
  const slPct = Math.max(8, Math.min(40, Number.isFinite(params?.slPct) ? Number(params?.slPct) : 20));
  const exitSplit: SlExitSplitPreset =
    params?.exitSplit && params.exitSplit in SL_EXIT_SPLIT_TRIPLE ? params.exitSplit : 'EVEN_THIRDS';
  const split = SL_EXIT_SPLIT_TRIPLE[exitSplit];
  const costPct = Math.max(0, Math.min(3, Number.isFinite(params?.costPct) ? Number(params?.costPct) : 0.5));

  const qIdx = getZeroLookaheadQualityIndex();
  const alDb = getAltronOptionStatsDb();
  const sqlite = (alDb as unknown as { db?: { prepare: (s: string) => { all: () => Array<Record<string, unknown>> } } }).db;
  const barsMap = new Map<string, Array<{ timestamp?: number; time?: number; high: number; low: number; close: number }>>();
  if (sqlite) {
    const cacheRows = sqlite
      .prepare("SELECT contract_key, bars_json FROM option_contract_bars_cache WHERE status = 'OK'")
      .all();
    for (const r of cacheRows) {
      const p = String(r.contract_key ?? '').split('|');
      if (p.length !== 4) continue;
      try {
        const bars = JSON.parse(String(r.bars_json ?? '[]'));
        if (Array.isArray(bars) && bars.length > 0) {
          // Format: TICKER|TYPE|STRIKE|EXPIRY -> normalize to TICKER|EXPIRY|STRIKE|TYPE
          barsMap.set(`${p[0].toUpperCase()}|${p[3]}|${Number(p[2])}|${p[1].toUpperCase()}`, bars);
        }
      } catch {
        // skip corrupt cache entry
      }
    }
  }

  const lcDb = getHmLifecycleDb();
  const trades = lcDb
    .prepare(
      `SELECT ticker, expiry, strike, option_type, entry_date_ist, entry_time_ist,
              entry_timestamp_ms, entry_spot_price, entry_option_price, entry_stars,
              altron_confluence, conviction_tier, rrg_quadrant_at_entry, side
       FROM hm_lifecycle_trades
       WHERE timeframe = '15m'
         AND option_price_status = 'LIVE'
         AND entry_option_price > 0`
    )
    .all() as Array<Record<string, unknown>>;

  interface EvaluatedTrade {
    mins: number;
    orb: boolean;
    isApexTier: boolean;
    regimeAligned: boolean | null;
    grade: ApexQualityGrade;
    touch10: boolean;
    t1First: boolean;
    slFirst: boolean;
    net: number;
  }

  const evaluated: EvaluatedTrade[] = [];
  for (const r of trades) {
    const key = `${String(r.ticker).toUpperCase()}|${String(r.expiry)}|${Number(r.strike)}|${String(r.option_type).toUpperCase()}`;
    const bars = barsMap.get(key);
    if (!bars) continue;
    const res = evaluateChronologicalFirstHit({
      bars,
      entryTsMs: Number(r.entry_timestamp_ms),
      entryPx: Number(r.entry_option_price),
      slPct,
      targets: [10, 20, 30],
      split,
      costPct,
    });
    if (!res) continue;

    const d = String(r.entry_date_ist ?? '');
    const hhmm = String(r.entry_time_ist ?? '15:30').slice(0, 5);
    const mins = Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
    const side = String(r.side) === 'SHORT' ? 'SHORT' : 'LONG';
    const liveBreadthPct = qIdx.breadthBySlot.get(`${d}|${hhmm}`) ?? null;
    const rvol = qIdx.rvolBySymSlot.get(`${String(r.ticker).toUpperCase()}|${d}|${hhmm}`) ?? null;
    const hv20 = qIdx.hv20BySymDate.get(`${String(r.ticker).toUpperCase()}|${d}`) ?? null;
    const dte =
      r.expiry && d
        ? Math.max(1, Math.round((Date.parse(`${String(r.expiry)}T00:00:00Z`) - Date.parse(`${d}T00:00:00Z`)) / 86_400_000))
        : null;
    const iv =
      dte && Number(r.entry_spot_price) > 0
        ? computeApproxAtmIvPct({
            optionPrice: Number(r.entry_option_price),
            spotPrice: Number(r.entry_spot_price),
            dte,
          })
        : null;
    const vrpPct = iv !== null && hv20 !== null ? iv - hv20 : null;
    const orb = Number(r.altron_confluence ?? 0) === 1;
    const tier = String(r.conviction_tier ?? '');

    const q = computeApexQualityScore({
      timeframe: '15m',
      side,
      stars: Number(r.entry_stars ?? 0),
      convictionTier: tier,
      altronConfluence: orb,
      rrgQuadrant: r.rrg_quadrant_at_entry ? String(r.rrg_quadrant_at_entry) : null,
      entryTimeIst: hhmm,
      liveBreadthPct,
      rvol,
      vrpPct,
    });

    evaluated.push({
      mins,
      orb,
      isApexTier: tier === 'DOUBLE_ALIGNED_PLUS',
      regimeAligned: q.regimeAligned,
      grade: q.grade,
      touch10: res.touch10,
      t1First: res.t1First,
      slFirst: res.slFirst,
      net: res.realizedNetPct,
    });
  }

  const cohortDefs: Array<{ label: string; isRegimeHint?: boolean; pred: (e: EvaluatedTrade) => boolean }> = [
    { label: 'ALL 15m (Unfiltered)', pred: () => true },
    { label: '13:30+ Late Session (Avoid)', pred: (e) => e.mins >= 810 },
    { label: 'Midday 10:30â€“13:29 IST', pred: (e) => e.mins >= 630 && e.mins < 810 },
    { label: 'Old Apex (DOUBLE_ALIGNED_PLUS)', pred: (e) => e.isApexTier },
    { label: 'Morning <10:30 + ORB âœ“', pred: (e) => e.mins < 630 && e.orb },
    { label: 'Morning <10:30 + Old Apex', pred: (e) => e.mins < 630 && e.isApexTier },
    { label: 'Regime-Aligned <10:30 + ORB âœ“', isRegimeHint: true, pred: (e) => e.mins < 630 && e.orb && e.regimeAligned === true },
    { label: 'Apex A++ (New Engine)', isRegimeHint: true, pred: (e) => e.grade === 'A++' },
    { label: 'Apex A+ & A++ Combined', isRegimeHint: true, pred: (e) => e.grade === 'A++' || e.grade === 'A+' },
  ];

  const rows: ChronoAuditRow[] = cohortDefs.map((c) => {
    const list = evaluated.filter(c.pred);
    const n = list.length;
    if (n === 0) {
      return { cohort: c.label, n: 0, touch10Pct: 0, realWinPct: 0, slFirstPct: 0, avgNetPct: 0, profitFactor: 0, isRegimeHint: c.isRegimeHint };
    }
    const touch = (list.filter((x) => x.touch10).length / n) * 100;
    const win = (list.filter((x) => x.t1First).length / n) * 100;
    const slf = (list.filter((x) => x.slFirst).length / n) * 100;
    const sum = list.reduce((a, x) => a + x.net, 0);
    const gw = list.filter((x) => x.net > 0).reduce((a, x) => a + x.net, 0);
    const gl = list.filter((x) => x.net < 0).reduce((a, x) => a + Math.abs(x.net), 0);
    return {
      cohort: c.label,
      n,
      touch10Pct: Number(touch.toFixed(1)),
      realWinPct: Number(win.toFixed(1)),
      slFirstPct: Number(slf.toFixed(1)),
      avgNetPct: Number((sum / n).toFixed(2)),
      profitFactor: gl > 0 ? Number((gw / gl).toFixed(2)) : gw > 0 ? 99.9 : 0,
      isRegimeHint: c.isRegimeHint,
    };
  });

  return {
    ok: true,
    elapsedMs: Date.now() - t0,
    slPct,
    exitSplit,
    costPct,
    matchedContracts: evaluated.length,
    rows,
  };
}

let cachedJournalBase: {
  key: string;
  expiresAt: number;
  trades: JournalTradeRecord[];
} | null = null;

export interface EdgeDeskQuantJournalPayload {
  ok: true;
  elapsedMs: number;
  slPct: number;
  costPct: number;
  exitSplit: SlExitSplitPreset;
  totalEvaluated: number;
  filteredCount: number;
  sectors: string[];
  summary: JournalSummaryMetrics;
  equityCurve: EquityPoint[];
  timeOfDay: TimeOfDaySlotRow[];
  insights: JournalInsightCard[];
  matrices: {
    GRADE: AttributionRow[];
    CONFLUENCE: AttributionRow[];
    STARS: AttributionRow[];
    SECTOR: AttributionRow[];
    SIDE: AttributionRow[];
    SESSION: AttributionRow[];
  };
  daily: JournalDailyRow[];
}

export function getEdgeDeskQuantJournal(params?: {
  slPct?: number;
  costPct?: number;
  exitSplit?: SlExitSplitPreset;
  gradeFilter?: 'ALL' | 'APP' | 'AP_PLUS';
  orbOnly?: boolean;
  regimeOnly?: boolean;
  side?: 'ALL' | 'LONG' | 'SHORT';
  cutoff?: SessionCutoff;
  sector?: string;
  search?: string;
}): EdgeDeskQuantJournalPayload {
  const t0 = Date.now();
  const slPct = Math.max(8, Math.min(40, Number.isFinite(params?.slPct) ? Number(params?.slPct) : 20));
  const costPct = Math.max(0, Math.min(3, Number.isFinite(params?.costPct) ? Number(params?.costPct) : 1.2));
  const exitSplit: SlExitSplitPreset =
    params?.exitSplit && params.exitSplit in SL_EXIT_SPLIT_TRIPLE ? params.exitSplit : 'EVEN_THIRDS';
  const split = SL_EXIT_SPLIT_TRIPLE[exitSplit];
  const cacheKey = `${slPct}|${costPct}|${exitSplit}`;

  let baseTrades: JournalTradeRecord[];
  if (cachedJournalBase && cachedJournalBase.key === cacheKey && cachedJournalBase.expiresAt > Date.now()) {
    baseTrades = cachedJournalBase.trades;
  } else {
    const qIdx = getZeroLookaheadQualityIndex();
    const alDb = getAltronOptionStatsDb();
    const sqlite = (alDb as unknown as { db?: { prepare: (s: string) => { all: () => Array<Record<string, unknown>> } } }).db;
    const barsMap = new Map<string, Array<{ timestamp?: number; time?: number; high: number; low: number; close: number }>>();
    if (sqlite) {
      const cacheRows = sqlite
        .prepare("SELECT contract_key, bars_json FROM option_contract_bars_cache WHERE status = 'OK'")
        .all();
      for (const r of cacheRows) {
        const p = String(r.contract_key ?? '').split('|');
        if (p.length !== 4) continue;
        try {
          const bars = JSON.parse(String(r.bars_json ?? '[]'));
          if (Array.isArray(bars) && bars.length > 0) {
            barsMap.set(`${p[0].toUpperCase()}|${p[3]}|${Number(p[2])}|${p[1].toUpperCase()}`, bars);
          }
        } catch {
          // skip corrupt cache entry
        }
      }
    }

    const lcDb = getHmLifecycleDb();
    const rows = lcDb
      .prepare(
        `SELECT id, ticker, sector, expiry, strike, option_type, entry_date_ist, entry_time_ist,
                entry_timestamp_ms, entry_spot_price, entry_option_price, entry_stars,
                altron_confluence, conviction_tier, rrg_quadrant_at_entry, side
         FROM hm_lifecycle_trades
         WHERE timeframe = '15m'
           AND option_price_status = 'LIVE'
           AND entry_option_price > 0`
      )
      .all() as Array<Record<string, unknown>>;

    baseTrades = [];
    for (const r of rows) {
      const ticker = String(r.ticker ?? '').toUpperCase();
      const expiry = String(r.expiry ?? '');
      const key = `${ticker}|${expiry}|${Number(r.strike)}|${String(r.option_type ?? '').toUpperCase()}`;
      const bars = barsMap.get(key);
      if (!bars) continue;

      const entryPx = Number(r.entry_option_price);
      const entryTsMs = Number(r.entry_timestamp_ms);
      const replay = replayChronologicalTradeDetail({
        bars,
        entryTsMs,
        entryPx,
        slPct,
        targets: [10, 20, 30],
        split,
        costPct,
      });
      if (!replay) continue;

      const d = String(r.entry_date_ist ?? '');
      const hhmm = String(r.entry_time_ist ?? '15:30').slice(0, 5);
      const mins = Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
      const side: 'LONG' | 'SHORT' = String(r.side) === 'SHORT' ? 'SHORT' : 'LONG';
      const liveBreadthPct = qIdx.breadthBySlot.get(`${d}|${hhmm}`) ?? null;
      const rvol = qIdx.rvolBySymSlot.get(`${ticker}|${d}|${hhmm}`) ?? null;
      const hv20 = qIdx.hv20BySymDate.get(`${ticker}|${d}`) ?? null;
      const dte =
        expiry && d
          ? Math.max(1, Math.round((Date.parse(`${expiry}T00:00:00Z`) - Date.parse(`${d}T00:00:00Z`)) / 86_400_000))
          : null;
      const iv =
        dte && Number(r.entry_spot_price) > 0
          ? computeApproxAtmIvPct({
              optionPrice: entryPx,
              spotPrice: Number(r.entry_spot_price),
              dte,
            })
          : null;
      const vrpPct = iv !== null && hv20 !== null ? Number((iv - hv20).toFixed(1)) : null;
      const orbConfluence = Number(r.altron_confluence ?? 0) === 1;
      const convictionTier = String(r.conviction_tier ?? '');

      const q = computeApexQualityScore({
        timeframe: '15m',
        side,
        stars: Number(r.entry_stars ?? 0),
        convictionTier,
        altronConfluence: orbConfluence,
        rrgQuadrant: r.rrg_quadrant_at_entry ? String(r.rrg_quadrant_at_entry) : null,
        entryTimeIst: hhmm,
        liveBreadthPct,
        rvol,
        vrpPct,
      });

      baseTrades.push({
        id: String(r.id ?? `${ticker}_${entryTsMs}`),
        ticker,
        sector: String(r.sector || 'Unclassified'),
        side,
        entryDateIst: d,
        entryTimeIst: hhmm,
        entryTsMs,
        mins,
        stars: Number(r.entry_stars ?? 0),
        orbConfluence,
        regimeAligned: q.regimeAligned,
        convictionTier,
        grade: q.grade,
        apexScore: q.score,
        rvol,
        vrpPct,
        entryPx: Number(entryPx.toFixed(2)),
        exitPx: replay.exitPx,
        exitReason: replay.exitReason,
        netPct: replay.realizedNetPct,
        mfePct: replay.mfePct,
        maePct: replay.maePct,
        rMultiple: Number((replay.realizedNetPct / Math.max(1, slPct)).toFixed(2)),
        win: replay.win,
        touch10: replay.touch10,
        slFirst: replay.slFirst,
      });
    }
    cachedJournalBase = { key: cacheKey, expiresAt: Date.now() + 60_000, trades: baseTrades };
  }

  const sectors = Array.from(new Set(baseTrades.map((t) => t.sector))).sort();
  const qSearch = (params?.search ?? '').trim().toUpperCase();
  const cutoff = normalizeSessionCutoff(params?.cutoff ?? 'ALL');

  const filtered = baseTrades.filter((t) => {
    if (params?.gradeFilter === 'APP' && t.grade !== 'A++') return false;
    if (params?.gradeFilter === 'AP_PLUS' && t.grade !== 'A++' && t.grade !== 'A+') return false;
    if (params?.orbOnly && !t.orbConfluence) return false;
    if (params?.regimeOnly && t.regimeAligned !== true) return false;
    if (params?.side && params.side !== 'ALL' && t.side !== params.side) return false;
    if (cutoff !== 'ALL' && !isBeforeCutoff(t.entryTimeIst, cutoff)) return false;
    if (params?.sector && params.sector !== 'ALL' && t.sector !== params.sector) return false;
    if (qSearch && !t.ticker.includes(qSearch) && !t.sector.toUpperCase().includes(qSearch)) return false;
    return true;
  });

  const summary = computeJournalSummary(filtered);
  const timeOfDay = computeTimeOfDayHeatmap(filtered);
  const matrices = computeAttributionMatrices(filtered);
  const { daily, equityCurve } = computeDailyRollup(filtered);
  const insights = generateJournalInsights({ summary, timeOfDay, matrices });

  return {
    ok: true,
    elapsedMs: Date.now() - t0,
    slPct,
    costPct,
    exitSplit,
    totalEvaluated: baseTrades.length,
    filteredCount: filtered.length,
    sectors,
    summary,
    equityCurve,
    timeOfDay,
    insights,
    matrices,
    daily,
  };
}
