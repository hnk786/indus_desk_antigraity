import fs from 'node:fs';
import path from 'node:path';
import type { ChartInterval, StockRecord } from '../../src/types/market.ts';
import {
  evaluateHilegaMilegaSeries,
  normalizeHilegaMode,
  type HilegaMilegaBarPoint,
  type HilegaMilegaSnapshot,
  type HilegaSensitivityMode,
  type OhlcvBar,
} from '../engines/hilegaMilegaEngine.ts';
import { IST_OFFSET_MS } from './nseMarketClock.ts';
import {
  evaluateHm7StarSetup,
  type Hm7StarResult,
  type HmGateMode,
  type HmTradingStyle,
} from '../engines/hilegaStarEngine.ts';
import { computeBeerRatio, type MacroCycleSnapshot } from './macroCycleService.ts';
import {
  getOrBackfillValuationPercentiles,
  recordLiveValuationSnapshots,
} from './valuationHistoryService.ts';
import { getMarketAwareExpiryMs } from './altronService.ts';
import { getChartOhlcvDataset } from './chartDataService.ts';
import type { FnoBrokerMeta } from './fnoInstrumentResolver.ts';
import { computeSectorRankings } from '../../src/utils/analytics.ts';
import { getDisplaySector } from '../../src/utils/stockDisplay.ts';
import {
  evaluateHmIntel,
  hmSignalToIntelSide,
  normalizeRrgQuadrant,
  type HmIntelResult,
  type HmRrgQuadrant,
} from '../engines/hilegaIntelEngine.ts';
import {
  getHmScanRowsForConfig,
  upsertHmScanRows,
  type HmCachedScanDbRecord,
} from '../db/hilegaScanCacheDb.ts';

export type HilegaTimeframe = '5m' | '15m' | '1h' | '1d' | '1w' | '1M';
export type HilegaUniverse = 'NIFTY50' | 'FNO_ALL' | 'NIFTY_500' | 'ALL_NSE' | 'CUSTOM';

export interface HilegaMilegaScanRow extends HilegaMilegaSnapshot {
  ticker: string;
  name: string;
  sector: string;
  cmp: number;
  change1dPct: number;
  vgmScore: number;
  vgmGrade: string;
  timeframe: HilegaTimeframe;
  dataSource?: string;
  lastBarTimestamp?: number;
  signalTriggerTimestamp?: number;
  sevenStar?: Hm7StarResult;
  rrgQuadrant?: HmRrgQuadrant | null;
  intel?: HmIntelResult;
}

export interface HilegaMilegaScanResponse {
  ok: true;
  universe?: HilegaUniverse;
  timeframe: HilegaTimeframe;
  mode: HilegaSensitivityMode;
  style?: HmTradingStyle;
  gateMode?: HmGateMode;
  scannedCount: number;
  totalUniverseCount: number;
  offset: number;
  limit: number;
  hasMore: boolean;
  nextOffset: number;
  cacheHits: number;
  skippedIlliquidCount: number;
  rows: HilegaMilegaScanRow[];
  generatedAtIso: string;
  cached: boolean;
}

function getHigherTimeframeFor(tf: HilegaTimeframe): HilegaTimeframe {
  switch (tf) {
    case '5m':
      return '15m';
    case '15m':
      return '1h';
    case '1h':
      return '1d';
    case '1d':
      return '1w';
    case '1w':
      return '1M';
    case '1M':
      return '1w';
  }
}

export function getStyleTimeframes(
  style: HmTradingStyle | undefined,
  requestedTf: HilegaTimeframe
): { mainTf: HilegaTimeframe; htfTf: HilegaTimeframe | null } {
  return {
    mainTf: requestedTf,
    htfTf: style ? getHigherTimeframeFor(requestedTf) : null,
  };
}

