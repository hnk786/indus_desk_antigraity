import {
  computeSmaSeries,
  evaluateHilegaMilegaSeries,
  type HilegaMilegaSnapshot,
  type OhlcvBar,
} from './hilegaMilegaEngine.ts';
import type { RealValuationPercentileResult } from '../db/valuationHistoryDb.ts';
import type { MacroCycleSnapshot } from '../services/macroCycleService.ts';

export type HmTradingStyle = 'INTRADAY' | 'SWING' | 'POSITIONAL' | 'INVESTMENT';
export type HmGateMode = 'STRICT_50' | 'ALLOW_EARLY_TURN';
export type HmDirection = 'TOP' | 'BOTTOM' | 'NONE';

export interface HmStarItem {
  star: 1 | 2 | 3 | 4 | 5 | 6 | 7;
  label: string;
  passed: boolean;
  na?: boolean;
  detail: string;
  dataSourceNote?: string;
}

export interface HmPenaltyItem {
  code: string;
  deduction: number;
  reason: string;
}

export interface Hm7StarResult {
  style: HmTradingStyle;
  gateMode: HmGateMode;
  direction: HmDirection;
  gatePassed: boolean;
  gateModeUsed: '50_CROSS' | 'EARLY_EXTREME' | 'FAILED';
  rawStars: number;
  activeStarsDenominator: number;
  penaltyStars: number;
  finalStars: number;
  minStarsToAct: number;
  qualified: boolean;
  stars: HmStarItem[];
  penalties: HmPenaltyItem[];
  actionHint: string;
  stopHint: string;
  exitHint: string;
  mainTimeframe: string;
  htfTimeframe: string;
}

export interface Hm7StarParams {
  style: HmTradingStyle;
  gateMode?: HmGateMode;
  mainBars: OhlcvBar[];
  htfBars?: OhlcvBar[];
  // Optional stock/market context
  deliveryPct?: number | null;
  high52w?: number | null;
  low52w?: number | null;
  rsOutperforming?: boolean | null; // true if outperforming Nifty/sector
  earningsImminent?: boolean;
  earningsGrowthPct?: number | null;
  isExpiryDay?: boolean;
  // Macro & real valuation context (Investment / Positional)
  above200DmaPct?: number | null;
  indiaVix?: number | null;
  fiiStance?: 'RISK_ON_BULLISH' | 'DEFENSIVE_BEARISH' | 'HEDGED_NEUTRAL' | null;
  niftyAbove200Dma?: boolean | null;
  realValuation?: RealValuationPercentileResult | null;
  beerRatio?: number | null;
  macroCycle?: MacroCycleSnapshot | null;
  mainTimeframeLabel?: string;
  htfTimeframeLabel?: string;
}

function getBarEpochSec(b: OhlcvBar, fallback: number): number {
  const raw = b.timestamp ?? b.time ?? fallback;
  return raw > 1e12 ? Math.floor(raw / 1000) : Math.floor(raw);
}

