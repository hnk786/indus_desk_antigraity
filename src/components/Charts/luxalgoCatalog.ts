import type { IndicatorCatalogItem } from './indicatorRegistry';
import type { IndicatorInstanceConfig } from '../../types/market';

export interface LuxAlgoStudyDef {
  name: string;
  label: string;
  shortLabel: string;
  category: 'OVERLAY' | 'OSCILLATOR';
  description: string;
  pineSource: string;
}

export const LUXALGO_STUDIES: LuxAlgoStudyDef[] = [
  {
    name: 'GFS_RSI_LS',
    label: 'GFS: Grandfather-Father-Son RSI (Long + Short)',
    shortLabel: 'GFS RSI L/S',
    category: 'OVERLAY',
    description:
      'Monthly (Grandfather) > 60/< 40, Weekly (Father) > 60/< 40, Daily (Son) pullback/rally signal candles with Breakout Entry, Swing SL, T1 & R-Multiple stats.',
    pineSource: `//@version=5
indicator("Grandfather-Father-Son RSI (Long + Short)", shorttitle="GFS RSI L/S", overlay=true, max_labels_count=500)

// =====================================================================
//  LONG                                   SHORT
//  Grandfather (M) RSI > 60               Grandfather (M) RSI < 40
//  Father (W) RSI > 60                    Father (W) RSI < 40
//  Son (D): pullback, support near 40     Son (D): rally, resistance near 60
//  Entry: above signal candle HIGH        Entry: below signal candle LOW
//  Stop: lowest low of the swing          Stop: highest high of the swing
//  T1: previous swing high / RSI 60       T1: previous swing low / RSI 40
//  >>> Apply on the DAILY chart <<<
// =====================================================================

gMode = "General"
enableLong  = input.bool(true, "Enable LONG setup", group=gMode)
enableShort = input.bool(true, "Enable SHORT setup", group=gMode)
rsiLen      = input.int(14, "RSI length", minval=2, group=gMode)
useConfirmed = input.bool(true, "Use CLOSED monthly/weekly RSI", group=gMode)
bodyAtrPct  = input.float(50, "Small body = body <= x% of ATR(14)", minval=1, group=gMode)
maxWait     = input.int(5, "Bars to wait for entry breakout", minval=1, group=gMode)
swingLen    = input.int(10, "Stop: swing lookback (bars, incl. signal candle)", minval=2, group=gMode)
tgtLen      = input.int(30, "Target: previous swing lookback (bars)", minval=5, group=gMode)
showTable   = input.bool(true, "Show info table", group=gMode)
showStats   = input.bool(true, "Show stats table", group=gMode)
showBg      = input.bool(true, "Tint background when Grandfather + Father are aligned", group=gMode)

gL = "Long settings"
gfMin       = input.float(60, "Grandfather (Monthly) RSI above", group=gL)
faMin       = input.float(60, "Father (Weekly) RSI above", group=gL)
zoneLowL    = input.float(38, "Daily RSI zone - lower bound", group=gL)
zoneHighL   = input.float(45, "Daily RSI zone - upper bound", group=gL)
peakLookback = input.int(30, "Look back for prior RSI strength (bars)", minval=5, group=gL)
peakRSI     = input.float(55, "RSI must have been at least this high before pullback", group=gL)
rsiTargetL  = input.float(60, "Daily RSI target level", group=gL)

gS = "Short settings"
gfMax       = input.float(40, "Grandfather (Monthly) RSI below", group=gS)
faMax       = input.float(40, "Father (Weekly) RSI below", group=gS)
zoneLowS    = input.float(55, "Daily RSI zone - lower bound", group=gS)
zoneHighS   = input.float(62, "Daily RSI zone - upper bound", group=gS)
troughLookback = input.int(30, "Look back for prior RSI weakness (bars)", minval=5, group=gS)
troughRSI   = input.float(45, "RSI must have been at most this low before rally", group=gS)
rsiTargetS  = input.float(40, "Daily RSI target level", group=gS)

rsiM_conf = request.security(syminfo.tickerid, "M", ta.rsi(close, rsiLen)[1], lookahead=barmerge.lookahead_on)
rsiM_live = request.security(syminfo.tickerid, "M", ta.rsi(close, rsiLen), lookahead=barmerge.lookahead_off)
rsiW_conf = request.security(syminfo.tickerid, "W", ta.rsi(close, rsiLen)[1], lookahead=barmerge.lookahead_on)
rsiW_live = request.security(syminfo.tickerid, "W", ta.rsi(close, rsiLen), lookahead=barmerge.lookahead_off)
rsiM = useConfirmed ? rsiM_conf : rsiM_live
rsiW = useConfirmed ? rsiW_conf : rsiW_live
rsiD = ta.rsi(close, rsiLen)

longTrend  = rsiM > gfMin and rsiW > faMin
shortTrend = rsiM < gfMax and rsiW < faMax

atr14     = ta.atr(14)
body      = math.abs(close - open)
smallBody = body <= atr14 * bodyAtrPct / 100.0
rsiHi3    = ta.highest(rsiD, 3)[1]
rsiLo3    = ta.lowest(rsiD, 3)[1]
rsiHiPk   = ta.highest(rsiD, peakLookback)
rsiLoTr   = ta.lowest(rsiD, troughLookback)
stopLowNow  = ta.lowest(low, swingLen)
tgtHighNow  = ta.highest(high, tgtLen)
stopHighNow = ta.highest(high, swingLen)
tgtLowNow   = ta.lowest(low, tgtLen)

inZoneL = rsiD >= zoneLowL and rsiD <= zoneHighL
inZoneS = rsiD >= zoneLowS and rsiD <= zoneHighS

sigCandleL = enableLong and longTrend and inZoneL and smallBody and rsiHiPk >= peakRSI and rsiD >= rsiLo3 and barstate.isconfirmed
sigCandleS = enableShort and shortTrend and inZoneS and smallBody and rsiLoTr <= troughRSI and rsiD <= rsiHi3 and barstate.isconfirmed

var float lHigh = na, var float lStop = na, var float lT1 = na, var int lBar = na
var bool lInTrade = false, var float lEntry = na, var float lStopPx = na, var float lT1Px = na, var float lRisk = na
lEnter = false, lStopHit = false, lT1Hit = false
if lInTrade
    if low <= lStopPx
        lStopHit := true
        lInTrade := false
    else if (not na(lT1Px) and high >= lT1Px) or rsiD >= rsiTargetL
        lT1Hit := true
        lInTrade := false
if not lInTrade and not na(lHigh) and bar_index > lBar
    if bar_index - lBar > maxWait or low < lStop
        lHigh := na, lStop := na, lT1 := na
    else if high > lHigh
        lEnter := true, lInTrade := true, lEntry := math.max(open, lHigh), lStopPx := lStop, lRisk := lEntry - lStop, lT1Px := lT1
        lHigh := na, lStop := na, lT1 := na
if sigCandleL and not lInTrade and not lEnter
    lHigh := high, lStop := stopLowNow, lT1 := tgtHighNow > high ? tgtHighNow : na, lBar := bar_index

var float sLow = na, var float sStop = na, var float sT1 = na, var int sBar = na
var bool sInTrade = false, var float sEntry = na, var float sStopPx = na, var float sT1Px = na, var float sRisk = na
sEnter = false, sStopHit = false, sT1Hit = false
if sInTrade
    if high >= sStopPx
        sStopHit := true
        sInTrade := false
    else if (not na(sT1Px) and low <= sT1Px) or rsiD <= rsiTargetS
        sT1Hit := true
        sInTrade := false
if not sInTrade and not na(sLow) and bar_index > sBar
    if bar_index - sBar > maxWait or high > sStop
        sLow := na, sStop := na, sT1 := na
    else if low < sLow
        sEnter := true, sInTrade := true, sEntry := math.min(open, sLow), sStopPx := sStop, sRisk := sStop - sEntry, sT1Px := sT1
        sLow := na, sStop := na, sT1 := na
if sigCandleS and not sInTrade and not sEnter
    sLow := low, sStop := stopHighNow, sT1 := tgtLowNow < low ? tgtLowNow : na, sBar := bar_index

plot(lInTrade ? lEntry : lHigh, "Long Entry", color=#22C55E, linewidth=2, style=plot.style_linebr)
plot(lInTrade ? lStopPx : lStop, "Long SL", color=#EF4444, linewidth=2, style=plot.style_linebr)
plot(lInTrade ? lT1Px : lT1, "Long T1", color=#00E676, linewidth=2, style=plot.style_linebr)
plot(sInTrade ? sEntry : sLow, "Short Entry", color=#F97316, linewidth=2, style=plot.style_linebr)
plot(sInTrade ? sStopPx : sStop, "Short SL", color=#EF4444, linewidth=2, style=plot.style_linebr)
plot(sInTrade ? sT1Px : sT1, "Short T1", color=#FF5252, linewidth=2, style=plot.style_linebr)

plotshape(sigCandleL, "Long Signal", shape.triangleup, location.belowbar, #22C55E, size=size.tiny, text="SIG")
plotshape(lEnter, "BUY", shape.labelup, location.belowbar, #10B981, text="BUY", textcolor=color.white, size=size.small)
plotshape(sigCandleS, "Short Signal", shape.triangledown, location.abovebar, #FB7185, size=size.tiny, text="SIG")
plotshape(sEnter, "SELL", shape.labeldown, location.abovebar, #EF4444, text="SELL", textcolor=color.white, size=size.small)`,
  },
  {
    name: 'LUX_SMC',
    label: 'LuxAlgo: Smart Money Concepts (BOS / CHoCH)',
    shortLabel: 'Lux SMC',
    category: 'OVERLAY',
    description: 'Swing structure highs/lows, Break of Structure (BOS), and Change of Character (CHoCH) markers.',
    pineSource: `//@version=6
indicator("LuxAlgo Smart Money Concepts", overlay=true)
len = input.int(10, "Swing Length", minval=3)
ph = ta.pivothigh(high, len, len)
pl = ta.pivotlow(low, len, len)
lastPh = ta.valuewhen(not na(ph), high[len], 0)
lastPl = ta.valuewhen(not na(pl), low[len], 0)
plot(lastPh, "Swing High", color=color.new(#F43F5E, 30), linewidth=1)
plot(lastPl, "Swing Low", color=color.new(#10B981, 30), linewidth=1)
bullBos = ta.crossover(close, lastPh)
bearBos = ta.crossunder(close, lastPl)
plotshape(bullBos, title="Bull BOS", style=shape.triangleup, location=location.belowbar, color=#10B981, size=size.small)
plotshape(bearBos, title="Bear BOS", style=shape.triangledown, location=location.abovebar, color=#EF4444, size=size.small)`,
  },
  {
    name: 'LUX_SR_SIGNALS',
    label: 'LuxAlgo: Support & Resistance Signals',
    shortLabel: 'Lux S/R',
    category: 'OVERLAY',
    description: 'Dynamic pivot S/R levels with breakout & rejection signals.',
    pineSource: `//@version=6
indicator("LuxAlgo S/R Signals", overlay=true)
leftBars = input.int(12, "Left Bars", minval=3)
rightBars = input.int(12, "Right Bars", minval=3)
res = ta.valuewhen(not na(ta.pivothigh(high, leftBars, rightBars)), high[rightBars], 0)
sup = ta.valuewhen(not na(ta.pivotlow(low, leftBars, rightBars)), low[rightBars], 0)
plot(res, "Resistance", color=#EF4444, linewidth=2)
plot(sup, "Support", color=#10B981, linewidth=2)
plotshape(ta.crossover(close, res), title="Breakout", style=shape.labelup, location=location.belowbar, color=#10B981, size=size.tiny)
plotshape(ta.crossunder(close, sup), title="Breakdown", style=shape.labeldown, location=location.abovebar, color=#EF4444, size=size.tiny)`,
  },
  {
    name: 'LUX_SUPERTREND_AI',
    label: 'LuxAlgo: SuperTrend AI (Adaptive)',
    shortLabel: 'Lux ST-AI',
    category: 'OVERLAY',
    description: 'Adaptive ATR trend-following cloud with dynamic bullish/bearish regime switching.',
    pineSource: `//@version=6
indicator("LuxAlgo SuperTrend AI", overlay=true)
atrLen = input.int(10, "ATR Length", minval=2)
factor = input.float(3.0, "Factor", minval=0.5, step=0.1)
[st, dir] = ta.supertrend(factor, atrLen)
emaMid = ta.ema(close, 21)
p1 = plot(st, "SuperTrend AI", color=dir < 0 ? #10B981 : #EF4444, linewidth=2)
p2 = plot(emaMid, "Trend Anchor", color=color.new(#38BDF8, 40), linewidth=1)
fill(p1, p2, color=dir < 0 ? color.new(#10B981, 88) : color.new(#EF4444, 88))`,
  },
  {
    name: 'LUX_LIQUIDITY_SWINGS',
    label: 'LuxAlgo: Liquidity Swings & Sweeps',
    shortLabel: 'Lux Liq',
    category: 'OVERLAY',
    description: 'Detects swing liquidity pools and stop-hunt wicks above/below key levels.',
    pineSource: `//@version=6
indicator("LuxAlgo Liquidity Swings", overlay=true)
lookback = input.int(20, "Liquidity Lookback", minval=5)
hiPool = ta.highest(high, lookback)[1]
loPool = ta.lowest(low, lookback)[1]
plot(hiPool, "Buy-Side Liquidity", color=color.new(#F59E0B, 25), linewidth=1)
plot(loPool, "Sell-Side Liquidity", color=color.new(#38BDF8, 25), linewidth=1)
bullSweep = low < loPool and close > loPool
bearSweep = high > hiPool and close < hiPool
plotshape(bullSweep, title="Sell-Side Sweep", style=shape.circle, location=location.belowbar, color=#10B981, size=size.small)
plotshape(bearSweep, title="Buy-Side Sweep", style=shape.circle, location=location.abovebar, color=#F43F5E, size=size.small)`,
  },
  {
    name: 'LUX_PREDICTIVE_RANGES',
    label: 'LuxAlgo: Predictive Ranges',
    shortLabel: 'Lux Range',
    category: 'OVERLAY',
    description: 'ATR-scaled predictive upper/mid/lower equilibrium bands.',
    pineSource: `//@version=6
indicator("LuxAlgo Predictive Ranges", overlay=true)
len = input.int(200, "Anchor Length", minval=20)
mult = input.float(2.5, "ATR Multiplier", minval=0.5, step=0.25)
mid = ta.ema(close, 50)
atrVal = ta.atr(14) * mult
u1 = mid + atrVal
l1 = mid - atrVal
p1 = plot(u1, "Predictive Upper", color=color.new(#F43F5E, 20), linewidth=1)
plot(mid, "Equilibrium", color=#F59E0B, linewidth=2)
p2 = plot(l1, "Predictive Lower", color=color.new(#10B981, 20), linewidth=1)
fill(p1, p2, color=color.new(#38BDF8, 92))`,
  },
  {
    name: 'LUX_SWING_ARM_ATR',
    label: 'LuxAlgo: Swing Arm ATR Trailing Stop',
    shortLabel: 'Lux SwingArm',
    category: 'OVERLAY',
    description: 'High-conviction ATR trailing stop arm for trend riding and stop placement.',
    pineSource: `//@version=6
indicator("LuxAlgo Swing Arm ATR", overlay=true)
len = input.int(28, "ATR Period", minval=5)
mult = input.float(3.5, "Trail Multiplier", minval=1.0, step=0.25)
[st, dir] = ta.supertrend(mult, len)
plot(st, "Swing Arm", color=dir < 0 ? #22D3EE : #FB7185, linewidth=2)`,
  },
  {
    name: 'LUX_RSI_DIVERGENCE',
    label: 'LuxAlgo: RSI Momentum & Extremes',
    shortLabel: 'Lux RSI-Div',
    category: 'OSCILLATOR',
    description: 'Smoothed RSI oscillator with dynamic overbought/oversold exhaustion zones.',
    pineSource: `//@version=6
indicator("LuxAlgo RSI Extremes", overlay=false)
len = input.int(14, "RSI Length", minval=2)
smooth = input.int(5, "Signal Smooth", minval=2)
r = ta.rsi(close, len)
sig = ta.ema(r, smooth)
plot(r, "RSI", color=#A78BFA, linewidth=2)
plot(sig, "Signal", color=#F59E0B, linewidth=1)
hline(70, "Overbought", color=#EF4444, linestyle=hline.style_dashed)
hline(50, "Midline", color=#94A3B8, linestyle=hline.style_dotted)
hline(30, "Oversold", color=#10B981, linestyle=hline.style_dashed)`,
  },
  {
    name: 'LUX_SQUEEZE_BREAKOUT',
    label: 'LuxAlgo: Volatility Squeeze Momentum',
    shortLabel: 'Lux Squeeze',
    category: 'OSCILLATOR',
    description: 'Bollinger-inside-Keltner compression detector with directional momentum histogram.',
    pineSource: `//@version=6
indicator("LuxAlgo Volatility Squeeze", overlay=false)
len = input.int(20, "Length", minval=5)
[bbMid, bbUp, bbDn] = ta.bb(close, len, 2.0)
kcRange = ta.atr(len) * 1.5
sqzOn = bbUp < (bbMid + kcRange) and bbDn > (bbMid - kcRange)
mom = close - ta.sma(close, len)
plot(mom, "Momentum", color=mom >= 0 ? #10B981 : #EF4444, style=plot.style_histogram, linewidth=3)
plot(sqzOn ? 0 : na, "Squeeze Active", color=#F59E0B, style=plot.style_circles, linewidth=2)
hline(0, "Zero", color=#64748B, linestyle=hline.style_dotted)`,
  },
];

export const LUXALGO_CATALOG_ITEMS: IndicatorCatalogItem[] = LUXALGO_STUDIES.map((s) => ({
  name: s.name,
  label: s.label,
  shortLabel: s.shortLabel,
  category: s.category,
  description: s.description,
  defaultParams: {},
  paramSchema: [],
  defaultColors: ['#38BDF8'],
  allowMultiple: false,
}));

export const LUXALGO_BY_NAME = new Map(LUXALGO_STUDIES.map((s) => [s.name, s]));

export function createLuxAlgoIndicatorInstance(
  name: string,
  overrides?: Partial<IndicatorInstanceConfig>
): IndicatorInstanceConfig | null {
  const def = LUXALGO_BY_NAME.get(name);
  if (!def) return null;
  return {
    id:
      overrides?.id ??
      `${def.name}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    name: def.name,
    category: def.category,
    visible: overrides?.visible ?? true,
    params: overrides?.params ?? {},
    pineSource: def.pineSource,
    pineTitle: def.shortLabel,
  };
}
