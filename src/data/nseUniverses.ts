import type { ChartWatchlistItem, StockRecord } from '../types/market.ts';
import { getDisplaySector } from '../utils/stockDisplay.ts';

/**
 * Official NSE Nifty 50 constituents (includes both legacy & renamed NSE tickers
 * like ZOMATO/ETERNAL and JIOFIN/TRENT/BEL/INDIGO/MAXHEALTH so live NSE feeds
 * always resolve cleanly without missing names).
 */
export const NIFTY_50_TICKERS: readonly string[] = [
  'RELIANCE',
  'HDFCBANK',
  'BHARTIARTL',
  'TCS',
  'ICICIBANK',
  'SBIN',
  'INFY',
  'BAJFINANCE',
  'HINDUNILVR',
  'ITC',
  'LT',
  'HCLTECH',
  'M&M',
  'SUNPHARMA',
  'KOTAKBANK',
  'MARUTI',
  'AXISBANK',
  'ULTRACEMCO',
  'NTPC',
  'BAJAJFINSV',
  'TITAN',
  'ONGC',
  'ADANIPORTS',
  'ADANIENT',
  'POWERGRID',
  'BEL',
  'TATAMOTORS',
  'JSWSTEEL',
  'BAJAJ-AUTO',
  'COALINDIA',
  'NESTLEIND',
  'TATASTEEL',
  'GRASIM',
  'ASIANPAINT',
  'WIPRO',
  'TRENT',
  'EICHERMOT',
  'SBILIFE',
  'HDFCLIFE',
  'HINDALCO',
  'SHRIRAMFIN',
  'JIOFIN',
  'TECHM',
  'CIPLA',
  'DRREDDY',
  'APOLLOHOSP',
  'TATACONSUM',
  'ETERNAL',
  'ZOMATO',
  'INDIGO',
  'MAXHEALTH',
  'HEROMOTOCO',
  'INDUSINDBK',
  'BRITANNIA',
];

/**
 * Official NSE Equity Derivatives (F&O) eligible universe (224 liquid NSE stocks,
 * verified against live Upstox/Fyers NSE_FO masters as of 2026-12-31).
 */
