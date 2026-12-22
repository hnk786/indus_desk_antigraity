/**
 * Shared Initial Stop-Loss & Risk Protection Engine for both Altron and Hilega Milega.
 *
 * Covers:
 *  1. Structural Spot Initial SL with ATR(14) sanity guard (clamped to [0.5x ATR, 2.0x ATR])
 *  2. Timeframe-calibrated Option-Premium Hard SL ladder (15m/1H/1D/1W)
 *  3. Chronological first-hit evaluator (SL before T1 vs T1 before SL + BE / T1 Lock trail)
 */

export type SlStage = 'INITIAL' | 'BREAKEVEN' | 'T1_LOCK';

export interface OptionBarInput {
  timestamp: number;
  open: number;
  high: number;
  low: number;
  close: number;
}

export interface SpotInitialSlInput {
  side: 'LONG' | 'SHORT';
  entryPrice: number;
  candleLow?: number | null;
  candleHigh?: number | null;
  prevLow?: number | null;
  prevHigh?: number | null;
  ema20?: number | null;
  orH?: number | null;
  orL?: number | null;
  atr14?: number | null;
  setupKind?: 'ORB' | 'REVERSAL' | 'ADD_20SMA' | 'BREAKOUT' | 'GENERAL';
}

export interface SpotInitialSlResult {
  initialSl: number;
  riskPerShare: number;
  riskPct: number;
  clampedByAtr: 'NONE' | 'MIN_ATR' | 'MAX_ATR';
  reason: string;
}

export function getDefaultOptionSlPct(timeframe?: string | null): number {
  const tf = String(timeframe ?? '15m').trim();
  if (tf === '5m' || tf === '3m') return 10;
  if (tf === '15m') return 12;
  if (tf === '1h' || tf === '60m') return 18;
  if (tf === '4h') return 22;
  if (tf === '1d') return 25;
  if (tf === '1w' || tf === '1M') return 30;
  return 15;
}

export function getOptionTargetLadder(timeframe?: string | null): [number, number, number] {
  const tf = String(timeframe ?? '15m').trim();
  if (tf === '15m' || tf === '5m' || tf === '3m') return [10, 20, 30];
  if (tf === '1h' || tf === '60m' || tf === '4h') return [20, 40, 60];
  if (tf === '1d') return [30, 60, 90];
  if (tf === '1w' || tf === '1M') return [50, 100, 150];
  return [10, 20, 30];
}

function r2(n: number): number {
  return Number(n.toFixed(2));
}

function isPos(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v) && v > 0;
}

/**
 * Computes a structural spot initial stop-loss clamped strictly inside
 * [0.5 * ATR(14), 2.0 * ATR(14)] so it is never too tight (wick noise)
 * and never too wide (catastrophic risk).
 */
