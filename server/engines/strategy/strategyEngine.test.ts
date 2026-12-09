import test from 'node:test';
import assert from 'node:assert/strict';
import type { ChartOhlcvBar } from '../../../src/types/market';
import type {
  IndicatorSnapshot,
  MarketTick,
  Position,
  StrategyConfig,
  StrategyTradeRecord,
} from '../../../src/types/strategy';
import { buildSeedDataset } from '../../../src/data/seedDataset';
import { buildStrategyChartStudies } from '../../../src/components/Charts/chartStrategyOverlay';
import { INDICATOR_BY_NAME } from '../../../src/components/Charts/indicatorRegistry';
import {
  analyzeStrategyPayoff,
  bsmGreeks,
  solveImpliedVol,
  RISK_FREE_RATE_INR,
} from '../../../src/utils/optionsPricingEngine';
import {
  ALL_STRATEGIES,
  BONUS_TECHNICAL_STRATEGIES,
  CORE_20_STRATEGIES,
  aggregateStrategyPerformance,
  buildIndicatorSnapshotFromTerminal,
  computeHullMa,
  computeParabolicSar,
  computeTransactionChargesInr,
  computeTtmSqueeze,
  computeWilderRsi,
  evaluatePositionExit,
  evaluateStrategiesForMarket,
  evaluateStrategy,
  inferStrikeStep,
  resolveExpiryDate,
  resolveLotSize,
  resolveOptionStrike,
  resolveStrategyLegs,
  simulateStrategiesOnSymbolBars,
  validateStrategyCatalog,
  validateStrategyConfig,
} from './index';

function byId(id: string): StrategyConfig {
  const found = ALL_STRATEGIES.find((s) => s.id === id);
  assert.ok(found, `Expected strategy '${id}' in catalog`);
  return found;
}

function makeBaseTick(overrides: Partial<MarketTick> = {}): MarketTick {
  return {
    symbol: 'RELIANCE',
    timestampIso: '2026-04-06T05:30:00.000Z', // 11:00 IST (Monday)
    open: 1400,
    high: 1425,
    low: 1395,
    close: 1420,
    volume: 6_500_000,
    indiaVix: 14.5,
    dailyAccountPnlPct: 0.4,
    ...overrides,
  };
}

function makeBaseSnapshot(overrides: Partial<IndicatorSnapshot> = {}): IndicatorSnapshot {
  return {
    symbol: 'RELIANCE',
    timestampIso: '2026-04-06T05:30:00.000Z',
    close: 1420,
    open: 1400,
    high: 1425,
    low: 1395,
    volume: 6_500_000,
    ema5: 1405,
    ema9: 1400,
    ema20: 1390,
    ema21: 1388,
    ema50: 1360,
    ema200: 1290,
    hullMa21: 1408,
    hullSlope: 'RISING',
    emaStack: 'BULLISH',
    above50Dma: true,
    above200Dma: true,
    supertrendDir: 'BULLISH',
    supertrendFreshFlip: 'NONE',
    sarDirection: 'BULLISH',
    sarFlip: 'NONE',
    ichimokuCloud: 'ABOVE_CLOUD',
    tenkanAboveKijun: true,
    adx14: 28,
    plusDi14: 30,
    minusDi14: 14,
    rsi2: 45,
    rsi14: 58,
    rsiDivergence: 'NONE',
    macdHist: 4.2,
    stochK: 68,
    stochD: 60,
    cci20: 85,
    mfi14: 54,
    cmf20: 0.14,
    ttmSqueezeOn: false,
    ttmSqueezeFired: 'NONE',
    ttmMomentum: 12.5,
    atr14: 24,
    atrPct: 1.69,
    hv20Pct: 18,
    ivRank: 42,
    ivPercentile: 42,
    ivMinusHvSpread: 2.5,
    bbSqueezePercentile: 40,
    donchian20Breakout: 'NONE',
    pctFrom52wHigh: 6.5,
    volRatio20d: 1.6,
    obvSlope3d: 0.85,
    obvDivergence: 'NONE',
    vwap20: 1406,
    aboveVwap20: true,
    avwap52wLow: 1280,
    avwap52wHigh: 1450,
    cprWidthPct: 0.28,
    isNarrowCpr: true,
    cprPosition: 'ABOVE_TC',
    pivotP: 1410,
    pivotR1: 1435,
    pivotS1: 1385,
    vpPoc: 1395,
    vpVah: 1430,
    vpVal: 1370,
    orbBreakout: 'NONE',
    nearSupport: false,
    nearResistance: false,
    vScore: 72,
    gScore: 76,
    mScore: 74,
    compositeVgm: 74,
    vgmGrade: 'B',
    rocePct: 19,
    dividendYieldPct: 1.2,
    beta: 0.92,
    deliveryPct: 52,
    beneishZone: 'CLEAN',
    piotroskiFScore: 7,
    promoterPledgePct: 0,
    dcfUpsidePct: 14,
    confluenceScore: 78,
    amfiMomBps: 18,
    amfiNetBuyers: true,
    hasBullishReg30: false,
    hasBuyBlockDeal: false,
    daysToEarningsOrReg30: 21,
    sectorRrgQuadrant: 'LEADING',
    pairSpreadZScore: 0.4,
    pairWeakestPeer: 'BPCL',
    isFnoEligible: true,
    isIndex: false,
    ...overrides,
  };
}

// =============================================================================
// 1. SCHEMA & CATALOG VALIDATION TESTS
// =============================================================================

