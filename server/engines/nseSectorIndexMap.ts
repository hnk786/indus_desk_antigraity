import type { ChartOhlcvBar } from '../../src/types/market.ts';

export interface CanonicalSectorIndexSpec {
  sectorKey: string;
  displaySector: string;
  indexSymbol: string;
  yahooSymbol: string;
  fyersSymbol: string;
}

/**
 * 11 Canonical NSE Sectoral Indices (1:1 per distinct sector so BFSI never claims
 * multiple Top-2 / Bottom-2 slots on its own).
 */
export const CANONICAL_SECTOR_INDICES: CanonicalSectorIndexSpec[] = [
  {
    sectorKey: 'Financial Services',
    displaySector: 'Banking & Finance',
    indexSymbol: 'BANK NIFTY',
    yahooSymbol: '^NSEBANK',
    fyersSymbol: 'NSE:NIFTYBANK-INDEX',
  },
  {
    sectorKey: 'Information Technology',
    displaySector: 'IT Services',
    indexSymbol: 'NIFTY IT',
    yahooSymbol: '^CNXIT',
    fyersSymbol: 'NSE:CNXIT-INDEX',
  },
  {
    sectorKey: 'Automobile and Auto Components',
    displaySector: 'Auto & Ancillaries',
    indexSymbol: 'NIFTY AUTO',
    yahooSymbol: '^CNXAUTO',
    fyersSymbol: 'NSE:CNXAUTO-INDEX',
  },
  {
    sectorKey: 'Healthcare',
    displaySector: 'Pharma & Healthcare',
    indexSymbol: 'NIFTY PHARMA',
    yahooSymbol: '^CNXPHARMA',
    fyersSymbol: 'NSE:CNXPHARMA-INDEX',
  },
  {
    sectorKey: 'Metals & Mining',
    displaySector: 'Metals & Mining',
    indexSymbol: 'NIFTY METAL',
    yahooSymbol: '^CNXMETAL',
    fyersSymbol: 'NSE:CNXMETAL-INDEX',
  },
  {
    sectorKey: 'Fast Moving Consumer Goods',
    displaySector: 'FMCG',
    indexSymbol: 'NIFTY FMCG',
    yahooSymbol: '^CNXFMCG',
    fyersSymbol: 'NSE:CNXFMCG-INDEX',
  },
  {
    sectorKey: 'Oil, Gas & Consumable Fuels',
    displaySector: 'Energy & Oil',
    indexSymbol: 'NIFTY ENERGY',
    yahooSymbol: '^CNXENERGY',
    fyersSymbol: 'NSE:CNXENERGY-INDEX',
  },
  {
    sectorKey: 'Capital Goods',
    displaySector: 'Infra & Capital Goods',
    indexSymbol: 'NIFTY INFRA',
    yahooSymbol: '^CNXINFRA',
    fyersSymbol: 'NSE:CNXINFRA-INDEX',
  },
  {
    sectorKey: 'Realty',
    displaySector: 'Realty',
    indexSymbol: 'NIFTY REALTY',
    yahooSymbol: '^CNXREALTY',
    fyersSymbol: 'NSE:CNXREALTY-INDEX',
  },
  {
    sectorKey: 'Consumer Durables',
    displaySector: 'Consumption & Durables',
    indexSymbol: 'NIFTY CONSUMPTION',
    yahooSymbol: '^CNXCONSUM',
    fyersSymbol: 'NSE:CNXCONSUMPTION-INDEX',
  },
  {
    sectorKey: 'Media, Entertainment & Publication',
    displaySector: 'Media',
    indexSymbol: 'NIFTY MEDIA',
    yahooSymbol: '^CNXMEDIA',
    fyersSymbol: 'NSE:CNXMEDIA-INDEX',
  },
];

const BY_SECTOR_LOWER = new Map<string, CanonicalSectorIndexSpec>(
  CANONICAL_SECTOR_INDICES.map((s) => [s.sectorKey.toLowerCase(), s])
);

const SECTOR_ALIASES: Array<[RegExp, string]> = [
  [/bank|financ|nbfc|insur|brok|bfsi|amc|card/i, 'Financial Services'],
  [/information\s*tech|software|\bit\b|tech/i, 'Information Technology'],
  [/auto|vehicle|tyre|mobility/i, 'Automobile and Auto Components'],
  [/pharma|health|hospital|diagnost|biotech|med/i, 'Healthcare'],
  [/metal|mining|steel|alumin|copper|zinc/i, 'Metals & Mining'],
  [/fmcg|fast\s*moving|staple|beverage|tobacco/i, 'Fast Moving Consumer Goods'],
  [/oil|gas|energy|power|utilit|petro|coal|renew/i, 'Oil, Gas & Consumable Fuels'],
  [/capital\s*good|infra|construct|cement|engineer|defence|aerospace|telecom|port|rail|logis/i, 'Capital Goods'],
  [/realty|real\s*estate|housing/i, 'Realty'],
  [/consum|retail|textile|apparel|jewel|hotel|hospitalit|leisure|aviation|chemical/i, 'Consumer Durables'],
  [/media|entertain|broadcast|publish/i, 'Media, Entertainment & Publication'],
];

