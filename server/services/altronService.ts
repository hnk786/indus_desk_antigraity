import fs from 'node:fs';
import path from 'node:path';
import type { ChartOhlcvBar } from '../../src/types/market.ts';
import {
  computeAltronBtstSnapshot,
  computeAltronMacdSeries,
  computeAltronOverlay,
  computeAltronTrendSeries,
  normalizeAltronParams,
  resampleBarsTo3m,
  resampleBarsTo4hIst,
  type AltronBtstSnapshot,
  type AltronMtfBundle,
  type AltronParams,
  type AltronStarBreakdown,
  type AltronTrendVal,
} from '../engines/altronEngine.ts';
import {
  runAltronMultiStarBacktestOnBars,
  type AltronMultiStarBacktestResult,
  type AltronBacktestStockInput,
} from '../engines/altronBacktester.ts';
import {
  CANONICAL_SECTOR_INDICES,
  resolveSectorIndexForStock,
} from '../engines/nseSectorIndexMap.ts';
import { getChartOhlcvDataset } from './chartDataService.ts';

export interface BrokerHeaderMeta {
  brokerId?: string;
  apiKey?: string;
  accessToken?: string;
  clientId?: string;
}

const IST_OFFSET_MS = 330 * 60_000;

export function isNseMarketOpenIst(nowMs = Date.now()): boolean {
  const ist = new Date(nowMs + IST_OFFSET_MS);
  const day = ist.getUTCDay();
  if (day === 0 || day === 6) return false;
  const mins = ist.getUTCHours() * 60 + ist.getUTCMinutes();
  // NSE regular hours 09:15-15:30 IST (+5m buffer for closing print settlement)
  return mins >= 555 && mins <= 935;
}

export function getNextMarketOpenEpochMs(nowMs = Date.now()): number {
  const ist = new Date(nowMs + IST_OFFSET_MS);
  const day = ist.getUTCDay();
  const mins = ist.getUTCHours() * 60 + ist.getUTCMinutes();
  let addDays = 0;
  if (day === 6) {
    addDays = 2;
  } else if (day === 0) {
    addDays = 1;
  } else if (mins > 935) {
    addDays = day === 5 ? 3 : 1;
  }
  const targetIstMs = Date.UTC(
    ist.getUTCFullYear(),
    ist.getUTCMonth(),
    ist.getUTCDate() + addDays,
    9,
    14,
    0,
    0
  );
  return targetIstMs - IST_OFFSET_MS;
}

export function getLastMarketCloseEpochMs(nowMs = Date.now()): number {
  const ist = new Date(nowMs + IST_OFFSET_MS);
  const day = ist.getUTCDay();
  const mins = ist.getUTCHours() * 60 + ist.getUTCMinutes();
  let subDays = 0;
  if (day === 6) {
    subDays = 1;
  } else if (day === 0) {
    subDays = 2;
  } else if (mins < 555) {
    subDays = day === 1 ? 3 : 1;
  }
  const targetIstMs = Date.UTC(
    ist.getUTCFullYear(),
    ist.getUTCMonth(),
    ist.getUTCDate() - subDays,
    15,
    35,
    0,
    0
  );
  return targetIstMs - IST_OFFSET_MS;
}

/**
 * Checks cache freshness against liveTtlMs during NSE hours,
 * or freezes EOD data after 15:35 IST until next weekday market open.
 */
export function isCacheFreshMarketAware(
  fetchedAtMs: number,
  liveTtlMs: number,
  nowMs = Date.now()
): boolean {
  if (!Number.isFinite(fetchedAtMs) || fetchedAtMs <= 0) return false;
  if (isNseMarketOpenIst(nowMs)) {
    return nowMs - fetchedAtMs < liveTtlMs;
  }
  const lastCloseMs = getLastMarketCloseEpochMs(nowMs);
  // Wait 25 min after 15:35 IST close before freezing EOD cache so feeds settle final candles
  const eodSettleMs = lastCloseMs + 25 * 60_000;
  if (nowMs >= eodSettleMs && fetchedAtMs >= eodSettleMs) {
    return true;
  }
  return nowMs - fetchedAtMs < liveTtlMs;
}

/**
 * During market hours (Mon-Fri 09:15-15:35 IST), expires after liveTtlMs.
 * Outside market hours, freezes cache until next weekday 09:14 IST market open.
 */
export function getMarketAwareExpiryMs(liveTtlMs: number, nowMs = Date.now()): number {
  if (isNseMarketOpenIst(nowMs)) {
    return nowMs + liveTtlMs;
  }
  const nextOpenMs = getNextMarketOpenEpochMs(nowMs);
  return nextOpenMs > nowMs ? nextOpenMs : nowMs + Math.min(liveTtlMs, 60_000);
}

const MTF_CACHE_TTL_MS = 2 * 60 * 1000;
const mtfCache = new Map<string, { expiresAt: number; bundle: AltronMtfBundle; bars15m: ChartOhlcvBar[] }>();

const BENCHMARK_CACHE_TTL_MS = 2 * 60 * 1000;
const DAILY_CACHE_TTL_MS = 4 * 60 * 60 * 1000;
const benchmarkCache = new Map<string, { expiresAt: number; bars: ChartOhlcvBar[]; dataSource: string }>();

function resampleBarsTo1hIst(bars15m: ChartOhlcvBar[]): ChartOhlcvBar[] {
  if (bars15m.length === 0) return [];
  const out: ChartOhlcvBar[] = [];
  let curBucketKey = '';
  let curBar: ChartOhlcvBar | null = null;

  for (const b of bars15m) {
    const utcMs = b.timestamp > 1e12 ? b.timestamp : b.timestamp * 1000;
    const ist = new Date(utcMs + 330 * 60_000);
    const y = ist.getUTCFullYear();
    const m = ist.getUTCMonth();
    const d = ist.getUTCDate();
    const mins = ist.getUTCHours() * 60 + ist.getUTCMinutes();
    // NSE 1H candles start at 09:15 (555m) in 60-minute blocks
    const bucketIdx = Math.floor(Math.max(0, mins - 555) / 60);
    const key = `${y}-${m}-${d}|${bucketIdx}`;

    if (key !== curBucketKey || !curBar) {
      if (curBar) out.push(curBar);
      curBucketKey = key;
      curBar = {
        timestamp: b.timestamp,
        open: b.open,
        high: b.high,
        low: b.low,
        close: b.close,
        volume: b.volume ?? 0,
      };
    } else {
      curBar.high = Math.max(curBar.high, b.high);
      curBar.low = Math.min(curBar.low, b.low);
      curBar.close = b.close;
      curBar.volume = (curBar.volume ?? 0) + (b.volume ?? 0);
    }
  }
  if (curBar) out.push(curBar);
  return out;
}

