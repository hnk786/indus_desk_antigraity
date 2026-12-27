import {
  computeHmOptionSummary,
  filterHmOptionSignals,
  listHmBackfillJobs,
  listHmExpirySeries,
  listHmOptionSignalsForSeries,
  upsertHmBackfillJob,
  upsertHmExpirySeries,
  upsertHmOptionSignals,
  type HmBackfillJobRow,
  type HmDailyOptionSignalRow,
  type HmDailyOptionSummaryRow,
  type HmExpirySeriesRecord,
  type HmOptionAttributionRow,
  type HmOptionSignalFilter,
  type HmOptionStatsSummary,
} from '../db/hilegaOptionStatsDb.ts';
import { getWarehouseSeries } from '../db/ohlcvWarehouseDb.ts';
import { evaluateHmIntel } from '../engines/hilegaIntelEngine.ts';
import type { HmTradingStyle } from '../engines/hilegaStarEngine.ts';
import { fetchOrbOptionTelemetryBatch } from './altronOptionTelemetryService.ts';
import { brokerTrafficController } from './brokerTrafficController.ts';
import { resolveActiveStockExpiryCycle } from './expiryCycleResolver.ts';
import { isAnyFnoEligibleSymbol, type FnoBrokerMeta } from './fnoInstrumentResolver.ts';
import type { HilegaMilegaScanRow } from './hilegaMilegaService.ts';
import { inferSideFromSignal, toIstDateAndTimeMs } from './hilegaReviewService.ts';

export interface HmOptionHistorySummaryResponse {
  ok: true;
  activeSeries: HmExpirySeriesRecord;
  allSeries: HmExpirySeriesRecord[];
  cumulative: HmOptionStatsSummary;
  dailySummaries: HmDailyOptionSummaryRow[];
  byStarTier: HmOptionAttributionRow[];
  bySignalFamily: HmOptionAttributionRow[];
  bySignal: HmOptionAttributionRow[];
  byStyle: HmOptionAttributionRow[];
  byIntelAlignment: HmOptionAttributionRow[];
  byRrgQuadrant: HmOptionAttributionRow[];
  byVgmGrade: HmOptionAttributionRow[];
  sectors: string[];
  signals: string[];
  jobs: HmBackfillJobRow[];
  recentSignals: HmDailyOptionSignalRow[];
}

export interface HmBackfillStatusSnapshot {
  running: boolean;
  mode: 'FAST_RESUME' | 'FULL_RESCAN';
  seriesId: string | null;
  datesTotal: number;
  datesDone: number;
  signalsEvaluated: number;
  signalsUpdated: number;
  warehouseHits: number;
  currentDateIst: string | null;
  startedAtIso: string | null;
  finishedAtIso: string | null;
  lastError: string | null;
  trafficStatus: ReturnType<typeof brokerTrafficController.getStatus>;
}

const backfillState: Omit<HmBackfillStatusSnapshot, 'trafficStatus'> = {
  running: false,
  mode: 'FAST_RESUME',
  seriesId: null,
  datesTotal: 0,
  datesDone: 0,
  signalsEvaluated: 0,
  signalsUpdated: 0,
  warehouseHits: 0,
  currentDateIst: null,
  startedAtIso: null,
  finishedAtIso: null,
  lastError: null,
};

export function getHmBackfillStatusSnapshot(): HmBackfillStatusSnapshot {
  return {
    ...backfillState,
    trafficStatus: brokerTrafficController.getStatus(),
  };
}

