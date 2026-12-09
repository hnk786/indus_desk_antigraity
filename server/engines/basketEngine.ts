import fs from 'node:fs';
import path from 'node:path';
import type {
  Grade,
  StockRecord,
  VgmBasketCompareItem,
  VgmBasketCompareResponse,
  VgmBasketCostMode,
  VgmBasketHorizon,
  VgmBasketMetrics,
  VgmBasketPerformancePoint,
  VgmBasketPerformanceResponse,
  VgmBasketRebalanceMode,
  VgmBasketStockAttribution,
} from '../../src/types/market.ts';
import { extractStockVgmFactors } from './vgmEngine.ts';

const CACHE_DIR = path.resolve(process.cwd(), '.cache');
const BASKET_PRICE_CACHE_FILE = path.join(CACHE_DIR, 'basket-yahoo-prices.json');
const PRICE_CACHE_TTL_MS = 15 * 60 * 1000; // 15 minutes
const RISK_FREE_ANNUAL_PCT = 6.75; // India 91D T-Bill / G-Sec
const NSE_ROUND_TRIP_COST_PCT = 0.25; // 25 bps (0.1% STT each side + brokerage + stamp + exchange charges)
const NIFTY50_SYMBOL = '^NSEI';

export interface BasketConstituentInput {
  ticker: string;
  weightPct: number;
}

export interface HistoricalCloseSeries {
  dates: string[]; // YYYY-MM-DD ascending
  closes: number[];
}

interface DiskPriceCache {
  entries: Record<string, { fetchedAt: number; series: HistoricalCloseSeries }>;
}

let memoryPriceCache: DiskPriceCache | null = null;

function round2(val: number): number {
  return Math.round(val * 100) / 100;
}

function round1(val: number): number {
  return Math.round(val * 10) / 10;
}

function ensureCacheDir() {
  if (!fs.existsSync(CACHE_DIR)) {
    fs.mkdirSync(CACHE_DIR, { recursive: true });
  }
}

function loadDiskPriceCache(): DiskPriceCache {
  if (memoryPriceCache) return memoryPriceCache;
  try {
    if (fs.existsSync(BASKET_PRICE_CACHE_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(BASKET_PRICE_CACHE_FILE, 'utf8')) as DiskPriceCache;
      if (parsed && typeof parsed.entries === 'object') {
        memoryPriceCache = parsed;
        return parsed;
      }
    }
  } catch {
    // ignore corrupt cache
  }
  memoryPriceCache = { entries: {} };
  return memoryPriceCache;
}

function persistDiskPriceCache() {
  if (!memoryPriceCache) return;
  try {
    ensureCacheDir();
    // Prune stale entries older than 6 hours to keep disk cache compact
    const cutoff = Date.now() - 6 * 60 * 60 * 1000;
    const pruned: Record<string, { fetchedAt: number; series: HistoricalCloseSeries }> = {};
    for (const [k, v] of Object.entries(memoryPriceCache.entries)) {
      if (v.fetchedAt >= cutoff) pruned[k] = v;
    }
    memoryPriceCache.entries = pruned;
    fs.writeFileSync(BASKET_PRICE_CACHE_FILE, JSON.stringify(memoryPriceCache), 'utf8');
  } catch {
    // non-fatal
  }
}

function horizonToYahooParams(horizon: VgmBasketHorizon): {
  range: string;
  interval: string;
  periodsPerYear: number;
} {
  switch (horizon) {
    case '1M':
      return { range: '1mo', interval: '1d', periodsPerYear: 252 };
    case '3M':
      return { range: '3mo', interval: '1d', periodsPerYear: 252 };
    case '6M':
      return { range: '6mo', interval: '1d', periodsPerYear: 252 };
    case '1Y':
      return { range: '1y', interval: '1d', periodsPerYear: 252 };
    case '3Y':
      return { range: '3y', interval: '1wk', periodsPerYear: 52 };
  }
}

