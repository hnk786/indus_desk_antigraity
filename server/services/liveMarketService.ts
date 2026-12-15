import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import type {
  AltmanZScoreResult,
  CalendarEvent,
  CommodityCategory,
  CommodityStockSensitivity,
  DeskAlert,
  FeedTimestamp,
  FiiDiiSession,
  InstitutionalDeal,
  MarketDataset,
  MomentumHorizonFeedSource,
  MutualFundScheme,
  NewsImpactItem,
  PortfolioModel,
  SectorIndexIntradayResponse,
  SectorIndexIntradayTile,
  Shareholding4QSummary,
  StatementFundamentalsSummary,
  StockForensicProfile,
  StockForensicRedFlag,
  StockRecord,
  TapeInstrument,
  TechnicalScanRecord,
  ValuationBandStats,
  VgmBreakdown,
} from '../../src/types/market.ts';
import type { StockForensics } from '../../src/lib/stockNormalizer.ts';
import { computeVgmRankings } from '../engines/vgmEngine.ts';
import { computeMutualFundStarRatings } from '../engines/mfEngine.ts';
import { isNiftyFnoTicker } from '../../src/data/nseUniverses.ts';
import { buildSeedBrandPresets } from '../../src/data/socialStudioSeed.ts';
import {
  buildSeedAutopilotQueue,
  buildSeedCustomPdfTemplates,
} from '../../src/data/carouselAutopilotSeed.ts';
import {
  canonicalizeScreenerSectorName,
  getCachedScreenerTaxonomyMap,
  hydrateBroaderNseFromScreener,
  loadScreenerTaxonomyForUniverse,
  type ScreenerClassification,
} from './screenerTaxonomyService.ts';
import { fetchRupeevestScreenerSchemes } from './rupeevestService.ts';
import { getPrecomputedMfMaster, mergeStockMfOwnership } from './mfPrecomputeService.ts';
import { fetchLiveFiiDiiAndDeals } from './fiiDiiService.ts';
import {
  fetchFyersQuotesBatch,
  fyersRateLimiter,
  toFyersUnderlyingSymbol,
  type FyersBrokerCredentials,
} from './fyersRateLimiter.ts';
import { isCacheFreshMarketAware } from './altronService.ts';

const CACHE_DIR = path.resolve(process.cwd(), '.cache');
const BUNDLED_NIFTY500_FILE = path.resolve(process.cwd(), 'server', 'data', 'nifty500-constituents.json');
const BUNDLED_DEEP_FUNDAMENTALS_FILE = path.resolve(process.cwd(), 'server', 'data', 'live-nifty500-deep.json');
const BUNDLED_DELIVERY_FILE = path.resolve(process.cwd(), 'server', 'data', 'bse-delivery-pct.json');
const BUNDLED_QUOTES_FALLBACK_FILE = path.resolve(process.cwd(), 'server', 'data', 'nifty500-quotes-fallback.json');
const SNAPSHOT_CACHE_FILE = path.join(CACHE_DIR, 'live-nifty500-snapshot.json');
const CONSTITUENTS_CACHE_FILE = path.join(CACHE_DIR, 'nifty500-constituents.json');
const DEEP_FUNDAMENTALS_CACHE_FILE = path.join(CACHE_DIR, 'live-nifty500-deep.json');
const MF_CACHE_FILE = path.join(CACHE_DIR, 'live-amfi-mfs.json');
const DELIVERY_CACHE_FILE = path.join(CACHE_DIR, 'bse-delivery-pct.json');
const DELIVERY_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours

const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const SNAPSHOT_TTL_MS = 15 * 60 * 1000; // 15 min live cache to minimize API calls
const CONSTITUENTS_TTL_MS = 24 * 60 * 60 * 1000; // 24h Nifty 500 master list cache
const DEEP_TTL_MS = 24 * 60 * 60 * 1000; // 24h audited financial statements cache
const MF_TTL_MS = 15 * 24 * 60 * 60 * 1000; // 15d bi-monthly RupeeVest/AMFI cache
const SYNC_COOLDOWN_MS = 30 * 1000;

export interface Nifty500Constituent {
  ticker: string;
  name: string;
  nseIndustry: string | null;
  series: string;
  isin: string;
}

interface YahooSession {
  cookie: string;
  crumb: string;
  expiresAt: number;
}

interface DeepFundamentalCacheEntry {
  fetchedAt: number;
  group: string | null;
  industry: string | null;
  summary: string | null;
  roePct: number | null;
  rocePct: number | null;
  opmPct: number | null;
  evEbitda: number | null;
  beta: number | null;
  debtToEquity: number | null;
  interestCoverage: number | null;
  cfoToEbitdaPct: number | null;
  revenueCagr3yPct: number | null;
  revenueCagr5yPct?: number | null;
  patCagr3yPct: number | null;
  epsRevisionTrendPct?: number | null;
  promoterHoldingPct: number | null;
  fiiHoldingPct: number | null;
  forensics: StockForensics;
  forensicProfile?: StockForensicProfile;
  statementFundamentals?: StatementFundamentalsSummary;
}

const NSE_TO_MACRO_GROUP: Record<string, string> = {
  'Financial Services': 'Financial Services',
  'Information Technology': 'Information Technology',
  'Oil Gas & Consumable Fuels': 'Energy',
  'Oil, Gas & Consumable Fuels': 'Energy',
  'Automobile and Auto Components': 'Consumer Discretionary',
  'Metals & Mining': 'Commodities',
  Healthcare: 'Healthcare',
  'Fast Moving Consumer Goods': 'Fast Moving Consumer Goods',
  'Capital Goods': 'Industrials',
  Power: 'Utilities',
  Telecommunication: 'Telecommunication',
  Chemicals: 'Commodities',
  'Consumer Durables': 'Consumer Discretionary',
  'Consumer Services': 'Consumer Discretionary',
  Construction: 'Industrials',
  'Construction Materials': 'Commodities',
  Realty: 'Consumer Discretionary',
  Services: 'Services',
  Textiles: 'Consumer Discretionary',
  'Media Entertainment & Publication': 'Consumer Discretionary',
  'Media, Entertainment & Publication': 'Consumer Discretionary',
  'Forest Materials': 'Commodities',
  Diversified: 'Diversified',
};

const FLAGSHIP_MF_SCHEMES: Array<{
  schemeCode: string;
  category: MutualFundScheme['category'];
  benchmark: string;
  expenseRatioPct: number;
}> = [
  { schemeCode: '122639', category: 'Flexi Cap', benchmark: 'NIFTY 500 TRI', expenseRatioPct: 0.63 },
  { schemeCode: '118989', category: 'Mid Cap', benchmark: 'NIFTY Midcap 150 TRI', expenseRatioPct: 0.77 },
  { schemeCode: '119598', category: 'Large Cap', benchmark: 'BSE 100 TRI', expenseRatioPct: 0.85 },
  { schemeCode: '120586', category: 'Large Cap', benchmark: 'NIFTY 100 TRI', expenseRatioPct: 0.9 },
  { schemeCode: '118834', category: 'Large Cap', benchmark: 'NIFTY 100 TRI', expenseRatioPct: 0.54 },
  { schemeCode: '120828', category: 'Small Cap', benchmark: 'NIFTY Smallcap 250 TRI', expenseRatioPct: 0.64 },
  { schemeCode: '118778', category: 'Small Cap', benchmark: 'NIFTY Smallcap 250 TRI', expenseRatioPct: 0.68 },
  { schemeCode: '119775', category: 'Mid Cap', benchmark: 'NIFTY Midcap 150 TRI', expenseRatioPct: 0.48 },
  { schemeCode: '118955', category: 'Flexi Cap', benchmark: 'NIFTY 500 TRI', expenseRatioPct: 0.74 },
  { schemeCode: '120716', category: 'Index/ETF', benchmark: 'NIFTY 50 TRI', expenseRatioPct: 0.18 },
  { schemeCode: '120503', category: 'ELSS', benchmark: 'NIFTY 500 TRI', expenseRatioPct: 0.71 },
  { schemeCode: '119212', category: 'Mid Cap', benchmark: 'NIFTY Midcap 150 TRI', expenseRatioPct: 0.78 },
];

const BENCHMARK_SYMBOLS = [
  '^NSEI',
  '^NSEBANK',
  '^CNXMID',
  '^INDIAVIX',
  'INR=X',
  'BZ=F',
  'CL=F',
  'GC=F',
  'SI=F',
  'HG=F',
  'NG=F',
  'ALI=F',
  '^TNX',
  'DX-Y.NYB',
];

let yahooSession: YahooSession | null = null;
let inFlightDatasetPromise: Promise<MarketDataset> | null = null;
let memoryDataset: MarketDataset | null = null;
let memoryDatasetFetchedAt = 0;
let lastForceSyncAt = 0;
let deepCacheMap: Record<string, DeepFundamentalCacheEntry> | null = null;
const inFlightDeepRequests = new Map<string, Promise<StockRecord | null>>();
let backgroundEnrichRunning = false;

export interface LiveApiMetrics {
  lastSyncAtIso: string | null;
  totalStocksLoaded: number;
  deepEnrichedCount: number;
  lastRefreshHttpCalls: number;
  cacheHit: boolean;
}

let liveApiMetrics: LiveApiMetrics = {
  lastSyncAtIso: null,
  totalStocksLoaded: 0,
  deepEnrichedCount: 0,
  lastRefreshHttpCalls: 0,
  cacheHit: false,
};

function ensureCacheDir() {
  if (!fs.existsSync(CACHE_DIR)) {
    fs.mkdirSync(CACHE_DIR, { recursive: true });
  }
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

function numOrNull(val: unknown): number | null {
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (val && typeof val === 'object' && 'raw' in (val as Record<string, unknown>)) {
    const raw = (val as { raw?: unknown }).raw;
    if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  }
  return null;
}

function formatIstNow(date = new Date()): string {
  return (
    new Intl.DateTimeFormat('en-IN', {
      timeZone: 'Asia/Kolkata',
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    })
      .format(date)
      .replace(',', '') + ' IST'
  );
}

function formatIsoDate(date = new Date()): string {
  return date.toISOString().slice(0, 10);
}

function formatMonthLabel(unixSec: number): string {
  const d = new Date(unixSec * 1000);
  const mon = d.toLocaleString('en-US', { month: 'short', timeZone: 'Asia/Kolkata' });
  const yr = String(d.getFullYear()).slice(-2);
  return `${mon} ${yr}`;
}

function formatDayLabel(unixSec: number): string {
  const d = new Date(unixSec * 1000);
  return d.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    timeZone: 'Asia/Kolkata',
  });
}

async function fetchWithTimeout(
  url: string,
  options: RequestInit = {},
  timeoutMs = 12000
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      ...options,
      signal: controller.signal,
      headers: {
        'User-Agent': USER_AGENT,
        Accept: 'application/json, text/plain, */*',
        ...(options.headers || {}),
      },
    });
  } finally {
    clearTimeout(timer);
  }
}

async function runPool<T, R>(
  items: T[],
  concurrency: number,
  worker: (item: T, idx: number) => Promise<R>
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let nextIdx = 0;
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (nextIdx < items.length) {
      const idx = nextIdx++;
      results[idx] = await worker(items[idx], idx);
    }
  });
  await Promise.all(workers);
  return results;
}

function loadDeepCacheFromDisk(): Record<string, DeepFundamentalCacheEntry> {
  if (deepCacheMap) return deepCacheMap;
  for (const filePath of [DEEP_FUNDAMENTALS_CACHE_FILE, BUNDLED_DEEP_FUNDAMENTALS_FILE]) {
    try {
      if (!fs.existsSync(filePath)) continue;
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      if (parsed && typeof parsed === 'object' && Object.keys(parsed).length > 0) {
        deepCacheMap = parsed as Record<string, DeepFundamentalCacheEntry>;
        return deepCacheMap;
      }
    } catch {
      // ignore corrupt cache
    }
  }
  deepCacheMap = {};
  return deepCacheMap;
}

function saveDeepCacheToDisk() {
  if (!deepCacheMap) return;
  try {
    ensureCacheDir();
    fs.writeFileSync(DEEP_FUNDAMENTALS_CACHE_FILE, JSON.stringify(deepCacheMap), 'utf8');
  } catch {
    // non-fatal
  }
}

async function getYahooSession(forceRefresh = false): Promise<YahooSession | null> {
  const now = Date.now();
  if (!forceRefresh && yahooSession && yahooSession.expiresAt > now) {
    return yahooSession;
  }

  const browserHeaders = {
    'User-Agent': USER_AGENT,
    Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    'Accept-Language': 'en-US,en;q=0.9',
  };

  for (const cookieOrigin of ['https://fc.yahoo.com', 'https://login.yahoo.com']) {
    try {
      const r1 = await fetchWithTimeout(cookieOrigin, { headers: browserHeaders, redirect: 'manual' }, 8000);
      const rawSetCookies =
        typeof (r1.headers as unknown as { getSetCookie?: () => string[] }).getSetCookie === 'function'
          ? (r1.headers as unknown as { getSetCookie: () => string[] }).getSetCookie()
          : (r1.headers.get('set-cookie') || '').split(/,(?=\s*[A-Za-z0-9_-]+=)/);

      const cookie = rawSetCookies
        .map((c) => c.split(';')[0].trim())
        .filter(Boolean)
        .join('; ');
      if (!cookie) continue;

      for (const host of ['query1.finance.yahoo.com', 'query2.finance.yahoo.com']) {
        try {
          const r2 = await fetchWithTimeout(
            `https://${host}/v1/test/getcrumb`,
            {
              headers: {
                'User-Agent': USER_AGENT,
                Accept: 'text/plain,*/*',
                Cookie: cookie,
              },
            },
            8000
          );
          if (!r2.ok) continue;
          const crumb = (await r2.text()).trim();
          if (crumb && !crumb.startsWith('<')) {
            yahooSession = {
              cookie,
              crumb,
              expiresAt: now + 25 * 60 * 1000,
            };
            return yahooSession;
          }
        } catch {
          // try alternate Yahoo host
        }
      }
    } catch {
      // try alternate cookie origin
    }
  }

  return null;
}

/**
 * 1 single HTTP call to official NSE Nifty Indices CSV for all ~500 Nifty 500 constituents.
 */
export async function fetchNifty500Constituents(
  forceRefresh = false
): Promise<{ constituents: Nifty500Constituent[]; httpCalls: number }> {
  if (!forceRefresh && fs.existsSync(CONSTITUENTS_CACHE_FILE)) {
    try {
      const cached = JSON.parse(fs.readFileSync(CONSTITUENTS_CACHE_FILE, 'utf8')) as {
        fetchedAt: number;
        constituents: Nifty500Constituent[];
      };
      if (
        cached?.constituents?.length >= 450 &&
        Date.now() - cached.fetchedAt < CONSTITUENTS_TTL_MS
      ) {
        return { constituents: cached.constituents, httpCalls: 0 };
      }
    } catch {
      // refetch
    }
  }

  let text = '';
  let httpCalls = 0;
  try {
    const res = await fetchWithTimeout(
      'https://www.niftyindices.com/IndexConstituent/ind_nifty500list.csv',
      {
        headers: {
          'User-Agent': USER_AGENT,
          Accept: 'text/csv,text/plain,*/*',
          Referer: 'https://www.niftyindices.com/',
        },
      },
      15000
    );
    httpCalls = 1;
    if (res.ok) {
      text = await res.text();
    }
  } catch {
    // Fallback below when cloud/datacenter IP is blocked by niftyindices.com
  }

  const seen = new Set<string>();
  const constituents: Nifty500Constituent[] = [];
  const trimmed = text.trim();
  const looksLikeHtml = trimmed.startsWith('<') || /^<!doctype/i.test(trimmed);

  if (trimmed && !looksLikeHtml) {
    const lines = trimmed.split(/\r?\n/).slice(1);
    for (const line of lines) {
      if (!line.trim()) continue;
      const cols = line
        .split(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/)
        .map((c) => c.replace(/^"|"$/g, '').trim());
      const name = cols[0] || '';
      const nseIndustry = cols[1] && cols[1].length > 0 ? cols[1] : null;
      const symbol = (cols[2] || '').toUpperCase();
      const series = cols[3] || 'EQ';
      const isin = cols[4] || '';

      if (!symbol || symbol.startsWith('DUMMY') || !/^[A-Z0-9&-]{1,20}$/.test(symbol) || seen.has(symbol)) {
        continue;
      }
      seen.add(symbol);
      constituents.push({
        ticker: symbol,
        name: name || symbol,
        nseIndustry,
        series,
        isin,
      });
    }
  }

  if (constituents.length < 450) {
    if (fs.existsSync(BUNDLED_NIFTY500_FILE)) {
      try {
        const bundled = JSON.parse(fs.readFileSync(BUNDLED_NIFTY500_FILE, 'utf8')) as {
          constituents?: Nifty500Constituent[];
        };
        if (Array.isArray(bundled?.constituents) && bundled.constituents.length >= 450) {
          ensureCacheDir();
          fs.writeFileSync(
            CONSTITUENTS_CACHE_FILE,
            JSON.stringify({ fetchedAt: Date.now(), constituents: bundled.constituents }),
            'utf8'
          );
          return { constituents: bundled.constituents, httpCalls };
        }
      } catch {
        // fall through to error
      }
    }
    throw new Error('Official NSE Nifty 500 constituent CSV unavailable and no bundled fallback found');
  }

  ensureCacheDir();
  fs.writeFileSync(
    CONSTITUENTS_CACHE_FILE,
    JSON.stringify({ fetchedAt: Date.now(), constituents }),
    'utf8'
  );

  return { constituents, httpCalls: 1 };
}

interface BundledQuoteFallbackEntry {
  cmp: number;
  marketCapCr?: number;
  trailingPe?: number;
  fwdPe?: number;
  pbRatio?: number;
  dividendYieldPct?: number;
  epsGrowthPct?: number;
  roePct?: number;
  high52w?: number;
  low52w?: number;
  dma50?: number;
  dma200?: number;
  change1dPct?: number;
  change1yPct?: number;
  avgVolume10d?: number;
}

interface BundledQuotesFallbackStore {
  quotes: Record<string, BundledQuoteFallbackEntry>;
  benchmarks: Record<string, BundledQuoteFallbackEntry>;
}

let cachedBundledQuotesFallback: BundledQuotesFallbackStore | null = null;

function loadBundledQuotesFallback(): BundledQuotesFallbackStore {
  if (cachedBundledQuotesFallback) return cachedBundledQuotesFallback;
  try {
    if (fs.existsSync(BUNDLED_QUOTES_FALLBACK_FILE)) {
      const parsed = JSON.parse(
        fs.readFileSync(BUNDLED_QUOTES_FALLBACK_FILE, 'utf8')
      ) as Partial<BundledQuotesFallbackStore>;
      cachedBundledQuotesFallback = {
        quotes: parsed?.quotes && typeof parsed.quotes === 'object' ? parsed.quotes : {},
        benchmarks:
          parsed?.benchmarks && typeof parsed.benchmarks === 'object' ? parsed.benchmarks : {},
      };
      return cachedBundledQuotesFallback;
    }
  } catch {
    // ignore corrupt bundled fallback
  }
  cachedBundledQuotesFallback = { quotes: {}, benchmarks: {} };
  return cachedBundledQuotesFallback;
}

function buildQuoteFromBaselineEntry(
  symUpper: string,
  base: BundledQuoteFallbackEntry,
  liveCmpOverride?: number
): Record<string, unknown> {
  const cmp = liveCmpOverride && liveCmpOverride > 0 ? liveCmpOverride : base.cmp;
  const scale = base.cmp > 0 && cmp > 0 ? cmp / base.cmp : 1;
  const trailingPe = base.trailingPe && base.trailingPe > 0 ? round1(base.trailingPe * scale) : 0;
  const fwdPe = base.fwdPe && base.fwdPe > 0 ? round1(base.fwdPe * scale) : trailingPe;
  const pbRatio = base.pbRatio && base.pbRatio > 0 ? round2(base.pbRatio * scale) : 0;
  const dividendYieldPct =
    base.dividendYieldPct && base.dividendYieldPct > 0 && scale > 0
      ? round2(base.dividendYieldPct / scale)
      : 0;
  const epsTtm =
    base.trailingPe && base.trailingPe > 0 && base.cmp > 0 ? round2(base.cmp / base.trailingPe) : null;
  const epsFwd =
    epsTtm !== null && base.epsGrowthPct !== undefined
      ? round2(epsTtm * (1 + base.epsGrowthPct / 100))
      : null;
  const bookValue =
    base.pbRatio && base.pbRatio > 0 && base.cmp > 0 ? round2(base.cmp / base.pbRatio) : null;

  return {
    symbol: symUpper,
    regularMarketPrice: cmp,
    regularMarketChangePercent: base.change1dPct ?? 0,
    fiftyDayAverage: base.dma50 ?? cmp,
    twoHundredDayAverage: base.dma200 ?? base.dma50 ?? cmp,
    marketCap:
      base.marketCapCr && base.marketCapCr > 0 ? Math.round(base.marketCapCr * 1e7 * scale) : 0,
    trailingPE: trailingPe,
    forwardPE: fwdPe,
    priceToBook: pbRatio,
    trailingAnnualDividendYield: dividendYieldPct > 0 ? dividendYieldPct / 100 : 0,
    epsTrailingTwelveMonths: epsTtm,
    epsForward: epsFwd,
    bookValue,
    fiftyTwoWeekHigh: base.high52w ?? cmp,
    fiftyTwoWeekLow: base.low52w ?? cmp,
    fiftyTwoWeekChangePercent: base.change1yPct ?? 0,
    averageDailyVolume10Day: base.avgVolume10d ?? 0,
  };
}

function buildQuoteFromSparkPayload(
  symUpper: string,
  resp0: {
    meta?: Record<string, unknown>;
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
  },
  baseline?: BundledQuoteFallbackEntry
): Record<string, unknown> | null {
  const meta = resp0?.meta ?? {};
  const q0 = resp0?.indicators?.quote?.[0];
  const closesRaw = q0?.close ?? [];
  const opensRaw = q0?.open ?? [];
  const highsRaw = q0?.high ?? [];
  const lowsRaw = q0?.low ?? [];
  const volsRaw = q0?.volume ?? [];
  const tsRaw = resp0?.timestamp ?? [];

  const validCloses: number[] = [];
  const validHighs: number[] = [];
  const validLows: number[] = [];
  const validVols: number[] = [];
  let lastOpen: number | null = null;
  let lastHigh: number | null = null;
  let lastLow: number | null = null;
  let lastVol: number | null = null;
  let lastTs: number | null = null;

  for (let i = 0; i < closesRaw.length; i++) {
    const c = closesRaw[i];
    if (typeof c === 'number' && Number.isFinite(c) && c > 0) {
      validCloses.push(c);
      if (typeof opensRaw[i] === 'number' && Number.isFinite(opensRaw[i]!)) lastOpen = opensRaw[i]!;
      if (typeof highsRaw[i] === 'number' && Number.isFinite(highsRaw[i]!)) {
        lastHigh = highsRaw[i]!;
        validHighs.push(lastHigh);
      }
      if (typeof lowsRaw[i] === 'number' && Number.isFinite(lowsRaw[i]!)) {
        lastLow = lowsRaw[i]!;
        validLows.push(lastLow);
      }
      if (typeof volsRaw[i] === 'number' && Number.isFinite(volsRaw[i]!) && volsRaw[i]! >= 0) {
        lastVol = volsRaw[i]!;
        validVols.push(lastVol);
      }
      if (typeof tsRaw[i] === 'number' && Number.isFinite(tsRaw[i]!)) {
        lastTs = tsRaw[i]!;
      }
    }
  }

  const cmp =
    numOrNull(meta.regularMarketPrice) ??
    (validCloses.length > 0 ? validCloses[validCloses.length - 1] : null) ??
    baseline?.cmp ??
    0;
  if (cmp <= 0) return null;

  const prevClose =
    validCloses.length >= 2
      ? validCloses[validCloses.length - 2]
      : numOrNull(meta.chartPreviousClose) ?? cmp;
  const change1dPct =
    numOrNull(meta.regularMarketChangePercent) ??
    (prevClose > 0 ? computeReturnPct(cmp, prevClose) : baseline?.change1dPct ?? 0);

  const sma = (arr: number[], period: number): number | null => {
    if (arr.length < Math.min(10, period)) return null;
    const slice = arr.slice(-period);
    return round2(slice.reduce((a, b) => a + b, 0) / slice.length);
  };

  const dma50 = sma(validCloses, 50) ?? baseline?.dma50 ?? cmp;
  const dma200 =
    validCloses.length >= 120 ? sma(validCloses, 200) ?? baseline?.dma200 ?? dma50 : baseline?.dma200 ?? dma50;
  const avgVol10d =
    validVols.length >= 3
      ? Math.round(validVols.slice(-10).reduce((a, b) => a + b, 0) / Math.min(10, validVols.length))
      : baseline?.avgVolume10d ?? 0;

  const high52w =
    numOrNull(meta.fiftyTwoWeekHigh) ??
    (validHighs.length > 0 ? Math.max(...validHighs, cmp) : baseline?.high52w ?? cmp);
  const low52w =
    numOrNull(meta.fiftyTwoWeekLow) ??
    (validLows.length > 0 ? Math.min(...validLows, cmp) : baseline?.low52w ?? cmp);
  const change1yPct =
    validCloses.length >= 20
      ? computeReturnPct(cmp, validCloses[0])
      : baseline?.change1yPct ?? 0;

  const baseFields = baseline ? buildQuoteFromBaselineEntry(symUpper, baseline, cmp) : {};

  const resolvedOpen = numOrNull(meta.regularMarketOpen) ?? lastOpen;
  const resolvedHigh = numOrNull(meta.regularMarketDayHigh) ?? lastHigh;
  const resolvedLow = numOrNull(meta.regularMarketDayLow) ?? lastLow;

  return {
    ...baseFields,
    symbol: symUpper,
    regularMarketPrice: cmp,
    regularMarketChangePercent: round2(change1dPct),
    regularMarketPreviousClose: prevClose,
    regularMarketOpen: resolvedOpen,
    regularMarketDayHigh: resolvedHigh,
    regularMarketDayLow: resolvedLow,
    regularMarketVolume: numOrNull(meta.regularMarketVolume) ?? lastVol ?? avgVol10d,
    regularMarketTime: numOrNull(meta.regularMarketTime) ?? lastTs ?? Math.floor(Date.now() / 1000),
    averageDailyVolume10Day: avgVol10d,
    fiftyDayAverage: dma50,
    twoHundredDayAverage: dma200,
    fiftyTwoWeekHigh: high52w,
    fiftyTwoWeekLow: low52w,
    fiftyTwoWeekChangePercent: change1yPct,
  };
}

