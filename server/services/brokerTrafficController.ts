import type { FnoBrokerMeta } from './fnoInstrumentResolver.ts';

export type TrafficBrokerId = 'FYERS' | 'UPSTOX' | 'FIVEPAISA' | 'DHAN' | 'TRUEDATA' | 'PUBLIC';
export type TrafficPriority = 'INTERACTIVE' | 'BULK_SCAN' | 'WARMUP';

export interface BrokerQuotaPolicy {
  brokerId: TrafficBrokerId;
  hardPerSecond: number;
  safeSpacingMs: number;
  perMinuteHard: number;
  perMinuteInteractive: number;
  perMinuteBulk: number;
  perMinuteWarmup: number;
  dailyHardLimit: number;
  softCapRatio: number; // e.g., 0.80 (80% soft ceiling for bulk/warmup)
  maxConcurrentInteractive: number;
  maxConcurrentBulk: number;
  maxConcurrentWarmup: number;
  baseCooldownMs: number;
}

export const DEFAULT_BROKER_POLICIES: Record<TrafficBrokerId, BrokerQuotaPolicy> = {
  FYERS: {
    brokerId: 'FYERS',
    hardPerSecond: 5,
    safeSpacingMs: 550,
    perMinuteHard: 50,
    perMinuteInteractive: 28,
    perMinuteBulk: 18,
    perMinuteWarmup: 10,
    dailyHardLimit: 5000,
    softCapRatio: 0.8,
    maxConcurrentInteractive: 2,
    maxConcurrentBulk: 2,
    maxConcurrentWarmup: 1,
    baseCooldownMs: 60_000,
  },
  UPSTOX: {
    brokerId: 'UPSTOX',
    hardPerSecond: 10,
    safeSpacingMs: 350,
    perMinuteHard: 100,
    perMinuteInteractive: 60,
    perMinuteBulk: 30,
    perMinuteWarmup: 15,
    dailyHardLimit: 10_000,
    softCapRatio: 0.8,
    maxConcurrentInteractive: 2,
    maxConcurrentBulk: 2,
    maxConcurrentWarmup: 1,
    baseCooldownMs: 60_000,
  },
  FIVEPAISA: {
    brokerId: 'FIVEPAISA',
    hardPerSecond: 5,
    safeSpacingMs: 500,
    perMinuteHard: 60,
    perMinuteInteractive: 40,
    perMinuteBulk: 22,
    perMinuteWarmup: 12,
    dailyHardLimit: 6000,
    softCapRatio: 0.8,
    maxConcurrentInteractive: 2,
    maxConcurrentBulk: 2,
    maxConcurrentWarmup: 1,
    baseCooldownMs: 60_000,
  },
  DHAN: {
    brokerId: 'DHAN',
    hardPerSecond: 5,
    safeSpacingMs: 500,
    perMinuteHard: 60,
    perMinuteInteractive: 40,
    perMinuteBulk: 20,
    perMinuteWarmup: 10,
    dailyHardLimit: 8000,
    softCapRatio: 0.8,
    maxConcurrentInteractive: 2,
    maxConcurrentBulk: 1,
    maxConcurrentWarmup: 1,
    baseCooldownMs: 60_000,
  },
  TRUEDATA: {
    brokerId: 'TRUEDATA',
    hardPerSecond: 5,
    safeSpacingMs: 400,
    perMinuteHard: 60,
    perMinuteInteractive: 40,
    perMinuteBulk: 20,
    perMinuteWarmup: 10,
    dailyHardLimit: 8000,
    softCapRatio: 0.8,
    maxConcurrentInteractive: 2,
    maxConcurrentBulk: 2,
    maxConcurrentWarmup: 1,
    baseCooldownMs: 60_000,
  },
  PUBLIC: {
    brokerId: 'PUBLIC',
    hardPerSecond: 8,
    safeSpacingMs: 180,
    perMinuteHard: 180,
    perMinuteInteractive: 120,
    perMinuteBulk: 90,
    perMinuteWarmup: 35,
    dailyHardLimit: 50_000,
    softCapRatio: 0.9,
    maxConcurrentInteractive: 4,
    maxConcurrentBulk: 4,
    maxConcurrentWarmup: 1,
    baseCooldownMs: 30_000,
  },
};

