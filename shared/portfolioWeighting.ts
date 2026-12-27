/**
 * Pure trade-count-weighted daily compounding & equity-curve engine (VectorEdge).
 *
 * Eliminates the classic equal-weight daily basket sign-flip bug where a 1-trade
 * day (-19.2%) gets 74× more per-trade weight than a 74-trade day (+2.7%).
 */

export type WeightingMode =
  | 'TRADE_WEIGHTED_DAILY' // w = 1 / maxN per trade; dayRet = sum(r_i) / maxN (default, sign-faithful, <=100% deployed)
  | 'FIXED_SLOT_PCT'       // w = slotPct / 100 per trade
  | 'FIXED_RISK_PCT'       // w = riskPct / slPct per trade (uses rMultiple)
  | 'EQ_WT_DAILY';         // legacy 1 / n_d per trade (kept for audit comparison)

export const WEIGHTING_MODE_LABELS: Record<WeightingMode, string> = {
  TRADE_WEIGHTED_DAILY: 'Trade-Wt Daily (÷maxN)',
  FIXED_SLOT_PCT: 'Fixed Slot %',
  FIXED_RISK_PCT: 'Fixed Risk %',
  EQ_WT_DAILY: 'Legacy Eq-Wt Daily',
};

export interface DailyBucketInput {
  dateIst: string;
  tradeRetsPct: number[];
  /** Optional per-trade R-multiples (aligned with tradeRetsPct) for FIXED_RISK_PCT mode. */
  tradeRMultiples?: number[];
}

export interface WeightedDayResult {
  dateIst: string;
  trades: number;
  dayWeightPct: number;       // % of peak-day capacity used (n_d / maxN * 100)
  avgTradePct: number;        // mean(r_i) on day d
  weightedDayRetPct: number;  // actual portfolio % return on day d
  cumAdditivePct: number;     // additive sum of weightedDayRetPct
  cumCompoundedPct: number;   // (∏(1 + weightedDayRetPct/100) - 1) * 100
  drawdownPct: number;        // geometric peak-to-trough % (>= 0)
}

export interface WeightedCurveResult {
  mode: WeightingMode;
  maxTradesInDay: number;
  slotWeightPct: number;      // effective % per trade in TRADE_WEIGHTED_DAILY (100 / maxN) or FIXED_SLOT_PCT
  totalWeightedDays: number;  // sum(n_d / maxN)
  totalAdditivePct: number;
  totalCompoundedPct: number;
  maxDrawdownPct: number;
  sharpeRatio: number | null;
  sortinoRatio: number | null;
  calmarRatio: number;
  days: WeightedDayResult[];  // ascending by dateIst
}

export function normalizeWeightingMode(raw?: string | null): WeightingMode {
  const up = String(raw ?? '').trim().toUpperCase();
  if (up === 'FIXED_SLOT_PCT' || up === 'FIXED_RISK_PCT' || up === 'EQ_WT_DAILY') {
    return up;
  }
  return 'TRADE_WEIGHTED_DAILY';
}

function r2(n: number): number {
  return Number(n.toFixed(2));
}

