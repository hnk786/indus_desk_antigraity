import type { ChartOhlcvBar } from '../../src/types/market.ts';
import { makeOptionContractSymbol } from '../../src/utils/liveTickBarUpdater.ts';
import {
  inferStrikeStep,
  resolveExpiryDate,
} from '../engines/strategy/strikeExpiryResolver.ts';
import { getMarketAwareExpiryMs } from './altronService.ts';
import {
  fetchFnoDerivativeSeries,
  isAnyFnoEligibleSymbol,
  resolveUpstoxFoContractMeta,
  type FnoBrokerMeta,
} from './fnoInstrumentResolver.ts';
import { IST_OFFSET_MS } from './nseMarketClock.ts';

export interface OrbOptionTelemetryInput {
  ticker: string;
  orbSide: 'LONG' | 'SHORT';
  alertPrice: number;
  alertTimeIst: string | null; // e.g. "13:15"
}

export interface OrbOptionTelemetryResult {
  ticker: string;
  optionType: 'CE' | 'PE';
  strike: number;
  expiry: string;
  alertTimeIst: string;
  alertDateIst: string;
  atmAlertPrice: number;
  maxSameDayHigh: number;
  maxSameDayGainPct: number;
  hit10: boolean;
  hit20: boolean;
  hit30: boolean;
  dataSource: string;
}

const TELEMETRY_CACHE_TTL_MS = 2 * 60_000;
const telemetryCache = new Map<
  string,
  { expiresAt: number; value: OrbOptionTelemetryResult | null }
>();

function toIstDateAndTime(epochSec: number): { dateIst: string; timeIst: string } {
  const ist = new Date(epochSec * 1000 + IST_OFFSET_MS);
  const dateIst = `${ist.getUTCFullYear()}-${String(ist.getUTCMonth() + 1).padStart(
    2,
    '0'
  )}-${String(ist.getUTCDate()).padStart(2, '0')}`;
  const timeIst = `${String(ist.getUTCHours()).padStart(2, '0')}:${String(
    ist.getUTCMinutes()
  ).padStart(2, '0')}`;
  return { dateIst, timeIst };
}

/**
 * Pure evaluator over authentic intraday option bars:
 * finds the alert candle (by HH:MM IST on the most recent trading day containing that slot)
 * and checks whether the option high reached +10%, +20%, +30% on that same day.
 */
export function evaluateSameDayOptionHits(params: {
  ticker: string;
  optionType: 'CE' | 'PE';
  strike: number;
  expiry: string;
  alertTimeIst: string | null;
  bars: ChartOhlcvBar[];
  dataSource: string;
}): OrbOptionTelemetryResult | null {
  if (!params.bars || params.bars.length === 0) return null;
  const annotated = params.bars
    .filter((b) => Number.isFinite(b.high) && Number.isFinite(b.close) && b.close > 0)
    .map((b) => ({ bar: b, ...toIstDateAndTime(b.timestamp) }));
  if (annotated.length === 0) return null;

  const targetTime = params.alertTimeIst?.trim().slice(0, 5) || null;
  // Pick the most recent day that contains the alert time (fallback: latest day in series)
  let alertIdx = -1;
  if (targetTime) {
    for (let i = annotated.length - 1; i >= 0; i--) {
      if (annotated[i].timeIst === targetTime) {
        alertIdx = i;
        break;
      }
    }
  }
  if (alertIdx < 0) {
    // Fallback to the first candle of the latest trading day ONLY if no targetTime was given
    if (!targetTime) {
      const latestDate = annotated[annotated.length - 1].dateIst;
      alertIdx = annotated.findIndex((a) => a.dateIst === latestDate);
    } else {
      return null;
    }
  }

  const alertEntry = annotated[alertIdx];
  const atmAlertPrice = Number(alertEntry.bar.close.toFixed(2));
  if (!Number.isFinite(atmAlertPrice) || atmAlertPrice <= 0) return null;

  const alertDateIst = alertEntry.dateIst;
  let maxSameDayHigh = atmAlertPrice;
  for (let i = alertIdx; i < annotated.length; i++) {
    const a = annotated[i];
    if (a.dateIst !== alertDateIst) break;
    if (a.bar.high > maxSameDayHigh) maxSameDayHigh = a.bar.high;
  }

  const maxSameDayGainPct = Number(
    (((maxSameDayHigh - atmAlertPrice) / atmAlertPrice) * 100).toFixed(2)
  );

  return {
    ticker: params.ticker.toUpperCase(),
    optionType: params.optionType,
    strike: params.strike,
    expiry: params.expiry,
    alertTimeIst: alertEntry.timeIst,
    alertDateIst,
    atmAlertPrice,
    maxSameDayHigh: Number(maxSameDayHigh.toFixed(2)),
    maxSameDayGainPct,
    hit10: maxSameDayHigh >= atmAlertPrice * 1.1,
    hit20: maxSameDayHigh >= atmAlertPrice * 1.2,
    hit30: maxSameDayHigh >= atmAlertPrice * 1.3,
    dataSource: params.dataSource,
  };
}

