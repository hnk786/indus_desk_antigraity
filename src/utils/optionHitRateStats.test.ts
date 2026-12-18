import assert from 'node:assert/strict';
import test from 'node:test';
import {
  computeDynamicOptionHitRates,
  makeOptionTelemetryKey,
  type OptionTelemetryKeyed,
  type OrbFilterableRowRef,
} from './optionHitRateStats.ts';

function mkRow(patch: Partial<OrbFilterableRowRef> & { ticker: string }): OrbFilterableRowRef {
  return {
    sector: 'IT',
    orbSide: 'LONG',
    orbSignalState: '2ND_CLOSE',
    last2CloseDateIst: '2026-12-18',
    last2CloseTimeIst: '11:15',
    last2CloseSpotPrice: 1000,
    entry: 1000,
    cmp: 1010,
    ...patch,
  };
}

function mkOpt(patch: Partial<OptionTelemetryKeyed> & { ticker: string }): OptionTelemetryKeyed {
  return {
    optionType: 'CE',
    entryOptionPrice: 50,
    maxSameDayGainPct: 0,
    dayCloseGainPct: 0,
    dayClosePrice: 50,
    secondCloseDateIst: '2026-12-18',
    secondCloseTimeIst: '11:15',
    ...patch,
  };
}

test('computeDynamicOptionHitRates recalculates dynamically by filter slice, CE vs PE, and sector', () => {
  const r1 = mkRow({ ticker: 'TCS', sector: 'IT', orbSide: 'LONG' });
  const r2 = mkRow({ ticker: 'SBIN', sector: 'Banks', orbSide: 'SHORT' });
  const r3 = mkRow({ ticker: 'INFY', sector: 'IT', orbSide: 'LONG' });

  const map: Record<string, OptionTelemetryKeyed> = {
    [makeOptionTelemetryKey(r1)]: mkOpt({ ticker: 'TCS', optionType: 'CE', maxSameDayGainPct: 24, dayCloseGainPct: 12 }),
    [makeOptionTelemetryKey(r2)]: mkOpt({ ticker: 'SBIN', optionType: 'PE', maxSameDayGainPct: 8, dayCloseGainPct: -5 }),
    [makeOptionTelemetryKey(r3)]: mkOpt({ ticker: 'INFY', optionType: 'CE', maxSameDayGainPct: 35, dayCloseGainPct: 18 }),
  };

  // All 3 rows at [10, 20, 30]
  const all = computeDynamicOptionHitRates([r1, r2, r3], map, [10, 20, 30]);
  assert.equal(all.loadedCount, 3);
  assert.equal(all.combined.h1, 2);
  assert.equal(all.combined.p1, 67);
  assert.equal(all.combined.h2, 2);
  assert.equal(all.combined.h3, 1);
  assert.equal(all.ce.total, 2);
  assert.equal(all.ce.p1, 100);
  assert.equal(all.pe.total, 1);
  assert.equal(all.pe.p1, 0);
  assert.equal(all.combined.dayCloseWins, 2);
  assert.equal(all.combined.dayCloseWinRatePct, 67);
  assert.equal(all.bySector.get('IT')?.p2, 100);
  assert.equal(all.bySector.get('Banks')?.p1, 0);

  // Filtered to SHORT only
  const shortOnly = computeDynamicOptionHitRates([r2], map, [10, 20, 30]);
  assert.equal(shortOnly.loadedCount, 1);
  assert.equal(shortOnly.combined.p1, 0);

  // Dynamic thresholds [5, 15, 25] instantly change results
  const custom = computeDynamicOptionHitRates([r1, r2, r3], map, [5, 15, 25]);
  assert.equal(custom.combined.h1, 3);
  assert.equal(custom.combined.p1, 100);
  assert.equal(custom.combined.h3, 1);
});

test('composite key prevents reversed-signal stale telemetry leakage', () => {
  const oldShort = mkRow({ ticker: 'RELIANCE', orbSide: 'SHORT' });
  const newLong = mkRow({ ticker: 'RELIANCE', orbSide: 'LONG' });
  const map: Record<string, OptionTelemetryKeyed> = {
    [makeOptionTelemetryKey(oldShort)]: mkOpt({ ticker: 'RELIANCE', optionType: 'PE', maxSameDayGainPct: 40, dayCloseGainPct: 20 }),
  };

  const res = computeDynamicOptionHitRates([newLong], map, [10, 20, 30]);
  assert.equal(res.eligibleCount, 1);
  assert.equal(res.loadedCount, 0);
  assert.equal(res.pendingCount, 1);
  assert.equal(res.combined.p1, 0);
});

test('empty rows produce safe zeroed metrics without NaN', () => {
  const res = computeDynamicOptionHitRates([], {}, [10, 20, 30]);
  assert.equal(res.combined.total, 0);
  assert.equal(res.combined.p1, 0);
  assert.equal(res.combined.avgMaxGainPct, 0);
  assert.equal(res.combined.dayCloseWinRatePct, 0);
});