function latestVal(series: Array<{ val: AltronTrendVal }>, usePrevConfirmed: boolean): AltronTrendVal | null {
  if (series.length === 0) return null;
  if (usePrevConfirmed && series.length >= 2) {
    return series[series.length - 2].val;
  }
  return series[series.length - 1].val;
}

function cacheKeyForBroker(brokerMeta?: BrokerHeaderMeta): string {
  if (!brokerMeta?.brokerId || (!brokerMeta.accessToken && !brokerMeta.apiKey)) return 'YAHOO';
  return `${brokerMeta.brokerId}`;
}

async function getCachedSeriesBars(params: {
  symbol: string;
  interval: '15m' | '1h' | '1d';
  range: string;
  brokerMeta?: BrokerHeaderMeta;
}): Promise<{ bars: ChartOhlcvBar[]; dataSource: string }> {
  const key = `${params.symbol.toUpperCase()}|${params.interval}|${params.range}|${cacheKeyForBroker(params.brokerMeta)}`;
  const hit = benchmarkCache.get(key);
  if (hit && hit.expiresAt > Date.now()) {
    return { bars: hit.bars, dataSource: hit.dataSource };
  }
  try {
    const ds = await getChartOhlcvDataset({
      symbol: params.symbol,
      interval: params.interval,
      range: params.range,
      includeNifty: false,
      brokerMeta: params.brokerMeta,
      priority: 'BULK_SCAN',
    });
    const expiresAt =
      params.interval === '1d'
        ? Math.max(Date.now() + DAILY_CACHE_TTL_MS, getMarketAwareExpiryMs(DAILY_CACHE_TTL_MS))
        : getMarketAwareExpiryMs(BENCHMARK_CACHE_TTL_MS);
    const entry = {
      expiresAt,
      bars: ds.bars ?? [],
      dataSource: ds.dataSource ?? 'YAHOO_DELAYED',
    };
    benchmarkCache.set(key, entry);
    if (benchmarkCache.size > 4000) {
      const oldest = benchmarkCache.keys().next().value;
      if (oldest) benchmarkCache.delete(oldest);
    }
    return { bars: entry.bars, dataSource: entry.dataSource };
  } catch {
    return { bars: [], dataSource: 'YAHOO_DELAYED' };
  }
}

export async function getAltronMtfBundleWithBars(params: {
  symbol: string;
  sector?: string;
  autoSector?: boolean;
  stFactor?: number;
  stLen?: number;
  includeLowerTfs?: boolean;
  brokerMeta?: BrokerHeaderMeta;
}): Promise<{ bundle: AltronMtfBundle; bars15m: ChartOhlcvBar[] }> {
  const sym = params.symbol.trim().toUpperCase();
  const stFactor = Number.isFinite(params.stFactor) ? Math.min(10, Math.max(0.5, Number(params.stFactor))) : 3.0;
  const stLen = Number.isFinite(params.stLen) ? Math.min(100, Math.max(1, Math.round(Number(params.stLen)))) : 10;
  const includeLower = params.includeLowerTfs !== false;
  const autoSector = params.autoSector !== false;
  const sectorSpec = autoSector ? resolveSectorIndexForStock(params.sector, sym) : null;
  const secKey = sectorSpec?.indexSymbol ?? 'NONE';

  const cacheKey = `${sym}|${secKey}|${stFactor}|${stLen}|${includeLower ? 'full' : 'core'}|${cacheKeyForBroker(params.brokerMeta)}`;
  const cached = mtfCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return { bundle: cached.bundle, bars15m: cached.bars15m };
  }

  const brokerMeta = params.brokerMeta;
  const reqs = [
    getCachedSeriesBars({ symbol: sym, interval: '15m', range: '59d', brokerMeta }),
    getCachedSeriesBars({ symbol: sym, interval: '1d', range: '1y', brokerMeta }),
    ...(includeLower
      ? [
          getCachedSeriesBars({ symbol: sym, interval: '1h', range: '3mo', brokerMeta }),
          getChartOhlcvDataset({ symbol: sym, interval: '1w', range: '3y', includeNifty: false, brokerMeta, priority: 'BULK_SCAN' }),
          getChartOhlcvDataset({ symbol: sym, interval: '5m', range: '5d', includeNifty: false, brokerMeta, priority: 'BULK_SCAN' }),
          getChartOhlcvDataset({ symbol: sym, interval: '1m', range: '1d', includeNifty: false, brokerMeta, priority: 'BULK_SCAN' }),
        ]
      : []),
  ];

  const [settled, nifty15Res, nifty1dRes, sector15Res] = await Promise.all([
    Promise.allSettled(reqs),
    getCachedSeriesBars({ symbol: 'NIFTY 50', interval: '15m', range: '59d', brokerMeta }),
    getCachedSeriesBars({ symbol: 'NIFTY 50', interval: '1d', range: '1y', brokerMeta }),
    sectorSpec && sectorSpec.indexSymbol !== 'NIFTY 50'
      ? getCachedSeriesBars({ symbol: sectorSpec.indexSymbol, interval: '15m', range: '59d', brokerMeta })
      : Promise.resolve({ bars: [] as ChartOhlcvBar[], dataSource: 'NONE' }),
  ]);

  const getBars = (idx: number): ChartOhlcvBar[] => {
    const r = settled[idx];
    return r && r.status === 'fulfilled' && Array.isArray(r.value.bars) ? r.value.bars : [];
  };

  const bars15m = getBars(0);
  const bars1d = getBars(1);
  const bars1h = includeLower ? getBars(2) : resampleBarsTo1hIst(bars15m);
  const bars1w = includeLower ? getBars(3) : [];
  const bars5m = includeLower ? getBars(4) : [];
  const bars1m = includeLower ? getBars(5) : [];

  const bars4h = resampleBarsTo4hIst(bars1h);
  const bars3m = resampleBarsTo3m(bars1m);

  const tf15m = computeAltronTrendSeries(bars15m, stFactor, stLen);
  const tf1h = computeAltronTrendSeries(bars1h, stFactor, stLen);
  const tf4h = computeAltronTrendSeries(bars4h, stFactor, stLen);
  const tf1d = computeAltronTrendSeries(bars1d, stFactor, stLen);
  const tf1w = computeAltronTrendSeries(bars1w, stFactor, stLen);
  const tf5m = computeAltronTrendSeries(bars5m, stFactor, stLen);
  const tf3m = computeAltronTrendSeries(bars3m, stFactor, stLen);
  const advMacd1h = computeAltronMacdSeries(bars1h);

  const bundle: AltronMtfBundle = {
    symbol: sym,
    asOfIso: new Date().toISOString(),
    tf15m,
    tf1h,
    tf4h,
    tf1d,
    advMacd1h,
    trendTable: {
      t3m: latestVal(tf3m, false),
      t5m: latestVal(tf5m, false),
      t15m: latestVal(tf15m, false),
      t1h: latestVal(tf1h, true),
      t4h: latestVal(tf4h, true),
      t1d: latestVal(tf1d, true),
      t1w: latestVal(tf1w, true),
    },
    dailyBars: bars1d,
    weeklyBars: bars1w,
    indexBars15m: nifty15Res.bars,
    indexBars1d: nifty1dRes.bars,
    sectorBars15m: sector15Res.bars,
    sectorSymbol: sectorSpec?.indexSymbol ?? null,
    sectorName: sectorSpec?.displaySector ?? null,
  };

  mtfCache.set(cacheKey, {
    expiresAt: getMarketAwareExpiryMs(MTF_CACHE_TTL_MS),
    bundle,
    bars15m,
  });
  if (mtfCache.size > 1200) {
    const firstKey = mtfCache.keys().next().value;
    if (firstKey) mtfCache.delete(firstKey);
  }

  return { bundle, bars15m };
}