function formatIsoDay(unixSec: number): string {
  const d = new Date(unixSec * 1000);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function formatChartLabel(isoDate: string, horizon: VgmBasketHorizon): string {
  const [y, m, d] = isoDate.split('-');
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const mo = months[Math.max(0, Number(m) - 1)] ?? m;
  if (horizon === '3Y') return `${mo} '${(y ?? '').slice(-2)}`;
  return `${Number(d)} ${mo}`;
}

/**
 * Fetches real historical closing series from Yahoo Finance v7 spark (batched 20 symbols/call)
 * with 15-minute memory + disk cache per (symbol, horizon).
 */
export async function fetchYahooHistoricalSeriesForBasket(
  symbols: string[],
  horizon: VgmBasketHorizon
): Promise<Map<string, HistoricalCloseSeries>> {
  const { range, interval } = horizonToYahooParams(horizon);
  const cache = loadDiskPriceCache();
  const now = Date.now();

  const result = new Map<string, HistoricalCloseSeries>();
  const uniqueSyms = Array.from(new Set(symbols.map((s) => s.toUpperCase())));
  const toFetch: string[] = [];

  for (const sym of uniqueSyms) {
    const key = `${sym}|${horizon}`;
    const hit = cache.entries[key];
    if (hit && now - hit.fetchedAt < PRICE_CACHE_TTL_MS && hit.series.closes.length >= 2) {
      result.set(sym, hit.series);
    } else {
      toFetch.push(sym);
    }
  }

  if (toFetch.length > 0) {
    const chunkSize = 20;
    const chunks: string[][] = [];
    for (let i = 0; i < toFetch.length; i += chunkSize) {
      chunks.push(toFetch.slice(i, i + chunkSize));
    }

    await Promise.all(
      chunks.map(async (chunk) => {
        const url = `https://query1.finance.yahoo.com/v7/finance/spark?symbols=${encodeURIComponent(
          chunk.join(',')
        )}&range=${encodeURIComponent(range)}&interval=${encodeURIComponent(interval)}`;
        try {
          const res = await fetch(url, {
            headers: {
              'User-Agent':
                'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
              Accept: 'application/json',
            },
            signal: AbortSignal.timeout(12000),
          });
          if (!res.ok) return;
          const json = (await res.json()) as {
            spark?: {
              result?: Array<{
                symbol?: string;
                response?: Array<{
                  timestamp?: number[];
                  indicators?: { quote?: Array<{ close?: Array<number | null> }> };
                }>;
              }>;
            };
          };

          for (const entry of json?.spark?.result ?? []) {
            const sym = (entry.symbol || '').toUpperCase();
            const resp0 = entry.response?.[0];
            const tsRaw = resp0?.timestamp ?? [];
            const closeRaw = resp0?.indicators?.quote?.[0]?.close ?? [];
            const byDate = new Map<string, number>();
            for (let i = 0; i < Math.min(tsRaw.length, closeRaw.length); i++) {
              const c = closeRaw[i];
              if (typeof c === 'number' && Number.isFinite(c) && c > 0) {
                byDate.set(formatIsoDay(tsRaw[i]), c);
              }
            }
            const dates = Array.from(byDate.keys()).sort((a, b) => a.localeCompare(b));
            const closes = dates.map((dt) => byDate.get(dt)!);
            if (sym && closes.length >= 2) {
              const series: HistoricalCloseSeries = { dates, closes };
              result.set(sym, series);
              cache.entries[`${sym}|${horizon}`] = { fetchedAt: now, series };
            }
          }
        } catch {
          // retain partial resilience if one chunk fails
        }
      })
    );

    persistDiskPriceCache();
  }

  return result;
}

/**
 * Normalizes constituent weights to sum strictly to 1.0 (100%).
 */
export function normalizeBasketWeights(
  items: BasketConstituentInput[]
): Array<{ ticker: string; weight: number; weightPct: number }> {
  const valid = items
    .map((item) => ({
      ticker: item.ticker.trim().toUpperCase(),
      rawWeight: Number.isFinite(item.weightPct) && item.weightPct > 0 ? item.weightPct : 0,
    }))
    .filter((x) => x.ticker.length > 0);

  if (valid.length === 0) return [];
  const total = valid.reduce((acc, x) => acc + x.rawWeight, 0);
  if (total <= 0) {
    const eq = 1 / valid.length;
    return valid.map((x) => ({
      ticker: x.ticker,
      weight: eq,
      weightPct: round2(eq * 100),
    }));
  }
  return valid.map((x) => {
    const w = x.rawWeight / total;
    return {
      ticker: x.ticker,
      weight: w,
      weightPct: round2(w * 100),
    };
  });
}

/**
 * Pure deterministic basket-vs-Nifty 50 relative performance calculator.
 * Exported directly so unit tests can verify exact math without network calls.
 */
export function computeBasketRelativePerformanceFromSeries(params: {
  constituents: BasketConstituentInput[];
  stockSeriesByTicker: Map<string, HistoricalCloseSeries>;
  niftySeries: HistoricalCloseSeries;
  stockMetaByTicker?: Map<string, StockRecord>;
  horizon: VgmBasketHorizon;
  costMode: VgmBasketCostMode;
  rebalanceMode: VgmBasketRebalanceMode;
}): VgmBasketPerformanceResponse {
  const {
    constituents,
    stockSeriesByTicker,
    niftySeries,
    stockMetaByTicker = new Map<string, StockRecord>(),
    horizon,
    costMode,
    rebalanceMode,
  } = params;

  const { periodsPerYear } = horizonToYahooParams(horizon);
  const niftyDates = niftySeries.dates;
  const niftyCloses = niftySeries.closes;

  if (niftyDates.length < 2) {
    throw new Error('Insufficient Nifty 50 historical price points to compute relative performance.');
  }

  const availableInputs: BasketConstituentInput[] = [];
  const missingTickers: string[] = [];

  for (const c of constituents) {
    const t = c.ticker.trim().toUpperCase();
    const s = stockSeriesByTicker.get(t);
    if (s && s.closes.length >= 2) {
      availableInputs.push({ ticker: t, weightPct: c.weightPct });
    } else {
      missingTickers.push(t);
    }
  }

  const normalized = normalizeBasketWeights(availableInputs);
  if (normalized.length === 0) {
    throw new Error('None of the selected basket constituents have sufficient live price history.');
  }

  // Align every stock onto Nifty 50 trading dates using forward-fill (and backward-fill for index 0)
  const alignedClosesByTicker = new Map<string, number[]>();
  for (const item of normalized) {
    const raw = stockSeriesByTicker.get(item.ticker)!;
    const rawMap = new Map<string, number>();
    for (let i = 0; i < raw.dates.length; i++) {
      rawMap.set(raw.dates[i], raw.closes[i]);
    }
    const aligned: number[] = new Array(niftyDates.length);
    let lastKnown: number | null = null;
    for (let i = 0; i < niftyDates.length; i++) {
      const exact = rawMap.get(niftyDates[i]);
      if (exact !== undefined && exact > 0) {
        lastKnown = exact;
      }
      if (lastKnown !== null) {
        aligned[i] = lastKnown;
      }
    }
    // Back-fill leading dates (e.g. recently listed stock or holiday offset)
    const firstValid = aligned.find((v) => typeof v === 'number' && v > 0) ?? raw.closes[0];
    for (let i = 0; i < niftyDates.length; i++) {
      if (!(aligned[i] > 0)) aligned[i] = firstValid;
    }
    alignedClosesByTicker.set(item.ticker, aligned);
  }

  const applyCosts = costMode === 'NET_NSE_25BPS';
  const entryCostFrac = applyCosts ? NSE_ROUND_TRIP_COST_PCT / 2 / 100 : 0; // half round-trip on entry (12.5 bps)
  const exitCostFrac = applyCosts ? NSE_ROUND_TRIP_COST_PCT / 2 / 100 : 0; // half round-trip on exit/marking (12.5 bps)

  // Track basket portfolio index starting at 100 (after optional entry cost)
  let totalCostDragPct = 0;
  let rebalanceCount = 0;
  const targetWeights = normalized.map((x) => x.weight);
  let holdingsValue = targetWeights.map((w) => 100 * w * (1 - entryCostFrac));
  if (applyCosts) {
    totalCostDragPct += round2(entryCostFrac * 100);
  }

  const basketCurve: number[] = [];
  const niftyCurve: number[] = [];
  const niftyStart = niftyCloses[0];
  let prevMonthKey = niftyDates[0].slice(0, 7);

  for (let i = 0; i < niftyDates.length; i++) {
    if (i > 0) {
      // Advance each holding by its period price return
      for (let j = 0; j < normalized.length; j++) {
        const closes = alignedClosesByTicker.get(normalized[j].ticker)!;
        const prevC = closes[i - 1];
        const curC = closes[i];
        const ratio = prevC > 0 ? curC / prevC : 1;
        holdingsValue[j] *= ratio;
      }

      const monthKey = niftyDates[i].slice(0, 7);
      if (rebalanceMode === 'MONTHLY_REBALANCE' && monthKey !== prevMonthKey) {
        prevMonthKey = monthKey;
        const totalNav = holdingsValue.reduce((a, b) => a + b, 0);
        if (totalNav > 0) {
          // One-way turnover = 0.5 * sum(|currentWeight - targetWeight|)
          let oneWayTurnover = 0;
          for (let j = 0; j < normalized.length; j++) {
            const curW = holdingsValue[j] / totalNav;
            oneWayTurnover += Math.abs(curW - targetWeights[j]);
          }
          oneWayTurnover *= 0.5;
          const rebalCostFrac = applyCosts
            ? oneWayTurnover * (NSE_ROUND_TRIP_COST_PCT / 100)
            : 0;
          const postCostNav = totalNav * (1 - rebalCostFrac);
          if (applyCosts && rebalCostFrac > 0) {
            totalCostDragPct += rebalCostFrac * 100;
          }
          holdingsValue = targetWeights.map((w) => postCostNav * w);
          rebalanceCount += 1;
        }
      }
    }

    const rawNav = holdingsValue.reduce((a, b) => a + b, 0);
    // Apply exit cost on final valuation point for full round-trip realism when NET_NSE_25BPS is selected
    const finalNav =
      i === niftyDates.length - 1 && applyCosts ? rawNav * (1 - exitCostFrac) : rawNav;
    if (i === niftyDates.length - 1 && applyCosts) {
      totalCostDragPct += exitCostFrac * 100;
    }

    basketCurve.push(finalNav);
    niftyCurve.push((niftyCloses[i] / niftyStart) * 100);
  }

  // Build rebased series + drawdown tracking
  let basketPeak = basketCurve[0];
  let niftyPeak = niftyCurve[0];
  let maxBasketDd = 0;
  let maxNiftyDd = 0;

  const series: VgmBasketPerformancePoint[] = [];
  const basketPeriodReturns: number[] = [];
  const niftyPeriodReturns: number[] = [];

  for (let i = 0; i < niftyDates.length; i++) {
    const bv = basketCurve[i];
    const nv = niftyCurve[i];
    if (bv > basketPeak) basketPeak = bv;
    if (nv > niftyPeak) niftyPeak = nv;

    const bDd = basketPeak > 0 ? ((bv - basketPeak) / basketPeak) * 100 : 0;
    const nDd = niftyPeak > 0 ? ((nv - niftyPeak) / niftyPeak) * 100 : 0;
    if (bDd < maxBasketDd) maxBasketDd = bDd;
    if (nDd < maxNiftyDd) maxNiftyDd = nDd;

    const bRetFromStart = bv - 100;
    const nRetFromStart = nv - 100;
    const relStrength = nv > 0 ? (bv / nv) * 100 : 100;

    series.push({
      date: niftyDates[i],
      label: formatChartLabel(niftyDates[i], horizon),
      basketValue: round2(bv),
      niftyValue: round2(nv),
      relativeStrength: round2(relStrength),
      excessReturnPct: round2(bRetFromStart - nRetFromStart),
      basketDrawdownPct: round2(bDd),
      niftyDrawdownPct: round2(nDd),
    });

    if (i > 0) {
      const bPrev = basketCurve[i - 1];
      const nPrev = niftyCurve[i - 1];
      basketPeriodReturns.push(bPrev > 0 ? bv / bPrev - 1 : 0);
      niftyPeriodReturns.push(nPrev > 0 ? nv / nPrev - 1 : 0);
    }
  }

  // Compute institutional risk/return metrics vs. Nifty 50
  const nPeriods = basketPeriodReturns.length;
  const basketEnd = basketCurve[basketCurve.length - 1];
  const niftyEnd = niftyCurve[niftyCurve.length - 1];
  const basketReturnPct = round2(basketEnd - 100);
  const niftyReturnPct = round2(niftyEnd - 100);
  const activeAlphaPct = round2(basketReturnPct - niftyReturnPct);

  const startMs = Date.parse(niftyDates[0]);
  const endMs = Date.parse(niftyDates[niftyDates.length - 1]);
  const years = Math.max(1 / 12, (endMs - startMs) / (365.25 * 24 * 60 * 60 * 1000));

  const basketCagrPct =
    years >= 0.5
      ? round2((Math.pow(Math.max(0.01, basketEnd / 100), 1 / years) - 1) * 100)
      : basketReturnPct;
  const niftyCagrPct =
    years >= 0.5
      ? round2((Math.pow(Math.max(0.01, niftyEnd / 100), 1 / years) - 1) * 100)
      : niftyReturnPct;

  const meanB =
    nPeriods > 0 ? basketPeriodReturns.reduce((a, b) => a + b, 0) / nPeriods : 0;
  const meanN =
    nPeriods > 0 ? niftyPeriodReturns.reduce((a, b) => a + b, 0) / nPeriods : 0;

  let varB = 0;
  let varN = 0;
  let covBN = 0;
  const excessPeriods: number[] = [];
  let winPeriods = 0;
  let upNiftySum = 0;
  let upBasketSum = 0;
  let downNiftySum = 0;
  let downBasketSum = 0;

  for (let i = 0; i < nPeriods; i++) {
    const rb = basketPeriodReturns[i];
    const rn = niftyPeriodReturns[i];
    varB += (rb - meanB) ** 2;
    varN += (rn - meanN) ** 2;
    covBN += (rb - meanB) * (rn - meanN);
    const diff = rb - rn;
    excessPeriods.push(diff);
    if (diff > 0) winPeriods += 1;
    if (rn > 0) {
      upNiftySum += rn;
      upBasketSum += rb;
    } else if (rn < 0) {
      downNiftySum += rn;
      downBasketSum += rb;
    }
  }

  const denom = Math.max(1, nPeriods - 1);
  const stdB = Math.sqrt(varB / denom);
  const stdN = Math.sqrt(varN / denom);
  const annualizedVolPct = round2(stdB * Math.sqrt(periodsPerYear) * 100);
  const niftyVolPct = round2(stdN * Math.sqrt(periodsPerYear) * 100);
  const beta = varN > 1e-12 ? round2(covBN / varN) : 1;

  const rfPerPeriod = RISK_FREE_ANNUAL_PCT / 100 / periodsPerYear;
  const sharpeRatio =
    stdB > 1e-9 ? round2(((meanB - rfPerPeriod) / stdB) * Math.sqrt(periodsPerYear)) : 0;

  const meanExcess =
    excessPeriods.length > 0
      ? excessPeriods.reduce((a, b) => a + b, 0) / excessPeriods.length
      : 0;
  const teVar =
    excessPeriods.reduce((acc, x) => acc + (x - meanExcess) ** 2, 0) / denom;
  const trackingError = Math.sqrt(teVar);
  const informationRatio =
    trackingError > 1e-9
      ? round2((meanExcess / trackingError) * Math.sqrt(periodsPerYear))
      : 0;

  const upCapturePct =
    Math.abs(upNiftySum) > 1e-9 ? round1((upBasketSum / upNiftySum) * 100) : 100;
  const downCapturePct =
    Math.abs(downNiftySum) > 1e-9 ? round1((downBasketSum / downNiftySum) * 100) : 100;
  const winRateVsNiftyPct = nPeriods > 0 ? round1((winPeriods / nPeriods) * 100) : 50;

  // Per-stock return & contribution attribution
  const attribution: VgmBasketStockAttribution[] = normalized
    .map((item) => {
      const closes = alignedClosesByTicker.get(item.ticker)!;
      const startPrice = round2(closes[0]);
      const endPrice = round2(closes[closes.length - 1]);
      const stockReturnPct =
        startPrice > 0 ? round2(((endPrice - startPrice) / startPrice) * 100) : 0;
      const contributionPct = round2(item.weight * stockReturnPct);
      const alphaVsNiftyPct = round2(stockReturnPct - niftyReturnPct);
      const meta = stockMetaByTicker.get(item.ticker);
      const factors = meta ? extractStockVgmFactors(meta) : null;
      return {
        ticker: item.ticker,
        companyName: meta?.name ?? item.ticker,
        sector: meta?.sector ?? 'Unclassified',
        weightPct: item.weightPct,
        startPrice,
        endPrice,
        stockReturnPct,
        contributionPct,
        alphaVsNiftyPct,
        vgmGrade: (factors?.vgmGrade ?? meta?.vgmGrade ?? 'C') as Grade,
        compositeVgm: factors?.compositeVgm ?? meta?.vgmBreakdown?.rawWeightedScore ?? 50,
      };
    })
    .sort((a, b) => b.contributionPct - a.contributionPct);

  const metrics: VgmBasketMetrics = {
    basketReturnPct,
    niftyReturnPct,
    activeAlphaPct,
    basketCagrPct,
    niftyCagrPct,
    annualizedVolPct,
    niftyVolPct,
    beta,
    sharpeRatio,
    informationRatio,
    maxDrawdownPct: round2(maxBasketDd),
    niftyMaxDrawdownPct: round2(maxNiftyDd),
    upCapturePct,
    downCapturePct,
    winRateVsNiftyPct,
    estimatedCostDragPct: round2(totalCostDragPct),
    rebalanceCount,
    tradingPeriods: nPeriods,
    startDate: niftyDates[0],
    endDate: niftyDates[niftyDates.length - 1],
  };

  return {
    horizon,
    costMode,
    rebalanceMode,
    benchmark: 'NIFTY 50',
    dataSource: 'Real NSE Closing Prices & ^NSEI Nifty 50 (Yahoo Finance)',
    disclosure:
      'Constituent Historical Performance reflects real historical prices of the current VGM-selected basket vs. Nifty 50 (^NSEI). For zero-lookahead out-of-sample tracking, save the basket and monitor Forward Tracking since creation.',
    metrics,
    series,
    attribution,
    missingTickers,
    fetchedAtIso: new Date().toISOString(),
  };
}

/**
 * Computes real-price historical performance for a single VGM basket vs. Nifty 50 (^NSEI).
 */
export async function computeLiveBasketPerformance(params: {
  constituents: BasketConstituentInput[];
  horizon: VgmBasketHorizon;
  costMode: VgmBasketCostMode;
  rebalanceMode: VgmBasketRebalanceMode;
  universeStocks: StockRecord[];
}): Promise<VgmBasketPerformanceResponse> {
  const { constituents, horizon, costMode, rebalanceMode, universeStocks } = params;
  const cleaned = constituents
    .map((c) => ({
      ticker: c.ticker.trim().toUpperCase(),
      weightPct: c.weightPct,
    }))
    .filter((c) => /^[A-Z0-9&-]{1,24}$/.test(c.ticker));

  if (cleaned.length === 0) {
    throw new Error('Add at least one valid NSE ticker to calculate basket performance.');
  }

  const yahooSyms = [...cleaned.map((c) => `${c.ticker}.NS`), NIFTY50_SYMBOL];
  const fetched = await fetchYahooHistoricalSeriesForBasket(yahooSyms, horizon);

  const niftySeries = fetched.get(NIFTY50_SYMBOL);
  if (!niftySeries || niftySeries.closes.length < 2) {
    throw new Error('Unable to fetch live Nifty 50 (^NSEI) historical series from Yahoo Finance.');
  }

  const stockSeriesByTicker = new Map<string, HistoricalCloseSeries>();
  for (const c of cleaned) {
    const s = fetched.get(`${c.ticker}.NS`);
    if (s) stockSeriesByTicker.set(c.ticker, s);
  }

  const stockMetaByTicker = new Map<string, StockRecord>(
    universeStocks.map((s) => [s.ticker.toUpperCase(), s])
  );

  return computeBasketRelativePerformanceFromSeries({
    constituents: cleaned,
    stockSeriesByTicker,
    niftySeries,
    stockMetaByTicker,
    horizon,
    costMode,
    rebalanceMode,
  });
}

const COMPARE_PALETTE = ['#10B981', '#F59E0B', '#38BDF8', '#F43F5E'];

/**
 * Compares 2 to 4 named VGM baskets against Nifty 50 (^NSEI) on a single aligned timeline.
 */
export async function compareLiveVgmBaskets(params: {
  baskets: Array<{
    id: string;
    name: string;
    constituents: BasketConstituentInput[];
  }>;
  horizon: VgmBasketHorizon;
  costMode: VgmBasketCostMode;
  rebalanceMode: VgmBasketRebalanceMode;
  universeStocks: StockRecord[];
}): Promise<VgmBasketCompareResponse> {
  const { baskets, horizon, costMode, rebalanceMode, universeStocks } = params;
  const limited = baskets.slice(0, 4).filter((b) => b.constituents.length > 0);
  if (limited.length === 0) {
    throw new Error('Provide at least one basket with constituents to compare.');
  }

  const allSymbols = new Set<string>([NIFTY50_SYMBOL]);
  for (const b of limited) {
    for (const c of b.constituents) {
      const t = c.ticker.trim().toUpperCase();
      if (/^[A-Z0-9&-]{1,24}$/.test(t)) allSymbols.add(`${t}.NS`);
    }
  }

  const fetched = await fetchYahooHistoricalSeriesForBasket(Array.from(allSymbols), horizon);
  const niftySeries = fetched.get(NIFTY50_SYMBOL);
  if (!niftySeries || niftySeries.closes.length < 2) {
    throw new Error('Unable to fetch Nifty 50 (^NSEI) historical series for comparison.');
  }

  const stockMetaByTicker = new Map<string, StockRecord>(
    universeStocks.map((s) => [s.ticker.toUpperCase(), s])
  );

  const basketResults = limited.map((b, idx) => {
    const stockSeriesByTicker = new Map<string, HistoricalCloseSeries>();
    for (const c of b.constituents) {
      const t = c.ticker.trim().toUpperCase();
      const s = fetched.get(`${t}.NS`);
      if (s) stockSeriesByTicker.set(t, s);
    }
    const perf = computeBasketRelativePerformanceFromSeries({
      constituents: b.constituents,
      stockSeriesByTicker,
      niftySeries,
      stockMetaByTicker,
      horizon,
      costMode,
      rebalanceMode,
    });
    const summary: VgmBasketCompareItem = {
      id: b.id,
      name: b.name,
      color: COMPARE_PALETTE[idx % COMPARE_PALETTE.length],
      constituentCount: perf.attribution.length,
      returnPct: perf.metrics.basketReturnPct,
      alphaVsNiftyPct: perf.metrics.activeAlphaPct,
      maxDrawdownPct: perf.metrics.maxDrawdownPct,
      sharpeRatio: perf.metrics.sharpeRatio,
      beta: perf.metrics.beta,
    };
    return { summary, perf };
  });

  const baseSeries = basketResults[0].perf.series;
  const mergedSeries: Array<Record<string, string | number>> = baseSeries.map((pt, i) => {
    const row: Record<string, string | number> = {
      date: pt.date,
      label: pt.label,
      nifty50: pt.niftyValue,
    };
    for (const res of basketResults) {
      row[res.summary.id] = res.perf.series[i]?.basketValue ?? 100;
    }
    return row;
  });

  return {
    horizon,
    costMode,
    rebalanceMode,
    niftyReturnPct: basketResults[0].perf.metrics.niftyReturnPct,
    niftyMaxDrawdownPct: basketResults[0].perf.metrics.niftyMaxDrawdownPct,
    baskets: basketResults.map((r) => r.summary),
    series: mergedSeries,
    fetchedAtIso: new Date().toISOString(),
  };
}
