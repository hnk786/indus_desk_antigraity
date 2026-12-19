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
  type DailyOptionSignalInput,
} from '../db/altronOptionStatsDb.ts';
import {
  evaluateSecondCloseOptionLifecycle,
  type OrbOptionTelemetryResult,
} from './altronOptionTelemetryService.ts';
import { getChartOhlcvDataset } from './chartDataService.ts';
import {
  resolveActiveStockExpiryCycle,
  type ActiveExpiryCycle,
} from './expiryCycleResolver.ts';
import {
  fetchFnoDerivativeSeries,
  isAnyFnoEligibleSymbol,
  probeUpstoxCandleAuth,
  resolveNearestAtmUpstoxFoContract,
  type FnoBrokerMeta,
} from './fnoInstrumentResolver.ts';
import { getIstClockNow } from './nseMarketClock.ts';

export interface BackfillStatusSnapshot {
  running: boolean;
  seriesId: string | null;
  firstTradingDayIst: string | null;
  expiryDateIst: string | null;
  tickersTotal: number;
  tickersDone: number;
  signalsEvaluated: number;
  signalsNoOptionData: number;
  currentTicker: string | null;
  startedAtIso: string | null;
  finishedAtIso: string | null;
  lastError: string | null;
  httpErrorsByStatus: Record<string, number>;
}

const backfillStatus: BackfillStatusSnapshot = {
  running: false,
  seriesId: null,
  firstTradingDayIst: null,
  expiryDateIst: null,
  tickersTotal: 0,
  tickersDone: 0,
  signalsEvaluated: 0,
  signalsNoOptionData: 0,
  currentTicker: null,
  startedAtIso: null,
  finishedAtIso: null,
  lastError: null,
  httpErrorsByStatus: {},
};

export function getBackfillStatusSnapshot(): BackfillStatusSnapshot {
  return {
    ...backfillStatus,
    httpErrorsByStatus: { ...backfillStatus.httpErrorsByStatus },
  };
}

/**
 * Passively logs any authentic live telemetry rows returned by `/api/altron/orb-option-telemetry`
 * into the SQLite database so daily stats accumulate automatically during live usage.
 */
