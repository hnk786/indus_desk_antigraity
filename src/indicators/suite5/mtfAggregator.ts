import type { Suite5Bar, Suite5Config, Suite5TfRow, Suite5TimeframeKey } from './types.ts';

/**
 * Unconditional rolling indicator helpers (Pine v6 rule: never branch before updating rolling state).
 */
export function computeEmaSeries(values: number[], length: number): number[] {
  const out = new Array<number>(values.length).fill(NaN);
  if (values.length === 0) return out;
  const k = 2 / (Math.max(1, length) + 1);
  let prev = values[0];
  out[0] = prev;
  for (let i = 1; i < values.length; i += 1) {
    const v = Number.isFinite(values[i]) ? values[i] : prev;
    prev = v * k + prev * (1 - k);
    out[i] = prev;
  }
  return out;
}

export function computeSmaSeries(values: number[], length: number): number[] {
  const n = Math.max(1, Math.round(length));
  const out = new Array<number>(values.length).fill(NaN);
  let sum = 0;
  for (let i = 0; i < values.length; i += 1) {
    sum += values[i];
    if (i >= n) sum -= values[i - n];
    if (i >= n - 1) out[i] = sum / n;
  }
  return out;
}

export function computeRmaSeries(values: number[], length: number): number[] {
  const n = Math.max(1, Math.round(length));
  const out = new Array<number>(values.length).fill(NaN);
  if (values.length === 0) return out;
  let sum = 0;
  let prev = NaN;
  for (let i = 0; i < values.length; i += 1) {
    const v = Number.isFinite(values[i]) ? values[i] : 0;
    if (i < n) {
      sum += v;
      if (i === n - 1) {
        prev = sum / n;
        out[i] = prev;
      }
    } else {
      prev = (prev * (n - 1) + v) / n;
      out[i] = prev;
    }
  }
  return out;
}

export function computeAtrSeries(bars: Suite5Bar[], length: number): number[] {
  const tr = bars.map((b, i) => {
    if (i === 0) return b.high - b.low;
    const pc = bars[i - 1].close;
    return Math.max(b.high - b.low, Math.abs(b.high - pc), Math.abs(b.low - pc));
  });
  return computeRmaSeries(tr, length);
}

export function computeRsiSeries(closes: number[], length: number): number[] {
  const gains = new Array<number>(closes.length).fill(0);
  const losses = new Array<number>(closes.length).fill(0);
  for (let i = 1; i < closes.length; i += 1) {
    const d = closes[i] - closes[i - 1];
    gains[i] = d > 0 ? d : 0;
    losses[i] = d < 0 ? -d : 0;
  }
  const avgG = computeRmaSeries(gains, length);
  const avgL = computeRmaSeries(losses, length);
  return closes.map((_, i) => {
    const g = avgG[i];
    const l = avgL[i];
    if (!Number.isFinite(g) || !Number.isFinite(l)) return NaN;
    if (l === 0) return 100;
    const rs = g / l;
    return 100 - 100 / (1 + rs);
  });
}

export function computeAdxSeries(bars: Suite5Bar[], length: number): number[] {
  const plusDm = new Array<number>(bars.length).fill(0);
  const minusDm = new Array<number>(bars.length).fill(0);
  const tr = new Array<number>(bars.length).fill(0);
  for (let i = 1; i < bars.length; i += 1) {
    const up = bars[i].high - bars[i - 1].high;
    const dn = bars[i - 1].low - bars[i].low;
    plusDm[i] = up > dn && up > 0 ? up : 0;
    minusDm[i] = dn > up && dn > 0 ? dn : 0;
    const pc = bars[i - 1].close;
    tr[i] = Math.max(bars[i].high - bars[i].low, Math.abs(bars[i].high - pc), Math.abs(bars[i].low - pc));
  }
  const atr = computeRmaSeries(tr, length);
  const sPlus = computeRmaSeries(plusDm, length);
  const sMinus = computeRmaSeries(minusDm, length);
  const dx = bars.map((_, i) => {
    if (!Number.isFinite(atr[i]) || atr[i] === 0) return 0;
    const diP = (sPlus[i] / atr[i]) * 100;
    const diM = (sMinus[i] / atr[i]) * 100;
    const sum = diP + diM;
    return sum > 0 ? (Math.abs(diP - diM) / sum) * 100 : 0;
  });
  return computeRmaSeries(dx, length);
}