export async function recordHmOptionSignalsFromScan(params: {
  rows: HilegaMilegaScanRow[];
  style?: HmTradingStyle;
  minStars?: number;
  maxCandidates?: number;
  brokerMeta?: FnoBrokerMeta;
  customDbPath?: string;
}): Promise<{ recorded: number; seriesId: string; diagnostics: Record<string, unknown> | null }> {
  const cycle = await resolveActiveStockExpiryCycle();
  const minStars = params.minStars ?? 4;
  const style = params.style ?? 'SWING';
  const maxCandidates = Math.max(1, Math.min(120, params.maxCandidates ?? 40));

  const candidates = params.rows.filter((r) => {
    if (!r.signal || r.signal === 'NEUTRAL' || r.signal === 'SQUEEZE_SKIP') return false;
    if (
      r.signal === 'EXIT_LONG' ||
      r.signal === 'EXIT_SHORT' ||
      r.signal === 'EARLY_FULL_EXIT' ||
      r.signal === 'FULL_EXIT'
    ) {
      return false;
    }
    if (!isAnyFnoEligibleSymbol(r.ticker)) return false;
    const stars = r.sevenStar?.finalStars ?? Math.min(7, Math.max(0, Math.round(r.score / 14)));
    return stars >= minStars;
  });

  if (candidates.length === 0) {
    return { recorded: 0, seriesId: cycle.seriesId, diagnostics: null };
  }

  const batch = candidates.slice(0, maxCandidates);
  const telemetryItems = batch.map((r) => {
    const side = inferSideFromSignal(r.signal);
    const barTs =
      typeof r.lastBarTimestamp === 'number' && r.lastBarTimestamp > 0
        ? r.lastBarTimestamp > 1e12
          ? r.lastBarTimestamp
          : r.lastBarTimestamp * 1000
        : Date.now();
    const ist = toIstDateAndTimeMs(barTs);
    return {
      ticker: r.ticker.toUpperCase(),
      orbSide: side,
      secondCloseSpotPrice: Number.isFinite(r.entryPrice) && r.entryPrice > 0 ? r.entryPrice : r.cmp,
      secondCloseDateIst: ist.dateIst,
      secondCloseTimeIst: ist.timeIst,
    };
  });

  const { telemetry, diagnostics } = await fetchOrbOptionTelemetryBatch({
    items: telemetryItems,
    brokerMeta: params.brokerMeta,
  });

  const nowIso = new Date().toISOString();
  const dbRows: HmDailyOptionSignalRow[] = [];

  for (const r of batch) {
    const tickerUp = r.ticker.toUpperCase();
    const t = telemetry[tickerUp];
    if (!t) continue;
    const side = inferSideFromSignal(r.signal);
    const stars = r.sevenStar?.finalStars ?? Math.min(7, Math.max(0, Math.round(r.score / 14)));
    const rowAny = r as unknown as Record<string, unknown>;
    const sector = typeof rowAny.sector === 'string' && rowAny.sector.trim() ? rowAny.sector.trim() : null;
    const vgmScore = typeof rowAny.vgmScore === 'number' ? rowAny.vgmScore : null;
    const vgmGrade = typeof rowAny.vgmGrade === 'string' ? rowAny.vgmGrade : null;
    const rrgQuadrant = typeof rowAny.rrgQuadrant === 'string' ? rowAny.rrgQuadrant : null;
    const intel = evaluateHmIntel({
      side,
      vgmScore,
      vgmGrade,
      rrgQuadrant,
      sector,
    });

    dbRows.push({
      seriesId: cycle.seriesId,
      tradingDateIst: t.secondCloseDateIst,
      ticker: tickerUp,
      sector,
      style,
      signal: r.signal,
      side,
      optionType: t.optionType,
      stars,
      strike: t.strike,
      expiry: t.expiry,
      tradingSymbol: t.tradingSymbol ?? null,
      entryTimeIst: t.secondCloseTimeIst,
      entrySpotPrice: t.secondCloseSpotPrice,
      entryOptionPrice: t.entryOptionPrice,
      maxSameDayHighAfter: t.maxSameDayHighAfter,
      maxSameDayGainPct: t.maxSameDayGainPct,
      hit10: t.hit10,
      hit20: t.hit20,
      hit30: t.hit30,
      dayClosePrice: t.dayClosePrice,
      dayCloseGainPct: t.dayCloseGainPct,
      dataSource: t.dataSource,
      recordedAtIso: nowIso,
      vgmScoreAtEntry: intel.vgmScore,
      vgmGradeAtEntry: intel.vgmGrade,
      rrgQuadrantAtEntry: intel.rrgQuadrant,
      intelAlignmentAtEntry: intel.alignment,
      intelScoreAtEntry: intel.intelScore,
    });
  }

  upsertHmExpirySeries(
    {
      seriesId: cycle.seriesId,
      expiryDateIst: cycle.expiryDateIst,
      prevExpiryDateIst: cycle.prevExpiryDateIst,
      firstTradingDayIst: cycle.firstTradingDayIst,
      endDateIst: cycle.endDateIst,
      tradingDaysCount: cycle.tradingDays.length,
      updatedAtIso: nowIso,
    },
    params.customDbPath
  );

  const recorded = upsertHmOptionSignals(dbRows, params.customDbPath);
  return {
    recorded,
    seriesId: cycle.seriesId,
    diagnostics: diagnostics as unknown as Record<string, unknown>,
  };
}

