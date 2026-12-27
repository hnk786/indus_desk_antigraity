import type { ChartOhlcvBar, MarketDataset } from '../../src/types/market.ts';
import { makeOptionContractSymbol } from '../../src/utils/liveTickBarUpdater.ts';
import {
  computeAltronMacdSeries,
  computeAltronOverlay,
  computeAltronTrendSeries,
  getIstDayAndMinute,
  normalizeAltronParams,
  resampleBarsTo4hIst,
  type AltronMtfBundle,
  type AltronTrendVal,
} from '../engines/altronEngine.ts';
import {
  getAltronOptionStatsDb,
  inferOptionBarsInterval,
  type DailyOptionSignalInput,
} from '../db/altronOptionStatsDb.ts';
import {
  evaluateSecondCloseOptionLifecycle,
  type OrbOptionTelemetryResult,
} from './altronOptionTelemetryService.ts';
import { getChartOhlcvDataset } from './chartDataService.ts';
import { resolveSectorIndexForStock } from '../engines/nseSectorIndexMap.ts';
import {
  resolveActiveStockExpiryCycle,
  type ActiveExpiryCycle,
} from './expiryCycleResolver.ts';
import {
  fetchFnoDerivativeSeries,
  getUpstoxRateBudgetSnapshot,
  isAnyFnoEligibleSymbol,
  probeUpstoxCandleAuth,
  resolveNearestAtmUpstoxFoContract,
  type FnoBrokerMeta,
  type UpstoxRateBudgetSnapshot,
} from './fnoInstrumentResolver.ts';
import { getIstClockNow } from './nseMarketClock.ts';

export interface BackfillStatusSnapshot {
  running: boolean;
  mode: 'FAST_RESUME' | 'FULL_RESCAN';
  phase: 'IDLE' | 'PROBE' | 'EQUITY_DISCOVERY' | 'OPTION_RESUME' | 'DONE';
  seriesId: string | null;
  firstTradingDayIst: string | null;
  expiryDateIst: string | null;
  tickersTotal: number;
  tickersDone: number;
  contractsTotal: number;
  contractsDone: number;
  cacheHits: number;
  signalsEvaluated: number;
  signalsNoOptionData: number;
  currentTicker: string | null;
  startedAtIso: string | null;
  finishedAtIso: string | null;
  lastError: string | null;
  httpErrorsByStatus: Record<string, number>;
  quota: UpstoxRateBudgetSnapshot;
}

const backfillStatus: BackfillStatusSnapshot = {
  running: false,
  mode: 'FAST_RESUME',
  phase: 'IDLE',
  seriesId: null,
  firstTradingDayIst: null,
  expiryDateIst: null,
  tickersTotal: 0,
  tickersDone: 0,
  contractsTotal: 0,
  contractsDone: 0,
  cacheHits: 0,
  signalsEvaluated: 0,
  signalsNoOptionData: 0,
  currentTicker: null,
  startedAtIso: null,
  finishedAtIso: null,
  lastError: null,
  httpErrorsByStatus: {},
  quota: getUpstoxRateBudgetSnapshot(),
};

export function getBackfillStatusSnapshot(): BackfillStatusSnapshot {
  return {
    ...backfillStatus,
    httpErrorsByStatus: { ...backfillStatus.httpErrorsByStatus },
    quota: getUpstoxRateBudgetSnapshot(),
  };
}

/**
 * Passively logs any authentic live telemetry rows returned by `/api/altron/orb-option-telemetry`
 * into the SQLite database so daily stats accumulate automatically during live usage.
 */
