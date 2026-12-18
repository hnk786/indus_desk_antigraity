import assert from 'node:assert/strict';
import test from 'node:test';
import { AltronOptionStatsDb } from './altronOptionStatsDb.ts';

test('AltronOptionStatsDb persists series, deduplicates upserts, recomputes dynamic stats, and exports CSV', () => {
  const db = new AltronOptionStatsDb(':memory:');
  try {
    db.upsertExpirySeries({
      seriesId: 'NSE_STK_2026-12-29',
      expiryDateIst: '2026-12-29',
      prevExpiryDateIst: '2026-11-23',
      firstTradingDayIst: '2026-11-25',
    });

    assert.equal(db.listExpirySeries().length, 1);

    db.upsertDailyOptionSignals([
      {
        seriesId: 'NSE_STK_2026-12-29',
        tradeDateIst: '2026-12-17',
        ticker: 'RELIANCE',
        sector: 'Energy',
        orbSide: 'LONG',
        orbStars: 6,
        orbSignalState: 'ENTRY',
        secondCloseTimeIst: '10:15',
        secondCloseSpot: 1300,
        optionType: 'CE',
        strike: 1300,
        expiryDateIst: '2026-12-29',
        entryOptionPrice: 40,
        maxSameDayHighAfter: 50,
        maxSameDayGainPct: 25,
        hit10: true,
        hit20: true,
        hit30: false,
        dayClosePrice: 46,
        dayCloseTimeIst: '15:15',
        dayCloseGainPct: 15,
        dataSource: 'UPSTOX_LIVE',
        status: 'EVALUATED',
      },
      {
        seriesId: 'NSE_STK_2026-12-29',
        tradeDateIst: '2026-12-18',
        ticker: 'TCS',
        sector: 'IT',
        orbSide: 'SHORT',
        orbStars: 5,
        orbSignalState: '2ND_CLOSE',
        secondCloseTimeIst: '11:00',
        secondCloseSpot: 2500,
        optionType: 'PE',
        strike: 2500,
        expiryDateIst: '2026-12-29',
        entryOptionPrice: 60,
        maxSameDayHighAfter: 63,
        maxSameDayGainPct: 5,
        hit10: false,
        hit20: false,
        hit30: false,
        dayClosePrice: 54,
        dayCloseTimeIst: '15:15',
        dayCloseGainPct: -10,
        dataSource: 'UPSTOX_LIVE',
        status: 'EVALUATED',
      },
    ]);

    // Idempotent re-upsert does not duplicate rows
    db.upsertDailyOptionSignals([
      {
        seriesId: 'NSE_STK_2026-12-29',
        tradeDateIst: '2026-12-17',
        ticker: 'RELIANCE',
        sector: 'Energy',
        orbSide: 'LONG',
        orbStars: 7,
        orbSignalState: 'ENTRY',
        secondCloseTimeIst: '10:15',
        secondCloseSpot: 1300,
        optionType: 'CE',
        strike: 1300,
        expiryDateIst: '2026-12-29',
        entryOptionPrice: 40,
        maxSameDayHighAfter: 54,
        maxSameDayGainPct: 35,
        hit10: true,
        hit20: true,
        hit30: true,
        dayClosePrice: 48,
        dayCloseTimeIst: '15:15',
        dayCloseGainPct: 20,
        dataSource: 'UPSTOX_LIVE',
        status: 'EVALUATED',
      },
    ]);

    const all = db.queryDynamicDailySummaries({
      seriesId: 'NSE_STK_2026-12-29',
      thresholds: [10, 20, 30],
    });
    assert.equal(all.cumulative.tradingDays, 2);
    assert.equal(all.cumulative.evaluatedSetups, 2);
    assert.equal(all.cumulative.hit1Count, 1);
    assert.equal(all.cumulative.hit3Count, 1);
    assert.equal(all.cumulative.hit1Pct, 50);
    assert.equal(all.cumulative.ceHit3Pct, 100);
    assert.equal(all.cumulative.peHit1Pct, 0);

    // Dynamic filter by minStars=6
    const stars6 = db.queryDynamicDailySummaries({
      seriesId: 'NSE_STK_2026-12-29',
      minStars: 6,
      thresholds: [10, 20, 30],
    });
    assert.equal(stars6.cumulative.evaluatedSetups, 1);
    assert.equal(stars6.cumulative.hit3Pct, 100);

    // Custom threshold [5, 15, 25]
    const custom = db.queryDynamicDailySummaries({
      seriesId: 'NSE_STK_2026-12-29',
      thresholds: [5, 15, 25],
    });
    assert.equal(custom.cumulative.hit1Pct, 100); // both 35% and 5% >= 5%

    // Backfill job persistence
    db.upsertBackfillJob({
      seriesId: 'NSE_STK_2026-12-29',
      tradeDateIst: '2026-12-18',
      status: 'DONE',
      tickersTotal: 200,
      tickersDone: 200,
      signalsFound: 14,
      errorText: null,
    });
    assert.equal(db.getBackfillJobs('NSE_STK_2026-12-29')[0].status, 'DONE');

    const csv = db.exportSeriesSignalsToCsv('NSE_STK_2026-12-29');
    assert.ok(csv.includes('Series ID,Trade Date IST'));
    assert.ok(csv.includes('RELIANCE'));
    assert.ok(csv.includes('TCS'));
    assert.equal(db.hasEvaluatedSignal('2026-12-17', 'RELIANCE', 'LONG', '10:15'), true);
    assert.equal(db.hasEvaluatedSignal('2026-12-17', 'RELIANCE', 'SHORT', '10:15'), false);
  } finally {
    db.close();
  }
});
