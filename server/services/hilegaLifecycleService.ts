import crypto from 'node:crypto';
import type { ChartInterval, ChartOhlcvBar, StockRecord } from '../../src/types/market.ts';
import { getEligibleBrokersForJob } from './brokerSessionPool.ts';
import { runParallelBrokerBackfill, type BrokerWorkerStats } from './parallelBackfillRunner.ts';
import type { ConfiguredBrokerCredential } from './brokerTrafficController.ts';
import { makeOptionContractSymbol } from '../../src/utils/liveTickBarUpdater.ts';
import {
  evaluateHilegaMilegaSeries,
  normalizeHilegaMode,
} from '../engines/hilegaMilegaEngine.ts';
import {
  applyOptionRollover,
  applySignalToOpenPosition,
  computeSignalEdgeMetrics,
  evaluateOptionPathFromBars,
  getRecommendedReplayLookback,
  hasTaintedOptionPeakOrTarget,
  normalizeLifecycleTimeframe,
  replaySignalsToLifecycleTrades,
  resolveCanonicalSignalTimestamp,
  summarizeLifecycleTrades,
  type HmLifecycleTrade,
  type LifecycleSignalEdgeBundle,
  type LifecycleTimeframe,
  type LifecycleTimeframeSummary,
} from '../engines/hilegaLifecycleEngine.ts';
import {
  getHmLifecycleDb,
  getOpenHmLifecycleTrade,
  listHmLifecycleTrades,
  upsertHmLifecycleTrade,
} from '../db/hilegaLifecycleDb.ts';
import {
  buildOptionCacheKey,
  getAltronOptionStatsDb,
  getOptionBarsDateSpanIst,
  hasBarOnIstDate,
  inferOptionBarsInterval,
} from '../db/altronOptionStatsDb.ts';
import { getSetupAnalyticsDb } from '../db/setupAnalyticsDb.ts';
import { evaluateHmIntel } from '../engines/hilegaIntelEngine.ts';
import {
  acquireUpstoxSlot,
  fetchFnoDerivativeSeries,
  isAnyFnoEligibleSymbol,
  recordUpstox429Cooldown,
  resolveNearestAtmUpstoxFoContract,
  resolveUpstoxFoContractMeta,
  type FnoBrokerMeta,
  type FnoFetchDiagnostic,
} from './fnoInstrumentResolver.ts';
import {
  buildSectorRrgMap,
  lookupSectorRrg,
  stripSyntheticIntradayCloseBars,
  type HilegaMilegaScanRow,
  type HilegaTimeframe,
} from './hilegaMilegaService.ts';
import { getChartOhlcvDataset } from './chartDataService.ts';
import { getIstClockNow, IST_OFFSET_MS } from './nseMarketClock.ts';
import {
  computeFuturesAggregateSummary,
  enrichTradesWithNearFutures,
} from './futuresTradeEnricher.ts';

export interface HmLifecycleReport {
  generatedAtIso: string;
  overall: LifecycleTimeframeSummary;
  byTimeframe: LifecycleTimeframeSummary[];
  signalEdge: LifecycleSignalEdgeBundle;
  trades: HmLifecycleTrade[];
}

export interface HmLifecycleIngestResult {
  opened: number;
  pyramided: number;
  closed: number;
  flipped: number;
  optionQuoted: number;
  optionAwaiting: number;
}

function makeTradeId(ticker: string, tf: string, tsMs: number): string {
  const rand = crypto.randomBytes(3).toString('hex');
  return `hml_${ticker.toUpperCase()}_${tf}_${tsMs}_${rand}`;
}

function minDteForTimeframe(tf: LifecycleTimeframe): number {
  return tf === '1d' || tf === '1w' || tf === '1M' ? 7 : 0;
}

function optionSeriesIntervalForTimeframe(
  tf: LifecycleTimeframe
): '5m' | '15m' | '1h' | '1d' {
  if (tf === '5m') return '5m';
  if (tf === '15m') return '15m';
  if (tf === '1h') return '1h';
  return '1d';
}

function optionSeriesRangeForTimeframe(tf: LifecycleTimeframe): '59d' | '3mo' {
  return tf === '1d' || tf === '1w' || tf === '1M' ? '3mo' : '59d';
}

function getBrokerCapabilities(brokerMeta?: FnoBrokerMeta): {
  hasAnyBroker: boolean;
  upstoxToken: string;
} {
  const primaryHasCred = Boolean(
    brokerMeta?.brokerId &&
      (brokerMeta.accessToken || brokerMeta.apiKey || brokerMeta.clientId)
  );
  const dataHasCred = Boolean(
    brokerMeta?.dataBrokerId &&
      (brokerMeta.dataAccessToken ||
        brokerMeta.dataApiKey ||
        brokerMeta.dataClientId)
  );
  let upstoxToken = '';
  if (brokerMeta?.brokerId === 'UPSTOX' && brokerMeta.accessToken) {
    upstoxToken = brokerMeta.accessToken;
  } else if (
    brokerMeta?.dataBrokerId === 'UPSTOX' &&
    brokerMeta.dataAccessToken
  ) {
    upstoxToken = brokerMeta.dataAccessToken;
  }
  return {
    hasAnyBroker: primaryHasCred || dataHasCred,
    upstoxToken,
  };
}

function mapDiagnosticToQuoteReason(
  diagnostic: FnoFetchDiagnostic | undefined,
  hasAnyBroker: boolean
): string {
  if (!hasAnyBroker) return 'NO_BROKER_CONNECTED';
  if (diagnostic?.isAuthError) return 'TOKEN_EXPIRED';
  if (diagnostic?.isRateLimit) return 'RATE_LIMITED';
  if (diagnostic?.error && /not found in master/i.test(diagnostic.error)) {
    return 'STRIKE_NOT_IN_MASTER';
  }
  if (diagnostic?.isEmpty) return 'NO_TRADES_ON_STRIKE';
  return 'QUOTE_FETCH_FAILED';
}

async function fetchUpstoxOptionLtps(
  instrumentKeys: string[],
  accessToken: string
): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  if (instrumentKeys.length === 0 || !accessToken.trim()) return out;
  const cleanToken = accessToken.replace(/^Bearer\s+/i, '').trim();
  const unique = Array.from(new Set(instrumentKeys.filter(Boolean)));
  for (let i = 0; i < unique.length; i += 40) {
    const chunk = unique.slice(i, i + 40);
    const gate = await acquireUpstoxSlot();
    if (!gate.allowed) break;
    try {
      const q = chunk.map((k) => encodeURIComponent(k)).join(',');
      const res = await fetch(
        `https://api.upstox.com/v2/market-quote/ltp?instrument_key=${q}`,
        {
          headers: {
            Authorization: `Bearer ${cleanToken}`,
            Accept: 'application/json',
          },
          signal: AbortSignal.timeout(8000),
        }
      );
      if (res.status === 429) {
        recordUpstox429Cooldown();
        break;
      }
      if (!res.ok) continue;
      const json = (await res.json()) as {
        data?: Record<string, { last_price?: number; instrument_token?: string }>;
      };
      for (const [k, v] of Object.entries(json.data ?? {})) {
        const px = Number(v?.last_price ?? 0);
        if (Number.isFinite(px) && px > 0) {
          out.set(k, px);
          if (v?.instrument_token) out.set(v.instrument_token, px);
        }
      }
    } catch {
      // non-fatal batch miss
    }
  }
  return out;
}