/**
 * Strips synthetic zero-volume post-close settlement ticks (e.g. Yahoo Finance's flat
 * 15:30 IST bar where O=H=L=C and volume=0) on intraday intervals so they cannot trigger
 * phantom signals or overwrite real intraday entry timestamps.
 */
export function stripSyntheticIntradayCloseBars<
  T extends { timestamp: number; open: number; high: number; low: number; close: number; volume: number },
>(bars: T[], tf: HilegaTimeframe): T[] {
  if (tf !== '5m' && tf !== '15m' && tf !== '1h') return bars;
  if (bars.length === 0) return bars;
  const EOD_MINS = 15 * 60 + 30;
  const filtered = bars.filter((b) => {
    const ms = b.timestamp > 1e12 ? b.timestamp : b.timestamp * 1000;
    const ist = new Date(ms + IST_OFFSET_MS);
    const totalMins = ist.getUTCHours() * 60 + ist.getUTCMinutes();
    const isFlatPostCloseTick =
      totalMins >= EOD_MINS &&
      (!Number.isFinite(b.volume) || b.volume <= 0) &&
      Math.abs(b.high - b.low) < 1e-6;
    return !isFlatPostCloseTick;
  });
  return filtered.length >= 35 ? filtered : bars;
}

/**
 * Returns the timestamp of the first contiguous bar where the latest active signal fired,
 * avoiding stamping active signals with the session's final candle when scanned after hours.
 */
export function findActiveSignalTriggerTimestamp(
  bars: Array<{ timestamp: number }>,
  series: Array<HilegaMilegaBarPoint | null | undefined>
): number | undefined {
  const lastIdx = Math.min(bars.length, series.length) - 1;
  if (lastIdx < 0) return undefined;
  const latestSnap = series[lastIdx]?.snapshot;
  const lastTs = bars[lastIdx]?.timestamp;
  if (!latestSnap || latestSnap.signal === 'NEUTRAL' || latestSnap.signal === 'SQUEEZE_SKIP') {
    return lastTs;
  }
  let triggerIdx = lastIdx;
  while (triggerIdx > 0) {
    const prevSig = series[triggerIdx - 1]?.snapshot?.signal;
    if (prevSig === latestSnap.signal) {
      triggerIdx--;
    } else {
      break;
    }
  }
  return bars[triggerIdx]?.timestamp ?? lastTs;
}

function toHmBars(
  bars: Array<{
    timestamp: number;
    open: number;
    high: number;
    low: number;
    close: number;
    volume: number;
  }>
): OhlcvBar[] {
  return bars.map((b) => ({
    time: Math.floor((b.timestamp > 1e12 ? b.timestamp : b.timestamp * 1000) / 1000),
    timestamp: b.timestamp > 1e12 ? b.timestamp : b.timestamp * 1000,
    open: b.open,
    high: b.high,
    low: b.low,
    close: b.close,
    volume: b.volume,
  }));
}

interface CachedRowEntry {
  expiresAtMs: number;
  row: HilegaMilegaScanRow;
}

const ROW_CACHE_PATH = path.resolve(process.cwd(), 'server', '.cache', 'hm_row_cache.json');
const MAX_DISK_CACHE_ROWS = 4500;
const rowCache = new Map<string, CachedRowEntry>();
let diskCacheLoaded = false;
let diskFlushTimer: ReturnType<typeof setTimeout> | null = null;

function rowCacheKey(
  ticker: string,
  tf: HilegaTimeframe,
  htfTf: HilegaTimeframe | null,
  mode: HilegaSensitivityMode,
  style: HmTradingStyle | undefined,
  gateMode: HmGateMode
): string {
  return `${ticker.trim().toUpperCase()}|${tf}|${htfTf ?? 'NONE'}|${mode}|${style ?? 'NONE'}|${gateMode}`;
}

function getHmTtlMs(tf: HilegaTimeframe): number {
  if (tf === '5m' || tf === '15m') return 5 * 60_000;
  if (tf === '1h') return 15 * 60_000;
  return 60 * 60_000;
}

