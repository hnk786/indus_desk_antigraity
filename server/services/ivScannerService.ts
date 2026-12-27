/**
 * Unbiased IV & VRP Scanner Service (0 Broker API calls).
 * Reads raw option_contract_bars_cache (altron_option_stats.db) and 1d spot bars
 * (ohlcv_warehouse.db) with ZERO dependency on buyer breakout timestamps.
 */
import { getAltronOptionStatsDb } from '../db/altronOptionStatsDb.ts';
import { getOhlcvWarehouseDb } from '../db/ohlcvWarehouseDb.ts';
import { getIstClockNow, IST_OFFSET_MS } from './nseMarketClock.ts';
import {
  BROKER_IVP_MIN_DAYS,
  computeBrokerIvStatsFromRows,
} from './brokerIvSnapshotService.ts';
import {
  buildCreditSpreadBlueprint,
  classifySellerVerdict,
  classifyVrpRegime,
  computeApproxAtmIvPct,
  computeBlackScholesIvPct,
  computeDteBucketStats,
  computeHv20AnnualizedPct,
  computeIvpPct,
  computeIvRankPct,
  computeShortSlSweepRows,
  type CreditSpreadBlueprint,
  type DteBucketRow,
  type SellerVerdict,
  type ShortSlSweepRow,
  type VrpRegime,
} from '../engines/ivScannerEngine.ts';

export interface UnbiasedOptionDayObs {
  sym: string;
  optType: 'CE' | 'PE';
  strike: number;
  expiry: string;
  dateIst: string;
  dte: number;
  spotClose: number;
  approxIvPct: number;
  closingIvPct: number;
  hv20Pct: number;
  vrpPct: number;
  sellerFullDayPct: number;
  maxHeatFullDayPct: number;
  sellerNoonPct: number | null;
}

export interface IvScannerRow {
  ticker: string;
  obsCount: number;
  latestDateIst: string;
  latestExpiry: string;
  latestDte: number;
  latestSpot: number;
  latestStrike: number;
  latestOptType: 'CE' | 'PE';
  currentIvPct: number;
  ivpPct: number;
  ivRankPct: number;
  ivLowPct: number;
  ivHighPct: number;
  ivTrendDeltaPct: number;
  ivSeries: number[];
  suggestedWingStrike: number;
  hv20Pct: number;
  vrpPct: number;
  ivHvRatio: number;
  vrpRegime: VrpRegime;
  sellerWinRatePct: number;
  avgFullDayDecayPct: number;
  avgNoonDecayPct: number | null;
  heat30PlusPct: number;
  verdict: SellerVerdict;
  verdictReason: string;
  // Broker-first IV & IVP fields (never silently mix BS estimate with real broker quotes)
  ivSource: 'BROKER' | 'BS_ESTIMATE';
  brokerIvPct?: number | null;
  brokerIvCePct?: number | null;
  brokerIvPePct?: number | null;
  brokerIvSkewPct?: number | null;
  brokerIvSourceBadge?: 'UPX' | 'DHN' | 'FYR' | 'BRK' | null;
  brokerIvDateIst?: string | null;
  brokerIvAgeDays?: number | null;
  brokerIvFresh?: boolean;
  brokerIvObsCount?: number;
  brokerIvpReady?: boolean;
  brokerIvpPct?: number | null;
  brokerIvRankPct?: number | null;
  brokerIvLowPct?: number | null;
  brokerIvHighPct?: number | null;
  brokerIvSeries?: number[];
  brokerVrpPct?: number | null;
  ivDiffFromBsPct?: number | null;
  brokerIvPcrOi?: number | null;
  brokerDeltaCe?: number | null;
  brokerDeltaPe?: number | null;
  brokerThetaCe?: number | null;
  brokerThetaPe?: number | null;
  brokerVegaCe?: number | null;
  brokerVegaPe?: number | null;
  activeIvPct: number;
  activeVrpPct: number;
}

