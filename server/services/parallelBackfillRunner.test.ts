import assert from 'node:assert/strict';
import test from 'node:test';
import {
  clearBrokerPoolForTest,
  getEligibleBrokersForJob,
  getPoolStatusSafe,
  upsertBrokerSession,
} from './brokerSessionPool.ts';
import { runParallelBrokerBackfill } from './parallelBackfillRunner.ts';
import type { ConfiguredBrokerCredential } from './brokerTrafficController.ts';

function makeCred(id: 'UPSTOX' | 'FYERS' | 'FIVEPAISA'): ConfiguredBrokerCredential {
  return { brokerId: id, accessToken: `tok-${id}`, isPrimary: id === 'UPSTOX' };
}

test('brokerSessionPool stores UPSTOX/FYERS/FIVEPAISA, ignores DHAN, redacts secrets, and restricts expired jobs to UPSTOX', () => {
  clearBrokerPoolForTest();
  assert.equal(upsertBrokerSession({ brokerId: 'UPSTOX', accessToken: 'secret-upstox' }), true);
  assert.equal(upsertBrokerSession({ brokerId: 'FYERS', accessToken: 'secret-fyers' }), true);
  assert.equal(upsertBrokerSession({ brokerId: 'FIVEPAISA', accessToken: 'secret-5p' }), true);
  assert.equal(upsertBrokerSession({ brokerId: 'DHAN', accessToken: 'secret-dhan' }), false);

  const safe = getPoolStatusSafe();
  assert.equal(safe.connectedCount, 3);
  assert.equal(safe.totalSupported, 3);
  assert.equal(safe.combinedBulkReqPerMin, 70);
  assert.equal(JSON.stringify(safe).includes('secret-'), false);

  const activeEligible = getEligibleBrokersForJob({ isExpired: false });
  assert.equal(activeEligible.length, 3);

  const expiredEligible = getEligibleBrokersForJob({ isExpired: true });
  assert.deepEqual(expiredEligible.map((c) => c.brokerId), ['UPSTOX']);
});

test('runParallelBrokerBackfill fans out across 3 brokers faster than sequential', async () => {
  const brokers = [makeCred('UPSTOX'), makeCred('FYERS'), makeCred('FIVEPAISA')];
  const jobs = Array.from({ length: 18 }, (_, i) => ({ id: `SYM_${i}`, isExpired: false }));
  const t0 = Date.now();
  const out = await runParallelBrokerBackfill({
    jobs,
    stickyKey: (j) => j.id,
    getEligibleBrokers: () => brokers,
    execute: async () => {
      await new Promise((r) => setTimeout(r, 40));
      return { ok: true, barsWritten: 10 };
    },
    shouldStop: () => false,
    concurrencyPerBroker: 1,
    cooldownMsOn429: 200,
  });
  const elapsed = Date.now() - t0;
  assert.equal(out.completed, 18);
  assert.equal(out.failed, 0);
  assert.ok(elapsed < 480, `Expected parallel run < 480ms (sequential ~720ms), got ${elapsed}ms`);
});

test('HTTP 429 pauses only throttled broker while sibling brokers finish its queue', async () => {
  const brokers = [makeCred('UPSTOX'), makeCred('FYERS')];
  const jobs = Array.from({ length: 8 }, (_, i) => ({ id: `C_${i}` }));
  let upstoxCalls = 0;

  const out = await runParallelBrokerBackfill({
    jobs,
    stickyKey: (j) => j.id,
    getEligibleBrokers: () => brokers,
    execute: async (_job, cred) => {
      if (cred.brokerId === 'UPSTOX') {
        upstoxCalls++;
        return { ok: false, rateLimited: true, error: 'HTTP 429' };
      }
      await new Promise((r) => setTimeout(r, 15));
      return { ok: true, barsWritten: 5 };
    },
    shouldStop: () => false,
    concurrencyPerBroker: 1,
    cooldownMsOn429: 5000,
  });

  assert.equal(out.completed, 8);
  assert.equal(out.failed, 0);
  assert.ok(out.rateLimitedEvents >= 1);
  assert.equal(out.byBroker.FYERS.completed, 8);
  assert.ok(upstoxCalls <= 2, `Expected throttled UPSTOX to pause immediately, got ${upstoxCalls} calls`);
});

test('expired contract jobs route exclusively to UPSTOX', async () => {
  const brokers = [makeCred('UPSTOX'), makeCred('FYERS'), makeCred('FIVEPAISA')];
  const seen: string[] = [];
  const out = await runParallelBrokerBackfill({
    jobs: [{ id: 'EXP_1', isExpired: true }, { id: 'EXP_2', isExpired: true }],
    stickyKey: (j) => j.id,
    getEligibleBrokers: (j) => (j.isExpired ? [brokers[0]] : brokers),
    execute: async (_j, cred) => {
      seen.push(cred.brokerId);
      return { ok: true, barsWritten: 1 };
    },
    shouldStop: () => false,
    concurrencyPerBroker: 1,
  });
  assert.equal(out.completed, 2);
  assert.deepEqual(seen, ['UPSTOX', 'UPSTOX']);
});

test('contract-sticky routing assigns all intervals of the same contract to one broker', async () => {
  const brokers = [makeCred('UPSTOX'), makeCred('FYERS'), makeCred('FIVEPAISA')];
  const assigned = new Set<string>();
  const jobs = [
    { key: 'RELIANCE|2027-01-25', iv: '15m' },
    { key: 'RELIANCE|2027-01-25', iv: '1h' },
    { key: 'RELIANCE|2027-01-25', iv: '1d' },
  ];
  await runParallelBrokerBackfill({
    jobs,
    stickyKey: (j) => j.key,
    getEligibleBrokers: () => brokers,
    execute: async (_j, cred) => {
      assigned.add(cred.brokerId);
      await new Promise((r) => setTimeout(r, 20));
      return { ok: true, barsWritten: 1 };
    },
    shouldStop: () => false,
    concurrencyPerBroker: 2,
  });
  assert.equal(assigned.size, 1);
});