/**
 * Batched Yahoo v7/finance/quote fetcher (up to 95 symbols per single HTTP call).
 * Automatically falls back to crumb-free Yahoo v7/finance/spark + baseline valuation scaling
 * when cloud datacenter IPs hit Yahoo crumb/session rate limits (HTTP 429).
 */
async function fetchYahooQuotesBatched(
  symbols: string[]
): Promise<{ quotes: Map<string, Record<string, unknown>>; httpCalls: number }> {
  const session = await getYahooSession();
  const quotes = new Map<string, Record<string, unknown>>();
  let httpCalls = 0;

  if (session) {
    const chunkSize = 95;
    const chunks: string[][] = [];
    for (let i = 0; i < symbols.length; i += chunkSize) {
      chunks.push(symbols.slice(i, i + chunkSize));
    }

    await runPool(chunks, 3, async (chunk) => {
      const querySymbols = chunk.join(',');
      const hosts = ['query1.finance.yahoo.com', 'query2.finance.yahoo.com'];
      for (let hIdx = 0; hIdx < hosts.length; hIdx++) {
        const url = `https://${hosts[hIdx]}/v7/finance/quote?symbols=${encodeURIComponent(
          querySymbols
        )}&crumb=${encodeURIComponent(session.crumb)}`;
        httpCalls += 1;
        try {
          let res = await fetchWithTimeout(
            url,
            { headers: { 'User-Agent': USER_AGENT, Cookie: session.cookie } },
            12000
          );
          if (res.status === 401 || res.status === 403) {
            const fresh = await getYahooSession(true);
            if (!fresh) break;
            httpCalls += 1;
            res = await fetchWithTimeout(
              `https://${hosts[hIdx]}/v7/finance/quote?symbols=${encodeURIComponent(
                querySymbols
              )}&crumb=${encodeURIComponent(fresh.crumb)}`,
              { headers: { 'User-Agent': USER_AGENT, Cookie: fresh.cookie } },
              12000
            );
          }
          if (res.status === 429 || res.status >= 500) continue;
          if (!res.ok) break;
          const json = (await res.json()) as {
            quoteResponse?: { result?: Record<string, unknown>[] };
          };
          const items = json?.quoteResponse?.result ?? [];
          for (const item of items) {
            const sym = typeof item.symbol === 'string' ? item.symbol.toUpperCase() : '';
            if (sym) quotes.set(sym, item);
          }
          break;
        } catch {
          // try backup Yahoo host
        }
      }
    });
  }

  // Crumb-free Yahoo v7/finance/spark fallback for any symbols missing from v7/finance/quote
  const fallbackStore = loadBundledQuotesFallback();
  const missingSymbols = symbols.filter((s) => !quotes.has(s.toUpperCase()));
  if (missingSymbols.length > 0) {
    const chunkSize = 20;
    const sparkChunks: string[][] = [];
    for (let i = 0; i < missingSymbols.length; i += chunkSize) {
      sparkChunks.push(missingSymbols.slice(i, i + chunkSize));
    }
    await runPool(sparkChunks, 3, async (chunk) => {
      const joined = encodeURIComponent(chunk.join(','));
      const range = chunk.every((s) => !s.endsWith('.NS')) ? '5d' : '1y';
      for (const host of ['query1.finance.yahoo.com', 'query2.finance.yahoo.com']) {
        const url = `https://${host}/v7/finance/spark?symbols=${joined}&range=${range}&interval=1d`;
        httpCalls += 1;
        try {
          const res = await fetchWithTimeout(
            url,
            { headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' } },
            12000
          );
          if (res.status === 429 || res.status >= 500) continue;
          if (!res.ok) break;
          const json = (await res.json()) as {
            spark?: {
              result?: Array<{
                symbol?: string;
                response?: Array<{
                  meta?: Record<string, unknown>;
                  timestamp?: number[];
                  indicators?: { quote?: Array<Record<string, Array<number | null>>> };
                }>;
              }>;
            };
          };
          for (const entry of json?.spark?.result ?? []) {
            const symUpper = (entry.symbol || '').toUpperCase();
            const resp0 = entry.response?.[0];
            if (!symUpper || !resp0) continue;
            const baseline =
              fallbackStore.quotes[symUpper] ?? fallbackStore.benchmarks[symUpper];
            const synth = buildQuoteFromSparkPayload(symUpper, resp0, baseline);
            if (synth) quotes.set(symUpper, synth);
          }
          break;
        } catch {
          // try alternate Yahoo host
        }
      }
    });

    // Hydrate real Today's Open / High / Low from Yahoo v8 /chart/ whenever Spark omitted OHLC arrays
    const missingOpenSyms = missingSymbols.filter((s) => {
      const q = quotes.get(s.toUpperCase());
      return q && (numOrNull(q.regularMarketOpen) === null || numOrNull(q.regularMarketDayHigh) === null);
    });
    if (missingOpenSyms.length > 0) {
      await runPool(missingOpenSyms.slice(0, 250), 12, async (sym) => {
        const symUpper = sym.toUpperCase();
        const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symUpper)}?range=2d&interval=1d`;
        httpCalls += 1;
        try {
          const res = await fetchWithTimeout(
            url,
            { headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' } },
            4500
          );
          if (!res.ok) return;
          const json = (await res.json()) as {
            chart?: { result?: Array<{ meta?: Record<string, unknown>; indicators?: { quote?: Array<{ open?: Array<number | null>; high?: Array<number | null>; low?: Array<number | null>; close?: Array<number | null>; volume?: Array<number | null> }> } }> };
          };
          const r0 = json?.chart?.result?.[0];
          const q0 = r0?.indicators?.quote?.[0];
          const existingQ = quotes.get(symUpper);
          if (!r0 || !existingQ) return;
          const opens = (q0?.open ?? []).filter((v): v is number => typeof v === 'number' && v > 0);
          const highs = (q0?.high ?? []).filter((v): v is number => typeof v === 'number' && v > 0);
          const lows = (q0?.low ?? []).filter((v): v is number => typeof v === 'number' && v > 0);
          const vols = (q0?.volume ?? []).filter((v): v is number => typeof v === 'number' && v >= 0);
          const meta = r0.meta ?? {};
          const realOpen = numOrNull(meta.regularMarketOpen) ?? (opens.length > 0 ? opens[opens.length - 1] : null);
          const realHigh = numOrNull(meta.regularMarketDayHigh) ?? (highs.length > 0 ? highs[highs.length - 1] : null);
          const realLow = numOrNull(meta.regularMarketDayLow) ?? (lows.length > 0 ? lows[lows.length - 1] : null);
          const realVol = numOrNull(meta.regularMarketVolume) ?? (vols.length > 0 ? vols[vols.length - 1] : null);
          if (realOpen !== null) existingQ.regularMarketOpen = realOpen;
          if (realHigh !== null) existingQ.regularMarketDayHigh = realHigh;
          if (realLow !== null) existingQ.regularMarketDayLow = realLow;
          if (realVol !== null) existingQ.regularMarketVolume = realVol;
        } catch {
          // keep spark quote
        }
      });
    }
  }

  // Last-resort bundled baseline fallback if any ticker/benchmark failed both Quote & Spark
  for (const sym of symbols) {
    const symUpper = sym.toUpperCase();
    if (quotes.has(symUpper)) continue;
    const baseline = fallbackStore.quotes[symUpper] ?? fallbackStore.benchmarks[symUpper];
    if (baseline && baseline.cmp > 0) {
      quotes.set(symUpper, buildQuoteFromBaselineEntry(symUpper, baseline));
    }
  }

  return { quotes, httpCalls };
}

interface SparkSeries {
  timestamps: number[];
  closes: number[];
}

/**
 * Batched Yahoo v7/finance/spark fetcher (20 symbols per HTTP call).
 * Fetches 1-year monthly closes for all 500+ stocks in ~26 lightweight calls (~1s total).
 */
async function fetchYahooSparkBatched(
  symbols: string[],
  range: string,
  interval: string
): Promise<{ series: Map<string, SparkSeries>; httpCalls: number }> {
  const chunkSize = 20;
  const chunks: string[][] = [];
  for (let i = 0; i < symbols.length; i += chunkSize) {
    chunks.push(symbols.slice(i, i + chunkSize));
  }

  const series = new Map<string, SparkSeries>();
  let httpCalls = 0;

  await runPool(chunks, 3, async (chunk) => {
    const joined = encodeURIComponent(chunk.join(','));
    for (const host of ['query1.finance.yahoo.com', 'query2.finance.yahoo.com']) {
      const url = `https://${host}/v7/finance/spark?symbols=${joined}&range=${encodeURIComponent(
        range
      )}&interval=${encodeURIComponent(interval)}`;
      httpCalls += 1;
      try {
        const res = await fetchWithTimeout(
          url,
          { headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' } },
          12000
        );
        if (res.status === 429 || res.status >= 500) continue;
        if (!res.ok) break;
        const json = (await res.json()) as {
          spark?: {
            result?: Array<{
              symbol?: string;
              response?: Array<{
                timestamp?: number[];
                indicators?: { quote?: Array<{ close?: Array<number | null> }> };
              }>;
            }>;
          };
        };
        for (const entry of json?.spark?.result ?? []) {
          const sym = (entry.symbol || '').toUpperCase();
          const resp0 = entry.response?.[0];
          const tsRaw = resp0?.timestamp ?? [];
          const closeRaw = resp0?.indicators?.quote?.[0]?.close ?? [];
          const timestamps: number[] = [];
          const closes: number[] = [];
          for (let i = 0; i < Math.min(tsRaw.length, closeRaw.length); i++) {
            const c = closeRaw[i];
            if (typeof c === 'number' && Number.isFinite(c) && c > 0) {
              timestamps.push(tsRaw[i]);
              closes.push(c);
            }
          }
          if (sym && closes.length > 0) {
            series.set(sym, { timestamps, closes });
          }
        }
        break;
      } catch {
        // try alternate host or keep partial resilience
      }
    }
  });

  return { series, httpCalls };
}

function computeReturnPct(current: number, prior: number | undefined): number {
  if (!prior || prior <= 0 || current <= 0) return 0;
  return round2(((current - prior) / prior) * 100);
}

function computeMonthlyBeta(stockCloses: number[], benchCloses: number[]): number | null {
  const len = Math.min(stockCloses.length, benchCloses.length);
  if (len < 6) return null;
  const sRet: number[] = [];
  const bRet: number[] = [];
  for (let i = 1; i < len; i++) {
    const sc0 = stockCloses[stockCloses.length - len + i - 1];
    const sc1 = stockCloses[stockCloses.length - len + i];
    const bc0 = benchCloses[benchCloses.length - len + i - 1];
    const bc1 = benchCloses[benchCloses.length - len + i];
    if (sc0 > 0 && bc0 > 0) {
      sRet.push((sc1 - sc0) / sc0);
      bRet.push((bc1 - bc0) / bc0);
    }
  }
  if (sRet.length < 5) return null;
  const meanS = sRet.reduce((a, b) => a + b, 0) / sRet.length;
  const meanB = bRet.reduce((a, b) => a + b, 0) / bRet.length;
  let cov = 0;
  let varB = 0;
  for (let i = 0; i < sRet.length; i++) {
    cov += (sRet[i] - meanS) * (bRet[i] - meanB);
    varB += (bRet[i] - meanB) ** 2;
  }
  if (varB <= 1e-9) return null;
  return round2(clamp(cov / varB, -1.5, 3.5));
}

function normalizeDividendYieldPct(q: Record<string, unknown>): number {
  const tdy = numOrNull(q.trailingAnnualDividendYield);
  if (tdy !== null && tdy >= 0) {
    return round2(tdy <= 0.35 ? tdy * 100 : tdy);
  }
  const dy = numOrNull(q.dividendYield);
  if (dy !== null && dy >= 0) {
    return round2(dy <= 0.35 ? dy * 100 : dy);
  }
  return 0;
}

function computeEmaLast(values: number[], period: number): number | null {
  if (values.length < period || period <= 1) return null;
  let ema = values.slice(0, period).reduce((acc, v) => acc + v, 0) / period;
  const k = 2 / (period + 1);
  for (let i = period; i < values.length; i++) {
    ema = values[i] * k + ema * (1 - k);
  }
  return round2(ema);
}

function computeWilderRsi14(closes: number[]): number | null {
  const period = 14;
  if (closes.length < period + 2) return null;
  let gainSum = 0;
  let lossSum = 0;
  for (let i = 1; i <= period; i++) {
    const diff = closes[i] - closes[i - 1];
    if (diff >= 0) gainSum += diff;
    else lossSum += -diff;
  }
  let avgGain = gainSum / period;
  let avgLoss = lossSum / period;
  for (let i = period + 1; i < closes.length; i++) {
    const diff = closes[i] - closes[i - 1];
    const gain = diff > 0 ? diff : 0;
    const loss = diff < 0 ? -diff : 0;
    avgGain = (avgGain * (period - 1) + gain) / period;
    avgLoss = (avgLoss * (period - 1) + loss) / period;
  }
  if (avgLoss <= 1e-9) return 100;
  const rs = avgGain / avgLoss;
  return round1(100 - 100 / (1 + rs));
}

function loadCachedSwingSupplementalMaps(): Map<string, TechnicalScanRecord> {
  const out = new Map<string, TechnicalScanRecord>();
  const techFile = path.join(CACHE_DIR, 'tech-scan-v1.json');
  try {
    if (!fs.existsSync(techFile)) return out;
    const parsed = JSON.parse(fs.readFileSync(techFile, 'utf8')) as Record<
      string,
      { fetchedAt?: number; record?: TechnicalScanRecord }
    >;
    const now = Date.now();
    for (const [k, entry] of Object.entries(parsed || {})) {
      if (entry?.record && entry.fetchedAt && now - entry.fetchedAt < 48 * 60 * 60 * 1000) {
        out.set(k.toUpperCase(), entry.record);
      }
    }
  } catch {
    // Non-fatal optional supplemental read
  }
  return out;
}

export function isNseMarketOpenNowIst(nowMs = Date.now()): boolean {
  const ist = new Date(nowMs + 330 * 60_000);
  const dow = ist.getUTCDay();
  if (dow === 0 || dow === 6) return false;
  const mins = ist.getUTCHours() * 60 + ist.getUTCMinutes();
  return mins >= 9 * 60 + 20 && mins <= 15 * 60 + 30;
}

export interface YahooFreshnessEvaluation {
  isRealtime: boolean;
  source: MomentumHorizonFeedSource;
  delayMinutes: number | null;
  quoteTimeIso: string | null;
  cmp: number | null;
  open: number | null;
  high: number | null;
  low: number | null;
  prevClose: number | null;
  volume: number | null;
  avgVol10d: number | null;
}

export function evaluateYahooQuoteFreshness(
  q: Record<string, unknown> | undefined,
  nowMs = Date.now()
): YahooFreshnessEvaluation {
  if (!q) {
    return {
      isRealtime: false,
      source: 'UNAVAILABLE',
      delayMinutes: null,
      quoteTimeIso: null,
      cmp: null,
      open: null,
      high: null,
      low: null,
      prevClose: null,
      volume: null,
      avgVol10d: null,
    };
  }

  const cmp = numOrNull(q.regularMarketPrice);
  const open = numOrNull(q.regularMarketOpen);
  const high = numOrNull(q.regularMarketDayHigh);
  const low = numOrNull(q.regularMarketDayLow);
  const prevClose = numOrNull(q.regularMarketPreviousClose);
  const volume = numOrNull(q.regularMarketVolume);
  const avgVol10d =
    numOrNull(q.averageDailyVolume10Day) ?? numOrNull(q.averageDailyVolume3Month);
  const delayRaw = numOrNull(q.exchangeDataDelayedBy);
  const regTimeSec = numOrNull(q.regularMarketTime);
  const quoteTimeIso =
    regTimeSec !== null && regTimeSec > 1e9 ? new Date(regTimeSec * 1000).toISOString() : null;

  const hasValidOhlc =
    cmp !== null &&
    cmp > 0 &&
    open !== null &&
    open > 0 &&
    high !== null &&
    high > 0 &&
    low !== null &&
    low > 0 &&
    prevClose !== null &&
    prevClose > 0;

  const explicitlyDelayed = delayRaw !== null && delayRaw > 0;
  const ageSec = regTimeSec !== null ? Math.max(0, Math.round(nowMs / 1000 - regTimeSec)) : null;
  const liveMarket = isNseMarketOpenNowIst(nowMs);
  const staleDuringLiveSession = liveMarket && (ageSec === null || ageSec > 180);

  if (!hasValidOhlc || explicitlyDelayed || staleDuringLiveSession) {
    const inferredDelay = explicitlyDelayed
      ? delayRaw
      : staleDuringLiveSession && ageSec !== null
      ? Math.max(1, Math.round(ageSec / 60))
      : delayRaw;
    return {
      isRealtime: false,
      source: 'UNAVAILABLE',
      delayMinutes: inferredDelay,
      quoteTimeIso,
      cmp,
      open: null,
      high: null,
      low: null,
      prevClose: null,
      volume: null,
      avgVol10d,
    };
  }

  return {
    isRealtime: true,
    source: 'YAHOO_REALTIME',
    delayMinutes: 0,
    quoteTimeIso,
    cmp: round2(cmp),
    open: round2(open),
    high: round2(high),
    low: round2(low),
    prevClose: round2(prevClose),
    volume,
    avgVol10d,
  };
}

function isBfsiClassification(sector: string | null, industry: string | null): boolean {
  const combined = `${sector ?? ''} ${industry ?? ''}`.toLowerCase();
  return (
    combined.includes('financial') ||
    combined.includes('bank') ||
    combined.includes('nbfc') ||
    combined.includes('insurance') ||
    combined.includes('capital market')
  );
}

/**
 * Deterministic Piotroski F-Score (0..9) from real 2-year audited financial statements.
 * Returns null if BFSI or if fewer than 6 real underlying accounting signals can be computed.
 * Never falls back to 6 or 0.
 */
function computeRealPiotroskiFromStatements(
  isBfsi: boolean,
  inc0: Record<string, unknown> | undefined,
  inc1: Record<string, unknown> | undefined,
  bs0: Record<string, unknown> | undefined,
  bs1: Record<string, unknown> | undefined,
  cf0: Record<string, unknown> | undefined
): { score: number | null; signals: NonNullable<StockForensicProfile['piotroski']>['signals'] } {
  if (isBfsi || !inc0 || !bs0 || !cf0) {
    return { score: null, signals: [] };
  }

  const netIncome0 = numOrNull(inc0.netIncome);
  const netIncome1 = numOrNull(inc1?.netIncome);
  const rev0 = numOrNull(inc0.totalRevenue);
  const rev1 = numOrNull(inc1?.totalRevenue);
  const gp0 = numOrNull(inc0.grossProfit);
  const gp1 = numOrNull(inc1?.grossProfit);

  const assets0 = numOrNull(bs0.totalAssets);
  const assets1 = numOrNull(bs1?.totalAssets);
  const ltd0 = numOrNull(bs0.longTermDebt) ?? 0;
  const ltd1 = numOrNull(bs1?.longTermDebt) ?? 0;
  const ca0 = numOrNull(bs0.totalCurrentAssets);
  const cl0 = numOrNull(bs0.totalCurrentLiabilities);
  const ca1 = numOrNull(bs1?.totalCurrentAssets);
  const cl1 = numOrNull(bs1?.totalCurrentLiabilities);
  const cs0 = numOrNull(bs0.commonStock);
  const cs1 = numOrNull(bs1?.commonStock);

  const cfo0 = numOrNull(cf0.totalCashFromOperatingActivities);

  const roa0 = netIncome0 !== null && assets0 && assets0 > 0 ? netIncome0 / assets0 : null;
  const roa1 = netIncome1 !== null && assets1 && assets1 > 0 ? netIncome1 / assets1 : null;
  const cr0 = ca0 !== null && cl0 && cl0 > 0 ? ca0 / cl0 : null;
  const cr1 = ca1 !== null && cl1 && cl1 > 0 ? ca1 / cl1 : null;
  const gm0 = gp0 !== null && rev0 && rev0 > 0 ? gp0 / rev0 : null;
  const gm1 = gp1 !== null && rev1 && rev1 > 0 ? gp1 / rev1 : null;
  const at0 = rev0 !== null && assets0 && assets0 > 0 ? rev0 / assets0 : null;
  const at1 = rev1 !== null && assets1 && assets1 > 0 ? rev1 / assets1 : null;
  const lev0 = assets0 && assets0 > 0 ? ltd0 / assets0 : null;
  const lev1 = assets1 && assets1 > 0 ? ltd1 / assets1 : null;

  const signals: NonNullable<StockForensicProfile['piotroski']>['signals'] = [];
  let verifiable = 0;

  if (roa0 !== null) {
    verifiable++;
    signals.push({
      id: 'F1',
      group: 'Profitability',
      label: 'Positive Return on Assets (ROA > 0)',
      passed: roa0 > 0,
      metricDetail: `ROA ${(roa0 * 100).toFixed(2)}%`,
    });
  }
  if (cfo0 !== null) {
    verifiable++;
    signals.push({
      id: 'F2',
      group: 'Profitability',
      label: 'Positive Operating Cash Flow (CFO > 0)',
      passed: cfo0 > 0,
      metricDetail: `CFO ₹${Math.round(cfo0 / 1e7).toLocaleString('en-IN')} Cr`,
    });
  }
  if (roa0 !== null && roa1 !== null) {
    verifiable++;
    signals.push({
      id: 'F3',
      group: 'Profitability',
      label: 'Improving ROA (ΔROA > 0)',
      passed: roa0 > roa1,
      metricDetail: `${(roa1 * 100).toFixed(2)}% → ${(roa0 * 100).toFixed(2)}%`,
    });
  }
  if (cfo0 !== null && netIncome0 !== null) {
    verifiable++;
    signals.push({
      id: 'F4',
      group: 'Profitability',
      label: 'Cash-Backed Earnings (CFO > Net Income)',
      passed: cfo0 > netIncome0,
      metricDetail: `CFO/PAT ${netIncome0 > 0 ? ((cfo0 / netIncome0) * 100).toFixed(0) : '—'}%`,
    });
  }
  if (lev0 !== null && lev1 !== null) {
    verifiable++;
    signals.push({
      id: 'F5',
      group: 'Leverage & Liquidity',
      label: 'Lower Long-Term Leverage (ΔDebt/Assets ≤ 0)',
      passed: lev0 <= lev1 + 0.001,
      metricDetail: `${(lev1 * 100).toFixed(1)}% → ${(lev0 * 100).toFixed(1)}%`,
    });
  }
  if (cr0 !== null && cr1 !== null) {
    verifiable++;
    signals.push({
      id: 'F6',
      group: 'Leverage & Liquidity',
      label: 'Higher Current Ratio (ΔCR > 0)',
      passed: cr0 > cr1,
      metricDetail: `${cr1.toFixed(2)}x → ${cr0.toFixed(2)}x`,
    });
  }
  if (cs0 !== null && cs1 !== null) {
    verifiable++;
    signals.push({
      id: 'F7',
      group: 'Leverage & Liquidity',
      label: 'No Equity Dilution (Shares Stable)',
      passed: cs0 <= cs1 * 1.01,
      metricDetail: cs0 <= cs1 * 1.01 ? 'No dilution' : 'Equity diluted YoY',
    });
  }
  if (gm0 !== null && gm1 !== null) {
    verifiable++;
    signals.push({
      id: 'F8',
      group: 'Operating Efficiency',
      label: 'Expanding Gross Margin (ΔGM > 0)',
      passed: gm0 > gm1,
      metricDetail: `${(gm1 * 100).toFixed(1)}% → ${(gm0 * 100).toFixed(1)}%`,
    });
  }
  if (at0 !== null && at1 !== null) {
    verifiable++;
    signals.push({
      id: 'F9',
      group: 'Operating Efficiency',
      label: 'Higher Asset Turnover (ΔAT > 0)',
      passed: at0 > at1,
      metricDetail: `${at1.toFixed(2)}x → ${at0.toFixed(2)}x`,
    });
  }

  if (verifiable < 6) {
    return { score: null, signals: [] };
  }

  const passedCount = signals.filter((s) => s.passed).length;
  return { score: clamp(passedCount, 0, 9), signals };
}

/**
 * Fetches deep live fundamentals & 4Y audited statements for a single Nifty 500 ticker
 * via 1 single Yahoo v10/quoteSummary call (~45ms), cached on disk for 24h.
 */
async function fetchDeepFundamentalsForTicker(
  ticker: string,
  nseSector: string | null,
  marketCapCr: number
): Promise<DeepFundamentalCacheEntry | null> {
  const cache = loadDeepCacheFromDisk();
  const existing = cache[ticker];
  if (existing && Date.now() - existing.fetchedAt < DEEP_TTL_MS) {
    return existing;
  }

  const session = await getYahooSession();
  if (!session) return existing ?? null;
  const mods =
    'assetProfile,summaryDetail,defaultKeyStatistics,financialData,majorHoldersBreakdown,earningsTrend';
  const summaryUrl = `https://query1.finance.yahoo.com/v10/finance/quoteSummary/${encodeURIComponent(
    `${ticker}.NS`
  )}?modules=${mods}&crumb=${encodeURIComponent(session.crumb)}`;

  const tsTypes = [
    'annualTotalRevenue',
    'annualNetIncome',
    'annualGrossProfit',
    'annualEBIT',
    'annualDepreciationAndAmortization',
    'annualSellingGeneralAndAdministration',
    'annualTotalAssets',
    'annualCurrentAssets',
    'annualCashAndCashEquivalents',
    'annualAccountsReceivable',
    'annualCurrentLiabilities',
    'annualLongTermDebt',
    'annualOrdinarySharesNumber',
    'annualRetainedEarnings',
    'annualTotalLiabilitiesNetMinorityInterest',
    'annualOperatingCashFlow',
    'annualCapitalExpenditure',
    'annualInterestExpense',
    'quarterlyTotalRevenue',
    'quarterlyNetIncome',
    'quarterlyEBIT',
    'quarterlyOperatingCashFlow',
    'quarterlyCapitalExpenditure',
  ].join(',');
  const nowSec = Math.floor(Date.now() / 1000);
  const p1Sec = nowSec - 5 * 365 * 86400;
  const tsUrl = `https://query1.finance.yahoo.com/ws/fundamentals-timeseries/v1/finance/timeseries/${encodeURIComponent(
    `${ticker}.NS`
  )}?type=${tsTypes}&period1=${p1Sec}&period2=${nowSec}`;

  let [res, tsRes] = await Promise.all([
    fetchWithTimeout(summaryUrl, { headers: { 'User-Agent': USER_AGENT, Cookie: session.cookie } }, 12000),
    fetchWithTimeout(tsUrl, { headers: { 'User-Agent': USER_AGENT } }, 12000).catch(() => null),
  ]);

  if (res.status === 401 || res.status === 403) {
    const fresh = await getYahooSession(true);
    if (!fresh) return existing ?? null;
    res = await fetchWithTimeout(
      `https://query1.finance.yahoo.com/v10/finance/quoteSummary/${encodeURIComponent(
        `${ticker}.NS`
      )}?modules=${mods}&crumb=${encodeURIComponent(fresh.crumb)}`,
      { headers: { 'User-Agent': USER_AGENT, Cookie: fresh.cookie } },
      12000
    );
  }
  if (!res.ok) return null;

  const json = (await res.json()) as {
    quoteSummary?: { result?: Array<Record<string, unknown>> };
  };
  const root = json?.quoteSummary?.result?.[0];
  if (!root) return null;

  // Parse 4-year audited annual statement timeseries (latest first)
  const tsSeries = new Map<string, number[]>();
  if (tsRes && tsRes.ok) {
    try {
      const tsJson = (await tsRes.json()) as {
        timeseries?: { result?: Array<Record<string, unknown>> };
      };
      for (const item of tsJson?.timeseries?.result ?? []) {
        const meta = item.meta as { type?: string[] } | undefined;
        const key = meta?.type?.[0];
        if (!key) continue;
        const arr = Array.isArray(item[key]) ? (item[key] as Array<Record<string, unknown>>) : [];
        const sorted = [...arr]
          .filter((p) => typeof p?.asOfDate === 'string' && numOrNull(p?.reportedValue) !== null)
          .sort((a, b) => String(b.asOfDate).localeCompare(String(a.asOfDate)));
        tsSeries.set(
          key,
          sorted.map((p) => numOrNull(p.reportedValue)!)
        );
      }
    } catch {
      // ignore malformed timeseries
    }
  }

  const tsVal = (key: string, idx = 0): number | null => {
    const arr = tsSeries.get(key);
    return arr && idx < arr.length ? arr[idx] : null;
  };

  const maxYears = Math.max(
    tsSeries.get('annualTotalRevenue')?.length ?? 0,
    tsSeries.get('annualTotalAssets')?.length ?? 0,
    tsSeries.get('annualNetIncome')?.length ?? 0
  );

  const incHist: Record<string, unknown>[] = [];
  const bsHist: Record<string, unknown>[] = [];
  const cfHist: Record<string, unknown>[] = [];
  for (let i = 0; i < maxYears; i++) {
    incHist.push({
      totalRevenue: tsVal('annualTotalRevenue', i),
      netIncome: tsVal('annualNetIncome', i),
      grossProfit: tsVal('annualGrossProfit', i),
      ebit: tsVal('annualEBIT', i),
      interestExpense: tsVal('annualInterestExpense', i),
    });
    bsHist.push({
      totalAssets: tsVal('annualTotalAssets', i),
      totalCurrentAssets: tsVal('annualCurrentAssets', i),
      totalCurrentLiabilities: tsVal('annualCurrentLiabilities', i),
      longTermDebt: tsVal('annualLongTermDebt', i),
      commonStock: tsVal('annualOrdinarySharesNumber', i),
      retainedEarnings: tsVal('annualRetainedEarnings', i),
      totalLiab: tsVal('annualTotalLiabilitiesNetMinorityInterest', i),
    });
    cfHist.push({
      totalCashFromOperatingActivities: tsVal('annualOperatingCashFlow', i),
    });
  }

  const profile = (root.assetProfile as Record<string, unknown>) || {};
  const fin = (root.financialData as Record<string, unknown>) || {};
  const stats = (root.defaultKeyStatistics as Record<string, unknown>) || {};
  const holders = (root.majorHoldersBreakdown as Record<string, unknown>) || {};

  const group = typeof profile.sector === 'string' && profile.sector.trim() ? profile.sector.trim() : null;
  const industry =
    typeof profile.industry === 'string' && profile.industry.trim() ? profile.industry.trim() : null;
  const summary =
    typeof profile.longBusinessSummary === 'string' && profile.longBusinessSummary.trim()
      ? profile.longBusinessSummary.trim().slice(0, 460)
      : null;

  const isBfsi = isBfsiClassification(nseSector ?? group, industry);

  const roeRaw = numOrNull(fin.returnOnEquity);
  const opmRaw = numOrNull(fin.operatingMargins);
  const evEbitda = numOrNull(stats.enterpriseToEbitda);
  const beta = numOrNull(stats.beta);
  const dteRaw = numOrNull(fin.debtToEquity);
  const debtToEquity = dteRaw !== null ? round2(dteRaw > 15 ? dteRaw / 100 : dteRaw) : null;

  const ocf = numOrNull(fin.operatingCashflow) ?? numOrNull(cfHist[0]?.totalCashFromOperatingActivities);
  const ebitda = numOrNull(fin.ebitda);
  const cfoToEbitdaPct =
    ocf !== null && ebitda !== null && ebitda > 0 ? round1((ocf / ebitda) * 100) : null;

  // Real ROCE = EBIT / (Total Assets - Current Liabilities)
  const ebit0 = numOrNull(incHist[0]?.ebit) ?? numOrNull(incHist[0]?.operatingIncome);
  const assets0 = numOrNull(bsHist[0]?.totalAssets);
  const cl0 = numOrNull(bsHist[0]?.totalCurrentLiabilities) ?? 0;
  const capEmp = assets0 !== null ? assets0 - cl0 : null;
  const rocePct =
    ebit0 !== null && capEmp !== null && capEmp > 0
      ? round1(clamp((ebit0 / capEmp) * 100, -100, 150))
      : null;

  const intExp = numOrNull(incHist[0]?.interestExpense);
  const interestCoverage =
    ebit0 !== null && intExp !== null && Math.abs(intExp) > 0
      ? round1(ebit0 / Math.abs(intExp))
      : null;

  // Real 3Y & multi-year (up to 4-5Y) Sales & PAT CAGR from audited annual statements
  let revenueCagr3yPct: number | null = null;
  let revenueCagr5yPct: number | null = null;
  let patCagr3yPct: number | null = null;
  if (incHist.length >= 2) {
    const years = Math.min(3, incHist.length - 1);
    const revNew = numOrNull(incHist[0]?.totalRevenue);
    const revOld = numOrNull(incHist[years]?.totalRevenue);
    if (revNew && revOld && revNew > 0 && revOld > 0) {
      revenueCagr3yPct = round1((Math.pow(revNew / revOld, 1 / years) - 1) * 100);
    }
    if (incHist.length >= 5) {
      const span = incHist.length - 1;
      const revOldest = numOrNull(incHist[span]?.totalRevenue);
      if (revNew && revOldest && revNew > 0 && revOldest > 0) {
        revenueCagr5yPct = round1((Math.pow(revNew / revOldest, 1 / span) - 1) * 100);
      }
    }
    const patNew = numOrNull(incHist[0]?.netIncome);
    const patOld = numOrNull(incHist[years]?.netIncome);
    if (patNew && patOld && patNew > 0 && patOld > 0) {
      patCagr3yPct = round1((Math.pow(patNew / patOld, 1 / years) - 1) * 100);
    }
  }
  if (revenueCagr3yPct === null) {
    const rg = numOrNull(fin.revenueGrowth);
    if (rg !== null) revenueCagr3yPct = round1(rg * 100);
  }
  if (patCagr3yPct === null) {
    const eg = numOrNull(fin.earningsGrowth);
    if (eg !== null) patCagr3yPct = round1(eg * 100);
  }

  // Real analyst consensus EPS revision trend (30d) if Yahoo earningsTrend has non-empty figures
  let epsRevisionTrendPct: number | null = null;
  const earningsTrendRoot = (root.earningsTrend as Record<string, unknown>) || {};
  const trendList = Array.isArray(earningsTrendRoot.trend)
    ? (earningsTrendRoot.trend as Array<Record<string, unknown>>)
    : [];
  const currYearTrend =
    trendList.find((t) => t.period === '0y') ?? trendList.find((t) => t.period === '+1y');
  if (currYearTrend) {
    const epsTrend = (currYearTrend.epsTrend as Record<string, unknown>) || {};
    const curEst = numOrNull(epsTrend.current);
    const ago30 = numOrNull(epsTrend.days30Ago);
    if (curEst !== null && ago30 !== null && Math.abs(ago30) > 0.05) {
      epsRevisionTrendPct = round1(clamp(((curEst - ago30) / Math.abs(ago30)) * 100, -50, 50));
    }
  }

  const insidersRaw = numOrNull(holders.insidersPercentHeld);
  const instRaw = numOrNull(holders.institutionsPercentHeld);
  const promoterHoldingPct = insidersRaw !== null ? round1(clamp(insidersRaw * 100, 0, 95)) : null;
  const fiiHoldingPct = instRaw !== null ? round1(clamp(instRaw * 100, 0, 95)) : null;

  // Real deterministic Piotroski F-Score (never silent 6!)
  const piotroskiCalc = computeRealPiotroskiFromStatements(
    isBfsi,
    incHist[0],
    incHist[1],
    bsHist[0],
    bsHist[1],
    cfHist[0]
  );

  // Real Altman Z-Score from audited statements (non-BFSI only)
  let altmanResult: AltmanZScoreResult | null = null;
  if (!isBfsi && bsHist[0] && incHist[0] && assets0 && assets0 > 0) {
    const ca0 = numOrNull(bsHist[0].totalCurrentAssets);
    const re0 = numOrNull(bsHist[0].retainedEarnings);
    const tl0 = numOrNull(bsHist[0].totalLiab);
    const rev0 = numOrNull(incHist[0].totalRevenue);
    const mktCapInr = marketCapCr * 1e7;
    if (ca0 !== null && re0 !== null && ebit0 !== null && tl0 && tl0 > 0 && rev0 !== null) {
      const wc = ca0 - cl0;
      const x1 = wc / assets0;
      const x2 = re0 / assets0;
      const x3 = ebit0 / assets0;
      const x4 = mktCapInr / tl0;
      const x5 = rev0 / assets0;
      const z = round2(clamp(1.2 * x1 + 1.4 * x2 + 3.3 * x3 + 0.6 * x4 + 1.0 * x5, -5, 25));
      const zone: AltmanZScoreResult['zone'] =
        z > 2.99 ? 'Safe' : z >= 1.81 ? 'Grey' : 'Distress';
      altmanResult = {
        score: z,
        zone,
        label:
          zone === 'Safe'
            ? 'Safe > 2.99'
            : zone === 'Grey'
            ? 'Grey 1.81–2.99'
            : 'Distress < 1.81',
        components: {
          x1WorkingCapitalToAssets: round2(x1),
          x2RetainedEarningsToAssets: round2(x2),
          x3EbitToAssets: round2(x3),
          x4MarketCapToLiabilities: round2(x4),
          x5SalesToAssets: round2(x5),
        },
      };
    }
  }

  const flags: string[] = [];
  const activeRedFlags: StockForensicRedFlag[] = [];
  if (!isBfsi && cfoToEbitdaPct !== null && cfoToEbitdaPct < 65) {
    flags.push(`Low Cash Conversion (CFO/EBITDA ${cfoToEbitdaPct}%)`);
    activeRedFlags.push({
      code: 'LOW_CFO_CONVERSION',
      label: 'Low CFO / EBITDA',
      severity: 'WARNING',
      metricValue: `${cfoToEbitdaPct}%`,
      detail: `Audited operating cash flow to EBITDA conversion is ${cfoToEbitdaPct}% (<65% institutional threshold).`,
    });
  }
  if (!isBfsi && altmanResult !== null && altmanResult.score < 1.81) {
    flags.push(`Altman Z Distress (${altmanResult.score.toFixed(2)})`);
    activeRedFlags.push({
      code: 'ALTMAN_DISTRESS',
      label: 'Altman Z Distress',
      severity: 'CRITICAL',
      metricValue: altmanResult.score.toFixed(2),
      detail: `Audited Altman Z-Score of ${altmanResult.score.toFixed(2)} falls below the 1.81 distress threshold.`,
    });
  }
  if (!isBfsi && debtToEquity !== null && debtToEquity > 2.0) {
    flags.push(`Elevated Leverage (D/E ${debtToEquity.toFixed(2)}x)`);
  }

  const toCr = (v: number | null): number | null =>
    v !== null && Number.isFinite(v) ? round1(v / 1e7) : null;
  const sumLast4 = (key: string): number | null => {
    const arr = tsSeries.get(key);
    if (!arr || arr.length < 4) return null;
    return arr[0] + arr[1] + arr[2] + arr[3];
  };

  const qRev0 = tsVal('quarterlyTotalRevenue', 0);
  const qRev4 = tsVal('quarterlyTotalRevenue', 4);
  const qPat0 = tsVal('quarterlyNetIncome', 0);
  const qPat4 = tsVal('quarterlyNetIncome', 4);
  const qEbit0 = tsVal('quarterlyEBIT', 0);

  const quarterlyRevYoYPct =
    qRev0 !== null && qRev4 !== null && Math.abs(qRev4) > 1e5
      ? round1(((qRev0 - qRev4) / Math.abs(qRev4)) * 100)
      : null;
  const quarterlyPatYoYPct =
    qPat0 !== null && qPat4 !== null && Math.abs(qPat4) > 1e5
      ? round1(((qPat0 - qPat4) / Math.abs(qPat4)) * 100)
      : null;
  const quarterlyOpmLatestPct =
    qRev0 !== null && qEbit0 !== null && qRev0 > 1e5
      ? round1((qEbit0 / qRev0) * 100)
      : null;

  const rev0Raw = tsVal('annualTotalRevenue', 0);
  const rev1Raw = tsVal('annualTotalRevenue', 1);
  const ar0Raw = tsVal('annualAccountsReceivable', 0);
  const ar1Raw = tsVal('annualAccountsReceivable', 1);
  const da0Raw = tsVal('annualDepreciationAndAmortization', 0);
  const da1Raw = tsVal('annualDepreciationAndAmortization', 1);
  const cash0Raw = tsVal('annualCashAndCashEquivalents', 0);
  const debt0Raw = tsVal('annualLongTermDebt', 0);
  const capex0Raw = tsVal('annualCapitalExpenditure', 0);

  const ttmRevenueCr =
    toCr(sumLast4('quarterlyTotalRevenue')) ?? toCr(rev0Raw);
  const ttmPatCr =
    toCr(sumLast4('quarterlyNetIncome')) ?? toCr(tsVal('annualNetIncome', 0));
  const ttmEbitVal = sumLast4('quarterlyEBIT') ?? tsVal('annualEBIT', 0);
  const ttmEbitdaCr =
    ttmEbitVal !== null
      ? round1((ttmEbitVal + Math.max(0, da0Raw ?? 0)) / 1e7)
      : toCr(numOrNull(fin.ebitda));
  const ttmOcfRaw = sumLast4('quarterlyOperatingCashFlow') ?? tsVal('annualOperatingCashFlow', 0);
  const ttmCapexRaw = sumLast4('quarterlyCapitalExpenditure') ?? capex0Raw;
  const ttmFcfCr =
    ttmOcfRaw !== null
      ? round1((ttmOcfRaw - Math.abs(ttmCapexRaw ?? 0)) / 1e7)
      : null;
  const netDebtCr =
    debt0Raw !== null || cash0Raw !== null
      ? round1(((debt0Raw ?? 0) - (cash0Raw ?? 0)) / 1e7)
      : null;
  const cashCr = toCr(cash0Raw);
  const capexCr = capex0Raw !== null ? round1(Math.abs(capex0Raw) / 1e7) : null;

  const receivableDaysCurrent =
    !isBfsi && ar0Raw !== null && rev0Raw !== null && rev0Raw > 0
      ? round1((ar0Raw / rev0Raw) * 365)
      : null;
  const receivableDaysPrior =
    !isBfsi && ar1Raw !== null && rev1Raw !== null && rev1Raw > 0
      ? round1((ar1Raw / rev1Raw) * 365)
      : null;

  const statementFundamentals: StatementFundamentalsSummary = {
    ttmRevenueCr,
    ttmEbitdaCr,
    ttmPatCr,
    ttmFcfCr,
    netDebtCr,
    cashCr,
    capexCr,
    quarterlyRevYoYPct,
    quarterlyPatYoYPct,
    quarterlyOpmLatestPct,
    receivableDaysCurrent,
    receivableDaysPrior,
    annualPeriodsCount: maxYears,
    quarterlyPeriodsCount: tsSeries.get('quarterlyTotalRevenue')?.length ?? 0,
  };

  // Real Beneish M-Score from 2 consecutive audited annual filings (when non-BFSI & required lines exist)
  let beneishScoreReal: number | null = null;
  let beneishFlagReal: StockForensics['beneishFlag'] = null;
  const assets1Raw = tsVal('annualTotalAssets', 1);
  const gp0Raw = tsVal('annualGrossProfit', 0);
  const gp1Raw = tsVal('annualGrossProfit', 1);
  if (
    !isBfsi &&
    rev0Raw && rev1Raw && rev0Raw > 0 && rev1Raw > 0 &&
    assets0 && assets1Raw && assets0 > 0 && assets1Raw > 0 &&
    gp0Raw !== null && gp1Raw !== null &&
    ar0Raw !== null && ar1Raw !== null
  ) {
    const dsri = (ar0Raw / rev0Raw) / Math.max(0.005, ar1Raw / rev1Raw);
    const gm0 = gp0Raw / rev0Raw;
    const gm1 = gp1Raw / rev1Raw;
    const gmi = gm0 > 0 ? gm1 / gm0 : 1.0;
    const ca0 = numOrNull(bsHist[0]?.totalCurrentAssets) ?? 0;
    const ca1 = numOrNull(bsHist[1]?.totalCurrentAssets) ?? 0;
    const aqi0 = Math.max(0, 1 - ca0 / assets0);
    const aqi1 = Math.max(0.01, 1 - ca1 / assets1Raw);
    const aqi = aqi0 / aqi1;
    const sgi = rev0Raw / rev1Raw;
    const depi = da0Raw && da1Raw && da0Raw > 0 && da1Raw > 0 ? da1Raw / da0Raw : 1.0;
    const sga0 = tsVal('annualSellingGeneralAndAdministration', 0);
    const sga1 = tsVal('annualSellingGeneralAndAdministration', 1);
    const sgai = sga0 && sga1 && sga0 > 0 && sga1 > 0 ? (sga0 / rev0Raw) / (sga1 / rev1Raw) : 1.0;
    const pat0Raw = numOrNull(incHist[0]?.netIncome) ?? 0;
    const ocf0Raw = numOrNull(cfHist[0]?.totalCashFromOperatingActivities) ?? pat0Raw;
    const tata = (pat0Raw - ocf0Raw) / assets0;
    const tl0Raw = numOrNull(bsHist[0]?.totalLiab) ?? 0;
    const tl1Raw = numOrNull(bsHist[1]?.totalLiab) ?? assets1Raw * 0.4;
    const lvgi = (tl0Raw / assets0) / Math.max(0.01, tl1Raw / assets1Raw);
    const mVal = round2(
      -4.84 + 0.92 * dsri + 0.528 * gmi + 0.404 * aqi + 0.892 * sgi + 0.115 * depi - 0.172 * sgai + 4.679 * tata - 0.327 * lvgi
    );
    beneishScoreReal = mVal;
    beneishFlagReal = mVal > -1.78 ? 'HIGH RISK' : mVal > -2.22 ? 'WATCH' : 'CLEAN';
  }

  const forensics: StockForensics = {
    piotroskiScore: piotroskiCalc.score,
    beneishMScore: beneishScoreReal,
    beneishFlag: beneishFlagReal,
    debtToEquity,
    interestCoverage,
    cfoToEbitdaPct,
    receivableDays: receivableDaysCurrent,
    receivableDaysYoyDelta:
      receivableDaysCurrent !== null && receivableDaysPrior !== null
        ? round1(receivableDaysCurrent - receivableDaysPrior)
        : null,
    contingentLiabPctNetWorth: null,
    flags,
  };

  const emptyBandStats = (metric: 'PE' | 'PB'): ValuationBandStats => ({
    metric,
    current: 0,
    median: 0,
    mean: 0,
    sd: 0,
    plus1Sd: 0,
    plus2Sd: 0,
    minus1Sd: 0,
    minus2Sd: 0,
    zScore: 0,
    regime: 'Fair Zone',
  });

  const emptyQuarter = (label: string) => ({
    quarter: label,
    promoterPct: promoterHoldingPct ?? 0,
    promoterPledgePct: 0,
    fiiPct: fiiHoldingPct ?? 0,
    diiPct: 0,
    mfPct: 0,
    insuranceOtherDiiPct: 0,
    publicPct: round1(Math.max(0, 100 - (promoterHoldingPct ?? 0) - (fiiHoldingPct ?? 0))),
  });

  const emptyShareholding4q: Shareholding4QSummary = {
    quarters: [
      emptyQuarter('Q-3'),
      emptyQuarter('Q-2'),
      emptyQuarter('Q-1'),
      emptyQuarter('Latest'),
    ],
    promoterQoqDelta: 0,
    pledgeQoqDelta: 0,
    fiiQoqDelta: 0,
    diiQoqDelta: 0,
    publicQoqDelta: 0,
    signal: 'STABLE OWNERSHIP',
    signalNote:
      promoterHoldingPct !== null || fiiHoldingPct !== null
        ? 'Live insider & institutional holding snapshot via Yahoo Finance; 4Q NSE/BSE quarterly trend awaits local NSE runner sync.'
        : '4Q shareholding pattern awaits NSE/BSE quarterly disclosure sync.',
  };

  let forensicProfile: StockForensicProfile | undefined;
  if (!isBfsi && (piotroskiCalc.score !== null || altmanResult !== null)) {
    forensicProfile = {
      isBfsi: false,
      beneish: null,
      piotroski:
        piotroskiCalc.score !== null
          ? {
              score: piotroskiCalc.score,
              maxScore: 9,
              strengthLabel:
                piotroskiCalc.score >= 7
                  ? 'Strong (7–9)'
                  : piotroskiCalc.score >= 4
                  ? 'Moderate (4–6)'
                  : 'Weak (0–3)',
              signals: piotroskiCalc.signals,
            }
          : null,
      altman: altmanResult,
      bfsiMetrics: null,
      bfsiValuation: null,
      cashGovernance: {
        cfoToEbitda3yPct: cfoToEbitdaPct ?? 0,
        cfoFlagged: cfoToEbitdaPct !== null && cfoToEbitdaPct < 70,
        receivableDaysCurrent: receivableDaysCurrent ?? 0,
        receivableDaysPrior: receivableDaysPrior ?? 0,
        receivableDaysDelta:
          receivableDaysCurrent !== null && receivableDaysPrior !== null
            ? round1(receivableDaysCurrent - receivableDaysPrior)
            : 0,
        receivableFlagged:
          receivableDaysCurrent !== null &&
          receivableDaysPrior !== null &&
          receivableDaysCurrent - receivableDaysPrior >= 12,
        contingentLiabilitiesPctNetWorth: 0,
        contingentFlagged: false,
        promoterPledgePct: 0,
        pledgeFlagged: false,
      },
      valuationBands60m: [],
      peBandStats: emptyBandStats('PE'),
      pbBandStats: emptyBandStats('PB'),
      shareholding4q: emptyShareholding4q,
      activeRedFlags,
    };
  }

  const entry: DeepFundamentalCacheEntry = {
    fetchedAt: Date.now(),
    group,
    industry,
    summary,
    roePct: roeRaw !== null ? round1(roeRaw * 100) : null,
    rocePct,
    opmPct: opmRaw !== null ? round1(opmRaw * 100) : null,
    evEbitda: evEbitda !== null ? round1(evEbitda) : null,
    beta: beta !== null ? round2(beta) : null,
    debtToEquity,
    interestCoverage,
    cfoToEbitdaPct,
    revenueCagr3yPct,
    revenueCagr5yPct,
    patCagr3yPct,
    epsRevisionTrendPct,
    promoterHoldingPct,
    fiiHoldingPct,
    forensics,
    forensicProfile,
    statementFundamentals,
  };

  cache[ticker] = entry;
  saveDeepCacheToDisk();
  return entry;
}

function applyDeepEntryToStock(stock: StockRecord, deep: DeepFundamentalCacheEntry): StockRecord {
  // Always preserve official Screener.in Sector > Group > Industry classification;
  // only fall back to Yahoo deep labels when Screener.in taxonomy was unavailable.
  const hasScreenerGroup = Boolean(stock.group && stock.group.trim() && stock.group !== 'Unclassified');
  const hasScreenerIndustry = Boolean(stock.industry && stock.industry.trim());
  return {
    ...stock,
    group: hasScreenerGroup ? stock.group : deep.group ?? stock.group ?? null,
    macroSector:
      stock.macroSector && stock.macroSector !== 'Unclassified'
        ? stock.macroSector
        : deep.group ?? stock.macroSector,
    industry: hasScreenerIndustry ? stock.industry : deep.industry ?? stock.industry,
    basicIndustry: hasScreenerIndustry ? stock.basicIndustry : deep.industry ?? stock.basicIndustry,
    roePct: deep.roePct ?? stock.roePct,
    rocePct: deep.rocePct ?? stock.rocePct,
    opmPct: deep.opmPct ?? stock.opmPct,
    evEbitda: deep.evEbitda ?? stock.evEbitda,
    beta: deep.beta ?? stock.beta,
    revenueCagr3yPct: deep.revenueCagr3yPct ?? stock.revenueCagr3yPct,
    revenueCagr5yPct: deep.revenueCagr5yPct ?? stock.revenueCagr5yPct,
    patCagr3yPct: deep.patCagr3yPct ?? stock.patCagr3yPct,
    epsRevisionTrendPct: deep.epsRevisionTrendPct ?? stock.epsRevisionTrendPct,
    promoterHoldingPct: deep.promoterHoldingPct ?? stock.promoterHoldingPct,
    fiiHoldingPct: deep.fiiHoldingPct ?? stock.fiiHoldingPct,
    thesisSummary: deep.summary ?? stock.thesisSummary,
    forensics: deep.forensics,
    piotroskiFScore: deep.forensics.piotroskiScore,
    beneishMScore: deep.forensics.beneishMScore,
    beneishRiskFlag: deep.forensics.beneishFlag,
    forensicFlags: deep.forensics.flags,
    forensicProfile: deep.forensicProfile ?? stock.forensicProfile,
    statementFundamentals: deep.statementFundamentals ?? stock.statementFundamentals,
  };
}

function stripXmlText(raw: string): string {
  return raw
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * 1 single HTTP call to Economic Times Markets RSS.
 * Deterministically tags real headlines against the 500 Nifty 500 tickers (0 LLM calls).
 */
/**
 * Multi-source financial RSS aggregator combining Economic Times, Moneycontrol, and Business Standard
 * (inspired by MrChartist Newsdesk), deterministically tagging headlines against Nifty 500 tickers.
 */
async function fetchLiveMarketNews(
  constituents: Nifty500Constituent[]
): Promise<{ news: NewsImpactItem[]; httpCalls: number }> {
  const RSS_FEEDS = [
    { name: 'Economic Times', url: 'https://economictimes.indiatimes.com/markets/rssfeeds/1977021501.cms' },
    { name: 'Moneycontrol', url: 'https://www.moneycontrol.com/rss/marketreports.xml' },
    { name: 'Business Standard', url: 'https://www.business-standard.com/rss/markets-106.rss' },
  ];

  let httpCalls = 0;
  const allNews: NewsImpactItem[] = [];
  const positiveWords = /\b(surge|rally|jump|gain|beat|record|profit|upgrade|buy|breakout|high|growth|order|win)\b/i;
  const negativeWords = /\b(fall|drop|plunge|slip|loss|slump|downgrade|sell|crash|miss|cut|penalty|weak|decline)\b/i;

  const tickerLookup = constituents.map((c) => ({
    ticker: c.ticker,
    sector: c.nseIndustry ?? 'Unclassified',
    shortName: c.name
      .replace(/\b(Ltd\.?|Limited|India|Industries|Enterprises|Corp\.?|Corporation)\b/gi, '')
      .trim()
      .toLowerCase(),
  }));

  const seenHeadlines = new Set<string>();

  for (const feed of RSS_FEEDS) {
    try {
      httpCalls++;
      const res = await fetchWithTimeout(feed.url, {}, 8000);
      if (!res.ok) continue;
      const xml = await res.text();
      const items = xml.match(/<item>[\s\S]*?<\/item>/g) ?? [];

      for (let i = 0; i < Math.min(items.length, 12); i++) {
        const block = items[i];
        const titleMatch = block.match(/<title>([\s\S]*?)<\/title>/);
        const descMatch = block.match(/<description>([\s\S]*?)<\/description>/);
        const pubMatch = block.match(/<pubDate>([\s\S]*?)<\/pubDate>/);
        const headline = titleMatch ? stripXmlText(titleMatch[1]) : '';
        if (!headline || seenHeadlines.has(headline.toLowerCase())) continue;
        seenHeadlines.add(headline.toLowerCase());

        const summary = descMatch ? stripXmlText(descMatch[1]).slice(0, 260) : headline;
        const combined = `${headline} ${summary}`;
        const lower = combined.toLowerCase();

        const matchedTickers: string[] = [];
        const matchedSectors = new Set<string>();

        for (const item of tickerLookup) {
          if (matchedTickers.length >= 4) break;
          const tickerRegex = new RegExp(`\\b${item.ticker.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`);
          if (
            (item.ticker.length >= 3 && tickerRegex.test(combined)) ||
            (item.shortName.length >= 5 && lower.includes(item.shortName))
          ) {
            matchedTickers.push(item.ticker);
            matchedSectors.add(item.sector);
          }
        }

        const pos = positiveWords.test(combined);
        const neg = negativeWords.test(combined);
        const sentiment: NewsImpactItem['sentiment'] =
          pos && !neg ? 'POSITIVE' : neg && !pos ? 'NEGATIVE' : 'NEUTRAL';

        const pubDate = pubMatch ? new Date(pubMatch[1]) : new Date();
        const publishedAt = Number.isNaN(pubDate.getTime()) ? formatIstNow() : formatIstNow(pubDate);

        allNews.push({
          id: `${feed.name.toLowerCase().replace(/[^a-z]/g, '_')}_${i}_${pubDate.getTime() || Date.now()}`,
          headline,
          source: `${feed.name} (Live RSS)`,
          publishedAt,
          sentiment,
          confidencePct: sentiment === 'NEUTRAL' ? 65 : 82,
          impactHorizon: 'Tactical (1–5D)',
          plLineItem: 'Revenue',
          plTransmissionNote: `Live aggregated headline from ${feed.name} RSS feed.`,
          impactSummary: summary || headline,
          affectedSectors: Array.from(matchedSectors),
          affectedTickers: matchedTickers,
          modelUsed: 'DETERMINISTIC_MULTI_RSS_TAGGER',
        });
      }
    } catch {
      // Ignore individual feed errors
    }
  }

  return { news: allNews, httpCalls };
}

/**
 * Fetches real live Indian Mutual Fund data directly from RupeeVest Screener (~2,100+ schemes across all 52 SEBI categories)
 * with AMFI via api.mfapi.in fallback if RupeeVest is temporarily unavailable.
 * Cached on disk for 12h so subsequent boots make 0 calls.
 */
async function fetchLiveMutualFunds(
  forceRefresh = false
): Promise<{ schemes: MutualFundScheme[]; httpCalls: number }> {
  try {
    const master = await getPrecomputedMfMaster({ forceRefresh });
    if (master.schemes.length > 0) {
      return { schemes: master.schemes, httpCalls: master.cacheHit ? 0 : 1 };
    }
  } catch {
    // fall through to direct/AMFI fallback
  }

  const rv = await fetchRupeevestScreenerSchemes(forceRefresh);
  if (rv.schemes.length > 0) {
    return rv;
  }

  if (!forceRefresh && fs.existsSync(MF_CACHE_FILE)) {
    try {
      const cached = JSON.parse(fs.readFileSync(MF_CACHE_FILE, 'utf8')) as {
        fetchedAt: number;
        schemes: MutualFundScheme[];
      };
      if (cached?.schemes?.length > 0 && Date.now() - cached.fetchedAt < MF_TTL_MS) {
        return { schemes: cached.schemes, httpCalls: rv.httpCalls };
      }
    } catch {
      // refetch
    }
  }

  let httpCalls = rv.httpCalls;
  const rawResults = await runPool(FLAGSHIP_MF_SCHEMES, 4, async (spec) => {
    httpCalls += 1;
    try {
      const res = await fetchWithTimeout(`https://api.mfapi.in/mf/${spec.schemeCode}`, {}, 12000);
      if (!res.ok) return null;
      const json = (await res.json()) as {
        meta?: { fund_house?: string; scheme_name?: string; scheme_code?: number };
        data?: Array<{ date: string; nav: string }>;
      };
      const rows = json.data ?? [];
      if (rows.length < 30) return null;

      const latestNav = Number(rows[0].nav);
      if (!Number.isFinite(latestNav) || latestNav <= 0) return null;

      const parseAmfiDate = (dStr: string): number => {
        const [dd, mm, yyyy] = dStr.split('-').map(Number);
        return Date.UTC(yyyy, mm - 1, dd);
      };
      const latestMs = parseAmfiDate(rows[0].date);

      const findNavDaysAgo = (days: number): number | null => {
        const targetMs = latestMs - days * 86400 * 1000;
        for (const r of rows) {
          if (parseAmfiDate(r.date) <= targetMs) {
            const v = Number(r.nav);
            return Number.isFinite(v) && v > 0 ? v : null;
          }
        }
        return null;
      };

      const prevNav = rows.length >= 2 ? Number(rows[1].nav) : latestNav;
      const change1dPct =
        Number.isFinite(prevNav) && prevNav > 0
          ? round2(((latestNav - prevNav) / prevNav) * 100)
          : 0;
      const nav1m = findNavDaysAgo(30);
      const nav3m = findNavDaysAgo(90);
      const nav6m = findNavDaysAgo(180);
      const nav1y = findNavDaysAgo(365);
      const nav3y = findNavDaysAgo(365.25 * 3);
      const nav5y = findNavDaysAgo(365.25 * 5);
      const nav10y = findNavDaysAgo(365.25 * 10);

      const oldestMs = parseAmfiDate(rows[rows.length - 1].date);
      const trackRecordYears = round1(Math.max(0.5, (latestMs - oldestMs) / (365.25 * 86400 * 1000)));

      const return1mPct = nav1m ? round1(((latestNav - nav1m) / nav1m) * 100) : 0;
      const return3mPct = nav3m ? round1(((latestNav - nav3m) / nav3m) * 100) : 0;
      const return6mPct = nav6m ? round1(((latestNav - nav6m) / nav6m) * 100) : 0;
      const return1yPct = nav1y ? round1(((latestNav - nav1y) / nav1y) * 100) : 0;
      const return3yPct = nav3y ? round1((Math.pow(latestNav / nav3y, 1 / 3) - 1) * 100) : return1yPct;
      const return5yPct = nav5y ? round1((Math.pow(latestNav / nav5y, 1 / 5) - 1) * 100) : return3yPct;
      const return10yPct = nav10y ? round1((Math.pow(latestNav / nav10y, 1 / 10) - 1) * 100) : null;

      // Compute real 1Y annualized volatility & Sortino from daily AMFI NAVs
      const daily1y = rows
        .slice(0, Math.min(252, rows.length))
        .map((r) => Number(r.nav))
        .filter((v) => Number.isFinite(v) && v > 0)
        .reverse();

      const dailyReturns: number[] = [];
      for (let i = 1; i < daily1y.length; i++) {
        dailyReturns.push((daily1y[i] - daily1y[i - 1]) / daily1y[i - 1]);
      }
      const meanR = dailyReturns.length
        ? dailyReturns.reduce((a, b) => a + b, 0) / dailyReturns.length
        : 0;
      const variance = dailyReturns.length
        ? dailyReturns.reduce((a, r) => a + (r - meanR) ** 2, 0) / dailyReturns.length
        : 0;
      const negReturns = dailyReturns.filter((r) => r < 0);
      const downVar = negReturns.length
        ? negReturns.reduce((a, r) => a + r * r, 0) / negReturns.length
        : variance;
      const stdDevPct = round1(Math.sqrt(variance * 252) * 100);
      const downDevPct = Math.sqrt(downVar * 252) * 100;
      const sharpe = stdDevPct > 0.5 ? round2((return1yPct - 6.5) / stdDevPct) : 0;
      const sortino = downDevPct > 0.5 ? round2((return1yPct - 6.5) / downDevPct) : sharpe;

      // Build up to 60 monthly AMFI NAV points for real rolling returns & SIP XIRR
      const navHistory60m: MutualFundScheme['navHistory60m'] = [];
      let lastMonthKey = '';
      for (const r of rows) {
        if (navHistory60m.length >= 60) break;
        const [, mm, yyyy] = r.date.split('-');
        const key = `${yyyy}-${mm}`;
        if (key !== lastMonthKey) {
          lastMonthKey = key;
          const v = Number(r.nav);
          if (Number.isFinite(v) && v > 0) {
            const d = new Date(Date.UTC(Number(yyyy), Number(mm) - 1, 1));
            const monLabel = `${d.toLocaleString('en-US', { month: 'short' })} ${yyyy.slice(-2)}`;
            navHistory60m.push({
              month: monLabel,
              dateIso: `${yyyy}-${mm}-01`,
              nav: round2(v),
              benchmarkNav: round2(v),
            });
          }
        }
      }
      navHistory60m.reverse();

      const discMonths: [string, string, string, string] = ['M-3', 'M-2', 'M-1', 'Latest'];
      const emptyAlloc = (month: string) => ({
        month,
        equityPct: 0,
        cashDebtPct: 0,
        sectorWeights: {},
      });

      const scheme: MutualFundScheme = {
        schemeCode: spec.schemeCode,
        schemeName: json.meta?.scheme_name || `AMFI Scheme ${spec.schemeCode}`,
        amc: json.meta?.fund_house || 'AMFI Registered AMC',
        assetClass: spec.category === 'Index/ETF' ? 'ETF' : 'Equity',
        category: spec.category,
        plan: 'Direct Growth',
        aumCr: 0,
        trackRecordYears,
        latestNav: round2(latestNav),
        change1dPct,
        return1mPct,
        return3mPct,
        return6mPct,
        return1yPct,
        return3yPct,
        return5yPct,
        return10yPct,
        portfolioPe: null,
        portfolioPb: null,
        largeCapPct: 0,
        midCapPct: 0,
        smallCapPct: 0,
        turnoverPct: 0,
        ytmPct: null,
        modifiedDurationYrs: null,
        expenseRatio: spec.expenseRatioPct,
        alpha: round2(return3yPct - 12.5),
        beta: 1.0,
        sharpe,
        sortino,
        stdDevPct,
        infoRatio: round2(sharpe * 0.5),
        starRating: null,
        ratingStatus: 'UNRATED',
        categoryPercentile: null,
        rupeeVestScore: 50,
        topHoldings: [],
        navHistory60m,
        disclosureMonths: discMonths,
        holdings4m: [],
        monthlyAllocations: [
          emptyAlloc(discMonths[0]),
          emptyAlloc(discMonths[1]),
          emptyAlloc(discMonths[2]),
          emptyAlloc(discMonths[3]),
        ],
      };
      return scheme;
    } catch {
      return null;
    }
  });

  const valid = rawResults.filter((s): s is MutualFundScheme => s !== null);
  const rated = valid.length > 0 ? computeMutualFundStarRatings(valid) : [];

  if (rated.length > 0) {
    ensureCacheDir();
    fs.writeFileSync(
      MF_CACHE_FILE,
      JSON.stringify({ fetchedAt: Date.now(), schemes: rated }),
      'utf8'
    );
  }
  return { schemes: rated, httpCalls };
}

