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

    // Passive update with orbStars=0 and NO_OPTION_DATA must NOT clobber existing EVALUATED row or orbStars=7
    db.upsertDailyOptionSignals([
      {
        seriesId: 'NSE_STK_2026-12-29',
        tradeDateIst: '2026-12-17',
        ticker: 'RELIANCE',
        sector: 'Energy',
        orbSide: 'LONG',
        orbStars: 0,
        orbSignalState: '2ND_CLOSE',
        secondCloseTimeIst: '10:15',
        secondCloseSpot: 1300,
        optionType: 'CE',
        strike: 1300,
        expiryDateIst: '2026-12-29',
        entryOptionPrice: null,
        maxSameDayHighAfter: null,
        maxSameDayGainPct: null,
        hit10: false,
        hit20: false,
        hit30: false,
        dayClosePrice: null,
        dayCloseTimeIst: null,
        dayCloseGainPct: null,
        dataSource: null,
        status: 'NO_OPTION_DATA',
      },
    ]);
    const preserved = db.queryDailySignals({
      seriesId: 'NSE_STK_2026-12-29',
      dateIst: '2026-12-17',
      ticker: 'RELIANCE',
    });
    assert.equal(preserved.length, 1);
    assert.equal(preserved[0].status, 'EVALUATED');
    assert.equal(preserved[0].orbStars, 7);
    assert.equal(preserved[0].entryOptionPrice, 40);
  } finally {
    db.close();
  }
});

test('AltronOptionStatsDb returns all rows past 2000 in dynamic summaries and CSV export', () => {
  const db = new AltronOptionStatsDb(':memory:');
  try {
    db.upsertExpirySeries({
      seriesId: 'NSE_STK_2026-12-29',
      expiryDateIst: '2026-12-29',
      prevExpiryDateIst: '2026-11-23',
      firstTradingDayIst: '2026-11-25',
    });
    const batch = [];
    for (let day = 1; day <= 15; day++) {
      const dd = String(day).padStart(2, '0');
      for (let i = 0; i < 180; i++) {
        batch.push({
          seriesId: 'NSE_STK_2026-12-29',
          tradeDateIst: `2026-12-${dd}`,
          ticker: `SYM${i}`,
          sector: 'IT',
          orbSide: 'LONG' as const,
          orbStars: 6,
          orbSignalState: '2ND_CLOSE',
          secondCloseTimeIst: '10:15',
          secondCloseSpot: 100,
          optionType: 'CE' as const,
          strike: 100,
          expiryDateIst: '2026-12-29',
          hit10: false,
          hit20: false,
          hit30: false,
          status: 'NO_OPTION_DATA' as const,
        });
      }
    }
    db.upsertDailyOptionSignals(batch); // 2,700 rows across 15 days

    const sum = db.queryDynamicDailySummaries({ seriesId: 'NSE_STK_2026-12-29' });
    assert.equal(sum.cumulative.tradingDays, 15);
    assert.equal(sum.cumulative.totalFnoSetups, 2700);

    const csvLines = db.exportSeriesSignalsToCsv('NSE_STK_2026-12-29').trim().split('\n');
    assert.equal(csvLines.length - 1, 2700);
  } finally {
    db.close();
  }
});

test('AltronOptionStatsDb caches option bars persistently and groups missing contracts highest-reuse first', () => {
  const db = new AltronOptionStatsDb(':memory:');
  try {
    db.upsertExpirySeries({
      seriesId: 'NSE_STK_2026-12-29',
      expiryDateIst: '2026-12-29',
      prevExpiryDateIst: '2026-11-23',
      firstTradingDayIst: '2026-11-25',
    });

    db.upsertDailyOptionSignals([
      {
        seriesId: 'NSE_STK_2026-12-29',
        tradeDateIst: '2026-12-01',
        ticker: 'BDL',
        orbSide: 'SHORT',
        orbStars: 6,
        orbSignalState: '2ND_CLOSE',
        secondCloseTimeIst: '10:15',
        secondCloseSpot: 1120,
        optionType: 'PE',
        strike: 1120,
        expiryDateIst: '2026-12-29',
        hit10: false,
        hit20: false,
        hit30: false,
        status: 'NO_OPTION_DATA',
      },
      {
        seriesId: 'NSE_STK_2026-12-29',
        tradeDateIst: '2026-12-05',
        ticker: 'BDL',
        orbSide: 'SHORT',
        orbStars: 6,
        orbSignalState: '2ND_CLOSE',
        secondCloseTimeIst: '11:00',
        secondCloseSpot: 1118,
        optionType: 'PE',
        strike: 1120,
        expiryDateIst: '2026-12-29',
        hit10: false,
        hit20: false,
        hit30: false,
        status: 'NO_OPTION_DATA',
      },
      {
        seriesId: 'NSE_STK_2026-12-29',
        tradeDateIst: '2026-12-03',
        ticker: 'TCS',
        orbSide: 'LONG',
        orbStars: 5,
        orbSignalState: '2ND_CLOSE',
        secondCloseTimeIst: '10:30',
        secondCloseSpot: 4000,
        optionType: 'CE',
        strike: 4000,
        expiryDateIst: '2026-12-29',
        hit10: false,
        hit20: false,
        hit30: false,
        status: 'NO_OPTION_DATA',
      },
    ]);

    const missing = db.getMissingSignalContracts('NSE_STK_2026-12-29');
    assert.equal(missing.length, 2);
    assert.equal(missing[0].ticker, 'BDL');
    assert.equal(missing[0].daysCount, 2);
    assert.equal(missing[0].minDateIst, '2026-12-01');
    assert.equal(missing[0].maxDateIst, '2026-12-05');
    assert.equal(missing[1].ticker, 'TCS');

    db.upsertCachedOptionContractBars({
      contractKey: missing[0].contractKey,
      fromDateIst: '2026-12-01',
      toDateIst: '2026-12-05',
      dataSource: 'UPSTOX_LIVE',
      bars: [{ timestamp: 1796100000000, open: 50, high: 55, low: 48, close: 54, volume: 1000 }],
      status: 'OK',
    });
    const hit = db.getCachedOptionContractBars(missing[0].contractKey);
    assert.ok(hit !== null);
    assert.equal(hit!.status, 'OK');
    assert.equal(hit!.bars.length, 1);
    assert.equal(hit!.dataSource, 'UPSTOX_LIVE');
  } finally {
    db.close();
  }
});

