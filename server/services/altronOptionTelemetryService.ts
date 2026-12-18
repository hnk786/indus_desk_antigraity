import type { ChartOhlcvBar } from '../../src/types/market.ts';
import { makeOptionContractSymbol } from '../../src/utils/liveTickBarUpdater.ts';
import { getMarketAwareExpiryMs } from './altronService.ts';
import {
  fetchFnoDerivativeSeries,
  isAnyFnoEligibleSymbol,
  resolveNearestAtmUpstoxFoContract,
  type FnoBrokerMeta,
} from './fnoInstrumentResolver.ts';
import { getIstClockNow, IST_OFFSET_MS } from './nseMarketClock.ts';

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
  tradingSymbol?: string;
  alertTimeIst: string;
  alertDateIst: string;
  atmAlertPrice: number;
  liveOptionLtp: number | null;
  liveGainPct: number | null;
  maxSameDayHigh: number;
  maxSameDayGainPct: number;
  hit10: boolean;
  hit20: boolean;
  hit30: boolean;
  dataSource: string;
}

const TELEMETRY_CACHE_TTL_MS = 60_000;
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

async function fetchUpstoxOptionLtpsBatch(
  instrumentKeys: string[],
  accessToken: string
): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  if (instrumentKeys.length === 0 || !accessToken.trim()) return out;
  try {
    const query = instrumentKeys.map((k) => encodeURIComponent(k)).join(',');
    const res = await fetch(
      `https://api.upstox.com/v2/market-quote/ltp?instrument_key=${query}`,
      {
        headers: {
          Authorization: `Bearer ${accessToken.trim()}`,
          Accept: 'application/json',
        },
        signal: AbortSignal.timeout(8000),
      }
    );
    if (!res.ok) return out;
    const json = (await res.json()) as {
      data?: Record<string, { last_price?: number; instrument_token?: string }>;
    };
    for (const [k, v] of Object.entries(json.data ?? {})) {
      const px = Number(v?.last_price ?? 0);
      if (Number.isFinite(px) && px > 0) {
        if (v?.instrument_token) out.set(v.instrument_token, px);
        out.set(k, px);
      }
    }
  } catch {
    // Non-fatal
  }
  return out;
}

/**
 * Pure evaluator over authentic intraday option bars (plus optional live tick LTP):
 * finds the alert candle (by HH:MM IST on the most recent trading day containing that slot)
 * and checks whether the option high reached +10%, +20%, +30% on that same day.
 */