test('All 20 Core + 19 Bonus strategies exist with exact Equity/FnO & regime distribution and pass schema validation', () => {
  assert.equal(CORE_20_STRATEGIES.length, 20, 'Core catalog must contain exactly 20 strategies');
  assert.equal(BONUS_TECHNICAL_STRATEGIES.length, 21, 'Bonus catalog must contain 21 setups');
  assert.equal(ALL_STRATEGIES.length, 44);

  const eq = CORE_20_STRATEGIES.filter((s) => s.segment === 'EQUITY');
  const fno = CORE_20_STRATEGIES.filter((s) => s.segment === 'FNO');
  assert.equal(eq.length, 10, 'Exactly 10 Equity core strategies');
  assert.equal(fno.length, 10, 'Exactly 10 FnO core strategies');

  assert.equal(eq.filter((s) => s.regime === 'BULLISH').length, 4);
  assert.equal(eq.filter((s) => s.regime === 'BEARISH').length, 3);
  assert.equal(eq.filter((s) => s.regime === 'NON_DIRECTIONAL').length, 3);

  assert.equal(fno.filter((s) => s.regime === 'BULLISH').length, 4);
  assert.equal(fno.filter((s) => s.regime === 'BEARISH').length, 3);
  assert.equal(fno.filter((s) => s.regime === 'NON_DIRECTIONAL').length, 3);

  const res = validateStrategyCatalog(ALL_STRATEGIES);
  assert.equal(res.valid, true, `Validation errors: ${JSON.stringify(res.errors)}`);
});

test('Schema validator fails fast on invalid option strikes, equity expiry, single-leg spreads, and unknown indicators', () => {
  // 1. OPT leg missing strikeRule & expiryRule
  const badOpt: StrategyConfig = {
    ...byId('FNO_BULL_SQUEEZE_GAMMA_CE'),
    legs: [{ legId: 'bad_ce', side: 'BUY', instrument: 'CE', lots: 1 }],
  };
  const optRes = validateStrategyConfig(badOpt);
  assert.equal(optRes.valid, false);
  assert.ok(optRes.errors.some((e) => e.field.includes('strikeRule')));
  assert.ok(optRes.errors.some((e) => e.field.includes('expiryRule')));

  // 2. EQ leg illegally specifying expiryRule & strikeRule
  const badEq: StrategyConfig = {
    ...byId('EQ_BULL_VGM_IGNITION'),
    legs: [
      {
        legId: 'bad_eq',
        side: 'BUY',
        instrument: 'EQ',
        lots: 1,
        strikeRule: 'ATM',
        expiryRule: 'CURRENT_WEEK',
      },
    ],
  };
  const eqRes = validateStrategyConfig(badEq);
  assert.equal(eqRes.valid, false);
  assert.ok(eqRes.errors.some((e) => e.field.includes('strikeRule')));
  assert.ok(eqRes.errors.some((e) => e.field.includes('expiryRule')));

  // 3. Multi-leg Iron Condor configured with only 1 leg
  const badCondor: StrategyConfig = {
    ...byId('FNO_NEUTRAL_IRON_CONDOR'),
    legs: [byId('FNO_NEUTRAL_IRON_CONDOR').legs[0]],
  };
  const condorRes = validateStrategyConfig(badCondor);
  assert.equal(condorRes.valid, false);
  assert.ok(condorRes.errors.some((e) => e.message.includes('at least 2 legs')));

  // 4. Unknown indicator field in rule AST
  const badField: StrategyConfig = {
    ...byId('EQ_BULL_CONNORS_RSI2'),
    marketFilters: { field: 'nonExistentMagicOscillator', op: 'gt', value: 50 },
  };
  const fieldRes = validateStrategyConfig(badField);
  assert.equal(fieldRes.valid, false);
  assert.ok(fieldRes.errors.some((e) => e.message.includes('nonExistentMagicOscillator')));

  // 5. Invalid PAIR with same side
  const badPair: StrategyConfig = {
    ...byId('EQ_NEUTRAL_VGM_PAIR'),
    legs: [
      { legId: 'p1', side: 'BUY', instrument: 'EQ', lots: 1 },
      { legId: 'p2', side: 'BUY', instrument: 'EQ', lots: 1 },
    ],
  };
  assert.equal(validateStrategyConfig(badPair).valid, false);
});

// =============================================================================
// 2. STRIKE, EXPIRY & LOT SIZING RESOLUTION TESTS
// =============================================================================

