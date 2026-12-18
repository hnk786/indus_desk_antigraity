import assert from 'node:assert/strict';
import test from 'node:test';
import type { ChartOhlcvBar } from '../../src/types/market.ts';
import { computeAltronOverlay, normalizeAltronParams } from '../engines/altronEngine.ts';
import { buildBackfillMtfBundle } from './altronOptionHistoryService.ts';

function makeDayBars(dateIst: string, startPrice: number, trendPerBar: number): ChartOhlcvBar[] {
  const bars: ChartOhlcvBar[] = [];
  // 09:15 IST = 03:45 UTC
  const baseMs = Date.parse(`${dateIst}T03:45:00Z`);
  let price = startPrice;
  for (let i = 0; i < 25; i++) {
    const open = price;
    const close = price + trendPerBar;
    bars.push({
      timestamp: baseMs + i * 15 * 60_000,
      open,
      high: Math.max(open, close) + 0.5,
      low: Math.min(open, close) - 0.5,
      close,
      volume: 100_000 + i * 1000,
    });
    price = close;
  }
  return bars;
}

test('buildBackfillMtfBundle produces a valid AltronMtfBundle without throwing inside computeAltronOverlay', () => {
  const bars = [
    ...makeDayBars('2026-12-16', 1000, 0.2),
    ...makeDayBars('2026-12-17', 1005, 1.5),
  ];
  const params = normalizeAltronParams({});
  const bundle = buildBackfillMtfBundle('RELIANCE', bars, params.stFactor, params.stLen);

  assert.equal(bundle.symbol, 'RELIANCE');
  assert.ok(Array.isArray(bundle.tf15m) && bundle.tf15m.length > 0);
  assert.ok(Array.isArray(bundle.tf1h) && bundle.tf1h.length > 0);
  assert.ok(Array.isArray(bundle.tf4h) && bundle.tf4h.length > 0);
  assert.ok(Array.isArray(bundle.tf1d) && bundle.tf1d.length > 0);
  assert.ok(Array.isArray(bundle.advMacd1h) && bundle.advMacd1h.length > 0);

  const res = computeAltronOverlay(bars, bundle, params, { symbol: 'RELIANCE' });
  assert.ok(res.hud !== null);
  assert.ok(Array.isArray(res.hud!.secondCloseLog));
});
