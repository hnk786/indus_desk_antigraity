/**
 * Shared read-time Near-Month Futures batch enricher (0 broker API calls).
 * Memoizes futures_bars per (contractKey, interval) for each request batch so
 * enriching 500–2,500 trades completes in tens of milliseconds.
 */
import {
  getFuturesWarehouseDb,
  type FuturesBarRow,
  type FuturesContractRow,
  type FuturesInterval,
} from '../db/futuresWarehouseDb.ts';
import {
  computeNearMonthFuturesSnapshot,
  normalizeFuturesInterval,
  type NearMonthFuturesSnapshot,
} from '../engines/futuresTradeSnapshotEngine.ts';
import type { FuturesTargetMode, TargetTriple } from '../../shared/quantTargetPresets.ts';

export interface FuturesEnrichableItem {
  id: string;
  ticker: string;
  timeframe?: string;
  side: 'LONG' | 'SHORT';
  status?: string;
  entryDateIst: string;
  entryTimestampMs: number;
  exitTimestampMs?: number | null;
  isFnoEligible?: boolean;
}

export interface FuturesEnrichOptions {
  targetMode?: FuturesTargetMode;
  slPctOverride?: number;
  targetsPctOverride?: TargetTriple;
  slippageBpsPerSide?: number;
  marginPctOverride?: number;
  beBufferPct?: number;
  customDbPath?: string;
}

export interface FuturesAggregateSummary {
  futLiveCount: number;
  futAwaitingCount: number;
  avgFutCurrPct: number | null;
  avgFutPeakPct: number | null;
  avgFutMarginCurrPct: number | null;
  avgFutMarginPeakPct: number | null;
  futWinRatePct: number | null;
  t1HitRatePct: number | null;
  t2HitRatePct: number | null;
  t3HitRatePct: number | null;
  avgMarginInr: number | null;
  avgChargesInr: number | null;
  avgMfeCapturePct: number | null;
  totalNetPnlInr: number | null;
}

export function createFuturesLookupContext(customDbPath?: string) {
  const db = getFuturesWarehouseDb(customDbPath);
  const nearContracts = db.listContracts({ activeOnly: true, seriesRank: 'NEAR' });
  const nearByTicker = new Map<string, FuturesContractRow>();
  for (const c of nearContracts) {
    nearByTicker.set(c.underlying.toUpperCase(), c);
  }
  const barsMemo = new Map<string, FuturesBarRow[]>();
  const getBars = (contractKey: string, interval: FuturesInterval): FuturesBarRow[] => {
    const k = `${contractKey}|${interval}`;
    let cached = barsMemo.get(k);
    if (!cached) {
      cached = db.getBars({ contractKey, interval });
      barsMemo.set(k, cached);
    }
    return cached;
  };
  return { nearByTicker, getBars };
}

export function enrichTradesWithNearFutures(
  items: FuturesEnrichableItem[],
  optsOrDbPath?: string | FuturesEnrichOptions
): Map<string, NearMonthFuturesSnapshot> {
  const opts: FuturesEnrichOptions =
    typeof optsOrDbPath === 'string' ? { customDbPath: optsOrDbPath } : optsOrDbPath ?? {};
  const out = new Map<string, NearMonthFuturesSnapshot>();
  if (items.length === 0) return out;
  try {
    const ctx = createFuturesLookupContext(opts.customDbPath);
    for (const item of items) {
      const ticker = String(item.ticker ?? '').toUpperCase();
      const contract = ctx.nearByTicker.get(ticker) ?? null;
      const interval = normalizeFuturesInterval(item.timeframe);
      const bars = contract ? ctx.getBars(contract.contractKey, interval) : [];
      const intradayBars15m =
        contract && interval === '1d' ? ctx.getBars(contract.contractKey, '15m') : undefined;
      const snap = computeNearMonthFuturesSnapshot({
        trade: {
          side: item.side,
          status: item.status,
          entryDateIst: item.entryDateIst,
          entryTimestampMs: item.entryTimestampMs,
          exitTimestampMs: item.exitTimestampMs,
          timeframe: item.timeframe,
        },
        contract,
        bars,
        isFnoEligible: item.isFnoEligible ?? Boolean(contract),
        targetMode: opts.targetMode,
        slPctOverride: opts.slPctOverride,
        targetsPctOverride: opts.targetsPctOverride,
        slippageBpsPerSide: opts.slippageBpsPerSide,
        marginPctOverride: opts.marginPctOverride,
        beBufferPct: opts.beBufferPct,
        intradayBars15m,
      });
      out.set(item.id, snap);
    }
  } catch {
    // non-fatal if futures_warehouse.db unavailable
  }
  return out;
}

