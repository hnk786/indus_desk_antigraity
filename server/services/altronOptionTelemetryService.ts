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
  alertTimeIst: string | null; // e.g. "13:15" or "15:30"
  secondCloseTimeIst?: string | null; // 2nd close IST time (e.g. "11:15")
}

export interface OrbOptionTelemetryResult {
  ticker: string;
  optionType: 'CE' | 'PE';
  strike: number;
  expiry: string;
  tradingSymbol?: string;
  alertTimeIst: string;
  alertDateIst: string;
  atmAlertPrice: number | null;
  liveOptionLtp: number | null;
  liveGainPct: number | null;
  maxSameDayHigh: number | null;
  maxSameDayGainPct: number | null;
  hit10: boolean;
  hit20: boolean;
  hit30: boolean;
  // 2nd close snapshot + since-2nd-close high attainment
  c2TimeIst: string | null;
  c2OptionPrice: number | null;
  c2MaxHighSince: number | null;
  c2MaxGainPct: number | null;
  c2Hit10: boolean;
  c2Hit20: boolean;
  c2Hit30: boolean;
  dataSource: string;
}

export interface OrbOptionTelemetryDiagnostics {
  hasLiveBroker: boolean;
  brokerId: string | null;
  requestedCount: number;
  resolvedContracts: number;
  liveLtpCount: number;
  candleSuccessCount: number;
  lastError: string | null;
}

const TELEMETRY_CACHE_TTL_MS = 60_000;
const telemetryCache = new Map<
  string,
  { expiresAt: number; value: OrbOptionTelemetryResult | null }
>();

function toIstDateAndTime(epoch: number): { dateIst: string; timeIst: string; mins: number } {
  const epochMs = epoch > 1e12 ? epoch : epoch * 1000;
  const ist = new Date(epochMs + IST_OFFSET_MS);
  const dateIst = `${ist.getUTCFullYear()}-${String(ist.getUTCMonth() + 1).padStart(
    2,
    '0'
  )}-${String(ist.getUTCDate()).padStart(2, '0')}`;
  const h = ist.getUTCHours();
  const m = ist.getUTCMinutes();
  const timeIst = `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
  return { dateIst, timeIst, mins: h * 60 + m };
}

function findBarIdxForIstTime(
  annotated: Array<{ bar: ChartOhlcvBar; dateIst: string; timeIst: string; mins: number }>,
  targetTimeIst: string | null | undefined
): number {
  const targetMins = parseHhmmToMins(targetTimeIst ?? null);
  if (targetMins === null) {
    const latestDate = annotated[annotated.length - 1].dateIst;
    return annotated.findIndex((a) => a.dateIst === latestDate);
  }
  // 1. Prefer exact HH:MM match on most recent day containing it
  for (let i = annotated.length - 1; i >= 0; i--) {
    if (annotated[i].mins === targetMins) return i;
  }
  // 2. Fallback: nearest candle <= 15m prior on the latest trading day (15:30 -> 15:15)
  const latestDate = annotated[annotated.length - 1].dateIst;
  let bestIdx = -1;
  let bestDiff = Infinity;
  for (let i = 0; i < annotated.length; i++) {
    const a = annotated[i];
    if (a.dateIst !== latestDate) continue;
    const diff = targetMins - a.mins;
    if (diff >= 0 && diff <= 15 && diff < bestDiff) {
      bestDiff = diff;
      bestIdx = i;
    }
  }
  return bestIdx;
}

function parseHhmmToMins(hhmm: string | null): number | null {
  if (!hhmm) return null;
  const m = hhmm.trim().match(/^(\d{1,2}):(\d{2})/);
  if (!m) return null;
  const hh = Number(m[1]);
  const mm = Number(m[2]);
  if (!Number.isFinite(hh) || !Number.isFinite(mm)) return null;
  return hh * 60 + mm;
}

async function fetchUpstoxOptionLtpsBatch(
  instrumentKeys: string[],
  accessToken: string
): Promise<{ map: Map<string, number>; error: string | null }> {
  const out = new Map<string, number>();
  if (instrumentKeys.length === 0 || !accessToken.trim()) {
    return { map: out, error: null };
  }
  try {
    const cleanToken = accessToken.replace(/^Bearer\s+/i, '').trim();
    const query = instrumentKeys.map((k) => encodeURIComponent(k)).join(',');
    const res = await fetch(
      `https://api.upstox.com/v2/market-quote/ltp?instrument_key=${query}`,
      {
        headers: {
          Authorization: `Bearer ${cleanToken}`,
          Accept: 'application/json',
        },
        signal: AbortSignal.timeout(8000),
      }
    );
    if (!res.ok) {
      return { map: out, error: `Upstox LTP HTTP ${res.status}` };
    }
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
    return { map: out, error: null };
  } catch (err) {
    return {
      map: out,
      error: err instanceof Error ? err.message : 'Upstox LTP fetch failed',
    };
  }
}