interface CachedOptionSeriesEntry {
  bars: ChartOhlcvBar[];
  dataSource: string | null;
  diagnostic?: FnoFetchDiagnostic;
}

interface OptionSyncContext {
  seriesCache: Map<string, CachedOptionSeriesEntry>;
  preloadedLtps?: Map<string, number>;
  rateLimited: boolean;
  brokerCalls: number;
  cacheHits: number;
}

function createOptionSyncContext(): OptionSyncContext {
  return {
    seriesCache: new Map(),
    rateLimited: false,
    brokerCalls: 0,
    cacheHits: 0,
  };
}

function sleepMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isReplayTradeId(id: string): boolean {
  // Deterministic replay IDs are hml_TICKER_TF_TIMESTAMP (optional _flip),
  // whereas legacy live-scan IDs end in a 6-char random hex suffix.
  return !/_[0-9a-f]{6}$/i.test(id);
}

/**
 * Single-pass broker-backed option sync:
 * 1. Resolves ATM CE/PE contract at entry spot price (if missing).
 * 2. Fetches option OHLC candles once per unique contract (cached across trades + 429 circuit breaker).
 * 3. Evaluates exact entry candle close at T, true post-entry peak (>= T), and sticky T1/T2/T3 hit times.
 */
async function syncOptionLifecycleSnapshot(
  trade: HmLifecycleTrade,
  brokerMeta?: FnoBrokerMeta,
  opts?: {
    minExpiryDate?: string;
    forceEntryFromBars?: boolean;
    resetPeakAndTargets?: boolean;
    syncCtx?: OptionSyncContext;
  }
): Promise<HmLifecycleTrade> {
  if (!trade.isFno || !trade.optionType) return trade;

  const caps = getBrokerCapabilities(brokerMeta);
  const ctx = opts?.syncCtx;
  let strike = trade.strike;
  let expiry = trade.expiry;
  let tradingSymbol = trade.tradingSymbol;
  let instrumentKey: string | null = null;

  if (!strike || !expiry || opts?.minExpiryDate) {
    const contract = await resolveNearestAtmUpstoxFoContract({
      underlying: trade.ticker,
      instrument: trade.optionType,
      spotPrice: trade.entrySpotPrice,
      minDteDays: opts?.minExpiryDate ? undefined : minDteForTimeframe(trade.timeframe),
      minExpiryDate: opts?.minExpiryDate,
    }).catch(() => null);

    if (!contract) {
      return {
        ...trade,
        optionPriceStatus: 'AWAITING_QUOTE',
        optionQuoteReason: 'STRIKE_NOT_IN_MASTER',
      };
    }
    strike = contract.strike ?? strike;
    expiry = contract.expiryDate || expiry;
    tradingSymbol = contract.tradingSymbol || tradingSymbol;
    instrumentKey = contract.instrumentKey || null;
  }

  if (!strike || strike <= 0 || !expiry) {
    return {
      ...trade,
      optionPriceStatus: 'AWAITING_QUOTE',
      optionQuoteReason: 'STRIKE_NOT_IN_MASTER',
    };
  }

  const baseTrade: HmLifecycleTrade = {
    ...trade,
    strike,
    expiry,
    tradingSymbol,
  };

  const fromDate =
    baseTrade.rollHistory.length > 0
      ? baseTrade.rollHistory[baseTrade.rollHistory.length - 1].rolledAtDateIst
      : baseTrade.entryDateIst;
  const todayDate = getIstClockNow().dateKey;
  // For CLOSED trades, we only need bars up to exitDateIst — demanding TODAY's bars
  // caused massive false cache misses and unnecessary broker 429 calls!
  const targetEndDate =
    baseTrade.status === 'CLOSED' && baseTrade.exitDateIst
      ? baseTrade.exitDateIst
      : todayDate;
  const toDate = targetEndDate >= fromDate ? targetEndDate : fromDate;
  const requiredToDate = toDate;

  const interval = optionSeriesIntervalForTimeframe(baseTrade.timeframe);
  const range = optionSeriesRangeForTimeframe(baseTrade.timeframe);
  const sharedCacheKey = buildOptionCacheKey(
    baseTrade.ticker,
    baseTrade.optionType!,
    strike,
    expiry,
    interval
  );
  let sharedCachedBars: ChartOhlcvBar[] = [];
  let sharedCachedSource: string | null = null;
  try {
    const sharedEntry = getAltronOptionStatsDb().getCachedOptionContractBars(sharedCacheKey);
    const cachedInterval =
      sharedEntry && sharedEntry.bars.length > 0
        ? inferOptionBarsInterval(sharedEntry.bars)
        : null;
    const intervalCompatible =
      cachedInterval === null || cachedInterval === interval;
    const isIntraday = interval !== '1d';
    const hasEntryBarDay =
      !isIntraday ||
      (sharedEntry !== null && hasBarOnIstDate(sharedEntry.bars, fromDate));
    // Strict date-range + interval + entry-day guard: NEVER reuse mismatched resolutions
    // or caches missing the trade's actual entry date.
    if (
      sharedEntry &&
      sharedEntry.status === 'OK' &&
      sharedEntry.bars.length > 0 &&
      intervalCompatible &&
      sharedEntry.fromDateIst <= fromDate &&
      sharedEntry.toDateIst >= requiredToDate &&
      hasEntryBarDay
    ) {
      sharedCachedBars = sharedEntry.bars.map((b) => ({
        timestamp: b.timestamp > 1e12 ? b.timestamp : b.timestamp * 1000,
        open: b.open,
        high: b.high,
        low: b.low,
        close: b.close,
        volume: b.volume ?? 0,
      }));
      sharedCachedSource = sharedEntry.dataSource ?? 'ALTRON_OPTION_CACHE';
    }
  } catch {
    // non-fatal if shared cache DB is unavailable
  }

  if (!caps.hasAnyBroker && sharedCachedBars.length === 0) {
    return {
      ...baseTrade,
      optionPriceStatus: 'AWAITING_QUOTE',
      optionQuoteReason: 'NO_BROKER_CONNECTED',
    };
  }

  if (ctx?.rateLimited && sharedCachedBars.length === 0) {
    return {
      ...baseTrade,
      optionPriceStatus: baseTrade.entryOptionPrice ? baseTrade.optionPriceStatus : 'AWAITING_QUOTE',
      optionQuoteReason: baseTrade.entryOptionPrice ? baseTrade.optionQuoteReason : 'RATE_LIMITED',
    };
  }

  const optSym = makeOptionContractSymbol(
    baseTrade.ticker,
    expiry,
    strike,
    baseTrade.optionType!
  );
  const sinceMs =
    baseTrade.rollHistory.length > 0
      ? Date.parse(`${baseTrade.rollHistory[baseTrade.rollHistory.length - 1].rolledAtDateIst}T09:15:00+05:30`) ||
        baseTrade.entryTimestampMs
      : baseTrade.entryTimestampMs;
  const cacheKey = `${optSym}|${interval}|${range}`;

  let bars: ChartOhlcvBar[] = [];
  let dataSource: string | null = baseTrade.optionDataSource;
  let diagnostic: FnoFetchDiagnostic | undefined;

  const cached = ctx?.seriesCache.get(cacheKey);
  if (cached) {
    bars = cached.bars;
    dataSource = cached.dataSource ?? dataSource;
    diagnostic = cached.diagnostic;
    if (ctx) ctx.cacheHits++;
  } else if (sharedCachedBars.length > 0) {
    bars = sharedCachedBars;
    dataSource = `${sharedCachedSource} (CACHE)`;
    if (ctx) {
      ctx.cacheHits++;
      ctx.seriesCache.set(cacheKey, { bars, dataSource, diagnostic });
    }
  } else {
    if (ctx) ctx.brokerCalls++;
    const series = await fetchFnoDerivativeSeries({
      symbol: optSym,
      interval,
      range,
      fromDate,
      toDate: toDate >= fromDate ? toDate : fromDate,
      brokerMeta,
    }).catch(() => null);
    bars = series?.bars ?? [];
    dataSource = series?.dataSource ?? null;
    diagnostic = series?.diagnostic;
    if (diagnostic?.isRateLimit && ctx) {
      ctx.rateLimited = true;
    } else if (ctx) {
      ctx.seriesCache.set(cacheKey, { bars, dataSource, diagnostic });
    }
    // Write newly fetched broker bars back to shared altron_option_stats.db cache
    // using the ACTUAL [minBarDate, maxBarDate] span returned by the broker so
    // subsequent trades on the same contract resolve with 0 broker API calls.
    if (bars.length > 0 && !diagnostic?.isRateLimit) {
      try {
        const normalizedBars = bars.map((b) => ({
          timestamp: b.timestamp > 1e12 ? b.timestamp : b.timestamp * 1000,
          open: b.open,
          high: b.high,
          low: b.low,
          close: b.close,
          volume: b.volume ?? 0,
        }));
        const span = getOptionBarsDateSpanIst(normalizedBars);
        if (span) {
          getAltronOptionStatsDb().upsertCachedOptionContractBars({
            contractKey: sharedCacheKey,
            fromDateIst: span.minDateIst,
            toDateIst: span.maxDateIst,
            dataSource: dataSource ?? 'UPSTOX_LIVE',
            bars: normalizedBars,
            status: 'OK',
          });
        }
      } catch {
        // non-fatal
      }
    }
  }

  let liveLtp: number | null = null;
  if (
    !ctx?.rateLimited &&
    caps.upstoxToken &&
    instrumentKey &&
    (bars.length === 0 || baseTrade.status === 'OPEN')
  ) {
    if (ctx?.preloadedLtps && ctx.preloadedLtps.has(instrumentKey)) {
      liveLtp = ctx.preloadedLtps.get(instrumentKey) ?? null;
    } else if (!ctx?.preloadedLtps) {
      const ltpMap = await fetchUpstoxOptionLtps([instrumentKey], caps.upstoxToken);
      liveLtp = ltpMap.get(instrumentKey) ?? null;
    }
  }

  if (bars.length === 0 && !liveLtp) {
    return {
      ...baseTrade,
      optionPriceStatus: baseTrade.entryOptionPrice ? baseTrade.optionPriceStatus : 'AWAITING_QUOTE',
      optionQuoteReason: mapDiagnosticToQuoteReason(diagnostic, caps.hasAnyBroker),
      optionDataSource: dataSource ?? baseTrade.optionDataSource,
    };
  }

  // For CLOSED trades, cap option bars strictly at exitTimestampMs (+15m tolerance)
  // so post-exit candles never leak into currentOptionPrice / peakOptionPrice / gain%.
  // NEVER fall back to uncapped future `bars` when `evalBars` is empty!
  const evalBars =
    baseTrade.status === 'CLOSED' && typeof baseTrade.exitTimestampMs === 'number' && baseTrade.exitTimestampMs > 0
      ? bars.filter((b) => {
          const ms = b.timestamp > 1e12 ? b.timestamp : b.timestamp * 1000;
          return ms <= baseTrade.exitTimestampMs! + 15 * 60_000;
        })
      : bars;

  if (baseTrade.status === 'CLOSED' && evalBars.length === 0) {
    return {
      ...baseTrade,
      optionPriceStatus: baseTrade.entryOptionPrice ? baseTrade.optionPriceStatus : 'AWAITING_QUOTE',
      optionQuoteReason: baseTrade.entryOptionPrice ? baseTrade.optionQuoteReason : 'NO_TRADES_ON_STRIKE',
      optionDataSource: dataSource ?? baseTrade.optionDataSource,
    };
  }

  const updated = evaluateOptionPathFromBars(baseTrade, evalBars, {
    sinceTimestampMs: sinceMs,
    liveLtp,
    dataSource: dataSource ?? (liveLtp ? 'UPSTOX_LTP' : baseTrade.optionDataSource),
    forceEntryFromBars: opts?.forceEntryFromBars,
    resetPeakAndTargets: opts?.resetPeakAndTargets ?? opts?.forceEntryFromBars,
  });

  if (updated.entryOptionPrice && updated.entryOptionPrice > 0) {
    return {
      ...updated,
      optionPriceStatus: 'LIVE',
      optionQuoteReason: null,
    };
  }

  return {
    ...updated,
    optionPriceStatus: 'AWAITING_QUOTE',
    optionQuoteReason: mapDiagnosticToQuoteReason(diagnostic, caps.hasAnyBroker),
  };
}

