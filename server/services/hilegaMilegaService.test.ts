import test from 'node:test';
import assert from 'node:assert/strict';
import type { StockRecord } from '../../src/types/market.ts';
import {
  filterLiquidStocksForHm,
  findActiveSignalTriggerTimestamp,
  getStyleTimeframes,
  sortHilegaScanRows,
  stripSyntheticIntradayCloseBars,
  type HilegaMilegaScanRow,
} from './hilegaMilegaService.ts';
import type { HilegaMilegaBarPoint } from '../engines/hilegaMilegaEngine.ts';
import { normalizeHilegaUniverse } from './hilegaUniverseResolver.ts';

function makeStock(ticker: string, cmp: number): StockRecord {
  return {
    ticker,
    name: `${ticker} Ltd`,
    sector: 'IT',
    cmp,
  } as StockRecord;
}

function makeRow(overrides: Partial<HilegaMilegaScanRow>): HilegaMilegaScanRow {
  return {
    ticker: 'TEST',
    name: 'Test Ltd',
    sector: 'IT',
    cmp: 100,
    change1dPct: 1,
    vgmScore: 70,
    vgmGrade: 'B',
    timeframe: '1d',
    signal: 'NEUTRAL',
    score: 50,
    ...overrides,
  } as HilegaMilegaScanRow;
}

test('normalizeHilegaUniverse maps supported aliases cleanly', () => {
  assert.equal(normalizeHilegaUniverse('nifty50'), 'NIFTY50');
  assert.equal(normalizeHilegaUniverse('NIFTY_50'), 'NIFTY50');
  assert.equal(normalizeHilegaUniverse('fno'), 'FNO_ALL');
  assert.equal(normalizeHilegaUniverse('NIFTY_FNO'), 'FNO_ALL');
  assert.equal(normalizeHilegaUniverse('nifty500'), 'NIFTY_500');
  assert.equal(normalizeHilegaUniverse('NIFTY_500'), 'NIFTY_500');
  assert.equal(normalizeHilegaUniverse('entire_nse'), 'ALL_NSE');
  assert.equal(normalizeHilegaUniverse('ALL'), 'ALL_NSE');
  assert.equal(normalizeHilegaUniverse('something_else'), 'CUSTOM');
});

test('filterLiquidStocksForHm skips sub-₹10 names only when enabled', () => {
  const stocks = [
    makeStock('PENNY1', 4.5),
    makeStock('EDGE10', 10),
    makeStock('BLUECHIP', 2500),
    makeStock('ZEROCMP', 0),
  ];

  const off = filterLiquidStocksForHm(stocks, false);
  assert.equal(off.eligible.length, 4);
  assert.equal(off.skippedCount, 0);

  const on = filterLiquidStocksForHm(stocks, true);
  assert.equal(on.skippedCount, 1);
  assert.deepEqual(
    on.eligible.map((s) => s.ticker),
    ['EDGE10', 'BLUECHIP', 'ZEROCMP']
  );
});

test('sortHilegaScanRows prioritizes qualified 7-star rows, then active signals, then score', () => {
  const rows: HilegaMilegaScanRow[] = [
    makeRow({ ticker: 'NEUT_HI', signal: 'NEUTRAL', score: 95 }),
    makeRow({
      ticker: 'ACT_4',
      signal: 'BUY_ENTRY',
      score: 70,
      sevenStar: { qualified: false, finalStars: 4 } as HilegaMilegaScanRow['sevenStar'],
    }),
    makeRow({
      ticker: 'QUAL_5',
      signal: 'BUY_ENTRY',
      score: 65,
      sevenStar: { qualified: true, finalStars: 5 } as HilegaMilegaScanRow['sevenStar'],
    }),
    makeRow({
      ticker: 'QUAL_6',
      signal: 'BUY_ENTRY',
      score: 60,
      sevenStar: { qualified: true, finalStars: 6 } as HilegaMilegaScanRow['sevenStar'],
    }),
    makeRow({ ticker: 'SQUEEZE', signal: 'SQUEEZE_SKIP', score: 99 }),
  ];

  const sorted = sortHilegaScanRows(rows, 'SWING');
  assert.deepEqual(
    sorted.map((r) => r.ticker),
    ['QUAL_6', 'QUAL_5', 'ACT_4', 'SQUEEZE', 'NEUT_HI']
  );
});