function loadRowCacheOnce(): void {
  if (diskCacheLoaded || process.env.NODE_TEST_CONTEXT) return;
  diskCacheLoaded = true;
  try {
    if (!fs.existsSync(ROW_CACHE_PATH)) return;
    const raw = fs.readFileSync(ROW_CACHE_PATH, 'utf8');
    const parsed = JSON.parse(raw) as Record<string, CachedRowEntry>;
    const now = Date.now();
    for (const [k, entry] of Object.entries(parsed)) {
      if (entry && typeof entry.expiresAtMs === 'number' && entry.expiresAtMs > now && entry.row) {
        rowCache.set(k, entry);
      }
    }
  } catch {
    // ignore corrupt disk cache
  }
}

function scheduleDiskCacheFlush(): void {
  if (process.env.NODE_TEST_CONTEXT || diskFlushTimer) return;
  diskFlushTimer = setTimeout(() => {
    diskFlushTimer = null;
    try {
      const now = Date.now();
      const obj: Record<string, CachedRowEntry> = {};
      let kept = 0;
      for (const [k, entry] of rowCache.entries()) {
        if (entry.expiresAtMs <= now) {
          rowCache.delete(k);
          continue;
        }
        obj[k] = entry;
        kept++;
        if (kept >= MAX_DISK_CACHE_ROWS) break;
      }
      fs.mkdirSync(path.dirname(ROW_CACHE_PATH), { recursive: true });
      fs.writeFileSync(ROW_CACHE_PATH, JSON.stringify(obj), 'utf8');
    } catch {
      // non-fatal disk cache write failure
    }
  }, 2000);
}

export function sortHilegaScanRows(
  rows: HilegaMilegaScanRow[],
  style?: HmTradingStyle
): HilegaMilegaScanRow[] {
  return [...rows].sort((a, b) => {
    if (style) {
      const aQ = a.sevenStar?.qualified ? 1 : 0;
      const bQ = b.sevenStar?.qualified ? 1 : 0;
      if (aQ !== bQ) return bQ - aQ;
      const aS = a.sevenStar?.finalStars ?? 0;
      const bS = b.sevenStar?.finalStars ?? 0;
      if (aS !== bS) return bS - aS;
    }
    const aAct = a.signal !== 'NEUTRAL' && a.signal !== 'SQUEEZE_SKIP' ? 1 : 0;
    const bAct = b.signal !== 'NEUTRAL' && b.signal !== 'SQUEEZE_SKIP' ? 1 : 0;
    if (aAct !== bAct) return bAct - aAct;
    return b.score - a.score;
  });
}

export function filterLiquidStocksForHm(
  stocks: StockRecord[],
  skipIlliquid: boolean
): { eligible: StockRecord[]; skippedCount: number } {
  if (!skipIlliquid) {
    return { eligible: stocks, skippedCount: 0 };
  }
  const eligible: StockRecord[] = [];
  let skippedCount = 0;
  for (const s of stocks) {
    const cmp = Number(s.cmp);
    // Skip clearly illiquid/sub-₹10 penny names when liquidity filter is enabled
    if (Number.isFinite(cmp) && cmp > 0 && cmp < 10) {
      skippedCount++;
      continue;
    }
    eligible.push(s);
  }
  return { eligible, skippedCount };
}

export function buildSectorRrgMap(stocks: StockRecord[]): Map<string, HmRrgQuadrant> {
  const map = new Map<string, HmRrgQuadrant>();
  if (!Array.isArray(stocks) || stocks.length === 0) return map;
  try {
    const rankings = computeSectorRankings(stocks);
    for (const item of rankings) {
      const quad = normalizeRrgQuadrant(item.quadrant);
      if (quad && item.sector) {
        map.set(item.sector.trim().toLowerCase(), quad);
      }
    }
  } catch {
    // non-fatal: return empty map so intel falls back to neutral RRG weight
  }
  return map;
}

