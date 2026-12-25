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
import { getHmOptionStatsDb } from '../db/hilegaOptionStatsDb.ts';
import { evaluateHmIntel } from '../engines/hilegaIntelEngine.ts';
import { getDefaultOptionSlPct, getOptionTargetLadder } from '../engines/initialStopLossEngine.ts';
import { queryAltronHilegaConfluence, queryLocalSetupAnalytics } from './localAnalyticsQueryService.ts';
import { getIstClockNow } from './nseMarketClock.ts';

export type SlExitSplitPreset = 'EVEN_THIRDS' | 'FRONT_LOADED' | 'TWO_STEP' | 'ALL_AT_T1';

const SL_EXIT_SPLIT_W1: Record<SlExitSplitPreset, number> = {
  EVEN_THIRDS: 33.33,
  FRONT_LOADED: 50,
  TWO_STEP: 50,
  ALL_AT_T1: 100,
};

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
    return { multiplier: 'SKIP', reason: 'Counter-trend conflict — skip or halve risk.' };
  }
  if (tier === 'DOUBLE_ALIGNED_PLUS' && params.stars >= 6 && params.altronConfluence) {
    return { multiplier: '1.5x', reason: `Edge triple alignment (VGM + RRG + ${BRAND.engines.orb.name} + 6★+).` };
  }
  if (tier === 'DOUBLE_ALIGNED_PLUS' || tier === 'ALIGNED' || (params.altronConfluence && params.stars >= 6)) {
    return { multiplier: '1.0x', reason: 'Full conviction tailwind — standard position size.' };
  }
  return { multiplier: '0.5x', reason: 'Split/early setup (Sector Ride or Contrarian) — starter size.' };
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
    const rankScore =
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
    ? `Pre-Market Gameplan · ${clock.dateKey}`
    : `Post-Market Scorecard · ${clock.dateKey}`;
  const headline = isMorning
    ? `${desk.summary.apexCount} Edge Setups ready · ${desk.summary.size15x} at 1.5× · ${desk.summary.skipCount} conflicts filtered out`
    : `${desk.summary.totalSetups} open tracked · ${desk.summary.confluenceTodayCount} dual-engine matches · ${desk.summary.oiCoverageCount} with OI`;

  const bullets: string[] = [
    topSectors.length > 0
      ? `Top Sectors: ${topSectors.join(', ')}`
      : 'Top Sectors: Run Enrich Intel to refresh sector flow.',
    ...topSetups.map(
      (s) =>
        `${s.sizingMultiplier} | ${s.ticker} (${s.timeframe.toUpperCase()} ${s.side}) — ${s.convictionTier.replace(/_/g, ' ')} · ${s.stars}★${
          s.peakOptionGainPct != null ? ` · Peak ${s.peakOptionGainPct > 0 ? '+' : ''}${s.peakOptionGainPct.toFixed(1)}%` : ''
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
    `*${BRAND.name} · ${title}*`,
    headline,
    '',
    ...bullets.map((b) => `• ${b}`),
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
    MORNING_PRIME: '09:15–10:29 · Morning Prime',
    MID_MORNING: '10:30–11:59 · Mid-Morning',
    MIDDAY: '12:00–13:29 · Midday Scalp',
    LATE: '13:30–14:29 · Late Session',
    FINAL_HOUR: '14:30–15:30 · Final Hour',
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
