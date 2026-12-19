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

export interface NseOptionChainStrikePulse {
  strike: number;
  ce: { oi: number; chgOi: number; ltp?: number; iv?: number };
  pe: { oi: number; chgOi: number; ltp?: number; iv?: number };
}

export interface NseOptionChainPulse {
  symbol: string;
  spotPrice: number | null;
  pcrOi: number | null;
  maxPainStrike: number | null;
  totalCallOi: number;
  totalPutOi: number;
  expiryIso?: string;
  rows?: NseOptionChainStrikePulse[];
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
        expiryDates?: string[];
        data?: Array<{
          strikePrice?: number;
          expiryDate?: string;
          CE?: { openInterest?: number; changeinOpenInterest?: number; lastPrice?: number; impliedVolatility?: number };
          PE?: { openInterest?: number; changeinOpenInterest?: number; lastPrice?: number; impliedVolatility?: number };
        }>;
      };
    };

    const allRows = json.records?.data ?? [];
    if (allRows.length === 0) return null;

    const nearestExpiry = json.records?.expiryDates?.[0];
    const rows = nearestExpiry
      ? allRows.filter((r) => !r.expiryDate || r.expiryDate === nearestExpiry)
      : allRows;

    let totalCallOi = 0;
    let totalPutOi = 0;
    const strikeMap = new Map<
      number,
      { ceOi: number; peOi: number; ceChg: number; peChg: number; ceLtp?: number; peLtp?: number; ceIv?: number; peIv?: number }
    >();

    for (const r of rows) {
      if (typeof r.strikePrice !== 'number') continue;
      const ceOi = r.CE?.openInterest ?? 0;
      const peOi = r.PE?.openInterest ?? 0;
      const ceChg = r.CE?.changeinOpenInterest ?? 0;
      const peChg = r.PE?.changeinOpenInterest ?? 0;
      totalCallOi += ceOi;
      totalPutOi += peOi;
      const prev = strikeMap.get(r.strikePrice) ?? { ceOi: 0, peOi: 0, ceChg: 0, peChg: 0 };
      strikeMap.set(r.strikePrice, {
        ceOi: prev.ceOi + ceOi,
        peOi: prev.peOi + peOi,
        ceChg: prev.ceChg + ceChg,
        peChg: prev.peChg + peChg,
        ceLtp: r.CE?.lastPrice ?? prev.ceLtp,
        peLtp: r.PE?.lastPrice ?? prev.peLtp,
        ceIv: r.CE?.impliedVolatility ?? prev.ceIv,
        peIv: r.PE?.impliedVolatility ?? prev.peIv,
      });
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

    const strikeRows: NseOptionChainStrikePulse[] = strikes.map((strike) => {
      const v = strikeMap.get(strike)!;
      return {
        strike,
        ce: { oi: v.ceOi, chgOi: v.ceChg, ltp: v.ceLtp, iv: v.ceIv },
        pe: { oi: v.peOi, chgOi: v.peChg, ltp: v.peLtp, iv: v.peIv },
      };
    });

    const pulse: NseOptionChainPulse = {
      symbol,
      spotPrice: json.records?.underlyingValue ?? null,
      pcrOi: totalCallOi > 0 ? round2(totalPutOi / totalCallOi) : null,
      maxPainStrike,
      totalCallOi,
      totalPutOi,
      expiryIso: nearestExpiry,
      rows: strikeRows,
      fetchedAtIso: new Date().toISOString(),
    };

    optionChainCache.set(symbol, { expiresAt: Date.now() + 5 * 60_000, data: pulse });
    return pulse;
  } catch {
    optionChainCache.set(symbol, { expiresAt: Date.now() + 5 * 60_000, data: null });
    return null;
  }
}

/**
 * Best-effort public BSE SENSEX option chain summary with 5-min cache.
 * Returns null gracefully if BSE blocks datacenter/cloud IPs.
 */
