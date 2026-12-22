import type { ChartInterval, ChartOhlcvBar } from '../../src/types/market.ts';
import { getWarehouseSeries } from '../db/ohlcvWarehouseDb.ts';
import { IST_OFFSET_MS } from './nseMarketClock.ts';

const MARKET_OPEN_MIN_IST = 9 * 60 + 15; // 09:15 IST

function toMs(ts: number): number {
  return ts > 1e12 ? ts : ts * 1000;
}

/**
 * Computes an IST-aligned bucket start timestamp (in epoch ms) for any intraday
 * or calendar interval. All intraday buckets align strictly to NSE 09:15 IST open.
 */
export function getIstBucketStartMs(rawTs: number, interval: ChartInterval): number {
  const tsMs = toMs(rawTs);
  const ist = new Date(tsMs + IST_OFFSET_MS);
  const y = ist.getUTCFullYear();
  const m = ist.getUTCMonth();
  const d = ist.getUTCDate();

  if (interval === '1M') {
    return Date.UTC(y, m, 1, 0, 0, 0, 0) - IST_OFFSET_MS;
  }

  if (interval === '1w') {
    // Monday-anchored IST week
    const dow = ist.getUTCDay();
    const diffToMon = dow === 0 ? -6 : 1 - dow;
    return Date.UTC(y, m, d + diffToMon, 0, 0, 0, 0) - IST_OFFSET_MS;
  }

  if (interval === '1d') {
    return Date.UTC(y, m, d, 0, 0, 0, 0) - IST_OFFSET_MS;
  }

  const minutesInDay = ist.getUTCHours() * 60 + ist.getUTCMinutes();
  const minsSinceOpen = Math.max(0, minutesInDay - MARKET_OPEN_MIN_IST);

  const stepMins =
    interval === '1m'
      ? 1
      : interval === '3m'
        ? 3
        : interval === '5m'
          ? 5
          : interval === '15m'
            ? 15
            : interval === '30m'
              ? 30
              : interval === '75m'
                ? 75
                : interval === '1h'
                  ? 60
                  : interval === '2h'
                    ? 120
                    : interval === '4h'
                      ? 240
                      : 60;

  const bucketIdx = Math.floor(minsSinceOpen / stepMins);
  const bucketStartMin = MARKET_OPEN_MIN_IST + bucketIdx * stepMins;
  const hh = Math.floor(bucketStartMin / 60);
  const mm = bucketStartMin % 60;
  return Date.UTC(y, m, d, hh, mm, 0, 0) - IST_OFFSET_MS;
}

/**
 * Deterministically resamples lower-timeframe OHLCV bars into target interval
 * using NSE 09:15 IST session boundaries. Pure function, zero network calls.
 */
export function resampleBarsIst(
  bars: ChartOhlcvBar[],
  targetInterval: ChartInterval
): ChartOhlcvBar[] {
  if (!Array.isArray(bars) || bars.length === 0) return [];
  const sorted = [...bars]
    .map((b) => ({ ...b, timestamp: toMs(b.timestamp) }))
    .sort((a, b) => a.timestamp - b.timestamp);

  const out: ChartOhlcvBar[] = [];
  let curBucket = -1;
  let cur: ChartOhlcvBar | null = null;

  for (const b of sorted) {
    const bucket = getIstBucketStartMs(b.timestamp, targetInterval);
    if (bucket !== curBucket || !cur) {
      if (cur) out.push(cur);
      curBucket = bucket;
      cur = {
        timestamp: bucket,
        open: b.open,
        high: b.high,
        low: b.low,
        close: b.close,
        volume: b.volume || 0,
      };
    } else {
      cur.high = Math.max(cur.high, b.high);
      cur.low = Math.min(cur.low, b.low);
      cur.close = b.close;
      cur.volume += b.volume || 0;
    }
  }
  if (cur) out.push(cur);
  return out;
}

const DERIVE_CANDIDATES: Record<ChartInterval, ChartInterval[]> = {
  '1m': [],
  '3m': ['1m'],
  '5m': ['1m'],
  '15m': ['5m', '3m', '1m'],
  '30m': ['15m', '5m', '1m'],
  '75m': ['15m', '5m', '1m'],
  '1h': ['15m', '5m', '1m'],
  '2h': ['1h', '15m', '5m'],
  '4h': ['1h', '30m', '15m', '5m'],
  '1d': ['1h', '15m', '5m'],
  '1w': ['1d'],
  '1M': ['1d'],
};

export interface LocalBarsResult {
  bars: ChartOhlcvBar[];
  derivedFrom: ChartInterval | null;
  source: string;
}

/**
 * Local-only OHLCV reader (0 network calls).
 * Checks exact interval in ohlcv_warehouse.db first; if absent, deterministically
 * derives from the best available canonical base timeframe.
 */
export function getLocalOrDerivedBars(params: {
  symbol: string;
  interval: ChartInterval;
  fromTsMs?: number;
  toTsMs?: number;
  minBars?: number;
  customPath?: string;
}): LocalBarsResult {
  const minBars = params.minBars ?? 1;

  const direct = getWarehouseSeries({
    symbol: params.symbol,
    interval: params.interval,
    minTsMs: params.fromTsMs,
    maxTsMs: params.toTsMs,
    customPath: params.customPath,
  });

  if (direct && direct.bars.length >= minBars) {
    return {
      bars: direct.bars,
      derivedFrom: null,
      source: direct.meta?.source ?? 'WAREHOUSE',
    };
  }

  for (const baseTf of DERIVE_CANDIDATES[params.interval] ?? []) {
    const base = getWarehouseSeries({
      symbol: params.symbol,
      interval: baseTf,
      minTsMs: params.fromTsMs,
      maxTsMs: params.toTsMs,
      customPath: params.customPath,
    });
    if (!base || base.bars.length === 0) continue;
    const derived = resampleBarsIst(base.bars, params.interval);
    if (derived.length >= minBars) {
      return {
        bars: derived,
        derivedFrom: baseTf,
        source: `${base.meta?.source ?? 'WAREHOUSE'}->${baseTf}`,
      };
    }
  }

  // Fallback to whatever direct bars exist even if fewer than minBars
  if (direct && direct.bars.length > 0) {
    return {
      bars: direct.bars,
      derivedFrom: null,
      source: direct.meta?.source ?? 'WAREHOUSE',
    };
  }

  return { bars: [], derivedFrom: null, source: 'MISSING' };
}
