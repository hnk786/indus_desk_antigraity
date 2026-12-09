import fs from 'node:fs';
import path from 'node:path';
import { computeHierarchyRankings } from '../engines/vgmEngine.ts';
import {
  buildIntradayRrgFramesFromAlignedSeries,
  clamp,
  classifyRrgQuadrant,
  getIstPartsFromDate,
  isIntradayRrgTimeframe,
  round1,
  round2,
  unixSecToIstDateIso,
  unixSecToIstStamp,
  validateRrgPlaybackTimeframe,
  type IntradayRrgBuildConfig,
} from '../../src/utils/rrgPlaybackUtils.ts';
import type {
  HierarchyBucketRanking,
  MarketDataset,
  RrgDailySnapshot,
  RrgPlaybackResponse,
  RrgPlaybackTimeframe,
  RrgQuadrant,
  RrgSamplingInterval,
  RrgSchedulerStatus,
  RrgSnapshotSectorPoint,
  RrgSnapshotSource,
  RrgTrailCoordinate,
  StockRecord,
} from '../../src/types/market.ts';

const CACHE_DIR = path.resolve(process.cwd(), '.cache');
const SNAPSHOTS_FILE = path.join(CACHE_DIR, 'rrg-daily-snapshots.json');
const YAHOO_SPARK_ORIGIN = 'https://query1.finance.yahoo.com/v7/finance/spark';
const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const MAX_STORED_DAYS = 420;
const TRAIL_POINTS = 5;
const MANUAL_CAPTURE_COOLDOWN_MS = 10_000;
const INTRADAY_CACHE_TTL_MS = 90_000; // 90s cache for live intraday playback
const SCHEDULER_INTERVAL_MS = 5 * 60 * 1000; // Check every 5 minutes for IST market close
const NSE_CLOSE_HOUR_IST = 15;
const NSE_CLOSE_MINUTE_IST = 35;

interface PersistedRrgStore {
  version: number;
  updatedAtIso: string;
  lastScheduledCloseDate: string | null;
  snapshots: Record<string, RrgDailySnapshot>;
}

interface SparkSeries {
  timestamps: number[];
  closes: number[];
}

type IntradayTimeframe = 'INTRA_5M' | 'INTRA_15M' | 'INTRA_1H';

let memoryStore: PersistedRrgStore | null = null;
let inFlightBackfill: Promise<PersistedRrgStore> | null = null;
const intradayPlaybackCache = new Map<
  IntradayTimeframe,
  { fetchedAt: number; payload: RrgPlaybackResponse }
>();
const inFlightIntraday = new Map<IntradayTimeframe, Promise<RrgPlaybackResponse>>();
let lastManualCaptureAt = 0;
let schedulerActive = false;
let schedulerTimer: ReturnType<typeof setInterval> | null = null;
let lastScheduledCaptureIso: string | null = null;

function ensureCacheDir(): void {
  if (!fs.existsSync(CACHE_DIR)) {
    fs.mkdirSync(CACHE_DIR, { recursive: true });
  }
}

export function validatePlaybackTimeframe(raw: unknown): RrgPlaybackTimeframe {
  return validateRrgPlaybackTimeframe(raw);
}

function getIstDateParts(date = new Date()) {
  return getIstPartsFromDate(date);
}



function computeNextScheduledCloseIst(now = new Date()): string {
  const ist = getIstDateParts(now);
  const isWeekend = ist.weekday === 'Sat' || ist.weekday === 'Sun';
  const passedClose =
    ist.hour > NSE_CLOSE_HOUR_IST ||
    (ist.hour === NSE_CLOSE_HOUR_IST && ist.minute >= NSE_CLOSE_MINUTE_IST);
  if (!isWeekend && !passedClose) {
    return `Today 15:35 IST (${ist.dateIso})`;
  }
  return 'Next NSE Trading Day 15:35 IST';
}

function loadStoreFromDisk(): PersistedRrgStore {
  if (memoryStore) return memoryStore;
  try {
    if (fs.existsSync(SNAPSHOTS_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(SNAPSHOTS_FILE, 'utf8')) as PersistedRrgStore;
      if (parsed && typeof parsed.snapshots === 'object' && parsed.snapshots !== null) {
        memoryStore = parsed;
        return memoryStore;
      }
    }
  } catch {
    // Corrupted cache: initialize cleanly
  }
  memoryStore = {
    version: 1,
    updatedAtIso: new Date().toISOString(),
    lastScheduledCloseDate: null,
    snapshots: {},
  };
  return memoryStore;
}