export interface VrpCurveBucket {
  key: VrpRegime;
  label: string;
  obs: number;
  avgIvPct: number;
  avgHv20Pct: number;
  avgVrpPct: number;
  fullDayWinPct: number;
  avgFullDayPct: number;
  noonWinPct: number;
  avgNoonPct: number;
  heat30PlusPct: number;
}

const CACHE_TTL_MS = 60_000;
let cachedDataset: { expiresAt: number; obs: UnbiasedOptionDayObs[]; rows: IvScannerRow[]; builtMs: number } | null = null;

function buildUnbiasedDataset(forceRefresh = false): {
  obs: UnbiasedOptionDayObs[];
  rows: IvScannerRow[];
  builtMs: number;
} {
  const now = Date.now();
  if (!forceRefresh && cachedDataset && cachedDataset.expiresAt > now) {
    return { obs: cachedDataset.obs, rows: cachedDataset.rows, builtMs: cachedDataset.builtMs };
  }

  const t0 = Date.now();
  const wdb = getOhlcvWarehouseDb();
  const spotRows = wdb
    .prepare(
      `SELECT symbol, ts_ms, close
       FROM ohlcv_bars
       WHERE interval = '1d' AND close > 0
       ORDER BY symbol, ts_ms ASC`
    )
    .all() as Array<Record<string, unknown>>;

  const spotBySym = new Map<string, Array<{ dateIst: string; close: number }>>();
  for (const r of spotRows) {
    const sym = String(r.symbol ?? '').toUpperCase();
    if (!sym) continue;
    if (!spotBySym.has(sym)) spotBySym.set(sym, []);
    const dateIst = new Date(Number(r.ts_ms) + IST_OFFSET_MS).toISOString().slice(0, 10);
    spotBySym.get(sym)!.push({ dateIst, close: Number(r.close) });
  }

  const hvMap = new Map<string, { close: number; hv20: number }>();
  for (const [sym, bars] of spotBySym.entries()) {
    const closes: number[] = [];
    for (let i = 0; i < bars.length; i++) {
      closes.push(bars[i].close);
      if (i >= 20) {
        const hv20 = computeHv20AnnualizedPct(closes.slice(i - 20, i + 1));
        if (hv20 !== null) {
          hvMap.set(`${sym}|${bars[i].dateIst}`, { close: bars[i].close, hv20 });
        }
      }
    }
  }

  const adb = getAltronOptionStatsDb();
  const sqlite = (
    adb as unknown as {
      db?: { prepare: (s: string) => { all: () => Array<Record<string, unknown>> } };
    }
  ).db;

  const obs: UnbiasedOptionDayObs[] = [];
  if (sqlite) {
    const contracts = sqlite
      .prepare(
        `SELECT contract_key, bars_json
         FROM option_contract_bars_cache
         WHERE status = 'OK' AND length(bars_json) > 100`
      )
      .all();

    for (const c of contracts) {
      const [symRaw, optRaw, strikeStr, expiry] = String(c.contract_key ?? '').split('|');
      const sym = (symRaw ?? '').toUpperCase();
      const optType: 'CE' | 'PE' = optRaw === 'PE' ? 'PE' : 'CE';
      const strike = Number(strikeStr);
      if (!sym || !expiry || !(strike > 0)) continue;

      let bars: Array<Record<string, unknown>>;
      try {
        const parsed = JSON.parse(String(c.bars_json ?? '[]'));
        if (!Array.isArray(parsed) || parsed.length === 0) continue;
        bars = parsed;
      } catch {
        continue;
      }

      const byDay = new Map<string, Array<{ hhmm: string; close: number; high: number }>>();
      for (const b of bars) {
        const rawTs = Number(b.timestamp ?? b.time ?? 0);
        const ms = rawTs > 0 && rawTs < 1e12 ? rawTs * 1000 : rawTs;
        const close = Number(b.close ?? 0);
        const high = Number(b.high ?? close);
        if (!(ms > 0) || !(close > 0)) continue;
        const iso = new Date(ms + IST_OFFSET_MS).toISOString();
        const dateIst = iso.slice(0, 10);
        const hhmm = iso.slice(11, 16);
        if (!byDay.has(dateIst)) byDay.set(dateIst, []);
        byDay.get(dateIst)!.push({ hhmm, close, high });
      }

      for (const [dateIst, dBars] of byDay.entries()) {
        if (dBars.length < 15) continue;
        dBars.sort((a, b) => a.hhmm.localeCompare(b.hhmm));

        const amBar = dBars.find((b) => b.hhmm >= '09:30' && b.hhmm <= '10:00') || dBars[0];
        const noonBar = dBars.find((b) => b.hhmm >= '12:00' && b.hhmm <= '12:30');
        const pmBar = dBars[dBars.length - 1];
        if (!(amBar.close > 0.5) || !(pmBar.close > 0.1)) continue;

        const spotInfo = hvMap.get(`${sym}|${dateIst}`);
        if (!spotInfo || !(spotInfo.close > 0)) continue;

        const moneyness = Math.abs(strike - spotInfo.close) / spotInfo.close;
        if (moneyness > 0.06) continue;

        const d1 = Date.parse(`${dateIst}T00:00:00Z`);
        const d2 = Date.parse(`${expiry}T00:00:00Z`);
        const dte = Math.max(1, Math.round((d2 - d1) / 86_400_000));

        const approxIvPct =
          computeBlackScholesIvPct({
            optionPrice: amBar.close,
            spotPrice: spotInfo.close,
            strike,
            dte,
            optType,
          }) ??
          computeApproxAtmIvPct({
            optionPrice: amBar.close,
            spotPrice: spotInfo.close,
            dte,
          });
        if (approxIvPct === null) continue;
        const closingIvPct =
          computeBlackScholesIvPct({
            optionPrice: pmBar.close,
            spotPrice: spotInfo.close,
            strike,
            dte,
            optType,
          }) ?? approxIvPct;

        const vrpPct = Number((approxIvPct - spotInfo.hv20).toFixed(2));
        const sellerFullDayPct = ((amBar.close - pmBar.close) / amBar.close) * 100;
        const maxHigh = Math.max(...dBars.map((b) => b.high));
        const maxHeatFullDayPct = ((maxHigh - amBar.close) / amBar.close) * 100;
        const sellerNoonPct = noonBar ? ((noonBar.close - pmBar.close) / noonBar.close) * 100 : null;

        obs.push({
          sym,
          optType,
          strike,
          expiry,
          dateIst,
          dte,
          spotClose: spotInfo.close,
          approxIvPct,
          closingIvPct,
          hv20Pct: spotInfo.hv20,
          vrpPct,
          sellerFullDayPct,
          maxHeatFullDayPct,
          sellerNoonPct,
        });
      }
    }
  }

  // Aggregate per ticker
  const bySym = new Map<string, UnbiasedOptionDayObs[]>();
  for (const o of obs) {
    if (!bySym.has(o.sym)) bySym.set(o.sym, []);
    bySym.get(o.sym)!.push(o);
  }

  const rows: IvScannerRow[] = [];
  for (const [ticker, list] of bySym.entries()) {
    const n = list.length;
    const sortedAsc = [...list].sort((a, b) => a.dateIst.localeCompare(b.dateIst));
    const latest = sortedAsc[sortedAsc.length - 1];
    const allIvs = sortedAsc.map((x) => x.closingIvPct);
    // Group closing IV by trading day so multi-leg CE/PE quotes on the same date don't distort sparkline or delta
    const dailyIvBuckets = new Map<string, number[]>();
    for (const obsRow of sortedAsc) {
      const bucket = dailyIvBuckets.get(obsRow.dateIst) ?? [];
      bucket.push(obsRow.closingIvPct);
      dailyIvBuckets.set(obsRow.dateIst, bucket);
    }
    const dailyAvgIvs = Array.from(dailyIvBuckets.entries())
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([, vals]) => vals.reduce((a, b) => a + b, 0) / vals.length);
    const currentIvPct = latest.closingIvPct;
    const lastDayAvgIv = dailyAvgIvs.length >= 1 ? dailyAvgIvs[dailyAvgIvs.length - 1] : currentIvPct;
    const prevDayAvgIv = dailyAvgIvs.length >= 2 ? dailyAvgIvs[dailyAvgIvs.length - 2] : lastDayAvgIv;
    const ivTrendDeltaPct = Number((lastDayAvgIv - prevDayAvgIv).toFixed(1));
    const ivSeries = dailyAvgIvs.slice(-12).map((v) => Number(v.toFixed(1)));
    const hv20Pct = latest.hv20Pct;
    const vrpPct = currentIvPct - hv20Pct;
    const ivpPct = computeIvpPct(allIvs, currentIvPct);
    const ivRankPct = computeIvRankPct(allIvs, currentIvPct);
    const ivLowPct = Math.min(...allIvs);
    const ivHighPct = Math.max(...allIvs);
    const blueprint = buildCreditSpreadBlueprint({
      ticker,
      expiry: latest.expiry,
      dte: latest.dte,
      spotPrice: latest.spotClose,
      shortStrike: latest.strike,
      optType: latest.optType,
      currentIvPct,
      ivpPct,
      hv20Pct,
      vrpPct,
      shortSlPct: 40,
      defaultWingSteps: 2,
    });
    const sellerWins = list.filter((x) => x.sellerFullDayPct > 0).length;
    const avgFullDayDecayPct = list.reduce((a, x) => a + x.sellerFullDayPct, 0) / n;
    const noonList = list.filter((x) => x.sellerNoonPct !== null);
    const avgNoonDecayPct =
      noonList.length > 0
        ? Number((noonList.reduce((a, x) => a + (x.sellerNoonPct ?? 0), 0) / noonList.length).toFixed(2))
        : null;
    const heat30PlusPct = (list.filter((x) => x.maxHeatFullDayPct >= 30).length / n) * 100;
    const vrpRegime = classifyVrpRegime(vrpPct);
    const verdict = classifySellerVerdict({
      vrpPct,
      heat30PlusPct,
      obsCount: n,
      latestDte: latest.dte,
    });

    let verdictReason = 'Fairly priced — monitor for IV spike.';
    if (latest.dte <= 7) verdictReason = `Expiry-week gamma risk (${latest.dte} DTE).`;
    else if (vrpPct < 0) verdictReason = `Underpriced vs HV20 (${vrpPct.toFixed(1)}% VRP).`;
    else if (verdict === 'SELL_CANDIDATE')
      verdictReason = `Rich VRP (+${vrpPct.toFixed(1)}%) with contained heat (${heat30PlusPct.toFixed(0)}%).`;
    else if (verdict === 'SPREAD_ONLY')
      verdictReason =
        n < 5
          ? `Small sample (n=${n}) — use defined-risk credit spread.`
          : `Elevated VRP (+${vrpPct.toFixed(1)}%) — hedge with OTM wing.`;

    rows.push({
      ticker,
      obsCount: n,
      latestDateIst: latest.dateIst,
      latestExpiry: latest.expiry,
      latestDte: latest.dte,
      latestSpot: Number(latest.spotClose.toFixed(2)),
      latestStrike: latest.strike,
      latestOptType: latest.optType,
      currentIvPct: Number(currentIvPct.toFixed(1)),
      ivpPct,
      ivRankPct,
      ivLowPct: Number(ivLowPct.toFixed(1)),
      ivHighPct: Number(ivHighPct.toFixed(1)),
      ivTrendDeltaPct,
      ivSeries,
      suggestedWingStrike: blueprint.wing2Strike,
      hv20Pct: Number(hv20Pct.toFixed(1)),
      vrpPct: Number(vrpPct.toFixed(1)),
      ivHvRatio: hv20Pct > 0 ? Number((currentIvPct / hv20Pct).toFixed(2)) : 0,
      vrpRegime,
      sellerWinRatePct: Number(((sellerWins / n) * 100).toFixed(1)),
      avgFullDayDecayPct: Number(avgFullDayDecayPct.toFixed(2)),
      avgNoonDecayPct,
      heat30PlusPct: Number(heat30PlusPct.toFixed(1)),
      verdict,
      verdictReason,
      ivSource: 'BS_ESTIMATE',
      brokerIvFresh: false,
      brokerIvpReady: false,
      activeIvPct: Number(currentIvPct.toFixed(1)),
      activeVrpPct: Number(vrpPct.toFixed(1)),
    });
  }

  // Enrich rows with real broker-reported IV & IVP (Upstox / Dhan / Fyers) — 0 extra API calls.
  // When fresh broker IV exists, it becomes the SOLE source of truth for VRP, regime & SELL verdicts.
  const todayIst = getIstClockNow().dateKey;
  try {
    const adbInst = getAltronOptionStatsDb();
    const brokerLatest = adbInst.listLatestBrokerIvSnapshots();
    const brokerTickers = new Set(brokerLatest.map((b) => b.ticker.toUpperCase()));
    for (const r of rows) {
      const upper = r.ticker.toUpperCase();
      if (!brokerTickers.has(upper)) {
        // Without Broker IV, NEVER emit SELL_CANDIDATE from inflated BS estimates
        if (r.verdict === 'SELL_CANDIDATE') {
          r.verdict = 'WATCH';
          r.verdictReason = 'No fresh Broker IV — capture Upstox/Dhan/Fyers snapshot before selling.';
        }
        continue;
      }
      const hist = adbInst.listBrokerIvHistory(upper, 252);
      const stats = computeBrokerIvStatsFromRows(hist, todayIst, BROKER_IVP_MIN_DAYS);
      if (!stats) continue;

      const brokerVrpPct = Number((stats.atmAvgIv - r.hv20Pct).toFixed(1));
      const ivDiffFromBsPct = Number((r.currentIvPct - stats.atmAvgIv).toFixed(1));

      r.brokerIvPct = stats.atmAvgIv;
      r.brokerIvCePct = stats.atmCeIv;
      r.brokerIvPePct = stats.atmPeIv;
      r.brokerIvSkewPct = stats.skewPct;
      r.brokerIvSourceBadge = stats.sourceBadge;
      r.brokerIvDateIst = stats.latestDateIst;
      r.brokerIvAgeDays = stats.ageDays;
      r.brokerIvFresh = stats.isFresh;
      r.brokerIvObsCount = stats.obsDays;
      r.brokerIvpReady = stats.ivpReady;
      r.brokerIvpPct = stats.ivpPct;
      r.brokerIvRankPct = stats.ivRankPct;
      r.brokerIvLowPct = stats.ivLowPct;
      r.brokerIvHighPct = stats.ivHighPct;
      r.brokerIvSeries = stats.ivSeries;
      r.brokerVrpPct = brokerVrpPct;
      r.ivDiffFromBsPct = ivDiffFromBsPct;
      r.brokerIvPcrOi = stats.pcrOi;
      r.brokerDeltaCe = stats.atmDeltaCe;
      r.brokerDeltaPe = stats.atmDeltaPe;
      r.brokerThetaCe = stats.atmThetaCe;
      r.brokerThetaPe = stats.atmThetaPe;
      r.brokerVegaCe = stats.atmVegaCe;
      r.brokerVegaPe = stats.atmVegaPe;

      if (stats.isFresh) {
        r.ivSource = 'BROKER';
        r.activeIvPct = stats.atmAvgIv;
        r.activeVrpPct = brokerVrpPct;
        r.vrpPct = brokerVrpPct;
        r.ivHvRatio = r.hv20Pct > 0 ? Number((stats.atmAvgIv / r.hv20Pct).toFixed(2)) : 0;
        r.vrpRegime = classifyVrpRegime(brokerVrpPct);
        r.verdict = classifySellerVerdict({
          vrpPct: brokerVrpPct,
          heat30PlusPct: r.heat30PlusPct,
          obsCount: r.obsCount,
          latestDte: r.latestDte,
        });
        if (r.latestDte <= 7) {
          r.verdictReason = `Broker IV ${stats.atmAvgIv.toFixed(1)}% · Expiry-week gamma risk (${r.latestDte} DTE).`;
        } else if (brokerVrpPct < 0) {
          r.verdictReason = `Broker IV ${stats.atmAvgIv.toFixed(1)}% underpriced vs HV20 (${brokerVrpPct.toFixed(1)}% VRP).`;
        } else if (r.verdict === 'SELL_CANDIDATE') {
          r.verdictReason = `Broker-verified rich VRP (+${brokerVrpPct.toFixed(1)}%) with contained heat (${r.heat30PlusPct.toFixed(0)}%).`;
        } else if (r.verdict === 'SPREAD_ONLY') {
          r.verdictReason = `Broker IV ${stats.atmAvgIv.toFixed(1)}% (+${brokerVrpPct.toFixed(1)}% VRP) — hedge with OTM wing.`;
        } else {
          r.verdictReason = `Broker IV ${stats.atmAvgIv.toFixed(1)}% fairly priced (+${brokerVrpPct.toFixed(1)}% VRP).`;
        }
      } else if (r.verdict === 'SELL_CANDIDATE') {
        r.verdict = 'WATCH';
        r.verdictReason = `Broker IV stale (${stats.ageDays}d old) — refresh snapshot before selling.`;
      }
    }
  } catch {
    // Non-fatal if broker_iv_snapshots table not yet created
  }

  // Sort fresh Broker IV rows first, then by Broker IVP (when ready) or Broker VRP
  rows.sort((a, b) => {
    const aFresh = a.ivSource === 'BROKER' ? 1 : 0;
    const bFresh = b.ivSource === 'BROKER' ? 1 : 0;
    if (aFresh !== bFresh) return bFresh - aFresh;
    if (a.brokerIvpReady && b.brokerIvpReady && a.brokerIvpPct != null && b.brokerIvpPct != null) {
      return b.brokerIvpPct - a.brokerIvpPct || b.activeVrpPct - a.activeVrpPct;
    }
    return b.activeVrpPct - a.activeVrpPct || b.ivpPct - a.ivpPct;
  });
  const builtMs = Date.now() - t0;
  cachedDataset = { expiresAt: now + CACHE_TTL_MS, obs, rows, builtMs };
  return { obs, rows, builtMs };
}

