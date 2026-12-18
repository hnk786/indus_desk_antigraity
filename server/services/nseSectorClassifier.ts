import fs from 'node:fs';
import path from 'node:path';

/**
 * Maps broader NSE equities (outside Nifty 500) to the 22 canonical NSE / Screener.in sectors
 * using:
 *   1. Official Screener 4-tier taxonomy (`.cache/screener-taxonomy.json`)
 *   2. Authentic Yahoo Finance `assetProfile` (`sector` + `industry`) cached in `.cache/nse-all-sector-profiles.json`
 *   3. Minimal fallback keyword rules only when Yahoo has no profile for an illiquid ticker
 */

const CACHE_DIR = path.resolve(process.cwd(), '.cache');
export const NSE_PROFILES_CACHE_FILE = path.join(CACHE_DIR, 'nse-all-sector-profiles.json');
const PROFILE_TTL_MS = 14 * 24 * 60 * 60 * 1000; // 14 days

export interface CachedYahooProfile {
  sector: string;
  industry: string;
  nseSector: string;
  nseMacroSector: string;
  fetchedAt: number;
}

interface ProfileDiskCache {
  version: number;
  updatedAt: number;
  entries: Record<string, CachedYahooProfile>;
}

const SECTOR_RULES: Array<{ sector: string; macroSector: string; patterns: RegExp[] }> = [
  {
    sector: 'Information Technology',
    macroSector: 'Information Technology',
    patterns: [/\b(INFOTECH|SOFTWARE|TECH|SYSTEMS|DIGITAL|CLOUD|ANALYTICS)\b/i],
  },
  {
    sector: 'Financial Services',
    macroSector: 'Financial Services',
    patterns: [/\b(BANK|FINANC|FINSERV|CAPITAL|SECURIT|CREDIT|INSUR|AMC|MUTUAL|NBFC|INVEST)\b/i],
  },
  {
    sector: 'Healthcare',
    macroSector: 'Healthcare',
    patterns: [/\b(PHARMA|BIOSCIENCE|BIOTECH|HEALTH|HOSPITAL|MEDICAL|DIAGNOSTIC|DRUG)\b/i],
  },
  {
    sector: 'Chemicals',
    macroSector: 'Commodities',
    patterns: [/\b(CHEM|AGROCHEM|FERTIL|PESTICIDE|DYE|PIGMENT|POLYMER)\b/i],
  },
  {
    sector: 'Automobile and Auto Components',
    macroSector: 'Consumer Discretionary',
    patterns: [/\b(AUTO|MOTOR|TYRE|FORG|AXLE|BRAKE|BEARING|TRACTOR)\b/i],
  },
  {
    sector: 'Metals & Mining',
    macroSector: 'Commodities',
    patterns: [/\b(STEEL|METAL|ALUMIN|COPPER|ZINC|IRON|ALLOY|MINING|COAL|FERRO)\b/i],
  },
  {
    sector: 'Power',
    macroSector: 'Utilities',
    patterns: [/\b(POWER|SOLAR|WIND|HYDRO|RENEWABLE)\b/i],
  },
  {
    sector: 'Construction',
    macroSector: 'Industrials',
    patterns: [/\b(INFRA|CONSTRUCT|BUILD|HIGHWAY|RAIL)\b/i],
  },
  {
    sector: 'Capital Goods',
    macroSector: 'Industrials',
    patterns: [/\b(ELECTR|TURBINE|TRANSFORMER|PUMP|VALVE|MACHINE|EQUIP|DEFEN|AEROSPACE|CABLE)\b/i],
  },
  {
    sector: 'Construction Materials',
    macroSector: 'Commodities',
    patterns: [/\b(CEMENT|CERAMIC|TILE|GLASS|REFRACTORY)\b/i],
  },
  {
    sector: 'Realty',
    macroSector: 'Consumer Discretionary',
    patterns: [/\b(REALTY|REAL\s*ESTATE|DEVELOPER|PROPERTIES|TOWNSHIP)\b/i],
  },
  {
    sector: 'Textiles',
    macroSector: 'Consumer Discretionary',
    patterns: [/\b(TEXTILE|SPINNING|WEAV|FABRIC|APPAREL|GARMENT|COTTON|YARN)\b/i],
  },
  {
    sector: 'Fast Moving Consumer Goods',
    macroSector: 'Fast Moving Consumer Goods',
    patterns: [/\b(FOODS|AGRO|SUGAR|TEA|COFFEE|DAIRY|MILK|BEVERAGE|BREWER|DISTILL)\b/i],
  },
  {
    sector: 'Consumer Services',
    macroSector: 'Consumer Discretionary',
    patterns: [/\b(HOTEL|RESORT|HOSPITALITY|RESTAURANT|RETAIL|JEWEL|EDUCAT)\b/i],
  },
  {
    sector: 'Services',
    macroSector: 'Services',
    patterns: [/\b(LOGISTIC|CARGO|SHIPPING|PORT|AIRLINE|AVIATION|COURIER)\b/i],
  },
];