export async function recordLiveTelemetryToDb(params: {
  telemetry: Record<string, OrbOptionTelemetryResult>;
  dataset: MarketDataset;
  itemsMeta?: Array<{
    ticker?: string;
    orbSide?: string;
    orbStars?: number;
    orbSignalState?: string;
    orH?: number | null;
    orL?: number | null;
  }>;
}): Promise<number> {
  const entries = Object.values(params.telemetry);
  if (entries.length === 0) return 0;

  const db = getAltronOptionStatsDb();
  const cycle = await resolveActiveStockExpiryCycle();
  db.upsertExpirySeries({
    seriesId: cycle.seriesId,
    expiryDateIst: cycle.expiryDateIst,
    prevExpiryDateIst: cycle.prevExpiryDateIst,
    firstTradingDayIst: cycle.firstTradingDayIst,
  });

  const sectorByTicker = new Map(
    params.dataset.stocks.map((s) => [s.ticker.toUpperCase(), s.sector ?? null])
  );
  const metaByTicker = new Map<
    string,
    {
      orbStars: number;
      orbSignalState: string;
      orH: number | null;
      orL: number | null;
    }
  >();
  for (const m of params.itemsMeta ?? []) {
    const tk = String(m?.ticker ?? '').trim().toUpperCase();
    if (!tk) continue;
    metaByTicker.set(tk, {
      orbStars: typeof m.orbStars === 'number' && Number.isFinite(m.orbStars) ? Math.round(m.orbStars) : 0,
      orbSignalState: typeof m.orbSignalState === 'string' && m.orbSignalState ? m.orbSignalState : '2ND_CLOSE',
      orH: typeof m.orH === 'number' && Number.isFinite(m.orH) ? m.orH : null,
      orL: typeof m.orL === 'number' && Number.isFinite(m.orL) ? m.orL : null,
    });
  }

  const inputs: DailyOptionSignalInput[] = [];
  for (const t of entries) {
    if (!t.secondCloseDateIst || !t.secondCloseTimeIst) continue;
    const tk = t.ticker.toUpperCase();
    const meta = metaByTicker.get(tk);
    const isEval = t.entryOptionPrice !== null && t.entryOptionPrice > 0;
    inputs.push({
      seriesId: cycle.seriesId,
      tradeDateIst: t.secondCloseDateIst,
      ticker: tk,
      sector: sectorByTicker.get(tk) ?? null,
      orbSide: t.optionType === 'PE' ? 'SHORT' : 'LONG',
      orbStars: meta?.orbStars ?? 0,
      orbSignalState: meta?.orbSignalState ?? '2ND_CLOSE',
      orH: meta?.orH ?? null,
      orL: meta?.orL ?? null,
      secondCloseTimeIst: t.secondCloseTimeIst,
      secondCloseSpot: t.secondCloseSpotPrice,
      optionType: t.optionType,
      strike: t.strike,
      expiryDateIst: t.expiry,
      tradingSymbol: t.tradingSymbol ?? null,
      entryOptionPrice: t.entryOptionPrice,
      maxSameDayHighAfter: t.maxSameDayHighAfter,
      maxSameDayGainPct: t.maxSameDayGainPct,
      hit10: t.hit10,
      hit20: t.hit20,
      hit30: t.hit30,
      dayClosePrice: t.dayClosePrice,
      dayCloseTimeIst: t.dayCloseTimeIst,
      dayCloseGainPct: t.dayCloseGainPct,
      dataSource: t.dataSource,
      status: isEval ? 'EVALUATED' : 'NO_OPTION_DATA',
      isActiveEodSide: true,
    });
  }

  const count = db.upsertDailyOptionSignals(inputs);
  db.dedupeCanonicalSignals(cycle.seriesId);
  return count;
}

function toMs(ts: number): number {
  return ts > 1e12 ? ts : ts * 1000;
}

function resample15mTo1hIstMs(bars15m: ChartOhlcvBar[]): ChartOhlcvBar[] {
  if (bars15m.length === 0) return [];
  const out: ChartOhlcvBar[] = [];
  let curKey = '';
  for (const b of bars15m) {
    const tsMs = toMs(b.timestamp);
    const { dayKey, minuteOfDay } = getIstDayAndMinute(tsMs);
    const bucketIdx = Math.floor(Math.max(0, minuteOfDay - 555) / 60);
    const key = `${dayKey}|${bucketIdx}`;
    if (key !== curKey || out.length === 0) {
      curKey = key;
      out.push({ ...b, timestamp: tsMs });
    } else {
      const last = out[out.length - 1];
      last.high = Math.max(last.high, b.high);
      last.low = Math.min(last.low, b.low);
      last.close = b.close;
      last.volume = (last.volume ?? 0) + (b.volume ?? 0);
    }
  }
  return out;
}

function aggregate15mToDailyMs(bars15m: ChartOhlcvBar[]): ChartOhlcvBar[] {
  const byDay = new Map<string, ChartOhlcvBar>();
  for (const b of bars15m) {
    const tsMs = toMs(b.timestamp);
    const { dayKey } = getIstDayAndMinute(tsMs);
    const existing = byDay.get(dayKey);
    if (!existing) {
      byDay.set(dayKey, { ...b, timestamp: tsMs });
    } else {
      existing.high = Math.max(existing.high, b.high);
      existing.low = Math.min(existing.low, b.low);
      existing.close = b.close;
      existing.volume = (existing.volume ?? 0) + (b.volume ?? 0);
    }
  }
  return Array.from(byDay.values()).sort((a, b) => a.timestamp - b.timestamp);
}