export async function ingestHmLifecycleSignalsFromScan(params: {
  rows: HilegaMilegaScanRow[];
  timeframe: string;
  style?: string;
  mode?: string;
  gateMode?: string;
  universe?: string;
  minStars?: number;
  brokerMeta?: FnoBrokerMeta;
  forceRefreshBars?: boolean;
  customDbPath?: string;
  allStocks?: StockRecord[];
}): Promise<HmLifecycleIngestResult> {
  const sectorRrgMap =
    params.allStocks && params.allStocks.length > 0
      ? buildSectorRrgMap(params.allStocks)
      : new Map();
  const tf = normalizeLifecycleTimeframe(params.timeframe);
  const style = params.style ?? 'SWING';
  const mode = params.mode ?? 'STATE_MACHINE';
  const gateMode = params.gateMode ?? 'STRICT_50';
  const universe = params.universe ?? 'CUSTOM';
  const minStars = params.minStars ?? 4;

  const result: HmLifecycleIngestResult = {
    opened: 0,
    pyramided: 0,
    closed: 0,
    flipped: 0,
    optionQuoted: 0,
    optionAwaiting: 0,
  };

  const pendingOptionAttachments: HmLifecycleTrade[] = [];

  for (const r of params.rows) {
    const ticker = r.ticker.trim().toUpperCase();
    const spotPrice =
      Number.isFinite(r.entryPrice) && r.entryPrice > 0 ? r.entryPrice : r.cmp;
    if (!Number.isFinite(spotPrice) || spotPrice <= 0) continue;

    const preferredTs =
      typeof r.signalTriggerTimestamp === 'number' && r.signalTriggerTimestamp > 0
        ? r.signalTriggerTimestamp
        : r.lastBarTimestamp;
    const rawBarTs =
      typeof preferredTs === 'number' && preferredTs > 0
        ? preferredTs > 1e12
          ? preferredTs
          : preferredTs * 1000
        : Date.now();
    const canonical = resolveCanonicalSignalTimestamp(rawBarTs, tf);
    const stars =
      r.sevenStar?.finalStars ?? Math.min(7, Math.max(0, Math.round(r.score / 14)));
    const isFno = isAnyFnoEligibleSymbol(ticker);

    const open = getOpenHmLifecycleTrade(ticker, tf, params.customDbPath);
    // Gate NEW entries by minStars; always allow exits/flips/excursion updates on open trades
    const effectiveSignal =
      !open && stars < minStars ? 'NEUTRAL' : r.signal;

    const outcome = applySignalToOpenPosition(open, {
      id: `hml_${ticker}_${tf}_${canonical.timestampMs}`,
      flippedId: `hml_${ticker}_${tf}_${canonical.timestampMs}_flip`,
      ticker,
      sector: r.sector || 'Unclassified',
      universe,
      timeframe: tf,
      style,
      mode,
      gateMode,
      signal: effectiveSignal,
      stars,
      dateIst: canonical.dateIst,
      timeIst: canonical.timeIst,
      timestampMs: canonical.timestampMs,
      spotPrice,
      isFno,
      vgmScoreAtEntry: Number.isFinite(r.vgmScore) ? r.vgmScore : null,
      vgmGradeAtEntry: r.vgmGrade || null,
      rrgQuadrantAtEntry:
        r.rrgQuadrant ?? lookupSectorRrg(sectorRrgMap, r.sector) ?? null,
    });

    if (outcome.kind === 'NOOP') {
      if (outcome.updatedOpen) {
        upsertHmLifecycleTrade(outcome.updatedOpen, params.customDbPath);
      }
      continue;
    }

    if (outcome.kind === 'OPEN') {
      upsertHmLifecycleTrade(outcome.opened, params.customDbPath);
      result.opened++;
      if (outcome.opened.isFno) pendingOptionAttachments.push(outcome.opened);
      continue;
    }

    if (outcome.kind === 'PYRAMID') {
      upsertHmLifecycleTrade(outcome.updatedOpen, params.customDbPath);
      result.pyramided++;
      continue;
    }

    if (outcome.kind === 'CLOSE') {
      upsertHmLifecycleTrade(outcome.closed, params.customDbPath);
      result.closed++;
      continue;
    }

    if (outcome.kind === 'CLOSE_AND_FLIP') {
      // Persist close FIRST so partial unique index (ticker, timeframe) WHERE status='OPEN' stays clean
      upsertHmLifecycleTrade(outcome.closed, params.customDbPath);
      upsertHmLifecycleTrade(outcome.opened, params.customDbPath);
      result.closed++;
      result.flipped++;
      result.opened++;
      if (outcome.opened.isFno) pendingOptionAttachments.push(outcome.opened);
    }
  }

  // Attach ATM CE/PE entry candle close, post-entry peak & sticky target checkmarks with dedup cache & pacing
  const syncCtx = createOptionSyncContext();
  const CONC = 2;
  for (let i = 0; i < pendingOptionAttachments.length; i += CONC) {
    if (syncCtx.rateLimited) break;
    const chunk = pendingOptionAttachments.slice(i, i + CONC);
    const enriched = await Promise.all(
      chunk.map((t) =>
        syncOptionLifecycleSnapshot(t, params.brokerMeta, {
          forceEntryFromBars: true,
          syncCtx,
        })
      )
    );
    for (const t of enriched) {
      upsertHmLifecycleTrade(t, params.customDbPath);
      if (t.optionPriceStatus === 'LIVE') result.optionQuoted++;
      else result.optionAwaiting++;
    }
    if (!syncCtx.rateLimited && i + CONC < pendingOptionAttachments.length) {
      await sleepMs(250);
    }
  }

  return result;
}

