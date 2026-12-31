import type { ChartOhlcvBar } from '../../src/types/market.ts';
import { makeNearFuturesSymbol } from '../../src/utils/liveTickBarUpdater.ts';
import {
  buildFuturesContractKey,
  classifyOiBuildup,
  computeFuturesBasisMetrics,
  computeFuturesDeltaPlan,
  getFuturesWarehouseDb,
  isCorruptedSplitBar,
  type FuturesBarRow,
  type FuturesContractRow,
  type FuturesInterval,
  type FuturesWarehouseStats,
} from '../db/futuresWarehouseDb.ts';
import { getWarehouseSeries } from '../db/ohlcvWarehouseDb.ts';
import { listHmLifecycleTrades } from '../db/hilegaLifecycleDb.ts';
import {
  fetchFnoDerivativeSeries,
  listUpstoxFuturesContracts,
  type FnoBrokerMeta,
} from './fnoInstrumentResolver.ts';
import { getIstClockNow, IST_OFFSET_MS } from './nseMarketClock.ts';
import { getEligibleBrokersForJob } from './brokerSessionPool.ts';
import { runParallelBrokerBackfill, type BrokerWorkerStats } from './parallelBackfillRunner.ts';
import type { ConfiguredBrokerCredential } from './brokerTrafficController.ts';

export interface FuturesBackfillStatus {
  running: boolean;
  intervals: FuturesInterval[];
  totalJobs: number;
  processedJobs: number;
  barsWritten: number;
  skippedFresh: number;
  emptyJobs: number;
  rateLimited: boolean;
  currentContract: string | null;
  startedAtIso: string | null;
  finishedAtIso: string | null;
  nextRetryAtIso: string | null;
  stopReason: string | null;
  byBroker: Record<string, BrokerWorkerStats>;
}

const backfillState: FuturesBackfillStatus = {
  running: false,
  intervals: ['15m', '1h', '1d'],
  totalJobs: 0,
  processedJobs: 0,
  barsWritten: 0,
  skippedFresh: 0,
  emptyJobs: 0,
  rateLimited: false,
  currentContract: null,
  startedAtIso: null,
  finishedAtIso: null,
  nextRetryAtIso: null,
  stopReason: null,
  byBroker: {},
};

let stopRequested = false;

