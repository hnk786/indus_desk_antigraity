/**
 * Futures Built-Up Scrip Cycle & Sector Cycle Engine (VectorEdge)
 *
 * Computes 5D / 10D / 20D positioning streak/flip matrices, 0..100 build-up strength,
 * Market Tilt (L/SC/S/LU counts & shares), and Sector Cycle rollups strictly from
 * local futures_warehouse.db (NEAR series, 1d bars). Zero HTTP / broker calls.
 */
import { getFuturesWarehouseDb } from '../db/futuresWarehouseDb.ts';
import { getHmLifecycleDb } from '../db/hilegaLifecycleDb.ts';

export type BuildupShortCode = 'L' | 'S' | 'SC' | 'LU' | 'N';

export interface CycleDayCell {
  dateIst: string;
  tag: string;
  code: BuildupShortCode;
  close: number;
  priceChgPct: number;
  oi: number;
  oiChgPct: number;
  basisPct: number | null;
}

export interface BuiltUpCycleRow {
  ticker: string;
  sector: string;
  latestDateIst: string;
  latestTag: string;
  latestCode: BuildupShortCode;
  ltp: number;
  priceChgPct: number;
  oi: number;
  oiChgPct: number;
  basisPct: number | null;
  strengthScore: number; // 0..100
  streakCount: number;
  streakTag: string;
  flippedToday: boolean;
  isTrueBuildUp: boolean; // >=3 consecutive L or S days
  days: CycleDayCell[]; // oldest -> newest
}

export interface BuiltUpSectorCycleRow {
  sector: string;
  stocks: number;
  longCount: number;
  shortCount: number;
  shortCoverCount: number;
  longUnwindCount: number;
  dominantCode: BuildupShortCode;
  avgStrength: number;
  netBiasPct: number; // ((L+SC) - (S+LU)) / total * 100
}

export interface BuiltUpCyclePayload {
  ok: true;
  windowDays: 5 | 10 | 20;
  asOfDateIst: string | null;
  dates: string[];
  marketTilt: {
    total: number;
    longCount: number;
    shortCoverCount: number;
    shortCount: number;
    longUnwindCount: number;
    neutralCount: number;
    longPct: number;
    shortCoverPct: number;
    shortPct: number;
    longUnwindPct: number;
    tiltLabel: 'BULLISH' | 'BEARISH' | 'MIXED';
  };
  sectors: string[];
  sectorCycle: BuiltUpSectorCycleRow[];
  rows: BuiltUpCycleRow[];
}

export function buildupTagToCode(tag?: string | null): BuildupShortCode {
  const up = String(tag ?? '').toUpperCase();
  if (up === 'LONG_BUILDUP') return 'L';
  if (up === 'SHORT_BUILDUP') return 'S';
  if (up === 'SHORT_COVERING') return 'SC';
  if (up === 'LONG_UNWINDING') return 'LU';
  return 'N';
}

export function computeBuildupStrengthScore(params: {
  priceChgPct: number;
  oiChgPct: number;
  streakCount: number;
  code: BuildupShortCode;
}): number {
  if (params.code === 'N') return 10;
  const pxPts = Math.min(40, Math.abs(params.priceChgPct) * 8);
  const oiPts = Math.min(35, Math.abs(params.oiChgPct) * 3.5);
  const stPts = Math.min(25, Math.max(1, params.streakCount) * 6);
  const mult = params.code === 'L' || params.code === 'S' ? 1 : 0.85;
  return Math.max(0, Math.min(100, Math.round((pxPts + oiPts + stPts) * mult)));
}

/**
 * Pure builder over pre-loaded per-ticker daily NEAR futures bars (sorted ascending by date).
 */