export function mapYahooProfileToNseSector(
  yahooSectorRaw: string,
  yahooIndustryRaw: string
): { sector: string; macroSector: string } {
  const ys = (yahooSectorRaw || '').trim().toLowerCase();
  const yi = (yahooIndustryRaw || '').trim().toLowerCase();

  // 1. Exact industry-level mappings first
  if (/conglomerate/i.test(yi)) {
    return { sector: 'Diversified', macroSector: 'Diversified' };
  }
  if (/auto|vehicle|tire|tyre/i.test(yi)) {
    return { sector: 'Automobile and Auto Components', macroSector: 'Consumer Discretionary' };
  }
  if (/farm & heavy construction machinery|machinery|industrial|electrical equipment|aerospace|defense|tools|metal fabrication/i.test(yi)) {
    return { sector: 'Capital Goods', macroSector: 'Industrials' };
  }
  if (/engineering & construction|infrastructure/i.test(yi)) {
    return { sector: 'Construction', macroSector: 'Industrials' };
  }
  if (/building materials|building products/i.test(yi)) {
    return { sector: 'Construction Materials', macroSector: 'Commodities' };
  }
  if (/chemical|agricultural inputs/i.test(yi)) {
    return { sector: 'Chemicals', macroSector: 'Commodities' };
  }
  if (/steel|aluminum|copper|metal|mining|gold|silver|other industrial metals/i.test(yi)) {
    return { sector: 'Metals & Mining', macroSector: 'Commodities' };
  }
  if (/coal|oil|gas|oil & gas/i.test(yi)) {
    return { sector: 'Oil, Gas & Consumable Fuels', macroSector: 'Energy' };
  }
  if (/paper|lumber|wood|packaging/i.test(yi)) {
    return { sector: 'Forest Materials', macroSector: 'Commodities' };
  }
  if (/apparel manufacturing|textile/i.test(yi)) {
    return { sector: 'Textiles', macroSector: 'Consumer Discretionary' };
  }
  if (/furnishing|appliance|consumer electronics|home improvement/i.test(yi)) {
    return { sector: 'Consumer Durables', macroSector: 'Consumer Discretionary' };
  }
  if (/broadcasting|entertainment|publishing|advertising/i.test(yi)) {
    return { sector: 'Media, Entertainment & Publication', macroSector: 'Consumer Discretionary' };
  }
  if (/telecom|communication equipment/i.test(yi)) {
    return { sector: 'Telecommunication', macroSector: 'Telecommunication' };
  }
  if (/restaurant|lodging|resort|travel|retail|education|leisure|footwear/i.test(yi)) {
    return { sector: 'Consumer Services', macroSector: 'Consumer Discretionary' };
  }
  if (/freight|logistics|shipping|airlines|airports|trucking|staffing|consulting|security|rental/i.test(yi)) {
    return { sector: 'Services', macroSector: 'Services' };
  }
  if (/utilities - regulated water|waste management/i.test(yi)) {
    return { sector: 'Utilities', macroSector: 'Utilities' };
  }
  if (/utilities|solar|renewable|independent power/i.test(yi)) {
    return { sector: 'Power', macroSector: 'Utilities' };
  }
  if (/packaged foods|beverages|household|confectioners|tobacco|farm products|grocery/i.test(yi)) {
    return { sector: 'Fast Moving Consumer Goods', macroSector: 'Fast Moving Consumer Goods' };
  }

  // 2. Sector-level mappings
  if (ys === 'financial services') {
    return { sector: 'Financial Services', macroSector: 'Financial Services' };
  }
  if (ys === 'technology') {
    return { sector: 'Information Technology', macroSector: 'Information Technology' };
  }
  if (ys === 'healthcare') {
    return { sector: 'Healthcare', macroSector: 'Healthcare' };
  }
  if (ys === 'real estate') {
    return { sector: 'Realty', macroSector: 'Consumer Discretionary' };
  }
  if (ys === 'energy') {
    return { sector: 'Oil, Gas & Consumable Fuels', macroSector: 'Energy' };
  }
  if (ys === 'utilities') {
    return { sector: 'Power', macroSector: 'Utilities' };
  }
  if (ys === 'consumer defensive') {
    return { sector: 'Fast Moving Consumer Goods', macroSector: 'Fast Moving Consumer Goods' };
  }
  if (ys === 'communication services') {
    return { sector: 'Media, Entertainment & Publication', macroSector: 'Consumer Discretionary' };
  }
  if (ys === 'industrials') {
    return { sector: 'Capital Goods', macroSector: 'Industrials' };
  }
  if (ys === 'basic materials') {
    return { sector: 'Chemicals', macroSector: 'Commodities' };
  }
  if (ys === 'consumer cyclical') {
    return { sector: 'Consumer Services', macroSector: 'Consumer Discretionary' };
  }

  return { sector: 'Diversified', macroSector: 'Diversified' };
}

