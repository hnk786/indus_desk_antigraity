import type { StrategyConfig } from "../../../src/types/strategy.ts";
import rawCore20 from './strategyCatalog20.json' with { type: 'json' };
import rawBonus4 from './strategyCatalogBonus.json' with { type: 'json' };
import { ALTRON_STRATEGIES } from './altronStrategyPresets.ts';
import { assertValidStrategyCatalog } from './strategyValidator.ts';

export const CORE_20_STRATEGIES: StrategyConfig[] = rawCore20 as StrategyConfig[];
export const BONUS_TECHNICAL_STRATEGIES: StrategyConfig[] = rawBonus4 as StrategyConfig[];
export { ALTRON_STRATEGIES };
export const ALL_STRATEGIES: StrategyConfig[] = [
  ...CORE_20_STRATEGIES,
  ...BONUS_TECHNICAL_STRATEGIES,
  ...ALTRON_STRATEGIES,
];

// Fail fast on import if any strategy config breaks schema, leg, or indicator rules
assertValidStrategyCatalog(ALL_STRATEGIES);

export * from './strategyValidator.ts';
export * from './indicatorExtensions.ts';
export * from './strikeExpiryResolver.ts';
export * from './strategyEvaluator.ts';
export * from './riskExitEngine.ts';
export * from './strategyBacktester.ts';