export function lookupSectorRrg(
  map: Map<string, HmRrgQuadrant>,
  sector?: string | null
): HmRrgQuadrant | null {
  const key = getDisplaySector(sector).trim().toLowerCase();
  return map.get(key) ?? null;
}

function attachHmIntelToRow(
  row: HilegaMilegaScanRow,
  sectorRrgMap: Map<string, HmRrgQuadrant>,
  rawSector?: string | null
): HilegaMilegaScanRow {
  const rrgQuadrant =
    lookupSectorRrg(sectorRrgMap, rawSector ?? row.sector) ??
    lookupSectorRrg(sectorRrgMap, row.sector);
  const side = hmSignalToIntelSide(row.signal);
  const intel = evaluateHmIntel({
    side,
    vgmScore: Number.isFinite(row.vgmScore) ? row.vgmScore : null,
    vgmGrade: row.vgmGrade || null,
    rrgQuadrant,
    sector: row.sector || 'Diversified',
  });
  return {
    ...row,
    rrgQuadrant,
    intel,
  };
}

export interface HilegaCachedScanResponse {
  ok: true;
  universe?: HilegaUniverse;
  timeframe: HilegaTimeframe;
  mode: HilegaSensitivityMode;
  style?: HmTradingStyle;
  gateMode: HmGateMode;
  rows: HilegaMilegaScanRow[];
  missingTickers: string[];
  staleTickers: string[];
  savedCount: number;
  totalUniverseCount: number;
  cachedAtIso: string | null;
  generatedAtIso: string;
}

/**
 * Instant DB-only lookup for saved Hilega-Milega scan rows (0 broker/network API calls).
 * Recomputes live VGM + RRG intel in memory so sector rotation stays fresh with zero API waste.
 */
export function getCachedHilegaScanRows(params: {
  stocks: StockRecord[];
  allStocks?: StockRecord[];
  universe?: HilegaUniverse;
  timeframe: HilegaTimeframe;
  mode?: HilegaSensitivityMode;
  style?: HmTradingStyle;
  gateMode?: HmGateMode;
  skipIlliquid?: boolean;
  customDbPath?: string;
}): HilegaCachedScanResponse {
  loadRowCacheOnce();
  const rawTf: HilegaTimeframe = (['5m', '15m', '1h', '1d', '1w', '1M'].includes(params.timeframe)
    ? params.timeframe
    : '1d') as HilegaTimeframe;
  const { mainTf, htfTf } = getStyleTimeframes(params.style, rawTf);
  const tf = mainTf;
  const mode = normalizeHilegaMode(params.mode);
  const style = params.style;
  const gateMode: HmGateMode =
    params.gateMode === 'ALLOW_EARLY_TURN' ? 'ALLOW_EARLY_TURN' : 'STRICT_50';
  const universe: HilegaUniverse = params.universe ?? 'CUSTOM';
  const skipIlliquid = params.skipIlliquid ?? universe === 'ALL_NSE';
  const { eligible } = filterLiquidStocksForHm(params.stocks.slice(0, 2600), skipIlliquid);

  const sectorRrgMap = buildSectorRrgMap(
    params.allStocks && params.allStocks.length > 0 ? params.allStocks : params.stocks
  );

  const dbMap = process.env.NODE_TEST_CONTEXT && !params.customDbPath
    ? new Map<string, HmCachedScanDbRecord<HilegaMilegaScanRow>>()
    : getHmScanRowsForConfig<HilegaMilegaScanRow>({
        timeframe: tf,
        htfTf: htfTf ?? 'NONE',
        mode,
        style: style ?? 'NONE',
        gateMode,
        customPath: params.customDbPath,
      });

  const nowMs = Date.now();
  const rows: HilegaMilegaScanRow[] = [];
  const missingTickers: string[] = [];
  const staleTickers: string[] = [];
  let latestScannedMs = 0;

  for (const s of eligible) {
    const tickerUp = s.ticker.toUpperCase();
    const key = rowCacheKey(tickerUp, tf, htfTf, mode, style, gateMode);
    const dbRec = dbMap.get(tickerUp);
    const memHit = rowCache.get(key);
    const baseRow = dbRec?.row ?? memHit?.row ?? null;
    const expiresAtMs = dbRec?.expiresAtMs ?? memHit?.expiresAtMs ?? 0;
    const scannedAtMs = dbRec?.scannedAtMs ?? 0;

    if (!baseRow) {
      missingTickers.push(tickerUp);
      continue;
    }

    if (scannedAtMs > latestScannedMs) latestScannedMs = scannedAtMs;
    if (expiresAtMs <= nowMs) {
      staleTickers.push(tickerUp);
    }

    // Keep memory cache warm from DB
    if (!memHit && dbRec) {
      rowCache.set(key, { expiresAtMs: dbRec.expiresAtMs, row: baseRow });
    }

    rows.push(
      attachHmIntelToRow(
        {
          ...baseRow,
          vgmScore: Number.isFinite(s.vgmScore) ? s.vgmScore : baseRow.vgmScore,
          vgmGrade: s.vgmGrade || baseRow.vgmGrade,
        },
        sectorRrgMap,
        s.sector
      )
    );
  }

  return {
    ok: true,
    universe,
    timeframe: tf,
    mode,
    style,
    gateMode,
    rows: sortHilegaScanRows(rows, style),
    missingTickers,
    staleTickers,
    savedCount: rows.length,
    totalUniverseCount: eligible.length,
    cachedAtIso: latestScannedMs > 0 ? new Date(latestScannedMs).toISOString() : null,
    generatedAtIso: new Date().toISOString(),
  };
}