function latestTrendVal(
  series: Array<{ val: AltronTrendVal }>,
  usePrevConfirmed: boolean
): AltronTrendVal | null {
  if (series.length === 0) return null;
  if (usePrevConfirmed && series.length >= 2) return series[series.length - 2].val;
  return series[series.length - 1].val;
}

export function buildBackfillMtfBundle(
  symbol: string,
  slice15m: ChartOhlcvBar[],
  stFactor: number,
  stLen: number
): AltronMtfBundle {
  const bars15m = slice15m.map((b) => (b.timestamp > 1e12 ? b : { ...b, timestamp: b.timestamp * 1000 }));
  const bars1h = resample15mTo1hIstMs(bars15m);
  const bars4h = resampleBarsTo4hIst(bars1h);
  const bars1d = aggregate15mToDailyMs(bars15m);
  const tf15m = computeAltronTrendSeries(bars15m, stFactor, stLen);
  const tf1h = computeAltronTrendSeries(bars1h, stFactor, stLen);
  const tf4h = computeAltronTrendSeries(bars4h, stFactor, stLen);
  const tf1d = computeAltronTrendSeries(bars1d, stFactor, stLen);
  const advMacd1h = computeAltronMacdSeries(bars1h);

  return {
    symbol: symbol.toUpperCase(),
    asOfIso: new Date().toISOString(),
    tf15m,
    tf1h,
    tf4h,
    tf1d,
    advMacd1h,
    dailyBars: bars1d,
    trendTable: {
      t3m: null,
      t5m: null,
      t15m: latestTrendVal(tf15m, false),
      t1h: latestTrendVal(tf1h, true),
      t4h: latestTrendVal(tf4h, true),
      t1d: latestTrendVal(tf1d, true),
      t1w: null,
    },
  };
}

/**
 * Starts a resumable background backfill of all F&O stocks across every trading day
 * since the first trading day of the active expiry series (e.g. 2026-11-25 -> today).
 * Uses ONLY authentic broker intraday equity & option candles (zero BSM fabrication).
 */
