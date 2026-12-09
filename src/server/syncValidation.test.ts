import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSeedDataset } from '../data/seedDataset';
import { applyStockPatches, validateSyncPayload, verifySyncSecret } from './syncValidation';

test('verifySyncSecret rejects missing, short, or mismatched secrets', () => {
  assert.equal(verifySyncSecret(undefined, 'super-secret-token'), false);
  assert.equal(verifySyncSecret('short', 'short'), false);
  assert.equal(verifySyncSecret('wrong-secret-token', 'super-secret-token'), false);
  assert.equal(verifySyncSecret('super-secret-token', 'super-secret-token'), true);
});

test('validateSyncPayload accepts valid patches and rejects malformed inputs', () => {
  const valid = validateSyncPayload({
    asOfDate: '25 Nov 2026',
    stocks: [{ ticker: 'TCS', cmp: 4310.5, change1dPct: 1.9, deliveryPct: 70.2 }],
  });
  assert.equal(valid.valid, true);
  assert.equal(valid.stockPatches.length, 1);

  const invalidTicker = validateSyncPayload({
    stocks: [{ ticker: '../bad', cmp: 100 }],
  });
  assert.equal(invalidTicker.valid, false);

  const invalidCmp = validateSyncPayload({
    stocks: [{ ticker: 'TCS', cmp: -10 }],
  });
  assert.equal(invalidCmp.valid, false);
});

test('applyStockPatches updates stock prices and recomputes DMA flags', () => {
  const ds = buildSeedDataset();
  const updated = applyStockPatches(ds.stocks, [{ ticker: 'WIPRO', cmp: 580 }]);
  const wipro = updated.find((s) => s.ticker === 'WIPRO');
  assert.ok(wipro);
  assert.equal(wipro.cmp, 580);
  assert.equal(wipro.above50Dma, true);
  assert.equal(wipro.above200Dma, true);
});
