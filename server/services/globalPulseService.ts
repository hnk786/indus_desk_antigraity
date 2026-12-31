import {
  computeMacroTransmission,
  type MacroDriverMove,
  type MacroTransmissionResult,
} from '../engines/macroTransmissionEngine.ts';

export type GlobalQuoteGroup =
  | 'US'
  | 'ASIA'
  | 'RATES_FX'
  | 'COMMODITIES'
  | 'VOLATILITY'
  | 'INDIA_ETF'
  | 'INDIA_ADR';

export type AdrListingType = 'ADR' | 'INDIA_DIRECT' | 'INDIA_PEER';

export interface GlobalTickerQuote {
  id: string;
  symbol: string;
  label: string;
  group: GlobalQuoteGroup;
  indiaTicker?: string;
  exchange?: string;
  listingType?: AdrListingType;
  role?: string;
  price: number | null;
  changePct: number | null;
  prevClose?: number | null;
  asOfIso: string | null;
  ok: boolean;
}

export interface AdrInrParityQuote {
  id: string;
  adrSymbol: string;
  label: string;
  indiaTicker: string | null;
  dualListed: boolean;
  exchange: string;
  listingType: AdrListingType;
  sector: string;
  usdPrice: number | null;
  usdChangePct: number | null;
  usdInrChangePct: number | null;
  impliedInrGapPct: number | null;
  asOfIso: string | null;
  ok: boolean;
}

export interface EtfFactorSpreads {
  sminMinusIndaPct: number | null;
  glinMinusIndaPct: number | null;
  incoMinusIndaPct: number | null;
  niftyProxyAvgPct: number | null;
}

export interface GlobalPulseSnapshot {
  ok: boolean;
  asOfIso: string;
  cached: boolean;
  riskScore: number; // -100 Risk-Off .. +100 Risk-On
  riskLabel: 'RISK_ON' | 'MILD_RISK_ON' | 'NEUTRAL' | 'RISK_OFF' | 'STRESS';
  quotes: GlobalTickerQuote[];
  indiaEtfs: GlobalTickerQuote[];
  indiaAdrs: GlobalTickerQuote[];
  etfSpreads: EtfFactorSpreads;
  smallVsLargeSpreadPct: number | null;
  adrInrParity: AdrInrParityQuote[];
  transmission: MacroTransmissionResult;
  indiaVix: number | null;
  usVix: number | null;
  us10y: number | null;
  dxy: number | null;
  usdInr: number | null;
  usdInrChangePct: number | null;
  brent: number | null;
}

interface WatchDef {
  id: string;
  symbol: string;
  label: string;
  group: GlobalQuoteGroup;
  indiaTicker?: string;
  dualListed?: boolean;
  exchange?: string;
  listingType?: AdrListingType;
  role?: string;
  sector?: string;
}