export function computeMacdSeriesRaw(
  closes: number[],
  fastLen: number,
  slowLen: number,
  signalLen: number,
): { macd: number[]; signal: number[]; hist: number[] } {
  const emaFast = computeEmaSeries(closes, fastLen);
  const emaSlow = computeEmaSeries(closes, slowLen);
  const macd = closes.map((_, i) => emaFast[i] - emaSlow[i]);
  const signal = computeEmaSeries(macd, signalLen);
  const hist = macd.map((m, i) => m - signal[i]);
  return { macd, signal, hist };
}

export function computePivotHigh(series: number[], lb: number): Array<number | null> {
  const out = new Array<number | null>(series.length).fill(null);
  for (let i = lb; i < series.length - lb; i += 1) {
    const v = series[i];
    if (!Number.isFinite(v)) continue;
    let ok = true;
    for (let k = i - lb; k <= i + lb; k += 1) {
      if (k !== i && series[k] >= v) {
        ok = false;
        break;
      }
    }
    if (ok) out[i + lb] = v; // confirmed lb bars later (zero repaint)
  }
  return out;
}

export function computePivotLow(series: number[], lb: number): Array<number | null> {
  const out = new Array<number | null>(series.length).fill(null);
  for (let i = lb; i < series.length - lb; i += 1) {
    const v = series[i];
    if (!Number.isFinite(v)) continue;
    let ok = true;
    for (let k = i - lb; k <= i + lb; k += 1) {
      if (k !== i && series[k] <= v) {
        ok = false;
        break;
      }
    }
    if (ok) out[i + lb] = v;
  }
  return out;
}

export function fibZoneLabel(z: number, swDir: -1 | 1): string {
  switch (z) {
    case -1:
      return swDir === 1 ? '<0%' : '>100%';
    case 0:
      return '0–23%';
    case 1:
      return '23–38%';
    case 2:
      return '38–50%';
    case 3:
      return '50–61%';
    case 4:
      return '61–78%';
    case 5:
      return '78–100%';
    case 6:
      return '100–127%';
    case 7:
      return '127–161%';
    case 8:
      return '>161%';
    default:
      return '-';
  }
}