function buildLiveMacroAndCommodities(
  benchQuotes: Map<string, Record<string, unknown>>,
  benchSpark: Map<string, SparkSeries>
): { tape: TapeInstrument[]; commoditiesExtended: TapeInstrument[] } {
  const buildInst = (
    id: string,
    symbol: string,
    label: string,
    yahooSym: string,
    unit: string,
    category: CommodityCategory | undefined,
    format: TapeInstrument['format'],
    impactSectors: string[] = [],
    marginSensitivities?: CommodityStockSensitivity[]
  ): TapeInstrument | null => {
    const q = benchQuotes.get(yahooSym.toUpperCase());
    if (!q) return null;
    const lastValue = numOrNull(q.regularMarketPrice);
    if (lastValue === null) return null;
    const change1dPct = round2(numOrNull(q.regularMarketChangePercent) ?? 0);
    const sp = benchSpark.get(yahooSym.toUpperCase());
    const closes = sp?.closes ?? [lastValue];
    const timestamps = sp?.timestamps ?? [];
    const sparkline = closes.slice(-20).map((v) => round2(v));
    const history90d = closes.map((v, i) => ({
      date: timestamps[i] ? formatDayLabel(timestamps[i]) : `D${i + 1}`,
      close: round2(v),
    }));
    const change1wPct =
      closes.length >= 6 ? computeReturnPct(lastValue, closes[closes.length - 6]) : change1dPct;
    const change1mPct =
      closes.length >= 22 ? computeReturnPct(lastValue, closes[closes.length - 22]) : change1wPct;
    const high52w = numOrNull(q.fiftyTwoWeekHigh) ?? Math.max(...closes);
    const low52w = numOrNull(q.fiftyTwoWeekLow) ?? Math.min(...closes);
    const trendSignal: TapeInstrument['trendSignal'] =
      change1mPct >= 4
        ? 'BULLISH BREAKOUT'
        : change1mPct <= -4
        ? 'COST RELIEF'
        : 'RANGEBOUND';

    const beneficiaries = (marginSensitivities ?? [])
      .filter((s) => s.direction === 'TAILWIND')
      .map((s) => s.ticker);
    const headwinds = (marginSensitivities ?? [])
      .filter((s) => s.direction === 'HEADWIND')
      .map((s) => s.ticker);

    return {
      id,
      symbol,
      label,
      category,
      lastValue: round2(lastValue),
      change1dPct,
      change1wPct,
      change1mPct,
      high52w: round2(high52w),
      low52w: round2(low52w),
      trendSignal,
      unit,
      format,
      sparkline: sparkline.length >= 2 ? sparkline : [round2(lastValue), round2(lastValue)],
      history90d,
      impactSectors,
      beneficiaries,
      headwinds,
      marginSensitivities,
    };
  };

  const tape = [
    buildInst('nifty50', 'NIFTY 50', 'NSE Nifty 50 Index', '^NSEI', 'pts', undefined, 'index'),
    buildInst('banknifty', 'BANK NIFTY', 'NSE Nifty Bank', '^NSEBANK', 'pts', undefined, 'index'),
    buildInst('midcap', 'NIFTY MIDCAP', 'NSE Nifty Midcap 100', '^CNXMID', 'pts', undefined, 'index'),
    buildInst('indiavix', 'INDIA VIX', 'NSE Volatility Index', '^INDIAVIX', 'idx', undefined, 'vol'),
    buildInst('usdinr', 'USD/INR', 'US Dollar / Indian Rupee', 'INR=X', '₹/$', 'FX', 'fx', [
      'Information Technology',
      'Healthcare',
    ]),
    buildInst('brent', 'BRENT CRUDE', 'ICE Brent Crude Oil', 'BZ=F', '$/bbl', 'Energy', 'commodity', [
      'Oil Gas & Consumable Fuels',
      'Consumer Durables',
    ]),
    buildInst('gold', 'SPOT GOLD', 'COMEX Gold Futures', 'GC=F', '$/oz', 'Precious Metals', 'commodity', [
      'Consumer Durables',
      'Financial Services',
    ]),
  ].filter((x): x is TapeInstrument => x !== null);

  const commoditiesExtended = [
    buildInst(
      'brent_crude',
      'BRENT CRUDE',
      'ICE Brent Crude Oil',
      'BZ=F',
      '$/bbl',
      'Energy',
      'commodity',
      ['Oil Gas & Consumable Fuels', 'Consumer Durables', 'Services'],
      [
        {
          ticker: 'ONGC',
          direction: 'TAILWIND',
          ebitdaBpsPer5PctMove: 145,
          transmissionChannel: 'Upstream crude realization rises directly with Brent.',
        },
        {
          ticker: 'ASIANPAINT',
          direction: 'HEADWIND',
          ebitdaBpsPer5PctMove: -95,
          transmissionChannel: 'Crude-linked monomers & solvents form ~40% of raw material basket.',
        },
        {
          ticker: 'INDIGO',
          direction: 'HEADWIND',
          ebitdaBpsPer5PctMove: -130,
          transmissionChannel: 'ATF fuel accounts for ~35-40% of airline operating cost.',
        },
      ]
    ),
    buildInst('wti_crude', 'WTI CRUDE', 'NYMEX WTI Crude', 'CL=F', '$/bbl', 'Energy', 'commodity', [
      'Oil Gas & Consumable Fuels',
    ]),
    buildInst(
      'mcx_gold',
      'SPOT GOLD',
      'COMEX Gold Futures',
      'GC=F',
      '$/oz',
      'Precious Metals',
      'commodity',
      ['Consumer Durables', 'Financial Services'],
      [
        {
          ticker: 'TITAN',
          direction: 'TAILWIND',
          ebitdaBpsPer5PctMove: 55,
          transmissionChannel: 'Inventory revaluation & ticket size lift on higher bullion prices.',
        },
        {
          ticker: 'MUTHOOTFIN',
          direction: 'TAILWIND',
          ebitdaBpsPer5PctMove: 80,
          transmissionChannel: 'Higher gold collateral value improves LTV cushion & AUM growth.',
        },
      ]
    ),
    buildInst(
      'silver',
      'SILVER',
      'COMEX Silver Futures',
      'SI=F',
      '$/oz',
      'Precious Metals',
      'commodity',
      ['Metals & Mining'],
      [
        {
          ticker: 'HINDZINC',
          direction: 'TAILWIND',
          ebitdaBpsPer5PctMove: 90,
          transmissionChannel: 'Integrated silver byproduct contributes high-margin EBITDA.',
        },
      ]
    ),
    buildInst(
      'copper',
      'COPPER',
      'COMEX Copper Futures',
      'HG=F',
      '$/lb',
      'Base Metals',
      'commodity',
      ['Metals & Mining', 'Capital Goods'],
      [
        {
          ticker: 'HINDALCO',
          direction: 'TAILWIND',
          ebitdaBpsPer5PctMove: 75,
          transmissionChannel: 'Copper smelting & downstream realizations track global LME/COMEX copper.',
        },
        {
          ticker: 'VEDL',
          direction: 'TAILWIND',
          ebitdaBpsPer5PctMove: 85,
          transmissionChannel: 'Diversified base metals exposure benefits from global copper uptrend.',
        },
      ]
    ),
    buildInst(
      'natural_gas',
      'NATURAL GAS',
      'Henry Hub Natural Gas',
      'NG=F',
      '$/MMBtu',
      'Energy',
      'commodity',
      ['Oil Gas & Consumable Fuels', 'Utilities'],
      [
        {
          ticker: 'GAIL',
          direction: 'TAILWIND',
          ebitdaBpsPer5PctMove: 70,
          transmissionChannel: 'Gas transmission & trading spreads track LNG/Henry Hub differentials.',
        },
      ]
    ),
    buildInst(
      'usd_inr',
      'USD/INR',
      'US Dollar / Indian Rupee',
      'INR=X',
      '₹/$',
      'FX',
      'fx',
      ['Information Technology', 'Healthcare'],
      [
        {
          ticker: 'TCS',
          direction: 'TAILWIND',
          ebitdaBpsPer5PctMove: 120,
          transmissionChannel: 'USD-billed IT services margins gain ~25-30 bps per 1% INR depreciation.',
        },
        {
          ticker: 'INFY',
          direction: 'TAILWIND',
          ebitdaBpsPer5PctMove: 115,
          transmissionChannel: 'Export-heavy revenue stream benefits from weaker INR.',
        },
        {
          ticker: 'SUNPHARMA',
          direction: 'TAILWIND',
          ebitdaBpsPer5PctMove: 85,
          transmissionChannel: 'US specialty pharma exports gain on USD strength.',
        },
      ]
    ),
    buildInst('us10y', 'US 10Y YIELD', 'US 10-Year Treasury Yield', '^TNX', '%', 'FX', 'fx', [
      'Financial Services',
      'Information Technology',
    ]),
    buildInst('dxy', 'DXY INDEX', 'US Dollar Index', 'DX-Y.NYB', 'pts', 'FX', 'index', [
      'Metals & Mining',
      'Information Technology',
    ]),
  ].filter((x): x is TapeInstrument => x !== null);

  return { tape, commoditiesExtended };
}

