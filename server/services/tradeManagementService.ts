import fs from 'node:fs';
import path from 'node:path';
import {
  getIstClockNow,
  isTradeInitiationAllowedIst,
  toIstDateKey,
} from './nseMarketClock.ts';
import { computeSpotInitialSl } from '../engines/initialStopLossEngine.ts';

export type StopStage =
  | 'INITIAL'
  | 'BREAKEVEN'
  | 'T1_LOCKED'
  | 'T2_LOCKED'
  | 'SNIPER_TRAIL'
  | 'REJECTION_TIGHTENED'
  | 'BTST_CARRY';

export type StopSource = 'BREAKOUT_CANDLES' | 'ORB_BOUNDARY' | 'SNIPER_LINE';

export interface ManagedTargetLevel {
  price: number;
  label: string;
  score: number;
  booked: boolean;
}

export interface ManagedTradeEvent {
  timeIst: string;
  action: string;
  detail: string;
}

export interface ManagedTrade {
  id: string;
  ticker: string;
  mode: 'PAPER' | 'LIVE_BROKER';
  productType: 'INTRADAY' | 'CNC' | 'NRML';
  strategyMode?: 'ORB_15M' | 'BTST_STBT' | 'HILEGA_MILEGA' | 'MANUAL';
  instrumentType?: 'OPTION' | 'EQUITY';
  underlyingTicker?: string;
  sector?: string;
  signalSide?: 'LONG' | 'SHORT' | 'BTST' | 'STBT';
  optionType?: 'CE' | 'PE';
  strike?: number;
  expiry?: string;
  lotSize?: number;
  priceSource?: 'BROKER_LIVE' | 'NSE_PUBLIC' | 'EQ_LIVE';
  lotSizeSource?: 'EXCHANGE_MASTER' | 'BROKER_CHAIN' | 'N_A';
  side: 'LONG' | 'SHORT';
  initialQty: number;
  remainingQty: number;
  entryPrice: number;
  initialSl: number;
  activeSl: number;
  stopSource: StopSource;
  stopStage: StopStage;
  orH: number | null;
  orL: number | null;
  tp1: ManagedTargetLevel | null;
  tp2: ManagedTargetLevel | null;
  tp3: ManagedTargetLevel | null;
  bookingSplits: [number, number, number];
  realizedPnlInr: number;
  unrealizedPnlInr: number;
  lastPrice: number;
  exitPrice?: number;
  mfePrice?: number;
  maePrice?: number;
  rMultiple: number;
  status: 'OPEN' | 'PARTIAL' | 'CLOSED';
  exitReason?:
    | 'SL_HIT'
    | 'FAILED_BO'
    | 'T3_COMPLETE'
    | 'TIME_1515'
    | 'BTST_NEXT_OPEN_EXIT'
    | 'MANUAL_FLATTEN'
    | 'KILL_SWITCH';
  technoFundaScore?: number;
  orbStars?: number;
  btstScore?: number | null;
  entryDateIst?: string;
  entryTimeIst?: string;
  slot15mIst?: string;
  exitTimeIst?: string;
  events: ManagedTradeEvent[];
  openedAtIso: string;
  closedAtIso?: string;
}

const MANAGED_TRADES_PATH = path.resolve(
  process.cwd(),
  'server',
  '.cache',
  'managed_trades.json'
);

const managedTrades: ManagedTrade[] = (() => {
  try {
    if (fs.existsSync(MANAGED_TRADES_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(MANAGED_TRADES_PATH, 'utf-8'));
      if (Array.isArray(parsed)) return parsed.slice(0, 300);
    }
  } catch {
    // ignore corrupt disk state
  }
  return [];
})();

function persistManagedTrades(): void {
  if (process.env.NODE_TEST_CONTEXT) return;
  try {
    fs.mkdirSync(path.dirname(MANAGED_TRADES_PATH), { recursive: true });
    fs.writeFileSync(
      MANAGED_TRADES_PATH,
      JSON.stringify(managedTrades.slice(0, 300)),
      'utf-8'
    );
  } catch {
    // non-fatal
  }
}

