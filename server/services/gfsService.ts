import type { ChartOhlcvBar } from '../../src/types/market.ts';
import {
  evaluateGfsOnDailyBars,
  normalizeGfsParams,
  type GfsEvaluationResult,
  type GfsParams,
  type GfsSetupStage,
  type GfsStatsSummary,
} from '../engines/gfsEngine.ts';
import type { BrokerHeaderMeta } from './altronService.ts';
import { getChartOhlcvDataset } from './chartDataService.ts';

const DAILY_5Y_CACHE_TTL_MS = 5 * 60 * 1000;
const daily5yCache = new Map<
  string,
  { expiresAt: number; bars: ChartOhlcvBar[]; dataSource: string }
>();

function cacheKey(symbol: string, brokerMeta?: BrokerHeaderMeta): string {
  const bKey =
    brokerMeta?.brokerId && (brokerMeta.accessToken || brokerMeta.apiKey)
      ? brokerMeta.brokerId
      : 'YAHOO';
  return `${symbol.trim().toUpperCase()}|${bKey}`;
}

async function getDaily5yBars(
  symbol: string,
  brokerMeta?: BrokerHeaderMeta
): Promise<{ bars: ChartOhlcvBar[]; dataSource: string }> {
  const sym = symbol.trim().toUpperCase();
  const key = cacheKey(sym, brokerMeta);
  const hit = daily5yCache.get(key);
  if (hit && hit.expiresAt > Date.now()) {
    return { bars: hit.bars, dataSource: hit.dataSource };
  }

  try {
    const ds = await getChartOhlcvDataset({
      symbol: sym,
      interval: '1d',
      range: '5y',
      includeNifty: false,
      brokerMeta,
    });
    const entry = {
      expiresAt: Date.now() + DAILY_5Y_CACHE_TTL_MS,
      bars: ds.bars ?? [],
      dataSource: ds.dataSource ?? 'YAHOO_DELAYED',
    };
    daily5yCache.set(key, entry);
    if (daily5yCache.size > 600) {
      const oldest = daily5yCache.keys().next().value;
      if (oldest) daily5yCache.delete(oldest);
    }
    return { bars: entry.bars, dataSource: entry.dataSource };
  } catch {
    return { bars: [], dataSource: 'YAHOO_DELAYED' };
  }
}

export async function getGfsAnalysisForSymbol(params: {
  symbol: string;
  gfsParams?: Partial<GfsParams> | Record<string, unknown> | null;
  displayFromTs?: number;
  brokerMeta?: BrokerHeaderMeta;
}): Promise<GfsEvaluationResult & { dataSource: string; asOfIso: string }> {
  const sym = params.symbol.trim().toUpperCase();
  const { bars, dataSource } = await getDaily5yBars(sym, params.brokerMeta);
  const evalRes = evaluateGfsOnDailyBars(bars, params.gfsParams, {
    symbol: sym,
    displayFromTs: params.displayFromTs,
  });
  return {
    ...evalRes,
    dataSource,
    asOfIso: new Date().toISOString(),
  };
}

export interface GfsWatchlistScanItem {
  symbol: string;
  setupStage: GfsSetupStage;
  side: 'LONG' | 'SHORT' | 'NEUTRAL';
  trendBias: 'LONG' | 'SHORT' | 'NEUTRAL';
  cmp: number;
  rsiM: number | null;
  rsiW: number | null;
  rsiD: number | null;
  rsiMLive: number | null;
  rsiWLive: number | null;
  rsiMClosed: number | null;
  rsiWClosed: number | null;
  smallBody: boolean;
  bodyPctOfAtr: number | null;
  inZoneL: boolean;
  inZoneS: boolean;
  entryLevel: number | null;
  stopLevel: number | null;
  t1Level: number | null;
  rrRatio: number | null;
  pendingBarsLeft: number | null;
  lastSignalTs: number | null;
  lastEntryTs: number | null;
  reasons: string[];
  stats: GfsStatsSummary;
  asOfIso: string;
}

const STAGE_PRIORITY: Record<GfsSetupStage, number> = {
  ACTIVE_LONG: 100,
  ACTIVE_SHORT: 100,
  SIG_LONG: 95,
  SIG_SHORT: 95,
  PENDING_LONG: 90,
  PENDING_SHORT: 90,
  ZONE_WATCH_LONG: 75,
  ZONE_WATCH_SHORT: 75,
  TREND_LONG: 50,
  TREND_SHORT: 50,
  NEUTRAL: 10,
};