export function computeSpotInitialSl(input: SpotInitialSlInput): SpotInitialSlResult {
  const { side, entryPrice, setupKind = 'GENERAL' } = input;
  const fallbackAtr = entryPrice * 0.015;
  const atr = isPos(input.atr14) ? input.atr14 : fallbackAtr;
  const minRisk = atr * 0.5;
  const maxRisk = atr * 2.0;

  let rawSl: number | null = null;
  let reason = 'ATR fallback';

  if (side === 'LONG') {
    if (setupKind === 'ORB') {
      const cLow = isPos(input.candleLow) && input.candleLow < entryPrice ? input.candleLow : null;
      const orh = isPos(input.orH) && input.orH < entryPrice ? input.orH : null;
      if (cLow !== null && orh !== null) {
        rawSl = Math.max(cLow, orh);
        reason = rawSl === orh ? 'ORB boundary' : 'Breakout candle low';
      } else if (cLow !== null) {
        rawSl = cLow;
        reason = 'Breakout candle low';
      } else if (orh !== null) {
        rawSl = orh;
        reason = 'ORB boundary';
      }
    } else if (setupKind === 'ADD_20SMA' && isPos(input.ema20) && input.ema20 < entryPrice) {
      rawSl = input.ema20 - atr * 0.5;
      reason = '20 EMA − 0.5×ATR';
    } else if (setupKind === 'REVERSAL') {
      const lows = [input.candleLow, input.prevLow].filter(
        (v): v is number => isPos(v) && v < entryPrice
      );
      if (lows.length > 0) {
        rawSl = Math.min(...lows) - atr * 0.15;
        reason = 'Swing low − 0.15×ATR';
      }
    } else if (isPos(input.candleLow) && input.candleLow < entryPrice) {
      rawSl = input.candleLow - atr * 0.15;
      reason = 'Candle low − 0.15×ATR';
    }

    if (rawSl === null || rawSl >= entryPrice) {
      rawSl = entryPrice - atr;
      reason = '1.0×ATR structural fallback';
    }

    let risk = entryPrice - rawSl;
    let clampedByAtr: SpotInitialSlResult['clampedByAtr'] = 'NONE';
    if (risk < minRisk) {
      rawSl = entryPrice - minRisk;
      risk = minRisk;
      clampedByAtr = 'MIN_ATR';
      reason = `${reason} (widened to 0.5×ATR)`;
    } else if (risk > maxRisk) {
      rawSl = entryPrice - maxRisk;
      risk = maxRisk;
      clampedByAtr = 'MAX_ATR';
      reason = `${reason} (capped at 2.0×ATR)`;
    }

    return {
      initialSl: r2(Math.max(0.05, rawSl)),
      riskPerShare: r2(risk),
      riskPct: r2((risk / entryPrice) * 100),
      clampedByAtr,
      reason,
    };
  }

  // SHORT mirrored
  if (setupKind === 'ORB') {
    const cHigh = isPos(input.candleHigh) && input.candleHigh > entryPrice ? input.candleHigh : null;
    const orl = isPos(input.orL) && input.orL > entryPrice ? input.orL : null;
    if (cHigh !== null && orl !== null) {
      rawSl = Math.min(cHigh, orl);
      reason = rawSl === orl ? 'ORB boundary' : 'Breakdown candle high';
    } else if (cHigh !== null) {
      rawSl = cHigh;
      reason = 'Breakdown candle high';
    } else if (orl !== null) {
      rawSl = orl;
      reason = 'ORB boundary';
    }
  } else if (setupKind === 'ADD_20SMA' && isPos(input.ema20) && input.ema20 > entryPrice) {
    rawSl = input.ema20 + atr * 0.5;
    reason = '20 EMA + 0.5×ATR';
  } else if (setupKind === 'REVERSAL') {
    const highs = [input.candleHigh, input.prevHigh].filter(
      (v): v is number => isPos(v) && v > entryPrice
    );
    if (highs.length > 0) {
      rawSl = Math.max(...highs) + atr * 0.15;
      reason = 'Swing high + 0.15×ATR';
    }
  } else if (isPos(input.candleHigh) && input.candleHigh > entryPrice) {
    rawSl = input.candleHigh + atr * 0.15;
    reason = 'Candle high + 0.15×ATR';
  }

  if (rawSl === null || rawSl <= entryPrice) {
    rawSl = entryPrice + atr;
    reason = '1.0×ATR structural fallback';
  }

  let risk = rawSl - entryPrice;
  let clampedByAtr: SpotInitialSlResult['clampedByAtr'] = 'NONE';
  if (risk < minRisk) {
    rawSl = entryPrice + minRisk;
    risk = minRisk;
    clampedByAtr = 'MIN_ATR';
    reason = `${reason} (widened to 0.5×ATR)`;
  } else if (risk > maxRisk) {
    rawSl = entryPrice + maxRisk;
    risk = maxRisk;
    clampedByAtr = 'MAX_ATR';
    reason = `${reason} (capped at 2.0×ATR)`;
  }

  return {
    initialSl: r2(rawSl),
    riskPerShare: r2(risk),
    riskPct: r2((risk / entryPrice) * 100),
    clampedByAtr,
    reason,
  };
}

export interface OptionStopEvaluationResult {
  initialSlPct: number;
  initialSlPrice: number;
  activeSlPct: number;
  activeSlPrice: number;
  slStage: SlStage;
  t1Hit: boolean;
  t2Hit: boolean;
  t3Hit: boolean;
  slHit: boolean;
  slHitBeforeT1: boolean;
  exitGainPct: number;
  exitReason: 'T3_TARGET' | 'T2_TRAIL' | 'BE_STOP' | 'INITIAL_SL' | 'STILL_OPEN';
  exitTsMs: number | null;
}

/**
 * Chronologically evaluates an option trade with:
 *  - Hard initial option SL (-slPct%)
 *  - ⅓ scaled exit at T1, T2, T3
 *  - Auto-trailing: T1 hit -> SL moves to Breakeven (0%), T2 hit -> SL moves to T1
 */