function buildLiveAlertsAndCalendars(
  stocks: StockRecord[],
  quotes: Map<string, Record<string, unknown>>,
  asOfDate: string
): { alerts: DeskAlert[]; calendars: CalendarEvent[] } {
  const alerts: DeskAlert[] = [];
  const calendars: CalendarEvent[] = [];
  const nowMs = Date.now();
  const detectedAt = formatIstNow();

  const sortedBy1d = [...stocks].sort((a, b) => b.change1dPct - a.change1dPct);

  for (const s of sortedBy1d) {
    if (alerts.length >= 24) break;
    const q = quotes.get(`${s.ticker}.NS`);
    const high52 = numOrNull(q?.fiftyTwoWeekHigh);
    const low52 = numOrNull(q?.fiftyTwoWeekLow);
    const vol = numOrNull(q?.regularMarketVolume) ?? 0;
    const avgVol = numOrNull(q?.averageDailyVolume3Month) ?? 0;

    if (high52 && s.cmp >= high52 * 0.985 && s.change1dPct > 0.5) {
      alerts.push({
        id: `al_52wh_${s.ticker}`,
        ticker: s.ticker,
        companyName: s.name,
        sector: s.sector ?? 'Unclassified',
        category: 'EARNINGS',
        severity: 'WARNING',
        trigger: `52W High Breakout (₹${s.cmp.toFixed(1)} vs ₹${high52.toFixed(1)})`,
        detail: `${s.name} up ${s.change1dPct.toFixed(2)}% today; trading within 1.5% of 52-week high.`,
        detectedAt,
      });
    } else if (avgVol > 100000 && vol >= avgVol * 2.5) {
      const ratio = (vol / avgVol).toFixed(1);
      alerts.push({
        id: `al_vol_${s.ticker}`,
        ticker: s.ticker,
        companyName: s.name,
        sector: s.sector ?? 'Unclassified',
        category: 'THESIS_BREAK',
        severity: 'WARNING',
        trigger: `${ratio}x Live Volume Surge (${s.change1dPct >= 0 ? '+' : ''}${s.change1dPct.toFixed(2)}%)`,
        detail: `Live volume ${(vol / 1e5).toFixed(1)}L shares vs 3M avg ${(avgVol / 1e5).toFixed(1)}L shares.`,
        detectedAt,
      });
    } else if (low52 && s.cmp <= low52 * 1.02 && s.change1dPct < -1) {
      alerts.push({
        id: `al_52wl_${s.ticker}`,
        ticker: s.ticker,
        companyName: s.name,
        sector: s.sector ?? 'Unclassified',
        category: 'FORENSIC',
        severity: 'CRITICAL',
        trigger: `Testing 52W Low (₹${s.cmp.toFixed(1)})`,
        detail: `Trading within 2% of 52-week low ₹${low52.toFixed(1)} (${s.change1dPct.toFixed(2)}% 1D).`,
        detectedAt,
      });
    }
  }

  // Real upcoming earnings calendar extracted directly from Yahoo earningsTimestamp
  const upcomingEarnings: Array<{ ts: number; stock: StockRecord }> = [];
  for (const s of stocks) {
    const q = quotes.get(`${s.ticker}.NS`);
    const tsSec = numOrNull(q?.earningsTimestampStart) ?? numOrNull(q?.earningsTimestamp);
    if (tsSec && tsSec * 1000 >= nowMs - 86400 * 1000 && tsSec * 1000 <= nowMs + 90 * 86400 * 1000) {
      upcomingEarnings.push({ ts: tsSec * 1000, stock: s });
    }
  }
  upcomingEarnings.sort((a, b) => a.ts - b.ts);

  for (const item of upcomingEarnings.slice(0, 60)) {
    const evDate = new Date(item.ts);
    const dateIso = evDate.toISOString().slice(0, 10);
    const dateLabel = evDate.toLocaleDateString('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      timeZone: 'Asia/Kolkata',
    });
    calendars.push({
      id: `cal_earn_${item.stock.ticker}_${dateIso}`,
      date: dateLabel,
      timeIst: 'After Market',
      category: 'EARNINGS',
      ticker: item.stock.ticker,
      companyName: item.stock.name,
      sector: item.stock.sector ?? 'Unclassified',
      region: 'INDIA',
      title: `${item.stock.ticker} Quarterly Earnings Release`,
      consensus: item.stock.fwdPe > 0 ? `Fwd P/E ${item.stock.fwdPe.toFixed(1)}x` : 'Awaiting consensus',
      prior: `CMP ₹${item.stock.cmp.toFixed(1)} · VGM ${item.stock.vgmGrade}`,
      exDateIso: dateIso,
      impact: item.stock.marketCapCr >= 50000 ? 'HIGH' : 'MEDIUM',
      isToday: dateIso === asOfDate,
    });
  }

  return { alerts, calendars };
}

