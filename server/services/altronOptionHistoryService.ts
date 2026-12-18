import type { ChartOhlcvBar, MarketDataset } from '../../src/types/market.ts';
import { makeOptionContractSymbol } from '../../src/utils/liveTickBarUpdater.ts';
import {
  computeAltronOverlay,
  getIstDayAndMinute,
  normalizeAltronParams,
  type AltronMtfBundle,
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
};

export function getBackfillStatusSnapshot(): BackfillStatusSnapshot {
  return { ...backfillStatus };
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

function makeMinimalNeutralBundle(dailyBars: ChartOhlcvBar[]): AltronMtfBundle {
  return {
    t1d: 0,
    t4h: 0,
    t1h: 0,
    t15m: 0,
    t3m: 0,
    sec1d: 0,
    sec1h: 0,
    sec15m: 0,
    nifty1d: 0,
    nifty1h: 0,
    nifty15m: 0,
    rsDiff: null,
    dailyBars,
  } as unknown as AltronMtfBundle;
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

  const resolvedParams = normalizeAltronParams({});
  const signalsPerDate = new Map<string, number>();

  // Run detached so POST returns immediately with status
  void (async () => {
    try {
      const todayIst = getIstClockNow().dateKey;
      const CONCURRENCY = 3;
      const optionBarsCache = new Map<string, { bars: ChartOhlcvBar[]; dataSource: string }>();

      for (let start = 0; start < fnoStocks.length; start += CONCURRENCY) {
        const chunk = fnoStocks.slice(start, start + CONCURRENCY);
        await Promise.all(
          chunk.map(async (stock) => {
            const ticker = stock.ticker.trim().toUpperCase();
            backfillStatus.currentTicker = ticker;
            try {
              const eqDs = await getChartOhlcvDataset({
                symbol: ticker,
                interval: '15m',
                range: '1mo',
                includeNifty: false,
                brokerMeta: params.brokerMeta,
              });
              const bars15m = eqDs.bars ?? [];
              if (bars15m.length < 30) return;

              // Group bar end-indices by IST trading day
              const lastIdxByDay = new Map<string, number>();
              for (let i = 0; i < bars15m.length; i++) {
                const tsMs =
                  bars15m[i].timestamp > 1e12
                    ? bars15m[i].timestamp
                    : bars15m[i].timestamp * 1000;
                const { dayKey } = getIstDayAndMinute(tsMs);
                if (daySet.has(dayKey)) {
                  lastIdxByDay.set(dayKey, i);
                }
              }

              const bundle = makeMinimalNeutralBundle([]);
              const batchToSave: DailyOptionSignalInput[] = [];

              for (const [dayKey, endIdx] of Array.from(lastIdxByDay.entries()).sort((a, b) =>
                a[0].localeCompare(b[0])
              )) {
                const slice = bars15m.slice(0, endIdx + 1);
                if (slice.length < 20) continue;
                const overlay = computeAltronOverlay(slice, bundle, resolvedParams);
                const hud = overlay.hud;
                if (!hud || hud.secondCloseLog.length === 0) continue;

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
                  let optSeries = optionBarsCache.get(optSym);
                  if (!optSeries) {
                    const fetched = await fetchFnoDerivativeSeries({
                      symbol: optSym,
                      interval: '15m',
                      range: '1mo',
                      brokerMeta: params.brokerMeta,
                    });
                    if (fetched && fetched.bars.length > 0) {
                      optSeries = {
                        bars: fetched.bars,
                        dataSource: fetched.dataSource ?? 'BROKER_LIVE',
                      };
                      optionBarsCache.set(optSym, optSeries);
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
                  signalsPerDate.set(dayKey, (signalsPerDate.get(dayKey) ?? 0) + 1);
                }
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

      for (const d of cycle.tradingDays) {
        db.upsertBackfillJob({
          seriesId: cycle.seriesId,
          tradeDateIst: d,
          status: 'DONE',
          tickersTotal: fnoStocks.length,
          tickersDone: backfillStatus.tickersDone,
          signalsFound: signalsPerDate.get(d) ?? 0,
          errorText: null,
        });
      }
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