export async function refreshOpenHmLifecycleMarks(params?: {
  timeframe?: string;
  recomputePeaks?: boolean;
  brokerMeta?: FnoBrokerMeta;
  forceRefreshBars?: boolean;
  customDbPath?: string;
}): Promise<{
  checkedCount: number;
  updatedCount: number;
  rolledCount: number;
  backfilledCount: number;
  recomputedCount: number;
  rateLimited: boolean;
  brokerCalls: number;
  cacheHits: number;
}> {
  // Include BOTH open and closed F&O trades so peak & target checkmarks never freeze at exit/flip
  const allFnoTrades = listHmLifecycleTrades(
    {
      timeframe: params?.timeframe,
      status: 'ALL',
      fnoOnly: true,
      limit: 1000,
    },
    params?.customDbPath
  );
  const nowIst = getIstClockNow();
  const todayIst = nowIst.dateKey;
  const caps = getBrokerCapabilities(params?.brokerMeta);
  const tradesToCheck = allFnoTrades
    .filter((t) => {
      if (t.status === 'OPEN') return true;
      if (!t.entryOptionPrice) return true;
      if (!t.expiry) return true;
      return todayIst <= t.expiry;
    })
    // Prioritize OPEN trades (and recently reset stale rows) BEFORE closed historical trades
    .sort((a, b) => {
      const score = (t: HmLifecycleTrade) => {
        if (t.status === 'OPEN' && t.optionQuoteReason === 'STALE_CACHE_RESET') return 0;
        if (t.status === 'OPEN' && !t.entryOptionPrice) return 1;
        if (t.status === 'OPEN') return 2;
        if (!t.entryOptionPrice) return 3;
        return 4;
      };
      return score(a) - score(b);
    });

  let updatedCount = 0;
  let rolledCount = 0;
  let backfilledCount = 0;
  let recomputedCount = 0;

  const syncCtx = createOptionSyncContext();
  // Batch-fetch ALL open Upstox option LTPs in one HTTP call per 40 keys instead of 1 call per trade
  if (caps.upstoxToken && tradesToCheck.length > 0) {
    const openKeys: string[] = [];
    for (const tr of tradesToCheck) {
      if (!tr.isFno || !tr.optionType || (tr.status !== 'OPEN' && tr.entryOptionPrice)) continue;
      const meta = await resolveUpstoxFoContractMeta({
        underlying: tr.ticker,
        instrument: tr.optionType,
        strike: tr.strike ?? undefined,
        expiryDate: tr.expiry ?? undefined,
      }).catch(() => null);
      if (meta?.instrumentKey) openKeys.push(meta.instrumentKey);
    }
    if (openKeys.length > 0) {
      syncCtx.preloadedLtps = await fetchUpstoxOptionLtps(openKeys, caps.upstoxToken);
    }
  }
  const CONC = 1;
  const MAX_BROKER_CALLS_PER_CLICK = 25;
  for (let i = 0; i < tradesToCheck.length; i += CONC) {
    if (syncCtx.rateLimited) break;
    if (syncCtx.brokerCalls >= MAX_BROKER_CALLS_PER_CLICK) break;
    if (i > 0) await new Promise((r) => setTimeout(r, 1200));
    const chunk = tradesToCheck.slice(i, i + CONC);
    await Promise.all(
      chunk.map(async (orig) => {
        if (!orig.isFno || !orig.optionType) return;
        let t = orig;
        const hadEntry = Boolean(t.entryOptionPrice && t.entryOptionPrice > 0);

        // 1. Roll open trade to next month if active contract expired before opposite/exit signal
        if (t.status === 'OPEN' && t.expiry && todayIst > t.expiry && t.strike && t.optionType) {
          const oldOptSym = makeOptionContractSymbol(
            t.ticker,
            t.expiry,
            t.strike,
            t.optionType
          );
          const oldSeries = caps.hasAnyBroker
            ? await fetchFnoDerivativeSeries({
                symbol: oldOptSym,
                interval: '1d',
                range: '3mo',
                brokerMeta: params?.brokerMeta,
              }).catch(() => null)
            : null;
          const oldBars = oldSeries?.bars ?? [];
          const oldClose =
            oldBars.length > 0 ? oldBars[oldBars.length - 1].close : t.currentOptionPrice;

          const nextContract = await resolveNearestAtmUpstoxFoContract({
            underlying: t.ticker,
            instrument: t.optionType,
            spotPrice: t.currentSpotPrice,
            minExpiryDate: t.expiry,
          }).catch(() => null);

          if (
            nextContract &&
            nextContract.expiryDate > t.expiry &&
            typeof nextContract.strike === 'number' &&
            nextContract.strike > 0
          ) {
            let newEntryPx: number | null = null;
            if (caps.upstoxToken) {
              const ltpMap = await fetchUpstoxOptionLtps(
                [nextContract.instrumentKey],
                caps.upstoxToken
              );
              newEntryPx = ltpMap.get(nextContract.instrumentKey) ?? null;
            }
            t = applyOptionRollover(t, {
              rolledAtDateIst: todayIst,
              rolledAtTimeIst: nowIst.timeIst,
              oldCloseOptionPrice: oldClose,
              newTradingSymbol: nextContract.tradingSymbol,
              newStrike: nextContract.strike,
              newExpiry: nextContract.expiryDate,
              newEntryOptionPrice: newEntryPx,
              dataSource: newEntryPx ? 'UPSTOX_ROLL_LTP' : 'ROLL_AWAITING_QUOTE',
            });
            rolledCount++;
          }
        }

        // 2. Single-pass broker candle sync: entry candle close at T + strict post-entry peak (> T) + target checkmarks
        const shouldResetPeak = Boolean(params?.recomputePeaks) || hasTaintedOptionPeakOrTarget(t);
        t = await syncOptionLifecycleSnapshot(t, params?.brokerMeta, {
          syncCtx,
          resetPeakAndTargets: shouldResetPeak,
        });
        if (shouldResetPeak && t.entryOptionPrice && t.entryOptionPrice > 0) {
          recomputedCount++;
        }
        if (!hadEntry && t.entryOptionPrice && t.entryOptionPrice > 0) {
          backfilledCount++;
        }

        upsertHmLifecycleTrade(t, params?.customDbPath);
        updatedCount++;
      })
    );
    if (!syncCtx.rateLimited && syncCtx.brokerCalls < MAX_BROKER_CALLS_PER_CLICK && i + CONC < tradesToCheck.length) {
      await sleepMs(1200);
    }
  }

  return {
    checkedCount: tradesToCheck.length,
    updatedCount,
    rolledCount,
    backfilledCount,
    recomputedCount,
    rateLimited: syncCtx.rateLimited,
    brokerCalls: syncCtx.brokerCalls,
    cacheHits: syncCtx.cacheHits,
  };
}

