import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveHilegaTimeframePair } from './hilegaMilegaService.ts';
import { evaluateHm7StarSetup } from '../engines/hilegaStarEngine.ts';
import type { OhlcvBar } from '../engines/hilegaMilegaEngine.ts';

function makeBars(count: number, startPrice: number): OhlcvBar[] {
  const out: OhlcvBar[] = [];
  const baseMs = Date.parse('2026-12-01T03:45:00Z');
  let p = startPrice;
  for (let i = 0; i < count; i++) {
    const c = p + 0.5;
    out.push({
      time: Math.floor((baseMs + i * 3600_000) / 1000),
      timestamp: baseMs + i * 3600_000,
      open: p,
      high: c + 0.3,
      low: p - 0.3,
      close: c,
      volume: 100_000,
    });
    p = c;
  }
  return out;
}

test('resolveHilegaTimeframePair always honors requested timeframe and assigns HTF ladder', () => {
  assert.deepEqual(resolveHilegaTimeframePair('5m'), { mainTf: '5m', htfTf: '15m' });
  assert.deepEqual(resolveHilegaTimeframePair('15m'), { mainTf: '15m', htfTf: '1h' });
  assert.deepEqual(resolveHilegaTimeframePair('1h'), { mainTf: '1h', htfTf: '1d' });
  assert.deepEqual(resolveHilegaTimeframePair('1d'), { mainTf: '1d', htfTf: '1w' });
  assert.deepEqual(resolveHilegaTimeframePair('1w'), { mainTf: '1w', htfTf: '1M' });
  assert.deepEqual(resolveHilegaTimeframePair('1M'), { mainTf: '1M', htfTf: '1w' });
});

test('evaluateHm7StarSetup respects mainTimeframeLabel and htfTimeframeLabel overrides', () => {
  const res = evaluateHm7StarSetup({
    style: 'SWING',
    mainBars: makeBars(60, 100),
    htfBars: makeBars(40, 100),
    mainTimeframeLabel: '1h',
    htfTimeframeLabel: '1d',
  });
  assert.equal(res.mainTimeframe, '1h');
  assert.equal(res.htfTimeframe, '1d');
});
