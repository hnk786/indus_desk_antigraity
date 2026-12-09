import {
  aggregateStrategyPerformance,
  buildIndicatorSnapshotFromTerminal,
  buildRollingSnapshotsForBars,
  buildSyntheticStockFallback,
  evaluateStrategy,
  simulateStrategiesOnSymbolBars,
} from '../../../server/engines/strategy';
import { isIndexTicker, isNiftyFnoTicker } from '../../data/nseUniverses';
import type {
  CalendarEvent,
  ChartOhlcvBar,
  IndicatorInstanceConfig,
  InstitutionalDeal,
  Reg30Disclosure,
  RrgQuadrant,
  StockMfOwnership,
  StockRecord,
  TechnicalScanRecord,
} from '../../types/market';
import type {
  MarketTick,
  Signal,
  StrategyConfig,
  StrategyPerformanceSummary,
  StrategyTradeRecord,
} from '../../types/strategy';
import { createIndicatorInstance } from './indicatorRegistry';

export interface StrategyHistoricalMark {
  kind: 'ENTRY' | 'EXIT';
  tradeId: string;
  timestamp: number;
  barIndex: number;
  price: number;
  high: number;
  low: number;
  direction: 'LONG' | 'SHORT' | 'NEUTRAL';
  badge: string;
  title: string;
  color: string;
  signal?: Signal;
  trade: StrategyTradeRecord;
}

export interface StrategyChartOverlayResult {
  activeSignal: Signal | null;
  latestBarSignal: Signal | null;
  historicalMarks: StrategyHistoricalMark[];
  simulatedTrades: StrategyTradeRecord[];
  chartSummary: StrategyPerformanceSummary | null;
  diagnosticsSummary: string;
}

function formatShortPrice(n: number): string {
  return n >= 1000 ? `₹${Math.round(n).toLocaleString('en-IN')}` : `₹${n.toFixed(1)}`;
}

/**
 * Evaluates a StrategyConfig against every symbol in an active watchlist
 * using live stock fundamentals + cached technical scans.
 */
export function evaluateStrategyOnWatchlistSymbols(input: {
  strategy: StrategyConfig;
  symbols: string[];
  stockMap: Map<string, StockRecord>;
  techRecords: Record<string, TechnicalScanRecord>;
  deals: InstitutionalDeal[];
  disclosures: Reg30Disclosure[];
  calendars: CalendarEvent[];
  sectorQuadrantMap: Map<string, RrgQuadrant>;
  ownershipMap: Record<string, StockMfOwnership>;
  indiaVix: number | null;
  accountEquityInr?: number;
}): {
  signalBySymbol: Map<string, Signal>;
  matchedSignals: Signal[];
} {
  const {
    strategy,
    symbols,
    stockMap,
    techRecords,
    deals,
    disclosures,
    calendars,
    sectorQuadrantMap,
    ownershipMap,
    indiaVix,
    accountEquityInr = 1_000_000,
  } = input;

  const signalBySymbol = new Map<string, Signal>();
  const matchedSignals: Signal[] = [];
  const nowIso = new Date().toISOString();
  const seen = new Set<string>();

  for (const rawSym of symbols) {
    const sym = rawSym.toUpperCase();
    if (!sym || seen.has(sym)) continue;
    seen.add(sym);

    const stock = stockMap.get(sym);
    if (!stock) continue;

    const tick: MarketTick = {
      symbol: sym,
      timestampIso: nowIso,
      open: stock.cmp,
      high: stock.cmp,
      low: stock.cmp,
      close: stock.cmp,
      volume: 1_000_000,
      indiaVix: indiaVix ?? 14.5,
    };

    const snapshot = buildIndicatorSnapshotFromTerminal({
      stock,
      tick,
      techScan: techRecords[sym] ?? null,
      mfOwnership: ownershipMap[sym] ?? null,
      deals,
      disclosures,
      calendars,
      sectorQuadrantMap,
      indiaVix: indiaVix ?? 14.5,
      referenceTimestampIso: nowIso,
    });

    if (isIndexTicker(sym)) {
      snapshot.isIndex = true;
      snapshot.isFnoEligible = true;
    }

    const res = evaluateStrategy(strategy, tick, snapshot, accountEquityInr);
    if (res.matched && res.signal) {
      signalBySymbol.set(sym, res.signal);
      matchedSignals.push(res.signal);
    }
  }

  matchedSignals.sort((a, b) => b.confidenceScore - a.confidenceScore);
  return { signalBySymbol, matchedSignals };
}

