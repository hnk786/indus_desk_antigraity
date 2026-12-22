import fs from 'node:fs';
import path from 'node:path';
import type {
  CalendarEvent,
  ChartInterval,
  ChartOhlcvBar,
  ChartOhlcvResponse,
  InstitutionalDeal,
  Reg30Disclosure,
  StockRecord,
} from '../../src/types/market.ts';
import {
  getResampleFetchSpec,
  isIntradayChartInterval,
  resampleOhlcvBars,
} from '../../src/components/Charts/chartPhase2Helpers.ts';
import {
  aggregateDailyBarsToPeriod,
  buildFyersHistoryPlan,
} from '../../src/utils/fyersHistoryHelper.ts';
import {
  formatCompactFnoSymbolLabel,
  isFnoContractSymbol,
} from '../../src/utils/liveTickBarUpdater.ts';
import { buildFyersAuthHeader, fyersRateLimiter } from './fyersRateLimiter.ts';
import { isCacheFreshMarketAware } from './altronService.ts';
import {
  fetchFnoDerivativeSeries,
  fetchUpstoxSpotCandles,
  isAnyFnoEligibleSymbol,
  type FnoBrokerMeta,
} from './fnoInstrumentResolver.ts';
import { fetchFivePaisaSpotCandles } from './fivePaisaService.ts';
import {
  applyLiveEdgeToBars,
  computeDeltaFetchPlan,
  getWarehouseSeries,
  isLiveBrokerSource,
  rangeToDays,
  upsertOhlcvBars,
} from '../db/ohlcvWarehouseDb.ts';
import {
  brokerTrafficController,
  extractConfiguredBrokers,
  type ConfiguredBrokerCredential,
  type TrafficPriority,
} from './brokerTrafficController.ts';

const CACHE_DIR = path.resolve(process.cwd(), '.cache');
const OHLCV_CACHE_FILE = path.join(CACHE_DIR, 'chart-ohlcv-v1.json');
const CACHE_TTL_INTRADAY_MS = 2 * 60 * 1000; // 2 min (Yahoo fallback only)
const CACHE_TTL_DAILY_MS = 10 * 60 * 1000; // 10 min (Yahoo fallback only)
const FYERS_INTRADAY_CACHE_TTL_MS = 2 * 60 * 1000; // 2m memory dedupe; warehouse + live edge handle freshness
const FYERS_DAILY_CACHE_TTL_MS = 15 * 60 * 1000; // 15m memory dedupe for daily/weekly/monthly

const fyersHistoryCache = new Map<string, { fetchedAt: number; bars: ChartOhlcvBar[] }>();
const fyersHistoryInFlight = new Map<string, Promise<ChartOhlcvBar[] | null>>();

export interface IndexSymbolMeta {
  symbol: string;
  yahooSymbol: string;
  name: string;
  exchange: string;
  type: 'index' | 'forex' | 'commodity';
}

export const CHART_INDEX_CATALOG: IndexSymbolMeta[] = [
  // Broad Market & Volatility
  { symbol: 'NIFTY 50', yahooSymbol: '^NSEI', name: 'Nifty 50 Index', exchange: 'NSE', type: 'index' },
  { symbol: 'NIFTY 100', yahooSymbol: '^CNX100', name: 'Nifty 100 Index', exchange: 'NSE', type: 'index' },
  { symbol: 'NIFTY 200', yahooSymbol: '^CNX200', name: 'Nifty 200 Index', exchange: 'NSE', type: 'index' },
  { symbol: 'NIFTY 500', yahooSymbol: '^CRSLDX', name: 'Nifty 500 Index', exchange: 'NSE', type: 'index' },
  { symbol: 'NIFTY MIDCAP 100', yahooSymbol: '^NSMIDCP', name: 'Nifty Midcap 100 Index', exchange: 'NSE', type: 'index' },
  { symbol: 'NIFTY MIDCAP 50', yahooSymbol: '^NSEMDCP50', name: 'Nifty Midcap 50 Index', exchange: 'NSE', type: 'index' },
  { symbol: 'INDIA VIX', yahooSymbol: '^INDIAVIX', name: 'India VIX Volatility', exchange: 'NSE', type: 'index' },
  // BFSI Sectoral Indices
  { symbol: 'BANK NIFTY', yahooSymbol: '^NSEBANK', name: 'Nifty Bank Index', exchange: 'NSE', type: 'index' },
  { symbol: 'NIFTY FIN SERVICE', yahooSymbol: 'NIFTY_FIN_SERVICE.NS', name: 'Nifty Financial Services', exchange: 'NSE', type: 'index' },
  { symbol: 'NIFTY PSU BANK', yahooSymbol: '^CNXPSUBANK', name: 'Nifty PSU Bank Index', exchange: 'NSE', type: 'index' },
  // Cyclicals, Capex & Commodities
  { symbol: 'NIFTY AUTO', yahooSymbol: '^CNXAUTO', name: 'Nifty Auto Index', exchange: 'NSE', type: 'index' },
  { symbol: 'NIFTY METAL', yahooSymbol: '^CNXMETAL', name: 'Nifty Metal Index', exchange: 'NSE', type: 'index' },
  { symbol: 'NIFTY ENERGY', yahooSymbol: '^CNXENERGY', name: 'Nifty Energy Index', exchange: 'NSE', type: 'index' },
  { symbol: 'NIFTY INFRA', yahooSymbol: '^CNXINFRA', name: 'Nifty Infrastructure Index', exchange: 'NSE', type: 'index' },
  { symbol: 'NIFTY REALTY', yahooSymbol: '^CNXREALTY', name: 'Nifty Realty Index', exchange: 'NSE', type: 'index' },
  { symbol: 'NIFTY PSE', yahooSymbol: '^CNXPSE', name: 'Nifty PSE Index', exchange: 'NSE', type: 'index' },
  // Defensives, Tech & Consumption
  { symbol: 'NIFTY IT', yahooSymbol: '^CNXIT', name: 'Nifty IT Index', exchange: 'NSE', type: 'index' },
  { symbol: 'NIFTY PHARMA', yahooSymbol: '^CNXPHARMA', name: 'Nifty Pharma Index', exchange: 'NSE', type: 'index' },
  { symbol: 'NIFTY FMCG', yahooSymbol: '^CNXFMCG', name: 'Nifty FMCG Index', exchange: 'NSE', type: 'index' },
  { symbol: 'NIFTY CONSUMPTION', yahooSymbol: '^CNXCONSUM', name: 'Nifty India Consumption', exchange: 'NSE', type: 'index' },
  { symbol: 'NIFTY MEDIA', yahooSymbol: '^CNXMEDIA', name: 'Nifty Media Index', exchange: 'NSE', type: 'index' },
  { symbol: 'NIFTY MNC', yahooSymbol: '^CNXMNC', name: 'Nifty MNC Index', exchange: 'NSE', type: 'index' },
  // Benchmark & Global Macro
  { symbol: 'SENSEX', yahooSymbol: '^BSESN', name: 'BSE Sensex 30', exchange: 'BSE', type: 'index' },
  { symbol: 'USD/INR', yahooSymbol: 'INR=X', name: 'US Dollar / Indian Rupee', exchange: 'FX', type: 'forex' },
  { symbol: 'BRENT', yahooSymbol: 'BZ=F', name: 'Brent Crude Oil Futures', exchange: 'ICE', type: 'commodity' },
  { symbol: 'GOLD', yahooSymbol: 'GC=F', name: 'COMEX Gold Futures', exchange: 'COMEX', type: 'commodity' },
];

