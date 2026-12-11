import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildQuickFnoContractsSummary,
  combineStraddleBars,
  isAnyFnoEligibleSymbol,
  parseFnoRequestSymbol,
} from './fnoInstrumentResolver.ts';
import {
  extractUnderlyingFromAnySymbol,
  formatCompactFnoSymbolLabel,
  isFnoContractSymbol,
  makeNearFuturesSymbol,
  makeNextFuturesSymbol,
  makeOptionContractSymbol,
  makeStraddleSymbol,
  parseVirtualFnoSymbol,
} from '../../src/utils/liveTickBarUpdater.ts';
import type { ChartOhlcvBar, MarketDataset } from '../../src/types/market.ts';

test('virtual F&O symbol helpers round-trip FUT, OPT, and STRADDLE symbols cleanly', () => {
  const nearFut = makeNearFuturesSymbol('reliance');
  assert.equal(nearFut, 'FUT:RELIANCE:NEAR');
  assert.equal(isFnoContractSymbol(nearFut), true);
  assert.equal(extractUnderlyingFromAnySymbol(nearFut), 'RELIANCE');
  assert.deepEqual(parseVirtualFnoSymbol(nearFut), {
    kind: 'FUT',
    underlying: 'RELIANCE',
    expirySelector: 'NEAR',
  });

  const nextFut = makeNextFuturesSymbol('NIFTY 50');
  assert.equal(nextFut, 'FUT:NIFTY 50:NEXT');
  assert.equal(extractUnderlyingFromAnySymbol(nextFut), 'NIFTY 50');

  const optSym = makeOptionContractSymbol('NIFTY 50', '2026-12-31', 24500, 'CE');
  assert.equal(optSym, 'OPT:NIFTY 50:2026-12-31:24500:CE');
  assert.equal(isFnoContractSymbol(optSym), true);
  assert.deepEqual(parseVirtualFnoSymbol(optSym), {
    kind: 'OPT',
    underlying: 'NIFTY 50',
    expirySelector: '2026-12-31',
    strike: 24500,
    optionType: 'CE',
  });
  assert.equal(formatCompactFnoSymbolLabel(optSym), 'NIFTY 50 24500 CE (12-31)');

  const straddleSym = makeStraddleSymbol('BANK NIFTY', '2026-12-31', 51500);
  assert.equal(straddleSym, 'STRADDLE:BANK NIFTY:2026-12-31:51500');
  assert.equal(extractUnderlyingFromAnySymbol(straddleSym), 'BANK NIFTY');
  assert.equal(
    formatCompactFnoSymbolLabel(straddleSym),
    'BANK NIFTY 51500 STRADDLE (12-31)'
  );
});

test('isAnyFnoEligibleSymbol identifies F&O stocks, indices, and derivative contracts accurately', () => {
  assert.equal(isAnyFnoEligibleSymbol('RELIANCE'), true);
  assert.equal(isAnyFnoEligibleSymbol('TCS'), true);
  assert.equal(isAnyFnoEligibleSymbol('NIFTY 50'), true);
  assert.equal(isAnyFnoEligibleSymbol('BANK NIFTY'), true);
  assert.equal(isAnyFnoEligibleSymbol('SENSEX'), true);
  assert.equal(isAnyFnoEligibleSymbol('FUT:HDFCBANK:NEAR'), true);
  assert.equal(isAnyFnoEligibleSymbol('MRF'), false);
});