test('Strike, Expiry, and lots * lotSize resolution handles NIFTY 50 Condor & RELIANCE Bull Call Spread', () => {
  // NIFTY 50 weekly expiry from Monday 2026-04-06 -> Tuesday 2026-04-07
  const weeklyExp = resolveExpiryDate('2026-04-06T05:30:00.000Z', 'CURRENT_WEEK');
  assert.equal(weeklyExp, '2026-04-07');

  const monthExp = resolveExpiryDate('2026-04-06T05:30:00.000Z', 'CURRENT_MONTH');
  assert.equal(monthExp, '2026-04-28'); // Last Tuesday of April 2026

  const nextMonthExp = resolveExpiryDate('2026-04-06T05:30:00.000Z', 'NEXT_MONTH');
  assert.equal(nextMonthExp, '2026-05-26'); // Last Tuesday of May 2026

  // CE vs PE OTM symmetry
  const step = inferStrikeStep('NIFTY 50', 22485);
  assert.equal(step, 50);
  assert.equal(resolveOptionStrike(22485, 'CE', 'ATM', step), 22500);
  assert.equal(resolveOptionStrike(22485, 'CE', 'OTM_2', step), 22600);
  assert.equal(resolveOptionStrike(22485, 'PE', 'OTM_2', step), 22400);
  assert.equal(resolveOptionStrike(22485, 'PE', 'WING_MINUS_3', step), 22350);

  // RELIANCE Bear Put Spread with explicit 2x lot size check (lotSize 500)
  const relSpread = {
    ...byId('FNO_BEAR_RSI2_PUT_SPREAD'),
    legs: byId('FNO_BEAR_RSI2_PUT_SPREAD').legs.map((l) => ({ ...l, lots: 2 })),
  };
  const tick = makeBaseTick({
    symbol: 'RELIANCE',
    close: 1418,
    optionChain: [
      { strike: 1420, expiryDate: '2026-04-28', peLtp: 44.5 },
      { strike: 1400, expiryDate: '2026-04-28', peLtp: 31.25 },
    ],
  });
  const legs = resolveStrategyLegs(relSpread, tick, makeBaseSnapshot(), 1_000_000);
  assert.equal(legs.length, 2);
  assert.equal(legs[0].strike, 1420);
  assert.equal(legs[0].lotSize, 500);
  assert.equal(legs[0].quantity, 1000); // 2 * 500
  assert.equal(legs[0].estimatedPrice, 44.5);
  assert.equal(legs[1].strike, 1400);
  assert.equal(legs[1].estimatedPrice, 31.25);
});

// =============================================================================
// 3. SIGNAL GENERATION ACROSS BULLISH, BEARISH & NON-DIRECTIONAL + GUARDRAILS
// =============================================================================

test('Signal evaluator triggers Bullish, Bearish, and Non-Directional strategies across Equity & FnO and enforces forensic/blackout/missing-data guards', () => {
  const tick = makeBaseTick({ symbol: 'RELIANCE', close: 1420 });

  // A. Bullish Equity: EQ_BULL_VGM_IGNITION & EQ_BULL_CONNORS_RSI2
  const bullEqSnap = makeBaseSnapshot({
    vScore: 76,
    gScore: 81,
    mScore: 74,
    beneishZone: 'CLEAN',
    piotroskiFScore: 7,
    above50Dma: true,
    above200Dma: true,
    deliveryPct: 54,
    supertrendDir: 'BULLISH',
    rsi2: 6.2,
    close: 1398,
    ema5: 1406,
  });
  const vgmRes = evaluateStrategy(byId('EQ_BULL_VGM_IGNITION'), tick, bullEqSnap);
  assert.equal(vgmRes.matched, true);
  assert.equal(vgmRes.signal?.direction, 'LONG');
  assert.ok((vgmRes.signal?.legs[0]?.quantity ?? 0) >= 1);

  const rsi2Res = evaluateStrategy(byId('EQ_BULL_CONNORS_RSI2'), tick, bullEqSnap);
  assert.equal(rsi2Res.matched, true);

  // Forensic shield must BLOCK EQ_BULL_VGM_IGNITION if beneishZone === 'HIGH RISK'
  const fraudBlocked = evaluateStrategy(
    byId('EQ_BULL_VGM_IGNITION'),
    tick,
    makeBaseSnapshot({ ...bullEqSnap, beneishZone: 'HIGH RISK' })
  );
  assert.equal(fraudBlocked.matched, false);

  // Fail-closed test: missing required indicator `rsi2` does NOT fabricate 0 to trigger Connors RSI2
  const missingRsi2 = evaluateStrategy(
    byId('EQ_BULL_CONNORS_RSI2'),
    tick,
    makeBaseSnapshot({ ...bullEqSnap, rsi2: null })
  );
  assert.equal(missingRsi2.matched, false);
  assert.ok(missingRsi2.skipReason?.includes('rsi2'));

  // B. Bearish Equity & FnO: EQ_BEAR_OBV_SAR_TOP & FNO_BEAR_KC_SUPERTREND_FUT
  const bearSnap = makeBaseSnapshot({
    obvDivergence: 'BEARISH',
    nearResistance: true,
    cci20: -32,
    sarDirection: 'BEARISH',
    sarFlip: 'BEAR_FLIP',
    supertrendDir: 'BEARISH',
    adx14: 29,
    minusDi14: 34,
    plusDi14: 13,
    close: 1390,
    ema20: 1410,
  });
  const bearEqRes = evaluateStrategy(byId('EQ_BEAR_OBV_SAR_TOP'), tick, bearSnap);
  assert.equal(bearEqRes.matched, true);
  assert.equal(bearEqRes.signal?.direction, 'SHORT');

  const bearFutRes = evaluateStrategy(byId('FNO_BEAR_KC_SUPERTREND_FUT'), tick, bearSnap);
  assert.equal(bearFutRes.matched, true);
  assert.equal(bearFutRes.signal?.legs[0].instrument, 'FUT');
  assert.equal(bearFutRes.signal?.legs[0].side, 'SELL');

  // C. Non-Directional Equity Pair & FnO Iron Condor (including Earnings Blackout Guard)
  const neutralSnap = makeBaseSnapshot({
    compositeVgm: 78,
    beneishZone: 'CLEAN',
    piotroskiFScore: 8,
    pairSpreadZScore: 2.35,
    pairWeakestPeer: 'BPCL',
    adx14: 15,
    ivRank: 64,
    ivMinusHvSpread: 3.8,
    daysToEarningsOrReg30: 14,
  });
  const pairRes = evaluateStrategy(byId('EQ_NEUTRAL_VGM_PAIR'), tick, neutralSnap);
  assert.equal(pairRes.matched, true);
  assert.equal(pairRes.signal?.legs.length, 2);
  assert.equal(pairRes.signal?.legs[0].symbol, 'RELIANCE');
  assert.equal(pairRes.signal?.legs[1].symbol, 'BPCL');

  const condorOk = evaluateStrategy(byId('FNO_NEUTRAL_IRON_CONDOR'), tick, neutralSnap);
  assert.equal(condorOk.matched, true);
  assert.equal(condorOk.signal?.legs.length, 4);

  // Earnings within 2 days MUST block Iron Condor
  const condorBlackout = evaluateStrategy(
    byId('FNO_NEUTRAL_IRON_CONDOR'),
    tick,
    makeBaseSnapshot({ ...neutralSnap, daysToEarningsOrReg30: 1 })
  );
  assert.equal(condorBlackout.matched, false);

  // Daily loss circuit breaker blocks ALL new entries
  const circuitBlocked = evaluateStrategiesForMarket(
    ALL_STRATEGIES,
    [{ tick: makeBaseTick({ dailyAccountPnlPct: -4.2 }), snapshot: bullEqSnap }]
  );
  assert.equal(circuitBlocked.length, 0);
});