export function getCurrentIstTimeStr(): { timeIst: string; hhmm: number } {
  const ist = new Date(Date.now() + 330 * 60_000);
  const hh = ist.getUTCHours();
  const mm = ist.getUTCMinutes();
  return {
    timeIst: `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')} IST`,
    hhmm: hh * 100 + mm,
  };
}

/**
 * Structural Initial SL Rule:
 * LONG: Candle Low OR ORB High (whichever is higher, provided it sits below entry).
 * SHORT (mirrored): Candle High OR ORB Low (whichever is lower, provided it sits above entry).
 */
export function computeStructuralInitialSl(params: {
  side: 'LONG' | 'SHORT';
  entryPrice: number;
  candleLow?: number | null;
  candleHigh?: number | null;
  orH?: number | null;
  orL?: number | null;
  atr14?: number | null;
}): { initialSl: number; stopSource: StopSource } {
  const { side, entryPrice, candleLow, candleHigh, orH, orL, atr14 } = params;
  // When ATR(14) is supplied, clamp structural stop inside [0.5x ATR, 2.0x ATR]
  if (typeof atr14 === 'number' && Number.isFinite(atr14) && atr14 > 0) {
    const guarded = computeSpotInitialSl({
      side,
      entryPrice,
      candleLow,
      candleHigh,
      orH,
      orL,
      atr14,
      setupKind: 'ORB',
    });
    const stopSource: StopSource = guarded.reason.toLowerCase().includes('orb')
      ? 'ORB_BOUNDARY'
      : 'BREAKOUT_CANDLES';
    return { initialSl: guarded.initialSl, stopSource };
  }
  if (side === 'LONG') {
    const validCandleLow =
      typeof candleLow === 'number' && Number.isFinite(candleLow) && candleLow > 0 && candleLow < entryPrice
        ? candleLow
        : null;
    const validOrh =
      typeof orH === 'number' && Number.isFinite(orH) && orH > 0 && orH < entryPrice
        ? orH
        : null;
    if (validCandleLow !== null && validOrh !== null) {
      if (validOrh >= validCandleLow) {
        return { initialSl: Number(validOrh.toFixed(2)), stopSource: 'ORB_BOUNDARY' };
      }
      return { initialSl: Number(validCandleLow.toFixed(2)), stopSource: 'BREAKOUT_CANDLES' };
    }
    if (validCandleLow !== null) {
      return { initialSl: Number(validCandleLow.toFixed(2)), stopSource: 'BREAKOUT_CANDLES' };
    }
    if (validOrh !== null) {
      return { initialSl: Number(validOrh.toFixed(2)), stopSource: 'ORB_BOUNDARY' };
    }
    const validOrl =
      typeof orL === 'number' && Number.isFinite(orL) && orL > 0 && orL < entryPrice
        ? orL
        : null;
    return {
      initialSl: Number((validOrl ?? entryPrice * 0.985).toFixed(2)),
      stopSource: validOrl ? 'ORB_BOUNDARY' : 'BREAKOUT_CANDLES',
    };
  }

  // SHORT mirrored: candleHigh or ORL whichever is lower (tighter above entry)
  const validCandleHigh =
    typeof candleHigh === 'number' && Number.isFinite(candleHigh) && candleHigh > entryPrice
      ? candleHigh
      : null;
  const validOrl =
    typeof orL === 'number' && Number.isFinite(orL) && orL > entryPrice ? orL : null;
  if (validCandleHigh !== null && validOrl !== null) {
    if (validOrl <= validCandleHigh) {
      return { initialSl: Number(validOrl.toFixed(2)), stopSource: 'ORB_BOUNDARY' };
    }
    return { initialSl: Number(validCandleHigh.toFixed(2)), stopSource: 'BREAKOUT_CANDLES' };
  }
  if (validCandleHigh !== null) {
    return { initialSl: Number(validCandleHigh.toFixed(2)), stopSource: 'BREAKOUT_CANDLES' };
  }
  if (validOrl !== null) {
    return { initialSl: Number(validOrl.toFixed(2)), stopSource: 'ORB_BOUNDARY' };
  }
  const validOrh =
    typeof orH === 'number' && Number.isFinite(orH) && orH > entryPrice ? orH : null;
  return {
    initialSl: Number((validOrh ?? entryPrice * 1.015).toFixed(2)),
    stopSource: validOrh ? 'ORB_BOUNDARY' : 'BREAKOUT_CANDLES',
  };
}

