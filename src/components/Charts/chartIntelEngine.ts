import {
  computeScenarioDcf,
  deriveBaseDcfFundamentals,
} from "../../../server/engines/valuationEngine.ts";
import type {
  ChartOhlcvBar,
  InstitutionalDeal,
  Reg30Disclosure,
  StockMfOwnership,
  StockRecord,
} from "../../types/market.ts";
import { getDisplaySector, getStockPiotroskiScore } from "../../utils/stockDisplay.ts";
import {
  detectStructuralChartPatterns,
  type StructuralChartPattern,
} from "../../utils/chartPatternEngine.ts";

export type TrendRegime =
  | 'STAGE 2 UPTREND'
  | 'BREAKOUT WATCH'
  | 'PULLBACK IN UPTREND'
  | 'BASE / SQUEEZE'
  | 'DISTRIBUTION / DOWNTREND';

export type ConfluenceVerdict =
  | 'HIGH-CONVICTION LONG'
  | 'ACCUMULATE ON PULLBACK'
  | 'NEUTRAL / BASE'
  | 'CAUTION / EXTENDED'
  | 'AVOID / DISTRIBUTION';

export interface DetectedChartPattern {
  id: string;
  label: string;
  detail: string;
  polarity: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
}

export interface PivotLevel {
  label: string;
  price: number;
  touches: number;
  pctFromCmp: number;
}

export interface VolumeProfileNodes {
  poc: number;
  vah: number;
  val: number;
}

export interface RollingBenchmarkRisk {
  betaVsNifty: number | null;
  corrVsNifty: number | null;
  periodStockReturnPct: number;
  periodNiftyReturnPct: number | null;
  periodAlphaPct: number | null;
  annualizedVolPct: number;
  maxDrawdownPct: number;
}

export interface KeyPriceLevel {
  id: string;
  label: string;
  price: number;
  pctFromCmp: number;
  kind: 'RESISTANCE' | 'SUPPORT' | 'VOLUME' | 'VALUATION' | 'TREND' | 'CMP';
}

export interface AtrTradeFrame {
  entry: number;
  stopLoss: number;
  stopLabel: string;
  target: number;
  targetLabel: string;
  riskPct: number;
  rewardPct: number;
  rrRatio: number;
  /** Suggested share quantity risking 1% of a ₹1,00,000 position unit (₹1,000 risk) */
  qtyPer1LAt1PctRisk: number;
}

export interface ChartIntelSnapshot {
  symbol: string;
  barCount: number;
  cmp: number;
  ema20: number | null;
  ema50: number | null;
  ema200: number | null;
  rsi14: number | null;
  atr14: number | null;
  atrPct: number | null;
  volRatio20d: number | null;
  bbSqueezePercentile: number | null;
  trendRegime: TrendRegime;
  supports: PivotLevel[];
  resistances: PivotLevel[];
  volumeProfile: VolumeProfileNodes | null;
  patterns: DetectedChartPattern[];
  structuralPatterns: StructuralChartPattern[];
  risk: RollingBenchmarkRisk;
  dcfTargets: { bull?: number; base?: number; bear?: number; upsidePct?: number } | null;
  sectorRank: { rank: number; total: number; sector: string } | null;
  confluence: {
    total: number;
    verdict: ConfluenceVerdict;
    fundamental: number; // 0..25
    valuation: number; // 0..25
    technical: number; // 0..25
    institutional: number; // 0..25
  };
  tradeFrame: AtrTradeFrame | null;
  keyLevels: KeyPriceLevel[];
}

function calcEmaSeries(values: number[], period: number): Array<number | null> {
  const out: Array<number | null> = new Array(values.length).fill(null);
  if (values.length < period) return out;
  let sum = 0;
  for (let i = 0; i < period; i++) sum += values[i];
  let ema = sum / period;
  out[period - 1] = ema;
  const k = 2 / (period + 1);
  for (let i = period; i < values.length; i++) {
    ema = values[i] * k + ema * (1 - k);
    out[i] = ema;
  }
  return out;
}

