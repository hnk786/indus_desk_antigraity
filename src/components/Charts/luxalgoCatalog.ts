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
