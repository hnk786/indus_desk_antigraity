import fs from 'node:fs';
import path from 'node:path';
import type {
  HoldingActionTag,
  MfDebtHoldingAggregateRow,
  MfDebtHoldingsPayload,
  MfHolding4MRecord,
  MfManagerFlowItem,
  MfManagerFlowsPayload,
  MfManagerSectorSummary,
  MfMonthlyCashAllocation,
  MfMonthlyHoldingPoint,
  MfNonEquityHoldingRow,
  MutualFundAssetClass,
  MutualFundCategory,
  MutualFundHoldingItem,
  MutualFundScheme,
  NavHistoryPoint,
  SectorName,
  StockMfHolderDetail,
  StockMfOwnership,
  StockMfTrendPoint,
  StockRecord,
} from "../../src/types/market.ts";

const RUPEEVEST_ORIGIN = 'https://www.rupeevest.com';
const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

const CACHE_DIR = path.resolve(process.cwd(), '.cache');
const SCREENER_CACHE_FILE = path.join(CACHE_DIR, 'rupeevest-screener.json');
const BUNDLED_SCREENER_FILE = path.resolve(process.cwd(), 'server', 'data', 'rupeevest-screener.json');
const STOCK_INDEX_CACHE_FILE = path.join(CACHE_DIR, 'rupeevest-stock-index.json');
const HOLDINGS_CACHE_FILE = path.join(CACHE_DIR, 'rupeevest-holdings.json');
const BUNDLED_HOLDINGS_FILE = path.resolve(process.cwd(), 'server', 'data', 'mf-holdings-precomputed.json');
const NAV_CACHE_FILE = path.join(CACHE_DIR, 'rupeevest-navs.json');
const STOCK_MF_CACHE_FILE = path.join(CACHE_DIR, 'rupeevest-stock-mf.json');
const BUNDLED_STOCK_MF_FILE = path.resolve(process.cwd(), 'server', 'data', 'mf-stock-ownership.json');
const MANAGER_FLOWS_CACHE_FILE = path.join(CACHE_DIR, 'rupeevest-manager-flows.json');
const BUNDLED_MANAGER_FLOWS_FILE = path.resolve(process.cwd(), 'server', 'data', 'mf-manager-flows.json');

const SESSION_TTL_MS = 10 * 60 * 1000; // 10 min
const BI_MONTHLY_TTL_MS = 15 * 24 * 60 * 60 * 1000; // 15 days (RupeeVest updates ~1-2x/month)
const SCREENER_TTL_MS = BI_MONTHLY_TTL_MS;
const STOCK_INDEX_TTL_MS = BI_MONTHLY_TTL_MS;
const HOLDINGS_TTL_MS = BI_MONTHLY_TTL_MS;
const NAV_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
const STOCK_MF_TTL_MS = BI_MONTHLY_TTL_MS;

// All 52 RupeeVest classification IDs (Equity, Debt, Hybrid, ETF, Metal, FoF)
const ALL_RUPEEVEST_CLASIDS = [
  1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26,
  27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 38, 41, 42, 44, 45, 48, 49, 50, 51, 52, 53, 54, 55, 56,
  57, 58,
] as const;

interface RupeevestSession {
  csrfToken: string;
  cookie: string;
  fetchedAt: number;
}

export interface RupeevestStockIndexEntry {
  fincode: number;
  compname: string;
  shortName: string;
  ticker: string | null;
  bseCode: string | null;
}

export interface RupeevestPortfolioHydration {
  schemeCode: string;
  aumCr: number | null;
  disclosureMonths: [string, string, string, string];
  holdings4m: MfHolding4MRecord[];
  topHoldings: MutualFundHoldingItem[];
  monthlyAllocations: [
    MfMonthlyCashAllocation,
    MfMonthlyCashAllocation,
    MfMonthlyCashAllocation,
    MfMonthlyCashAllocation,
  ];
  debtHoldings4m?: MfNonEquityHoldingRow[];
  miscHoldings4m?: MfNonEquityHoldingRow[];
  cashHoldings4m?: MfNonEquityHoldingRow[];
  monthwiseAumCr?: [number | null, number | null, number | null, number | null];
  fetchedAt: number;
}

interface RupeevestNavCacheEntry {
  navHistory: NavHistoryPoint[];
  change1dPct: number;
  latestNav: number;
  fetchedAt: number;
}

interface RupeevestStockMfCacheEntry {
  ownership: StockMfOwnership;
  fetchedAt: number;
}

interface RupeevestStockIndex {
  byFincode: Map<number, RupeevestStockIndexEntry>;
  byTicker: Map<string, RupeevestStockIndexEntry>;
  byNormalizedName: Map<string, RupeevestStockIndexEntry>;
  fetchedAt: number;
}

let screenerSession: RupeevestSession | null = null;
let memoryScreenerSchemes: MutualFundScheme[] | null = null;
let memoryScreenerFetchedAt = 0;
let inFlightScreener: Promise<{ schemes: MutualFundScheme[]; httpCalls: number }> | null = null;

let memoryStockIndex: RupeevestStockIndex | null = null;
let inFlightStockIndex: Promise<RupeevestStockIndex> | null = null;

let holdingsCacheMap: Record<string, RupeevestPortfolioHydration> | null = null;
let navCacheMap: Record<string, RupeevestNavCacheEntry> | null = null;
let stockMfCacheMap: Record<string, RupeevestStockMfCacheEntry> | null = null;

const inFlightHoldings = new Map<string, Promise<RupeevestPortfolioHydration | null>>();
const inFlightNavs = new Map<string, Promise<RupeevestNavCacheEntry | null>>();
const inFlightStockMf = new Map<string, Promise<StockMfOwnership | null>>();