export function evaluateStopLossLadder(params: {
  entryOptionPrice: number;
  bars: OptionBarInput[];
  sinceTsMs: number;
  slPct: number;
  targets: [number, number, number];
  moveSlToBeOnT1?: boolean;
  moveSlToT1OnT2?: boolean;
}): OptionStopEvaluationResult {
  const { entryOptionPrice, bars, sinceTsMs, slPct, targets } = params;
  const moveBe = params.moveSlToBeOnT1 ?? true;
  const moveT1 = params.moveSlToT1OnT2 ?? true;
  const [t1Pct, t2Pct, t3Pct] = targets;

  const initialSlPrice = r2(entryOptionPrice * (1 - slPct / 100));
  let activeSlPct = -slPct;
  let slStage: SlStage = 'INITIAL';
  let t1Hit = false;
  let t2Hit = false;
  let t3Hit = false;
  let slHit = false;
  let slHitBeforeT1 = false;
  let exitTsMs: number | null = null;
  let exitReason: OptionStopEvaluationResult['exitReason'] = 'STILL_OPEN';

  const t1Px = entryOptionPrice * (1 + t1Pct / 100);
  const t2Px = entryOptionPrice * (1 + t2Pct / 100);
  const t3Px = entryOptionPrice * (1 + t3Pct / 100);

  const sorted = [...bars]
    .map((b) => ({ ...b, tsMs: b.timestamp > 1e12 ? b.timestamp : b.timestamp * 1000 }))
    .filter((b) => b.tsMs > sinceTsMs && b.low > 0 && b.high > 0)
    .sort((a, b) => a.tsMs - b.tsMs);

  let lastClose = entryOptionPrice;

  for (const b of sorted) {
    lastClose = b.close;
    const stopPx = entryOptionPrice * (1 + activeSlPct / 100);

    // Conservative intrabar order: check stop first when bar spans both
    if (b.low <= stopPx) {
      slHit = true;
      exitTsMs = b.tsMs;
      if (!t1Hit) {
        slHitBeforeT1 = true;
        exitReason = 'INITIAL_SL';
      } else if (slStage === 'T1_LOCK') {
        exitReason = 'T2_TRAIL';
      } else {
        exitReason = 'BE_STOP';
      }
      break;
    }

    if (!t1Hit && b.high >= t1Px) {
      t1Hit = true;
      if (moveBe && activeSlPct < 0) {
        activeSlPct = 0;
        slStage = 'BREAKEVEN';
      }
    }
    if (!t2Hit && b.high >= t2Px) {
      t2Hit = true;
      if (moveT1 && activeSlPct < t1Pct) {
        activeSlPct = t1Pct;
        slStage = 'T1_LOCK';
      }
    }
    if (!t3Hit && b.high >= t3Px) {
      t3Hit = true;
      exitTsMs = b.tsMs;
      exitReason = 'T3_TARGET';
      break;
    }
  }

  let exitGainPct: number;
  if (t3Hit) {
    exitGainPct = (t1Pct + t2Pct + t3Pct) / 3;
  } else if (t2Hit && slHit) {
    // 1/3 at T1, 1/3 at T2, 1/3 trailed at activeSlPct (T1 if enabled)
    exitGainPct = (t1Pct + t2Pct + activeSlPct) / 3;
  } else if (t1Hit && slHit) {
    // 1/3 at T1, 2/3 stopped at breakeven (0%)
    exitGainPct = (t1Pct + activeSlPct * 2) / 3;
  } else if (slHit) {
    exitGainPct = -slPct;
  } else {
    const curPct = ((lastClose - entryOptionPrice) / entryOptionPrice) * 100;
    if (t2Hit) exitGainPct = (t1Pct + t2Pct + curPct) / 3;
    else if (t1Hit) exitGainPct = (t1Pct + curPct * 2) / 3;
    else exitGainPct = curPct;
  }

  return {
    initialSlPct: -slPct,
    initialSlPrice,
    activeSlPct,
    activeSlPrice: r2(entryOptionPrice * (1 + activeSlPct / 100)),
    slStage,
    t1Hit,
    t2Hit,
    t3Hit,
    slHit,
    slHitBeforeT1,
    exitGainPct: r2(exitGainPct),
    exitReason,
    exitTsMs,
  };
}