export const NIFTY_FNO_TICKERS: readonly string[] = [
  '360ONE',
  'ABB',
  'ACUTAAS',
  'ADANIENSOL',
  'ADANIENT',
  'ADANIGREEN',
  'ADANIPORTS',
  'ADANIPOWER',
  'ABCAPITAL',
  'ALKEM',
  'AMBER',
  'AMBUJACEM',
  'ANANDRATHI',
  'ANGELONE',
  'APARINDS',
  'APLAPOLLO',
  'APOLLOHOSP',
  'ASHOKLEY',
  'ASIANPAINT',
  'ASTRAL',
  'ATHERENERG',
  'AUROPHARMA',
  'AUBANK',
  'DMART',
  'AXISBANK',
  'BAJAJ-AUTO',
  'BAJFINANCE',
  'BAJAJFINSV',
  'BANDHANBNK',
  'BANKBARODA',
  'BANKINDIA',
  'BDL',
  'BEL',
  'BHARATFORG',
  'BHEL',
  'BPCL',
  'BHARTIARTL',
  'BIOCON',
  'BLUESTARCO',
  'BOSCHLTD',
  'BRITANNIA',
  'BSE',
  'CGPOWER',
  'CANBK',
  'CDSL',
  'CHOLAFIN',
  'CIPLA',
  'CUB',
  'COALINDIA',
  'COCHINSHIP',
  'COFORGE',
  'COLPAL',
  'CAMS',
  'CONCOR',
  'COROMANDEL',
  'CROMPTON',
  'CUMMINSIND',
  'CUPID',
  'DLF',
  'DABUR',
  'DATAPATTNS',
  'DELHIVERY',
  'DIVISLAB',
  'DIXON',
  'DRREDDY',
  'ETERNAL',
  'EICHERMOT',
  'FORCEMOT',
  'NYKAA',
  'FORTIS',
  'GAIL',
  'GVT&D',
  'GMRAIRPORT',
  'GLENMARK',
  'GODFRYPHLP',
  'GODREJCP',
  'GODREJPROP',
  'GRASIM',
  'GROWW',
  'HCLTECH',
  'HBLENGINE',
  'HDFCAMC',
  'HDFCBANK',
  'HDFCLIFE',
  'HAVELLS',
  'HEROMOTOCO',
  'HINDALCO',
  'HAL',
  'HINDPETRO',
  'HINDUNILVR',
  'HINDZINC',
  'POWERINDIA',
  'HYUNDAI',
  'ICICIBANK',
  'ICICILIFE',
  'ICICIGI',
  'IDFCFIRSTB',
  'ITC',
  'INDIANB',
  'IOC',
  'IRFC',
  'INDUSTOWER',
  'INDUSINDBK',
  'NAUKRI',
  'INFY',
  'INDIGO',
  'JINDALSTEL',
  'JSWENERGY',
  'JSWSTEEL',
  'JIOFIN',
  'JUBLFOOD',
  'KEI',
  'KPITTECH',
  'KALYANKJIL',
  'KARURVYSYA',
  'KAYNES',
  'KFINTECH',
  'KOTAKBANK',
  'LTF',
  'LICHSGFIN',
  'LENSKART',
  'LLOYDSME',
  'LTM',
  'LT',
  'LAURUSLABS',
  'LICI',
  'LODHA',
  'LUPIN',
  'M&M',
  'MAHABANK',
  'MANAPPURAM',
  'MANKIND',
  'MARICO',
  'MARUTI',
  'MFSL',
  'MAXHEALTH',
  'MAZDOCK',
  'MOTILALOFS',
  'MPHASIS',
  'MCX',
  'MUTHOOTFIN',
  'NBCC',
  'NHPC',
  'NMDC',
  'NTPC',
  'NATIONALUM',
  'NAVINFLUOR',
  'NESTLEIND',
  'NAM-INDIA',
  'OBEROIRLTY',
  'ONGC',
  'OIL',
  'PAYTM',
  'OFSS',
  'POLICYBZR',
  'PGEL',
  'PIIND',
  'PNBHOUSING',
  'PAGEIND',
  'PATANJALI',
  'PERSISTENT',
  'PETRONET',
  'PIDILITIND',
  'POLYCAB',
  'PFC',
  'POWERGRID',
  'PREMIERENE',
  'PRESTIGE',
  'PNB',
  'RBLBANK',
  'RECLTD',
  'RADICO',
  'RVNL',
  'RELIANCE',
  'SAGILITY',
  'SBICARD',
  'SBILIFE',
  'SHREECEM',
  'SRF',
  'MOTHERSON',
  'SHRIRAMFIN',
  'ENRIN',
  'SIEMENS',
  'SOLARINDS',
  'SONACOMS',
  'SBIN',
  'SAIL',
  'SUNPHARMA',
  'SUPREMEIND',
  'SUZLON',
  'SWIGGY',
  'SYRMA',
  'TATACONSUM',
  'TDPOWERSYS',
  'TVSMOTOR',
  'TCS',
  'TATAELXSI',
  'TMPV',
  'TATAPOWER',
  'TATASTEEL',
  'TECHM',
  'FEDERALBNK',
  'INDHOTEL',
  'PHOENIXLTD',
  'TITAN',
  'TORNTPHARM',
  'TRENT',
  'TIINDIA',
  'UNOMINDA',
  'UPL',
  'UJJIVANSFB',
  'ULTRACEMCO',
  'UNIONBANK',
  'UNITDSPR',
  'VBL',
  'VEDL',
  'VMM',
  'IDEA',
  'VOLTAS',
  'WAAREEENER',
  'WIPRO',
  'WOCKPHARMA',
  'YESBANK',
  'ZYDUSLIFE',
];

export const INDEX_FNO_TICKERS: readonly string[] = [
  'NIFTY 50',
  'NIFTY',
  'BANK NIFTY',
  'BANKNIFTY',
  'NIFTY FIN SERVICE',
  'FINNIFTY',
  'NIFTY MIDCAP 100',
  'MIDCPNIFTY',
  'NIFTY NEXT 50',
  'NIFTYFPI',
  'NIFTY FPI 150',
];

export const NIFTY_50_SET = new Set<string>(NIFTY_50_TICKERS.map((t) => t.toUpperCase()));
export const NIFTY_FNO_SET = new Set<string>(NIFTY_FNO_TICKERS.map((t) => t.toUpperCase()));
export const INDEX_FNO_SET = new Set<string>(INDEX_FNO_TICKERS.map((t) => t.toUpperCase()));

let dynamicFnoSource = 'LOCAL_BASELINE';

export function setDynamicFnoTickers(tickers: string[], source?: string): void {
  if (!Array.isArray(tickers) || tickers.length === 0) return;
  NIFTY_FNO_SET.clear();
  for (const t of tickers) {
    const clean = t.trim().toUpperCase();
    if (clean) NIFTY_FNO_SET.add(clean);
  }
  if (source) dynamicFnoSource = source;
}

export function getDynamicFnoSource(): string {
  return dynamicFnoSource;
}

export function getDynamicFnoTickers(): string[] {
  return Array.from(NIFTY_FNO_SET).sort();
}

export function isNifty50Ticker(ticker: string): boolean {
  return NIFTY_50_SET.has(ticker.trim().toUpperCase());
}

export function isNiftyFnoTicker(ticker: string): boolean {
  return NIFTY_FNO_SET.has(ticker.trim().toUpperCase());
}

export function isIndexTicker(ticker: string): boolean {
  return INDEX_FNO_SET.has(ticker.trim().toUpperCase());
}

