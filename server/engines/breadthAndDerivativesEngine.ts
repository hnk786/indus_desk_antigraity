import type { FiiDiiSession, StockRecord } from '../../src/types/market.ts';

export type BreadthRegime =
  | 'STRONG_BULL'
  | 'CONSTRUCTIVE'
  | 'NEUTRAL'
  | 'DISTRIBUTION'
  | 'CAPITULATION';

export interface MarketBreadthInternals {
  totalStocks: number;
  advancers: number;
  decliners: number;
  unchanged: number;
  adRatio: number;
  above50DmaCount: number;
  above50DmaPct: number;
  above200DmaCount: number;
  above200DmaPct: number;
  near52wHighCount: number;
  near52wLowCount: number;
  highLowSpread: number;
  regime: BreadthRegime;
}

export interface DerivativesPositioningPulse {
  asOfLabel: string;
  fiiIndexFutCr: number;
  fiiIndexOptCr: number;
  fiiStockFutCr: number;
  fiiStockOptCr: number;
  netFiiDerivCr: number;
  stance: 'RISK_ON_BULLISH' | 'HEDGED_NEUTRAL' | 'DEFENSIVE_BEARISH';
}

export interface NseOptionChainPulse {
  symbol: string;
  spotPrice: number | null;
  pcrOi: number | null;
  maxPainStrike: number | null;
  totalCallOi: number;
  totalPutOi: number;
  fetchedAtIso: string;
}