export function buildBuiltUpCycleFromSeries(params: {
  barsByTicker: Map<
    string,
    Array<{ dateIst: string; close: number; oi: number; oiChgPct: number | null; basisPct: number | null; tag: string | null }>
  >;
  sectorByTicker: Map<string, string>;
  windowDays?: 5 | 10 | 20;
  sectorFilter?: string;
  onlyTrueBuildUp?: boolean;
  onlyFlipped?: boolean;
}): BuiltUpCyclePayload {
  const windowDays: 5 | 10 | 20 =
    params.windowDays === 5 || params.windowDays === 20 ? params.windowDays : 10;
  const secFilter = String(params.sectorFilter ?? 'ALL').trim().toUpperCase();

  const allDatesSet = new Set<string>();
  const rawRows: BuiltUpCycleRow[] = [];

  for (const [ticker, list] of params.barsByTicker.entries()) {
    if (!list || list.length < 2) continue;
    const byDate = new Map<string, (typeof list)[number]>();
    for (const b of list) byDate.set(b.dateIst, b);
    const uniq = Array.from(byDate.values()).sort((a, b) => a.dateIst.localeCompare(b.dateIst));
    if (uniq.length < 2) continue;

    const cells: CycleDayCell[] = [];
    for (let i = 1; i < uniq.length; i++) {
      const prev = uniq[i - 1];
      const cur = uniq[i];
      const priceChgPct = prev.close > 0 ? Number((((cur.close - prev.close) / prev.close) * 100).toFixed(2)) : 0;
      const oiChgPct =
        typeof cur.oiChgPct === 'number' && Number.isFinite(cur.oiChgPct)
          ? Number(cur.oiChgPct.toFixed(2))
          : prev.oi > 0 && cur.oi > 0
          ? Number((((cur.oi - prev.oi) / prev.oi) * 100).toFixed(2))
          : 0;
      const tag = cur.tag
        ? String(cur.tag).toUpperCase()
        : priceChgPct > 0 && oiChgPct > 0
        ? 'LONG_BUILDUP'
        : priceChgPct < 0 && oiChgPct > 0
        ? 'SHORT_BUILDUP'
        : priceChgPct > 0 && oiChgPct < 0
        ? 'SHORT_COVERING'
        : priceChgPct < 0 && oiChgPct < 0
        ? 'LONG_UNWINDING'
        : 'NEUTRAL';
      const code = buildupTagToCode(tag);
      cells.push({
        dateIst: cur.dateIst,
        tag,
        code,
        close: Number(cur.close.toFixed(2)),
        priceChgPct,
        oi: cur.oi,
        oiChgPct,
        basisPct: cur.basisPct !== null && cur.basisPct !== undefined ? Number(cur.basisPct.toFixed(2)) : null,
      });
    }

    const tail = cells.slice(-windowDays);
    if (tail.length === 0) continue;
    for (const c of tail) allDatesSet.add(c.dateIst);

    const latest = tail[tail.length - 1];
    const prevCell = tail.length >= 2 ? tail[tail.length - 2] : null;
    let streakCount = 1;
    for (let i = tail.length - 2; i >= 0; i--) {
      if (tail[i].code === latest.code && latest.code !== 'N') streakCount++;
      else break;
    }
    const flippedToday = Boolean(prevCell && prevCell.code !== latest.code && latest.code !== 'N');
    const isTrueBuildUp = (latest.code === 'L' || latest.code === 'S') && streakCount >= 3;
    const strengthScore = computeBuildupStrengthScore({
      priceChgPct: latest.priceChgPct,
      oiChgPct: latest.oiChgPct,
      streakCount,
      code: latest.code,
    });

    rawRows.push({
      ticker,
      sector: params.sectorByTicker.get(ticker) ?? 'NSE F&O',
      latestDateIst: latest.dateIst,
      latestTag: latest.tag,
      latestCode: latest.code,
      ltp: latest.close,
      priceChgPct: latest.priceChgPct,
      oi: latest.oi,
      oiChgPct: latest.oiChgPct,
      basisPct: latest.basisPct,
      strengthScore,
      streakCount,
      streakTag: latest.tag,
      flippedToday,
      isTrueBuildUp,
      days: tail,
    });
  }

  const dates = Array.from(allDatesSet).sort().slice(-windowDays);
  const sectors = Array.from(new Set(rawRows.map((r) => r.sector))).sort();

  const total = rawRows.length;
  const longCount = rawRows.filter((r) => r.latestCode === 'L').length;
  const shortCoverCount = rawRows.filter((r) => r.latestCode === 'SC').length;
  const shortCount = rawRows.filter((r) => r.latestCode === 'S').length;
  const longUnwindCount = rawRows.filter((r) => r.latestCode === 'LU').length;
  const neutralCount = rawRows.filter((r) => r.latestCode === 'N').length;
  const bullShare = total > 0 ? ((longCount + shortCoverCount) / total) * 100 : 50;
  const tiltLabel = bullShare >= 58 ? 'BULLISH' : bullShare <= 42 ? 'BEARISH' : 'MIXED';

  const secAgg = new Map<string, BuiltUpCycleRow[]>();
  for (const r of rawRows) {
    const arr = secAgg.get(r.sector) ?? [];
    arr.push(r);
    secAgg.set(r.sector, arr);
  }
  const sectorCycle: BuiltUpSectorCycleRow[] = Array.from(secAgg.entries())
    .map(([sector, list]) => {
      const l = list.filter((x) => x.latestCode === 'L').length;
      const s = list.filter((x) => x.latestCode === 'S').length;
      const sc = list.filter((x) => x.latestCode === 'SC').length;
      const lu = list.filter((x) => x.latestCode === 'LU').length;
      const counts: Array<[BuildupShortCode, number]> = [
        ['L', l],
        ['S', s],
        ['SC', sc],
        ['LU', lu],
      ];
      counts.sort((a, b) => b[1] - a[1]);
      return {
        sector,
        stocks: list.length,
        longCount: l,
        shortCount: s,
        shortCoverCount: sc,
        longUnwindCount: lu,
        dominantCode: counts[0][0],
        avgStrength: Math.round(list.reduce((a, x) => a + x.strengthScore, 0) / list.length),
        netBiasPct: Number((((l + sc - (s + lu)) / list.length) * 100).toFixed(1)),
      };
    })
    .sort((a, b) => b.netBiasPct - a.netBiasPct);

  const filtered = rawRows
    .filter((r) => {
      if (secFilter && secFilter !== 'ALL' && r.sector.toUpperCase() !== secFilter) return false;
      if (params.onlyTrueBuildUp && !r.isTrueBuildUp) return false;
      if (params.onlyFlipped && !r.flippedToday) return false;
      return true;
    })
    .sort((a, b) => b.strengthScore - a.strengthScore || Math.abs(b.oiChgPct) - Math.abs(a.oiChgPct));

  return {
    ok: true,
    windowDays,
    asOfDateIst: dates[dates.length - 1] ?? null,
    dates,
    marketTilt: {
      total,
      longCount,
      shortCoverCount,
      shortCount,
      longUnwindCount,
      neutralCount,
      longPct: total > 0 ? Number(((longCount / total) * 100).toFixed(1)) : 0,
      shortCoverPct: total > 0 ? Number(((shortCoverCount / total) * 100).toFixed(1)) : 0,
      shortPct: total > 0 ? Number(((shortCount / total) * 100).toFixed(1)) : 0,
      longUnwindPct: total > 0 ? Number(((longUnwindCount / total) * 100).toFixed(1)) : 0,
      tiltLabel,
    },
    sectors,
    sectorCycle,
    rows: filtered,
  };
}