export async function getHmOptionHistorySummary(params?: {
  seriesId?: string;
  filter?: HmOptionSignalFilter;
  thresholds?: [number, number, number];
  customDbPath?: string;
}): Promise<HmOptionHistorySummaryResponse> {
  const cycle = await resolveActiveStockExpiryCycle();
  const nowIso = new Date().toISOString();
  const existingSeries = listHmExpirySeries(params?.customDbPath);
  const activeSeries: HmExpirySeriesRecord = existingSeries.find(
    (s) => s.seriesId === (params?.seriesId || cycle.seriesId)
  ) ?? {
    seriesId: cycle.seriesId,
    expiryDateIst: cycle.expiryDateIst,
    prevExpiryDateIst: cycle.prevExpiryDateIst,
    firstTradingDayIst: cycle.firstTradingDayIst,
    endDateIst: cycle.endDateIst,
    tradingDaysCount: cycle.tradingDays.length,
    updatedAtIso: nowIso,
  };

  const allRows = listHmOptionSignalsForSeries(activeSeries.seriesId, params?.customDbPath);
  const filteredRows = filterHmOptionSignals(allRows, params?.filter);
  const summary = computeHmOptionSummary(filteredRows, params?.thresholds);
  const allSeries = existingSeries.length > 0 ? existingSeries : [activeSeries];
  const jobs = listHmBackfillJobs(activeSeries.seriesId, params?.customDbPath);

  return {
    ok: true,
    activeSeries,
    allSeries,
    cumulative: summary.cumulative,
    dailySummaries: summary.dailySummaries,
    byStarTier: summary.byStarTier,
    bySignalFamily: summary.bySignalFamily,
    bySignal: summary.bySignal,
    byStyle: summary.byStyle,
    byIntelAlignment: summary.byIntelAlignment,
    byRrgQuadrant: summary.byRrgQuadrant,
    byVgmGrade: summary.byVgmGrade,
    sectors: Array.from(
      new Set(allRows.map((r) => (r.sector && r.sector.trim() ? r.sector.trim() : '')).filter(Boolean))
    ).sort(),
    signals: Array.from(new Set(allRows.map((r) => r.signal))).sort(),
    jobs,
    recentSignals: filteredRows.slice(0, 200),
  };
}

export async function listHmOptionSignalsFiltered(params: {
  seriesId?: string;
  filter?: HmOptionSignalFilter;
  customDbPath?: string;
}): Promise<{
  ok: true;
  seriesId: string;
  rows: Array<HmDailyOptionSignalRow & { futures?: NearMonthFuturesSnapshot }>;
}> {
  const cycle = await resolveActiveStockExpiryCycle();
  const seriesId = params.seriesId || cycle.seriesId;
  const allRows = listHmOptionSignalsForSeries(seriesId, params.customDbPath);
  const rows = filterHmOptionSignals(allRows, params.filter);
  const futMap = enrichTradesWithNearFutures(
    rows.map((r, i) => {
      const hhmm = (r.entryTimeIst || '09:30').slice(0, 5);
      const tsMs = Date.parse(`${r.tradingDateIst}T${hhmm}:00+05:30`);
      const tf = r.style === 'INTRADAY' ? '15m' : r.style === 'POSITIONAL' ? '1d' : '1h';
      return {
        id: `${i}_${r.ticker}_${r.tradingDateIst}_${r.signal}`,
        ticker: r.ticker,
        timeframe: tf,
        side: r.side === 'SHORT' ? 'SHORT' : 'LONG',
        status: 'CLOSED',
        entryDateIst: r.tradingDateIst,
        entryTimestampMs: Number.isFinite(tsMs) ? tsMs : 0,
        isFnoEligible: true,
      };
    })
  );
  return {
    ok: true,
    seriesId,
    rows: rows.map((r, i) => {
      const f = futMap.get(`${i}_${r.ticker}_${r.tradingDateIst}_${r.signal}`);
      return f ? { ...r, futures: f } : r;
    }),
  };
}

