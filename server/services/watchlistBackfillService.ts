import fs from 'node:fs';
import path from 'node:path';

export interface BackfillDatePoint {
  cmp: number;
  change1dPct: number;
  change1mPct: number;
  change3mPct: number;
  above200Dma: boolean;
  above50Dma: boolean;
  pctFrom52wHigh: number;
}

interface YahooBar {
  dateKey: string; // YYYY-MM-DD (IST)
  close: number;
  high: number;
}

interface CachedBackfillTicker {
  fetchedAt: number;
  datesKey: string;
  points: Record<string, BackfillDatePoint>;
}

const CACHE_DIR = path.resolve(process.cwd(), '.cache');
const BACKFILL_CACHE_FILE = path.join(CACHE_DIR, 'watchlist-backfill-v1.json');
const CACHE_TTL_MS = 20 * 60 * 1000;
const MAX_CONCURRENCY = 12;

const backfillCache = new Map<string, CachedBackfillTicker>();
let diskHydrated = false;
let niftyDatesCache: { fetchedAt: number; dates: string[] } | null = null;

function toIstDateKey(tsSec: number): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(tsSec * 1000));
}

function getTodayIstKey(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

function hydrateDiskCache() {
  if (diskHydrated) return;
  diskHydrated = true;
  try {
    if (fs.existsSync(BACKFILL_CACHE_FILE)) {
      const raw = JSON.parse(fs.readFileSync(BACKFILL_CACHE_FILE, 'utf8')) as Record<
        string,
        CachedBackfillTicker
      >;
      if (raw && typeof raw === 'object') {
        const now = Date.now();
        for (const [k, v] of Object.entries(raw)) {
          if (v && v.points && now - v.fetchedAt < CACHE_TTL_MS * 3) {
            backfillCache.set(k.toUpperCase(), v);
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
    if (!fs.existsSync(CACHE_DIR)) fs.mkdirSync(CACHE_DIR, { recursive: true });
    const obj: Record<string, CachedBackfillTicker> = {};
    for (const [k, v] of backfillCache.entries()) {
      obj[k] = v;
    }
    fs.writeFileSync(BACKFILL_CACHE_FILE, JSON.stringify(obj), 'utf8');
  } catch {
    // non-fatal
  }
}

async function fetchYahooDailyBars(yahooSymbol: string): Promise<YahooBar[]> {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(
    yahooSymbol
  )}?interval=1d&range=1y&includePrePost=false`;

  const resp = await fetch(url, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (compatible; IndusEquityDesk/1.0)',
      Accept: 'application/json',
    },
    signal: AbortSignal.timeout(9000),
  });
  if (!resp.ok) return [];

  const payload = (await resp.json()) as {
    chart?: {
      result?: Array<{
        timestamp?: number[];
        indicators?: {
          quote?: Array<{
            high?: Array<number | null>;
            close?: Array<number | null>;
          }>;
        };
      }>;
    };
  };

  const res = payload.chart?.result?.[0];
  if (!res || !Array.isArray(res.timestamp) || res.timestamp.length < 30) return [];
  const q = res.indicators?.quote?.[0];
  const closes = q?.close ?? [];
  const highs = q?.high ?? [];

  const byDate = new Map<string, YahooBar>();
  for (let i = 0; i < res.timestamp.length; i++) {
    const c = closes[i];
    if (typeof c !== 'number' || !Number.isFinite(c) || c <= 0) continue;
    const h = typeof highs[i] === 'number' && highs[i]! > 0 ? Math.max(highs[i]!, c) : c;
    const dateKey = toIstDateKey(res.timestamp[i]);
    byDate.set(dateKey, { dateKey, close: c, high: h });
  }
  return Array.from(byDate.values()).sort((a, b) => a.dateKey.localeCompare(b.dateKey));
}

async function getLastCompletedTradingDates(days: number): Promise<string[]> {
  if (niftyDatesCache && Date.now() - niftyDatesCache.fetchedAt < CACHE_TTL_MS && niftyDatesCache.dates.length >= days) {
    return niftyDatesCache.dates.slice(-days);
  }
  const bars = await fetchYahooDailyBars('^NSEI');
  const todayKey = getTodayIstKey();
  const completed = bars
    .map((b) => b.dateKey)
    .filter((d) => d < todayKey);
  const picked = completed.length >= days ? completed.slice(-days) : bars.slice(-(days + 1), -1).map((b) => b.dateKey);
  if (picked.length > 0) {
    niftyDatesCache = { fetchedAt: Date.now(), dates: picked };
  }
  return picked;
}

function computePointsForTicker(bars: YahooBar[], targetDates: string[]): Record<string, BackfillDatePoint> {
  const out: Record<string, BackfillDatePoint> = {};
  if (bars.length < 25) return out;

  for (const dateKey of targetDates) {
    // Latest bar <= dateKey
    let idx = -1;
    for (let i = bars.length - 1; i >= 0; i--) {
      if (bars[i].dateKey <= dateKey) {
        idx = i;
        break;
      }
    }
    if (idx < 21) continue;

    const cmp = bars[idx].close;
    const prev1 = bars[idx - 1].close;
    const prev1m = bars[Math.max(0, idx - 21)].close;
    const prev3m = bars[Math.max(0, idx - 63)].close;

    const slice50 = bars.slice(Math.max(0, idx - 49), idx + 1);
    const sma50 = slice50.reduce((s, b) => s + b.close, 0) / slice50.length;

    const slice200 = bars.slice(Math.max(0, idx - 199), idx + 1);
    const sma200 = slice200.reduce((s, b) => s + b.close, 0) / slice200.length;

    const slice52w = bars.slice(Math.max(0, idx - 251), idx + 1);
    const high52w = slice52w.reduce((m, b) => Math.max(m, b.high), cmp);

    out[dateKey] = {
      cmp: Number(cmp.toFixed(2)),
      change1dPct: prev1 > 0 ? Number((((cmp - prev1) / prev1) * 100).toFixed(2)) : 0,
      change1mPct: prev1m > 0 ? Number((((cmp - prev1m) / prev1m) * 100).toFixed(2)) : 0,
      change3mPct: prev3m > 0 ? Number((((cmp - prev3m) / prev3m) * 100).toFixed(2)) : 0,
      above200Dma: cmp >= sma200,
      above50Dma: cmp >= sma50,
      pctFrom52wHigh: high52w > 0 ? Number((((high52w - cmp) / high52w) * 100).toFixed(2)) : 0,
    };
  }
  return out;
}

export async function fetchWatchlist5dBackfill(
  tickers: string[],
  days = 5
): Promise<{
  dates: string[];
  byTicker: Record<string, Record<string, BackfillDatePoint>>;
}> {
  hydrateDiskCache();
  const cleanDays = Math.max(2, Math.min(7, Math.floor(days)));
  const dates = await getLastCompletedTradingDates(cleanDays);
  const datesKey = dates.join(',');
  const cleanTickers = Array.from(
    new Set(tickers.map((t) => t.trim().toUpperCase()).filter(Boolean))
  ).slice(0, 260);

  const byTicker: Record<string, Record<string, BackfillDatePoint>> = {};
  const toFetch: string[] = [];
  const now = Date.now();

  for (const sym of cleanTickers) {
    const cached = backfillCache.get(sym);
    if (cached && cached.datesKey === datesKey && now - cached.fetchedAt < CACHE_TTL_MS) {
      byTicker[sym] = cached.points;
    } else {
      toFetch.push(sym);
    }
  }

  let dirty = false;
  let cursor = 0;

  async function worker() {
    while (cursor < toFetch.length) {
      const sym = toFetch[cursor++];
      try {
        const yahooSym = sym.endsWith('.NS') || sym.startsWith('^') ? sym : `${sym}.NS`;
        const bars = await fetchYahooDailyBars(yahooSym);
        const points = computePointsForTicker(bars, dates);
        byTicker[sym] = points;
        backfillCache.set(sym, { fetchedAt: Date.now(), datesKey, points });
        dirty = true;
      } catch {
        // non-fatal per ticker
      }
    }
  }

  if (toFetch.length > 0 && dates.length > 0) {
    const workers = Array.from({ length: Math.min(MAX_CONCURRENCY, toFetch.length) }, () => worker());
    await Promise.all(workers);
    if (dirty) flushDiskCache();
  }

  return { dates, byTicker };
}
