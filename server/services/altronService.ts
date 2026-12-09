import type { ChartOhlcvBar } from '../../src/types/market.ts';
import {
  computeAltronMacdSeries,
  computeAltronOverlay,
  computeAltronTrendSeries,
  normalizeAltronParams,
  resampleBarsTo3m,
  resampleBarsTo4hIst,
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

const MTF_CACHE_TTL_MS = 2 * 60 * 1000;
const mtfCache = new Map<string, { expiresAt: number; bundle: AltronMtfBundle; bars15m: ChartOhlcvBar[] }>();

const BENCHMARK_CACHE_TTL_MS = 2 * 60 * 1000;
const benchmarkCache = new Map<string, { expiresAt: number; bars: ChartOhlcvBar[]; dataSource: string }>();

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
    });
    const entry = {
      expiresAt: Date.now() + BENCHMARK_CACHE_TTL_MS,
      bars: ds.bars ?? [],
      dataSource: ds.dataSource ?? 'YAHOO_DELAYED',
    };
    benchmarkCache.set(key, entry);
    if (benchmarkCache.size > 300) {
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
    getChartOhlcvDataset({ symbol: sym, interval: '15m', range: '59d', includeNifty: false, brokerMeta }),
    getChartOhlcvDataset({ symbol: sym, interval: '1h', range: '3mo', includeNifty: false, brokerMeta }),
    getChartOhlcvDataset({ symbol: sym, interval: '1d', range: '1y', includeNifty: false, brokerMeta }),
    getChartOhlcvDataset({ symbol: sym, interval: '1w', range: '3y', includeNifty: false, brokerMeta }),
    ...(includeLower
      ? [
          getChartOhlcvDataset({ symbol: sym, interval: '5m', range: '5d', includeNifty: false, brokerMeta }),
          getChartOhlcvDataset({ symbol: sym, interval: '1m', range: '1d', includeNifty: false, brokerMeta }),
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
  const bars1h = getBars(1);
  const bars1d = getBars(2);
  const bars1w = getBars(3);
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

  mtfCache.set(cacheKey, { expiresAt: Date.now() + MTF_CACHE_TTL_MS, bundle, bars15m });
  if (mtfCache.size > 400) {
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