export function getBuiltUpCycleSnapshot(params?: {
  windowDays?: 5 | 10 | 20;
  sector?: string;
  onlyTrueBuildUp?: boolean;
  onlyFlipped?: boolean;
}): BuiltUpCyclePayload {
  const barsByTicker = new Map<
    string,
    Array<{ dateIst: string; close: number; oi: number; oiChgPct: number | null; basisPct: number | null; tag: string | null }>
  >();
  const sectorByTicker = new Map<string, string>();

  try {
    const fwDb = getFuturesWarehouseDb();
    const sqlite = (fwDb as unknown as {
      db?: { prepare: (s: string) => { all: (...a: unknown[]) => Array<Record<string, unknown>> } };
    }).db;
    if (sqlite) {
      const cSym = new Map<string, string>();
      for (const c of sqlite.prepare(`SELECT contract_key, underlying FROM futures_contracts WHERE series_rank = 'NEAR'`).all()) {
        cSym.set(String(c.contract_key), String(c.underlying).toUpperCase());
      }
      for (const r of sqlite
        .prepare(
          `SELECT contract_key, trade_date_ist, close, oi, oi_change_pct, basis_pct, buildup_tag
           FROM futures_bars
           WHERE interval = '1d' AND close > 0
           ORDER BY trade_date_ist ASC`
        )
        .all()) {
        const sym = cSym.get(String(r.contract_key));
        if (!sym) continue;
        let arr = barsByTicker.get(sym);
        if (!arr) {
          arr = [];
          barsByTicker.set(sym, arr);
        }
        arr.push({
          dateIst: String(r.trade_date_ist),
          close: Number(r.close),
          oi: Number(r.oi ?? 0),
          oiChgPct: r.oi_change_pct != null ? Number(r.oi_change_pct) : null,
          basisPct: r.basis_pct != null ? Number(r.basis_pct) : null,
          tag: r.buildup_tag ? String(r.buildup_tag) : null,
        });
      }
    }
  } catch {
    // Graceful empty response if futures DB unpopulated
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

  return buildBuiltUpCycleFromSeries({
    barsByTicker,
    sectorByTicker,
    windowDays: params?.windowDays,
    sectorFilter: params?.sector,
    onlyTrueBuildUp: params?.onlyTrueBuildUp,
    onlyFlipped: params?.onlyFlipped,
  });
}