const TICKER_SECTOR_OVERRIDE: Record<string, string> = {
  RELIANCE: 'Oil, Gas & Consumable Fuels',
  ONGC: 'Oil, Gas & Consumable Fuels',
  BPCL: 'Oil, Gas & Consumable Fuels',
  IOC: 'Oil, Gas & Consumable Fuels',
  NTPC: 'Oil, Gas & Consumable Fuels',
  POWERGRID: 'Oil, Gas & Consumable Fuels',
  COALINDIA: 'Oil, Gas & Consumable Fuels',
  GAIL: 'Oil, Gas & Consumable Fuels',
  TATAPOWER: 'Oil, Gas & Consumable Fuels',
  ADANIGREEN: 'Oil, Gas & Consumable Fuels',
  ADANIENSOL: 'Oil, Gas & Consumable Fuels',
  HDFCBANK: 'Financial Services',
  ICICIBANK: 'Financial Services',
  SBIN: 'Financial Services',
  AXISBANK: 'Financial Services',
  KOTAKBANK: 'Financial Services',
  INDUSINDBK: 'Financial Services',
  BAJFINANCE: 'Financial Services',
  BAJAJFINSV: 'Financial Services',
  JIOFIN: 'Financial Services',
  TCS: 'Information Technology',
  INFY: 'Information Technology',
  WIPRO: 'Information Technology',
  HCLTECH: 'Information Technology',
  TECHM: 'Information Technology',
  LTIM: 'Information Technology',
  MARUTI: 'Automobile and Auto Components',
  'M&M': 'Automobile and Auto Components',
  'BAJAJ-AUTO': 'Automobile and Auto Components',
  EICHERMOT: 'Automobile and Auto Components',
  HEROMOTOCO: 'Automobile and Auto Components',
  TMPV: 'Automobile and Auto Components',
  SUNPHARMA: 'Healthcare',
  DRREDDY: 'Healthcare',
  CIPLA: 'Healthcare',
  DIVISLAB: 'Healthcare',
  APOLLOHOSP: 'Healthcare',
  HINDALCO: 'Metals & Mining',
  TATASTEEL: 'Metals & Mining',
  JSWSTEEL: 'Metals & Mining',
  VEDL: 'Metals & Mining',
  JINDALSTEL: 'Metals & Mining',
  HINDUNILVR: 'Fast Moving Consumer Goods',
  ITC: 'Fast Moving Consumer Goods',
  NESTLEIND: 'Fast Moving Consumer Goods',
  BRITANNIA: 'Fast Moving Consumer Goods',
  TATACONSUM: 'Fast Moving Consumer Goods',
  LT: 'Capital Goods',
  BHARTIARTL: 'Capital Goods',
  ADANIPORTS: 'Capital Goods',
  ULTRACEMCO: 'Capital Goods',
  GRASIM: 'Capital Goods',
  HAL: 'Capital Goods',
  BEL: 'Capital Goods',
  DLF: 'Realty',
  GODREJPROP: 'Realty',
  OBEROIRLTY: 'Realty',
  PRESTIGE: 'Realty',
  TITAN: 'Consumer Durables',
  ASIANPAINT: 'Consumer Durables',
  TRENT: 'Consumer Durables',
  INDIGO: 'Consumer Durables',
};

/**
 * Automatically maps any stock's NSE sector string (or index name) to its canonical
 * NSE Sector Index specification for Altron ★7 context & Top-2/Bottom-2 cohort tracking.
 */
export function resolveSectorIndexForStock(
  sector: string | null | undefined,
  ticker?: string | null
): CanonicalSectorIndexSpec | null {
  const cleanedTicker = (ticker ?? '').trim().toUpperCase();
  if (cleanedTicker) {
    const directIdx = CANONICAL_SECTOR_INDICES.find(
      (s) => s.indexSymbol === cleanedTicker || s.yahooSymbol.toUpperCase() === cleanedTicker
    );
    if (directIdx) return directIdx;

    const overrideSectorKey = TICKER_SECTOR_OVERRIDE[cleanedTicker];
    if (overrideSectorKey) {
      const overridden = BY_SECTOR_LOWER.get(overrideSectorKey.toLowerCase());
      if (overridden) return overridden;
    }
  }

  const rawSector = (sector ?? '').trim();
  if (!rawSector) return null;

  const exact = BY_SECTOR_LOWER.get(rawSector.toLowerCase());
  if (exact) return exact;

  for (const [rx, key] of SECTOR_ALIASES) {
    if (rx.test(rawSector)) {
      return BY_SECTOR_LOWER.get(key.toLowerCase()) ?? null;
    }
  }
  return null;
}