const INDEX_BY_SYMBOL = new Map<string, IndexSymbolMeta>(
  CHART_INDEX_CATALOG.flatMap((item) => [
    [item.symbol.toUpperCase(), item],
    [item.yahooSymbol.toUpperCase(), item],
    [item.symbol.replace(/\s+/g, '').toUpperCase(), item],
  ])
);

export function resolveYahooChartSymbol(rawSymbol: string): {
  displaySymbol: string;
  yahooSymbol: string;
  exchange: string;
  instrumentType: 'stock' | 'index' | 'forex' | 'commodity';
} {
  const cleaned = rawSymbol.trim().toUpperCase().replace(/^NSE:/, '').replace(/^BSE:/, '');
  const idx = INDEX_BY_SYMBOL.get(cleaned) ?? INDEX_BY_SYMBOL.get(cleaned.replace(/\s+/g, ''));
  if (idx) {
    return {
      displaySymbol: idx.symbol,
      yahooSymbol: idx.yahooSymbol,
      exchange: idx.exchange,
      instrumentType: idx.type,
    };
  }
  if (cleaned.startsWith('^') || cleaned.includes('=') || cleaned.endsWith('.NS') || cleaned.endsWith('.BO')) {
    return {
      displaySymbol: cleaned.replace(/\.NS$/i, '').replace(/\.BO$/i, ''),
      yahooSymbol: cleaned,
      exchange: cleaned.endsWith('.BO') ? 'BSE' : 'NSE',
      instrumentType: cleaned.startsWith('^') ? 'index' : 'stock',
    };
  }
  return {
    displaySymbol: cleaned,
    yahooSymbol: `${cleaned}.NS`,
    exchange: 'NSE',
    instrumentType: 'stock',
  };
}

interface CacheEntry {
  fetchedAt: number;
  bars: ChartOhlcvBar[];
  currency: string;
  exchangeName: string;
}

const memoryCache = new Map<string, CacheEntry>();
let diskLoaded = false;

function ensureCacheDir() {
  if (!fs.existsSync(CACHE_DIR)) {
    fs.mkdirSync(CACHE_DIR, { recursive: true });
  }
}

function hydrateDiskCache() {
  if (diskLoaded) return;
  diskLoaded = true;
  try {
    if (fs.existsSync(OHLCV_CACHE_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(OHLCV_CACHE_FILE, 'utf8')) as Record<string, CacheEntry>;
      if (parsed && typeof parsed === 'object') {
        for (const [k, v] of Object.entries(parsed)) {
          if (v && Array.isArray(v.bars)) {
            memoryCache.set(k, v);
          }
        }
      }
    }
  } catch {
    // ignore corrupt disk cache
  }
}

function flushDiskCache() {
  try {
    ensureCacheDir();
    // Keep most recent 90 entries so cache stays small and fast
    const entries = Array.from(memoryCache.entries())
      .sort((a, b) => b[1].fetchedAt - a[1].fetchedAt)
      .slice(0, 90);
    const obj: Record<string, CacheEntry> = {};
    for (const [k, v] of entries) obj[k] = v;
    fs.writeFileSync(OHLCV_CACHE_FILE, JSON.stringify(obj), 'utf8');
  } catch {
    // non-fatal
  }
}

function mapIntervalToYahoo(interval: ChartInterval): {
  yahooInterval: string;
  defaultRange: string;
  isIntraday: boolean;
  bucketMinutes?: number;
} {
  const resampleSpec = getResampleFetchSpec(interval);
  if (resampleSpec) {
    return {
      yahooInterval: resampleSpec.baseYahooInterval,
      defaultRange: resampleSpec.defaultRange,
      isIntraday: true,
      bucketMinutes: resampleSpec.bucketMinutes,
    };
  }
  switch (interval) {
    case '1m':
      return { yahooInterval: '1m', defaultRange: '5d', isIntraday: true };
    case '5m':
      return { yahooInterval: '5m', defaultRange: '1mo', isIntraday: true };
    case '15m':
      return { yahooInterval: '15m', defaultRange: '1mo', isIntraday: true };
    case '30m':
      return { yahooInterval: '30m', defaultRange: '1mo', isIntraday: true };
    case '1h':
      return { yahooInterval: '60m', defaultRange: '3mo', isIntraday: true };
    case '1w':
      return { yahooInterval: '1wk', defaultRange: '5y', isIntraday: false };
    case '1M':
      return { yahooInterval: '1mo', defaultRange: '10y', isIntraday: false };
    case '1d':
    default:
      return { yahooInterval: '1d', defaultRange: '2y', isIntraday: false };
  }
}

