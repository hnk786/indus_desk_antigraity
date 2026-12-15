import fs from 'node:fs';
import path from 'node:path';

export interface ScreenerClassification {
  ticker: string;
  /** Level 1: Screener.in / NSE-BSE Macro-Economic Sector (12 buckets, e.g. Consumer Discretionary) */
  macroSector: string | null;
  /** Level 2: Screener.in Sector (22 buckets, e.g. Automobile and Auto Components, Financial Services) */
  sector: string | null;
  /** Level 3: Screener.in Group / Broad Industry (~58 buckets, e.g. Automobiles, Banks, IT - Software) */
  group: string | null;
  /** Level 4: Screener.in Industry / Basic Industry (~188 buckets, e.g. 2/3 Wheelers, Private Sector Bank) */
  industry: string | null;
  bseScripCode?: string | null;
  source: 'BSE_SCREENER_4TIER' | 'SCREENER_WEB';
  opmPct?: number | null;
  roePct?: number | null;
  fetchedAt: number;
}

export interface TaxonomyConstituentInput {
  ticker: string;
  isin?: string | null;
  nseIndustry?: string | null;
}

interface TaxonomyDiskCache {
  version: number;
  updatedAt: number;
  entries: Record<string, ScreenerClassification>;
}

const CACHE_DIR = path.resolve(process.cwd(), '.cache');
const TAXONOMY_CACHE_FILE = path.join(CACHE_DIR, 'screener-taxonomy.json');
const BUNDLED_TAXONOMY_FILE = path.resolve(process.cwd(), 'server', 'data', 'screener-taxonomy.json');
const TAXONOMY_CACHE_VERSION = 1;
const TAXONOMY_TTL_MS = 14 * 24 * 60 * 60 * 1000; // 14 days (taxonomy changes rarely)

const BSE_HEADERS: Record<string, string> = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
  Accept: 'application/json, text/plain, */*',
  Referer: 'https://www.bseindia.com/',
  Origin: 'https://www.bseindia.com',
};

const SCREENER_HEADERS: Record<string, string> = {
  'User-Agent':
    'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
  Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
};

/**
 * Official Screener.in Level 1 (Macro Sector) codes from https://www.screener.in/market/
 */
const SCREENER_L1_MACRO_MAP: Record<string, string> = {
  IN01: 'Commodities',
  IN02: 'Consumer Discretionary',
  IN03: 'Energy',
  IN04: 'Fast Moving Consumer Goods',
  IN05: 'Financial Services',
  IN06: 'Healthcare',
  IN07: 'Industrials',
  IN08: 'Information Technology',
  IN09: 'Services',
  IN10: 'Telecommunication',
  IN11: 'Utilities',
  IN12: 'Diversified',
};

/**
 * Official Screener.in Level 2 (Sector) codes from https://www.screener.in/market/
 */
const SCREENER_L2_SECTOR_MAP: Record<string, string> = {
  IN0101: 'Chemicals',
  IN0102: 'Construction Materials',
  IN0103: 'Metals & Mining',
  IN0104: 'Forest Materials',
  IN0201: 'Automobile and Auto Components',
  IN0202: 'Consumer Durables',
  IN0203: 'Textiles',
  IN0204: 'Media, Entertainment & Publication',
  IN0205: 'Realty',
  IN0206: 'Consumer Services',
  IN0301: 'Oil, Gas & Consumable Fuels',
  IN0401: 'Fast Moving Consumer Goods',
  IN0501: 'Financial Services',
  IN0601: 'Healthcare',
  IN0701: 'Construction',
  IN0702: 'Capital Goods',
  IN0801: 'Information Technology',
  IN0901: 'Services',
  IN1001: 'Telecommunication',
  IN1101: 'Power',
  IN1102: 'Utilities',
  IN1201: 'Diversified',
};

/**
 * Canonicalizes minor punctuation variants between NSE CSV and Screener.in Sector labels
 * so all stocks in the same Screener.in Sector merge cleanly under one canonical node.
 */
export function canonicalizeScreenerSectorName(raw: string | null | undefined): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const cleaned = decodeHtmlEntities(raw).replace(/\s+/g, ' ').trim();
  if (!cleaned || cleaned === '-' || cleaned === '—' || cleaned.toLowerCase() === 'n/a') {
    return null;
  }
  const key = cleaned.toLowerCase();
  if (key === 'oil gas & consumable fuels') return 'Oil, Gas & Consumable Fuels';
  if (key === 'media entertainment & publication') return 'Media, Entertainment & Publication';
  if (key === 'automobile & auto components') return 'Automobile and Auto Components';
  return cleaned;
}

function cleanLabel(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const cleaned = decodeHtmlEntities(raw).replace(/\s+/g, ' ').trim();
  if (!cleaned || cleaned === '-' || cleaned === '—' || cleaned.toLowerCase() === 'n/a') {
    return null;
  }
  return cleaned;
}

