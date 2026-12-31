/**
 * Capability-Aware, Contract-Sticky Work-Stealing Parallel Backfill Runner
 *
 * Fans backfill jobs across all connected healthy broker lanes simultaneously:
 * - Each broker gets its own concurrency workers (default 2 per broker).
 * - Sticky hashing keeps intervals of the same contract on one broker when healthy.
 * - HTTP 429 pauses ONLY the throttled broker lane — sibling brokers immediately
 *   drain the remaining queue (no global 30-min freeze).
 */
import {
  brokerTrafficController,
  type ConfiguredBrokerCredential,
  type TrafficBrokerId,
} from './brokerTrafficController.ts';

export interface BrokerWorkerStats {
  brokerId: TrafficBrokerId;
  completed: number;
  failed: number;
  rateLimited: number;
  inFlight: number;
  barsWritten: number;
  avgLatencyMs: number;
  cooldownUntilIso: string | null;
}

export interface ParallelJobResult {
  ok: boolean;
  rateLimited?: boolean;
  isEmpty?: boolean;
  barsWritten?: number;
  error?: string;
}

export interface ParallelBackfillOptions<T> {
  jobs: T[];
  stickyKey: (job: T) => string;
  getEligibleBrokers: (job: T) => ConfiguredBrokerCredential[];
  execute: (job: T, broker: ConfiguredBrokerCredential) => Promise<ParallelJobResult>;
  shouldStop: () => boolean;
  concurrencyPerBroker?: number;
  cooldownMsOn429?: number;
  onStats?: (byBroker: Record<string, BrokerWorkerStats>) => void;
  onJobDone?: (job: T, result: ParallelJobResult, brokerId: TrafficBrokerId) => void;
}

function stableHash(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, Math.max(0, ms)));
}