export function computeWeightedDailyCurve(
  buckets: DailyBucketInput[],
  opts?: {
    mode?: WeightingMode;
    slotPct?: number;
    riskPct?: number;
    minDaysForRatios?: number;
  }
): WeightedCurveResult {
  const mode: WeightingMode = opts?.mode ?? 'TRADE_WEIGHTED_DAILY';
  const slotPct = Math.max(0.5, Math.min(100, Number.isFinite(opts?.slotPct) ? Number(opts?.slotPct) : 10));
  const riskPct = Math.max(0.1, Math.min(10, Number.isFinite(opts?.riskPct) ? Number(opts?.riskPct) : 1));
  const minDaysForRatios = opts?.minDaysForRatios ?? 10;

  const sorted = [...buckets]
    .filter((b) => b.tradeRetsPct.length > 0)
    .sort((a, b) => a.dateIst.localeCompare(b.dateIst));

  if (sorted.length === 0) {
    return {
      mode,
      maxTradesInDay: 0,
      slotWeightPct: 0,
      totalWeightedDays: 0,
      totalAdditivePct: 0,
      totalCompoundedPct: 0,
      maxDrawdownPct: 0,
      sharpeRatio: null,
      sortinoRatio: null,
      calmarRatio: 0,
      days: [],
    };
  }

  const maxTradesInDay = Math.max(1, ...sorted.map((b) => b.tradeRetsPct.length));
  const effectiveSlotWeightPct =
    mode === 'TRADE_WEIGHTED_DAILY'
      ? Number((100 / maxTradesInDay).toFixed(2))
      : mode === 'FIXED_SLOT_PCT'
      ? r2(slotPct)
      : mode === 'FIXED_RISK_PCT'
      ? r2(riskPct)
      : 100;

  let cumAdd = 0;
  let eq = 1;
  let peakEq = 1;
  let maxDd = 0;
  let totalWeightedDays = 0;
  const dailyRets: number[] = [];
  const days: WeightedDayResult[] = [];

  for (const b of sorted) {
    const n = b.tradeRetsPct.length;
    const sumRet = b.tradeRetsPct.reduce((a, v) => a + v, 0);
    const avgTrade = sumRet / n;
    const dayWeightPct = (n / maxTradesInDay) * 100;
    totalWeightedDays += n / maxTradesInDay;

    let dayRet: number;
    if (mode === 'EQ_WT_DAILY') {
      dayRet = avgTrade;
    } else if (mode === 'FIXED_SLOT_PCT') {
      dayRet = sumRet * (slotPct / 100);
    } else if (mode === 'FIXED_RISK_PCT') {
      const rs =
        b.tradeRMultiples && b.tradeRMultiples.length === n
          ? b.tradeRMultiples
          : b.tradeRetsPct.map((v) => v / 10);
      dayRet = rs.reduce((a, r) => a + r * riskPct, 0);
    } else {
      // TRADE_WEIGHTED_DAILY: fixed equal weight 1/maxN per trade, idle cash = 0%
      dayRet = sumRet / maxTradesInDay;
    }

    // Clamp single-day portfolio floor at -95% to avoid negative equity math in aggressive fixed-slot stress tests
    const clampedDayRet = Math.max(-95, dayRet);
    dailyRets.push(clampedDayRet);
    cumAdd += clampedDayRet;
    eq *= 1 + clampedDayRet / 100;
    if (eq > peakEq) peakEq = eq;
    const ddPct = peakEq > 0 ? ((peakEq - eq) / peakEq) * 100 : 0;
    if (ddPct > maxDd) maxDd = ddPct;

    days.push({
      dateIst: b.dateIst,
      trades: n,
      dayWeightPct: Number(dayWeightPct.toFixed(1)),
      avgTradePct: r2(avgTrade),
      weightedDayRetPct: r2(clampedDayRet),
      cumAdditivePct: r2(cumAdd),
      cumCompoundedPct: r2((eq - 1) * 100),
      drawdownPct: r2(ddPct),
    });
  }

  const totalCompoundedPct = r2((eq - 1) * 100);
  const dMean = dailyRets.reduce((a, v) => a + v, 0) / dailyRets.length;
  const dVar =
    dailyRets.length > 1
      ? dailyRets.reduce((a, v) => a + (v - dMean) ** 2, 0) / (dailyRets.length - 1)
      : 0;
  const dStd = Math.sqrt(dVar);
  const downVar = dailyRets.reduce((a, v) => a + Math.min(0, v) ** 2, 0) / dailyRets.length;
  const downStd = Math.sqrt(downVar);

  const enoughDays = dailyRets.length >= minDaysForRatios;
  const sharpeRatio = enoughDays && dStd > 1e-6 ? r2((dMean / dStd) * Math.sqrt(252)) : null;
  const sortinoRatio = enoughDays && downStd > 1e-6 ? r2((dMean / downStd) * Math.sqrt(252)) : null;
  const calmarRatio = maxDd > 0 ? r2(totalCompoundedPct / maxDd) : totalCompoundedPct > 0 ? 99.9 : 0;

  return {
    mode,
    maxTradesInDay,
    slotWeightPct: effectiveSlotWeightPct,
    totalWeightedDays: Number(totalWeightedDays.toFixed(2)),
    totalAdditivePct: r2(cumAdd),
    totalCompoundedPct,
    maxDrawdownPct: r2(maxDd),
    sharpeRatio,
    sortinoRatio,
    calmarRatio,
    days,
  };
}