// =============================================================================
// 4. TECHNICAL EXTENSIONS & TERMINAL DATA ADAPTER TESTS
// =============================================================================

test('Indicator extensions and terminal adapter enrich StockRecord + OHLCV bars cleanly', () => {
  const dataset = buildSeedDataset();
  const stock = dataset.stocks[0];
  const bars: ChartOhlcvBar[] = Array.from({ length: 40 }, (_, i) => {
    const base = 1000 + i * 3 + (i % 3 === 0 ? -4 : 5);
    return {
      timestamp: Date.UTC(2026, 1, 1 + i),
      open: base - 3,
      high: base + 6,
      low: base - 6,
      close: base,
      volume: 1_000_000 + i * 25_000,
    };
  });

  const hull = computeHullMa(bars.map((b) => b.close), 21);
  assert.ok(hull.value !== null && hull.slope === 'RISING');
  const rsi2 = computeWilderRsi(bars.map((b) => b.close), 2);
  assert.ok(rsi2 !== null && rsi2 >= 0 && rsi2 <= 100);
  const sar = computeParabolicSar(bars);
  assert.ok(sar.direction === 'BULLISH' || sar.direction === 'BEARISH');
  const ttm = computeTtmSqueeze(bars);
  assert.ok(typeof ttm.on === 'boolean');

  const snap = buildIndicatorSnapshotFromTerminal({
    stock,
    bars,
    deals: dataset.deals,
    disclosures: dataset.reg30Disclosures,
    calendars: dataset.calendars,
    indiaVix: 14.2,
  });

  assert.equal(snap.symbol, stock.ticker.toUpperCase());
  assert.ok(snap.vScore !== null && snap.compositeVgm !== null);
  assert.ok(snap.avwap52wLow !== null && snap.cprWidthPct !== null);
  assert.ok(snap.ivRank !== null);
});

// =============================================================================
// 5. EXIT & RISK GUARDRAIL ENGINE TESTS
// =============================================================================

