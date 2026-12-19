import test from 'node:test';
import assert from 'node:assert/strict';
import type { ChartOhlcvBar, StockRecord, TapeInstrument } from '../../src/types/market.ts';
import {
  computeIndexHeavyweightBreadth,
  computeNiftyHeavyweightBreadth,
  evaluateNiftyIndexDecision,
  NIFTY_HEAVYWEIGHT_WEIGHTS,
  type NiftyIndexDecisionInput,
} from './niftyIndexEngine.ts';
import {
  assertAllowedIndexOiSymbol,
  evaluateIndexOiIntelligence,
} from './indexOiEngine.ts';
import { runNiftyIndexBacktest } from './niftyIndexBacktester.ts';

function makeHeavyweightStocks(changePct: number): StockRecord[] {
  return Object.keys(NIFTY_HEAVYWEIGHT_WEIGHTS).map((ticker) => ({
    ticker,
    name: ticker,
    sector: 'Financial Services',
    cmp: 1500,
    change1dPct: changePct,
    above50Dma: changePct > 0,
    above200Dma: changePct > 0,
    high52w: 1700,
    low52w: 1200,
    vgmScore: 70,
    vgmGrade: 'B',
  })) as unknown as StockRecord[];
}

function makeBaseInput(): NiftyIndexDecisionInput {
  return {
    spotPrice: 24500,
    vixLevel: 13.8,
    vixChangePct: -1.5,
    dteDays: 3,
    expiryIso: '2026-12-22',
    lotSize: 75,
    strikeStep: 50,
    lots: 1,
    horizon: 'INTRADAY',
    regime: {
      regime: 'TREND_UP',
      riskScale: 1,
      allowNewLongs: true,
      allowNewShorts: false,
      advancePct: 68,
      above50DmaPct: 65,
      niftyChangePct: 0.75,
      vixLevel: 13.8,
      vixChangePct: -1.5,
      summary: 'Trend-Up',
    },
    breadthInternals: {
      totalStocks: 100,
      advancers: 68,
      decliners: 32,
      unchanged: 0,
      adRatio: 2.1,
      above50DmaCount: 65,
      above50DmaPct: 65,
      above200DmaCount: 62,
      above200DmaPct: 62,
      near52wHighCount: 20,
      near52wLowCount: 4,
      highLowSpread: 16,
      regime: 'STRONG_BULL',
    },
    fiiPulse: {
      asOfLabel: 'Today',
      fiiIndexFutCr: 1200,
      fiiIndexOptCr: 450,
      fiiStockFutCr: 600,
      fiiStockOptCr: 100,
      netFiiDerivCr: 1800,
      stance: 'RISK_ON_BULLISH',
    },
    heavyweightBreadth: computeNiftyHeavyweightBreadth(makeHeavyweightStocks(1.1), [
      { symbol: 'BANK NIFTY', label: 'Bank Nifty', lastValue: 52500, change1dPct: 1.2 } as unknown as TapeInstrument,
    ]),
    altronHud: {
      t15m: 1,
      t1h: 1,
      t4h: 1,
      t1d: 1,
      primTrend: 1,
      rsi: 62,
      advMacd: 1,
      volRatio: 1.3,
      volOk: true,
      volMode: 'SLOT',
      orH: 24420,
      orL: 24310,
      inOR: false,
      orStatus: 'ABOVE',
      sniperLine: 24410,
      stUp: true,
      side: 1,
      stars: 6,
      maxStars: 7,
      starBreakdown: {} as never,
      gapAtr: 0.2,
      orW: 110,
      stopAtr: 0.8,
      roomOk: true,
      roomDistAtr: 2.1,
      ctxOk: true,
      idxTr: 1,
      idxD: 1,
      secTr: 1,
      sectorSymbol: null,
    } as never,
    gfsSnapshot: { longTrend: true, shortTrend: false } as never,
    hm15m: {
      rsi9: 58,
      ema3: 54,
      wma21: 48,
      spread: 6,
      wmaSlope: 0.8,
      ema8: 24440,
      ema20: 24390,
      atr14: 60,
      bbUpper: 24560,
      bbMid: 24430,
      bbLower: 24300,
      bbWidthPct: 1.06,
      bbSqueeze: false,
      distToEma8Pct: 0.25,
      distToEma20Pct: 0.45,
      volRatio: 1.2,
      mode: 'BALANCED_EARLY',
      signal: 'EARLY_BUY_TURN',
      earlyAction: 'ENTER_LONG',
      side: 'LONG',
      headline: 'Early Entry',
      reasons: [],
      entryPrice: 24500,
      stopLoss: 24410,
      partialExitHint: '',
      score: 88,
    },
    hm1h: null,
    hm1d: null,
    oiWall: {
      symbol: 'NIFTY',
      spotPrice: 24500,
      callWallStrike: 24800,
      callWallDistPct: 1.22,
      putWallStrike: 24300,
      putWallDistPct: 0.82,
      pcrOi: 1.32,
      netGexScore: -12.5,
      gammaRegime: 'TREND_EXPANSION',
      shortCoveringDetected: true,
      oiWallBlocked: false,
      summary: 'TREND_EXPANSION',
    },
    maxPainStrike: 24500,
    atmIvPct: 13.5,
    ivRank: 30,
  };
}

