import express from 'express';
import {
  computeDerivativesPositioningPulse,
  computeMarketBreadthInternals,
  fetchNseIndexOptionChainPulse,
} from '../engines/breadthAndDerivativesEngine.ts';
import type { MarketDataset } from '../../src/types/market.ts';

export interface HealthAndBreadthDeps {
  host: string;
  port: number;
  getIstTimestamp: () => string;
  getFirebaseMetadata: () => { projectId?: string; firestoreDatabaseId?: string } | null;
  getLiveApiMetrics: () => {
    totalStocksLoaded: number;
    deepEnrichedCount: number;
  } & object;
  getCachedDataset: () => MarketDataset | null;
  getOrCreateDataset: () => MarketDataset;
  getWsRecorderHealth?: () => {
    enabled: boolean;
    marketOpenNow: boolean;
    lastTickAgeSec: number | null;
    stallWarning: boolean;
    activeSymbols: number;
    barsFlushed: number;
    optionBarsFlushed: number;
  };
}

export function createRequestLatencyLogger(): express.RequestHandler {
  return (req, res, next) => {
    if (!req.path.startsWith('/api/')) {
      next();
      return;
    }
    const startMs = Date.now();
    res.on('finish', () => {
      const durationMs = Date.now() - startMs;
      if (res.statusCode >= 500 || durationMs >= 1500) {
        console.log(
          JSON.stringify({
            level: res.statusCode >= 500 ? 'error' : 'warn',
            type: 'http_request',
            method: req.method,
            path: req.path,
            status: res.statusCode,
            durationMs,
            ts: new Date().toISOString(),
          })
        );
      }
    });
    next();
  };
}

export function createHealthAndBreadthRouter(deps: HealthAndBreadthDeps): express.Router {
  const router = express.Router();

  router.get('/health', (_req, res) => {
    const fb = deps.getFirebaseMetadata();
    const metrics = deps.getLiveApiMetrics();
    const mem = process.memoryUsage();
    const cached = deps.getCachedDataset();
    const syncedAtMs = cached?.syncedAtIso ? Date.parse(cached.syncedAtIso) : NaN;
    res.status(200).json({
      status: 'ok',
      service: 'vectoredge',
      host: deps.host,
      port: deps.port,
      istTime: deps.getIstTimestamp(),
      firestoreConfigured: Boolean(fb?.projectId && fb?.firestoreDatabaseId),
      datasetLoaded: Boolean(cached && cached.stocks.length > 0),
      datasetAgeMin: Number.isFinite(syncedAtMs)
        ? Math.max(0, Math.round((Date.now() - syncedAtMs) / 60_000))
        : null,
      liveStocksCount: metrics.totalStocksLoaded,
      deepEnrichedCount: metrics.deepEnrichedCount,
      rssMb: Math.round(mem.rss / (1024 * 1024)),
      heapUsedMb: Math.round(mem.heapUsed / (1024 * 1024)),
      uptimeSec: Math.round(process.uptime()),
      wsRecorder: deps.getWsRecorderHealth?.() ?? null,
    });
  });

  router.get('/live-status', (_req, res) => {
    res.status(200).json({
      ok: true,
      ...deps.getLiveApiMetrics(),
    });
  });

  router.get('/market-breadth', async (_req, res) => {
    const dataset = deps.getOrCreateDataset();
    const breadth = computeMarketBreadthInternals(dataset.stocks);
    const derivatives = computeDerivativesPositioningPulse(dataset.fiiDiiFlows);
    const [niftyOc, bankNiftyOc] = await Promise.all([
      fetchNseIndexOptionChainPulse('NIFTY'),
      fetchNseIndexOptionChainPulse('BANKNIFTY'),
    ]);
    res.status(200).json({
      asOfDate: dataset.asOfDate,
      breadth,
      derivatives,
      optionChain: { nifty: niftyOc, bankNifty: bankNiftyOc },
    });
  });

  return router;
}