export function scanIvAndVrp(params?: {
  regime?: VrpRegime | 'ALL';
  verdict?: SellerVerdict | 'ALL';
  sourceMode?: 'BROKER_ONLY' | 'ALL' | 'MISSING';
  minObs?: number;
  minDte?: number | null;
  maxDte?: number | null;
  minIvp?: number | null;
  optType?: 'ALL' | 'CE' | 'PE';
  search?: string;
  forceRefresh?: boolean;
}): {
  ok: true;
  elapsedMs: number;
  totalObservations: number;
  totalSymbols: number;
  summary: {
    veryRichCount: number;
    richCount: number;
    fairCount: number;
    cheapCount: number;
    sellCandidates: number;
    brokerVerifiedCount: number;
    brokerIvpReadyCount: number;
    brokerIvpMinDays: number;
  };
  rows: IvScannerRow[];
} {
  const t0 = Date.now();
  const ds = buildUnbiasedDataset(params?.forceRefresh);
  const minObs = Math.max(1, params?.minObs ?? 3);
  const minDte = typeof params?.minDte === 'number' && Number.isFinite(params.minDte) ? params.minDte : null;
  const maxDte = typeof params?.maxDte === 'number' && Number.isFinite(params.maxDte) ? params.maxDte : null;
  const minIvp = typeof params?.minIvp === 'number' && Number.isFinite(params.minIvp) ? params.minIvp : null;
  const optType = params?.optType === 'CE' || params?.optType === 'PE' ? params.optType : null;
  const regime = params?.regime && params.regime !== 'ALL' ? params.regime : null;
  const verdict = params?.verdict && params.verdict !== 'ALL' ? params.verdict : null;
  const sourceMode = params?.sourceMode ?? 'ALL';
  const q = String(params?.search ?? '').trim().toUpperCase();

  const summary = {
    veryRichCount: ds.rows.filter((r) => r.vrpRegime === 'VERY_RICH').length,
    richCount: ds.rows.filter((r) => r.vrpRegime === 'RICH').length,
    fairCount: ds.rows.filter((r) => r.vrpRegime === 'FAIR').length,
    cheapCount: ds.rows.filter((r) => r.vrpRegime === 'CHEAP').length,
    sellCandidates: ds.rows.filter((r) => r.verdict === 'SELL_CANDIDATE').length,
    brokerVerifiedCount: ds.rows.filter((r) => r.ivSource === 'BROKER').length,
    brokerIvpReadyCount: ds.rows.filter((r) => r.brokerIvpReady === true).length,
    brokerIvpMinDays: BROKER_IVP_MIN_DAYS,
  };

  const rows = ds.rows.filter((r) => {
    if (sourceMode === 'BROKER_ONLY' && r.ivSource !== 'BROKER') return false;
    if (sourceMode === 'MISSING' && r.ivSource === 'BROKER') return false;
    if (r.obsCount < minObs) return false;
    if (minDte !== null && r.latestDte < minDte) return false;
    if (maxDte !== null && r.latestDte > maxDte) return false;
    if (minIvp !== null) {
      const ivpToCheck = r.brokerIvpReady && r.brokerIvpPct != null ? r.brokerIvpPct : r.ivpPct;
      if (ivpToCheck < minIvp) return false;
    }
    if (optType && r.latestOptType !== optType) return false;
    if (regime && r.vrpRegime !== regime) return false;
    if (verdict && r.verdict !== verdict) return false;
    if (q && !r.ticker.includes(q)) return false;
    return true;
  });

  return {
    ok: true,
    elapsedMs: Date.now() - t0,
    totalObservations: ds.obs.length,
    totalSymbols: ds.rows.length,
    summary,
    rows,
  };
}