export async function runParallelBrokerBackfill<T>(
  opts: ParallelBackfillOptions<T>,
): Promise<{
  completed: number;
  failed: number;
  rateLimitedEvents: number;
  byBroker: Record<string, BrokerWorkerStats>;
}> {
  const concurrency = Math.max(1, Math.min(4, opts.concurrencyPerBroker ?? 2));
  const defaultCooldown = Math.max(200, opts.cooldownMsOn429 ?? 60_000);

  const pending: Array<{ job: T; attempts: number; tried: Set<TrafficBrokerId> }> = opts.jobs.map((job) => ({
    job,
    attempts: 0,
    tried: new Set<TrafficBrokerId>(),
  }));

  const statsMap = new Map<TrafficBrokerId, BrokerWorkerStats>();
  const latencyTotal = new Map<TrafficBrokerId, number>();
  const cooldownUntil = new Map<TrafficBrokerId, number>();
  const allBrokerIds = new Set<TrafficBrokerId>();

  for (const job of opts.jobs) {
    for (const c of opts.getEligibleBrokers(job)) {
      allBrokerIds.add(c.brokerId);
      if (!statsMap.has(c.brokerId)) {
        statsMap.set(c.brokerId, {
          brokerId: c.brokerId,
          completed: 0,
          failed: 0,
          rateLimited: 0,
          inFlight: 0,
          barsWritten: 0,
          avgLatencyMs: 0,
          cooldownUntilIso: null,
        });
        latencyTotal.set(c.brokerId, 0);
      }
    }
  }

  let completed = 0;
  let failed = 0;
  let rateLimitedEvents = 0;

  const snapshot = (): Record<string, BrokerWorkerStats> => {
    const out: Record<string, BrokerWorkerStats> = {};
    for (const [k, v] of statsMap.entries()) {
      const cd = cooldownUntil.get(k) ?? 0;
      out[k] = {
        ...v,
        cooldownUntilIso: cd > Date.now() ? new Date(cd).toISOString() : null,
      };
    }
    return out;
  };

  if (pending.length === 0 || allBrokerIds.size === 0) {
    return { completed: 0, failed: pending.length, rateLimitedEvents: 0, byBroker: snapshot() };
  }

  const pickJobForBroker = (brokerId: TrafficBrokerId): { idx: number; item: (typeof pending)[number] } | null => {
    let fallbackIdx = -1;
    for (let i = 0; i < pending.length; i++) {
      const item = pending[i];
      const eligible = opts.getEligibleBrokers(item.job);
      if (!eligible.some((e) => e.brokerId === brokerId)) continue;
      if (item.tried.has(brokerId) && eligible.length > item.tried.size) continue;

      const sortedIds = eligible.map((e) => e.brokerId).sort();
      const stickyBroker = sortedIds[stableHash(opts.stickyKey(item.job)) % sortedIds.length];
      if (stickyBroker === brokerId) {
        return { idx: i, item };
      }
      // Only steal another broker's sticky contract when that broker is cooling down, unavailable, or already failed this job
      const stickyCd = cooldownUntil.get(stickyBroker) ?? 0;
      if (stickyCd > Date.now() || item.tried.has(stickyBroker) || !allBrokerIds.has(stickyBroker)) {
        return { idx: i, item };
      }
    }
    return null;
  };

  const worker = async (brokerId: TrafficBrokerId) => {
    const st = statsMap.get(brokerId)!;
    while (!opts.shouldStop()) {
      const cd = cooldownUntil.get(brokerId) ?? 0;
      if (cd > Date.now()) {
        if (pending.length === 0) break;
        const canAnyOtherBrokerHelp = pending.some((item) =>
          opts.getEligibleBrokers(item.job).some((e) => e.brokerId !== brokerId && (cooldownUntil.get(e.brokerId) ?? 0) <= Date.now()),
        );
        await sleep(Math.min(canAnyOtherBrokerHelp ? 500 : 250, Math.max(50, cd - Date.now())));
        continue;
      }

      const picked = pickJobForBroker(brokerId);
      if (!picked) {
        if (pending.length === 0) break;
        // Wait briefly in case a sibling broker hits 429 and leaves jobs eligible for this lane
        const anyStillEligible = pending.some((item) =>
          opts.getEligibleBrokers(item.job).some((e) => e.brokerId === brokerId),
        );
        if (!anyStillEligible) break;
        await sleep(60);
        continue;
      }

      pending.splice(picked.idx, 1);
      const { item } = picked;
      const cred = opts.getEligibleBrokers(item.job).find((e) => e.brokerId === brokerId);
      if (!cred) {
        failed++;
        continue;
      }

      st.inFlight++;
      opts.onStats?.(snapshot());
      const t0 = Date.now();
      let res: ParallelJobResult;
      try {
        res = await opts.execute(item.job, cred);
      } catch (err) {
        res = { ok: false, error: err instanceof Error ? err.message : 'Worker error' };
      } finally {
        st.inFlight = Math.max(0, st.inFlight - 1);
      }

      const elapsed = Date.now() - t0;
      const prevTotal = latencyTotal.get(brokerId) ?? 0;
      const count = st.completed + st.failed + 1;
      latencyTotal.set(brokerId, prevTotal + elapsed);
      st.avgLatencyMs = Math.round((prevTotal + elapsed) / count);

      if (res.ok || res.isEmpty) {
        st.completed++;
        st.barsWritten += res.barsWritten ?? 0;
        completed++;
        brokerTrafficController.recordSuccess(brokerId);
        opts.onJobDone?.(item.job, res, brokerId);
      } else if (res.rateLimited) {
        st.rateLimited++;
        rateLimitedEvents++;
        const cdMs = defaultCooldown;
        cooldownUntil.set(brokerId, Date.now() + cdMs);
        brokerTrafficController.record429(brokerId, res.error);
        item.tried.add(brokerId);
        item.attempts++;
        if (item.attempts <= 6) {
          brokerTrafficController.recordFailover(brokerId);
          pending.push(item);
        } else {
          st.failed++;
          failed++;
          opts.onJobDone?.(item.job, res, brokerId);
        }
      } else {
        item.tried.add(brokerId);
        item.attempts++;
        const eligible = opts.getEligibleBrokers(item.job);
        const untried = eligible.some((e) => !item.tried.has(e.brokerId));
        if (untried && item.attempts <= eligible.length) {
          brokerTrafficController.recordFailover(brokerId);
          pending.push(item);
        } else {
          st.failed++;
          failed++;
          opts.onJobDone?.(item.job, res, brokerId);
        }
      }
      opts.onStats?.(snapshot());
    }
  };

  const tasks: Promise<void>[] = [];
  for (const brokerId of allBrokerIds) {
    for (let w = 0; w < concurrency; w++) {
      tasks.push(worker(brokerId));
    }
  }
  await Promise.all(tasks);

  return { completed, failed, rateLimitedEvents, byBroker: snapshot() };
}