async function fetchYahooChartBars(
  yahooSymbol: string,
  interval: ChartInterval,
  requestedRange?: string
): Promise<CacheEntry> {
  hydrateDiskCache();
  const { yahooInterval, defaultRange, isIntraday, bucketMinutes } = mapIntervalToYahoo(interval);
  let range = requestedRange || defaultRange;
  // Yahoo Finance caps 5m/15m/30m history strictly at 60 calendar days
  if (
    (yahooInterval === '5m' || yahooInterval === '15m' || yahooInterval === '30m') &&
    ['90d', '3mo', '180d', '6mo', '1y', '2y', '5y', 'max'].includes(range)
  ) {
    range = '59d';
  } else if (yahooInterval === '1m' && !['1d', '5d', '7d'].includes(range)) {
    range = '5d';
  }
  const cacheKey = `${yahooSymbol}|${interval}|${range}`;
  const ttl = isIntraday ? CACHE_TTL_INTRADAY_MS : CACHE_TTL_DAILY_MS;

  const hit = memoryCache.get(cacheKey);
  if (hit && isCacheFreshMarketAware(hit.fetchedAt, ttl) && hit.bars.length > 0) {
    return hit;
  }

  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(
    yahooSymbol
  )}?interval=${encodeURIComponent(yahooInterval)}&range=${encodeURIComponent(range)}&includePrePost=false`;

  const lane = await brokerTrafficController.runWithLane('PUBLIC', 'BULK_SCAN', () =>
    fetch(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; IndusEquityDesk/1.0)',
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(12000),
    })
  );
  if (!lane.ok) {
    throw new Error(`Yahoo public data lane throttled: ${lane.reason}`);
  }
  const resp = lane.value;

  if (resp.status === 429) {
    brokerTrafficController.record429('PUBLIC', `Yahoo HTTP 429 for ${yahooSymbol}`);
    throw new Error(`Yahoo Finance returned HTTP 429 for ${yahooSymbol}`);
  }
  if (!resp.ok) {
    throw new Error(`Yahoo Finance returned HTTP ${resp.status} for ${yahooSymbol}`);
  }
  brokerTrafficController.recordSuccess('PUBLIC');

  const payload = (await resp.json()) as {
    chart?: {
      result?: Array<{
        meta?: { currency?: string; exchangeName?: string };
        timestamp?: number[];
        indicators?: {
          quote?: Array<{
            open?: Array<number | null>;
            high?: Array<number | null>;
            low?: Array<number | null>;
            close?: Array<number | null>;
            volume?: Array<number | null>;
          }>;
        };
      }>;
      error?: { description?: string };
    };
  };

  const result = payload.chart?.result?.[0];
  if (!result || !Array.isArray(result.timestamp) || result.timestamp.length === 0) {
    throw new Error(
      payload.chart?.error?.description || `No OHLCV history available for ${yahooSymbol}`
    );
  }

  const quote = result.indicators?.quote?.[0];
  const opens = quote?.open ?? [];
  const highs = quote?.high ?? [];
  const lows = quote?.low ?? [];
  const closes = quote?.close ?? [];
  const volumes = quote?.volume ?? [];

  const bars: ChartOhlcvBar[] = [];
  for (let i = 0; i < result.timestamp.length; i++) {
    const tsSec = result.timestamp[i];
    const c = closes[i];
    if (typeof tsSec !== 'number' || typeof c !== 'number' || !Number.isFinite(c) || c <= 0) {
      continue;
    }
    const o = typeof opens[i] === 'number' && Number.isFinite(opens[i]) && opens[i]! > 0 ? opens[i]! : c;
    const h = typeof highs[i] === 'number' && Number.isFinite(highs[i]) && highs[i]! > 0 ? highs[i]! : Math.max(o, c);
    const l = typeof lows[i] === 'number' && Number.isFinite(lows[i]) && lows[i]! > 0 ? lows[i]! : Math.min(o, c);
    const v = typeof volumes[i] === 'number' && Number.isFinite(volumes[i]) && volumes[i]! >= 0 ? volumes[i]! : 0;

    bars.push({
      timestamp: tsSec * 1000,
      open: Math.round(o * 100) / 100,
      high: Math.round(Math.max(h, o, c) * 100) / 100,
      low: Math.round(Math.min(l, o, c) * 100) / 100,
      close: Math.round(c * 100) / 100,
      volume: Math.round(v),
    });
  }

  // Deduplicate ascending timestamps and resample when custom timeframe requested
  const dedup = new Map<number, ChartOhlcvBar>();
  for (const b of bars) dedup.set(b.timestamp, b);
  const sortedBaseBars = Array.from(dedup.values()).sort((a, b) => a.timestamp - b.timestamp);
  const cleanBars = bucketMinutes ? resampleOhlcvBars(sortedBaseBars, bucketMinutes) : sortedBaseBars;

  const entry: CacheEntry = {
    fetchedAt: Date.now(),
    bars: cleanBars,
    currency: result.meta?.currency || 'INR',
    exchangeName: result.meta?.exchangeName || 'NSE',
  };

  memoryCache.set(cacheKey, entry);
  flushDiskCache();
  return entry;
}

export function isOfficialTvLibraryInstalled(): boolean {
  const candidate = path.resolve(
    process.cwd(),
    'public',
    'charting_library',
    'charting_library.standalone.js'
  );
  const alt = path.resolve(process.cwd(), 'public', 'charting_library', 'charting_library.js');
  return fs.existsSync(candidate) || fs.existsSync(alt);
}

/**
 * Primary OHLCV fetcher for the Vela Pro Broker Terminal.
 * Optionally attaches aligned Nifty 50 (^NSEI) closes and a comparison ticker's closes.
 */
export async function getChartOhlcvDataset(params: {
  symbol: string;
  interval: ChartInterval;
  range?: string;
  includeNifty?: boolean;
  compareSymbol?: string;
  brokerMeta?: FnoBrokerMeta;
  priority?: TrafficPriority;
  liveLtp?: number;
  forceRefresh?: boolean;
}): Promise<ChartOhlcvResponse> {
  const priority: TrafficPriority = params.priority ?? 'INTERACTIVE';
  const resolved = resolveYahooChartSymbol(params.symbol);
  const { defaultRange } = mapIntervalToYahoo(params.interval);
  const range = params.range || defaultRange;

  const configuredBrokers = extractConfiguredBrokers(params.brokerMeta);
  const hasBrokerCreds = configuredBrokers.length > 0;

  let primaryBrokerBars: ChartOhlcvBar[] | null = null;
  let resolvedSpotSource: ChartOhlcvResponse['dataSource'] | null = null;
  let derivativeMeta: ChartOhlcvResponse['derivativeMeta'];
  let fnoDataSource: ChartOhlcvResponse['dataSource'];

  if (isFnoContractSymbol(params.symbol)) {
    const fnoRes = await fetchFnoDerivativeSeries({
      symbol: params.symbol,
      interval: params.interval,
      range,
      brokerMeta: params.brokerMeta,
    });
    if (!fnoRes || fnoRes.bars.length === 0) {
      throw new Error(
        `Live F&O contract candles for ${formatCompactFnoSymbolLabel(
          params.symbol
        )} require an active Fyers, Upstox, or Dhan session in Broker Settings.`
      );
    }
    primaryBrokerBars = fnoRes.bars;
    derivativeMeta = fnoRes.derivativeMeta;
    fnoDataSource = fnoRes.dataSource;

    // Populate live Spot Price & Futures Basis if Futures contract lacks embedded chain spot
    if (derivativeMeta.kind === 'FUT' && (!derivativeMeta.spotPrice || derivativeMeta.spotPrice <= 0)) {
      try {
        const spotResolved = resolveYahooChartSymbol(derivativeMeta.underlying);
        const spotRes = await resolveSpotSeriesWithWarehouse({
          symbol: derivativeMeta.underlying,
          yahooSymbol: spotResolved.yahooSymbol,
          interval: '1d',
          range: '1mo',
          configuredBrokers,
          priority,
        }).catch(() => null);
        const fallbackSpot = spotRes?.bars?.slice(-1)[0]?.close;
        if (fallbackSpot && fallbackSpot > 0) {
          derivativeMeta.spotPrice = fallbackSpot;
        }
      } catch {}
    }

    if (
      derivativeMeta.kind === 'FUT' &&
      derivativeMeta.spotPrice &&
      derivativeMeta.spotPrice > 0 &&
      primaryBrokerBars.length > 0
    ) {
      const futLast = primaryBrokerBars[primaryBrokerBars.length - 1].close;
      derivativeMeta.basisAbs = Number((futLast - derivativeMeta.spotPrice).toFixed(2));
      derivativeMeta.basisPct = Number(
        (((futLast - derivativeMeta.spotPrice) / derivativeMeta.spotPrice) * 100).toFixed(2)
      );
    }
  } else {
    const spotRes = await resolveSpotSeriesWithWarehouse({
      symbol: params.symbol,
      yahooSymbol: resolved.yahooSymbol,
      interval: params.interval,
      range,
      configuredBrokers,
      priority,
      liveLtp: params.liveLtp,
      forceRefresh: params.forceRefresh,
    });
    primaryBrokerBars = spotRes.bars;
    resolvedSpotSource = spotRes.dataSource;
  }

  const dataSource: ChartOhlcvResponse['dataSource'] =
    fnoDataSource ?? resolvedSpotSource ?? 'YAHOO_DELAYED';

  if (!derivativeMeta && isAnyFnoEligibleSymbol(resolved.displaySymbol)) {
    derivativeMeta = {
      isFno: true,
      kind: 'SPOT',
      underlying: resolved.displaySymbol,
    };
  }

  const primaryPromise =
    primaryBrokerBars && primaryBrokerBars.length > 0
      ? Promise.resolve({
          symbol: params.symbol,
          yahooSymbol: resolved.yahooSymbol,
          interval: params.interval,
          range,
          bars: primaryBrokerBars,
        })
      : fetchYahooChartBars(resolved.yahooSymbol, params.interval, range);

  const niftyPromise =
    params.includeNifty && resolved.yahooSymbol !== '^NSEI'
      ? resolveSpotSeriesWithWarehouse({
          symbol: 'NIFTY 50',
          yahooSymbol: '^NSEI',
          interval: params.interval,
          range,
          configuredBrokers,
          priority,
        })
          .then((r) => ({ fetchedAt: Date.now(), bars: r.bars, currency: 'INR', exchangeName: 'NSE' }))
          .catch(() => null)
      : Promise.resolve(null);

  const compareResolved =
    params.compareSymbol && params.compareSymbol.trim()
      ? resolveYahooChartSymbol(params.compareSymbol)
      : null;

  const comparePromise = compareResolved
    ? resolveSpotSeriesWithWarehouse({
        symbol: compareResolved.displaySymbol,
        yahooSymbol: compareResolved.yahooSymbol,
        interval: params.interval,
        range,
        configuredBrokers,
        priority,
      })
        .then((r) => ({
          fetchedAt: Date.now(),
          bars: r.bars,
          currency: 'INR',
          exchangeName: compareResolved.exchange,
        }))
        .catch(() => null)
    : Promise.resolve(null);

  const [primary, niftyEntry, compareEntry] = await Promise.all([
    primaryPromise,
    niftyPromise,
    comparePromise,
  ]);

  // Build aligned maps keyed by YYYY-MM-DD (for daily+) or exact minute timestamp (for intraday)
  const isIntraday = isIntradayChartInterval(params.interval);
  const keyForTs = (ts: number) =>
    isIntraday ? String(Math.floor(ts / 60000)) : new Date(ts).toISOString().slice(0, 10);

  const niftyMap = new Map<string, number>();
  if (niftyEntry) {
    for (const b of niftyEntry.bars) niftyMap.set(keyForTs(b.timestamp), b.close);
  }

  const compareMap = new Map<string, number>();
  if (compareEntry) {
    for (const b of compareEntry.bars) compareMap.set(keyForTs(b.timestamp), b.close);
  }

  let lastNifty: number | undefined;
  let lastCompare: number | undefined;
  const enrichedBars: ChartOhlcvBar[] = primary.bars.map((bar) => {
    const k = keyForTs(bar.timestamp);
    const nVal = niftyMap.get(k);
    if (typeof nVal === 'number') lastNifty = nVal;
    const cVal = compareMap.get(k);
    if (typeof cVal === 'number') lastCompare = cVal;
    return {
      ...bar,
      niftyClose: lastNifty,
      compareClose: lastCompare,
    };
  });

  return {
    symbol: derivativeMeta && derivativeMeta.kind !== 'SPOT' ? params.symbol.trim().toUpperCase() : resolved.displaySymbol,
    yahooSymbol: resolved.yahooSymbol,
    exchange: resolved.exchange,
    currency: 'currency' in primary ? (primary as any).currency : 'INR',
    interval: params.interval,
    range,
    bars: enrichedBars,
    compareSymbol: compareResolved?.displaySymbol,
    tvLibraryAvailable: isOfficialTvLibraryInstalled(),
    fetchedAtIso: new Date().toISOString(),
    dataSource,
    ...(derivativeMeta ? { derivativeMeta } : {}),
  };
}

/* ============================================================================
 * OFFICIAL TRADINGVIEW CHARTING LIBRARY — UDF (UNIVERSAL DATA FEED) ADAPTER
 * Ready out of the box when user drops licensed `public/charting_library/`
 * ============================================================================ */

export function getUdfConfig() {
  return {
    supported_resolutions: ['1', '3', '5', '15', '30', '75', '60', '120', '240', '1D', '1W', '1M'],
    supports_group_request: false,
    supports_marks: true,
    supports_search: true,
    supports_timescale_marks: false,
    supports_time: true,
    exchanges: [
      { value: '', name: 'All Exchanges', desc: '' },
      { value: 'NSE', name: 'NSE', desc: 'National Stock Exchange of India' },
      { value: 'BSE', name: 'BSE', desc: 'Bombay Stock Exchange' },
      { value: 'FX', name: 'FX / Macro', desc: 'Currencies & Commodities' },
    ],
    symbols_types: [
      { name: 'All types', value: '' },
      { name: 'Stocks', value: 'stock' },
      { name: 'Indices', value: 'index' },
      { name: 'FX', value: 'forex' },
      { name: 'Commodities', value: 'commodity' },
    ],
  };
}

export function getUdfSymbolInfo(rawSymbol: string, stocks: StockRecord[]) {
  const resolved = resolveYahooChartSymbol(rawSymbol);
  const stock = stocks.find((s) => s.ticker.toUpperCase() === resolved.displaySymbol.toUpperCase());
  const indexMeta = INDEX_BY_SYMBOL.get(resolved.displaySymbol.toUpperCase());

  return {
    name: resolved.displaySymbol,
    ticker: resolved.displaySymbol,
    description: stock?.name ?? indexMeta?.name ?? resolved.displaySymbol,
    type: resolved.instrumentType,
    session: resolved.instrumentType === 'forex' || resolved.instrumentType === 'commodity' ? '24x7' : '0915-1530',
    exchange: resolved.exchange,
    listed_exchange: resolved.exchange,
    timezone: 'Asia/Kolkata',
    minmov: 1,
    pricescale: 100,
    has_intraday: true,
    has_daily: true,
    has_weekly_and_monthly: true,
    supported_resolutions: ['1', '3', '5', '15', '30', '75', '60', '120', '240', '1D', '1W', '1M'],
    volume_precision: 0,
    data_status: 'streaming',
    currency_code: resolved.exchange === 'NSE' || resolved.exchange === 'BSE' ? 'INR' : 'USD',
  };
}

export function searchUdfSymbols(query: string, stocks: StockRecord[], limit = 30) {
  const q = query.trim().toLowerCase();
  const matches: Array<{
    symbol: string;
    full_name: string;
    description: string;
    exchange: string;
    ticker: string;
    type: string;
  }> = [];

  for (const idx of CHART_INDEX_CATALOG) {
    if (!q || idx.symbol.toLowerCase().includes(q) || idx.name.toLowerCase().includes(q)) {
      matches.push({
        symbol: idx.symbol,
        full_name: `${idx.exchange}:${idx.symbol}`,
        description: idx.name,
        exchange: idx.exchange,
        ticker: idx.symbol,
        type: idx.type,
      });
    }
  }

  for (const s of stocks) {
    if (matches.length >= limit) break;
    if (
      !q ||
      s.ticker.toLowerCase().includes(q) ||
      s.name.toLowerCase().includes(q) ||
      (s.sector ?? '').toLowerCase().includes(q)
    ) {
      matches.push({
        symbol: s.ticker,
        full_name: `NSE:${s.ticker}`,
        description: `${s.name} · VGM ${s.vgmGrade}`,
        exchange: 'NSE',
        ticker: s.ticker,
        type: 'stock',
      });
    }
  }

  return matches.slice(0, limit);
}

function mapTvResolutionToInterval(resolution: string): {
  interval: ChartInterval;
  range: string;
} {
  const r = resolution.trim().toUpperCase();
  if (r === '1') return { interval: '1m', range: '5d' };
  if (r === '3') return { interval: '3m', range: '5d' };
  if (r === '5') return { interval: '5m', range: '1mo' };
  if (r === '15') return { interval: '15m', range: '1mo' };
  if (r === '30') return { interval: '30m', range: '1mo' };
  if (r === '75') return { interval: '75m', range: '1mo' };
  if (r === '60' || r === '1H') return { interval: '1h', range: '3mo' };
  if (r === '120' || r === '2H') return { interval: '2h', range: '3mo' };
  if (r === '240' || r === '4H') return { interval: '4h', range: '6mo' };
  if (r === 'W' || r === '1W') return { interval: '1w', range: '5y' };
  if (r === 'M' || r === '1M') return { interval: '1M', range: '10y' };
  return { interval: '1d', range: '5y' };
}

export async function getUdfHistory(params: {
  symbol: string;
  resolution: string;
  fromSec: number;
  toSec: number;
}) {
  const resolved = resolveYahooChartSymbol(params.symbol);
  const { interval, range } = mapTvResolutionToInterval(params.resolution);
  const entry = await fetchYahooChartBars(resolved.yahooSymbol, interval, range);

  const filtered = entry.bars.filter((b) => {
    const sec = Math.floor(b.timestamp / 1000);
    return sec >= params.fromSec && sec <= params.toSec;
  });

  if (filtered.length === 0) {
    const earliest = entry.bars[0];
    return {
      s: 'no_data',
      nextTime: earliest ? Math.floor(earliest.timestamp / 1000) : undefined,
    };
  }

  return {
    s: 'ok',
    t: filtered.map((b) => Math.floor(b.timestamp / 1000)),
    o: filtered.map((b) => b.open),
    h: filtered.map((b) => b.high),
    l: filtered.map((b) => b.low),
    c: filtered.map((b) => b.close),
    v: filtered.map((b) => b.volume),
  };
}

export function getUdfMarks(params: {
  symbol: string;
  fromSec: number;
  toSec: number;
  deals: InstitutionalDeal[];
  disclosures: Reg30Disclosure[];
  calendars: CalendarEvent[];
}) {
  const ticker = resolveYahooChartSymbol(params.symbol).displaySymbol.toUpperCase();
  const id: string[] = [];
  const time: number[] = [];
  const color: string[] = [];
  const text: string[] = [];
  const label: string[] = [];
  const labelFontColor: string[] = [];
  const minSize: number[] = [];

  const pushMark = (
    markId: string,
    dateStr: string,
    markColor: string,
    markLabel: string,
    markText: string
  ) => {
    const ms = Date.parse(dateStr);
    if (!Number.isFinite(ms)) return;
    const sec = Math.floor(ms / 1000);
    if (sec < params.fromSec || sec > params.toSec) return;
    id.push(markId);
    time.push(sec);
    color.push(markColor);
    text.push(markText);
    label.push(markLabel);
    labelFontColor.push('#FFFFFF');
    minSize.push(20);
  };

  for (const d of params.deals) {
    if (d.ticker.toUpperCase() !== ticker) continue;
    pushMark(
      `deal_${d.id}`,
      d.date,
      d.side === 'BUY' ? 'green' : 'red',
      d.side === 'BUY' ? 'B' : 'S',
      `${d.dealType} ${d.side}: ${d.entity} · ₹${d.dealSizeCr.toFixed(1)} Cr @ ₹${d.avgPrice}`
    );
  }

  for (const r of params.disclosures) {
    if (r.ticker.toUpperCase() !== ticker) continue;
    pushMark(
      `reg30_${r.id}`,
      r.dateIso,
      r.impact === 'BEAT / POSITIVE' ? 'green' : r.impact === 'MISS / CAUTIOUS' ? 'red' : 'blue',
      'R',
      `Reg. 30 (${r.category}): ${r.headline}`
    );
  }

  for (const ev of params.calendars) {
    if ((ev.ticker ?? '').toUpperCase() !== ticker) continue;
    pushMark(
      `cal_${ev.id}`,
      ev.exDateIso ?? ev.date,
      'yellow',
      ev.category === 'EARNINGS' ? 'E' : 'C',
      `${ev.category}: ${ev.title}`
    );
  }

  return { id, time, color, text, label, labelFontColor, minSize };
}

export interface IndexQuoteSnapshot {
  symbol: string;
  name: string;
  last: number;
  chgAbs: number;
  chgPct: number;
  change1mPct: number | null;
}

let indexQuotesCache: { fetchedAt: number; quotes: IndexQuoteSnapshot[] } | null = null;
const INDEX_QUOTES_TTL_MS = 3 * 60 * 1000;

export async function getIndexQuotesSnapshot(): Promise<IndexQuoteSnapshot[]> {
  if (indexQuotesCache && Date.now() - indexQuotesCache.fetchedAt < INDEX_QUOTES_TTL_MS) {
    return indexQuotesCache.quotes;
  }

  const indexEntries = CHART_INDEX_CATALOG.filter((c) => c.type === 'index');
  const results = await Promise.all(
    indexEntries.map(async (item): Promise<IndexQuoteSnapshot | null> => {
      try {
        const entry = await fetchYahooChartBars(item.yahooSymbol, '1d', '1mo');
        const bars = entry.bars;
        if (bars.length === 0) return null;
        const latest = bars[bars.length - 1];
        const prev = bars.length >= 2 ? bars[bars.length - 2] : latest;
        const first = bars[0];
        const last = latest.close;
        const chgAbs = last - prev.close;
        const chgPct = prev.close > 0 ? (chgAbs / prev.close) * 100 : 0;
        const change1mPct = first.close > 0 ? ((last - first.close) / first.close) * 100 : null;
        return {
          symbol: item.symbol,
          name: item.name,
          last: Number(last.toFixed(2)),
          chgAbs: Number(chgAbs.toFixed(2)),
          chgPct: Number(chgPct.toFixed(2)),
          change1mPct: change1mPct !== null ? Number(change1mPct.toFixed(2)) : null,
        };
      } catch {
        return null;
      }
    })
  );

  const quotes = results.filter((q): q is IndexQuoteSnapshot => q !== null);
  if (quotes.length > 0) {
    indexQuotesCache = { fetchedAt: Date.now(), quotes };
  }
  return quotes;
}

function mapBrokerToDataSource(brokerId: ConfiguredBrokerCredential['brokerId']): ChartOhlcvResponse['dataSource'] {
  switch (brokerId) {
    case 'FYERS':
      return 'FYERS_LIVE';
    case 'UPSTOX':
      return 'UPSTOX_LIVE';
    case 'FIVEPAISA':
      return 'FIVEPAISA_LIVE';
    case 'DHAN':
      return 'DHAN_LIVE';
    case 'TRUEDATA':
      return 'TRUEDATA_LIVE';
  }
}

/**
 * Architectural data gateway:
 * 1) Shared in-flight coalescing across all tabs/screeners
 * 2) Persistent SQLite OHLCV warehouse check + delta sync planner
 * 3) Ranked multi-broker router (Fyers / Upstox / 5paisa / Dhan / TrueData) with 429 failover
 * 4) Priority traffic lanes (INTERACTIVE > BULK_SCAN > WARMUP)
 * 5) Hybrid live-edge candle patching when market is open
 * Zero stocks skipped; returns FULL historical series every time.
 */
async function resolveSpotSeriesWithWarehouse(params: {
  symbol: string;
  yahooSymbol: string;
  interval: ChartInterval;
  range: string;
  configuredBrokers: ConfiguredBrokerCredential[];
  priority: TrafficPriority;
  liveLtp?: number;
  forceRefresh?: boolean;
}): Promise<{ bars: ChartOhlcvBar[]; dataSource: ChartOhlcvResponse['dataSource'] }> {
  const coalesceKey = `SPOT|${params.symbol.trim().toUpperCase()}|${params.interval}|${params.range}`;
  const { value } = await brokerTrafficController.coalesce(coalesceKey, async () => {
    const useWarehouse = !process.env.NODE_TEST_CONTEXT;
    const requestedDays = rangeToDays(params.range, params.interval);
    const existing = useWarehouse
      ? getWarehouseSeries({ symbol: params.symbol, interval: params.interval })
      : { bars: [] as ChartOhlcvBar[], meta: null };

    const plan = computeDeltaFetchPlan({
      meta: existing.meta,
      interval: params.interval,
      requestedRangeDays: requestedDays,
      forceLiveRefresh: params.forceRefresh,
      preferLiveBroker: params.configuredBrokers.length > 0 && params.priority !== 'WARMUP',
    });

    if (plan.mode === 'SKIP' && existing.bars.length > 0) {
      brokerTrafficController.recordWarehouseOutcome('SKIP');
      const liveEdge =
        params.liveLtp && params.liveLtp > 0
          ? applyLiveEdgeToBars(existing.bars, params.interval, params.liveLtp)
          : { bars: existing.bars, patched: false };
      if (liveEdge.patched) brokerTrafficController.recordLiveEdgePatch();
      const src = (existing.meta?.source as ChartOhlcvResponse['dataSource']) || 'YAHOO_DELAYED';
      return { bars: liveEdge.bars, dataSource: src };
    }

    const explicitDates =
      plan.mode === 'DELTA'
        ? { fromDate: plan.fromDate, toDate: plan.toDate }
        : undefined;

    // Multi-broker ranked failover router
    const ranked = brokerTrafficController.rankBrokers(params.configuredBrokers, params.priority);
    for (let i = 0; i < ranked.length; i++) {
      const cred = ranked[i];
      const laneRes = await brokerTrafficController.runWithLane(
        cred.brokerId,
        params.priority,
        () =>
          fetchBrokerChartBars(params.symbol, params.interval, params.range, cred, explicitDates, params.priority)
      );

      if (laneRes.ok && laneRes.value && laneRes.value.length > 0) {
        brokerTrafficController.recordSuccess(cred.brokerId);
        brokerTrafficController.recordWarehouseOutcome(plan.mode === 'DELTA' ? 'DELTA' : 'FULL');
        const src = mapBrokerToDataSource(cred.brokerId);
        if (useWarehouse) {
          try {
            upsertOhlcvBars({
              symbol: params.symbol,
              interval: params.interval,
              bars: laneRes.value,
              source: src ?? cred.brokerId,
            });
            const merged = getWarehouseSeries({ symbol: params.symbol, interval: params.interval });
            const liveEdge =
              params.liveLtp && params.liveLtp > 0
                ? applyLiveEdgeToBars(merged.bars, params.interval, params.liveLtp)
                : { bars: merged.bars, patched: false };
            if (liveEdge.patched) brokerTrafficController.recordLiveEdgePatch();
            return { bars: liveEdge.bars, dataSource: src };
          } catch {
            // fall through to returning freshly fetched bars directly
          }
        }
        return { bars: laneRes.value, dataSource: src };
      }

      if (i < ranked.length - 1) {
        brokerTrafficController.recordFailover(cred.brokerId);
      }
    }

    // If all live brokers are cooling down / unavailable, reuse existing live warehouse bars during WARMUP
    if (existing.bars.length > 0 && isLiveBrokerSource(existing.meta?.source) && params.priority === 'WARMUP') {
      brokerTrafficController.recordWarehouseOutcome('SKIP');
      return {
        bars: existing.bars,
        dataSource: (existing.meta?.source as ChartOhlcvResponse['dataSource']) || 'YAHOO_DELAYED',
      };
    }

    // Fallback to public delayed feed (protected by PUBLIC traffic lane + source guard in warehouse)
    try {
      const yahoo = await fetchYahooChartBars(params.yahooSymbol, params.interval, params.range);
      brokerTrafficController.recordWarehouseOutcome(plan.mode === 'DELTA' ? 'DELTA' : 'FULL');
      if (useWarehouse && yahoo.bars.length > 0) {
        try {
          upsertOhlcvBars({
            symbol: params.symbol,
            interval: params.interval,
            bars: yahoo.bars,
            source: 'YAHOO_DELAYED',
          });
          const merged = getWarehouseSeries({ symbol: params.symbol, interval: params.interval });
          const outBars = merged.bars.length >= yahoo.bars.length ? merged.bars : yahoo.bars;
          const liveEdge =
            params.liveLtp && params.liveLtp > 0
              ? applyLiveEdgeToBars(outBars, params.interval, params.liveLtp)
              : { bars: outBars, patched: false };
          if (liveEdge.patched) brokerTrafficController.recordLiveEdgePatch();
          return {
            bars: liveEdge.bars,
            dataSource: isLiveBrokerSource(merged.meta?.source)
              ? (merged.meta!.source as ChartOhlcvResponse['dataSource'])
              : 'YAHOO_DELAYED',
          };
        } catch {
          // non-fatal warehouse write
        }
      }
      return { bars: yahoo.bars, dataSource: 'YAHOO_DELAYED' as const };
    } catch {
      if (existing.bars.length > 0) {
        const liveEdge =
          params.liveLtp && params.liveLtp > 0
            ? applyLiveEdgeToBars(existing.bars, params.interval, params.liveLtp)
            : { bars: existing.bars, patched: false };
        if (liveEdge.patched) brokerTrafficController.recordLiveEdgePatch();
        return {
          bars: liveEdge.bars,
          dataSource: (existing.meta?.source as ChartOhlcvResponse['dataSource']) || 'YAHOO_DELAYED',
        };
      }
      throw new Error(`No OHLCV data available for ${params.symbol} (${params.interval}).`);
    }
  });
  return value;
}

async function fetchBrokerChartBars(
  symbol: string,
  interval: ChartInterval,
  range: string,
  brokerMeta?: { brokerId?: string; apiKey?: string; accessToken?: string; clientId?: string },
  explicitDates?: { fromDate?: string; toDate?: string },
  priority: TrafficPriority = 'INTERACTIVE'
): Promise<ChartOhlcvBar[] | null> {
  if (!brokerMeta?.brokerId || (!brokerMeta?.accessToken && !brokerMeta?.apiKey && !brokerMeta?.clientId)) {
    return null;
  }
  const resampleSpec = getResampleFetchSpec(interval);
  const queryInterval = resampleSpec ? resampleSpec.baseInterval : interval;
  const finalizeBrokerBars = (rawBars: ChartOhlcvBar[]): ChartOhlcvBar[] =>
    resampleSpec ? resampleOhlcvBars(rawBars, resampleSpec.bucketMinutes) : rawBars;

  try {
    if (brokerMeta.brokerId === 'FYERS') {
      const plan = buildFyersHistoryPlan(symbol, interval, range);
      if (!plan) return null;

      const deltaKey = explicitDates ? `|D:${explicitDates.fromDate}:${explicitDates.toDate}` : '';
      const cacheKey = `${plan.fyersSymbol}|${interval}|${range}${deltaKey}`;
      const fyersTtl = plan.isIntraday ? FYERS_INTRADAY_CACHE_TTL_MS : FYERS_DAILY_CACHE_TTL_MS;
      const cached = fyersHistoryCache.get(cacheKey);
      if (!explicitDates && cached && Date.now() - cached.fetchedAt < fyersTtl && cached.bars.length > 0) {
        return cached.bars;
      }

      const inflight = fyersHistoryInFlight.get(cacheKey);
      if (inflight) {
        return inflight;
      }

      const auth = buildFyersAuthHeader({
        apiKey: brokerMeta.apiKey,
        accessToken: brokerMeta.accessToken,
        clientId: brokerMeta.clientId,
      });
      if (!auth.header) return null;

      const authHeader = auth.header;
      const chunksToFetch =
        explicitDates?.fromDate && explicitDates?.toDate
          ? [{ rangeFrom: explicitDates.fromDate, rangeTo: explicitDates.toDate }]
          : plan.chunks;
      const fyersPriority: 'HIGH' | 'NORMAL' = priority === 'INTERACTIVE' ? 'HIGH' : 'NORMAL';

      const task = (async (): Promise<ChartOhlcvBar[] | null> => {
        const dedup = new Map<number, ChartOhlcvBar>();
        let hadError = false;

        for (const chunk of chunksToFetch) {
          const slot = await fyersRateLimiter.acquireSlot(fyersPriority);
          if (!slot.ok) {
            hadError = true;
            break;
          }
          const qs = new URLSearchParams({
            symbol: plan.fyersSymbol,
            resolution: plan.fyersResolution,
            date_format: '1',
            range_from: chunk.rangeFrom,
            range_to: chunk.rangeTo,
            cont_flag: '1',
          });
          const res = await fetch(`https://api-t1.fyers.in/data/history?${qs.toString()}`, {
            headers: { Authorization: authHeader },
            signal: AbortSignal.timeout(8000),
          });
          const json = (await res.json().catch(() => null)) as {
            s?: string;
            code?: number;
            message?: string;
            candles?: Array<[number, number, number, number, number, number?]>;
          } | null;

          if (!res.ok || json?.s === 'error') {
            if (res.status === 429) {
              fyersRateLimiter.record429Cooldown('Fyers chart /data/history rate limited (429).');
              brokerTrafficController.record429('FYERS', 'Fyers chart /data/history HTTP 429.');
            }
            hadError = true;
            console.warn(
              `[chartDataService] Fyers /data/history failed for ${plan.fyersSymbol} (${interval}):`,
              json?.message || `HTTP ${res.status}`
            );
            continue;
          }

          if (Array.isArray(json?.candles)) {
            for (const c of json!.candles) {
              if (!Array.isArray(c) || c.length < 5) continue;
              const rawTs = Number(c[0]);
              const close = Number(c[4]);
              if (!Number.isFinite(rawTs) || !Number.isFinite(close) || close <= 0) continue;
              const tsMs = rawTs > 1e12 ? rawTs : rawTs * 1000;
              const open = Number(c[1]) > 0 ? Number(c[1]) : close;
              const high = Number(c[2]) > 0 ? Number(c[2]) : Math.max(open, close);
              const low = Number(c[3]) > 0 ? Number(c[3]) : Math.min(open, close);
              const vol = Number(c[5] ?? 0);
              dedup.set(tsMs, {
                timestamp: tsMs,
                open: Math.round(open * 100) / 100,
                high: Math.round(Math.max(high, open, close) * 100) / 100,
                low: Math.round(Math.min(low, open, close) * 100) / 100,
                close: Math.round(close * 100) / 100,
                volume: Number.isFinite(vol) && vol >= 0 ? Math.round(vol) : 0,
              });
            }
          }
        }

        if (dedup.size > 0) {
          let finalBars = Array.from(dedup.values()).sort((a, b) => a.timestamp - b.timestamp);
          if (plan.bucketMinutes) {
            finalBars = resampleOhlcvBars(finalBars, plan.bucketMinutes);
          }
          if (plan.aggregateTo) {
            finalBars = aggregateDailyBarsToPeriod(finalBars, plan.aggregateTo);
          }
          if (finalBars.length > 0 && !explicitDates) {
            fyersHistoryCache.set(cacheKey, { fetchedAt: Date.now(), bars: finalBars });
          }
          return finalBars.length > 0 ? finalBars : null;
        }

        if (hadError) return null;
        return null;
      })();

      fyersHistoryInFlight.set(cacheKey, task);
      try {
        return await task;
      } finally {
        fyersHistoryInFlight.delete(cacheKey);
      }
    }
    if (brokerMeta.brokerId === 'UPSTOX' && brokerMeta.accessToken) {
      const upstoxBars = await fetchUpstoxSpotCandles(
        symbol,
        interval,
        range,
        brokerMeta.accessToken,
        explicitDates
      );
      if (upstoxBars && upstoxBars.length > 0) {
        return upstoxBars;
      }
    }
    if (brokerMeta.brokerId === 'FIVEPAISA' && brokerMeta.accessToken) {
      const fpBars = await fetchFivePaisaSpotCandles(
        symbol,
        interval,
        range,
        brokerMeta.accessToken,
        explicitDates
      );
      if (fpBars && fpBars.length > 0) {
        return fpBars;
      }
    }
    if (brokerMeta.brokerId === 'DHAN' && brokerMeta.accessToken) {
      const res = await fetch(`https://api.dhan.co/charts/historical`, {
        method: 'POST',
        headers: { 'access-token': brokerMeta.accessToken, 'Content-Type': 'application/json' },
        body: JSON.stringify({ securityId: symbol, exchangeSegment: 'NSE_EQ', interval: queryInterval }),
      });
      if (res.status === 429) {
        brokerTrafficController.record429('DHAN', 'Dhan historical HTTP 429.');
      }
      if (res.ok) {
        const json = (await res.json()) as any;
        if (json && Array.isArray(json.data)) {
          return finalizeBrokerBars(
            json.data.map((d: any) => ({
              timestamp: d.timestamp || Date.now(),
              open: d.open,
              high: d.high,
              low: d.low,
              close: d.close,
              volume: d.volume,
            }))
          );
        }
      }
    }
    if (brokerMeta.brokerId === 'TRUEDATA' && (brokerMeta.accessToken || brokerMeta.apiKey)) {
      const res = await fetch(
        `https://history.truedata.in/gethistory?symbol=${encodeURIComponent(symbol)}&interval=${queryInterval}`,
        {
          headers: { Authorization: `Bearer ${brokerMeta.accessToken || brokerMeta.apiKey}` },
        }
      );
      if (res.ok) {
        const json = (await res.json()) as any;
        if (json && Array.isArray(json.data || json.candles)) {
          const list = json.data || json.candles;
          return finalizeBrokerBars(
            list.map((c: any) => ({
              timestamp: typeof c.timestamp === 'number' ? c.timestamp : Date.parse(c.date || c.timestamp),
              open: c.open,
              high: c.high,
              low: c.low,
              close: c.close,
              volume: c.volume || 1000,
            }))
          );
        }
      }
    }
    return null;
  } catch {
    return null;
  }
}