export async function fetchOrbOptionTelemetryBatch(params: {
  items: OrbOptionTelemetryInput[];
  brokerMeta?: FnoBrokerMeta;
}): Promise<Record<string, OrbOptionTelemetryResult>> {
  const out: Record<string, OrbOptionTelemetryResult> = {};
  const hasBroker = Boolean(
    params.brokerMeta?.accessToken || params.brokerMeta?.dataAccessToken
  );
  if (!hasBroker) return out;

  const now = Date.now();
  const capped = params.items.slice(0, 25);

  await Promise.all(
    capped.map(async (item) => {
      const ticker = String(item.ticker ?? '').trim().toUpperCase();
      if (!ticker || !isAnyFnoEligibleSymbol(ticker)) return;
      if (!Number.isFinite(item.alertPrice) || item.alertPrice <= 0) return;

      const optionType: 'CE' | 'PE' = item.orbSide === 'SHORT' ? 'PE' : 'CE';
      const step = inferStrikeStep(ticker, item.alertPrice);
      const strike = Number((Math.round(item.alertPrice / step) * step).toFixed(2));
      const fallbackExpiry = resolveExpiryDate(new Date().toISOString(), 'CURRENT_MONTH', ticker);
      const cacheKey = `${ticker}|${optionType}|${strike}|${item.alertTimeIst ?? ''}|${params.brokerMeta?.brokerId ?? ''}`;

      const cached = telemetryCache.get(cacheKey);
      if (cached && cached.expiresAt > now) {
        if (cached.value) out[ticker] = cached.value;
        return;
      }

      try {
        const meta = await resolveUpstoxFoContractMeta({
          underlying: ticker,
          instrument: optionType,
          strike,
          expiryDate: fallbackExpiry,
        }).catch(() => null);
        const expiry = meta?.expiryDate || fallbackExpiry;
        const resolvedStrike = meta?.strike ?? strike;
        const optSym = makeOptionContractSymbol(
          ticker,
          expiry,
          resolvedStrike,
          optionType
        );

        const series = await fetchFnoDerivativeSeries({
          symbol: optSym,
          interval: '15m',
          range: '5d',
          brokerMeta: params.brokerMeta,
        });
        if (!series || series.bars.length === 0) {
          telemetryCache.set(cacheKey, {
            expiresAt: now + 60_000,
            value: null,
          });
          return;
        }

        const evalRes = evaluateSameDayOptionHits({
          ticker,
          optionType,
          strike: resolvedStrike,
          expiry,
          alertTimeIst: item.alertTimeIst,
          bars: series.bars,
          dataSource: series.dataSource ?? 'BROKER_LIVE',
        });
        telemetryCache.set(cacheKey, {
          expiresAt: getMarketAwareExpiryMs(TELEMETRY_CACHE_TTL_MS),
          value: evalRes,
        });
        if (evalRes) out[ticker] = evalRes;
      } catch {
        // Non-fatal; never fabricate fallback prices
      }
    })
  );

  return out;
}