/**
 * Evaluates a StrategyConfig bar-by-bar across loaded chart candles (`visibleBars`)
 * to generate paired Entry & Exit price markers, R:R connectors, and win-rate/Sharpe summary.
 */
export function evaluateStrategyChartMarks(input: {
  strategy: StrategyConfig;
  symbol: string;
  bars: ChartOhlcvBar[];
  stock: StockRecord | null;
  techScan?: TechnicalScanRecord | null;
  mfOwnership?: StockMfOwnership | null;
  deals: InstitutionalDeal[];
  disclosures: Reg30Disclosure[];
  calendars: CalendarEvent[];
  sectorQuadrantMap?: Map<string, RrgQuadrant>;
  indiaVix?: number | null;
  accountEquityInr?: number;
  maxHistoricalMarks?: number;
}): StrategyChartOverlayResult {
  const {
    strategy,
    symbol,
    bars,
    stock,
    techScan = null,
    mfOwnership = null,
    deals,
    disclosures,
    calendars,
    sectorQuadrantMap,
    indiaVix = 14.5,
    accountEquityInr = 1_000_000,
    maxHistoricalMarks = 8,
  } = input;

  if (bars.length < 25) {
    return {
      activeSignal: null,
      latestBarSignal: null,
      historicalMarks: [],
      simulatedTrades: [],
      chartSummary: null,
      diagnosticsSummary: 'Need at least 25 chart bars to evaluate strategy markers.',
    };
  }

  const upper = symbol.toUpperCase();
  const baseStock = stock ?? buildSyntheticStockFallback(upper, bars[bars.length - 1].close);
  const startBarOffset = Math.max(25, bars.length - 140);

  const { tradesByStrategy, latestSignalByStrategy } = simulateStrategiesOnSymbolBars({
    strategies: [strategy],
    symbol: upper,
    bars,
    stock: baseStock,
    techScan,
    mfOwnership,
    deals,
    disclosures,
    calendars,
    sectorQuadrantMap,
    indiaVix,
    capitalPerTradeInr: 100_000,
    mode: 'BACKTEST',
    startBarOffset,
    maxTradesPerStrategy: 24,
    closeOpenTradesAtEnd: false,
  });

  const allTrades = tradesByStrategy.get(strategy.id) ?? [];
  const recentTrades = allTrades.slice(-maxHistoricalMarks);
  const { summary: chartSummary } = aggregateStrategyPerformance(strategy, allTrades, 100_000);

  // Map timestamps -> bar index + high/low for clean pin placement without candle overlap
  const barByTs = new Map<number, { idx: number; bar: ChartOhlcvBar }>();
  for (let i = 0; i < bars.length; i++) {
    barByTs.set(bars[i].timestamp, { idx: i, bar: bars[i] });
  }

  const historicalMarks: StrategyHistoricalMark[] = [];
  for (const t of recentTrades) {
    const entryMeta = barByTs.get(t.entryTimestampMs);
    const entryDir = t.direction;
    historicalMarks.push({
      kind: 'ENTRY',
      tradeId: t.tradeId,
      timestamp: t.entryTimestampMs,
      barIndex: entryMeta?.idx ?? 0,
      price: t.entryPrice,
      high: entryMeta?.bar.high ?? t.entryPrice,
      low: entryMeta?.bar.low ?? t.entryPrice,
      direction: entryDir,
      badge: entryDir === 'LONG' ? '▲ BUY' : entryDir === 'SHORT' ? '▼ SHORT' : '◆ SETUP',
      title: `${formatShortPrice(t.entryPrice)} (${t.plannedRiskReward.toFixed(1)}R)`,
      color: entryDir === 'LONG' ? '#0EA5E9' : entryDir === 'SHORT' ? '#F97316' : '#38BDF8',
      trade: t,
    });

    if (t.status === 'CLOSED' && t.exitTimestampMs && typeof t.exitPrice === 'number') {
      const exitMeta = barByTs.get(t.exitTimestampMs);
      const isTarget = t.exitReason === 'PROFIT_TARGET_HIT';
      const isSl =
        t.exitReason === 'STOP_LOSS_HIT' || t.exitReason === 'MAX_DAILY_LOSS_CIRCUIT_BREAKER';
      const exitBadge = isTarget ? '✓ TGT' : isSl ? '✕ SL' : '⟳ EXIT';
      const exitColor = t.netPnlPct >= 0 ? '#10B981' : '#EF4444';
      const sign = t.netPnlPct >= 0 ? '+' : '';
      historicalMarks.push({
        kind: 'EXIT',
        tradeId: t.tradeId,
        timestamp: t.exitTimestampMs,
        barIndex: exitMeta?.idx ?? bars.length - 1,
        price: t.exitPrice,
        high: exitMeta?.bar.high ?? t.exitPrice,
        low: exitMeta?.bar.low ?? t.exitPrice,
        direction: entryDir,
        badge: exitBadge,
        title: `${formatShortPrice(t.exitPrice)} ${sign}${t.netPnlPct.toFixed(1)}% (${sign}${t.realizedRMultiple.toFixed(1)}R)`,
        color: exitColor,
        trade: t,
      });
    }
  }

  // Also check live-snapshot evaluation on latest bar with techScan override
  const { fullTerminalSnap } = buildRollingSnapshotsForBars({
    symbol: upper,
    bars,
    stock: baseStock,
    techScan,
    mfOwnership,
    deals,
    disclosures,
    calendars,
    sectorQuadrantMap,
    indiaVix,
    startBarOffset: bars.length - 1,
  });

  const latestBar = bars[bars.length - 1];
  const latestTick: MarketTick = {
    symbol: upper,
    timestampIso: new Date(latestBar.timestamp).toISOString(),
    open: latestBar.open,
    high: latestBar.high,
    low: latestBar.low,
    close: latestBar.close,
    volume: latestBar.volume,
    indiaVix: indiaVix ?? 14.5,
  };
  if (fullTerminalSnap) {
    if (isIndexTicker(upper)) {
      fullTerminalSnap.isIndex = true;
      fullTerminalSnap.isFnoEligible = true;
    } else {
      fullTerminalSnap.isFnoEligible = isNiftyFnoTicker(upper);
    }
  }

  const liveEval = fullTerminalSnap
    ? evaluateStrategy(strategy, latestTick, fullTerminalSnap, accountEquityInr)
    : { matched: false, signal: null, skipReason: undefined };

  const latestBarSignal = latestSignalByStrategy.get(strategy.id) ?? null;
  const activeSignal = liveEval.matched && liveEval.signal ? liveEval.signal : latestBarSignal;

  const diagnosticsSummary = activeSignal
    ? `Triggered on ${upper} (${activeSignal.confidenceScore}% conf)`
    : allTrades.length > 0
    ? `${allTrades.length} hits (${chartSummary.targetHits} TGT · ${chartSummary.stopLossHits} SL · ${chartSummary.winRatePct.toFixed(0)}% WR)`
    : liveEval.skipReason ?? 'Conditions not met on visible bars';

  return {
    activeSignal,
    latestBarSignal,
    historicalMarks,
    simulatedTrades: recentTrades,
    chartSummary,
    diagnosticsSummary,
  };
}