export function serializeHmOptionSignalsToCsv(rows: HmDailyOptionSignalRow[]): string {
  const header = [
    'SeriesId',
    'TradingDateIST',
    'Ticker',
    'Sector',
    'Style',
    'Signal',
    'Side',
    'OptionType',
    'Stars',
    'Strike',
    'Expiry',
    'TradingSymbol',
    'EntryTimeIST',
    'EntrySpot',
    'EntryOptionPrice',
    'MaxSameDayHigh',
    'MaxSameDayGainPct',
    'Hit10',
    'Hit20',
    'Hit30',
    'DayClosePrice',
    'DayCloseGainPct',
    'VgmGrade',
    'VgmScore',
    'RrgQuadrant',
    'IntelAlignment',
    'IntelScore',
    'DataSource',
  ];
  const lines = [header.join(',')];
  for (const r of rows) {
    lines.push(
      [
        r.seriesId,
        r.tradingDateIst,
        r.ticker,
        `"${(r.sector || '').replace(/"/g, '""')}"`,
        r.style,
        r.signal,
        r.side,
        r.optionType,
        r.stars,
        r.strike,
        r.expiry,
        r.tradingSymbol ?? '',
        r.entryTimeIst,
        r.entrySpotPrice,
        r.entryOptionPrice ?? '',
        r.maxSameDayHighAfter ?? '',
        r.maxSameDayGainPct ?? '',
        r.hit10 ? 'YES' : 'NO',
        r.hit20 ? 'YES' : 'NO',
        r.hit30 ? 'YES' : 'NO',
        r.dayClosePrice ?? '',
        r.dayCloseGainPct ?? '',
        r.vgmGradeAtEntry ?? '',
        r.vgmScoreAtEntry ?? '',
        r.rrgQuadrantAtEntry ?? '',
        r.intelAlignmentAtEntry ?? '',
        r.intelScoreAtEntry ?? '',
        r.dataSource,
      ].join(',')
    );
  }
  return lines.join('\n');
}

import { getHmLifecycleDb, listHmLifecycleTrades } from '../db/hilegaLifecycleDb.ts';
import { enrichTradesWithNearFutures } from './futuresTradeEnricher.ts';
import type { NearMonthFuturesSnapshot } from '../engines/futuresTradeSnapshotEngine.ts';

/**
 * Populates hm_option_stats.db directly from already-quoted LIVE F&O trades
 * inside hm_signal_lifecycle.db (0 broker API calls).
 */