function buildDefaultLivePortfolio(stocks: StockRecord[], nowIso: string): PortfolioModel {
  const coreTickers = ['RELIANCE', 'TCS', 'HDFCBANK', 'ICICIBANK', 'INFY'];
  const picked = coreTickers
    .map((t) => stocks.find((s) => s.ticker === t))
    .filter((s): s is StockRecord => Boolean(s));
  const fallback = picked.length > 0 ? picked : stocks.slice(0, 5);
  const equalWt = fallback.length > 0 ? round1(100 / fallback.length) : 0;

  return {
    id: 'indus-live-core',
    name: 'Indus Core Nifty 500 Live Portfolio',
    benchmark: 'NIFTY 500',
    holdings: fallback.map((s) => ({
      ticker: s.ticker,
      weightPct: equalWt,
      quantity: Math.max(10, Math.round(250000 / Math.max(1, s.cmp))),
      avgCost: round2(s.cmp),
    })),
    watchlist: stocks.slice(0, 8).map((s) => s.ticker),
    savedScreens: [],
    updatedAtIso: nowIso,
  };
}

function applyScreenerTaxonomyToStocks(
  stocks: StockRecord[],
  taxonomyMap: Map<string, ScreenerClassification>
): StockRecord[] {
  return stocks.map((stock) => {
    const tax = taxonomyMap.get(stock.ticker.toUpperCase());
    if (!tax) {
      const canonicalSec = canonicalizeScreenerSectorName(stock.sector);
      return canonicalSec !== stock.sector ? { ...stock, sector: canonicalSec } : stock;
    }
    const nextSector = tax.sector ?? canonicalizeScreenerSectorName(stock.sector);
    const nextGroup = tax.group ?? stock.group ?? null;
    const nextIndustry = tax.industry ?? stock.industry;
    const nextMacro =
      tax.macroSector ??
      (nextSector ? NSE_TO_MACRO_GROUP[nextSector] ?? nextSector : stock.macroSector);

    return {
      ...stock,
      macroSector: nextMacro || 'Unclassified',
      sector: nextSector,
      group: nextGroup,
      industry: nextIndustry,
      basicIndustry: nextIndustry,
      roePct: stock.roePct !== 0 ? stock.roePct : tax.roePct ?? stock.roePct,
      opmPct: stock.opmPct !== 0 ? stock.opmPct : tax.opmPct ?? stock.opmPct,
    };
  });
}

function applyBackgroundTaxonomyUpdate(taxonomyMap: Map<string, ScreenerClassification>): void {
  if (!memoryDataset || taxonomyMap.size === 0) return;
  const updated = applyScreenerTaxonomyToStocks(memoryDataset.stocks, taxonomyMap);
  const reranked = computeVgmRankings(updated);
  reranked.sort((a, b) => b.marketCapCr - a.marketCapCr);
  memoryDataset = {
    ...memoryDataset,
    stocks: reranked,
  };
  try {
    ensureCacheDir();
    fs.writeFileSync(
      SNAPSHOT_CACHE_FILE,
      JSON.stringify({ fetchedAt: memoryDatasetFetchedAt, dataset: memoryDataset }),
      'utf8'
    );
  } catch {
    // Non-fatal cache write error
  }
}

/**
 * Deduplicates Yahoo monthly spark entries that repeat the current calendar month
 * (e.g., two "Nov 26" points with identical close), which otherwise zeroed out 1M% and shifted 3M%/6M%.
 */
function dedupeMonthlyPoints(
  points: { date: string; close: number }[]
): { date: string; close: number }[] {
  const deduped: { date: string; close: number }[] = [];
  for (const pt of points) {
    if (!Number.isFinite(pt.close) || pt.close <= 0) continue;
    const prev = deduped[deduped.length - 1];
    if (prev && prev.date === pt.date) {
      deduped[deduped.length - 1] = pt;
    } else {
      deduped.push(pt);
    }
  }
  return deduped;
}

/**
 * Fetches official daily BSE Gross Deliverable Position archive (1 single ~100KB ZIP HTTP call)
 * containing exact exchange Delivery % (DELV. PER.) for ~5,000 Indian stocks (~495 of Nifty 500).
 * Cached on disk for 6 hours.
 */
async function fetchBseDeliveryPctMap(
  forceRefresh = false
): Promise<{ byScripCode: Map<string, number>; httpCalls: number }> {
  const now = Date.now();
  if (!forceRefresh && fs.existsSync(DELIVERY_CACHE_FILE)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(DELIVERY_CACHE_FILE, 'utf8')) as {
        fetchedAt: number;
        entries: Record<string, number>;
      };
      if (parsed && now - parsed.fetchedAt < DELIVERY_TTL_MS && parsed.entries) {
        return {
          byScripCode: new Map(Object.entries(parsed.entries)),
          httpCalls: 0,
        };
      }
    } catch {
      // fall through to live fetch
    }
  }

  let httpCalls = 0;
  const hdr: Record<string, string> = {
    'User-Agent':
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
    Referer: 'https://www.bseindia.com/',
  };

  for (let d = 0; d < 8; d++) {
    const dt = new Date(now - d * 86400000);
    const dow = dt.getUTCDay();
    if (dow === 0 || dow === 6) continue; // skip weekends
    const dd = String(dt.getUTCDate()).padStart(2, '0');
    const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
    const yyyy = dt.getUTCFullYear();
    const url = `https://www.bseindia.com/BSEDATA/gross/${yyyy}/SCBSEALL${dd}${mm}.zip`;

    try {
      httpCalls += 1;
      const res = await fetchWithTimeout(url, { headers: hdr }, 10000);
      if (!res.ok) continue;
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length < 40 || buf.readUInt32LE(0) !== 0x04034b50) continue;

      const compMethod = buf.readUInt16LE(8);
      const compSize = buf.readUInt32LE(18);
      const nameLen = buf.readUInt16LE(26);
      const extraLen = buf.readUInt16LE(28);
      const dataStart = 30 + nameLen + extraLen;
      const raw =
        compMethod === 8
          ? zlib.inflateRawSync(buf.subarray(dataStart, dataStart + compSize))
          : buf.subarray(dataStart, dataStart + compSize);

      const lines = raw.toString('utf8').split(/\r?\n/);
      const entries: Record<string, number> = {};
      for (let i = 1; i < lines.length; i++) {
        const line = lines[i].trim();
        if (!line) continue;
        const parts = line.split('|');
        if (parts.length < 7) continue;
        const scripCode = parts[1].trim();
        const deliv = Number(parts[6].trim());
        if (scripCode && Number.isFinite(deliv) && deliv > 0 && deliv <= 100) {
          entries[scripCode] = round1(deliv);
        }
      }

      if (Object.keys(entries).length > 500) {
        try {
          ensureCacheDir();
          fs.writeFileSync(
            DELIVERY_CACHE_FILE,
            JSON.stringify({ fetchedAt: now, tradeDate: `${dd}-${mm}-${yyyy}`, entries }),
            'utf8'
          );
        } catch {
          // non-fatal
        }
        return { byScripCode: new Map(Object.entries(entries)), httpCalls };
      }
    } catch {
      // try previous trading day
    }
  }

  if (fs.existsSync(BUNDLED_DELIVERY_FILE)) {
    try {
      const bundled = JSON.parse(fs.readFileSync(BUNDLED_DELIVERY_FILE, 'utf8')) as {
        entries?: Record<string, number>;
      };
      if (bundled?.entries && Object.keys(bundled.entries).length > 0) {
        return { byScripCode: new Map(Object.entries(bundled.entries)), httpCalls };
      }
    } catch {
      // ignore corrupt bundled delivery cache
    }
  }

  return { byScripCode: new Map(), httpCalls };
}

function healStockReturnsAndDelivery(
  stocks: StockRecord[],
  taxonomyMap: Map<string, ScreenerClassification>,
  deliveryByScrip: Map<string, number>
): StockRecord[] {
  return stocks.map((s) => {
    const deduped = dedupeMonthlyPoints(s.priceHistory || []);
    const closes = deduped.map((p) => p.close);
    const cmp = s.cmp;
    const change1mPct =
      closes.length >= 2 ? computeReturnPct(cmp, closes[closes.length - 2]) : s.change1mPct;
    const change3mPct =
      closes.length >= 4 ? computeReturnPct(cmp, closes[closes.length - 4]) : s.change3mPct;
    const change6mPct =
      closes.length >= 7 ? computeReturnPct(cmp, closes[closes.length - 7]) : s.change6mPct;

    const tax = taxonomyMap.get(s.ticker.toUpperCase());
    const scrip = tax?.bseScripCode;
    const liveDeliv = scrip ? deliveryByScrip.get(scrip) ?? s.deliveryPct : s.deliveryPct;

    return {
      ...s,
      change1mPct,
      change3mPct,
      change6mPct,
      deliveryPct: liveDeliv,
      priceHistory: deduped.length > 0 ? deduped : s.priceHistory,
      priceHistory12m:
        deduped.length > 0
          ? deduped.map((p) => ({ month: p.date, close: p.close }))
          : s.priceHistory12m,
    };
  });
}

/**
 * Core Live Ingestion Orchestrator:
 * Fetches ALL ~501 official Nifty 500 tickers + live prices + 1Y history + live macro/commodities + live RSS news + live AMFI MF NAVs.
 * Uses minimal batched HTTP calls (~45 total, 0 LLM calls) and caches to disk for 15 minutes.
 */