export function analyzeCandlePattern(
  bars: Suite5Bar[],
  idx: number,
  wickThr: number,
): { label: string; bias: -1 | 0 | 1; isRej: boolean; rejDir: -1 | 0 | 1; bodyPct: number | null } {
  if (idx < 5) {
    return { label: '—', bias: 0, isRej: false, rejDir: 0, bodyPct: null };
  }
  const b0 = bars[idx];
  const b1 = bars[idx - 1];
  const b2 = bars[idx - 2];
  const priorUp = b1.close > bars[idx - 5].close;
  const priorDown = b1.close < bars[idx - 5].close;

  const rng0 = b0.high - b0.low;
  const body0 = Math.abs(b0.close - b0.open);
  const uw0 = b0.high - Math.max(b0.open, b0.close);
  const lw0 = Math.min(b0.open, b0.close) - b0.low;
  const br0 = rng0 > 0 ? body0 / rng0 : 0;
  const ur0 = rng0 > 0 ? uw0 / rng0 : 0;
  const lr0 = rng0 > 0 ? lw0 / rng0 : 0;
  const bull0 = b0.close >= b0.open;
  const bodyPct = rng0 > 0 ? Number((br0 * 100).toFixed(0)) : null;

  if (rng0 <= 0) {
    return { label: '—', bias: 0, isRej: false, rejDir: 0, bodyPct: null };
  }

  const rng1 = b1.high - b1.low;
  const br1 = rng1 > 0 ? Math.abs(b1.close - b1.open) / rng1 : 0;
  const bull1 = b1.close >= b1.open;
  const mid1 = (b1.open + b1.close) / 2;

  const rng2 = b2.high - b2.low;
  const br2 = rng2 > 0 ? Math.abs(b2.close - b2.open) / rng2 : 0;
  const bull2 = b2.close >= b2.open;
  const mid2 = (b2.open + b2.close) / 2;

  const threeWS = bull0 && bull1 && bull2 && b0.close > b1.close && b1.close > b2.close && b0.high > b1.high && b1.high > b2.high && br0 > 0.5 && br1 > 0.5 && br2 > 0.5;
  const threeBC = !bull0 && !bull1 && !bull2 && b0.close < b1.close && b1.close < b2.close && b0.low < b1.low && b1.low < b2.low && br0 > 0.5 && br1 > 0.5 && br2 > 0.5;
  const mornStar = !bull2 && br2 > 0.5 && br1 < 0.3 && bull0 && b0.close > mid2 && br0 > 0.3;
  const evenStar = bull2 && br2 > 0.5 && br1 < 0.3 && !bull0 && b0.close < mid2 && br0 > 0.3;
  const bullEngulf = !bull1 && bull0 && b0.open <= b1.close && b0.close >= b1.open;
  const bearEngulf = bull1 && !bull0 && b0.open >= b1.close && b0.close <= b1.open;
  const piercLine = !bull1 && br1 > 0.5 && bull0 && b0.open <= b1.close && b0.close > mid1 && b0.close < b1.open;
  const darkCloud = bull1 && br1 > 0.5 && !bull0 && b0.open >= b1.close && b0.close < mid1 && b0.close > b1.open;
  const isDoji = br0 < 0.08;
  const hammerShape = lr0 >= wickThr && ur0 < 0.1 && br0 >= 0.1;
  const invHamShape = ur0 >= wickThr && lr0 < 0.1 && br0 >= 0.1;

  if (threeWS) return { label: '3WhtSol', bias: 1, isRej: false, rejDir: 0, bodyPct };
  if (threeBC) return { label: '3BlkCrw', bias: -1, isRej: false, rejDir: 0, bodyPct };
  if (mornStar) return { label: 'MornStar', bias: 1, isRej: true, rejDir: -1, bodyPct };
  if (evenStar) return { label: 'EvnStar', bias: -1, isRej: true, rejDir: 1, bodyPct };
  if (bullEngulf) return { label: 'BullEngulf', bias: 1, isRej: true, rejDir: -1, bodyPct };
  if (bearEngulf) return { label: 'BearEngulf', bias: -1, isRej: true, rejDir: 1, bodyPct };
  if (piercLine) return { label: 'Piercing', bias: 1, isRej: true, rejDir: -1, bodyPct };
  if (darkCloud) return { label: 'DarkCloud', bias: -1, isRej: true, rejDir: 1, bodyPct };
  if (hammerShape) {
    return priorDown
      ? { label: 'Hammer', bias: 1, isRej: true, rejDir: -1, bodyPct }
      : { label: 'HangMan', bias: -1, isRej: true, rejDir: 1, bodyPct };
  }
  if (invHamShape) {
    return priorUp
      ? { label: 'ShootStar', bias: -1, isRej: true, rejDir: 1, bodyPct }
      : { label: 'InvHammer', bias: 1, isRej: true, rejDir: -1, bodyPct };
  }
  if (isDoji && ur0 >= 0.6 && lr0 < 0.1) return { label: 'GrvDoji', bias: -1, isRej: false, rejDir: 0, bodyPct };
  if (isDoji && lr0 >= 0.6 && ur0 < 0.1) return { label: 'DrgnDoji', bias: 1, isRej: false, rejDir: 0, bodyPct };
  if (isDoji) return { label: 'Doji', bias: 0, isRej: false, rejDir: 0, bodyPct };
  if (br0 >= 0.85) return { label: 'Marubozu', bias: bull0 ? 1 : -1, isRej: false, rejDir: 0, bodyPct };
  if (bull0 && br0 >= 0.4) return { label: 'Bull', bias: 1, isRej: false, rejDir: 0, bodyPct };
  if (!bull0 && br0 >= 0.4) return { label: 'Bear', bias: -1, isRej: false, rejDir: 0, bodyPct };
  return { label: bull0 ? 'SmBull' : 'SmBear', bias: bull0 ? 1 : -1, isRej: false, rejDir: 0, bodyPct };
}