function decodeHtmlEntities(raw: string): string {
  return raw
    .replace(/&amp;/g, '&')
    .replace(/&#x27;/g, "'")
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');
}

function parseOptionalNumber(raw: unknown): number | null {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null;
  if (typeof raw !== 'string') return null;
  const cleaned = raw.replace(/[,%\s]/g, '').trim();
  if (!cleaned || cleaned === '-' || cleaned === '—' || cleaned.toLowerCase() === 'n/a') {
    return null;
  }
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) ? parsed : null;
}

let inMemoryCache: TaxonomyDiskCache | null = null;

function ensureCacheDir(): void {
  try {
    if (!fs.existsSync(CACHE_DIR)) fs.mkdirSync(CACHE_DIR, { recursive: true });
  } catch {
    // Non-fatal in read-only environments
  }
}

function loadDiskCache(): TaxonomyDiskCache {
  if (inMemoryCache) return inMemoryCache;
  try {
    if (fs.existsSync(TAXONOMY_CACHE_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(TAXONOMY_CACHE_FILE, 'utf8')) as TaxonomyDiskCache;
      if (parsed && parsed.version === TAXONOMY_CACHE_VERSION && parsed.entries) {
        inMemoryCache = parsed;
        return parsed;
      }
    }
  } catch {
    // Corrupted cache ignored
  }
  try {
    if (fs.existsSync(BUNDLED_TAXONOMY_FILE)) {
      const bundled = JSON.parse(fs.readFileSync(BUNDLED_TAXONOMY_FILE, 'utf8')) as TaxonomyDiskCache;
      if (bundled && bundled.entries) {
        const seededAt = Date.now();
        const seededEntries: Record<string, ScreenerClassification> = {};
        for (const [k, v] of Object.entries(bundled.entries)) {
          seededEntries[k] = { ...v, fetchedAt: seededAt };
        }
        const seeded: TaxonomyDiskCache = {
          version: TAXONOMY_CACHE_VERSION,
          updatedAt: seededAt,
          entries: seededEntries,
        };
        inMemoryCache = seeded;
        return seeded;
      }
    }
  } catch {
    // Ignore bundled fallback read error
  }
  inMemoryCache = { version: TAXONOMY_CACHE_VERSION, updatedAt: 0, entries: {} };
  return inMemoryCache;
}

function saveDiskCache(cache: TaxonomyDiskCache): void {
  inMemoryCache = cache;
  try {
    ensureCacheDir();
    fs.writeFileSync(TAXONOMY_CACHE_FILE, JSON.stringify(cache), 'utf8');
  } catch {
    // Non-fatal
  }
}

async function fetchJsonWithTimeout<T>(
  url: string,
  headers: Record<string, string>,
  timeoutMs = 9000
): Promise<T | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { headers, signal: controller.signal });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchTextWithTimeout(
  url: string,
  headers: Record<string, string>,
  timeoutMs = 10000
): Promise<string | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { headers, signal: controller.signal });
    if (!res.ok) return null;
    return await res.text();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

interface BseScripRow {
  SCRIP_CD?: string;
  ISIN_NUMBER?: string;
  scrip_id?: string;
}

interface BseComHeaderResponse {
  Sector?: string | null;
  IndustryNew?: string | null;
  IGroup?: string | null;
  ISubGroup?: string | null;
  Industry?: string | null;
  OPM?: string | number | null;
  ROE?: string | number | null;
}

async function fetchScreenerCompanyFallback(
  ticker: string
): Promise<ScreenerClassification | null> {
  const encoded = encodeURIComponent(ticker);
  const html = await fetchTextWithTimeout(
    `https://www.screener.in/company/${encoded}/`,
    SCREENER_HEADERS,
    10000
  );
  if (!html) return null;

  const links = [...html.matchAll(/href="(\/market\/[^"]+)"[^>]*>([\s\S]*?)<\/a>/g)].map((m) => ({
    href: m[1],
    text: cleanLabel(m[2].replace(/<[^>]+>/g, ' ')) ?? '',
  }));

  const leaf = links.find((l) => /^\/market\/(IN\d{2})\/(IN\d{4})\/(IN\d{6})\/(IN\d{9})\/$/.test(l.href));
  const groupLink = links.find((l) => /^\/market\/(IN\d{2})\/(IN\d{4})\/(IN\d{6})\/$/.test(l.href));
  const refHref = leaf?.href ?? groupLink?.href;
  if (!refHref) return null;

  const parts = refHref.split('/').filter(Boolean); // ['market', 'IN05', 'IN0501', 'IN050103', 'IN050103005']
  const l1 = parts[1];
  const l2 = parts[2];
  const macroSector = (l1 && SCREENER_L1_MACRO_MAP[l1]) || null;
  const sector = canonicalizeScreenerSectorName((l2 && SCREENER_L2_SECTOR_MAP[l2]) || null);
  const group = cleanLabel(groupLink?.text) ?? null;
  const industry = cleanLabel(leaf?.text) ?? group;

  if (!sector && !group && !industry) return null;
  return {
    ticker,
    macroSector,
    sector,
    group,
    industry,
    bseScripCode: null,
    source: 'SCREENER_WEB',
    opmPct: null,
    roePct: null,
    fetchedAt: Date.now(),
  };
}

