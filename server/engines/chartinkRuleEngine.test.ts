import test from 'node:test';
import assert from 'node:assert/strict';
import {
  cloneChartinkNode,
  formatChartinkGroup,
  moveChildInGroup,
  parseEnglishToChartinkGroup,
  type ChartinkGroup,
} from '../../shared/chartinkRuleTypes.ts';
import {
  backtestChartinkRule,
  evaluateChartinkGroup,
  type SimpleOhlcvBar,
} from './chartinkRuleEngine.ts';

function makeTrendingBars(count: number, start = 100, step = 1.5): SimpleOhlcvBar[] {
  const out: SimpleOhlcvBar[] = [];
  const baseMs = Date.parse('2026-06-01T09:15:00Z');
  for (let i = 0; i < count; i++) {
    const close = start + i * step;
    out.push({
      tsMs: baseMs + i * 86_400_000,
      open: close - 0.5,
      high: close + 1,
      low: close - 1,
      close,
      volume: i === count - 1 ? 500000 : 100000,
    });
  }
  return out;
}

test('evaluateChartinkGroup supports price vs EMA, volume multiplier, and RSI', () => {
  const bars = makeTrendingBars(80, 100, 1.2);
  const group: ChartinkGroup = {
    type: 'group',
    id: 'g1',
    mode: 'ALL',
    children: [
      {
        type: 'clause',
        id: 'c1',
        left: { kind: 'close', timeframe: '1d', offset: 0 },
        op: 'gt',
        right: { kind: 'ema', timeframe: '1d', offset: 0, period: 20 },
      },
      {
        type: 'clause',
        id: 'c2',
        left: { kind: 'volume', timeframe: '1d', offset: 0 },
        op: 'gt',
        right: { kind: 'sma_vol', timeframe: '1d', offset: 0, period: 20, mult: 2 },
      },
    ],
  };

  const res = evaluateChartinkGroup(group, { '1d': bars });
  assert.equal(res.passed, true);
  assert.ok(res.volRatio20 !== null && res.volRatio20 > 3);
  assert.ok(res.rsi14 !== null && res.rsi14 > 90);
});

test('parseEnglishToChartinkGroup converts plain English scanner query into Chartink AST', () => {
  const g = parseEnglishToChartinkGroup('15m RSI crossed above 60 with volume 2x avg and close above ema 20');
  assert.equal(g.mode, 'ALL');
  assert.ok(g.children.length >= 3);
  const text = formatChartinkGroup(g);
  assert.ok(text.includes('RSI(14)'));
  assert.ok(text.includes('crossed above'));
  assert.ok(text.includes('2 ×'));
  assert.ok(text.includes('EMA(20)'));
});

test('backtestChartinkRule computes zero-lookahead trades, win rate, PF, and equity curve', () => {
  const bars = makeTrendingBars(120, 100, 1.5);
  const group: ChartinkGroup = {
    type: 'group',
    id: 'bt1',
    mode: 'ALL',
    children: [
      {
        type: 'clause',
        id: 'b1',
        left: { kind: 'close', timeframe: '1d', offset: 0 },
        op: 'gt',
        right: { kind: 'ema', timeframe: '1d', offset: 0, period: 20 },
      },
    ],
  };
  const bt = backtestChartinkRule({
    group,
    barsBySymbol: { TESTEQ: bars },
    bt: {
      timeframe: '1d',
      direction: 'LONG',
      targetPct: 5,
      slPct: 3,
      maxHoldBars: 10,
      lookbackBars: 60,
      costPct: 0.2,
    },
  });
  assert.equal(bt.ok, true);
  assert.ok(bt.totalTrades > 0);
  assert.equal(bt.winRatePct, 100);
  assert.ok(bt.equityCurve.length > 0);
});

test('v2 supports between/not_between ranges (including negatives), mute toggle, NONE mode, clone & reorder', () => {
  const bars = makeTrendingBars(80, 100, 1.0);
  const gRange: ChartinkGroup = {
    type: 'group',
    id: 'gr1',
    mode: 'ALL',
    children: [
      {
        type: 'clause',
        id: 'rng_macd',
        left: { kind: 'macd_line', timeframe: '1d', offset: 0 },
        op: 'between',
        right: { kind: 'number', timeframe: '1d', offset: 0, value: 0 },
        rangeMin: -20,
        rangeMax: 20,
      },
      {
        type: 'clause',
        id: 'muted_fail',
        left: { kind: 'rsi', timeframe: '1d', offset: 0, period: 14 },
        op: 'lt',
        right: { kind: 'number', timeframe: '1d', offset: 0, value: 10 },
        disabled: true,
      },
    ],
  };
  const funnel: Record<string, number> = {};
  const r1 = evaluateChartinkGroup(gRange, { '1d': bars }, funnel);
  assert.equal(r1.passed, true);
  assert.equal(funnel['rng_macd'], 1);
  assert.equal(funnel['muted_fail'], undefined);

  // NONE group negates matching child
  const gNone: ChartinkGroup = { ...gRange, mode: 'NONE' };
  assert.equal(evaluateChartinkGroup(gNone, { '1d': bars }).passed, false);

  // Deep clone produces fresh unique IDs
  const cloned = cloneChartinkNode(gRange);
  assert.notEqual(cloned.id, gRange.id);
  assert.notEqual(cloned.children[0].id, gRange.children[0].id);

  // Reorder moves child cleanly
  const moved = moveChildInGroup(gRange, 'muted_fail', 'up');
  assert.equal(moved.children[0].id, 'muted_fail');

  // English parser understands negative ranges
  const parsed = parseEnglishToChartinkGroup('rsi between 40 and 60 and macd between -20 and 20');
  const txt = formatChartinkGroup(parsed);
  assert.ok(txt.includes('between 40 and 60'));
  assert.ok(txt.includes('between -20 and 20'));
});
