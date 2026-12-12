import assert from 'node:assert/strict';
import test from 'node:test';
import {
  computeDerivativesPositioningPulse,
  computeMarketBreadthInternals,
} from './breadthAndDerivativesEngine.ts';
import type { FiiDiiSession, StockRecord } from '../../src/types/market.ts';

test('computes Nifty 500 breadth internals and classifies STRONG_BULL vs CAPITULATION', () => {
  const bullStocks = Array.from({ length: 10 }, (_, i) => ({
    ticker: `S${i}`,
    cmp: 100,
    change1dPct: i < 8 ? 1.5 : -0.4,
    above50Dma: i < 8,
    above200Dma: i < 8,
    high52w: 102,
    low52w: 60,
  })) as unknown as StockRecord[];

  const bull = computeMarketBreadthInternals(bullStocks);
  assert.equal(bull.above50DmaPct, 80);
  assert.equal(bull.above200DmaPct, 80);
  assert.equal(bull.near52wHighCount, 10);
  assert.equal(bull.regime, 'STRONG_BULL');

  const bearStocks = Array.from({ length: 10 }, (_, i) => ({
    ticker: `B${i}`,
    cmp: 61,
    change1dPct: -1.8,
    above50Dma: i === 0,
    above200Dma: i === 0,
    high52w: 110,
    low52w: 60,
  })) as unknown as StockRecord[];

  const bear = computeMarketBreadthInternals(bearStocks);
  assert.equal(bear.above50DmaPct, 10);
  assert.equal(bear.regime, 'CAPITULATION');
});

test('computes FII derivatives positioning pulse accurately', () => {
  const flows: FiiDiiSession[] = [
    {
      date: '2026-12-12',
      label: '12 Dec',
      fiiNetCr: 1200,
      diiNetCr: 800,
      totalNetCr: 2000,
      niftyClose: 24500,
      fiiIndexFutCr: 950,
      fiiIndexOptCr: -300,
      fiiStockFutCr: 620,
      fiiStockOptCr: 110,
    },
  ];
  const pulse = computeDerivativesPositioningPulse(flows);
  assert.ok(pulse);
  assert.equal(pulse.netFiiDerivCr, 1570);
  assert.equal(pulse.stance, 'RISK_ON_BULLISH');
});
