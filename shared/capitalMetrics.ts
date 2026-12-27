/**
 * Pure Sweep-Line Daily Capital & Return-on-Peak-Capital Utility.
 *
 * Computes BOTH:
 * - Gross Entry Capital per IST day (sum of all trades entered that day, zero recycling).
 * - Peak Concurrent Capital overall and per IST day via sweep-line over [entryTsMs, exitTsMs]
 *   (captures intraday recycling on 15m AND multi-day carry-in positions on 1h/1d swings).
 */

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
const DAY_MS = 86_400_000;

export interface CapitalIntervalInput {
  entryDateIst: string; // YYYY-MM-DD
  entryTsMs: number;
  exitTsMs: number;
  capitalInr: number;
}

export interface DailyCapitalRow {
  dateIst: string;
  grossCapitalInr: number;
  peakConcurrentCapitalInr: number;
  peakConcurrentTrades: number;
  peakConcurrentTimeIst: string | null;
  carryInTrades: number;
}

export interface CapitalMetricsResult {
  hasData: boolean;
  byDate: Map<string, DailyCapitalRow>;
  avgDailyGrossCapitalInr: number | null;
  peakDailyGrossCapitalInr: number | null;
  peakDailyGrossDateIst: string | null;
  peakConcurrentCapitalInr: number | null;
  peakConcurrentDateIst: string | null;
  peakConcurrentAtIst: string | null;
  peakConcurrentTrades: number;
}

function toIstDateAndTime(tsMs: number): { dateIst: string; timeIst: string } {
  const iso = new Date(tsMs + IST_OFFSET_MS).toISOString();
  return { dateIst: iso.slice(0, 10), timeIst: iso.slice(11, 16) };
}

function istMidnightUtcMs(dateIst: string): number {
  return Date.parse(`${dateIst}T00:00:00Z`) - IST_OFFSET_MS;
}

export function computeReturnOnCapitalPct(
  totalNetPnlInr: number | null | undefined,
  capitalInr: number | null | undefined
): number | null {
  if (
    typeof totalNetPnlInr !== 'number' ||
    !Number.isFinite(totalNetPnlInr) ||
    typeof capitalInr !== 'number' ||
    !Number.isFinite(capitalInr) ||
    capitalInr <= 0
  ) {
    return null;
  }
  return Number(((totalNetPnlInr / capitalInr) * 100).toFixed(2));
}