export async function fetchSensexPublicOptionChainPulse(): Promise<NseOptionChainPulse | null> {
  const cacheKey = 'SENSEX_BSE';
  const cached = optionChainCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.data;
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const expRes = await fetch(
      'https://api.bseindia.com/BseIndiaAPI/api/DDL_ExpiryDate/w?ProductType=IO&scrip_cd=1',
      {
        signal: controller.signal,
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
          Accept: 'application/json',
          Referer: 'https://www.bseindia.com/',
        },
      }
    );
    if (!expRes.ok) {
      clearTimeout(timer);
      optionChainCache.set(cacheKey, { expiresAt: Date.now() + 10 * 60_000, data: null });
      return null;
    }
    const expJson = (await expRes.json()) as { Table1?: Array<{ ExpiryDate?: string }> };
    const nearestExpiry = expJson?.Table1?.[0]?.ExpiryDate;
    if (!nearestExpiry) {
      clearTimeout(timer);
      optionChainCache.set(cacheKey, { expiresAt: Date.now() + 10 * 60_000, data: null });
      return null;
    }

    const ocRes = await fetch(
      `https://api.bseindia.com/BseIndiaAPI/api/DerivOptionChain_New/w?Expiry=${encodeURIComponent(nearestExpiry)}&scrip_cd=1&strPrice=0`,
      {
        signal: controller.signal,
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
          Accept: 'application/json',
          Referer: 'https://www.bseindia.com/',
        },
      }
    );
    clearTimeout(timer);
    if (!ocRes.ok) {
      optionChainCache.set(cacheKey, { expiresAt: Date.now() + 10 * 60_000, data: null });
      return null;
    }

    const ocJson = (await ocRes.json()) as {
      Table?: Array<{
        Strike_Price?: number | string;
        C_Open_Interest?: number | string;
        Open_Interest?: number | string;
        C_Absolute_Change_OI?: number | string;
        Absolute_Change_OI?: number | string;
        C_Last_Trd_Price?: number | string;
        Last_Trd_Price?: number | string;
        UlaValue?: number | string;
      }>;
    };
    const rawRows = ocJson?.Table ?? [];
    if (rawRows.length === 0) {
      optionChainCache.set(cacheKey, { expiresAt: Date.now() + 10 * 60_000, data: null });
      return null;
    }

    const parseNum = (v: unknown): number => {
      if (typeof v === 'number') return Number.isFinite(v) ? v : 0;
      if (typeof v === 'string') {
        const n = Number(v.replace(/,/g, '').trim());
        return Number.isFinite(n) ? n : 0;
      }
      return 0;
    };

    let spotPrice: number | null = null;
    let totalCallOi = 0;
    let totalPutOi = 0;
    const strikeRows: NseOptionChainStrikePulse[] = [];

    for (const r of rawRows) {
      const strike = parseNum(r.Strike_Price);
      if (strike <= 0) continue;
      if (spotPrice === null) {
        const u = parseNum(r.UlaValue);
        if (u > 1000) spotPrice = u;
      }
      const ceOi = parseNum(r.C_Open_Interest);
      const peOi = parseNum(r.Open_Interest);
      const ceChg = parseNum(r.C_Absolute_Change_OI);
      const peChg = parseNum(r.Absolute_Change_OI);
      totalCallOi += ceOi;
      totalPutOi += peOi;
      strikeRows.push({
        strike,
        ce: { oi: ceOi, chgOi: ceChg, ltp: parseNum(r.C_Last_Trd_Price) || undefined },
        pe: { oi: peOi, chgOi: peChg, ltp: parseNum(r.Last_Trd_Price) || undefined },
      });
    }

    if (strikeRows.length === 0) return null;
    strikeRows.sort((a, b) => a.strike - b.strike);

    let maxPainStrike: number | null = null;
    let minPain = Infinity;
    for (const cand of strikeRows) {
      let pain = 0;
      for (const r of strikeRows) {
        if (cand.strike > r.strike) pain += (cand.strike - r.strike) * r.ce.oi;
        if (cand.strike < r.strike) pain += (r.strike - cand.strike) * r.pe.oi;
      }
      if (pain < minPain) {
        minPain = pain;
        maxPainStrike = cand.strike;
      }
    }

    const pulse: NseOptionChainPulse = {
      symbol: 'SENSEX',
      spotPrice,
      pcrOi: totalCallOi > 0 ? round2(totalPutOi / totalCallOi) : null,
      maxPainStrike,
      totalCallOi,
      totalPutOi,
      expiryIso: nearestExpiry,
      rows: strikeRows,
      fetchedAtIso: new Date().toISOString(),
    };
    optionChainCache.set(cacheKey, { expiresAt: Date.now() + 5 * 60_000, data: pulse });
    return pulse;
  } catch {
    optionChainCache.set(cacheKey, { expiresAt: Date.now() + 10 * 60_000, data: null });
    return null;
  }
}