export interface AltronWatchlistScanItem {
  symbol: string;
  status: 'BUY' | 'SELL' | 'ARMED_LONG' | 'ARMED_SHORT' | 'FLAT';
  side: 'LONG' | 'SHORT';
  stars: number;
  maxStars: number;
  failedStars: string[];
  breakdown: AltronStarBreakdown;
  sectorSymbol: string | null;
  sectorName: string | null;
  t1d: AltronTrendVal;
  cmp: number;
  entry: number | null;
  sl: number | null;
  tp1: number | null;
  tp2: number | null;
  tp3: number | null;
  tp1Label?: string | null;
  tp2Label?: string | null;
  tp3Label?: string | null;
  tp1Score?: number | null;
  tp2Score?: number | null;
  tp3Score?: number | null;
  orH: number | null;
  orL: number | null;
  rsi: number | null;
  volRatio: number | null;
  positionText: string;
  asOfIso: string;
}

export async function scanWatchlistWithAltron(params: {
  tickers: string[];
  sectorByTicker?: Record<string, string>;
  altronParams?: Partial<AltronParams>;
  brokerMeta?: BrokerHeaderMeta;
}): Promise<{ items: AltronWatchlistScanItem[]; scannedCount: number; updatedAtIso: string }> {
  const uniqueTickers = Array.from(
    new Set(
      params.tickers
        .map((t) => t.trim().toUpperCase())
        .filter((t) => t.length > 0 && t.length <= 24)
    )
  ).slice(0, 45);

  const normalized = normalizeAltronParams(params.altronParams);
  const items: AltronWatchlistScanItem[] = [];
  const CONCURRENCY = 5;

  // Warm shared NIFTY 50 bars once so batch scans don't stampede
  await Promise.all([
    getCachedSeriesBars({ symbol: 'NIFTY 50', interval: '15m', range: '59d', brokerMeta: params.brokerMeta }),
    getCachedSeriesBars({ symbol: 'NIFTY 50', interval: '1d', range: '1y', brokerMeta: params.brokerMeta }),
  ]);

  for (let i = 0; i < uniqueTickers.length; i += CONCURRENCY) {
    const batch = uniqueTickers.slice(i, i + CONCURRENCY);
    const batchResults = await Promise.allSettled(
      batch.map(async (sym): Promise<AltronWatchlistScanItem | null> => {
        const sector = params.sectorByTicker?.[sym];
        const { bundle, bars15m } = await getAltronMtfBundleWithBars({
          symbol: sym,
          sector,
          autoSector: normalized.autoSector,
          stFactor: normalized.stFactor,
          stLen: normalized.stLen,
          includeLowerTfs: false,
          brokerMeta: params.brokerMeta,
        });
        if (bars15m.length < 20) return null;
        const evalRes = computeAltronOverlay(bars15m, bundle, normalized, { symbol: sym });
        const hud = evalRes.hud;
        if (!hud) return null;
        const lastBar = bars15m[bars15m.length - 1];

        const status: AltronWatchlistScanItem['status'] =
          hud.tradeDir === 1
            ? 'BUY'
            : hud.tradeDir === -1
            ? 'SELL'
            : hud.upRun === 1
            ? 'ARMED_LONG'
            : hud.dnRun === 1
            ? 'ARMED_SHORT'
            : 'FLAT';

        const failedStars: string[] = [];
        if (!hud.starBreakdown.mtf) failedStars.push('MTF');
        if (!hud.starBreakdown.trend) failedStars.push('TRD');
        if (!hud.starBreakdown.momentum) failedStars.push('MOM');
        if (!hud.starBreakdown.gapRisk) failedStars.push('GAP');
        if (!hud.starBreakdown.room) failedStars.push('ROOM');
        if (!hud.starBreakdown.context) failedStars.push('CTX');

        return {
          symbol: sym,
          status,
          side: hud.side === 1 ? 'LONG' : 'SHORT',
          stars: hud.stars,
          maxStars: 7,
          failedStars,
          breakdown: hud.starBreakdown,
          sectorSymbol: bundle.sectorSymbol ?? null,
          sectorName: bundle.sectorName ?? null,
          t1d: hud.t1d,
          cmp: lastBar.close,
          entry: hud.entry,
          sl: hud.sl,
          tp1: hud.tp1,
          tp2: hud.tp2,
          tp3: hud.tp3,
          orH: hud.orH,
          orL: hud.orL,
          rsi: hud.rsi,
          volRatio: hud.volRatio,
          positionText: hud.positionText,
          asOfIso: bundle.asOfIso,
        };
      })
    );

    for (const r of batchResults) {
      if (r.status === 'fulfilled' && r.value) {
        items.push(r.value);
      }
    }
  }

  return {
    items,
    scannedCount: items.length,
    updatedAtIso: new Date().toISOString(),
  };
}

