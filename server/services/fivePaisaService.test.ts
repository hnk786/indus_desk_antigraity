import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildFivePaisaPlaceOrderBody,
  cleanFivePaisaBearer,
  matchFivePaisaScrip,
  normalizeFivePaisaCandles,
  parseFivePaisaExpiry,
  parseFivePaisaIstTimestamp,
  parseFivePaisaScripMasterCsv,
  parseFivePaisaScripMasterPayload,
} from './fivePaisaService.ts';

test('cleanFivePaisaBearer strips optional bearer prefix case-insensitively', () => {
  assert.equal(cleanFivePaisaBearer('bearer abc.def.ghi'), 'abc.def.ghi');
  assert.equal(cleanFivePaisaBearer('Bearer  xyz '), 'xyz');
  assert.equal(cleanFivePaisaBearer('raw-token'), 'raw-token');
});

test('parseFivePaisaIstTimestamp treats naive timestamps as IST (+05:30)', () => {
  const ts = parseFivePaisaIstTimestamp('2026-12-21T09:15:00');
  assert.equal(new Date(ts).toISOString(), '2026-12-21T03:45:00.000Z');

  const tsWithOffset = parseFivePaisaIstTimestamp('2026-12-21T09:15:00+05:30');
  assert.equal(tsWithOffset, ts);
});

test('parseFivePaisaExpiry handles ISO, compact YYYYMMDD, and DD-MM-YYYY formats', () => {
  assert.equal(parseFivePaisaExpiry('2026-12-31 14:30:00'), '2026-12-31');
  assert.equal(parseFivePaisaExpiry('20261231'), '2026-12-31');
  assert.equal(parseFivePaisaExpiry('31-12-2026'), '2026-12-31');
  assert.equal(parseFivePaisaExpiry('0'), undefined);
});

test('parseFivePaisaScripMasterCsv parses NSE equity and F&O rows accurately', () => {
  const csv = [
    'Exch,ExchType,Scripcode,Name,Root,Expiry,StrikeRate,CpType,LotSize',
    'N,C,2885,RELIANCE,RELIANCE,,0,,1',
    'N,D,55001,"NIFTY 31 DEC 2026 CE 24000",NIFTY,2026-12-31,24000,CE,75',
    'N,D,55002,"NIFTY 31 DEC 2026 PE 24000",NIFTY,2026-12-31,24000,PE,75',
    'N,D,55003,"NIFTY 31 DEC 2026 FUT",NIFTY,2026-12-31,0,XX,75',
    'N,D,55004,"NIFTY 28 JAN 2027 FUT",NIFTY,2027-01-28,0,XX,75',
    'M,D,99999,"CRUDEOIL FUT",CRUDEOIL,2026-12-31,0,XX,100',
  ].join('\n');

  const items = parseFivePaisaScripMasterCsv(csv);
  assert.equal(items.length, 5); // MCX excluded from compact cache

  const eq = matchFivePaisaScrip(items, { exchType: 'C', underlying: 'RELIANCE', kind: 'EQ' }, '2026-12-21');
  assert.equal(eq?.scripCode, 2885);

  const ce = matchFivePaisaScrip(
    items,
    { exchType: 'D', underlying: 'NIFTY 50', kind: 'OPT', strike: 24000, optionType: 'CE', expiryDate: '2026-12-31' },
    '2026-12-21'
  );
  assert.equal(ce?.scripCode, 55001);
  assert.equal(ce?.lotSize, 75);

  const nearFut = matchFivePaisaScrip(
    items,
    { exchType: 'D', underlying: 'NIFTY', kind: 'FUT', expirySelector: 'NEAR' },
    '2026-12-21'
  );
  assert.equal(nearFut?.scripCode, 55003);

  const nextFut = matchFivePaisaScrip(
    items,
    { exchType: 'D', underlying: 'NIFTY', kind: 'FUT', expirySelector: 'NEXT' },
    '2026-12-21'
  );
  assert.equal(nextFut?.scripCode, 55004);
});

test('parseFivePaisaScripMasterPayload supports JSON array format', () => {
  const json = JSON.stringify([
    { Exch: 'N', ExchType: 'C', ScripCode: 1660, Name: 'ITC', Root: 'ITC', StrikeRate: 0, CpType: '' },
  ]);
  const items = parseFivePaisaScripMasterPayload(json);
  assert.equal(items.length, 1);
  assert.equal(items[0].scripCode, 1660);
  assert.equal(items[0].name, 'ITC');
});

test('normalizeFivePaisaCandles handles object and tuple payloads and deduplicates', () => {
  const bars = normalizeFivePaisaCandles([
    { Timestamp: '2026-12-21T09:15:00', Open: 100, High: 105, Low: 99, Close: 104, Volume: 1200 },
    ['2026-12-21T09:30:00', 104, 108, 103, 107, 1500],
    { Timestamp: '2026-12-21T09:15:00', Open: 100, High: 106, Low: 99, Close: 105, Volume: 1300 },
    { Timestamp: '2026-12-21T09:45:00', Open: 0, High: 0, Low: 0, Close: 0, Volume: 0 },
  ]);
  assert.equal(bars.length, 2);
  assert.equal(bars[0].close, 105);
  assert.equal(bars[0].timestamp, Date.parse('2026-12-21T03:45:00.000Z'));
  assert.equal(bars[1].close, 107);
});

test('buildFivePaisaPlaceOrderBody maps MARKET and SL-M orders accurately', () => {
  const marketOrder = buildFivePaisaPlaceOrderBody({
    appKey: 'demo_app_key',
    clientCode: '51234567',
    side: 'BUY',
    exch: 'N',
    exchType: 'D',
    scripCode: 55001,
    qty: 75,
    orderType: 'MARKET',
    productType: 'NRML',
    remoteOrderId: 'IND_ORD_001',
  });
  assert.equal(marketOrder.head.Key, 'demo_app_key');
  assert.equal(marketOrder.body.OrderType, 'B');
  assert.equal(marketOrder.body.Price, 0);
  assert.equal(marketOrder.body.IsIntraday, false);
  assert.equal(marketOrder.body.StopLossPrice, 0);

  const slOrder = buildFivePaisaPlaceOrderBody({
    appKey: 'demo_app_key',
    clientCode: '51234567',
    side: 'SELL',
    exch: 'N',
    exchType: 'C',
    scripCode: 2885,
    qty: 10,
    orderType: 'SL-M',
    productType: 'INTRADAY',
    triggerPrice: 2450.5,
    remoteOrderId: 'SL 123',
  });
  assert.equal(slOrder.body.OrderType, 'S');
  assert.equal(slOrder.body.Price, 0);
  assert.equal(slOrder.body.IsIntraday, true);
  assert.equal(slOrder.body.StopLossPrice, 2450.5);
  assert.equal(slOrder.body.RemoteOrderID, 'SL123');
});
