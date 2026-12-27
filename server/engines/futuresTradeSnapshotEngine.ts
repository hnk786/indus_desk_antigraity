/**
 * Pure Near-Month Futures Trade Snapshot & Execution Ladder Engine (VectorEdge).
 *
 * Computes Entry, SL, T1/T2/T3 target prices + hit checkmarks (✓ before SL vs ✓* after),
 * IST hit timestamps, Peak FUT price + time, Closing/Exit FUT price, Margin ₹,
 * Notional ₹, NSE statutory charges, Net ₹/lot, MFE Capture %, Basis %, and OI Buildup
 * strictly from real NSE Futures bars. Zero equity-spot proxying. Zero lookahead.
 */
import type { FuturesBarRow, FuturesInterval } from '../db/futuresWarehouseDb.ts';
import { isCorruptedSplitBar } from '../db/futuresWarehouseDb.ts';
import { IST_OFFSET_MS } from '../services/nseMarketClock.ts';
import {
  FUT_DEFAULT_SL_BY_TF,
  FUT_DEFAULT_TARGETS_BY_TF,
  type FuturesTargetMode,
  type TargetTriple,
} from '../../shared/quantTargetPresets.ts';
import {
  computeFuturesRoundTripCostsInr,
  type FuturesCostBreakdown,
} from './futuresAnalyticsEngine.ts';

export type FuturesPriceStatus = 'LIVE' | 'AWAITING_FUT_BARS' | 'N_A';

export interface NearMonthFuturesSnapshot {
  contractKey: string | null;
  tradingSymbol: string | null;
  expiryDateIst: string | null;
  lotSize: number | null;
  marginPct: number | null;
  notionalValueInr: number | null;
  estMarginInr: number | null;
  entryFutPrice: number | null;
  currentFutPrice: number | null;
  exitFutPrice: number | null;
  closingFutPrice: number | null;
  closingFutDateIst: string | null;
  closingFutTimeIst: string | null;
  closingReason: string | null;
  slFutPrice: number | null;
  slPct: number | null;
  targetMode: FuturesTargetMode;
  targetLadderPct: TargetTriple | null;
  targetLadderLabel: string | null;
  t1FutPrice: number | null;
  t2FutPrice: number | null;
  t3FutPrice: number | null;
  t1Hit: boolean;
  t2Hit: boolean;
  t3Hit: boolean;
  t1TouchedAfter: boolean;
  t2TouchedAfter: boolean;
  t3TouchedAfter: boolean;
  t1HitTimeIst: string | null;
  t2HitTimeIst: string | null;
  t3HitTimeIst: string | null;
  t1HitDateIst: string | null;
  t2HitDateIst: string | null;
  t3HitDateIst: string | null;
  stopHitDateIst: string | null;
  stopHitTimeIst: string | null;
  peakFutPrice: number | null;
  peakFutDateIst: string | null;
  peakFutTimeIst: string | null;
  /** Direction-adjusted RAW Futures % move ((exit/curr - entry) * dir / entry * 100) */
  futCurrentGainPct: number | null;
  /** Latest market bar close on the tracked window (may differ from simulated exit fill when stopped out) */
  lastBarClosePx: number | null;
  /** Number of post-entry bars evaluated (0 = PENDING_NEXT_BAR) */
  postBarsCount: number;
  /** Direction-adjusted PEAK favorable % move (entry -> exit/now) */
  futPeakGainPct: number | null;
  /** Direction-adjusted worst adverse % move (<= 0 typically) */
  futMaePct: number | null;
  /** Direction-adjusted exit % move (CLOSED trades) */
  futExitGainPct: number | null;
  /** Leveraged Return on Margin % (raw / (marginPct/100)) */
  futMarginCurrentPct: number | null;
  futMarginPeakPct: number | null;
  /** Gross ₹ P&L per 1 NSE lot (before statutory charges) */
  futPnlPerLotInr: number | null;
  futPeakPnlPerLotInr: number | null;
  /** NSE statutory charges + 2 bps slippage per side (₹/lot) */
  chargesInr: number | null;
  costBreakdown: FuturesCostBreakdown | null;
  /** Net ₹ P&L per 1 NSE lot (gross - charges) */
  netPnlPerLotInr: number | null;
  netMarginRetPct: number | null;
  /** Actual net P&L ÷ peak gross P&L (0..100%) */
  mfeCapturePct: number | null;
  entryBasisPct: number | null;
  entryOiBuildup: string | null;
  currentOiBuildup: string | null;
  dteAtEntry: number | null;
  slHit: boolean;
  futPriceStatus: FuturesPriceStatus;
  futQuoteReason: string | null;
}

