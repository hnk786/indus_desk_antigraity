import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyEarningsExpiryTiming,
  computeDaysUntilIst,
  formatEarningsTelegramDigest,
  type EarningsBoardPayload,
} from './earningsBoardService.ts';

test('computeDaysUntilIst computes exact IST day countdowns', () => {
  assert.equal(computeDaysUntilIst('2027-01-07', '2026-12-27'), 11);
  assert.equal(computeDaysUntilIst('2026-12-27', '2026-12-27'), 0);
  assert.equal(computeDaysUntilIst('2026-12-26', '2026-12-27'), -1);
  assert.equal(computeDaysUntilIst(undefined, '2026-12-27'), null);
});

test('classifyEarningsExpiryTiming flags BEFORE_EXPIRY, AFTER_EXPIRY, and CASH_ONLY', () => {
  assert.equal(
    classifyEarningsExpiryTiming({ isFno: false, dateIso: '2026-12-28', activeExpiryIst: '2026-12-29' }),
    'CASH_ONLY'
  );
  assert.equal(
    classifyEarningsExpiryTiming({ isFno: true, dateIso: '2026-12-29', activeExpiryIst: '2026-12-29' }),
    'BEFORE_EXPIRY'
  );
  assert.equal(
    classifyEarningsExpiryTiming({ isFno: true, dateIso: '2027-01-12', activeExpiryIst: '2026-12-29' }),
    'AFTER_EXPIRY'
  );
});

test('formatEarningsTelegramDigest formats crisp HTML digest with expiry & portfolio tags', () => {
  const sample: EarningsBoardPayload = {
    ok: true,
    asOfDateIst: '2026-12-27',
    activeExpiryIst: '2027-01-26',
    total: 2,
    next7Days: 1,
    next14Days: 2,
    fnoBeforeExpiry: 1,
    rows: [
      {
        eventId: '1',
        ticker: 'DMART',
        companyName: 'Avenue Supermarts',
        sector: 'Retail',
        dateLabel: '07 Jan 2027',
        dateIso: '2027-01-07',
        timeIst: 'After Market',
        daysUntil: 11,
        impact: 'HIGH',
        consensus: 'Fwd P/E 51.7x',
        prior: '',
        cmp: 3430,
        vgmGrade: 'F',
        fwdPe: 51.7,
        stage: null,
        isFno: true,
        expiryTiming: 'BEFORE_EXPIRY',
        calmScore: 62,
        ivToRvRatio: 1.2,
        rv60Pct: 24,
        janAvgRetPct: 2.1,
        janWinRatePct: 60,
        janAvgRvPct: 28,
      },
    ],
  };

  const html = formatEarningsTelegramDigest(sample, ['DMART'], 14);
  assert.ok(html.includes('Q3 FY27 Earnings Season Digest'));
  assert.ok(html.includes('<b>DMART</b>'));
  assert.ok(html.includes('BEF-EXP'));
  assert.ok(html.includes('YOURS'));
  assert.ok(html.includes('Jan RV 28%'));
});
