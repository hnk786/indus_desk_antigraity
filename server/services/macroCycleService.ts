import fs from 'node:fs';
import path from 'node:path';
import type { TapeInstrument } from '../../src/types/market.ts';

export type RateCycleRegime = 'EASING' | 'TIGHTENING' | 'NEUTRAL' | 'UNAVAILABLE';

export interface MacroCycleSnapshot {
  india10yYieldPct: number | null;
  india10yDelta12mBps: number | null;
  india10yAsOf: string | null;
  indiaPolicyRatePct: number | null;
  indiaPolicyDelta12mBps: number | null;
  indiaPolicyAsOf: string | null;
  rateCycle: RateCycleRegime;
  rateCycleSource: 'FRED_PUBLIC' | 'UNAVAILABLE';
  us10yYieldPct: number | null;
  niftyPrice: number | null;
  niftyLongMa: number | null;
  niftyMaWeeksUsed: number;
  niftyDistFromMaPct: number | null;
  generatedAtIso: string;
}

const CACHE_PATH = path.resolve(process.cwd(), 'server', '.cache', 'macro_cycle_snapshot.json');
const CACHE_TTL_MS = 24 * 60 * 60_000;

const FRED_IN_10Y_URL = 'https://fred.stlouisfed.org/graph/fredgraph.csv?id=INDIRLTLT01STM';
const FRED_IN_POLICY_URL = 'https://fred.stlouisfed.org/graph/fredgraph.csv?id=IRSTCB01INM156N';

let memCache: { expiresAtMs: number; snapshot: MacroCycleSnapshot } | null = null;

export interface FredPoint {
  date: string;
  value: number;
}

export function parseFredCsvSeries(csvText: string): FredPoint[] {
  const lines = csvText.split(/\r?\n/);
  const out: FredPoint[] = [];
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    const parts = line.split(',');
    if (parts.length < 2) continue;
    const date = parts[0].trim();
    const rawVal = parts[1].trim();
    if (!rawVal || rawVal === '.') continue;
    const value = Number(rawVal);
    if (/^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(value)) {
      out.push({ date, value });
    }
  }
  return out;
}

export function classifyRateCycle(
  delta12mBps: number | null
): RateCycleRegime {
  if (delta12mBps === null || !Number.isFinite(delta12mBps)) return 'UNAVAILABLE';
  if (delta12mBps <= -35) return 'EASING';
  if (delta12mBps >= 35) return 'TIGHTENING';
  return 'NEUTRAL';
}

export function computeBeerRatio(
  india10yYieldPct: number | null,
  stockEarningsYieldPct: number | null
): number | null {
  if (
    india10yYieldPct === null ||
    stockEarningsYieldPct === null ||
    !Number.isFinite(india10yYieldPct) ||
    !Number.isFinite(stockEarningsYieldPct) ||
    stockEarningsYieldPct <= 0
  ) {
    return null;
  }
  return Number((india10yYieldPct / stockEarningsYieldPct).toFixed(2));
}

function summarizeFredSeries(points: FredPoint[]): {
  latest: number | null;
  delta12mBps: number | null;
  asOf: string | null;
} {
  if (points.length === 0) return { latest: null, delta12mBps: null, asOf: null };
  const last = points[points.length - 1];
  const prevIdx = Math.max(0, points.length - 13); // ~12 months prior on monthly series
  const prev = points.length >= 7 ? points[prevIdx] : null;
  const delta12mBps = prev ? Math.round((last.value - prev.value) * 100) : null;
  return {
    latest: Number(last.value.toFixed(2)),
    delta12mBps,
    asOf: last.date,
  };
}

async function fetchFredSeries(url: string): Promise<FredPoint[]> {
  try {
    const resp = await fetch(url, { signal: AbortSignal.timeout(7000) });
    if (!resp.ok) return [];
    const text = await resp.text();
    return parseFredCsvSeries(text);
  } catch {
    return [];
  }
}

