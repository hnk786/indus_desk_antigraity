import { getIstClockNow, NSE_TRADING_HOLIDAYS } from './nseMarketClock.ts';
import { resolveNearestAtmUpstoxFoContract } from './fnoInstrumentResolver.ts';

export interface ActiveExpiryCycle {
  seriesId: string;
  expiryDateIst: string; // e.g. "2026-12-29"
  prevExpiryDateIst: string; // e.g. "2026-11-23"
  firstTradingDayIst: string; // e.g. "2026-11-25"
  endDateIst: string; // min(todayIst, expiryDateIst)
  tradingDays: string[]; // all weekday non-holiday dates from firstTradingDayIst..endDateIst
}

function parseUtcDate(iso: string): Date {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, (m || 1) - 1, d || 1));
}

function formatUtcDate(dt: Date): string {
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(
    dt.getUTCDate()
  ).padStart(2, '0')}`;
}

function isTradingDayUtc(dt: Date): boolean {
  const dow = dt.getUTCDay();
  if (dow === 0 || dow === 6) return false;
  return !NSE_TRADING_HOLIDAYS.has(formatUtcDate(dt));
}

/**
 * Computes the last Tuesday of the previous calendar month relative to `activeExpiryIso`,
 * shifting backward across weekends and NSE trading holidays (matching NSE monthly expiry rules).
 */
export function getPreviousMonthlyExpiryIst(activeExpiryIso: string): string {
  const ref = parseUtcDate(activeExpiryIso);
  // Last day of previous month
  const dt = new Date(Date.UTC(ref.getUTCFullYear(), ref.getUTCMonth(), 0));
  // Step backward to last Tuesday (UTC day === 2)
  while (dt.getUTCDay() !== 2) {
    dt.setUTCDate(dt.getUTCDate() - 1);
  }
  // If holiday or weekend, shift backward to prior trading day
  while (!isTradingDayUtc(dt)) {
    dt.setUTCDate(dt.getUTCDate() - 1);
  }
  return formatUtcDate(dt);
}

/**
 * Returns the first weekday non-holiday strictly AFTER `prevExpiryIso`.
 */
export function getFirstTradingDayAfterIst(prevExpiryIso: string): string {
  const dt = parseUtcDate(prevExpiryIso);
  dt.setUTCDate(dt.getUTCDate() + 1);
  while (!isTradingDayUtc(dt)) {
    dt.setUTCDate(dt.getUTCDate() + 1);
  }
  return formatUtcDate(dt);
}

export function listTradingDaysInRangeIst(startIso: string, endIso: string): string[] {
  if (!startIso || !endIso || startIso > endIso) return [];
  const out: string[] = [];
  const dt = parseUtcDate(startIso);
  const end = parseUtcDate(endIso);
  while (dt.getTime() <= end.getTime()) {
    if (isTradingDayUtc(dt)) {
      out.push(formatUtcDate(dt));
    }
    dt.setUTCDate(dt.getUTCDate() + 1);
  }
  return out;
}

export function buildExpiryCycleFromDates(
  expiryDateIst: string,
  nowMs = Date.now()
): ActiveExpiryCycle {
  const prevExpiryDateIst = getPreviousMonthlyExpiryIst(expiryDateIst);
  const firstTradingDayIst = getFirstTradingDayAfterIst(prevExpiryDateIst);
  const todayIst = getIstClockNow(nowMs).dateKey;
  const endDateIst = todayIst < expiryDateIst ? todayIst : expiryDateIst;
  const tradingDays = listTradingDaysInRangeIst(firstTradingDayIst, endDateIst);
  return {
    seriesId: `NSE_STK_${expiryDateIst}`,
    expiryDateIst,
    prevExpiryDateIst,
    firstTradingDayIst,
    endDateIst,
    tradingDays,
  };
}

/**
 * Resolves the active monthly NSE stock expiry cycle straight from the Upstox F&O master
 * (using RELIANCE as the canonical monthly stock-expiry anchor), falling back to calendar math
 * only if the master file is unavailable.
 */
let cachedCycle: { dateKey: string; expiresAtMs: number; cycle: ActiveExpiryCycle } | null = null;
const CYCLE_CACHE_TTL_MS = 60 * 60_000;

export async function resolveActiveStockExpiryCycle(nowMs = Date.now()): Promise<ActiveExpiryCycle> {
  const dateKey = getIstClockNow(nowMs).dateKey;
  if (cachedCycle && cachedCycle.dateKey === dateKey && nowMs < cachedCycle.expiresAtMs) {
    return cachedCycle.cycle;
  }

  let expiryDateIst: string | null = null;
  try {
    const meta = await resolveNearestAtmUpstoxFoContract({
      underlying: 'RELIANCE',
      instrument: 'CE',
      spotPrice: 1300,
    });
    if (meta?.expiryDate && /^\d{4}-\d{2}-\d{2}$/.test(meta.expiryDate)) {
      expiryDateIst = meta.expiryDate;
    }
  } catch {
    // Fallback below
  }

  if (!expiryDateIst) {
    const today = getIstClockNow(nowMs).dateKey;
    const base = parseUtcDate(today);
    const lastDay = new Date(Date.UTC(base.getUTCFullYear(), base.getUTCMonth() + 1, 0));
    while (lastDay.getUTCDay() !== 2) {
      lastDay.setUTCDate(lastDay.getUTCDate() - 1);
    }
    while (!isTradingDayUtc(lastDay)) {
      lastDay.setUTCDate(lastDay.getUTCDate() - 1);
    }
    const candidate = formatUtcDate(lastDay);
    if (candidate >= today) {
      expiryDateIst = candidate;
    } else {
      const nextLast = new Date(Date.UTC(base.getUTCFullYear(), base.getUTCMonth() + 2, 0));
      while (nextLast.getUTCDay() !== 2) {
        nextLast.setUTCDate(nextLast.getUTCDate() - 1);
      }
      while (!isTradingDayUtc(nextLast)) {
        nextLast.setUTCDate(nextLast.getUTCDate() - 1);
      }
      expiryDateIst = formatUtcDate(nextLast);
    }
  }

  const cycle = buildExpiryCycleFromDates(expiryDateIst, nowMs);
  cachedCycle = { dateKey, expiresAtMs: nowMs + CYCLE_CACHE_TTL_MS, cycle };
  return cycle;
}
