export interface ParsedContractKey {
  ticker: string | null;
  optionType: 'CE' | 'PE' | null;
  strike: number | null;
  expiryDateIst: string | null;
  shortLabel: string | null;
}

export interface IstDateTimeParts {
  dateIst: string;
  timeIst: string; // HH:MM IST
  hhmm: string; // HH:MM
}

export interface MarginAndPnlInput {
  strategyType: 'OPTION_BUY' | 'OPTION_SELL_SPREAD';
  entryOptionPrice: number | null | undefined;
  qty: number | null | undefined;
  gainPct: number | null | undefined;
  strike?: number | null;
  priceKind?: 'OPTION' | 'SPOT' | 'SPOT_ONLY' | null;
}

export interface MarginAndPnlResult {
  marginRequiredInr: number | null;
  notionalInr: number | null;
  pnlInr: number | null;
  isSpotFallback: boolean;
}

export interface CapitalMetricRow {
  id: string;
  dateIst: string;
  status: 'OPEN' | 'CLOSED';
  openedAtIso?: string | null;
  closedAtIso?: string | null;
  entryTimeIst?: string | null;
  exitTimeIst?: string | null;
  marginRequiredInr: number | null;
  pnlInr: number | null;
  gainPct: number | null;
  isSpotFallback?: boolean;
}

export interface DailyCapitalMetrics {
  dateIst: string;
  tradesCount: number;
  openCount: number;
  closedCount: number;
  wins: number;
  losses: number;
  realizedPnlInr: number;
  unrealizedPnlInr: number;
  totalPnlInr: number;
  cumulativeGainPctSum: number;
  realizedGainPctSum: number;
  currentMarginInr: number;
  peakMarginInr: number;
  peakMarginTimeIst: string | null;
  roiOnPeakMarginPct: number;
  realizedRoiOnPeakMarginPct: number;
  skippedSpotFallbackCount: number;
}

const IST_OFFSET_MS = 5.5 * 3600_000;

/**
 * Formats an ISO timestamp or epoch ms into IST date (YYYY-MM-DD) and time (HH:MM IST).
 */
export function formatIstParts(isoOrMs: string | number | null | undefined): IstDateTimeParts | null {
  if (isoOrMs === null || isoOrMs === undefined || isoOrMs === '') return null;
  const ms = typeof isoOrMs === 'number' ? isoOrMs : Date.parse(isoOrMs);
  if (!Number.isFinite(ms)) return null;
  const ist = new Date(ms + IST_OFFSET_MS);
  const dateIst = ist.toISOString().slice(0, 10);
  const hhmm = ist.toISOString().slice(11, 16);
  return { dateIst, hhmm, timeIst: `${hhmm} IST` };
}

export function getTodayIstDateKey(nowMs = Date.now()): string {
  return new Date(nowMs + IST_OFFSET_MS).toISOString().slice(0, 10);
}

/**
 * Formats an expiry date string like "2027-01-25" into compact display "25 Jan".
 */
export function formatShortExpiry(expiryDateIst: string | null | undefined): string {
  if (!expiryDateIst) return '';
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(expiryDateIst.trim());
  if (!m) return expiryDateIst;
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const mo = Number(m[2]);
  return `${Number(m[3])} ${months[mo - 1] ?? m[2]}`;
}

/**
 * Parses contractKey strings like "MARICO|PE|940|2027-01-25" into structured fields.
 */