function ensureCacheDir() {
  if (!fs.existsSync(CACHE_DIR)) {
    fs.mkdirSync(CACHE_DIR, { recursive: true });
  }
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function finiteNum(val: unknown, fallback = 0): number {
  const n = typeof val === 'number' ? val : Number(val);
  return Number.isFinite(n) ? n : fallback;
}

function finiteOrNull(val: unknown): number | null {
  if (val === null || val === undefined || val === '' || val === '-') return null;
  const n = typeof val === 'number' ? val : Number(val);
  return Number.isFinite(n) ? n : null;
}

/** Strictly validates a RupeeVest numeric schemeCode to prevent injection / SSRF */
export function validateRupeevestSchemeCode(raw: string): string | null {
  const cleaned = String(raw ?? '').trim();
  return /^\d{1,8}$/.test(cleaned) ? cleaned : null;
}

/** Strictly validates an NSE ticker symbol */
export function validateNseTicker(raw: string): string | null {
  const cleaned = String(raw ?? '').trim().toUpperCase();
  return /^[A-Z0-9&-]{1,24}$/.test(cleaned) ? cleaned : null;
}

function normalizeCompanyKey(name: string): string {
  return name
    .toLowerCase()
    .replace(/\b(limited|ltd|india|industries|corp|corporation|company|co|inc|plc)\b/g, '')
    .replace(/[^a-z0-9]/g, '');
}

function extractCookies(res: Response): string {
  const rawList =
    typeof res.headers.getSetCookie === 'function'
      ? res.headers.getSetCookie()
      : [res.headers.get('set-cookie') ?? ''];
  return rawList
    .map((c) => c.split(';')[0]?.trim())
    .filter(Boolean)
    .join('; ');
}

function extractCsrfToken(html: string): string {
  const m = html.match(/name="csrf-token"\s+content="([^"]+)"/i);
  return m?.[1] ?? '';
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit = {},
  timeoutMs = 15000
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function getScreenerSession(forceNew = false): Promise<RupeevestSession> {
  if (!forceNew && screenerSession && Date.now() - screenerSession.fetchedAt < SESSION_TTL_MS) {
    return screenerSession;
  }
  const res = await fetchWithTimeout(
    `${RUPEEVEST_ORIGIN}/Mutual-Funds-India/Screener`,
    {
      headers: {
        'User-Agent': USER_AGENT,
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      },
    },
    15000
  );
  if (!res.ok) {
    throw new Error(`RupeeVest screener handshake returned HTTP ${res.status}`);
  }
  const html = await res.text();
  const csrfToken = extractCsrfToken(html);
  const cookie = extractCookies(res);
  screenerSession = { csrfToken, cookie, fetchedAt: Date.now() };
  return screenerSession;
}

function buildAjaxHeaders(session: RupeevestSession, refererPath: string, isPostForm = false): Record<string, string> {
  const headers: Record<string, string> = {
    'User-Agent': USER_AGENT,
    Accept: 'application/json, text/javascript, */*; q=0.01',
    'X-Requested-With': 'XMLHttpRequest',
    'X-CSRF-Token': session.csrfToken,
    'X-Robots-Tag': 'noindex',
    Cookie: session.cookie,
    Origin: RUPEEVEST_ORIGIN,
    Referer: `${RUPEEVEST_ORIGIN}${refererPath}`,
  };
  if (isPostForm) {
    headers['Content-Type'] = 'application/x-www-form-urlencoded; charset=UTF-8';
  }
  return headers;
}

/** Maps RupeeVest classification string (e.g. "Equity : Flexi Cap") into assetClass & category */
export function mapRupeevestClassification(rawClass: string): {
  assetClass: MutualFundAssetClass;
  category: MutualFundCategory;
} {
  const c = (rawClass ?? '').trim();
  const lower = c.toLowerCase();

  // ETFs & Index Funds
  if (lower.includes('etf') || lower.includes('index fund')) {
    return { assetClass: 'ETF', category: 'Index/ETF' };
  }
  // FoFs & Metal/Commodity
  if (lower.startsWith('fof') || lower.startsWith('metal') || lower.includes('gold') || lower.includes('silver')) {
    return { assetClass: lower.includes('etf') ? 'ETF' : 'Hybrid', category: 'FoF / Commodity' };
  }
  // Hybrid & SEBI SIF (Specialized Investment Funds — Long-Short)
  if (lower.includes('long - short') || lower.includes('long-short') || lower.includes('long/short')) {
    return { assetClass: 'Hybrid', category: 'Long - Short (SIF)' };
  }
  if (lower.startsWith('hybrid')) {
    return { assetClass: 'Hybrid', category: 'Hybrid' };
  }
  // Debt
  if (lower.startsWith('debt')) {
    if (lower.includes('liquid') || lower.includes('overnight') || lower.includes('money market')) {
      return { assetClass: 'Debt', category: 'Liquid' };
    }
    if (lower.includes('gilt')) {
      return { assetClass: 'Debt', category: 'Gilt' };
    }
    if (lower.includes('corporate') || lower.includes('banking & psu') || lower.includes('credit risk')) {
      return { assetClass: 'Debt', category: 'Corporate Bond' };
    }
    return { assetClass: 'Debt', category: 'Debt - Duration' };
  }

  // Equity sub-categories
  if (lower.includes('large & mid')) return { assetClass: 'Equity', category: 'Large & Mid Cap' };
  if (lower.includes('large cap')) return { assetClass: 'Equity', category: 'Large Cap' };
  if (lower.includes('flexi cap')) return { assetClass: 'Equity', category: 'Flexi Cap' };
  if (lower.includes('multi cap')) return { assetClass: 'Equity', category: 'Multi Cap' };
  if (lower.includes('mid cap')) return { assetClass: 'Equity', category: 'Mid Cap' };
  if (lower.includes('small cap')) return { assetClass: 'Equity', category: 'Small Cap' };
  if (lower.includes('focused')) return { assetClass: 'Equity', category: 'Focused' };
  if (lower.includes('value') || lower.includes('contra')) return { assetClass: 'Equity', category: 'Value / Contra' };
  if (lower.includes('elss') || lower.includes('tax saving')) return { assetClass: 'Equity', category: 'ELSS' };
  if (lower.includes('sectoral') || lower.includes('thematic') || lower.includes('international')) {
    return { assetClass: 'Equity', category: 'Sectoral / Thematic' };
  }

  return { assetClass: 'Equity', category: 'Flexi Cap' };
}

function mapRupeevestSectorToDeskSector(rawSector: string): SectorName {
  const s = (rawSector ?? '').toLowerCase();
  if (s.includes('financ') || s.includes('bank') || s.includes('insur') || s.includes('bfsi')) return 'BFSI';
  if (s.includes('tech') || s.includes('software') || s.includes('it') || s.includes('telecom')) return 'IT';
  if (s.includes('health') || s.includes('pharma')) return 'Pharma';
  if (s.includes('auto')) return 'Auto';
  if (s.includes('metal') || s.includes('mining') || s.includes('material') || s.includes('energy') || s.includes('oil') || s.includes('power') || s.includes('infra') || s.includes('capital') || s.includes('industrial')) {
    return 'Metals';
  }
  return 'FMCG';
}

interface RawRupeevestScreenerRow {
  schemecode?: number | string;
  s_name?: string;
  s_name1?: string;
  fund_house?: string;
  fund_house1?: string;
  classification?: string;
  navrs?: number | string | null;
  aumtotal?: number | string | null;
  expenceratio?: number | string | null;
  turnover_ratio?: number | string | null;
  inception_date?: string | null;
  returns_1month?: number | string | null;
  returns_3month?: number | string | null;
  returns_6month?: number | string | null;
  returns_1year?: number | string | null;
  returns_2year?: number | string | null;
  returns_3year?: number | string | null;
  returns_5year?: number | string | null;
  returns_10year?: number | string | null;
  ytd_returns?: number | string | null;
  ppmcap?: number | string | null;
  avg_maturity?: number | string | null;
  type_code?: number | string | null;
  consistency_of_return?: number | string | null;
  risk?: number | string | null;
  cost_factor?: number | string | null;
  pe_ratio?: number | string | null;
  pb_ratio?: number | string | null;
  lcap?: number | string | null;
  mcap?: number | string | null;
  scap?: number | string | null;
  ytm?: number | string | null;
  mod_duration?: number | string | null;
  alphax_returns?: number | string | null;
  betax_returns?: number | string | null;
  sharpex_returns?: number | string | null;
  sotinox_returns?: number | string | null;
  assdx_returns?: number | string | null;
  rupeevest_rating?: string | number | null;
  fund_manager?: string | null;
  index_name?: string | null;
  exitload_remarks?: string | null;
  no_of_stocks?: number | string | null;
  highest_sector?: string | null;
  minimum_investment?: number | string | null;
  last_52_week_max_nav?: number | string | null;
  last_52_week_min_nav?: number | string | null;
}

function parseOfficialStarRating(raw: string | number | null | undefined): 1 | 2 | 3 | 4 | 5 | null {
  const n = Number(raw);
  if (n === 1 || n === 2 || n === 3 || n === 4 || n === 5) return n;
  return null;
}

function starToBasePercentile(star: 1 | 2 | 3 | 4 | 5): number {
  switch (star) {
    case 5:
      return 94;
    case 4:
      return 78;
    case 3:
      return 52;
    case 2:
      return 24;
    case 1:
      return 8;
  }
}

function transformScreenerRow(row: RawRupeevestScreenerRow): MutualFundScheme | null {
  const code = validateRupeevestSchemeCode(String(row.schemecode ?? ''));
  if (!code) return null;

  const schemeName = String(row.s_name || row.s_name1 || '').trim();
  if (!schemeName) return null;

  const latestNav = finiteNum(row.navrs, 0);
  if (latestNav <= 0) return null;

  const amc = String(row.fund_house || row.fund_house1 || 'AMFI Registered AMC').trim();
  const rawClassification = String(row.classification || 'Equity : Flexi Cap').trim();
  const { assetClass, category } = mapRupeevestClassification(rawClassification);

  const plan: 'Direct Growth' | 'Regular Growth' = /\bdirect\b/i.test(schemeName)
    ? 'Direct Growth'
    : 'Regular Growth';

  const aumCr = round1(Math.max(0, finiteNum(row.aumtotal, 0)));

  let trackRecordYears = 3.0;
  let inceptionDate: string | undefined;
  if (row.inception_date) {
    const parsed = Date.parse(row.inception_date);
    if (Number.isFinite(parsed)) {
      inceptionDate = new Date(parsed).toISOString().slice(0, 10);
      trackRecordYears = round1(Math.max(0.1, (Date.now() - parsed) / (365.25 * 86400 * 1000)));
    }
  }

  const return1mPct = round1(finiteNum(row.returns_1month, 0));
  const return3mPct = round1(finiteNum(row.returns_3month, 0));
  const return6mPct = round1(finiteNum(row.returns_6month, 0));
  const return1yPct = round1(finiteNum(row.returns_1year, 0));
  const return3yPct = round1(finiteNum(row.returns_3year, return1yPct));
  const return5yPct = round1(finiteNum(row.returns_5year, return3yPct));
  const return10yRaw = finiteOrNull(row.returns_10year);
  const return10yPct = return10yRaw !== null ? round1(return10yRaw) : null;
  const return2yRaw = finiteOrNull(row.returns_2year);
  const return2yPct = return2yRaw !== null ? round1(return2yRaw) : null;
  const ytdRaw = finiteOrNull(row.ytd_returns);
  const ytdReturnPct = ytdRaw !== null ? round1(ytdRaw) : null;
  const avgMcapRaw = finiteOrNull(row.ppmcap);
  const avgMarketCapCr = avgMcapRaw !== null && avgMcapRaw > 0 ? round1(avgMcapRaw) : null;
  const avgMatRaw = finiteOrNull(row.avg_maturity);
  const avgMaturityYrs = avgMatRaw !== null && avgMatRaw >= 0 ? round2(avgMatRaw) : null;
  const typeCodeNum = Number(row.type_code);
  const fundType =
    typeCodeNum === 2 ? 'Closed Ended' : typeCodeNum === 3 ? 'Interval' : 'Open Ended';
  const isSif =
    category === 'Long - Short (SIF)' || /\bsif\b/i.test(amc) || /\bsif\b/i.test(schemeName);

  const portfolioPe = finiteOrNull(row.pe_ratio);
  const portfolioPb = finiteOrNull(row.pb_ratio);
  const largeCapPct = round1(Math.max(0, finiteNum(row.lcap, 0)));
  const midCapPct = round1(Math.max(0, finiteNum(row.mcap, 0)));
  const smallCapPct = round1(Math.max(0, finiteNum(row.scap, 0)));
  const turnoverPct = round1(Math.max(0, finiteNum(row.turnover_ratio, 0)));
  const ytmPct = finiteOrNull(row.ytm);
  const modifiedDurationYrs = finiteOrNull(row.mod_duration);

  const expenseRatio = round2(Math.max(0, finiteNum(row.expenceratio, 0)));
  const alpha = round2(finiteNum(row.alphax_returns, 0));
  const beta = round2(finiteNum(row.betax_returns, assetClass === 'Debt' ? 0.5 : 1.0));
  const sharpe = round2(finiteNum(row.sharpex_returns, 0));
  const sortino = round2(finiteNum(row.sotinox_returns, 0));
  const stdDevPct = round2(Math.max(0, finiteNum(row.assdx_returns, 0)));
  const infoRatio = stdDevPct > 0.5 ? round2(alpha / Math.max(1, stdDevPct * 0.25)) : 0;

  const starRating = parseOfficialStarRating(row.rupeevest_rating);
  const ratingStatus: 'RATED' | 'UNRATED' = starRating !== null ? 'RATED' : 'UNRATED';
  const unratedReason =
    ratingStatus === 'UNRATED'
      ? trackRecordYears < 3
        ? 'Track record < 3 years (RupeeVest Unrated)'
        : aumCr < 100
        ? 'AUM < ₹100 Cr (RupeeVest Unrated)'
        : 'RupeeVest Unrated category/scheme'
      : undefined;

  // Score combines official RupeeVest star band with alpha/sharpe tie-breaker
  let rupeeVestScore = 0;
  let categoryPercentile: number | null = null;
  if (starRating !== null) {
    const base = starToBasePercentile(starRating);
    const bonus = Math.max(-5, Math.min(5, Math.round(sharpe * 4 + alpha * 1.5)));
    categoryPercentile = Math.max(1, Math.min(99, base + bonus));
    rupeeVestScore = categoryPercentile;
  } else {
    // Unrated funds get a light tie-breaker score purely for default table sorting below rated funds
    rupeeVestScore = 0;
  }

  const discMonths: [string, string, string, string] = ['M-3', 'M-2', 'M-1', 'Latest'];
  const emptyAlloc = (month: string): MfMonthlyCashAllocation => ({
    month,
    equityPct: assetClass === 'Debt' ? 0 : round1(Math.min(100, largeCapPct + midCapPct + smallCapPct)),
    cashDebtPct:
      assetClass === 'Debt'
        ? 100
        : round1(Math.max(0, 100 - Math.min(100, largeCapPct + midCapPct + smallCapPct))),
    sectorWeights: {},
  });

  return {
    schemeCode: code,
    schemeName,
    amc,
    assetClass,
    category,
    plan,
    aumCr,
    trackRecordYears,
    latestNav: round2(latestNav),
    change1dPct: 0,
    return1mPct,
    return3mPct,
    return6mPct,
    return1yPct,
    return3yPct,
    return5yPct,
    return10yPct,
    portfolioPe: portfolioPe !== null ? round1(portfolioPe) : null,
    portfolioPb: portfolioPb !== null ? round2(portfolioPb) : null,
    largeCapPct,
    midCapPct,
    smallCapPct,
    turnoverPct,
    ytmPct: ytmPct !== null ? round2(ytmPct) : null,
    modifiedDurationYrs: modifiedDurationYrs !== null ? round2(modifiedDurationYrs) : null,
    expenseRatio,
    alpha,
    beta,
    sharpe,
    sortino,
    stdDevPct,
    infoRatio,
    starRating,
    ratingStatus,
    unratedReason,
    categoryPercentile,
    rupeeVestScore,
    topHoldings: [],
    navHistory60m: [],
    disclosureMonths: discMonths,
    holdings4m: [],
    monthlyAllocations: [
      emptyAlloc(discMonths[0]),
      emptyAlloc(discMonths[1]),
      emptyAlloc(discMonths[2]),
      emptyAlloc(discMonths[3]),
    ],
    rupeeVestClassification: rawClassification,
    isSif,
    fundType,
    return2yPct,
    ytdReturnPct,
    avgMarketCapCr,
    avgMaturityYrs,
    consistencyScore: row.consistency_of_return ?? null,
    riskGrade: row.risk ?? null,
    costFactor: row.cost_factor ?? null,
    fundManager: row.fund_manager ? String(row.fund_manager).trim() : undefined,
    benchmarkIndex: row.index_name ? String(row.index_name).trim() : undefined,
    exitLoad: row.exitload_remarks ? String(row.exitload_remarks).trim() : undefined,
    noOfStocks: finiteOrNull(row.no_of_stocks) ?? undefined,
    highestSector:
      row.highest_sector && row.highest_sector !== '-' ? String(row.highest_sector).trim() : undefined,
    minInvestment: finiteOrNull(row.minimum_investment) ?? undefined,
    nav52wHigh: finiteOrNull(row.last_52_week_max_nav) ?? undefined,
    nav52wLow: finiteOrNull(row.last_52_week_min_nav) ?? undefined,
    inceptionDate,
    dataSource: 'rupeevest',
  };
}

/**
 * Fetches the full live Indian Mutual Fund universe (~2,100+ schemes across all 52 SEBI categories)
 * directly from RupeeVest Screener (`POST /functionalities/asset_class_section?`).
 * Cached in memory & on disk for 12 hours.
 */
export async function fetchRupeevestScreenerSchemes(
  forceRefresh = false
): Promise<{ schemes: MutualFundScheme[]; httpCalls: number; fromCache?: boolean; liveError?: string }> {
  if (
    !forceRefresh &&
    memoryScreenerSchemes &&
    memoryScreenerSchemes.length > 0 &&
    Date.now() - memoryScreenerFetchedAt < SCREENER_TTL_MS
  ) {
    return { schemes: memoryScreenerSchemes, httpCalls: 0 };
  }

  if (!forceRefresh) {
    for (const filePath of [SCREENER_CACHE_FILE, BUNDLED_SCREENER_FILE]) {
      if (!fs.existsSync(filePath)) continue;
      try {
        const cached = JSON.parse(fs.readFileSync(filePath, 'utf8')) as {
          fetchedAt: number;
          schemes: MutualFundScheme[];
        };
        const isBundled = filePath === BUNDLED_SCREENER_FILE;
        if (
          cached?.schemes?.length > 100 &&
          (isBundled || Date.now() - cached.fetchedAt < SCREENER_TTL_MS)
        ) {
          memoryScreenerSchemes = cached.schemes;
          memoryScreenerFetchedAt = cached.fetchedAt || 0;
          return { schemes: cached.schemes, httpCalls: 0, fromCache: true };
        }
      } catch {
        // ignore corrupted cache and try next fallback
      }
    }
  }

  if (inFlightScreener) {
    return inFlightScreener;
  }

  inFlightScreener = (async () => {
    let httpCalls = 0;
    try {
      const session = await getScreenerSession(forceRefresh);
      httpCalls += 1;

      const params = new URLSearchParams();
      for (const id of ALL_RUPEEVEST_CLASIDS) {
        params.append('selected_schemes[]', String(id));
      }
      for (const r of ['1', '2', '3', '4', '5', 'Unrated']) {
        params.append('selected_rating[]', r);
      }
      params.append('selected_amc[]', 'all');
      params.append('selected_manager[]', 'all');
      params.append('selected_index[]', 'all');
      params.append('selected_fund_type[]', '1');
      params.append('selected_fund_type[]', '2');
      params.append('selected_fund_type[]', '3');
      params.append('selected_from_date', '0');
      params.append('selected_to_date', '0');
      params.append('condn_type', 'asset');

      const res = await fetchWithTimeout(
        `${RUPEEVEST_ORIGIN}/functionalities/asset_class_section?`,
        {
          method: 'POST',
          headers: buildAjaxHeaders(session, '/Mutual-Funds-India/Screener', true),
          body: params.toString(),
        },
        25000
      );
      httpCalls += 1;

      if (!res.ok) {
        throw new Error(`RupeeVest screener API returned HTTP ${res.status}`);
      }

      const json = (await res.json()) as { schemedata?: RawRupeevestScreenerRow[] };
      const rows = Array.isArray(json.schemedata) ? json.schemedata : [];

      const dedup = new Map<string, MutualFundScheme>();
      for (const row of rows) {
        const scheme = transformScreenerRow(row);
        if (scheme && !dedup.has(scheme.schemeCode)) {
          dedup.set(scheme.schemeCode, scheme);
        }
      }

      // Sort by official star rating desc, then AUM desc so flagship rated funds surface first
      const schemes = Array.from(dedup.values()).sort((a, b) => {
        const sa = a.starRating ?? 0;
        const sb = b.starRating ?? 0;
        if (sb !== sa) return sb - sa;
        return b.aumCr - a.aumCr;
      });

      if (schemes.length > 0) {
        memoryScreenerSchemes = schemes;
        memoryScreenerFetchedAt = Date.now();
        ensureCacheDir();
        fs.writeFileSync(
          SCREENER_CACHE_FILE,
          JSON.stringify({ fetchedAt: memoryScreenerFetchedAt, schemes }),
          'utf8'
        );
      }

      return { schemes, httpCalls, fromCache: false };
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : String(err);
      console.error('[RupeeVest] Screener fetch failed:', errMsg);
      // Graceful stale-cache or bundled fallback if live RupeeVest fetch fails
      for (const filePath of [SCREENER_CACHE_FILE, BUNDLED_SCREENER_FILE]) {
        if (!fs.existsSync(filePath)) continue;
        try {
          const stale = JSON.parse(fs.readFileSync(filePath, 'utf8')) as {
            fetchedAt: number;
            schemes: MutualFundScheme[];
          };
          if (stale?.schemes?.length > 0) {
            memoryScreenerSchemes = stale.schemes;
            memoryScreenerFetchedAt = stale.fetchedAt || Date.now();
            return { schemes: stale.schemes, httpCalls, fromCache: true, liveError: errMsg };
          }
        } catch {
          // ignore
        }
      }
      return { schemes: [], httpCalls, liveError: errMsg };
    } finally {
      inFlightScreener = null;
    }
  })();

  return inFlightScreener;
}

/**
 * Loads RupeeVest's canonical NSE/BSE stock directory (`fincode <-> NSE Ticker <-> Company Name`).
 */
export async function getRupeevestStockIndex(
  forceRefresh = false
): Promise<RupeevestStockIndex> {
  if (
    !forceRefresh &&
    memoryStockIndex &&
    Date.now() - memoryStockIndex.fetchedAt < STOCK_INDEX_TTL_MS
  ) {
    return memoryStockIndex;
  }

  const hydrateFromEntries = (entries: RupeevestStockIndexEntry[], fetchedAt: number): RupeevestStockIndex => {
    const byFincode = new Map<number, RupeevestStockIndexEntry>();
    const byTicker = new Map<string, RupeevestStockIndexEntry>();
    const byNormalizedName = new Map<string, RupeevestStockIndexEntry>();
    for (const e of entries) {
      byFincode.set(e.fincode, e);
      if (e.ticker) byTicker.set(e.ticker.toUpperCase(), e);
      const norm = normalizeCompanyKey(e.compname);
      if (norm && !byNormalizedName.has(norm)) byNormalizedName.set(norm, e);
    }
    return { byFincode, byTicker, byNormalizedName, fetchedAt };
  };

  if (!forceRefresh && fs.existsSync(STOCK_INDEX_CACHE_FILE)) {
    try {
      const cached = JSON.parse(fs.readFileSync(STOCK_INDEX_CACHE_FILE, 'utf8')) as {
        fetchedAt: number;
        entries: RupeevestStockIndexEntry[];
      };
      if (cached?.entries?.length > 500 && Date.now() - cached.fetchedAt < STOCK_INDEX_TTL_MS) {
        memoryStockIndex = hydrateFromEntries(cached.entries, cached.fetchedAt);
        return memoryStockIndex;
      }
    } catch {
      // refetch
    }
  }

  if (inFlightStockIndex) return inFlightStockIndex;

  inFlightStockIndex = (async () => {
    try {
      const session = await getScreenerSession();
      const res = await fetchWithTimeout(
        `${RUPEEVEST_ORIGIN}/mf_stock_portfolio/get_search_data_stock`,
        {
          headers: buildAjaxHeaders(session, '/Mutual-Fund-Holdings'),
        },
        15000
      );
      if (!res.ok) {
        throw new Error(`RupeeVest stock directory returned HTTP ${res.status}`);
      }
      const json = (await res.json()) as {
        stock_data_search?: Array<{
          fincode: number;
          compname: string;
          s_name?: string;
          stock_search?: string;
        }>;
      };
      const raw = Array.isArray(json.stock_data_search) ? json.stock_data_search : [];
      const entries: RupeevestStockIndexEntry[] = [];

      for (const item of raw) {
        const fincode = Number(item.fincode);
        if (!Number.isFinite(fincode)) continue;
        // Format: "HDFC Bank Ltd. | 500180 | HDFCBANK"
        const parts = String(item.stock_search || '')
          .split('|')
          .map((p) => p.trim());
        const bseCode = parts[1] || null;
        const tickerRaw = parts[2] || null;
        const ticker =
          tickerRaw && /^[A-Z0-9&-]{1,24}$/i.test(tickerRaw) ? tickerRaw.toUpperCase() : null;
        entries.push({
          fincode,
          compname: String(item.compname || item.s_name || '').trim(),
          shortName: String(item.s_name || item.compname || '').trim(),
          ticker,
          bseCode,
        });
      }

      const now = Date.now();
      ensureCacheDir();
      fs.writeFileSync(
        STOCK_INDEX_CACHE_FILE,
        JSON.stringify({ fetchedAt: now, entries }),
        'utf8'
      );
      memoryStockIndex = hydrateFromEntries(entries, now);
      return memoryStockIndex;
    } catch (err) {
      console.error('[RupeeVest] Stock index fetch failed:', err instanceof Error ? err.message : err);
      return hydrateFromEntries([], Date.now());
    } finally {
      inFlightStockIndex = null;
    }
  })();

  return inFlightStockIndex;
}

function loadHoldingsCache(): Record<string, RupeevestPortfolioHydration> {
  if (holdingsCacheMap) return holdingsCacheMap;
  if (fs.existsSync(HOLDINGS_CACHE_FILE)) {
    try {
      holdingsCacheMap = JSON.parse(fs.readFileSync(HOLDINGS_CACHE_FILE, 'utf8')) as Record<
        string,
        RupeevestPortfolioHydration
      >;
      return holdingsCacheMap;
    } catch {
      // reset
    }
  }
  if (fs.existsSync(BUNDLED_HOLDINGS_FILE)) {
    try {
      const bundled = JSON.parse(fs.readFileSync(BUNDLED_HOLDINGS_FILE, 'utf8')) as {
        generatedAt?: number;
        entries?: Record<string, RupeevestPortfolioHydration>;
      };
      if (bundled?.entries && Object.keys(bundled.entries).length > 0) {
        const realTs = bundled.generatedAt ?? 0;
        const hydrated: Record<string, RupeevestPortfolioHydration> = {};
        for (const [k, v] of Object.entries(bundled.entries)) {
          if (v) hydrated[k] = { ...v, fetchedAt: v.fetchedAt || realTs };
        }
        holdingsCacheMap = hydrated;
        return holdingsCacheMap;
      }
    } catch {
      // ignore
    }
  }
  holdingsCacheMap = {};
  return holdingsCacheMap;
}

export function getCachedRupeevestHoldingsMap(): Record<string, RupeevestPortfolioHydration> {
  return loadHoldingsCache();
}

function persistHoldingsCache(cache: Record<string, RupeevestPortfolioHydration>) {
  // Trim oldest entries if > 200 schemes cached on disk
  const keys = Object.keys(cache);
  if (keys.length > 200) {
    keys
      .sort((a, b) => (cache[a]?.fetchedAt ?? 0) - (cache[b]?.fetchedAt ?? 0))
      .slice(0, keys.length - 200)
      .forEach((k) => {
        delete cache[k];
      });
  }
  ensureCacheDir();
  fs.writeFileSync(HOLDINGS_CACHE_FILE, JSON.stringify(cache), 'utf8');
}

function classifyActionTag(prevShares: number, currShares: number): HoldingActionTag {
  if (prevShares <= 0 && currShares > 0) return 'NEW_ENTRY';
  if (prevShares > 0 && currShares <= 0) return 'COMPLETE_EXIT';
  if (prevShares <= 0 && currShares <= 0) return 'UNCHANGED';
  const pct = ((currShares - prevShares) / prevShares) * 100;
  if (pct >= 0.5) return 'INCREASED';
  if (pct <= -0.5) return 'REDUCED';
  return 'UNCHANGED';
}

function makeFallbackTicker(companyName: string, fincode: number): string {
  const cleaned = companyName
    .toUpperCase()
    .replace(/\b(LIMITED|LTD|INDIA|PRIVATE|PVT|CLASS [A-Z]|INC|CORP)\b/g, '')
    .replace(/[^A-Z0-9]+/g, '')
    .slice(0, 12);
  return cleaned || `RV${fincode}`;
}

/**
 * Fetches live 4-Month Portfolio Holdings & Asset Allocation shifts from RupeeVest
 * (`GET /home/get_mf_portfolio_tracker?schemecode=<id>`).
 */
export async function fetchRupeevestPortfolioTracker(
  rawSchemeCode: string,
  stocks: StockRecord[],
  forceRefresh = false
): Promise<RupeevestPortfolioHydration | null> {
  const schemeCode = validateRupeevestSchemeCode(rawSchemeCode);
  if (!schemeCode) return null;

  const cache = loadHoldingsCache();
  const cached = cache[schemeCode];
  if (!forceRefresh && cached && Date.now() - cached.fetchedAt < HOLDINGS_TTL_MS) {
    return cached;
  }

  const existingPromise = inFlightHoldings.get(schemeCode);
  if (existingPromise) return existingPromise;

  const promise = (async (): Promise<RupeevestPortfolioHydration | null> => {
    try {
      const [session, stockIndex] = await Promise.all([
        getScreenerSession(),
        getRupeevestStockIndex(),
      ]);

      const url = `${RUPEEVEST_ORIGIN}/home/get_mf_portfolio_tracker?schemecode=${schemeCode}`;
      const res = await fetchWithTimeout(
        url,
        { headers: buildAjaxHeaders(session, '/Mutual-Fund-Portfolio-Tracker') },
        15000
      );
      if (!res.ok) return cached ?? null;

      const data = (await res.json()) as {
        fund_info?: Array<{ aumtotal?: number | string }>;
        month_name?: string[];
        stock_data?: Array<Array<{ fincode: number; noshares?: number | string; percent_aum?: number | string }>>;
        stock_mapping?: Record<string, string>;
        stock_data_debt?: Array<Array<{ fincode?: number; percent_aum?: number | string }>>;
        stock_mapping_debt?: Record<string, string>;
        stock_data_cash?: Array<Array<{ fincode?: number; percent_aum?: number | string }>>;
        stock_mapping_cash?: Record<string, string>;
        stock_data_misc?: Array<Array<{ fincode?: number; percent_aum?: number | string }>>;
        stock_mapping_misc?: Record<string, string>;
        MonthwiseAUM?: Array<{ aum?: number | string | null }>;
      };

      const rawMonths = Array.isArray(data.month_name) ? data.month_name : [];
      if (rawMonths.length === 0) return cached ?? null;

      // RupeeVest returns newest-first [Oct-26, Sep-26, Aug-26, Jul-26]; pad to 4 & reverse to chronological [M-3, M-2, M-1, Latest]
      const padIdx = [3, 2, 1, 0];
      const discMonths: [string, string, string, string] = [
        rawMonths[3] || rawMonths[rawMonths.length - 1] || 'M-3',
        rawMonths[2] || rawMonths[Math.max(0, rawMonths.length - 2)] || 'M-2',
        rawMonths[1] || rawMonths[Math.max(0, rawMonths.length - 3)] || 'M-1',
        rawMonths[0] || 'Latest',
      ];

      // Build Nifty 500 ticker -> sector lookup
      const deskStockByTicker = new Map<string, StockRecord>();
      const deskStockByNormName = new Map<string, StockRecord>();
      for (const st of stocks) {
        deskStockByTicker.set(st.ticker.toUpperCase(), st);
        const norm = normalizeCompanyKey(st.name);
        if (norm && !deskStockByNormName.has(norm)) deskStockByNormName.set(norm, st);
      }

      const rawStockData = Array.isArray(data.stock_data) ? data.stock_data : [];
      const stockMapping = data.stock_mapping ?? {};

      // Aggregate per fincode across the 4 chronological months
      const byFincode = new Map<
        number,
        {
          fincode: number;
          companyName: string;
          ticker: string;
          sector: SectorName;
          months: [
            MfMonthlyHoldingPoint,
            MfMonthlyHoldingPoint,
            MfMonthlyHoldingPoint,
            MfMonthlyHoldingPoint,
          ];
        }
      >();

      const resolveStockMeta = (fincode: number): { companyName: string; ticker: string; sector: SectorName } => {
        const mappedName = stockMapping[String(fincode)] || '';
        const idxEntry = stockIndex.byFincode.get(fincode);
        const companyName = (mappedName || idxEntry?.compname || `Holding #${fincode}`).trim();
        let ticker = idxEntry?.ticker ?? null;
        let deskMatch = ticker ? deskStockByTicker.get(ticker) : undefined;
        if (!deskMatch) {
          deskMatch = deskStockByNormName.get(normalizeCompanyKey(companyName));
          if (deskMatch && !ticker) ticker = deskMatch.ticker;
        }
        const finalTicker = ticker || makeFallbackTicker(companyName, fincode);
        const sector: SectorName = deskMatch?.sector
          ? mapRupeevestSectorToDeskSector(deskMatch.sector)
          : 'BFSI';
        return { companyName, ticker: finalTicker, sector };
      };

      const monthlyAllocationsList: MfMonthlyCashAllocation[] = [];

      for (let chronoIdx = 0; chronoIdx < 4; chronoIdx++) {
        const rvIdx = padIdx[chronoIdx];
        const mLabel = discMonths[chronoIdx];
        const monthRows = Array.isArray(rawStockData[rvIdx]) ? rawStockData[rvIdx] : [];
        let equityPct = 0;
        const sectorWeights: Partial<Record<SectorName, number>> = {};

        for (const item of monthRows) {
          const fc = Number(item.fincode);
          if (!Number.isFinite(fc)) continue;
          const weightPct = round2(Math.max(0, finiteNum(item.percent_aum, 0)));
          const shares = Math.max(0, Math.round(finiteNum(item.noshares, 0)));
          equityPct += weightPct;

          let entry = byFincode.get(fc);
          if (!entry) {
            const meta = resolveStockMeta(fc);
            entry = {
              fincode: fc,
              companyName: meta.companyName,
              ticker: meta.ticker,
              sector: meta.sector,
              months: [
                { month: discMonths[0], weightPct: 0, shares: 0 },
                { month: discMonths[1], weightPct: 0, shares: 0 },
                { month: discMonths[2], weightPct: 0, shares: 0 },
                { month: discMonths[3], weightPct: 0, shares: 0 },
              ],
            };
            byFincode.set(fc, entry);
          }

          entry.months[chronoIdx] = { month: mLabel, weightPct, shares };
          sectorWeights[entry.sector] = round2((sectorWeights[entry.sector] ?? 0) + weightPct);
        }

        // Sum debt + cash + misc allocations for this month
        const sumGroup = (arr?: Array<Array<{ percent_aum?: number | string }>>) =>
          Array.isArray(arr?.[rvIdx])
            ? arr[rvIdx].reduce((acc, row) => acc + Math.max(0, finiteNum(row.percent_aum, 0)), 0)
            : 0;

        const debtPct = round2(sumGroup(data.stock_data_debt));
        const cashPct = round2(sumGroup(data.stock_data_cash));
        const miscPct = round2(sumGroup(data.stock_data_misc));
        const totalNonEq = debtPct + cashPct + miscPct;
        const cleanEq = round1(Math.min(100, equityPct));
        const cleanCashDebt =
          totalNonEq > 0 ? round1(Math.min(100, totalNonEq)) : round1(Math.max(0, 100 - cleanEq));

        monthlyAllocationsList.push({
          month: mLabel,
          equityPct: cleanEq,
          cashDebtPct: cleanCashDebt,
          debtPct,
          miscPct,
          cashPct,
          sectorWeights,
        });
      }

      const holdings4m: MfHolding4MRecord[] = [];
      for (const entry of byFincode.values()) {
        const m0 = entry.months[0].shares;
        const m2 = entry.months[2].shares;
        const m3 = entry.months[3].shares;
        const change1mShares = m3 - m2;
        const change3mShares = m3 - m0;
        const change1mSharesPct =
          m2 > 0 ? round1(((m3 - m2) / m2) * 100) : m3 > 0 ? null : 0;
        const change3mSharesPct =
          m0 > 0 ? round1(((m3 - m0) / m0) * 100) : m3 > 0 ? null : 0;

        holdings4m.push({
          ticker: entry.ticker,
          companyName: entry.companyName,
          sector: entry.sector,
          months: entry.months,
          change1mSharesPct,
          change3mSharesPct,
          change1mShares,
          change3mShares,
          actionTag: classifyActionTag(m2, m3),
        });
      }

      holdings4m.sort(
        (a, b) =>
          b.months[3].weightPct - a.months[3].weightPct ||
          b.months[2].weightPct - a.months[2].weightPct
      );

      const topHoldings: MutualFundHoldingItem[] = holdings4m
        .filter((h) => h.months[3].weightPct > 0)
        .slice(0, 15)
        .map((h) => ({
          ticker: h.ticker,
          weightPct: h.months[3].weightPct,
          momDeltaBps: Math.round((h.months[3].weightPct - h.months[2].weightPct) * 100),
        }));

      const buildNonEquityRows = (
        arr?: Array<Array<{ fincode?: number; percent_aum?: number | string }>>,
        mapping?: Record<string, string>,
        bucket: MfNonEquityHoldingRow['bucket'] = 'DEBT'
      ): MfNonEquityHoldingRow[] => {
        const byKey = new Map<string, MfNonEquityHoldingRow>();
        for (let chronoIdx = 0; chronoIdx < 4; chronoIdx++) {
          const rvIdx = padIdx[chronoIdx];
          const monthRows = Array.isArray(arr?.[rvIdx]) ? arr[rvIdx] : [];
          for (const item of monthRows) {
            const fc = Number(item.fincode ?? 0);
            const label = String(mapping?.[String(fc)] || `${bucket} #${fc || 'N/A'}`).trim();
            const key = `${fc}|${label}`;
            const wt = round2(finiteNum(item.percent_aum, 0));
            let rec = byKey.get(key);
            if (!rec) {
              rec = { fincode: Number.isFinite(fc) ? fc : 0, instrument: label, bucket, months: [0, 0, 0, 0] };
              byKey.set(key, rec);
            }
            rec.months[chronoIdx] = round2(rec.months[chronoIdx] + wt);
          }
        }
        return Array.from(byKey.values()).sort(
          (a, b) => Math.abs(b.months[3]) - Math.abs(a.months[3]) || Math.abs(b.months[2]) - Math.abs(a.months[2])
        );
      };

      const debtHoldings4m = buildNonEquityRows(data.stock_data_debt, data.stock_mapping_debt, 'DEBT');
      const miscHoldings4m = buildNonEquityRows(data.stock_data_misc, data.stock_mapping_misc, 'MISC');
      const cashHoldings4m = buildNonEquityRows(data.stock_data_cash, data.stock_mapping_cash, 'CASH');
      const rawAumArr = Array.isArray(data.MonthwiseAUM) ? data.MonthwiseAUM : [];
      const monthwiseAumCr: [number | null, number | null, number | null, number | null] = [
        finiteOrNull(rawAumArr[3]?.aum),
        finiteOrNull(rawAumArr[2]?.aum),
        finiteOrNull(rawAumArr[1]?.aum),
        finiteOrNull(rawAumArr[0]?.aum),
      ];

      const aumCr = finiteOrNull(data.fund_info?.[0]?.aumtotal);
      const hydrated: RupeevestPortfolioHydration = {
        schemeCode,
        aumCr: aumCr !== null ? round1(aumCr) : null,
        disclosureMonths: discMonths,
        holdings4m,
        topHoldings,
        monthlyAllocations: [
          monthlyAllocationsList[0],
          monthlyAllocationsList[1],
          monthlyAllocationsList[2],
          monthlyAllocationsList[3],
        ],
        debtHoldings4m,
        miscHoldings4m,
        cashHoldings4m,
        monthwiseAumCr,
        fetchedAt: Date.now(),
      };

      cache[schemeCode] = hydrated;
      persistHoldingsCache(cache);
      return hydrated;
    } catch (err) {
      console.error(
        `[RupeeVest] Portfolio tracker fetch failed for ${schemeCode}:`,
        err instanceof Error ? err.message : err
      );
      return cached ?? null;
    } finally {
      inFlightHoldings.delete(schemeCode);
    }
  })();

  inFlightHoldings.set(schemeCode, promise);
  return promise;
}

function loadNavCache(): Record<string, RupeevestNavCacheEntry> {
  if (navCacheMap) return navCacheMap;
  if (fs.existsSync(NAV_CACHE_FILE)) {
    try {
      navCacheMap = JSON.parse(fs.readFileSync(NAV_CACHE_FILE, 'utf8')) as Record<
        string,
        RupeevestNavCacheEntry
      >;
      return navCacheMap;
    } catch {
      // reset
    }
  }
  navCacheMap = {};
  return navCacheMap;
}

function persistNavCache(cache: Record<string, RupeevestNavCacheEntry>) {
  const keys = Object.keys(cache);
  if (keys.length > 200) {
    keys
      .sort((a, b) => (cache[a]?.fetchedAt ?? 0) - (cache[b]?.fetchedAt ?? 0))
      .slice(0, keys.length - 200)
      .forEach((k) => {
        delete cache[k];
      });
  }
  ensureCacheDir();
  fs.writeFileSync(NAV_CACHE_FILE, JSON.stringify(cache), 'utf8');
}

/**
 * Fetches full daily historical NAV series from RupeeVest (`GET /functionalities/navgraph_new?schemecode=<id>`)
 * and downsamples to month-end NAV points (up to 120 months / 10 years) for exact Rolling Returns & SIP XIRR.
 */
export async function fetchRupeevestNavHistory(
  rawSchemeCode: string,
  assetClass: MutualFundAssetClass = 'Equity',
  forceRefresh = false
): Promise<RupeevestNavCacheEntry | null> {
  const schemeCode = validateRupeevestSchemeCode(rawSchemeCode);
  if (!schemeCode) return null;

  const cache = loadNavCache();
  const cached = cache[schemeCode];
  if (!forceRefresh && cached && Date.now() - cached.fetchedAt < NAV_TTL_MS) {
    return cached;
  }

  const existing = inFlightNavs.get(schemeCode);
  if (existing) return existing;

  const promise = (async (): Promise<RupeevestNavCacheEntry | null> => {
    try {
      const session = await getScreenerSession();
      const res = await fetchWithTimeout(
        `${RUPEEVEST_ORIGIN}/functionalities/navgraph_new?schemecode=${schemeCode}`,
        { headers: buildAjaxHeaders(session, '/Mutual-Funds-India/Screener') },
        15000
      );
      if (!res.ok) return cached ?? null;

      const json = (await res.json()) as {
        nav_data?: Array<{ navrs?: number | string; navdate?: string }>;
      };
      const rows = Array.isArray(json.nav_data) ? json.nav_data : [];
      if (rows.length < 12) return cached ?? null;

      // Sort chronologically ascending
      const cleanDaily = rows
        .map((r) => ({
          nav: finiteNum(r.navrs, 0),
          ms: r.navdate ? Date.parse(r.navdate) : NaN,
          iso: r.navdate ? String(r.navdate).slice(0, 10) : '',
        }))
        .filter((r) => r.nav > 0 && Number.isFinite(r.ms))
        .sort((a, b) => a.ms - b.ms);

      if (cleanDaily.length < 12) return cached ?? null;

      const latest = cleanDaily[cleanDaily.length - 1];
      const prev = cleanDaily[cleanDaily.length - 2] ?? latest;
      const change1dPct = prev.nav > 0 ? round2(((latest.nav - prev.nav) / prev.nav) * 100) : 0;

      // Sample latest available trading day per calendar month (up to 120 months = 10 years)
      const byMonth = new Map<string, { nav: number; iso: string; yyyy: number; mm: number }>();
      for (const pt of cleanDaily) {
        const d = new Date(pt.ms);
        const yyyy = d.getUTCFullYear();
        const mm = d.getUTCMonth() + 1;
        const key = `${yyyy}-${String(mm).padStart(2, '0')}`;
        byMonth.set(key, { nav: pt.nav, iso: pt.iso, yyyy, mm });
      }

      const monthly = Array.from(byMonth.entries())
        .sort((a, b) => a[0].localeCompare(b[0]))
        .slice(-120);

      // Build steady TRI benchmark proxy curve anchored to start NAV (12.5% Equity / 7.1% Debt / 10.2% Hybrid)
      const benchAnnualRate =
        assetClass === 'Debt' ? 0.071 : assetClass === 'Hybrid' ? 0.102 : 0.125;
      const benchMonthlyFactor = Math.pow(1 + benchAnnualRate, 1 / 12);
      const startNav = monthly[0]?.[1].nav ?? 100;

      const navHistory: NavHistoryPoint[] = monthly.map(([, item], idx) => {
        const d = new Date(Date.UTC(item.yyyy, item.mm - 1, 1));
        const monLabel = `${d.toLocaleString('en-US', { month: 'short', timeZone: 'UTC' })} ${String(item.yyyy).slice(-2)}`;
        return {
          month: monLabel,
          dateIso: item.iso,
          nav: round2(item.nav),
          benchmarkNav: round2(startNav * Math.pow(benchMonthlyFactor, idx)),
        };
      });

      const entry: RupeevestNavCacheEntry = {
        navHistory,
        change1dPct,
        latestNav: round2(latest.nav),
        fetchedAt: Date.now(),
      };

      cache[schemeCode] = entry;
      persistNavCache(cache);
      return entry;
    } catch (err) {
      console.error(
        `[RupeeVest] NAV history fetch failed for ${schemeCode}:`,
        err instanceof Error ? err.message : err
      );
      return cached ?? null;
    } finally {
      inFlightNavs.delete(schemeCode);
    }
  })();

  inFlightNavs.set(schemeCode, promise);
  return promise;
}

function loadStockMfCache(): Record<string, RupeevestStockMfCacheEntry> {
  if (stockMfCacheMap) return stockMfCacheMap;
  if (fs.existsSync(STOCK_MF_CACHE_FILE)) {
    try {
      stockMfCacheMap = JSON.parse(fs.readFileSync(STOCK_MF_CACHE_FILE, 'utf8')) as Record<
        string,
        RupeevestStockMfCacheEntry
      >;
      return stockMfCacheMap;
    } catch {
      // reset
    }
  }
  if (fs.existsSync(BUNDLED_STOCK_MF_FILE)) {
    try {
      const bundled = JSON.parse(fs.readFileSync(BUNDLED_STOCK_MF_FILE, 'utf8')) as {
        generatedAt?: number;
        entries?: Record<string, StockMfOwnership>;
      };
      if (bundled?.entries && Object.keys(bundled.entries).length > 0) {
        const realTs = bundled.generatedAt ?? 0;
        const hydrated: Record<string, RupeevestStockMfCacheEntry> = {};
        for (const [ticker, own] of Object.entries(bundled.entries)) {
          if (own && own.schemeCount > 0) {
            hydrated[ticker.toUpperCase()] = { ownership: own, fetchedAt: realTs };
          }
        }
        stockMfCacheMap = hydrated;
        return stockMfCacheMap;
      }
    } catch {
      // ignore
    }
  }
  stockMfCacheMap = {};
  return stockMfCacheMap;
}

function persistStockMfCache(cache: Record<string, RupeevestStockMfCacheEntry>) {
  const keys = Object.keys(cache);
  if (keys.length > 600) {
    keys
      .sort((a, b) => (cache[a]?.fetchedAt ?? 0) - (cache[b]?.fetchedAt ?? 0))
      .slice(0, keys.length - 600)
      .forEach((k) => {
        delete cache[k];
      });
  }
  ensureCacheDir();
  fs.writeFileSync(STOCK_MF_CACHE_FILE, JSON.stringify(cache), 'utf8');
}

export function getCachedRupeevestStockMfMap(): Record<string, StockMfOwnership> {
  const cache = loadStockMfCache();
  const out: Record<string, StockMfOwnership> = {};
  for (const [ticker, entry] of Object.entries(cache)) {
    if (entry?.ownership && entry.ownership.schemeCount > 0) {
      out[ticker.toUpperCase()] = entry.ownership;
    }
  }
  return out;
}

interface RawRupeevestStockHolderRow {
  s_name1?: string;
  fund_house?: string;
  rv_sect_name?: string;
  fund_mgr1?: string;
  compname?: string;
  aum?: number | null;
  percent_aum?: number | null;
  schemecode?: number | string;
  month_name_1?: number | null;
  month_name_2?: number | null;
  month_name_3?: number | null;
  month_name_4?: number | null;
}

/**
 * Fetches live reverse Stock-to-MF Ownership across ALL Indian Mutual Funds for any NSE stock
 * via RupeeVest's verified 2-step `/Mutual-Fund-Holdings/:fincode` -> `POST /mf_stock_portfolio/get_stock_detail_new`.
 */
export async function fetchRupeevestStockMfOwnership(
  rawTicker: string,
  stock: StockRecord | undefined,
  allSchemes: MutualFundScheme[],
  forceRefresh = false
): Promise<StockMfOwnership | null> {
  const ticker = validateNseTicker(rawTicker);
  if (!ticker) return null;

  const cache = loadStockMfCache();
  const cached = cache[ticker];
  if (!forceRefresh && cached && Date.now() - cached.fetchedAt < STOCK_MF_TTL_MS) {
    return cached.ownership;
  }

  const existing = inFlightStockMf.get(ticker);
  if (existing) return existing;

  const promise = (async (): Promise<StockMfOwnership | null> => {
    try {
      const stockIndex = await getRupeevestStockIndex();
      let idxEntry = stockIndex.byTicker.get(ticker);
      if (!idxEntry && stock?.name) {
        idxEntry = stockIndex.byNormalizedName.get(normalizeCompanyKey(stock.name));
      }
      if (!idxEntry) return cached?.ownership ?? null;

      const fincode = Math.trunc(idxEntry.fincode);
      if (!Number.isFinite(fincode) || fincode <= 0) return cached?.ownership ?? null;

      // Step 1: Hit /Mutual-Fund-Holdings/:fincode to initialize Rails session & CSRF for this fincode
      const pagePath = `/Mutual-Fund-Holdings/${fincode}`;
      const pageRes = await fetchWithTimeout(
        `${RUPEEVEST_ORIGIN}${pagePath}`,
        {
          headers: {
            'User-Agent': USER_AGENT,
            Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          },
        },
        15000
      );
      if (!pageRes.ok) return cached?.ownership ?? null;
      const html = await pageRes.text();
      const session: RupeevestSession = {
        csrfToken: extractCsrfToken(html),
        cookie: extractCookies(pageRes),
        fetchedAt: Date.now(),
      };

      // Step 2: POST /mf_stock_portfolio/get_stock_detail_new
      const detailRes = await fetchWithTimeout(
        `${RUPEEVEST_ORIGIN}/mf_stock_portfolio/get_stock_detail_new`,
        {
          method: 'POST',
          headers: buildAjaxHeaders(session, pagePath, true),
          body: `fincode=${fincode}`,
        },
        20000
      );
      if (detailRes.status !== 200) return cached?.ownership ?? null;

      const raw = (await detailRes.json()) as {
        comp_data?: Array<{ compname?: string }>;
        stock_data?: RawRupeevestStockHolderRow[];
        month_name_1?: string;
        month_name_2?: string;
        month_name_3?: string;
        month_name_4?: string;
        mnth_1_sum?: Array<{ sum_mnth_1?: number }>;
        mnth_2_sum?: Array<{ sum_mnth_2?: number }>;
        mnth_3_sum?: Array<{ sum_mnth_3?: number }>;
        mnth_4_sum?: Array<{ sum_mnth_4?: number }>;
      };

      const rows = Array.isArray(raw.stock_data) ? raw.stock_data : [];
      if (rows.length === 0) return cached?.ownership ?? null;

      // Chronological labels [M-3, M-2, M-1, Latest]
      const mLabels: [string, string, string, string] = [
        raw.month_name_4 || 'M-3',
        raw.month_name_3 || 'M-2',
        raw.month_name_2 || 'M-1',
        raw.month_name_1 || 'Latest',
      ];

      const schemeByCode = new Map<string, MutualFundScheme>();
      for (const s of allSchemes) schemeByCode.set(s.schemeCode, s);

      const stockPrice = stock?.cmp && stock.cmp > 0 ? stock.cmp : 0;
      const holders: StockMfHolderDetail[] = [];

      let schemesAddedCount = 0;
      let schemesExitedCount = 0;
      let schemesIncreasedCount = 0;
      let schemesReducedCount = 0;

      const sumSharesByMonth = [0, 0, 0, 0];
      const activeCountByMonth = [0, 0, 0, 0];
      const sumWeightLatestByMonth = [0, 0, 0, 0];

      for (const r of rows) {
        const sCode = String(r.schemecode ?? '').trim();
        if (!sCode) continue;

        const s0 = Math.max(0, Math.round(finiteNum(r.month_name_4, 0)));
        const s1 = Math.max(0, Math.round(finiteNum(r.month_name_3, 0)));
        const s2 = Math.max(0, Math.round(finiteNum(r.month_name_2, 0)));
        const s3 = Math.max(0, Math.round(finiteNum(r.month_name_1, 0)));

        if (s0 === 0 && s1 === 0 && s2 === 0 && s3 === 0) continue;

        const weightLatest = round2(Math.max(0, finiteNum(r.percent_aum, 0)));
        const aum = Math.max(0, finiteNum(r.aum, 0));
        const holdingValueCr =
          aum > 0 && weightLatest > 0
            ? round1((aum * weightLatest) / 100)
            : stockPrice > 0
            ? round1((s3 * stockPrice) / 1e7)
            : 0;

        const actionTag = classifyActionTag(s2, s3);
        if (actionTag === 'NEW_ENTRY') schemesAddedCount += 1;
        else if (actionTag === 'COMPLETE_EXIT') schemesExitedCount += 1;
        else if (actionTag === 'INCREASED') schemesIncreasedCount += 1;
        else if (actionTag === 'REDUCED') schemesReducedCount += 1;

        const schemeObj = schemeByCode.get(sCode);
        const category: MutualFundCategory = schemeObj?.category ?? 'Flexi Cap';

        const change1mShares = s3 - s2;
        const change1mSharesPct = s2 > 0 ? round1(((s3 - s2) / s2) * 100) : s3 > 0 ? null : 0;
        const change3mSharesPct = s0 > 0 ? round1(((s3 - s0) / s0) * 100) : s3 > 0 ? null : 0;

        const approxWeight = (shares: number) =>
          s3 > 0 && weightLatest > 0 ? round2((shares / s3) * weightLatest) : 0;

        const mPoints: [
          MfMonthlyHoldingPoint,
          MfMonthlyHoldingPoint,
          MfMonthlyHoldingPoint,
          MfMonthlyHoldingPoint,
        ] = [
          { month: mLabels[0], weightPct: approxWeight(s0), shares: s0 },
          { month: mLabels[1], weightPct: approxWeight(s1), shares: s1 },
          { month: mLabels[2], weightPct: approxWeight(s2), shares: s2 },
          { month: mLabels[3], weightPct: weightLatest, shares: s3 },
        ];

        const momDeltaBps = Math.round((mPoints[3].weightPct - mPoints[2].weightPct) * 100);

        [s0, s1, s2, s3].forEach((sh, i) => {
          sumSharesByMonth[i] += sh;
          if (sh > 0) {
            activeCountByMonth[i] += 1;
            sumWeightLatestByMonth[i] += mPoints[i].weightPct;
          }
        });

        holders.push({
          schemeCode: sCode,
          schemeName: String(r.s_name1 || schemeObj?.schemeName || `Scheme ${sCode}`).trim(),
          amc: String(r.fund_house || schemeObj?.amc || 'AMFI Registered AMC').trim(),
          category,
          weightPct: weightLatest,
          momDeltaBps,
          sharesHeld: s3,
          prevSharesHeld: s2,
          shares3mAgo: s0,
          change1mShares,
          change1mSharesPct,
          change3mSharesPct,
          actionTag,
          holdingValueCr,
          months4m: mPoints,
        });
      }

      // Sort by holding value desc, then sharesHeld desc
      holders.sort(
        (a, b) =>
          b.holdingValueCr - a.holdingValueCr ||
          b.sharesHeld - a.sharesHeld ||
          b.weightPct - a.weightPct
      );

      // Prefer official RupeeVest aggregate share sums when provided
      const aggShares = [
        Math.round(finiteNum(raw.mnth_4_sum?.[0]?.sum_mnth_4, sumSharesByMonth[0])),
        Math.round(finiteNum(raw.mnth_3_sum?.[0]?.sum_mnth_3, sumSharesByMonth[1])),
        Math.round(finiteNum(raw.mnth_2_sum?.[0]?.sum_mnth_2, sumSharesByMonth[2])),
        Math.round(finiteNum(raw.mnth_1_sum?.[0]?.sum_mnth_1, sumSharesByMonth[3])),
      ];

      const totalMfShares = aggShares[3];
      const prevTotalShares = aggShares[2];
      const net1mShareDelta = totalMfShares - prevTotalShares;
      const net1mShareDeltaPct =
        prevTotalShares > 0 ? round2((net1mShareDelta / prevTotalShares) * 100) : 0;

      const summedHolderValueCr = holders.reduce((acc, h) => acc + h.holdingValueCr, 0);
      const totalMfValueCr =
        stockPrice > 0 && totalMfShares > 0
          ? round1((totalMfShares * stockPrice) / 1e7)
          : round1(summedHolderValueCr);
      const net1mValueCr =
        stockPrice > 0
          ? round1((net1mShareDelta * stockPrice) / 1e7)
          : round1(totalMfValueCr * (net1mShareDeltaPct / 100));

      const mcapCr = stock?.marketCapCr && stock.marketCapCr > 0 ? stock.marketCapCr : 0;
      const totalMfHoldingPct =
        mcapCr > 0 && totalMfValueCr > 0
          ? round2(Math.min(60, (totalMfValueCr / mcapCr) * 100))
          : stock?.mfHoldingPct ?? 0;

      const promoterPct = stock?.promoterHoldingPct ?? 50;
      const freeFloatPct = Math.max(15, 100 - promoterPct);
      const freeFloatPctOwnedByMfs = round1(
        Math.min(100, (totalMfHoldingPct / freeFloatPct) * 100)
      );

      const trend4m: StockMfTrendPoint[] = mLabels.map((month, i) => ({
        month,
        totalShares: aggShares[i],
        totalValueCr:
          stockPrice > 0
            ? round1((aggShares[i] * stockPrice) / 1e7)
            : round1(totalMfValueCr * (aggShares[3] > 0 ? aggShares[i] / aggShares[3] : 1)),
        schemeCount: activeCountByMonth[i],
        avgWeightPct:
          activeCountByMonth[i] > 0
            ? round2(sumWeightLatestByMonth[i] / activeCountByMonth[i])
            : 0,
      }));

      const uniqueAmcs = new Set(holders.filter((h) => h.sharesHeld > 0).map((h) => h.amc));
      const momChangeBps = Math.round(net1mShareDeltaPct * 10);

      const firstSector = rows.find((r) => r.rv_sect_name)?.rv_sect_name ?? '';
      const ownership: StockMfOwnership = {
        ticker,
        companyName: stock?.name || raw.comp_data?.[0]?.compname || idxEntry.compname,
        sector: stock?.sector || mapRupeevestSectorToDeskSector(firstSector),
        totalMfHoldingPct,
        freeFloatPctOwnedByMfs,
        totalMfShares,
        totalMfValueCr,
        net1mShareDelta,
        net1mShareDeltaPct,
        net1mValueCr,
        momChangeBps,
        amcCount: uniqueAmcs.size,
        schemeCount: activeCountByMonth[3],
        newEntriesCount: schemesAddedCount,
        increasedCount: schemesIncreasedCount,
        reducedCount: schemesReducedCount,
        exitsCount: schemesExitedCount,
        trend4m,
        holders,
      };

      cache[ticker] = { ownership, fetchedAt: Date.now() };
      persistStockMfCache(cache);
      return ownership;
    } catch (err) {
      console.error(
        `[RupeeVest] Stock MF ownership fetch failed for ${ticker}:`,
        err instanceof Error ? err.message : err
      );
      return cached?.ownership ?? null;
    } finally {
      inFlightStockMf.delete(ticker);
    }
  })();

  inFlightStockMf.set(ticker, promise);
  return promise;
}

interface RawCompareStockRow {
  fincode?: number;
  rv_sect_name?: string;
  compname?: string;
  classification?: string;
  no_of_share_change?: number;
  price_of_share_change?: string | number;
  day?: string;
}

let memoryManagerFlows: { fetchedAt: number; payload: MfManagerFlowsPayload } | null = null;
let inFlightManagerFlows: Promise<MfManagerFlowsPayload> | null = null;

function mapCapClassification(raw?: string): MfManagerFlowItem['capClass'] {
  const c = String(raw || '').trim().toUpperCase();
  if (c === 'L' || c.startsWith('LARGE')) return 'Large-Cap';
  if (c === 'M' || c.startsWith('MID')) return 'Mid-Cap';
  if (c === 'S' || c.startsWith('SMALL')) return 'Small-Cap';
  return 'Other';
}

function formatFlowMonthLabel(isoDate: string): string {
  const d = new Date(isoDate);
  if (Number.isNaN(d.getTime())) return isoDate;
  return d.toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
}

/**
 * Fetches RupeeVest's monthly "Stocks attracting Fund Managers" & "Stocks seeing Selling Pressure"
 * tables directly from `/stock_price_difference/get_compare_data_stock` & `get_compare_data_stock_1`,
 * enriched with NSE tickers and cached on a 15-day bi-monthly cadence.
 */
export async function fetchRupeevestManagerFlows(
  forceRefresh = false
): Promise<MfManagerFlowsPayload> {
  const now = Date.now();
  if (!forceRefresh && memoryManagerFlows && now - memoryManagerFlows.fetchedAt < SCREENER_TTL_MS) {
    return memoryManagerFlows.payload;
  }

  if (!forceRefresh) {
    for (const filePath of [MANAGER_FLOWS_CACHE_FILE, BUNDLED_MANAGER_FLOWS_FILE]) {
      if (!fs.existsSync(filePath)) continue;
      try {
        const cached = JSON.parse(fs.readFileSync(filePath, 'utf8')) as {
          fetchedAt?: number;
          payload?: MfManagerFlowsPayload;
        };
        const isBundled = filePath === BUNDLED_MANAGER_FLOWS_FILE;
        if (
          cached?.payload &&
          Array.isArray(cached.payload.attracting) &&
          cached.payload.attracting.length > 0 &&
          (isBundled || (cached.fetchedAt && now - cached.fetchedAt < SCREENER_TTL_MS))
        ) {
          const ts = cached.fetchedAt || 0;
          memoryManagerFlows = { fetchedAt: ts, payload: cached.payload };
          return {
            ...cached.payload,
            usedFallbackCache: isBundled ? true : cached.payload.usedFallbackCache,
          };
        }
      } catch {
        // try next source
      }
    }
  }

  if (inFlightManagerFlows && !forceRefresh) {
    return inFlightManagerFlows;
  }

  inFlightManagerFlows = (async (): Promise<MfManagerFlowsPayload> => {
    try {
      const [stockIndex, buyRes, sellRes] = await Promise.all([
        getRupeevestStockIndex(false),
        fetch(`${RUPEEVEST_ORIGIN}/stock_price_difference/get_compare_data_stock`, {
          headers: {
            'User-Agent': USER_AGENT,
            Accept: 'application/json, text/javascript, */*; q=0.01',
            Referer: `${RUPEEVEST_ORIGIN}/Mutual-Fund-Holdings`,
          },
          signal: AbortSignal.timeout(15000),
        }),
        fetch(`${RUPEEVEST_ORIGIN}/stock_price_difference/get_compare_data_stock_1`, {
          headers: {
            'User-Agent': USER_AGENT,
            Accept: 'application/json, text/javascript, */*; q=0.01',
            Referer: `${RUPEEVEST_ORIGIN}/Mutual-Fund-Holdings`,
          },
          signal: AbortSignal.timeout(15000),
        }),
      ]);

      if (!buyRes.ok || !sellRes.ok) {
        throw new Error(`RupeeVest manager flows returned HTTP ${buyRes.status}/${sellRes.status}`);
      }

      const buyJson = (await buyRes.json()) as { stock_compare_data?: RawCompareStockRow[] };
      const sellJson = (await sellRes.json()) as { stock_compare_data_1?: RawCompareStockRow[] };

      const mapRows = (rows: RawCompareStockRow[], absValue: boolean): MfManagerFlowItem[] =>
        (rows || [])
          .map((r) => {
            const fincode = Number(r.fincode) || 0;
            const idx = fincode > 0 ? stockIndex.byFincode.get(fincode) : undefined;
            const rawVal = Number(r.price_of_share_change) || 0;
            const rawQty = Number(r.no_of_share_change) || 0;
            const valCr = Math.round(((absValue ? Math.abs(rawVal) : rawVal) / 1e7) * 100) / 100;
            const qty = absValue ? Math.abs(rawQty) : rawQty;
            const day = String(r.day || '');
            return {
              fincode,
              ticker: idx?.ticker ?? null,
              companyName: String(r.compname || idx?.compname || '').trim(),
              sector: String(r.rv_sect_name || 'Unclassified').trim(),
              capClass: mapCapClassification(r.classification),
              disclosureDate: day,
              monthLabel: formatFlowMonthLabel(day),
              netQtyChange: Math.round(qty),
              approxValueCr: valCr,
            };
          })
          .filter((item) => item.companyName.length > 0 && item.approxValueCr > 0)
          .sort((a, b) => b.approxValueCr - a.approxValueCr);

      const attracting = mapRows(buyJson?.stock_compare_data ?? [], true);
      const sellingPressure = mapRows(sellJson?.stock_compare_data_1 ?? [], true);

      const sectorMap = new Map<string, MfManagerSectorSummary>();
      const ensureSec = (sec: string): MfManagerSectorSummary => {
        let cur = sectorMap.get(sec);
        if (!cur) {
          cur = { sector: sec, buyValueCr: 0, sellValueCr: 0, netValueCr: 0, buyCount: 0, sellCount: 0 };
          sectorMap.set(sec, cur);
        }
        return cur;
      };
      for (const item of attracting) {
        const s = ensureSec(item.sector);
        s.buyValueCr = Math.round((s.buyValueCr + item.approxValueCr) * 100) / 100;
        s.netValueCr = Math.round((s.netValueCr + item.approxValueCr) * 100) / 100;
        s.buyCount += 1;
      }
      for (const item of sellingPressure) {
        const s = ensureSec(item.sector);
        s.sellValueCr = Math.round((s.sellValueCr + item.approxValueCr) * 100) / 100;
        s.netValueCr = Math.round((s.netValueCr - item.approxValueCr) * 100) / 100;
        s.sellCount += 1;
      }
      const sectorNetSummary = Array.from(sectorMap.values()).sort(
        (a, b) => Math.abs(b.netValueCr) - Math.abs(a.netValueCr)
      );

      const disclosureDate = attracting[0]?.disclosureDate || sellingPressure[0]?.disclosureDate || '';
      const monthLabel = attracting[0]?.monthLabel || sellingPressure[0]?.monthLabel || 'Latest Month';
      const payload: MfManagerFlowsPayload = {
        monthLabel,
        disclosureDate,
        attracting,
        sellingPressure,
        sectorNetSummary,
        lastSyncedIso: new Date().toISOString(),
        usedFallbackCache: false,
      };

      const fetchedAt = Date.now();
      memoryManagerFlows = { fetchedAt, payload };
      try {
        ensureCacheDir();
        fs.writeFileSync(
          MANAGER_FLOWS_CACHE_FILE,
          JSON.stringify({ fetchedAt, payload }),
          'utf8'
        );
      } catch {
        // non-fatal
      }

      return payload;
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : String(err);
      console.error('[RupeeVest] Manager flows fetch failed:', errMsg);
      for (const filePath of [MANAGER_FLOWS_CACHE_FILE, BUNDLED_MANAGER_FLOWS_FILE]) {
        if (!fs.existsSync(filePath)) continue;
        try {
          const stale = JSON.parse(fs.readFileSync(filePath, 'utf8')) as {
            payload?: MfManagerFlowsPayload;
          };
          if (stale?.payload?.attracting?.length) {
            return {
              ...stale.payload,
              usedFallbackCache: true,
              liveError: errMsg,
            };
          }
        } catch {
          // ignore
        }
      }
      return {
        monthLabel: 'Unavailable',
        disclosureDate: '',
        attracting: [],
        sellingPressure: [],
        sectorNetSummary: [],
        lastSyncedIso: new Date().toISOString(),
        usedFallbackCache: true,
        liveError: errMsg,
      };
    } finally {
      inFlightManagerFlows = null;
    }
  })();

  return inFlightManagerFlows;
}

/**
 * Pure aggregator for Debt, Misc (Derivatives / Pref / MF Units), and Cash (TREPS / Reverse Repo / NCA)
 * holdings across hydrated MF portfolios — zero extra broker/RupeeVest API calls per query.
 */
export function computeAggregatedDebtHoldings(schemes: MutualFundScheme[]): MfDebtHoldingsPayload {
  const agg = (bucket: MfNonEquityHoldingRow['bucket']): MfDebtHoldingAggregateRow[] => {
    const map = new Map<
      string,
      {
        fincode: number;
        instrument: string;
        bucket: MfNonEquityHoldingRow['bucket'];
        holders: Array<{ schemeCode: string; schemeName: string; weightPct: number; valueCr: number }>;
        totalValueCr: number;
        prevValueCr: number;
        weightSum: number;
      }
    >();
    for (const s of schemes) {
      const list =
        bucket === 'DEBT'
          ? s.debtHoldings4m
          : bucket === 'MISC'
          ? s.miscHoldings4m
          : s.cashHoldings4m;
      if (!list || list.length === 0) continue;
      const aum = s.monthwiseAumCr?.[3] ?? s.aumCr ?? 0;
      const prevAum = s.monthwiseAumCr?.[2] ?? aum;
      for (const row of list) {
        const curWt = row.months[3] ?? 0;
        const prevWt = row.months[2] ?? 0;
        if (Math.abs(curWt) < 0.01 && Math.abs(prevWt) < 0.01) continue;
        const key = row.instrument.trim().toLowerCase();
        const valCr = round2((aum * curWt) / 100);
        const pValCr = round2((prevAum * prevWt) / 100);
        let rec = map.get(key);
        if (!rec) {
          rec = {
            fincode: row.fincode,
            instrument: row.instrument,
            bucket,
            holders: [],
            totalValueCr: 0,
            prevValueCr: 0,
            weightSum: 0,
          };
          map.set(key, rec);
        }
        rec.totalValueCr = round2(rec.totalValueCr + valCr);
        rec.prevValueCr = round2(rec.prevValueCr + pValCr);
        rec.weightSum += curWt;
        if (Math.abs(curWt) >= 0.01) {
          rec.holders.push({
            schemeCode: s.schemeCode,
            schemeName: s.schemeName,
            weightPct: curWt,
            valueCr: valCr,
          });
        }
      }
    }
    return Array.from(map.values())
      .map((r) => ({
        fincode: r.fincode,
        instrument: r.instrument,
        bucket: r.bucket,
        schemeCount: r.holders.length,
        totalValueCr: r.totalValueCr,
        prevValueCr: r.prevValueCr,
        delta1mCr: round2(r.totalValueCr - r.prevValueCr),
        avgWeightPct: r.holders.length > 0 ? round2(r.weightSum / r.holders.length) : 0,
        topHolders: [...r.holders].sort((a, b) => Math.abs(b.valueCr) - Math.abs(a.valueCr)).slice(0, 8),
      }))
      .sort((a, b) => Math.abs(b.totalValueCr) - Math.abs(a.totalValueCr));
  };

  const scanned = schemes.filter(
    (s) =>
      (s.debtHoldings4m?.length ?? 0) > 0 ||
      (s.miscHoldings4m?.length ?? 0) > 0 ||
      (s.cashHoldings4m?.length ?? 0) > 0
  );
  const disclosureMonth =
    scanned.find((s) => s.disclosureMonths?.[3] && s.disclosureMonths[3] !== 'Latest')?.disclosureMonths[3] ??
    'Latest';
  const debtItems = agg('DEBT');
  const miscItems = agg('MISC');
  const cashItems = agg('CASH');
  return {
    disclosureMonth,
    schemeCountScanned: scanned.length,
    debtItems,
    miscItems,
    cashItems,
    totalDebtCr: round1(debtItems.reduce((a, r) => a + r.totalValueCr, 0)),
    totalMiscCr: round1(miscItems.reduce((a, r) => a + r.totalValueCr, 0)),
    totalCashCr: round1(cashItems.reduce((a, r) => a + r.totalValueCr, 0)),
    lastSyncedIso: new Date().toISOString(),
  };
}

export { transformScreenerRow };