/**
 * Pure evaluator over authentic intraday option bars (plus optional live tick LTP):
 * finds the alert candle (exact HH:MM IST, or nearest bar <= 15m prior on the latest day,
 * so a closing-print "15:30" alert maps cleanly to the "15:15" NSE 15m candle)
 * and checks whether the option high reached +10%, +20%, +30% on that same day.
 */
export function evaluateSameDayOptionHits(params: {
  ticker: string;
  optionType: 'CE' | 'PE';
  strike: number;
  expiry: string;
  tradingSymbol?: string;
  alertTimeIst: string | null;
  secondCloseTimeIst?: string | null;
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

  const alertIdx = findBarIdxForIstTime(annotated, params.alertTimeIst);
  if (alertIdx < 0) return null;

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

  if (liveLtp !== null && alertDateIst === todayIst && liveLtp > maxSameDayHigh) {
    maxSameDayHigh = liveLtp;
  }

  // Evaluate 2nd close option price & highest premium achieved SINCE 2nd close (all subsequent bars + live LTP)
  const c2Target = params.secondCloseTimeIst ?? params.alertTimeIst;
  const c2Idx = c2Target ? findBarIdxForIstTime(annotated, c2Target) : alertIdx;
  let c2TimeIst: string | null = null;
  let c2OptionPrice: number | null = null;
  let c2MaxHighSince: number | null = null;
  let c2MaxGainPct: number | null = null;
  let c2Hit10 = false;
  let c2Hit20 = false;
  let c2Hit30 = false;

  if (c2Idx >= 0) {
    const c2Entry = annotated[c2Idx];
    const px = Number(c2Entry.bar.close.toFixed(2));
    if (Number.isFinite(px) && px > 0) {
      c2TimeIst = c2Entry.timeIst;
      c2OptionPrice = px;
      let maxSince = px;
      for (let i = c2Idx; i < annotated.length; i++) {
        if (annotated[i].bar.high > maxSince) maxSince = annotated[i].bar.high;
      }
      if (liveLtp !== null && liveLtp > maxSince) {
        maxSince = liveLtp;
      }
      c2MaxHighSince = Number(maxSince.toFixed(2));
      c2MaxGainPct = Number((((maxSince - px) / px) * 100).toFixed(2));
      c2Hit10 = maxSince >= px * 1.1;
      c2Hit20 = maxSince >= px * 1.2;
      c2Hit30 = maxSince >= px * 1.3;
    }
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
    c2TimeIst,
    c2OptionPrice,
    c2MaxHighSince,
    c2MaxGainPct,
    c2Hit10,
    c2Hit20,
    c2Hit30,
    dataSource: params.dataSource,
  };
}

export async function fetchOrbOptionTelemetryBatch(params: {
  items: OrbOptionTelemetryInput[];
  brokerMeta?: FnoBrokerMeta;
}): Promise<{
  telemetry: Record<string, OrbOptionTelemetryResult>;
  diagnostics: OrbOptionTelemetryDiagnostics;
}> {
  const out: Record<string, OrbOptionTelemetryResult> = {};
  const hasBroker = Boolean(
    params.brokerMeta?.accessToken || params.brokerMeta?.dataAccessToken
  );
  const diagnostics: OrbOptionTelemetryDiagnostics = {
    hasLiveBroker: hasBroker,
    brokerId: params.brokerMeta?.brokerId || params.brokerMeta?.dataBrokerId || null,
    requestedCount: params.items.length,
    resolvedContracts: 0,
    liveLtpCount: 0,
    candleSuccessCount: 0,
    lastError: hasBroker ? null : 'Connect Upstox/Fyers/Dhan in Live Feed to load live option prices.',
  };
  if (!hasBroker) return { telemetry: out, diagnostics };

  const now = Date.now();
  const fnoItems = params.items
    .filter((i) => i?.ticker && isAnyFnoEligibleSymbol(i.ticker) && i.alertPrice > 0)
    .slice(0, 25);

  // Step 1: Resolve exact listed exchange ATM contracts (zero strike-step or expiry guessing)
  const resolved = (
    await Promise.all(
      fnoItems.map(async (item) => {
        const ticker = String(item.ticker).trim().toUpperCase();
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

  diagnostics.resolvedContracts = resolved.length;
  if (resolved.length === 0) {
    diagnostics.lastError = 'No matching active F&O contracts found in Upstox master.';
    return { telemetry: out, diagnostics };
  }

  // Step 2: Single batched Upstox /v2/market-quote/ltp call for real-time paisa-accurate LTPs
  const upstoxToken =
    params.brokerMeta?.brokerId === 'UPSTOX'
      ? params.brokerMeta.accessToken
      : params.brokerMeta?.dataBrokerId === 'UPSTOX'
      ? params.brokerMeta.dataAccessToken
      : undefined;
  let liveLtpMap = new Map<string, number>();
  if (upstoxToken) {
    const ltpRes = await fetchUpstoxOptionLtpsBatch(
      resolved.map((r) => r.instrumentKey),
      upstoxToken
    );
    liveLtpMap = ltpRes.map;
    diagnostics.liveLtpCount = liveLtpMap.size;
    if (ltpRes.error) diagnostics.lastError = ltpRes.error;
  }

  // Step 3: Fetch authentic 15m intraday option candles with bounded concurrency (4)
  // to avoid Upstox 429 rate limits and timeouts
  const CONCURRENCY = 4;
  for (let start = 0; start < resolved.length; start += CONCURRENCY) {
    const chunk = resolved.slice(start, start + CONCURRENCY);
    await Promise.all(
      chunk.map(async (r) => {
        const liveOptionLtp = liveLtpMap.get(r.instrumentKey) ?? null;
        const cacheKey = `${r.ticker}|${r.optionType}|${r.strike}|${r.expiry}|${r.item.alertTimeIst ?? ''}|${params.brokerMeta?.brokerId ?? ''}`;

        const cached = telemetryCache.get(cacheKey);
        if (cached && cached.expiresAt > now) {
          if (cached.value) {
            const v = cached.value;
            const freshLtp = liveOptionLtp ?? v.liveOptionLtp;
            const todayIst = getIstClockNow().dateKey;
            const baseHigh = v.maxSameDayHigh ?? v.atmAlertPrice ?? freshLtp;
            const maxHigh =
              freshLtp !== null && baseHigh !== null && v.alertDateIst === todayIst
                ? Math.max(baseHigh, freshLtp)
                : baseHigh;
            const baseAlert = v.atmAlertPrice;
            const c2Base = v.c2OptionPrice;
            const c2High =
              freshLtp !== null && v.c2MaxHighSince !== null
                ? Math.max(v.c2MaxHighSince, freshLtp)
                : v.c2MaxHighSince;
            out[r.ticker] = {
              ...v,
              liveOptionLtp: freshLtp,
              liveGainPct:
                freshLtp !== null && baseAlert !== null
                  ? Number((((freshLtp - baseAlert) / baseAlert) * 100).toFixed(2))
                  : v.liveGainPct,
              maxSameDayHigh: maxHigh !== null ? Number(maxHigh.toFixed(2)) : null,
              maxSameDayGainPct:
                maxHigh !== null && baseAlert !== null
                  ? Number((((maxHigh - baseAlert) / baseAlert) * 100).toFixed(2))
                  : null,
              hit10: maxHigh !== null && baseAlert !== null ? maxHigh >= baseAlert * 1.1 : false,
              hit20: maxHigh !== null && baseAlert !== null ? maxHigh >= baseAlert * 1.2 : false,
              hit30: maxHigh !== null && baseAlert !== null ? maxHigh >= baseAlert * 1.3 : false,
              c2MaxHighSince: c2High !== null ? Number(c2High.toFixed(2)) : null,
              c2MaxGainPct:
                c2High !== null && c2Base !== null
                  ? Number((((c2High - c2Base) / c2Base) * 100).toFixed(2))
                  : null,
              c2Hit10: c2High !== null && c2Base !== null ? c2High >= c2Base * 1.1 : false,
              c2Hit20: c2High !== null && c2Base !== null ? c2High >= c2Base * 1.2 : false,
              c2Hit30: c2High !== null && c2Base !== null ? c2High >= c2Base * 1.3 : false,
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
            range: '1d',
            brokerMeta: params.brokerMeta,
          });

          if (series && series.bars.length > 0) {
            diagnostics.candleSuccessCount++;
            const evalRes = evaluateSameDayOptionHits({
              ticker: r.ticker,
              optionType: r.optionType,
              strike: r.strike,
              expiry: r.expiry,
              tradingSymbol: r.tradingSymbol,
              alertTimeIst: r.item.alertTimeIst,
              secondCloseTimeIst: r.item.secondCloseTimeIst ?? r.item.alertTimeIst,
              bars: series.bars,
              liveOptionLtp,
              dataSource: series.dataSource ?? 'BROKER_LIVE',
            });
            if (evalRes) {
              telemetryCache.set(cacheKey, {
                expiresAt: getMarketAwareExpiryMs(TELEMETRY_CACHE_TTL_MS),
                value: evalRes,
              });
              out[r.ticker] = evalRes;
              return;
            }
          }

          // Honest fallback: if broker returned real live LTP without alert candle bars,
          // surface ONLY the real live LTP (with atmAlertPrice = null so we never lie).
          if (liveOptionLtp !== null && liveOptionLtp > 0) {
            const liveOnly: OrbOptionTelemetryResult = {
              ticker: r.ticker,
              optionType: r.optionType,
              strike: r.strike,
              expiry: r.expiry,
              tradingSymbol: r.tradingSymbol,
              alertTimeIst: r.item.alertTimeIst ?? 'LIVE',
              alertDateIst: getIstClockNow().dateKey,
              atmAlertPrice: null,
              liveOptionLtp,
              liveGainPct: null,
              maxSameDayHigh: null,
              maxSameDayGainPct: null,
              hit10: false,
              hit20: false,
              hit30: false,
              c2TimeIst: null,
              c2OptionPrice: null,
              c2MaxHighSince: null,
              c2MaxGainPct: null,
              c2Hit10: false,
              c2Hit20: false,
              c2Hit30: false,
              dataSource: 'UPSTOX_LTP_ONLY',
            };
            telemetryCache.set(cacheKey, {
              expiresAt: now + 30_000,
              value: liveOnly,
            });
            out[r.ticker] = liveOnly;
          } else {
            telemetryCache.set(cacheKey, {
              expiresAt: now + 30_000,
              value: null,
            });
          }
        } catch (err) {
          diagnostics.lastError = err instanceof Error ? err.message : 'Option candle fetch failed';
        }
      })
    );
  }

  return { telemetry: out, diagnostics };
}
