import fs from 'node:fs';
import path from 'node:path';
import type {
  FiiDiiSession,
  InstitutionalDeal,
  StockRecord,
} from '../../src/types/market.ts';

const CACHE_DIR = path.resolve(process.cwd(), '.cache');
const FIIDII_CACHE_FILE = path.join(CACHE_DIR, 'live-fiidii-deals.json');
const BUNDLED_FIIDII_FILE = path.resolve(process.cwd(), 'server', 'data', 'live-fiidii-deals.json');
const FIIDII_TTL_MS = 15 * 60 * 1000; // 15 minutes

const ET_FIIDII_URL = 'https://economictimes.indiatimes.com/markets/fii-dii-activity';
const ET_CASH_PROV_URL = 'https://economictimes.indiatimes.com/markets/fii-dii-activity/cash-provisional';
const GOODRETURNS_BULK_URL = 'https://www.goodreturns.in/bulk-deals.html';

const BROWSER_HEADERS: Record<string, string> = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'Accept-Language': 'en-US,en;q=0.9',
};

const MONTH_MAP: Record<string, number> = {
  jan: 0,
  feb: 1,
  mar: 2,
  apr: 3,
  may: 4,
  jun: 5,
  jul: 6,
  aug: 7,
  sep: 8,
  oct: 9,
  nov: 10,
  dec: 11,
};

export interface LiveFiiDiiPayload {
  flows: FiiDiiSession[];
  deals: InstitutionalDeal[];
  fetchedAtIso: string;
  sourceLabel: string;
  httpCalls: number;
  cacheHit: boolean;
}

interface DiskCacheEntry {
  fetchedAt: number;
  fetchedAtIso: string;
  sourceLabel: string;
  flows: FiiDiiSession[];
  deals: InstitutionalDeal[];
}

let memoryCache: DiskCacheEntry | null = null;
let inFlightPromise: Promise<LiveFiiDiiPayload> | null = null;

function ensureCacheDir() {
  if (!fs.existsSync(CACHE_DIR)) {
    fs.mkdirSync(CACHE_DIR, { recursive: true });
  }
}

