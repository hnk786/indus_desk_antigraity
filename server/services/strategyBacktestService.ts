import fs from 'node:fs';
import path from 'node:path';
import { computeHierarchyRankings } from '../engines/vgmEngine.ts';
import {
  ALL_STRATEGIES,
  buildIndicatorSnapshotFromTerminal,
  buildRollingSnapshotsForBars,
  buildSyntheticStockFallback,
  computeIndexClosesByDate,
  computeIndexRegimeByDate,
  computeTransactionChargesInr,
  evaluatePositionExit,
  evaluateStrategy,
  inferStrikeStep,
  resolveExpiryDate,
  resolveLotSize,
  resolveOptionStrike,
  simulateStrategiesOnSymbolBars,
  validateStrategyConfig,
} from '../engines/strategy/index.ts';
import { isIndexTicker, isNiftyFnoTicker } from '../../src/data/nseUniverses.ts';
import { buildStockMfOwnership } from '../../src/utils/analytics.ts';
import {
  buildFyersFuturesSymbol,
  fetchFyersOptionChainDetailed,
  fetchFyersQuotesBatch,
  formatFyersContractLabel,
  fyersRateLimiter,
  toFyersUnderlyingSymbol,
  type FyersChainLookupResult,
  type FyersQuoteSample,
} from './fyersRateLimiter.ts';
import { runRealCurrentExpiryFnoBacktest } from './fnoCurrentExpiryBacktest.ts';
import type { ServerBrokerConfig } from './fnoBrokerService.ts';
import type {
  ChartOhlcvBar,
  MarketDataset,
  RrgQuadrant,
  StockRecord,
} from '../../src/types/market.ts';
import type {
  ExpiryRule,
  FnoBacktestMeta,
  ForwardDeploymentConfig,
  FyersRateLimitSnapshot,
  MarketTick,
  PendingForwardSignal,
  Position,
  PositionLegState,
  SkippedForwardSignalNotice,
  StrategyConfig,
  StrategyTradeRecord,
} from '../../src/types/strategy.ts';

const CACHE_DIR = path.resolve(process.cwd(), '.cache');
const STRATEGY_OHLCV_CACHE_FILE = path.join(CACHE_DIR, 'strategy-ohlcv-2y-v1.json');
const CACHE_TTL_BACKTEST_MS = 4 * 60 * 60 * 1000; // 4 hours for historical daily bars
const CACHE_TTL_FORWARD_MS = 3 * 60 * 1000; // 3 minutes for live forward MTM bars
const MAX_CONCURRENCY = 16;

interface CachedBarEntry {
  fetchedAt: number;
  bars: ChartOhlcvBar[];
}

const barCache = new Map<string, CachedBarEntry>();
let diskLoaded = false;

function hydrateDiskCache() {
  if (diskLoaded) return;
  diskLoaded = true;
  try {
    if (fs.existsSync(STRATEGY_OHLCV_CACHE_FILE)) {
      const parsed = JSON.parse(
        fs.readFileSync(STRATEGY_OHLCV_CACHE_FILE, 'utf8')
      ) as Record<string, CachedBarEntry>;
      if (parsed && typeof parsed === 'object') {
        const now = Date.now();
        for (const [k, v] of Object.entries(parsed)) {
          if (v && Array.isArray(v.bars) && now - v.fetchedAt < CACHE_TTL_BACKTEST_MS * 2) {
            barCache.set(k.toUpperCase(), v);
          }
        }
      }
    }
  } catch {
    // ignore corrupt disk cache
  }
}

function flushDiskCache() {
  try {
    if (!fs.existsSync(CACHE_DIR)) fs.mkdirSync(CACHE_DIR, { recursive: true });
    // Retain up to 540 symbols so the entire Nifty 500 + Sector Indices stay warm
    const entries = Array.from(barCache.entries())
      .sort((a, b) => b[1].fetchedAt - a[1].fetchedAt)
      .slice(0, 540);
    const obj: Record<string, CachedBarEntry> = {};
    for (const [k, v] of entries) obj[k] = v;
    fs.writeFileSync(STRATEGY_OHLCV_CACHE_FILE, JSON.stringify(obj), 'utf8');
  } catch {
    // non-fatal
  }
}

function toYahooTicker(ticker: string): string {
  const upper = ticker.trim().toUpperCase().replace(/^NSE:/, '').replace(/^BSE:/, '');
  if (upper === 'NIFTY' || upper === 'NIFTY 50' || upper === 'NIFTY50') return '^NSEI';
  if (upper === 'BANK NIFTY' || upper === 'BANKNIFTY' || upper === 'NIFTY BANK') return '^NSEBANK';
  if (upper === 'NIFTY 500') return '^CRSLDX';
  if (upper === 'FINNIFTY' || upper === 'NIFTY FIN SERVICE') return 'NIFTY_FIN_SERVICE.NS';
  if (upper === 'MIDCPNIFTY' || upper === 'NIFTY MIDCAP 100') return 'NIFTY_MIDCAP_100.NS';
  if (upper === 'SENSEX' || upper === 'BSE SENSEX') return '^BSESN';
  if (upper.startsWith('^') || upper.endsWith('.NS') || upper.endsWith('.BO')) return upper;
  return `${upper}.NS`;
}