function calcRsi14(closes: number[]): number | null {
  const period = 14;
  if (closes.length <= period) return null;
  let gains = 0;
  let losses = 0;
  for (let i = 1; i <= period; i++) {
    const diff = closes[i] - closes[i - 1];
    if (diff >= 0) gains += diff;
    else losses -= diff;
  }
  let avgGain = gains / period;
  let avgLoss = losses / period;
  for (let i = period + 1; i < closes.length; i++) {
    const diff = closes[i] - closes[i - 1];
    avgGain = (avgGain * (period - 1) + (diff > 0 ? diff : 0)) / period;
    avgLoss = (avgLoss * (period - 1) + (diff < 0 ? -diff : 0)) / period;
  }
  if (avgLoss === 0) return 100;
  const rs = avgGain / avgLoss;
  return Number((100 - 100 / (1 + rs)).toFixed(1));
}

function calcAtr14(bars: ChartOhlcvBar[]): number | null {
  const period = 14;
  if (bars.length <= period) return null;
  const trs: number[] = [];
  for (let i = 1; i < bars.length; i++) {
    const cur = bars[i];
    const prev = bars[i - 1];
    trs.push(
      Math.max(
        cur.high - cur.low,
        Math.abs(cur.high - prev.close),
        Math.abs(cur.low - prev.close)
      )
    );
  }
  let atr = trs.slice(0, period).reduce((a, b) => a + b, 0) / period;
  for (let i = period; i < trs.length; i++) {
    atr = (atr * (period - 1) + trs[i]) / period;
  }
  return Number(atr.toFixed(2));
}

function calcBbSqueezePercentile(closes: number[]): number | null {
  const period = 20;
  if (closes.length < period + 15) return null;
  const widths: number[] = [];
  for (let i = period - 1; i < closes.length; i++) {
    const slice = closes.slice(i - period + 1, i + 1);
    const mean = slice.reduce((a, b) => a + b, 0) / period;
    if (mean <= 0) continue;
    const variance = slice.reduce((a, b) => a + (b - mean) ** 2, 0) / period;
    const std = Math.sqrt(variance);
    widths.push((4 * std) / mean);
  }
  if (widths.length < 10) return null;
  const current = widths[widths.length - 1];
  const below = widths.filter((w) => w <= current).length;
  return Math.round((below / widths.length) * 100);
}

function detectFractalPivots(
  bars: ChartOhlcvBar[],
  cmp: number
): { supports: PivotLevel[]; resistances: PivotLevel[] } {
  if (bars.length < 15 || cmp <= 0) return { supports: [], resistances: [] };
  const windowBars = bars.slice(-160);
  const swingHighs: number[] = [];
  const swingLows: number[] = [];
  const look = 3;

  for (let i = look; i < windowBars.length - look; i++) {
    const h = windowBars[i].high;
    const l = windowBars[i].low;
    let isHigh = true;
    let isLow = true;
    for (let j = i - look; j <= i + look; j++) {
      if (j === i) continue;
      if (windowBars[j].high >= h) isHigh = false;
      if (windowBars[j].low <= l) isLow = false;
    }
    if (isHigh) swingHighs.push(h);
    if (isLow) swingLows.push(l);
  }

  const cluster = (levels: number[], tolPct = 0.015): Array<{ price: number; touches: number }> => {
    const sorted = [...levels].sort((a, b) => a - b);
    const clusters: Array<{ sum: number; count: number }> = [];
    for (const lv of sorted) {
      const last = clusters[clusters.length - 1];
      if (last && Math.abs(lv - last.sum / last.count) / (last.sum / last.count) <= tolPct) {
        last.sum += lv;
        last.count += 1;
      } else {
        clusters.push({ sum: lv, count: 1 });
      }
    }
    return clusters.map((c) => ({
      price: Number((c.sum / c.count).toFixed(2)),
      touches: c.count,
    }));
  };

  const resClusters = cluster(swingHighs)
    .filter((c) => c.price > cmp * 1.004)
    .sort((a, b) => a.price - b.price);

  const supClusters = cluster(swingLows)
    .filter((c) => c.price < cmp * 0.996)
    .sort((a, b) => b.price - a.price);

  // Pick nearest meaningful levels (preferring multi-touch or well-spaced levels)
  const pickSpaced = (
    items: Array<{ price: number; touches: number }>,
    prefix: 'R' | 'S'
  ): PivotLevel[] => {
    const out: PivotLevel[] = [];
    for (const item of items) {
      if (out.length >= 2) break;
      if (
        out.length > 0 &&
        Math.abs(item.price - out[out.length - 1].price) / cmp < 0.025
      ) {
        continue;
      }
      out.push({
        label: `${prefix}${out.length + 1}`,
        price: item.price,
        touches: item.touches,
        pctFromCmp: Number((((item.price - cmp) / cmp) * 100).toFixed(2)),
      });
    }
    return out;
  };

  return {
    resistances: pickSpaced(resClusters, 'R'),
    supports: pickSpaced(supClusters, 'S'),
  };
}