export interface BrokerTrafficSnapshot {
  brokerId: TrafficBrokerId;
  usedLastSecond: number;
  usedLastMinute: number;
  perMinuteHard: number;
  perMinuteBulkCap: number;
  usedToday: number;
  dailySoftCap: number;
  dailyHardLimit: number;
  dailyBudgetPct: number;
  minuteBudgetPct: number;
  softCapPaused: boolean;
  cooldownRemainingSec: number;
  consecutive429s: number;
  http429Count: number;
  activeInteractive: number;
  activeBulk: number;
  activeWarmup: number;
  queuedInteractive: number;
  queuedBulk: number;
  queuedWarmup: number;
  routedCount: number;
  failoverCount: number;
  lastError?: string;
}

export interface TrafficSavingsStats {
  warehouseSkipHits: number;
  warehouseDeltaHits: number;
  warehouseFullHits: number;
  liveEdgePatches: number;
  coalescedHits: number;
  totalFailovers: number;
}

export interface TrafficControllerStatus {
  generatedAtIso: string;
  brokers: BrokerTrafficSnapshot[];
  savings: TrafficSavingsStats;
  inFlightCoalescedKeys: number;
}

interface QueuedWaiter {
  priority: TrafficPriority;
  resolve: (allowed: boolean) => void;
}

interface BrokerLaneState {
  timestampsMs: number[];
  lastStartMs: number;
  dayKey: string;
  dailyCount: number;
  cooldownUntilMs: number;
  consecutive429s: number;
  http429Count: number;
  routedCount: number;
  failoverCount: number;
  lastError?: string;
  active: Record<TrafficPriority, number>;
  queue: QueuedWaiter[];
  spacingMutex: Promise<void>;
}

export interface ConfiguredBrokerCredential {
  brokerId: Exclude<TrafficBrokerId, 'PUBLIC'>;
  apiKey?: string;
  accessToken?: string;
  clientId?: string;
  isPrimary: boolean;
}

function currentIstDateKey(nowMs = Date.now()): string {
  const ist = new Date(nowMs + 330 * 60_000);
  return ist.toISOString().slice(0, 10);
}

function normalizeBrokerId(raw?: string): Exclude<TrafficBrokerId, 'PUBLIC'> | null {
  const b = String(raw || '').trim().toUpperCase();
  if (b === 'FYERS' || b === 'UPSTOX' || b === 'FIVEPAISA' || b === 'DHAN' || b === 'TRUEDATA') {
    return b;
  }
  return null;
}

/**
 * Extracts all distinct usable broker sessions from a request's brokerMeta
 * (supports trading broker + separate read-only data broker such as 5paisa or Upstox).
 */
export function extractConfiguredBrokers(brokerMeta?: FnoBrokerMeta): ConfiguredBrokerCredential[] {
  const out: ConfiguredBrokerCredential[] = [];
  const seen = new Set<string>();
  if (!brokerMeta) return out;

  const primaryId = normalizeBrokerId(brokerMeta.brokerId);
  if (primaryId && (brokerMeta.accessToken || brokerMeta.apiKey || brokerMeta.clientId)) {
    seen.add(primaryId);
    out.push({
      brokerId: primaryId,
      apiKey: brokerMeta.apiKey,
      accessToken: brokerMeta.accessToken,
      clientId: brokerMeta.clientId,
      isPrimary: true,
    });
  }

  const dataId = normalizeBrokerId(brokerMeta.dataBrokerId);
  if (
    dataId &&
    !seen.has(dataId) &&
    (brokerMeta.dataAccessToken || brokerMeta.dataApiKey || brokerMeta.dataClientId)
  ) {
    seen.add(dataId);
    out.push({
      brokerId: dataId,
      apiKey: brokerMeta.dataApiKey,
      accessToken: brokerMeta.dataAccessToken,
      clientId: brokerMeta.dataClientId,
      isPrimary: out.length === 0,
    });
  }

  return out;
}

export class BrokerTrafficController {
  private states = new Map<TrafficBrokerId, BrokerLaneState>();
  private inFlight = new Map<string, Promise<unknown>>();
  private savings: TrafficSavingsStats = {
    warehouseSkipHits: 0,
    warehouseDeltaHits: 0,
    warehouseFullHits: 0,
    liveEdgePatches: 0,
    coalescedHits: 0,
    totalFailovers: 0,
  };
  private policies: Record<TrafficBrokerId, BrokerQuotaPolicy>;

