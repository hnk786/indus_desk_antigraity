import type {
  HierarchyBucketRanking,
  RrgDailySnapshot,
  RrgPlaybackTimeframe,
  RrgQuadrant,
  RrgSnapshotSectorPoint,
  RrgTrailCoordinate,
} from "../types/market.ts";

export const INTRADAY_TIMEFRAMES: readonly RrgPlaybackTimeframe[] = [
  'INTRA_5M',
  'INTRA_15M',
  'INTRA_1H',
];

export function isIntradayRrgTimeframe(
  mode: string | null | undefined
): mode is 'INTRA_5M' | 'INTRA_15M' | 'INTRA_1H' {
  return mode === 'INTRA_5M' || mode === 'INTRA_15M' || mode === 'INTRA_1H';
}

export function validateRrgPlaybackTimeframe(raw: unknown): RrgPlaybackTimeframe {
  if (
    raw === 'INTRA_5M' ||
    raw === 'INTRA_15M' ||
    raw === 'INTRA_1H' ||
    raw === '1M' ||
    raw === '1Q' ||
    raw === '1Y'
  ) {
    return raw;
  }
  return '1M';
}

export function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

export function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

export function classifyRrgQuadrant(rsRatio: number, rsMomentum: number): RrgQuadrant {
  if (rsRatio >= 100 && rsMomentum >= 100) return 'LEADING';
  if (rsRatio >= 100 && rsMomentum < 100) return 'WEAKENING';
  if (rsRatio < 100 && rsMomentum < 100) return 'LAGGING';
  return 'IMPROVING';
}