/**
 * Seeds rows hydrated from Firestore back into the server SQLite + memory cache
 * so restarts or container resets never trigger duplicate broker API scans.
 */
export function seedHilegaScanCacheRows(params: {
  rows: HilegaMilegaScanRow[];
  timeframe: HilegaTimeframe;
  mode?: HilegaSensitivityMode;
  style?: HmTradingStyle;
  gateMode?: HmGateMode;
  savedAtMs?: number;
  customDbPath?: string;
}): { seeded: number } {
  if (!Array.isArray(params.rows) || params.rows.length === 0) return { seeded: 0 };
  const rawTf: HilegaTimeframe = (['5m', '15m', '1h', '1d', '1w', '1M'].includes(params.timeframe)
    ? params.timeframe
    : '1d') as HilegaTimeframe;
  const { mainTf, htfTf } = getStyleTimeframes(params.style, rawTf);
  const tf = mainTf;
  const mode = normalizeHilegaMode(params.mode);
  const style = params.style;
  const gateMode: HmGateMode =
    params.gateMode === 'ALLOW_EARLY_TURN' ? 'ALLOW_EARLY_TURN' : 'STRICT_50';
  const scannedAtMs =
    typeof params.savedAtMs === 'number' && Number.isFinite(params.savedAtMs) && params.savedAtMs > 0
      ? params.savedAtMs
      : Date.now();
  const expiresAtMs = getMarketAwareExpiryMs(getHmTtlMs(tf), scannedAtMs);

  const dbEntries: Array<HmCachedScanDbRecord<HilegaMilegaScanRow>> = [];
  for (const r of params.rows) {
    if (!r || typeof r.ticker !== 'string' || !r.ticker.trim()) continue;
    const tickerUp = r.ticker.trim().toUpperCase();
    const key = rowCacheKey(tickerUp, tf, htfTf, mode, style, gateMode);
    rowCache.set(key, { expiresAtMs, row: r });
    dbEntries.push({
      ticker: tickerUp,
      timeframe: tf,
      htfTf: htfTf ?? 'NONE',
      mode,
      style: style ?? 'NONE',
      gateMode,
      row: r,
      scannedAtMs,
      expiresAtMs,
      lastBarTs: typeof r.lastBarTimestamp === 'number' ? r.lastBarTimestamp : null,
      dataSource: r.dataSource ?? null,
    });
  }

  if (dbEntries.length > 0 && (!process.env.NODE_TEST_CONTEXT || params.customDbPath)) {
    upsertHmScanRows(dbEntries, params.customDbPath);
  }
  return { seeded: dbEntries.length };
}