  constructor(customPolicies?: Partial<Record<TrafficBrokerId, Partial<BrokerQuotaPolicy>>>) {
    this.policies = { ...DEFAULT_BROKER_POLICIES };
    if (customPolicies) {
      for (const [k, v] of Object.entries(customPolicies) as Array<[TrafficBrokerId, Partial<BrokerQuotaPolicy>]>) {
        if (v) this.policies[k] = { ...DEFAULT_BROKER_POLICIES[k], ...v };
      }
    }
  }

  private getState(brokerId: TrafficBrokerId): BrokerLaneState {
    let st = this.states.get(brokerId);
    if (!st) {
      st = {
        timestampsMs: [],
        lastStartMs: 0,
        dayKey: currentIstDateKey(),
        dailyCount: 0,
        cooldownUntilMs: 0,
        consecutive429s: 0,
        http429Count: 0,
        routedCount: 0,
        failoverCount: 0,
        active: { INTERACTIVE: 0, BULK_SCAN: 0, WARMUP: 0 },
        queue: [],
        spacingMutex: Promise.resolve(),
      };
      this.states.set(brokerId, st);
    }
    this.prune(st);
    return st;
  }

  private prune(st: BrokerLaneState, now = Date.now()): void {
    st.timestampsMs = st.timestampsMs.filter((t) => now - t < 60_000);
    const today = currentIstDateKey(now);
    if (st.dayKey !== today) {
      st.dayKey = today;
      st.dailyCount = 0;
      st.consecutive429s = 0;
      st.http429Count = 0;
      st.lastError = undefined;
    }
  }

  private concurrencyLimit(policy: BrokerQuotaPolicy, priority: TrafficPriority): number {
    if (priority === 'INTERACTIVE') return policy.maxConcurrentInteractive;
    if (priority === 'BULK_SCAN') return policy.maxConcurrentBulk;
    return policy.maxConcurrentWarmup;
  }

  private minuteCap(policy: BrokerQuotaPolicy, priority: TrafficPriority): number {
    if (priority === 'INTERACTIVE') return policy.perMinuteInteractive;
    if (priority === 'BULK_SCAN') return policy.perMinuteBulk;
    return policy.perMinuteWarmup;
  }

  private dailyCap(policy: BrokerQuotaPolicy, priority: TrafficPriority): number {
    if (priority === 'INTERACTIVE') {
      return Math.floor(policy.dailyHardLimit * 0.95);
    }
    return Math.floor(policy.dailyHardLimit * policy.softCapRatio);
  }

  public canAccept(brokerId: TrafficBrokerId, priority: TrafficPriority, now = Date.now()): {
    allowed: boolean;
    reason?: string;
    remainingScore: number;
  } {
    const policy = this.policies[brokerId];
    const st = this.getState(brokerId);
    this.prune(st, now);

    if (now < st.cooldownUntilMs) {
      const rem = Math.ceil((st.cooldownUntilMs - now) / 1000);
      return { allowed: false, reason: `${brokerId} cooldown (${rem}s)`, remainingScore: -1 };
    }

    const dCap = this.dailyCap(policy, priority);
    if (st.dailyCount >= dCap) {
      return {
        allowed: false,
        reason: `${brokerId} daily soft cap reached (${st.dailyCount}/${dCap})`,
        remainingScore: -1,
      };
    }

    const mCap = this.minuteCap(policy, priority);
    if (st.timestampsMs.length >= mCap) {
      return {
        allowed: false,
        reason: `${brokerId} minute budget reached (${st.timestampsMs.length}/${mCap})`,
        remainingScore: 0,
      };
    }

    const minRemainRatio = Math.max(0, 1 - st.timestampsMs.length / Math.max(1, mCap));
    const dayRemainRatio = Math.max(0, 1 - st.dailyCount / Math.max(1, dCap));
    const remainingScore = minRemainRatio * 0.7 + dayRemainRatio * 0.3;
    return { allowed: true, remainingScore };
  }

  /**
   * Ranks configured brokers by live remaining budget ratio (load-balancing across multiple brokers).
   * Automatically skips brokers in 429 cooldown or past their 80% soft cap.
   */
  public rankBrokers(
    configured: ConfiguredBrokerCredential[],
    priority: TrafficPriority,
    now = Date.now()
  ): ConfiguredBrokerCredential[] {
    if (configured.length === 0) return [];
    const scored = configured
      .map((cred) => {
        const check = this.canAccept(cred.brokerId, priority, now);
        // Tiny tie-breaker favoring primary broker when budgets are nearly identical
        const tieBonus = cred.isPrimary ? 0.03 : 0;
        return { cred, check, score: check.remainingScore + tieBonus };
      })
      .filter((x) => x.check.allowed)
      .sort((a, b) => b.score - a.score);
    return scored.map((x) => x.cred);
  }