export interface SectorWatchlistSectionDef {
  id: string;
  title: string;
  symbols: string[];
}

/**
 * Live-verified NSE Broad & Sectoral Indices (all mapped in server CHART_INDEX_CATALOG
 * with 247+ daily OHLCV bars on Yahoo Finance).
 */
export const NSE_SECTOR_WATCHLIST_SECTIONS: SectorWatchlistSectionDef[] = [
  {
    id: 'sec_broad',
    title: 'BROAD MARKET & VOL',
    symbols: [
      'NIFTY 50',
      'NIFTY 100',
      'NIFTY 200',
      'NIFTY 500',
      'NIFTY MIDCAP 100',
      'NIFTY MIDCAP 50',
      'INDIA VIX',
    ],
  },
  {
    id: 'sec_bfsi',
    title: 'BANKING & FINANCIALS',
    symbols: ['BANK NIFTY', 'NIFTY FIN SERVICE', 'NIFTY PSU BANK'],
  },
  {
    id: 'sec_cyclicals',
    title: 'CYCLICALS, CAPEX & ENERGY',
    symbols: [
      'NIFTY AUTO',
      'NIFTY METAL',
      'NIFTY ENERGY',
      'NIFTY INFRA',
      'NIFTY REALTY',
      'NIFTY PSE',
    ],
  },
  {
    id: 'sec_defensives',
    title: 'TECH, PHARMA & CONSUMPTION',
    symbols: [
      'NIFTY IT',
      'NIFTY PHARMA',
      'NIFTY FMCG',
      'NIFTY CONSUMPTION',
      'NIFTY MNC',
    ],
  },
];

export function buildNseSectorsWatchlistItems(): ChartWatchlistItem[] {
  const items: ChartWatchlistItem[] = [];
  for (const sec of NSE_SECTOR_WATCHLIST_SECTIONS) {
    items.push({
      id: `nse_sec_hdr_${sec.id}`,
      kind: 'SECTION',
      sectionTitle: sec.title,
      collapsed: false,
    });
    for (const sym of sec.symbols) {
      items.push({
        id: `nse_sec_sym_${sym.replace(/\s+/g, '_')}`,
        kind: 'SYMBOL',
        symbol: sym,
      });
    }
  }
  return items;
}

/**
 * Maps NSE sectoral index symbols to keyword fragments matching our live
 * RRG sector names (`getDisplaySector`) so each sector index row can show
 * its live RRG quadrant badge (LEAD / IMP / WEAK / LAG).
 */
export const SECTOR_INDEX_RRG_KEYWORDS: Record<string, string[]> = {
  'BANK NIFTY': ['private bank', 'bank'],
  'NIFTY FIN SERVICE': ['financial services', 'nbfc', 'insurance'],
  'NIFTY PSU BANK': ['psu bank', 'public sector'],
  'NIFTY IT': ['information technology', 'it'],
  'NIFTY PHARMA': ['healthcare', 'pharma'],
  'NIFTY AUTO': ['automobile', 'auto'],
  'NIFTY FMCG': ['fast moving consumer', 'fmcg'],
  'NIFTY METAL': ['metals', 'metal'],
  'NIFTY ENERGY': ['oil gas', 'power', 'energy'],
  'NIFTY INFRA': ['capital goods', 'construction', 'infrastructure'],
  'NIFTY REALTY': ['realty', 'real estate'],
  'NIFTY CONSUMPTION': ['consumer durables', 'consumer services', 'fmcg'],
  'NIFTY PSE': ['power', 'oil gas', 'capital goods'],
};

/**
 * Groups an array of StockRecord items into collapsible Sector sections
 * sorted alphabetically by sector, with constituents ordered by Market Cap descending.
 */
export function buildSectorGroupedWatchlistItems(
  stocks: StockRecord[],
  idPrefix: string
): ChartWatchlistItem[] {
  const bySector = new Map<string, StockRecord[]>();
  for (const s of stocks) {
    const sec = getDisplaySector(s) || 'Other';
    const arr = bySector.get(sec);
    if (arr) arr.push(s);
    else bySector.set(sec, [s]);
  }

  const sortedSectors = Array.from(bySector.entries()).sort((a, b) =>
    a[0].localeCompare(b[0])
  );

  const items: ChartWatchlistItem[] = [];
  for (const [secName, members] of sortedSectors) {
    const ordered = [...members].sort((a, b) => b.marketCapCr - a.marketCapCr);
    items.push({
      id: `${idPrefix}_sec_${secName.replace(/[^a-zA-Z0-9]/g, '_')}`,
      kind: 'SECTION',
      sectionTitle: `${secName.toUpperCase()} (${ordered.length})`,
      collapsed: false,
    });
    for (const s of ordered) {
      items.push({
        id: `${idPrefix}_sym_${s.ticker}`,
        kind: 'SYMBOL',
        symbol: s.ticker,
      });
    }
  }
  return items;
}
