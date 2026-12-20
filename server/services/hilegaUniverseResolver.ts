import fs from 'node:fs';
import path from 'node:path';
import type { StockRecord } from '../../src/types/market.ts';
import { NIFTY_50_SET, NIFTY_FNO_SET } from '../../src/data/nseUniverses.ts';
import {
  getDynamicFnoUnderlyings,
  type FnoBrokerMeta,
} from './fnoInstrumentResolver.ts';
import { getExtendedAllNseStocks } from './liveMarketService.ts';
import type { HilegaUniverse } from './hilegaMilegaService.ts';

let cachedNifty500Set: Set<string> | null = null;

export function getNifty500ConstituentSet(): Set<string> {
  if (cachedNifty500Set) return cachedNifty500Set;
  try {
    const file = path.resolve(process.cwd(), 'server', 'data', 'nifty500-constituents.json');
    const raw = JSON.parse(fs.readFileSync(file, 'utf8')) as {
      constituents?: Array<{ ticker?: string }>;
    };
    const set = new Set<string>();
    for (const c of raw.constituents ?? []) {
      const t = String(c?.ticker ?? '').trim().toUpperCase();
      if (t) set.add(t);
    }
    if (set.size > 100) {
      cachedNifty500Set = set;
      return set;
    }
  } catch {
    // fallback handled by caller
  }
  return new Set<string>();
}

export function normalizeHilegaUniverse(raw: unknown): HilegaUniverse {
  const s = String(raw ?? '').trim().toUpperCase();
  if (s === 'NIFTY50' || s === 'NIFTY_50') return 'NIFTY50';
  if (s === 'FNO_ALL' || s === 'FNO' || s === 'NIFTY_FNO') return 'FNO_ALL';
  if (s === 'NIFTY_500' || s === 'NIFTY500') return 'NIFTY_500';
  if (s === 'ALL_NSE' || s === 'ENTIRE_NSE' || s === 'ALL') return 'ALL_NSE';
  return 'CUSTOM';
}

export async function resolveHilegaUniverseStocks(params: {
  baseStocks: StockRecord[];
  universe: HilegaUniverse;
  customTickers?: Set<string> | null;
  brokerMeta?: FnoBrokerMeta;
}): Promise<{ stocks: StockRecord[]; source: string }> {
  const baseByTicker = new Map(
    params.baseStocks.map((s) => [s.ticker.toUpperCase(), s])
  );

  if (params.customTickers && params.customTickers.size > 0) {
    const extended =
      params.universe === 'ALL_NSE'
        ? (await getExtendedAllNseStocks(params.baseStocks).catch(() => null))?.stocks ??
          params.baseStocks
        : params.baseStocks;
    const pool = extended.filter((s) =>
      params.customTickers!.has(s.ticker.toUpperCase())
    );
    return { stocks: pool, source: 'CUSTOM_TICKERS' };
  }

  switch (params.universe) {
    case 'NIFTY50': {
      const pool = params.baseStocks.filter((s) =>
        NIFTY_50_SET.has(s.ticker.toUpperCase())
      );
      return { stocks: pool, source: 'NIFTY_50_SET' };
    }
    case 'FNO_ALL': {
      const dyn = await getDynamicFnoUnderlyings(params.brokerMeta).catch(() => null);
      const tickerSet =
        dyn && dyn.tickers.length > 50
          ? new Set(dyn.tickers.map((t) => t.trim().toUpperCase()))
          : NIFTY_FNO_SET;
      const pool = params.baseStocks.filter((s) =>
        tickerSet.has(s.ticker.toUpperCase())
      );
      // Include any dynamic F&O stock missing from baseStocks if present in All-NSE cache
      if (dyn && pool.length < dyn.tickers.length - 10) {
        const ext = await getExtendedAllNseStocks(params.baseStocks).catch(() => null);
        if (ext) {
          const seen = new Set(pool.map((s) => s.ticker.toUpperCase()));
          for (const s of ext.stocks) {
            const t = s.ticker.toUpperCase();
            if (tickerSet.has(t) && !seen.has(t)) {
              pool.push(s);
              seen.add(t);
            }
          }
        }
      }
      return {
        stocks: pool.length > 0 ? pool : params.baseStocks.filter((s) => NIFTY_FNO_SET.has(s.ticker.toUpperCase())),
        source: dyn?.source ?? 'NIFTY_FNO_FALLBACK',
      };
    }
    case 'NIFTY_500': {
      const n500Set = getNifty500ConstituentSet();
      if (n500Set.size > 100) {
        const pool = params.baseStocks.filter((s) =>
          n500Set.has(s.ticker.toUpperCase())
        );
        return {
          stocks: pool.length > 100 ? pool : params.baseStocks.slice(0, 500),
          source: 'NIFTY_500_CONSTITUENTS',
        };
      }
      return { stocks: params.baseStocks.slice(0, 500), source: 'BASE_DATASET' };
    }
    case 'ALL_NSE': {
      const ext = await getExtendedAllNseStocks(params.baseStocks).catch(() => null);
      if (ext && ext.stocks.length > 0) {
        return { stocks: ext.stocks, source: 'ALL_NSE_EXTENDED' };
      }
      return { stocks: params.baseStocks, source: 'BASE_FALLBACK' };
    }
    default: {
      // Preserve existing base stocks without dropping custom additions
      const seen = new Set<string>();
      const out: StockRecord[] = [];
      for (const s of baseByTicker.values()) {
        const t = s.ticker.toUpperCase();
        if (!seen.has(t)) {
          seen.add(t);
          out.push(s);
        }
      }
      return { stocks: out, source: 'BASE_DATASET' };
    }
  }
}

export async function getHilegaUniverseCounts(params: {
  baseStocks: StockRecord[];
  brokerMeta?: FnoBrokerMeta;
}): Promise<Record<'NIFTY50' | 'FNO_ALL' | 'NIFTY_500' | 'ALL_NSE', number>> {
  const [fno, ext] = await Promise.all([
    getDynamicFnoUnderlyings(params.brokerMeta).catch(() => null),
    getExtendedAllNseStocks(params.baseStocks).catch(() => null),
  ]);
  const n500Set = getNifty500ConstituentSet();
  const n50Count = params.baseStocks.filter((s) =>
    NIFTY_50_SET.has(s.ticker.toUpperCase())
  ).length;
  const fnoSet =
    fno && fno.tickers.length > 50
      ? new Set(fno.tickers.map((t) => t.trim().toUpperCase()))
      : NIFTY_FNO_SET;
  const allPool = ext?.stocks ?? params.baseStocks;
  const fnoCount = allPool.filter((s) => fnoSet.has(s.ticker.toUpperCase())).length;
  const n500Count =
    n500Set.size > 100
      ? params.baseStocks.filter((s) => n500Set.has(s.ticker.toUpperCase())).length
      : Math.min(500, params.baseStocks.length);

  return {
    NIFTY50: n50Count || NIFTY_50_SET.size,
    FNO_ALL: fnoCount || fnoSet.size,
    NIFTY_500: n500Count,
    ALL_NSE: allPool.length,
  };
}