export function computeFibState(
  bars: Suite5Bar[],
  pivLB: number,
  evalIdx: number,
): { fibHigh: number | null; fibLow: number | null; fibDir: -1 | 1; fibZone: number } {
  const highs = bars.slice(0, evalIdx + 1).map((b) => b.high);
  const lows = bars.slice(0, evalIdx + 1).map((b) => b.low);
  const ph = computePivotHigh(highs, pivLB);
  const pl = computePivotLow(lows, pivLB);
  let lastH: number | null = null;
  let lastHBar = -1;
  let lastL: number | null = null;
  let lastLBar = -1;

  for (let i = 0; i < ph.length; i += 1) {
    if (ph[i] !== null) {
      lastH = ph[i];
      lastHBar = i;
    }
    if (pl[i] !== null) {
      lastL = pl[i];
      lastLBar = i;
    }
  }

  let fibDir: -1 | 1 = 1;
  if (lastHBar >= 0 && lastLBar >= 0) fibDir = lastHBar > lastLBar ? -1 : 1;
  else if (lastHBar >= 0) fibDir = -1;

  let fibZone = 0;
  const close = bars[evalIdx]?.close ?? 0;
  if (lastH !== null && lastL !== null && lastH !== lastL) {
    const rng = lastH - lastL;
    const retPct = fibDir === 1 ? ((close - lastL) / rng) * 100 : ((lastH - close) / rng) * 100;
    if (retPct < 0) fibZone = -1;
    else if (retPct < 23.6) fibZone = 0;
    else if (retPct < 38.2) fibZone = 1;
    else if (retPct < 50.0) fibZone = 2;
    else if (retPct < 61.8) fibZone = 3;
    else if (retPct < 78.6) fibZone = 4;
    else if (retPct < 100.0) fibZone = 5;
    else if (retPct < 127.2) fibZone = 6;
    else if (retPct < 161.8) fibZone = 7;
    else fibZone = 8;
  }

  return { fibHigh: lastH, fibLow: lastL, fibDir, fibZone };
}

function linearRegressionValue(values: number[], endIdx: number, len: number): number {
  const n = Math.min(len, endIdx + 1);
  if (n < 2) return values[endIdx] ?? NaN;
  let sumX = 0;
  let sumY = 0;
  let sumXY = 0;
  let sumXX = 0;
  const start = endIdx - n + 1;
  for (let i = 0; i < n; i += 1) {
    const x = i;
    const y = values[start + i];
    sumX += x;
    sumY += y;
    sumXY += x * y;
    sumXX += x * x;
  }
  const denom = n * sumXX - sumX * sumX;
  if (denom === 0) return values[endIdx];
  const slope = (n * sumXY - sumX * sumY) / denom;
  const intercept = (sumY - slope * sumX) / n;
  return intercept + slope * (n - 1);
}

/**
 * Single-pass computation for one timeframe (mirrors `computeTF()` in Suite 5).
 * When `rtMtf === false` (default), evaluates strictly on the previous completed bar (`len - 2`)
 * to guarantee ZERO higher-timeframe repainting.
 */
