import test from 'node:test';
import assert from 'node:assert/strict';
import { buildBuiltUpCycleFromSeries } from './builtUpCycleEngine.ts';

test('buildBuiltUpCycleFromSeries detects streaks, flips, true build-up, and market tilt', () => {
  const barsByTicker = new Map([
    [
      'INFY',
      [
        { dateIst: '2026-12-10', close: 100, oi: 1000, oiChgPct: null, basisPct: 0.1, tag: 'LONG_BUILDUP' },
        { dateIst: '2026-12-11', close: 102, oi: 1050, oiChgPct: 5, basisPct: 0.12, tag: 'LONG_BUILDUP' },
        { dateIst: '2026-12-12', close: 104, oi: 1120, oiChgPct: 6.7, basisPct: 0.15, tag: 'LONG_BUILDUP' },
        { dateIst: '2026-12-13', close: 107, oi: 1200, oiChgPct: 7.1, basisPct: 0.2, tag: 'LONG_BUILDUP' },
      ],
    ],
    [
      'TCS',
      [
        { dateIst: '2026-12-10', close: 200, oi: 1000, oiChgPct: null, basisPct: 0.1, tag: 'LONG_BUILDUP' },
        { dateIst: '2026-12-11', close: 202, oi: 1050, oiChgPct: 5, basisPct: 0.1, tag: 'LONG_BUILDUP' },
        { dateIst: '2026-12-12', close: 198, oi: 1100, oiChgPct: 4.8, basisPct: -0.05, tag: 'SHORT_BUILDUP' },
        { dateIst: '2026-12-13', close: 196, oi: 1080, oiChgPct: -1.8, basisPct: -0.1, tag: 'LONG_UNWINDING' },
      ],
    ],
  ]);
  const sectorByTicker = new Map([
    ['INFY', 'IT'],
    ['TCS', 'IT'],
  ]);
  const out = buildBuiltUpCycleFromSeries({ barsByTicker, sectorByTicker, windowDays: 5 });
  assert.equal(out.rows.length, 2);
  const infy = out.rows.find((r) => r.ticker === 'INFY')!;
  const tcs = out.rows.find((r) => r.ticker === 'TCS')!;
  assert.equal(infy.streakCount, 3);
  assert.equal(infy.isTrueBuildUp, true);
  assert.equal(infy.flippedToday, false);
  assert.equal(tcs.latestCode, 'LU');
  assert.equal(tcs.flippedToday, true);
  assert.equal(tcs.isTrueBuildUp, false);
  assert.equal(out.marketTilt.total, 2);
  assert.equal(out.sectorCycle[0].sector, 'IT');
});