let inFlightPromise: Promise<{
  map: Map<string, ScreenerClassification>;
  httpCalls: number;
  cacheHit: boolean;
}> | null = null;
let backgroundHydrationRunning = false;

/**
 * Polite background worker that continues hydrating remaining live Nifty 500 tickers
 * directly from Screener.in (~300ms spacing), saving .cache/screener-taxonomy.json every 25 stocks
 * and invoking onBatchUpdated so the in-memory live dataset picks up newly classified tiers.
 */
function startBackgroundScreenerHydration(
  remaining: TaxonomyConstituentInput[],
  onBatchUpdated?: (map: Map<string, ScreenerClassification>) => void
): void {
  if (backgroundHydrationRunning || remaining.length === 0) return;
  backgroundHydrationRunning = true;

  void (async () => {
    const cache = loadDiskCache();
    let addedSinceSave = 0;

    try {
      for (const item of remaining) {
        const sym = item.ticker.toUpperCase();
        const existing = cache.entries[sym];
        if (
          existing &&
          Date.now() - existing.fetchedAt < TAXONOMY_TTL_MS &&
          existing.sector &&
          existing.group &&
          existing.industry
        ) {
          continue;
        }

        const entry = await fetchScreenerCompanyFallback(sym);
        if (entry) {
          cache.entries[sym] = entry;
          addedSinceSave += 1;
        }

        if (addedSinceSave >= 25) {
          cache.updatedAt = Date.now();
          saveDiskCache(cache);
          addedSinceSave = 0;
          if (onBatchUpdated) {
            onBatchUpdated(new Map(Object.entries(cache.entries)));
          }
        }

        await new Promise((r) => setTimeout(r, 320));
      }

      if (addedSinceSave > 0) {
        cache.updatedAt = Date.now();
        saveDiskCache(cache);
        if (onBatchUpdated) {
          onBatchUpdated(new Map(Object.entries(cache.entries)));
        }
      }
    } catch {
      // Non-fatal background hydration error
    } finally {
      backgroundHydrationRunning = false;
    }
  })();
}

export function getCachedScreenerTaxonomyMap(): Map<string, ScreenerClassification> {
  const cache = loadDiskCache();
  return new Map(Object.entries(cache.entries));
}

export function hydrateBroaderNseFromScreener(
  tickers: string[],
  onBatchUpdated?: (map: Map<string, ScreenerClassification>) => void
): void {
  const inputs: TaxonomyConstituentInput[] = tickers
    .map((t) => t.trim().toUpperCase())
    .filter(Boolean)
    .map((ticker) => ({ ticker }));
  startBackgroundScreenerHydration(inputs, onBatchUpdated);
}

/**
 * Resolves official Screener.in 4-tier classification (Macro Sector > Sector > Group > Industry)
 * for all constituents in the Nifty 500 universe with persistent 7-day disk caching.
 *
 * Strategy (100% live exchange/Screener data, zero LLM, minimal calls):
 * 1. Serve immediately from .cache/screener-taxonomy.json when fresh (0 HTTP calls).
 * 2. Map constituents by ISIN via BSE ListofScripData (1 HTTP call) and fetch the exact
 *    official AMFI/BSE/Screener 4-level fields via BSE ComHeadernew/w (concurrency 15).
 * 3. For any NSE-only / BSE-blocked tickers, fetch an initial batch synchronously from
 *    https://www.screener.in/company/<TICKER>/ and hydrate any remainder politely in background.
 */
