import type { ChartInterval, StockRecord } from '../../src/types/market.ts';
import { getIstClockNow } from './nseMarketClock.ts';
import { getChartOhlcvDataset } from './chartDataService.ts';
import { brokerTrafficController } from './brokerTrafficController.ts';
import { isLiveBrokerSource } from '../db/ohlcvWarehouseDb.ts';
import type { FnoBrokerMeta } from './fnoInstrumentResolver.ts';
import { resolveHilegaUniverseStocks } from './hilegaUniverseResolver.ts';

export type WarmupUniverse = 'NIFTY50' | 'FNO_ALL' | 'NIFTY_500';

export interface WarmupStatus {
  running: boolean;
  pausedReason: string | null;
  autoScheduleEnabled: boolean;
  lastAutoRunDateKey: string | null;
  universe: WarmupUniverse;
  intervals: ChartInterval[];
  totalTasks: number;
  completedTasks: number;
  skippedFresh: number;
  deltaSynced: number;
  fullSynced: number;
  failedTasks: number;
  currentSymbol: string | null;
  startedAtIso: string | null;
  finishedAtIso: string | null;
  lastBrokerSource: string | null;
}

const DEFAULT_INTERVALS: ChartInterval[] = ['1d', '1w'];
const ALLOWED_INTERVALS = new Set<ChartInterval>(['5m', '15m', '1h', '1d', '1w', '1M']);

class OhlcvWarmupService {
  private running = false;
  private stopRequested = false;
  private pausedReason: string | null = null;
  private autoScheduleEnabled = true;
  private lastAutoRunDateKey: string | null = null;
  private universe: WarmupUniverse = 'FNO_ALL';
  private intervals: ChartInterval[] = [...DEFAULT_INTERVALS];
  private totalTasks = 0;
  private completedTasks = 0;
  private skippedFresh = 0;
  private deltaSynced = 0;
  private fullSynced = 0;
  private failedTasks = 0;
  private currentSymbol: string | null = null;
  private startedAtIso: string | null = null;
  private finishedAtIso: string | null = null;
  private lastBrokerSource: string | null = null;
  private savedBrokerMeta: FnoBrokerMeta | undefined;
  private scheduleTimer: ReturnType<typeof setInterval> | null = null;

  public registerBrokerMeta(meta?: FnoBrokerMeta): void {
    if (!meta) return;
    const hasToken = Boolean(meta.accessToken || meta.dataAccessToken);
    if (hasToken) {
      this.savedBrokerMeta = { ...meta };
    }
  }

  public getSavedBrokerMeta(): FnoBrokerMeta | undefined {
    return this.savedBrokerMeta ? { ...this.savedBrokerMeta } : undefined;
  }

  public setAutoSchedule(enabled: boolean): void {
    this.autoScheduleEnabled = Boolean(enabled);
  }

  public ensureSchedulerStarted(getBaseStocks: () => StockRecord[]): void {
    if (this.scheduleTimer || process.env.NODE_TEST_CONTEXT) return;
    this.scheduleTimer = setInterval(() => {
      if (!this.autoScheduleEnabled || this.running) return;
      const clock = getIstClockNow();
      if (!clock.isWeekday || clock.isHoliday) return;
      // Post-market warm-up window: 16:05–17:15 IST once per trading day
      const inPostMarket = clock.hhmm >= 1605 && clock.hhmm <= 1715;
      if (!inPostMarket || this.lastAutoRunDateKey === clock.dateKey) return;
      this.lastAutoRunDateKey = clock.dateKey;
      void this.startWarmup({
        baseStocks: getBaseStocks(),
        universe: this.universe,
        intervals: ['1d', '1w'],
        brokerMeta: this.savedBrokerMeta,
      });
    }, 60_000);
    if (typeof this.scheduleTimer.unref === 'function') {
      this.scheduleTimer.unref();
    }
  }

  public getStatus(): WarmupStatus {
    return {
      running: this.running,
      pausedReason: this.pausedReason,
      autoScheduleEnabled: this.autoScheduleEnabled,
      lastAutoRunDateKey: this.lastAutoRunDateKey,
      universe: this.universe,
      intervals: [...this.intervals],
      totalTasks: this.totalTasks,
      completedTasks: this.completedTasks,
      skippedFresh: this.skippedFresh,
      deltaSynced: this.deltaSynced,
      fullSynced: this.fullSynced,
      failedTasks: this.failedTasks,
      currentSymbol: this.currentSymbol,
      startedAtIso: this.startedAtIso,
      finishedAtIso: this.finishedAtIso,
      lastBrokerSource: this.lastBrokerSource,
    };
  }