export interface AltronServerBacktestResponse extends AltronMultiStarBacktestResult {
  dataSource: 'FYERS_LIVE' | 'YAHOO_DELAYED';
  lookbackRangeRequested: '1mo' | '59d' | '90d' | '180d';
  lookbackRangeActual: string;
  cappedByYahoo: boolean;
  sectorIndicesLoaded: string[];
  failedSymbols: string[];
  updatedAtIso: string;
}

export async function runAltronServerBacktest(params: {
  stocks: Array<{ ticker: string; sector?: string }>;
  lookbackRange?: '1mo' | '59d' | '90d' | '180d';
  capitalPerTradeInr?: number;
  segment?: 'FNO' | 'CASH';
  starTiers?: Array<7 | 6 | 5>;
  altronParams?: Partial<AltronParams>;
  brokerMeta?: BrokerHeaderMeta;
}): Promise<AltronServerBacktestResponse> {
  const uniqueMap = new Map<string, string | undefined>();
  for (const s of params.stocks) {
    const clean = s.ticker.trim().toUpperCase();
    if (clean.length > 0 && clean.length <= 24 && !uniqueMap.has(clean)) {
      uniqueMap.set(clean, s.sector);
    }
  }
  const stockList = Array.from(uniqueMap.entries())
    .slice(0, 60)
    .map(([ticker, sector]) => ({ ticker, sector }));

  const hasFyers = Boolean(
    params.brokerMeta?.brokerId === 'FYERS' &&
      (params.brokerMeta.accessToken || params.brokerMeta.apiKey)
  );
  const reqRange = params.lookbackRange ?? '59d';
  const cappedByYahoo = !hasFyers && (reqRange === '90d' || reqRange === '180d');
  const effectiveRange = cappedByYahoo ? '59d' : reqRange;
  const h1Range = effectiveRange === '180d' ? '6mo' : '3mo';

  // Fetch benchmark (NIFTY 50) + all 11 canonical NSE sector indices in parallel batches
  const [nifty15, nifty1d] = await Promise.all([
    getCachedSeriesBars({ symbol: 'NIFTY 50', interval: '15m', range: effectiveRange, brokerMeta: params.brokerMeta }),
    getCachedSeriesBars({ symbol: 'NIFTY 50', interval: '1d', range: '1y', brokerMeta: params.brokerMeta }),
  ]);

  const sectorBarsBySymbol = new Map<string, ChartOhlcvBar[]>();
  const SECTOR_CONCURRENCY = 6;
  for (let i = 0; i < CANONICAL_SECTOR_INDICES.length; i += SECTOR_CONCURRENCY) {
    const chunk = CANONICAL_SECTOR_INDICES.slice(i, i + SECTOR_CONCURRENCY);
    const settled = await Promise.allSettled(
      chunk.map((spec) =>
        getCachedSeriesBars({
          symbol: spec.indexSymbol,
          interval: '15m',
          range: effectiveRange,
          brokerMeta: params.brokerMeta,
        })
      )
    );
    settled.forEach((res, idx) => {
      const sym = chunk[idx].indexSymbol;
      if (res.status === 'fulfilled' && res.value.bars.length > 0) {
        sectorBarsBySymbol.set(sym, res.value.bars);
      }
    });
  }

  // Fetch each stock's 15m, 1h, and 1d history with bounded concurrency
  const stockInputs: AltronBacktestStockInput[] = [];
  const failedSymbols: string[] = [];
  const STOCK_CONCURRENCY = 5;
  let observedSource: 'FYERS_LIVE' | 'YAHOO_DELAYED' =
    nifty15.dataSource === 'FYERS_LIVE' ? 'FYERS_LIVE' : 'YAHOO_DELAYED';

  for (let i = 0; i < stockList.length; i += STOCK_CONCURRENCY) {
    const batch = stockList.slice(i, i + STOCK_CONCURRENCY);
    const settled = await Promise.allSettled(
      batch.map(async (item) => {
        const [r15, r1h, r1d] = await Promise.all([
          getCachedSeriesBars({
            symbol: item.ticker,
            interval: '15m',
            range: effectiveRange,
            brokerMeta: params.brokerMeta,
          }),
          getCachedSeriesBars({
            symbol: item.ticker,
            interval: '1h',
            range: h1Range,
            brokerMeta: params.brokerMeta,
          }),
          getCachedSeriesBars({
            symbol: item.ticker,
            interval: '1d',
            range: '1y',
            brokerMeta: params.brokerMeta,
          }),
        ]);
        return {
          ticker: item.ticker,
          sector: item.sector,
          bars15m: r15.bars,
          bars1h: r1h.bars,
          bars1d: r1d.bars,
          source: r15.dataSource,
        };
      })
    );

    settled.forEach((res, idx) => {
      const ticker = batch[idx].ticker;
      if (res.status === 'fulfilled' && res.value.bars15m.length >= 25) {
        if (res.value.source === 'FYERS_LIVE') observedSource = 'FYERS_LIVE';
        stockInputs.push({
          ticker: res.value.ticker,
          sector: res.value.sector,
          bars15m: res.value.bars15m,
          bars1h: res.value.bars1h,
          bars1d: res.value.bars1d,
        });
      } else {
        failedSymbols.push(ticker);
      }
    });
  }

  const bt = runAltronMultiStarBacktestOnBars({
    stocks: stockInputs,
    indexBars15m: nifty15.bars,
    indexBars1d: nifty1d.bars,
    sectorBarsBySymbol,
    capitalPerTradeInr: params.capitalPerTradeInr ?? 100_000,
    segment: params.segment === 'CASH' ? 'EQUITY' : 'FNO',
    starTiers: params.starTiers ?? [7, 6, 5],
    altronParams: {
      noRunner: true,
      useIchi: false,
      autoSector: true,
      ...params.altronParams,
    },
  });

  return {
    ...bt,
    dataSource: observedSource,
    lookbackRangeRequested: reqRange,
    lookbackRangeActual: effectiveRange,
    cappedByYahoo,
    sectorIndicesLoaded: Array.from(sectorBarsBySymbol.keys()),
    failedSymbols,
    updatedAtIso: new Date().toISOString(),
  };
}