export function getThetaSymbolDetail(tickerRaw: string): {
  ok: true;
  ticker: string;
  row: IvScannerRow;
  blueprint: CreditSpreadBlueprint;
  history: Array<{
    dateIst: string;
    dte: number;
    optType: 'CE' | 'PE';
    strike: number;
    approxIvPct: number;
    closingIvPct: number;
    hv20Pct: number;
    vrpPct: number;
    sellerFullDayPct: number;
    maxHeatFullDayPct: number;
  }>;
} | { ok: false; error: string } {
  const ticker = String(tickerRaw ?? '').trim().toUpperCase();
  if (!ticker) return { ok: false, error: 'Ticker is required.' };
  const ds = buildUnbiasedDataset();
  const row = ds.rows.find((r) => r.ticker === ticker);
  if (!row) return { ok: false, error: `No Theta Desk data found for ${ticker}.` };

  const history = ds.obs
    .filter((o) => o.sym === ticker)
    .sort((a, b) => b.dateIst.localeCompare(a.dateIst))
    .slice(0, 20)
    .map((o) => ({
      dateIst: o.dateIst,
      dte: o.dte,
      optType: o.optType,
      strike: o.strike,
      approxIvPct: Number(o.approxIvPct.toFixed(1)),
      closingIvPct: Number(o.closingIvPct.toFixed(1)),
      hv20Pct: Number(o.hv20Pct.toFixed(1)),
      vrpPct: Number(o.vrpPct.toFixed(1)),
      sellerFullDayPct: Number(o.sellerFullDayPct.toFixed(2)),
      maxHeatFullDayPct: Number(o.maxHeatFullDayPct.toFixed(1)),
    }));

  const blueprint = buildCreditSpreadBlueprint({
    ticker: row.ticker,
    expiry: row.latestExpiry,
    dte: row.latestDte,
    spotPrice: row.latestSpot,
    shortStrike: row.latestStrike,
    optType: row.latestOptType,
    currentIvPct: row.currentIvPct,
    ivpPct: row.ivpPct,
    hv20Pct: row.hv20Pct,
    vrpPct: row.vrpPct,
    shortSlPct: 40,
    defaultWingSteps: 2,
  });

  return { ok: true, ticker, row, blueprint, history };
}