export function computeRiskBasedQty(params: {
  entryPrice: number;
  initialSl: number;
  maxCapitalPerTradeInr: number;
  maxRiskPerTradeInr: number;
}): number {
  const capQty = Math.max(
    1,
    Math.floor(params.maxCapitalPerTradeInr / Math.max(1, params.entryPrice))
  );
  const riskPerShare = Math.abs(params.entryPrice - params.initialSl);
  if (params.maxRiskPerTradeInr > 0 && riskPerShare > 0.05) {
    const riskQty = Math.max(1, Math.floor(params.maxRiskPerTradeInr / riskPerShare));
    return Math.min(capQty, riskQty);
  }
  return capQty;
}

function updateLiveMetrics(trade: ManagedTrade, price: number): void {
  const dir = trade.side === 'SHORT' ? -1 : 1;
  const rounded = Number(price.toFixed(2));
  trade.lastPrice = rounded;
  if (trade.side === 'LONG') {
    trade.mfePrice = Math.max(trade.mfePrice ?? trade.entryPrice, rounded);
    trade.maePrice = Math.min(trade.maePrice ?? trade.entryPrice, rounded);
  } else {
    trade.mfePrice = Math.min(trade.mfePrice ?? trade.entryPrice, rounded);
    trade.maePrice = Math.max(trade.maePrice ?? trade.entryPrice, rounded);
  }
  trade.unrealizedPnlInr =
    trade.status === 'CLOSED'
      ? 0
      : Number(((price - trade.entryPrice) * dir * trade.remainingQty).toFixed(2));
  const riskPerShare = Math.abs(trade.entryPrice - trade.initialSl);
  trade.rMultiple =
    riskPerShare > 0.05
      ? Number((((price - trade.entryPrice) * dir) / riskPerShare).toFixed(2))
      : 0;
}