export function getIstPartsFromDate(date = new Date()): {
  dateIso: string;
  timeHm: string;
  stampHm: string;
  weekday: string;
  hour: number;
  minute: number;
} {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(date);

  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  const year = get('year');
  const month = get('month');
  const day = get('day');
  const weekday = get('weekday');
  const rawHour = Number(get('hour')) || 0;
  const hour = rawHour === 24 ? 0 : rawHour;
  const minute = Number(get('minute')) || 0;
  const dateIso = `${year}-${month}-${day}`;
  const timeHm = `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
  return {
    dateIso,
    timeHm,
    stampHm: `${dateIso} ${timeHm}`,
    weekday,
    hour,
    minute,
  };
}

export function unixSecToIstDateIso(unixSec: number): string {
  return getIstPartsFromDate(new Date(unixSec * 1000)).dateIso;
}

export function unixSecToIstStamp(unixSec: number): string {
  return getIstPartsFromDate(new Date(unixSec * 1000)).stampHm;
}

/**
 * Parses either YYYY-MM-DD or YYYY-MM-DD HH:mm (IST) into UTC-equivalent date components for display formatting.
 */
export function parseRrgFrameStamp(stamp: string): {
  datePart: string;
  timePart: string | null;
  utcDate: Date | null;
} {
  const trimmed = (stamp || '').trim();
  const match = /^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}:\d{2}))?/.exec(trimmed);
  if (!match) {
    return { datePart: trimmed, timePart: null, utcDate: null };
  }
  const datePart = match[1];
  const timePart = match[2] ?? null;
  const d = new Date(`${datePart}T00:00:00Z`);
  return {
    datePart,
    timePart,
    utcDate: Number.isNaN(d.getTime()) ? null : d,
  };
}

export function formatRrgFrameDateLong(stamp: string): string {
  const { timePart, utcDate } = parseRrgFrameStamp(stamp);
  if (!utcDate) return stamp;
  if (timePart) {
    const dayMon = utcDate.toLocaleDateString('en-IN', {
      day: '2-digit',
      month: 'short',
      timeZone: 'UTC',
    });
    return `${dayMon} · ${timePart} IST`;
  }
  return utcDate.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

export function formatRrgFrameDateTick(stamp: string, mode: string): string {
  const { timePart, utcDate } = parseRrgFrameStamp(stamp);
  if (!utcDate) return stamp;
  if (timePart) {
    if (mode === 'INTRA_5M') {
      return timePart;
    }
    const dayMon = utcDate.toLocaleDateString('en-IN', {
      day: '2-digit',
      month: 'short',
      timeZone: 'UTC',
    });
    return `${dayMon} ${timePart}`;
  }
  if (mode === '1Y') {
    return utcDate.toLocaleDateString('en-IN', {
      month: 'short',
      year: '2-digit',
      timeZone: 'UTC',
    });
  }
  return utcDate.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    timeZone: 'UTC',
  });
}

export function formatRrgTrailPointLabel(stamp: string): string {
  const { timePart, utcDate } = parseRrgFrameStamp(stamp);
  if (!utcDate) return stamp;
  if (timePart) return timePart;
  return utcDate.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    timeZone: 'UTC',
  });
}

export interface IntradayRrgBuildConfig {
  shortLookbackBars: number;
  longLookbackBars: number;
  ratioScale: number;
  momScale: number;
  slopeWeight: number;
  trailPoints: number;
  maxOutputFrames: number;
  preferLatestSessionIfAtLeast: number;
}

export interface AlignedIntradaySeriesInput {
  timestamps: string[]; // 'YYYY-MM-DD HH:mm' IST sorted ascending
  benchCloses: number[];
  alignedSymbolCloses: Map<string, number[]>;
  liveBuckets: HierarchyBucketRanking[];
  sectorSymbolsMap: Map<string, string[]>;
  config: IntradayRrgBuildConfig;
  capturedAtIso?: string;
}

/**
 * Pure intraday JdK RS-Ratio / RS-Momentum playback builder.
 * Computes authentic relative-rotation paths for every sector across aligned intraday bars vs ^NSEI.
 */
export function buildIntradayRrgFramesFromAlignedSeries(
  input: AlignedIntradaySeriesInput
): RrgDailySnapshot[] {
  const {
    timestamps,
    benchCloses,
    alignedSymbolCloses,
    liveBuckets,
    sectorSymbolsMap,
    config,
    capturedAtIso = new Date().toISOString(),
  } = input;

  const totalBars = timestamps.length;
  if (totalBars < 6 || benchCloses.length !== totalBars || liveBuckets.length === 0) {
    return [];
  }

  // Determine start index: either focus on latest IST session (for 5m when plenty of bars exist today)
  // or keep trailing `maxOutputFrames` after warmup bars.
  const latestDay = timestamps[totalBars - 1].slice(0, 10);
  let latestDayStartIdx = totalBars - 1;
  while (
    latestDayStartIdx > 0 &&
    timestamps[latestDayStartIdx - 1].slice(0, 10) === latestDay
  ) {
    latestDayStartIdx -= 1;
  }
  const latestSessionCount = totalBars - latestDayStartIdx;

  let startOutputIdx: number;
  if (
    config.preferLatestSessionIfAtLeast > 0 &&
    latestSessionCount >= config.preferLatestSessionIfAtLeast
  ) {
    startOutputIdx = latestDayStartIdx;
  } else {
    startOutputIdx = Math.max(
      Math.min(8, Math.floor(totalBars / 4)),
      totalBars - config.maxOutputFrames
    );
  }
  if (totalBars - startOutputIdx < 4) {
    startOutputIdx = Math.max(0, totalBars - Math.min(totalBars, 24));
  }

  // Track session open index for each bar so session % move is authentic to that IST session
  const sessionStartIdxByBar = new Array<number>(totalBars).fill(0);
  for (let i = 0; i < totalBars; i++) {
    if (i === 0 || timestamps[i].slice(0, 10) !== timestamps[i - 1].slice(0, 10)) {
      sessionStartIdxByBar[i] = i;
    } else {
      sessionStartIdxByBar[i] = sessionStartIdxByBar[i - 1];
    }
  }

  interface BarSectorMetrics {
    rsRatio: number;
    rsMomentum: number;
    sessionReturnPct: number;
    shortReturnPct: number;
    longReturnPct: number;
    relShortPct: number;
    compositeScore: number;
    quadrant: RrgQuadrant;
  }

  const sectorHistory = new Map<string, BarSectorMetrics[]>();

  for (const bucket of liveBuckets) {
    const syms = (sectorSymbolsMap.get(bucket.name) ?? []).filter((s) =>
      alignedSymbolCloses.has(s)
    );
    const series: BarSectorMetrics[] = new Array(totalBars);

    const secIndex = new Array<number>(totalBars).fill(100);
    if (syms.length > 0) {
      const bases = syms.map((s) => alignedSymbolCloses.get(s)![0] || 1);
      for (let i = 0; i < totalBars; i++) {
        let sum = 0;
        for (let k = 0; k < syms.length; k++) {
          const p = alignedSymbolCloses.get(syms[k])![i];
          sum += (p / bases[k]) * 100;
        }
        secIndex[i] = sum / syms.length;
      }
    }

    let emaRsRatio = 100;
    let emaRsMom = 100;
    let prevEmaRsRatio = 100;

    for (let i = 0; i < totalBars; i++) {
      const cNow = secIndex[i];
      const cPrev = secIndex[Math.max(0, i - 1)];
      const cSessBase = secIndex[Math.max(0, sessionStartIdxByBar[i] - 1)];
      const cShort = secIndex[Math.max(0, i - config.shortLookbackBars)];
      const cLong = secIndex[Math.max(0, i - config.longLookbackBars)];

      const bNow = benchCloses[i];
      const bPrev = benchCloses[Math.max(0, i - 1)];
      const bShort = benchCloses[Math.max(0, i - config.shortLookbackBars)];
      const bLong = benchCloses[Math.max(0, i - config.longLookbackBars)];

      const barChgPct = cPrev > 0 ? ((cNow - cPrev) / cPrev) * 100 : 0;
      const bBarChgPct = bPrev > 0 ? ((bNow - bPrev) / bPrev) * 100 : 0;
      const sessChgPct = cSessBase > 0 ? ((cNow - cSessBase) / cSessBase) * 100 : 0;

      const shortChgPct = cShort > 0 ? ((cNow - cShort) / cShort) * 100 : 0;
      const longChgPct = cLong > 0 ? ((cNow - cLong) / cLong) * 100 : 0;

      const bShortChgPct = bShort > 0 ? ((bNow - bShort) / bShort) * 100 : 0;
      const bLongChgPct = bLong > 0 ? ((bNow - bLong) / bLong) * 100 : 0;

      const relShort = shortChgPct - bShortChgPct;
      const relLong = longChgPct - bLongChgPct;
      const relBar = barChgPct - bBarChgPct;
      const blendedRel = 0.55 * relShort + 0.45 * relLong;

      const rawRsRatio = clamp(100 + blendedRel * config.ratioScale, 91.5, 108.5);
      if (i === 0) {
        emaRsRatio = rawRsRatio;
        prevEmaRsRatio = rawRsRatio;
      } else {
        prevEmaRsRatio = emaRsRatio;
        emaRsRatio = 0.28 * rawRsRatio + 0.72 * emaRsRatio;
      }

      const ratioSlope = (emaRsRatio - prevEmaRsRatio) * config.slopeWeight;
      const horizonRatio = clamp(
        config.shortLookbackBars / Math.max(1, config.longLookbackBars),
        0.15,
        0.55
      );
      const rawRsMom = clamp(
        100 + ratioSlope + (relShort - relLong * horizonRatio) * config.momScale + relBar * 0.85,
        91.5,
        108.5
      );
      emaRsMom = i === 0 ? rawRsMom : 0.34 * rawRsMom + 0.66 * emaRsMom;

      const rsRatio = round1(clamp(emaRsRatio, 91.5, 108.5));
      const rsMomentum = round1(clamp(emaRsMom, 91.5, 108.5));
      const rsScore = clamp(50 + blendedRel * 9.0, 0, 100);
      const compositeScore = round1(
        0.4 * rsScore + 0.3 * bucket.breadthScore + 0.3 * bucket.earningsGrowthScore
      );

      series[i] = {
        rsRatio,
        rsMomentum,
        sessionReturnPct: round2(sessChgPct),
        shortReturnPct: round2(shortChgPct),
        longReturnPct: round2(longChgPct),
        relShortPct: round2(relShort),
        compositeScore,
        quadrant: classifyRrgQuadrant(rsRatio, rsMomentum),
      };
    }

    sectorHistory.set(bucket.name, series);
  }

  const frames: RrgDailySnapshot[] = [];
  for (let i = startOutputIdx; i < totalBars; i++) {
    const stamp = timestamps[i];
    const barSectors: RrgSnapshotSectorPoint[] = liveBuckets.map((bucket) => {
      const hist = sectorHistory.get(bucket.name)!;
      const m = hist[i];
      const trail: RrgTrailCoordinate[] = [];
      const trailStart = Math.max(startOutputIdx, i - (config.trailPoints - 1));
      for (let t = trailStart; t <= i; t++) {
        trail.push({
          date: timestamps[t],
          rsRatio: hist[t].rsRatio,
          rsMomentum: hist[t].rsMomentum,
        });
      }

      return {
        id: bucket.id,
        name: bucket.name,
        parentLabel: bucket.parentLabel,
        rank: 0,
        compositeScore: m.compositeScore,
        relativeStrengthScore: round1(clamp(50 + (m.rsRatio - 100) * 6.2, 0, 100)),
        breadthScore: bucket.breadthScore,
        earningsGrowthScore: bucket.earningsGrowthScore,
        change1dPct: m.sessionReturnPct,
        change1mPct: m.shortReturnPct,
        change3mPct: m.longReturnPct,
        relativeReturn1mPct: m.relShortPct,
        breadth50Pct: bucket.breadth50Pct,
        breadth200Pct: bucket.breadth200Pct,
        breadthPct: bucket.breadthPct,
        avgPe: bucket.avgPe,
        avgEpsGrowthPct: bucket.avgEpsGrowthPct,
        rsRatio: m.rsRatio,
        rsMomentum: m.rsMomentum,
        quadrant: m.quadrant,
        stockCount: bucket.stockCount,
        leaderTicker: bucket.leaderTicker,
        trail,
      };
    });

    barSectors.sort((a, b) => b.compositeScore - a.compositeScore || b.rsRatio - a.rsRatio);
    barSectors.forEach((s, idx) => {
      s.rank = idx + 1;
    });

    frames.push({
      date: stamp,
      capturedAtIso,
      source: 'INTRADAY_YAHOO_NSE',
      benchmark: 'NIFTY 500',
      sectorCount: barSectors.length,
      sectors: barSectors,
    });
  }

  return frames;
}