export interface AltronOrbStarDetail {
  key: string;
  label: string;
  passed: boolean;
  detail: string;
}

export interface AltronBreakoutCandleInfo {
  timeIst: string;
  low?: number;
  high?: number;
  rangeInr: number;
  rangePct: number;
  atrMultiple: number | null;
  bodyPct: number;
  clvPct: number;
  volRatio: number | null;
  orbDistInr: number | null;
  orbDistPct: number | null;
}

export interface AltronBreakoutTelemetry {
  orbWidthPct: number | null;
  candle1: AltronBreakoutCandleInfo | null;
  candle2: AltronBreakoutCandleInfo | null;
  c2OrbWidthMultiple: number | null;
  cmpOrbDistInr: number | null;
  cmpOrbDistPct: number | null;
  cmpOrbWidthMultiple: number | null;
  followThroughLabel: 'EXPANDING' | 'CONSISTENT' | 'WICKY_REJECTION';
}

export interface AltronCombinedScanRow {
  ticker: string;
  sector: string;
  cmp: number;
  orbSide: 'LONG' | 'SHORT';
  orbStars: number;
  orbSignalState: 'ENTRY' | '2ND_CLOSE' | 'FAILED_BO' | '1ST_CLOSE' | 'SCANNING';
  reversalFlag?: string | null;
  orbMissing: string[];
  orbStarsDetail: AltronOrbStarDetail[];
  entry: number | null;
  sl: number | null;
  tp1: number | null;
  tp2: number | null;
  tp3: number | null;
  tp1Label?: string | null;
  tp2Label?: string | null;
  tp3Label?: string | null;
  tp1Score?: number | null;
  tp2Score?: number | null;
  tp3Score?: number | null;
  orH: number | null;
  orL: number | null;
  rsi: number | null;
  volRatio: number | null;
  last2CloseTimeIst: string | null;
  last2CloseDateIst: string | null;
  last2CloseTimestampMs: number | null;
  last2CloseSpotPrice: number | null;
  entryGainPct: number | null;
  entryRMultiple: number | null;
  candleTelemetry: AltronBreakoutTelemetry | null;
  btst: AltronBtstSnapshot | null;
  dataSource: string;
}

function buildBreakoutCandleInfo(
  bars: ChartOhlcvBar[],
  idx: number,
  side: 'LONG' | 'SHORT',
  orH: number | null,
  orL: number | null
): AltronBreakoutCandleInfo | null {
  if (idx < 0 || idx >= bars.length) return null;
  const b = bars[idx];
  const tsMs = b.timestamp > 1e12 ? b.timestamp : b.timestamp * 1000;
  const ist = new Date(tsMs + 330 * 60_000);
  const timeIst = `${String(ist.getUTCHours()).padStart(2, '0')}:${String(
    ist.getUTCMinutes()
  ).padStart(2, '0')}`;
  const rangeInr = Math.max(0, b.high - b.low);
  const rangePct = b.low > 0 ? (rangeInr / b.low) * 100 : 0;
  const body = Math.abs(b.close - b.open);
  const bodyPct = rangeInr > 0 ? (body / rangeInr) * 100 : 0;
  const clvPct =
    rangeInr > 0
      ? side === 'LONG'
        ? ((b.close - b.low) / rangeInr) * 100
        : ((b.high - b.close) / rangeInr) * 100
      : 50;

  // 14-bar ATR prior to bar
  let atrSum = 0;
  let atrCount = 0;
  for (let k = Math.max(1, idx - 14); k < idx; k++) {
    const cur = bars[k];
    const prev = bars[k - 1];
    const tr = Math.max(
      cur.high - cur.low,
      Math.abs(cur.high - prev.close),
      Math.abs(cur.low - prev.close)
    );
    atrSum += tr;
    atrCount++;
  }
  const atr14 = atrCount > 0 ? atrSum / atrCount : 0;
  const atrMultiple = atr14 > 0 ? Number((rangeInr / atr14).toFixed(2)) : null;

  // 20-bar avg volume prior to bar
  let volSum = 0;
  let volCount = 0;
  for (let k = Math.max(0, idx - 20); k < idx; k++) {
    const v = bars[k].volume ?? 0;
    if (v > 0) {
      volSum += v;
      volCount++;
    }
  }
  const avgVol = volCount > 0 ? volSum / volCount : 0;
  const volRatio =
    avgVol > 0 && (b.volume ?? 0) > 0 ? Number(((b.volume ?? 0) / avgVol).toFixed(2)) : null;

  let orbDistInr: number | null = null;
  let orbDistPct: number | null = null;
  if (side === 'LONG' && orH !== null && orH > 0) {
    orbDistInr = Number((b.close - orH).toFixed(2));
    orbDistPct = Number((((b.close - orH) / orH) * 100).toFixed(2));
  } else if (side === 'SHORT' && orL !== null && orL > 0) {
    orbDistInr = Number((orL - b.close).toFixed(2));
    orbDistPct = Number((((orL - b.close) / orL) * 100).toFixed(2));
  }

  return {
    timeIst,
    low: Number(b.low.toFixed(2)),
    high: Number(b.high.toFixed(2)),
    rangeInr: Number(rangeInr.toFixed(2)),
    rangePct: Number(rangePct.toFixed(2)),
    atrMultiple,
    bodyPct: Math.round(bodyPct),
    clvPct: Math.round(clvPct),
    volRatio,
    orbDistInr,
    orbDistPct,
  };
}