export async function loadScreenerTaxonomyForUniverse(
  constituents: TaxonomyConstituentInput[],
  forceRefresh = false,
  onBatchUpdated?: (map: Map<string, ScreenerClassification>) => void
): Promise<{
  map: Map<string, ScreenerClassification>;
  httpCalls: number;
  cacheHit: boolean;
}> {
  if (inFlightPromise && !forceRefresh) {
    return inFlightPromise;
  }

  const run = async () => {
    const cache = loadDiskCache();
    const now = Date.now();
    const map = new Map<string, ScreenerClassification>();
    const missing: TaxonomyConstituentInput[] = [];

    for (const c of constituents) {
      const sym = c.ticker.toUpperCase();
      const cached = cache.entries[sym];
      const isFresh =
        !forceRefresh &&
        cached &&
        now - cached.fetchedAt < TAXONOMY_TTL_MS &&
        Boolean(cached.sector && cached.group && cached.industry);

      if (isFresh) {
        map.set(sym, cached);
      } else {
        missing.push({ ...c, ticker: sym });
      }
    }

    if (missing.length === 0) {
      return { map, httpCalls: 0, cacheHit: true };
    }

    let httpCalls = 0;

    // Step 1: Fetch BSE active equity scrip directory (1 call) to map ISIN / Symbol -> SCRIP_CD
    const bseRows = await fetchJsonWithTimeout<BseScripRow[]>(
      'https://api.bseindia.com/BseIndiaAPI/api/ListofScripData/w?Group=&Scripcode=&industry=&segment=Equity&status=Active',
      BSE_HEADERS,
      14000
    );
    httpCalls += 1;

    const byIsin = new Map<string, string>();
    const bySym = new Map<string, string>();
    if (Array.isArray(bseRows)) {
      for (const row of bseRows) {
        const scrip = row.SCRIP_CD?.trim();
        if (!scrip) continue;
        if (row.ISIN_NUMBER) byIsin.set(row.ISIN_NUMBER.trim().toUpperCase(), scrip);
        if (row.scrip_id) bySym.set(row.scrip_id.trim().toUpperCase(), scrip);
      }
    }

    const bseQueue: { ticker: string; scripCode: string; nseIndustry?: string | null }[] = [];
    const screenerFallbackTickers: TaxonomyConstituentInput[] = [];

    for (const c of missing) {
      const code =
        (c.isin ? byIsin.get(c.isin.trim().toUpperCase()) : undefined) ??
        bySym.get(c.ticker.toUpperCase());
      if (code) {
        bseQueue.push({ ticker: c.ticker, scripCode: code, nseIndustry: c.nseIndustry });
      } else {
        screenerFallbackTickers.push(c);
      }
    }

    // Step 2: Fetch official 4-tier Screener/BSE classification via ComHeadernew/w (concurrency 15)
    let cursor = 0;
    const CONCURRENCY = 15;
    async function bseWorker() {
      while (cursor < bseQueue.length) {
        const item = bseQueue[cursor++];
        const data = await fetchJsonWithTimeout<BseComHeaderResponse>(
          `https://api.bseindia.com/BseIndiaAPI/api/ComHeadernew/w?quotetype=EQ&scripcode=${encodeURIComponent(item.scripCode)}&seriesid=`,
          BSE_HEADERS,
          9000
        );
        httpCalls += 1;

        const macroSector = cleanLabel(data?.Sector);
        const sector = canonicalizeScreenerSectorName(data?.IndustryNew ?? item.nseIndustry ?? null);
        const group = cleanLabel(data?.IGroup);
        const industry = cleanLabel(data?.ISubGroup) ?? cleanLabel(data?.Industry);

        if (sector && group && industry) {
          const entry: ScreenerClassification = {
            ticker: item.ticker,
            macroSector,
            sector,
            group,
            industry,
            bseScripCode: item.scripCode,
            source: 'BSE_SCREENER_4TIER',
            opmPct: parseOptionalNumber(data?.OPM),
            roePct: parseOptionalNumber(data?.ROE),
            fetchedAt: Date.now(),
          };
          map.set(item.ticker, entry);
          cache.entries[item.ticker] = entry;
        } else {
          // If BSE returned incomplete classification, queue for direct Screener.in fallback
          screenerFallbackTickers.push({ ticker: item.ticker, nseIndustry: item.nseIndustry });
        }
      }
    }

    if (bseQueue.length > 0) {
      await Promise.all(Array.from({ length: Math.min(CONCURRENCY, bseQueue.length) }, () => bseWorker()));
    }

    // Step 3: Direct Screener.in fallback — fetch initial fast batch synchronously, then hydrate remainder in background
    const INITIAL_SYNC_CAP = 30;
    const cappedFallbacks = screenerFallbackTickers.slice(0, INITIAL_SYNC_CAP);
    const backgroundRemainder = screenerFallbackTickers.slice(INITIAL_SYNC_CAP);

    for (const c of cappedFallbacks) {
      const entry = await fetchScreenerCompanyFallback(c.ticker);
      httpCalls += 1;
      if (entry) {
        map.set(c.ticker, entry);
        cache.entries[c.ticker] = entry;
      }
      await new Promise((r) => setTimeout(r, 250));
    }

    cache.updatedAt = Date.now();
    saveDiskCache(cache);

    if (backgroundRemainder.length > 0) {
      startBackgroundScreenerHydration(backgroundRemainder, onBatchUpdated);
    }

    return { map, httpCalls, cacheHit: false };
  };

  const p = run().finally(() => {
    if (inFlightPromise === p) inFlightPromise = null;
  });
  if (!forceRefresh) inFlightPromise = p;
  return p;
}
