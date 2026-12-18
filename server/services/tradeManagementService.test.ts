import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeRiskBasedQty,
  computeStructuralInitialSl,
  createManagedTrade,
  evaluateSingleManagedTrade,
} from './tradeManagementService.ts';

test('computes LONG initial SL as higher of candleLow or ORB high below entry', () => {
  const sl1 = computeStructuralInitialSl({
    side: 'LONG',
    entryPrice: 510,
    candleLow: 498,
    orH: 504,
    orL: 492,
  });
  assert.equal(sl1.initialSl, 504);
  assert.equal(sl1.stopSource, 'ORB_BOUNDARY');

  const sl2 = computeStructuralInitialSl({
    side: 'LONG',
    entryPrice: 515,
    candleLow: 507,
    orH: 502,
    orL: 495,
  });
  assert.equal(sl2.initialSl, 507);
  assert.equal(sl2.stopSource, 'BREAKOUT_CANDLES');
});

test('computes risk-based quantity from maxRiskPerTradeInr and maxCapitalPerTradeInr', () => {
  const qty = computeRiskBasedQty({
    entryPrice: 500,
    initialSl: 490,
    maxCapitalPerTradeInr: 200_000,
    maxRiskPerTradeInr: 3000,
  });
  assert.equal(qty, 300); // 3000 / 10 = 300 shares (< 400 cap)
});

test('books T1 40% and ratchets SL to Entry (BREAKEVEN), then T2 30% and ratchets to T1', () => {
  const trade = createManagedTrade({
    ticker: 'TESTEQ',
    mode: 'PAPER',
    productType: 'INTRADAY',
    side: 'LONG',
    qty: 100,
    entryPrice: 500,
    initialSl: 490,
    stopSource: 'ORB_BOUNDARY',
    orH: 490,
    orL: 480,
    tp1: { price: 510, label: 'PDH', score: 3 },
    tp2: { price: 520, label: 'PWH', score: 3 },
    tp3: { price: 535, label: 'Cam R4', score: 3 },
    technoFundaScore: 84,
    orbStars: 7,
  });

  evaluateSingleManagedTrade(trade, { ltp: 511 });
  assert.equal(trade.tp1?.booked, true);
  assert.equal(trade.remainingQty, 60);
  assert.equal(trade.activeSl, 500);
  assert.equal(trade.stopStage, 'BREAKEVEN');
  assert.equal(trade.realizedPnlInr, 400);

  evaluateSingleManagedTrade(trade, { ltp: 521 });
  assert.equal(trade.tp2?.booked, true);
  assert.equal(trade.remainingQty, 30);
  assert.equal(trade.activeSl, 510);
  assert.equal(trade.stopStage, 'T1_LOCKED');
  assert.equal(trade.realizedPnlInr, 1000);
});

test('triggers failed breakout exit when price closes back inside ORB before T1', () => {
  const trade = createManagedTrade({
    ticker: 'FAILBO',
    mode: 'PAPER',
    productType: 'INTRADAY',
    side: 'LONG',
    qty: 50,
    entryPrice: 205,
    initialSl: 198,
    stopSource: 'BREAKOUT_CANDLES',
    orH: 202,
    orL: 195,
    tp1: { price: 215, label: 'Cls R1', score: 2 },
  });

  evaluateSingleManagedTrade(trade, { ltp: 201, barClose: 201 });
  assert.equal(trade.status, 'CLOSED');
  assert.equal(trade.exitReason, 'FAILED_BO');
  assert.equal(trade.remainingQty, 0);
});

test('auto-promotes profitable Techno-Funda trade to BTST_CARRY at 15:15 IST', () => {
  const trade = createManagedTrade({
    ticker: 'BTSTWIN',
    mode: 'PAPER',
    productType: 'INTRADAY',
    side: 'LONG',
    qty: 40,
    entryPrice: 1000,
    initialSl: 985,
    stopSource: 'ORB_BOUNDARY',
    technoFundaScore: 85,
    btstScore: 7,
  });

  evaluateSingleManagedTrade(trade, {
    ltp: 1018,
    istHhmm: 1516,
    btstScore: 7,
    autoPromoteBtst: true,
  });

  assert.equal(trade.productType, 'CNC');
  assert.equal(trade.stopStage, 'BTST_CARRY');
  assert.equal(trade.status, 'OPEN');
  assert.equal(trade.activeSl, 1000);
});

test('never promotes intraday OPTION trade to CNC BTST_CARRY at 15:15 IST', () => {
  const trade = createManagedTrade({
    ticker: 'OPT:RELIANCE:2026-12-29:1300:CE',
    mode: 'PAPER',
    productType: 'INTRADAY',
    strategyMode: 'ORB_15M',
    instrumentType: 'OPTION',
    underlyingTicker: 'RELIANCE',
    signalSide: 'LONG',
    optionType: 'CE',
    side: 'LONG',
    qty: 500,
    entryPrice: 40,
    initialSl: 32,
    stopSource: 'BREAKOUT_CANDLES',
    technoFundaScore: 90,
    btstScore: 8,
  });

  evaluateSingleManagedTrade(trade, {
    ltp: 45,
    istHhmm: 1516,
    btstScore: 8,
    autoPromoteBtst: true,
  });

  assert.equal(trade.status, 'CLOSED');
  assert.equal(trade.exitReason, 'TIME_1515');
  assert.notEqual(trade.stopStage, 'BTST_CARRY');
});

test('exits BTST_STBT option trade next trading day at 09:45 IST', () => {
  const trade = createManagedTrade({
    ticker: 'OPT:RELIANCE:2026-12-29:1300:PE',
    mode: 'PAPER',
    productType: 'NRML',
    strategyMode: 'BTST_STBT',
    instrumentType: 'OPTION',
    underlyingTicker: 'RELIANCE',
    signalSide: 'STBT',
    optionType: 'PE',
    side: 'LONG',
    qty: 500,
    entryPrice: 38,
    initialSl: 30,
    stopSource: 'BREAKOUT_CANDLES',
    btstScore: 7,
    openedAtIso: '2026-12-17T09:45:00.000Z', // 2026-12-17 15:15 IST
  });

  // Same day 15:25 IST -> stays OPEN
  evaluateSingleManagedTrade(trade, {
    ltp: 39,
    istHhmm: 1525,
    currentDateIst: '2026-12-17',
  });
  assert.equal(trade.status, 'OPEN');

  // Next day 09:45 IST -> exits BTST_NEXT_OPEN_EXIT
  evaluateSingleManagedTrade(trade, {
    ltp: 42,
    istHhmm: 945,
    currentDateIst: '2026-12-18',
  });
  assert.equal(trade.status, 'CLOSED');
  assert.equal(trade.exitReason, 'BTST_NEXT_OPEN_EXIT');
});
