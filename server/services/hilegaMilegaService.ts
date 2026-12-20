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

function brokerCacheTag(brokerMeta?: FnoBrokerMeta): string {
  const bId = brokerMeta?.brokerId || brokerMeta?.dataBrokerId || 'PUBLIC';
  const hasTok = Boolean(brokerMeta?.accessToken || brokerMeta?.dataAccessToken);
  return hasTok ? `LIVE_${bId}` : 'PUB';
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

export async function scanHilegaMilegaUniverse(params: {
  stocks: StockRecord[];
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
}): Promise<HilegaMilegaScanResponse> {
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
  const batchSize = hasLiveBroker ? 6 : 18;
  const bTag = brokerCacheTag(params.brokerMeta);
  const ttlMs =
    tf === '5m' || tf === '15m' ? 3 * 60_000 : tf === '1h' ? 10 * 60_000 : 30 * 60_000;
  const nowMs = Date.now();

  const rows: HilegaMilegaScanRow[] = [];
  const uncachedTargets: StockRecord[] = [];
  let cacheHits = 0;

  for (const s of targets) {
    const key = `${s.ticker.toUpperCase()}|${tf}|${htfTf ?? 'NONE'}|${mode}|${style ?? 'NONE'}|${gateMode}|${bTag}`;
    const hit = !params.forceRefresh ? rowCache.get(key) : undefined;
    if (hit && hit.expiresAtMs > nowMs) {
      rows.push(hit.row);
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
          const [chart, htfChart] = await Promise.all([
            getChartOhlcvDataset({
              symbol: s.ticker,
              interval: tf as ChartInterval,
              brokerMeta: params.brokerMeta,
            }),
            htfTf
              ? getChartOhlcvDataset({
                  symbol: s.ticker,
                  interval: htfTf as ChartInterval,
                  brokerMeta: params.brokerMeta,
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

          const row: HilegaMilegaScanRow = {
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

          const key = `${s.ticker.toUpperCase()}|${tf}|${htfTf ?? 'NONE'}|${mode}|${style ?? 'NONE'}|${gateMode}|${bTag}`;
          rowCache.set(key, { expiresAtMs, row });
          return row;
        } catch {
          return null;
        }
      })
    );
    for (const r of results) {
      if (r) rows.push(r);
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