export interface SectorRankEntry {
  indexSymbol: string;
  sectorKey: string;
  displaySector: string;
  intradayPct: number;
  rank: number; // 1 = strongest bullish, N = weakest bearish
  totalRanked: number;
  isTop2Bullish: boolean;
  isBottom2Bearish: boolean;
}

export interface TimestampSectorRankMap {
  byIndexSymbol: Map<string, SectorRankEntry>;
  top2Bullish: SectorRankEntry[];
  bottom2Bearish: SectorRankEntry[];
}

function getIstDayStr(tsMs: number): string {
  const ist = new Date(tsMs + 330 * 60 * 1000);
  const y = ist.getUTCFullYear();
  const m = String(ist.getUTCMonth() + 1).padStart(2, '0');
  const d = String(ist.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Computes zero-lookahead point-in-time sector strength rankings at every 15m bar timestamp.
 * Uses strictly intraday `% return from that day's open` known at timestamp `ts`, so entries
 * only see the live Top-2 Bullish / Bottom-2 Bearish sectors available at the moment of trade.
 */
export function computeSectorRankingsByTimestamp(
  sectorBarsBySymbol: Map<string, ChartOhlcvBar[]>
): Map<number, TimestampSectorRankMap> {
  // Precompute (timestamp -> intradayPctFromDayOpen) per canonical sector
  const perSectorPctByTs = new Map<string, Map<number, number>>();
  const allTimestamps = new Set<number>();

  for (const spec of CANONICAL_SECTOR_INDICES) {
    const bars = sectorBarsBySymbol.get(spec.indexSymbol);
    if (!bars || bars.length === 0) continue;

    const tsMap = new Map<number, number>();
    let curDay = '';
    let dayOpen = 0;

    for (const b of bars) {
      const day = getIstDayStr(b.timestamp);
      if (day !== curDay) {
        curDay = day;
        dayOpen = b.open > 0 ? b.open : b.close;
      }
      const pct = dayOpen > 0 ? ((b.close - dayOpen) / dayOpen) * 100 : 0;
      tsMap.set(b.timestamp, pct);
      allTimestamps.add(b.timestamp);
    }

    perSectorPctByTs.set(spec.indexSymbol, tsMap);
  }

  const out = new Map<number, TimestampSectorRankMap>();
  const sortedTs = Array.from(allTimestamps).sort((a, b) => a - b);

  // Track last known intraday return for the current IST day per sector so slightly misaligned bars still rank
  let activeDay = '';
  const latestDayPct = new Map<string, number>();

  for (const ts of sortedTs) {
    const day = getIstDayStr(ts);
    if (day !== activeDay) {
      activeDay = day;
      latestDayPct.clear();
    }

    const rows: Array<{ spec: CanonicalSectorIndexSpec; intradayPct: number }> = [];
    for (const spec of CANONICAL_SECTOR_INDICES) {
      const tsMap = perSectorPctByTs.get(spec.indexSymbol);
      if (!tsMap) continue;
      const exactPct = tsMap.get(ts);
      if (typeof exactPct === 'number' && Number.isFinite(exactPct)) {
        latestDayPct.set(spec.indexSymbol, exactPct);
      }
      const curPct = latestDayPct.get(spec.indexSymbol);
      if (typeof curPct === 'number' && Number.isFinite(curPct)) {
        rows.push({ spec, intradayPct: curPct });
      }
    }

    if (rows.length === 0) continue;

    rows.sort((a, b) => b.intradayPct - a.intradayPct);
    const totalRanked = rows.length;
    const byIndexSymbol = new Map<string, SectorRankEntry>();
    const rankedList: SectorRankEntry[] = rows.map((row, idx) => {
      const rank = idx + 1;
      const entry: SectorRankEntry = {
        indexSymbol: row.spec.indexSymbol,
        sectorKey: row.spec.sectorKey,
        displaySector: row.spec.displaySector,
        intradayPct: Number(row.intradayPct.toFixed(3)),
        rank,
        totalRanked,
        isTop2Bullish: rank <= 2,
        isBottom2Bearish: rank >= Math.max(1, totalRanked - 1),
      };
      byIndexSymbol.set(row.spec.indexSymbol, entry);
      return entry;
    });

    out.set(ts, {
      byIndexSymbol,
      top2Bullish: rankedList.slice(0, 2),
      bottom2Bearish: rankedList.slice(-2).reverse(),
    });
  }

  return out;
}