export function parseContractKey(contractKey?: string | null): ParsedContractKey {
  if (!contractKey || typeof contractKey !== 'string') {
    return { ticker: null, optionType: null, strike: null, expiryDateIst: null, shortLabel: null };
  }
  const parts = contractKey.trim().split('|').map((p) => p.trim());
  if (parts.length < 3) {
    return { ticker: parts[0] || null, optionType: null, strike: null, expiryDateIst: null, shortLabel: null };
  }
  const ticker = parts[0] ? parts[0].toUpperCase() : null;
  const rawType = parts[1]?.toUpperCase();
  const optionType: 'CE' | 'PE' | null = rawType === 'CE' || rawType === 'PE' ? rawType : null;
  const rawStrike = Number(parts[2]);
  const strike = Number.isFinite(rawStrike) && rawStrike > 0 ? rawStrike : null;
  const expiryDateIst = parts[3] && /^\d{4}-\d{2}-\d{2}/.test(parts[3]) ? parts[3].slice(0, 10) : null;
  const shortLabel =
    strike !== null && optionType ? `${strike} ${optionType}` : optionType ? optionType : null;
  return { ticker, optionType, strike, expiryDateIst, shortLabel };
}

/**
 * Formats an INR currency value compactly with Indian numbering (e.g. ₹1,10,945 or -₹4,250).
 */
export function formatInr(amount: number | null | undefined, showSign = false): string {
  if (amount === null || amount === undefined || !Number.isFinite(amount)) return '—';
  const abs = Math.abs(Math.round(amount));
  const formatted = abs.toLocaleString('en-IN');
  if (amount < 0) return `-₹${formatted}`;
  if (showSign && amount > 0) return `+₹${formatted}`;
  return `₹${formatted}`;
}

/**
 * Computes exact margin required and INR P&L for a paper trade.
 * - OPTION_BUY: full premium debit = entryOptionPrice * qty.
 * - OPTION_SELL_SPREAD: estimated SPAN/exposure margin = max(40,000, strike * qty * 0.18).
 * - SPOT / SPOT_ONLY fallback rows return null margin/INR P&L so spot prices never corrupt metrics.
 */
export function computeTradeMarginAndPnl(input: MarginAndPnlInput): MarginAndPnlResult {
  const isSpotFallback = input.priceKind === 'SPOT' || input.priceKind === 'SPOT_ONLY';
  const qty = Number(input.qty ?? 0);
  const entryPx = Number(input.entryOptionPrice ?? 0);
  const gainPct = Number(input.gainPct ?? 0);

  if (isSpotFallback || !Number.isFinite(qty) || qty <= 0) {
    return { marginRequiredInr: null, notionalInr: null, pnlInr: null, isSpotFallback };
  }

  if (input.strategyType === 'OPTION_SELL_SPREAD') {
    const strike = Number(input.strike ?? 0);
    const estRef = strike > 0 ? strike : Math.max(entryPx * 10, 100);
    const marginRequiredInr = Number(Math.max(40_000, estRef * qty * 0.18).toFixed(2));
    const notionalInr = Number((estRef * qty).toFixed(2));
    const pnlInr = Number.isFinite(gainPct) ? Number(((entryPx * qty * gainPct) / 100).toFixed(2)) : 0;
    return { marginRequiredInr, notionalInr, pnlInr, isSpotFallback: false };
  }

  if (!Number.isFinite(entryPx) || entryPx <= 0) {
    return { marginRequiredInr: null, notionalInr: null, pnlInr: null, isSpotFallback: true };
  }

  const marginRequiredInr = Number((entryPx * qty).toFixed(2));
  const pnlInr = Number.isFinite(gainPct) ? Number(((marginRequiredInr * gainPct) / 100).toFixed(2)) : 0;
  return {
    marginRequiredInr,
    notionalInr: marginRequiredInr,
    pnlInr,
    isSpotFallback: false,
  };
}

function resolveEventTimestampMs(
  dateIst: string,
  iso: string | null | undefined,
  hhmmText: string | null | undefined,
  fallbackMs: number,
): number {
  if (iso) {
    const parsed = Date.parse(iso);
    if (Number.isFinite(parsed)) return parsed;
  }
  if (hhmmText) {
    const m = /(\d{2}):(\d{2})/.exec(hhmmText);
    if (m) {
      const utcMs = Date.parse(`${dateIst}T${m[1]}:${m[2]}:00Z`);
      if (Number.isFinite(utcMs)) return utcMs - IST_OFFSET_MS;
    }
  }
  return fallbackMs;
}