function toIstParts(epochSec: number): { dateKey: string; minuteOfDay: number } {
  const d = new Date((epochSec + 330 * 60) * 1000);
  const dateKey = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(
    d.getUTCDate()
  ).padStart(2, '0')}`;
  const minuteOfDay = d.getUTCHours() * 60 + d.getUTCMinutes();
  return { dateKey, minuteOfDay };
}

export function computeSessionVwapSeries(bars: OhlcvBar[]): Array<number | null> {
  const out: Array<number | null> = new Array(bars.length).fill(null);
  let curDay = '';
  let pvSum = 0;
  let vSum = 0;
  for (let i = 0; i < bars.length; i++) {
    const b = bars[i];
    const { dateKey } = toIstParts(getBarEpochSec(b, i * 300));
    if (dateKey !== curDay) {
      curDay = dateKey;
      pvSum = 0;
      vSum = 0;
    }
    const typ = (b.high + b.low + b.close) / 3;
    const vol = Math.max(0, b.volume ?? 0);
    pvSum += typ * vol;
    vSum += vol;
    out[i] = vSum > 0 ? pvSum / vSum : typ;
  }
  return out;
}

export interface DailyPivotLevels {
  prevHigh: number;
  prevLow: number;
  prevClose: number;
  pivot: number;
  bc: number;
  tc: number;
  r1: number;
  s1: number;
  orbHigh: number;
  orbLow: number;
}

export function computeDailyPivotsAndCpr(bars: OhlcvBar[]): DailyPivotLevels | null {
  if (bars.length < 4) return null;
  const byDay = new Map<string, OhlcvBar[]>();
  for (let i = 0; i < bars.length; i++) {
    const { dateKey } = toIstParts(getBarEpochSec(bars[i], i * 300));
    const arr = byDay.get(dateKey) ?? [];
    arr.push(bars[i]);
    byDay.set(dateKey, arr);
  }
  const days = Array.from(byDay.keys()).sort();
  if (days.length < 2) return null;
  const prevBars = byDay.get(days[days.length - 2])!;
  const curBars = byDay.get(days[days.length - 1])!;
  const prevHigh = Math.max(...prevBars.map((b) => b.high));
  const prevLow = Math.min(...prevBars.map((b) => b.low));
  const prevClose = prevBars[prevBars.length - 1].close;
  const pivot = (prevHigh + prevLow + prevClose) / 3;
  const bcRaw = (prevHigh + prevLow) / 2;
  const tcRaw = 2 * pivot - bcRaw;
  const bc = Math.min(bcRaw, tcRaw);
  const tc = Math.max(bcRaw, tcRaw);
  const r1 = 2 * pivot - prevLow;
  const s1 = 2 * pivot - prevHigh;
  const orbSlice = curBars.slice(0, Math.min(2, curBars.length));
  const orbHigh = Math.max(...orbSlice.map((b) => b.high));
  const orbLow = Math.min(...orbSlice.map((b) => b.low));
  return { prevHigh, prevLow, prevClose, pivot, bc, tc, r1, s1, orbHigh, orbLow };
}

export function computeObvSeries(bars: OhlcvBar[]): number[] {
  const out: number[] = new Array(bars.length).fill(0);
  for (let i = 1; i < bars.length; i++) {
    const vol = Math.max(0, bars[i].volume ?? 0);
    if (bars[i].close > bars[i - 1].close) out[i] = out[i - 1] + vol;
    else if (bars[i].close < bars[i - 1].close) out[i] = out[i - 1] - vol;
    else out[i] = out[i - 1];
  }
  return out;
}

export function detectReversalCandle(
  bars: OhlcvBar[],
  direction: 'TOP' | 'BOTTOM'
): { matched: boolean; pattern: string | null } {
  const n = bars.length;
  if (n < 3) return { matched: false, pattern: null };
  const c = bars[n - 1];
  const p = bars[n - 2];
  const p2 = bars[n - 3];
  const range = Math.max(1e-6, c.high - c.low);
  const bodyTop = Math.max(c.open, c.close);
  const bodyBot = Math.min(c.open, c.close);
  const upperWick = c.high - bodyTop;
  const lowerWick = bodyBot - c.low;

  if (direction === 'TOP') {
    const bearEngulf = c.close < c.open && p.close > p.open && c.close <= p.open && c.open >= p.close;
    if (bearEngulf) return { matched: true, pattern: 'Bearish Engulfing' };
    if (upperWick / range >= 0.45 && c.close <= c.open + range * 0.15) {
      return { matched: true, pattern: 'Shooting Star / Rejection Wick' };
    }
    const p2Bull = p2.close > p2.open;
    const pSmall = Math.abs(p.close - p.open) <= (p2.close - p2.open) * 0.45;
    const cBearMid = c.close < (p2.open + p2.close) / 2 && c.close < c.open;
    if (p2Bull && pSmall && cBearMid) return { matched: true, pattern: 'Evening Star' };
    return { matched: false, pattern: null };
  }

  const bullEngulf = c.close > c.open && p.close < p.open && c.close >= p.open && c.open <= p.close;
  if (bullEngulf) return { matched: true, pattern: 'Bullish Engulfing' };
  if (lowerWick / range >= 0.45 && c.close >= c.open - range * 0.15) {
    return { matched: true, pattern: 'Hammer / Lower Rejection' };
  }
  const p2Bear = p2.close < p2.open;
  const pSmall = Math.abs(p.close - p.open) <= (p2.open - p2.close) * 0.45;
  const cBullMid = c.close > (p2.open + p2.close) / 2 && c.close > c.open;
  if (p2Bear && pSmall && cBullMid) return { matched: true, pattern: 'Morning Star' };
  return { matched: false, pattern: null };
}

export function evaluateStructureShift(
  bars: OhlcvBar[],
  direction: 'TOP' | 'BOTTOM'
): { matched: boolean; detail: string } {
  if (bars.length < 12) return { matched: false, detail: 'Need >= 12 bars for structure' };
  const lastClose = bars[bars.length - 1].close;
  const mid = bars.length - 5;
  const priorSlice = bars.slice(Math.max(0, mid - 7), mid);
  const recentSlice = bars.slice(mid, bars.length - 1);
  if (priorSlice.length === 0 || recentSlice.length === 0) {
    return { matched: false, detail: 'Insufficient swing window' };
  }

  if (direction === 'TOP') {
    const priorHigh = Math.max(...priorSlice.map((b) => b.high));
    const recentHigh = Math.max(...recentSlice.map((b) => b.high));
    const lastHigherLow = Math.min(...recentSlice.map((b) => b.low));
    const lowerHigh = recentHigh < priorHigh;
    const brokeLow = lastClose < lastHigherLow;
    if (lowerHigh && brokeLow) {
      return { matched: true, detail: `LH (${recentHigh.toFixed(1)} < ${priorHigh.toFixed(1)}) + broke HL ${lastHigherLow.toFixed(1)}` };
    }
    if (brokeLow) return { matched: true, detail: `Broke prior HL ${lastHigherLow.toFixed(1)}` };
    return { matched: false, detail: 'No LH + HL breakdown yet' };
  }

  const priorLow = Math.min(...priorSlice.map((b) => b.low));
  const recentLow = Math.min(...recentSlice.map((b) => b.low));
  const lastLowerHigh = Math.max(...recentSlice.map((b) => b.high));
  const higherLow = recentLow > priorLow;
  const brokeHigh = lastClose > lastLowerHigh;
  if (higherLow && brokeHigh) {
    return { matched: true, detail: `HL (${recentLow.toFixed(1)} > ${priorLow.toFixed(1)}) + broke LH ${lastLowerHigh.toFixed(1)}` };
  }
  if (brokeHigh) return { matched: true, detail: `Broke prior LH ${lastLowerHigh.toFixed(1)}` };
  return { matched: false, detail: 'No HL + LH breakout yet' };
}

function nearLevel(price: number, level: number, tolPct: number): boolean {
  return level > 0 && Math.abs(price - level) / level <= tolPct;
}

function styleMeta(style: HmTradingStyle): {
  minStars: number;
  mainTf: string;
  htfTf: string;
  actionHint: string;
  stopHint: string;
  exitHint: string;
} {
  switch (style) {
    case 'INTRADAY':
      return {
        minStars: 5,
        mainTf: '15m / 5m',
        htfTf: '30m / 1H',
        actionHint: 'High-conviction intraday fade/reversal (5★+ required due to noise & cost drag).',
        stopHint: 'Beyond swing extreme / VWAP reclaim stop.',
        exitHint: 'VWAP reclaim, opposite HM cross, or 15:15 IST square-off.',
      };
    case 'SWING':
      return {
        minStars: 4,
        mainTf: '1D',
        htfTf: '1W',
        actionHint: 'Swing reversal setup (4–5★+): size position from swing-stop distance.',
        stopHint: 'Beyond daily swing extreme + 0.5× ATR(14) buffer.',
        exitHint: 'Opposite daily HM cross, trail 20 EMA, or prior swing target.',
      };
    case 'POSITIONAL':
      return {
        minStars: 4,
        mainTf: '1W',
        htfTf: '1M',
        actionHint: 'Scale in/out in 2–3 tranches rather than all-at-once (4★+).',
        stopHint: 'Wide weekly swing extreme + ATR buffer.',
        exitHint: 'Opposite weekly HM cross or major structure break.',
      };
    case 'INVESTMENT':
      return {
        minStars: 4,
        mainTf: '1M',
        htfTf: '1W',
        actionHint: 'Allocation band shift (trim 10–25% at tops, stagger adds at bottoms) — never all-in/out.',
        stopHint: 'Position sizing, rebalancing bands & business thesis check (no tight price stop).',
        exitHint: 'Valuation mean-reversion or thesis break.',
      };
  }
}

export function evaluateHm7StarSetup(params: Hm7StarParams): Hm7StarResult {
  const { style, mainBars, htfBars } = params;
  const gateMode: HmGateMode = params.gateMode ?? 'STRICT_50';
  const meta = styleMeta(style);

  if (!mainBars || mainBars.length < 35) {
    return {
      style,
      gateMode,
      direction: 'NONE',
      gatePassed: false,
      gateModeUsed: 'FAILED',
      rawStars: 0,
      activeStarsDenominator: 7,
      penaltyStars: 0,
      finalStars: 0,
      minStarsToAct: meta.minStars,
      qualified: false,
      stars: [],
      penalties: [],
      actionHint: meta.actionHint,
      stopHint: meta.stopHint,
      exitHint: meta.exitHint,
      mainTimeframe: meta.mainTf,
      htfTimeframe: meta.htfTf,
    };
  }

  const hmSeries = evaluateHilegaMilegaSeries(mainBars, { mode: 'STATE_MACHINE' });
  const lastIdx = mainBars.length - 1;
  const lastPt = hmSeries[lastIdx];
  const lastSnap: HilegaMilegaSnapshot | null = lastPt?.snapshot ?? null;
  const curBar = mainBars[lastIdx];

  const htfSeries = htfBars && htfBars.length >= 35 ? evaluateHilegaMilegaSeries(htfBars, { mode: 'STATE_MACHINE' }) : null;
  const htfSnap = htfSeries ? htfSeries[htfSeries.length - 1]?.snapshot ?? null : null;

  const rsi9 = lastSnap?.rsi9 ?? 50;
  const ema3 = lastSnap?.ema3 ?? 50;
  const wma21 = lastSnap?.wma21 ?? 50;
  const atr14 = lastSnap?.atr14 ?? Math.max(1, curBar.close * 0.015);
  const ema20 = lastSnap?.ema20 ?? curBar.close;

  // Detect recent 3-bar HM trigger direction (both RSI & EMA3 crossed WMA21)
  let crossedDown3 = false;
  let crossedUp3 = false;
  for (let k = Math.max(1, lastIdx - 2); k <= lastIdx; k++) {
    const p = hmSeries[k];
    const prev = hmSeries[k - 1];
    if (
      p?.rsi9 != null && p.ema3 != null && p.wma21 != null &&
      prev?.rsi9 != null && prev.ema3 != null && prev.wma21 != null
    ) {
      if (p.rsi9 < p.wma21 && p.ema3 < p.wma21 && (prev.rsi9 >= prev.wma21 || prev.ema3 >= prev.wma21)) {
        crossedDown3 = true;
      }
      if (p.rsi9 > p.wma21 && p.ema3 > p.wma21 && (prev.rsi9 <= prev.wma21 || prev.ema3 <= prev.wma21)) {
        crossedUp3 = true;
      }
    }
  }

  // Pick candidate direction
  let direction: HmDirection = 'NONE';
  if (crossedDown3 && !crossedUp3) direction = 'TOP';
  else if (crossedUp3 && !crossedDown3) direction = 'BOTTOM';
  else if (lastSnap?.tbKind === 'TOP' || lastSnap?.tbKind === 'BOTTOM') direction = lastSnap.tbKind;
  else if (rsi9 >= 60) direction = 'TOP';
  else if (rsi9 <= 40) direction = 'BOTTOM';

  const star1Passed = direction === 'TOP' ? crossedDown3 : direction === 'BOTTOM' ? crossedUp3 : false;
  const strictRegimePassed =
    direction === 'TOP' ? rsi9 < 50 && ema3 < 50 : direction === 'BOTTOM' ? rsi9 > 50 && ema3 > 50 : false;
  const earlyExtremePassed =
    gateMode === 'ALLOW_EARLY_TURN' &&
    star1Passed &&
    (direction === 'TOP'
      ? Math.max(...hmSeries.slice(Math.max(0, lastIdx - 3), lastIdx + 1).map((p) => p?.rsi9 ?? 50)) >= 70
      : Math.min(...hmSeries.slice(Math.max(0, lastIdx - 3), lastIdx + 1).map((p) => p?.rsi9 ?? 50)) <= 30);

  const star2Passed = strictRegimePassed || earlyExtremePassed;
  const gatePassed = star1Passed && star2Passed;
  const gateModeUsed: Hm7StarResult['gateModeUsed'] = !gatePassed
    ? 'FAILED'
    : strictRegimePassed
      ? '50_CROSS'
      : 'EARLY_EXTREME';

  const divMatched =
    direction === 'TOP'
      ? (lastSnap?.tbFactors ?? []).some((f) => /Bear Div/i.test(f))
      : (lastSnap?.tbFactors ?? []).some((f) => /Bull Div/i.test(f));

  const stars: HmStarItem[] = [
    {
      star: 1,
      label: 'HM Trigger (≤3 bars)',
      passed: star1Passed,
      detail: star1Passed
        ? `RSI(9) & EMA(3) crossed ${direction === 'TOP' ? 'below' : 'above'} WMA(21) within 3 bars`
        : 'Awaiting RSI(9) & EMA(3) cross of WMA(21)',
    },
    {
      star: 2,
      label: '50-Line Regime Gate',
      passed: star2Passed,
      detail: strictRegimePassed
        ? `RSI (${rsi9.toFixed(1)}) & EMA3 (${ema3.toFixed(1)}) confirmed ${direction === 'TOP' ? '< 50' : '> 50'}`
        : earlyExtremePassed
          ? `Early Extreme Turn (from ${direction === 'TOP' ? '>=70' : '<=30'} zone)`
          : `RSI (${rsi9.toFixed(1)}) / EMA3 (${ema3.toFixed(1)}) not across 50 yet`,
    },
  ];

  const penalties: HmPenaltyItem[] = [];
  const volumes = mainBars.map((b) => Math.max(0, b.volume ?? 0));
  const volSma20 = computeSmaSeries(volumes, 20);
  const avgVol = volSma20[lastIdx] ?? 0;
  const curVolRatio = avgVol > 0 ? volumes[lastIdx] / avgVol : 0;
  const prevVolRatio = lastIdx >= 1 && (volSma20[lastIdx - 1] ?? 0) > 0 ? volumes[lastIdx - 1] / (volSma20[lastIdx - 1] ?? 1) : 0;
  const candle = direction === 'NONE' ? { matched: false, pattern: null } : detectReversalCandle(mainBars, direction);
  const obv = computeObvSeries(mainBars);
  const obvDiv =
    direction === 'TOP'
      ? curBar.high > mainBars[Math.max(0, lastIdx - 10)].high && obv[lastIdx] < obv[Math.max(0, lastIdx - 10)]
      : direction === 'BOTTOM'
        ? curBar.low < mainBars[Math.max(0, lastIdx - 10)].low && obv[lastIdx] > obv[Math.max(0, lastIdx - 10)]
        : false;

  if (style === 'INTRADAY') {
    const vwapSeries = computeSessionVwapSeries(mainBars);
    const vwap = vwapSeries[lastIdx] ?? curBar.close;
    const vwapDistAtr = atr14 > 0 ? (curBar.close - vwap) / atr14 : 0;
    const stretchOk =
      direction === 'TOP'
        ? vwapDistAtr >= 1.5 || rsi9 >= 70 || divMatched
        : direction === 'BOTTOM'
          ? vwapDistAtr <= -1.5 || rsi9 <= 30 || divMatched
          : false;
    stars.push({
      star: 3,
      label: 'Intraday Stretch (VWAP/RSI)',
      passed: stretchOk,
      detail: `VWAP dist ${vwapDistAtr >= 0 ? '+' : ''}${vwapDistAtr.toFixed(2)} ATR · RSI ${rsi9.toFixed(1)}${divMatched ? ' · Div' : ''}`,
    });

    const pivots = computeDailyPivotsAndCpr(mainBars);
    const locLevels = pivots
      ? [pivots.prevHigh, pivots.prevLow, pivots.tc, pivots.bc, pivots.r1, pivots.s1, pivots.orbHigh, pivots.orbLow]
      : [];
    const locHit = locLevels.some((lv) => nearLevel(curBar.close, lv, 0.004) || (curBar.low <= lv && curBar.high >= lv));
    stars.push({
      star: 4,
      label: 'Location (PDH/L, CPR, ORB)',
      passed: locHit,
      detail: locHit ? 'Price tested PDH/L, CPR, Pivot R1/S1, or ORB level' : 'No key intraday pivot/CPR/ORB confluence',
    });

    stars.push({
      star: 5,
      label: 'Reversal Candle at Level',
      passed: candle.matched,
      detail: candle.matched ? `${candle.pattern}` : 'No shooting star / hammer / engulfing candle',
    });

    const volExhaust = prevVolRatio >= 1.35 && curVolRatio < prevVolRatio * 0.85;
    stars.push({
      star: 6,
      label: 'Volume Exhaustion',
      passed: volExhaust,
      detail: volExhaust
        ? `Spike ${prevVolRatio.toFixed(2)}x → weaker ${curVolRatio.toFixed(2)}x follow-through`
        : `Vol ${curVolRatio.toFixed(2)}x (prev ${prevVolRatio.toFixed(2)}x)`,
    });

    const htfAligned = htfSnap
      ? direction === 'TOP'
        ? htfSnap.side === 'SHORT' || htfSnap.rsi9 < 50
        : direction === 'BOTTOM'
          ? htfSnap.side === 'LONG' || htfSnap.rsi9 > 50
          : false
      : false;
    stars.push({
      star: 7,
      label: '30m/1H HM Aligned',
      passed: htfAligned,
      na: !htfSnap,
      detail: htfSnap ? `HTF RSI ${htfSnap.rsi9.toFixed(1)} · Side ${htfSnap.side}` : 'HTF bars unavailable',
    });

    const { minuteOfDay } = toIstParts(getBarEpochSec(curBar, lastIdx * 900));
    if (minuteOfDay >= 9 * 60 + 15 && minuteOfDay < 9 * 60 + 30) {
      penalties.push({ code: 'FIRST_15M_OPEN', deduction: 1, reason: 'First 15 min opening gap distorts RSI' });
    }
    const wmaSlope = Math.abs(lastSnap?.wmaSlope ?? 0);
    if (wmaSlope < 0.25 && wma21 >= 46 && wma21 <= 54) {
      penalties.push({ code: 'FLAT_WMA_CHOP', deduction: 1, reason: 'Flat WMA(21) near 50 equilibrium (chop)' });
    }
    if (params.isExpiryDay) {
      penalties.push({ code: 'EXPIRY_DAY', deduction: 1, reason: 'Expiry-day gamma whipsaw risk' });
    }
  } else if (style === 'SWING') {
    const ema20DistAtr = atr14 > 0 ? (curBar.close - ema20) / atr14 : 0;
    const stretchOk =
      direction === 'TOP'
        ? rsi9 >= 70 || ema20DistAtr >= 2 || divMatched
        : direction === 'BOTTOM'
          ? rsi9 <= 30 || ema20DistAtr <= -2 || divMatched
          : false;
    stars.push({
      star: 3,
      label: 'Daily Stretch (ATR/RSI/Div)',
      passed: stretchOk,
      detail: `20EMA dist ${ema20DistAtr >= 0 ? '+' : ''}${ema20DistAtr.toFixed(2)} ATR · RSI ${rsi9.toFixed(1)}${divMatched ? ' · Div' : ''}`,
    });

    const h52 = params.high52w && params.high52w > 0 ? params.high52w : Math.max(...mainBars.map((b) => b.high));
    const l52 = params.low52w && params.low52w > 0 ? params.low52w : Math.min(...mainBars.map((b) => b.low));
    const fib618 = direction === 'TOP' ? l52 + (h52 - l52) * 0.618 : h52 - (h52 - l52) * 0.618;
    const near52 = direction === 'TOP' ? nearLevel(curBar.high, h52, 0.03) : nearLevel(curBar.low, l52, 0.03);
    const nearFib = nearLevel(curBar.close, fib618, 0.025);
    stars.push({
      star: 4,
      label: 'Location (52W / Fib 61.8%)',
      passed: near52 || nearFib,
      detail: near52 ? `Near 52W ${direction === 'TOP' ? 'High' : 'Low'} zone` : nearFib ? `Near 61.8% Fib (₹${fib618.toFixed(1)})` : 'Mid-range location',
    });

    stars.push({
      star: 5,
      label: 'Reversal Pattern',
      passed: candle.matched,
      detail: candle.matched ? `${candle.pattern}` : 'No engulfing / star / rejection candle',
    });

    const delivSpike = typeof params.deliveryPct === 'number' && params.deliveryPct >= 55;
    const volClimax = curVolRatio >= 1.6;
    stars.push({
      star: 6,
      label: 'Volume Climax / OBV / Delivery',
      passed: volClimax || obvDiv || delivSpike,
      detail: [
        volClimax ? `Vol climax ${curVolRatio.toFixed(2)}x` : null,
        obvDiv ? 'OBV div' : null,
        delivSpike ? `Delivery ${params.deliveryPct?.toFixed(0)}%` : null,
      ].filter(Boolean).join(' · ') || `Vol ${curVolRatio.toFixed(2)}x`,
    });

    const htfAligned = htfSnap
      ? direction === 'TOP'
        ? htfSnap.side === 'SHORT' || htfSnap.rsi9 < 50
        : htfSnap.side === 'LONG' || htfSnap.rsi9 > 50
      : false;
    stars.push({
      star: 7,
      label: 'Weekly HM Aligned',
      passed: htfAligned,
      na: !htfSnap,
      detail: htfSnap ? `Weekly RSI ${htfSnap.rsi9.toFixed(1)} · Side ${htfSnap.side}` : 'Weekly bars unavailable',
    });

    if (params.rsOutperforming === true && direction === 'TOP') {
      penalties.push({ code: 'RS_LEADER_TOP', deduction: 1, reason: 'Shorting/fading a relative-strength leader' });
    } else if (params.rsOutperforming === false && direction === 'BOTTOM') {
      penalties.push({ code: 'RS_LAGGARD_BTM', deduction: 1, reason: 'Buying a lagging stock vs Nifty/sector' });
    }
    if (params.earningsImminent) {
      penalties.push({ code: 'EARNINGS_IMMINENT', deduction: 1, reason: 'Results/earnings event imminent' });
    }
  } else if (style === 'POSITIONAL') {
    const sma40 = computeSmaSeries(mainBars.map((b) => b.close), Math.min(40, mainBars.length));
    const ma40 = sma40[lastIdx] ?? curBar.close;
    const distMaPct = ma40 > 0 ? ((curBar.close - ma40) / ma40) * 100 : 0;
    const stretchOk =
      direction === 'TOP'
        ? rsi9 >= 70 || distMaPct >= 20 || divMatched
        : direction === 'BOTTOM'
          ? rsi9 <= 30 || distMaPct <= -12 || divMatched
          : false;
    stars.push({
      star: 3,
      label: 'Weekly Stretch vs 40W MA',
      passed: stretchOk,
      detail: `40W dist ${distMaPct >= 0 ? '+' : ''}${distMaPct.toFixed(1)}% · Weekly RSI ${rsi9.toFixed(1)}`,
    });

    const ath = Math.max(...mainBars.map((b) => b.high));
    const atl = Math.min(...mainBars.map((b) => b.low));
    const nearMajor = direction === 'TOP' ? nearLevel(curBar.high, ath, 0.05) : nearLevel(curBar.low, atl, 0.08);
    stars.push({
      star: 4,
      label: 'Major Level / ATH Zone',
      passed: nearMajor,
      detail: nearMajor ? `Testing multi-month ${direction === 'TOP' ? 'ATH/resistance' : 'base/support'}` : 'Inside multi-month range',
    });

    const struct = direction === 'NONE' ? { matched: false, detail: 'No direction' } : evaluateStructureShift(mainBars, direction);
    stars.push({
      star: 5,
      label: 'Structure Shift (LH+HL / HL+LH)',
      passed: struct.matched,
      detail: struct.detail,
    });

    stars.push({
      star: 6,
      label: 'OBV / Volume Trend',
      passed: obvDiv || curVolRatio >= 1.4,
      detail: obvDiv ? 'OBV distribution/accumulation divergence' : `Weekly vol ${curVolRatio.toFixed(2)}x avg`,
    });

    const monthlyAligned = htfSnap
      ? direction === 'TOP'
        ? htfSnap.side === 'SHORT' || htfSnap.rsi9 < 50
        : htfSnap.side === 'LONG' || htfSnap.rsi9 > 50
      : false;
    const marketAligned =
      params.niftyAbove200Dma === true ? direction === 'BOTTOM' : params.niftyAbove200Dma === false ? direction === 'TOP' : false;
    stars.push({
      star: 7,
      label: 'Monthly HM / Market 200D',
      passed: monthlyAligned || marketAligned,
      detail: monthlyAligned
        ? `Monthly HM aligned (${htfSnap?.rsi9.toFixed(1)})`
        : marketAligned
          ? `Nifty vs 200D agrees (${params.niftyAbove200Dma ? 'Above' : 'Below'})`
          : 'Awaiting Monthly HM / Nifty 200D alignment',
    });

    if (params.rsOutperforming === true && direction === 'TOP') {
      penalties.push({ code: 'TAILWIND_AGAINST', deduction: 1, reason: 'Strong sector/market tailwind pushing higher' });
    }
    if (params.earningsImminent) {
      penalties.push({ code: 'EARNINGS_IMMINENT', deduction: 1, reason: 'Pending major results/policy event' });
    }
  } else {
    // INVESTMENT style — wired directly to real 10Y SQLite Valuation Percentiles + FRED Macro Cycle
    const ath = Math.max(...mainBars.map((b) => b.high));
    const ddFromAthPct = ath > 0 ? ((curBar.close - ath) / ath) * 100 : 0;
    const longMaPct = params.macroCycle?.niftyDistFromMaPct ?? null;
    const stretchOk =
      direction === 'TOP'
        ? rsi9 >= 75 || (longMaPct !== null && longMaPct >= 20)
        : direction === 'BOTTOM'
          ? rsi9 <= 32 || ddFromAthPct <= -30
          : false;
    stars.push({
      star: 3,
      label: 'Monthly Stretch / ATH Drawdown',
      passed: stretchOk,
      detail: `Monthly RSI ${rsi9.toFixed(1)} · DD from ATH ${ddFromAthPct.toFixed(1)}%${longMaPct !== null ? ` · Nifty vs ${params.macroCycle?.niftyMaWeeksUsed}W ${longMaPct >= 0 ? '+' : ''}${longMaPct}%` : ''}`,
    });

    const val = params.realValuation;
    const beer = params.beerRatio ?? null;
    const valAvailable = Boolean(val?.available) || beer !== null;
    const valTopOk =
      (val?.pePercentile !== null && val?.pePercentile !== undefined && val.pePercentile >= 80) ||
      (val?.pbPercentile !== null && val?.pbPercentile !== undefined && val.pbPercentile >= 80) ||
      (beer !== null && beer > 1.35);
    const valBotOk =
      (val?.pePercentile !== null && val?.pePercentile !== undefined && val.pePercentile <= 20) ||
      (val?.pbPercentile !== null && val?.pbPercentile !== undefined && val.pbPercentile <= 20) ||
      (beer !== null && beer < 0.9);
    const valPassed = direction === 'TOP' ? valTopOk : direction === 'BOTTOM' ? valBotOk : false;
    stars.push({
      star: 4,
      label: 'Real Valuation Percentile / BEER',
      passed: valAvailable && valPassed,
      na: !valAvailable,
      detail: val?.available
        ? `PE ${val.pePercentile ?? '—'}% · PB ${val.pbPercentile ?? '—'}% (${val.sampleMonths}m ${val.source})${beer !== null ? ` · BEER ${beer}` : ''}`
        : beer !== null
          ? `BEER ${beer} (Real PE/PB history <24m)`
          : 'N/A — Insufficient real history (<24m; zero synthetic fallback)',
      dataSourceNote: val?.source ?? 'INSUFFICIENT_HISTORY',
    });

    const bPct = params.above200DmaPct ?? null;
    const breadthOk =
      bPct !== null && (direction === 'TOP' ? bPct >= 72 : direction === 'BOTTOM' ? bPct <= 30 : false);
    stars.push({
      star: 5,
      label: 'Market Breadth (% > 200D)',
      passed: breadthOk,
      na: bPct === null,
      detail: bPct !== null ? `${bPct.toFixed(0)}% of stocks above 200 DMA` : 'Breadth unavailable',
    });

    const vix = params.indiaVix ?? null;
    const sentOk =
      direction === 'TOP'
        ? (vix !== null && vix <= 12.5) || params.fiiStance === 'RISK_ON_BULLISH'
        : direction === 'BOTTOM'
          ? (vix !== null && vix >= 22) || params.fiiStance === 'DEFENSIVE_BEARISH'
          : false;
    stars.push({
      star: 6,
      label: 'Sentiment / VIX & FII Flows',
      passed: sentOk,
      na: vix === null && !params.fiiStance,
      detail: `VIX ${vix !== null ? vix.toFixed(1) : '—'} · FII ${params.fiiStance ?? '—'}`,
    });

    const macro = params.macroCycle;
    let votes = 0;
    let availVotes = 0;
    const macroNotes: string[] = [];
    if (macro && macro.rateCycle !== 'UNAVAILABLE') {
      availVotes++;
      const rateHit = direction === 'TOP' ? macro.rateCycle === 'TIGHTENING' : macro.rateCycle === 'EASING';
      if (rateHit) votes++;
      macroNotes.push(`IN10Y ${macro.india10yYieldPct ?? '—'}% (${macro.rateCycle})`);
    }
    if (typeof params.earningsGrowthPct === 'number' && Number.isFinite(params.earningsGrowthPct)) {
      availVotes++;
      const earnHit = direction === 'TOP' ? params.earningsGrowthPct < 5 : params.earningsGrowthPct >= 12;
      if (earnHit) votes++;
      macroNotes.push(`EPS Gr ${params.earningsGrowthPct.toFixed(1)}%`);
    }
    if (macro?.niftyDistFromMaPct !== null && macro?.niftyDistFromMaPct !== undefined) {
      availVotes++;
      const maHit = direction === 'TOP' ? macro.niftyDistFromMaPct >= 20 : macro.niftyDistFromMaPct <= 0;
      if (maHit) votes++;
      macroNotes.push(`Nifty ${macro.niftyMaWeeksUsed}W ${macro.niftyDistFromMaPct >= 0 ? '+' : ''}${macro.niftyDistFromMaPct}%`);
    }
    stars.push({
      star: 7,
      label: 'Macro & Rate-Cycle Context',
      passed: availVotes > 0 && votes >= Math.min(2, availVotes),
      na: availVotes === 0,
      detail: macroNotes.length > 0 ? `${votes}/${availVotes}: ${macroNotes.join(' · ')}` : 'Macro feed unavailable',
      dataSourceNote: macro?.rateCycleSource ?? 'UNAVAILABLE',
    });
  }

  const activeStarsDenominator = stars.filter((s) => !s.na).length;
  const rawStars = stars.filter((s) => s.passed && !s.na).length;
  const penaltyStars = penalties.reduce((sum, p) => sum + p.deduction, 0);
  const finalStars = Math.max(0, rawStars - penaltyStars);
  const qualified = gatePassed && finalStars >= meta.minStars;

  return {
    style,
    gateMode,
    direction,
    gatePassed,
    gateModeUsed,
    rawStars,
    activeStarsDenominator,
    penaltyStars,
    finalStars,
    minStarsToAct: meta.minStars,
    qualified,
    stars,
    penalties,
    actionHint: meta.actionHint,
    stopHint: meta.stopHint,
    exitHint: meta.exitHint,
    mainTimeframe: params.mainTimeframeLabel ?? meta.mainTf,
    htfTimeframe: params.htfTimeframeLabel ?? meta.htfTf,
  };
}