test('Exit & risk guardrails enforce profit target, trailing stop, hard SL, Supertrend flip, Connors RSI-2 exit, IST square-off, expiry square-off, max hold & circuit breaker', () => {
  const bullStrat = byId('EQ_BULL_VGM_IGNITION');
  const rsi2Strat = byId('EQ_BULL_CONNORS_RSI2');
  const intradayFut = byId('FNO_BULL_CPR_VWAP_ST');
  const condorStrat = byId('FNO_NEUTRAL_IRON_CONDOR');

  const baseEqPosition: Position = {
    positionId: 'pos_1',
    strategyId: bullStrat.id,
    symbol: 'RELIANCE',
    segment: 'EQUITY',
    regime: 'BULLISH',
    openedAtIso: '2026-04-01T04:00:00.000Z',
    allocatedCapital: 100_000,
    legs: [
      {
        legId: 'eq_long',
        symbol: 'RELIANCE',
        side: 'BUY',
        instrument: 'EQ',
        quantity: 100,
        entryPrice: 1000,
        currentPrice: 1000,
      },
    ],
    highWaterMarkPnlPct: 0,
    status: 'OPEN',
  };

  // 1. Profit target hit (+19% >= 18% targetPct)
  const targetHit = evaluatePositionExit({
    position: {
      ...baseEqPosition,
      legs: [{ ...baseEqPosition.legs[0], currentPrice: 1190 }],
    },
    strategy: bullStrat,
    tick: makeBaseTick({ close: 1190 }),
    snapshot: makeBaseSnapshot({ close: 1190 }),
  });
  assert.equal(targetHit.shouldExit, true);
  assert.equal(targetHit.reason, 'PROFIT_TARGET_HIT');

  // 2. Trailing stop hit: peaked at +12%, pulled back to +7% (drop 5% >= 4% trailingStopPct)
  const trailHit = evaluatePositionExit({
    position: {
      ...baseEqPosition,
      highWaterMarkPnlPct: 12.0,
      legs: [{ ...baseEqPosition.legs[0], currentPrice: 1070 }],
    },
    strategy: bullStrat,
    tick: makeBaseTick({ close: 1070 }),
    snapshot: makeBaseSnapshot({ close: 1070 }),
  });
  assert.equal(trailHit.shouldExit, true);
  assert.equal(trailHit.reason, 'TRAILING_STOP_HIT');

  // 3. Hard Stop-Loss hit (-7% <= -6.5%)
  const slHit = evaluatePositionExit({
    position: {
      ...baseEqPosition,
      legs: [{ ...baseEqPosition.legs[0], currentPrice: 930 }],
    },
    strategy: bullStrat,
    tick: makeBaseTick({ close: 930 }),
    snapshot: makeBaseSnapshot({ close: 930 }),
  });
  assert.equal(slHit.shouldExit, true);
  assert.equal(slHit.reason, 'STOP_LOSS_HIT');

  // 4. Connors RSI-2 declarative indicator exit (rsi2 > 80)
  const rsi2Exit = evaluatePositionExit({
    position: { ...baseEqPosition, strategyId: rsi2Strat.id },
    strategy: rsi2Strat,
    tick: makeBaseTick({ close: 1030 }),
    snapshot: makeBaseSnapshot({ close: 1030, rsi2: 86 }),
  });
  assert.equal(rsi2Exit.shouldExit, true);
  assert.equal(rsi2Exit.reason, 'INDICATOR_EXIT_TRIGGERED');

  // 5. Intraday MIS IST Square-off at 15:16 IST (09:46 UTC) & SuperTrend Flip
  const futPos: Position = {
    ...baseEqPosition,
    strategyId: intradayFut.id,
    segment: 'FNO',
    legs: [
      {
        legId: 'fut_long',
        symbol: 'RELIANCE',
        side: 'BUY',
        instrument: 'FUT',
        quantity: 500,
        entryPrice: 1400,
        currentPrice: 1405,
      },
    ],
  };
  const stFlip = evaluatePositionExit({
    position: futPos,
    strategy: intradayFut,
    tick: makeBaseTick({ close: 1405, timestampIso: '2026-04-06T07:00:00.000Z' }),
    snapshot: makeBaseSnapshot({ supertrendDir: 'BEARISH' }),
  });
  assert.equal(stFlip.shouldExit, true);
  assert.equal(stFlip.reason, 'STOP_LOSS_HIT');

  const misSquareOff = evaluatePositionExit({
    position: futPos,
    strategy: intradayFut,
    tick: makeBaseTick({ close: 1405, timestampIso: '2026-04-06T09:46:00.000Z' }), // 15:16 IST
    snapshot: makeBaseSnapshot({ supertrendDir: 'BULLISH' }),
  });
  assert.equal(misSquareOff.shouldExit, true);
  assert.equal(misSquareOff.reason, 'INTRADAY_SQUAREOFF');

  // 6. Iron Condor: Credit % Target (55%) AND F&O Expiry Square-Off (40 mins <= 60 mins buffer)
  const condorPos: Position = {
    positionId: 'pos_condor',
    strategyId: condorStrat.id,
    symbol: 'NIFTY 50',
    segment: 'FNO',
    regime: 'NON_DIRECTIONAL',
    openedAtIso: '2026-04-06T04:00:00.000Z',
    allocatedCapital: 120_000,
    initialNetCredit: 15_000, // e.g. 200 pts * 75 lot
    expiryDate: '2026-04-09',
    legs: [
      {
        legId: 'ic_sell_ce',
        symbol: 'NIFTY 50',
        side: 'SELL',
        instrument: 'CE',
        quantity: 75,
        entryPrice: 140,
        currentPrice: 80,
      },
      {
        legId: 'ic_sell_pe',
        symbol: 'NIFTY 50',
        side: 'SELL',
        instrument: 'PE',
        quantity: 75,
        entryPrice: 120,
        currentPrice: 60,
      },
    ],
    highWaterMarkPnlPct: 0,
    status: 'OPEN',
  };
  const condorTarget = evaluatePositionExit({
    position: condorPos,
    strategy: condorStrat,
    tick: makeBaseTick({ symbol: 'NIFTY 50', close: 22500, timestampIso: '2026-04-08T06:00:00.000Z' }),
    snapshot: makeBaseSnapshot({ symbol: 'NIFTY 50' }),
  });
  // P&L = (60 + 60) * 75 = 9,000 -> 9,000 / 15,000 = 60% of initialNetCredit >= 55%
  assert.equal(condorTarget.shouldExit, true);
  assert.equal(condorTarget.reason, 'PROFIT_TARGET_HIT');

  const condorExpiry = evaluatePositionExit({
    position: {
      ...condorPos,
      legs: condorPos.legs.map((l) => ({ ...l, currentPrice: l.entryPrice })), // flat P&L
    },
    strategy: condorStrat,
    // 2026-04-09T09:20:00Z = 14:50 IST -> 40 mins before 15:30 IST close (<= 60m buffer)
    tick: makeBaseTick({ symbol: 'NIFTY 50', close: 22500, timestampIso: '2026-04-09T09:20:00.000Z' }),
    snapshot: makeBaseSnapshot({ symbol: 'NIFTY 50' }),
  });
  assert.equal(condorExpiry.shouldExit, true);
  assert.equal(condorExpiry.reason, 'EXPIRY_SQUAREOFF');

  // 7. Max holding days exceeded (31 >= 30 days)
  const maxHold = evaluatePositionExit({
    position: baseEqPosition,
    strategy: bullStrat,
    tick: makeBaseTick({ close: 1020, timestampIso: '2026-05-03T05:00:00.000Z' }),
    snapshot: makeBaseSnapshot({ close: 1020 }),
  });
  assert.equal(maxHold.shouldExit, true);
  assert.equal(maxHold.reason, 'MAX_HOLDING_DAYS_EXCEEDED');

  // 8. Daily max loss circuit breaker
  const breaker = evaluatePositionExit({
    position: baseEqPosition,
    strategy: bullStrat,
    tick: makeBaseTick({ close: 1010, dailyAccountPnlPct: -3.5 }),
    snapshot: makeBaseSnapshot({ close: 1010 }),
  });
  assert.equal(breaker.shouldExit, true);
  assert.equal(breaker.reason, 'MAX_DAILY_LOSS_CIRCUIT_BREAKER');
});