function calcVolumeProfile(bars: ChartOhlcvBar[]): VolumeProfileNodes | null {
  const valid = bars.slice(-150).filter((b) => b.volume > 0 && b.high >= b.low);
  if (valid.length < 15) return null;
  let minP = Infinity;
  let maxP = -Infinity;
  for (const b of valid) {
    if (b.low < minP) minP = b.low;
    if (b.high > maxP) maxP = b.high;
  }
  if (!Number.isFinite(minP) || !Number.isFinite(maxP) || maxP <= minP) return null;

  const numBins = 24;
  const binSize = (maxP - minP) / numBins;
  const bins = new Array<number>(numBins).fill(0);
  let totalVol = 0;

  for (const b of valid) {
    const typical = (b.high + b.low + b.close) / 3;
    const idx = Math.max(0, Math.min(numBins - 1, Math.floor((typical - minP) / binSize)));
    bins[idx] += b.volume;
    totalVol += b.volume;
  }
  if (totalVol <= 0) return null;

  let pocIdx = 0;
  for (let i = 1; i < numBins; i++) {
    if (bins[i] > bins[pocIdx]) pocIdx = i;
  }

  // Expand 70% Value Area outward from POC
  let vaVol = bins[pocIdx];
  let lowIdx = pocIdx;
  let highIdx = pocIdx;
  const targetVol = totalVol * 0.7;

  while (vaVol < targetVol && (lowIdx > 0 || highIdx < numBins - 1)) {
    const nextLow = lowIdx > 0 ? bins[lowIdx - 1] : -1;
    const nextHigh = highIdx < numBins - 1 ? bins[highIdx + 1] : -1;
    if (nextHigh >= nextLow && highIdx < numBins - 1) {
      highIdx += 1;
      vaVol += bins[highIdx];
    } else if (lowIdx > 0) {
      lowIdx -= 1;
      vaVol += bins[lowIdx];
    } else {
      break;
    }
  }

  const binMid = (i: number) => Number((minP + (i + 0.5) * binSize).toFixed(2));
  return {
    poc: binMid(pocIdx),
    vah: Number((minP + (highIdx + 1) * binSize).toFixed(2)),
    val: Number((minP + lowIdx * binSize).toFixed(2)),
  };
}

function calcRollingBenchmarkRisk(bars: ChartOhlcvBar[]): RollingBenchmarkRisk {
  if (bars.length < 5) {
    return {
      betaVsNifty: null,
      corrVsNifty: null,
      periodStockReturnPct: 0,
      periodNiftyReturnPct: null,
      periodAlphaPct: null,
      annualizedVolPct: 0,
      maxDrawdownPct: 0,
    };
  }

  const firstClose = bars[0].close;
  const lastClose = bars[bars.length - 1].close;
  const periodStockReturnPct =
    firstClose > 0 ? Number((((lastClose - firstClose) / firstClose) * 100).toFixed(2)) : 0;

  let peak = bars[0].close;
  let maxDd = 0;
  const stockRets: number[] = [];
  const pairedStock: number[] = [];
  const pairedNifty: number[] = [];

  for (let i = 1; i < bars.length; i++) {
    const c = bars[i].close;
    const pc = bars[i - 1].close;
    if (c > peak) peak = c;
    if (peak > 0) {
      const dd = ((c - peak) / peak) * 100;
      if (dd < maxDd) maxDd = dd;
    }
    if (pc > 0) {
      const sr = (c - pc) / pc;
      stockRets.push(sr);
      const nc = bars[i].niftyClose;
      const pnc = bars[i - 1].niftyClose;
      if (typeof nc === 'number' && typeof pnc === 'number' && pnc > 0 && nc > 0) {
        pairedStock.push(sr);
        pairedNifty.push((nc - pnc) / pnc);
      }
    }
  }

  const meanS =
    stockRets.length > 0 ? stockRets.reduce((a, b) => a + b, 0) / stockRets.length : 0;
  const varS =
    stockRets.length > 1
      ? stockRets.reduce((a, b) => a + (b - meanS) ** 2, 0) / (stockRets.length - 1)
      : 0;
  const annualizedVolPct = Number((Math.sqrt(varS) * Math.sqrt(252) * 100).toFixed(1));

  let betaVsNifty: number | null = null;
  let corrVsNifty: number | null = null;
  if (pairedStock.length >= 15) {
    const ms = pairedStock.reduce((a, b) => a + b, 0) / pairedStock.length;
    const mn = pairedNifty.reduce((a, b) => a + b, 0) / pairedNifty.length;
    let cov = 0;
    let vs = 0;
    let vn = 0;
    for (let i = 0; i < pairedStock.length; i++) {
      const ds = pairedStock[i] - ms;
      const dn = pairedNifty[i] - mn;
      cov += ds * dn;
      vs += ds * ds;
      vn += dn * dn;
    }
    if (vn > 0) {
      betaVsNifty = Number((cov / vn).toFixed(2));
    }
    if (vs > 0 && vn > 0) {
      corrVsNifty = Number((cov / Math.sqrt(vs * vn)).toFixed(2));
    }
  }

  const firstNifty = bars.find((b) => typeof b.niftyClose === 'number' && b.niftyClose > 0)?.niftyClose;
  const lastNifty = [...bars]
    .reverse()
    .find((b) => typeof b.niftyClose === 'number' && b.niftyClose > 0)?.niftyClose;
  const periodNiftyReturnPct =
    firstNifty && lastNifty
      ? Number((((lastNifty - firstNifty) / firstNifty) * 100).toFixed(2))
      : null;
  const periodAlphaPct =
    periodNiftyReturnPct !== null
      ? Number((periodStockReturnPct - periodNiftyReturnPct).toFixed(2))
      : null;

  return {
    betaVsNifty,
    corrVsNifty,
    periodStockReturnPct,
    periodNiftyReturnPct,
    periodAlphaPct,
    annualizedVolPct,
    maxDrawdownPct: Number(maxDd.toFixed(1)),
  };
}

