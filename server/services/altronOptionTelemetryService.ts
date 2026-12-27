import type { ChartOhlcvBar } from '../../src/types/market.ts';
import {
  getAltronOptionStatsDb,
  inferOptionBarsInterval,
} from '../db/altronOptionStatsDb.ts';
import { makeOptionContractSymbol } from '../../src/utils/liveTickBarUpdater.ts';
import { getMarketAwareExpiryMs } from './altronService.ts';
import {
  acquireUpstoxSlot,
  fetchFnoDerivativeSeries,
  isAnyFnoEligibleSymbol,
  recordUpstox429Cooldown,
  resolveNearestAtmUpstoxFoContract,
  type FnoBrokerMeta,
} from './fnoInstrumentResolver.ts';
import {
  getIstClockNow,
  isTradeInitiationAllowedIst,
  IST_OFFSET_MS,
} from './nseMarketClock.ts';
import { enrichTradesWithNearFutures } from './futuresTradeEnricher.ts';
import type { NearMonthFuturesSnapshot } from '../engines/futuresTradeSnapshotEngine.ts';

export interface OrbOptionTelemetryInput {
  ticker: string;
  orbSide: 'LONG' | 'SHORT';
  secondCloseSpotPrice?: number;
  secondCloseDateIst?: string | null; // "YYYY-MM-DD"
  secondCloseTimeIst?: string | null; // "HH:MM" (or "15:30" closing print)
  secondCloseTimestampMs?: number | null;
  // Optional legacy aliases kept for backward compatibility
  alertPrice?: number;
  alertTimeIst?: string | null;
}

