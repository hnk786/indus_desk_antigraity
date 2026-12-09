import { aggregateStrategyPerformance, simulateStrategiesOnSymbolBars, buildSyntheticStockFallback } from '../../../server/engines/strategy';
import type { ChartOhlcvBar } from '../../types/market';
import type { StrategyConfig, StrategyPerformanceSummary, StrategyTradeRecord } from '../../types/strategy';

export interface Phase3BacktestResult {
  summary: StrategyPerformanceSummary;
  trades: StrategyTradeRecord[];
  winRateStr: string;
  profitFactorStr: string;
  expectancyStr: string;
}

/**
 * Computes deterministic Phase 3 backtest analytics and trade metrics
 * for any strategy configuration across chart OHLCV bars using institutional simulation engine.
 */
export function computePhase3Backtest(input: {
  strategy: StrategyConfig;
  symbol: string;
  bars: ChartOhlcvBar[];
  capitalInr?: number;
}): Phase3BacktestResult {
  const { strategy, symbol, bars, capitalInr = 100_000 } = input;
  const upper = symbol.toUpperCase();
  const stock = buildSyntheticStockFallback(upper, bars[bars.length - 1]?.close ?? 1000);

  if (bars.length < 25) {
    const { summary } = aggregateStrategyPerformance(strategy, [], capitalInr);
    return {
      summary,
      trades: [],
      winRateStr: '0.0%',
      profitFactorStr: '0.00',
      expectancyStr: '0.00%',
    };
  }

  const { tradesByStrategy } = simulateStrategiesOnSymbolBars({
    strategies: [strategy],
    symbol: upper,
    bars,
    stock,
    deals: [],
    disclosures: [],
    calendars: [],
    indiaVix: 14.5,
    capitalPerTradeInr: capitalInr,
    mode: 'BACKTEST',
    startBarOffset: 20,
    maxTradesPerStrategy: 30,
    closeOpenTradesAtEnd: true,
  });

  const trades = tradesByStrategy.get(strategy.id) ?? [];
  const { summary } = aggregateStrategyPerformance(strategy, trades, capitalInr);

  return {
    summary,
    trades,
    winRateStr: `${summary.winRatePct.toFixed(1)}%`,
    profitFactorStr: summary.profitFactor.toFixed(2),
    expectancyStr: `${summary.expectancyPct >= 0 ? '+' : ''}${summary.expectancyPct.toFixed(2)}%`,
  };
}
