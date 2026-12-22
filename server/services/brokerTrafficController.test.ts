import assert from 'node:assert/strict';
import test from 'node:test';
import {
  BrokerTrafficController,
  extractConfiguredBrokers,
} from './brokerTrafficController.ts';

test('BrokerTrafficController coalesces identical concurrent requests into one call', async () => {
  const tc = new BrokerTrafficController();
  let calls = 0;
  const work = async () => {
    calls++;
    await new Promise((r) => setTimeout(r, 30));
    return 42;
  };
  const [a, b, c] = await Promise.all([
    tc.coalesce('RELIANCE|1d', work),
    tc.coalesce('RELIANCE|1d', work),
    tc.coalesce('RELIANCE|1d', work),
  ]);
  assert.equal(calls, 1);
  assert.equal(a.value, 42);
  assert.equal(b.value, 42);
  assert.equal(c.value, 42);
  assert.equal(tc.getStatus().savings.coalescedHits, 2);
});

test('BrokerTrafficController routes away from 429-cooled broker and load-balances across healthy brokers', async () => {
  const tc = new BrokerTrafficController({
    FYERS: { safeSpacingMs: 0, baseCooldownMs: 60_000 },
    UPSTOX: { safeSpacingMs: 0 },
    FIVEPAISA: { safeSpacingMs: 0 },
  });

  const configured = extractConfiguredBrokers({
    brokerId: 'FYERS',
    apiKey: 'APP-100',
    accessToken: 'tok1',
    dataBrokerId: 'FIVEPAISA',
    dataAccessToken: 'tok2',
  });
  assert.equal(configured.length, 2);

  // Initially FYERS (primary) ranks first
  const r1 = tc.rankBrokers(configured, 'BULK_SCAN');
  assert.equal(r1[0].brokerId, 'FYERS');

  // After FYERS hits 429, traffic immediately shifts to FIVEPAISA
  tc.record429('FYERS', '429 test');
  const r2 = tc.rankBrokers(configured, 'BULK_SCAN');
  assert.equal(r2.length, 1);
  assert.equal(r2[0].brokerId, 'FIVEPAISA');

  // Exponential backoff doubles on consecutive 429
  const cd2 = tc.record429('FYERS', '429 again');
  assert.equal(cd2, 120_000);
});

test('BrokerTrafficController enforces 80% soft cap for BULK_SCAN while keeping INTERACTIVE open', async () => {
  const tc = new BrokerTrafficController({
    FYERS: {
      safeSpacingMs: 0,
      dailyHardLimit: 10,
      softCapRatio: 0.8,
      perMinuteBulk: 100,
      perMinuteInteractive: 100,
    },
  });

  for (let i = 0; i < 8; i++) {
    const res = await tc.runWithLane('FYERS', 'BULK_SCAN', async () => i);
    assert.equal(res.ok, true);
  }

  // 9th bulk request hits 80% soft cap
  const bulkBlocked = await tc.runWithLane('FYERS', 'BULK_SCAN', async () => 99);
  assert.equal(bulkBlocked.ok, false);

  // Interactive request can still use reserved headroom (up to 95%)
  const interactiveAllowed = await tc.runWithLane('FYERS', 'INTERACTIVE', async () => 100);
  assert.equal(interactiveAllowed.ok, true);
});