export async function scanWatchlistWithGfs(params: {
  tickers: string[];
  gfsParams?: Partial<GfsParams> | Record<string, unknown> | null;
  brokerMeta?: BrokerHeaderMeta;
}): Promise<{
  items: GfsWatchlistScanItem[];
  scannedCount: number;
  failedCount: number;
  bullTrendCount: number;
  bearTrendCount: number;
  bullActionableCount: number;
  bearActionableCount: number;
  updatedAtIso: string;
}> {
  const uniqueTickers = Array.from(
    new Set(
      params.tickers
        .map((t) => t.trim().toUpperCase())
        .filter((t) => t.length > 0 && t.length <= 24)
    )
  ).slice(0, 220);

  const normalized = normalizeGfsParams(params.gfsParams);
  const items: GfsWatchlistScanItem[] = [];
  let failedCount = 0;
  const CONCURRENCY = 8;
  const asOfIso = new Date().toISOString();

  for (let i = 0; i < uniqueTickers.length; i += CONCURRENCY) {
    const batch = uniqueTickers.slice(i, i + CONCURRENCY);
    const settled = await Promise.allSettled(
      batch.map(async (sym): Promise<GfsWatchlistScanItem | null> => {
        const { bars } = await getDaily5yBars(sym, params.brokerMeta);
        if (bars.length < 50) return null;
        const evalRes = evaluateGfsOnDailyBars(bars, normalized, { symbol: sym });
        const snap = evalRes.snapshot;
        if (!snap) return null;

        return {
          symbol: sym,
          setupStage: snap.setupStage,
          side: snap.side,
          trendBias: snap.trendBias,
          cmp: snap.cmp,
          rsiM: snap.rsiM,
          rsiW: snap.rsiW,
          rsiD: snap.rsiD,
          rsiMLive: snap.rsiMLive,
          rsiWLive: snap.rsiWLive,
          rsiMClosed: snap.rsiMClosed,
          rsiWClosed: snap.rsiWClosed,
          smallBody: snap.smallBody,
          bodyPctOfAtr: snap.bodyPctOfAtr,
          inZoneL: snap.inZoneL,
          inZoneS: snap.inZoneS,
          entryLevel: snap.entryLevel,
          stopLevel: snap.stopLevel,
          t1Level: snap.t1Level,
          rrRatio: snap.rrRatio,
          pendingBarsLeft: snap.pendingBarsLeft,
          lastSignalTs: snap.lastSignalTs,
          lastEntryTs: snap.lastEntryTs,
          reasons: snap.reasons,
          stats: evalRes.stats,
          asOfIso,
        };
      })
    );

    for (const r of settled) {
      if (r.status === 'fulfilled' && r.value) {
        items.push(r.value);
      } else {
        failedCount += 1;
      }
    }
  }

  items.sort((a, b) => {
    const pa = STAGE_PRIORITY[a.setupStage] ?? 0;
    const pb = STAGE_PRIORITY[b.setupStage] ?? 0;
    if (pb !== pa) return pb - pa;
    return (b.stats.all.totalR ?? 0) - (a.stats.all.totalR ?? 0);
  });

  const bullTrendCount = items.filter((it) => it.trendBias === 'LONG').length;
  const bearTrendCount = items.filter((it) => it.trendBias === 'SHORT').length;
  const bullActionableCount = items.filter(
    (it) =>
      it.setupStage === 'ACTIVE_LONG' ||
      it.setupStage === 'PENDING_LONG' ||
      it.setupStage === 'SIG_LONG' ||
      it.setupStage === 'ZONE_WATCH_LONG'
  ).length;
  const bearActionableCount = items.filter(
    (it) =>
      it.setupStage === 'ACTIVE_SHORT' ||
      it.setupStage === 'PENDING_SHORT' ||
      it.setupStage === 'SIG_SHORT' ||
      it.setupStage === 'ZONE_WATCH_SHORT'
  ).length;

  return {
    items,
    scannedCount: items.length,
    failedCount,
    bullTrendCount,
    bearTrendCount,
    bullActionableCount,
    bearActionableCount,
    updatedAtIso: asOfIso,
  };
}
