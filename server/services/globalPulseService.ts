import {
  computeMacroTransmission,
  type MacroDriverMove,
  type MacroTransmissionResult,
} from '../engines/macroTransmissionEngine.ts';

export type GlobalQuoteGroup = 'US' | 'ASIA' | 'RATES_FX' | 'COMMODITIES' | 'VOLATILITY';

export interface GlobalTickerQuote {
  id: string;
  symbol: string;
  label: string;
  group: GlobalQuoteGroup;
  price: number | null;
  changePct: number | null;
  asOfIso: string | null;
  ok: boolean;
}

export interface GlobalPulseSnapshot {
  ok: boolean;
  asOfIso: string;
  cached: boolean;
  riskScore: number; // -100 Risk-Off .. +100 Risk-On
  riskLabel: 'RISK_ON' | 'MILD_RISK_ON' | 'NEUTRAL' | 'RISK_OFF' | 'STRESS';
  quotes: GlobalTickerQuote[];
  transmission: MacroTransmissionResult;
  indiaVix: number | null;
  usVix: number | null;
  us10y: number | null;
  dxy: number | null;
  usdInr: number | null;
  brent: number | null;
}

const GLOBAL_WATCHLIST: Array<{ id: string; symbol: string; label: string; group: GlobalQuoteGroup }> = [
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
];

const CACHE_TTL_MS = 15 * 60_000;
let cachedSnapshot: { expiresAtMs: number; data: GlobalPulseSnapshot } | null = null;

async function fetchYahooChartQuote(def: (typeof GLOBAL_WATCHLIST)[number]): Promise<GlobalTickerQuote> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3500);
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
          meta?: { regularMarketPrice?: number; chartPreviousClose?: number; regularMarketTime?: number };
        }>;
      };
    };
    const meta = json.chart?.result?.[0]?.meta;
    const price = typeof meta?.regularMarketPrice === 'number' ? meta.regularMarketPrice : null;
    const prev = typeof meta?.chartPreviousClose === 'number' ? meta.chartPreviousClose : null;
    const changePct =
      price !== null && prev !== null && prev > 0 ? Math.round(((price - prev) / prev) * 10000) / 100 : null;
    const asOfIso = meta?.regularMarketTime ? new Date(meta.regularMarketTime * 1000).toISOString() : null;
    return {
      ...def,
      price: price !== null ? Math.round(price * 100) / 100 : null,
      changePct,
      asOfIso,
      ok: price !== null,
    };
  } catch {
    return { ...def, price: null, changePct: null, asOfIso: null, ok: false };
  } finally {
    clearTimeout(timer);
  }
}

export async function getGlobalPulseSnapshot(forceRefresh = false): Promise<GlobalPulseSnapshot> {
  const now = Date.now();
  if (!forceRefresh && cachedSnapshot && cachedSnapshot.expiresAtMs > now) {
    return { ...cachedSnapshot.data, cached: true };
  }

  const quotes = await Promise.all(GLOBAL_WATCHLIST.map(fetchYahooChartQuote));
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

  const data: GlobalPulseSnapshot = {
    ok: quotes.some((q) => q.ok),
    asOfIso: new Date(now).toISOString(),
    cached: false,
    riskScore,
    riskLabel,
    quotes,
    transmission,
    indiaVix: byId.get('INDIA_VIX')?.price ?? null,
    usVix: byId.get('US_VIX')?.price ?? null,
    us10y: byId.get('US10Y')?.price ?? null,
    dxy: byId.get('DXY')?.price ?? null,
    usdInr: byId.get('USDINR')?.price ?? null,
    brent: byId.get('BRENT')?.price ?? null,
  };

  cachedSnapshot = { expiresAtMs: now + CACHE_TTL_MS, data };
  return data;
}
