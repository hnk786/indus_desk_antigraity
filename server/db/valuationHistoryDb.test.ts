import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeEmpiricalPercentile,
  MIN_REAL_VALUATION_MONTHS,
  ValuationHistoryDb,
  type ValuationMonthlyRow,
} from './valuationHistoryDb.ts';

function makeMonthlyRows(ticker: string, count: number, startPe = 15): ValuationMonthlyRow[] {
  const rows: ValuationMonthlyRow[] = [];
  for (let i = 0; i < count; i++) {
    const year = 2020 + Math.floor(i / 12);
    const month = String((i % 12) + 1).padStart(2, '0');
    const pe = startPe + i * 0.5;
    rows.push({
      ticker,
      monthKey: `${year}-${month}`,
      cmp: 1000 + i * 20,
      trailingPe: pe,
      pbRatio: 2.0 + i * 0.05,
      earningsYieldPct: Number(((1 / pe) * 100).toFixed(2)),
      source: 'REAL_BACKFILL',
    });
  }
  return rows;
}

test('ValuationHistoryDb returns INSUFFICIENT_HISTORY when fewer than 24 real months exist (zero synthetic fallback)', () => {
  const db = new ValuationHistoryDb(':memory:');
  db.upsertRows(makeMonthlyRows('NEWIPO', MIN_REAL_VALUATION_MONTHS - 4));

  const res = db.getRealPercentiles('NEWIPO', 25, 3.5);
  assert.equal(res.available, false);
  assert.equal(res.source, 'INSUFFICIENT_HISTORY');
  assert.equal(res.pePercentile, null);
  assert.equal(res.pbPercentile, null);
  assert.equal(res.sampleMonths, MIN_REAL_VALUATION_MONTHS - 4);
  db.close();
});

test('ValuationHistoryDb persists idempotently and computes accurate empirical percentiles', () => {
  const db = new ValuationHistoryDb(':memory:');
  const rows = makeMonthlyRows('HDFCBANK', 36, 14);
  db.upsertRows(rows);
  // Upsert same keys again — count must stay 36
  db.upsertRows(rows.slice(0, 10));

  const hist = db.getHistory('HDFCBANK', 120);
  assert.equal(hist.length, 36);

  const high = db.getRealPercentiles('HDFCBANK', 35, 4.5);
  assert.equal(high.available, true);
  assert.equal(high.source, 'REAL_BACKFILL');
  assert.equal(high.sampleMonths, 36);
  assert.ok((high.pePercentile ?? 0) >= 95);
  assert.ok((high.pbPercentile ?? 0) >= 95);
  assert.ok(high.peMedian !== null && high.peMedian > 20);

  const low = db.getRealPercentiles('HDFCBANK', 14.2, 2.02);
  assert.ok((low.pePercentile ?? 100) <= 10);
  assert.ok((low.pbPercentile ?? 100) <= 10);
  db.close();
});

test('computeEmpiricalPercentile returns null on invalid inputs or short series', () => {
  assert.equal(computeEmpiricalPercentile([10, 15, 20], 18), null);
  const longSeries = Array.from({ length: 30 }, (_, i) => 10 + i);
  assert.equal(computeEmpiricalPercentile(longSeries, null), null);
  assert.equal(computeEmpiricalPercentile(longSeries, 0), null);
  assert.equal(computeEmpiricalPercentile(longSeries, 39), 100);
});