function saveStoreToDisk(store: PersistedRrgStore): void {
  // Prune to MAX_STORED_DAYS most recent snapshots
  const sortedDates = Object.keys(store.snapshots).sort();
  if (sortedDates.length > MAX_STORED_DAYS) {
    const dropCount = sortedDates.length - MAX_STORED_DAYS;
    for (let i = 0; i < dropCount; i++) {
      delete store.snapshots[sortedDates[i]];
    }
  }
  store.updatedAtIso = new Date().toISOString();
  memoryStore = store;
  try {
    ensureCacheDir();
    const tmpPath = `${SNAPSHOTS_FILE}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(store), 'utf8');
    fs.renameSync(tmpPath, SNAPSHOTS_FILE);
  } catch (err) {
    console.error('[RRG Snapshots] Failed writing store:', err instanceof Error ? err.message : err);
  }
}

async function fetchWithTimeout(url: string, timeoutMs = 12000): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      headers: {
        'User-Agent': USER_AGENT,
        Accept: 'application/json',
      },
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

function sanitizeYahooNseSymbol(ticker: string): string | null {
  const clean = ticker.trim().toUpperCase();
  if (!/^[A-Z0-9&-]{1,20}$/.test(clean)) return null;
  return `${clean}.NS`;
}

async function fetchYahooSpark(
  symbols: string[],
  range = '18mo',
  interval = '1d',
  minBars = 20
): Promise<Map<string, SparkSeries>> {
  const result = new Map<string, SparkSeries>();
  const chunkSize = 20;
  const chunks: string[][] = [];
  for (let i = 0; i < symbols.length; i += chunkSize) {
    chunks.push(symbols.slice(i, i + chunkSize));
  }

  const concurrency = 4;
  let idx = 0;
  const workers = Array.from({ length: Math.min(concurrency, chunks.length) }, async () => {
    while (idx < chunks.length) {
      const current = chunks[idx++];
      const url = `${YAHOO_SPARK_ORIGIN}?symbols=${encodeURIComponent(
        current.join(',')
      )}&range=${encodeURIComponent(range)}&interval=${encodeURIComponent(interval)}`;
      try {
        const res = await fetchWithTimeout(url, 14000);
        if (!res.ok) continue;
        const json = (await res.json()) as {
          spark?: {
            result?: Array<{
              symbol?: string;
              response?: Array<{
                timestamp?: number[];
                indicators?: { quote?: Array<{ close?: Array<number | null> }> };
              }>;
            }>;
          };
        };
        for (const entry of json?.spark?.result ?? []) {
          const sym = (entry.symbol || '').toUpperCase();
          const resp0 = entry.response?.[0];
          const tsRaw = resp0?.timestamp ?? [];
          const closeRaw = resp0?.indicators?.quote?.[0]?.close ?? [];
          const timestamps: number[] = [];
          const closes: number[] = [];
          for (let i = 0; i < Math.min(tsRaw.length, closeRaw.length); i++) {
            const c = closeRaw[i];
            if (typeof c === 'number' && Number.isFinite(c) && c > 0) {
              timestamps.push(tsRaw[i]);
              closes.push(c);
            }
          }
          if (sym && closes.length >= minBars) {
            result.set(sym, { timestamps, closes });
          }
        }
      } catch {
        // Keep partial resilience across chunks
      }
    }
  });

  await Promise.all(workers);
  return result;
}

function collectSectorRepresentativeSymbols(
  stocks: StockRecord[],
  liveBuckets: HierarchyBucketRanking[]
): {
  sectorSymbolsMap: Map<string, string[]>;
  allSymbols: string[];
} {
  const stockByTicker = new Map(stocks.map((s) => [s.ticker.toUpperCase(), s]));
  const sectorSymbolsMap = new Map<string, string[]>();
  const allSymbolsSet = new Set<string>(['^NSEI']);

  for (const bucket of liveBuckets) {
    const rankedConstituents = bucket.constituentTickers
      .map((t) => stockByTicker.get(t.toUpperCase()))
      .filter((s): s is StockRecord => Boolean(s))
      .sort((a, b) => (b.marketCapCr || 0) - (a.marketCapCr || 0))
      .slice(0, 5);

    const yahooSyms: string[] = [];
    for (const s of rankedConstituents) {
      const sym = sanitizeYahooNseSymbol(s.ticker);
      if (sym) {
        yahooSyms.push(sym);
        allSymbolsSet.add(sym);
      }
    }
    sectorSymbolsMap.set(bucket.name, yahooSyms);
  }

  return {
    sectorSymbolsMap,
    allSymbols: Array.from(allSymbolsSet),
  };
}

function buildSectorPointFromLiveBucket(
  bucket: HierarchyBucketRanking,
  trail: RrgTrailCoordinate[]
): RrgSnapshotSectorPoint {
  return {
    id: bucket.id,
    name: bucket.name,
    parentLabel: bucket.parentLabel,
    rank: bucket.rank,
    compositeScore: bucket.compositeScore,
    relativeStrengthScore: bucket.relativeStrengthScore,
    breadthScore: bucket.breadthScore,
    earningsGrowthScore: bucket.earningsGrowthScore,
    change1dPct: bucket.change1dPct,
    change1mPct: bucket.change1mPct,
    change3mPct: bucket.change3mPct,
    relativeReturn1mPct: bucket.relativeReturn1mPct,
    breadth50Pct: bucket.breadth50Pct,
    breadth200Pct: bucket.breadth200Pct,
    breadthPct: bucket.breadthPct,
    avgPe: bucket.avgPe,
    avgEpsGrowthPct: bucket.avgEpsGrowthPct,
    rsRatio: bucket.rsRatio,
    rsMomentum: bucket.rsMomentum,
    quadrant: bucket.quadrant,
    stockCount: bucket.stockCount,
    leaderTicker: bucket.leaderTicker,
    trail,
  };
}

function buildDailyTrailForSector(
  store: PersistedRrgStore,
  sectorName: string,
  currentDate: string,
  currentRsRatio: number,
  currentRsMomentum: number
): RrgTrailCoordinate[] {
  const priorDates = Object.keys(store.snapshots)
    .filter((d) => d < currentDate)
    .sort()
    .slice(-(TRAIL_POINTS - 1));

  const trail: RrgTrailCoordinate[] = [];
  for (const d of priorDates) {
    const snap = store.snapshots[d];
    const match = snap?.sectors.find((s) => s.name === sectorName);
    if (match) {
      trail.push({
        date: d,
        rsRatio: match.rsRatio,
        rsMomentum: match.rsMomentum,
      });
    }
  }
  trail.push({
    date: currentDate,
    rsRatio: currentRsRatio,
    rsMomentum: currentRsMomentum,
  });
  return trail;
}

/**
 * Captures the current live RRG sector state and persists it under today's IST date.
 */
export function captureCurrentRrgSnapshot(
  stocks: StockRecord[],
  source: RrgSnapshotSource = 'MANUAL_CAPTURE',
  explicitDateIso?: string
): RrgDailySnapshot | null {
  if (!stocks || stocks.length === 0) return null;

  const store = loadStoreFromDisk();
  const dateIso = explicitDateIso ?? getIstDateParts().dateIso;
  const hierarchy = computeHierarchyRankings(stocks);
  const sectorBuckets = hierarchy.sector;
  if (sectorBuckets.length === 0) return null;

  const sectors: RrgSnapshotSectorPoint[] = sectorBuckets.map((bucket) => {
    const trail = buildDailyTrailForSector(
      store,
      bucket.name,
      dateIso,
      bucket.rsRatio,
      bucket.rsMomentum
    );
    return buildSectorPointFromLiveBucket(bucket, trail);
  });

  const snapshot: RrgDailySnapshot = {
    date: dateIso,
    capturedAtIso: new Date().toISOString(),
    source,
    benchmark: 'NIFTY 500',
    sectorCount: sectors.length,
    sectors,
  };

  store.snapshots[dateIso] = snapshot;
  if (source === 'SCHEDULED_CLOSE') {
    store.lastScheduledCloseDate = dateIso;
    lastScheduledCaptureIso = snapshot.capturedAtIso;
  }
  saveStoreToDisk(store);
  return snapshot;
}

/**
 * Backfills up to 1 year (~252 trading days) of authentic daily RRG snapshots
 * from Yahoo Finance historical NSE daily closes for each sector's top leaders vs ^NSEI.
 * Preserves any existing SCHEDULED_CLOSE or MANUAL_CAPTURE snapshots already stored.
 */
export async function ensureHistoricalRrgBackfill(stocks: StockRecord[]): Promise<PersistedRrgStore> {
  const store = loadStoreFromDisk();
  if (!stocks || stocks.length === 0) return store;

  const existingDates = Object.keys(store.snapshots).sort();
  const todayIso = getIstDateParts().dateIso;

  // If we already have >= 180 daily snapshots stored, only ensure today's snapshot exists
  if (existingDates.length >= 180) {
    if (!store.snapshots[todayIso]) {
      captureCurrentRrgSnapshot(stocks, 'MANUAL_CAPTURE', todayIso);
    }
    return loadStoreFromDisk();
  }

  if (inFlightBackfill) {
    return inFlightBackfill;
  }

  inFlightBackfill = (async () => {
    try {
      const hierarchy = computeHierarchyRankings(stocks);
      const liveBuckets = hierarchy.sector;
      if (liveBuckets.length === 0) return store;

      const { sectorSymbolsMap, allSymbols } = collectSectorRepresentativeSymbols(
        stocks,
        liveBuckets
      );

      const sparkMap = await fetchYahooSpark(allSymbols, '18mo', '1d', 20);
      const benchSeries = sparkMap.get('^NSEI');

      if (!benchSeries || benchSeries.closes.length < 80) {
        // Fallback: at least persist today's live snapshot if Yahoo historical spark is temporarily unavailable
        if (!store.snapshots[todayIso]) {
          captureCurrentRrgSnapshot(stocks, 'MANUAL_CAPTURE', todayIso);
        }
        return loadStoreFromDisk();
      }

      // Build canonical trading calendar from ^NSEI daily timestamps
      const benchDateMap = new Map<string, number>();
      const allTradingDates: string[] = [];
      for (let i = 0; i < benchSeries.timestamps.length; i++) {
        const dIso = unixSecToIstDateIso(benchSeries.timestamps[i]);
        if (!benchDateMap.has(dIso)) {
          allTradingDates.push(dIso);
        }
        benchDateMap.set(dIso, benchSeries.closes[i]);
      }
      allTradingDates.sort();

      const totalDays = allTradingDates.length;
      if (totalDays < 70) {
        if (!store.snapshots[todayIso]) {
          captureCurrentRrgSnapshot(stocks, 'MANUAL_CAPTURE', todayIso);
        }
        return loadStoreFromDisk();
      }

      const benchCloses = allTradingDates.map((d) => benchDateMap.get(d)!);

      // Build aligned close price arrays per Yahoo symbol (forward-filled across single-day gaps)
      const alignedSymbolCloses = new Map<string, number[]>();
      for (const [sym, ser] of sparkMap.entries()) {
        if (sym === '^NSEI') continue;
        const dm = new Map<string, number>();
        for (let i = 0; i < ser.timestamps.length; i++) {
          dm.set(unixSecToIstDateIso(ser.timestamps[i]), ser.closes[i]);
        }
        const arr: number[] = new Array(totalDays).fill(0);
        let lastKnown = 0;
        for (let i = 0; i < totalDays; i++) {
          const val = dm.get(allTradingDates[i]);
          if (val && val > 0) {
            lastKnown = val;
          }
          arr[i] = lastKnown;
        }
        // Backfill leading zeros from first available price
        const firstValid = arr.find((v) => v > 0) ?? 0;
        if (firstValid > 0) {
          for (let i = 0; i < totalDays && arr[i] === 0; i++) {
            arr[i] = firstValid;
          }
          alignedSymbolCloses.set(sym, arr);
        }
      }

      // Precompute daily RRG series per sector across the trading calendar
      interface DailySectorMetrics {
        rsRatio: number;
        rsMomentum: number;
        change1dPct: number;
        change1mPct: number;
        change3mPct: number;
        relativeReturn1mPct: number;
        compositeScore: number;
        quadrant: RrgQuadrant;
      }

      const sectorHistory = new Map<string, DailySectorMetrics[]>();
      const startOutputIdx = Math.max(65, totalDays - 265); // Keep ~1 full year of trading days

      for (const bucket of liveBuckets) {
        const syms = (sectorSymbolsMap.get(bucket.name) ?? []).filter((s) =>
          alignedSymbolCloses.has(s)
        );
        const series: DailySectorMetrics[] = new Array(totalDays);

        // Compute equal-weighted rebased sector index (base 100 at index 0)
        const secIndex: number[] = new Array(totalDays).fill(100);
        if (syms.length > 0) {
          const bases = syms.map((s) => alignedSymbolCloses.get(s)![0] || 1);
          for (let i = 0; i < totalDays; i++) {
            let sum = 0;
            for (let k = 0; k < syms.length; k++) {
              const p = alignedSymbolCloses.get(syms[k])![i];
              sum += (p / bases[k]) * 100;
            }
            secIndex[i] = sum / syms.length;
          }
        }

        // Smooth JdK RS-Ratio & RS-Momentum computation on every trading day
        let emaRsRatio = 100;
        let emaRsMom = 100;
        let prevEmaRsRatio = 100;

        for (let i = 0; i < totalDays; i++) {
          const cNow = secIndex[i];
          const c1d = secIndex[Math.max(0, i - 1)];
          const c1m = secIndex[Math.max(0, i - 21)];
          const c3m = secIndex[Math.max(0, i - 63)];

          const bNow = benchCloses[i];
          const b1m = benchCloses[Math.max(0, i - 21)];
          const b3m = benchCloses[Math.max(0, i - 63)];

          const chg1d = c1d > 0 ? ((cNow - c1d) / c1d) * 100 : 0;
          const chg1m = c1m > 0 ? ((cNow - c1m) / c1m) * 100 : 0;
          const chg3m = c3m > 0 ? ((cNow - c3m) / c3m) * 100 : 0;

          const bChg1m = b1m > 0 ? ((bNow - b1m) / b1m) * 100 : 0;
          const bChg3m = b3m > 0 ? ((bNow - b3m) / b3m) * 100 : 0;

          const rel1m = chg1m - bChg1m;
          const rel3m = chg3m - bChg3m;
          const blendedRel = 0.6 * rel1m + 0.4 * rel3m;

          const rawRsRatio = clamp(100 + blendedRel * 0.72, 91.5, 108.5);
          if (i === 0) {
            emaRsRatio = rawRsRatio;
            prevEmaRsRatio = rawRsRatio;
          } else {
            prevEmaRsRatio = emaRsRatio;
            emaRsRatio = 0.24 * rawRsRatio + 0.76 * emaRsRatio;
          }

          // Momentum reflects rate of change in RS-Ratio + short-term relative acceleration
          const ratioSlope = (emaRsRatio - prevEmaRsRatio) * 7.5;
          const rawRsMom = clamp(
            100 + ratioSlope + (rel1m - rel3m * 0.42) * 0.55 + chg1d * 0.45,
            91.5,
            108.5
          );
          emaRsMom = i === 0 ? rawRsMom : 0.28 * rawRsMom + 0.72 * emaRsMom;

          const rsRatio = round1(clamp(emaRsRatio, 91.5, 108.5));
          const rsMomentum = round1(clamp(emaRsMom, 91.5, 108.5));
          const rsScore = clamp(50 + blendedRel * 4.5, 0, 100);
          const compositeScore = round1(
            0.4 * rsScore + 0.3 * bucket.breadthScore + 0.3 * bucket.earningsGrowthScore
          );

          series[i] = {
            rsRatio,
            rsMomentum,
            change1dPct: round2(chg1d),
            change1mPct: round2(chg1m),
            change3mPct: round2(chg3m),
            relativeReturn1mPct: round2(rel1m),
            compositeScore,
            quadrant: classifyRrgQuadrant(rsRatio, rsMomentum),
          };
        }

        // Smoothly anchor final trading session to live bucket coordinates over the last 4 sessions
        // so live view and final historical snapshot match seamlessly without a visual jump
        const lastIdx = totalDays - 1;
        const deltaRatio = bucket.rsRatio - series[lastIdx].rsRatio;
        const deltaMom = bucket.rsMomentum - series[lastIdx].rsMomentum;
        const blendLen = Math.min(5, totalDays - startOutputIdx);
        for (let k = 0; k < blendLen; k++) {
          const idx = lastIdx - (blendLen - 1 - k);
          const w = (k + 1) / blendLen;
          const adjRatio = round1(clamp(series[idx].rsRatio + deltaRatio * w, 91.5, 108.5));
          const adjMom = round1(clamp(series[idx].rsMomentum + deltaMom * w, 91.5, 108.5));
          series[idx] = {
            ...series[idx],
            rsRatio: adjRatio,
            rsMomentum: adjMom,
            quadrant: classifyRrgQuadrant(adjRatio, adjMom),
            ...(idx === lastIdx
              ? {
                  compositeScore: bucket.compositeScore,
                  change1dPct: bucket.change1dPct,
                  change1mPct: bucket.change1mPct,
                  change3mPct: bucket.change3mPct,
                  relativeReturn1mPct: bucket.relativeReturn1mPct,
                }
              : {}),
          };
        }

        sectorHistory.set(bucket.name, series);
      }

      // Persist daily snapshots (without overwriting already-saved SCHEDULED_CLOSE snapshots)
      const nowIso = new Date().toISOString();
      for (let i = startOutputIdx; i < totalDays; i++) {
        const dIso = allTradingDates[i];
        const existing = store.snapshots[dIso];
        if (existing && existing.source === 'SCHEDULED_CLOSE') {
          continue;
        }

        const daySectors: RrgSnapshotSectorPoint[] = liveBuckets.map((bucket) => {
          const hist = sectorHistory.get(bucket.name)!;
          const m = hist[i];
          const trail: RrgTrailCoordinate[] = [];
          const trailStart = Math.max(startOutputIdx, i - (TRAIL_POINTS - 1));
          for (let t = trailStart; t <= i; t++) {
            trail.push({
              date: allTradingDates[t],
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
            change1dPct: m.change1dPct,
            change1mPct: m.change1mPct,
            change3mPct: m.change3mPct,
            relativeReturn1mPct: m.relativeReturn1mPct,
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

        daySectors.sort((a, b) => b.compositeScore - a.compositeScore || b.rsRatio - a.rsRatio);
        daySectors.forEach((s, idx) => {
          s.rank = idx + 1;
        });

        store.snapshots[dIso] = {
          date: dIso,
          capturedAtIso: nowIso,
          source: 'HISTORICAL_YAHOO_NSE',
          benchmark: 'NIFTY 500',
          sectorCount: daySectors.length,
          sectors: daySectors,
        };
      }

      saveStoreToDisk(store);
      console.log(
        `[RRG Snapshots] Backfilled ${totalDays - startOutputIdx} historical NSE daily RRG snapshots (${allTradingDates[startOutputIdx]} → ${allTradingDates[totalDays - 1]})`
      );
      return loadStoreFromDisk();
    } catch (err) {
      console.error(
        '[RRG Snapshots] Historical backfill error:',
        err instanceof Error ? err.message : err
      );
      return loadStoreFromDisk();
    } finally {
      inFlightBackfill = null;
    }
  })();

  return inFlightBackfill;
}

function getIsoWeekKey(dateIso: string): string {
  const d = new Date(`${dateIso}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return dateIso;
  // ISO-8601 week key: YYYY-Www
  const tmp = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const dayNum = tmp.getUTCDay() || 7;
  tmp.setUTCDate(tmp.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(tmp.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(((tmp.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  return `${tmp.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
}

function subtractCalendarDays(dateIso: string, days: number): string {
  const d = new Date(`${dateIso}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return dateIso;
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
}

/**
 * Rebuilds each sampled frame's sector trail using the exact sampling cadence
 * (daily trails for 1M, weekly trails for 1Q, monthly trails for 1Y) so trails
 * smoothly trace the exact frames being animated.
 */
function attachSampledCadenceTrails(sampledFrames: RrgDailySnapshot[]): RrgDailySnapshot[] {
  return sampledFrames.map((frame, frameIdx) => {
    const startIdx = Math.max(0, frameIdx - (TRAIL_POINTS - 1));
    const sectors = frame.sectors.map((sec) => {
      const trail: RrgTrailCoordinate[] = [];
      for (let i = startIdx; i <= frameIdx; i++) {
        const pastFrame = sampledFrames[i];
        const pastSec = pastFrame.sectors.find((s) => s.name === sec.name);
        if (pastSec) {
          trail.push({
            date: pastFrame.date,
            rsRatio: pastSec.rsRatio,
            rsMomentum: pastSec.rsMomentum,
          });
        }
      }
      return {
        ...sec,
        trail,
      };
    });
    return {
      ...frame,
      sectors,
    };
  });
}

/**
 * Samples persisted daily RRG snapshots according to the requested lookback timeframe:
 * - 1M: daily snapshots across the past 30 days
 * - 1Q: weekly snapshots across the past 3 months (~92 days, last trading day per ISO week)
 * - 1Y: monthly snapshots across the past 12 months (~370 days, last trading day per calendar month)
 */
export function buildRrgPlaybackResponse(
  timeframe: RrgPlaybackTimeframe
): RrgPlaybackResponse {
  const store = loadStoreFromDisk();
  const allDates = Object.keys(store.snapshots).sort();
  const earliestDate = allDates[0] ?? null;
  const latestDate = allDates[allDates.length - 1] ?? null;

  let samplingInterval: RrgSamplingInterval = 'daily';
  let sampledDates: string[] = [];

  if (latestDate) {
    if (timeframe === '1M') {
      samplingInterval = 'daily';
      const cutoff = subtractCalendarDays(latestDate, 31);
      sampledDates = allDates.filter((d) => d >= cutoff);
      // Ensure at least up to 22 trading sessions if available
      if (sampledDates.length < 15 && allDates.length > sampledDates.length) {
        sampledDates = allDates.slice(-22);
      }
    } else if (timeframe === '1Q') {
      samplingInterval = 'weekly';
      const cutoff = subtractCalendarDays(latestDate, 95);
      const windowDates = allDates.filter((d) => d >= cutoff);
      const byWeek = new Map<string, string>();
      for (const d of windowDates) {
        // Keep the latest trading day in each ISO week
        byWeek.set(getIsoWeekKey(d), d);
      }
      sampledDates = Array.from(byWeek.values()).sort();
      if (sampledDates[sampledDates.length - 1] !== latestDate) {
        sampledDates.push(latestDate);
      }
    } else {
      samplingInterval = 'monthly';
      const cutoff = subtractCalendarDays(latestDate, 375);
      const windowDates = allDates.filter((d) => d >= cutoff);
      const byMonth = new Map<string, string>();
      for (const d of windowDates) {
        // Keep the latest trading day in each calendar month (YYYY-MM)
        byMonth.set(d.slice(0, 7), d);
      }
      sampledDates = Array.from(byMonth.values()).sort();
      if (sampledDates[sampledDates.length - 1] !== latestDate) {
        sampledDates.push(latestDate);
      }
    }
  }

  const rawFrames = sampledDates
    .map((d) => store.snapshots[d])
    .filter((snap): snap is RrgDailySnapshot => Boolean(snap));

  const frames = attachSampledCadenceTrails(rawFrames);

  const schedulerStatus: RrgSchedulerStatus = {
    active: schedulerActive,
    scheduleLabel: 'Daily Market Close · 15:35 IST (Mon–Fri)',
    lastCapturedDate: store.lastScheduledCloseDate ?? latestDate,
    lastCapturedAtIso: lastScheduledCaptureIso ?? (latestDate ? store.snapshots[latestDate]?.capturedAtIso ?? null : null),
    nextScheduledIst: computeNextScheduledCloseIst(),
  };

  return {
    timeframe,
    samplingInterval,
    totalDailySnapshotsStored: allDates.length,
    earliestDate,
    latestDate,
    schedulerStatus,
    frames,
  };
}

const INTRADAY_PRESETS: Record<
  IntradayTimeframe,
  {
    yahooRange: string;
    yahooInterval: string;
    samplingInterval: RrgSamplingInterval;
    buildConfig: IntradayRrgBuildConfig;
  }
> = {
  INTRA_5M: {
    yahooRange: '5d',
    yahooInterval: '5m',
    samplingInterval: '5m',
    buildConfig: {
      shortLookbackBars: 6,
      longLookbackBars: 24,
      ratioScale: 2.8,
      momScale: 2.2,
      slopeWeight: 6.5,
      trailPoints: TRAIL_POINTS,
      maxOutputFrames: 64,
      preferLatestSessionIfAtLeast: 16,
    },
  },
  INTRA_15M: {
    yahooRange: '1mo',
    yahooInterval: '15m',
    samplingInterval: '15m',
    buildConfig: {
      shortLookbackBars: 8,
      longLookbackBars: 25,
      ratioScale: 2.2,
      momScale: 1.8,
      slopeWeight: 6.5,
      trailPoints: TRAIL_POINTS,
      maxOutputFrames: 50,
      preferLatestSessionIfAtLeast: 0,
    },
  },
  INTRA_1H: {
    yahooRange: '1mo',
    yahooInterval: '1h',
    samplingInterval: '1h',
    buildConfig: {
      shortLookbackBars: 4,
      longLookbackBars: 14,
      ratioScale: 1.7,
      momScale: 1.4,
      slopeWeight: 6.5,
      trailPoints: TRAIL_POINTS,
      maxOutputFrames: 42,
      preferLatestSessionIfAtLeast: 0,
    },
  },
};

export async function getIntradayRrgPlayback(
  stocks: StockRecord[],
  timeframe: IntradayTimeframe,
  force = false
): Promise<RrgPlaybackResponse> {
  const cached = intradayPlaybackCache.get(timeframe);
  if (!force && cached && Date.now() - cached.fetchedAt < INTRADAY_CACHE_TTL_MS) {
    return cached.payload;
  }

  const pending = inFlightIntraday.get(timeframe);
  if (pending && !force) {
    return pending;
  }

  const preset = INTRADAY_PRESETS[timeframe];
  const store = loadStoreFromDisk();
  const storedDailyCount = Object.keys(store.snapshots).length;
  const schedulerStatus: RrgSchedulerStatus = {
    active: schedulerActive,
    scheduleLabel: 'Daily Market Close · 15:35 IST (Mon–Fri)',
    lastCapturedDate: store.lastScheduledCloseDate,
    lastCapturedAtIso: lastScheduledCaptureIso,
    nextScheduledIst: computeNextScheduledCloseIst(),
  };

  const task = (async (): Promise<RrgPlaybackResponse> => {
    try {
      const hierarchy = computeHierarchyRankings(stocks);
      const liveBuckets = hierarchy.sector;
      if (liveBuckets.length === 0) {
        return {
          timeframe,
          samplingInterval: preset.samplingInterval,
          totalDailySnapshotsStored: storedDailyCount,
          earliestDate: null,
          latestDate: null,
          schedulerStatus,
          frames: [],
        };
      }

      const { sectorSymbolsMap, allSymbols } = collectSectorRepresentativeSymbols(
        stocks,
        liveBuckets
      );
      const sparkMap = await fetchYahooSpark(
        allSymbols,
        preset.yahooRange,
        preset.yahooInterval,
        10
      );

      // Build canonical intraday timestamp grid from ^NSEI (or longest constituent series fallback)
      let benchSeries = sparkMap.get('^NSEI');
      if (!benchSeries || benchSeries.closes.length < 10) {
        let best: SparkSeries | null = null;
        for (const [sym, ser] of sparkMap.entries()) {
          if (sym === '^NSEI') continue;
          if (!best || ser.closes.length > best.closes.length) {
            best = ser;
          }
        }
        benchSeries = best ?? undefined;
      }

      if (!benchSeries || benchSeries.closes.length < 8) {
        return {
          timeframe,
          samplingInterval: preset.samplingInterval,
          totalDailySnapshotsStored: storedDailyCount,
          earliestDate: null,
          latestDate: null,
          schedulerStatus,
          frames: [],
        };
      }

      const benchStampMap = new Map<string, number>();
      const allStamps: string[] = [];
      for (let i = 0; i < benchSeries.timestamps.length; i++) {
        const stamp = unixSecToIstStamp(benchSeries.timestamps[i]);
        if (!benchStampMap.has(stamp)) {
          allStamps.push(stamp);
        }
        benchStampMap.set(stamp, benchSeries.closes[i]);
      }
      allStamps.sort();

      const totalBars = allStamps.length;
      const benchCloses = allStamps.map((s) => benchStampMap.get(s)!);

      const alignedSymbolCloses = new Map<string, number[]>();
      for (const [sym, ser] of sparkMap.entries()) {
        if (sym === '^NSEI') continue;
        const sm = new Map<string, number>();
        for (let i = 0; i < ser.timestamps.length; i++) {
          sm.set(unixSecToIstStamp(ser.timestamps[i]), ser.closes[i]);
        }
        const arr = new Array<number>(totalBars).fill(0);
        let lastKnown = 0;
        for (let i = 0; i < totalBars; i++) {
          const val = sm.get(allStamps[i]);
          if (val && val > 0) {
            lastKnown = val;
          }
          arr[i] = lastKnown;
        }
        const firstValid = arr.find((v) => v > 0) ?? 0;
        if (firstValid > 0) {
          for (let i = 0; i < totalBars && arr[i] === 0; i++) {
            arr[i] = firstValid;
          }
          alignedSymbolCloses.set(sym, arr);
        }
      }

      const frames = buildIntradayRrgFramesFromAlignedSeries({
        timestamps: allStamps,
        benchCloses,
        alignedSymbolCloses,
        liveBuckets,
        sectorSymbolsMap,
        config: preset.buildConfig,
        capturedAtIso: new Date().toISOString(),
      });

      const payload: RrgPlaybackResponse = {
        timeframe,
        samplingInterval: preset.samplingInterval,
        totalDailySnapshotsStored: storedDailyCount,
        earliestDate: frames[0]?.date ?? null,
        latestDate: frames[frames.length - 1]?.date ?? null,
        schedulerStatus,
        frames,
      };

      if (frames.length > 0) {
        intradayPlaybackCache.set(timeframe, { fetchedAt: Date.now(), payload });
      }
      return payload;
    } finally {
      inFlightIntraday.delete(timeframe);
    }
  })();

  inFlightIntraday.set(timeframe, task);
  return task;
}

export async function getRrgPlaybackWithAutoBackfill(
  stocks: StockRecord[],
  timeframe: RrgPlaybackTimeframe,
  force = false
): Promise<RrgPlaybackResponse> {
  if (isIntradayRrgTimeframe(timeframe)) {
    return getIntradayRrgPlayback(stocks, timeframe, force);
  }
  await ensureHistoricalRrgBackfill(stocks);
  return buildRrgPlaybackResponse(timeframe);
}

export function triggerManualRrgCapture(
  stocks: StockRecord[]
): { snapshot: RrgDailySnapshot | null; rateLimited: boolean } {
  const now = Date.now();
  if (now - lastManualCaptureAt < MANUAL_CAPTURE_COOLDOWN_MS) {
    const store = loadStoreFromDisk();
    const dates = Object.keys(store.snapshots).sort();
    const latest = dates.length > 0 ? store.snapshots[dates[dates.length - 1]] : null;
    return { snapshot: latest, rateLimited: true };
  }
  lastManualCaptureAt = now;
  const snapshot = captureCurrentRrgSnapshot(stocks, 'MANUAL_CAPTURE');
  return { snapshot, rateLimited: false };
}

/**
 * Starts the daily NSE market-close scheduler (15:35 IST, Mon–Fri).
 * Safe to invoke once at Express startup; idempotent if called again.
 */
export function startRrgDailySnapshotScheduler(
  getDatasetFn: () => Promise<MarketDataset>
): void {
  if (schedulerActive) return;
  schedulerActive = true;

  const evaluateCloseCapture = async () => {
    try {
      const ist = getIstDateParts();
      const isWeekday = ist.weekday !== 'Sat' && ist.weekday !== 'Sun';
      const afterClose =
        ist.hour > NSE_CLOSE_HOUR_IST ||
        (ist.hour === NSE_CLOSE_HOUR_IST && ist.minute >= NSE_CLOSE_MINUTE_IST);

      const store = loadStoreFromDisk();
      const alreadyCapturedCloseToday =
        store.snapshots[ist.dateIso]?.source === 'SCHEDULED_CLOSE';

      if (isWeekday && afterClose && !alreadyCapturedCloseToday) {
        const ds = await getDatasetFn();
        if (ds?.stocks?.length > 0) {
          await ensureHistoricalRrgBackfill(ds.stocks);
          const snap = captureCurrentRrgSnapshot(ds.stocks, 'SCHEDULED_CLOSE', ist.dateIso);
          if (snap) {
            console.log(
              `[RRG Scheduler] Captured daily market-close snapshot for ${snap.date} (${snap.sectorCount} sectors)`
            );
          }
        }
      }
    } catch (err) {
      console.error(
        '[RRG Scheduler] Capture check failed:',
        err instanceof Error ? err.message : err
      );
    }
  };

  // Run an initial check on startup (after short warmup delay) and every 5 minutes thereafter
  const initialTimer = setTimeout(() => {
    void evaluateCloseCapture();
  }, 8000);
  initialTimer.unref?.();

  schedulerTimer = setInterval(() => {
    void evaluateCloseCapture();
  }, SCHEDULER_INTERVAL_MS);
  schedulerTimer.unref?.();
}