test('NIFTY Index Engine selects TREND_BULL when all 5 pillars align bullish', () => {
  const res = evaluateNiftyIndexDecision(makeBaseInput());
  assert.equal(res.playbook, 'TREND_BULL');
  assert.equal(res.side, 'LONG');
  assert.ok(res.compositeScore >= 60, `Expected high bullish score, got ${res.compositeScore}`);
  assert.ok(res.recommendedLegs.length >= 1);
  assert.equal(res.recommendedLegs[0].instrument, 'CE');
  assert.ok(res.riskPlan.spotStopLoss !== null && res.riskPlan.spotStopLoss < res.spotPrice);
});

test('NIFTY Index Engine selects TREND_BEAR when bearish regime, ORB breakdown, and HM EARLY_SHORT align', () => {
  const inp = makeBaseInput();
  inp.regime.regime = 'RISK_OFF_SELL';
  inp.fiiPulse!.stance = 'DEFENSIVE_BEARISH';
  inp.fiiPulse!.fiiIndexFutCr = -1400;
  inp.breadthInternals.regime = 'DISTRIBUTION';
  inp.heavyweightBreadth = computeNiftyHeavyweightBreadth(makeHeavyweightStocks(-1.2), [
    { symbol: 'BANK NIFTY', label: 'Bank Nifty', lastValue: 51000, change1dPct: -1.4 } as unknown as TapeInstrument,
  ]);
  inp.altronHud!.orStatus = 'BELOW';
  inp.altronHud!.stUp = false;
  inp.altronHud!.t15m = -1;
  inp.altronHud!.t1h = -1;
  inp.gfsSnapshot = { longTrend: false, shortTrend: true } as never;
  inp.hm15m!.signal = 'EARLY_SHORT';
  inp.hm15m!.side = 'SHORT';
  inp.hm15m!.stopLoss = 24590;
  inp.oiWall!.pcrOi = 0.65;
  inp.oiWall!.shortCoveringDetected = false;

  const res = evaluateNiftyIndexDecision(inp);
  assert.equal(res.playbook, 'TREND_BEAR');
  assert.equal(res.side, 'SHORT');
  assert.ok(res.compositeScore <= -50);
  assert.equal(res.recommendedLegs[0].instrument, 'PE');
  assert.ok(res.riskPlan.spotStopLoss !== null && res.riskPlan.spotStopLoss > res.spotPrice);
});