export type ReplayOptionSyncMode = 'NONE' | 'OPEN_ONLY' | 'TOP_25' | 'ALL';

export interface HmLifecycleReplayResult {
  timeframe: LifecycleTimeframe;
  lookbackDays: number;
  optionSyncMode: ReplayOptionSyncMode;
  tickersScanned: number;
  tradesLogged: number;
  openCount: number;
  closedCount: number;
  optionQuoted: number;
  optionAwaiting: number;
  optionSkipped: number;
  brokerCalls: number;
  cacheHits: number;
  rateLimited: boolean;
  hasBrokerConnected: boolean;
  replayEdge: LifecycleSignalEdgeBundle;
}

/**
 * Replays historical signals across the chosen lookback window (defaulting to the
 * recommended window per timeframe), persists them idempotently, computes full Signal Edge
 * Analytics immediately on spot results, and throttles optional broker option syncing with
 * per-contract caching + 429 circuit breaker so rate limits are respected.
 */
export async function replayHmLifecycleSignals(params: {
  stocks: StockRecord[];
  timeframe: string;
  lookbackDays?: number;
  mode?: string;
  style?: string;
  gateMode?: string;
  universe?: string;
  minStars?: number;
  optionSyncMode?: ReplayOptionSyncMode;
  brokerMeta?: FnoBrokerMeta;
  forceRefreshBars?: boolean;
  customDbPath?: string;
  allStocks?: StockRecord[];
}): Promise<HmLifecycleReplayResult> {
  const sectorRrgMap = buildSectorRrgMap(
    params.allStocks && params.allStocks.length > 0 ? params.allStocks : params.stocks
  );
  const tf = normalizeLifecycleTimeframe(params.timeframe);
  const mode = normalizeHilegaMode(params.mode);
  const rec = getRecommendedReplayLookback(tf);
  const lookbackDays =
    typeof params.lookbackDays === 'number' &&
    Number.isFinite(params.lookbackDays) &&
    params.lookbackDays > 0
      ? Math.min(365, Math.max(1, Math.round(params.lookbackDays)))
      : rec.calendarDays;
  const minStars =
    typeof params.minStars === 'number' && Number.isFinite(params.minStars)
      ? Math.min(7, Math.max(0, Math.round(params.minStars)))
      : 4;
  const optionSyncMode: ReplayOptionSyncMode =
    params.optionSyncMode === 'NONE' ||
    params.optionSyncMode === 'OPEN_ONLY' ||
    params.optionSyncMode === 'TOP_25' ||
    params.optionSyncMode === 'ALL'
      ? params.optionSyncMode
      : 'OPEN_ONLY';
  const universe = params.universe ?? 'NIFTY50';
  const caps = getBrokerCapabilities(params.brokerMeta);

  const db = getHmLifecycleDb(params.customDbPath);
  const replayedTrades: HmLifecycleTrade[] = [];
  const pendingFnoSync: HmLifecycleTrade[] = [];
  let tickersScanned = 0;
  let tradesLogged = 0;
  let openCount = 0;
  let closedCount = 0;

  const CONC = 6;
  const targets = params.stocks.slice(0, 250);
  for (let i = 0; i < targets.length; i += CONC) {
    const chunk = targets.slice(i, i + CONC);
    const batch = await Promise.all(
      chunk.map(async (s) => {
        try {
          const chart = await getChartOhlcvDataset({
            symbol: s.ticker,
            interval: tf as ChartInterval,
            brokerMeta: params.brokerMeta,
            forceRefresh: Boolean(params.forceRefreshBars),
          });
          const cleanBars = stripSyntheticIntradayCloseBars(
            chart.bars,
            tf as HilegaTimeframe
          );
          if (cleanBars.length < 35) return [];
          const series = evaluateHilegaMilegaSeries(cleanBars, { mode });
          return replaySignalsToLifecycleTrades({
            bars: cleanBars,
            series,
            ticker: s.ticker,
            sector: s.sector || 'Unclassified',
            universe,
            timeframe: tf,
            style: params.style ?? 'SWING',
            mode,
            gateMode: params.gateMode ?? 'STRICT_50',
            isFno: isAnyFnoEligibleSymbol(s.ticker),
            lookbackDays,
            minStars,
            vgmScore: Number.isFinite(s.vgmScore) ? s.vgmScore : null,
            vgmGrade: s.vgmGrade || null,
            rrgQuadrant: lookupSectorRrg(sectorRrgMap, s.sector),
          });
        } catch {
          return [];
        }
      })
    );

    tickersScanned += chunk.length;
    for (const trades of batch) {
      if (trades.length === 0) continue;
      // Persist CLOSED trades first so partial unique index on (ticker, timeframe) WHERE status='OPEN' stays valid
      const sorted = [...trades].sort((a, b) =>
        a.status === 'CLOSED' && b.status === 'OPEN'
          ? -1
          : a.status === 'OPEN' && b.status === 'CLOSED'
            ? 1
            : a.entryTimestampMs - b.entryTimestampMs
      );
      for (const tr of sorted) {
        if (tr.status === 'OPEN') {
          const existingOpen = getOpenHmLifecycleTrade(
            tr.ticker,
            tf,
            params.customDbPath
          );
          if (existingOpen && existingOpen.id !== tr.id) {
            // Never delete a verified LIVE broker-quoted open trade during a spot-only replay
            if (
              existingOpen.optionPriceStatus === 'LIVE' &&
              (existingOpen.entryOptionPrice ?? 0) > 0 &&
              tr.optionPriceStatus !== 'LIVE'
            ) {
              continue;
            }
            db.prepare('DELETE FROM hm_lifecycle_trades WHERE id = ?').run(
              existingOpen.id
            );
          }
          openCount++;
        } else {
          closedCount++;
        }
        upsertHmLifecycleTrade(tr, params.customDbPath, { preserveLiveOption: true });
        replayedTrades.push(tr);
        tradesLogged++;
        if (tr.isFno) pendingFnoSync.push(tr);
      }
    }
  }

  // Filter F&O sync queue according to selected optionSyncMode to protect broker rate limits
  const newestFirstFno = [...pendingFnoSync].sort(
    (a, b) => b.entryTimestampMs - a.entryTimestampMs
  );
  const fnoToSync =
    optionSyncMode === 'NONE'
      ? []
      : optionSyncMode === 'OPEN_ONLY'
        ? newestFirstFno.filter((t) => t.status === 'OPEN')
        : optionSyncMode === 'TOP_25'
          ? newestFirstFno.slice(0, 25)
          : newestFirstFno;

  const optionSkipped = Math.max(0, pendingFnoSync.length - fnoToSync.length);
  const syncCtx = createOptionSyncContext();
  let optionQuoted = 0;
  let optionAwaiting = 0;
  const replayedById = new Map<string, HmLifecycleTrade>(
    replayedTrades.map((t) => [t.id, t])
  );

  if (caps.hasAnyBroker && fnoToSync.length > 0) {
    const OPT_CONC = 2;
    for (let i = 0; i < fnoToSync.length; i += OPT_CONC) {
      if (syncCtx.rateLimited) {
        optionAwaiting += fnoToSync.length - i;
        break;
      }
      const chunk = fnoToSync.slice(i, i + OPT_CONC);
      const enriched = await Promise.all(
        chunk.map((t) =>
          syncOptionLifecycleSnapshot(t, params.brokerMeta, {
            forceEntryFromBars: true,
            syncCtx,
          })
        )
      );
      for (const t of enriched) {
        upsertHmLifecycleTrade(t, params.customDbPath);
        replayedById.set(t.id, t);
        if (t.optionPriceStatus === 'LIVE') optionQuoted++;
        else optionAwaiting++;
      }
      if (!syncCtx.rateLimited && i + OPT_CONC < fnoToSync.length) {
        await sleepMs(250);
      }
    }
  } else if (!caps.hasAnyBroker) {
    optionAwaiting = fnoToSync.length;
  }

  const finalReplayedTrades = Array.from(replayedById.values());
  const replayEdge = computeSignalEdgeMetrics(finalReplayedTrades);

  return {
    timeframe: tf,
    lookbackDays,
    optionSyncMode,
    tickersScanned,
    tradesLogged,
    openCount,
    closedCount,
    optionQuoted,
    optionAwaiting,
    optionSkipped,
    brokerCalls: syncCtx.brokerCalls,
    cacheHits: syncCtx.cacheHits,
    rateLimited: syncCtx.rateLimited,
    hasBrokerConnected: caps.hasAnyBroker,
    replayEdge,
  };
}