function sameIstDay(bars: ChartOhlcvBar[], idxA: number, idxB: number): boolean {
  if (idxA < 0 || idxB < 0 || idxA >= bars.length || idxB >= bars.length) return false;
  const msA = bars[idxA].timestamp > 1e12 ? bars[idxA].timestamp : bars[idxA].timestamp * 1000;
  const msB = bars[idxB].timestamp > 1e12 ? bars[idxB].timestamp : bars[idxB].timestamp * 1000;
  const dA = new Date(msA + 330 * 60_000).toISOString().slice(0, 10);
  const dB = new Date(msB + 330 * 60_000).toISOString().slice(0, 10);
  return dA === dB;
}

const combinedRowCache = new Map<string, { row: AltronCombinedScanRow; expiresAt: number }>();
const COMBINED_ROW_TTL_MS = 90_000;
const EOD_ROWS_CACHE_VERSION = 3;
const EOD_ROWS_CACHE_PATH = path.resolve(process.cwd(), 'server', '.cache', 'altron_eod_rows.json');
let eodCacheLoaded = false;
let eodSaveTimer: ReturnType<typeof setTimeout> | null = null;

function loadEodRowCacheOnce(): void {
  if (eodCacheLoaded) return;
  eodCacheLoaded = true;
  if (isNseMarketOpenIst()) return;
  try {
    if (!fs.existsSync(EOD_ROWS_CACHE_PATH)) return;
    const raw = JSON.parse(fs.readFileSync(EOD_ROWS_CACHE_PATH, 'utf-8')) as {
      version?: number;
      entries?: Array<[string, { row: AltronCombinedScanRow; expiresAt: number }]>;
    };
    if (raw?.version !== EOD_ROWS_CACHE_VERSION || !Array.isArray(raw.entries)) return;
    const now = Date.now();
    for (const [k, entry] of raw.entries) {
      if (entry && entry.expiresAt > now && entry.row && !combinedRowCache.has(k)) {
        combinedRowCache.set(k, entry);
      }
    }
  } catch {
    // ignore corrupt disk cache
  }
}

function scheduleEodRowCacheSave(): void {
  if (isNseMarketOpenIst() || eodSaveTimer) return;
  eodSaveTimer = setTimeout(() => {
    eodSaveTimer = null;
    if (isNseMarketOpenIst()) return;
    try {
      const now = Date.now();
      const entries: Array<[string, { row: AltronCombinedScanRow; expiresAt: number }]> = [];
      for (const [k, v] of combinedRowCache.entries()) {
        if (v.expiresAt > now) entries.push([k, v]);
      }
      if (entries.length === 0) return;
      fs.mkdirSync(path.dirname(EOD_ROWS_CACHE_PATH), { recursive: true });
      fs.writeFileSync(
        EOD_ROWS_CACHE_PATH,
        JSON.stringify({
          version: EOD_ROWS_CACHE_VERSION,
          savedAtIso: new Date().toISOString(),
          entries,
        }),
        'utf-8'
      );
    } catch {
      // non-fatal disk cache write failure
    }
  }, 1500);
}