export interface FuturesTradeInput {
  side: 'LONG' | 'SHORT';
  status?: 'OPEN' | 'CLOSED' | string;
  entryDateIst: string;
  entryTimestampMs: number;
  exitTimestampMs?: number | null;
  timeframe?: string;
}

export interface FuturesContractMeta {
  contractKey: string;
  tradingSymbol: string | null;
  expiryDateIst: string;
  lotSize: number;
  estMarginPct: number;
}

function r2(n: number): number {
  return Number(n.toFixed(2));
}

export function normalizeFuturesInterval(tf?: string | null): FuturesInterval {
  const lower = String(tf ?? '15m').trim().toLowerCase();
  if (lower === '1h' || lower === '60m' || lower === '75m' || lower === '2h' || lower === '4h') {
    return '1h';
  }
  if (lower === '1d' || lower === '1w' || tf === '1M') {
    return '1d';
  }
  return '15m';
}

function toIstDate(tsMs: number): string {
  return new Date(tsMs + IST_OFFSET_MS).toISOString().slice(0, 10);
}

function toIstTime(tsMs: number): string {
  return new Date(tsMs + IST_OFFSET_MS).toISOString().slice(11, 16);
}

/**
 * Strictly resolves the entry Futures bar on `entryDateIst` — NEVER falls back
 * to a prior day or future day bar (zero cross-day price leakage).
 */
export function resolveFuturesEntryBarIndex(params: {
  bars: FuturesBarRow[];
  interval: FuturesInterval;
  entryDateIst: string;
  entryTimestampMs: number;
}): number {
  const { bars, interval, entryDateIst, entryTimestampMs } = params;
  if (!bars || bars.length === 0) return -1;

  if (interval === '1d') {
    return bars.findIndex((b) => b.tradeDateIst === entryDateIst && b.close > 0);
  }

  let exactIdx = -1;
  let nearestSameDayIdx = -1;
  let nearestDiff = Infinity;
  for (let i = 0; i < bars.length; i++) {
    const b = bars[i];
    if (!(b.close > 0)) continue;
    const d = b.tradeDateIst || toIstDate(b.tsMs);
    if (d !== entryDateIst) continue;
    if (b.tsMs === entryTimestampMs) {
      exactIdx = i;
      break;
    }
    if (b.tsMs >= entryTimestampMs) {
      const diff = b.tsMs - entryTimestampMs;
      if (diff < nearestDiff) {
        nearestDiff = diff;
        nearestSameDayIdx = i;
      }
    }
  }
  if (exactIdx !== -1) return exactIdx;
  if (nearestSameDayIdx !== -1 && nearestDiff <= 60 * 60_000) return nearestSameDayIdx;
  return -1;
}

