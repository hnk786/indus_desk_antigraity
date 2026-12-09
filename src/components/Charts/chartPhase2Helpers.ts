import type { ChartInterval, ChartOhlcvBar } from "../../types/market.ts";

const IST_OFFSET_MS = 330 * 60 * 1000; // +05:30 IST
const DAY_MS = 24 * 60 * 60 * 1000;
const NSE_OPEN_MINUTE = 9 * 60 + 15; // 09:15 IST

export interface ResampleFetchSpec {
  baseInterval: ChartInterval;
  baseYahooInterval: string;
  defaultRange: string;
  bucketMinutes: number;
}

export function getResampleFetchSpec(interval: ChartInterval): ResampleFetchSpec | null {
  switch (interval) {
    case '3m':
      return {
        baseInterval: '1m',
        baseYahooInterval: '1m',
        defaultRange: '5d',
        bucketMinutes: 3,
      };
    case '75m':
      return {
        baseInterval: '15m',
        baseYahooInterval: '15m',
        defaultRange: '1mo',
        bucketMinutes: 75,
      };
    case '2h':
      return {
        baseInterval: '1h',
        baseYahooInterval: '60m',
        defaultRange: '3mo',
        bucketMinutes: 120,
      };
    case '4h':
      return {
        baseInterval: '1h',
        baseYahooInterval: '60m',
        defaultRange: '6mo',
        bucketMinutes: 240,
      };
    default:
      return null;
  }
}

export function isIntradayChartInterval(interval: ChartInterval): boolean {
  return ['1m', '3m', '5m', '15m', '30m', '75m', '1h', '2h', '4h'].includes(interval);
}

/**
 * Resamples base intraday OHLCV bars into NSE session-aligned custom buckets
 * anchored to 09:15 IST (UTC+05:30).
 * For example, 75m yields exact 09:15, 10:30, 11:45, 13:00, 14:15 IST candles.
 */
export function resampleOhlcvBars(
  bars: ReadonlyArray<ChartOhlcvBar>,
  bucketMinutes: number
): ChartOhlcvBar[] {
  if (bars.length === 0 || bucketMinutes <= 1) {
    return [...bars];
  }

  const sorted = [...bars].sort((a, b) => a.timestamp - b.timestamp);
  const bucketSizeMs = bucketMinutes * 60 * 1000;
  const buckets = new Map<number, ChartOhlcvBar>();

  for (const bar of sorted) {
    const istMs = bar.timestamp + IST_OFFSET_MS;
    const dayStartIstMs = Math.floor(istMs / DAY_MS) * DAY_MS;
    const sessionOpenIstMs = dayStartIstMs + NSE_OPEN_MINUTE * 60 * 1000;
    const bucketIdx = Math.floor((istMs - sessionOpenIstMs) / bucketSizeMs);
    const bucketStartUtcMs = sessionOpenIstMs + bucketIdx * bucketSizeMs - IST_OFFSET_MS;

    const existing = buckets.get(bucketStartUtcMs);
    if (!existing) {
      buckets.set(bucketStartUtcMs, {
        timestamp: bucketStartUtcMs,
        open: bar.open,
        high: bar.high,
        low: bar.low,
        close: bar.close,
        volume: Math.max(0, bar.volume || 0),
        ...(typeof bar.niftyClose === 'number' ? { niftyClose: bar.niftyClose } : {}),
        ...(typeof bar.compareClose === 'number' ? { compareClose: bar.compareClose } : {}),
      });
    } else {
      existing.high = Math.max(existing.high, bar.high);
      existing.low = Math.min(existing.low, bar.low);
      existing.close = bar.close;
      existing.volume = Math.round(existing.volume + Math.max(0, bar.volume || 0));
      if (typeof bar.niftyClose === 'number') existing.niftyClose = bar.niftyClose;
      if (typeof bar.compareClose === 'number') existing.compareClose = bar.compareClose;
    }
  }

  return Array.from(buckets.values()).sort((a, b) => a.timestamp - b.timestamp);
}

export interface VolumeProfileBin {
  priceLow: number;
  priceHigh: number;
  priceMid: number;
  buyVol: number;
  sellVol: number;
  totalVol: number;
}

export interface VolumeProfileHistogram {
  bins: VolumeProfileBin[];
  poc: number;
  vah: number;
  val: number;
  maxTotalVol: number;
  totalVol: number;
  minPrice: number;
  maxPrice: number;
}