export async function syncHmOptionHistoryFromLifecycle(params?: {
  customDbPath?: string;
  lifecycleDbPath?: string;
}): Promise<{ ok: true; synced: number; seriesId: string }> {
  const cycle = await resolveActiveStockExpiryCycle();
  const trades = listHmLifecycleTrades(
    { fnoOnly: true, limit: 10000 },
    params?.lifecycleDbPath
  );
  // Touch lifecycle DB to ensure schema exists
  getHmLifecycleDb(params?.lifecycleDbPath);

  const live = trades.filter(
    (t) =>
      t.isFno &&
      t.optionType &&
      t.strike &&
      t.expiry &&
      t.optionPriceStatus === 'LIVE' &&
      t.entryOptionPrice != null &&
      t.entryOptionPrice > 0
  );

  const nowIso = new Date().toISOString();
  const rows: HmDailyOptionSignalRow[] = live.map((t) => {
    const eodGain =
      t.optionExitGainPct ?? t.optionCurrentGainPct ?? null;
    const eodPx =
      t.exitOptionPrice ?? t.currentOptionPrice ?? null;
    const peakCandidates = [t.peakOptionGainPct, t.optionCurrentGainPct, eodGain].filter(
      (v): v is number => typeof v === 'number' && Number.isFinite(v)
    );
    const peakGain = peakCandidates.length > 0 ? Math.max(...peakCandidates) : 0;
    const highCandidates = [t.peakOptionPrice, eodPx, t.entryOptionPrice].filter(
      (v): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0
    );
    const maxSameDayHighAfter = highCandidates.length > 0 ? Math.max(...highCandidates) : null;
    return {
      seriesId: cycle.seriesId,
      tradingDateIst: t.entryDateIst,
      ticker: t.ticker.toUpperCase(),
      sector: t.sector || null,
      style: t.style || (t.timeframe === '15m' ? 'INTRADAY' : 'SWING'),
      signal: t.entrySignal,
      side: t.side,
      optionType: t.optionType!,
      stars: t.entryStars,
      strike: t.strike!,
      expiry: t.expiry!,
      tradingSymbol: t.tradingSymbol ?? null,
      entryTimeIst: t.entryTimeIst,
      entrySpotPrice: t.entrySpotPrice,
      entryOptionPrice: t.entryOptionPrice,
      maxSameDayHighAfter,
      maxSameDayGainPct: peakGain,
      hit10: t.t1Hit || peakGain >= 10,
      hit20: t.t2Hit || peakGain >= 20,
      hit30: t.t3Hit || peakGain >= 30,
      dayClosePrice: eodPx,
      dayCloseGainPct: eodGain,
      dataSource: t.optionDataSource ?? 'LIFECYCLE_LIVE',
      recordedAtIso: nowIso,
      vgmScoreAtEntry: t.vgmScoreAtEntry ?? null,
      vgmGradeAtEntry: t.vgmGradeAtEntry ?? null,
      rrgQuadrantAtEntry: t.rrgQuadrantAtEntry ?? null,
      intelAlignmentAtEntry: t.intelAlignmentAtEntry ?? null,
      intelScoreAtEntry: t.intelScoreAtEntry ?? null,
    };
  });

  upsertHmExpirySeries(
    {
      seriesId: cycle.seriesId,
      expiryDateIst: cycle.expiryDateIst,
      prevExpiryDateIst: cycle.prevExpiryDateIst,
      firstTradingDayIst: cycle.firstTradingDayIst,
      endDateIst: cycle.endDateIst,
      tradingDaysCount: cycle.tradingDays.length,
      updatedAtIso: nowIso,
    },
    params?.customDbPath
  );

  const synced = upsertHmOptionSignals(rows, params?.customDbPath);
  return { ok: true, synced, seriesId: cycle.seriesId };
}

/**
 * Warehouse-first, traffic-controller-aware historical option telemetry backfill.
 * Re-evaluates missing or incomplete rows in hm_daily_option_signals for the active series.
 */