export interface HmLifecycleEnrichResult {
  totalRows: number;
  enrichedCount: number;
  altronConfluenceMatches: number;
  byConviction: Record<string, number>;
  elapsedMs: number;
}

/**
 * Local 0-API-call enrichment for hm_signal_lifecycle.db:
 * Stamps VGM grade/score, Sector RRG quadrant, optional OI buildup,
 * Altron confluence (from setup_analytics.db), and 5-tier conviction score
 * onto any rows missing intel (or all rows if overwrite=true).
 */
export function enrichLifecycleTradesWithLocalIntel(params: {
  stocks: StockRecord[];
  oiMap?: Record<string, { buildup?: string; oiChangePct?: number; pcr?: number | null }>;
  overwrite?: boolean;
  customDbPath?: string;
  analyticsDbPath?: string;
}): HmLifecycleEnrichResult {
  const t0 = Date.now();
  const db = getHmLifecycleDb(params.customDbPath);
  const sectorRrgMap = buildSectorRrgMap(params.stocks);

  const stockByTicker = new Map<string, StockRecord>();
  for (const s of params.stocks) {
    if (s.ticker) stockByTicker.set(s.ticker.trim().toUpperCase(), s);
  }

  // Load Altron confluence lookup set in one fast local SQL query (0 broker calls)
  const altronExact = new Set<string>();
  const altronByDaySide = new Set<string>();
  try {
    const adb = getSetupAnalyticsDb(params.analyticsDbPath);
    const aRows = adb
      .prepare(
        `SELECT symbol, timeframe, trade_date_ist, side
         FROM setup_signals
         WHERE engine = 'ALTRON'`
      )
      .all() as Array<Record<string, unknown>>;
    for (const r of aRows) {
      const sym = String(r.symbol).toUpperCase();
      const tf = String(r.timeframe);
      const dt = String(r.trade_date_ist);
      const sd = String(r.side).toUpperCase();
      altronExact.add(`${sym}|${tf}|${dt}|${sd}`);
      altronByDaySide.add(`${sym}|${dt}|${sd}`);
    }
  } catch {
    // non-fatal if setup_analytics.db not populated yet
  }

  const allRows = listHmLifecycleTrades({ limit: 10000 }, params.customDbPath);
  const stmt = db.prepare(`
    UPDATE hm_lifecycle_trades
    SET vgm_score_at_entry = ?,
        vgm_grade_at_entry = ?,
        rrg_quadrant_at_entry = ?,
        intel_alignment_at_entry = ?,
        intel_score_at_entry = ?,
        conviction_tier = ?,
        oi_buildup_at_entry = ?,
        oi_change_pct_at_entry = ?,
        pcr_at_entry = ?,
        altron_confluence = ?,
        intel_source = ?
    WHERE id = ?
  `);

  let enrichedCount = 0;
  let altronConfluenceMatches = 0;
  const byConviction: Record<string, number> = {};

  db.exec('BEGIN');
  try {
    for (const t of allRows) {
      // Never overwrite immutable live ENTRY_SNAPSHOT intelligence during backfills
      if (t.intelSource === 'ENTRY_SNAPSHOT') continue;
      const needsIntel =
        params.overwrite ||
        !t.rrgQuadrantAtEntry ||
        !t.vgmGradeAtEntry ||
        !t.convictionTierAtEntry;
      if (!needsIntel) continue;

      const tickerUp = t.ticker.trim().toUpperCase();
      const stock = stockByTicker.get(tickerUp);
      const secKey = (t.sector || stock?.sector || '').trim().toUpperCase();
      const rrg = t.rrgQuadrantAtEntry ?? sectorRrgMap.get(secKey) ?? null;
      const vgmScore =
        t.vgmScoreAtEntry ??
        (stock && typeof (stock as unknown as { vgmScore?: number }).vgmScore === 'number'
          ? (stock as unknown as { vgmScore: number }).vgmScore
          : null);
      const vgmGrade =
        t.vgmGradeAtEntry ??
        (stock && typeof (stock as unknown as { vgmGrade?: string }).vgmGrade === 'string'
          ? (stock as unknown as { vgmGrade: string }).vgmGrade
          : null);

      const oiInfo = params.oiMap?.[tickerUp];
      const oiBuildup = t.oiBuildupAtEntry ?? oiInfo?.buildup ?? null;
      const oiChangePct =
        t.oiChangePctAtEntry ??
        (typeof oiInfo?.oiChangePct === 'number' ? oiInfo.oiChangePct : null);
      const pcr =
        t.pcrAtEntry ?? (typeof oiInfo?.pcr === 'number' ? oiInfo.pcr : null);

      const exactKey = `${tickerUp}|${t.timeframe}|${t.entryDateIst}|${t.side}`;
      const dayKey = `${tickerUp}|${t.entryDateIst}|${t.side}`;
      const hasAltron = altronExact.has(exactKey) || altronByDaySide.has(dayKey);
      if (hasAltron) altronConfluenceMatches++;

      const intel = evaluateHmIntel({
        side: t.side,
        vgmScore,
        vgmGrade,
        rrgQuadrant: rrg,
        sector: t.sector || stock?.sector || null,
        oiBuildup,
        oiChangePct,
        pcr,
        altronConfluence: hasAltron,
      });

      const src = 'BACKFILLED_CURRENT';
      stmt.run(
        intel.vgmScore,
        intel.vgmGrade,
        intel.rrgQuadrant,
        intel.alignment,
        intel.intelScore,
        intel.convictionTier,
        intel.oiBuildup,
        oiChangePct,
        pcr,
        hasAltron ? 1 : 0,
        src,
        t.id
      );
      enrichedCount++;
      byConviction[intel.convictionTier] = (byConviction[intel.convictionTier] ?? 0) + 1;
    }
    db.exec('COMMIT');
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // ignore
    }
    throw err;
  }

  return {
    totalRows: allRows.length,
    enrichedCount,
    altronConfluenceMatches,
    byConviction,
    elapsedMs: Date.now() - t0,
  };
}