export function computeChartIntelligence(params: {
  symbol: string;
  bars: ChartOhlcvBar[];
  stock: StockRecord | null;
  allStocks: StockRecord[];
  deals: InstitutionalDeal[];
  disclosures: Reg30Disclosure[];
  mfOwnership?: StockMfOwnership | null;
}): ChartIntelSnapshot | null {
  const { symbol, bars, stock, allStocks, deals, mfOwnership } = params;
  if (bars.length < 5) return null;

  const closes = bars.map((b) => b.close);
  const lastBar = bars[bars.length - 1];
  const prevBar = bars[bars.length - 2];
  const cmp = lastBar.close;

  const ema20Arr = calcEmaSeries(closes, 20);
  const ema50Arr = calcEmaSeries(closes, 50);
  const ema200Arr = calcEmaSeries(closes, 200);
  const ema20 = ema20Arr[ema20Arr.length - 1];
  const ema50 = ema50Arr[ema50Arr.length - 1];
  const ema200 = ema200Arr[ema200Arr.length - 1] ?? stock?.dma200 ?? null;

  const rsi14 = calcRsi14(closes);
  const atr14 = calcAtr14(bars);
  const atrPct = atr14 && cmp > 0 ? Number(((atr14 / cmp) * 100).toFixed(2)) : null;
  const bbSqueezePercentile = calcBbSqueezePercentile(closes);

  // Volume ratio vs 20-bar average
  const volSlice = bars.slice(-21, -1).map((b) => b.volume).filter((v) => v > 0);
  const avgVol20 =
    volSlice.length >= 5 ? volSlice.reduce((a, b) => a + b, 0) / volSlice.length : null;
  const volRatio20d =
    avgVol20 && avgVol20 > 0 && lastBar.volume > 0
      ? Number((lastBar.volume / avgVol20).toFixed(2))
      : null;

  // Trend Regime Classifier
  let trendRegime: TrendRegime = 'BASE / SQUEEZE';
  if (ema20 && ema50 && ema200) {
    if (cmp > ema20 && ema20 > ema50 && ema50 > ema200) {
      trendRegime = 'STAGE 2 UPTREND';
    } else if (cmp > ema200 && cmp < ema20 && ema50 > ema200) {
      trendRegime = 'PULLBACK IN UPTREND';
    } else if (cmp > ema50 && bbSqueezePercentile !== null && bbSqueezePercentile <= 25) {
      trendRegime = 'BREAKOUT WATCH';
    } else if (cmp < ema50 && cmp < ema200) {
      trendRegime = 'DISTRIBUTION / DOWNTREND';
    } else {
      trendRegime = 'BASE / SQUEEZE';
    }
  } else if (ema20 && ema50) {
    trendRegime = cmp > ema20 && ema20 > ema50 ? 'STAGE 2 UPTREND' : cmp < ema50 ? 'DISTRIBUTION / DOWNTREND' : 'BASE / SQUEEZE';
  }

  // Auto Pivot S/R + Volume Profile + Rolling Risk
  const { supports, resistances } = detectFractalPivots(bars, cmp);
  const volumeProfile = calcVolumeProfile(bars);
  const risk = calcRollingBenchmarkRisk(bars);

  // Live Pattern & Price-Action Scanner
  const structuralPatterns = detectStructuralChartPatterns(bars);
  const patterns: DetectedChartPattern[] = structuralPatterns.slice(0, 3).map((sp) => ({
    id: `struct_${sp.id}`,
    label: `${sp.label} (${sp.confidence}%)`,
    detail: `${sp.status.replace('_', ' ')} · Pivot ₹${sp.breakoutPrice} → Target ₹${sp.targetPrice} (${sp.rrRatio}x R:R)`,
    polarity: sp.polarity,
  }));

  if (bbSqueezePercentile !== null && bbSqueezePercentile <= 20) {
    patterns.push({
      id: 'bb_squeeze',
      label: 'Volatility Squeeze',
      detail: `BB width at ${bbSqueezePercentile}th pct — coiled for range expansion`,
      polarity: 'NEUTRAL',
    });
  }

  // Pocket Pivot (up-day volume exceeds highest down-day volume of prior 10 bars)
  if (bars.length >= 12 && lastBar.close > prevBar.close && lastBar.volume > 0) {
    const prior10 = bars.slice(-11, -1);
    const maxDownVol = prior10.reduce((mx, b, idx) => {
      const pClose = idx === 0 ? bars[bars.length - 12].close : prior10[idx - 1].close;
      return b.close < pClose ? Math.max(mx, b.volume) : mx;
    }, 0);
    if (maxDownVol > 0 && lastBar.volume > maxDownVol && (!ema50 || cmp >= ema50 * 0.98)) {
      patterns.push({
        id: 'pocket_pivot',
        label: 'Pocket Pivot',
        detail: `Up-bar vol exceeds max down-day vol of last 10 sessions`,
        polarity: 'BULLISH',
      });
    }
  }

  // Institutional Accumulation / Distribution Volume Spike
  const barRange = Math.max(0.01, lastBar.high - lastBar.low);
  const closePos = (lastBar.close - lastBar.low) / barRange;
  if (volRatio20d !== null && volRatio20d >= 1.75) {
    if (closePos >= 0.65 && lastBar.close >= lastBar.open) {
      patterns.push({
        id: 'inst_accum',
        label: `Accumulation ${volRatio20d.toFixed(1)}× Vol`,
        detail: `Strong institutional close in top ${Math.round((1 - closePos) * 100)}% of range`,
        polarity: 'BULLISH',
      });
    } else if (closePos <= 0.35 && lastBar.close < lastBar.open) {
      patterns.push({
        id: 'inst_distrib',
        label: `Distribution ${volRatio20d.toFixed(1)}× Vol`,
        detail: `Heavy selling volume with close near session lows`,
        polarity: 'BEARISH',
      });
    }
  }

  // 52W High Proximity / Breakout
  if (stock?.high52w && stock.high52w > 0) {
    const distHi = ((cmp - stock.high52w) / stock.high52w) * 100;
    if (distHi >= -2.5) {
      patterns.push({
        id: 'hi52_breakout',
        label: distHi >= 0 ? '52W High Breakout' : 'Near 52W High',
        detail: `${distHi >= 0 ? '+' : ''}${distHi.toFixed(1)}% vs 52W peak ₹${Math.round(stock.high52w)}`,
        polarity: 'BULLISH',
      });
    }
  }

  // Bullish / Bearish Engulfing
  if (
    lastBar.close > lastBar.open &&
    prevBar.close < prevBar.open &&
    lastBar.open <= prevBar.close &&
    lastBar.close >= prevBar.open
  ) {
    patterns.push({
      id: 'bull_engulf',
      label: 'Bullish Engulfing',
      detail: 'Latest candle fully engulfs prior bearish body',
      polarity: 'BULLISH',
    });
  } else if (
    lastBar.close < lastBar.open &&
    prevBar.close > prevBar.open &&
    lastBar.open >= prevBar.close &&
    lastBar.close <= prevBar.open
  ) {
    patterns.push({
      id: 'bear_engulf',
      label: 'Bearish Engulfing',
      detail: 'Latest candle engulfs prior bullish body',
      polarity: 'BEARISH',
    });
  }

  // NR7 Narrowest Range of 7 sessions
  if (bars.length >= 8) {
    const last7Ranges = bars.slice(-7).map((b) => b.high - b.low);
    const curRange = last7Ranges[last7Ranges.length - 1];
    if (curRange > 0 && curRange === Math.min(...last7Ranges)) {
      patterns.push({
        id: 'nr7',
        label: 'NR7 Contraction',
        detail: 'Narrowest range in 7 sessions — breakout trigger setup',
        polarity: 'NEUTRAL',
      });
    }
  }

  // Recent Golden Cross / Death Cross (within last 10 bars)
  if (ema50Arr.length >= 210 && ema200Arr.length >= 210) {
    for (let i = bars.length - 1; i >= Math.max(1, bars.length - 10); i--) {
      const c50 = ema50Arr[i];
      const p50 = ema50Arr[i - 1];
      const c200 = ema200Arr[i];
      const p200 = ema200Arr[i - 1];
      if (c50 && p50 && c200 && p200) {
        if (p50 <= p200 && c50 > c200) {
          patterns.push({
            id: 'golden_cross',
            label: 'Golden Cross (50/200)',
            detail: '50-EMA crossed above 200-EMA in recent sessions',
            polarity: 'BULLISH',
          });
          break;
        }
        if (p50 >= p200 && c50 < c200) {
          patterns.push({
            id: 'death_cross',
            label: 'Death Cross (50/200)',
            detail: '50-EMA crossed below 200-EMA in recent sessions',
            polarity: 'BEARISH',
          });
          break;
        }
      }
    }
  }

  // RSI Extremes
  if (rsi14 !== null && rsi14 >= 72) {
    patterns.push({
      id: 'rsi_ob',
      label: `RSI Overbought (${rsi14})`,
      detail: 'Short-term momentum stretched; watch trailing stops',
      polarity: 'BEARISH',
    });
  } else if (rsi14 !== null && rsi14 <= 32) {
    patterns.push({
      id: 'rsi_os',
      label: `RSI Oversold (${rsi14})`,
      detail: 'Mean-reversion zone; watch for support confirmation',
      polarity: 'BULLISH',
    });
  }

  // DCF Valuation Targets (exact same valuationEngine as Research Drawer)
  let dcfTargets: ChartIntelSnapshot['dcfTargets'] = null;
  if (stock && stock.cmp > 0) {
    try {
      const fundamentals =
        stock.forwardIntelligence?.fundamentals ??
        deriveBaseDcfFundamentals({
          ticker: stock.ticker,
          sector: stock.sector,
          cmp: stock.cmp,
          marketCapCr: stock.marketCapCr,
          trailingPe: stock.trailingPe,
          fwdPe: stock.fwdPe,
          evEbitda: stock.evEbitda,
          opmPct: stock.opmPct,
          revenueCagr3yPct: stock.revenueCagr3yPct,
          revenueCagr5yPct: stock.revenueCagr5yPct,
          patCagr3yPct: stock.patCagr3yPct,
          roePct: stock.roePct,
          vgmScore: stock.vgmScore,
        });
      const { scenarios } = computeScenarioDcf(
        fundamentals,
        stock.cmp,
        fundamentals.defaultAssumptions
      );
      const bull = scenarios.find((s) => s.scenario === 'Bull')?.fairValuePerShare;
      const base = scenarios.find((s) => s.scenario === 'Base')?.fairValuePerShare;
      const bear = scenarios.find((s) => s.scenario === 'Bear')?.fairValuePerShare;
      const upsidePct =
        base && cmp > 0 ? Number((((base - cmp) / cmp) * 100).toFixed(1)) : undefined;
      dcfTargets = { bull, base, bear, upsidePct };
    } catch {
      const ctp = stock.forwardIntelligence?.consensus?.consensusTargetPrice;
      if (ctp && cmp > 0) {
        dcfTargets = {
          base: ctp,
          upsidePct: Number((((ctp - cmp) / cmp) * 100).toFixed(1)),
        };
      }
    }
  }

  // Sector Peer Rank
  let sectorRank: ChartIntelSnapshot['sectorRank'] = null;
  if (stock && allStocks.length > 0) {
    const sec = getDisplaySector(stock);
    const peers = allStocks
      .filter((s) => getDisplaySector(s) === sec)
      .sort((a, b) => b.vgmScore - a.vgmScore);
    const idx = peers.findIndex((p) => p.ticker === stock.ticker);
    if (idx >= 0) {
      sectorRank = { rank: idx + 1, total: peers.length, sector: sec };
    }
  }

  // 4-Pillar Institutional Confluence Score (0-100)
  // Pillar 1: Fundamental VGM (0-25)
  const fundamental = stock
    ? Math.max(2, Math.min(25, Math.round((stock.vgmScore / 100) * 25)))
    : 12;

  // Pillar 2: Valuation & Margin of Safety (0-25)
  let valuation = 12;
  if (dcfTargets?.upsidePct !== undefined) {
    if (dcfTargets.upsidePct >= 25) valuation = 24;
    else if (dcfTargets.upsidePct >= 12) valuation = 20;
    else if (dcfTargets.upsidePct >= 0) valuation = 15;
    else if (dcfTargets.upsidePct >= -12) valuation = 10;
    else valuation = 5;
  } else if (stock) {
    valuation = stock.vGrade === 'A' ? 22 : stock.vGrade === 'B' ? 17 : stock.vGrade === 'C' ? 12 : 7;
  }

  // Pillar 3: Technical Structure & RS vs Nifty (0-25)
  let technical = 10;
  if (trendRegime === 'STAGE 2 UPTREND') technical = 21;
  else if (trendRegime === 'BREAKOUT WATCH') technical = 19;
  else if (trendRegime === 'PULLBACK IN UPTREND') technical = 17;
  else if (trendRegime === 'BASE / SQUEEZE') technical = 13;
  else technical = 6;
  if (risk.periodAlphaPct !== null) {
    if (risk.periodAlphaPct > 8) technical += 4;
    else if (risk.periodAlphaPct > 0) technical += 2;
    else if (risk.periodAlphaPct < -10) technical -= 3;
  }
  technical = Math.max(1, Math.min(25, technical));

  // Pillar 4: Forensics & Institutional Flow (0-25)
  let institutional = 13;
  if (stock) {
    const beneish = stock.forensicProfile?.beneish?.zone ?? 'CLEAN';
    const fScore = getStockPiotroskiScore(stock);
    if (beneish === 'CLEAN') institutional += 4;
    else if (beneish === 'HIGH RISK') institutional -= 7;
    else institutional -= 2;

    if (fScore !== null) {
      if (fScore >= 7) institutional += 4;
      else if (fScore <= 3) institutional -= 4;
    }
    if (stock.deliveryPct >= 55) institutional += 2;
    if (mfOwnership && mfOwnership.momChangeBps > 0) institutional += 2;
    if (mfOwnership && mfOwnership.momChangeBps < -15) institutional -= 2;

    const symDeals = deals.filter((d) => d.ticker.toUpperCase() === symbol.toUpperCase());
    const netDealBuy = symDeals.reduce(
      (acc, d) => acc + (d.side === 'BUY' ? d.dealSizeCr : -d.dealSizeCr),
      0
    );
    if (netDealBuy > 50) institutional += 2;
    else if (netDealBuy < -50) institutional -= 2;
  }
  institutional = Math.max(1, Math.min(25, institutional));

  const total = fundamental + valuation + technical + institutional;
  let verdict: ConfluenceVerdict = 'NEUTRAL / BASE';
  if (total >= 76 && trendRegime !== 'DISTRIBUTION / DOWNTREND') {
    verdict = 'HIGH-CONVICTION LONG';
  } else if (total >= 62 && (trendRegime === 'PULLBACK IN UPTREND' || trendRegime === 'BASE / SQUEEZE' || trendRegime === 'BREAKOUT WATCH')) {
    verdict = 'ACCUMULATE ON PULLBACK';
  } else if (total >= 62 && rsi14 !== null && rsi14 >= 72) {
    verdict = 'CAUTION / EXTENDED';
  } else if (total < 42 || trendRegime === 'DISTRIBUTION / DOWNTREND') {
    verdict = 'AVOID / DISTRIBUTION';
  }

  // ATR Trade Framing Box
  let tradeFrame: AtrTradeFrame | null = null;
  if (atr14 && atr14 > 0 && cmp > 0) {
    const atrStop = Number((cmp - 1.5 * atr14).toFixed(2));
    const s1 = supports[0]?.price;
    const useS1 = s1 && s1 < cmp * 0.99 && (cmp - s1) / cmp <= 0.12;
    const stopLoss = useS1 ? Number((s1 * 0.995).toFixed(2)) : atrStop;
    const stopLabel = useS1 ? 'Below S1 Pivot' : '1.5× ATR(14) Stop';

    const dcfBase = dcfTargets?.base;
    const r1 = resistances[0]?.price;
    const r2 = resistances[1]?.price;
    let target = Number((cmp + 3 * atr14).toFixed(2));
    let targetLabel = '3.0× ATR(14) Target';
    if (dcfBase && dcfBase > cmp * 1.05) {
      target = Number(dcfBase.toFixed(2));
      targetLabel = 'DCF Base Fair Value';
    } else if (r2 && r2 > cmp * 1.04) {
      target = r2;
      targetLabel = 'R2 Overhead Pivot';
    } else if (r1 && r1 > cmp * 1.03) {
      target = r1;
      targetLabel = 'R1 Overhead Pivot';
    }

    const riskPerShare = Math.max(0.05, cmp - stopLoss);
    const rewardPerShare = Math.max(0, target - cmp);
    const riskPct = Number(((riskPerShare / cmp) * 100).toFixed(2));
    const rewardPct = Number(((rewardPerShare / cmp) * 100).toFixed(2));
    const rrRatio = Number((rewardPerShare / riskPerShare).toFixed(2));
    // Risking 1% of ₹1,00,000 (₹1,000)
    const qtyPer1LAt1PctRisk = Math.max(1, Math.floor(1000 / riskPerShare));

    tradeFrame = {
      entry: cmp,
      stopLoss,
      stopLabel,
      target,
      targetLabel,
      riskPct,
      rewardPct,
      rrRatio,
      qtyPer1LAt1PctRisk,
    };
  }

  // Key Price Levels Ladder (for 1-click alert setting)
  const rawLevels: KeyPriceLevel[] = [];
  const addLvl = (
    id: string,
    label: string,
    price: number | null | undefined,
    kind: KeyPriceLevel['kind']
  ) => {
    if (typeof price !== 'number' || !Number.isFinite(price) || price <= 0) return;
    rawLevels.push({
      id,
      label,
      price: Number(price.toFixed(2)),
      pctFromCmp: Number((((price - cmp) / cmp) * 100).toFixed(1)),
      kind,
    });
  };

  if (dcfTargets?.base) addLvl('dcf_base', 'DCF Base Target', dcfTargets.base, 'VALUATION');
  for (const r of resistances) addLvl(`res_${r.label}`, `${r.label} Resistance`, r.price, 'RESISTANCE');
  if (volumeProfile) {
    addLvl('vp_vah', 'Value Area High (VAH)', volumeProfile.vah, 'VOLUME');
    addLvl('vp_poc', 'Volume POC (High Node)', volumeProfile.poc, 'VOLUME');
    addLvl('vp_val', 'Value Area Low (VAL)', volumeProfile.val, 'VOLUME');
  }
  addLvl('cmp_now', 'Last Traded (CMP)', cmp, 'CMP');
  if (ema200) addLvl('ema_200', '200-DMA / EMA', ema200, 'TREND');
  for (const s of supports) addLvl(`sup_${s.label}`, `${s.label} Support`, s.price, 'SUPPORT');

  rawLevels.sort((a, b) => b.price - a.price);

  return {
    symbol,
    barCount: bars.length,
    cmp,
    ema20: ema20 ? Number(ema20.toFixed(2)) : null,
    ema50: ema50 ? Number(ema50.toFixed(2)) : null,
    ema200: ema200 ? Number(ema200.toFixed(2)) : null,
    rsi14,
    atr14,
    atrPct,
    volRatio20d,
    bbSqueezePercentile,
    trendRegime,
    supports,
    resistances,
    volumeProfile,
    patterns: patterns.slice(0, 6),
    structuralPatterns,
    risk,
    dcfTargets,
    sectorRank,
    confluence: {
      total,
      verdict,
      fundamental,
      valuation,
      technical,
      institutional,
    },
    tradeFrame,
    keyLevels: rawLevels,
  };
}