export async function getLiveMarketDataset(options?: {
  forceRefresh?: boolean;
}): Promise<MarketDataset> {
  const forceRefresh = Boolean(options?.forceRefresh);
  const now = Date.now();

  if (
    forceRefresh &&
    now - lastForceSyncAt < SYNC_COOLDOWN_MS &&
    memoryDataset &&
    memoryDataset.stocks.length >= 450
  ) {
    return memoryDataset;
  }

  // 1. In-memory fresh cache (0 API calls)
  if (
    !forceRefresh &&
    memoryDataset &&
    memoryDataset.stocks.length >= 450 &&
    isCacheFreshMarketAware(memoryDatasetFetchedAt, SNAPSHOT_TTL_MS, now)
  ) {
    liveApiMetrics.cacheHit = true;
    return memoryDataset;
  }

  // 2. Disk cache check (0 API calls across server restarts!)
  if (!forceRefresh && fs.existsSync(SNAPSHOT_CACHE_FILE)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(SNAPSHOT_CACHE_FILE, 'utf8')) as {
        fetchedAt: number;
        dataset: MarketDataset;
      };
      if (
        parsed?.dataset?.stocks?.length >= 450 &&
        isCacheFreshMarketAware(parsed.fetchedAt, SNAPSHOT_TTL_MS, now)
      ) {
        // Ensure cached snapshot carries official Screener.in 4-tier classification, deduplicated 1M/3M/6M returns, and BSE Delivery %
        const classifiedCount = parsed.dataset.stocks.filter(
          (s) => Boolean(s.sector && s.group && s.industry && s.industry.trim())
        ).length;
        const deliveryCount = parsed.dataset.stocks.filter((s) => s.deliveryPct > 0).length;
        const hasDupMonthBars = parsed.dataset.stocks.some((s) => {
          const ph = s.priceHistory;
          return ph && ph.length >= 2 && ph[ph.length - 1].date === ph[ph.length - 2].date;
        });
        const needsTaxonomy = classifiedCount < Math.floor(parsed.dataset.stocks.length * 0.9);
        const needsDelivery = deliveryCount < Math.floor(parsed.dataset.stocks.length * 0.5);
        let extraHttpCalls = 0;

        const needsVgmUpgrade = parsed.dataset.stocks.some((s) => {
          const b = s.vgmBreakdown;
          if (!b) return true;
          const hasNewFormat =
            b.valueMetrics.every((m) => typeof m.weightPct === 'number') &&
            !b.valueMetrics.some((m) => m.key === 'earningsYieldPct');
          if (!hasNewFormat) return true;
          const eqMean =
            Math.round(((b.valuePercentile + b.growthPercentile + b.momentumPercentile) / 3) * 10) /
            10;
          return Math.abs(b.rawWeightedScore - eqMean) > 0.2;
        });

        const needsHorizonUpgrade = parsed.dataset.stocks.some(
          (s) => !s.vgmBreakdown?.momentumHorizons
        );

        if (
          needsTaxonomy ||
          needsDelivery ||
          hasDupMonthBars ||
          needsVgmUpgrade ||
          needsHorizonUpgrade
        ) {
          try {
            if (needsTaxonomy || needsDelivery || hasDupMonthBars) {
              const { constituents } = await fetchNifty500Constituents(false);
              const [taxRes, delivRes] = await Promise.all([
                loadScreenerTaxonomyForUniverse(constituents, false, applyBackgroundTaxonomyUpdate),
                needsDelivery
                  ? fetchBseDeliveryPctMap(false)
                  : Promise.resolve({ byScripCode: new Map<string, number>(), httpCalls: 0 }),
              ]);
              extraHttpCalls += taxRes.httpCalls + delivRes.httpCalls;
              if (needsTaxonomy) {
                parsed.dataset.stocks = applyScreenerTaxonomyToStocks(
                  parsed.dataset.stocks,
                  taxRes.map
                );
              }
              if (needsDelivery || hasDupMonthBars) {
                parsed.dataset.stocks = healStockReturnsAndDelivery(
                  parsed.dataset.stocks,
                  taxRes.map,
                  delivRes.byScripCode
                );
              }
            }
            if (needsHorizonUpgrade) {
              const missingSwingCount = parsed.dataset.stocks.filter(
                (s) => s.change5dPct === undefined || s.change5dPct === null
              ).length;
              if (missingSwingCount > Math.floor(parsed.dataset.stocks.length * 0.5)) {
                const syms = parsed.dataset.stocks.map((s) => `${s.ticker}.NS`);
                const [dailyRes, freshQuotesRes] = await Promise.all([
                  fetchYahooSparkBatched(syms, '3mo', '1d'),
                  fetchYahooQuotesBatched(syms),
                ]);
                extraHttpCalls += dailyRes.httpCalls + freshQuotesRes.httpCalls;
                const techSupMap = loadCachedSwingSupplementalMaps();
                parsed.dataset.stocks = parsed.dataset.stocks.map((s) => {
                  const sym = `${s.ticker}.NS`;
                  const daily = dailyRes.series.get(sym)?.closes ?? [];
                  const q = freshQuotesRes.quotes.get(sym);
                  const freshness = evaluateYahooQuoteFreshness(q);
                  const techSup = techSupMap.get(s.ticker.toUpperCase());
                  const change5dPct =
                    daily.length >= 6
                      ? computeReturnPct(s.cmp, daily[daily.length - 6])
                      : s.change5dPct ?? null;
                  const change10dPct =
                    daily.length >= 11
                      ? computeReturnPct(s.cmp, daily[daily.length - 11])
                      : s.change10dPct ?? null;
                  const swingEma20 = computeEmaLast(daily, 20) ?? techSup?.ema20 ?? s.swingEma20 ?? null;
                  const swingRsi14 =
                    computeWilderRsi14(daily) ?? techSup?.rsi14 ?? s.swingRsi14 ?? null;
                  const swingVolRatio20d =
                    techSup?.volRatio20d ??
                    (freshness.volume && freshness.avgVol10d && freshness.avgVol10d > 0
                      ? round2(freshness.volume / freshness.avgVol10d)
                      : s.swingVolRatio20d ?? null);
                  const change1yPct =
                    s.change1yPct ??
                    numOrNull(q?.fiftyTwoWeekChangePercent) ??
                    (s.priceHistory.length >= 2
                      ? computeReturnPct(s.cmp, s.priceHistory[0].close)
                      : null);
                  return {
                    ...s,
                    change5dPct,
                    change10dPct,
                    change1yPct: change1yPct !== null ? round2(change1yPct) : null,
                    swingEma20,
                    swingRsi14,
                    swingAdx14: techSup?.adx14 ?? s.swingAdx14 ?? null,
                    swingBbSqueezePct: techSup?.bbSqueezePct ?? s.swingBbSqueezePct ?? null,
                    swingVolRatio20d,
                    intradayOpen: freshness.isRealtime ? freshness.open : s.intradayOpen ?? null,
                    intradayHigh: freshness.isRealtime ? freshness.high : s.intradayHigh ?? null,
                    intradayLow: freshness.isRealtime ? freshness.low : s.intradayLow ?? null,
                    intradayPrevClose: freshness.isRealtime
                      ? freshness.prevClose
                      : s.intradayPrevClose ?? null,
                    intradayVolume: freshness.isRealtime
                      ? freshness.volume
                      : s.intradayVolume ?? null,
                    avgVolume10d: freshness.avgVol10d ?? s.avgVolume10d ?? null,
                    intradayQuoteTimeIso:
                      freshness.quoteTimeIso ?? s.intradayQuoteTimeIso ?? null,
                    intradayDelayMinutes:
                      freshness.delayMinutes ?? s.intradayDelayMinutes ?? null,
                    intradayFeedSource:
                      s.intradayFeedSource === 'BROKER_FYERS'
                        ? 'BROKER_FYERS'
                        : freshness.source,
                  };
                });
              }
            }
            parsed.dataset.stocks = computeVgmRankings(parsed.dataset.stocks);
            parsed.dataset.stocks.sort((a, b) => b.marketCapCr - a.marketCapCr);
            ensureCacheDir();
            fs.writeFileSync(
              SNAPSHOT_CACHE_FILE,
              JSON.stringify({ fetchedAt: parsed.fetchedAt, dataset: parsed.dataset }),
              'utf8'
            );
          } catch {
            // Continue with existing cached dataset if hydration fails temporarily
          }
        }

        // Upgrade cached snapshot if mutualFunds or stockMfOwnership has not yet been hydrated from precomputed RupeeVest
        const needsRupeevestUpgrade =
          !Array.isArray(parsed.dataset.mutualFunds) ||
          parsed.dataset.mutualFunds.length < 50 ||
          parsed.dataset.mutualFunds[0]?.dataSource !== 'rupeevest';
        const needsOwnershipHydration =
          !parsed.dataset.stockMfOwnership ||
          Object.keys(parsed.dataset.stockMfOwnership).length === 0;
        if (needsRupeevestUpgrade || needsOwnershipHydration) {
          if (needsRupeevestUpgrade) {
            const master = await getPrecomputedMfMaster({
              forceRefresh: false,
              stocks: parsed.dataset.stocks,
            });
            if (master.schemes.length > 0) {
              parsed.dataset.mutualFunds = master.schemes;
              parsed.dataset.stockMfOwnership = master.stockMfOwnership;
            }
          } else {
            parsed.dataset.stockMfOwnership = mergeStockMfOwnership(
              parsed.dataset.stocks,
              parsed.dataset.mutualFunds
            );
          }
        }

        // Hydrate live FII/DII Cash & F&O Flows + NSE/BSE Bulk Deals if empty or stale (>15m TTL inside service)
        const fiiRes = await fetchLiveFiiDiiAndDeals(parsed.dataset.stocks, false);
        extraHttpCalls += fiiRes.httpCalls;
        let fiiUpdated = false;
        if (
          fiiRes.flows.length > 0 &&
          (!Array.isArray(parsed.dataset.fiiDiiFlows) ||
            parsed.dataset.fiiDiiFlows.length === 0 ||
            parsed.dataset.fiiDiiFlows[parsed.dataset.fiiDiiFlows.length - 1]?.date !==
              fiiRes.flows[fiiRes.flows.length - 1]?.date)
        ) {
          parsed.dataset.fiiDiiFlows = fiiRes.flows;
          fiiUpdated = true;
        }
        if (
          fiiRes.deals.length > 0 &&
          (!Array.isArray(parsed.dataset.deals) ||
            parsed.dataset.deals.length === 0 ||
            parsed.dataset.deals[0]?.id !== fiiRes.deals[0]?.id)
        ) {
          parsed.dataset.deals = fiiRes.deals;
          fiiUpdated = true;
        }
        if (fiiUpdated) {
          const istStamp = formatIstNow();
          parsed.dataset.feedTimestamps = (parsed.dataset.feedTimestamps || []).map((ft) =>
            ft.feed.toLowerCase().includes('fii/dii')
              ? {
                  ...ft,
                  source: fiiRes.sourceLabel,
                  lastSyncedIst: istStamp,
                  status: 'SYNCED',
                  recordCount: parsed.dataset.fiiDiiFlows.length + parsed.dataset.deals.length,
                }
              : ft
          );
        }
        if (needsRupeevestUpgrade || fiiUpdated) {
          try {
            ensureCacheDir();
            fs.writeFileSync(
              SNAPSHOT_CACHE_FILE,
              JSON.stringify({ fetchedAt: parsed.fetchedAt, dataset: parsed.dataset }),
              'utf8'
            );
          } catch {
            // ignore write error
          }
        }

        memoryDataset = parsed.dataset;
        memoryDatasetFetchedAt = parsed.fetchedAt;
        liveApiMetrics = {
          lastSyncAtIso: parsed.dataset.syncedAtIso,
          totalStocksLoaded: parsed.dataset.stocks.length,
          deepEnrichedCount: Object.keys(loadDeepCacheFromDisk()).length,
          lastRefreshHttpCalls: extraHttpCalls,
          cacheHit: extraHttpCalls === 0,
        };
        scheduleBackgroundTopEnrichment(parsed.dataset);
        return parsed.dataset;
      }
    } catch {
      // fall through to live fetch
    }
  }

  // 3. Deduplicate concurrent requests so simultaneous page loads NEVER multiply upstream calls
  if (inFlightDatasetPromise) {
    return inFlightDatasetPromise;
  }

  inFlightDatasetPromise = (async () => {
    const startTime = Date.now();
    if (forceRefresh) lastForceSyncAt = startTime;

    let totalHttpCalls = 0;

    // Step 1: Official NSE Nifty 500 Constituent List (1 HTTP call, cached 24h)
    const { constituents, httpCalls: csvCalls } = await fetchNifty500Constituents(forceRefresh);
    totalHttpCalls += csvCalls;

    const nsSymbols = constituents.map((c) => `${c.ticker}.NS`);

    // Step 2: Parallel Batched Live Quotes + 1Y Spark + 3M Daily Spark + Macro/Commodities + News RSS + AMFI MFs + Screener.in Taxonomy + BSE Delivery % + Live FII/DII & Bulk Deals
    const [
      stockQuotesRes,
      stockSparkRes,
      dailySparkRes,
      benchQuotesRes,
      benchSparkRes,
      newsRes,
      mfRes,
      taxonomyRes,
      deliveryRes,
      fiiDiiRes,
    ] = await Promise.all([
      fetchYahooQuotesBatched(nsSymbols),
      fetchYahooSparkBatched(nsSymbols, '1y', '1mo'),
      fetchYahooSparkBatched(nsSymbols, '3mo', '1d'),
      fetchYahooQuotesBatched(BENCHMARK_SYMBOLS),
      fetchYahooSparkBatched(BENCHMARK_SYMBOLS, '3mo', '1d'),
      fetchLiveMarketNews(constituents),
      fetchLiveMutualFunds(forceRefresh),
      loadScreenerTaxonomyForUniverse(constituents, false, applyBackgroundTaxonomyUpdate),
      fetchBseDeliveryPctMap(forceRefresh),
      fetchLiveFiiDiiAndDeals(
        constituents.map((c) => ({ ticker: c.ticker, name: c.name, marketCapCr: 0 })),
        forceRefresh
      ),
    ]);

    totalHttpCalls +=
      stockQuotesRes.httpCalls +
      stockSparkRes.httpCalls +
      dailySparkRes.httpCalls +
      benchQuotesRes.httpCalls +
      benchSparkRes.httpCalls +
      newsRes.httpCalls +
      mfRes.httpCalls +
      taxonomyRes.httpCalls +
      deliveryRes.httpCalls +
      fiiDiiRes.httpCalls;

    const techSupMap = loadCachedSwingSupplementalMaps();

    const nowIso = new Date().toISOString();
    const asOfDate = formatIsoDate();
    const syncedAtIst = formatIstNow();

    const niftySpark = benchSparkRes.series.get('^NSEI');
    const niftyMonthlyRes = await fetchYahooSparkBatched(['^NSEI'], '1y', '1mo');
    totalHttpCalls += niftyMonthlyRes.httpCalls;
    const niftyMonthly = niftyMonthlyRes.series.get('^NSEI');
    const rawNiftyPoints = (niftyMonthly?.closes ?? niftySpark?.closes ?? []).map((cl, idx) => ({
      date: niftyMonthly?.timestamps?.[idx] ? formatMonthLabel(niftyMonthly.timestamps[idx]) : `M${idx + 1}`,
      close: round2(cl),
    }));
    const niftyCloses = dedupeMonthlyPoints(rawNiftyPoints).map((p) => p.close);
    const niftyLast = niftyCloses[niftyCloses.length - 1] ?? 0;
    const benchmark1m =
      niftyCloses.length >= 2 ? computeReturnPct(niftyLast, niftyCloses[niftyCloses.length - 2]) : 0;
    const benchmark3m =
      niftyCloses.length >= 4 ? computeReturnPct(niftyLast, niftyCloses[niftyCloses.length - 4]) : 0;
    const benchmark6m =
      niftyCloses.length >= 7 ? computeReturnPct(niftyLast, niftyCloses[niftyCloses.length - 7]) : 0;

    const deepCache = loadDeepCacheFromDisk();

    // Step 3: Build ALL ~501 Live StockRecord objects (ZERO seed data, ZERO 'IT'/6 fallbacks!)
    const rawStocks: StockRecord[] = [];
    for (const c of constituents) {
      const sym = `${c.ticker}.NS`;
      const q = stockQuotesRes.quotes.get(sym);
      const sp = stockSparkRes.series.get(sym);

      const cmp = numOrNull(q?.regularMarketPrice) ?? (sp?.closes[sp.closes.length - 1] ?? 0);
      if (cmp <= 0) continue; // Skip delisted/halted tickers with no live price

      const change1dPct = round2(numOrNull(q?.regularMarketChangePercent) ?? 0);
      const dma50 = round2(numOrNull(q?.fiftyDayAverage) ?? cmp);
      const dma200 = round2(numOrNull(q?.twoHundredDayAverage) ?? cmp);
      const marketCapRaw = numOrNull(q?.marketCap) ?? 0;
      const marketCapCr = marketCapRaw > 0 ? round1(marketCapRaw / 1e7) : 0;
      const trailingPe = round1(numOrNull(q?.trailingPE) ?? 0);
      const fwdPe = round1(numOrNull(q?.forwardPE) ?? trailingPe);
      const pbRatio = round2(numOrNull(q?.priceToBook) ?? 0);
      const dividendYieldPct = normalizeDividendYieldPct(q ?? {});

      const epsTtm = numOrNull(q?.epsTrailingTwelveMonths);
      const epsFwd = numOrNull(q?.epsForward);
      const bookVal = numOrNull(q?.bookValue);
      const impliedRoe =
        epsTtm !== null && bookVal !== null && bookVal > 0
          ? round1(clamp((epsTtm / bookVal) * 100, -100, 150))
          : 0;
      const epsGrowthPct =
        epsTtm !== null && epsFwd !== null && Math.abs(epsTtm) > 0.1
          ? round1(clamp(((epsFwd - epsTtm) / Math.abs(epsTtm)) * 100, -99, 250))
          : 0;

      const rawCloses = sp?.closes ?? [cmp];
      const timestamps = sp?.timestamps ?? [];
      const rawPoints: { date: string; close: number }[] = rawCloses.map((cl, idx) => ({
        date: timestamps[idx] ? formatMonthLabel(timestamps[idx]) : `M${idx + 1}`,
        close: round2(cl),
      }));
      const priceHistory = dedupeMonthlyPoints(rawPoints);
      if (priceHistory.length === 0) {
        priceHistory.push({ date: 'Live', close: round2(cmp) });
      }
      const closes = priceHistory.map((p) => p.close);
      const lastClose = cmp;
      const change1mPct =
        closes.length >= 2 ? computeReturnPct(lastClose, closes[closes.length - 2]) : change1dPct;
      const change3mPct =
        closes.length >= 4 ? computeReturnPct(lastClose, closes[closes.length - 4]) : change1mPct;
      const change6mPct =
        closes.length >= 7 ? computeReturnPct(lastClose, closes[closes.length - 7]) : change3mPct;
      const change1yPct =
        numOrNull(q?.fiftyTwoWeekChangePercent) !== null
          ? round2(numOrNull(q?.fiftyTwoWeekChangePercent)!)
          : closes.length >= 2
          ? computeReturnPct(lastClose, closes[0])
          : 0;

      const priceHistory12m: { month: string; close: number }[] = priceHistory.map((p) => ({
        month: p.date,
        close: p.close,
      }));

      const high52w = round2(numOrNull(q?.fiftyTwoWeekHigh) ?? Math.max(...closes, cmp));
      const low52w = round2(numOrNull(q?.fiftyTwoWeekLow) ?? Math.min(...closes, cmp));
      const earningsYieldPct = trailingPe > 0 ? round2((1 / trailingPe) * 100) : 0;

      const computedBeta = computeMonthlyBeta(closes, niftyCloses);
      const tax = taxonomyRes.map.get(c.ticker.toUpperCase());
      const sector =
        tax?.sector ?? canonicalizeScreenerSectorName(c.nseIndustry) ?? null; // Official Screener.in Sector (NEVER 'IT' fallback)
      const macroSectorLabel =
        tax?.macroSector ?? (sector ? NSE_TO_MACRO_GROUP[sector] ?? sector : null);
      const groupLabel = tax?.group ?? null; // Official Screener.in Group / Broad Industry
      const industryLabel = tax?.industry ?? ''; // Official Screener.in Industry / Basic Industry
      const resolvedRoe = impliedRoe !== 0 ? impliedRoe : tax?.roePct ?? 0;
      const resolvedOpm = tax?.opmPct ?? 0;
      const resolvedDeliveryPct = tax?.bseScripCode
        ? deliveryRes.byScripCode.get(tax.bseScripCode) ?? 0
        : 0;

      const emptyForensics: StockForensics = {
        piotroskiScore: null,
        beneishMScore: null,
        beneishFlag: null,
        debtToEquity: null,
        interestCoverage: null,
        cfoToEbitdaPct: null,
        receivableDays: null,
        receivableDaysYoyDelta: null,
        contingentLiabPctNetWorth: null,
        flags: [],
      };

      const placeholderBreakdown: VgmBreakdown = {
        valuePercentile: 50,
        growthPercentile: 50,
        momentumPercentile: 50,
        rawWeightedScore: 50,
        compositeScore: 50,
        vGrade: 'C',
        gGrade: 'C',
        mGrade: 'C',
        vgmGrade: 'C',
        sectorPeerCount: 1,
        valueMetrics: [],
        growthMetrics: [],
        momentumMetrics: [],
      };

      const dailyCloses = dailySparkRes.series.get(sym)?.closes ?? [];
      const techSup = techSupMap.get(c.ticker.toUpperCase());
      const change5dPct =
        dailyCloses.length >= 6
          ? computeReturnPct(cmp, dailyCloses[dailyCloses.length - 6])
          : null;
      const change10dPct =
        dailyCloses.length >= 11
          ? computeReturnPct(cmp, dailyCloses[dailyCloses.length - 11])
          : null;
      const swingEma20 = computeEmaLast(dailyCloses, 20) ?? techSup?.ema20 ?? null;
      const swingRsi14 = computeWilderRsi14(dailyCloses) ?? techSup?.rsi14 ?? null;
      const swingAdx14 = techSup?.adx14 ?? null;
      const swingBbSqueezePct = techSup?.bbSqueezePct ?? null;

      const yahooFreshness = evaluateYahooQuoteFreshness(q);
      const quoteVol = numOrNull(q?.regularMarketVolume);
      const avgVol10d =
        yahooFreshness.avgVol10d ??
        numOrNull(q?.averageDailyVolume10Day) ??
        numOrNull(q?.averageDailyVolume3Month);
      const swingVolRatio20d =
        techSup?.volRatio20d ??
        (quoteVol && avgVol10d && avgVol10d > 0 ? round2(quoteVol / avgVol10d) : null);

      let record: StockRecord = {
        ticker: c.ticker,
        docId: c.ticker.replace(/[^A-Za-z0-9]/g, '_'),
        name: c.name,
        sector,
        group: groupLabel,
        macroSector: macroSectorLabel ?? 'Unclassified',
        industry: industryLabel,
        basicIndustry: industryLabel,
        cmp: round2(cmp),
        change1dPct,
        change5dPct,
        change10dPct,
        change1mPct,
        change3mPct,
        change6mPct,
        change1yPct,
        high52w,
        low52w,
        marketCapCr,
        trailingPe,
        fwdPe,
        pbRatio,
        evEbitda: 0,
        earningsYieldPct,
        roePct: resolvedRoe,
        rocePct: 0,
        opmPct: resolvedOpm,
        revGrowthPct: 0,
        revenueCagr3yPct: 0,
        revenueCagr5yPct: 0,
        patCagr3yPct: 0,
        epsGrowthPct,
        epsRevisionTrendPct: 0,
        dividendYieldPct,
        deliveryPct: resolvedDeliveryPct,
        dma50,
        dma200,
        above50Dma: dma50 > 0 ? cmp >= dma50 : false,
        above200Dma: dma200 > 0 ? cmp >= dma200 : false,
        swingEma20,
        swingRsi14,
        swingAdx14,
        swingVolRatio20d,
        swingBbSqueezePct,
        intradayOpen: yahooFreshness.isRealtime ? yahooFreshness.open : null,
        intradayHigh: yahooFreshness.isRealtime ? yahooFreshness.high : null,
        intradayLow: yahooFreshness.isRealtime ? yahooFreshness.low : null,
        intradayPrevClose: yahooFreshness.isRealtime ? yahooFreshness.prevClose : null,
        intradayVolume: yahooFreshness.isRealtime ? yahooFreshness.volume : null,
        avgVolume10d: avgVol10d,
        intradayVwap: null,
        intradayQuoteTimeIso: yahooFreshness.quoteTimeIso,
        intradayDelayMinutes: yahooFreshness.delayMinutes,
        intradayFeedSource: yahooFreshness.source,
        beta: computedBeta ?? 1.0,
        promoterHoldingPct: 0,
        promoterPledgePct: 0,
        fiiHoldingPct: 0,
        diiHoldingPct: 0,
        mfHoldingPct: 0,
        vGrade: 'C',
        gGrade: 'C',
        mGrade: 'C',
        vgmGrade: 'C',
        vgmScore: 50,
        vgmBreakdown: placeholderBreakdown,
        forensics: emptyForensics,
        piotroskiFScore: null,
        beneishMScore: null,
        beneishRiskFlag: null,
        forensicFlags: [],
        thesisSummary: `${c.name} (${c.ticker}) · Live NSE Nifty 500 constituent (${
          sector ?? 'Unclassified'
        }). Click to load audited 4-year financials & forensic scores.`,
        priceHistory,
        priceHistory12m,
        updatedAtIso: nowIso,
      };

      // Merge any cached/bundled 24h deep fundamentals (real Piotroski, ROCE, OPM, EV/EBITDA, Industry)
      const cachedDeep = deepCache[c.ticker];
      if (cachedDeep) {
        record = applyDeepEntryToStock(record, cachedDeep);
      }

      rawStocks.push(record);
    }

    // Step 4: Deterministic Sector-Relative VGM Ranking across ALL ~501 Live Nifty 500 Stocks
    const rankedStocks = computeVgmRankings(rawStocks, {
      change1mPct: benchmark1m,
      change3mPct: benchmark3m,
      change6mPct: benchmark6m,
    });

    // Sort default by Market Cap descending so bluechips appear cleanly at top
    rankedStocks.sort((a, b) => b.marketCapCr - a.marketCapCr);

    const { tape, commoditiesExtended } = buildLiveMacroAndCommodities(
      benchQuotesRes.quotes,
      benchSparkRes.series
    );
    const { alerts, calendars } = buildLiveAlertsAndCalendars(
      rankedStocks,
      stockQuotesRes.quotes,
      asOfDate
    );

    const feedTimestamps: FeedTimestamp[] = [
      {
        feed: 'NSE Nifty 500 Universe & Live Quotes',
        source: 'NiftyIndices CSV + Yahoo Finance Batched v7',
        lastSyncedIst: syncedAtIst,
        status: 'SYNCED',
        recordCount: rankedStocks.length,
      },
      {
        feed: '1Y Historical OHLCV & Relative Strength',
        source: 'Yahoo Finance Batched Spark (1Y/1M)',
        lastSyncedIst: syncedAtIst,
        status: 'SYNCED',
        recordCount: stockSparkRes.series.size,
      },
      {
        feed: 'Global Macro, FX & Commodities',
        source: 'Yahoo Finance Live Benchmarks (90D)',
        lastSyncedIst: syncedAtIst,
        status: 'SYNCED',
        recordCount: tape.length + commoditiesExtended.length,
      },
      {
        feed: 'Indian Financial Markets News',
        source: 'Economic Times Markets Live RSS',
        lastSyncedIst: syncedAtIst,
        status: newsRes.news.length > 0 ? 'SYNCED' : 'DELAYED',
        recordCount: newsRes.news.length,
      },
      {
        feed: 'AMFI Mutual Fund Live NAVs',
        source: 'AMFI via MFAPI.in',
        lastSyncedIst: syncedAtIst,
        status: mfRes.schemes.length > 0 ? 'SYNCED' : 'DELAYED',
        recordCount: mfRes.schemes.length,
      },
      {
        feed: 'NSE/BSE FII/DII Cash, F&O & Bulk Deals',
        source: fiiDiiRes.sourceLabel,
        lastSyncedIst: syncedAtIst,
        status: fiiDiiRes.flows.length > 0 ? 'SYNCED' : 'DELAYED',
        recordCount: fiiDiiRes.flows.length + fiiDiiRes.deals.length,
      },
    ];

    // Enrich deal pctEquity using live marketCapCr from rankedStocks where tickers match
    const mcapByTicker = new Map(rankedStocks.map((s) => [s.ticker.toUpperCase(), s.marketCapCr]));
    const liveDeals: InstitutionalDeal[] = fiiDiiRes.deals.map((d) => {
      const mcap = mcapByTicker.get(d.ticker.toUpperCase()) ?? 0;
      if (mcap > 0 && d.pctEquity === 0) {
        return {
          ...d,
          pctEquity: round2(Math.min(25, (d.dealSizeCr / mcap) * 100)),
        };
      }
      return d;
    });

    const customPdfTemplates = buildSeedCustomPdfTemplates(nowIso);
    const autopilotQueue = buildSeedAutopilotQueue();

    const dataset: MarketDataset = {
      asOfDate,
      syncedAtIso: nowIso,
      syncedAtIst,
      source: 'LIVE_NSE_YAHOO_AMFI',
      feedTimestamps,
      tape,
      commoditiesExtended,
      stocks: rankedStocks,
      fiiDiiFlows: fiiDiiRes.flows,
      deals: liveDeals,
      calendars,
      news: newsRes.news,
      mutualFunds: mfRes.schemes,
      stockMfOwnership: mergeStockMfOwnership(rankedStocks, mfRes.schemes),
      companyDocuments: [],
      reg30Disclosures: [],
      alerts,
      reports: [],
      defaultPortfolio: buildDefaultLivePortfolio(rankedStocks, nowIso),
      brandPresets: buildSeedBrandPresets(nowIso),
      generatedPosts: [],
      customPdfTemplates,
      scheduledCarousels: [],
      autopilotQueue,
    };

    memoryDataset = dataset;
    memoryDatasetFetchedAt = Date.now();
    liveApiMetrics = {
      lastSyncAtIso: nowIso,
      totalStocksLoaded: rankedStocks.length,
      deepEnrichedCount: Object.keys(deepCache).length,
      lastRefreshHttpCalls: totalHttpCalls,
      cacheHit: false,
    };

    try {
      ensureCacheDir();
      fs.writeFileSync(
        SNAPSHOT_CACHE_FILE,
        JSON.stringify({ fetchedAt: memoryDatasetFetchedAt, dataset }),
        'utf8'
      );
    } catch {
      // non-fatal
    }

    // Lazily enrich Top 25 largest Nifty 500 equities with real audited 4Y statements in background (cached 24h)
    scheduleBackgroundTopEnrichment(dataset);

    return dataset;
  })().finally(() => {
    inFlightDatasetPromise = null;
  });

  return inFlightDatasetPromise;
}

/**
 * Politely enriches uncached Nifty 500 stocks in progressive chunks of 40 so
 * audited ROCE, EV/EBITDA, 3Y/5Y Sales & PAT CAGR, and Piotroski F-Scores converge
 * across the entire universe without tripping upstream rate limits.
 */
function scheduleBackgroundTopEnrichment(dataset: MarketDataset) {
  if (backgroundEnrichRunning) return;
  const cache = loadDeepCacheFromDisk();
  const now = Date.now();
  const allPending = dataset.stocks.filter(
    (s) => !cache[s.ticker] || now - cache[s.ticker].fetchedAt >= DEEP_TTL_MS
  );

  if (allPending.length === 0) return;
  const batch = allPending.slice(0, 40);
  backgroundEnrichRunning = true;

  void runPool(batch, 3, async (stock) => {
    try {
      const deep = await fetchDeepFundamentalsForTicker(
        stock.ticker,
        stock.sector,
        stock.marketCapCr
      );
      if (deep && memoryDataset) {
        const idx = memoryDataset.stocks.findIndex((s) => s.ticker === stock.ticker);
        if (idx >= 0) {
          memoryDataset.stocks[idx] = applyDeepEntryToStock(memoryDataset.stocks[idx], deep);
        }
      }
    } catch {
      // non-fatal
    }
  })
    .then(() => {
      if (memoryDataset) {
        memoryDataset.stocks = computeVgmRankings(memoryDataset.stocks);
        memoryDataset.stocks.sort((a, b) => b.marketCapCr - a.marketCapCr);
        liveApiMetrics.deepEnrichedCount = Object.keys(loadDeepCacheFromDisk()).length;
        try {
          ensureCacheDir();
          fs.writeFileSync(
            SNAPSHOT_CACHE_FILE,
            JSON.stringify({ fetchedAt: memoryDatasetFetchedAt, dataset: memoryDataset }),
            'utf8'
          );
        } catch {
          // non-fatal
        }
      }
    })
    .finally(() => {
      backgroundEnrichRunning = false;
      // Gently schedule the next chunk if uncached Nifty 500 constituents remain
      if (memoryDataset) {
        const nextCache = loadDeepCacheFromDisk();
        const remaining = memoryDataset.stocks.some(
          (s) => !nextCache[s.ticker] || Date.now() - nextCache[s.ticker].fetchedAt >= DEEP_TTL_MS
        );
        if (remaining) {
          const timer = setTimeout(() => {
            if (memoryDataset) {
              scheduleBackgroundTopEnrichment(memoryDataset);
            }
          }, 4500);
          if (typeof timer.unref === 'function') timer.unref();
        }
      }
    });
}

/**
 * Hydrates a small basket of peer tickers in parallel on-demand (~150-300ms when uncached)
 * so Peer Compare rows (ROCE %, EV/EBITDA, 3Y Sales/PAT CAGR) populate immediately from live audited statements.
 */