export function loadCachedYahooProfiles(): Record<string, CachedYahooProfile> {
  try {
    if (!fs.existsSync(NSE_PROFILES_CACHE_FILE)) return {};
    const parsed = JSON.parse(fs.readFileSync(NSE_PROFILES_CACHE_FILE, 'utf8')) as ProfileDiskCache;
    if (parsed?.version === 1 && parsed.entries) {
      return parsed.entries;
    }
  } catch {
    // ignore
  }
  return {};
}

export function saveCachedYahooProfiles(entries: Record<string, CachedYahooProfile>): void {
  try {
    if (!fs.existsSync(CACHE_DIR)) fs.mkdirSync(CACHE_DIR, { recursive: true });
    const payload: ProfileDiskCache = {
      version: 1,
      updatedAt: Date.now(),
      entries,
    };
    fs.writeFileSync(NSE_PROFILES_CACHE_FILE, JSON.stringify(payload), 'utf8');
  } catch {
    // non-fatal
  }
}

export async function hydrateMissingYahooProfiles(
  tickers: string[],
  maxConcurrent = 16
): Promise<Record<string, CachedYahooProfile>> {
  const entries = loadCachedYahooProfiles();
  const now = Date.now();
  const missing = tickers
    .map((t) => t.trim().toUpperCase())
    .filter((t) => {
      const hit = entries[t];
      return !hit || now - hit.fetchedAt > PROFILE_TTL_MS;
    });

  if (missing.length === 0) return entries;

  let cookie = '';
  let crumb = '';
  try {
    const cRes = await fetch('https://fc.yahoo.com/', { redirect: 'manual' });
    const getSetCookie = (cRes.headers as unknown as { getSetCookie?: () => string[] }).getSetCookie;
    const rawCookies = typeof getSetCookie === 'function' ? getSetCookie.call(cRes.headers) : [];
    cookie = rawCookies.map((x) => x.split(';')[0]).join('; ');
    const crRes = await fetch('https://query1.finance.yahoo.com/v1/test/getcrumb', {
      headers: { Cookie: cookie, 'User-Agent': 'Mozilla/5.0' },
      signal: AbortSignal.timeout(8000),
    });
    if (crRes.ok) crumb = await crRes.text();
  } catch {
    return entries;
  }

  if (!crumb) return entries;

  let cursor = 0;
  const worker = async () => {
    while (cursor < missing.length) {
      const sym = missing[cursor++];
      try {
        const res = await fetch(
          `https://query1.finance.yahoo.com/v10/finance/quoteSummary/${encodeURIComponent(sym)}.NS?modules=assetProfile&crumb=${encodeURIComponent(crumb)}`,
          {
            headers: { Cookie: cookie, 'User-Agent': 'Mozilla/5.0' },
            signal: AbortSignal.timeout(7000),
          }
        );
        if (!res.ok) continue;
        const json = (await res.json()) as {
          quoteSummary?: { result?: Array<{ assetProfile?: { sector?: string; industry?: string } }> };
        };
        const prof = json?.quoteSummary?.result?.[0]?.assetProfile;
        if (prof && (prof.sector || prof.industry)) {
          const mapped = mapYahooProfileToNseSector(prof.sector ?? '', prof.industry ?? '');
          entries[sym] = {
            sector: prof.sector ?? '',
            industry: prof.industry ?? '',
            nseSector: mapped.sector,
            nseMacroSector: mapped.macroSector,
            fetchedAt: Date.now(),
          };
        }
      } catch {
        // skip transient timeout
      }
    }
  };

  await Promise.all(
    Array.from({ length: Math.min(maxConcurrent, missing.length) }, () => worker())
  );
  saveCachedYahooProfiles(entries);
  return entries;
}

export function classifyBroaderNseSector(params: {
  ticker: string;
  name?: string | null;
  nseIndustry?: string | null;
  yahooSector?: unknown;
  yahooIndustry?: unknown;
}): { sector: string; macroSector: string } {
  const ys = typeof params.yahooSector === 'string' ? params.yahooSector : '';
  const yi = typeof params.yahooIndustry === 'string' ? params.yahooIndustry : '';
  if (ys || yi) {
    return mapYahooProfileToNseSector(ys, yi);
  }

  const haystack = [params.nseIndustry ?? '', params.name ?? '', params.ticker].join(' ').trim();
  for (const rule of SECTOR_RULES) {
    for (const rx of rule.patterns) {
      if (rx.test(haystack)) {
        return { sector: rule.sector, macroSector: rule.macroSector };
      }
    }
  }

  return { sector: 'Diversified', macroSector: 'Diversified' };
}