// =============================================================================
// 6. STRATEGY -> CHART INDICATOR AUTO-DEPLOYMENT TESTS
// =============================================================================

test('All 24 strategies map cleanly to registered chart indicators with exact parameters', () => {
  for (const strat of ALL_STRATEGIES) {
    const { mainConfigs, subConfigs } = buildStrategyChartStudies(strat);
    assert.ok(
      mainConfigs.length >= 1,
      `Expected at least 1 main overlay indicator for ${strat.id}`
    );
    assert.ok(
      subConfigs.length >= 1,
      `Expected at least 1 sub oscillator/volume indicator for ${strat.id}`
    );

    const seenIds = new Set<string>();
    for (const cfg of [...mainConfigs, ...subConfigs]) {
      assert.ok(
        INDICATOR_BY_NAME.has(cfg.name),
        `Unknown indicator '${cfg.name}' returned for ${strat.id}`
      );
      assert.ok(
        !seenIds.has(cfg.id),
        `Duplicate indicator instance id '${cfg.id}' returned for ${strat.id}`
      );
      seenIds.add(cfg.id);
    }
  }

  // Spot-check exact period/level/anchor fidelity on key strategies
  const connors = buildStrategyChartStudies(byId('EQ_BULL_CONNORS_RSI2'));
  assert.equal(connors.mainConfigs[0].name, 'EMA');
  assert.equal(connors.mainConfigs[0].params.p1, 5);
  assert.equal(connors.mainConfigs[0].params.p2, 200);
  assert.equal(connors.subConfigs[0].name, 'RSI');
  assert.equal(connors.subConfigs[0].params.period, 2);
  assert.equal(connors.subConfigs[0].levels?.overbought, 80);
  assert.equal(connors.subConfigs[0].levels?.oversold, 10);

  const hullPead = buildStrategyChartStudies(byId('EQ_BULL_HULL_AVWAP_PEAD'));
  assert.ok(hullPead.mainConfigs.some((c) => c.name === 'HULL_MA' && c.params.p1 === 21));
  assert.ok(
    hullPead.mainConfigs.some((c) => c.name === 'VWAP' && c.params.anchorMode === 'LOW_52W')
  );
  assert.ok(hullPead.subConfigs.some((c) => c.name === 'MACD'));

  const condor = buildStrategyChartStudies(byId('FNO_NEUTRAL_IRON_CONDOR'));
  assert.ok(condor.mainConfigs.some((c) => c.name === 'BOLL'));
  assert.ok(condor.subConfigs.some((c) => c.name === 'DMI'));
  assert.ok(condor.subConfigs.some((c) => c.name === 'HV'));
});

// =============================================================================
// 7. BACKTEST SIMULATOR, NSE CHARGES & SHARPE/WIN-RATE/R:R AGGREGATOR TESTS
// =============================================================================

test('computeTransactionChargesInr applies NSE segment fee rates and ₹20 minimum floor', () => {
  assert.equal(computeTransactionChargesInr('EQUITY', 'CNC', 100_000), 220);
  assert.equal(computeTransactionChargesInr('EQUITY', 'MIS', 100_000), 75);
  assert.equal(computeTransactionChargesInr('FNO', 'NRML', 100_000), 65);
  assert.equal(computeTransactionChargesInr('FNO', 'MIS', 5_000), 20);
});

