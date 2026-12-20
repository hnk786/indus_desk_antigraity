import assert from 'node:assert/strict';
import test from 'node:test';
import type { ChartOhlcvBar } from '../../src/types/market.ts';
import { runHilegaMultiTierBacktest } from './hilegaBacktester.ts';

function makeSyntheticBars(count: number, startPrice = 100): ChartOhlcvBar[] {
  const bars: ChartOhlcvBar[] = [];
  let price = startPrice;
  const startMs = Date.UTC(2025, 0, 2, 3, 45);
  for (let i = 0; i < count; i++) {
    const wave = Math.sin(i / 6) * 2.2 + Math.cos(i / 14) * 1.4;
    const open = price;
    const close = Math.max(20, open + wave + 0.15);
    const high = Math.max(open, close) + 1.2;
    const low = Math.min(open, close) - 1.1;
    bars.push({
      timestamp: startMs + i * 86_400_000,
      open: Number(open.toFixed(2)),
      high: Number(high.toFixed(2)),
      low: Number(low.toFixed(2)),
      close: Number(close.toFixed(2)),
      volume: 1_000_000 + (i % 7) * 120_000,
    });
    price = close;
  }
  return bars;
}

test('runHilegaMultiTierBacktest produces 4 star tiers and unique starAttribution keys (<= 7)', () => {
  const mainBars = makeSyntheticBars(180, 500);
  const htfBars = makeSyntheticBars(60, 420);

  const res = runHilegaMultiTierBacktest({
    stocks: [
      {
        ticker: 'TESTA',
        sector: 'IT',
        mainBars,
        htfBars,
        deliveryPct: 62,
        high52w: 650,
        low52w: 380,
        epsGrowthPct: 18,
        change1mPct: 5,
      },
      {
        ticker: 'TESTB',
        sector: 'Banking',
        mainBars: makeSyntheticBars(180, 1200),
        htfBars: makeSyntheticBars(60, 1050),
        deliveryPct: 54,
        high52w: 1500,
        low52w: 980,
        epsGrowthPct: 14,
        change1mPct: 3,
      },
    ],
    style: 'SWING',
    mode: 'STATE_MACHINE',
    gateMode: 'STRICT_50',
    includeModeComparison: true,
  });

  assert.equal(res.symbolsTested, 2);
  assert.ok(res.tiers[7] && res.tiers[6] && res.tiers[5] && res.tiers[4]);
  assert.equal(res.modeComparison.length, 4);

  for (const tier of [7, 6, 5, 4] as const) {
    const keys = res.tiers[tier].starAttribution.map((r) => r.starKey);
    const unique = new Set(keys);
    assert.equal(unique.size, keys.length, `Duplicate starKey found in tier ${tier}: ${keys.join(',')}`);
    assert.ok(keys.length <= 7, `Expected <= 7 starAttribution rows, got ${keys.length}`);
  }
});