export function getVrpAlphaCurve(): {
  ok: true;
  elapsedMs: number;
  totalObservations: number;
  buckets: VrpCurveBucket[];
  dteBuckets: DteBucketRow[];
} {
  const t0 = Date.now();
  const ds = buildUnbiasedDataset();
  const defs: Array<{ key: VrpRegime; label: string; pred: (v: number) => boolean }> = [
    { key: 'CHEAP', label: 'Cheap (VRP < 0%)', pred: (v) => v < 0 },
    { key: 'FAIR', label: 'Fair (0% to +5%)', pred: (v) => v >= 0 && v < 5 },
    { key: 'RICH', label: 'Rich (+5% to +12%)', pred: (v) => v >= 5 && v < 12 },
    { key: 'VERY_RICH', label: 'Very Rich (VRP ≥ +12%)', pred: (v) => v >= 12 },
  ];

  const buckets: VrpCurveBucket[] = defs.map((d) => {
    const list = ds.obs.filter((x) => d.pred(x.vrpPct));
    const n = list.length;
    const avg = (fn: (x: UnbiasedOptionDayObs) => number) =>
      n > 0 ? list.reduce((a, x) => a + fn(x), 0) / n : 0;
    const noonList = list.filter((x) => x.sellerNoonPct !== null);
    return {
      key: d.key,
      label: d.label,
      obs: n,
      avgIvPct: Number(avg((x) => x.approxIvPct).toFixed(1)),
      avgHv20Pct: Number(avg((x) => x.hv20Pct).toFixed(1)),
      avgVrpPct: Number(avg((x) => x.vrpPct).toFixed(1)),
      fullDayWinPct: n > 0 ? Number(((list.filter((x) => x.sellerFullDayPct > 0).length / n) * 100).toFixed(1)) : 0,
      avgFullDayPct: Number(avg((x) => x.sellerFullDayPct).toFixed(2)),
      noonWinPct:
        noonList.length > 0
          ? Number(((noonList.filter((x) => (x.sellerNoonPct ?? 0) > 0).length / noonList.length) * 100).toFixed(1))
          : 0,
      avgNoonPct:
        noonList.length > 0
          ? Number((noonList.reduce((a, x) => a + (x.sellerNoonPct ?? 0), 0) / noonList.length).toFixed(2))
          : 0,
      heat30PlusPct: n > 0 ? Number(((list.filter((x) => x.maxHeatFullDayPct >= 30).length / n) * 100).toFixed(1)) : 0,
    };
  });

  const dteBuckets = computeDteBucketStats(ds.obs);

  return {
    ok: true,
    elapsedMs: Date.now() - t0,
    totalObservations: ds.obs.length,
    buckets,
    dteBuckets,
  };
}