/**
 * Event-sweep concurrency calculation for Peak Margin Required on a single IST trading day.
 * Processes exits (-margin) BEFORE entries (+margin) on identical timestamps so freed
 * capital can be reused seamlessly by simultaneous entries.
 */
export function computeDailyCapitalMetrics(
  rows: CapitalMetricRow[],
  targetDateIst: string,
  nowMs = Date.now(),
): DailyCapitalMetrics {
  const dayRows = rows.filter((r) => r.dateIst === targetDateIst);
  let openCount = 0;
  let closedCount = 0;
  let wins = 0;
  let losses = 0;
  let realizedPnlInr = 0;
  let unrealizedPnlInr = 0;
  let cumulativeGainPctSum = 0;
  let realizedGainPctSum = 0;
  let currentMarginInr = 0;
  let skippedSpotFallbackCount = 0;

  const events: Array<{ tsMs: number; delta: number }> = [];

  for (const r of dayRows) {
    const gain = typeof r.gainPct === 'number' && Number.isFinite(r.gainPct) ? r.gainPct : 0;
    cumulativeGainPctSum += gain;

    if (r.status === 'OPEN') {
      openCount += 1;
      if (!r.isSpotFallback && typeof r.pnlInr === 'number' && Number.isFinite(r.pnlInr)) {
        unrealizedPnlInr += r.pnlInr;
      }
      if (!r.isSpotFallback && typeof r.marginRequiredInr === 'number' && r.marginRequiredInr > 0) {
        currentMarginInr += r.marginRequiredInr;
      }
    } else {
      closedCount += 1;
      realizedGainPctSum += gain;
      if (gain > 0) wins += 1;
      else if (gain < 0) losses += 1;
      if (!r.isSpotFallback && typeof r.pnlInr === 'number' && Number.isFinite(r.pnlInr)) {
        realizedPnlInr += r.pnlInr;
      }
    }

    if (r.isSpotFallback || typeof r.marginRequiredInr !== 'number' || r.marginRequiredInr <= 0) {
      skippedSpotFallbackCount += 1;
      continue;
    }

    const openMs = resolveEventTimestampMs(targetDateIst, r.openedAtIso, r.entryTimeIst, nowMs);
    const closeMs =
      r.status === 'CLOSED'
        ? Math.max(openMs, resolveEventTimestampMs(targetDateIst, r.closedAtIso, r.exitTimeIst, openMs + 1000))
        : Math.max(openMs, nowMs);

    events.push({ tsMs: openMs, delta: r.marginRequiredInr });
    events.push({ tsMs: closeMs, delta: -r.marginRequiredInr });
  }

  events.sort((a, b) => {
    if (a.tsMs !== b.tsMs) return a.tsMs - b.tsMs;
    return a.delta - b.delta; // Exits (-margin) run before entries (+margin) on exact ties
  });

  let runningMargin = 0;
  let peakMarginInr = 0;
  let peakMarginTsMs: number | null = null;
  for (const ev of events) {
    runningMargin = Math.max(0, runningMargin + ev.delta);
    if (runningMargin > peakMarginInr) {
      peakMarginInr = runningMargin;
      peakMarginTsMs = ev.tsMs;
    }
  }

  realizedPnlInr = Number(realizedPnlInr.toFixed(2));
  unrealizedPnlInr = Number(unrealizedPnlInr.toFixed(2));
  const totalPnlInr = Number((realizedPnlInr + unrealizedPnlInr).toFixed(2));
  peakMarginInr = Number(peakMarginInr.toFixed(2));
  currentMarginInr = Number(currentMarginInr.toFixed(2));
  cumulativeGainPctSum = Number(cumulativeGainPctSum.toFixed(2));
  realizedGainPctSum = Number(realizedGainPctSum.toFixed(2));

  const roiOnPeakMarginPct =
    peakMarginInr > 0 ? Number(((totalPnlInr / peakMarginInr) * 100).toFixed(2)) : 0;
  const realizedRoiOnPeakMarginPct =
    peakMarginInr > 0 ? Number(((realizedPnlInr / peakMarginInr) * 100).toFixed(2)) : 0;

  return {
    dateIst: targetDateIst,
    tradesCount: dayRows.length,
    openCount,
    closedCount,
    wins,
    losses,
    realizedPnlInr,
    unrealizedPnlInr,
    totalPnlInr,
    cumulativeGainPctSum,
    realizedGainPctSum,
    currentMarginInr,
    peakMarginInr,
    peakMarginTimeIst: peakMarginTsMs ? (formatIstParts(peakMarginTsMs)?.timeIst ?? null) : null,
    roiOnPeakMarginPct,
    realizedRoiOnPeakMarginPct,
    skippedSpotFallbackCount,
  };
}

