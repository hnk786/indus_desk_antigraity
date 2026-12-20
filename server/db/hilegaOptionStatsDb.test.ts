import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  computeHmOptionSummary,
  listHmExpirySeries,
  listHmOptionSignalsForSeries,
  resetHmOptionStatsDbForTests,
  upsertHmExpirySeries,
  upsertHmOptionSignals,
} from './hilegaOptionStatsDb.ts';

test('hilegaOptionStatsDb persists expiry series, signals, and computes summary stats', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hm-opt-db-'));
  const dbPath = path.join(tmpDir, 'hm_option_stats.db');
  resetHmOptionStatsDbForTests();

  try {
    upsertHmExpirySeries(
      {
        seriesId: 'NSE_STK_2026-12-29',
        expiryDateIst: '2026-12-29',
        prevExpiryDateIst: '2026-11-24',
        firstTradingDayIst: '2026-11-25',
        endDateIst: '2026-12-20',
        tradingDaysCount: 18,
        updatedAtIso: new Date().toISOString(),
      },
      dbPath
    );

    upsertHmOptionSignals(
      [
        {
          seriesId: 'NSE_STK_2026-12-29',
          tradingDateIst: '2026-12-18',
          ticker: 'RELIANCE',
          style: 'SWING',
          signal: 'BOTTOM_REVERSAL_BUY',
          side: 'LONG',
          optionType: 'CE',
          stars: 6,
          strike: 1300,
          expiry: '2026-12-29',
          tradingSymbol: 'RELIANCE26DEC1300CE',
          entryTimeIst: '09:30',
          entrySpotPrice: 1298,
          entryOptionPrice: 40,
          maxSameDayHighAfter: 50,
          maxSameDayGainPct: 25,
          hit10: true,
          hit20: true,
          hit30: false,
          dayClosePrice: 46,
          dayCloseGainPct: 15,
          dataSource: 'BROKER_LIVE',
          recordedAtIso: new Date().toISOString(),
        },
        {
          seriesId: 'NSE_STK_2026-12-29',
          tradingDateIst: '2026-12-18',
          ticker: 'INFY',
          style: 'SWING',
          signal: 'TOP_REVERSAL_SHORT',
          side: 'SHORT',
          optionType: 'PE',
          stars: 5,
          strike: 1800,
          expiry: '2026-12-29',
          tradingSymbol: 'INFY26DEC1800PE',
          entryTimeIst: '10:00',
          entrySpotPrice: 1802,
          entryOptionPrice: 30,
          maxSameDayHighAfter: 31.5,
          maxSameDayGainPct: 5,
          hit10: false,
          hit20: false,
          hit30: false,
          dayClosePrice: 28.5,
          dayCloseGainPct: -5,
          dataSource: 'BROKER_LIVE',
          recordedAtIso: new Date().toISOString(),
        },
      ],
      dbPath
    );

    const series = listHmExpirySeries(dbPath);
    assert.equal(series.length, 1);

    const rows = listHmOptionSignalsForSeries('NSE_STK_2026-12-29', dbPath);
    assert.equal(rows.length, 2);

    const { cumulative, dailySummaries } = computeHmOptionSummary(rows);
    assert.equal(cumulative.totalSetups, 2);
    assert.equal(cumulative.evaluatedCount, 2);
    assert.equal(cumulative.hit10RatePct, 50);
    assert.equal(cumulative.hit20RatePct, 50);
    assert.equal(cumulative.ceHit10RatePct, 100);
    assert.equal(cumulative.peHit10RatePct, 0);
    assert.equal(dailySummaries.length, 1);
  } finally {
    resetHmOptionStatsDbForTests();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