export async function scanAltronCombinedUniverse(params: {
  stocks: Array<{ ticker: string; sector?: string; cmp?: number }>;
  bannedTickers?: Set<string>;
  eventTickers?: Set<string>;
  brokerMeta?: BrokerHeaderMeta;
  altronParams?: Partial<AltronParams>;
}): Promise<{
  ok: boolean;
  scannedCount: number;
  rows: AltronCombinedScanRow[];
  updatedAtIst: string;
}> {
  const uniqueStocks = params.stocks.slice(0, 2500);
  const resolvedParams = normalizeAltronParams({
    entryFilter: 'STAR_SCORE',
    minStars: 5,
    useIchi: false,
    autoSector: true,
    ...params.altronParams,
  });

  loadEodRowCacheOnce();
  const rows: AltronCombinedScanRow[] = [];
  const CONCURRENCY = 24;
  const brokerKey = cacheKeyForBroker(params.brokerMeta);

  for (let i = 0; i < uniqueStocks.length; i += CONCURRENCY) {
    const batch = uniqueStocks.slice(i, i + CONCURRENCY);
    const settled = await Promise.allSettled(
      batch.map(async (item) => {
        const ticker = item.ticker.trim().toUpperCase();
        const rowCacheKey = `${ticker}|${brokerKey}`;
        const cachedRow = combinedRowCache.get(rowCacheKey);
        if (cachedRow && cachedRow.expiresAt > Date.now()) {
          return cachedRow.row;
        }

        const { bundle, bars15m } = await getAltronMtfBundleWithBars({
          symbol: ticker,
          sector: item.sector,
          autoSector: true,
          includeLowerTfs: false,
          brokerMeta: params.brokerMeta,
        });
        if (bars15m.length < 20) return null;

        const overlay = computeAltronOverlay(bars15m, bundle, resolvedParams);
        const hud = overlay.hud;
        if (!hud) return null;
        const btst = computeAltronBtstSnapshot({
          bars15m,
          bars1d: bundle.dailyBars ?? [],
          orbOverlay: overlay,
          mtfBundle: bundle,
          isFnoBanned: params.bannedTickers?.has(ticker) ?? false,
          hasEventSoon: params.eventTickers?.has(ticker) ?? false,
        });

        const orbSide: 'LONG' | 'SHORT' = hud.side === -1 ? 'SHORT' : 'LONG';
        const dirNum: -1 | 1 = orbSide === 'SHORT' ? -1 : 1;
        const matched2Close =
          [...hud.secondCloseLog].reverse().find((e) => e.direction === dirNum) ?? null;
        const hadOpposite2Close = hud.secondCloseLog.some((e) => e.direction === -dirNum);
        const stillOutsideSameSide =
          orbSide === 'LONG' ? hud.orStatus === 'ABOVE' : hud.orStatus === 'BELOW';

        const orbSignalState: AltronCombinedScanRow['orbSignalState'] =
          hud.tradeDir !== 0
            ? 'ENTRY'
            : matched2Close !== null
            ? stillOutsideSameSide
              ? '2ND_CLOSE'
              : 'FAILED_BO'
            : (orbSide === 'LONG' && hud.upRun === 1) || (orbSide === 'SHORT' && hud.dnRun === 1)
            ? '1ST_CLOSE'
            : 'SCANNING';

        const reversalFlag = hadOpposite2Close
          ? orbSide === 'LONG'
            ? 'Rev from SHORT BO'
            : 'Rev from LONG BO'
          : matched2Close?.postHandoff
          ? 'Late-Session BO'
          : null;

        const bd = hud.starBreakdown;
        const orbStarsDetail: AltronOrbStarDetail[] = [
          { key: 'MTF', label: '1 MTF', passed: bd.mtf, detail: `1D=${hud.t1d}` },
          { key: 'TRD', label: '2 Trend', passed: bd.trend, detail: hud.primTrend === 1 ? 'EMA20>50' : 'EMA20<50' },
          { key: 'MOM', label: '3 Momentum', passed: bd.momentum, detail: `RSI ${hud.rsi?.toFixed(1) ?? '—'} · Vol ${hud.volRatio?.toFixed(2) ?? '—'}x` },
          { key: 'ORB', label: '4 ORB Close', passed: bd.orbClose, detail: hud.orStatus },
          { key: 'GAP', label: '5 Gap & Risk', passed: bd.gapRisk, detail: `Gap ${hud.gapAtr?.toFixed(2) ?? '—'} ATR` },
          { key: 'ROOM', label: '6 Room', passed: bd.room, detail: hud.roomDistAtr !== null ? `${hud.roomDistAtr.toFixed(1)} ATR` : 'Open' },
          { key: 'CTX', label: '7 Context', passed: bd.context, detail: `RS ${hud.rsDiff !== null ? `${hud.rsDiff >= 0 ? '+' : ''}${hud.rsDiff.toFixed(2)}%` : '—'}` },
        ];

        const lastClose = bars15m[bars15m.length - 1]?.close ?? item.cmp ?? 0;
        const secondClosePx =
          matched2Close && bars15m[matched2Close.barIndex]
            ? bars15m[matched2Close.barIndex].close
            : null;
        const refEntry = hud.entry ?? (stillOutsideSameSide ? secondClosePx : null);
        const refSl =
          hud.sl ?? (orbSide === 'LONG' ? hud.orL : hud.orH);
        const dir = orbSide === 'SHORT' ? -1 : 1;
        const entryGainPct =
          refEntry && refEntry > 0 && lastClose > 0
            ? Number((((lastClose - refEntry) * dir) / refEntry * 100).toFixed(2))
            : null;
        const riskPerShare =
          refEntry && refSl ? Math.abs(refEntry - refSl) : 0;
        const entryRMultiple =
          refEntry && riskPerShare > 0.01 && lastClose > 0
            ? Number((((lastClose - refEntry) * dir) / riskPerShare).toFixed(2))
            : null;

        const orbWidthInr =
          hud.orH !== null && hud.orL !== null ? Math.max(0, hud.orH - hud.orL) : 0;
        const orbWidthPct =
          hud.orH !== null && hud.orL !== null && hud.orL > 0
            ? Number((((hud.orH - hud.orL) / hud.orL) * 100).toFixed(2))
            : null;
        let cmpOrbDistInr: number | null = null;
        let cmpOrbDistPct: number | null = null;
        if (lastClose > 0) {
          if (orbSide === 'LONG' && hud.orH !== null && hud.orH > 0) {
            cmpOrbDistInr = Number((lastClose - hud.orH).toFixed(2));
            cmpOrbDistPct = Number((((lastClose - hud.orH) / hud.orH) * 100).toFixed(2));
          } else if (orbSide === 'SHORT' && hud.orL !== null && hud.orL > 0) {
            cmpOrbDistInr = Number((hud.orL - lastClose).toFixed(2));
            cmpOrbDistPct = Number((((hud.orL - lastClose) / hud.orL) * 100).toFixed(2));
          }
        }
        const cmpOrbWidthMultiple =
          cmpOrbDistInr !== null && orbWidthInr > 0
            ? Number((cmpOrbDistInr / orbWidthInr).toFixed(2))
            : null;
        let candleTelemetry: AltronBreakoutTelemetry | null = null;
        if (matched2Close) {
          const idx2 = matched2Close.barIndex;
          const idx1 = idx2 - 1;
          const c1 = sameIstDay(bars15m, idx1, idx2)
            ? buildBreakoutCandleInfo(bars15m, idx1, orbSide, hud.orH, hud.orL)
            : null;
          const c2 = buildBreakoutCandleInfo(bars15m, idx2, orbSide, hud.orH, hud.orL);
          const c2OrbWidthMultiple =
            c2?.orbDistInr !== null && c2?.orbDistInr !== undefined && orbWidthInr > 0
              ? Number((c2.orbDistInr / orbWidthInr).toFixed(2))
              : null;
          const followThroughLabel: AltronBreakoutTelemetry['followThroughLabel'] =
            c2 && (c2.bodyPct < 45 || c2.clvPct < 45)
              ? 'WICKY_REJECTION'
              : c1 && c2 && c2.bodyPct >= 65 && c2.rangePct >= c1.rangePct
              ? 'EXPANDING'
              : 'CONSISTENT';
          candleTelemetry = {
            orbWidthPct,
            candle1: c1,
            candle2: c2,
            c2OrbWidthMultiple,
            cmpOrbDistInr,
            cmpOrbDistPct,
            cmpOrbWidthMultiple,
            followThroughLabel,
          };
        } else if (orbWidthPct !== null) {
          candleTelemetry = {
            orbWidthPct,
            candle1: null,
            candle2: null,
            c2OrbWidthMultiple: null,
            cmpOrbDistInr,
            cmpOrbDistPct,
            cmpOrbWidthMultiple,
            followThroughLabel: 'CONSISTENT',
          };
        }

        // Pick structural Confluence Zone targets (near edge beyond entry) when hud.tp1..3 aren't populated
        const refPxForTargets = refEntry ?? lastClose;
        const sortedZones = [...(hud.dayZones ?? [])].sort((a, b) =>
          orbSide === 'LONG' ? a.zLo - b.zLo : b.zHi - a.zHi
        );
        const pickedZones = sortedZones.filter((z) => {
          const edge = orbSide === 'LONG' ? z.zLo : z.zHi;
          return orbSide === 'LONG' ? edge > refPxForTargets * 1.001 : edge < refPxForTargets * 0.999;
        });
        const z1 = pickedZones[0] ?? null;
        const z2 = pickedZones[1] ?? null;
        const z3 = pickedZones[2] ?? null;
        const tp1Val = hud.tp1 ?? (z1 ? Number((orbSide === 'LONG' ? z1.zLo : z1.zHi).toFixed(2)) : null);
        const tp2Val = hud.tp2 ?? (z2 ? Number((orbSide === 'LONG' ? z2.zLo : z2.zHi).toFixed(2)) : null);
        const tp3Val = hud.tp3 ?? (z3 ? Number((orbSide === 'LONG' ? z3.zLo : z3.zHi).toFixed(2)) : null);

        const row: AltronCombinedScanRow = {
          ticker,
          sector: item.sector ?? '',
          cmp: Number(lastClose.toFixed(2)),
          orbSide,
          orbStars: hud.stars,
          orbSignalState,
          reversalFlag,
          orbMissing: orbStarsDetail.filter((s) => !s.passed).map((s) => s.key),
          orbStarsDetail,
          entry: refEntry ? Number(refEntry.toFixed(2)) : null,
          sl: refSl ? Number(refSl.toFixed(2)) : null,
          tp1: tp1Val,
          tp2: tp2Val,
          tp3: tp3Val,
          tp1Label: z1?.label ?? null,
          tp2Label: z2?.label ?? null,
          tp3Label: z3?.label ?? null,
          tp1Score: z1?.score ?? null,
          tp2Score: z2?.score ?? null,
          tp3Score: z3?.score ?? null,
          orH: hud.orH,
          orL: hud.orL,
          rsi: hud.rsi,
          volRatio: hud.volRatio,
          last2CloseTimeIst: matched2Close?.timeIst ?? null,
          last2CloseDateIst: matched2Close?.dayKey ?? null,
          last2CloseTimestampMs:
            matched2Close && Number.isFinite(matched2Close.timestamp)
              ? matched2Close.timestamp > 1e12
                ? matched2Close.timestamp
                : matched2Close.timestamp * 1000
              : null,
          last2CloseSpotPrice:
            secondClosePx !== null && Number.isFinite(secondClosePx) && secondClosePx > 0
              ? Number(secondClosePx.toFixed(2))
              : null,
          entryGainPct,
          entryRMultiple,
          candleTelemetry,
          btst,
          dataSource: '15m_LIVE',
        };
        combinedRowCache.set(rowCacheKey, {
          row,
          expiresAt: getMarketAwareExpiryMs(COMBINED_ROW_TTL_MS),
        });
        scheduleEodRowCacheSave();
        return row;
      })
    );

    for (const res of settled) {
      if (res.status === 'fulfilled' && res.value) {
        rows.push(res.value);
      }
    }
  }

  rows.sort((a, b) => {
    const scoreDiff = b.orbStars - a.orbStars;
    if (scoreDiff !== 0) return scoreDiff;
    return (b.btst?.best.score ?? 0) - (a.btst?.best.score ?? 0);
  });

  const ist = new Date(Date.now() + IST_OFFSET_MS);
  const updatedAtIst = `${String(ist.getUTCHours()).padStart(2, '0')}:${String(ist.getUTCMinutes()).padStart(2, '0')} IST`;

  return {
    ok: true,
    scannedCount: rows.length,
    rows,
    updatedAtIst,
  };
}