export function getHmLifecycleReport(
  filters?: {
    timeframe?: string;
    status?: string;
    fnoOnly?: boolean;
    side?: string;
    signal?: string;
    source?: 'ALL' | 'REPLAY' | 'LIVE';
    search?: string;
    minStars?: number;
    rrgQuadrant?: string;
    vgmGrade?: string;
    oiBuildup?: string;
    intelAlignment?: string;
    convictionTier?: string;
    altronConfluenceOnly?: boolean;
    limit?: number;
  },
  customDbPath?: string
): HmLifecycleReport {
  const sourceFilter =
    filters?.source === 'REPLAY' || filters?.source === 'LIVE'
      ? filters.source
      : 'ALL';
  const matchSource = (t: HmLifecycleTrade): boolean => {
    if (sourceFilter === 'REPLAY') return isReplayTradeId(t.id);
    if (sourceFilter === 'LIVE') return !isReplayTradeId(t.id);
    return true;
  };

  const allTrades = listHmLifecycleTrades({ limit: 2000 }, customDbPath);
  const edgeScopeTrades = listHmLifecycleTrades(
    {
      timeframe: filters?.timeframe,
      fnoOnly: filters?.fnoOnly,
      side: filters?.side,
      minStars: filters?.minStars,
      rrgQuadrant: filters?.rrgQuadrant,
      vgmGrade: filters?.vgmGrade,
      oiBuildup: filters?.oiBuildup,
      intelAlignment: filters?.intelAlignment,
      convictionTier: filters?.convictionTier,
      altronConfluenceOnly: filters?.altronConfluenceOnly,
      limit: 2000,
    },
    customDbPath
  ).filter(matchSource);
  const filteredTrades = listHmLifecycleTrades(filters, customDbPath).filter(
    matchSource
  );
  // Read-time Near-Month Futures dual-instrument enrichment (0 broker API calls)
  const futMap = enrichTradesWithNearFutures(
    allTrades.map((t) => ({
      id: t.id,
      ticker: t.ticker,
      timeframe: t.timeframe,
      side: t.side,
      status: t.status,
      entryDateIst: t.entryDateIst,
      entryTimestampMs: t.entryTimestampMs,
      exitTimestampMs: t.exitTimestampMs,
      isFnoEligible: t.isFno,
    }))
  );
  const attachFut = (t: HmLifecycleTrade): HmLifecycleTrade => {
    const f = futMap.get(t.id);
    return f ? { ...t, futures: f } : t;
  };
  const enrichedAll = allTrades.map(attachFut);
  const enrichedFiltered = filteredTrades.map(attachFut);
  const { overall, byTimeframe } = summarizeLifecycleTrades(enrichedAll);
  const overallFut = computeFuturesAggregateSummary(enrichedAll.map((t) => t.futures));
  const enrichedOverall = {
    ...overall,
    futLiveCount: overallFut.futLiveCount,
    avgFutCurrPct: overallFut.avgFutCurrPct,
    avgFutPeakPct: overallFut.avgFutPeakPct,
    avgFutMarginPeakPct: overallFut.avgFutMarginPeakPct,
  };
  const enrichedByTf = byTimeframe.map((card) => {
    const subset = enrichedAll.filter((t) => t.timeframe === card.timeframe);
    const fAgg = computeFuturesAggregateSummary(subset.map((t) => t.futures));
    return {
      ...card,
      futLiveCount: fAgg.futLiveCount,
      avgFutCurrPct: fAgg.avgFutCurrPct,
      avgFutPeakPct: fAgg.avgFutPeakPct,
      avgFutMarginPeakPct: fAgg.avgFutMarginPeakPct,
    };
  });
  const signalEdge = computeSignalEdgeMetrics(edgeScopeTrades);
  return {
    generatedAtIso: new Date().toISOString(),
    overall: enrichedOverall,
    byTimeframe: enrichedByTf,
    signalEdge,
    trades: enrichedFiltered,
  };
}

export interface ClosedOptionBackfillStatus {
  running: boolean;
  timeframe: string;
  totalPending: number;
  processed: number;
  quotedLive: number;
  cacheHits: number;
  brokerCalls: number;
  rateLimited: boolean;
  currentTicker: string | null;
  startedAtIso: string | null;
  finishedAtIso: string | null;
  nextRetryAtIso: string | null;
  stopReason: string | null;
  byBroker?: Record<string, BrokerWorkerStats>;
}

const closedBackfillState: ClosedOptionBackfillStatus = {
  running: false,
  timeframe: 'ALL',
  totalPending: 0,
  processed: 0,
  quotedLive: 0,
  cacheHits: 0,
  brokerCalls: 0,
  rateLimited: false,
  currentTicker: null,
  startedAtIso: null,
  finishedAtIso: null,
  nextRetryAtIso: null,
  stopReason: null,
  byBroker: {},
};
let closedBackfillStopRequested = false;

export function getClosedOptionBackfillStatus(): ClosedOptionBackfillStatus {
  return { ...closedBackfillState };
}