  public stopWarmup(): WarmupStatus {
    if (this.running) {
      this.stopRequested = true;
      this.pausedReason = 'Stopped by user.';
    }
    return this.getStatus();
  }

  public async startWarmup(params: {
    baseStocks: StockRecord[];
    universe?: WarmupUniverse;
    intervals?: ChartInterval[];
    brokerMeta?: FnoBrokerMeta;
  }): Promise<{ ok: boolean; started: boolean; status: WarmupStatus; message: string }> {
    if (this.running) {
      return {
        ok: true,
        started: false,
        status: this.getStatus(),
        message: 'Warm-up is already running.',
      };
    }

    const universe: WarmupUniverse =
      params.universe === 'NIFTY50' || params.universe === 'NIFTY_500' ? params.universe : 'FNO_ALL';
    const rawIntervals = Array.isArray(params.intervals) && params.intervals.length > 0
      ? params.intervals
      : DEFAULT_INTERVALS;
    const intervals = rawIntervals.filter((i): i is ChartInterval => ALLOWED_INTERVALS.has(i));
    if (intervals.length === 0) intervals.push('1d');

    if (params.brokerMeta) {
      this.registerBrokerMeta(params.brokerMeta);
    }
    const effectiveBroker = params.brokerMeta ?? this.savedBrokerMeta;

    const { stocks } = await resolveHilegaUniverseStocks({
      baseStocks: params.baseStocks,
      universe,
      brokerMeta: effectiveBroker,
    });

    this.running = true;
    this.stopRequested = false;
    this.pausedReason = null;
    this.universe = universe;
    this.intervals = intervals;
    this.totalTasks = stocks.length * intervals.length;
    this.completedTasks = 0;
    this.skippedFresh = 0;
    this.deltaSynced = 0;
    this.fullSynced = 0;
    this.failedTasks = 0;
    this.currentSymbol = null;
    this.startedAtIso = new Date().toISOString();
    this.finishedAtIso = null;
    this.lastBrokerSource = null;

    // Run politely in background so HTTP response returns immediately
    void (async () => {
      try {
        for (const s of stocks) {
          for (const tf of intervals) {
            if (this.stopRequested) break;
            this.currentSymbol = `${s.ticker} (${tf})`;
            const before = brokerTrafficController.getStatus().savings;
            try {
              const ds = await getChartOhlcvDataset({
                symbol: s.ticker,
                interval: tf,
                includeNifty: false,
                brokerMeta: effectiveBroker,
                priority: 'WARMUP',
                liveLtp: Number.isFinite(s.cmp) && s.cmp > 0 ? s.cmp : undefined,
              });
              this.lastBrokerSource = ds.dataSource ?? null;
              const after = brokerTrafficController.getStatus().savings;
              const brokerConfigured = Boolean(
                effectiveBroker?.accessToken || effectiveBroker?.dataAccessToken
              );
              const fellBackToYahoo = brokerConfigured && !isLiveBrokerSource(ds.dataSource);
              if (fellBackToYahoo) {
                this.failedTasks++;
              } else if (after.warehouseSkipHits > before.warehouseSkipHits) {
                this.skippedFresh++;
              } else if (after.warehouseDeltaHits > before.warehouseDeltaHits) {
                this.deltaSynced++;
              } else if (after.warehouseFullHits > before.warehouseFullHits) {
                this.fullSynced++;
              }
            } catch {
              this.failedTasks++;
            }
            this.completedTasks++;

            // Polite pacing between warm-up items (1s spacing only when hitting upstream)
            if (!this.stopRequested) {
              const after = brokerTrafficController.getStatus().savings;
              const wasUpstream =
                after.warehouseDeltaHits > before.warehouseDeltaHits ||
                after.warehouseFullHits > before.warehouseFullHits;
              if (wasUpstream) {
                await new Promise((r) => setTimeout(r, 900));
              }
            }
          }
          if (this.stopRequested) break;
        }
      } finally {
        this.running = false;
        this.currentSymbol = null;
        this.finishedAtIso = new Date().toISOString();
      }
    })();

    return {
      ok: true,
      started: true,
      status: this.getStatus(),
      message: `Started polite background warm-up for ${stocks.length} stocks × ${intervals.join(', ')} (${this.totalTasks} series).`,
    };
  }
}

export const ohlcvWarmupService = new OhlcvWarmupService();
