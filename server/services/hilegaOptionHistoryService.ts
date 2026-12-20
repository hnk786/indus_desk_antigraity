import {
  computeHmOptionSummary,
  listHmExpirySeries,
  listHmOptionSignalsForSeries,
  upsertHmExpirySeries,
  upsertHmOptionSignals,
  type HmDailyOptionSignalRow,
  type HmDailyOptionSummaryRow,
  type HmExpirySeriesRecord,
  type HmOptionStatsSummary,
} from '../db/hilegaOptionStatsDb.ts';
import { fetchOrbOptionTelemetryBatch } from './altronOptionTelemetryService.ts';
import { resolveActiveStockExpiryCycle } from './expiryCycleResolver.ts';
import { isAnyFnoEligibleSymbol, type FnoBrokerMeta } from './fnoInstrumentResolver.ts';
import type { HilegaMilegaScanRow } from './hilegaMilegaService.ts';
import { inferSideFromSignal, toIstDateAndTimeMs } from './hilegaReviewService.ts';
import type { HmTradingStyle } from '../engines/hilegaStarEngine.ts';

export interface HmOptionHistorySummaryResponse {
  ok: true;
  activeSeries: HmExpirySeriesRecord;
  allSeries: HmExpirySeriesRecord[];
  cumulative: HmOptionStatsSummary;
  dailySummaries: HmDailyOptionSummaryRow[];
  recentSignals: HmDailyOptionSignalRow[];
}

export async function recordHmOptionSignalsFromScan(params: {
  rows: HilegaMilegaScanRow[];
  style?: HmTradingStyle;
  minStars?: number;
  brokerMeta?: FnoBrokerMeta;
  customDbPath?: string;
}): Promise<{ recorded: number; seriesId: string; diagnostics: Record<string, unknown> | null }> {
  const cycle = await resolveActiveStockExpiryCycle();
  const minStars = params.minStars ?? 4;
  const style = params.style ?? 'SWING';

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

  const telemetryItems = candidates.slice(0, 20).map((r) => {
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

  for (const r of candidates.slice(0, 20)) {
    const tickerUp = r.ticker.toUpperCase();
    const t = telemetry[tickerUp];
    if (!t) continue;
    const side = inferSideFromSignal(r.signal);
    const stars = r.sevenStar?.finalStars ?? Math.min(7, Math.max(0, Math.round(r.score / 14)));
    dbRows.push({
      seriesId: cycle.seriesId,
      tradingDateIst: t.secondCloseDateIst,
      ticker: tickerUp,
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

  const rows = listHmOptionSignalsForSeries(activeSeries.seriesId, params?.customDbPath);
  const { cumulative, dailySummaries } = computeHmOptionSummary(rows);

  const allSeries =
    existingSeries.length > 0 ? existingSeries : [activeSeries];

  return {
    ok: true,
    activeSeries,
    allSeries,
    cumulative,
    dailySummaries,
    recentSignals: rows.slice(0, 100),
  };
}