  /**
   * Shared in-flight coalescing: identical concurrent requests share one upstream Promise.
   */
  public async coalesce<T>(key: string, fn: () => Promise<T>): Promise<{ value: T; coalesced: boolean }> {
    const existing = this.inFlight.get(key) as Promise<T> | undefined;
    if (existing) {
      this.savings.coalescedHits++;
      return { value: await existing, coalesced: true };
    }
    const p = fn().finally(() => {
      this.inFlight.delete(key);
    });
    this.inFlight.set(key, p);
    return { value: await p, coalesced: false };
  }

  public recordWarehouseOutcome(kind: 'SKIP' | 'DELTA' | 'FULL'): void {
    if (kind === 'SKIP') this.savings.warehouseSkipHits++;
    else if (kind === 'DELTA') this.savings.warehouseDeltaHits++;
    else this.savings.warehouseFullHits++;
  }

  public recordLiveEdgePatch(): void {
    this.savings.liveEdgePatches++;
  }

  public recordFailover(fromBroker: TrafficBrokerId): void {
    const st = this.getState(fromBroker);
    st.failoverCount++;
    this.savings.totalFailovers++;
  }

  public record429(brokerId: TrafficBrokerId, message?: string): number {
    const policy = this.policies[brokerId];
    const st = this.getState(brokerId);
    st.http429Count++;
    st.consecutive429s++;
    const mult = Math.min(5, Math.pow(2, st.consecutive429s - 1));
    const cooldownMs = Math.min(300_000, policy.baseCooldownMs * mult);
    st.cooldownUntilMs = Date.now() + cooldownMs;
    st.lastError = message || `${brokerId} HTTP 429 — paused ${Math.round(cooldownMs / 1000)}s.`;
    return cooldownMs;
  }

  public recordSuccess(brokerId: TrafficBrokerId): void {
    const st = this.getState(brokerId);
    st.consecutive429s = 0;
    if (Date.now() >= st.cooldownUntilMs) {
      st.lastError = undefined;
    }
  }

  private pumpQueue(brokerId: TrafficBrokerId): void {
    const policy = this.policies[brokerId];
    const st = this.getState(brokerId);
    if (st.queue.length === 0) return;

    const order: TrafficPriority[] = ['INTERACTIVE', 'BULK_SCAN', 'WARMUP'];
    for (const prio of order) {
      const cap = this.concurrencyLimit(policy, prio);
      while (st.active[prio] < cap) {
        const idx = st.queue.findIndex((w) => w.priority === prio);
        if (idx === -1) break;
        const [waiter] = st.queue.splice(idx, 1);
        st.active[prio]++;
        waiter.resolve(true);
      }
    }
  }