export async function startExpiryHistoricalBackfill(params: {
  dataset: MarketDataset;
  brokerMeta: FnoBrokerMeta;
  forceRefresh?: boolean;
  maxTickers?: number;
}): Promise<BackfillStatusSnapshot> {
  if (backfillStatus.running) {
    return getBackfillStatusSnapshot();
  }
  const hasBroker = Boolean(
    params.brokerMeta.accessToken || params.brokerMeta.dataAccessToken
  );
  if (!hasBroker) {
    backfillStatus.lastError = 'Connected Upstox/Fyers/Dhan broker credentials required for historical option backfill.';
    return getBackfillStatusSnapshot();
  }

  const cycle: ActiveExpiryCycle = await resolveActiveStockExpiryCycle();
  const db = getAltronOptionStatsDb();
  db.upsertExpirySeries({
    seriesId: cycle.seriesId,
    expiryDateIst: cycle.expiryDateIst,
    prevExpiryDateIst: cycle.prevExpiryDateIst,
    firstTradingDayIst: cycle.firstTradingDayIst,
  });

  const fnoStocks = params.dataset.stocks
    .filter((s) => isAnyFnoEligibleSymbol(s.ticker))
    .slice(0, params.maxTickers && params.maxTickers > 0 ? params.maxTickers : 250);

  const existingDates = db.getSeriesSignalDates(cycle.seriesId);
  const missingDays = cycle.tradingDays.filter((d) => !existingDates.has(d));
  const needsEquityDiscovery = Boolean(params.forceRefresh) || missingDays.length > 0;
  const runMode: 'FAST_RESUME' | 'FULL_RESCAN' = needsEquityDiscovery ? 'FULL_RESCAN' : 'FAST_RESUME';

  const daySet = new Set(params.forceRefresh ? cycle.tradingDays : missingDays);
  for (const d of cycle.tradingDays) {
    db.upsertBackfillJob({
      seriesId: cycle.seriesId,
      tradeDateIst: d,
      status: 'RUNNING',
      tickersTotal: fnoStocks.length,
      tickersDone: 0,
      signalsFound: 0,
      errorText: null,
    });
  }

  backfillStatus.running = true;
  backfillStatus.mode = runMode;
  backfillStatus.phase = 'PROBE';
  backfillStatus.seriesId = cycle.seriesId;
  backfillStatus.firstTradingDayIst = cycle.firstTradingDayIst;
  backfillStatus.expiryDateIst = cycle.expiryDateIst;
  backfillStatus.tickersTotal = needsEquityDiscovery ? fnoStocks.length : 0;
  backfillStatus.tickersDone = 0;
  backfillStatus.contractsTotal = 0;
  backfillStatus.contractsDone = 0;
  backfillStatus.cacheHits = 0;
  backfillStatus.signalsEvaluated = 0;
  backfillStatus.signalsNoOptionData = 0;
  backfillStatus.currentTicker = null;
  backfillStatus.startedAtIso = new Date().toISOString();
  backfillStatus.finishedAtIso = null;
  backfillStatus.lastError = null;
  backfillStatus.httpErrorsByStatus = {};

  const recordDiag = (code: string) => {
    backfillStatus.httpErrorsByStatus[code] = (backfillStatus.httpErrorsByStatus[code] ?? 0) + 1;
  };

  // Pre-flight auth check when using Upstox so an expired token fails fast in <2s
  const upstoxToken =
    params.brokerMeta.brokerId === 'UPSTOX'
      ? params.brokerMeta.accessToken
      : params.brokerMeta.dataBrokerId === 'UPSTOX'
      ? params.brokerMeta.dataAccessToken
      : undefined;

  if (upstoxToken) {
    const probeFrom = cycle.tradingDays[Math.max(0, cycle.tradingDays.length - 3)] ?? cycle.endDateIst;
    const probe = await probeUpstoxCandleAuth(upstoxToken, probeFrom, cycle.endDateIst);
    if (!probe.ok && probe.diagnostic?.isAuthError) {
      const msg = `Broker access token rejected (${probe.diagnostic.error || `HTTP ${probe.diagnostic.httpStatus}`}). Reconnect Upstox in Live Feed.`;
      recordDiag(String(probe.diagnostic.httpStatus ?? 401));
      backfillStatus.lastError = msg;
      backfillStatus.running = false;
      backfillStatus.phase = 'DONE';
      backfillStatus.finishedAtIso = new Date().toISOString();
      for (const d of cycle.tradingDays) {
        db.upsertBackfillJob({
          seriesId: cycle.seriesId,
          tradeDateIst: d,
          status: 'FAILED',
          tickersTotal: fnoStocks.length,
          tickersDone: 0,
          signalsFound: 0,
          errorText: msg,
        });
      }
      return getBackfillStatusSnapshot();
    }
    if (!probe.ok && probe.diagnostic?.httpStatus) {
      recordDiag(String(probe.diagnostic.httpStatus));
      backfillStatus.lastError = probe.diagnostic.error || `Upstox probe HTTP ${probe.diagnostic.httpStatus}`;
    }
  }

  const resolvedParams = normalizeAltronParams({});
  const evaluatedPerDate = new Map<string, number>();
  const noDataPerDate = new Map<string, number>();

  // Run detached so POST returns immediately with status
  void (async () => {
    let abortedAuth = false;
    let abortedRateLimit = false;
    let consecutive429s = 0;
    const MAX_CONSECUTIVE_429 = 5;
    try {
      const todayIst = getIstClockNow().dateKey;

      // ── PHASE A: Equity Signal Discovery (SKIPPED on Fast Resume -> 0 equity HTTP calls!) ──
      if (needsEquityDiscovery && daySet.size > 0) {
        backfillStatus.phase = 'EQUITY_DISCOVERY';

        // Fetch shared NIFTY 50 & unique Sector Index bars ONCE so CTX/RS/Sector stars match live Intraday Scan!
        const [nifty15Ds, nifty1dDs] = await Promise.all([
          getChartOhlcvDataset({
            symbol: 'NIFTY 50',
            interval: '15m',
            range: '59d',
            includeNifty: false,
            brokerMeta: params.brokerMeta,
          }).catch(() => null),
          getChartOhlcvDataset({
            symbol: 'NIFTY 50',
            interval: '1d',
            range: '1y',
            includeNifty: false,
            brokerMeta: params.brokerMeta,
          }).catch(() => null),
        ]);
        const sharedNifty15 = (nifty15Ds?.bars ?? []).map((b) =>
          b.timestamp > 1e12 ? b : { ...b, timestamp: b.timestamp * 1000 }
        );
        const sharedNifty1d = (nifty1dDs?.bars ?? []).map((b) =>
          b.timestamp > 1e12 ? b : { ...b, timestamp: b.timestamp * 1000 }
        );
        const sectorBarsCache = new Map<string, ChartOhlcvBar[]>();
        const uniqueSectorSyms = new Set<string>();
        for (const s of fnoStocks) {
          const spec = resolveSectorIndexForStock(s.sector ?? undefined, s.ticker);
          if (spec?.indexSymbol && spec.indexSymbol !== 'NIFTY 50') {
            uniqueSectorSyms.add(spec.indexSymbol);
          }
        }
        for (const secSym of uniqueSectorSyms) {
          if (upstoxToken && getUpstoxRateBudgetSnapshot().remaining30m <= 20) break;
          const ds = await getChartOhlcvDataset({
            symbol: secSym,
            interval: '15m',
            range: '59d',
            includeNifty: false,
            brokerMeta: params.brokerMeta,
          }).catch(() => null);
          if (ds?.bars?.length) {
            sectorBarsCache.set(
              secSym,
              ds.bars.map((b) => (b.timestamp > 1e12 ? b : { ...b, timestamp: b.timestamp * 1000 }))
            );
          }
        }

        const EQ_CONCURRENCY = 2;
        for (let start = 0; start < fnoStocks.length; start += EQ_CONCURRENCY) {
          if (abortedAuth || abortedRateLimit) break;
          if (upstoxToken && getUpstoxRateBudgetSnapshot().remaining30m <= 5) {
            abortedRateLimit = true;
            backfillStatus.lastError =
              'Paused: Upstox 30-min rate budget reached before HTTP 429. Resume in a few minutes.';
            break;
          }
          if (start > 0) await new Promise((r) => setTimeout(r, 120));
          const chunk = fnoStocks.slice(start, start + EQ_CONCURRENCY);
          await Promise.all(
            chunk.map(async (stock) => {
              const ticker = stock.ticker.trim().toUpperCase();
              backfillStatus.currentTicker = ticker;
              try {
                const eqDs = await getChartOhlcvDataset({
                  symbol: ticker,
                  interval: '15m',
                  range: '59d',
                  includeNifty: false,
                  brokerMeta: params.brokerMeta,
                });
                const rawBars = Array.isArray(eqDs?.bars) ? eqDs.bars : [];
                if (rawBars.length < 30) return;

                // Normalize to ms ONCE per stock and precompute full MTF series ONCE (not 18x!)
                const bars15m = rawBars.map((b) =>
                  b.timestamp > 1e12 ? b : { ...b, timestamp: b.timestamp * 1000 }
                );
                const fullBundle = buildBackfillMtfBundle(
                  ticker,
                  bars15m,
                  resolvedParams.stFactor,
                  resolvedParams.stLen
                );

                // Group bar end-indices by IST trading day
                const lastIdxByDay = new Map<string, number>();
                for (let i = 0; i < bars15m.length; i++) {
                  const { dayKey } = getIstDayAndMinute(bars15m[i].timestamp);
                  if (daySet.has(dayKey)) lastIdxByDay.set(dayKey, i);
                }

                const batchToSave: DailyOptionSignalInput[] = [];
                for (const [dayKey, endIdx] of Array.from(lastIdxByDay.entries()).sort((a, b) =>
                  a[0].localeCompare(b[0])
                )) {
                  const slice = bars15m.slice(0, endIdx + 1);
                  if (slice.length < 20) continue;
                  const cutoffTs = slice[slice.length - 1].timestamp;
                  const sectorSpec = resolveSectorIndexForStock(stock.sector ?? undefined, ticker);
                  const secBars =
                    sectorSpec?.indexSymbol && sectorSpec.indexSymbol !== 'NIFTY 50'
                      ? sectorBarsCache.get(sectorSpec.indexSymbol) ?? []
                      : [];
                  const slicedBundle: AltronMtfBundle = {
                    ...fullBundle,
                    tf15m: fullBundle.tf15m.filter((p) => p.timestamp <= cutoffTs),
                    tf1h: fullBundle.tf1h.filter((p) => p.timestamp <= cutoffTs),
                    tf4h: fullBundle.tf4h.filter((p) => p.timestamp <= cutoffTs),
                    tf1d: fullBundle.tf1d.filter((p) => p.timestamp <= cutoffTs),
                    advMacd1h: fullBundle.advMacd1h.filter((p) => p.timestamp <= cutoffTs),
                    dailyBars: (fullBundle.dailyBars ?? []).filter((b) => b.timestamp <= cutoffTs),
                    indexBars15m: sharedNifty15.filter((b) => b.timestamp <= cutoffTs),
                    indexBars1d: sharedNifty1d.filter((b) => b.timestamp <= cutoffTs),
                    sectorBars15m: secBars.filter((b) => b.timestamp <= cutoffTs),
                    sectorSymbol: sectorSpec?.indexSymbol ?? null,
                    sectorName: sectorSpec?.displaySector ?? null,
                  };
                  const overlay = computeAltronOverlay(slice, slicedBundle, resolvedParams, {
                    symbol: ticker,
                  });
                  const hud = overlay.hud;
                  if (!hud || !Array.isArray(hud.secondCloseLog) || hud.secondCloseLog.length === 0) {
                    continue;
                  }

                  for (const dirNum of [1, -1] as const) {
                    const ev = [...hud.secondCloseLog]
                      .reverse()
                      .find((e) => e.dayKey === dayKey && e.direction === dirNum);
                    if (!ev) continue;
                    const orbSide: 'LONG' | 'SHORT' = dirNum === 1 ? 'LONG' : 'SHORT';
                    if (
                      !params.forceRefresh &&
                      db.hasEvaluatedSignal(dayKey, ticker, orbSide, ev.timeIst)
                    ) {
                      continue;
                    }
                    const spotBar = slice[ev.barIndex];
                    const secondCloseSpot = spotBar?.close ?? 0;
                    if (!Number.isFinite(secondCloseSpot) || secondCloseSpot <= 0) continue;
                    const optionType: 'CE' | 'PE' = orbSide === 'SHORT' ? 'PE' : 'CE';
                    const exact = await resolveNearestAtmUpstoxFoContract({
                      underlying: ticker,
                      instrument: optionType,
                      spotPrice: secondCloseSpot,
                      expiryDate: cycle.expiryDateIst,
                    }).catch(() => null);
                    if (!exact || !exact.strike) continue;

                    const activeSide: 'LONG' | 'SHORT' = hud.side === -1 ? 'SHORT' : 'LONG';
                    const isActive = orbSide === activeSide;
                    batchToSave.push({
                      seriesId: cycle.seriesId,
                      tradeDateIst: dayKey,
                      ticker,
                      sector: stock.sector ?? null,
                      orbSide,
                      // Match live Intraday Scan (hud.stars) for the active EOD direction
                      orbStars: isActive ? hud.stars : ev.stars,
                      orbSignalState: ev.fired ? 'ENTRY' : '2ND_CLOSE',
                      orH: hud.orH,
                      orL: hud.orL,
                      secondCloseTimeIst: ev.timeIst,
                      secondCloseTsMs: ev.timestamp > 1e12 ? ev.timestamp : ev.timestamp * 1000,
                      secondCloseSpot,
                      optionType,
                      strike: exact.strike,
                      expiryDateIst: exact.expiryDate,
                      tradingSymbol: exact.tradingSymbol,
                      lotSize: exact.lotSize,
                      hit10: false,
                      hit20: false,
                      hit30: false,
                      dataSource: null,
                      status: 'NO_OPTION_DATA',
                      isActiveEodSide: isActive,
                    });
                  }
                }
                if (batchToSave.length > 0) {
                  db.upsertDailyOptionSignals(batchToSave);
                }
              } catch (err) {
                backfillStatus.lastError =
                  err instanceof Error ? err.message : `Backfill equity error on ${ticker}`;
              } finally {
                backfillStatus.tickersDone++;
              }
            })
          );
        }
      }

      // ── PHASE B: Unique Missing Contract Evaluation (highest day-reuse first, persistent cache, tight minDate..maxDate) ──
      db.dedupeCanonicalSignals(cycle.seriesId);
      backfillStatus.phase = 'OPTION_RESUME';
      const groups = db.getMissingSignalContracts(cycle.seriesId);
      backfillStatus.contractsTotal = groups.length;
      backfillStatus.contractsDone = 0;

      const OPT_CONCURRENCY = 1;
      for (let start = 0; start < groups.length; start += OPT_CONCURRENCY) {
        if (abortedAuth || abortedRateLimit) break;
        if (upstoxToken) {
          const snap = getUpstoxRateBudgetSnapshot();
          if (snap.isCooldownActive || snap.remaining30m <= 10) {
            abortedRateLimit = true;
            backfillStatus.lastError = snap.isCooldownActive
              ? `Paused: Upstox HTTP 429 cooldown active (${snap.cooldownRemainingSec}s left). Processed ${backfillStatus.contractsDone}/${groups.length} contracts.`
              : `Paused: Upstox 30-min rate budget reached (${backfillStatus.contractsDone}/${groups.length} contracts processed). Resume after cooldown.`;
            break;
          }
        }
        if (start > 0) await new Promise((r) => setTimeout(r, 350));
        const chunk = groups.slice(start, start + OPT_CONCURRENCY);

        await Promise.all(
          chunk.map(async (grp) => {
            backfillStatus.currentTicker = `${grp.ticker} ${grp.strike} ${grp.optionType} (${grp.daysCount}d)`;
            try {
              const optSym = makeOptionContractSymbol(
                grp.ticker,
                grp.expiryDateIst,
                grp.strike,
                grp.optionType
              );
              const cached = !params.forceRefresh
                ? db.getCachedOptionContractBars(grp.contractKey)
                : null;
              const cachedInterval =
                cached && cached.bars.length > 0
                  ? inferOptionBarsInterval(cached.bars)
                  : null;
              const cacheCoversRange =
                cached !== null &&
                cached.status === 'OK' &&
                cached.bars.length > 0 &&
                (cachedInterval === null || cachedInterval === '15m') &&
                cached.fromDateIst <= grp.minDateIst &&
                cached.toDateIst >= grp.maxDateIst;

              let optBars: ChartOhlcvBar[] = [];
              let dataSource: string | null = null;
              let gotTransientError = false;

              if (cacheCoversRange && cached) {
                backfillStatus.cacheHits++;
                optBars = cached.bars;
                dataSource = cached.dataSource;
              } else {
                const fetched = await fetchFnoDerivativeSeries({
                  symbol: optSym,
                  interval: '15m',
                  range: '59d',
                  fromDate: grp.minDateIst,
                  toDate: grp.maxDateIst,
                  skipIntraday: true,
                  brokerMeta: params.brokerMeta,
                });

                if (fetched && Array.isArray(fetched.bars) && fetched.bars.length > 0) {
                  consecutive429s = 0;
                  optBars = fetched.bars;
                  dataSource = fetched.dataSource ?? 'BROKER_LIVE';
                  // Persist settled bars on disk so future runs hit 0 HTTP calls!
                  db.upsertCachedOptionContractBars({
                    contractKey: grp.contractKey,
                    fromDateIst: grp.minDateIst,
                    toDateIst: grp.maxDateIst,
                    dataSource,
                    bars: optBars.map((b) => ({
                      timestamp: b.timestamp,
                      open: b.open,
                      high: b.high,
                      low: b.low,
                      close: b.close,
                      volume: b.volume,
                      ...(b.oi !== undefined ? { oi: b.oi } : {}),
                    })),
                    status: 'OK',
                  });
                } else {
                  const diag = fetched?.diagnostic;
                  if (diag?.httpStatus) {
                    recordDiag(String(diag.httpStatus));
                    gotTransientError = diag.httpStatus === 429 || diag.httpStatus >= 500 || diag.isAuthError === true;
                  } else if (diag?.isEmpty === true && !diag.error && !diag.isAuthError && !diag.isRateLimit) {
                    recordDiag('EMPTY');
                    // Cache ONLY strictly verified empty 200 OK broker responses!
                    db.upsertCachedOptionContractBars({
                      contractKey: grp.contractKey,
                      fromDateIst: grp.minDateIst,
                      toDateIst: grp.maxDateIst,
                      dataSource: null,
                      bars: [],
                      status: 'EMPTY',
                    });
                  } else {
                    recordDiag('ERR');
                    gotTransientError = true;
                  }
                  if (diag?.httpStatus === 429 || diag?.isRateLimit) {
                    consecutive429s++;
                    if (consecutive429s >= MAX_CONSECUTIVE_429) {
                      abortedRateLimit = true;
                      backfillStatus.lastError = `Paused: Broker 30-min rate limit (HTTP 429) reached after saving progress. Re-click Resume in ~30 min.`;
                    }
                  } else {
                    consecutive429s = 0;
                  }
                  if (diag?.error && !backfillStatus.lastError) {
                    backfillStatus.lastError = diag.error;
                  }
                  if (diag?.isAuthError) {
                    abortedAuth = true;
                    backfillStatus.lastError = `Broker token rejected (${diag.error || 'HTTP 401'}). Reconnect broker in Live Feed.`;
                  }
                }
              }

              const batchToSave: DailyOptionSignalInput[] = [];
              for (const sig of grp.signals) {
                if (optBars.length === 0) {
                  if (!gotTransientError) {
                    backfillStatus.signalsNoOptionData++;
                    noDataPerDate.set(sig.tradeDateIst, (noDataPerDate.get(sig.tradeDateIst) ?? 0) + 1);
                  }
                  continue;
                }
                const evalRes = evaluateSecondCloseOptionLifecycle({
                  ticker: sig.ticker,
                  optionType: sig.optionType,
                  strike: sig.strike,
                  expiry: sig.expiryDateIst,
                  tradingSymbol: sig.tradingSymbol ?? undefined,
                  secondCloseSpotPrice: sig.secondCloseSpot,
                  secondCloseDateIst: sig.tradeDateIst,
                  secondCloseTimeIst: sig.secondCloseTimeIst,
                  bars: optBars,
                  todayIst,
                  isMarketLiveNow: false,
                  dataSource: dataSource ?? 'BROKER_LIVE',
                });
                if (!evalRes || evalRes.entryOptionPrice === null) {
                  backfillStatus.signalsNoOptionData++;
                  noDataPerDate.set(sig.tradeDateIst, (noDataPerDate.get(sig.tradeDateIst) ?? 0) + 1);
                  continue;
                }
                batchToSave.push({
                  ...sig,
                  secondCloseTimeIst: evalRes.secondCloseTimeIst,
                  entryOptionPrice: evalRes.entryOptionPrice,
                  maxSameDayHighAfter: evalRes.maxSameDayHighAfter,
                  maxSameDayGainPct: evalRes.maxSameDayGainPct,
                  hit10: evalRes.hit10,
                  hit20: evalRes.hit20,
                  hit30: evalRes.hit30,
                  dayClosePrice: evalRes.dayClosePrice,
                  dayCloseTimeIst: evalRes.dayCloseTimeIst,
                  dayCloseGainPct: evalRes.dayCloseGainPct,
                  dataSource: evalRes.dataSource,
                  status: 'EVALUATED',
                });
                backfillStatus.signalsEvaluated++;
                evaluatedPerDate.set(sig.tradeDateIst, (evaluatedPerDate.get(sig.tradeDateIst) ?? 0) + 1);
              }
              if (batchToSave.length > 0) {
                db.upsertDailyOptionSignals(batchToSave);
              }
            } catch (err) {
              backfillStatus.lastError =
                err instanceof Error ? err.message : `Contract eval error on ${grp.contractKey}`;
            } finally {
              backfillStatus.contractsDone++;
            }
          })
        );
      }

      const httpErrCount = Object.entries(backfillStatus.httpErrorsByStatus)
        .filter(([k]) => k !== 'EMPTY')
        .reduce((s, [, v]) => s + v, 0);
      const errSummary =
        Object.keys(backfillStatus.httpErrorsByStatus).length > 0
          ? Object.entries(backfillStatus.httpErrorsByStatus)
              .map(([k, v]) => `${k}:${v}`)
              .join(', ')
          : null;

      for (const d of cycle.tradingDays) {
        const evalCnt = evaluatedPerDate.get(d) ?? 0;
        const noDataCnt = noDataPerDate.get(d) ?? 0;
        const failedDay =
          abortedAuth || abortedRateLimit || (evalCnt === 0 && noDataCnt > 0 && httpErrCount > 0);
        db.upsertBackfillJob({
          seriesId: cycle.seriesId,
          tradeDateIst: d,
          status: failedDay ? 'FAILED' : 'DONE',
          tickersTotal: groups.length,
          tickersDone: backfillStatus.contractsDone,
          signalsFound: evalCnt,
          errorText: failedDay
            ? backfillStatus.lastError || (errSummary ? `Broker errors (${errSummary})` : 'No option bars returned')
            : null,
        });
      }
      console.log(
        `[AltronHistory] ${runMode} ${cycle.seriesId} ${abortedRateLimit ? 'PAUSED (429/budget)' : abortedAuth ? 'ABORTED (401)' : 'DONE'}: contracts=${backfillStatus.contractsDone}/${groups.length}, cacheHits=${backfillStatus.cacheHits}, evaluated=${backfillStatus.signalsEvaluated}, noOptionData=${backfillStatus.signalsNoOptionData}, errors=${errSummary ?? 'none'}`
      );
    } catch (err) {
      backfillStatus.lastError =
        err instanceof Error ? err.message : 'Historical backfill failed.';
    } finally {
      backfillStatus.running = false;
      backfillStatus.phase = 'DONE';
      backfillStatus.currentTicker = null;
      backfillStatus.finishedAtIso = new Date().toISOString();
    }
  })();

  return getBackfillStatusSnapshot();
}