export const GLOBAL_WATCHLIST: WatchDef[] = [
  { id: 'SPX', symbol: '^GSPC', label: 'S&P 500', group: 'US' },
  { id: 'NASDAQ', symbol: '^IXIC', label: 'Nasdaq', group: 'US' },
  { id: 'DJI', symbol: '^DJI', label: 'Dow Jones', group: 'US' },
  { id: 'RUT', symbol: '^RUT', label: 'Russell 2000', group: 'US' },
  { id: 'NIKKEI', symbol: '^N225', label: 'Nikkei 225', group: 'ASIA' },
  { id: 'HSI', symbol: '^HSI', label: 'Hang Seng', group: 'ASIA' },
  { id: 'KOSPI', symbol: '^KS11', label: 'Kospi', group: 'ASIA' },
  { id: 'TAIWAN', symbol: '^TWII', label: 'Taiwan', group: 'ASIA' },
  { id: 'US10Y', symbol: '^TNX', label: 'US 10Y', group: 'RATES_FX' },
  { id: 'DXY', symbol: 'DX-Y.NYB', label: 'DXY Dollar', group: 'RATES_FX' },
  { id: 'USDINR', symbol: 'USDINR=X', label: 'USD/INR', group: 'RATES_FX' },
  { id: 'BRENT', symbol: 'BZ=F', label: 'Brent Crude', group: 'COMMODITIES' },
  { id: 'GOLD', symbol: 'GC=F', label: 'Gold', group: 'COMMODITIES' },
  { id: 'SILVER', symbol: 'SI=F', label: 'Silver', group: 'COMMODITIES' },
  { id: 'COPPER', symbol: 'HG=F', label: 'Copper', group: 'COMMODITIES' },
  { id: 'BTC', symbol: 'BTC-USD', label: 'Bitcoin', group: 'COMMODITIES' },
  { id: 'US_VIX', symbol: '^VIX', label: 'US VIX', group: 'VOLATILITY' },
  { id: 'INDIA_VIX', symbol: '^INDIAVIX', label: 'India VIX', group: 'VOLATILITY' },
  // 8 Verified US-listed India ETFs (live free Yahoo Finance)
  { id: 'INDY', symbol: 'INDY', label: 'iShares India 50', group: 'INDIA_ETF', role: 'Nifty 50 USD proxy' },
  { id: 'NFTY', symbol: 'NFTY', label: 'First Trust Nifty 50', group: 'INDIA_ETF', role: 'Nifty 50 confirmation' },
  { id: 'INDA', symbol: 'INDA', label: 'iShares MSCI India', group: 'INDIA_ETF', role: 'Broad FII large-cap proxy' },
  { id: 'FLIN', symbol: 'FLIN', label: 'Franklin FTSE India', group: 'INDIA_ETF', role: 'Low-cost broad basket' },
  { id: 'EPI', symbol: 'EPI', label: 'WisdomTree Earnings', group: 'INDIA_ETF', role: 'Earnings / value factor' },
  { id: 'SMIN', symbol: 'SMIN', label: 'MSCI India Small Cap', group: 'INDIA_ETF', role: 'Small/mid-cap breadth' },
  { id: 'GLIN', symbol: 'GLIN', label: 'VanEck Growth Leaders', group: 'INDIA_ETF', role: 'High-beta growth factor' },
  { id: 'INCO', symbol: 'INCO', label: 'Columbia India Consumer', group: 'INDIA_ETF', role: 'Consumption / FMCG lead' },
  // 6 Sponsored Indian ADRs (Complete active NYSE/NASDAQ universe — verified live)
  { id: 'ADR_HDB', symbol: 'HDB', label: 'HDFC Bank ADR', group: 'INDIA_ADR', indiaTicker: 'HDFCBANK', dualListed: true, exchange: 'NYSE', listingType: 'ADR', sector: 'Private Banks' },
  { id: 'ADR_IBN', symbol: 'IBN', label: 'ICICI Bank ADR', group: 'INDIA_ADR', indiaTicker: 'ICICIBANK', dualListed: true, exchange: 'NYSE', listingType: 'ADR', sector: 'Private Banks' },
  { id: 'ADR_INFY', symbol: 'INFY', label: 'Infosys ADR', group: 'INDIA_ADR', indiaTicker: 'INFY', dualListed: true, exchange: 'NYSE', listingType: 'ADR', sector: 'IT Services' },
  { id: 'ADR_WIT', symbol: 'WIT', label: 'Wipro ADR', group: 'INDIA_ADR', indiaTicker: 'WIPRO', dualListed: true, exchange: 'NYSE', listingType: 'ADR', sector: 'IT Services' },
  { id: 'ADR_RDY', symbol: 'RDY', label: "Dr. Reddy's ADR", group: 'INDIA_ADR', indiaTicker: 'DRREDDY', dualListed: true, exchange: 'NYSE', listingType: 'ADR', sector: 'Pharma' },
  { id: 'ADR_SIFY', symbol: 'SIFY', label: 'Sify Technologies ADR', group: 'INDIA_ADR', dualListed: false, exchange: 'NASDAQ', listingType: 'ADR', sector: 'ICT & Data Centers' },
  // 5 Direct US-listed India-focused operating equities (NYSE/NASDAQ — verified live)
  { id: 'ADR_MMYT', symbol: 'MMYT', label: 'MakeMyTrip', group: 'INDIA_ADR', dualListed: false, exchange: 'NASDAQ', listingType: 'INDIA_DIRECT', sector: 'Online Travel' },
  { id: 'ADR_RNW', symbol: 'RNW', label: 'ReNew Energy Global', group: 'INDIA_ADR', dualListed: false, exchange: 'NASDAQ', listingType: 'INDIA_DIRECT', sector: 'Renewable Energy' },
  { id: 'ADR_YTRA', symbol: 'YTRA', label: 'Yatra Online', group: 'INDIA_ADR', indiaTicker: 'YATRA', dualListed: true, exchange: 'NASDAQ', listingType: 'INDIA_DIRECT', sector: 'Online Travel' },
  { id: 'ADR_SSII', symbol: 'SSII', label: 'SS Innovations Intl', group: 'INDIA_ADR', dualListed: false, exchange: 'NASDAQ', listingType: 'INDIA_DIRECT', sector: 'MedTech Robotics' },
  { id: 'ADR_RDZN', symbol: 'RDZN', label: 'Roadzen', group: 'INDIA_ADR', dualListed: false, exchange: 'NASDAQ', listingType: 'INDIA_DIRECT', sector: 'InsurTech / AI' },
  // 4 Major US-listed India-rooted IT / BPM / SaaS bellwethers (NYSE/NASDAQ — verified live)
  { id: 'ADR_CTSH', symbol: 'CTSH', label: 'Cognizant Tech', group: 'INDIA_ADR', dualListed: false, exchange: 'NASDAQ', listingType: 'INDIA_PEER', sector: 'IT Services Peer' },
  { id: 'ADR_G', symbol: 'G', label: 'Genpact', group: 'INDIA_ADR', dualListed: false, exchange: 'NYSE', listingType: 'INDIA_PEER', sector: 'BPM & Digital Peer' },
  { id: 'ADR_EXLS', symbol: 'EXLS', label: 'ExlService Holdings', group: 'INDIA_ADR', dualListed: false, exchange: 'NASDAQ', listingType: 'INDIA_PEER', sector: 'Analytics & BPM' },
  { id: 'ADR_FRSH', symbol: 'FRSH', label: 'Freshworks', group: 'INDIA_ADR', dualListed: false, exchange: 'NASDAQ', listingType: 'INDIA_PEER', sector: 'Enterprise SaaS' },
];