export async function startHmExpiryHistoricalBackfill(params: {
  seriesId?: string;
  mode?: 'FAST_RESUME' | 'FULL_RESCAN';
  brokerMeta?: FnoBrokerMeta;
  customDbPath?: string;
}): Promise<{ ok: boolean; started: boolean; status: HmBackfillStatusSnapshot; message: string }> {
  if (backfillState.running) {
    return {
      ok: true,
      started: false,
      status: getHmBackfillStatusSnapshot(),
      message: 'Hilega option backfill is already running.',
    };
  }

  const cycle = await resolveActiveStockExpiryCycle();
  const seriesId = params.seriesId || cycle.seriesId;
  const mode = params.mode === 'FULL_RESCAN' ? 'FULL_RESCAN' : 'FAST_RESUME';
  const existingRows = listHmOptionSignalsForSeries(seriesId, params.customDbPath);
  const targets =
    mode === 'FAST_RESUME'
      ? existingRows.filter((r) => r.maxSameDayGainPct === null || r.entryOptionPrice === null)
      : existingRows;

  const byDate = new Map<string, HmDailyOptionSignalRow[]>();
  for (const r of targets) {
    const arr = byDate.get(r.tradingDateIst) ?? [];
    arr.push(r);
    byDate.set(r.tradingDateIst, arr);
  }
  const dates = Array.from(byDate.keys()).sort();

  backfillState.running = true;
  backfillState.mode = mode;
  backfillState.seriesId = seriesId;
  backfillState.datesTotal = dates.length;
  backfillState.datesDone = 0;
  backfillState.signalsEvaluated = 0;
  backfillState.signalsUpdated = 0;
  backfillState.warehouseHits = 0;
  backfillState.currentDateIst = null;
  backfillState.startedAtIso = new Date().toISOString();
  backfillState.finishedAtIso = null;
  backfillState.lastError = null;

  void (async () => {
    try {
      for (const dateIst of dates) {
        backfillState.currentDateIst = dateIst;
        const rowsForDay = byDate.get(dateIst) ?? [];
        upsertHmBackfillJob(
          {
            seriesId,
            tradeDateIst: dateIst,
            status: 'RUNNING',
            tickersTotal: rowsForDay.length,
            tickersDone: 0,
            signalsFound: 0,
            errorText: null,
            updatedAtIso: new Date().toISOString(),
          },
          params.customDbPath
        );

        let updatedForDay = 0;
        try {
          // Local OHLCV warehouse check first (zero broker API quota)
          for (const r of rowsForDay) {
            try {
              const cached = getWarehouseSeries({ symbol: r.ticker, interval: '1d' });
              if (cached && cached.bars && cached.bars.length > 0) {
                backfillState.warehouseHits += 1;
              }
            } catch {
              // ignore warehouse lookup error
            }
          }

          const items = rowsForDay.map((r) => ({
            ticker: r.ticker.toUpperCase(),
            orbSide: r.side,
            secondCloseSpotPrice: r.entrySpotPrice,
            secondCloseDateIst: r.tradingDateIst,
            secondCloseTimeIst: r.entryTimeIst,
          }));
          const { telemetry } = await fetchOrbOptionTelemetryBatch({
            items,
            brokerMeta: params.brokerMeta,
          });
          const nowIso = new Date().toISOString();
          const refreshed: HmDailyOptionSignalRow[] = [];
          for (const r of rowsForDay) {
            backfillState.signalsEvaluated += 1;
            const t = telemetry[r.ticker.toUpperCase()];
            if (!t) continue;
            refreshed.push({
              ...r,
              entryOptionPrice: t.entryOptionPrice ?? r.entryOptionPrice,
              maxSameDayHighAfter: t.maxSameDayHighAfter ?? r.maxSameDayHighAfter,
              maxSameDayGainPct: t.maxSameDayGainPct ?? r.maxSameDayGainPct,
              hit10: r.hit10 || t.hit10,
              hit20: r.hit20 || t.hit20,
              hit30: r.hit30 || t.hit30,
              dayClosePrice: t.dayClosePrice ?? r.dayClosePrice,
              dayCloseGainPct: t.dayCloseGainPct ?? r.dayCloseGainPct,
              dataSource: t.dataSource || r.dataSource,
              recordedAtIso: nowIso,
            });
          }
          if (refreshed.length > 0) {
            updatedForDay = upsertHmOptionSignals(refreshed, params.customDbPath);
            backfillState.signalsUpdated += updatedForDay;
          }
          upsertHmBackfillJob(
            {
              seriesId,
              tradeDateIst: dateIst,
              status: 'DONE',
              tickersTotal: rowsForDay.length,
              tickersDone: rowsForDay.length,
              signalsFound: updatedForDay,
              errorText: null,
              updatedAtIso: new Date().toISOString(),
            },
            params.customDbPath
          );
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Backfill day error';
          backfillState.lastError = msg;
          upsertHmBackfillJob(
            {
              seriesId,
              tradeDateIst: dateIst,
              status: 'FAILED',
              tickersTotal: rowsForDay.length,
              tickersDone: 0,
              signalsFound: updatedForDay,
              errorText: msg,
              updatedAtIso: new Date().toISOString(),
            },
            params.customDbPath
          );
        } finally {
          backfillState.datesDone += 1;
        }
      }
    } finally {
      backfillState.running = false;
      backfillState.currentDateIst = null;
      backfillState.finishedAtIso = new Date().toISOString();
    }
  })();

  return {
    ok: true,
    started: true,
    status: getHmBackfillStatusSnapshot(),
    message:
      dates.length === 0
        ? 'No pending rows need backfill.'
        : `Started ${mode} across ${dates.length} session(s) (${targets.length} signals).`,
  };
}