test('getStyleTimeframes respects explicit timeframe instead of overriding by style', () => {
  assert.deepEqual(getStyleTimeframes('SWING', '15m'), { mainTf: '15m', htfTf: '1h' });
  assert.deepEqual(getStyleTimeframes('SWING', '1h'), { mainTf: '1h', htfTf: '1d' });
  assert.deepEqual(getStyleTimeframes('INTRADAY', '1h'), { mainTf: '1h', htfTf: '1d' });
  assert.deepEqual(getStyleTimeframes('POSITIONAL', '15m'), { mainTf: '15m', htfTf: '1h' });
  assert.deepEqual(getStyleTimeframes('INVESTMENT', '1d'), { mainTf: '1d', htfTf: '1w' });
  assert.deepEqual(getStyleTimeframes(undefined, '15m'), { mainTf: '15m', htfTf: null });
});

test('stripSyntheticIntradayCloseBars removes flat zero-volume 15:30 post-close ticks on intraday TFs only', () => {
  const istMs = (hh: number, mm: number) =>
    Date.UTC(2026, 11, 18, hh, mm, 0, 0) - 330 * 60_000;
  const realBars = Array.from({ length: 40 }, (_, i) => {
    const mins = 9 * 60 + 15 + (i % 24) * 15;
    return {
      timestamp: istMs(Math.floor(mins / 60), mins % 60),
      open: 100,
      high: 101,
      low: 99,
      close: 100.5,
      volume: 10000,
    };
  });
  const syntheticCloseTick = {
    timestamp: istMs(15, 30),
    open: 98,
    high: 98,
    low: 98,
    close: 98,
    volume: 0,
  };
  const withTick = [...realBars, syntheticCloseTick];

  assert.equal(stripSyntheticIntradayCloseBars(withTick, '15m').length, 40);
  assert.equal(stripSyntheticIntradayCloseBars(withTick, '1h').length, 40);
  assert.equal(stripSyntheticIntradayCloseBars(withTick, '5m').length, 40);
  assert.equal(stripSyntheticIntradayCloseBars(withTick, '1d').length, 41);

  // Real volume 15:30 bar with range is preserved
  const realRangeTick = { ...syntheticCloseTick, high: 99, volume: 5000 };
  assert.equal(stripSyntheticIntradayCloseBars([...realBars, realRangeTick], '15m').length, 41);
});

test('findActiveSignalTriggerTimestamp walks back to first contiguous bar of active signal', () => {
  const bars = [
    { timestamp: 1000 },
    { timestamp: 2000 },
    { timestamp: 3000 },
    { timestamp: 4000 },
    { timestamp: 5000 },
  ];
  const makePt = (sig: string) =>
    ({ snapshot: { signal: sig } }) as unknown as HilegaMilegaBarPoint;

  const activeRun = [
    makePt('NEUTRAL'),
    makePt('HIGH_BREAKOUT_LONG'),
    makePt('BUY_ENTRY'),
    makePt('BUY_ENTRY'),
    makePt('BUY_ENTRY'),
  ];
  assert.equal(findActiveSignalTriggerTimestamp(bars, activeRun), 3000);

  const neutralEnd = [
    makePt('BUY_ENTRY'),
    makePt('BUY_ENTRY'),
    makePt('NEUTRAL'),
    makePt('NEUTRAL'),
    makePt('NEUTRAL'),
  ];
  assert.equal(findActiveSignalTriggerTimestamp(bars, neutralEnd), 5000);
});