async function fetchNifty200wMa(): Promise<{
  price: number | null;
  ma: number | null;
  weeksUsed: number;
  distPct: number | null;
}> {
  try {
    const url = 'https://query1.finance.yahoo.com/v8/finance/chart/%5ENSEI?range=10y&interval=1wk';
    const resp = await fetch(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(7000),
    });
    if (!resp.ok) return { price: null, ma: null, weeksUsed: 0, distPct: null };
    const json = (await resp.json()) as {
      chart?: {
        result?: Array<{
          indicators?: { quote?: Array<{ close?: Array<number | null> }> };
        }>;
      };
    };
    const rawCloses = json?.chart?.result?.[0]?.indicators?.quote?.[0]?.close ?? [];
    const closes = rawCloses.filter((v): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0);
    if (closes.length < 40) return { price: null, ma: null, weeksUsed: 0, distPct: null };
    const weeksUsed = closes.length >= 200 ? 200 : closes.length >= 100 ? 100 : 40;
    const window = closes.slice(-weeksUsed);
    const ma = window.reduce((s, v) => s + v, 0) / window.length;
    const price = closes[closes.length - 1];
    const distPct = ma > 0 ? ((price - ma) / ma) * 100 : null;
    return {
      price: Number(price.toFixed(2)),
      ma: Number(ma.toFixed(2)),
      weeksUsed,
      distPct: distPct !== null ? Number(distPct.toFixed(2)) : null,
    };
  } catch {
    return { price: null, ma: null, weeksUsed: 0, distPct: null };
  }
}

export async function getMacroCycleSnapshot(params?: {
  tape?: TapeInstrument[];
  forceRefresh?: boolean;
}): Promise<MacroCycleSnapshot> {
  const nowMs = Date.now();
  const us10yFromTape = params?.tape?.find((t) => t.symbol === '^TNX' || t.id === 'us10y')?.lastValue ?? null;

  if (!params?.forceRefresh && memCache && nowMs < memCache.expiresAtMs) {
    return {
      ...memCache.snapshot,
      us10yYieldPct: us10yFromTape !== null && us10yFromTape > 0 ? us10yFromTape : memCache.snapshot.us10yYieldPct,
    };
  }

  if (!params?.forceRefresh && fs.existsSync(CACHE_PATH)) {
    try {
      const disk = JSON.parse(fs.readFileSync(CACHE_PATH, 'utf-8')) as {
        expiresAtMs: number;
        snapshot: MacroCycleSnapshot;
      };
      if (disk?.snapshot && nowMs < disk.expiresAtMs) {
        memCache = disk;
        return {
          ...disk.snapshot,
          us10yYieldPct: us10yFromTape !== null && us10yFromTape > 0 ? us10yFromTape : disk.snapshot.us10yYieldPct,
        };
      }
    } catch {
      // ignore corrupt cache
    }
  }

  const [in10yPts, inPolicyPts, niftyMa] = await Promise.all([
    fetchFredSeries(FRED_IN_10Y_URL),
    fetchFredSeries(FRED_IN_POLICY_URL),
    fetchNifty200wMa(),
  ]);

  const in10y = summarizeFredSeries(in10yPts);
  const inPolicy = summarizeFredSeries(inPolicyPts);

  const cycleSource = in10y.delta12mBps ?? inPolicy.delta12mBps;
  const hasFred = in10y.latest !== null || inPolicy.latest !== null;

  const snapshot: MacroCycleSnapshot = {
    india10yYieldPct: in10y.latest,
    india10yDelta12mBps: in10y.delta12mBps,
    india10yAsOf: in10y.asOf,
    indiaPolicyRatePct: inPolicy.latest,
    indiaPolicyDelta12mBps: inPolicy.delta12mBps,
    indiaPolicyAsOf: inPolicy.asOf,
    rateCycle: classifyRateCycle(cycleSource),
    rateCycleSource: hasFred ? 'FRED_PUBLIC' : 'UNAVAILABLE',
    us10yYieldPct: us10yFromTape !== null && us10yFromTape > 0 ? Number(us10yFromTape.toFixed(2)) : null,
    niftyPrice: niftyMa.price,
    niftyLongMa: niftyMa.ma,
    niftyMaWeeksUsed: niftyMa.weeksUsed,
    niftyDistFromMaPct: niftyMa.distPct,
    generatedAtIso: new Date().toISOString(),
  };

  memCache = { expiresAtMs: nowMs + CACHE_TTL_MS, snapshot };
  if (!process.env.NODE_TEST_CONTEXT) {
    try {
      fs.mkdirSync(path.dirname(CACHE_PATH), { recursive: true });
      fs.writeFileSync(CACHE_PATH, JSON.stringify(memCache), 'utf-8');
    } catch {
      // non-fatal
    }
  }

  return snapshot;
}