/**
 * Returns daily capital rollups for all dates present in rows (newest IST date first).
 */
export function buildDailyMetricsSeries(
  rows: CapitalMetricRow[],
  nowMs = Date.now(),
): DailyCapitalMetrics[] {
  const dates = Array.from(new Set(rows.map((r) => r.dateIst).filter(Boolean))).sort().reverse();
  return dates.map((d) => computeDailyCapitalMetrics(rows, d, nowMs));
}

/**
 * Computes running cumulative INR P&L keyed by trade id (chronological oldest -> newest).
 */
export function computeRunningCumulativePnlMap(rows: CapitalMetricRow[]): Record<string, number> {
  const sorted = [...rows].sort((a, b) => {
    const ta = resolveEventTimestampMs(a.dateIst, a.closedAtIso ?? a.openedAtIso, a.exitTimeIst ?? a.entryTimeIst, 0);
    const tb = resolveEventTimestampMs(b.dateIst, b.closedAtIso ?? b.openedAtIso, b.exitTimeIst ?? b.entryTimeIst, 0);
    return ta - tb;
  });
  const out: Record<string, number> = {};
  let running = 0;
  for (const r of sorted) {
    if (!r.isSpotFallback && typeof r.pnlInr === 'number' && Number.isFinite(r.pnlInr)) {
      running = Number((running + r.pnlInr).toFixed(2));
    }
    out[r.id] = running;
  }
  return out;
}

// =============================================================================
// Quant Journal Exit Modes, Discrete Lot Tranches & Exact P&L Math
// (Shared between Primary Auto-Pilot and 15m ORB 5★+ Sleeve — browser+server safe)
// =============================================================================
export type QuantExitMode =
  | 'WHOLE_LOT_TRAIL'
  | 'ALL_AT_T1'
  | 'WHOLE_LOT_T2'
  | 'WHOLE_LOT_T3'
  | 'TWO_STEP'
  | 'EVEN_THIRDS'
  | 'FRONT_LOADED';

export const QUANT_EXIT_MODES: readonly QuantExitMode[] = [
  'WHOLE_LOT_TRAIL',
  'ALL_AT_T1',
  'WHOLE_LOT_T2',
  'WHOLE_LOT_T3',
  'TWO_STEP',
  'EVEN_THIRDS',
  'FRONT_LOADED',
] as const;

export const QUANT_EXIT_MODE_LOTS: Record<QuantExitMode, number> = {
  WHOLE_LOT_TRAIL: 1,
  ALL_AT_T1: 1,
  WHOLE_LOT_T2: 1,
  WHOLE_LOT_T3: 1,
  TWO_STEP: 2,
  EVEN_THIRDS: 3,
  FRONT_LOADED: 10,
};

export const QUANT_EXIT_MODE_LABELS: Record<QuantExitMode, string> = {
  WHOLE_LOT_TRAIL: '1L · Trail SL (BE→T1→T3)',
  ALL_AT_T1: '1L · 100% @ T1',
  WHOLE_LOT_T2: '1L · 100% @ T2 (BE @ T1)',
  WHOLE_LOT_T3: '1L · Hold 100% @ T3',
  TWO_STEP: '2L · 50/50 (T1/T2)',
  EVEN_THIRDS: '3L · 1/3 each (T1/T2/T3)',
  FRONT_LOADED: '10L · 50/30/20 (5/3/2)',
};

