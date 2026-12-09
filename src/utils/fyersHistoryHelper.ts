import type { ChartInterval, ChartOhlcvBar } from '../types/market.ts';
import { toCanonicalFyersWsSymbol } from './liveTickBarUpdater.ts';

const IST_OFFSET_MS = 330 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

export interface FyersHistoryChunk {
  rangeFrom: string; // YYYY-MM-DD (IST)
  rangeTo: string; // YYYY-MM-DD (IST)
}

export interface FyersHistoryPlan {
  fyersSymbol: string;
  fyersResolution: string;
  isIntraday: boolean;
  bucketMinutes?: number;
  aggregateTo: 'week' | 'month' | null;
  chunks: FyersHistoryChunk[];
}

function toIstDateIso(ms: number): string {
  return new Date(ms + IST_OFFSET_MS).toISOString().slice(0, 10);
}

function parseRangeDays(range: string | undefined, fallbackDays: number): number {
  switch (range) {
    case '1d':
      return 2;
    case '5d':
      return 6;
    case '1mo':
      return 30;
    case '59d':
      return 59;
    case '3mo':
    case '90d':
      return 90;
    case '6mo':
    case '180d':
      return 180;
    case '1y':
      return 360;
    case '2y':
      return 700;
    case '3y':
    case '5y':
    case '10y':
    case 'max':
      return 1050;
    default:
      return fallbackDays;
  }
}

export function buildFyersHistoryPlan(
  symbol: string,
  interval: ChartInterval,
  requestedRange?: string,
  nowMs = Date.now()
): FyersHistoryPlan | null {
  const fyersSymbol = toCanonicalFyersWsSymbol(symbol);
  if (!fyersSymbol) return null;

  let fyersResolution = 'D';
  let isIntraday = false;
  let defaultDays = 700;
  let maxDaysPerChunk = 350;
  let bucketMinutes: number | undefined;
  let aggregateTo: 'week' | 'month' | null = null;

  switch (interval) {
    case '1m':
      fyersResolution = '1';
      isIntraday = true;
      defaultDays = 5;
      maxDaysPerChunk = 90;
      break;
    case '3m':
      fyersResolution = '3';
      isIntraday = true;
      defaultDays = 7;
      maxDaysPerChunk = 90;
      break;
    case '5m':
      fyersResolution = '5';
      isIntraday = true;
      defaultDays = 30;
      maxDaysPerChunk = 90;
      break;
    case '15m':
      fyersResolution = '15';
      isIntraday = true;
      defaultDays = 30;
      maxDaysPerChunk = 90;
      break;
    case '30m':
      fyersResolution = '30';
      isIntraday = true;
      defaultDays = 30;
      maxDaysPerChunk = 90;
      break;
    case '75m':
      fyersResolution = '15';
      isIntraday = true;
      defaultDays = 30;
      maxDaysPerChunk = 90;
      bucketMinutes = 75;
      break;
    case '1h':
      fyersResolution = '60';
      isIntraday = true;
      defaultDays = 90;
      maxDaysPerChunk = 90;
      break;
    case '2h':
      fyersResolution = '60';
      isIntraday = true;
      defaultDays = 90;
      maxDaysPerChunk = 90;
      bucketMinutes = 120;
      break;
    case '4h':
      fyersResolution = '60';
      isIntraday = true;
      defaultDays = 180;
      maxDaysPerChunk = 90;
      bucketMinutes = 240;
      break;
    case '1w':
      fyersResolution = 'D';
      isIntraday = false;
      defaultDays = 1050;
      maxDaysPerChunk = 350;
      aggregateTo = 'week';
      break;
    case '1M':
      fyersResolution = 'D';
      isIntraday = false;
      defaultDays = 1400;
      maxDaysPerChunk = 350;
      aggregateTo = 'month';
      break;
    case '1d':
    default:
      fyersResolution = 'D';
      isIntraday = false;
      defaultDays = 700;
      maxDaysPerChunk = 350;
      break;
  }

  const requestedDays = parseRangeDays(requestedRange, defaultDays);
  // Intraday Fyers history is capped at 100d per request; keep max 2 chunks (<= 180d) for intraday and max 4 chunks for daily+
  const maxTotalDays = isIntraday ? 180 : 1400;
  const totalDays = Math.max(2, Math.min(maxTotalDays, requestedDays));

  const chunks: FyersHistoryChunk[] = [];
  let cursorEndMs = nowMs;
  let remainingDays = totalDays;

  while (remainingDays > 0 && chunks.length < 4) {
    const span = Math.min(maxDaysPerChunk, remainingDays);
    const chunkStartMs = cursorEndMs - span * DAY_MS;
    chunks.unshift({
      rangeFrom: toIstDateIso(chunkStartMs),
      rangeTo: toIstDateIso(cursorEndMs),
    });
    cursorEndMs = chunkStartMs - DAY_MS;
    remainingDays -= span + 1;
  }

  return {
    fyersSymbol,
    fyersResolution,
    isIntraday,
    ...(bucketMinutes ? { bucketMinutes } : {}),
    aggregateTo,
    chunks,
  };
}

export function aggregateDailyBarsToPeriod(
  bars: ReadonlyArray<ChartOhlcvBar>,
  period: 'week' | 'month'
): ChartOhlcvBar[] {
  if (bars.length === 0) return [];
  const sorted = [...bars].sort((a, b) => a.timestamp - b.timestamp);
  const grouped = new Map<string, ChartOhlcvBar>();

  for (const bar of sorted) {
    const d = new Date(bar.timestamp + IST_OFFSET_MS);
    let key: string;
    if (period === 'month') {
      key = d.toISOString().slice(0, 7);
    } else {
      const temp = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
      const dayNum = temp.getUTCDay() || 7;
      temp.setUTCDate(temp.getUTCDate() - (dayNum - 1));
      key = temp.toISOString().slice(0, 10);
    }

    const existing = grouped.get(key);
    if (!existing) {
      grouped.set(key, { ...bar });
    } else {
      existing.high = Math.max(existing.high, bar.high);
      existing.low = Math.min(existing.low, bar.low);
      existing.close = bar.close;
      existing.volume = Math.round((existing.volume || 0) + (bar.volume || 0));
    }
  }

  return Array.from(grouped.values()).sort((a, b) => a.timestamp - b.timestamp);
}