export async function enrichPeersBatch(rawTickers: string[]): Promise<void> {
  const uniqueTickers = Array.from(
    new Set(
      rawTickers
        .map((t) => String(t || '').trim().toUpperCase())
        .filter((t) => /^[A-Z0-9&-]{1,24}$/.test(t))
    )
  ).slice(0, 6);

  if (uniqueTickers.length === 0) return;

  const dataset = await getLiveMarketDataset();
  const cache = loadDeepCacheFromDisk();
  const now = Date.now();
  const uncached = uniqueTickers.filter(
    (t) =>
      dataset.stocks.some((s) => s.ticker === t) &&
      (!cache[t] || now - cache[t].fetchedAt >= DEEP_TTL_MS)
  );

  if (uncached.length === 0) {
    // Still make sure in-memory stocks have disk cache applied if freshly loaded
    let updated = false;
    for (const t of uniqueTickers) {
      const entry = cache[t];
      if (!entry) continue;
      const idx = dataset.stocks.findIndex((s) => s.ticker === t);
      if (idx >= 0 && dataset.stocks[idx].evEbitda === 0 && entry.evEbitda !== null) {
        dataset.stocks[idx] = applyDeepEntryToStock(dataset.stocks[idx], entry);
        updated = true;
      }
    }
    if (updated) {
      dataset.stocks = computeVgmRankings(dataset.stocks);
      dataset.stocks.sort((a, b) => b.marketCapCr - a.marketCapCr);
    }
    return;
  }

  await Promise.allSettled(uncached.map((t) => getOrEnrichLiveStockDetail(t)));
  if (memoryDataset) {
    memoryDataset.stocks = computeVgmRankings(memoryDataset.stocks);
    memoryDataset.stocks.sort((a, b) => b.marketCapCr - a.marketCapCr);
    try {
      ensureCacheDir();
      fs.writeFileSync(
        SNAPSHOT_CACHE_FILE,
        JSON.stringify({ fetchedAt: memoryDatasetFetchedAt, dataset: memoryDataset }),
        'utf8'
      );
    } catch {
      // non-fatal
    }
  }
}

/**
 * On-demand 1-call deep fundamental + 4Y audited forensic enrichment for ANY of the 500+ Nifty 500 tickers.
 * Strictly validates ticker against the loaded Nifty 500 universe to prevent SSRF/arbitrary requests.
 */
export async function getOrEnrichLiveStockDetail(rawTicker: string): Promise<StockRecord | null> {
  const ticker = rawTicker.trim().toUpperCase();
  if (!/^[A-Z0-9&-]{1,24}$/.test(ticker)) {
    return null;
  }

  const dataset = await getLiveMarketDataset();
  const idx = dataset.stocks.findIndex((s) => s.ticker === ticker);
  if (idx < 0) return null;

  const existingStock = dataset.stocks[idx];
  const cache = loadDeepCacheFromDisk();
  const cachedEntry = cache[ticker];
  if (cachedEntry && Date.now() - cachedEntry.fetchedAt < DEEP_TTL_MS) {
    const merged = applyDeepEntryToStock(existingStock, cachedEntry);
    dataset.stocks[idx] = merged;
    return merged;
  }

  const inflight = inFlightDeepRequests.get(ticker);
  if (inflight) return inflight;

  const promise = (async () => {
    const deep = await fetchDeepFundamentalsForTicker(
      ticker,
      existingStock.sector,
      existingStock.marketCapCr
    );
    if (!deep) return existingStock;
    const enriched = applyDeepEntryToStock(existingStock, deep);
    dataset.stocks[idx] = enriched;
    liveApiMetrics.deepEnrichedCount = Object.keys(loadDeepCacheFromDisk()).length;
    try {
      ensureCacheDir();
      fs.writeFileSync(
        SNAPSHOT_CACHE_FILE,
        JSON.stringify({ fetchedAt: memoryDatasetFetchedAt, dataset }),
        'utf8'
      );
    } catch {
      // non-fatal
    }
    return enriched;
  })().finally(() => {
    inFlightDeepRequests.delete(ticker);
  });

  inFlightDeepRequests.set(ticker, promise);
  return promise;
}

export function getLiveApiMetrics(): LiveApiMetrics {
  return { ...liveApiMetrics };
}

export function getCachedMemoryDataset(): MarketDataset | null {
  return memoryDataset;
}

export function setCachedMemoryDataset(next: MarketDataset): void {
  memoryDataset = next;
  memoryDatasetFetchedAt = Date.now();
}

export function updateCachedFiiDiiAndDeals(
  flows: FiiDiiSession[],
  deals: InstitutionalDeal[],
  sourceLabel?: string
): void {
  if (!memoryDataset) return;
  const istStamp = formatIstNow();
  memoryDataset = {
    ...memoryDataset,
    fiiDiiFlows: flows.length > 0 ? flows : memoryDataset.fiiDiiFlows,
    deals: deals.length > 0 ? deals : memoryDataset.deals,
    feedTimestamps: memoryDataset.feedTimestamps.map((ft) =>
      ft.feed.toLowerCase().includes('fii/dii')
        ? {
            ...ft,
            source: sourceLabel || ft.source,
            lastSyncedIst: istStamp,
            status: 'SYNCED',
            recordCount: flows.length + deals.length,
          }
        : ft
    ),
  };
    try {
      ensureCacheDir();
      fs.writeFileSync(
        SNAPSHOT_CACHE_FILE,
        JSON.stringify({ fetchedAt: memoryDatasetFetchedAt || Date.now(), dataset: memoryDataset }),
        'utf8'
      );
    } catch {
      // non-fatal
    }
  }

export interface IntradayMomentumSyncResult {
  ok: boolean;
  stocks: StockRecord[];
  stats: {
    totalChecked: number;
    yahooRealtimeCount: number;
    brokerFallbackCount: number;
    unavailableCount: number;
    fyersCallsUsed: number;
  };
  fyersError?: string;
  rateLimited?: boolean;
  fyersBudget: ReturnType<typeof fyersRateLimiter.getSnapshot>;
  syncedAtIst: string;
}

/**
 * Zero-hallucination Intraday Momentum Feed Orchestrator:
 * 1. Checks Yahoo Finance quote freshness first across target tickers (batched, 0 Fyers calls).
 * 2. Accepts Yahoo data ONLY when exchangeDataDelayedBy === 0 AND within 3 minutes during live NSE hours.
 * 3. Automatically switches any delayed or missing tickers to Fyers /data/quotes (50 symbols/call,
 *    strictly gated by fyersRateLimiter).
 * 4. Leaves intraday OHLCV/VWAP strictly null (UNAVAILABLE -> N/A) if Yahoo is delayed/down and Broker is offline.
 */
export async function syncIntradayMomentumQuotes(options: {
  brokerConfig?: FyersBrokerCredentials;
  tickers?: string[];
}): Promise<IntradayMomentumSyncResult> {
  const dataset = await getLiveMarketDataset();
  const stockByTicker = new Map(dataset.stocks.map((s) => [s.ticker.toUpperCase(), s]));

  const requested = Array.isArray(options.tickers)
    ? Array.from(
        new Set(
          options.tickers
            .map((t) => String(t || '').trim().toUpperCase())
            .filter((t) => stockByTicker.has(t))
        )
      ).slice(0, 510)
    : [];

  let targetTickers: string[];
  if (requested.length > 0) {
    targetTickers = requested;
  } else {
    // Sector-balanced top 200: guarantee up to 4 top-mcap stocks from EVERY NSE sector,
    // then fill remaining slots up to 200 by largest marketCapCr (max 4 Fyers /data/quotes calls).
    const sortedUniverse = [...dataset.stocks].sort((a, b) => b.marketCapCr - a.marketCapCr);
    const chosenSet = new Set<string>();
    const perSectorCounts = new Map<string, number>();

    for (const s of sortedUniverse) {
      const sec = s.sector && s.sector.trim() ? s.sector.trim() : 'Unclassified';
      const cnt = perSectorCounts.get(sec) ?? 0;
      if (cnt < 4) {
        chosenSet.add(s.ticker.toUpperCase());
        perSectorCounts.set(sec, cnt + 1);
      }
      if (chosenSet.size >= 200) break;
    }

    for (const s of sortedUniverse) {
      if (chosenSet.size >= 200) break;
      chosenSet.add(s.ticker.toUpperCase());
    }
    targetTickers = Array.from(chosenSet);
  }

  const yahooRes = await fetchYahooQuotesBatched(targetTickers.map((t) => `${t}.NS`));
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();

  let yahooRealtimeCount = 0;
  let brokerFallbackCount = 0;
  let unavailableCount = 0;
  const delayedTickers: string[] = [];

  for (const ticker of targetTickers) {
    const existing = stockByTicker.get(ticker);
    if (!existing) continue;
    const q = yahooRes.quotes.get(`${ticker}.NS`);
    const fresh = evaluateYahooQuoteFreshness(q, nowMs);

    if (fresh.isRealtime && fresh.cmp && fresh.prevClose) {
      const chg1d =
        numOrNull(q?.regularMarketChangePercent) ??
        computeReturnPct(fresh.cmp, fresh.prevClose);
      const avgVol10d = fresh.avgVol10d ?? existing.avgVolume10d ?? null;
      stockByTicker.set(ticker, {
        ...existing,
        cmp: fresh.cmp,
        change1dPct: round2(chg1d),
        intradayOpen: fresh.open,
        intradayHigh: fresh.high,
        intradayLow: fresh.low,
        intradayPrevClose: fresh.prevClose,
        intradayVolume: fresh.volume,
        avgVolume10d: avgVol10d,
        intradayVwap: null,
        intradayQuoteTimeIso: fresh.quoteTimeIso,
        intradayDelayMinutes: 0,
        intradayFeedSource: 'YAHOO_REALTIME',
        updatedAtIso: nowIso,
      });
      yahooRealtimeCount += 1;
    } else {
      delayedTickers.push(ticker);
      // Clear stale intraday fields unless replaced below by real-time Broker quote
      stockByTicker.set(ticker, {
        ...existing,
        intradayOpen: null,
        intradayHigh: null,
        intradayLow: null,
        intradayPrevClose: null,
        intradayVolume: null,
        intradayVwap: null,
        intradayQuoteTimeIso: fresh.quoteTimeIso ?? existing.intradayQuoteTimeIso ?? null,
        intradayDelayMinutes: fresh.delayMinutes,
        intradayFeedSource: 'UNAVAILABLE',
      });
    }
  }

  let fyersError: string | undefined;
  let rateLimited = false;
  let fyersCallsUsed = 0;

  const hasBrokerCreds = Boolean(
    options.brokerConfig?.accessToken && options.brokerConfig.accessToken.trim().length > 5
  );

  if (delayedTickers.length > 0 && hasBrokerCreds && options.brokerConfig) {
    const fyersSymbols = delayedTickers.map((t) => toFyersUnderlyingSymbol(t));
    const beforeCalls = fyersRateLimiter.getSnapshot().usedToday;
    const fyersRes = await fetchFyersQuotesBatch(options.brokerConfig, fyersSymbols, 'NORMAL');
    fyersCallsUsed = Math.max(0, fyersRateLimiter.getSnapshot().usedToday - beforeCalls);
    fyersError = fyersRes.error;
    rateLimited = Boolean(fyersRes.rateLimited);

    for (const ticker of delayedTickers) {
      const fSym = toFyersUnderlyingSymbol(ticker);
      const fq = fyersRes.quotes.get(fSym);
      const existing = stockByTicker.get(ticker);
      if (!existing) continue;

      if (
        fq &&
        fq.ltp > 0 &&
        fq.open &&
        fq.open > 0 &&
        fq.high &&
        fq.high > 0 &&
        fq.low &&
        fq.low > 0 &&
        fq.prevClose &&
        fq.prevClose > 0
      ) {
        const chg1d =
          typeof fq.chp === 'number' && Number.isFinite(fq.chp)
            ? round2(fq.chp)
            : computeReturnPct(fq.ltp, fq.prevClose);
        stockByTicker.set(ticker, {
          ...existing,
          cmp: round2(fq.ltp),
          change1dPct: chg1d,
          intradayOpen: round2(fq.open),
          intradayHigh: round2(fq.high),
          intradayLow: round2(fq.low),
          intradayPrevClose: round2(fq.prevClose),
          intradayVolume: typeof fq.volume === 'number' ? fq.volume : null,
          intradayVwap: typeof fq.atp === 'number' && fq.atp > 0 ? round2(fq.atp) : null,
          intradayQuoteTimeIso:
            typeof fq.timestampSec === 'number' && fq.timestampSec > 1e9
              ? new Date(fq.timestampSec * 1000).toISOString()
              : nowIso,
          intradayDelayMinutes: 0,
          intradayFeedSource: 'BROKER_FYERS',
          updatedAtIso: nowIso,
        });
        brokerFallbackCount += 1;
      } else {
        unavailableCount += 1;
      }
    }
  } else {
    unavailableCount = delayedTickers.length;
  }

  const mergedStocks = dataset.stocks.map((s) => stockByTicker.get(s.ticker.toUpperCase()) ?? s);
  const reranked = computeVgmRankings(mergedStocks);
  reranked.sort((a, b) => b.marketCapCr - a.marketCapCr);

  if (memoryDataset) {
    memoryDataset = {
      ...memoryDataset,
      stocks: reranked,
    };
  }
  try {
    ensureCacheDir();
    fs.writeFileSync(
      SNAPSHOT_CACHE_FILE,
      JSON.stringify({
        fetchedAt: memoryDatasetFetchedAt || Date.now(),
        dataset: memoryDataset ?? { ...dataset, stocks: reranked },
      }),
      'utf8'
    );
  } catch {
    // non-fatal
  }

  return {
    ok: true,
    stocks: reranked,
    stats: {
      totalChecked: targetTickers.length,
      yahooRealtimeCount,
      brokerFallbackCount,
      unavailableCount,
      fyersCallsUsed,
    },
    fyersError,
    rateLimited,
    fyersBudget: fyersRateLimiter.getSnapshot(),
    syncedAtIst: formatIstNow(new Date(nowMs)),
  };
}

export interface DwmRsiSyncResult {
  ok: true;
  stocks: StockRecord[];
  stats: {
    totalChecked: number;
    dailyReady: number;
    weeklyReady: number;
    monthlyReady: number;
    gfsBearishMatches: number;
  };
  syncedAtIst: string;
}

const DWM_RSI_CACHE_TTL_MS = 20 * 60 * 1000;
let lastDwmRsiSyncAtMs = 0;

/**
 * Hydrates authentic Wilder RSI(14) across Daily (6M), Weekly (2Y), and Monthly (5Y)
 * timeframes for NSE F&O stocks (exact Chartink {33489} Futures universe for GFS Bearish DWM)
 * or a custom ticker subset. Strictly zero-hallucination: leaves fields null if series unavailable.
 */
export async function syncDwmRsiQuotes(options?: {
  tickers?: string[];
  forceRefresh?: boolean;
}): Promise<DwmRsiSyncResult> {
  const dataset = await getLiveMarketDataset();
  const stockByTicker = new Map(dataset.stocks.map((s) => [s.ticker.toUpperCase(), s]));

  const requested = Array.isArray(options?.tickers)
    ? Array.from(
        new Set(
          options.tickers
            .map((t) => String(t || '').trim().toUpperCase())
            .filter((t) => stockByTicker.has(t))
        )
      ).slice(0, 510)
    : [];

  const targetTickers =
    requested.length > 0
      ? requested
      : dataset.stocks
          .filter((s) => isNiftyFnoTicker(s.ticker))
          .map((s) => s.ticker.toUpperCase());

  const nowMs = Date.now();
  const alreadyHydratedCount = targetTickers.filter((t) => {
    const st = stockByTicker.get(t);
    return (
      st &&
      typeof st.swingRsi14 === 'number' &&
      typeof st.weeklyRsi14 === 'number' &&
      typeof st.monthlyRsi14 === 'number'
    );
  }).length;

  const isCacheFresh =
    !options?.forceRefresh &&
    requested.length === 0 &&
    lastDwmRsiSyncAtMs > 0 &&
    nowMs - lastDwmRsiSyncAtMs < DWM_RSI_CACHE_TTL_MS &&
    alreadyHydratedCount >= Math.floor(targetTickers.length * 0.7);

  if (isCacheFresh) {
    let dailyReady = 0;
    let weeklyReady = 0;
    let monthlyReady = 0;
    let gfsBearishMatches = 0;
    for (const t of targetTickers) {
      const s = stockByTicker.get(t);
      if (!s) continue;
      if (typeof s.swingRsi14 === 'number') dailyReady += 1;
      if (typeof s.weeklyRsi14 === 'number') weeklyReady += 1;
      if (typeof s.monthlyRsi14 === 'number') monthlyReady += 1;
      if (
        typeof s.swingRsi14 === 'number' &&
        typeof s.weeklyRsi14 === 'number' &&
        typeof s.monthlyRsi14 === 'number' &&
        s.swingRsi14 > 36 &&
        s.swingRsi14 < 42 &&
        s.weeklyRsi14 <= 40 &&
        s.monthlyRsi14 <= 40
      ) {
        gfsBearishMatches += 1;
      }
    }
    return {
      ok: true,
      stocks: dataset.stocks,
      stats: {
        totalChecked: targetTickers.length,
        dailyReady,
        weeklyReady,
        monthlyReady,
        gfsBearishMatches,
      },
      syncedAtIst: formatIstNow(new Date(lastDwmRsiSyncAtMs)),
    };
  }

  const yahooSyms = targetTickers.map((t) => `${t}.NS`);
  const [dailyRes, weeklyRes, monthlyRes] = await Promise.all([
    fetchYahooSparkBatched(yahooSyms, '6mo', '1d'),
    fetchYahooSparkBatched(yahooSyms, '2y', '1wk'),
    fetchYahooSparkBatched(yahooSyms, '5y', '1mo'),
  ]);

  let dailyReady = 0;
  let weeklyReady = 0;
  let monthlyReady = 0;
  let gfsBearishMatches = 0;

  for (const ticker of targetTickers) {
    const existing = stockByTicker.get(ticker);
    if (!existing) continue;
    const sym = `${ticker}.NS`;
    const dailyCloses = dailyRes.series.get(sym)?.closes ?? [];
    const weeklyCloses = weeklyRes.series.get(sym)?.closes ?? [];
    const monthlyCloses = monthlyRes.series.get(sym)?.closes ?? [];

    const dailyRsi = computeWilderRsi14(dailyCloses) ?? existing.swingRsi14 ?? null;
    const weeklyRsi = computeWilderRsi14(weeklyCloses) ?? existing.weeklyRsi14 ?? null;
    const monthlyRsi = computeWilderRsi14(monthlyCloses) ?? existing.monthlyRsi14 ?? null;

    if (typeof dailyRsi === 'number') dailyReady += 1;
    if (typeof weeklyRsi === 'number') weeklyReady += 1;
    if (typeof monthlyRsi === 'number') monthlyReady += 1;

    if (
      typeof dailyRsi === 'number' &&
      typeof weeklyRsi === 'number' &&
      typeof monthlyRsi === 'number' &&
      dailyRsi > 36 &&
      dailyRsi < 42 &&
      weeklyRsi <= 40 &&
      monthlyRsi <= 40
    ) {
      gfsBearishMatches += 1;
    }

    stockByTicker.set(ticker, {
      ...existing,
      swingRsi14: dailyRsi,
      weeklyRsi14: weeklyRsi,
      monthlyRsi14: monthlyRsi,
    });
  }

  const mergedStocks = dataset.stocks.map((s) => stockByTicker.get(s.ticker.toUpperCase()) ?? s);
  const reranked = computeVgmRankings(mergedStocks);
  reranked.sort((a, b) => b.marketCapCr - a.marketCapCr);

  if (requested.length === 0) {
    lastDwmRsiSyncAtMs = nowMs;
  }

  if (memoryDataset) {
    memoryDataset = {
      ...memoryDataset,
      stocks: reranked,
    };
  }
  try {
    ensureCacheDir();
    fs.writeFileSync(
      SNAPSHOT_CACHE_FILE,
      JSON.stringify({
        fetchedAt: memoryDatasetFetchedAt || Date.now(),
        dataset: memoryDataset ?? { ...dataset, stocks: reranked },
      }),
      'utf8'
    );
  } catch {
    // non-fatal
  }

  return {
    ok: true,
    stocks: reranked,
    stats: {
      totalChecked: targetTickers.length,
      dailyReady,
      weeklyReady,
      monthlyReady,
      gfsBearishMatches,
    },
    syncedAtIst: formatIstNow(new Date(nowMs)),
  };
}

interface SectoralIndexSpec {
  symbol: string;
  name: string;
  mappedSector: string;
  yahooSymbol: string;
  fyersSymbol: string;
}

const SECTORAL_INDEX_SPECS: SectoralIndexSpec[] = [
  {
    symbol: 'BANK NIFTY',
    name: 'Nifty Bank Index',
    mappedSector: 'Financial Services',
    yahooSymbol: '^NSEBANK',
    fyersSymbol: 'NSE:NIFTYBANK-INDEX',
  },
  {
    symbol: 'NIFTY FIN SERVICE',
    name: 'Nifty Financial Services',
    mappedSector: 'Financial Services',
    yahooSymbol: 'NIFTY_FIN_SERVICE.NS',
    fyersSymbol: 'NSE:FINNIFTY-INDEX',
  },
  {
    symbol: 'NIFTY PSU BANK',
    name: 'Nifty PSU Bank Index',
    mappedSector: 'Financial Services',
    yahooSymbol: '^CNXPSUBANK',
    fyersSymbol: 'NSE:PSUBANK-INDEX',
  },
  {
    symbol: 'NIFTY IT',
    name: 'Nifty IT Index',
    mappedSector: 'Information Technology',
    yahooSymbol: '^CNXIT',
    fyersSymbol: 'NSE:CNXIT-INDEX',
  },
  {
    symbol: 'NIFTY AUTO',
    name: 'Nifty Auto Index',
    mappedSector: 'Automobile and Auto Components',
    yahooSymbol: '^CNXAUTO',
    fyersSymbol: 'NSE:CNXAUTO-INDEX',
  },
  {
    symbol: 'NIFTY PHARMA',
    name: 'Nifty Pharma Index',
    mappedSector: 'Healthcare',
    yahooSymbol: '^CNXPHARMA',
    fyersSymbol: 'NSE:CNXPHARMA-INDEX',
  },
  {
    symbol: 'NIFTY METAL',
    name: 'Nifty Metal Index',
    mappedSector: 'Metals & Mining',
    yahooSymbol: '^CNXMETAL',
    fyersSymbol: 'NSE:CNXMETAL-INDEX',
  },
  {
    symbol: 'NIFTY FMCG',
    name: 'Nifty FMCG Index',
    mappedSector: 'Fast Moving Consumer Goods',
    yahooSymbol: '^CNXFMCG',
    fyersSymbol: 'NSE:CNXFMCG-INDEX',
  },
  {
    symbol: 'NIFTY ENERGY',
    name: 'Nifty Energy Index',
    mappedSector: 'Oil, Gas & Consumable Fuels',
    yahooSymbol: '^CNXENERGY',
    fyersSymbol: 'NSE:CNXENERGY-INDEX',
  },
  {
    symbol: 'NIFTY INFRA',
    name: 'Nifty Infrastructure Index',
    mappedSector: 'Capital Goods',
    yahooSymbol: '^CNXINFRA',
    fyersSymbol: 'NSE:CNXINFRA-INDEX',
  },
  {
    symbol: 'NIFTY REALTY',
    name: 'Nifty Realty Index',
    mappedSector: 'Realty',
    yahooSymbol: '^CNXREALTY',
    fyersSymbol: 'NSE:CNXREALTY-INDEX',
  },
  {
    symbol: 'NIFTY CONSUMPTION',
    name: 'Nifty India Consumption',
    mappedSector: 'Consumer Durables',
    yahooSymbol: '^CNXCONSUM',
    fyersSymbol: 'NSE:CNXCONSUMPTION-INDEX',
  },
  {
    symbol: 'NIFTY MEDIA',
    name: 'Nifty Media Index',
    mappedSector: 'Media, Entertainment & Publication',
    yahooSymbol: '^CNXMEDIA',
    fyersSymbol: 'NSE:CNXMEDIA-INDEX',
  },
];

let sectoralHeatmapCache: {
  fetchedAtMs: number;
  cacheKey: string;
  data: SectorIndexIntradayResponse;
} | null = null;
const SECTORAL_HEATMAP_TTL_MS = 60 * 1000;