export function evaluateSameDayOptionHits(params: {
  ticker: string;
  optionType: 'CE' | 'PE';
  strike: number;
  expiry: string;
  tradingSymbol?: string;
  alertTimeIst: string | null;
  bars: ChartOhlcvBar[];
  liveOptionLtp?: number | null;
  todayIst?: string;
  dataSource: string;
}): OrbOptionTelemetryResult | null {
  if (!params.bars || params.bars.length === 0) return null;
  const annotated = params.bars
    .filter((b) => Number.isFinite(b.high) && Number.isFinite(b.close) && b.close > 0)
    .map((b) => ({ bar: b, ...toIstDateAndTime(b.timestamp) }));
  if (annotated.length === 0) return null;

  const targetTime = params.alertTimeIst?.trim().slice(0, 5) || null;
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
  const todayIst = params.todayIst ?? getIstClockNow().dateKey;
  let maxSameDayHigh = atmAlertPrice;
  for (let i = alertIdx; i < annotated.length; i++) {
    const a = annotated[i];
    if (a.dateIst !== alertDateIst) break;
    if (a.bar.high > maxSameDayHigh) maxSameDayHigh = a.bar.high;
  }

  const liveLtp =
    typeof params.liveOptionLtp === 'number' &&
    Number.isFinite(params.liveOptionLtp) &&
    params.liveOptionLtp > 0
      ? Number(params.liveOptionLtp.toFixed(2))
      : null;

  // Include live tick LTP in same-day high when evaluating today's live session
  if (liveLtp !== null && alertDateIst === todayIst && liveLtp > maxSameDayHigh) {
    maxSameDayHigh = liveLtp;
  }

  const maxSameDayGainPct = Number(
    (((maxSameDayHigh - atmAlertPrice) / atmAlertPrice) * 100).toFixed(2)
  );
  const liveGainPct =
    liveLtp !== null
      ? Number((((liveLtp - atmAlertPrice) / atmAlertPrice) * 100).toFixed(2))
      : null;

  return {
    ticker: params.ticker.toUpperCase(),
    optionType: params.optionType,
    strike: params.strike,
    expiry: params.expiry,
    tradingSymbol: params.tradingSymbol,
    alertTimeIst: alertEntry.timeIst,
    alertDateIst,
    atmAlertPrice,
    liveOptionLtp: liveLtp,
    liveGainPct,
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

  // Step 1: Resolve exact listed exchange ATM contracts (zero strike-step or expiry guessing)
  const resolved = (
    await Promise.all(
      capped.map(async (item) => {
        const ticker = String(item.ticker ?? '').trim().toUpperCase();
        if (!ticker || !isAnyFnoEligibleSymbol(ticker)) return null;
        if (!Number.isFinite(item.alertPrice) || item.alertPrice <= 0) return null;
        const optionType: 'CE' | 'PE' = item.orbSide === 'SHORT' ? 'PE' : 'CE';
        const exact = await resolveNearestAtmUpstoxFoContract({
          underlying: ticker,
          instrument: optionType,
          spotPrice: item.alertPrice,
        }).catch(() => null);
        if (!exact || !exact.strike) return null;
        return {
          item,
          ticker,
          optionType,
          strike: exact.strike,
          expiry: exact.expiryDate,
          tradingSymbol: exact.tradingSymbol,
          instrumentKey: exact.instrumentKey,
        };
      })
    )
  ).filter((x): x is NonNullable<typeof x> => x !== null);

  if (resolved.length === 0) return out;

  // Step 2: Single batched Upstox /v2/market-quote/ltp call for real-time paisa-accurate LTPs
  const upstoxToken =
    params.brokerMeta?.brokerId === 'UPSTOX'
      ? params.brokerMeta.accessToken
      : params.brokerMeta?.dataBrokerId === 'UPSTOX'
      ? params.brokerMeta.dataAccessToken
      : undefined;
  const liveLtpMap = upstoxToken
    ? await fetchUpstoxOptionLtpsBatch(
        resolved.map((r) => r.instrumentKey),
        upstoxToken
      )
    : new Map<string, number>();

  // Step 3: Fetch authentic 15m intraday option candles and evaluate same-day +10/+20/+30% hits
  await Promise.all(
    resolved.map(async (r) => {
      const liveOptionLtp = liveLtpMap.get(r.instrumentKey) ?? null;
      const cacheKey = `${r.ticker}|${r.optionType}|${r.strike}|${r.expiry}|${r.item.alertTimeIst ?? ''}|${params.brokerMeta?.brokerId ?? ''}`;

      const cached = telemetryCache.get(cacheKey);
      if (cached && cached.expiresAt > now) {
        if (cached.value) {
          // Overlay freshest live LTP even on candle cache hits
          const v = cached.value;
          const freshLtp = liveOptionLtp ?? v.liveOptionLtp;
          const todayIst = getIstClockNow().dateKey;
          const maxHigh =
            freshLtp !== null && v.alertDateIst === todayIst
              ? Math.max(v.maxSameDayHigh, freshLtp)
              : v.maxSameDayHigh;
          out[r.ticker] = {
            ...v,
            liveOptionLtp: freshLtp,
            liveGainPct:
              freshLtp !== null
                ? Number((((freshLtp - v.atmAlertPrice) / v.atmAlertPrice) * 100).toFixed(2))
                : v.liveGainPct,
            maxSameDayHigh: Number(maxHigh.toFixed(2)),
            maxSameDayGainPct: Number(
              (((maxHigh - v.atmAlertPrice) / v.atmAlertPrice) * 100).toFixed(2)
            ),
            hit10: maxHigh >= v.atmAlertPrice * 1.1,
            hit20: maxHigh >= v.atmAlertPrice * 1.2,
            hit30: maxHigh >= v.atmAlertPrice * 1.3,
          };
        }
        return;
      }

      try {
        const optSym = makeOptionContractSymbol(
          r.ticker,
          r.expiry,
          r.strike,
          r.optionType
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
          ticker: r.ticker,
          optionType: r.optionType,
          strike: r.strike,
          expiry: r.expiry,
          tradingSymbol: r.tradingSymbol,
          alertTimeIst: r.item.alertTimeIst,
          bars: series.bars,
          liveOptionLtp,
          dataSource: series.dataSource ?? 'BROKER_LIVE',
        });
        telemetryCache.set(cacheKey, {
          expiresAt: getMarketAwareExpiryMs(TELEMETRY_CACHE_TTL_MS),
          value: evalRes,
        });
        if (evalRes) out[r.ticker] = evalRes;
      } catch {
        // Non-fatal; never fabricate fallback prices
      }
    })
  );

  return out;
}