export function computeSingleTfSnapshot(params: {
  tf: Suite5TimeframeKey;
  tfLabel: string;
  bars: Suite5Bar[];
  cfg: Suite5Config;
  htfAboveFlags: boolean[];
}): Suite5TfRow {
  const { tf, tfLabel, cfg, htfAboveFlags } = params;
  const sorted = [...params.bars].sort((a, b) => a.timestamp - b.timestamp);

  // Non-repainting default: evaluate at last COMPLETED bar (index - 1) if >= 3 bars
  const idx =
    sorted.length === 0
      ? -1
      : !cfg.rtMtf && sorted.length >= 3
        ? sorted.length - 2
        : sorted.length - 1;

  const emptyRow: Suite5TfRow = {
    tf,
    tfLabel,
    signal: '-',
    co: '',
    preX: false,
    aboveZero: false,
    macdUp: false,
    bullMacd: false,
    macd: null,
    signalLine: null,
    hist: null,
    macdZeroPct: null,
    regime: '?',
    histPeak: 0,
    sq: 0,
    barsSinceCo: null,
    distE50Pct: null,
    distE200Pct: null,
    macdRankPct: null,
    divCode: 0,
    divStrength: 0,
    emaAlign: 'Mix',
    rsi: null,
    rsiRising: false,
    adx: null,
    adxRising: false,
    rVol: null,
    atrPct: null,
    lrSlopePct: null,
    distResPct: null,
    distSupPct: null,
    zeroCrossBars: null,
    pocDistPct: null,
    abovePoc: false,
    htfAlignScore: 0,
    htfAlignTotal: htfAboveFlags.length,
    vwapDistPct: null,
    bbPctB: null,
    candleLabel: '—',
    candleBias: 0,
    candleRej: false,
    candleRejDir: 0,
    bodyPct: null,
    fibHigh: null,
    fibLow: null,
    fibDir: 1,
    fibZone: 0,
    fibZoneLabel: '-',
    xoState: '',
    xoBull: false,
    xoBear: false,
    xoSqueeze: false,
    xoBars: null,
  };

  if (idx < 2) return emptyRow;

  const closes = sorted.map((b) => b.close);
  const vols = sorted.map((b) => Math.max(0, b.volume ?? 0));
  const { macd, signal, hist } = computeMacdSeriesRaw(closes, cfg.fastLen, cfg.slowLen, cfg.signalLen);
  const rsiArr = computeRsiSeries(closes, cfg.rsiLen);
  const adxArr = computeAdxSeries(sorted, cfg.adxLen);
  const atrArr = computeAtrSeries(sorted, cfg.atrPctLen);
  const volSmaArr = computeSmaSeries(vols, cfg.rvolLen);
  const ema1Arr = computeEmaSeries(closes, cfg.ema1Len);
  const ema2Arr = computeEmaSeries(closes, cfg.ema2Len);
  const ema3Arr = computeEmaSeries(closes, cfg.ema3Len);
  const xoFastArr = computeEmaSeries(closes, cfg.xoFastLen);
  const xoSlowArr = computeEmaSeries(closes, cfg.xoSlowLen);
  const bbMidArr = computeSmaSeries(closes, cfg.bbLen);

  // Track crossover & zero-cross bars unconditionally
  let co: 'PCO' | 'NCO' | '' = '';
  let barsSinceCo: number | null = null;
  let zeroCrossBars: number | null = null;
  let xoState: 'PCO' | 'NCO' | '' = '';
  let xoBars: number | null = null;

  for (let i = 1; i <= idx; i += 1) {
    if (macd[i - 1] <= signal[i - 1] && macd[i] > signal[i]) {
      co = 'PCO';
      barsSinceCo = 0;
    } else if (macd[i - 1] >= signal[i - 1] && macd[i] < signal[i]) {
      co = 'NCO';
      barsSinceCo = 0;
    } else if (barsSinceCo !== null) {
      barsSinceCo += 1;
    }

    if ((macd[i] > 0 && macd[i - 1] <= 0) || (macd[i] < 0 && macd[i - 1] >= 0)) {
      zeroCrossBars = 0;
    } else if (zeroCrossBars !== null) {
      zeroCrossBars += 1;
    }

    if (xoFastArr[i - 1] <= xoSlowArr[i - 1] && xoFastArr[i] > xoSlowArr[i]) {
      xoState = 'PCO';
      xoBars = 0;
    } else if (xoFastArr[i - 1] >= xoSlowArr[i - 1] && xoFastArr[i] < xoSlowArr[i]) {
      xoState = 'NCO';
      xoBars = 0;
    } else if (xoBars !== null) {
      xoBars += 1;
    }
  }

  const m = macd[idx];
  const m1 = macd[idx - 1];
  const s = signal[idx];
  const h = hist[idx];
  const h1 = hist[idx - 1];
  const h2 = hist[idx - 2];
  const close = closes[idx];

  const aboveZero = m > 0;
  const macdUp = m > m1;
  const bullMacd = m > s;

  const pctGap = close !== 0 ? (Math.abs(m - s) / Math.abs(close)) * 100 : 999;
  const converge = (m > s && m < m1) || (m < s && m > m1);
  const preX = cfg.preXWarn && pctGap < cfg.preXPct && converge;
  const sigText: Suite5TfRow['signal'] =
    preX && co === '' ? '!PreX' : preX ? (`${co}!` as Suite5TfRow['signal']) : co === '' ? '-' : co;

  const ex = Math.abs(h) > Math.abs(h1);
  const regime: Suite5TfRow['regime'] =
    aboveZero && macdUp && ex && bullMacd
      ? '^^'
      : aboveZero && bullMacd
        ? '^'
        : !aboveZero && !macdUp && ex && !bullMacd
          ? 'vv'
          : !aboveZero && !bullMacd
            ? 'v'
            : '-';

  const histPeak: -1 | 0 | 1 =
    h1 > 0 && h1 > h2 && h < h1 ? 1 : h1 < 0 && h1 < h2 && h > h1 ? -1 : 0;

  // Divergence detection (unconditional pivot arrays)
  const php = computePivotHigh(closes.slice(0, idx + 1), cfg.pivLB);
  const plp = computePivotLow(closes.slice(0, idx + 1), cfg.pivLB);
  const phm = computePivotHigh(macd.slice(0, idx + 1), cfg.pivLB);
  const plm = computePivotLow(macd.slice(0, idx + 1), cfg.pivLB);

  const lastTwo = (arr: Array<number | null>): [number | null, number | null] => {
    let a: number | null = null;
    let b: number | null = null;
    for (let i = arr.length - 1; i >= 0; i -= 1) {
      if (arr[i] !== null) {
        if (a === null) a = arr[i];
        else {
          b = arr[i];
          break;
        }
      }
    }
    return [a, b];
  };

  const [lastPhP, prevPhP] = lastTwo(php);
  const [lastPlP, prevPlP] = lastTwo(plp);
  const [lastPhM, prevPhM] = lastTwo(phm);
  const [lastPlM, prevPlM] = lastTwo(plm);

  let divCode: -2 | -1 | 0 | 1 | 2 = 0;
  let divStrength = 0;
  if (lastPlP !== null && prevPlP !== null && lastPlM !== null && prevPlM !== null) {
    if (lastPlP < prevPlP && lastPlM > prevPlM) divCode = 1;
    else if (lastPlP > prevPlP && lastPlM < prevPlM) divCode = 2;
  }
  if (divCode === 0 && lastPhP !== null && prevPhP !== null && lastPhM !== null && prevPhM !== null) {
    if (lastPhP > prevPhP && lastPhM < prevPhM) divCode = -1;
    else if (lastPhP < prevPhP && lastPhM > prevPhM) divCode = -2;
  }
  if (divCode !== 0 && close > 0) {
    const pDelta =
      divCode > 0 && lastPlP !== null && prevPlP !== null && prevPlP !== 0
        ? Math.abs(lastPlP - prevPlP) / prevPlP
        : lastPhP !== null && prevPhP !== null && prevPhP !== 0
          ? Math.abs(lastPhP - prevPhP) / prevPhP
          : 0;
    const mDelta =
      divCode > 0 && lastPlM !== null && prevPlM !== null
        ? (Math.abs(lastPlM - prevPlM) / close) * 100
        : lastPhM !== null && prevPhM !== null
          ? (Math.abs(lastPhM - prevPhM) / close) * 100
          : 0;
    if (pDelta > 0) divStrength = Math.min(10, Math.max(1, Math.round((mDelta / pDelta) * 5)));
  }

  // Signal Quality (0..10)
  const sqF = barsSinceCo === null ? 0 : barsSinceCo <= 3 ? 3 : barsSinceCo <= 8 ? 2 : barsSinceCo <= 15 ? 1 : 0;
  const sqA = (aboveZero && macdUp) || (!aboveZero && !macdUp) ? 3 : 1;
  const sqHx = Math.abs(h) > Math.abs(h1) ? 2 : 0;
  const sqD = (aboveZero && (divCode === 1 || divCode === 2)) || (!aboveZero && (divCode === -1 || divCode === -2)) ? 2 : 0;
  const sq = Math.min(sqF + sqA + sqHx + sqD, 10);

  // MACD % Rank (unconditional window)
  const rkStart = Math.max(0, idx - cfg.macdRkLen + 1);
  let rkLo = Infinity;
  let rkHi = -Infinity;
  for (let i = rkStart; i <= idx; i += 1) {
    if (macd[i] < rkLo) rkLo = macd[i];
    if (macd[i] > rkHi) rkHi = macd[i];
  }
  const macdRankPct = rkHi === rkLo ? 50 : Number((((m - rkLo) / (rkHi - rkLo)) * 100).toFixed(1));

  // EMA Alignment
  const e1 = ema1Arr[idx];
  const e2 = ema2Arr[idx];
  const e3 = ema3Arr[idx];
  const emaAlign: Suite5TfRow['emaAlign'] =
    close > e1 && e1 > e2 && e2 > e3
      ? 'B+++'
      : close > e2 && e2 > e3
        ? 'B++'
        : close > e3
          ? 'B+'
          : close < e1 && e1 < e2 && e2 < e3
            ? 'S+++'
            : close < e2 && e2 < e3
              ? 'S++'
              : close < e3
                ? 'S+'
                : 'Mix';

  // POC approximation (highest-volume bar's close over pocLen)
  const pocStart = Math.max(0, idx - cfg.pocLen + 1);
  let maxVol = -1;
  let pocPx = close;
  for (let i = pocStart; i <= idx; i += 1) {
    if (vols[i] > maxVol) {
      maxVol = vols[i];
      pocPx = closes[i];
    }
  }
  const pocDistPct = pocPx > 0 ? Number((((close - pocPx) / pocPx) * 100).toFixed(1)) : null;

  // Approximate rolling VWAP over last 50 bars
  let pvSum = 0;
  let vSum = 0;
  for (let i = pocStart; i <= idx; i += 1) {
    const hlc3 = (sorted[i].high + sorted[i].low + sorted[i].close) / 3;
    pvSum += hlc3 * vols[i];
    vSum += vols[i];
  }
  const vwapV = vSum > 0 ? pvSum / vSum : close;
  const vwapDistPct = vwapV > 0 ? Number((((close - vwapV) / vwapV) * 100).toFixed(2)) : null;

  // BB %B
  const bbStart = Math.max(0, idx - cfg.bbLen + 1);
  const bbMid = bbMidArr[idx];
  let varSum = 0;
  const bbCount = idx - bbStart + 1;
  for (let i = bbStart; i <= idx; i += 1) varSum += (closes[i] - bbMid) ** 2;
  const bbStd = bbCount > 0 ? Math.sqrt(varSum / bbCount) : 0;
  const bbUpper = bbMid + cfg.bbMult * bbStd;
  const bbLower = bbMid - cfg.bbMult * bbStd;
  const bbPctB =
    bbUpper - bbLower > 0 ? Number((((close - bbLower) / (bbUpper - bbLower)) * 100).toFixed(1)) : null;

  // LR slope %
  const lrNow = linearRegressionValue(closes, idx, cfg.lrLen);
  const lrPrev = linearRegressionValue(closes, Math.max(0, idx - 1), cfg.lrLen);
  const lrSlopePct = close > 0 ? Number((((lrNow - lrPrev) / close) * 100).toFixed(3)) : null;

  // S/R proximity
  const srPh = computePivotHigh(sorted.slice(0, idx + 1).map((b) => b.high), cfg.pivLB);
  const srPl = computePivotLow(sorted.slice(0, idx + 1).map((b) => b.low), cfg.pivLB);
  const [nearRes] = lastTwo(srPh);
  const [nearSup] = lastTwo(srPl);
  const distResPct = nearRes !== null && close > 0 ? Number((((nearRes - close) / close) * 100).toFixed(1)) : null;
  const distSupPct = nearSup !== null && close > 0 ? Number((((close - nearSup) / close) * 100).toFixed(1)) : null;

  // Fibonacci state
  const fib = computeFibState(sorted, cfg.pivLB, idx);

  // Candlestick pattern
  const candle = analyzeCandlePattern(sorted, idx, cfg.htfWickThresh);

  // XO Squeeze
  const gapArr = closes.map((_, i) => Math.abs(xoFastArr[i] - xoSlowArr[i]));
  const gapAvgArr = computeSmaSeries(gapArr, cfg.xoSqzLen);
  const xoSqueeze =
    Number.isFinite(gapAvgArr[idx]) && gapArr[idx] < gapAvgArr[idx] && gapArr[idx] < gapArr[idx - 1];

  const htfAlignScore = htfAboveFlags.filter(Boolean).length;

  return {
    tf,
    tfLabel,
    signal: sigText,
    co,
    preX,
    aboveZero,
    macdUp,
    bullMacd,
    macd: Number(m.toFixed(4)),
    signalLine: Number(s.toFixed(4)),
    hist: Number(h.toFixed(4)),
    macdZeroPct: close > 0 ? Number(((m / close) * 100).toFixed(3)) : null,
    regime,
    histPeak,
    sq,
    barsSinceCo,
    distE50Pct: e2 > 0 ? Number((((close - e2) / e2) * 100).toFixed(1)) : null,
    distE200Pct: e3 > 0 ? Number((((close - e3) / e3) * 100).toFixed(1)) : null,
    macdRankPct,
    divCode,
    divStrength,
    emaAlign,
    rsi: Number.isFinite(rsiArr[idx]) ? Number(rsiArr[idx].toFixed(1)) : null,
    rsiRising: Number.isFinite(rsiArr[idx]) && Number.isFinite(rsiArr[idx - 1]) && rsiArr[idx] > rsiArr[idx - 1],
    adx: Number.isFinite(adxArr[idx]) ? Number(adxArr[idx].toFixed(1)) : null,
    adxRising: Number.isFinite(adxArr[idx]) && Number.isFinite(adxArr[idx - 1]) && adxArr[idx] > adxArr[idx - 1],
    rVol: Number.isFinite(volSmaArr[idx]) && volSmaArr[idx] > 0 ? Number((vols[idx] / volSmaArr[idx]).toFixed(2)) : null,
    atrPct: Number.isFinite(atrArr[idx]) && close > 0 ? Number(((atrArr[idx] / close) * 100).toFixed(2)) : null,
    lrSlopePct,
    distResPct,
    distSupPct,
    zeroCrossBars,
    pocDistPct,
    abovePoc: close >= pocPx,
    htfAlignScore,
    htfAlignTotal: htfAboveFlags.length,
    vwapDistPct,
    bbPctB,
    candleLabel: candle.label,
    candleBias: candle.bias,
    candleRej: candle.isRej,
    candleRejDir: candle.rejDir,
    bodyPct: candle.bodyPct,
    fibHigh: fib.fibHigh,
    fibLow: fib.fibLow,
    fibDir: fib.fibDir,
    fibZone: fib.fibZone,
    fibZoneLabel: fibZoneLabel(fib.fibZone, fib.fibDir),
    xoState,
    xoBull: close > xoFastArr[idx] && close > xoSlowArr[idx],
    xoBear: close < xoFastArr[idx] && close < xoSlowArr[idx],
    xoSqueeze,
    xoBars,
  };
}