test('NIFTY Index Engine routes PINNING + Squeeze / Range to defined-risk RANGE_PIN_CONDOR outside OI walls', () => {
  const inp = makeBaseInput();
  inp.regime.regime = 'RANGE_CHOP';
  inp.fiiPulse!.stance = 'HEDGED_NEUTRAL';
  inp.fiiPulse!.fiiIndexFutCr = 50;
  inp.breadthInternals.regime = 'NEUTRAL';
  inp.heavyweightBreadth = computeNiftyHeavyweightBreadth(makeHeavyweightStocks(0.02), []);
  inp.altronHud!.orStatus = 'INSIDE';
  inp.gfsSnapshot = { longTrend: false, shortTrend: false } as never;
  inp.hm15m!.signal = 'SQUEEZE_SKIP';
  inp.hm15m!.bbSqueeze = true;
  inp.hm15m!.side = 'NEUTRAL';
  inp.oiWall = {
    symbol: 'NIFTY',
    spotPrice: 24500,
    callWallStrike: 24700,
    callWallDistPct: 0.82,
    putWallStrike: 24300,
    putWallDistPct: 0.82,
    pcrOi: 1.0,
    netGexScore: 22,
    gammaRegime: 'PINNING',
    shortCoveringDetected: false,
    oiWallBlocked: false,
    summary: 'PINNING',
  };

  const res = evaluateNiftyIndexDecision(inp);
  assert.equal(res.playbook, 'RANGE_PIN_CONDOR');
  assert.equal(res.side, 'NEUTRAL');
  assert.equal(res.recommendedLegs.length, 4);
  assert.ok(res.riskPlan.netPremiumInr > 0, 'Expected net credit on Iron Condor');
});

test('NIFTY Index Engine blocks hollow index spikes via Heavyweight Divergence guard', () => {
  const inp = makeBaseInput();
  // Heavyweights strongly negative while index ORB/HM look bullish
  inp.heavyweightBreadth = computeNiftyHeavyweightBreadth(makeHeavyweightStocks(-1.3), [
    { symbol: 'BANK NIFTY', label: 'Bank Nifty', lastValue: 51000, change1dPct: -1.5 } as unknown as TapeInstrument,
  ]);
  const res = evaluateNiftyIndexDecision(inp);
  assert.equal(res.playbook, 'STAND_ASIDE');
  assert.ok(res.warnings.some((w) => w.includes('Heavyweight Divergence')));
});

test('NIFTY Index Backtester replays bars and computes realistic net PnL after charges', () => {
  const bars: ChartOhlcvBar[] = [];
  let p = 24000;
  const startMs = Date.parse('2026-11-02T09:15:00+05:30');
  for (let day = 0; day < 8; day++) {
    const dayBase = startMs + day * 86_400_000;
    for (let slot = 0; slot < 25; slot++) {
      const ts = dayBase + slot * 15 * 60_000;
      const step = day % 2 === 0 ? 14 : -11;
      const open = p;
      const close = p + step;
      bars.push({
        timestamp: ts,
        open,
        high: Math.max(open, close) + 12,
        low: Math.min(open, close) - 10,
        close,
        volume: 120000,
      });
      p = close;
    }
  }

  const bt = runNiftyIndexBacktest({
    bars,
    timeframe: '15m',
    mode: 'REGIME_ADAPTIVE',
    vehicle: 'ATM_OPTION_PROXY',
    lots: 1,
  });

  assert.equal(bt.ok, true);
  assert.ok(bt.totalTrades > 0, 'Expected at least 1 simulated NIFTY trade');
  assert.ok(bt.totalChargesInr > 0, 'Expected non-zero Indian F&O charges');
  assert.equal(bt.totalNetPnlInr, bt.totalGrossPnlInr - bt.totalChargesInr);
});