  /**
   * Executes `fn` inside the broker's priority concurrency lane and safe-spacing token bucket.
   * INTERACTIVE jumps ahead of BULK_SCAN and WARMUP queues.
   */
  public async runWithLane<T>(
    brokerId: TrafficBrokerId,
    priority: TrafficPriority,
    fn: () => Promise<T>,
    opts?: { maxWaitMs?: number }
  ): Promise<{ ok: true; value: T } | { ok: false; reason: string; rateLimited: boolean }> {
    const policy = this.policies[brokerId];
    const st = this.getState(brokerId);
    const gateCheck = this.canAccept(brokerId, priority);
    if (!gateCheck.allowed) {
      return { ok: false, reason: gateCheck.reason || `${brokerId} throttled`, rateLimited: true };
    }

    // 1. Acquire priority concurrency slot
    const limit = this.concurrencyLimit(policy, priority);
    if (st.active[priority] < limit) {
      st.active[priority]++;
    } else {
      const maxWait = opts?.maxWaitMs ?? (priority === 'INTERACTIVE' ? 12_000 : 20_000);
      const got = await new Promise<boolean>((resolve) => {
        const waiter: QueuedWaiter = { priority, resolve };
        const timer = setTimeout(() => {
          const i = st.queue.indexOf(waiter);
          if (i >= 0) st.queue.splice(i, 1);
          resolve(false);
        }, maxWait);
        waiter.resolve = (ok) => {
          clearTimeout(timer);
          resolve(ok);
        };
        st.queue.push(waiter);
      });
      if (!got) {
        return {
          ok: false,
          reason: `${brokerId} ${priority} lane busy (timeout)`,
          rateLimited: true,
        };
      }
    }

    try {
      // 2. Enforce safe per-broker request spacing & record rolling counters
      let releaseSpacing!: () => void;
      const prev = st.spacingMutex;
      st.spacingMutex = new Promise<void>((r) => {
        releaseSpacing = r;
      });
      await prev;
      try {
        const recheck = this.canAccept(brokerId, priority);
        if (!recheck.allowed) {
          return {
            ok: false,
            reason: recheck.reason || `${brokerId} budget reached`,
            rateLimited: true,
          };
        }
        const now = Date.now();
        const elapsed = now - st.lastStartMs;
        if (elapsed < policy.safeSpacingMs) {
          await new Promise((r) => setTimeout(r, policy.safeSpacingMs - elapsed));
        }
        const stamp = Date.now();
        st.lastStartMs = stamp;
        st.timestampsMs.push(stamp);
        st.dailyCount++;
        st.routedCount++;
      } finally {
        releaseSpacing();
      }

      const value = await fn();
      return { ok: true, value };
    } finally {
      st.active[priority] = Math.max(0, st.active[priority] - 1);
      this.pumpQueue(brokerId);
    }
  }

  public getStatus(): TrafficControllerStatus {
    const now = Date.now();
    const ids: TrafficBrokerId[] = ['FYERS', 'UPSTOX', 'FIVEPAISA', 'DHAN', 'TRUEDATA', 'PUBLIC'];
    const brokers: BrokerTrafficSnapshot[] = ids.map((brokerId) => {
      const policy = this.policies[brokerId];
      const st = this.getState(brokerId);
      this.prune(st, now);
      const usedLastSecond = st.timestampsMs.filter((t) => now - t < 1000).length;
      const usedLastMinute = st.timestampsMs.length;
      const dailySoftCap = Math.floor(policy.dailyHardLimit * policy.softCapRatio);
      const cooldownRemainingSec = Math.max(0, Math.ceil((st.cooldownUntilMs - now) / 1000));
      return {
        brokerId,
        usedLastSecond,
        usedLastMinute,
        perMinuteHard: policy.perMinuteHard,
        perMinuteBulkCap: policy.perMinuteBulk,
        usedToday: st.dailyCount,
        dailySoftCap,
        dailyHardLimit: policy.dailyHardLimit,
        dailyBudgetPct: Math.min(100, Math.round((st.dailyCount / Math.max(1, policy.dailyHardLimit)) * 100)),
        minuteBudgetPct: Math.min(100, Math.round((usedLastMinute / Math.max(1, policy.perMinuteHard)) * 100)),
        softCapPaused: st.dailyCount >= dailySoftCap,
        cooldownRemainingSec,
        consecutive429s: st.consecutive429s,
        http429Count: st.http429Count,
        activeInteractive: st.active.INTERACTIVE,
        activeBulk: st.active.BULK_SCAN,
        activeWarmup: st.active.WARMUP,
        queuedInteractive: st.queue.filter((w) => w.priority === 'INTERACTIVE').length,
        queuedBulk: st.queue.filter((w) => w.priority === 'BULK_SCAN').length,
        queuedWarmup: st.queue.filter((w) => w.priority === 'WARMUP').length,
        routedCount: st.routedCount,
        failoverCount: st.failoverCount,
        lastError: st.lastError,
      };
    });

    return {
      generatedAtIso: new Date(now).toISOString(),
      brokers,
      savings: { ...this.savings },
      inFlightCoalescedKeys: this.inFlight.size,
    };
  }

  public resetStats(): void {
    this.savings = {
      warehouseSkipHits: 0,
      warehouseDeltaHits: 0,
      warehouseFullHits: 0,
      liveEdgePatches: 0,
      coalescedHits: 0,
      totalFailovers: 0,
    };
    for (const st of this.states.values()) {
      st.routedCount = 0;
      st.failoverCount = 0;
      st.http429Count = 0;
    }
  }
}

export const brokerTrafficController = new BrokerTrafficController();