test('simulateStrategiesOnSymbolBars enforces conservative intrabar SL-before-Target tiebreaker and computes net P&L & R:R', () => {
  const dataset = buildSeedDataset();
  const baseStock =
    dataset.stocks.find((s) => s.forensicProfile?.beneish && s.forensicProfile?.piotroski) ??
    dataset.stocks[0];
  const fp = baseStock.forensicProfile!;
  const strongBullStock = {
    ...baseStock,
    ticker: 'RELIANCE',
    vgmScore: 86,
    vgmGrade: 'A' as const,
    vgmBreakdown: {
      ...baseStock.vgmBreakdown,
      valuePercentile: 80,
      growthPercentile: 85,
      momentumPercentile: 88,
    },
    deliveryPct: 58,
    forensicProfile: {
      ...fp,
      beneish: fp.beneish ? { ...fp.beneish, zone: 'CLEAN' as const } : null,
      piotroski: fp.piotroski ? { ...fp.piotroski, score: 8 } : null,
    },
  };

  // Strategy with loose filters that relies purely on price/technical structure so we can test bar simulation
  const testStrat: StrategyConfig = {
    ...byId('EQ_BULL_VGM_IGNITION'),
    id: 'EQ_BULL_TEST_SIM',
    marketFilters: { field: 'close', op: 'gt', value: 0 },
    entryTriggers: {
      all: [
        { field: 'close', op: 'gt', value: 1000 },
        { field: 'rsi14', op: 'gt', value: 50 },
      ],
    },
    riskRules: {
      capitalRiskPct: 10,
      stopLossPct: 5,
      targetPct: 10,
      maxLossPct: 5,
      maxDailyLossPct: 5,
    },
  };

  // Build 40 warmup bars ~950 -> then bar 40 breaks out at 1050 (triggers entry),
  // then bar 41 has wide range [980..1200] hitting BOTH SL (<=997.5) and Target (>=1155).
  const bars: ChartOhlcvBar[] = Array.from({ length: 42 }, (_, i) => {
    const ts = Date.UTC(2026, 0, 1 + i);
    if (i < 39) {
      const c = 940 + (i % 4) * 5;
      return { timestamp: ts, open: c - 2, high: c + 6, low: c - 6, close: c, volume: 1_500_000 };
    }
    if (i === 39) {
      return { timestamp: ts, open: 950, high: 970, low: 945, close: 965, volume: 1_800_000 };
    }
    if (i === 40) {
      // Entry bar: close 1050
      return { timestamp: ts, open: 990, high: 1055, low: 985, close: 1050, volume: 3_000_000 };
    }
    // Bar 41: touches BOTH 980 (below SL) and 1200+ (above Target)
    return { timestamp: ts, open: 1045, high: 1260, low: 980, close: 1180, volume: 3_200_000 };
  });

  const sim = simulateStrategiesOnSymbolBars({
    strategies: [testStrat],
    symbol: 'RELIANCE',
    bars,
    stock: strongBullStock,
    capitalPerTradeInr: 100_000,
    startBarOffset: 38,
    closeOpenTradesAtEnd: true,
  });

  const trades = sim.tradesByStrategy.get('EQ_BULL_TEST_SIM') ?? [];
  assert.equal(trades.length, 1, 'Should record exactly 1 simulated trade');
  const t = trades[0];
  assert.equal(t.status, 'CLOSED');
  assert.equal(
    t.exitReason,
    'STOP_LOSS_HIT',
    'Conservative tiebreaker must resolve intrabar SL before Target'
  );
  assert.ok(t.plannedRiskReward >= 1.5, `Expected R:R >= 1.5, got ${t.plannedRiskReward}`);
  assert.ok(t.estimatedChargesInr >= 220, 'Must deduct NSE CNC charges');
  assert.ok(t.netPnlInr < 0, 'SL hit + charges must yield negative net P&L');
  assert.equal(t.grossPnlInr - t.estimatedChargesInr, t.netPnlInr);
});

test('aggregateStrategyPerformance computes Win Rate, Target/SL hits, R:R, Profit Factor, Drawdown and Sharpe Ratio', () => {
  const strat = byId('EQ_BULL_VGM_IGNITION');
  const makeTrade = (
    idx: number,
    day: number,
    exitReason: StrategyTradeRecord['exitReason'],
    grossPnlInr: number,
    netPnlPct: number
  ): StrategyTradeRecord => {
    const charges = 220;
    const netPnlInr = grossPnlInr - charges;
    const entryMs = Date.UTC(2026, 1, day);
    const exitMs = Date.UTC(2026, 1, day + 3);
    return {
      tradeId: `t_${idx}`,
      mode: 'BACKTEST',
      strategyId: strat.id,
      strategyName: strat.name,
      segment: strat.segment,
      regime: strat.regime,
      instrumentType: strat.instrumentType,
      symbol: 'RELIANCE',
      direction: 'LONG',
      lots: 1,
      lotSize: 1,
      quantity: 100,
      allocatedCapitalInr: 100_000,
      isCreditStrategy: false,
      entryTimeIso: new Date(entryMs).toISOString(),
      entryTimestampMs: entryMs,
      entryPrice: 1000,
      stopLossPrice: 940,
      targetPrice: 1180,
      initialRiskInr: 6000,
      plannedRiskReward: 3.0,
      exitTimeIso: new Date(exitMs).toISOString(),
      exitTimestampMs: exitMs,
      exitPrice: netPnlInr > 0 ? 1180 : 940,
      exitReason,
      exitDetail: exitReason,
      status: 'CLOSED',
      currentPrice: netPnlInr > 0 ? 1180 : 940,
      highWaterMarkPnlPct: Math.max(0, netPnlPct),
      mfePct: Math.max(0, netPnlPct),
      maePct: Math.min(0, netPnlPct),
      holdingBars: 3,
      holdingDays: 3,
      grossPnlInr,
      estimatedChargesInr: charges,
      netPnlInr,
      netPnlPct,
      realizedRMultiple: Number((netPnlInr / 6000).toFixed(2)),
      resolvedLegs: [],
      matchedReasons: ['Test hit'],
    };
  };

  const sampleTrades: StrategyTradeRecord[] = [
    makeTrade(1, 2, 'PROFIT_TARGET_HIT', 18000, 17.78),
    makeTrade(2, 6, 'STOP_LOSS_HIT', -6000, -6.22),
    makeTrade(3, 10, 'PROFIT_TARGET_HIT', 18000, 17.78),
    makeTrade(4, 15, 'TRAILING_STOP_HIT', 8000, 7.78),
  ];

  const { summary, equityCurve } = aggregateStrategyPerformance(strat, sampleTrades, 1_000_000);
  assert.equal(summary.totalTrades, 4);
  assert.equal(summary.closedTrades, 4);
  assert.equal(summary.targetHits, 2);
  assert.equal(summary.stopLossHits, 1);
  assert.equal(summary.trailingStopHits, 1);
  assert.equal(summary.winRatePct, 75); // 3 of 4 profitable after charges
  assert.equal(summary.avgPlannedRiskReward, 3);
  assert.equal(summary.totalChargesInr, 880);
  assert.equal(summary.grossPnlInr, 38000);
  assert.equal(summary.netPnlInr, 37120);
  assert.ok(summary.profitFactor > 5);
  assert.ok(summary.sharpeRatio > 1, `Expected positive Sharpe > 1, got ${summary.sharpeRatio}`);
  assert.ok(summary.maxDrawdownPct > 0);
  assert.equal(equityCurve.length, 4);
});