test('Index OI Engine strictly restricts symbols to NIFTY and SENSEX only', () => {
  assert.equal(assertAllowedIndexOiSymbol('NIFTY'), 'NIFTY');
  assert.equal(assertAllowedIndexOiSymbol('NSE:NIFTY 50'), 'NIFTY');
  assert.equal(assertAllowedIndexOiSymbol('SENSEX'), 'SENSEX');
  assert.equal(assertAllowedIndexOiSymbol('BSE:SENSEX'), 'SENSEX');
  assert.equal(assertAllowedIndexOiSymbol('BANKNIFTY'), null);
  assert.equal(assertAllowedIndexOiSymbol('FINNIFTY'), null);
  assert.equal(assertAllowedIndexOiSymbol('RELIANCE'), null);

  assert.equal(
    evaluateIndexOiIntelligence({
      symbol: 'BANKNIFTY',
      spotPrice: 52000,
      strikeStep: 100,
      expiryIso: '2026-12-24',
      sourceMode: 'BROKER_LIVE',
      rows: [],
    }),
    null
  );

  assert.throws(() =>
    evaluateNiftyIndexDecision({
      ...makeBaseInput(),
      symbol: 'BANKNIFTY' as never,
    })
  );
});

test('Index OI Engine ignores BSM_THEORETICAL OI and detects Call/Put Writer Traps on live SENSEX & NIFTY chains', () => {
  const sampleRows = [
    { strike: 78300, ce: { oi: 120000, chgOi: -5000 }, pe: { oi: 480000, chgOi: 95000 } },
    { strike: 78400, ce: { oi: 180000, chgOi: -12000 }, pe: { oi: 520000, chgOi: 110000 } },
    { strike: 78500, ce: { oi: 550000, chgOi: -48000 }, pe: { oi: 420000, chgOi: 85000 } },
    { strike: 78600, ce: { oi: 490000, chgOi: -35000 }, pe: { oi: 210000, chgOi: 35000 } },
  ];

  // Modeled BSM_THEORETICAL OI must be ignored
  const bsmRes = evaluateIndexOiIntelligence({
    symbol: 'SENSEX',
    spotPrice: 78480,
    strikeStep: 100,
    expiryIso: '2026-12-24',
    sourceMode: 'BSM_THEORETICAL',
    rows: sampleRows,
  });
  assert.ok(bsmRes !== null);
  assert.equal(bsmRes.oiAvailable, false);
  assert.equal(bsmRes.oiScore, 0);
  assert.equal(bsmRes.oiRegime, 'UNAVAILABLE');

  // BROKER_LIVE OI should detect Call Trap Squeeze on SENSEX
  const liveSensexOi = evaluateIndexOiIntelligence({
    symbol: 'SENSEX',
    spotPrice: 78480,
    strikeStep: 100,
    expiryIso: '2026-12-24',
    sourceMode: 'BROKER_LIVE',
    rows: sampleRows,
  });
  assert.ok(liveSensexOi !== null);
  assert.equal(liveSensexOi.symbol, 'SENSEX');
  assert.equal(liveSensexOi.oiAvailable, true);
  assert.equal(liveSensexOi.callTrapSqueeze, true);
  assert.equal(liveSensexOi.oiRegime, 'CALL_TRAP_SQUEEZE');
  assert.ok(liveSensexOi.oiScore > 40);

  // Plug live SENSEX OI into decision engine (lotSize=20, strikeStep=100)
  const inp = makeBaseInput();
  inp.symbol = 'SENSEX';
  inp.spotPrice = 78480;
  inp.lotSize = 20;
  inp.strikeStep = 100;
  inp.heavyweightBreadth = computeIndexHeavyweightBreadth('SENSEX', makeHeavyweightStocks(0.9), []);
  inp.indexOi = liveSensexOi;
  const sensexDec = evaluateNiftyIndexDecision(inp);
  assert.equal(sensexDec.symbol, 'SENSEX');
  assert.equal(sensexDec.oiAvailable, true);
  assert.equal(sensexDec.playbook, 'TREND_BULL');
  assert.equal(sensexDec.recommendedLegs[0].lotSize, 20);
});