async function fetchYahooDaily2yBars(ticker: string): Promise<ChartOhlcvBar[]> {
  const yahooSym = toYahooTicker(ticker);
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(
    yahooSym
  )}?interval=1d&range=2y&includePrePost=false`;

  const resp = await fetch(url, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (compatible; IndusEquityDesk/1.0)',
      Accept: 'application/json',
    },
    signal: AbortSignal.timeout(8500),
  });
  if (!resp.ok) return [];

  const payload = (await resp.json()) as {
    chart?: {
      result?: Array<{
        timestamp?: number[];
        indicators?: {
          quote?: Array<{
            open?: Array<number | null>;
            high?: Array<number | null>;
            low?: Array<number | null>;
            close?: Array<number | null>;
            volume?: Array<number | null>;
          }>;
        };
      }>;
    };
  };

  const res = payload.chart?.result?.[0];
  if (!res || !Array.isArray(res.timestamp) || res.timestamp.length < 30) return [];
  const q = res.indicators?.quote?.[0];
  const opens = q?.open ?? [];
  const highs = q?.high ?? [];
  const lows = q?.low ?? [];
  const closes = q?.close ?? [];
  const vols = q?.volume ?? [];

  const bars: ChartOhlcvBar[] = [];
  for (let i = 0; i < res.timestamp.length; i++) {
    const c = closes[i];
    if (typeof c !== 'number' || !Number.isFinite(c) || c <= 0) continue;
    const o = typeof opens[i] === 'number' && opens[i]! > 0 ? opens[i]! : c;
    const h = typeof highs[i] === 'number' && highs[i]! > 0 ? highs[i]! : Math.max(o, c);
    const l = typeof lows[i] === 'number' && lows[i]! > 0 ? lows[i]! : Math.min(o, c);
    const v = typeof vols[i] === 'number' && vols[i]! >= 0 ? vols[i]! : 0;
    bars.push({
      timestamp: res.timestamp[i] * 1000,
      open: Number(o.toFixed(2)),
      high: Number(Math.max(h, o, c).toFixed(2)),
      low: Number(Math.min(l, o, c).toFixed(2)),
      close: Number(c.toFixed(2)),
      volume: v,
    });
  }
  return bars;
}

export async function loadBarsBatch(
  tickers: string[],
  ttlMs: number
): Promise<{
  barsMap: Map<string, ChartOhlcvBar[]>;
  cacheHits: number;
  fetchedCount: number;
}> {
  hydrateDiskCache();
  const unique = Array.from(new Set(tickers.map((t) => t.trim().toUpperCase()).filter(Boolean)));
  const barsMap = new Map<string, ChartOhlcvBar[]>();
  const toFetch: string[] = [];
  const now = Date.now();
  let cacheHits = 0;

  for (const sym of unique) {
    const cached = barCache.get(sym);
    if (cached && now - cached.fetchedAt < ttlMs && cached.bars.length >= 30) {
      barsMap.set(sym, cached.bars);
      cacheHits += 1;
    } else {
      toFetch.push(sym);
    }
  }

  let fetchedCount = 0;
  if (toFetch.length > 0) {
    let cursor = 0;
    const workers = Array.from({ length: Math.min(MAX_CONCURRENCY, toFetch.length) }, async () => {
      while (cursor < toFetch.length) {
        const idx = cursor++;
        const sym = toFetch[idx];
        try {
          const bars = await fetchYahooDaily2yBars(sym);
          if (bars.length >= 30) {
            barCache.set(sym, { fetchedAt: Date.now(), bars });
            barsMap.set(sym, bars);
            fetchedCount += 1;
          } else {
            // Fall back to stale cache if Yahoo transiently failed
            const stale = barCache.get(sym);
            if (stale && stale.bars.length >= 30) {
              barsMap.set(sym, stale.bars);
            }
          }
        } catch {
          const stale = barCache.get(sym);
          if (stale && stale.bars.length >= 30) {
            barsMap.set(sym, stale.bars);
          }
        }
      }
    });
    await Promise.all(workers);
    if (fetchedCount > 0) flushDiskCache();
  }

  return { barsMap, cacheHits, fetchedCount };
}

export function buildDatasetMaps(dataset: MarketDataset) {
  const stockMap = new Map<string, StockRecord>();
  for (const s of dataset.stocks) {
    stockMap.set(s.ticker.toUpperCase(), s);
  }
  const ownershipMap = buildStockMfOwnership(dataset.stocks, dataset.mutualFunds);
  const sectorQuadrantMap = new Map<string, RrgQuadrant>();
  if (dataset.stocks.length > 0) {
    const hierarchy = computeHierarchyRankings(dataset.stocks);
    for (const sec of hierarchy.sector) {
      sectorQuadrantMap.set(sec.name, sec.quadrant);
    }
  }
  const vixTape = dataset.tape.find(
    (t) =>
      t.symbol.toUpperCase().includes('INDIA VIX') ||
      t.label.toUpperCase().includes('INDIA VIX')
  );
  const indiaVix =
    vixTape?.lastValue && Number.isFinite(vixTape.lastValue) ? vixTape.lastValue : 14.5;

  return { stockMap, ownershipMap, sectorQuadrantMap, indiaVix };
}

function mergeValidatedStrategies(customStrategies?: StrategyConfig[]): StrategyConfig[] {
  const map = new Map<string, StrategyConfig>(ALL_STRATEGIES.map((s) => [s.id, s]));
  if (Array.isArray(customStrategies)) {
    for (const cs of customStrategies.slice(0, 30)) {
      if (!cs || typeof cs !== 'object') continue;
      const check = validateStrategyConfig(cs);
      if (check.valid) {
        map.set(cs.id, cs);
      }
    }
  }
  return Array.from(map.values());
}

export async function runStrategyBatchBacktest(
  dataset: MarketDataset,
  params: {
    tickers: string[];
    lookbackDays?: number;
    capitalPerTradeInr?: number;
    strategyIds?: string[];
    customStrategies?: StrategyConfig[];
    closeOpenTradesAtEnd?: boolean;
    brokerConfig?: ServerBrokerConfig | null;
  }
): Promise<{
  trades: StrategyTradeRecord[];
  symbolsScanned: number;
  symbolsWithBars: number;
  cacheHits: number;
  fetchedCount: number;
  fnoBacktestMeta: FnoBacktestMeta;
  fyersBudget: FyersRateLimitSnapshot;
}> {
  const lookbackDays = Math.max(30, Math.min(730, params.lookbackDays ?? 365));
  const capitalPerTradeInr = Math.max(10_000, Math.min(10_000_000, params.capitalPerTradeInr ?? 100_000));
  const combinedStrategies = mergeValidatedStrategies(params.customStrategies);
  const targetStrategies =
    params.strategyIds && params.strategyIds.length > 0
      ? combinedStrategies.filter((s) => params.strategyIds!.includes(s.id))
      : combinedStrategies;

  // Separate Equity Cash vs F&O strategies so F&O NEVER generates hallucinated spot-proxy P&L
  const equityStrategies = targetStrategies.filter((s) => s.segment === 'EQUITY');
  const fnoStrategies = targetStrategies.filter((s) => s.segment === 'FNO');

  const { barsMap, cacheHits, fetchedCount } = await loadBarsBatch(
    ['NIFTY 50', ...params.tickers],
    CACHE_TTL_BACKTEST_MS
  );
  const { stockMap, ownershipMap, sectorQuadrantMap, indiaVix } = buildDatasetMaps(dataset);
  const niftyBars = barsMap.get('NIFTY 50') ?? [];
  const niftyRegimeByDate = computeIndexRegimeByDate(niftyBars);
  const niftyClosesByDate = computeIndexClosesByDate(niftyBars);

  const allTrades: StrategyTradeRecord[] = [];
  let symbolsWithBars = 0;

  for (const rawSym of params.tickers) {
    const sym = rawSym.trim().toUpperCase();
    const bars = barsMap.get(sym);
    if (!bars || bars.length < 35) continue;
    symbolsWithBars += 1;

    if (equityStrategies.length > 0) {
      const latestTs = bars[bars.length - 1].timestamp;
      const cutoffMs = latestTs - lookbackDays * 86_400_000;
      let startIdx = bars.findIndex((b) => b.timestamp >= cutoffMs);
      if (startIdx < 25) startIdx = 25;
      if (startIdx >= bars.length - 1) startIdx = Math.max(25, bars.length - 20);

      const { tradesByStrategy } = simulateStrategiesOnSymbolBars({
        strategies: equityStrategies,
        symbol: sym,
        bars,
        stock: stockMap.get(sym) ?? null,
        mfOwnership: ownershipMap[sym] ?? null,
        deals: dataset.deals,
        disclosures: dataset.reg30Disclosures,
        calendars: dataset.calendars,
        sectorQuadrantMap,
        indiaVix,
        capitalPerTradeInr,
        mode: 'BACKTEST',
        startBarOffset: startIdx,
        closeOpenTradesAtEnd: Boolean(params.closeOpenTradesAtEnd),
        niftyRegimeByDate,
        niftyClosesByDate,
      });

      for (const list of tradesByStrategy.values()) {
        allTrades.push(...list);
      }
    }
  }

  // Real Current-Active-Expiry F&O Backtesting via Fyers /data/history (zero synthetic fallback)
  const fnoRes = await runRealCurrentExpiryFnoBacktest({
    dataset,
    fnoStrategies,
    tickers: params.tickers,
    barsMap,
    stockMap,
    ownershipMap,
    sectorQuadrantMap,
    indiaVix,
    brokerConfig: params.brokerConfig ?? null,
    closeOpenTradesAtEnd: Boolean(params.closeOpenTradesAtEnd),
    niftyRegimeByDate,
    niftyClosesByDate,
  });

  allTrades.push(...fnoRes.trades);

  return {
    trades: allTrades,
    symbolsScanned: params.tickers.length,
    symbolsWithBars,
    cacheHits,
    fetchedCount,
    fnoBacktestMeta: fnoRes.meta,
    fyersBudget: fyersRateLimiter.getSnapshot(),
  };
}

function hasLiveBrokerSession(cfg?: ServerBrokerConfig | null): boolean {
  if (!cfg) return false;
  if (cfg.brokerId === 'FYERS') {
    return Boolean(cfg.accessToken?.trim() && (cfg.apiKey?.trim() || cfg.clientId?.trim() || cfg.accessToken.includes(':')));
  }
  if (cfg.brokerId === 'DHAN') return Boolean(cfg.accessToken?.trim() && cfg.clientId?.trim());
  if (cfg.brokerId === 'FIVEPAISA') {
    return Boolean(cfg.accessToken?.trim() && cfg.apiKey?.trim() && cfg.clientId?.trim());
  }
  if (cfg.brokerId === 'UPSTOX' || cfg.brokerId === 'TRUEDATA') return Boolean(cfg.accessToken?.trim());
  return false;
}

function computeFnoLegChargesInr(
  legs: PositionLegState[],
  isClosed: boolean
): number {
  if (legs.length === 0) return 0;
  const orderCount = legs.length * (isClosed ? 2 : 1);
  const brokerage = orderCount * 20;
  let sellTurnover = 0;
  let optTurnover = 0;
  let futTurnover = 0;

  for (const leg of legs) {
    const qty = Math.max(1, leg.quantity || 1);
    const entryVal = Math.max(0, leg.entryPrice) * qty;
    const exitVal = Math.max(0, leg.exitPrice ?? leg.currentPrice ?? leg.entryPrice) * qty;
    if (leg.instrument === 'FUT') {
      futTurnover += entryVal + (isClosed ? exitVal : 0);
      if (leg.side === 'SELL') sellTurnover += entryVal;
      else if (isClosed) sellTurnover += exitVal;
    } else {
      optTurnover += entryVal + (isClosed ? exitVal : 0);
      if (leg.side === 'SELL') sellTurnover += entryVal;
      else if (isClosed) sellTurnover += exitVal;
    }
  }

  const stt = optTurnover > 0 ? sellTurnover * 0.001 : sellTurnover * 0.0002;
  const exchTxn = optTurnover * 0.00035 + futTurnover * 0.000018;
  const stamp = optTurnover * 0.00003 + futTurnover * 0.00002;
  const gst = (brokerage + exchTxn) * 0.18;
  return Number((brokerage + stt + exchTxn + stamp + gst).toFixed(2));
}

function enrichLegsAndComputeGrossPnl(
  legs: PositionLegState[],
  isClosed: boolean,
  exitTimeIso?: string,
  exitSpotPrice?: number
): { legs: PositionLegState[]; grossPnlInr: number } {
  let grossPnlInr = 0;
  const updated = legs.map((leg) => {
    const qty = Math.max(1, leg.quantity || 1);
    const refPx =
      isClosed && typeof leg.exitPrice === 'number' && leg.exitPrice > 0
        ? leg.exitPrice
        : leg.currentPrice > 0
        ? leg.currentPrice
        : leg.entryPrice;
    const legGross =
      leg.side === 'BUY'
        ? (refPx - leg.entryPrice) * qty
        : (leg.entryPrice - refPx) * qty;
    const legPct =
      leg.entryPrice > 0
        ? ((leg.side === 'BUY' ? refPx - leg.entryPrice : leg.entryPrice - refPx) /
            leg.entryPrice) *
          100
        : 0;
    grossPnlInr += legGross;
    return {
      ...leg,
      currentPrice: Number(refPx.toFixed(2)),
      ...(isClosed ? { exitPrice: Number(refPx.toFixed(2)) } : {}),
      ...(isClosed && exitTimeIso ? { exitTimeIso: leg.exitTimeIso || exitTimeIso } : {}),
      ...(isClosed && exitSpotPrice !== undefined ? { exitSpotPrice } : {}),
      legGrossPnlInr: Number(legGross.toFixed(2)),
      legPnlPct: Number(legPct.toFixed(2)),
    };
  });
  return { legs: updated, grossPnlInr: Number(grossPnlInr.toFixed(2)) };
}

function estimateFnoMarginOrDebitCapitalInr(
  strategy: StrategyConfig,
  legs: PositionLegState[],
  spotPrice: number
): number {
  let netDebit = 0;
  let shortNotional = 0;
  for (const leg of legs) {
    const qty = Math.max(1, leg.quantity);
    if (leg.side === 'BUY') {
      netDebit += leg.entryPrice * qty;
    } else {
      netDebit -= leg.entryPrice * qty;
      shortNotional += Math.max(spotPrice, leg.strike ?? spotPrice) * qty;
    }
  }
  const hasShortOrFut = legs.some((l) => l.side === 'SELL' || l.instrument === 'FUT');
  if (!hasShortOrFut && netDebit > 0) {
    return Number(Math.max(1000, netDebit).toFixed(2));
  }
  if (strategy.instrumentType === 'FUT') {
    const futNotional = legs.reduce(
      (s, l) => s + spotPrice * Math.max(1, l.quantity),
      0
    );
    return Number(Math.max(25_000, futNotional * 0.2).toFixed(2));
  }
  // Spread / Condor / Short option blocked margin approximation (~18% notional or 40k floor)
  return Number(Math.max(40_000, shortNotional * 0.18).toFixed(2));
}

async function resolveNonFyersBrokerQuotes(params: {
  brokerConfig: ServerBrokerConfig;
  symbol: string;
  expiryDate: string;
  spotPrice: number;
}): Promise<{ spotPrice: number; rows: Array<{ strike: number; ceLtp: number; peLtp: number; ceIv?: number; peIv?: number }> } | { error: string }> {
  try {
    const mod = await import('./fnoBrokerService.ts');
    const isIdx = isIndexTicker(params.symbol);
    const res = await mod.tryFetchBrokerOptionChain({
      querySymbol: params.symbol,
      isIndex: isIdx,
      expiry: params.expiryDate,
      spotPrice: params.spotPrice,
      brokerConfig: params.brokerConfig,
    });
    if (res.error || !res.rows || res.rows.length === 0) {
      return { error: res.error || 'Broker returned no live option chain rows.' };
    }
    return {
      spotPrice: res.spotPrice && res.spotPrice > 0 ? res.spotPrice : params.spotPrice,
      rows: res.rows,
    };
  } catch (err) {
    return { error: err instanceof Error ? err.message : 'Broker chain lookup failed.' };
  }
}

export async function evaluateForwardDeploymentsTick(
  dataset: MarketDataset,
  params: {
    deployments: ForwardDeploymentConfig[];
    openTrades: StrategyTradeRecord[];
    universeTickers: string[];
    dailyAccountPnlPct?: number;
    customStrategies?: StrategyConfig[];
    brokerConfig?: ServerBrokerConfig | null;
    pendingSignals?: PendingForwardSignal[];
  }
): Promise<{
  updatedOpenTrades: StrategyTradeRecord[];
  newlyOpenedTrades: StrategyTradeRecord[];
  queuedPendingSignals: PendingForwardSignal[];
  skippedEntries: SkippedForwardSignalNotice[];
  fyersBudget: FyersRateLimitSnapshot;
  symbolsEvaluated: number;
  evaluatedAtIso: string;
}> {
  const evaluatedAtIso = new Date().toISOString();
  const activeDeployments = params.deployments.filter((d) => d.status === 'ACTIVE');
  const incomingPending = Array.isArray(params.pendingSignals) ? params.pendingSignals : [];
  if (
    activeDeployments.length === 0 &&
    params.openTrades.length === 0 &&
    incomingPending.length === 0
  ) {
    return {
      updatedOpenTrades: [],
      newlyOpenedTrades: [],
      queuedPendingSignals: [],
      skippedEntries: [],
      fyersBudget: fyersRateLimiter.getSnapshot(),
      symbolsEvaluated: 0,
      evaluatedAtIso,
    };
  }

  const neededTickers = new Set<string>(
    params.openTrades.map((t) => t.symbol.toUpperCase())
  );
  for (const sym of params.universeTickers) {
    neededTickers.add(sym.toUpperCase());
  }
  for (const p of incomingPending) {
    neededTickers.add(p.symbol.toUpperCase());
  }

  const { barsMap } = await loadBarsBatch(
    Array.from(neededTickers),
    CACHE_TTL_FORWARD_MS
  );
  const { stockMap, ownershipMap, sectorQuadrantMap, indiaVix } = buildDatasetMaps(dataset);

  const combinedStrategies = mergeValidatedStrategies(params.customStrategies);
  const strategyById = new Map<string, StrategyConfig>(
    combinedStrategies.map((s) => [s.id, s])
  );
  const brokerCfg = params.brokerConfig ?? null;
  const brokerOnline = hasLiveBrokerSession(brokerCfg);
  const isFyers = brokerCfg?.brokerId === 'FYERS' && brokerOnline;

  // ---------------------------------------------------------------------------
  // 1. BATCH REPRICE OPEN TRADES (1 HTTP /data/quotes call for up to 50 legs!)
  // ---------------------------------------------------------------------------
  const fyersQuotesMap = new Map<string, FyersQuoteSample>();
  if (isFyers && params.openTrades.length > 0) {
    const batchSyms = new Set<string>();
    for (const t of params.openTrades) {
      if (t.status !== 'OPEN') continue;
      batchSyms.add(toFyersUnderlyingSymbol(t.symbol));
      for (const leg of t.resolvedLegs ?? []) {
        if (leg.brokerSymbol) batchSyms.add(leg.brokerSymbol);
        else if (leg.instrument === 'FUT') {
          batchSyms.add(buildFyersFuturesSymbol(leg.symbol || t.symbol, leg.expiryDate));
        }
      }
    }
    if (batchSyms.size > 0) {
      const qRes = await fetchFyersQuotesBatch(brokerCfg!, Array.from(batchSyms), 'NORMAL');
      for (const [k, v] of qRes.quotes.entries()) {
        fyersQuotesMap.set(k, v);
      }
    }
  }

  const updatedOpenTrades: StrategyTradeRecord[] = [];
  const openKeys = new Set<string>();
  const openCountByDeployment = new Map<string, number>();

  for (const trade of params.openTrades) {
    if (trade.status !== 'OPEN') continue;
    const strategy = strategyById.get(trade.strategyId);
    const sym = trade.symbol.toUpperCase();
    const bars = barsMap.get(sym);
    const stock = stockMap.get(sym) ?? null;

    if (!strategy || !bars || bars.length < 25) {
      openKeys.add(`${trade.deploymentId ?? trade.strategyId}::${sym}`);
      openCountByDeployment.set(
        trade.deploymentId ?? trade.strategyId,
        (openCountByDeployment.get(trade.deploymentId ?? trade.strategyId) ?? 0) + 1
      );
      updatedOpenTrades.push(trade);
      continue;
    }

    const { frames, fullTerminalSnap } = buildRollingSnapshotsForBars({
      symbol: sym,
      bars,
      stock,
      mfOwnership: ownershipMap[sym] ?? null,
      deals: dataset.deals,
      disclosures: dataset.reg30Disclosures,
      calendars: dataset.calendars,
      sectorQuadrantMap,
      indiaVix,
      startBarOffset: bars.length - 1,
    });

    const latestFrame = frames[frames.length - 1];
    const latestBar = bars[bars.length - 1];
    const snapshot = latestFrame?.snapshot ?? fullTerminalSnap;
    const liveSpotFromFyers = isFyers
      ? fyersQuotesMap.get(toFyersUnderlyingSymbol(sym))?.ltp
      : undefined;
    const activeSpot =
      liveSpotFromFyers && liveSpotFromFyers > 0 ? liveSpotFromFyers : latestBar.close;

    const tick: MarketTick = {
      symbol: sym,
      timestampIso: evaluatedAtIso,
      open: latestBar.open,
      high: Math.max(latestBar.high, activeSpot),
      low: Math.min(latestBar.low, activeSpot),
      close: activeSpot,
      volume: latestBar.volume,
      indiaVix,
      dailyAccountPnlPct: params.dailyAccountPnlPct,
    };

    // F&O TRADES: STRICT LIVE BROKER LEG REPRICING (NO BSM FALLBACK)
    if (trade.segment === 'FNO' && (trade.resolvedLegs?.length ?? 0) > 0) {
      let allLegsLive = brokerOnline;
      let nonFyersRows:
        | Array<{ strike: number; ceLtp: number; peLtp: number; ceIv?: number; peIv?: number }>
        | null = null;

      // If non-Fyers broker OR legacy F&O trade missing brokerSymbol, fetch chain once
      const hasMissingBrokerSym = trade.resolvedLegs.some(
        (l) => (l.instrument === 'CE' || l.instrument === 'PE') && !l.brokerSymbol
      );
      let fyersFallbackChain: FyersChainLookupResult | null = null;
      if (isFyers && hasMissingBrokerSym) {
        const expTarget = trade.resolvedLegs.find((l) => l.expiryDate)?.expiryDate;
        const cRes = await fetchFyersOptionChainDetailed(brokerCfg!, sym, {
          targetExpiryDate: expTarget,
          strikeCount: 25,
          priority: 'NORMAL',
        });
        if (!('error' in cRes)) {
          fyersFallbackChain = cRes;
        }
      } else if (brokerOnline && !isFyers) {
        const expTarget = trade.resolvedLegs.find((l) => l.expiryDate)?.expiryDate || evaluatedAtIso.slice(0, 10);
        const nfRes = await resolveNonFyersBrokerQuotes({
          brokerConfig: brokerCfg!,
          symbol: sym,
          expiryDate: expTarget,
          spotPrice: activeSpot,
        });
        if (!('error' in nfRes)) {
          nonFyersRows = nfRes.rows;
        }
      }

      const repricedLegs: PositionLegState[] = trade.resolvedLegs.map((leg) => {
        let liveLtp = 0;
        let resolvedBrokerSym = leg.brokerSymbol;

        if (isFyers) {
          if (resolvedBrokerSym && fyersQuotesMap.get(resolvedBrokerSym)?.ltp) {
            liveLtp = fyersQuotesMap.get(resolvedBrokerSym)!.ltp;
          } else if (leg.instrument === 'FUT') {
            const futSym =
              resolvedBrokerSym || buildFyersFuturesSymbol(leg.symbol || sym, leg.expiryDate);
            const q = fyersQuotesMap.get(futSym);
            if (q?.ltp && q.ltp > 0) {
              liveLtp = q.ltp;
              resolvedBrokerSym = futSym;
            }
          } else if (
            fyersFallbackChain &&
            (leg.instrument === 'CE' || leg.instrument === 'PE') &&
            leg.strike !== undefined
          ) {
            const match = fyersFallbackChain.contracts.get(`${leg.instrument}:${leg.strike}`);
            if (match && match.ltp > 0) {
              liveLtp = match.ltp;
              resolvedBrokerSym = match.brokerSymbol;
            }
          }
        } else if (nonFyersRows && leg.strike !== undefined) {
          const row = nonFyersRows.find((r) => Math.abs(r.strike - leg.strike!) < 0.01);
          if (row) {
            liveLtp = leg.instrument === 'CE' ? row.ceLtp : row.peLtp;
          }
        }

        if (liveLtp > 0) {
          return {
            ...leg,
            ...(resolvedBrokerSym ? { brokerSymbol: resolvedBrokerSym } : {}),
            currentPrice: Number(liveLtp.toFixed(2)),
            quoteStatus: 'LIVE' as const,
          };
        }
        allLegsLive = false;
        return {
          ...leg,
          quoteStatus: 'STALE' as const,
        };
      });

      const { legs: computedLegs, grossPnlInr } = enrichLegsAndComputeGrossPnl(
        repricedLegs,
        false
      );
      const returnPct = Number(
        ((grossPnlInr / Math.max(1, trade.allocatedCapitalInr)) * 100).toFixed(2)
      );
      const mfePct = Number(Math.max(trade.mfePct, returnPct).toFixed(2));
      const maePct = Number(Math.min(trade.maePct, returnPct).toFixed(2));
      let highWaterMarkPnlPct = Number(Math.max(trade.highWaterMarkPnlPct, returnPct).toFixed(2));

      let nextStatus: 'OPEN' | 'CLOSED' = 'OPEN';
      let exitReason = trade.exitReason;
      let exitDetail = allLegsLive
        ? trade.exitDetail
        : 'Awaiting live broker leg quote (stale prices preserved — zero hallucination)';
      let exitPrice = trade.exitPrice;
      let exitTimeIso = trade.exitTimeIso;
      let exitTimestampMs = trade.exitTimestampMs;

      // Only evaluate auto-exits when live broker premiums are available for ALL legs
      if (allLegsLive) {
        const pos: Position = {
          positionId: trade.tradeId,
          strategyId: trade.strategyId,
          symbol: sym,
          segment: trade.segment,
          regime: trade.regime,
          openedAtIso: trade.entryTimeIso,
          allocatedCapital: trade.allocatedCapitalInr,
          legs: computedLegs,
          highWaterMarkPnlPct,
          stopLossPrice: trade.stopLossPrice,
          targetPrice: trade.targetPrice,
          expiryDate: computedLegs.find((l) => l.expiryDate)?.expiryDate,
          status: 'OPEN',
        };
        const exitCheck = evaluatePositionExit({
          position: pos,
          strategy,
          tick,
          snapshot,
          accountEquityInr: 1_000_000,
        });
        highWaterMarkPnlPct = Number(exitCheck.updatedHighWaterMarkPnlPct.toFixed(2));
        if (exitCheck.shouldExit) {
          nextStatus = 'CLOSED';
          exitReason = exitCheck.reason;
          exitPrice = Number(activeSpot.toFixed(2));
          exitTimeIso = evaluatedAtIso;
          exitTimestampMs = Date.now();
          exitDetail = exitCheck.detail;
        }
      }

      const finalLegBuild = enrichLegsAndComputeGrossPnl(
        computedLegs,
        nextStatus === 'CLOSED',
        exitTimeIso,
        nextStatus === 'CLOSED' ? Number(activeSpot.toFixed(2)) : undefined
      );
      const appliedCharges = computeFnoLegChargesInr(
        finalLegBuild.legs,
        nextStatus === 'CLOSED'
      );
      const netPnlInr = Number((finalLegBuild.grossPnlInr - appliedCharges).toFixed(2));
      const netPnlPct = Number(
        ((netPnlInr / Math.max(1, trade.allocatedCapitalInr)) * 100).toFixed(2)
      );
      const realizedRMultiple = Number(
        (netPnlInr / Math.max(1, trade.initialRiskInr)).toFixed(2)
      );
      const holdingDays = Math.max(
        0,
        Math.round((Date.now() - trade.entryTimestampMs) / 86_400_000)
      );

      if (nextStatus === 'OPEN') {
        const depKey = trade.deploymentId ?? trade.strategyId;
        openKeys.add(`${depKey}::${sym}`);
        openCountByDeployment.set(depKey, (openCountByDeployment.get(depKey) ?? 0) + 1);
      }

      updatedOpenTrades.push({
        ...trade,
        status: nextStatus,
        exitReason,
        exitDetail,
        exitPrice,
        exitTimeIso,
        exitTimestampMs,
        currentPrice: Number(activeSpot.toFixed(2)),
        highWaterMarkPnlPct,
        mfePct,
        maePct,
        holdingDays,
        grossPnlInr: finalLegBuild.grossPnlInr,
        estimatedChargesInr: appliedCharges,
        netPnlInr,
        netPnlPct,
        realizedRMultiple,
        resolvedLegs: finalLegBuild.legs,
        updatedAtIso: evaluatedAtIso,
      });
      continue;
    }

    // EQUITY (CASH) TRADES: live broker spot if available, else daily bar close
    const isLong = trade.direction !== 'SHORT';
    let nextStatus: 'OPEN' | 'CLOSED' = 'OPEN';
    let exitReason = trade.exitReason;
    let exitDetail = trade.exitDetail;
    let exitPrice = trade.exitPrice;
    let exitTimeIso = trade.exitTimeIso;
    let exitTimestampMs = trade.exitTimestampMs;
    let mfePct = trade.mfePct;
    let maePct = trade.maePct;
    let highWaterMarkPnlPct = trade.highWaterMarkPnlPct;

    const favPct = isLong
      ? ((Math.max(latestBar.high, activeSpot) - trade.entryPrice) / trade.entryPrice) * 100
      : ((trade.entryPrice - Math.min(latestBar.low, activeSpot)) / trade.entryPrice) * 100;
    const advPct = isLong
      ? ((Math.min(latestBar.low, activeSpot) - trade.entryPrice) / trade.entryPrice) * 100
      : ((trade.entryPrice - Math.max(latestBar.high, activeSpot)) / trade.entryPrice) * 100;
    mfePct = Math.max(mfePct, favPct);
    maePct = Math.min(maePct, advPct);

    const slTouched = isLong
      ? Math.min(latestBar.low, activeSpot) <= trade.stopLossPrice
      : Math.max(latestBar.high, activeSpot) >= trade.stopLossPrice;
    const tgtTouched = isLong
      ? Math.max(latestBar.high, activeSpot) >= trade.targetPrice
      : Math.min(latestBar.low, activeSpot) <= trade.targetPrice;

    if (slTouched) {
      nextStatus = 'CLOSED';
      exitReason = 'STOP_LOSS_HIT';
      exitPrice = trade.stopLossPrice;
      exitTimeIso = evaluatedAtIso;
      exitTimestampMs = Date.now();
      exitDetail = `Live SL ₹${trade.stopLossPrice.toFixed(1)} triggered`;
    } else if (tgtTouched) {
      nextStatus = 'CLOSED';
      exitReason = 'PROFIT_TARGET_HIT';
      exitPrice = trade.targetPrice;
      exitTimeIso = evaluatedAtIso;
      exitTimestampMs = Date.now();
      exitDetail = `Live Target ₹${trade.targetPrice.toFixed(1)} triggered`;
    } else if (snapshot) {
      const pos: Position = {
        positionId: trade.tradeId,
        strategyId: trade.strategyId,
        symbol: sym,
        segment: trade.segment,
        regime: trade.regime,
        openedAtIso: trade.entryTimeIso,
        allocatedCapital: trade.allocatedCapitalInr,
        legs: [
          {
            legId: 'fwd_leg',
            symbol: sym,
            side: isLong ? 'BUY' : 'SELL',
            instrument: 'EQ',
            quantity: Math.max(1, Math.round(trade.allocatedCapitalInr / trade.entryPrice)),
            entryPrice: trade.entryPrice,
            currentPrice: activeSpot,
          },
        ],
        highWaterMarkPnlPct,
        stopLossPrice: trade.stopLossPrice,
        targetPrice: trade.targetPrice,
        status: 'OPEN',
      };
      const exitCheck = evaluatePositionExit({
        position: pos,
        strategy,
        tick,
        snapshot,
        accountEquityInr: 1_000_000,
      });
      highWaterMarkPnlPct = exitCheck.updatedHighWaterMarkPnlPct;
      if (exitCheck.shouldExit) {
        nextStatus = 'CLOSED';
        exitReason = exitCheck.reason;
        exitPrice = activeSpot;
        exitTimeIso = evaluatedAtIso;
        exitTimestampMs = Date.now();
        exitDetail = exitCheck.detail;
      }
    }

    const refPrice = nextStatus === 'CLOSED' && exitPrice ? exitPrice : activeSpot;
    const movePct = isLong
      ? ((refPrice - trade.entryPrice) / trade.entryPrice) * 100
      : ((trade.entryPrice - refPrice) / trade.entryPrice) * 100;
    const returnPct = Number(
      Math.max(-95, Math.min(strategy.riskRules.targetPct * 1.5, movePct)).toFixed(2)
    );
    const eqLegs = enrichLegsAndComputeGrossPnl(
      (trade.resolvedLegs ?? []).map((l) => ({ ...l, currentPrice: Number(refPrice.toFixed(2)) })),
      nextStatus === 'CLOSED',
      exitTimeIso,
      nextStatus === 'CLOSED' ? Number(refPrice.toFixed(2)) : undefined
    );
    const grossPnlInr = Number(((trade.allocatedCapitalInr * returnPct) / 100).toFixed(2));
    const chargesInr = computeTransactionChargesInr(
      trade.segment,
      strategy.product,
      trade.allocatedCapitalInr
    );
    const appliedCharges = nextStatus === 'CLOSED' ? chargesInr : Number((chargesInr * 0.5).toFixed(2));
    const netPnlInr = Number((grossPnlInr - appliedCharges).toFixed(2));
    const netPnlPct = Number(
      ((netPnlInr / Math.max(1, trade.allocatedCapitalInr)) * 100).toFixed(2)
    );
    const realizedRMultiple = Number(
      (netPnlInr / Math.max(1, trade.initialRiskInr)).toFixed(2)
    );
    const holdingDays = Math.max(
      0,
      Math.round((Date.now() - trade.entryTimestampMs) / 86_400_000)
    );

    if (nextStatus === 'OPEN') {
      const depKey = trade.deploymentId ?? trade.strategyId;
      openKeys.add(`${depKey}::${sym}`);
      openCountByDeployment.set(depKey, (openCountByDeployment.get(depKey) ?? 0) + 1);
    }

    updatedOpenTrades.push({
      ...trade,
      status: nextStatus,
      exitReason,
      exitDetail,
      exitPrice,
      exitTimeIso,
      exitTimestampMs,
      currentPrice: Number(activeSpot.toFixed(2)),
      highWaterMarkPnlPct: Number(highWaterMarkPnlPct.toFixed(2)),
      mfePct: Number(mfePct.toFixed(2)),
      maePct: Number(maePct.toFixed(2)),
      holdingDays,
      grossPnlInr,
      estimatedChargesInr: appliedCharges,
      netPnlInr,
      netPnlPct,
      realizedRMultiple,
      resolvedLegs: eqLegs.legs,
      updatedAtIso: evaluatedAtIso,
    });
  }

  // ---------------------------------------------------------------------------
  // 2. STAGE 1 LOCAL SCAN (0 Fyers Calls) + MERGE PENDING ENTRY QUEUE
  // ---------------------------------------------------------------------------
  interface EntryCandidate {
    queueId: string;
    dep: ForwardDeploymentConfig;
    strategy: StrategyConfig;
    symbol: string;
    triggeredAtIso: string;
    attempts: number;
    sig: NonNullable<ReturnType<typeof evaluateStrategy>['signal']>;
  }

  const candidateMap = new Map<string, EntryCandidate>();
  const nowMs = Date.now();
  const MAX_QUEUE_AGE_MS = 6 * 3600 * 1000;

  // Rehydrate still-valid queued signals first (zero missed trades across rate-limit windows)
  for (const p of incomingPending) {
    const dep = activeDeployments.find((d) => d.deploymentId === p.deploymentId);
    const strategy = dep ? strategyById.get(dep.strategyId) : undefined;
    if (!dep || !strategy) continue;
    const sym = p.symbol.toUpperCase();
    const key = `${dep.deploymentId}::${sym}`;
    if (openKeys.has(key) || candidateMap.has(key)) continue;
    const ageMs = nowMs - (Date.parse(p.triggeredAtIso) || nowMs);
    if (ageMs > MAX_QUEUE_AGE_MS) continue;

    const bars = barsMap.get(sym);
    if (!bars || bars.length < 26) continue;
    const stock = stockMap.get(sym) ?? buildSyntheticStockFallback(sym, bars[bars.length - 1].close);
    const { frames } = buildRollingSnapshotsForBars({
      symbol: sym,
      bars,
      stock,
      mfOwnership: ownershipMap[sym] ?? null,
      deals: dataset.deals,
      disclosures: dataset.reg30Disclosures,
      calendars: dataset.calendars,
      sectorQuadrantMap,
      indiaVix,
      startBarOffset: bars.length - 1,
    });
    const latestFrame = frames[frames.length - 1];
    if (!latestFrame) continue;
    const evalRes = evaluateStrategy(
      strategy,
      { ...latestFrame.tick, dailyAccountPnlPct: params.dailyAccountPnlPct },
      latestFrame.snapshot,
      1_000_000
    );
    if (evalRes.signal) {
      candidateMap.set(key, {
        queueId: p.queueId,
        dep,
        strategy,
        symbol: sym,
        triggeredAtIso: p.triggeredAtIso,
        attempts: p.attempts + 1,
        sig: evalRes.signal,
      });
    }
  }

  // Fresh scan across active deployments
  for (const dep of activeDeployments) {
    const strategy = strategyById.get(dep.strategyId);
    if (!strategy) continue;
    const currentOpenCount = openCountByDeployment.get(dep.deploymentId) ?? 0;
    if (currentOpenCount >= dep.maxConcurrentPositions) continue;

    const scopedTickers = params.universeTickers.filter((sym) => {
      const upper = sym.toUpperCase();
      if (dep.universeMode === 'CUSTOM' && dep.customTickers && dep.customTickers.length > 0) {
        return dep.customTickers.some((c) => c.toUpperCase() === upper);
      }
      if (dep.universeMode === 'FNO_ELIGIBLE') {
        return isNiftyFnoTicker(upper) || isIndexTicker(upper);
      }
      return true;
    });

    for (const rawSym of scopedTickers) {
      const sym = rawSym.toUpperCase();
      const key = `${dep.deploymentId}::${sym}`;
      if (openKeys.has(key) || candidateMap.has(key)) continue;

      const bars = barsMap.get(sym);
      if (!bars || bars.length < 26) continue;
      const stock = stockMap.get(sym) ?? buildSyntheticStockFallback(sym, bars[bars.length - 1].close);

      const { frames } = buildRollingSnapshotsForBars({
        symbol: sym,
        bars,
        stock,
        mfOwnership: ownershipMap[sym] ?? null,
        deals: dataset.deals,
        disclosures: dataset.reg30Disclosures,
        calendars: dataset.calendars,
        sectorQuadrantMap,
        indiaVix,
        startBarOffset: bars.length - 1,
      });

      const latestFrame = frames[frames.length - 1];
      if (!latestFrame) continue;

      const tickWithAccount: MarketTick = {
        ...latestFrame.tick,
        dailyAccountPnlPct: params.dailyAccountPnlPct,
      };
      const evalRes = evaluateStrategy(strategy, tickWithAccount, latestFrame.snapshot, 1_000_000);
      if (!evalRes.matched || !evalRes.signal) continue;

      candidateMap.set(key, {
        queueId: `q_${dep.deploymentId}_${sym}`,
        dep,
        strategy,
        symbol: sym,
        triggeredAtIso: evaluatedAtIso,
        attempts: 1,
        sig: evalRes.signal,
      });
    }
  }

  // ---------------------------------------------------------------------------
  // 3. FILL TRIGGERED CANDIDATES USING LIVE BROKER QUOTES (ZERO HALLUCINATION)
  // ---------------------------------------------------------------------------
  const newlyOpenedTrades: StrategyTradeRecord[] = [];
  const queuedPendingSignals: PendingForwardSignal[] = [];
  const skippedEntries: SkippedForwardSignalNotice[] = [];

  const allCandidates = Array.from(candidateMap.values());

  // Batch fetch FUT / CASH symbols in 1 Fyers /data/quotes call first
  const futAndEqQuotes = new Map<string, FyersQuoteSample>();
  if (isFyers && allCandidates.length > 0) {
    const batchFutEq = new Set<string>();
    for (const cand of allCandidates) {
      if (cand.strategy.segment === 'FNO' && cand.strategy.instrumentType === 'FUT') {
        const expDate = resolveExpiryDate(
          cand.triggeredAtIso,
          cand.strategy.legs[0]?.expiryRule ?? 'CURRENT_MONTH',
          cand.symbol
        );
        batchFutEq.add(buildFyersFuturesSymbol(cand.symbol, expDate));
        batchFutEq.add(toFyersUnderlyingSymbol(cand.symbol));
      } else if (cand.strategy.segment === 'EQUITY') {
        batchFutEq.add(toFyersUnderlyingSymbol(cand.symbol));
      }
    }
    if (batchFutEq.size > 0) {
      const qRes = await fetchFyersQuotesBatch(brokerCfg!, Array.from(batchFutEq), 'NORMAL');
      for (const [k, v] of qRes.quotes.entries()) {
        futAndEqQuotes.set(k, v);
      }
    }
  }

  // Local map to deduplicate option chains across multiple strategies on same symbol in this tick
  const tickChainCache = new Map<string, FyersChainLookupResult | { error: string; rateLimited?: boolean }>();

  for (const cand of allCandidates) {
    const { dep, strategy, symbol: sym, sig } = cand;
    const currentOpenCount = openCountByDeployment.get(dep.deploymentId) ?? 0;
    if (currentOpenCount >= dep.maxConcurrentPositions) continue;

    // F&O TRADE HANDLING (STRICT ZERO HALLUCINATION + 1 LOT DEFAULT)
    if (strategy.segment === 'FNO') {
      if (!brokerOnline) {
        queuedPendingSignals.push({
          queueId: cand.queueId,
          deploymentId: dep.deploymentId,
          strategyId: strategy.id,
          symbol: sym,
          triggeredAtIso: cand.triggeredAtIso,
          reason: 'Broker offline — queued until Fyers/Broker session is live (zero hallucination)',
          attempts: cand.attempts,
        });
        skippedEntries.push({
          deploymentId: dep.deploymentId,
          strategyId: strategy.id,
          strategyName: strategy.shortName,
          symbol: sym,
          triggeredAtIso: cand.triggeredAtIso,
          reason: 'Broker offline — connect Fyers API v3 to capture live option premiums.',
        });
        continue;
      }

      const fnoLotSize = resolveLotSize(sym, sig.entryPrice);
      let entrySpot = sig.entryPrice;
      const resolvedEntryLegs: PositionLegState[] = [];
      let entryError: string | null = null;
      let shouldQueueForRateLimit = false;

      if (strategy.instrumentType === 'FUT') {
        for (const legCfg of strategy.legs) {
          const expDate = resolveExpiryDate(
            evaluatedAtIso,
            legCfg.expiryRule ?? 'CURRENT_MONTH',
            sym
          );
          const futSym = buildFyersFuturesSymbol(sym, expDate);
          const q = futAndEqQuotes.get(futSym);
          const spotQ = futAndEqQuotes.get(toFyersUnderlyingSymbol(sym));
          if (spotQ?.ltp && spotQ.ltp > 0) entrySpot = spotQ.ltp;

          if (!q || q.ltp <= 0) {
            const snap = fyersRateLimiter.getSnapshot();
            if (snap.isCooldownActive || snap.remainingMinuteBudget <= 0) {
              shouldQueueForRateLimit = true;
            } else {
              entryError = `Live Futures quote unavailable for ${futSym} (ltp <= 0 or market closed).`;
            }
            break;
          }
          const lots = Math.max(1, Math.round(legCfg.lots || 1));
          const qty = lots * fnoLotSize;
          resolvedEntryLegs.push({
            legId: legCfg.legId,
            symbol: sym,
            side: legCfg.side,
            instrument: 'FUT',
            quantity: qty,
            lots,
            lotSize: fnoLotSize,
            entryPrice: Number(q.ltp.toFixed(2)),
            currentPrice: Number(q.ltp.toFixed(2)),
            expiryDate: expDate,
            brokerSymbol: futSym,
            contractLabel: formatFyersContractLabel({
              symbol: sym,
              instrument: 'FUT',
              expiryDate: expDate,
            }),
            entryTimeIso: evaluatedAtIso,
            legGrossPnlInr: 0,
            legPnlPct: 0,
            pricingSource: 'FYERS_QUOTES',
            quoteStatus: 'LIVE',
            entrySpotPrice: Number(entrySpot.toFixed(2)),
          });
        }
      } else {
        // OPTION STRATEGY (CE / PE multi-leg)
        for (const legCfg of strategy.legs) {
          const expRule: ExpiryRule = legCfg.expiryRule ?? 'CURRENT_WEEK';
          const chainKey = `${sym}::${expRule}`;

          if (isFyers) {
            let chainRes = tickChainCache.get(chainKey);
            if (!chainRes) {
              chainRes = await fetchFyersOptionChainDetailed(brokerCfg!, sym, {
                expiryRule: expRule,
                strikeCount: 25,
                priority: 'NORMAL',
              });
              tickChainCache.set(chainKey, chainRes);
            }

            if ('error' in chainRes) {
              if (chainRes.rateLimited) {
                shouldQueueForRateLimit = true;
              } else {
                entryError = chainRes.error || `Fyers option chain error for ${sym}`;
              }
              break;
            }

            if (chainRes.spotPrice > 0) entrySpot = chainRes.spotPrice;
            const step = inferStrikeStep(sym, entrySpot);
            const strike = legCfg.strikeRule
              ? resolveOptionStrike(entrySpot, legCfg.instrument, legCfg.strikeRule, step)
              : Math.round(entrySpot / step) * step;

            const optKey = `${legCfg.instrument}:${strike}`;
            const contract = chainRes.contracts.get(optKey);
            if (!contract || contract.ltp <= 0 || !contract.brokerSymbol) {
              entryError = `No live Fyers LTP (>0) for ${sym} ${strike} ${legCfg.instrument} (${chainRes.expiryDate}).`;
              break;
            }

            const lots = Math.max(1, Math.round(legCfg.lots || 1));
            const qty = lots * fnoLotSize;
            resolvedEntryLegs.push({
              legId: legCfg.legId,
              symbol: sym,
              side: legCfg.side,
              instrument: legCfg.instrument,
              quantity: qty,
              lots,
              lotSize: fnoLotSize,
              entryPrice: Number(contract.ltp.toFixed(2)),
              currentPrice: Number(contract.ltp.toFixed(2)),
              strike,
              expiryDate: chainRes.expiryDate,
              brokerSymbol: contract.brokerSymbol,
              contractLabel: formatFyersContractLabel({
                symbol: sym,
                instrument: legCfg.instrument,
                strike,
                expiryDate: chainRes.expiryDate,
              }),
              entryTimeIso: evaluatedAtIso,
              legGrossPnlInr: 0,
              legPnlPct: 0,
              ivPct: contract.iv,
              pricingSource: 'FYERS_CHAIN',
              quoteStatus: 'LIVE',
              entrySpotPrice: Number(entrySpot.toFixed(2)),
            });
          } else {
            // Dhan / Upstox / TrueData live option chain
            const expDate = resolveExpiryDate(evaluatedAtIso, expRule, sym);
            const nfRes = await resolveNonFyersBrokerQuotes({
              brokerConfig: brokerCfg!,
              symbol: sym,
              expiryDate: expDate,
              spotPrice: entrySpot,
            });
            if ('error' in nfRes) {
              entryError = nfRes.error;
              break;
            }
            entrySpot = nfRes.spotPrice;
            const step = inferStrikeStep(sym, entrySpot);
            const strike = legCfg.strikeRule
              ? resolveOptionStrike(entrySpot, legCfg.instrument, legCfg.strikeRule, step)
              : Math.round(entrySpot / step) * step;
            const row = nfRes.rows.find((r) => Math.abs(r.strike - strike) < 0.01);
            const ltp = legCfg.instrument === 'CE' ? row?.ceLtp ?? 0 : row?.peLtp ?? 0;
            if (ltp <= 0) {
              entryError = `No live broker LTP for ${sym} ${strike} ${legCfg.instrument}.`;
              break;
            }
            const lots = Math.max(1, Math.round(legCfg.lots || 1));
            const qty = lots * fnoLotSize;
            resolvedEntryLegs.push({
              legId: legCfg.legId,
              symbol: sym,
              side: legCfg.side,
              instrument: legCfg.instrument,
              quantity: qty,
              lots,
              lotSize: fnoLotSize,
              entryPrice: Number(ltp.toFixed(2)),
              currentPrice: Number(ltp.toFixed(2)),
              strike,
              expiryDate: expDate,
              contractLabel: formatFyersContractLabel({
                symbol: sym,
                instrument: legCfg.instrument,
                strike,
                expiryDate: expDate,
              }),
              entryTimeIso: evaluatedAtIso,
              legGrossPnlInr: 0,
              legPnlPct: 0,
              ivPct: legCfg.instrument === 'CE' ? row?.ceIv : row?.peIv,
              pricingSource: `${brokerCfg!.brokerId}_CHAIN`,
              quoteStatus: 'LIVE',
              entrySpotPrice: Number(entrySpot.toFixed(2)),
            });
          }
        }
      }

      if (shouldQueueForRateLimit) {
        queuedPendingSignals.push({
          queueId: cand.queueId,
          deploymentId: dep.deploymentId,
          strategyId: strategy.id,
          symbol: sym,
          triggeredAtIso: cand.triggeredAtIso,
          reason: 'Queued inside Fyers Standard Plan rate-limit window — will auto-fill next cycle.',
          attempts: cand.attempts,
        });
        continue;
      }

      if (entryError || resolvedEntryLegs.length !== strategy.legs.length) {
        skippedEntries.push({
          deploymentId: dep.deploymentId,
          strategyId: strategy.id,
          strategyName: strategy.shortName,
          symbol: sym,
          triggeredAtIso: cand.triggeredAtIso,
          reason: entryError || 'Missing live option leg quotes.',
        });
        continue;
      }

      const allocatedCapitalInr = estimateFnoMarginOrDebitCapitalInr(
        strategy,
        resolvedEntryLegs,
        entrySpot
      );
      const initialRiskInr = Number(
        ((allocatedCapitalInr * Math.max(0.5, strategy.riskRules.stopLossPct)) / 100).toFixed(2)
      );
      const isOptDebit =
        strategy.instrumentType === 'OPT' &&
        !strategy.riskRules.isCreditStrategy &&
        strategy.regime !== 'NON_DIRECTIONAL';
      const leverage = isOptDebit ? 4.5 : 1;

      let sl = sig.suggestedStopLoss;
      let tgt = sig.suggestedTarget;
      if (isOptDebit) {
        const spotSlPct = Math.min(0.12, strategy.riskRules.stopLossPct / 100 / leverage);
        const spotTgtPct = Math.min(0.25, strategy.riskRules.targetPct / 100 / leverage);
        sl =
          strategy.regime === 'BULLISH'
            ? Number((entrySpot * (1 - spotSlPct)).toFixed(2))
            : Number((entrySpot * (1 + spotSlPct)).toFixed(2));
        tgt =
          strategy.regime === 'BULLISH'
            ? Number((entrySpot * (1 + spotTgtPct)).toFixed(2))
            : Number((entrySpot * (1 - spotTgtPct)).toFixed(2));
      }

      const plannedRiskReward = Number(
        (
          strategy.riskRules.targetPct /
          Math.max(0.5, strategy.riskRules.stopLossPct)
        ).toFixed(2)
      );

      const tradeStamp = Date.now();
      const tradeId = `fwd_${dep.deploymentId}_${sym}_${tradeStamp}`;
      newlyOpenedTrades.push({
        tradeId,
        ownerId: dep.ownerId,
        deploymentId: dep.deploymentId,
        mode: 'FORWARD',
        strategyId: strategy.id,
        strategyName: strategy.name,
        segment: strategy.segment,
        regime: strategy.regime,
        instrumentType: strategy.instrumentType,
        symbol: sym,
        direction: sig.direction,
        lots: resolvedEntryLegs[0]?.lots ?? 1,
        lotSize: resolvedEntryLegs[0]?.lotSize ?? fnoLotSize,
        quantity: resolvedEntryLegs.reduce((sum, l) => sum + l.quantity, 0),
        allocatedCapitalInr,
        isCreditStrategy: Boolean(strategy.riskRules.isCreditStrategy),
        entryTimeIso: evaluatedAtIso,
        entryTimestampMs: tradeStamp,
        entryPrice: Number(entrySpot.toFixed(2)),
        stopLossPrice: sl,
        targetPrice: tgt,
        initialRiskInr,
        plannedRiskReward,
        exitReason: 'OPEN',
        exitDetail: `Live F&O fill (${resolvedEntryLegs.length} leg${resolvedEntryLegs.length > 1 ? 's' : ''}, 1-lot default · ${sig.confidenceScore}% conf)`,
        status: 'OPEN',
        currentPrice: Number(entrySpot.toFixed(2)),
        highWaterMarkPnlPct: 0,
        mfePct: 0,
        maePct: 0,
        holdingBars: 0,
        holdingDays: 0,
        grossPnlInr: 0,
        estimatedChargesInr: 0,
        netPnlInr: 0,
        netPnlPct: 0,
        realizedRMultiple: 0,
        resolvedLegs: resolvedEntryLegs,
        matchedReasons: sig.matchedReasons.slice(0, 6),
        updatedAtIso: evaluatedAtIso,
      });

      openKeys.add(`${dep.deploymentId}::${sym}`);
      openCountByDeployment.set(dep.deploymentId, currentOpenCount + 1);
      continue;
    }

    // EQUITY CASH STRATEGY ENTRY
    const liveSpotQ = isFyers ? futAndEqQuotes.get(toFyersUnderlyingSymbol(sym)) : undefined;
    const eqEntrySpot =
      liveSpotQ && liveSpotQ.ltp > 0 ? Number(liveSpotQ.ltp.toFixed(2)) : Number(sig.entryPrice.toFixed(2));
    const sl = sig.suggestedStopLoss;
    const tgt = sig.suggestedTarget;
    const riskDist = Math.abs(eqEntrySpot - sl);
    const rewardDist = Math.abs(tgt - eqEntrySpot);
    const plannedRiskReward = Number(
      (
        riskDist > 0.01
          ? rewardDist / riskDist
          : strategy.riskRules.targetPct / Math.max(0.5, strategy.riskRules.stopLossPct)
      ).toFixed(2)
    );
    const initialRiskInr = Number(
      ((dep.capitalPerTradeInr * Math.max(0.5, strategy.riskRules.stopLossPct)) / 100).toFixed(2)
    );
    const tradeStamp = Date.now();
    const tradeId = `fwd_${dep.deploymentId}_${sym}_${tradeStamp}`;
    const legs: PositionLegState[] = sig.legs.map((l) => ({
      legId: l.legId,
      symbol: l.symbol,
      side: l.side,
      instrument: l.instrument,
      quantity: l.quantity,
      lots: l.lots,
      lotSize: l.lotSize,
      entryPrice: eqEntrySpot,
      currentPrice: eqEntrySpot,
      contractLabel: `${l.symbol} EQ`,
      entryTimeIso: evaluatedAtIso,
      legGrossPnlInr: 0,
      legPnlPct: 0,
      pricingSource: liveSpotQ && liveSpotQ.ltp > 0 ? 'FYERS_QUOTES' : 'DAILY_BAR',
      quoteStatus: 'LIVE',
      entrySpotPrice: eqEntrySpot,
    }));

    newlyOpenedTrades.push({
      tradeId,
      ownerId: dep.ownerId,
      deploymentId: dep.deploymentId,
      mode: 'FORWARD',
      strategyId: strategy.id,
      strategyName: strategy.name,
      segment: strategy.segment,
      regime: strategy.regime,
      instrumentType: strategy.instrumentType,
      symbol: sym,
      direction: sig.direction,
      lots: sig.legs[0]?.lots ?? 1,
      lotSize: sig.legs[0]?.lotSize ?? 1,
      quantity: Math.max(1, Math.round(dep.capitalPerTradeInr / Math.max(0.01, eqEntrySpot))),
      allocatedCapitalInr: dep.capitalPerTradeInr,
      isCreditStrategy: Boolean(strategy.riskRules.isCreditStrategy),
      entryTimeIso: evaluatedAtIso,
      entryTimestampMs: tradeStamp,
      entryPrice: eqEntrySpot,
      stopLossPrice: sl,
      targetPrice: tgt,
      initialRiskInr,
      plannedRiskReward,
      exitReason: 'OPEN',
      exitDetail: `Live forward trigger (${sig.confidenceScore}% conf)`,
      status: 'OPEN',
      currentPrice: eqEntrySpot,
      highWaterMarkPnlPct: 0,
      mfePct: 0,
      maePct: 0,
      holdingBars: 0,
      holdingDays: 0,
      grossPnlInr: 0,
      estimatedChargesInr: 0,
      netPnlInr: 0,
      netPnlPct: 0,
      realizedRMultiple: 0,
      resolvedLegs: legs,
      matchedReasons: sig.matchedReasons.slice(0, 6),
      updatedAtIso: evaluatedAtIso,
    });

    openKeys.add(`${dep.deploymentId}::${sym}`);
    openCountByDeployment.set(dep.deploymentId, currentOpenCount + 1);
  }

  return {
    updatedOpenTrades,
    newlyOpenedTrades,
    queuedPendingSignals,
    skippedEntries,
    fyersBudget: fyersRateLimiter.getSnapshot(),
    symbolsEvaluated: neededTickers.size,
    evaluatedAtIso,
  };
}

export async function squareOffForwardTrade(
  dataset: MarketDataset,
  params: {
    trade: StrategyTradeRecord;
    brokerConfig?: ServerBrokerConfig | null;
    customStrategies?: StrategyConfig[];
  }
): Promise<{
  success: boolean;
  trade?: StrategyTradeRecord;
  error?: string;
  fyersBudget: FyersRateLimitSnapshot;
}> {
  const { trade } = params;
  if (trade.status === 'CLOSED') {
    return {
      success: false,
      error: 'Trade is already closed.',
      fyersBudget: fyersRateLimiter.getSnapshot(),
    };
  }

  const nowIso = new Date().toISOString();
  const sym = trade.symbol.toUpperCase();
  const brokerCfg = params.brokerConfig ?? null;
  const brokerOnline = hasLiveBrokerSession(brokerCfg);
  const isFyers = brokerCfg?.brokerId === 'FYERS' && brokerOnline;
  const combinedStrategies = mergeValidatedStrategies(params.customStrategies);
  const strategy = combinedStrategies.find((s) => s.id === trade.strategyId);

  // Strict zero-hallucination requirement for F&O square-off
  if (trade.segment === 'FNO') {
    if (!brokerOnline) {
      return {
        success: false,
        error:
          'Broker is offline. Connect Fyers API v3 (or Dhan/Upstox) to fetch live exit premiums for Square Off (no synthetic prices used).',
        fyersBudget: fyersRateLimiter.getSnapshot(),
      };
    }

    const batchSyms = new Set<string>([toFyersUnderlyingSymbol(sym)]);
    for (const leg of trade.resolvedLegs ?? []) {
      if (leg.brokerSymbol) batchSyms.add(leg.brokerSymbol);
      else if (leg.instrument === 'FUT') {
        batchSyms.add(buildFyersFuturesSymbol(leg.symbol || sym, leg.expiryDate));
      }
    }

    const quotes = new Map<string, FyersQuoteSample>();
    let fallbackChain: FyersChainLookupResult | null = null;
    let nonFyersRows:
      | Array<{ strike: number; ceLtp: number; peLtp: number }>
      | null = null;

    if (isFyers) {
      const qRes = await fetchFyersQuotesBatch(brokerCfg!, Array.from(batchSyms), 'HIGH');
      if (qRes.rateLimited && qRes.quotes.size === 0) {
        return {
          success: false,
          error: qRes.error || 'Fyers rate-limit cooldown active.',
          fyersBudget: fyersRateLimiter.getSnapshot(),
        };
      }
      for (const [k, v] of qRes.quotes.entries()) quotes.set(k, v);

      const needsChain = (trade.resolvedLegs ?? []).some(
        (l) => (l.instrument === 'CE' || l.instrument === 'PE') && !l.brokerSymbol
      );
      if (needsChain) {
        const exp = trade.resolvedLegs.find((l) => l.expiryDate)?.expiryDate;
        const cRes = await fetchFyersOptionChainDetailed(brokerCfg!, sym, {
          targetExpiryDate: exp,
          strikeCount: 25,
          priority: 'HIGH',
        });
        if (!('error' in cRes)) fallbackChain = cRes;
      }
    } else {
      const exp = trade.resolvedLegs.find((l) => l.expiryDate)?.expiryDate || nowIso.slice(0, 10);
      const nfRes = await resolveNonFyersBrokerQuotes({
        brokerConfig: brokerCfg!,
        symbol: sym,
        expiryDate: exp,
        spotPrice: trade.currentPrice || trade.entryPrice,
      });
      if ('error' in nfRes) {
        return {
          success: false,
          error: nfRes.error,
          fyersBudget: fyersRateLimiter.getSnapshot(),
        };
      }
      nonFyersRows = nfRes.rows;
    }

    const exitSpot =
      (isFyers ? quotes.get(toFyersUnderlyingSymbol(sym))?.ltp : undefined) ||
      fallbackChain?.spotPrice ||
      trade.currentPrice ||
      trade.entryPrice;

    const closedLegs: PositionLegState[] = [];
    for (const leg of trade.resolvedLegs ?? []) {
      let exitLtp = 0;
      if (isFyers) {
        if (leg.brokerSymbol && quotes.get(leg.brokerSymbol)?.ltp) {
          exitLtp = quotes.get(leg.brokerSymbol)!.ltp;
        } else if (leg.instrument === 'FUT') {
          const fSym = leg.brokerSymbol || buildFyersFuturesSymbol(leg.symbol || sym, leg.expiryDate);
          exitLtp = quotes.get(fSym)?.ltp ?? 0;
        } else if (fallbackChain && leg.strike !== undefined) {
          exitLtp = fallbackChain.contracts.get(`${leg.instrument}:${leg.strike}`)?.ltp ?? 0;
        }
      } else if (nonFyersRows && leg.strike !== undefined) {
        const row = nonFyersRows.find((r) => Math.abs(r.strike - leg.strike!) < 0.01);
        if (row) exitLtp = leg.instrument === 'CE' ? row.ceLtp : row.peLtp;
      }

      if (exitLtp <= 0) {
        return {
          success: false,
          error: `Live exit premium missing (>0 LTP) for ${
            leg.contractLabel || leg.brokerSymbol || `${sym} ${leg.strike ?? ''} ${leg.instrument}`
          }. Square-off aborted to prevent synthetic pricing.`,
          fyersBudget: fyersRateLimiter.getSnapshot(),
        };
      }

      closedLegs.push({
        ...leg,
        currentPrice: Number(exitLtp.toFixed(2)),
        exitPrice: Number(exitLtp.toFixed(2)),
        exitTimeIso: nowIso,
        exitSpotPrice: Number(exitSpot.toFixed(2)),
        quoteStatus: 'LIVE',
      });
    }

    const legResult = enrichLegsAndComputeGrossPnl(
      closedLegs,
      true,
      nowIso,
      Number(exitSpot.toFixed(2))
    );
    const chargesInr = computeFnoLegChargesInr(legResult.legs, true);
    const netPnlInr = Number((legResult.grossPnlInr - chargesInr).toFixed(2));
    const netPnlPct = Number(
      ((netPnlInr / Math.max(1, trade.allocatedCapitalInr)) * 100).toFixed(2)
    );
    const realizedRMultiple = Number(
      (netPnlInr / Math.max(1, trade.initialRiskInr)).toFixed(2)
    );
    const holdingDays = Math.max(
      0,
      Math.round((Date.now() - trade.entryTimestampMs) / 86_400_000)
    );

    const closedTrade: StrategyTradeRecord = {
      ...trade,
      status: 'CLOSED',
      exitReason: 'INTRADAY_SQUAREOFF',
      exitDetail: `Manual Square-Off at live broker leg premiums (${legResult.legs.length} leg${
        legResult.legs.length > 1 ? 's' : ''
      })`,
      exitPrice: Number(exitSpot.toFixed(2)),
      exitTimeIso: nowIso,
      exitTimestampMs: Date.now(),
      currentPrice: Number(exitSpot.toFixed(2)),
      holdingDays,
      grossPnlInr: legResult.grossPnlInr,
      estimatedChargesInr: chargesInr,
      netPnlInr,
      netPnlPct,
      realizedRMultiple,
      resolvedLegs: legResult.legs,
      updatedAtIso: nowIso,
    };

    return {
      success: true,
      trade: closedTrade,
      fyersBudget: fyersRateLimiter.getSnapshot(),
    };
  }

  // EQUITY Square-Off (live Fyers quote if available, else latest dataset / bar close)
  let exitSpot = trade.currentPrice || trade.entryPrice;
  if (isFyers) {
    const qRes = await fetchFyersQuotesBatch(brokerCfg!, [toFyersUnderlyingSymbol(sym)], 'HIGH');
    const ltp = qRes.quotes.get(toFyersUnderlyingSymbol(sym))?.ltp;
    if (ltp && ltp > 0) exitSpot = ltp;
  } else {
    const { barsMap } = await loadBarsBatch([sym], CACHE_TTL_FORWARD_MS);
    const bars = barsMap.get(sym);
    if (bars && bars.length > 0) exitSpot = bars[bars.length - 1].close;
    else {
      const stk = dataset.stocks.find((s) => s.ticker.toUpperCase() === sym);
      if (stk && stk.cmp > 0) exitSpot = stk.cmp;
    }
  }

  const isLong = trade.direction !== 'SHORT';
  const movePct = isLong
    ? ((exitSpot - trade.entryPrice) / Math.max(0.01, trade.entryPrice)) * 100
    : ((trade.entryPrice - exitSpot) / Math.max(0.01, trade.entryPrice)) * 100;
  const grossPnlInr = Number(((trade.allocatedCapitalInr * movePct) / 100).toFixed(2));
  const chargesInr = computeTransactionChargesInr(
    trade.segment,
    strategy?.product ?? 'CNC',
    trade.allocatedCapitalInr
  );
  const netPnlInr = Number((grossPnlInr - chargesInr).toFixed(2));
  const netPnlPct = Number(
    ((netPnlInr / Math.max(1, trade.allocatedCapitalInr)) * 100).toFixed(2)
  );
  const realizedRMultiple = Number(
    (netPnlInr / Math.max(1, trade.initialRiskInr)).toFixed(2)
  );
  const closedEqLegs = enrichLegsAndComputeGrossPnl(
    (trade.resolvedLegs ?? []).map((l) => ({
      ...l,
      currentPrice: Number(exitSpot.toFixed(2)),
      exitPrice: Number(exitSpot.toFixed(2)),
      exitTimeIso: nowIso,
    })),
    true,
    nowIso,
    Number(exitSpot.toFixed(2))
  );

  return {
    success: true,
    trade: {
      ...trade,
      status: 'CLOSED',
      exitReason: 'INTRADAY_SQUAREOFF',
      exitDetail: 'Manual Square-Off executed',
      exitPrice: Number(exitSpot.toFixed(2)),
      exitTimeIso: nowIso,
      exitTimestampMs: Date.now(),
      currentPrice: Number(exitSpot.toFixed(2)),
      holdingDays: Math.max(0, Math.round((Date.now() - trade.entryTimestampMs) / 86_400_000)),
      grossPnlInr,
      estimatedChargesInr: chargesInr,
      netPnlInr,
      netPnlPct,
      realizedRMultiple,
      resolvedLegs: closedEqLegs.legs,
      updatedAtIso: nowIso,
    },
    fyersBudget: fyersRateLimiter.getSnapshot(),
  };
}