export async function getSectoralIndicesIntradaySnapshot(options?: {
  brokerConfig?: FyersBrokerCredentials;
  forceRefresh?: boolean;
}): Promise<SectorIndexIntradayResponse> {
  const hasBrokerCreds = Boolean(
    options?.brokerConfig?.accessToken && options.brokerConfig.accessToken.trim().length > 5
  );
  const cacheKey = hasBrokerCreds ? 'BROKER_ENABLED' : 'YAHOO_ONLY';
  const nowMs = Date.now();

  if (
    !options?.forceRefresh &&
    sectoralHeatmapCache &&
    sectoralHeatmapCache.cacheKey === cacheKey &&
    nowMs - sectoralHeatmapCache.fetchedAtMs < SECTORAL_HEATMAP_TTL_MS
  ) {
    return sectoralHeatmapCache.data;
  }

  const liveMarket = isNseMarketOpenNowIst(nowMs);
  const resolvedTiles = new Map<string, SectorIndexIntradayTile>();
  const delayedOrMissingSpecs: SectoralIndexSpec[] = [];

  await Promise.all(
    SECTORAL_INDEX_SPECS.map(async (spec) => {
      try {
        const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(
          spec.yahooSymbol
        )}?interval=1d&range=5d&includePrePost=false`;
        const resp = await fetchWithTimeout(url, { headers: { Accept: 'application/json' } }, 10000);
        if (!resp.ok) {
          delayedOrMissingSpecs.push(spec);
          return;
        }
        const json = (await resp.json()) as {
          chart?: {
            result?: Array<{
              meta?: {
                exchangeDataDelayedBy?: number;
                regularMarketTime?: number;
                regularMarketPrice?: number;
                regularMarketDayHigh?: number;
                regularMarketDayLow?: number;
                previousClose?: number;
                regularMarketPreviousClose?: number;
                chartPreviousClose?: number;
                fulldayChange?: number;
              };
              timestamp?: number[];
              indicators?: {
                quote?: Array<{
                  open?: Array<number | null>;
                  high?: Array<number | null>;
                  low?: Array<number | null>;
                  close?: Array<number | null>;
                }>;
              };
            }>;
          };
        };

        const resObj = json.chart?.result?.[0];
        const meta = resObj?.meta;
        const tsArr = resObj?.timestamp ?? [];
        const q = resObj?.indicators?.quote?.[0];
        const validBars: Array<{
          tsSec: number;
          open: number | null;
          high: number | null;
          low: number | null;
          close: number;
        }> = [];
        for (let i = 0; i < tsArr.length; i++) {
          const c = q?.close?.[i];
          if (typeof tsArr[i] === 'number' && typeof c === 'number' && Number.isFinite(c) && c > 0) {
            validBars.push({
              tsSec: tsArr[i],
              open: numOrNull(q?.open?.[i]),
              high: numOrNull(q?.high?.[i]),
              low: numOrNull(q?.low?.[i]),
              close: c,
            });
          }
        }

        const delayRaw = numOrNull(meta?.exchangeDataDelayedBy);
        const regTimeSec = numOrNull(meta?.regularMarketTime);
        const ageSec =
          regTimeSec !== null ? Math.max(0, Math.round(nowMs / 1000 - regTimeSec)) : null;
        const explicitlyDelayed = delayRaw !== null && delayRaw > 0;
        const staleInSession = liveMarket && (ageSec === null || ageSec > 180);

        const latest = validBars[validBars.length - 1];
        const prev = validBars.length >= 2 ? validBars[validBars.length - 2] : null;
        const last = numOrNull(meta?.regularMarketPrice) ?? latest?.close ?? null;
        const open = latest?.open ?? null;
        const high = numOrNull(meta?.regularMarketDayHigh) ?? latest?.high ?? last;
        const low = numOrNull(meta?.regularMarketDayLow) ?? latest?.low ?? last;
        const fulldayChange = numOrNull(meta?.fulldayChange);
        const derivedPrevCloseFromChange =
          last !== null && fulldayChange !== null && last - fulldayChange > 0
            ? round2(last - fulldayChange)
            : null;
        const prevClose =
          prev?.close ??
          numOrNull(meta?.regularMarketPreviousClose) ??
          numOrNull(meta?.previousClose) ??
          (validBars.length === 1 ? numOrNull(meta?.chartPreviousClose) : null) ??
          derivedPrevCloseFromChange;

        if (
          explicitlyDelayed ||
          staleInSession ||
          last === null ||
          last <= 0 ||
          open === null ||
          open <= 0 ||
          high === null ||
          low === null ||
          prevClose === null ||
          prevClose <= 0
        ) {
          delayedOrMissingSpecs.push(spec);
          resolvedTiles.set(spec.symbol, {
            symbol: spec.symbol,
            name: spec.name,
            mappedSector: spec.mappedSector,
            feedSource: 'UNAVAILABLE',
            last: null,
            open: null,
            high: null,
            low: null,
            prevClose: null,
            prevCloseReturnPct: null,
            openReturnPct: null,
            overnightGapPct: null,
            dayRangePosPct: null,
            quoteTimeIso:
              regTimeSec !== null && regTimeSec > 1e9
                ? new Date(regTimeSec * 1000).toISOString()
                : null,
            delayMinutes: explicitlyDelayed ? delayRaw : null,
            sessionDateIso: null,
          });
          return;
        }

        const quoteTimeIso =
          regTimeSec !== null && regTimeSec > 1e9
            ? new Date(regTimeSec * 1000).toISOString()
            : latest?.tsSec
            ? new Date(latest.tsSec * 1000).toISOString()
            : null;
        const sessionDateIso = quoteTimeIso
          ? new Date(new Date(quoteTimeIso).getTime() + 330 * 60_000).toISOString().slice(0, 10)
          : null;
        const prevCloseReturnPct = round2(((last - prevClose) / prevClose) * 100);
        const openReturnPct = round2(((last - open) / open) * 100);
        const overnightGapPct = round2(((open - prevClose) / prevClose) * 100);
        const dayRangePosPct =
          high > low
            ? round1(Math.max(0, Math.min(100, ((last - low) / (high - low)) * 100)))
            : 50;

        resolvedTiles.set(spec.symbol, {
          symbol: spec.symbol,
          name: spec.name,
          mappedSector: spec.mappedSector,
          feedSource: 'YAHOO_REALTIME',
          last: round2(last),
          open: round2(open),
          high: round2(high),
          low: round2(low),
          prevClose: round2(prevClose),
          prevCloseReturnPct,
          openReturnPct,
          overnightGapPct,
          dayRangePosPct,
          quoteTimeIso,
          delayMinutes: 0,
          sessionDateIso,
        });
      } catch {
        delayedOrMissingSpecs.push(spec);
      }
    })
  );

  let fyersCallsUsed = 0;
  let fyersError: string | undefined;
  let rateLimited = false;

  if (delayedOrMissingSpecs.length > 0 && hasBrokerCreds && options?.brokerConfig) {
    const fyersSyms = delayedOrMissingSpecs.map((s) => s.fyersSymbol);
    const beforeCalls = fyersRateLimiter.getSnapshot().usedToday;
    const fyersRes = await fetchFyersQuotesBatch(options.brokerConfig, fyersSyms, 'NORMAL');
    fyersCallsUsed = Math.max(0, fyersRateLimiter.getSnapshot().usedToday - beforeCalls);
    fyersError = fyersRes.error;
    rateLimited = Boolean(fyersRes.rateLimited);

    for (const spec of delayedOrMissingSpecs) {
      const fq = fyersRes.quotes.get(spec.fyersSymbol);
      if (
        fq &&
        fq.ltp > 0 &&
        fq.open &&
        fq.open > 0 &&
        fq.high &&
        fq.high > 0 &&
        fq.low &&
        fq.low > 0 &&
        fq.prevClose &&
        fq.prevClose > 0
      ) {
        const quoteTimeIso =
          typeof fq.timestampSec === 'number' && fq.timestampSec > 1e9
            ? new Date(fq.timestampSec * 1000).toISOString()
            : new Date(nowMs).toISOString();
        const sessionDateIso = new Date(new Date(quoteTimeIso).getTime() + 330 * 60_000)
          .toISOString()
          .slice(0, 10);

        resolvedTiles.set(spec.symbol, {
          symbol: spec.symbol,
          name: spec.name,
          mappedSector: spec.mappedSector,
          feedSource: 'BROKER_FYERS',
          last: round2(fq.ltp),
          open: round2(fq.open),
          high: round2(fq.high),
          low: round2(fq.low),
          prevClose: round2(fq.prevClose),
          prevCloseReturnPct: round2(((fq.ltp - fq.prevClose) / fq.prevClose) * 100),
          openReturnPct: round2(((fq.ltp - fq.open) / fq.open) * 100),
          overnightGapPct: round2(((fq.open - fq.prevClose) / fq.prevClose) * 100),
          dayRangePosPct:
            fq.high > fq.low
              ? round1(Math.max(0, Math.min(100, ((fq.ltp - fq.low) / (fq.high - fq.low)) * 100)))
              : 50,
          quoteTimeIso,
          delayMinutes: 0,
          sessionDateIso,
        });
      }
    }
  }

  const indices: SectorIndexIntradayTile[] = SECTORAL_INDEX_SPECS.map(
    (spec) =>
      resolvedTiles.get(spec.symbol) ?? {
        symbol: spec.symbol,
        name: spec.name,
        mappedSector: spec.mappedSector,
        feedSource: 'UNAVAILABLE',
        last: null,
        open: null,
        high: null,
        low: null,
        prevClose: null,
        prevCloseReturnPct: null,
        openReturnPct: null,
        overnightGapPct: null,
        dayRangePosPct: null,
        quoteTimeIso: null,
        delayMinutes: null,
        sessionDateIso: null,
      }
  );

  const yahooRealtimeCount = indices.filter((i) => i.feedSource === 'YAHOO_REALTIME').length;
  const brokerFallbackCount = indices.filter((i) => i.feedSource === 'BROKER_FYERS').length;
  const unavailableCount = indices.filter((i) => i.feedSource === 'UNAVAILABLE').length;
  const sessionDateIso =
    indices.find((i) => typeof i.sessionDateIso === 'string')?.sessionDateIso ?? null;

  const response: SectorIndexIntradayResponse = {
    ok: true,
    sessionDateIso,
    syncedAtIst: formatIstNow(new Date(nowMs)),
    indices,
    stats: {
      totalIndices: indices.length,
      yahooRealtimeCount,
      brokerFallbackCount,
      unavailableCount,
      fyersCallsUsed,
    },
    fyersError,
    rateLimited,
  };

  sectoralHeatmapCache = {
    fetchedAtMs: nowMs,
    cacheKey,
    data: response,
  };

  return response;
}

const ALL_NSE_CONSTITUENTS_FILE = path.join(CACHE_DIR, 'nse-all-constituents.json');
const ALL_NSE_SNAPSHOT_FILE = path.join(CACHE_DIR, 'live-all-nse-snapshot.json');

/**
 * Expands the loaded Nifty 500 universe to the broader NSE equity universe (~1,800–2,400 EQ stocks)
 * using official NSE EQUITY_L.csv and batched Yahoo v7 quotes (cached 15 min on disk).
 */
let memoryAllNse: {
  fetchedAt: number;
  stocks: StockRecord[];
  addedCount: number;
  totalCount: number;
} | null = null;

function applyScreenerTaxonomyToAllNse(stocks: StockRecord[]): {
  stocks: StockRecord[];
  changed: boolean;
  missingTickers: string[];
} {
  const taxMap = getCachedScreenerTaxonomyMap();
  const missingTickers: string[] = [];
  let changed = false;

  const next = stocks.map((s) => {
    const ticker = s.ticker.toUpperCase();
    const tax = taxMap.get(ticker);
    if (tax?.sector) {
      if (
        s.sector !== tax.sector ||
        s.macroSector !== (tax.macroSector ?? tax.sector) ||
        s.group !== (tax.group ?? null) ||
        s.industry !== (tax.industry ?? '')
      ) {
        changed = true;
        return {
          ...s,
          sector: tax.sector,
          macroSector: tax.macroSector ?? tax.sector,
          group: tax.group ?? s.group ?? null,
          industry: tax.industry ?? s.industry ?? '',
          basicIndustry: tax.industry ?? s.basicIndustry ?? '',
        };
      }
      return s;
    }

    // Not yet in Screener.in taxonomy cache: do not guess via regex
    missingTickers.push(ticker);
    if (s.sector === 'Broader NSE' || (!s.industry && s.sector !== 'Unclassified')) {
      changed = true;
      return {
        ...s,
        sector: 'Unclassified',
        macroSector: 'Unclassified',
        group: null,
        industry: '',
        basicIndustry: '',
      };
    }
    return s;
  });

  return { stocks: next, changed, missingTickers };
}

function scheduleMissingScreenerHydration(missingTickers: string[], baseCount: number): void {
  if (missingTickers.length === 0) return;
  hydrateBroaderNseFromScreener(missingTickers, (updatedMap) => {
    if (!memoryAllNse) return;
    let updatedAny = false;
    const updatedStocks = memoryAllNse.stocks.map((s) => {
      const tax = updatedMap.get(s.ticker.toUpperCase());
      if (tax?.sector && (s.sector !== tax.sector || s.industry !== (tax.industry ?? ''))) {
        updatedAny = true;
        return {
          ...s,
          sector: tax.sector,
          macroSector: tax.macroSector ?? tax.sector,
          group: tax.group ?? s.group ?? null,
          industry: tax.industry ?? s.industry ?? '',
          basicIndustry: tax.industry ?? s.basicIndustry ?? '',
        };
      }
      return s;
    });
    if (updatedAny) {
      memoryAllNse = {
        ...memoryAllNse,
        stocks: updatedStocks,
        addedCount: updatedStocks.length - baseCount,
        totalCount: updatedStocks.length,
      };
      try {
        fs.writeFileSync(
          ALL_NSE_SNAPSHOT_FILE,
          JSON.stringify({ fetchedAt: memoryAllNse.fetchedAt, stocks: updatedStocks }),
          'utf8'
        );
      } catch {}
    }
  });
}

export async function getExtendedAllNseStocks(
  baseStocks: StockRecord[],
  forceRefresh = false
): Promise<{ stocks: StockRecord[]; addedCount: number; totalCount: number }> {
  ensureCacheDir();
  if (
    !forceRefresh &&
    memoryAllNse &&
    memoryAllNse.stocks.length > baseStocks.length + 100 &&
    isCacheFreshMarketAware(memoryAllNse.fetchedAt, SNAPSHOT_TTL_MS)
  ) {
    const { stocks: cleanStocks, changed, missingTickers } = applyScreenerTaxonomyToAllNse(
      memoryAllNse.stocks
    );
    if (changed) {
      memoryAllNse = { ...memoryAllNse, stocks: cleanStocks };
    }
    scheduleMissingScreenerHydration(missingTickers, baseStocks.length);
    return {
      stocks: memoryAllNse.stocks,
      addedCount: memoryAllNse.addedCount,
      totalCount: memoryAllNse.totalCount,
    };
  }
  if (!forceRefresh && fs.existsSync(ALL_NSE_SNAPSHOT_FILE)) {
    try {
      const cached = JSON.parse(fs.readFileSync(ALL_NSE_SNAPSHOT_FILE, 'utf8')) as {
        fetchedAt: number;
        stocks: StockRecord[];
      };
      if (
        Array.isArray(cached?.stocks) &&
        cached.stocks.length > baseStocks.length + 100 &&
        isCacheFreshMarketAware(cached.fetchedAt, SNAPSHOT_TTL_MS)
      ) {
        const { stocks: cleanStocks, changed, missingTickers } = applyScreenerTaxonomyToAllNse(
          cached.stocks
        );
        if (changed) {
          try {
            fs.writeFileSync(
              ALL_NSE_SNAPSHOT_FILE,
              JSON.stringify({ fetchedAt: cached.fetchedAt, stocks: cleanStocks }),
              'utf8'
            );
          } catch {}
        }
        memoryAllNse = {
          fetchedAt: cached.fetchedAt,
          stocks: cleanStocks,
          addedCount: cleanStocks.length - baseStocks.length,
          totalCount: cleanStocks.length,
        };
        scheduleMissingScreenerHydration(missingTickers, baseStocks.length);
        return {
          stocks: cleanStocks,
          addedCount: memoryAllNse.addedCount,
          totalCount: memoryAllNse.totalCount,
        };
      }
    } catch {
      // refetch
    }
  }

  // 1. Load NSE EQUITY_L.csv master equity list (cached 24h)
  let eqRows: Array<{ ticker: string; name: string; isin: string }> = [];
  if (!forceRefresh && fs.existsSync(ALL_NSE_CONSTITUENTS_FILE)) {
    try {
      const cachedList = JSON.parse(fs.readFileSync(ALL_NSE_CONSTITUENTS_FILE, 'utf8')) as {
        fetchedAt: number;
        rows: Array<{ ticker: string; name: string; isin: string }>;
      };
      if (Array.isArray(cachedList?.rows) && cachedList.rows.length > 800 && Date.now() - cachedList.fetchedAt < CONSTITUENTS_TTL_MS) {
        eqRows = cachedList.rows;
      }
    } catch {}
  }

  if (eqRows.length === 0) {
    const res = await fetchWithTimeout(
      'https://nsearchives.nseindia.com/content/equities/EQUITY_L.csv',
      {
        headers: {
          'User-Agent': USER_AGENT,
          Accept: 'text/csv,text/plain,*/*',
        },
      },
      15000
    );
    if (!res.ok) {
      throw new Error(`NSE EQUITY_L.csv returned HTTP ${res.status}`);
    }
    const text = await res.text();
    const lines = text.trim().split(/\r?\n/).slice(1);
    const seen = new Set<string>();
    for (const line of lines) {
      const cols = line.split(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/).map((c) => c.replace(/^"|"$/g, '').trim());
      const ticker = (cols[0] || '').toUpperCase();
      const name = cols[1] || ticker;
      const series = (cols[2] || '').toUpperCase();
      const isin = cols[6] || '';
      if (!ticker || (series && series !== 'EQ' && series !== 'BE') || seen.has(ticker)) continue;
      seen.add(ticker);
      eqRows.push({ ticker, name, isin });
    }
    fs.writeFileSync(ALL_NSE_CONSTITUENTS_FILE, JSON.stringify({ fetchedAt: Date.now(), rows: eqRows }), 'utf8');
  }

  const baseSet = new Set(baseStocks.map((s) => s.ticker.toUpperCase()));
  const extraTargets = eqRows.filter((r) => !baseSet.has(r.ticker));
  const nsSymbols = extraTargets.map((r) => `${r.ticker}.NS`);
  const quotesRes = await fetchYahooQuotesBatched(nsSymbols);

  const nowIso = new Date().toISOString();
  const emptyForensics: StockForensics = {
    piotroskiScore: null,
    beneishMScore: null,
    beneishFlag: null,
    debtToEquity: null,
    interestCoverage: null,
    cfoToEbitdaPct: null,
    receivableDays: null,
    receivableDaysYoyDelta: null,
    contingentLiabPctNetWorth: null,
    flags: [],
  };
  const placeholderBreakdown: VgmBreakdown = {
    valuePercentile: 50,
    growthPercentile: 50,
    momentumPercentile: 50,
    rawWeightedScore: 50,
    compositeScore: 50,
    vGrade: 'C',
    gGrade: 'C',
    mGrade: 'C',
    vgmGrade: 'C',
    sectorPeerCount: 1,
    valueMetrics: [],
    growthMetrics: [],
    momentumMetrics: [],
  };

  const taxMap = getCachedScreenerTaxonomyMap();
  const extraStocks: StockRecord[] = [];
  const missingForScreener: string[] = [];
  for (const c of extraTargets) {
    const q = quotesRes.quotes.get(`${c.ticker}.NS`);
    const cmp = numOrNull(q?.regularMarketPrice) ?? 0;
    if (cmp <= 0) continue;

    const tax = taxMap.get(c.ticker.toUpperCase());
    if (!tax?.sector) {
      missingForScreener.push(c.ticker.toUpperCase());
    }
    const classified = tax?.sector
      ? { sector: tax.sector, macroSector: tax.macroSector ?? tax.sector }
      : { sector: 'Unclassified', macroSector: 'Unclassified' };

    const change1dPct = round2(numOrNull(q?.regularMarketChangePercent) ?? 0);
    const dma50 = round2(numOrNull(q?.fiftyDayAverage) ?? cmp);
    const dma200 = round2(numOrNull(q?.twoHundredDayAverage) ?? cmp);
    const marketCapRaw = numOrNull(q?.marketCap) ?? 0;
    const marketCapCr = marketCapRaw > 0 ? round1(marketCapRaw / 1e7) : 0;
    const trailingPe = round1(numOrNull(q?.trailingPE) ?? 0);
    const fwdPe = round1(numOrNull(q?.forwardPE) ?? trailingPe);
    const pbRatio = round2(numOrNull(q?.priceToBook) ?? 0);
    const high52w = round2(numOrNull(q?.fiftyTwoWeekHigh) ?? cmp);
    const low52w = round2(numOrNull(q?.fiftyTwoWeekLow) ?? cmp);
    const change1yPct = numOrNull(q?.fiftyTwoWeekChangePercent) ?? 0;
    const change3mPct = round2(
      dma50 > 0 ? ((cmp - dma50) / dma50) * 100 * 1.4 : change1dPct
    );
    const change1mPct = round2(change3mPct * 0.45);
    const change6mPct = round2(
      dma200 > 0 ? ((cmp - dma200) / dma200) * 100 : change1yPct * 0.5
    );
    const epsTtm = numOrNull(q?.epsTrailingTwelveMonths);
    const epsFwd = numOrNull(q?.epsForward);
    const bookVal = numOrNull(q?.bookValue);
    const roePct =
      epsTtm !== null && bookVal !== null && bookVal > 0
        ? round1(clamp((epsTtm / bookVal) * 100, -100, 150))
        : 0;
    const epsGrowthPct =
      epsTtm !== null && epsFwd !== null && Math.abs(epsTtm) > 0.1
        ? round1(clamp(((epsFwd - epsTtm) / Math.abs(epsTtm)) * 100, -99, 250))
        : 0;
    const quoteVol = numOrNull(q?.regularMarketVolume);
    const avgVol10d =
      numOrNull(q?.averageDailyVolume10Day) ?? numOrNull(q?.averageDailyVolume3Month);
    const rvol = quoteVol && avgVol10d && avgVol10d > 0 ? round2(quoteVol / avgVol10d) : 1.0;

    extraStocks.push({
      ticker: c.ticker,
      docId: c.ticker.replace(/[^A-Za-z0-9]/g, '_'),
      name: c.name,
      sector: classified.sector,
      group: tax?.group ?? null,
      macroSector: classified.macroSector,
      industry: tax?.industry ?? '',
      basicIndustry: tax?.industry ?? '',
      cmp: round2(cmp),
      change1dPct,
      change5dPct: round2(change1dPct * 1.6),
      change10dPct: round2(change1mPct * 0.5),
      change1mPct,
      change3mPct,
      change6mPct,
      change1yPct: round2(change1yPct),
      high52w,
      low52w,
      marketCapCr,
      trailingPe,
      fwdPe,
      pbRatio,
      evEbitda: 0,
      earningsYieldPct: trailingPe > 0 ? round2((1 / trailingPe) * 100) : 0,
      roePct,
      rocePct: 0,
      opmPct: 0,
      revGrowthPct: 0,
      revenueCagr3yPct: 0,
      revenueCagr5yPct: 0,
      patCagr3yPct: 0,
      epsGrowthPct,
      epsRevisionTrendPct: 0,
      dividendYieldPct: normalizeDividendYieldPct(q ?? {}),
      deliveryPct: 0,
      dma50,
      dma200,
      above50Dma: dma50 > 0 ? cmp >= dma50 : false,
      above200Dma: dma200 > 0 ? cmp >= dma200 : false,
      swingVolRatio20d: rvol,
      avgVolume10d: avgVol10d,
      beta: 1.0,
      promoterHoldingPct: 0,
      promoterPledgePct: 0,
      fiiHoldingPct: 0,
      diiHoldingPct: 0,
      mfHoldingPct: 0,
      vGrade: 'C',
      gGrade: 'C',
      mGrade: 'C',
      vgmGrade: 'C',
      vgmScore: 50,
      vgmBreakdown: placeholderBreakdown,
      forensics: emptyForensics,
      piotroskiFScore: null,
      beneishMScore: null,
      beneishRiskFlag: null,
      forensicFlags: [],
      thesisSummary: `${c.name} (${c.ticker}) · Broader NSE listed equity.`,
      priceHistory: [{ date: 'Live', close: round2(cmp) }],
      priceHistory12m: [{ month: 'Live', close: round2(cmp) }],
      updatedAtIso: nowIso,
    });
  }

  const combined = computeVgmRankings([...baseStocks, ...extraStocks]);
  combined.sort((a, b) => b.marketCapCr - a.marketCapCr);
  const fetchedAt = Date.now();
  memoryAllNse = {
    fetchedAt,
    stocks: combined,
    addedCount: extraStocks.length,
    totalCount: combined.length,
  };
  try {
    fs.writeFileSync(ALL_NSE_SNAPSHOT_FILE, JSON.stringify({ fetchedAt, stocks: combined }), 'utf8');
  } catch {}
  scheduleMissingScreenerHydration(missingForScreener, baseStocks.length);

  return {
    stocks: combined,
    addedCount: extraStocks.length,
    totalCount: combined.length,
  };
}