test('parseFnoRequestSymbol resolves NEAR/NEXT futures expiry and option contract details', () => {
  const fixedNow = '2026-12-10T06:00:00.000Z';
  const nearReq = parseFnoRequestSymbol('FUT:RELIANCE:NEAR', fixedNow);
  assert.equal(nearReq.isFnoContract, true);
  assert.equal(nearReq.kind, 'FUT');
  assert.equal(nearReq.underlying, 'RELIANCE');
  assert.equal(nearReq.nseCode, 'RELIANCE');
  assert.ok(nearReq.expiryDate && /^\d{4}-\d{2}-\d{2}$/.test(nearReq.expiryDate));

  const nextReq = parseFnoRequestSymbol('FUT:RELIANCE:NEXT', fixedNow);
  assert.equal(nextReq.kind, 'FUT');
  assert.ok(nextReq.expiryDate && nextReq.expiryDate > (nearReq.expiryDate ?? ''));

  const straddleReq = parseFnoRequestSymbol('STRADDLE:NIFTY 50:2026-12-17:24500', fixedNow);
  assert.equal(straddleReq.kind, 'STRADDLE');
  assert.equal(straddleReq.nseCode, 'NIFTY');
  assert.equal(straddleReq.strike, 24500);
  assert.equal(straddleReq.optionType, 'STRADDLE');
});

test('combineStraddleBars accurately sums CE and PE OHLC, volume, and open interest per timestamp', () => {
  const t1 = Date.parse('2026-12-10T03:45:00Z');
  const t2 = Date.parse('2026-12-10T04:00:00Z');
  const t3 = Date.parse('2026-12-10T04:15:00Z');

  const ceBars: ChartOhlcvBar[] = [
    { timestamp: t1, open: 120, high: 135, low: 115, close: 130, volume: 10000, oi: 250000 },
    { timestamp: t2, open: 130, high: 140, low: 122, close: 125, volume: 12000, oi: 260000 },
    { timestamp: t3, open: 125, high: 132, low: 118, close: 120, volume: 9000, oi: 270000 },
  ];
  const peBars: ChartOhlcvBar[] = [
    { timestamp: t1, open: 110, high: 120, low: 100, close: 105, volume: 8000, oi: 300000 },
    { timestamp: t2, open: 105, high: 118, low: 102, close: 115, volume: 11000, oi: 310000 },
  ];

  const combined = combineStraddleBars(ceBars, peBars);
  assert.equal(combined.length, 2);
  assert.equal(combined[0].timestamp, t1);
  assert.equal(combined[0].open, 230);
  assert.equal(combined[0].close, 235);
  assert.equal(combined[0].high, 235);
  assert.equal(combined[0].low, 230);
  assert.equal(combined[0].volume, 18000);
  assert.equal(combined[0].oi, 550000);

  assert.equal(combined[1].close, 240);
  assert.equal(combined[1].high >= combined[1].close, true);
  assert.equal(combined[1].low <= combined[1].open, true);
  assert.equal(combined[1].oi, 570000);
});

test('buildQuickFnoContractsSummary returns complete Near/Next Fut and +/-4 quick strikes summary', async () => {
  const dataset = {
    stocks: [
      {
        ticker: 'RELIANCE',
        name: 'Reliance Industries Ltd',
        cmp: 1284.4,
      },
    ],
    tape: [
      {
        symbol: 'NIFTY 50',
        lastValue: 24510,
      },
    ],
  } as unknown as MarketDataset;

  const rel = await buildQuickFnoContractsSummary({
    dataset,
    symbol: 'RELIANCE',
  });
  assert.equal(rel.isFno, true);
  assert.equal(rel.underlying, 'RELIANCE');
  assert.equal(rel.nearFuturesSymbol, 'FUT:RELIANCE:NEAR');
  assert.equal(rel.nextFuturesSymbol, 'FUT:RELIANCE:NEXT');
  assert.ok(rel.lotSize > 0);
  assert.ok(rel.quickStrikes.length >= 7);
  assert.ok(rel.quickStrikes.some((s) => s.isAtm && s.strike === rel.atmStrike));
  assert.ok(rel.straddleAtmSymbol.startsWith('STRADDLE:RELIANCE:'));

  const nonFno = await buildQuickFnoContractsSummary({
    dataset,
    symbol: 'MRF',
    spotOverride: 132000,
  });
  assert.equal(nonFno.isFno, false);
});