test('option_contract_bars_cache isolates intervals, merges same-interval dates, and refuses EMPTY overwrites', async () => {
  const {
    buildOptionCacheKey,
    inferOptionBarsInterval,
    hasBarOnIstDate,
  } = await import('./altronOptionStatsDb.ts');

  const db = new AltronOptionStatsDb(':memory:');
  try {
    const k15 = buildOptionCacheKey('SWIGGY', 'PE', 205, '2026-12-29', '15m');
    const k1h = buildOptionCacheKey('SWIGGY', 'PE', 205, '2026-12-29', '1h');
    assert.equal(k15, 'SWIGGY|PE|205|2026-12-29');
    assert.equal(k1h, 'SWIGGY|PE|205|2026-12-29|1h');

    const istMs = (day: number, hh: number, mm: number) =>
      Date.UTC(2026, 11, day, hh, mm, 0, 0) - 330 * 60_000;

    const dec23Bars15m = [
      { timestamp: istMs(23, 9, 15), open: 3.0, high: 3.2, low: 2.8, close: 3.1, volume: 100 },
      { timestamp: istMs(23, 9, 30), open: 3.1, high: 3.3, low: 3.0, close: 3.05, volume: 120 },
    ];
    const dec24Bars15m = [
      { timestamp: istMs(24, 9, 15), open: 2.9, high: 3.56, low: 2.5, close: 2.52, volume: 90 },
      { timestamp: istMs(24, 9, 30), open: 2.52, high: 2.7, low: 2.4, close: 2.64, volume: 80 },
    ];
    const dec24Bars1h = [
      { timestamp: istMs(24, 9, 15), open: 3.2, high: 3.56, low: 1.62, close: 2.52, volume: 500 },
      { timestamp: istMs(24, 10, 15), open: 2.59, high: 2.74, low: 1.64, close: 2.08, volume: 400 },
    ];

    db.upsertCachedOptionContractBars({
      contractKey: k15,
      fromDateIst: '2026-12-23',
      toDateIst: '2026-12-23',
      dataSource: 'UPSTOX_LIVE',
      bars: dec23Bars15m,
      status: 'OK',
    });
    // Upserting 2026-12-24 15m bars merges with 2026-12-23 instead of overwriting it.
    db.upsertCachedOptionContractBars({
      contractKey: k15,
      fromDateIst: '2026-12-24',
      toDateIst: '2026-12-24',
      dataSource: 'UPSTOX_LIVE',
      bars: dec24Bars15m,
      status: 'OK',
    });
    // Upserting 1h bars uses the isolated |1h key and leaves 15m intact.
    db.upsertCachedOptionContractBars({
      contractKey: k1h,
      fromDateIst: '2026-12-24',
      toDateIst: '2026-12-24',
      dataSource: 'UPSTOX_LIVE',
      bars: dec24Bars1h,
      status: 'OK',
    });
    // EMPTY probe must never wipe valid OK bars.
    db.upsertCachedOptionContractBars({
      contractKey: k15,
      fromDateIst: '2026-12-23',
      toDateIst: '2026-12-24',
      dataSource: null,
      bars: [],
      status: 'EMPTY',
    });

    const got15 = db.getCachedOptionContractBars(k15)!;
    const got1h = db.getCachedOptionContractBars(k1h)!;
    assert.equal(got15.status, 'OK');
    assert.equal(got15.bars.length, 4);
    assert.equal(got15.fromDateIst, '2026-12-23');
    assert.equal(got15.toDateIst, '2026-12-24');
    assert.equal(inferOptionBarsInterval(got15.bars), '15m');
    assert.equal(hasBarOnIstDate(got15.bars, '2026-12-23'), true);
    assert.equal(hasBarOnIstDate(got15.bars, '2026-12-22'), false);
    assert.equal(got1h.bars.length, 2);
    assert.equal(inferOptionBarsInterval(got1h.bars), '1h');
  } finally {
    db.close();
  }
});