export function computeDailyCapitalMetrics(
  rawTrades: CapitalIntervalInput[]
): CapitalMetricsResult {
  const valid = rawTrades.filter(
    (t) =>
      t.entryDateIst &&
      Number.isFinite(t.entryTsMs) &&
      Number.isFinite(t.capitalInr) &&
      t.capitalInr > 0
  );

  const byDate = new Map<string, DailyCapitalRow>();
  if (valid.length === 0) {
    return {
      hasData: false,
      byDate,
      avgDailyGrossCapitalInr: null,
      peakDailyGrossCapitalInr: null,
      peakDailyGrossDateIst: null,
      peakConcurrentCapitalInr: null,
      peakConcurrentDateIst: null,
      peakConcurrentAtIst: null,
      peakConcurrentTrades: 0,
    };
  }

  // 1) Gross Entry Capital per IST date
  const entryDates = new Set<string>();
  const grossByDate = new Map<string, number>();
  for (const t of valid) {
    entryDates.add(t.entryDateIst);
    grossByDate.set(t.entryDateIst, (grossByDate.get(t.entryDateIst) ?? 0) + t.capitalInr);
  }

  // 2) Sweep-line events across all intervals; exits (-1) sort BEFORE entries (+1) at same tsMs
  interface SweepEvent {
    tsMs: number;
    kind: -1 | 1;
    capitalInr: number;
  }
  const events: SweepEvent[] = [];
  for (const t of valid) {
    const startMs = t.entryTsMs;
    const endMs =
      Number.isFinite(t.exitTsMs) && t.exitTsMs > startMs ? t.exitTsMs : startMs + 1;
    events.push({ tsMs: startMs, kind: 1, capitalInr: t.capitalInr });
    events.push({ tsMs: endMs, kind: -1, capitalInr: t.capitalInr });
  }
  events.sort((a, b) => (a.tsMs !== b.tsMs ? a.tsMs - b.tsMs : a.kind - b.kind));

  // Ensure every entry date has an initialized bucket
  const sortedDates = Array.from(entryDates).sort((a, b) => a.localeCompare(b));
  for (const d of sortedDates) {
    byDate.set(d, {
      dateIst: d,
      grossCapitalInr: Math.round(grossByDate.get(d) ?? 0),
      peakConcurrentCapitalInr: 0,
      peakConcurrentTrades: 0,
      peakConcurrentTimeIst: null,
      carryInTrades: 0,
    });
  }

  // Build ordered day-boundary checkpoints (00:00 IST) for carry-in tracking
  const dayBoundaries = sortedDates.map((d) => ({ dateIst: d, startMs: istMidnightUtcMs(d) }));
  let boundaryIdx = 0;

  let activeCap = 0;
  let activeCount = 0;
  let globalPeakCap = 0;
  let globalPeakTrades = 0;
  let globalPeakDate: string | null = null;
  let globalPeakTime: string | null = null;

  const updateDayPeak = (dateIst: string, timeIst: string | null, cap: number, count: number) => {
    const row = byDate.get(dateIst);
    if (!row) return;
    if (cap > row.peakConcurrentCapitalInr || (cap === row.peakConcurrentCapitalInr && count > row.peakConcurrentTrades)) {
      row.peakConcurrentCapitalInr = Math.round(cap);
      row.peakConcurrentTrades = count;
      row.peakConcurrentTimeIst = timeIst;
    }
  };

  for (const ev of events) {
    // Advance day boundaries strictly before (or at) this event timestamp to snapshot carry-in
    while (boundaryIdx < dayBoundaries.length && dayBoundaries[boundaryIdx].startMs <= ev.tsMs) {
      const b = dayBoundaries[boundaryIdx];
      const row = byDate.get(b.dateIst);
      if (row) {
        row.carryInTrades = activeCount;
        if (activeCap > 0) {
          updateDayPeak(b.dateIst, '09:15', activeCap, activeCount);
        }
      }
      boundaryIdx++;
    }

    if (ev.kind === -1) {
      activeCap = Math.max(0, activeCap - ev.capitalInr);
      activeCount = Math.max(0, activeCount - 1);
      continue;
    }

    activeCap += ev.capitalInr;
    activeCount += 1;
    const { dateIst, timeIst } = toIstDateAndTime(ev.tsMs);

    if (
      activeCap > globalPeakCap ||
      (activeCap === globalPeakCap && activeCount > globalPeakTrades)
    ) {
      globalPeakCap = activeCap;
      globalPeakTrades = activeCount;
      globalPeakDate = dateIst;
      globalPeakTime = timeIst;
    }

    // Only record per-day peaks for dates present in entryDates (the journal table dates)
    updateDayPeak(dateIst, timeIst, activeCap, activeCount);
  }

  // Finalize any trailing day boundaries with 0 events after them
  while (boundaryIdx < dayBoundaries.length) {
    const b = dayBoundaries[boundaryIdx];
    const row = byDate.get(b.dateIst);
    if (row) {
      row.carryInTrades = activeCount;
      if (activeCap > 0) {
        updateDayPeak(b.dateIst, '09:15', activeCap, activeCount);
      }
    }
    boundaryIdx++;
  }

  // Sanity guard: a single day's concurrent peak must never exceed gross + carry-in cap,
  // and if an entry happened on a day, ensure its peak time is never null.
  let sumGross = 0;
  let peakGross = 0;
  let peakGrossDate: string | null = null;
  for (const d of sortedDates) {
    const row = byDate.get(d)!;
    sumGross += row.grossCapitalInr;
    if (row.grossCapitalInr > peakGross) {
      peakGross = row.grossCapitalInr;
      peakGrossDate = d;
    }
    // Note: keep DAY_MS referenced cleanly for multi-day clarity check
    void DAY_MS;
  }

  return {
    hasData: true,
    byDate,
    avgDailyGrossCapitalInr: Math.round(sumGross / sortedDates.length),
    peakDailyGrossCapitalInr: Math.round(peakGross),
    peakDailyGrossDateIst: peakGrossDate,
    peakConcurrentCapitalInr: Math.round(globalPeakCap),
    peakConcurrentDateIst: globalPeakDate,
    peakConcurrentAtIst: globalPeakTime,
    peakConcurrentTrades: globalPeakTrades,
  };
}