export function makeEmptyFuturesSnapshot(params: {
  contract: FuturesContractMeta | null;
  status: FuturesPriceStatus;
  reason: string | null;
  targetMode?: FuturesTargetMode;
}): NearMonthFuturesSnapshot {
  const { contract, status, reason, targetMode = 'PERCENT' } = params;
  return {
    contractKey: contract?.contractKey ?? null,
    tradingSymbol: contract?.tradingSymbol ?? null,
    expiryDateIst: contract?.expiryDateIst ?? null,
    lotSize: contract?.lotSize ?? null,
    marginPct: contract?.estMarginPct ?? null,
    notionalValueInr: null,
    estMarginInr: null,
    entryFutPrice: null,
    currentFutPrice: null,
    exitFutPrice: null,
    closingFutPrice: null,
    closingFutDateIst: null,
    closingFutTimeIst: null,
    closingReason: null,
    slFutPrice: null,
    slPct: null,
    targetMode,
    targetLadderPct: null,
    targetLadderLabel: null,
    t1FutPrice: null,
    t2FutPrice: null,
    t3FutPrice: null,
    t1Hit: false,
    t2Hit: false,
    t3Hit: false,
    t1TouchedAfter: false,
    t2TouchedAfter: false,
    t3TouchedAfter: false,
    t1HitTimeIst: null,
    t2HitTimeIst: null,
    t3HitTimeIst: null,
    t1HitDateIst: null,
    t2HitDateIst: null,
    t3HitDateIst: null,
    stopHitDateIst: null,
    stopHitTimeIst: null,
    peakFutPrice: null,
    peakFutDateIst: null,
    peakFutTimeIst: null,
    futCurrentGainPct: null,
    lastBarClosePx: null,
    postBarsCount: 0,
    futPeakGainPct: null,
    futMaePct: null,
    futExitGainPct: null,
    futMarginCurrentPct: null,
    futMarginPeakPct: null,
    futPnlPerLotInr: null,
    futPeakPnlPerLotInr: null,
    chargesInr: null,
    costBreakdown: null,
    netPnlPerLotInr: null,
    netMarginRetPct: null,
    mfeCapturePct: null,
    entryBasisPct: null,
    entryOiBuildup: null,
    currentOiBuildup: null,
    dteAtEntry: null,
    slHit: false,
    futPriceStatus: status,
    futQuoteReason: reason,
  };
}

/**
 * Computes full Near-Month Futures trade snapshot (entry, SL, T1/T2/T3 prices + times,
 * Peak FUT + time, Closing FUT, Margin ₹, Notional ₹, NSE charges, Net ₹/lot, MFE Capture %)
 * strictly from real futures bars.
 */