function sleepMs(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

function defaultRangeAndLookback(interval: FuturesInterval): { range: string; daysBack: number } {
  if (interval === '15m') return { range: '59d', daysBack: 35 };
  if (interval === '1h') return { range: '59d', daysBack: 45 };
  return { range: '6mo', daysBack: 120 };
}

function toIstDateFromMs(ms: number): string {
  return new Date(ms + IST_OFFSET_MS).toISOString().slice(0, 10);
}

/**
 * Enriches raw broker futures bars with matching local equity spot closes from
 * ohlcv_warehouse.db (computes Basis INR/%, Annualized Carry %, OI Chg %, and Buildup tag).
 * Never fabricates futures prices from spot.
 */
export function enrichFuturesBarsWithBasisAndOi(params: {
  contractKey: string;
  expiryDateIst: string;
  interval: FuturesInterval;
  rawBars: ChartOhlcvBar[];
  spotBars: ChartOhlcvBar[];
  source: string;
  lotSize?: number | null;
  isIndex?: boolean;
  oiFallback15m?: Array<{ tsMs: number; oi: number }>;
}): FuturesBarRow[] {
  const { contractKey, expiryDateIst, interval, rawBars, spotBars, source, lotSize, isIndex, oiFallback15m } = params;
  const spotByTs = new Map<number, number>();
  const spotByDate = new Map<string, number>();
  for (const sb of spotBars) {
    const ms = sb.timestamp > 1e12 ? sb.timestamp : sb.timestamp * 1000;
    if (!Number.isFinite(ms) || ms <= 0 || !Number.isFinite(sb.close) || sb.close <= 0) continue;
    spotByTs.set(ms, sb.close);
    spotByDate.set(toIstDateFromMs(ms), sb.close);
  }

  const sorted = [...rawBars]
    .map((b) => ({
      ...b,
      tsMs: b.timestamp > 1e12 ? b.timestamp : b.timestamp * 1000,
    }))
    .filter((b) => Number.isFinite(b.tsMs) && b.tsMs > 0 && Number.isFinite(b.close) && b.close > 0)
    .sort((a, b) => a.tsMs - b.tsMs);

  const latestValidClose = sorted.length > 0 ? sorted[sorted.length - 1].close : null;
  const fb15 = oiFallback15m && oiFallback15m.length > 0 ? oiFallback15m : null;
  let fbIdx = 0;

  const out: FuturesBarRow[] = [];
  let prevClose: number | null = null;
  let prevOi: number | null = null;

  for (const b of sorted) {
    const tradeDateIst = toIstDateFromMs(b.tsMs);
    const spotClose =
      interval === '1d'
        ? (spotByDate.get(tradeDateIst) ?? spotByTs.get(b.tsMs) ?? null)
        : (spotByTs.get(b.tsMs) ?? null);
    const basis = computeFuturesBasisMetrics({
      futuresClose: b.close,
      spotClose,
      tradeDateIst,
      expiryDateIst,
    });
    if (
      isCorruptedSplitBar({
        close: b.close,
        basisPct: basis.basisPct,
        lotSize,
        isIndex,
        latestValidClose,
      })
    ) {
      continue;
    }

    let oi = typeof b.oi === 'number' && Number.isFinite(b.oi) && b.oi > 0 ? Math.round(b.oi) : null;
    if (oi === null && interval === '1h' && fb15) {
      while (fbIdx < fb15.length && fb15[fbIdx].tsMs < b.tsMs) fbIdx++;
      let scan = fbIdx;
      let lastInHour: number | null = null;
      while (scan < fb15.length && fb15[scan].tsMs < b.tsMs + 3_600_000) {
        if (fb15[scan].oi > 0) lastInHour = Math.round(fb15[scan].oi);
        scan++;
      }
      if (lastInHour !== null) oi = lastInHour;
    }

    const priceChgPct =
      prevClose !== null && prevClose > 0 ? ((b.close - prevClose) / prevClose) * 100 : null;
    const oiChangePct =
      prevOi !== null && prevOi > 0 && oi !== null ? Number((((oi - prevOi) / prevOi) * 100).toFixed(2)) : null;
    const buildupTag = classifyOiBuildup(priceChgPct, oiChangePct);

    out.push({
      contractKey,
      interval,
      tsMs: Math.round(b.tsMs),
      tradeDateIst,
      open: Number(b.open.toFixed(2)),
      high: Number(b.high.toFixed(2)),
      low: Number(b.low.toFixed(2)),
      close: Number(b.close.toFixed(2)),
      volume: Math.max(0, Math.round(b.volume || 0)),
      oi,
      spotClose: spotClose !== null ? Number(spotClose.toFixed(2)) : null,
      basisInr: basis.basisInr,
      basisPct: basis.basisPct,
      annualizedBasisPct: basis.annualizedBasisPct,
      oiChangePct,
      buildupTag,
      source,
    });

    prevClose = b.close;
    if (oi !== null && oi > 0) prevOi = oi;
  }

  return out;
}

export async function syncFuturesContractMaster(customDbPath?: string): Promise<{
  ok: boolean;
  totalSynced: number;
  nearCount: number;
  nextCount: number;
  deactivatedExpired: number;
  indexCount: number;
}> {
  const db = getFuturesWarehouseDb(customDbPath);
  const todayIst = getIstClockNow().dateKey;
  const specs = await listUpstoxFuturesContracts(todayIst);
  const nowIso = new Date().toISOString();

  const rows: FuturesContractRow[] = specs.map((s) => ({
    contractKey: buildFuturesContractKey(s.underlying, s.expiryDateIst),
    underlying: s.underlying,
    expiryDateIst: s.expiryDateIst,
    seriesRank: s.seriesRank,
    tradingSymbol: s.tradingSymbol,
    upstoxInstrumentKey: s.instrumentKey,
    fyersSymbol: s.fyersSymbol,
    lotSize: s.lotSize,
    tickSize: 0.05,
    estMarginPct: s.isIndex ? 12 : 20,
    isIndex: s.isIndex,
    active: true,
    updatedAtIso: nowIso,
  }));

  const deactivatedExpired = db.deactivateExpiredContracts(todayIst);
  const totalSynced = db.upsertContracts(rows);

  return {
    ok: true,
    totalSynced,
    nearCount: rows.filter((r) => r.seriesRank === 'NEAR').length,
    nextCount: rows.filter((r) => r.seriesRank === 'NEXT').length,
    deactivatedExpired,
    indexCount: rows.filter((r) => r.isIndex && r.seriesRank === 'NEAR').length,
  };
}

export function getFuturesBackfillStatus(): FuturesBackfillStatus {
  return { ...backfillState, intervals: [...backfillState.intervals] };
}

export function stopFuturesBackfill(): FuturesBackfillStatus {
  stopRequested = true;
  if (backfillState.running) {
    backfillState.stopReason = 'Stop requested by user.';
  }
  return getFuturesBackfillStatus();
}

export function getFuturesWarehouseStatus(customDbPath?: string): {
  stats: FuturesWarehouseStats;
  backfill: FuturesBackfillStatus;
} {
  return {
    stats: getFuturesWarehouseDb(customDbPath).getStats(),
    backfill: getFuturesBackfillStatus(),
  };
}

function getPrioritySignalTickers(): Set<string> {
  const out = new Set<string>(['NIFTY', 'BANKNIFTY', 'FINNIFTY', 'MIDCPNIFTY']);
  try {
    const recent = listHmLifecycleTrades({ fnoOnly: true, limit: 400 });
    for (const t of recent) {
      if (t.ticker) out.add(t.ticker.toUpperCase());
    }
  } catch {
    // non-fatal
  }
  return out;
}

/**
 * Polite delta-only background backfiller for NEAR-month Futures (15m/1h/1d + OI).
 * Prioritizes Index Futures and active signal tickers first, respects Upstox rate
 * limits, and auto-pauses cleanly on HTTP 429.
 */
export function startFuturesBackfill(params?: {
  intervals?: FuturesInterval[];
  symbols?: string[];
  paceMs?: number;
  brokerMeta?: FnoBrokerMeta;
  customDbPath?: string;
}): { ok: true; started: boolean; status: FuturesBackfillStatus; message: string } {
  if (backfillState.running) {
    return {
      ok: true,
      started: false,
      status: getFuturesBackfillStatus(),
      message: 'Futures backfill is already running.',
    };
  }

  const db = getFuturesWarehouseDb(params?.customDbPath);
  const validIntervals: FuturesInterval[] = ['15m', '1h', '1d'];
  const intervals = (params?.intervals ?? ['15m', '1h', '1d']).filter((iv): iv is FuturesInterval =>
    validIntervals.includes(iv)
  );
  const useIntervals: FuturesInterval[] = intervals.length > 0 ? intervals : ['15m', '1h', '1d'];
  const paceMs = Math.max(1500, params?.paceMs ?? 2500);

  let nearContracts = db.listContracts({ activeOnly: true, seriesRank: 'NEAR' });
  if (Array.isArray(params?.symbols) && params.symbols.length > 0) {
    const allow = new Set(params.symbols.map((s) => s.trim().toUpperCase()));
    nearContracts = nearContracts.filter((c) => allow.has(c.underlying));
  }

  if (nearContracts.length === 0) {
    return {
      ok: true,
      started: false,
      status: getFuturesBackfillStatus(),
      message: 'No active NEAR-month futures contracts found. Click Sync Contracts first.',
    };
  }

  const priority = getPrioritySignalTickers();
  nearContracts.sort((a, b) => {
    const pa = a.isIndex ? 0 : priority.has(a.underlying) ? 1 : 2;
    const pb = b.isIndex ? 0 : priority.has(b.underlying) ? 1 : 2;
    if (pa !== pb) return pa - pb;
    return a.underlying.localeCompare(b.underlying);
  });

  // Order jobs by interval priority: 15m -> 1h -> 1d so intraday desks light up first
  const jobs: Array<{ contract: FuturesContractRow; interval: FuturesInterval }> = [];
  for (const iv of useIntervals) {
    for (const c of nearContracts) {
      jobs.push({ contract: c, interval: iv });
    }
  }

  const extraCreds: ConfiguredBrokerCredential[] = [];
  if (params?.brokerMeta?.brokerId && params.brokerMeta.accessToken) {
    extraCreds.push({
      brokerId: params.brokerMeta.brokerId.toUpperCase() as ConfiguredBrokerCredential['brokerId'],
      apiKey: params.brokerMeta.apiKey,
      accessToken: params.brokerMeta.accessToken,
      clientId: params.brokerMeta.clientId,
      isPrimary: true,
    });
  }
  if (params?.brokerMeta?.dataBrokerId && params.brokerMeta.dataAccessToken) {
    extraCreds.push({
      brokerId: params.brokerMeta.dataBrokerId.toUpperCase() as ConfiguredBrokerCredential['brokerId'],
      apiKey: params.brokerMeta.dataApiKey,
      accessToken: params.brokerMeta.dataAccessToken,
      clientId: params.brokerMeta.dataClientId,
      isPrimary: false,
    });
  }
  const initialEligible = getEligibleBrokersForJob({ isExpired: false, extra: extraCreds });
  if (initialEligible.length === 0) {
    return {
      ok: true,
      started: false,
      status: getFuturesBackfillStatus(),
      message: 'No connected free data broker in pool. Connect Upstox, Fyers, or 5paisa first.',
    };
  }

  stopRequested = false;
  backfillState.running = true;
  backfillState.intervals = useIntervals;
  backfillState.totalJobs = jobs.length;
  backfillState.processedJobs = 0;
  backfillState.barsWritten = 0;
  backfillState.skippedFresh = 0;
  backfillState.emptyJobs = 0;
  backfillState.rateLimited = false;
  backfillState.currentContract = null;
  backfillState.startedAtIso = new Date().toISOString();
  backfillState.finishedAtIso = null;
  backfillState.nextRetryAtIso = null;
  backfillState.stopReason = null;
  backfillState.byBroker = {};

  const activeBrokerNames = initialEligible.map((b) => b.brokerId).join(', ');

  void (async () => {
    try {
      const todayIst = getIstClockNow().dateKey;
      const runOut = await runParallelBrokerBackfill({
        jobs,
        stickyKey: (job) => job.contract.contractKey,
        getEligibleBrokers: (job) =>
          getEligibleBrokersForJob({
            isExpired: job.contract.expiryDateIst < todayIst,
            extra: extraCreds,
          }),
        concurrencyPerBroker: 2,
        cooldownMsOn429: 60_000,
        shouldStop: () => stopRequested,
        onStats: (byBroker) => {
          backfillState.byBroker = byBroker;
          backfillState.rateLimited = Object.values(byBroker).some((b) => b.cooldownUntilIso !== null);
        },
        execute: async (job, cred) => {
          const { contract, interval } = job;
          backfillState.currentContract = `${contract.underlying} ${interval} (${cred.brokerId})`;

          const spec = defaultRangeAndLookback(interval);
          const requestedFrom = toIstDateFromMs(Date.now() - spec.daysBack * 86_400_000);
          const meta = db.getContinuousMeta(contract.underlying, interval);
          const plan = computeFuturesDeltaPlan({
            latestTsMs: meta && meta.activeExpiry === contract.expiryDateIst ? meta.latestTsMs : null,
            earliestTsMs: meta && meta.activeExpiry === contract.expiryDateIst ? meta.earliestTsMs : null,
            requestedFromDate: requestedFrom,
            requestedToDate: todayIst,
            interval,
            lastSyncMs: meta?.lastSyncMs ?? null,
          });

          if (plan.mode === 'SKIP') {
            backfillState.skippedFresh++;
            backfillState.processedJobs++;
            return { ok: true, barsWritten: 0 };
          }

          const futSym = makeNearFuturesSymbol(contract.underlying);
          const res = await fetchFnoDerivativeSeries({
            symbol: futSym,
            interval,
            range: spec.range,
            fromDate: plan.fromDate,
            toDate: plan.toDate,
            brokerMeta: {
              brokerId: cred.brokerId,
              apiKey: cred.apiKey,
              accessToken: cred.accessToken,
              clientId: cred.clientId,
              preferredBrokerId: cred.brokerId,
              priority: 'BULK_SCAN',
            },
          }).catch(() => null);

          if (res?.diagnostic?.isRateLimit) {
            db.upsertBackfillJob({
              contractKey: contract.contractKey,
              interval,
              status: 'RATE_LIMITED',
              fromDateIst: plan.fromDate,
              toDateIst: plan.toDate,
              errorText: res.diagnostic.error ?? `${cred.brokerId} HTTP 429`,
            });
            return { ok: false, rateLimited: true, error: res.diagnostic.error ?? `${cred.brokerId} HTTP 429` };
          }

          const rawBars = res?.bars ?? [];
          if (rawBars.length === 0) {
            backfillState.emptyJobs++;
            backfillState.processedJobs++;
            db.upsertBackfillJob({
              contractKey: contract.contractKey,
              interval,
              status: res?.diagnostic?.isEmpty ? 'EMPTY' : 'ERROR',
              fromDateIst: plan.fromDate,
              toDateIst: plan.toDate,
              barsWritten: 0,
              errorText: res?.diagnostic?.error ?? null,
            });
            return {
              ok: false,
              isEmpty: Boolean(res?.diagnostic?.isEmpty),
              error: res?.diagnostic?.error ?? 'No bars returned',
            };
          }

          const spotBars = (() => {
            try {
              return getWarehouseSeries({
                symbol: contract.underlying,
                interval,
                minTsMs: Date.parse(`${plan.fromDate}T00:00:00+05:30`),
              }).bars;
            } catch {
              return [] as ChartOhlcvBar[];
            }
          })();
          const src = res?.dataSource ?? `${cred.brokerId}_LIVE`;
          const oiFallback15m =
            interval === '1h'
              ? db
                  .getBars({ contractKey: contract.contractKey, interval: '15m' })
                  .filter((b15) => b15.oi !== null && b15.oi > 0)
                  .map((b15) => ({ tsMs: b15.tsMs, oi: Number(b15.oi) }))
              : undefined;
          const enriched = enrichFuturesBarsWithBasisAndOi({
            contractKey: contract.contractKey,
            expiryDateIst: contract.expiryDateIst,
            interval,
            rawBars,
            spotBars,
            source: src,
            lotSize: contract.lotSize,
            isIndex: contract.isIndex,
            oiFallback15m,
          });
          const written = db.upsertBars(enriched);
          db.refreshContinuousMeta(contract.contractKey, interval, src);
          db.upsertBackfillJob({
            contractKey: contract.contractKey,
            interval,
            status: 'OK',
            fromDateIst: plan.fromDate,
            toDateIst: plan.toDate,
            barsWritten: written,
            errorText: null,
          });
          backfillState.barsWritten += written;
          backfillState.processedJobs++;
          return { ok: true, barsWritten: written };
        },
      });

      backfillState.byBroker = runOut.byBroker;
      if (!backfillState.stopReason && !stopRequested) {
        backfillState.stopReason = `Completed (${runOut.completed} OK, ${runOut.failed} failed) across ${activeBrokerNames}.`;
      }
    } finally {
      backfillState.running = false;
      backfillState.currentContract = null;
      backfillState.rateLimited = false;
      backfillState.nextRetryAtIso = null;
      backfillState.finishedAtIso = new Date().toISOString();
    }
  })();

  return {
    ok: true,
    started: true,
    status: getFuturesBackfillStatus(),
    message: `Started parallel futures backfill for ${jobs.length} jobs across ${activeBrokerNames} (2 workers/broker, direct 15m/1h/1d bars).`,
  };
}