function round1(v: number): number {
  return Math.round(v * 10) / 10;
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

/**
 * Computes institutional Nifty 500 breadth internals (DMA participation, A/D ratio,
 * 52W High/Low leadership, and overall market breadth regime).
 */
export function computeMarketBreadthInternals(stocks: StockRecord[]): MarketBreadthInternals {
  const total = stocks.length;
  if (total === 0) {
    return {
      totalStocks: 0,
      advancers: 0,
      decliners: 0,
      unchanged: 0,
      adRatio: 1,
      above50DmaCount: 0,
      above50DmaPct: 0,
      above200DmaCount: 0,
      above200DmaPct: 0,
      near52wHighCount: 0,
      near52wLowCount: 0,
      highLowSpread: 0,
      regime: 'NEUTRAL',
    };
  }

  let advancers = 0;
  let decliners = 0;
  let unchanged = 0;
  let above50 = 0;
  let above200 = 0;
  let nearHigh = 0;
  let nearLow = 0;

  for (const s of stocks) {
    if (s.change1dPct > 0.05) advancers++;
    else if (s.change1dPct < -0.05) decliners++;
    else unchanged++;

    if (s.above50Dma) above50++;
    if (s.above200Dma) above200++;

    if (s.high52w > 0 && s.cmp >= s.high52w * 0.95) nearHigh++;
    if (s.low52w > 0 && s.cmp <= s.low52w * 1.05) nearLow++;
  }

  const above50DmaPct = round1((above50 / total) * 100);
  const above200DmaPct = round1((above200 / total) * 100);
  const adRatio = round2(decliners > 0 ? advancers / decliners : advancers > 0 ? 5 : 1);
  const highLowSpread = nearHigh - nearLow;

  let regime: BreadthRegime = 'NEUTRAL';
  if (above50DmaPct >= 68 && above200DmaPct >= 65 && highLowSpread >= 0) {
    regime = 'STRONG_BULL';
  } else if (above50DmaPct >= 52 && above200DmaPct >= 50) {
    regime = 'CONSTRUCTIVE';
  } else if (above50DmaPct <= 25 && above200DmaPct <= 35) {
    regime = 'CAPITULATION';
  } else if (above50DmaPct < 42 || highLowSpread < -25) {
    regime = 'DISTRIBUTION';
  }

  return {
    totalStocks: total,
    advancers,
    decliners,
    unchanged,
    adRatio,
    above50DmaCount: above50,
    above50DmaPct,
    above200DmaCount: above200,
    above200DmaPct,
    near52wHighCount: nearHigh,
    near52wLowCount: nearLow,
    highLowSpread,
    regime,
  };
}

/**
 * Summarizes latest FII derivatives flows across Index Futures, Index Options,
 * and Stock Futures from the FII/DII session feed.
 */
export function computeDerivativesPositioningPulse(
  flows: FiiDiiSession[]
): DerivativesPositioningPulse | null {
  if (!flows || flows.length === 0) return null;
  const latest = flows[flows.length - 1];
  const fiiIndexFutCr = Math.round(latest.fiiIndexFutCr ?? 0);
  const fiiIndexOptCr = Math.round(latest.fiiIndexOptCr ?? 0);
  const fiiStockFutCr = Math.round(latest.fiiStockFutCr ?? 0);
  const fiiStockOptCr = Math.round(latest.fiiStockOptCr ?? 0);
  const netFiiDerivCr = fiiIndexFutCr + fiiStockFutCr;

  let stance: DerivativesPositioningPulse['stance'] = 'HEDGED_NEUTRAL';
  if (fiiIndexFutCr > 400 && netFiiDerivCr > 500) stance = 'RISK_ON_BULLISH';
  else if (fiiIndexFutCr < -400 && netFiiDerivCr < -500) stance = 'DEFENSIVE_BEARISH';

  return {
    asOfLabel: latest.label || latest.date,
    fiiIndexFutCr,
    fiiIndexOptCr,
    fiiStockFutCr,
    fiiStockOptCr,
    netFiiDerivCr,
    stance,
  };
}

const optionChainCache = new Map<string, { expiresAt: number; data: NseOptionChainPulse | null }>();

/**
 * Best-effort public NSE index option chain summary (PCR & Max Pain) with 15-min cache.
 * Returns null gracefully if NSE blocks datacenter/cloud IPs.
 */
export async function fetchNseIndexOptionChainPulse(
  symbol: 'NIFTY' | 'BANKNIFTY' = 'NIFTY'
): Promise<NseOptionChainPulse | null> {
  const cached = optionChainCache.get(symbol);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.data;
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const res = await fetch(
      `https://www.nseindia.com/api/option-chain-indices?symbol=${encodeURIComponent(symbol)}`,
      {
        signal: controller.signal,
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
          Accept: 'application/json',
          Referer: 'https://www.nseindia.com/option-chain',
        },
      }
    );
    clearTimeout(timer);
    if (!res.ok) {
      optionChainCache.set(symbol, { expiresAt: Date.now() + 10 * 60_000, data: null });
      return null;
    }

    const json = (await res.json()) as {
      records?: {
        underlyingValue?: number;
        data?: Array<{
          strikePrice?: number;
          CE?: { openInterest?: number };
          PE?: { openInterest?: number };
        }>;
      };
    };

    const rows = json.records?.data ?? [];
    if (rows.length === 0) return null;

    let totalCallOi = 0;
    let totalPutOi = 0;
    const strikeMap = new Map<number, { ceOi: number; peOi: number }>();

    for (const r of rows) {
      if (typeof r.strikePrice !== 'number') continue;
      const ceOi = r.CE?.openInterest ?? 0;
      const peOi = r.PE?.openInterest ?? 0;
      totalCallOi += ceOi;
      totalPutOi += peOi;
      const prev = strikeMap.get(r.strikePrice) ?? { ceOi: 0, peOi: 0 };
      strikeMap.set(r.strikePrice, { ceOi: prev.ceOi + ceOi, peOi: prev.peOi + peOi });
    }

    const strikes = Array.from(strikeMap.keys()).sort((a, b) => a - b);
    let maxPainStrike: number | null = null;
    let minPainVal = Infinity;

    for (const candidate of strikes) {
      let pain = 0;
      for (const [k, v] of strikeMap.entries()) {
        if (candidate > k) pain += (candidate - k) * v.ceOi;
        if (candidate < k) pain += (k - candidate) * v.peOi;
      }
      if (pain < minPainVal) {
        minPainVal = pain;
        maxPainStrike = candidate;
      }
    }

    const pulse: NseOptionChainPulse = {
      symbol,
      spotPrice: json.records?.underlyingValue ?? null,
      pcrOi: totalCallOi > 0 ? round2(totalPutOi / totalCallOi) : null,
      maxPainStrike,
      totalCallOi,
      totalPutOi,
      fetchedAtIso: new Date().toISOString(),
    };

    optionChainCache.set(symbol, { expiresAt: Date.now() + 15 * 60_000, data: pulse });
    return pulse;
  } catch {
    optionChainCache.set(symbol, { expiresAt: Date.now() + 10 * 60_000, data: null });
    return null;
  }
}