export const QUANT_EXIT_MODE_WEIGHTS: Record<QuantExitMode, [number, number, number]> = {
  WHOLE_LOT_TRAIL: [0, 0, 100],
  ALL_AT_T1: [100, 0, 0],
  WHOLE_LOT_T2: [0, 100, 0],
  WHOLE_LOT_T3: [0, 0, 100],
  TWO_STEP: [50, 50, 0],
  EVEN_THIRDS: [33.33, 33.33, 33.34],
  FRONT_LOADED: [50, 30, 20],
};

export interface TrancheLegRecord {
  leg: 'T1' | 'T2' | 'T3' | 'SL' | 'EOD' | 'OPEN';
  lots: number;
  exitPx: number;
  gainPct: number;
  pnlInr: number;
}

export function isQuantExitMode(raw: unknown): raw is QuantExitMode {
  return typeof raw === 'string' && raw in QUANT_EXIT_MODE_LOTS;
}

export function computeDiscreteLotTranches(
  exitMode: QuantExitMode,
  lotMultiplier = 1,
): { totalLots: number; legLots: [number, number, number] } {
  const mult = Math.max(1, Math.min(50, Math.round(Number(lotMultiplier) || 1)));
  switch (exitMode) {
    case 'ALL_AT_T1':
      return { totalLots: 1 * mult, legLots: [1 * mult, 0, 0] };
    case 'WHOLE_LOT_T2':
      return { totalLots: 1 * mult, legLots: [0, 1 * mult, 0] };
    case 'WHOLE_LOT_T3':
    case 'WHOLE_LOT_TRAIL':
      return { totalLots: 1 * mult, legLots: [0, 0, 1 * mult] };
    case 'TWO_STEP':
      return { totalLots: 2 * mult, legLots: [1 * mult, 1 * mult, 0] };
    case 'EVEN_THIRDS':
      return { totalLots: 3 * mult, legLots: [1 * mult, 1 * mult, 1 * mult] };
    case 'FRONT_LOADED':
      return { totalLots: 10 * mult, legLots: [5 * mult, 3 * mult, 2 * mult] };
  }
}

export interface QuantExitSnapshotResult {
  t1Hit: boolean;
  t2Hit: boolean;
  t3Hit: boolean;
  qtyRemainingPct: number;
  lockedBankedPct: number;
  activeSlPct: number; // Number.NEGATIVE_INFINITY when NO SL is active (initialSlPct === 0 and not yet trailed)
  noInitialSl: boolean;
  trailStage: 'INITIAL' | 'BE_LOCKED' | 'T1_LOCKED' | 'T3_COMPLETE';
  closedAtTarget: boolean;
  blendedNetPct: number | null;
}

/**
 * Exact Quant Journal exit-state evaluator supporting all 7 executable modes,
 * SL = 0 (No SL until BE locks), and trailing breakeven fee buffer %.
 */