function round2(val: number): number {
  return Math.round(val * 100) / 100;
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function parseIndianNumber(raw: string | undefined): number | null {
  if (!raw) return null;
  const cleaned = raw.replace(/[,₹%\s()]/g, '').trim();
  if (!cleaned || cleaned === '-' || cleaned === '--' || cleaned === 'NA') return null;
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : null;
}

function extractHtmlTables(html: string): string[][][] {
  const tables = html.match(/<table[\s\S]*?<\/table>/gi) || [];
  return tables.map((tbl) => {
    const trs = tbl.match(/<tr[\s\S]*?<\/tr>/gi) || [];
    return trs.map((tr) => {
      const cells = tr.match(/<t[dh][^>]*>[\s\S]*?<\/t[dh]>/gi) || [];
      return cells
        .map((c) => decodeHtmlEntities(c.replace(/<[^>]+>/g, ' ')))
        .filter((text) => text.length > 0);
    });
  });
}

/**
 * Converts a session label like "01 Dec" or "30 Nov" into an ISO YYYY-MM-DD date
 * relative to a reference anchor date (handling Dec -> Jan year boundaries accurately).
 */
function parseSessionLabelToIso(label: string, refDate: Date): string | null {
  const m = label.trim().match(/^(\d{1,2})\s+([A-Za-z]{3})(?:\s+(\d{4}))?$/);
  if (!m) return null;
  const day = Number(m[1]);
  const monthIdx = MONTH_MAP[m[2].toLowerCase()];
  if (!Number.isFinite(day) || monthIdx === undefined) return null;

  let year = m[3] ? Number(m[3]) : refDate.getUTCFullYear();
  if (!m[3]) {
    // If parsed month is more than 1 month ahead of refDate's month, it belongs to the prior year
    const refMonth = refDate.getUTCMonth();
    if (monthIdx > refMonth + 1) {
      year -= 1;
    }
  }
  const mm = String(monthIdx + 1).padStart(2, '0');
  const dd = String(day).padStart(2, '0');
  return `${year}-${mm}-${dd}`;
}

interface CashProvRecord {
  fiiGrossBuyCr: number;
  fiiGrossSellCr: number;
  fiiNetCr: number;
  diiGrossBuyCr: number;
  diiGrossSellCr: number;
  diiNetCr: number;
}

function parseEtCashProvisionalHtml(html: string): Map<string, CashProvRecord> {
  const byLabel = new Map<string, CashProvRecord>();
  const tables = extractHtmlTables(html);

  for (const rows of tables) {
    for (const cells of rows) {
      if (cells.length < 7) continue;
      const label = cells[0].trim();
      if (!/^\d{1,2}\s+[A-Za-z]{3}/.test(label)) continue;
      const fiiGrossBuyCr = parseIndianNumber(cells[1]);
      const fiiGrossSellRaw = parseIndianNumber(cells[2]);
      const fiiNetCr = parseIndianNumber(cells[3]);
      const diiGrossBuyCr = parseIndianNumber(cells[4]);
      const diiGrossSellRaw = parseIndianNumber(cells[5]);
      const diiNetCr = parseIndianNumber(cells[6]);
      if (fiiNetCr === null || diiNetCr === null) continue;

      byLabel.set(label.toLowerCase(), {
        fiiGrossBuyCr: round2(Math.abs(fiiGrossBuyCr ?? 0)),
        fiiGrossSellCr: round2(Math.abs(fiiGrossSellRaw ?? 0)),
        fiiNetCr: round2(fiiNetCr),
        diiGrossBuyCr: round2(Math.abs(diiGrossBuyCr ?? 0)),
        diiGrossSellCr: round2(Math.abs(diiGrossSellRaw ?? 0)),
        diiNetCr: round2(diiNetCr),
      });
    }
  }
  return byLabel;
}

function parseEtMainFiiDiiHtml(
  html: string,
  provByLabel: Map<string, CashProvRecord>
): FiiDiiSession[] {
  const tables = extractHtmlTables(html);
  // ET renders a split-pane table: one table with [Date, Nifty Closing, (chg%)]
  // and the immediately following table with [FII Cash, DII Cash, FII Idx Fut, FII Idx Opt, FII Stk Fut, FII Stk Opt].
  let dateTable: string[][] | null = null;
  let flowTable: string[][] | null = null;

  for (let i = 0; i < tables.length - 1; i++) {
    const tA = tables[i];
    const tB = tables[i + 1];
    const headA = (tA[0] || []).join(' ').toLowerCase();
    const headB = (tB[0] || []).join(' ').toLowerCase();
    if (
      headA.includes('date') &&
      headA.includes('nifty') &&
      headB.includes('fii cash') &&
      headB.includes('dii cash')
    ) {
      dateTable = tA;
      flowTable = tB;
      break;
    }
  }

  if (!dateTable || !flowTable) return [];

  const refDate = new Date();
  const rowCount = Math.min(dateTable.length, flowTable.length);
  const sessions: FiiDiiSession[] = [];
  const seenDates = new Set<string>();

  for (let i = 1; i < rowCount; i++) {
    const left = dateTable[i];
    const right = flowTable[i];
    if (!left || !right || left.length < 2 || right.length < 2) continue;

    const rawLabel = left[0].trim();
    const isoDate = parseSessionLabelToIso(rawLabel, refDate);
    if (!isoDate || seenDates.has(isoDate)) continue;

    const niftyClose = parseIndianNumber(left[1]) ?? 0;
    const niftyChangePct = parseIndianNumber(left[2]) ?? undefined;
    const fiiNetCr = parseIndianNumber(right[0]);
    const diiNetCr = parseIndianNumber(right[1]);
    if (fiiNetCr === null || diiNetCr === null) continue;

    const fiiIndexFutCr = parseIndianNumber(right[2]) ?? undefined;
    const fiiIndexOptCr = parseIndianNumber(right[3]) ?? undefined;
    const fiiStockFutCr = parseIndianNumber(right[4]) ?? undefined;
    const fiiStockOptCr = parseIndianNumber(right[5]) ?? undefined;
    const prov = provByLabel.get(rawLabel.toLowerCase());

    seenDates.add(isoDate);
    sessions.push({
      date: isoDate,
      label: rawLabel,
      fiiNetCr: round2(fiiNetCr),
      diiNetCr: round2(diiNetCr),
      totalNetCr: round2(fiiNetCr + diiNetCr),
      niftyClose: round2(niftyClose),
      ...(niftyChangePct !== undefined ? { niftyChangePct: round2(niftyChangePct) } : {}),
      ...(prov
        ? {
            fiiGrossBuyCr: prov.fiiGrossBuyCr,
            fiiGrossSellCr: prov.fiiGrossSellCr,
            diiGrossBuyCr: prov.diiGrossBuyCr,
            diiGrossSellCr: prov.diiGrossSellCr,
          }
        : {}),
      ...(fiiIndexFutCr !== undefined ? { fiiIndexFutCr: round2(fiiIndexFutCr) } : {}),
      ...(fiiIndexOptCr !== undefined ? { fiiIndexOptCr: round2(fiiIndexOptCr) } : {}),
      ...(fiiStockFutCr !== undefined ? { fiiStockFutCr: round2(fiiStockFutCr) } : {}),
      ...(fiiStockOptCr !== undefined ? { fiiStockOptCr: round2(fiiStockOptCr) } : {}),
      source: 'NSE/BSE Provisional via Economic Times Markets',
    });
  }

  // Sort strictly chronological (oldest -> newest) so flows[flows.length - 1] is always latest session
  sessions.sort((a, b) => a.date.localeCompare(b.date));
  return sessions;
}

function normalizeCompanyKey(name: string): string {
  return name
    .toLowerCase()
    .replace(/\b(limited|ltd|india|ind|industries|enterprises|corp|corporation|co|the|inc)\b/g, ' ')
    .replace(/[^a-z0-9]/g, '')
    .trim();
}

function deriveFallbackTicker(companyName: string): string {
  const cleaned = companyName
    .replace(/\b(Limited|Ltd\.?|India|Private|Pvt\.?)\b/gi, '')
    .replace(/[^A-Za-z0-9\s]/g, ' ')
    .trim()
    .toUpperCase();
  const words = cleaned.split(/\s+/).filter(Boolean);
  if (words.length === 0) return 'NSE';
  if (words.length === 1) return words[0].slice(0, 12);
  const joined = words.slice(0, 2).join('');
  return joined.length <= 12 ? joined : `${words[0].slice(0, 8)}${words[1].slice(0, 4)}`;
}

function parseGoodreturnsBulkDealsHtml(
  html: string,
  universeStocks: Pick<StockRecord, 'ticker' | 'name' | 'marketCapCr'>[] = []
): InstitutionalDeal[] {
  const tables = extractHtmlTables(html);
  if (tables.length === 0) return [];

  // Build fast lookup by normalized company name -> StockRecord
  const byNormName = new Map<string, Pick<StockRecord, 'ticker' | 'name' | 'marketCapCr'>>();
  const byTicker = new Map<string, Pick<StockRecord, 'ticker' | 'name' | 'marketCapCr'>>();
  for (const st of universeStocks) {
    byTicker.set(st.ticker.toUpperCase(), st);
    const key = normalizeCompanyKey(st.name);
    if (key.length >= 3) byNormName.set(key, st);
  }

  const parsedDeals: InstitutionalDeal[] = [];
  const seenKeys = new Set<string>();

  tables.forEach((rows, tableIdx) => {
    // Goodreturns renders Table 0 = BSE Bulk Deals, Table 1 = NSE Bulk Deals
    const exchange: 'NSE' | 'BSE' = tableIdx === 1 ? 'NSE' : 'BSE';
    for (let r = 1; r < rows.length; r++) {
      const cells = rows[r];
      if (cells.length < 6) continue;
      const companyName = cells[0].trim();
      const dateStr = cells[1].trim();
      const sideRaw = cells[2].trim().toUpperCase();
      const entity = cells[3].trim();
      const qty = parseIndianNumber(cells[4]);
      const avgPrice = parseIndianNumber(cells[5]);

      if (!companyName || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) continue;
      if (!qty || qty <= 0 || !avgPrice || avgPrice <= 0) continue;

      const side: 'BUY' | 'SELL' = sideRaw.startsWith('S') ? 'SELL' : 'BUY';
      const dealSizeCr = round2((qty * avgPrice) / 1e7);
      if (dealSizeCr < 0.05) continue;

      const normKey = normalizeCompanyKey(companyName);
      let matched = byNormName.get(normKey);
      if (!matched && normKey.length >= 5) {
        for (const [k, st] of byNormName.entries()) {
          if (k.startsWith(normKey) || normKey.startsWith(k)) {
            matched = st;
            break;
          }
        }
      }
      if (!matched) {
        const directSym = companyName.split(/\s+/)[0]?.toUpperCase() ?? '';
        matched = byTicker.get(directSym);
      }

      const ticker = matched?.ticker ?? deriveFallbackTicker(companyName);
      const pctEquity =
        matched && matched.marketCapCr > 0
          ? round2(Math.min(25, (dealSizeCr / matched.marketCapCr) * 100))
          : 0;

      const dedupeKey = `${exchange}_${dateStr}_${ticker}_${side}_${entity.toUpperCase()}_${Math.round(qty)}`;
      if (seenKeys.has(dedupeKey)) continue;
      seenKeys.add(dedupeKey);

      parsedDeals.push({
        id: `deal_${exchange.toLowerCase()}_${dateStr}_${r}_${ticker.toLowerCase()}`,
        date: dateStr,
        ticker,
        companyName,
        dealType: 'BULK',
        side,
        entity,
        dealSizeCr,
        avgPrice: round2(avgPrice),
        pctEquity,
        quantity: Math.round(qty),
        exchange,
      });
    }
  });

  // Sort by date descending, then NSE priority for ties, then deal size descending
  parsedDeals.sort((a, b) => {
    const cmpDate = b.date.localeCompare(a.date);
    if (cmpDate !== 0) return cmpDate;
    return b.dealSizeCr - a.dealSizeCr;
  });

  // Cap at 80 records so Firestore <= 100 list rule is strictly honored
  return parsedDeals.slice(0, 80);
}

function readDiskCache(): DiskCacheEntry | null {
  for (const filePath of [FIIDII_CACHE_FILE, BUNDLED_FIIDII_FILE]) {
    try {
      if (!fs.existsSync(filePath)) continue;
      const raw = JSON.parse(fs.readFileSync(filePath, 'utf8')) as DiskCacheEntry;
      if (raw && Array.isArray(raw.flows) && raw.flows.length > 0) {
        return raw;
      }
    } catch {
      // ignore corrupt cache
    }
  }
  return null;
}

function writeDiskCache(entry: DiskCacheEntry) {
  try {
    ensureCacheDir();
    fs.writeFileSync(FIIDII_CACHE_FILE, JSON.stringify(entry), 'utf8');
  } catch {
    // non-fatal
  }
}

export async function fetchLiveFiiDiiAndDeals(
  universeStocks: Pick<StockRecord, 'ticker' | 'name' | 'marketCapCr'>[] = [],
  forceRefresh = false
): Promise<LiveFiiDiiPayload> {
  const now = Date.now();

  if (!forceRefresh && memoryCache && now - memoryCache.fetchedAt < FIIDII_TTL_MS) {
    return {
      flows: memoryCache.flows,
      deals: memoryCache.deals,
      fetchedAtIso: memoryCache.fetchedAtIso,
      sourceLabel: memoryCache.sourceLabel,
      httpCalls: 0,
      cacheHit: true,
    };
  }

  if (!forceRefresh) {
    const disk = readDiskCache();
    if (disk && now - disk.fetchedAt < FIIDII_TTL_MS && disk.flows.length > 0) {
      memoryCache = disk;
      return {
        flows: disk.flows,
        deals: disk.deals,
        fetchedAtIso: disk.fetchedAtIso,
        sourceLabel: disk.sourceLabel,
        httpCalls: 0,
        cacheHit: true,
      };
    }
  }

  if (inFlightPromise && !forceRefresh) {
    return inFlightPromise;
  }

  inFlightPromise = (async (): Promise<LiveFiiDiiPayload> => {
    let httpCalls = 0;

    const safeFetchHtml = async (url: string): Promise<string | null> => {
      httpCalls += 1;
      try {
        const res = await fetch(url, {
          headers: BROWSER_HEADERS,
          signal: AbortSignal.timeout(10000),
        });
        if (!res.ok) return null;
        return await res.text();
      } catch {
        return null;
      }
    };

    const [etMainHtml, etProvHtml, grBulkHtml] = await Promise.all([
      safeFetchHtml(ET_FIIDII_URL),
      safeFetchHtml(ET_CASH_PROV_URL),
      safeFetchHtml(GOODRETURNS_BULK_URL),
    ]);

    const provMap = etProvHtml ? parseEtCashProvisionalHtml(etProvHtml) : new Map<string, CashProvRecord>();
    let flows = etMainHtml ? parseEtMainFiiDiiHtml(etMainHtml, provMap) : [];

    // Fallback: if main ET FII/DII page failed but cash-provisional succeeded, build sessions from cash-provisional
    if (flows.length === 0 && provMap.size > 0) {
      const refDate = new Date();
      for (const [labelKey, prov] of provMap.entries()) {
        const label = labelKey
          .split(' ')
          .map((w) => (w.length > 0 ? w[0].toUpperCase() + w.slice(1) : w))
          .join(' ');
        const isoDate = parseSessionLabelToIso(label, refDate);
        if (!isoDate) continue;
        flows.push({
          date: isoDate,
          label,
          fiiNetCr: prov.fiiNetCr,
          diiNetCr: prov.diiNetCr,
          totalNetCr: round2(prov.fiiNetCr + prov.diiNetCr),
          niftyClose: 0,
          fiiGrossBuyCr: prov.fiiGrossBuyCr,
          fiiGrossSellCr: prov.fiiGrossSellCr,
          diiGrossBuyCr: prov.diiGrossBuyCr,
          diiGrossSellCr: prov.diiGrossSellCr,
          source: 'NSE/BSE Provisional via Economic Times Markets',
        });
      }
      flows.sort((a, b) => a.date.localeCompare(b.date));
    }

    let deals = grBulkHtml ? parseGoodreturnsBulkDealsHtml(grBulkHtml, universeStocks) : [];

    // Fall back to stale disk cache if a transient network glitch returns empty
    const staleDisk = readDiskCache();
    if (flows.length === 0 && staleDisk?.flows?.length) {
      flows = staleDisk.flows;
    }
    if (deals.length === 0 && staleDisk?.deals?.length) {
      deals = staleDisk.deals;
    }

    const fetchedAtIso = new Date().toISOString();
    const sourceLabel = 'NSE/BSE Cash Provisional & F&O (Economic Times) · NSE/BSE Bulk Deals';

    if (flows.length > 0 || deals.length > 0) {
      const entry: DiskCacheEntry = {
        fetchedAt: Date.now(),
        fetchedAtIso,
        sourceLabel,
        flows,
        deals,
      };
      memoryCache = entry;
      writeDiskCache(entry);
    }

    return {
      flows,
      deals,
      fetchedAtIso,
      sourceLabel,
      httpCalls,
      cacheHit: false,
    };
  })().finally(() => {
    inFlightPromise = null;
  });

  return inFlightPromise;
}