export function createManagedTrade(params: {
  ticker: string;
  mode: 'PAPER' | 'LIVE_BROKER';
  productType: 'INTRADAY' | 'CNC' | 'NRML';
  strategyMode?: 'ORB_15M' | 'BTST_STBT' | 'HILEGA_MILEGA' | 'MANUAL';
  instrumentType?: 'OPTION' | 'EQUITY';
  underlyingTicker?: string;
  sector?: string;
  signalSide?: 'LONG' | 'SHORT' | 'BTST' | 'STBT';
  optionType?: 'CE' | 'PE';
  strike?: number;
  expiry?: string;
  lotSize?: number;
  priceSource?: 'BROKER_LIVE' | 'NSE_PUBLIC' | 'EQ_LIVE';
  lotSizeSource?: 'EXCHANGE_MASTER' | 'BROKER_CHAIN' | 'N_A';
  side: 'LONG' | 'SHORT';
  qty: number;
  entryPrice: number;
  initialSl: number;
  stopSource: StopSource;
  orH?: number | null;
  orL?: number | null;
  tp1?: { price: number; label?: string; score?: number } | null;
  tp2?: { price: number; label?: string; score?: number } | null;
  tp3?: { price: number; label?: string; score?: number } | null;
  bookingSplits?: [number, number, number];
  technoFundaScore?: number;
  orbStars?: number;
  btstScore?: number | null;
  openedAtIso?: string;
}): ManagedTrade {
  const ticker = params.ticker.trim().toUpperCase();
  const openedAtIso = params.openedAtIso ?? new Date().toISOString();
  const clock = getIstClockNow(Date.parse(openedAtIso));
  const { timeIst } = clock;
  const isOpt = params.instrumentType === 'OPTION' || ticker.startsWith('OPT:');
  const trade: ManagedTrade = {
    id: `mt_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    ticker,
    mode: params.mode,
    productType: params.productType,
    strategyMode: params.strategyMode ?? 'ORB_15M',
    instrumentType: isOpt ? 'OPTION' : 'EQUITY',
    underlyingTicker: (params.underlyingTicker ?? ticker).toUpperCase(),
    sector: params.sector,
    signalSide: params.signalSide ?? params.side,
    optionType: params.optionType,
    strike: params.strike,
    expiry: params.expiry,
    lotSize: params.lotSize,
    priceSource: params.priceSource ?? (isOpt ? 'BROKER_LIVE' : 'EQ_LIVE'),
    lotSizeSource: params.lotSizeSource ?? (isOpt ? 'EXCHANGE_MASTER' : 'N_A'),
    side: params.side,
    initialQty: Math.max(1, Math.round(params.qty)),
    remainingQty: Math.max(1, Math.round(params.qty)),
    entryPrice: Number(params.entryPrice.toFixed(2)),
    initialSl: Number(params.initialSl.toFixed(2)),
    activeSl: Number(params.initialSl.toFixed(2)),
    stopSource: params.stopSource,
    stopStage: 'INITIAL',
    orH: params.orH ?? null,
    orL: params.orL ?? null,
    tp1:
      params.tp1 && Number.isFinite(params.tp1.price)
        ? {
            price: Number(params.tp1.price.toFixed(2)),
            label: params.tp1.label || 'Zone T1',
            score: params.tp1.score ?? 1,
            booked: false,
          }
        : null,
    tp2:
      params.tp2 && Number.isFinite(params.tp2.price)
        ? {
            price: Number(params.tp2.price.toFixed(2)),
            label: params.tp2.label || 'Zone T2',
            score: params.tp2.score ?? 1,
            booked: false,
          }
        : null,
    tp3:
      params.tp3 && Number.isFinite(params.tp3.price)
        ? {
            price: Number(params.tp3.price.toFixed(2)),
            label: params.tp3.label || 'Zone T3',
            score: params.tp3.score ?? 1,
            booked: false,
          }
        : null,
    bookingSplits: params.bookingSplits ?? [40, 30, 30],
    realizedPnlInr: 0,
    unrealizedPnlInr: 0,
    lastPrice: Number(params.entryPrice.toFixed(2)),
    mfePrice: Number(params.entryPrice.toFixed(2)),
    maePrice: Number(params.entryPrice.toFixed(2)),
    rMultiple: 0,
    status: 'OPEN',
    technoFundaScore: params.technoFundaScore,
    orbStars: params.orbStars,
    btstScore: params.btstScore ?? null,
    entryDateIst: clock.dateKey,
    entryTimeIst: timeIst,
    slot15mIst: clock.slot15mIst,
    events: [
      {
        timeIst,
        action: 'ENTRY',
        detail: `${params.signalSide ?? params.side} ${params.qty} @ ₹${params.entryPrice.toFixed(2)} · SL ₹${params.initialSl.toFixed(2)} (${params.stopSource})`,
      },
    ],
    openedAtIso,
  };
  managedTrades.unshift(trade);
  if (managedTrades.length > 300) managedTrades.length = 300;
  persistManagedTrades();
  return trade;
}

export function evaluateSingleManagedTrade(
  trade: ManagedTrade,
  market: {
    ltp: number;
    barHigh?: number;
    barLow?: number;
    barClose?: number;
    stLine?: number | null;
    btstScore?: number | null;
    btstBlocked?: boolean;
    istHhmm?: number;
    currentDateIst?: string;
    autoPromoteBtst?: boolean;
  }
): ManagedTrade {
  if (trade.status === 'CLOSED') return trade;

  const { timeIst, hhmm: nowHhmm } = getCurrentIstTimeStr();
  const istHhmm = market.istHhmm ?? nowHhmm;
  const dir = trade.side === 'SHORT' ? -1 : 1;
  const ltp = market.ltp;
  const high = Math.max(ltp, market.barHigh ?? ltp);
  const low = Math.min(ltp, market.barLow ?? ltp);

  const closeAll = (
    exitPx: number,
    reason: NonNullable<ManagedTrade['exitReason']>,
    detail: string
  ) => {
    trade.realizedPnlInr = Number(
      (trade.realizedPnlInr + (exitPx - trade.entryPrice) * dir * trade.remainingQty).toFixed(2)
    );
    trade.remainingQty = 0;
    trade.status = 'CLOSED';
    trade.exitReason = reason;
    trade.exitPrice = Number(exitPx.toFixed(2));
    trade.exitTimeIst = timeIst;
    trade.closedAtIso = new Date().toISOString();
    trade.events.push({ timeIst, action: reason, detail });
    updateLiveMetrics(trade, exitPx);
    return trade;
  };

  // 1. Stop-Loss check
  const slHit = trade.side === 'LONG' ? low <= trade.activeSl : high >= trade.activeSl;
  if (slHit) {
    return closeAll(
      trade.activeSl,
      'SL_HIT',
      `Stopped out (${trade.stopStage}) @ ₹${trade.activeSl.toFixed(2)}`
    );
  }

  // 2. Failed Breakout exit before T1
  const t1NotBooked = !trade.tp1 || !trade.tp1.booked;
  if (
    t1NotBooked &&
    trade.stopStage === 'INITIAL' &&
    typeof market.barClose === 'number'
  ) {
    const failedLong =
      trade.side === 'LONG' && trade.orH !== null && market.barClose < trade.orH;
    const failedShort =
      trade.side === 'SHORT' && trade.orL !== null && market.barClose > trade.orL;
    if (failedLong || failedShort) {
      return closeAll(
        market.barClose,
        'FAILED_BO',
        `Closed back inside 15m ORB @ ₹${market.barClose.toFixed(2)}`
      );
    }
  }

  // 3. Confluence Target Scaling (T1 -> T2 -> T3) + Ratchet SL
  const bookPartial = (
    pct: number,
    targetPx: number,
    tag: string
  ) => {
    const bookQty = Math.min(
      trade.remainingQty,
      Math.max(1, Math.round((trade.initialQty * pct) / 100))
    );
    if (bookQty <= 0) return;
    trade.realizedPnlInr = Number(
      (trade.realizedPnlInr + (targetPx - trade.entryPrice) * dir * bookQty).toFixed(2)
    );
    trade.remainingQty -= bookQty;
    trade.status = trade.remainingQty > 0 ? 'PARTIAL' : 'CLOSED';
    trade.events.push({
      timeIst,
      action: tag,
      detail: `Booked ${bookQty} sh @ ₹${targetPx.toFixed(2)}`,
    });
  };

  if (trade.tp1 && !trade.tp1.booked) {
    const hit1 = trade.side === 'LONG' ? high >= trade.tp1.price : low <= trade.tp1.price;
    if (hit1) {
      trade.tp1.booked = true;
      bookPartial(trade.bookingSplits[0], trade.tp1.price, `T1 (${trade.tp1.label})`);
      if (trade.remainingQty > 0) {
        const beSl = trade.entryPrice;
        if (
          (trade.side === 'LONG' && beSl > trade.activeSl) ||
          (trade.side === 'SHORT' && beSl < trade.activeSl)
        ) {
          trade.activeSl = beSl;
          trade.stopStage = 'BREAKEVEN';
          trade.events.push({
            timeIst,
            action: 'RATCHET_BE',
            detail: `SL moved to Breakeven ₹${beSl.toFixed(2)}`,
          });
        }
      }
    }
  }

  if (trade.remainingQty > 0 && trade.tp2 && !trade.tp2.booked) {
    const hit2 = trade.side === 'LONG' ? high >= trade.tp2.price : low <= trade.tp2.price;
    if (hit2) {
      trade.tp2.booked = true;
      bookPartial(trade.bookingSplits[1], trade.tp2.price, `T2 (${trade.tp2.label})`);
      if (trade.remainingQty > 0 && trade.tp1) {
        const lockSl = trade.tp1.price;
        if (
          (trade.side === 'LONG' && lockSl > trade.activeSl) ||
          (trade.side === 'SHORT' && lockSl < trade.activeSl)
        ) {
          trade.activeSl = lockSl;
          trade.stopStage = 'T1_LOCKED';
          trade.events.push({
            timeIst,
            action: 'RATCHET_T1',
            detail: `SL ratcheted to T1 ₹${lockSl.toFixed(2)}`,
          });
        }
      }
    }
  }

  if (trade.remainingQty > 0 && trade.tp3 && !trade.tp3.booked) {
    const hit3 = trade.side === 'LONG' ? high >= trade.tp3.price : low <= trade.tp3.price;
    if (hit3) {
      trade.tp3.booked = true;
      return closeAll(
        trade.tp3.price,
        'T3_COMPLETE',
        `Final target T3 (${trade.tp3.label}) reached @ ₹${trade.tp3.price.toFixed(2)}`
      );
    }
  }

  if (trade.remainingQty <= 0 && (trade.status as string) !== 'CLOSED') {
    trade.status = 'CLOSED';
    trade.exitReason = 'T3_COMPLETE';
    trade.closedAtIso = new Date().toISOString();
  }

  // 4. Sniper-line trail after T1
  if (
    (trade.status as string) !== 'CLOSED' &&
    trade.tp1?.booked &&
    typeof market.stLine === 'number' &&
    Number.isFinite(market.stLine)
  ) {
    const canTightenLong =
      trade.side === 'LONG' && market.stLine > trade.activeSl && market.stLine < ltp;
    const canTightenShort =
      trade.side === 'SHORT' && market.stLine < trade.activeSl && market.stLine > ltp;
    if (canTightenLong || canTightenShort) {
      trade.activeSl = Number(market.stLine.toFixed(2));
      trade.stopStage = 'SNIPER_TRAIL';
      trade.events.push({
        timeIst,
        action: 'SNIPER_TRAIL',
        detail: `SL trailed to Sniper ₹${trade.activeSl.toFixed(2)}`,
      });
    }
  }

  // 5. 15:15 IST Auto-Promote to BTST (EQUITY ONLY) vs. Time Square-Off
  const isOptionTrade = trade.instrumentType === 'OPTION' || trade.ticker.startsWith('OPT:');
  if (
    (trade.status as string) !== 'CLOSED' &&
    trade.productType === 'INTRADAY' &&
    istHhmm >= 1515 &&
    istHhmm <= 1530
  ) {
    const btstSc = market.btstScore ?? trade.btstScore ?? 0;
    const canAutoPromote =
      !isOptionTrade &&
      market.autoPromoteBtst !== false &&
      trade.side === 'LONG' &&
      (trade.technoFundaScore ?? 0) >= 70 &&
      btstSc >= 6 &&
      !market.btstBlocked &&
      ltp > trade.entryPrice;

    if (canAutoPromote) {
      trade.productType = 'CNC';
      trade.stopStage = 'BTST_CARRY';
      if (trade.entryPrice > trade.activeSl) {
        trade.activeSl = trade.entryPrice;
      }
      trade.events.push({
        timeIst,
        action: 'AUTO_PROMOTE_BTST',
        detail: `Promoted to BTST_CARRY (Funda ${trade.technoFundaScore}/100 · BTST ${btstSc}/9★ · SL ₹${trade.activeSl.toFixed(2)})`,
      });
    } else {
      return closeAll(
        ltp,
        'TIME_1515',
        `15:15 IST intraday square-off @ ₹${ltp.toFixed(2)}`
      );
    }
  }

  // 6. BTST/STBT Next-Trading-Day Exit (09:45 IST cutoff)
  const openedDateIst = trade.entryDateIst ?? toIstDateKey(trade.openedAtIso);
  const currentDateIst = market.currentDateIst ?? getIstClockNow().dateKey;
  if (
    (trade.status as string) !== 'CLOSED' &&
    trade.strategyMode === 'BTST_STBT' &&
    currentDateIst > openedDateIst &&
    istHhmm >= 945
  ) {
    return closeAll(
      ltp,
      'BTST_NEXT_OPEN_EXIT',
      `BTST/STBT next-day 09:45 IST exit @ ₹${ltp.toFixed(2)}`
    );
  }

  updateLiveMetrics(trade, ltp);
  return trade;
}

export function listManagedTrades(): ManagedTrade[] {
  return managedTrades;
}

export function applyManagedTradeAction(
  id: string,
  action: 'FLATTEN' | 'MOVE_SL_BE' | 'PROMOTE_BTST' | 'UPDATE_SL',
  params?: { price?: number; sl?: number }
): ManagedTrade | null {
  const trade = managedTrades.find((t) => t.id === id);
  if (!trade) return null;
  const { timeIst } = getCurrentIstTimeStr();

  if (action === 'MOVE_SL_BE' && trade.status !== 'CLOSED') {
    trade.activeSl = trade.entryPrice;
    trade.stopStage = 'BREAKEVEN';
    trade.events.push({
      timeIst,
      action: 'MANUAL_BE',
      detail: `SL moved to Entry ₹${trade.entryPrice.toFixed(2)}`,
    });
  } else if (action === 'PROMOTE_BTST' && trade.status !== 'CLOSED') {
    trade.productType = 'CNC';
    trade.stopStage = 'BTST_CARRY';
    trade.events.push({
      timeIst,
      action: 'PROMOTE_BTST',
      detail: `Converted to CNC BTST_CARRY (SL ₹${trade.activeSl.toFixed(2)})`,
    });
  } else if (
    action === 'UPDATE_SL' &&
    trade.status !== 'CLOSED' &&
    typeof params?.sl === 'number' &&
    Number.isFinite(params.sl) &&
    params.sl > 0
  ) {
    trade.activeSl = Number(params.sl.toFixed(2));
    trade.events.push({
      timeIst,
      action: 'UPDATE_SL',
      detail: `Manual SL set to ₹${trade.activeSl.toFixed(2)}`,
    });
  } else if (action === 'FLATTEN' && trade.status !== 'CLOSED') {
    const exitPx =
      typeof params?.price === 'number' && Number.isFinite(params.price) && params.price > 0
        ? params.price
        : trade.lastPrice;
    const dir = trade.side === 'SHORT' ? -1 : 1;
    trade.realizedPnlInr = Number(
      (trade.realizedPnlInr + (exitPx - trade.entryPrice) * dir * trade.remainingQty).toFixed(2)
    );
    trade.remainingQty = 0;
    trade.status = 'CLOSED';
    trade.exitReason = 'MANUAL_FLATTEN';
    trade.closedAtIso = new Date().toISOString();
    trade.events.push({
      timeIst,
      action: 'MANUAL_FLATTEN',
      detail: `Flattened @ ₹${exitPx.toFixed(2)}`,
    });
    updateLiveMetrics(trade, exitPx);
  }

  persistManagedTrades();
  return trade;
}

export function syncManagedTradesWithMarket(
  priceLookup: (ticker: string) => number | null,
  autoPromoteBtst = true,
  options?: { forceEvaluate?: boolean }
): ManagedTrade[] {
  if (!options?.forceEvaluate && !isTradeInitiationAllowedIst()) {
    return managedTrades;
  }
  let changed = false;
  for (const t of managedTrades) {
    if (t.status === 'CLOSED') continue;
    const px = priceLookup(t.ticker);
    if (px && Number.isFinite(px) && px > 0) {
      evaluateSingleManagedTrade(t, { ltp: px, autoPromoteBtst });
      changed = true;
    }
  }
  if (changed) persistManagedTrades();
  return managedTrades;
}