export function computeFuturesAggregateSummary(
  snapshots: Array<NearMonthFuturesSnapshot | null | undefined>
): FuturesAggregateSummary {
  const live = snapshots.filter(
    (s): s is NearMonthFuturesSnapshot =>
      Boolean(s && s.futPriceStatus === 'LIVE' && s.closingReason !== 'PENDING_NEXT_BAR')
  );
  const awaiting = snapshots.filter(
    (s) => s?.futPriceStatus === 'AWAITING_FUT_BARS' || s?.closingReason === 'PENDING_NEXT_BAR'
  ).length;
  if (live.length === 0) {
    return {
      futLiveCount: 0,
      futAwaitingCount: awaiting,
      avgFutCurrPct: null,
      avgFutPeakPct: null,
      avgFutMarginCurrPct: null,
      avgFutMarginPeakPct: null,
      futWinRatePct: null,
      t1HitRatePct: null,
      t2HitRatePct: null,
      t3HitRatePct: null,
      avgMarginInr: null,
      avgChargesInr: null,
      avgMfeCapturePct: null,
      totalNetPnlInr: null,
    };
  }
  const avg = (vals: number[]) =>
    vals.length > 0 ? Number((vals.reduce((a, b) => a + b, 0) / vals.length).toFixed(2)) : null;

  const curr = live.map((s) => s.futCurrentGainPct).filter((v): v is number => v !== null);
  const peak = live.map((s) => s.futPeakGainPct).filter((v): v is number => v !== null);
  const mCurr = live.map((s) => s.netMarginRetPct ?? s.futMarginCurrentPct).filter((v): v is number => v !== null);
  const mPeak = live.map((s) => s.futMarginPeakPct).filter((v): v is number => v !== null);
  const margins = live.map((s) => s.estMarginInr).filter((v): v is number => v !== null);
  const charges = live.map((s) => s.chargesInr).filter((v): v is number => v !== null);
  const captures = live.map((s) => s.mfeCapturePct).filter((v): v is number => v !== null);
  const nets = live.map((s) => s.netPnlPerLotInr).filter((v): v is number => v !== null);
  const wins = nets.filter((v) => v > 0).length;

  return {
    futLiveCount: live.length,
    futAwaitingCount: awaiting,
    avgFutCurrPct: avg(curr),
    avgFutPeakPct: avg(peak),
    avgFutMarginCurrPct: avg(mCurr),
    avgFutMarginPeakPct: avg(mPeak),
    futWinRatePct: nets.length > 0 ? Number(((wins / nets.length) * 100).toFixed(1)) : null,
    t1HitRatePct: Number(((live.filter((s) => s.t1Hit).length / live.length) * 100).toFixed(1)),
    t2HitRatePct: Number(((live.filter((s) => s.t2Hit).length / live.length) * 100).toFixed(1)),
    t3HitRatePct: Number(((live.filter((s) => s.t3Hit).length / live.length) * 100).toFixed(1)),
    avgMarginInr: margins.length > 0 ? Math.round(margins.reduce((a, b) => a + b, 0) / margins.length) : null,
    avgChargesInr: charges.length > 0 ? Math.round(charges.reduce((a, b) => a + b, 0) / charges.length) : null,
    avgMfeCapturePct: avg(captures),
    totalNetPnlInr: nets.length > 0 ? Math.round(nets.reduce((a, b) => a + b, 0)) : null,
  };
}