export function computeNearMonthFuturesSnapshot(params: {
  trade: FuturesTradeInput;
  contract: FuturesContractMeta | null;
  bars: FuturesBarRow[];
  isFnoEligible?: boolean;
  targetMode?: FuturesTargetMode;
  slPctOverride?: number;
  targetsPctOverride?: TargetTriple;
  slippageBpsPerSide?: number;
  marginPctOverride?: number;
  /** Fee-buffer % added past entry on BE stop after T1 (default 0.10% covers ~0.073% NSE statutory charges). */
  beBufferPct?: number;
  /** Optional 15m Futures bars used to resolve exact intraday IST timestamps on 1d hits & peaks (never prints 00:00). */
  intradayBars15m?: FuturesBarRow[];
}): NearMonthFuturesSnapshot {
  const {
    trade,
    contract,
    bars,
    isFnoEligible = true,
    targetMode = 'PERCENT',
    slPctOverride,
    targetsPctOverride,
    slippageBpsPerSide,
    marginPctOverride,
    beBufferPct,
    intradayBars15m,
  } = params;
  const effBeBufferPct = Math.max(0, Math.min(0.5, Number.isFinite(beBufferPct) ? Number(beBufferPct) : 0.1));

  if (!contract) {
    return makeEmptyFuturesSnapshot({
      contract: null,
      status: isFnoEligible ? 'AWAITING_FUT_BARS' : 'N_A',
      reason: isFnoEligible ? 'CONTRACT_NOT_SYNCED' : null,
      targetMode,
    });
  }
  if (!Array.isArray(bars) || bars.length === 0) {
    return makeEmptyFuturesSnapshot({
      contract,
      status: 'AWAITING_FUT_BARS',
      reason: 'NO_FUT_BARS_BACKFILLED',
      targetMode,
    });
  }

  const interval = normalizeFuturesInterval(trade.timeframe);
  const entryIdx = resolveFuturesEntryBarIndex({
    bars,
    interval,
    entryDateIst: trade.entryDateIst,
    entryTimestampMs: trade.entryTimestampMs,
  });
  if (entryIdx < 0) {
    return makeEmptyFuturesSnapshot({
      contract,
      status: 'AWAITING_FUT_BARS',
      reason: 'NO_FUT_BAR_ON_ENTRY_DAY',
      targetMode,
    });
  }

  const entryBar = bars[entryIdx];
  const entryPx = entryBar.close;
  if (!(entryPx > 0)) {
    return makeEmptyFuturesSnapshot({
      contract,
      status: 'AWAITING_FUT_BARS',
      reason: 'INVALID_ENTRY_BAR',
      targetMode,
    });
  }
  const latestValidClose = bars[bars.length - 1]?.close ?? null;
  if (
    isCorruptedSplitBar({
      close: entryPx,
      basisPct: entryBar.basisPct,
      lotSize: contract.lotSize,
      isIndex: /NIFTY|SENSEX|BANKEX/.test(contract.contractKey),
      latestValidClose,
    })
  ) {
    return makeEmptyFuturesSnapshot({
      contract,
      status: 'N_A',
      reason: 'SPLIT_OUTLIER_EXCLUDED',
      targetMode,
    });
  }

  const effSlPct = Math.max(
    0.15,
    Math.min(10, Number.isFinite(slPctOverride) ? Number(slPctOverride) : FUT_DEFAULT_SL_BY_TF[interval])
  );
  const targetLadderPct: TargetTriple =
    targetMode === 'R_MULTIPLE'
      ? [r2(effSlPct), r2(effSlPct * 2), r2(effSlPct * 3)]
      : targetsPctOverride ?? ([...FUT_DEFAULT_TARGETS_BY_TF[interval]] as TargetTriple);
  const targetLadderLabel =
    targetMode === 'R_MULTIPLE'
      ? `1R/2R/3R (${targetLadderPct.join('/')}%)`
      : `${targetLadderPct.join('/')}%`;

  const dir = trade.side === 'SHORT' ? -1 : 1;
  const slFutPrice = r2(entryPx * (1 - (dir * effSlPct) / 100));
  const t1FutPrice = r2(entryPx * (1 + (dir * targetLadderPct[0]) / 100));
  const t2FutPrice = r2(entryPx * (1 + (dir * targetLadderPct[1]) / 100));
  const t3FutPrice = r2(entryPx * (1 + (dir * targetLadderPct[2]) / 100));

  const isClosed = String(trade.status ?? '').toUpperCase() === 'CLOSED';
  const hasExitTs =
    isClosed &&
    typeof trade.exitTimestampMs === 'number' &&
    Number.isFinite(trade.exitTimestampMs) &&
    trade.exitTimestampMs >= entryBar.tsMs;
  const exitCapMs = hasExitTs ? trade.exitTimestampMs! : null;
  // Canonical timeframe hold cap when no explicit exitTimestampMs is provided
  // (prevents 15m/1h trades from drifting all the way to contract expiry!)
  const maxTradingDays = interval === '15m' ? 1 : interval === '1h' ? 5 : 15;
  const isIndexContract = /NIFTY|SENSEX|BANKEX/.test(contract.contractKey);

  let endBar = entryBar;
  let exitFillPx: number | null = null;
  let peakBar = entryBar;
  let peakFutPrice = entryPx;
  let maxFavMove = 0;
  let maxAdvMove = 0;
  let postBarsCount = 0;
  const seenDates = new Set<string>([entryBar.tradeDateIst || toIstDate(entryBar.tsMs)]);

  const beStopFillPx = r2(entryPx * (1 + (dir * effBeBufferPct) / 100));
  let activeSlPx = slFutPrice;
  let slHit = false;
  let t1Hit = false;
  let t2Hit = false;
  let t3Hit = false;
  let t1TouchedAfter = false;
  let t2TouchedAfter = false;
  let t3TouchedAfter = false;
  let t1HitTimeIst: string | null = null;
  let t2HitTimeIst: string | null = null;
  let t3HitTimeIst: string | null = null;
  let t1HitDateIst: string | null = null;
  let t2HitDateIst: string | null = null;
  let t3HitDateIst: string | null = null;
  let stopHitDateIst: string | null = null;
  let stopHitTimeIst: string | null = null;
  let stoppedOrCompleted = false;
  let closingReason = isClosed ? 'EOD_MARK' : 'OPEN_M2M';

  // Index optional 15m bars by IST date to resolve exact intraday timestamps on 1d bars (never show bogus 00:00!)
  const intradayByDate =
    interval === '1d' && Array.isArray(intradayBars15m) && intradayBars15m.length > 0
      ? (() => {
          const m = new Map<string, FuturesBarRow[]>();
          for (const b15 of intradayBars15m) {
            const d15 = b15.tradeDateIst || toIstDate(b15.tsMs);
            const arr = m.get(d15) ?? [];
            arr.push(b15);
            m.set(d15, arr);
          }
          return m;
        })()
      : null;

  const resolveExactTime = (
    bDate: string,
    fallbackTime: string,
    kind: 'FAV_TARGET' | 'ADV_STOP' | 'PEAK',
    thresholdPx: number
  ): string | null => {
    if (interval !== '1d') return fallbackTime === '00:00' ? null : fallbackTime;
    const list = intradayByDate?.get(bDate);
    if (!list || list.length === 0) return null; // Never emit midnight '00:00' on 1d bars!
    if (kind === 'PEAK') {
      let best: FuturesBarRow | null = null;
      let bestPx = dir === 1 ? -Infinity : Infinity;
      for (const b15 of list) {
        const p = dir === 1 ? (b15.high > 0 ? b15.high : b15.close) : (b15.low > 0 ? b15.low : b15.close);
        if (dir === 1 ? p > bestPx : p < bestPx) {
          bestPx = p;
          best = b15;
        }
      }
      return best ? toIstTime(best.tsMs) : null;
    }
    for (const b15 of list) {
      if (kind === 'FAV_TARGET') {
        const fav15 = dir === 1 ? (b15.high > 0 ? b15.high : b15.close) : (b15.low > 0 ? b15.low : b15.close);
        if (dir === 1 ? fav15 >= thresholdPx : fav15 <= thresholdPx) {
          return toIstTime(b15.tsMs);
        }
      } else {
        const adv15 = dir === 1 ? (b15.low > 0 ? b15.low : b15.close) : (b15.high > 0 ? b15.high : b15.close);
        if (dir === 1 ? adv15 <= thresholdPx : adv15 >= thresholdPx) {
          return toIstTime(b15.tsMs);
        }
      }
    }
    return null;
  };

  for (let i = entryIdx + 1; i < bars.length; i++) {
    const b = bars[i];
    if (b.tradeDateIst > contract.expiryDateIst) break;
    if (exitCapMs !== null && b.tsMs > exitCapMs) break;
    if (!(b.close > 0)) continue;
    if (
      isCorruptedSplitBar({
        close: b.close,
        basisPct: b.basisPct,
        lotSize: contract.lotSize,
        isIndex: isIndexContract,
        latestValidClose,
      })
    ) {
      continue;
    }
    const bDate = b.tradeDateIst || toIstDate(b.tsMs);
    if (!hasExitTs && !seenDates.has(bDate)) {
      if (seenDates.size >= maxTradingDays) {
        if (!stoppedOrCompleted) {
          closingReason = maxTradingDays === 1 ? 'EOD_MARK' : 'MAX_HOLD_MARK';
        }
        break;
      }
      seenDates.add(bDate);
    }

    postBarsCount++;
    if (!stoppedOrCompleted) endBar = b;
    const rawBarTime = toIstTime(b.tsMs);
    const favPx = dir === 1 ? (b.high > 0 ? b.high : b.close) : (b.low > 0 ? b.low : b.close);
    const advPx = dir === 1 ? (b.low > 0 ? b.low : b.close) : (b.high > 0 ? b.high : b.close);
    const favMove = (favPx - entryPx) * dir;
    const advMove = (advPx - entryPx) * dir;

    if (favMove > maxFavMove) {
      maxFavMove = favMove;
      peakFutPrice = favPx;
      peakBar = b;
    }
    if (advMove < maxAdvMove) {
      maxAdvMove = advMove;
    }

    const hitT1 = dir === 1 ? favPx >= t1FutPrice : favPx <= t1FutPrice;
    const hitT2 = dir === 1 ? favPx >= t2FutPrice : favPx <= t2FutPrice;
    const hitT3 = dir === 1 ? favPx >= t3FutPrice : favPx <= t3FutPrice;

    if (!stoppedOrCompleted) {
      // Conservative fill: check SL before advancing targets on the same candle.
      // When a 1d bar touches BOTH stop and target AND real 15m bars exist for that day,
      // replay that day's 15m bars chronologically so T1@11:00 before SL@14:45 is never mis-ordered!
      const hitStopDaily = dir === 1 ? advPx <= activeSlPx : advPx >= activeSlPx;
      const dayBars15 = interval === '1d' && hitStopDaily && (hitT1 || hitT2 || hitT3) ? intradayByDate?.get(bDate) : undefined;
      if (dayBars15 && dayBars15.length > 0) {
        let resolvedVia15m = false;
        for (const b15 of dayBars15) {
          const t15 = toIstTime(b15.tsMs);
          const f15 = dir === 1 ? (b15.high > 0 ? b15.high : b15.close) : (b15.low > 0 ? b15.low : b15.close);
          const a15 = dir === 1 ? (b15.low > 0 ? b15.low : b15.close) : (b15.high > 0 ? b15.high : b15.close);
          const h1 = dir === 1 ? f15 >= t1FutPrice : f15 <= t1FutPrice;
          const h2 = dir === 1 ? f15 >= t2FutPrice : f15 <= t2FutPrice;
          const h3 = dir === 1 ? f15 >= t3FutPrice : f15 <= t3FutPrice;
          if (!stoppedOrCompleted) {
            const s15 = dir === 1 ? a15 <= activeSlPx : a15 >= activeSlPx;
            if (s15) {
              stopHitDateIst = bDate;
              stopHitTimeIst = t15;
              if (!t1Hit) {
                slHit = true;
                closingReason = 'HARD_SL';
                exitFillPx = slFutPrice;
              } else if (!t2Hit) {
                closingReason = 'BE_STOP';
                exitFillPx = beStopFillPx;
              } else {
                closingReason = 'T1_LOCK';
                exitFillPx = t1FutPrice;
              }
              stoppedOrCompleted = true;
              resolvedVia15m = true;
              if (h1 && !t1Hit) { t1TouchedAfter = true; t1HitDateIst = bDate; t1HitTimeIst = t15; }
              if (h2 && !t2Hit) { t2TouchedAfter = true; t2HitDateIst = bDate; t2HitTimeIst = t15; }
              if (h3 && !t3Hit) { t3TouchedAfter = true; t3HitDateIst = bDate; t3HitTimeIst = t15; }
              continue;
            }
            if (h1 && !t1Hit) { t1Hit = true; t1HitDateIst = bDate; t1HitTimeIst = t15; activeSlPx = beStopFillPx; }
            if (h2 && !t2Hit) { t2Hit = true; t2HitDateIst = bDate; t2HitTimeIst = t15; activeSlPx = t1FutPrice; }
            if (h3 && !t3Hit) {
              t3Hit = true; t3HitDateIst = bDate; t3HitTimeIst = t15;
              closingReason = 'T3_HIT'; exitFillPx = t3FutPrice; stoppedOrCompleted = true; resolvedVia15m = true;
            }
          } else {
            if (h1 && !t1Hit && !t1TouchedAfter) { t1TouchedAfter = true; t1HitDateIst = bDate; t1HitTimeIst = t15; }
            if (h2 && !t2Hit && !t2TouchedAfter) { t2TouchedAfter = true; t2HitDateIst = bDate; t2HitTimeIst = t15; }
            if (h3 && !t3Hit && !t3TouchedAfter) { t3TouchedAfter = true; t3HitDateIst = bDate; t3HitTimeIst = t15; }
          }
        }
        if (resolvedVia15m) continue;
        // If 15m replay moved targets without hitting SL inside 15m (edge wick mismatch), keep loop moving
        continue;
      }

      if (hitStopDaily) {
        stopHitDateIst = bDate;
        stopHitTimeIst = resolveExactTime(bDate, rawBarTime, 'ADV_STOP', activeSlPx);
        if (!t1Hit) {
          slHit = true;
          closingReason = 'HARD_SL';
          exitFillPx = slFutPrice;
        } else if (!t2Hit) {
          closingReason = 'BE_STOP';
          exitFillPx = beStopFillPx;
        } else {
          closingReason = 'T1_LOCK';
          exitFillPx = t1FutPrice;
        }
        stoppedOrCompleted = true;
        if (hitT1 && !t1Hit) {
          t1TouchedAfter = true;
          t1HitDateIst = bDate;
          t1HitTimeIst = resolveExactTime(bDate, rawBarTime, 'FAV_TARGET', t1FutPrice);
        }
        if (hitT2 && !t2Hit) {
          t2TouchedAfter = true;
          t2HitDateIst = bDate;
          t2HitTimeIst = resolveExactTime(bDate, rawBarTime, 'FAV_TARGET', t2FutPrice);
        }
        if (hitT3 && !t3Hit) {
          t3TouchedAfter = true;
          t3HitDateIst = bDate;
          t3HitTimeIst = resolveExactTime(bDate, rawBarTime, 'FAV_TARGET', t3FutPrice);
        }
        continue;
      }

      if (hitT1 && !t1Hit) {
        t1Hit = true;
        t1HitDateIst = bDate;
        t1HitTimeIst = resolveExactTime(bDate, rawBarTime, 'FAV_TARGET', t1FutPrice);
        activeSlPx = beStopFillPx; // fee-buffered BE stop after T1
      }
      if (hitT2 && !t2Hit) {
        t2Hit = true;
        t2HitDateIst = bDate;
        t2HitTimeIst = resolveExactTime(bDate, rawBarTime, 'FAV_TARGET', t2FutPrice);
        activeSlPx = t1FutPrice; // lock T1 after T2
      }
      if (hitT3 && !t3Hit) {
        t3Hit = true;
        t3HitDateIst = bDate;
        t3HitTimeIst = resolveExactTime(bDate, rawBarTime, 'FAV_TARGET', t3FutPrice);
        closingReason = 'T3_HIT';
        exitFillPx = t3FutPrice;
        stoppedOrCompleted = true;
      }
    } else {
      // Tracker keeps recording ✓* touches after SL/exit within the trade window (with exact date & time!)
      if (hitT1 && !t1Hit && !t1TouchedAfter) {
        t1TouchedAfter = true;
        t1HitDateIst = bDate;
        t1HitTimeIst = resolveExactTime(bDate, rawBarTime, 'FAV_TARGET', t1FutPrice);
      }
      if (hitT2 && !t2Hit && !t2TouchedAfter) {
        t2TouchedAfter = true;
        t2HitDateIst = bDate;
        t2HitTimeIst = resolveExactTime(bDate, rawBarTime, 'FAV_TARGET', t2FutPrice);
      }
      if (hitT3 && !t3Hit && !t3TouchedAfter) {
        t3TouchedAfter = true;
        t3HitDateIst = bDate;
        t3HitTimeIst = resolveExactTime(bDate, rawBarTime, 'FAV_TARGET', t3FutPrice);
      }
    }
  }

  const isPendingNoPostBars = postBarsCount === 0;
  if (isPendingNoPostBars) {
    closingReason = 'PENDING_NEXT_BAR';
  }
  const lastBarClosePx = r2(endBar.close);
  // Crucial fix: when stopped/completed (HARD_SL/BE_STOP/T1_LOCK/T3_HIT), report the
  // ACTUAL simulated exit fill price, never the later end-of-day/expiry bar close!
  const endPx = exitFillPx !== null ? r2(exitFillPx) : lastBarClosePx;
  const currMove = (endPx - entryPx) * dir;
  const rawCurrPct = (currMove / entryPx) * 100;
  const rawPeakPct = (maxFavMove / entryPx) * 100;
  const rawMaePct = (maxAdvMove / entryPx) * 100;
  const marginPct = Math.max(
    5,
    Math.min(100, Number.isFinite(marginPctOverride) ? Number(marginPctOverride) : contract.estMarginPct > 0 ? contract.estMarginPct : 20)
  );
  const marginFrac = marginPct / 100;
  const notionalValueInr = r2(entryPx * contract.lotSize);
  const estMarginInr = r2(notionalValueInr * marginFrac);
  const grossPnlInr = r2(currMove * contract.lotSize);
  const peakPnlInr = r2(maxFavMove * contract.lotSize);
  const costBreakdown = isPendingNoPostBars
    ? null
    : computeFuturesRoundTripCostsInr({
        entryPx,
        exitPx: endPx,
        lotSize: contract.lotSize,
        side: trade.side,
        config:
          typeof slippageBpsPerSide === 'number'
            ? { slippageBpsPerSide }
            : undefined,
      });
  const netPnlPerLotInr = costBreakdown ? r2(grossPnlInr - costBreakdown.totalInr) : null;
  const netMarginRetPct =
    netPnlPerLotInr !== null && estMarginInr > 0 ? r2((netPnlPerLotInr / estMarginInr) * 100) : null;
  const mfeCapturePct =
    netPnlPerLotInr !== null && peakPnlInr > 0
      ? r2(Math.max(-200, Math.min(100, (netPnlPerLotInr / peakPnlInr) * 100)))
      : null;

  const d0 = Date.parse(`${trade.entryDateIst}T00:00:00Z`);
  const d1 = Date.parse(`${contract.expiryDateIst}T00:00:00Z`);
  const dteAtEntry =
    Number.isFinite(d0) && Number.isFinite(d1)
      ? Math.max(0, Math.round((d1 - d0) / 86_400_000))
      : null;

  return {
    contractKey: contract.contractKey,
    tradingSymbol: contract.tradingSymbol,
    expiryDateIst: contract.expiryDateIst,
    lotSize: contract.lotSize,
    marginPct,
    notionalValueInr,
    estMarginInr,
    entryFutPrice: r2(entryPx),
    currentFutPrice: isPendingNoPostBars ? r2(entryPx) : r2(endPx),
    exitFutPrice: isClosed && !isPendingNoPostBars ? r2(endPx) : null,
    closingFutPrice: r2(endPx),
    closingFutDateIst: endBar.tradeDateIst || toIstDate(endBar.tsMs),
    closingFutTimeIst: toIstTime(endBar.tsMs),
    closingReason,
    slFutPrice,
    slPct: effSlPct,
    targetMode,
    targetLadderPct,
    targetLadderLabel,
    t1FutPrice,
    t2FutPrice,
    t3FutPrice,
    t1Hit,
    t2Hit,
    t3Hit,
    t1TouchedAfter,
    t2TouchedAfter,
    t3TouchedAfter,
    t1HitTimeIst,
    t2HitTimeIst,
    t3HitTimeIst,
    t1HitDateIst,
    t2HitDateIst,
    t3HitDateIst,
    stopHitDateIst,
    stopHitTimeIst,
    peakFutPrice: r2(peakFutPrice),
    peakFutDateIst: peakBar.tradeDateIst || toIstDate(peakBar.tsMs),
    peakFutTimeIst: resolveExactTime(
      peakBar.tradeDateIst || toIstDate(peakBar.tsMs),
      toIstTime(peakBar.tsMs),
      'PEAK',
      peakFutPrice
    ),
    futCurrentGainPct: isPendingNoPostBars ? null : r2(rawCurrPct),
    lastBarClosePx,
    postBarsCount,
    futPeakGainPct: isPendingNoPostBars ? null : r2(rawPeakPct),
    futMaePct: isPendingNoPostBars ? null : r2(rawMaePct),
    futExitGainPct: isClosed && !isPendingNoPostBars ? r2(rawCurrPct) : null,
    futMarginCurrentPct: isPendingNoPostBars ? null : r2(rawCurrPct / marginFrac),
    futMarginPeakPct: isPendingNoPostBars ? null : r2(rawPeakPct / marginFrac),
    futPnlPerLotInr: isPendingNoPostBars ? null : grossPnlInr,
    futPeakPnlPerLotInr: isPendingNoPostBars ? null : peakPnlInr,
    chargesInr: costBreakdown?.totalInr ?? null,
    costBreakdown,
    netPnlPerLotInr,
    netMarginRetPct,
    mfeCapturePct,
    entryBasisPct: entryBar.basisPct,
    entryOiBuildup: entryBar.buildupTag,
    currentOiBuildup: endBar.buildupTag,
    dteAtEntry,
    slHit,
    futPriceStatus: 'LIVE',
    futQuoteReason: isPendingNoPostBars ? 'NO_POST_ENTRY_BARS_YET' : null,
  };
}