export function stopClosedOptionBackfill(): ClosedOptionBackfillStatus {
  if (closedBackfillState.running) {
    closedBackfillStopRequested = true;
    closedBackfillState.stopReason = 'Stopped by user.';
  }
  return getClosedOptionBackfillStatus();
}

/**
 * Polite background worker that trickles unquoted F&O CLOSED (and any remaining OPEN)
 * trades through the shared cache + broker API at ~1 req / 2.5s.
 * Automatically pauses on HTTP 429 so progress is saved and never spams the broker.
 */
export function startClosedOptionBackfill(params?: {
  timeframe?: string;
  maxTrades?: number;
  paceMs?: number;
  brokerMeta?: FnoBrokerMeta;
  forceRefreshBars?: boolean;
  customDbPath?: string;
}): { ok: true; started: boolean; status: ClosedOptionBackfillStatus; message: string } {
  if (closedBackfillState.running) {
    return {
      ok: true,
      started: false,
      status: getClosedOptionBackfillStatus(),
      message: 'Closed-option backfill is already running.',
    };
  }

  const tf = params?.timeframe && params.timeframe !== 'ALL' ? params.timeframe : 'ALL';
  const maxTrades = Math.max(1, Math.min(5000, params?.maxTrades ?? 5000));
  const paceMs = Math.max(1500, params?.paceMs ?? 4000);

  const pending = listHmLifecycleTrades(
    {
      timeframe: tf === 'ALL' ? undefined : tf,
      fnoOnly: true,
      limit: 10000,
    },
    params?.customDbPath
  )
    .filter((t) => t.isFno && t.optionType && (!t.entryOptionPrice || t.optionPriceStatus !== 'LIVE'))
    // OPEN first, then 15m -> 1h -> 1d -> 1w (so 15m reaches 100% LIVE first), then newest CLOSED first
    .sort((a, b) => {
      if (a.status !== b.status) return a.status === 'OPEN' ? -1 : 1;
      const tfRank = (t: string) => (t === '15m' ? 0 : t === '1h' ? 1 : t === '1d' ? 2 : 3);
      const ra = tfRank(a.timeframe);
      const rb = tfRank(b.timeframe);
      if (ra !== rb) return ra - rb;
      return b.entryTimestampMs - a.entryTimestampMs;
    })
    .slice(0, maxTrades);

  closedBackfillStopRequested = false;
  closedBackfillState.running = true;
  closedBackfillState.timeframe = tf;
  closedBackfillState.totalPending = pending.length;
  closedBackfillState.processed = 0;
  closedBackfillState.quotedLive = 0;
  closedBackfillState.cacheHits = 0;
  closedBackfillState.brokerCalls = 0;
  closedBackfillState.rateLimited = false;
  closedBackfillState.currentTicker = null;
  closedBackfillState.startedAtIso = new Date().toISOString();
  closedBackfillState.finishedAtIso = null;
  closedBackfillState.nextRetryAtIso = null;
  closedBackfillState.stopReason = null;
  closedBackfillState.byBroker = {};

  const extraCreds: ConfiguredBrokerCredential[] = [];
  if (params?.brokerMeta?.brokerId && params.brokerMeta.accessToken) {
    extraCreds.push({
      brokerId: params.brokerMeta.brokerId.toUpperCase() as ConfiguredBrokerCredential['brokerId'],
      apiKey: params.brokerMeta.apiKey,
      accessToken: params.brokerMeta.accessToken,
      clientId: params.brokerMeta.clientId,
      isPrimary: true,
    });
  }
  if (params?.brokerMeta?.dataBrokerId && params.brokerMeta.dataAccessToken) {
    extraCreds.push({
      brokerId: params.brokerMeta.dataBrokerId.toUpperCase() as ConfiguredBrokerCredential['brokerId'],
      apiKey: params.brokerMeta.dataApiKey,
      accessToken: params.brokerMeta.dataAccessToken,
      clientId: params.brokerMeta.dataClientId,
      isPrimary: false,
    });
  }

  void (async () => {
    const syncCtx = createOptionSyncContext();
    const todayIst = getIstClockNow().dateKey;
    try {
      const runOut = await runParallelBrokerBackfill({
        jobs: pending,
        stickyKey: (t) => `${t.ticker}|${t.expiry ?? ''}|${t.strike ?? ''}|${t.optionType ?? ''}`,
        getEligibleBrokers: (t) =>
          getEligibleBrokersForJob({
            isExpired: Boolean(t.expiry && t.expiry < todayIst),
            extra: extraCreds,
          }),
        concurrencyPerBroker: 2,
        cooldownMsOn429: 60_000,
        shouldStop: () => closedBackfillStopRequested,
        onStats: (byBroker) => {
          closedBackfillState.byBroker = byBroker;
          closedBackfillState.rateLimited = Object.values(byBroker).some((b) => b.cooldownUntilIso !== null);
        },
        execute: async (orig, cred) => {
          closedBackfillState.currentTicker = `${orig.ticker} (${orig.timeframe} · ${cred.brokerId})`;
          const localCtx = createOptionSyncContext();
          try {
            const updated = await syncOptionLifecycleSnapshot(
              orig,
              {
                brokerId: cred.brokerId,
                apiKey: cred.apiKey,
                accessToken: cred.accessToken,
                clientId: cred.clientId,
                preferredBrokerId: cred.brokerId,
                priority: 'BULK_SCAN',
              },
              {
                syncCtx: localCtx,
                forceEntryFromBars: !orig.entryOptionPrice,
              },
            );
            syncCtx.cacheHits += localCtx.cacheHits;
            syncCtx.brokerCalls += localCtx.brokerCalls;
            closedBackfillState.cacheHits = syncCtx.cacheHits;
            closedBackfillState.brokerCalls = syncCtx.brokerCalls;
            if (localCtx.rateLimited || updated.optionQuoteReason === 'RATE_LIMITED') {
              return { ok: false, rateLimited: true, error: `${cred.brokerId} HTTP 429` };
            }
            if (updated.optionPriceStatus === 'LIVE' && updated.optionQuoteReason === 'RATE_LIMITED') {
              updated.optionQuoteReason = null;
            }
            upsertHmLifecycleTrade(updated, params?.customDbPath);
            closedBackfillState.processed++;
            if (updated.optionPriceStatus === 'LIVE') {
              closedBackfillState.quotedLive++;
              return { ok: true, barsWritten: 1 };
            }
            return { ok: false, isEmpty: true };
          } catch (err) {
            return { ok: false, error: err instanceof Error ? err.message : 'Option sync error' };
          }
        },
      });
      closedBackfillState.byBroker = runOut.byBroker;
      if (!closedBackfillState.stopReason && !closedBackfillStopRequested) {
        closedBackfillState.stopReason =
          pending.length === 0
            ? 'All F&O trades already LIVE.'
            : `Parallel backfill completed (${runOut.completed} processed, ${runOut.failed} failed).`;
      }
    } finally {
      closedBackfillState.running = false;
      closedBackfillState.currentTicker = null;
      closedBackfillState.rateLimited = false;
      closedBackfillState.nextRetryAtIso = null;
      closedBackfillState.finishedAtIso = new Date().toISOString();
    }
  })();

  return {
    ok: true,
    started: true,
    status: getClosedOptionBackfillStatus(),
    message:
      pending.length === 0
        ? 'No pending F&O trades need option candles.'
        : `Started parallel backfill for ${pending.length} trades (expired → Upstox only; active → all pool brokers).`,
  };
}