/**
 * Maps each of the 20 Core (+ 4 Bonus) Equity & F&O strategies to the exact
 * main-pane overlays and sub-pane oscillators/volume indicators used in its rules,
 * preserving exact indicator periods, OB/OS thresholds, and VWAP anchor modes.
 */
export function buildStrategyChartStudies(strategy: StrategyConfig): {
  mainConfigs: IndicatorInstanceConfig[];
  subConfigs: IndicatorInstanceConfig[];
} {
  const sid = strategy.id.toLowerCase();
  const mk = (
    name: string,
    overrides?: Partial<IndicatorInstanceConfig>
  ): IndicatorInstanceConfig =>
    createIndicatorInstance(name, {
      ...overrides,
      id: overrides?.id ?? `strat_${sid}_${name.toLowerCase()}`,
    });

  switch (strategy.id) {
    case 'EQ_BULL_VGM_IGNITION':
      return {
        mainConfigs: [
          mk('EMA', { params: { p1: 20, p2: 50, p3: 200, p4: 0, source: 'close' } }),
          mk('SUPERTREND', { params: { period: 10, mult: 3, source: 'hl2', showFill: true } }),
        ],
        subConfigs: [
          mk('VOL', { params: { ma1: 5, ma2: 20, spikeMult: 1.5 } }),
          mk('RS_NIFTY'),
        ],
      };

    case 'EQ_BULL_CONNORS_RSI2':
      return {
        mainConfigs: [
          mk('EMA', { params: { p1: 5, p2: 200, p3: 0, p4: 0, source: 'close' } }),
        ],
        subConfigs: [
          mk('RSI', {
            params: { period: 2, source: 'close', maType: 'NONE', maPeriod: 2 },
            levels: {
              showLevels: true,
              overbought: 80,
              midline: 50,
              oversold: 10,
              shadeZones: true,
              highlightBreach: true,
            },
          }),
        ],
      };

    case 'EQ_BULL_TTM_VCP_SQUEEZE':
      return {
        mainConfigs: [
          mk('BOLL', { params: { period: 20, stdDev: 2, source: 'close', showFill: true } }),
          mk('KELTNER', { params: { emaPeriod: 20, atrPeriod: 10, mult: 1.5, source: 'close', showFill: false } }),
          mk('DONCHIAN', { params: { period: 20, showMidline: false, showFill: false } }),
        ],
        subConfigs: [
          mk('TTM_SQUEEZE'),
          mk('CMF', { params: { period: 20 } }),
          mk('VOL', { params: { ma1: 5, ma2: 20, spikeMult: 1.4 } }),
          mk('RSI', { params: { period: 14, source: 'close', maType: 'EMA', maPeriod: 9 } }),
        ],
      };

    case 'EQ_BULL_HULL_AVWAP_PEAD':
      return {
        mainConfigs: [
          mk('HULL_MA', { params: { p1: 21, p2: 0, source: 'close' } }),
          mk('VWAP', { params: { anchorMode: 'LOW_52W', showBands: true, bandMult1: 1, bandMult2: 2 } }),
          mk('EMA', { params: { p1: 200, p2: 0, p3: 0, p4: 0, source: 'close' } }),
        ],
        subConfigs: [
          mk('MACD', { params: { fast: 12, slow: 26, signal: 9, maType: 'EMA', source: 'close', fourColor: true } }),
        ],
      };

    case 'EQ_BEAR_OBV_SAR_TOP':
      return {
        mainConfigs: [
          mk('SAR', { params: { step: 0.02, maxStep: 0.2 } }),
        ],
        subConfigs: [
          mk('OBV', { params: { maPeriod: 20 } }),
          mk('CCI', {
            params: { period: 20, constant: 0.015 },
            levels: {
              showLevels: true,
              overbought: 100,
              midline: 0,
              oversold: -100,
              shadeZones: true,
              highlightBreach: true,
            },
          }),
          mk('RSI', {
            params: { period: 14, source: 'close', maType: 'EMA', maPeriod: 9 },
            levels: { showLevels: true, overbought: 65, midline: 50, oversold: 30, shadeZones: true, highlightBreach: true },
          }),
        ],
      };

    case 'EQ_BEAR_CROWDED_EXHAUSTION':
      return {
        mainConfigs: [
          mk('EMA', { params: { p1: 20, p2: 50, p3: 200, p4: 0, source: 'close' } }),
        ],
        subConfigs: [
          mk('RSI', {
            params: { period: 14, source: 'close', maType: 'EMA', maPeriod: 9 },
            levels: { showLevels: true, overbought: 74, midline: 50, oversold: 30, shadeZones: true, highlightBreach: true },
          }),
          mk('MACD'),
        ],
      };

    case 'EQ_BEAR_VWAP_STAGE4_BREAK':
      return {
        mainConfigs: [
          mk('VWAP', { params: { anchorMode: 'LAST_60', showBands: true, bandMult1: 1, bandMult2: 2 } }),
          mk('SUPERTREND', { params: { period: 10, mult: 3, source: 'hl2', showFill: true } }),
          mk('EMA', { params: { p1: 50, p2: 200, p3: 0, p4: 0, source: 'close' } }),
        ],
        subConfigs: [
          mk('DMI', {
            params: { diPeriod: 14, adxSmooth: 14 },
            levels: { showLevels: true, overbought: 25, midline: 22, oversold: 15, shadeZones: false, highlightBreach: false },
          }),
          mk('CMF', { params: { period: 20 } }),
        ],
      };

    case 'EQ_NEUTRAL_VGM_PAIR':
      return {
        mainConfigs: [
          mk('EMA', { params: { p1: 20, p2: 50, p3: 200, p4: 0, source: 'close' } }),
        ],
        subConfigs: [
          mk('RS_NIFTY'),
          mk('VOL'),
        ],
      };

    case 'EQ_NEUTRAL_BB_VAL_RANGE':
      return {
        mainConfigs: [
          mk('BOLL', { params: { period: 20, stdDev: 2, source: 'close', showFill: true } }),
        ],
        subConfigs: [
          mk('DMI', {
            params: { diPeriod: 14, adxSmooth: 14 },
            levels: { showLevels: true, overbought: 25, midline: 18, oversold: 15, shadeZones: false, highlightBreach: false },
          }),
          mk('RSI', {
            params: { period: 14, source: 'close', maType: 'EMA', maPeriod: 9 },
            levels: { showLevels: true, overbought: 70, midline: 50, oversold: 34, shadeZones: true, highlightBreach: true },
          }),
          mk('MFI', {
            params: { period: 14 },
            levels: { showLevels: true, overbought: 80, midline: 50, oversold: 35, shadeZones: true, highlightBreach: true },
          }),
        ],
      };

    case 'EQ_NEUTRAL_LOW_BETA_SHIELD':
      return {
        mainConfigs: [
          mk('EMA', { params: { p1: 50, p2: 200, p3: 0, p4: 0, source: 'close' } }),
        ],
        subConfigs: [
          mk('ATR', { params: { period: 14, asPct: true } }),
          mk('HV', { params: { period: 20, maPeriod: 50 } }),
        ],
      };

    case 'FNO_BULL_CPR_VWAP_ST':
      return {
        mainConfigs: [
          mk('CPR_PIVOTS', { params: { formula: 'STANDARD', timeframe: 'AUTO', showCpr: true, showMidPivots: false } }),
          mk('VWAP', { params: { anchorMode: 'LAST_60', showBands: true, bandMult1: 1, bandMult2: 2 } }),
          mk('SUPERTREND', { params: { period: 10, mult: 3, source: 'hl2', showFill: true } }),
        ],
        subConfigs: [
          mk('DMI', {
            params: { diPeriod: 14, adxSmooth: 14 },
            levels: { showLevels: true, overbought: 25, midline: 22, oversold: 15, shadeZones: false, highlightBreach: false },
          }),
        ],
      };

    case 'FNO_BULL_TURTLE_CALL_SPREAD':
      return {
        mainConfigs: [
          mk('DONCHIAN', { params: { period: 20, showMidline: true, showFill: true } }),
        ],
        subConfigs: [
          mk('OBV', { params: { maPeriod: 20 } }),
          mk('VOL', { params: { ma1: 5, ma2: 20, spikeMult: 1.3 } }),
          mk('HV', { params: { period: 20, maPeriod: 50 } }),
        ],
      };

    case 'FNO_BULL_ICHIMOKU_PUT_CREDIT':
      return {
        mainConfigs: [
          mk('ICHIMOKU', { params: { tenkan: 9, kijun: 26, senkouB: 52, displacement: 26, showCloud: true, showChikou: true } }),
        ],
        subConfigs: [
          mk('RSI', {
            params: { period: 14, source: 'close', maType: 'EMA', maPeriod: 9 },
            levels: { showLevels: true, overbought: 56, midline: 50, oversold: 38, shadeZones: true, highlightBreach: true },
          }),
          mk('HV', { params: { period: 20, maPeriod: 50 } }),
        ],
      };

    case 'FNO_BULL_SQUEEZE_GAMMA_CE':
      return {
        mainConfigs: [
          mk('BOLL', { params: { period: 20, stdDev: 2, source: 'close', showFill: true } }),
          mk('KELTNER', { params: { emaPeriod: 20, atrPeriod: 10, mult: 1.5, source: 'close', showFill: false } }),
        ],
        subConfigs: [
          mk('TTM_SQUEEZE'),
          mk('CMF', { params: { period: 20 } }),
          mk('VOL', { params: { ma1: 5, ma2: 20, spikeMult: 1.5 } }),
        ],
      };

    case 'FNO_BEAR_KC_SUPERTREND_FUT':
      return {
        mainConfigs: [
          mk('KELTNER', { params: { emaPeriod: 20, atrPeriod: 10, mult: 2, source: 'close', showFill: true } }),
          mk('SUPERTREND', { params: { period: 10, mult: 3, source: 'hl2', showFill: true } }),
          mk('EMA', { params: { p1: 20, p2: 0, p3: 0, p4: 0, source: 'close' } }),
        ],
        subConfigs: [
          mk('DMI', {
            params: { diPeriod: 14, adxSmooth: 14 },
            levels: { showLevels: true, overbought: 25, midline: 22, oversold: 15, shadeZones: false, highlightBreach: false },
          }),
          mk('CCI', { params: { period: 20, constant: 0.015 } }),
        ],
      };

    case 'FNO_BEAR_RSI2_PUT_SPREAD':
      return {
        mainConfigs: [
          mk('EMA', { params: { p1: 5, p2: 200, p3: 0, p4: 0, source: 'close' } }),
        ],
        subConfigs: [
          mk('RSI', {
            params: { period: 2, source: 'close', maType: 'NONE', maPeriod: 2 },
            levels: {
              showLevels: true,
              overbought: 90,
              midline: 50,
              oversold: 20,
              shadeZones: true,
              highlightBreach: true,
            },
          }),
          mk('HV', { params: { period: 20, maPeriod: 50 } }),
        ],
      };

    case 'FNO_BEAR_EXHAUSTION_CALL_CREDIT':
      return {
        mainConfigs: [
          mk('BOLL', { params: { period: 20, stdDev: 2, source: 'close', showFill: true } }),
        ],
        subConfigs: [
          mk('RSI', {
            params: { period: 14, source: 'close', maType: 'EMA', maPeriod: 9 },
            levels: { showLevels: true, overbought: 72, midline: 50, oversold: 30, shadeZones: true, highlightBreach: true },
          }),
          mk('OBV', { params: { maPeriod: 20 } }),
          mk('HV', { params: { period: 20, maPeriod: 50 } }),
        ],
      };

    case 'FNO_NEUTRAL_IRON_CONDOR':
      return {
        mainConfigs: [
          mk('BOLL', { params: { period: 20, stdDev: 2, source: 'close', showFill: true } }),
        ],
        subConfigs: [
          mk('DMI', {
            params: { diPeriod: 14, adxSmooth: 14 },
            levels: { showLevels: true, overbought: 25, midline: 20, oversold: 15, shadeZones: false, highlightBreach: false },
          }),
          mk('HV', { params: { period: 20, maPeriod: 50 } }),
        ],
      };

    case 'FNO_NEUTRAL_HEDGED_STRANGLE':
      return {
        mainConfigs: [
          mk('CPR_PIVOTS', { params: { formula: 'STANDARD', timeframe: 'AUTO', showCpr: true, showMidPivots: false } }),
        ],
        subConfigs: [
          mk('DMI', {
            params: { diPeriod: 14, adxSmooth: 14 },
            levels: { showLevels: true, overbought: 25, midline: 18, oversold: 15, shadeZones: false, highlightBreach: false },
          }),
          mk('HV', { params: { period: 20, maPeriod: 50 } }),
        ],
      };

    case 'FNO_NEUTRAL_SQUEEZE_CALENDAR':
      return {
        mainConfigs: [
          mk('BOLL', { params: { period: 20, stdDev: 2, source: 'close', showFill: true } }),
          mk('KELTNER', { params: { emaPeriod: 20, atrPeriod: 10, mult: 1.5, source: 'close', showFill: false } }),
        ],
        subConfigs: [
          mk('TTM_SQUEEZE'),
          mk('DMI', {
            params: { diPeriod: 14, adxSmooth: 14 },
            levels: { showLevels: true, overbought: 25, midline: 22, oversold: 15, shadeZones: false, highlightBreach: false },
          }),
          mk('HV', { params: { period: 20, maPeriod: 50 } }),
        ],
      };

    case 'EQ_BULL_ICHIMOKU_ADX':
      return {
        mainConfigs: [
          mk('ICHIMOKU', { params: { tenkan: 9, kijun: 26, senkouB: 52, displacement: 26, showCloud: true, showChikou: true } }),
        ],
        subConfigs: [
          mk('DMI', {
            params: { diPeriod: 14, adxSmooth: 14 },
            levels: { showLevels: true, overbought: 25, midline: 20, oversold: 15, shadeZones: false, highlightBreach: false },
          }),
          mk('RSI', {
            params: { period: 14, source: 'close', maType: 'EMA', maPeriod: 9 },
            levels: { showLevels: true, overbought: 54, midline: 50, oversold: 40, shadeZones: true, highlightBreach: true },
          }),
        ],
      };

    case 'EQ_BEAR_RSI2_DOWNTREND_FADE':
      return {
        mainConfigs: [
          mk('EMA', { params: { p1: 5, p2: 50, p3: 200, p4: 0, source: 'close' } }),
        ],
        subConfigs: [
          mk('RSI', {
            params: { period: 2, source: 'close', maType: 'NONE', maPeriod: 2 },
            levels: {
              showLevels: true,
              overbought: 90,
              midline: 50,
              oversold: 25,
              shadeZones: true,
              highlightBreach: true,
            },
          }),
        ],
      };

    case 'FNO_BULL_ORB_STOCH_RVOL':
      return {
        mainConfigs: [
          mk('DONCHIAN', { params: { period: 20, showMidline: true, showFill: true } }),
          mk('VWAP', { params: { anchorMode: 'LAST_60', showBands: true, bandMult1: 1, bandMult2: 2 } }),
        ],
        subConfigs: [
          mk('KDJ', {
            params: { kPeriod: 14, dPeriod: 3, jSmooth: 3 },
            levels: { showLevels: true, overbought: 82, midline: 50, oversold: 20, shadeZones: true, highlightBreach: false },
          }),
          mk('VOL', { params: { ma1: 5, ma2: 20, spikeMult: 1.5 } }),
        ],
      };

    case 'FNO_BEAR_VWAP_CPR_REJECT_PE':
      return {
        mainConfigs: [
          mk('CPR_PIVOTS', { params: { formula: 'STANDARD', timeframe: 'AUTO', showCpr: true, showMidPivots: false } }),
          mk('VWAP', { params: { anchorMode: 'LAST_60', showBands: true, bandMult1: 1, bandMult2: 2 } }),
        ],
        subConfigs: [
          mk('TTM_SQUEEZE'),
          mk('RSI', {
            params: { period: 14, source: 'close', maType: 'EMA', maPeriod: 9 },
            levels: { showLevels: true, overbought: 70, midline: 50, oversold: 32, shadeZones: true, highlightBreach: true },
          }),
        ],
      };

    case 'FNO_ALTRON_7STAR_ORB':
    case 'FNO_ALTRON_6STAR_ORB':
    case 'FNO_ALTRON_5STAR_ORB': {
      const minStars =
        strategy.id === 'FNO_ALTRON_7STAR_ORB' ? 7 : strategy.id === 'FNO_ALTRON_6STAR_ORB' ? 6 : 5;
      return {
        mainConfigs: [
          mk('ALTRON', {
            params: {
              entryFilter: 'STAR_SCORE',
              minStars,
              noRunner: true,
              useIchi: false,
              autoSector: true,
              require1dTrend: false,
            },
          }),
        ],
        subConfigs: [mk('MACD'), mk('VOL', { params: { ma1: 5, ma2: 20, spikeMult: 1.5 } })],
      };
    }

    default: {
      // Dynamic fallback derived from strategy.requiredIndicators + serialized rules
      const tokens = `${strategy.requiredIndicators.join(' ')} ${JSON.stringify(strategy.marketFilters)} ${JSON.stringify(strategy.entryTriggers)}`;
      const mainConfigs: IndicatorInstanceConfig[] = [];
      const subConfigs: IndicatorInstanceConfig[] = [];
      const addMain = (n: string) => {
        if (!mainConfigs.some((c) => c.name === n)) mainConfigs.push(mk(n));
      };
      const addSub = (n: string) => {
        if (!subConfigs.some((c) => c.name === n)) subConfigs.push(mk(n));
      };

      if (/emaStack|above50Dma|above200Dma|ema5|ema20/.test(tokens)) addMain('EMA');
      if (/supertrend/i.test(tokens)) addMain('SUPERTREND');
      if (/hull/i.test(tokens)) addMain('HULL_MA');
      if (/vwap/i.test(tokens)) addMain('VWAP');
      if (/ichimoku|tenkan/i.test(tokens)) addMain('ICHIMOKU');
      if (/cpr/i.test(tokens)) addMain('CPR_PIVOTS');
      if (/donchian|orbBreakout/i.test(tokens)) addMain('DONCHIAN');
      if (/bbSqueeze|ttm/i.test(tokens)) {
        addMain('BOLL');
        addSub('TTM_SQUEEZE');
      }
      if (/sarDirection|sarFlip/.test(tokens)) addMain('SAR');
      if (/rsi2/.test(tokens)) addSub('RSI');
      else if (/rsi14|rsiDivergence/.test(tokens)) addSub('RSI');
      if (/adx14|plusDi14|minusDi14/.test(tokens)) addSub('DMI');
      if (/macd/i.test(tokens)) addSub('MACD');
      if (/cmf20/.test(tokens)) addSub('CMF');
      if (/mfi14/.test(tokens)) addSub('MFI');
      if (/cci20/.test(tokens)) addSub('CCI');
      if (/obv/i.test(tokens)) addSub('OBV');
      if (/stoch/i.test(tokens)) addSub('KDJ');
      if (/atrPct|atr14/.test(tokens)) addSub('ATR');
      if (/volRatio20d/.test(tokens)) addSub('VOL');
      if (/ivRank/.test(tokens)) addSub('HV');

      if (mainConfigs.length === 0) addMain('EMA');
      if (subConfigs.length === 0) addSub('VOL');
      return { mainConfigs, subConfigs };
    }
  }
}