const CACHE_TTL_MS = 15 * 60_000;
let cachedSnapshot: { expiresAtMs: number; data: GlobalPulseSnapshot } | null = null;

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * Pure helper fixing Yahoo Finance's `range=5d` `meta.chartPreviousClose` bug
 * (which returns the close 5 trading days ago rather than yesterday's close).
 */
export function computeTrue1dReturn(params: {
  regularMarketPrice?: number | null;
  previousClose?: number | null;
  chartPreviousClose?: number | null;
  regularMarketTime?: number | null;
  timestamps?: Array<number | null | undefined>;
  closes?: Array<number | null | undefined>;
}): { price: number | null; prevClose: number | null; changePct: number | null } {
  const validBars: Array<{ ts: number | null; close: number }> = [];
  const closes = Array.isArray(params.closes) ? params.closes : [];
  const timestamps = Array.isArray(params.timestamps) ? params.timestamps : [];
  for (let i = 0; i < closes.length; i += 1) {
    const c = closes[i];
    if (typeof c === 'number' && Number.isFinite(c) && c > 0) {
      const ts = typeof timestamps[i] === 'number' && Number.isFinite(timestamps[i]!) ? timestamps[i]! : null;
      validBars.push({ ts, close: c });
    }
  }

  const price =
    typeof params.regularMarketPrice === 'number' && Number.isFinite(params.regularMarketPrice) && params.regularMarketPrice > 0
      ? params.regularMarketPrice
      : validBars.length > 0
        ? validBars[validBars.length - 1].close
        : null;

  let prevClose: number | null = null;
  if (typeof params.previousClose === 'number' && Number.isFinite(params.previousClose) && params.previousClose > 0) {
    prevClose = params.previousClose;
  } else if (validBars.length >= 2) {
    const lastBar = validBars[validBars.length - 1];
    const mktDay =
      typeof params.regularMarketTime === 'number' && Number.isFinite(params.regularMarketTime)
        ? Math.floor(params.regularMarketTime / 86400)
        : null;
    const lastBarDay = lastBar.ts !== null ? Math.floor(lastBar.ts / 86400) : null;
    if (mktDay !== null && lastBarDay !== null && mktDay > lastBarDay) {
      prevClose = lastBar.close;
    } else {
      prevClose = validBars[validBars.length - 2].close;
    }
  } else if (validBars.length === 1) {
    const mktDay =
      typeof params.regularMarketTime === 'number' && Number.isFinite(params.regularMarketTime)
        ? Math.floor(params.regularMarketTime / 86400)
        : null;
    const barDay = validBars[0].ts !== null ? Math.floor(validBars[0].ts / 86400) : null;
    if (mktDay !== null && barDay !== null && mktDay > barDay) {
      prevClose = validBars[0].close;
    } else if (
      typeof params.chartPreviousClose === 'number' &&
      Number.isFinite(params.chartPreviousClose) &&
      params.chartPreviousClose > 0
    ) {
      prevClose = params.chartPreviousClose;
    }
  } else if (
    typeof params.chartPreviousClose === 'number' &&
    Number.isFinite(params.chartPreviousClose) &&
    params.chartPreviousClose > 0
  ) {
    prevClose = params.chartPreviousClose;
  }

  const changePct =
    price !== null && prevClose !== null && prevClose > 0 ? round2(((price - prevClose) / prevClose) * 100) : null;

  return {
    price: price !== null ? round2(price) : null,
    prevClose: prevClose !== null ? round2(prevClose) : null,
    changePct,
  };
}

export function computeAdrInrParity(
  indiaAdrs: GlobalTickerQuote[],
  usdInrChangePct: number | null,
): AdrInrParityQuote[] {
  const fxFactor = usdInrChangePct !== null && Number.isFinite(usdInrChangePct) ? 1 + usdInrChangePct / 100 : 1;
  const defById = new Map(GLOBAL_WATCHLIST.map((d) => [d.id, d]));
  return indiaAdrs.map((q) => {
    const def = defById.get(q.id);
    const impliedInrGapPct =
      q.changePct !== null && Number.isFinite(q.changePct)
        ? round2(((1 + q.changePct / 100) * fxFactor - 1) * 100)
        : null;
    return {
      id: q.id,
      adrSymbol: q.symbol,
      label: q.label,
      indiaTicker: q.indiaTicker ?? def?.indiaTicker ?? null,
      dualListed: Boolean(def?.dualListed),
      exchange: q.exchange ?? def?.exchange ?? 'US',
      listingType: q.listingType ?? def?.listingType ?? 'ADR',
      sector: def?.sector ?? 'India ADR',
      usdPrice: q.price,
      usdChangePct: q.changePct,
      usdInrChangePct,
      impliedInrGapPct,
      asOfIso: q.asOfIso,
      ok: q.ok,
    };
  });
}

function diffOrNull(a: number | null | undefined, b: number | null | undefined): number | null {
  return typeof a === 'number' && Number.isFinite(a) && typeof b === 'number' && Number.isFinite(b)
    ? round2(a - b)
    : null;
}

async function fetchYahooChartQuote(def: WatchDef, retries = 1): Promise<GlobalTickerQuote> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 7000);
  try {
    const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(def.symbol)}?interval=1d&range=5d`;
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; VectorEdge/1.0)', Accept: 'application/json' },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json = (await res.json()) as {
      chart?: {
        result?: Array<{
          meta?: {
            regularMarketPrice?: number;
            previousClose?: number;
            chartPreviousClose?: number;
            regularMarketTime?: number;
          };
          timestamp?: Array<number | null>;
          indicators?: { quote?: Array<{ close?: Array<number | null> }> };
        }>;
      };
    };
    const r0 = json.chart?.result?.[0];
    const meta = r0?.meta;
    const calc = computeTrue1dReturn({
      regularMarketPrice: meta?.regularMarketPrice,
      previousClose: meta?.previousClose,
      chartPreviousClose: meta?.chartPreviousClose,
      regularMarketTime: meta?.regularMarketTime,
      timestamps: r0?.timestamp,
      closes: r0?.indicators?.quote?.[0]?.close,
    });
    const asOfIso = meta?.regularMarketTime ? new Date(meta.regularMarketTime * 1000).toISOString() : null;
    return {
      id: def.id,
      symbol: def.symbol,
      label: def.label,
      group: def.group,
      indiaTicker: def.indiaTicker,
      exchange: def.exchange,
      listingType: def.listingType,
      role: def.role,
      price: calc.price,
      prevClose: calc.prevClose,
      changePct: calc.changePct,
      asOfIso,
      ok: calc.price !== null,
    };
  } catch {
    if (retries > 0) {
      clearTimeout(timer);
      return fetchYahooChartQuote(def, retries - 1);
    }
    return {
      id: def.id,
      symbol: def.symbol,
      label: def.label,
      group: def.group,
      indiaTicker: def.indiaTicker,
      exchange: def.exchange,
      listingType: def.listingType,
      role: def.role,
      price: null,
      prevClose: null,
      changePct: null,
      asOfIso: null,
      ok: false,
    };
  } finally {
    clearTimeout(timer);
  }
}

async function fetchInBatches(defs: WatchDef[], batchSize = 8): Promise<GlobalTickerQuote[]> {
  const results: GlobalTickerQuote[] = [];
  for (let i = 0; i < defs.length; i += batchSize) {
    const chunk = defs.slice(i, i + batchSize);
    const settled = await Promise.all(chunk.map((d) => fetchYahooChartQuote(d, 1)));
    results.push(...settled);
  }
  return results;
}

export async function getGlobalPulseSnapshot(forceRefresh = false): Promise<GlobalPulseSnapshot> {
  const now = Date.now();
  if (!forceRefresh && cachedSnapshot && cachedSnapshot.expiresAtMs > now) {
    return { ...cachedSnapshot.data, cached: true };
  }

  const quotes = await fetchInBatches(GLOBAL_WATCHLIST, 8);
  const byId = new Map(quotes.map((q) => [q.id, q]));

  // Composite Global Risk Score (-100..+100)
  let risk = 0;
  const add = (id: string, mult: number, cap = 25) => {
    const chg = byId.get(id)?.changePct;
    if (typeof chg === 'number' && Number.isFinite(chg)) {
      risk += Math.max(-cap, Math.min(cap, chg * mult));
    }
  };
  add('SPX', 15, 25);
  add('NASDAQ', 12, 25);
  add('NIKKEI', 10, 18);
  add('COPPER', 8, 15);
  add('US_VIX', -2.5, 25);
  add('DXY', -18, 20);
  add('US10Y', -8, 15);
  add('BRENT', -6, 15);

  const riskScore = Math.round(Math.max(-100, Math.min(100, risk)));
  const riskLabel: GlobalPulseSnapshot['riskLabel'] =
    riskScore >= 40 ? 'RISK_ON' : riskScore >= 12 ? 'MILD_RISK_ON' : riskScore <= -40 ? 'STRESS' : riskScore <= -12 ? 'RISK_OFF' : 'NEUTRAL';

  const moves: MacroDriverMove[] = (['USDINR', 'BRENT', 'US10Y', 'DXY', 'NASDAQ', 'GOLD', 'COPPER', 'US_VIX'] as const).map(
    (key) => {
      const q = byId.get(key);
      return { key, changePct: q?.changePct ?? null, level: q?.price ?? null };
    }
  );
  const transmission = computeMacroTransmission(moves);

  const indiaEtfs = quotes.filter((q) => q.group === 'INDIA_ETF');
  const indiaAdrs = quotes.filter((q) => q.group === 'INDIA_ADR');
  const indaChg = byId.get('INDA')?.changePct ?? null;
  const sminMinusIndaPct = diffOrNull(byId.get('SMIN')?.changePct, indaChg);
  const glinMinusIndaPct = diffOrNull(byId.get('GLIN')?.changePct, indaChg);
  const incoMinusIndaPct = diffOrNull(byId.get('INCO')?.changePct, indaChg);

  const proxyInputs = [
    byId.get('INDY')?.changePct,
    byId.get('NFTY')?.changePct,
    indaChg,
  ].filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
  const niftyProxyAvgPct =
    proxyInputs.length > 0 ? round2(proxyInputs.reduce((s, n) => s + n, 0) / proxyInputs.length) : null;

  const usdInrChangePct = byId.get('USDINR')?.changePct ?? null;
  const adrInrParity = computeAdrInrParity(indiaAdrs, usdInrChangePct);

  const data: GlobalPulseSnapshot = {
    ok: quotes.some((q) => q.ok),
    asOfIso: new Date(now).toISOString(),
    cached: false,
    riskScore,
    riskLabel,
    quotes,
    indiaEtfs,
    indiaAdrs,
    etfSpreads: {
      sminMinusIndaPct,
      glinMinusIndaPct,
      incoMinusIndaPct,
      niftyProxyAvgPct,
    },
    smallVsLargeSpreadPct: sminMinusIndaPct,
    adrInrParity,
    transmission,
    indiaVix: byId.get('INDIA_VIX')?.price ?? null,
    usVix: byId.get('US_VIX')?.price ?? null,
    us10y: byId.get('US10Y')?.price ?? null,
    dxy: byId.get('DXY')?.price ?? null,
    usdInr: byId.get('USDINR')?.price ?? null,
    usdInrChangePct,
    brent: byId.get('BRENT')?.price ?? null,
  };

  cachedSnapshot = { expiresAtMs: now + CACHE_TTL_MS, data };
  return data;
}