export function getCachedAltronCombinedRows(params: {
  tickers: string[];
  brokerMeta?: BrokerHeaderMeta;
}): {
  ok: boolean;
  rows: AltronCombinedScanRow[];
  missingTickers: string[];
  updatedAtIst: string;
  marketOpen: boolean;
} {
  loadEodRowCacheOnce();
  const brokerKey = cacheKeyForBroker(params.brokerMeta);
  const now = Date.now();
  const rows: AltronCombinedScanRow[] = [];
  const missingTickers: string[] = [];

  for (const raw of params.tickers.slice(0, 2500)) {
    const ticker = String(raw ?? '').trim().toUpperCase();
    if (!ticker) continue;
    const hit = combinedRowCache.get(`${ticker}|${brokerKey}`);
    if (hit && hit.expiresAt > now) {
      rows.push(hit.row);
    } else {
      missingTickers.push(ticker);
    }
  }

  rows.sort((a, b) => {
    const scoreDiff = b.orbStars - a.orbStars;
    if (scoreDiff !== 0) return scoreDiff;
    return (b.btst?.best.score ?? 0) - (a.btst?.best.score ?? 0);
  });

  const ist = new Date(now + IST_OFFSET_MS);
  const updatedAtIst = `${String(ist.getUTCHours()).padStart(2, '0')}:${String(ist.getUTCMinutes()).padStart(2, '0')} IST`;

  return {
    ok: true,
    rows,
    missingTickers,
    updatedAtIst,
    marketOpen: isNseMarketOpenIst(now),
  };
}
