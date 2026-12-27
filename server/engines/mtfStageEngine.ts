export interface SimpleBar {
  close: number;
  high?: number;
  low?: number;
  volume?: number;
}

export interface WeinsteinStageResult {
  stage: 1 | 2 | 3 | 4;
  label: string;
  maSlopePct: number;
  aboveMaPct: number;
}

export interface VolumeProfileSummary {
  pocPrice: number;
  vahPrice: number;
  valPrice: number;
  bins: number;
}

export function classifyWeinsteinStage(dailyCloses: number[], period = 150): WeinsteinStageResult {
  if (dailyCloses.length < Math.max(30, Math.min(period, dailyCloses.length))) {
    return { stage: 1, label: 'Stage 1 · Insufficient Data', maSlopePct: 0, aboveMaPct: 0 };
  }
  const win = Math.min(period, dailyCloses.length);
  const last = dailyCloses[dailyCloses.length - 1];
  const maNow = average(dailyCloses.slice(dailyCloses.length - win));
  const backShift = Math.min(10, Math.max(1, dailyCloses.length - win));
  const maPrev = average(dailyCloses.slice(dailyCloses.length - win - backShift, dailyCloses.length - backShift));

  const maSlopePct = maPrev > 0 ? ((maNow - maPrev) / maPrev) * 100 : 0;
  const aboveMaPct = maNow > 0 ? ((last - maNow) / maNow) * 100 : 0;

  if (aboveMaPct >= 1.5 && maSlopePct >= 0.25) {
    return { stage: 2, label: 'Stage 2 · Advancing', maSlopePct: round2(maSlopePct), aboveMaPct: round2(aboveMaPct) };
  }
  if (aboveMaPct <= -1.5 && maSlopePct <= -0.25) {
    return { stage: 4, label: 'Stage 4 · Declining', maSlopePct: round2(maSlopePct), aboveMaPct: round2(aboveMaPct) };
  }
  if (aboveMaPct >= -1.5 && maSlopePct > 0.1) {
    return { stage: 3, label: 'Stage 3 · Topping / Pause', maSlopePct: round2(maSlopePct), aboveMaPct: round2(aboveMaPct) };
  }
  return { stage: 1, label: 'Stage 1 · Basing', maSlopePct: round2(maSlopePct), aboveMaPct: round2(aboveMaPct) };
}

export function detectRsNewHighBeforePrice(stockCloses: number[], benchCloses: number[], lookback = 60): boolean {
  const n = Math.min(stockCloses.length, benchCloses.length);
  if (n < 20) return false;
  const win = Math.min(lookback, n);
  const sSlice = stockCloses.slice(stockCloses.length - win);
  const bSlice = benchCloses.slice(benchCloses.length - win);
  const rs = sSlice.map((c, i) => (bSlice[i] > 0 ? c / bSlice[i] : 0));
  const rsNow = rs[rs.length - 1];
  const rsMax = Math.max(...rs.slice(0, -1));
  const priceNow = sSlice[sSlice.length - 1];
  const priceMax = Math.max(...sSlice.slice(0, -1));
  return rsNow > rsMax && priceNow < priceMax * 0.99;
}

export function computeVolumeAtPrice(bars: SimpleBar[], bins = 16): VolumeProfileSummary | null {
  if (bars.length < 10) return null;
  let minP = Infinity;
  let maxP = -Infinity;
  for (const b of bars) {
    const lo = b.low ?? b.close;
    const hi = b.high ?? b.close;
    if (lo < minP) minP = lo;
    if (hi > maxP) maxP = hi;
  }
  if (!Number.isFinite(minP) || !Number.isFinite(maxP) || maxP <= minP) return null;

  const step = (maxP - minP) / bins;
  const volBuckets = new Array<number>(bins).fill(0);
  let totalVol = 0;

  for (const b of bars) {
    const v = Math.max(0, b.volume ?? 1);
    const mid = b.close;
    const idx = Math.max(0, Math.min(bins - 1, Math.floor((mid - minP) / step)));
    volBuckets[idx] += v;
    totalVol += v;
  }
  if (totalVol <= 0) return null;

  let pocIdx = 0;
  for (let i = 1; i < bins; i += 1) {
    if (volBuckets[i] > volBuckets[pocIdx]) pocIdx = i;
  }

  // Value Area = 70% around POC
  let vaVol = volBuckets[pocIdx];
  let loIdx = pocIdx;
  let hiIdx = pocIdx;
  while (vaVol < totalVol * 0.7 && (loIdx > 0 || hiIdx < bins - 1)) {
    const nextLo = loIdx > 0 ? volBuckets[loIdx - 1] : -1;
    const nextHi = hiIdx < bins - 1 ? volBuckets[hiIdx + 1] : -1;
    if (nextHi >= nextLo && hiIdx < bins - 1) {
      hiIdx += 1;
      vaVol += volBuckets[hiIdx];
    } else if (loIdx > 0) {
      loIdx -= 1;
      vaVol += volBuckets[loIdx];
    } else {
      break;
    }
  }

  return {
    pocPrice: round2(minP + (pocIdx + 0.5) * step),
    vahPrice: round2(minP + (hiIdx + 1) * step),
    valPrice: round2(minP + loIdx * step),
    bins,
  };
}

export function scoreMtfConfluence(tfTrends: Array<'BULL' | 'BEAR' | 'NEUTRAL'>): {
  score: number; // 0..100
  bias: 'STRONG_BULL' | 'BULL' | 'MIXED' | 'BEAR' | 'STRONG_BEAR';
  bullCount: number;
  bearCount: number;
} {
  if (tfTrends.length === 0) return { score: 50, bias: 'MIXED', bullCount: 0, bearCount: 0 };
  const bullCount = tfTrends.filter((t) => t === 'BULL').length;
  const bearCount = tfTrends.filter((t) => t === 'BEAR').length;
  const net = (bullCount - bearCount) / tfTrends.length;
  const score = Math.round(50 + net * 50);
  const bias =
    score >= 80 ? 'STRONG_BULL' : score >= 60 ? 'BULL' : score <= 20 ? 'STRONG_BEAR' : score <= 40 ? 'BEAR' : 'MIXED';
  return { score, bias, bullCount, bearCount };
}

function average(nums: number[]): number {
  return nums.length === 0 ? 0 : nums.reduce((a, b) => a + b, 0) / nums.length;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