export async function scanHilegaMilegaUniverse(params: {
  stocks: StockRecord[];
  allStocks?: StockRecord[];
  universe?: HilegaUniverse;
  timeframe: HilegaTimeframe;
  mode?: HilegaSensitivityMode;
  style?: HmTradingStyle;
  gateMode?: HmGateMode;
  brokerMeta?: FnoBrokerMeta;
  forceRefresh?: boolean;
  skipIlliquid?: boolean;
  offset?: number;
  limit?: number;
  above200DmaPct?: number | null;
  indiaVix?: number | null;
  fiiStance?: 'RISK_ON_BULLISH' | 'DEFENSIVE_BEARISH' | 'HEDGED_NEUTRAL' | null;
  niftyAbove200Dma?: boolean | null;
  macroCycle?: MacroCycleSnapshot | null;
  customDbPath?: string;
}): Promise<HilegaMilegaScanResponse> {
  loadRowCacheOnce();

  const sectorRrgMap = buildSectorRrgMap(
    params.allStocks && params.allStocks.length > 0 ? params.allStocks : params.stocks
  );

  const rawTf: HilegaTimeframe = (['5m', '15m', '1h', '1d', '1w', '1M'].includes(params.timeframe)
    ? params.timeframe
    : '1d') as HilegaTimeframe;
  const { mainTf, htfTf } = getStyleTimeframes(params.style, rawTf);
  const tf = mainTf;
  const mode = normalizeHilegaMode(params.mode);
  const style = params.style;
  const gateMode: HmGateMode =
    params.gateMode === 'ALLOW_EARLY_TURN' ? 'ALLOW_EARLY_TURN' : 'STRICT_50';

  const universe: HilegaUniverse = params.universe ?? 'CUSTOM';
  const skipIlliquid = params.skipIlliquid ?? universe === 'ALL_NSE';
  const { eligible, skippedCount } = filterLiquidStocksForHm(
    params.stocks.slice(0, 2600),
    skipIlliquid
  );

  const totalUniverseCount = eligible.length;
  const offset = Math.max(0, Math.min(totalUniverseCount, Math.floor(params.offset ?? 0)));
  const rawLimit =
    typeof params.limit === 'number' && Number.isFinite(params.limit) && params.limit > 0
      ? Math.floor(params.limit)
      : totalUniverseCount;
  const limit = Math.max(1, Math.min(2600, rawLimit));
  const targets = eligible.slice(offset, offset + limit);
  const nextOffset = offset + targets.length;
  const hasMore = nextOffset < totalUniverseCount;

  const hasLiveBroker = Boolean(
    params.brokerMeta?.accessToken || params.brokerMeta?.dataAccessToken
  );
  const batchSize = hasLiveBroker ? 3 : 12;
  const ttlMs = getHmTtlMs(tf);
  const nowMs = Date.now();

  const dbMap =
    !params.forceRefresh && (!process.env.NODE_TEST_CONTEXT || params.customDbPath)
      ? getHmScanRowsForConfig<HilegaMilegaScanRow>({
          timeframe: tf,
          htfTf: htfTf ?? 'NONE',
          mode,
          style: style ?? 'NONE',
          gateMode,
          tickers: targets.map((s) => s.ticker),
          customPath: params.customDbPath,
        })
      : new Map<string, HmCachedScanDbRecord<HilegaMilegaScanRow>>();

  const rows: HilegaMilegaScanRow[] = [];
  const uncachedTargets: StockRecord[] = [];
  let cacheHits = 0;

  for (const s of targets) {
    const tickerUp = s.ticker.toUpperCase();
    const key = rowCacheKey(tickerUp, tf, htfTf, mode, style, gateMode);
    const dbHit = !params.forceRefresh ? dbMap.get(tickerUp) : undefined;
    const memHit = !params.forceRefresh ? rowCache.get(key) : undefined;
    const hit =
      memHit && memHit.expiresAtMs > nowMs
        ? memHit
        : dbHit && dbHit.expiresAtMs > nowMs
          ? { expiresAtMs: dbHit.expiresAtMs, row: dbHit.row }
          : undefined;
    if (hit) {
      if (!memHit) rowCache.set(key, hit);
      // Recompute VGM + RRG intel live so sector rotation stays fresh across cache hits
      const liveRow = attachHmIntelToRow(
        {
          ...hit.row,
          vgmScore: Number.isFinite(s.vgmScore) ? s.vgmScore : hit.row.vgmScore,
          vgmGrade: s.vgmGrade || hit.row.vgmGrade,
        },
        sectorRrgMap,
        s.sector
      );
      rows.push(liveRow);
      cacheHits++;
    } else {
      uncachedTargets.push(s);
    }
  }

  // Only backfill valuation percentiles for uncached INVESTMENT targets in this chunk
  let valPercentiles: Record<
    string,
    Awaited<ReturnType<typeof getOrBackfillValuationPercentiles>>[string]
  > = {};
  if (style === 'INVESTMENT' && uncachedTargets.length > 0) {
    const valSlice = uncachedTargets.slice(0, 60);
    recordLiveValuationSnapshots(valSlice);
    const byTicker = new Map(valSlice.map((s) => [s.ticker.toUpperCase(), s]));
    valPercentiles = await getOrBackfillValuationPercentiles({
      tickers: valSlice.map((s) => s.ticker),
      stocksByTicker: byTicker,
    }).catch(() => ({}));
  }

  const expiresAtMs = getMarketAwareExpiryMs(ttlMs);

  for (let i = 0; i < uncachedTargets.length; i += batchSize) {
    const chunk = uncachedTargets.slice(i, i + batchSize);
    const results = await Promise.all(
      chunk.map(async (s) => {
        try {
          const liveLtp = Number.isFinite(s.cmp) && s.cmp > 0 ? s.cmp : undefined;
          const [chart, htfChart] = await Promise.all([
            getChartOhlcvDataset({
              symbol: s.ticker,
              interval: tf as ChartInterval,
              brokerMeta: params.brokerMeta,
              priority: 'BULK_SCAN',
              liveLtp,
            }),
            htfTf
              ? getChartOhlcvDataset({
                  symbol: s.ticker,
                  interval: htfTf as ChartInterval,
                  brokerMeta: params.brokerMeta,
                  priority: 'BULK_SCAN',
                  liveLtp,
                }).catch(() => null)
              : Promise.resolve(null),
          ]);
          const mainBarsRaw = stripSyntheticIntradayCloseBars(chart.bars, tf);
          const htfBarsRaw =
            htfChart && htfTf
              ? stripSyntheticIntradayCloseBars(htfChart.bars, htfTf)
              : undefined;
          const series = evaluateHilegaMilegaSeries(mainBarsRaw, { mode });
          const snap = series[series.length - 1]?.snapshot ?? null;
          if (!snap) return null;
          const lastBarTimestamp = mainBarsRaw[mainBarsRaw.length - 1]?.timestamp;
          const signalTriggerTimestamp = findActiveSignalTriggerTimestamp(mainBarsRaw, series);

          let sevenStar: Hm7StarResult | undefined;
          if (style) {
            const tickerUp = s.ticker.toUpperCase();
            const ey =
              s.earningsYieldPct > 0
                ? s.earningsYieldPct
                : s.trailingPe > 0
                  ? (1 / s.trailingPe) * 100
                  : null;
            sevenStar = evaluateHm7StarSetup({
              style,
              gateMode,
              mainBars: toHmBars(mainBarsRaw),
              htfBars: htfBarsRaw ? toHmBars(htfBarsRaw) : undefined,
              deliveryPct: Number.isFinite(s.deliveryPct) ? s.deliveryPct : null,
              high52w: Number.isFinite(s.high52w) ? s.high52w : null,
              low52w: Number.isFinite(s.low52w) ? s.low52w : null,
              rsOutperforming: Number.isFinite(s.change1mPct) ? s.change1mPct >= 2 : null,
              earningsGrowthPct: Number.isFinite(s.epsGrowthPct) ? s.epsGrowthPct : null,
              above200DmaPct: params.above200DmaPct ?? null,
              indiaVix: params.indiaVix ?? null,
              fiiStance: params.fiiStance ?? null,
              niftyAbove200Dma: params.niftyAbove200Dma ?? null,
              realValuation: valPercentiles[tickerUp] ?? null,
              beerRatio:
                style === 'INVESTMENT'
                  ? computeBeerRatio(params.macroCycle?.india10yYieldPct ?? null, ey)
                  : null,
              macroCycle: params.macroCycle ?? null,
            });
          }

          const baseRow: HilegaMilegaScanRow = {
            ...snap,
            ticker: s.ticker,
            name: s.name,
            sector: s.sector || 'Diversified',
            cmp: Number.isFinite(s.cmp) && s.cmp > 0 ? s.cmp : snap.entryPrice,
            change1dPct: Number.isFinite(s.change1dPct) ? s.change1dPct : 0,
            vgmScore: Number.isFinite(s.vgmScore) ? s.vgmScore : 50,
            vgmGrade: s.vgmGrade || 'C',
            timeframe: tf,
            dataSource: chart.dataSource,
            lastBarTimestamp,
            signalTriggerTimestamp,
            sevenStar,
          };
          const row = attachHmIntelToRow(baseRow, sectorRrgMap, s.sector);

          const key = rowCacheKey(s.ticker, tf, htfTf, mode, style, gateMode);
          rowCache.set(key, { expiresAtMs, row: baseRow });
          return { liveRow: row, baseRow };
        } catch {
          return null;
        }
      })
    );
    const dbBatch: Array<HmCachedScanDbRecord<HilegaMilegaScanRow>> = [];
    const scannedAtMs = Date.now();
    for (const r of results) {
      if (!r) continue;
      rows.push(r.liveRow);
      dbBatch.push({
        ticker: r.baseRow.ticker.toUpperCase(),
        timeframe: tf,
        htfTf: htfTf ?? 'NONE',
        mode,
        style: style ?? 'NONE',
        gateMode,
        row: r.baseRow,
        scannedAtMs,
        expiresAtMs,
        lastBarTs:
          typeof r.baseRow.lastBarTimestamp === 'number'
            ? r.baseRow.lastBarTimestamp
            : null,
        dataSource: r.baseRow.dataSource ?? null,
      });
    }
    if (dbBatch.length > 0 && (!process.env.NODE_TEST_CONTEXT || params.customDbPath)) {
      try {
        upsertHmScanRows(dbBatch, params.customDbPath);
      } catch {
        // non-fatal SQLite persist error
      }
    }
  }

  if (uncachedTargets.length > 0) {
    scheduleDiskCacheFlush();
  }

  const sortedRows = sortHilegaScanRows(rows, style);

  return {
    ok: true,
    universe,
    timeframe: tf,
    mode,
    style,
    gateMode,
    scannedCount: targets.length,
    totalUniverseCount,
    offset,
    limit,
    hasMore,
    nextOffset,
    cacheHits,
    skippedIlliquidCount: skippedCount,
    rows: sortedRows,
    generatedAtIso: new Date().toISOString(),
    cached: uncachedTargets.length === 0 && targets.length > 0,
  };
}
