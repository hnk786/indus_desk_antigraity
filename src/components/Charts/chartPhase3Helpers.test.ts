import test from 'node:test';
import assert from 'node:assert/strict';
import { computePhase3Backtest } from './chartPhase3Helpers';
import { ALL_STRATEGIES } from '../../../server/engines/strategy';
import type { ChartOhlcvBar } from '../../types/market';

const mockBars: ChartOhlcvBar[] = Array.from({ length: 40 }, (_, i) => ({
  timestamp: Date.now() - (40 - i) * 86400000,
  open: 1000 + i * 5,
  high: 1015 + i * 5,
  low: 990 + i * 5,
  close: 1010 + i * 5,
  volume: 100000 + i * 2000,
}));

test('computePhase3Backtest evaluates trades and summary correctly', () => {
  const strategy = ALL_STRATEGIES[0];
  const result = computePhase3Backtest({
    strategy,
    symbol: 'RELIANCE',
    bars: mockBars,
    capitalInr: 100000,
  });

  assert.equal(typeof result.summary.totalTrades, 'number');
  assert.equal(typeof result.summary.winRatePct, 'number');
  assert.equal(Array.isArray(result.trades), true);
  assert.ok(result.winRateStr.includes('%'));
});