export async function recordLiveTelemetryToDb(params: {
  telemetry: Record<string, OrbOptionTelemetryResult>;
  dataset: MarketDataset;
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

  const inputs: DailyOptionSignalInput[] = [];
  for (const t of entries) {
    if (!t.secondCloseDateIst || !t.secondCloseTimeIst) continue;
    const isEval = t.entryOptionPrice !== null && t.entryOptionPrice > 0;
    inputs.push({
      seriesId: cycle.seriesId,
      tradeDateIst: t.secondCloseDateIst,
      ticker: t.ticker.toUpperCase(),
      sector: sectorByTicker.get(t.ticker.toUpperCase()) ?? null,
      orbSide: t.optionType === 'PE' ? 'SHORT' : 'LONG',
      orbStars: 0, // updated when full scan/backfill provides star count
      orbSignalState: '2ND_CLOSE',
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
    });
  }

  return db.upsertDailyOptionSignals(inputs);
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

  const daySet = new Set(cycle.tradingDays);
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
  backfillStatus.seriesId = cycle.seriesId;
  backfillStatus.firstTradingDayIst = cycle.firstTradingDayIst;
  backfillStatus.expiryDateIst = cycle.expiryDateIst;
  backfillStatus.tickersTotal = fnoStocks.length;
  backfillStatus.tickersDone = 0;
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
      const CONCURRENCY = 2;
      const optionBarsCache = new Map<
        string,
        { bars: ChartOhlcvBar[]; dataSource: string } | null
      >();

      for (let start = 0; start < fnoStocks.length; start += CONCURRENCY) {
        if (abortedAuth || abortedRateLimit) break;
        if (start > 0) {
          await new Promise((r) => setTimeout(r, 120));
        }
        const chunk = fnoStocks.slice(start, start + CONCURRENCY);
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
              const bars15m = Array.isArray(eqDs?.bars) ? eqDs.bars : [];
              if (bars15m.length < 30) return;

              // Group bar end-indices by IST trading day
              const lastIdxByDay = new Map<string, number>();
              for (let i = 0; i < bars15m.length; i++) {
                const tsMs = toMs(bars15m[i].timestamp);
                const { dayKey } = getIstDayAndMinute(tsMs);
                if (daySet.has(dayKey)) {
                  lastIdxByDay.set(dayKey, i);
                }
              }

              const batchToSave: DailyOptionSignalInput[] = [];

              for (const [dayKey, endIdx] of Array.from(lastIdxByDay.entries()).sort((a, b) =>
                a[0].localeCompare(b[0])
              )) {
                const slice = bars15m.slice(0, endIdx + 1);
                if (slice.length < 20) continue;
                const bundle = buildBackfillMtfBundle(
                  ticker,
                  slice,
                  resolvedParams.stFactor,
                  resolvedParams.stLen
                );
                const overlay = computeAltronOverlay(slice, bundle, resolvedParams, {
                  symbol: ticker,
                });
                const hud = overlay.hud;
                if (!hud || !Array.isArray(hud.secondCloseLog) || hud.secondCloseLog.length === 0) {
                  continue;
                }

                // Evaluate the latest confirmed 2nd-close event per direction on that day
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

                  const optSym = makeOptionContractSymbol(
                    ticker,
                    exact.expiryDate,
                    exact.strike,
                    optionType
                  );
                  let optSeries = optionBarsCache.has(optSym)
                    ? optionBarsCache.get(optSym) ?? null
                    : undefined;
                  if (optSeries === undefined) {
                    const fetched = await fetchFnoDerivativeSeries({
                      symbol: optSym,
                      interval: '15m',
                      range: '59d',
                      fromDate: cycle.firstTradingDayIst,
                      toDate: cycle.endDateIst,
                      skipIntraday: true,
                      brokerMeta: params.brokerMeta,
                    });
                    if (fetched && Array.isArray(fetched.bars) && fetched.bars.length > 0) {
                      consecutive429s = 0;
                      optSeries = {
                        bars: fetched.bars,
                        dataSource: fetched.dataSource ?? 'BROKER_LIVE',
                      };
                      optionBarsCache.set(optSym, optSeries);
                    } else {
                      optSeries = null;
                      optionBarsCache.set(optSym, null);
                      const diag = fetched?.diagnostic;
                      if (diag?.httpStatus) {
                        recordDiag(String(diag.httpStatus));
                      } else {
                        recordDiag('EMPTY');
                      }
                      if (diag?.httpStatus === 429 || diag?.isRateLimit) {
                        consecutive429s++;
                        if (consecutive429s >= MAX_CONSECUTIVE_429) {
                          abortedRateLimit = true;
                          backfillStatus.lastError = `Paused: Broker 30-min rate limit (HTTP 429) reached after saving progress. Re-click Backfill in ~30 min to resume.`;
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

                  if (!optSeries || optSeries.bars.length === 0) {
                    batchToSave.push({
                      seriesId: cycle.seriesId,
                      tradeDateIst: dayKey,
                      ticker,
                      sector: stock.sector ?? null,
                      orbSide,
                      orbStars: ev.stars,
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
                    });
                    backfillStatus.signalsNoOptionData++;
                    noDataPerDate.set(dayKey, (noDataPerDate.get(dayKey) ?? 0) + 1);
                    if (abortedAuth || abortedRateLimit) break;
                    continue;
                  }

                  const evalRes = evaluateSecondCloseOptionLifecycle({
                    ticker,
                    optionType,
                    strike: exact.strike,
                    expiry: exact.expiryDate,
                    tradingSymbol: exact.tradingSymbol,
                    secondCloseSpotPrice: secondCloseSpot,
                    secondCloseDateIst: dayKey,
                    secondCloseTimeIst: ev.timeIst,
                    bars: optSeries.bars,
                    todayIst,
                    isMarketLiveNow: false,
                    dataSource: optSeries.dataSource,
                  });

                  if (!evalRes || evalRes.entryOptionPrice === null) {
                    batchToSave.push({
                      seriesId: cycle.seriesId,
                      tradeDateIst: dayKey,
                      ticker,
                      sector: stock.sector ?? null,
                      orbSide,
                      orbStars: ev.stars,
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
                      dataSource: optSeries.dataSource,
                      status: 'NO_OPTION_DATA',
                    });
                    backfillStatus.signalsNoOptionData++;
                    continue;
                  }

                  batchToSave.push({
                    seriesId: cycle.seriesId,
                    tradeDateIst: dayKey,
                    ticker,
                    sector: stock.sector ?? null,
                    orbSide,
                    orbStars: ev.stars,
                    orbSignalState: ev.fired ? 'ENTRY' : '2ND_CLOSE',
                    orH: hud.orH,
                    orL: hud.orL,
                    secondCloseTimeIst: evalRes.secondCloseTimeIst,
                    secondCloseTsMs: ev.timestamp > 1e12 ? ev.timestamp : ev.timestamp * 1000,
                    secondCloseSpot,
                    optionType,
                    strike: exact.strike,
                    expiryDateIst: exact.expiryDate,
                    tradingSymbol: exact.tradingSymbol,
                    lotSize: exact.lotSize,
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
                  evaluatedPerDate.set(dayKey, (evaluatedPerDate.get(dayKey) ?? 0) + 1);
                }
                if (abortedAuth || abortedRateLimit) break;
              }

              if (batchToSave.length > 0) {
                db.upsertDailyOptionSignals(batchToSave);
              }
            } catch (err) {
              backfillStatus.lastError =
                err instanceof Error ? err.message : `Backfill error on ${ticker}`;
            } finally {
              backfillStatus.tickersDone++;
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
          tickersTotal: fnoStocks.length,
          tickersDone: backfillStatus.tickersDone,
          signalsFound: evalCnt,
          errorText: failedDay
            ? backfillStatus.lastError || (errSummary ? `Broker errors (${errSummary})` : 'No option bars returned')
            : null,
        });
      }
      console.log(
        `[AltronHistory] Backfill ${cycle.seriesId} ${abortedRateLimit ? 'PAUSED (429)' : abortedAuth ? 'ABORTED (401)' : 'complete'}: tickers=${backfillStatus.tickersDone}/${fnoStocks.length}, evaluated=${backfillStatus.signalsEvaluated}, noOptionData=${backfillStatus.signalsNoOptionData}, errors=${errSummary ?? 'none'}`
      );
    } catch (err) {
      backfillStatus.lastError =
        err instanceof Error ? err.message : 'Historical backfill failed.';
    } finally {
      backfillStatus.running = false;
      backfillStatus.currentTicker = null;
      backfillStatus.finishedAtIso = new Date().toISOString();
    }
  })();

  return getBackfillStatusSnapshot();
}