export function computeVolumeProfileBins(
  bars: ReadonlyArray<{ open: number; high: number; low: number; close: number; volume?: number }>,
  rowCount = 28
): VolumeProfileHistogram | null {
  if (bars.length < 2) return null;

  let minPrice = Infinity;
  let maxPrice = -Infinity;
  for (const b of bars) {
    if (Number.isFinite(b.low) && b.low < minPrice) minPrice = b.low;
    if (Number.isFinite(b.high) && b.high > maxPrice) maxPrice = b.high;
  }

  if (!Number.isFinite(minPrice) || !Number.isFinite(maxPrice) || minPrice <= 0) {
    return null;
  }

  const safeRows = Math.max(6, Math.min(64, Math.round(rowCount)));
  const span = maxPrice - minPrice;
  if (span < 1e-6) {
    let buyVol = 0;
    let sellVol = 0;
    for (const b of bars) {
      const v = b.volume && b.volume > 0 ? b.volume : 1;
      if (b.close >= b.open) buyVol += v;
      else sellVol += v;
    }
    const totalVol = buyVol + sellVol;
    return {
      bins: [
        {
          priceLow: minPrice,
          priceHigh: maxPrice,
          priceMid: Number(minPrice.toFixed(2)),
          buyVol,
          sellVol,
          totalVol,
        },
      ],
      poc: Number(minPrice.toFixed(2)),
      vah: Number(maxPrice.toFixed(2)),
      val: Number(minPrice.toFixed(2)),
      maxTotalVol: totalVol,
      totalVol,
      minPrice,
      maxPrice,
    };
  }

  const binSize = span / safeRows;
  const bins: VolumeProfileBin[] = Array.from({ length: safeRows }, (_, i) => {
    const priceLow = minPrice + i * binSize;
    const priceHigh = priceLow + binSize;
    return {
      priceLow,
      priceHigh,
      priceMid: Number(((priceLow + priceHigh) / 2).toFixed(2)),
      buyVol: 0,
      sellVol: 0,
      totalVol: 0,
    };
  });

  let totalVol = 0;
  for (const b of bars) {
    const vol = b.volume && b.volume > 0 ? b.volume : 1;
    totalVol += vol;
    const startIdx = Math.max(0, Math.min(safeRows - 1, Math.floor((b.low - minPrice) / binSize)));
    const endIdx = Math.max(startIdx, Math.min(safeRows - 1, Math.floor((b.high - minPrice) / binSize)));
    const count = endIdx - startIdx + 1;
    const slice = vol / count;
    const isBuy = b.close >= b.open;
    for (let idx = startIdx; idx <= endIdx; idx++) {
      if (isBuy) bins[idx].buyVol += slice;
      else bins[idx].sellVol += slice;
      bins[idx].totalVol += slice;
    }
  }

  let pocIdx = 0;
  let maxTotalVol = 0;
  for (let i = 0; i < bins.length; i++) {
    if (bins[i].totalVol > maxTotalVol) {
      maxTotalVol = bins[i].totalVol;
      pocIdx = i;
    }
  }

  // 70% Value Area expansion around POC
  let lowIdx = pocIdx;
  let highIdx = pocIdx;
  let vaVol = bins[pocIdx].totalVol;
  const targetVaVol = totalVol * 0.7;

  while (vaVol < targetVaVol && (lowIdx > 0 || highIdx < safeRows - 1)) {
    const upVol = highIdx < safeRows - 1 ? bins[highIdx + 1].totalVol : -1;
    const dnVol = lowIdx > 0 ? bins[lowIdx - 1].totalVol : -1;
    if (upVol >= dnVol && upVol >= 0) {
      highIdx += 1;
      vaVol += bins[highIdx].totalVol;
    } else if (dnVol >= 0) {
      lowIdx -= 1;
      vaVol += bins[lowIdx].totalVol;
    } else {
      break;
    }
  }

  return {
    bins,
    poc: bins[pocIdx].priceMid,
    vah: Number(bins[highIdx].priceHigh.toFixed(2)),
    val: Number(bins[lowIdx].priceLow.toFixed(2)),
    maxTotalVol,
    totalVol,
    minPrice,
    maxPrice,
  };
}

export interface AnchoredVwapPoint {
  index: number;
  timestamp: number;
  vwap: number;
  upper1: number;
  lower1: number;
}

export interface AnchoredVwapSeriesResult {
  anchorIndex: number;
  anchorTimestamp: number;
  points: AnchoredVwapPoint[];
}

export function computeAnchoredVwapSeries(
  bars: ReadonlyArray<{ timestamp: number; high: number; low: number; close: number; volume?: number }>,
  anchorTimestamp: number
): AnchoredVwapSeriesResult | null {
  if (bars.length === 0) return null;

  let anchorIndex = 0;
  let bestDist = Infinity;
  for (let i = 0; i < bars.length; i++) {
    const dist = Math.abs(bars[i].timestamp - anchorTimestamp);
    if (dist < bestDist) {
      bestDist = dist;
      anchorIndex = i;
    }
  }

  let cumPV = 0;
  let cumPV2 = 0;
  let cumVol = 0;
  const points: AnchoredVwapPoint[] = [];

  for (let i = anchorIndex; i < bars.length; i++) {
    const b = bars[i];
    const tp = (b.high + b.low + b.close) / 3;
    const vol = b.volume && b.volume > 0 ? b.volume : 1;
    cumPV += tp * vol;
    cumPV2 += tp * tp * vol;
    cumVol += vol;
    const vwap = cumPV / cumVol;
    const variance = Math.max(0, cumPV2 / cumVol - vwap * vwap);
    const sd = Math.sqrt(variance);
    points.push({
      index: i,
      timestamp: b.timestamp,
      vwap: Number(vwap.toFixed(2)),
      upper1: Number((vwap + sd).toFixed(2)),
      lower1: Number((vwap - sd).toFixed(2)),
    });
  }

  return {
    anchorIndex,
    anchorTimestamp: bars[anchorIndex].timestamp,
    points,
  };
}

/**
 * Returns bar indices where a new trading session (day for intraday, month for daily, year for weekly+) starts.
 */
export function findSessionBreakIndices(
  bars: ReadonlyArray<{ timestamp: number }>,
  mode: 'intraday' | 'daily' | 'weekly'
): number[] {
  if (bars.length < 2) return [];
  const out: number[] = [];

  const keyFor = (ts: number): string => {
    const istIso = new Date(ts + IST_OFFSET_MS).toISOString();
    if (mode === 'intraday') return istIso.slice(0, 10); // YYYY-MM-DD in IST
    if (mode === 'daily') return istIso.slice(0, 7); // YYYY-MM
    return istIso.slice(0, 4); // YYYY
  };

  let prevKey = keyFor(bars[0].timestamp);
  for (let i = 1; i < bars.length; i++) {
    const k = keyFor(bars[i].timestamp);
    if (k !== prevKey) {
      out.push(i);
      prevKey = k;
    }
  }
  return out;
}