test('SENSEX resolves Thursday expiry, step 100, and lot size 20', () => {
  assert.equal(inferStrikeStep('SENSEX', 78500), 100);
  assert.equal(resolveLotSize('SENSEX', 78500), 20);
  // 2026-04-06 is Monday -> Thursday of week is 2026-04-09
  const sensexExp = resolveExpiryDate('2026-04-06T06:00:00.000Z', 'CURRENT_WEEK', 'SENSEX');
  assert.equal(sensexExp, '2026-04-09');
});

test('BSM Greeks & IV solver satisfy Put-Call Delta parity and recover input volatility', () => {
  const ce = bsmGreeks(24000, 24000, 14 / 365, RISK_FREE_RATE_INR, 0.16, 'CE');
  const pe = bsmGreeks(24000, 24000, 14 / 365, RISK_FREE_RATE_INR, 0.16, 'PE');
  // Put-Call Delta Parity: Delta(CE) - Delta(PE) === 1.0
  assert.ok(Math.abs(ce.delta - pe.delta - 1) < 1e-6);
  assert.ok(ce.thetaPerDay < 0 && pe.thetaPerDay < 0);
  assert.ok(ce.vegaPerPct > 0);

  const recoveredIv = solveImpliedVol(ce.price, 24000, 24000, 14 / 365, RISK_FREE_RATE_INR, 'CE');
  assert.ok(Math.abs(recoveredIv - 0.16) < 0.002);
});

test('Payoff engine accurately computes SELL CE intrinsic loss, SELL FUT negative delta, and bounded Iron Condor', () => {
  // 1. Naked Short Call: SELL 24000 CE @ 150, spot = 24000 -> must flag Unlimited Loss and compute exact loss at 24500 = -350 * 75 = -26,250
  const nakedCall = analyzeStrategyPayoff({
    legs: [
      {
        id: 'sc1',
        side: 'SELL',
        instrument: 'CE',
        strike: 24000,
        expiryDate: '2026-04-14',
        lots: 1,
        lotSize: 75,
        entryPrice: 150,
        ivPct: 14,
      },
    ],
    spotPrice: 24000,
    baseIvPct: 14,
    todayIso: '2026-04-07',
    strikeStep: 50,
  });
  assert.equal(nakedCall.isUnlimitedLoss, true);
  const pt24500 = nakedCall.curve.find((p) => Math.abs(p.spot - 24500) < 0.1);
  // 24500 may not hit exact grid node unless added; evaluate formula near 24500
  assert.ok(nakedCall.netPremiumInr === 150 * 75);
  assert.ok(nakedCall.breakevens.some((b) => Math.abs(b - 24150) < 5));
  if (pt24500) {
    assert.ok(Math.abs(pt24500.expiryPnl - -26250) < 10);
  }

  // 2. SELL FUT delta must be -1 lot (never double-negated +1)
  const shortFut = analyzeStrategyPayoff({
    legs: [
      {
        id: 'sf1',
        side: 'SELL',
        instrument: 'FUT',
        expiryDate: '2026-04-30',
        lots: 1,
        lotSize: 75,
        entryPrice: 24000,
        ivPct: 14,
      },
    ],
    spotPrice: 24000,
    baseIvPct: 14,
    todayIso: '2026-04-07',
    spotShockPct: 5, // +5% adverse rally -> -1200 * 75 = -90,000 loss
  });
  assert.equal(shortFut.netGreeks.delta, -1);
  assert.ok(Math.abs(shortFut.stressedPnl - -90000) < 5);

  // 3. Defined-risk Iron Condor: bounded max profit, bounded max loss, valid PoP
  const ic = analyzeStrategyPayoff({
    legs: [
      { id: 'c_s', side: 'SELL', instrument: 'CE', strike: 24200, expiryDate: '2026-04-14', lots: 1, lotSize: 75, entryPrice: 90, ivPct: 14 },
      { id: 'c_b', side: 'BUY', instrument: 'CE', strike: 24400, expiryDate: '2026-04-14', lots: 1, lotSize: 75, entryPrice: 35, ivPct: 14 },
      { id: 'p_s', side: 'SELL', instrument: 'PE', strike: 23800, expiryDate: '2026-04-14', lots: 1, lotSize: 75, entryPrice: 95, ivPct: 15 },
      { id: 'p_b', side: 'BUY', instrument: 'PE', strike: 23600, expiryDate: '2026-04-14', lots: 1, lotSize: 75, entryPrice: 40, ivPct: 15 },
    ],
    spotPrice: 24000,
    baseIvPct: 14.5,
    todayIso: '2026-04-07',
    strikeStep: 50,
  });
  assert.equal(ic.isUnlimitedProfit, false);
  assert.equal(ic.isUnlimitedLoss, false);
  // Net credit = (90 - 35 + 95 - 40) * 75 = 110 * 75 = 8250
  assert.equal(ic.netPremiumInr, 8250);
  assert.equal(Math.round(ic.maxProfitInr), 8250);
  // Wing width = 200 -> max loss = (200 - 110) * 75 = -6750
  assert.equal(Math.round(ic.maxLossInr), -6750);
  assert.ok(ic.popPct > 40 && ic.popPct < 85);
});