export function computeQuantExitSnapshot(params: {
  targetsPct: [number, number, number];
  peakGainPct: number;
  exitMode: QuantExitMode;
  beAfterT1: boolean;
  lockT1AfterT2: boolean;
  initialSlPct: number;
  beBufferPct?: number;
  roundTripCostPct: number;
}): QuantExitSnapshotResult {
  const [t1, t2, t3] = params.targetsPct;
  const [w1, w2, w3] = QUANT_EXIT_MODE_WEIGHTS[params.exitMode];
  const noInitialSl = !(params.initialSlPct > 0);
  const safeBePct = Math.min(Math.max(0, Number(params.beBufferPct ?? 0) || 0), Math.max(0, t1 * 0.8));

  let t1Hit = false;
  let t2Hit = false;
  let t3Hit = false;
  let qtyRemainingPct = 100;
  let lockedBankedPct = 0;
  let activeSlPct = noInitialSl ? Number.NEGATIVE_INFINITY : -Math.abs(params.initialSlPct);
  let trailStage: 'INITIAL' | 'BE_LOCKED' | 'T1_LOCKED' | 'T3_COMPLETE' = 'INITIAL';

  const supportsBeAtT1 =
    params.exitMode !== 'WHOLE_LOT_T3' && (params.beAfterT1 || params.exitMode === 'WHOLE_LOT_T2');
  const supportsLockAtT2 =
    params.exitMode !== 'WHOLE_LOT_T3' && params.lockT1AfterT2;

  if (params.peakGainPct >= t1) {
    t1Hit = true;
    qtyRemainingPct = Number(Math.max(0, 100 - w1).toFixed(2));
    lockedBankedPct = Number(((t1 * w1) / 100).toFixed(2));
    if (supportsBeAtT1) {
      activeSlPct = Math.max(activeSlPct, safeBePct);
      trailStage = 'BE_LOCKED';
    }
    if (qtyRemainingPct <= 0.01) {
      const blendedNetPct = Number((lockedBankedPct - params.roundTripCostPct).toFixed(2));
      return {
        t1Hit,
        t2Hit,
        t3Hit,
        qtyRemainingPct: 0,
        lockedBankedPct,
        activeSlPct,
        noInitialSl,
        trailStage: 'T3_COMPLETE',
        closedAtTarget: true,
        blendedNetPct,
      };
    }
  }

  if ((w2 > 0 || params.exitMode === 'WHOLE_LOT_TRAIL') && params.peakGainPct >= t2) {
    t2Hit = true;
    qtyRemainingPct = Number(Math.max(0, 100 - w1 - w2).toFixed(2));
    lockedBankedPct = Number(((t1 * w1 + t2 * w2) / 100).toFixed(2));
    if (supportsLockAtT2) {
      activeSlPct = Math.max(activeSlPct, t1);
      trailStage = 'T1_LOCKED';
    }
    if (qtyRemainingPct <= 0.01) {
      const blendedNetPct = Number((lockedBankedPct - params.roundTripCostPct).toFixed(2));
      return {
        t1Hit,
        t2Hit,
        t3Hit,
        qtyRemainingPct: 0,
        lockedBankedPct,
        activeSlPct,
        noInitialSl,
        trailStage: 'T3_COMPLETE',
        closedAtTarget: true,
        blendedNetPct,
      };
    }
  }

  if (w3 > 0 && params.peakGainPct >= t3) {
    t3Hit = true;
    qtyRemainingPct = 0;
    lockedBankedPct = Number(((t1 * w1 + t2 * w2 + t3 * w3) / 100).toFixed(2));
    const blendedNetPct = Number((lockedBankedPct - params.roundTripCostPct).toFixed(2));
    return {
      t1Hit,
      t2Hit,
      t3Hit,
      qtyRemainingPct: 0,
      lockedBankedPct,
      activeSlPct,
      noInitialSl,
      trailStage: 'T3_COMPLETE',
      closedAtTarget: true,
      blendedNetPct,
    };
  }

  return {
    t1Hit,
    t2Hit,
    t3Hit,
    qtyRemainingPct,
    lockedBankedPct,
    activeSlPct,
    noInitialSl,
    trailStage,
    closedAtTarget: false,
    blendedNetPct: null,
  };
}

/**
 * Evaluates discrete lot-tranche exits and exact INR P&L for a trade given its entry,
 * current/exit price, peak%, targets, SL%, exit mode, lot multiplier, lotSize, and cost%.
 */