export interface OrbOptionTelemetryResult {
  ticker: string;
  optionType: 'CE' | 'PE';
  strike: number;
  expiry: string;
  tradingSymbol?: string;
  secondCloseDateIst: string;
  secondCloseTimeIst: string;
  secondCloseSpotPrice: number;
  entryOptionPrice: number | null;
  maxSameDayHighAfter: number | null;
  maxSameDayGainPct: number | null;
  hit10: boolean;
  hit20: boolean;
  hit30: boolean;
  dayClosePrice: number | null;
  dayCloseTimeIst: string | null;
  dayCloseGainPct: number | null;
  dayCloseIsLive: boolean;
  liveOptionLtp: number | null;
  dataSource: string;
  futures?: NearMonthFuturesSnapshot;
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

const TELEMETRY_CACHE_TTL_MS = 5 * 60_000;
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

function parseHhmmToMins(hhmm: string | null | undefined): number | null {
  if (!hhmm) return null;
  const m = hhmm.trim().match(/^(\d{1,2}):(\d{2})/);
  if (!m) return null;
  const hh = Number(m[1]);
  const mm = Number(m[2]);
  if (!Number.isFinite(hh) || !Number.isFinite(mm)) return null;
  return hh * 60 + mm;
}

function round2(n: number): number {
  return Number(n.toFixed(2));
}

function findExactSameDayBarIdx(
  annotated: Array<{ bar: ChartOhlcvBar; dateIst: string; timeIst: string; mins: number }>,
  targetDateIst: string | null | undefined,
  targetTimeIst: string | null | undefined
): number {
  const targetMins = parseHhmmToMins(targetTimeIst);
  // Map closing-print 15:30 (930) to NSE's final 15m candle start 15:15 (915)
  const normalizedMins = targetMins === 930 ? 915 : targetMins;

  // Determine the exact target date (strictly refuse cross-day fallback when date is specified)
  let dateToUse: string | null =
    targetDateIst && /^\d{4}-\d{2}-\d{2}$/.test(targetDateIst) ? targetDateIst : null;

  if (!dateToUse) {
    // Legacy path without explicit date: pick most recent day in series that contains targetMins
    if (normalizedMins !== null) {
      for (let i = annotated.length - 1; i >= 0; i--) {
        if (annotated[i].mins === normalizedMins) return i;
      }
    }
    dateToUse = annotated[annotated.length - 1].dateIst;
  }

  const dayEntries = annotated
    .map((a, idx) => ({ a, idx }))
    .filter((x) => x.a.dateIst === dateToUse);
  if (dayEntries.length === 0) return -1;

  if (normalizedMins === null) {
    return dayEntries[0].idx;
  }

  // Exact bucket match on that exact day
  const exact = dayEntries.find((x) => x.a.mins === normalizedMins);
  if (exact) return exact.idx;

  // Fallback within <= 15m at or before targetMins on that EXACT same day only
  let bestIdx = -1;
  let bestDiff = Infinity;
  for (const x of dayEntries) {
    const diff = normalizedMins - x.a.mins;
    if (diff >= 0 && diff <= 15 && diff < bestDiff) {
      bestDiff = diff;
      bestIdx = x.idx;
    }
  }
  return bestIdx;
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
    const gate = await acquireUpstoxSlot();
    if (!gate.allowed) {
      return { map: out, error: gate.reason ?? 'Upstox rate limit cooldown active' };
    }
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
    if (res.status === 429) {
      recordUpstox429Cooldown();
      return { map: out, error: 'Upstox LTP HTTP 429 (cooldown activated)' };
    }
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
 * Pure zero-lookahead evaluator over authentic intraday option bars:
 * 1. Matches the EXACT same-day 2nd-close candle (never falls back to another day).
 * 2. Checks whether CE/PE reached +10%, +20%, +30% STRICTLY AFTER the 2nd-close candle (i = c2Idx + 1)
 *    on that SAME IST trading day.
 * 3. Returns the exact CE/PE closing price for that same day (or live LTP labelled live during market hours).
 */
export function evaluateSecondCloseOptionLifecycle(params: {
  ticker: string;
  optionType: 'CE' | 'PE';
  strike: number;
  expiry: string;
  tradingSymbol?: string;
  secondCloseSpotPrice: number;
  secondCloseDateIst?: string | null;
  secondCloseTimeIst?: string | null;
  bars: ChartOhlcvBar[];
  liveOptionLtp?: number | null;
  todayIst?: string;
  isMarketLiveNow?: boolean;
  dataSource: string;
}): OrbOptionTelemetryResult | null {
  if (!params.bars || params.bars.length === 0) return null;

  const annotated = params.bars
    .filter((b) => Number.isFinite(b.high) && Number.isFinite(b.close) && b.close > 0)
    .map((b) => ({ bar: b, ...toIstDateAndTime(b.timestamp) }))
    .sort((a, b) => a.bar.timestamp - b.bar.timestamp);
  if (annotated.length === 0) return null;

  const c2Idx = findExactSameDayBarIdx(
    annotated,
    params.secondCloseDateIst,
    params.secondCloseTimeIst
  );
  if (c2Idx < 0) return null;

  const c2Entry = annotated[c2Idx];
  const entryOptionPrice = round2(c2Entry.bar.close);
  if (!Number.isFinite(entryOptionPrice) || entryOptionPrice <= 0) return null;

  const targetDateIst = c2Entry.dateIst;
  const todayIst = params.todayIst ?? getIstClockNow().dateKey;
  const isMarketLive =
    params.isMarketLiveNow ??
    (targetDateIst === todayIst && isTradeInitiationAllowedIst());

  const liveLtp =
    typeof params.liveOptionLtp === 'number' &&
    Number.isFinite(params.liveOptionLtp) &&
    params.liveOptionLtp > 0
      ? round2(params.liveOptionLtp)
      : null;

  // Strictly AFTER the 2nd-close candle (i = c2Idx + 1) on the EXACT same trading day (zero intrabar lookahead!)
  let maxSameDayHighAfter = entryOptionPrice;
  let lastSameDayIdx = c2Idx;
  for (let i = c2Idx + 1; i < annotated.length; i++) {
    const a = annotated[i];
    if (a.dateIst !== targetDateIst) break;
    lastSameDayIdx = i;
    if (a.bar.high > maxSameDayHighAfter) {
      maxSameDayHighAfter = a.bar.high;
    }
  }

  // Fold live tick LTP into post-close high ONLY when evaluating today's live open session
  if (liveLtp !== null && isMarketLive && targetDateIst === todayIst && liveLtp > maxSameDayHighAfter) {
    maxSameDayHighAfter = liveLtp;
  }

  const maxSameDayGainPct = round2(
    ((maxSameDayHighAfter - entryOptionPrice) / entryOptionPrice) * 100
  );

  // Day close price for THAT exact same trading day
  const lastSameDayBar = annotated[lastSameDayIdx];
  const dayCloseIsLive = Boolean(isMarketLive && targetDateIst === todayIst);
  const dayClosePrice =
    dayCloseIsLive && liveLtp !== null
      ? liveLtp
      : round2(lastSameDayBar.bar.close);
  const dayCloseTimeIst =
    dayCloseIsLive && liveLtp !== null ? 'LIVE' : lastSameDayBar.timeIst;
  const dayCloseGainPct = round2(
    ((dayClosePrice - entryOptionPrice) / entryOptionPrice) * 100
  );

  return {
    ticker: params.ticker.toUpperCase(),
    optionType: params.optionType,
    strike: params.strike,
    expiry: params.expiry,
    tradingSymbol: params.tradingSymbol,
    secondCloseDateIst: targetDateIst,
    secondCloseTimeIst: c2Entry.timeIst,
    secondCloseSpotPrice: round2(params.secondCloseSpotPrice),
    entryOptionPrice,
    maxSameDayHighAfter: round2(maxSameDayHighAfter),
    maxSameDayGainPct,
    hit10: maxSameDayHighAfter >= entryOptionPrice * 1.1,
    hit20: maxSameDayHighAfter >= entryOptionPrice * 1.2,
    hit30: maxSameDayHighAfter >= entryOptionPrice * 1.3,
    dayClosePrice,
    dayCloseTimeIst,
    dayCloseGainPct,
    dayCloseIsLive,
    liveOptionLtp: liveLtp,
    dataSource: params.dataSource,
  };
}

function chooseFetchRangeForDate(targetDateIst: string | null | undefined): '1d' | '5d' {
  if (!targetDateIst || !/^\d{4}-\d{2}-\d{2}$/.test(targetDateIst)) return '1d';
  const targetMs = Date.parse(`${targetDateIst}T00:00:00Z`);
  if (!Number.isFinite(targetMs)) return '1d';
  const diffDays = (Date.now() - targetMs) / 86_400_000;
  return diffDays > 2 ? '5d' : '1d';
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
    .map((item) => {
      const ticker = String(item?.ticker ?? '').trim().toUpperCase();
      const spotPrice = Number(item?.secondCloseSpotPrice ?? item?.alertPrice ?? 0);
      const c2Date = item?.secondCloseDateIst ?? null;
      const c2Time = item?.secondCloseTimeIst ?? item?.alertTimeIst ?? null;
      return { item, ticker, spotPrice, c2Date, c2Time };
    })
    .filter(
      (x) =>
        x.ticker &&
        isAnyFnoEligibleSymbol(x.ticker) &&
        Number.isFinite(x.spotPrice) &&
        x.spotPrice > 0
    )
    .slice(0, 25);

  // Step 1: Resolve exact listed exchange ATM contract using the 2ND-CLOSE spot price (NOT cmp)
  const resolved = (
    await Promise.all(
      fnoItems.map(async (x) => {
        const optionType: 'CE' | 'PE' = x.item.orbSide === 'SHORT' ? 'PE' : 'CE';
        const exact = await resolveNearestAtmUpstoxFoContract({
          underlying: x.ticker,
          instrument: optionType,
          spotPrice: x.spotPrice,
        }).catch(() => null);
        if (!exact || !exact.strike) return null;
        return {
          ...x,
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

  // Step 2: Single batched Upstox /v2/market-quote/ltp call for live session accuracy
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

  // Step 3: Fetch authentic 15m option bars with bounded concurrency (2)
  const CONCURRENCY = 2;
  const todayIst = getIstClockNow().dateKey;
  const marketLiveNow = isTradeInitiationAllowedIst();

  for (let start = 0; start < resolved.length; start += CONCURRENCY) {
    const chunk = resolved.slice(start, start + CONCURRENCY);
    await Promise.all(
      chunk.map(async (r) => {
        const liveOptionLtp = liveLtpMap.get(r.instrumentKey) ?? null;
        const cacheKey = `${r.ticker}|${r.optionType}|${r.strike}|${r.expiry}|${r.c2Date ?? ''}|${r.c2Time ?? ''}|${params.brokerMeta?.brokerId ?? ''}`;

        const cached = telemetryCache.get(cacheKey);
        if (cached && cached.expiresAt > now) {
          if (cached.value) {
            const v = cached.value;
            if (v.secondCloseDateIst === todayIst && marketLiveNow && liveOptionLtp !== null && v.entryOptionPrice !== null) {
              const maxAfter = Math.max(v.maxSameDayHighAfter ?? v.entryOptionPrice, liveOptionLtp);
              out[r.ticker] = {
                ...v,
                liveOptionLtp,
                maxSameDayHighAfter: round2(maxAfter),
                maxSameDayGainPct: round2(((maxAfter - v.entryOptionPrice) / v.entryOptionPrice) * 100),
                hit10: maxAfter >= v.entryOptionPrice * 1.1,
                hit20: maxAfter >= v.entryOptionPrice * 1.2,
                hit30: maxAfter >= v.entryOptionPrice * 1.3,
                dayClosePrice: liveOptionLtp,
                dayCloseTimeIst: 'LIVE',
                dayCloseGainPct: round2(((liveOptionLtp - v.entryOptionPrice) / v.entryOptionPrice) * 100),
                dayCloseIsLive: true,
              };
            } else {
              out[r.ticker] = { ...v, liveOptionLtp: liveOptionLtp ?? v.liveOptionLtp };
            }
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
          const sharedContractKey = `${r.ticker}|${r.optionType}|${r.strike}|${r.expiry}`;
          const sharedCached = r.c2Date
            ? getAltronOptionStatsDb().getCachedOptionContractBars(sharedContractKey)
            : null;
          const hasBarOnTargetDate = (bars: ChartOhlcvBar[], dateIst: string): boolean => {
            for (const b of bars) {
              const rawTs = Number((b as { timestamp?: number; time?: number }).timestamp ?? (b as { time?: number }).time ?? 0);
              const ms = rawTs > 0 && rawTs < 1e12 ? rawTs * 1000 : rawTs;
              if (ms > 0 && new Date(ms + IST_OFFSET_MS).toISOString().slice(0, 10) === dateIst) {
                return true;
              }
            }
            return false;
          };
          const sharedCachedInterval =
            sharedCached && sharedCached.bars.length > 0
              ? inferOptionBarsInterval(sharedCached.bars)
              : null;
          const sharedCoversDate = Boolean(
            sharedCached &&
              sharedCached.status === 'OK' &&
              sharedCached.bars.length > 0 &&
              (sharedCachedInterval === null || sharedCachedInterval === '15m') &&
              r.c2Date &&
              sharedCached.fromDateIst <= r.c2Date &&
              sharedCached.toDateIst >= r.c2Date &&
              hasBarOnTargetDate(sharedCached.bars, r.c2Date)
          );

          const series = sharedCoversDate && sharedCached
            ? { bars: sharedCached.bars, dataSource: 'SHARED_CACHE' }
            : await fetchFnoDerivativeSeries({
                symbol: optSym,
                interval: '15m',
                range: chooseFetchRangeForDate(r.c2Date),
                brokerMeta: params.brokerMeta,
              });

          if (series && series.bars.length > 0) {
            diagnostics.candleSuccessCount++;
            // Persist fresh broker bars into shared option_contract_bars_cache so restarts never wipe telemetry
            if (!sharedCoversDate && series.dataSource !== 'SHARED_CACHE' && r.c2Date) {
              try {
                getAltronOptionStatsDb().upsertCachedOptionContractBars({
                  contractKey: sharedContractKey,
                  fromDateIst: r.c2Date,
                  toDateIst: r.c2Date,
                  dataSource: series.dataSource ?? 'BROKER_LIVE',
                  bars: series.bars,
                  status: 'OK',
                });
              } catch {
                // non-fatal cache write-back error
              }
            }
            const evalRes = evaluateSecondCloseOptionLifecycle({
              ticker: r.ticker,
              optionType: r.optionType,
              strike: r.strike,
              expiry: r.expiry,
              tradingSymbol: r.tradingSymbol,
              secondCloseSpotPrice: r.spotPrice,
              secondCloseDateIst: r.c2Date,
              secondCloseTimeIst: r.c2Time,
              bars: series.bars,
              liveOptionLtp,
              todayIst,
              isMarketLiveNow: marketLiveNow,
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

          telemetryCache.set(cacheKey, {
            expiresAt: now + 3 * 60_000,
            value: null,
          });
        } catch (err) {
          diagnostics.lastError = err instanceof Error ? err.message : 'Option candle fetch failed';
        }
      })
    );
  }

  // Attach Near-Month Futures dual-instrument snapshot (0 broker API calls)
  const outKeys = Object.keys(out);
  if (outKeys.length > 0) {
    const futMap = enrichTradesWithNearFutures(
      outKeys.map((k) => {
        const v = out[k];
        const hhmm = (v.secondCloseTimeIst || '09:45').slice(0, 5);
        const tsMs = Date.parse(`${v.secondCloseDateIst}T${hhmm}:00+05:30`);
        return {
          id: k,
          ticker: v.ticker,
          timeframe: '15m',
          side: v.optionType === 'PE' ? 'SHORT' : 'LONG',
          status: v.dayCloseIsLive ? 'OPEN' : 'CLOSED',
          entryDateIst: v.secondCloseDateIst,
          entryTimestampMs: Number.isFinite(tsMs) ? tsMs : 0,
          isFnoEligible: true,
        };
      })
    );
    for (const k of outKeys) {
      const f = futMap.get(k);
      if (f) out[k].futures = f;
    }
  }

  return { telemetry: out, diagnostics };
}