export function runThetaShortSlSweep(params?: {
  minVrpPct?: number | null;
  minDte?: number | null;
  includeCosts?: boolean;
  costPct?: number;
}): {
  ok: true;
  elapsedMs: number;
  minVrpPct: number | null;
  minDte: number | null;
  includeCosts: boolean;
  costPct: number;
  totalObservations: number;
  bestSlLabel: string;
  rows: ShortSlSweepRow[];
} {
  const t0 = Date.now();
  const ds = buildUnbiasedDataset();
  const minVrpPct =
    params?.minVrpPct !== null && params?.minVrpPct !== undefined && Number.isFinite(params.minVrpPct)
      ? Number(params.minVrpPct)
      : null;
  const minDte =
    params?.minDte !== null && params?.minDte !== undefined && Number.isFinite(params.minDte)
      ? Number(params.minDte)
      : null;
  const includeCosts = params?.includeCosts ?? true;
  const costPct = includeCosts ? Math.max(0, Math.min(5, Number(params?.costPct ?? 0.5))) : 0;

  const filtered = ds.obs.filter((o) => {
    if (minVrpPct !== null && o.vrpPct < minVrpPct) return false;
    if (minDte !== null && o.dte < minDte) return false;
    return true;
  });
  const { bestSlLabel, rows } = computeShortSlSweepRows(filtered, { includeCosts, costPct });
  return {
    ok: true,
    elapsedMs: Date.now() - t0,
    minVrpPct,
    minDte,
    includeCosts,
    costPct,
    totalObservations: filtered.length,
    bestSlLabel,
    rows,
  };
}