export function evaluateQuantTrancheOutcome(params: {
  entryOptionPrice: number;
  currentGrossGainPct: number;
  peakGrossGainPct: number;
  targetsPct: [number, number, number];
  initialSlPct: number;
  exitMode: QuantExitMode;
  lotMultiplier: number;
  lotSize: number;
  beAfterT1: boolean;
  lockT1AfterT2: boolean;
  beBufferPct: number;
  roundTripCostPct: number;
  isUnderlyingClosed?: boolean;
}): {
  status: 'OPEN' | 'CLOSED';
  exitReason: string | null;
  netGainPct: number;
  totalLots: number;
  qty: number;
  marginRequiredInr: number;
  pnlInr: number;
  trancheLegs: TrancheLegRecord[];
  activeSlPct: number | null;
  trailStage: 'INITIAL' | 'BE_LOCKED' | 'T1_LOCKED' | 'T3_COMPLETE';
} {
  const { totalLots, legLots } = computeDiscreteLotTranches(params.exitMode, params.lotMultiplier);
  const qty = Math.max(1, totalLots * Math.max(1, Math.round(params.lotSize)));
  const entry = Math.max(0.01, params.entryOptionPrice);
  const marginRequiredInr = Number((entry * qty).toFixed(2));
  const snap = computeQuantExitSnapshot({
    targetsPct: params.targetsPct,
    peakGainPct: Math.max(params.peakGrossGainPct, params.currentGrossGainPct),
    exitMode: params.exitMode,
    beAfterT1: params.beAfterT1,
    lockT1AfterT2: params.lockT1AfterT2,
    initialSlPct: params.initialSlPct,
    beBufferPct: params.beBufferPct,
    roundTripCostPct: params.roundTripCostPct,
  });

  const [t1, t2, t3] = params.targetsPct;
  const legs: TrancheLegRecord[] = [];
  let bookedLots = 0;

  const pushLeg = (leg: TrancheLegRecord['leg'], lots: number, grossPct: number) => {
    if (lots <= 0) return;
    const legQty = lots * Math.max(1, Math.round(params.lotSize));
    const exitPx = Number((entry * (1 + grossPct / 100)).toFixed(2));
    const netPct = grossPct - params.roundTripCostPct;
    const legPnl = Number(((entry * legQty * netPct) / 100).toFixed(2));
    legs.push({
      leg,
      lots,
      exitPx,
      gainPct: Number(netPct.toFixed(2)),
      pnlInr: legPnl,
    });
    bookedLots += lots;
  };

  if (snap.t1Hit && legLots[0] > 0) pushLeg('T1', legLots[0], t1);
  if (snap.t2Hit && legLots[1] > 0) pushLeg('T2', legLots[1], t2);
  if (snap.t3Hit && legLots[2] > 0) pushLeg('T3', legLots[2], t3);

  const remLots = Math.max(0, totalLots - bookedLots);
  let status: 'OPEN' | 'CLOSED' = 'OPEN';
  let exitReason: string | null = null;

  if (remLots === 0 || snap.closedAtTarget) {
    status = 'CLOSED';
    exitReason = 'T3_COMPLETE';
  } else if (Number.isFinite(snap.activeSlPct) && params.currentGrossGainPct <= snap.activeSlPct) {
    status = 'CLOSED';
    exitReason =
      snap.trailStage === 'INITIAL' ? 'HARD_SL' : snap.trailStage === 'BE_LOCKED' ? 'BE_STOP' : 'T1_LOCK';
    pushLeg('SL', remLots, snap.activeSlPct);
  } else if (params.isUnderlyingClosed) {
    status = 'CLOSED';
    exitReason = 'EOD_MARK';
    pushLeg('EOD', remLots, params.currentGrossGainPct);
  } else {
    pushLeg('OPEN', remLots, params.currentGrossGainPct);
  }

  const pnlInr = Number(legs.reduce((s, l) => s + l.pnlInr, 0).toFixed(2));
  const netGainPct = marginRequiredInr > 0 ? Number(((pnlInr / marginRequiredInr) * 100).toFixed(2)) : 0;

  return {
    status,
    exitReason,
    netGainPct,
    totalLots,
    qty,
    marginRequiredInr,
    pnlInr,
    trancheLegs: legs,
    activeSlPct: Number.isFinite(snap.activeSlPct) ? snap.activeSlPct : null,
    trailStage: snap.trailStage,
  };
}
