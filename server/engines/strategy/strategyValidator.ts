import type {
  LegConfig,
  RuleConditionNode,
  RuleLeafCondition,
  StrategyConfig,
  StrategyValidationError,
  StrategyValidationResult,
} from "../../../src/types/strategy.ts";

const VALID_SEGMENTS = new Set(['EQUITY', 'FNO']);
const VALID_REGIMES = new Set(['BULLISH', 'BEARISH', 'NON_DIRECTIONAL']);
const VALID_INSTRUMENT_TYPES = new Set(['CASH', 'FUT', 'OPT', 'PAIR']);
const VALID_UNIVERSES = new Set(['NIFTY500', 'FNO_ELIGIBLE', 'INDEX_FNO']);
const VALID_STRIKE_RULES = new Set([
  'ATM',
  'ITM_1',
  'OTM_1',
  'OTM_2',
  'OTM_3',
  'WING_PLUS_3',
  'WING_MINUS_3',
]);
const VALID_EXPIRY_RULES = new Set(['CURRENT_WEEK', 'CURRENT_MONTH', 'NEXT_MONTH']);
const VALID_OPS = new Set([
  'gt',
  'gte',
  'lt',
  'lte',
  'eq',
  'neq',
  'in',
  'notIn',
  'between',
]);

/**
 * Known numeric/categorical fields present on `IndicatorSnapshot`.
 * Any unknown field in a declarative rule condition fails fast during config validation.
 */
export const KNOWN_SNAPSHOT_FIELDS = new Set<string>([
  'symbol',
  'timestampIso',
  'close',
  'open',
  'high',
  'low',
  'volume',
  'ema5',
  'ema9',
  'ema20',
  'ema21',
  'ema50',
  'ema200',
  'hullMa21',
  'hullSlope',
  'emaStack',
  'above50Dma',
  'above200Dma',
  'supertrendDir',
  'supertrendFreshFlip',
  'sarDirection',
  'sarFlip',
  'ichimokuCloud',
  'tenkanAboveKijun',
  'adx14',
  'plusDi14',
  'minusDi14',
  'trendRegime',
  'rsi2',
  'rsi14',
  'rsiPrev14',
  'rsiDivergence',
  'macdLine',
  'macdSignal',
  'macdPrevLine',
  'macdPrevSignal',
  'macdHist',
  'macdPrevHist',
  'fib0618',
  'nearFib0618',
  'stochK',
  'stochD',
  'cci20',
  'prevCci20',
  'mfi14',
  'cmf20',
  'ttmSqueezeOn',
  'ttmSqueezeFired',
  'ttmMomentum',
  'atr14',
  'atrPct',
  'hv20Pct',
  'ivRank',
  'ivPercentile',
  'ivMinusHvSpread',
  'bbUpper',
  'bbMid',
  'bbLower',
  'bbSqueezePercentile',
  'kcUpper',
  'kcMid',
  'kcLower',
  'donchian20Breakout',
  'pctFrom52wHigh',
  'volRatio20d',
  'obvSlope3d',
  'obvDivergence',
  'vwap20',
  'aboveVwap20',
  'avwap52wLow',
  'avwap52wHigh',
  'cprWidthPct',
  'isNarrowCpr',
  'cprPosition',
  'pivotP',
  'pivotR1',
  'pivotS1',
  'vpPoc',
  'vpVah',
  'vpVal',
  'orbBreakout',
  'nearSupport',
  'nearResistance',
  'vScore',
  'gScore',
  'mScore',
  'mLongTermScore',
  'mMediumTermScore',
  'mSwingScore',
  'mIntradayScore',
  'momentumAlignment',
  'compositeVgm',
  'vgmGrade',
  'rocePct',
  'dividendYieldPct',
  'beta',
  'deliveryPct',
  'beneishZone',
  'piotroskiFScore',
  'promoterPledgePct',
  'dcfUpsidePct',
  'confluenceScore',
  'amfiMomBps',
  'amfiNetBuyers',
  'hasBullishReg30',
  'hasBuyBlockDeal',
  'daysToEarningsOrReg30',
  'sectorRrgQuadrant',
  'pairSpreadZScore',
  'pairWeakestPeer',
  'isFnoEligible',
  'isIndex',
]);

function extractConditionFields(
  node: RuleConditionNode | undefined,
  prefix: string,
  errors: StrategyValidationError[],
  strategyId: string,
  referencedFields: Set<string>
): void {
  if (!node || typeof node !== 'object') {
    errors.push({ strategyId, field: prefix, message: 'Condition node must be an object' });
    return;
  }

  if ('all' in node) {
    if (!Array.isArray(node.all) || node.all.length === 0) {
      errors.push({ strategyId, field: `${prefix}.all`, message: '`all` must be a non-empty array' });
      return;
    }
    node.all.forEach((child, idx) =>
      extractConditionFields(child, `${prefix}.all[${idx}]`, errors, strategyId, referencedFields)
    );
    return;
  }

  if ('any' in node) {
    if (!Array.isArray(node.any) || node.any.length === 0) {
      errors.push({ strategyId, field: `${prefix}.any`, message: '`any` must be a non-empty array' });
      return;
    }
    node.any.forEach((child, idx) =>
      extractConditionFields(child, `${prefix}.any[${idx}]`, errors, strategyId, referencedFields)
    );
    return;
  }

  if ('not' in node) {
    extractConditionFields(node.not, `${prefix}.not`, errors, strategyId, referencedFields);
    return;
  }

  const leaf = node as RuleLeafCondition;
  if (!leaf.field || typeof leaf.field !== 'string') {
    errors.push({ strategyId, field: `${prefix}.field`, message: 'Leaf condition missing field name' });
    return;
  }
  if (!KNOWN_SNAPSHOT_FIELDS.has(leaf.field)) {
    errors.push({
      strategyId,
      field: `${prefix}.field`,
      message: `Unknown IndicatorSnapshot field '${leaf.field}'`,
    });
  } else {
    referencedFields.add(leaf.field);
  }

  if (!VALID_OPS.has(leaf.op)) {
    errors.push({
      strategyId,
      field: `${prefix}.op`,
      message: `Unsupported operator '${String(leaf.op)}'`,
    });
  }

  if (leaf.refField) {
    if (!KNOWN_SNAPSHOT_FIELDS.has(leaf.refField)) {
      errors.push({
        strategyId,
        field: `${prefix}.refField`,
        message: `Unknown refField '${leaf.refField}'`,
      });
    } else {
      referencedFields.add(leaf.refField);
    }
  } else if (leaf.value === undefined) {
    errors.push({
      strategyId,
      field: `${prefix}.value`,
      message: `Condition on '${leaf.field}' requires either 'value' or 'refField'`,
    });
  }

  if (leaf.op === 'between') {
    if (!Array.isArray(leaf.value) || leaf.value.length !== 2) {
      errors.push({
        strategyId,
        field: `${prefix}.value`,
        message: `Operator 'between' on '${leaf.field}' requires a 2-element [min, max] array`,
      });
    }
  }
}

function validateLeg(
  leg: LegConfig,
  idx: number,
  config: StrategyConfig,
  errors: StrategyValidationError[]
): void {
  const path = `legs[${idx}]`;
  if (!leg.legId || typeof leg.legId !== 'string') {
    errors.push({ strategyId: config.id, field: `${path}.legId`, message: 'Leg missing legId' });
  }
  if (leg.side !== 'BUY' && leg.side !== 'SELL') {
    errors.push({ strategyId: config.id, field: `${path}.side`, message: `Invalid side '${String(leg.side)}'` });
  }
  if (typeof leg.lots !== 'number' || !Number.isFinite(leg.lots) || leg.lots <= 0) {
    errors.push({ strategyId: config.id, field: `${path}.lots`, message: 'Leg lots must be > 0' });
  }

  const isOptionLeg = leg.instrument === 'CE' || leg.instrument === 'PE';
  const isFuturesLeg = leg.instrument === 'FUT';
  const isEquityLeg = leg.instrument === 'EQ';

  if (!isOptionLeg && !isFuturesLeg && !isEquityLeg) {
    errors.push({
      strategyId: config.id,
      field: `${path}.instrument`,
      message: `Invalid leg instrument '${String(leg.instrument)}'`,
    });
    return;
  }

  if (config.segment === 'EQUITY' && !isEquityLeg) {
    errors.push({
      strategyId: config.id,
      field: `${path}.instrument`,
      message: `EQUITY strategy cannot include derivative leg '${leg.instrument}'`,
    });
  }

  if (config.segment === 'FNO' && isEquityLeg && !['FNO_TRAD_COVERED_CALL', 'FNO_TRAD_PROTECTIVE_PUT'].includes(config.id)) {
    errors.push({
      strategyId: config.id,
      field: `${path}.instrument`,
      message: `FNO strategy cannot include spot CASH leg 'EQ'`,
    });
  }

  if (isOptionLeg) {
    if (!leg.strikeRule || !VALID_STRIKE_RULES.has(leg.strikeRule)) {
      errors.push({
        strategyId: config.id,
        field: `${path}.strikeRule`,
        message: `Option leg '${leg.legId}' requires a valid strikeRule (ATM, OTM_1, OTM_2, etc.)`,
      });
    }
    if (!leg.expiryRule || !VALID_EXPIRY_RULES.has(leg.expiryRule)) {
      errors.push({
        strategyId: config.id,
        field: `${path}.expiryRule`,
        message: `Option leg '${leg.legId}' requires a valid expiryRule (CURRENT_WEEK, CURRENT_MONTH, NEXT_MONTH)`,
      });
    }
  } else if (isFuturesLeg) {
    if (leg.strikeRule) {
      errors.push({
        strategyId: config.id,
        field: `${path}.strikeRule`,
        message: `Futures leg '${leg.legId}' must NOT specify an option strikeRule`,
      });
    }
    if (!leg.expiryRule || !VALID_EXPIRY_RULES.has(leg.expiryRule)) {
      errors.push({
        strategyId: config.id,
        field: `${path}.expiryRule`,
        message: `Futures leg '${leg.legId}' requires a valid expiryRule`,
      });
    }
  } else if (isEquityLeg) {
    if (leg.strikeRule) {
      errors.push({
        strategyId: config.id,
        field: `${path}.strikeRule`,
        message: `Cash Equity leg '${leg.legId}' must NOT specify strikeRule`,
      });
    }
    if (leg.expiryRule) {
      errors.push({
        strategyId: config.id,
        field: `${path}.expiryRule`,
        message: `Cash Equity leg '${leg.legId}' must NOT specify expiryRule`,
      });
    }
  }
}

export function validateStrategyConfig(config: StrategyConfig): StrategyValidationResult {
  const errors: StrategyValidationError[] = [];
  const id = config?.id || 'UNKNOWN_STRATEGY';

  if (!config || typeof config !== 'object') {
    return {
      valid: false,
      errors: [{ strategyId: id, field: 'root', message: 'Strategy config must be an object' }],
    };
  }

  if (!config.id || typeof config.id !== 'string') {
    errors.push({ strategyId: id, field: 'id', message: 'Strategy id is required' });
  }
  if (!VALID_SEGMENTS.has(config.segment)) {
    errors.push({ strategyId: id, field: 'segment', message: `Invalid segment '${String(config.segment)}'` });
  }
  if (!VALID_REGIMES.has(config.regime)) {
    errors.push({ strategyId: id, field: 'regime', message: `Invalid regime '${String(config.regime)}'` });
  }
  if (!VALID_INSTRUMENT_TYPES.has(config.instrumentType)) {
    errors.push({
      strategyId: id,
      field: 'instrumentType',
      message: `Invalid instrumentType '${String(config.instrumentType)}'`,
    });
  }
  if (!VALID_UNIVERSES.has(config.universe)) {
    errors.push({
      strategyId: id,
      field: 'universe',
      message: `Invalid universe '${String(config.universe)}'`,
    });
  }

  if (config.segment === 'EQUITY' && !config.id.startsWith('EQ_')) {
    errors.push({ strategyId: id, field: 'id', message: 'EQUITY strategy ID must start with EQ_' });
  }
  if (config.segment === 'FNO' && !config.id.startsWith('FNO_')) {
    errors.push({ strategyId: id, field: 'id', message: 'FNO strategy ID must start with FNO_' });
  }

  // Required indicators check
  if (!Array.isArray(config.requiredIndicators) || config.requiredIndicators.length === 0) {
    errors.push({
      strategyId: id,
      field: 'requiredIndicators',
      message: 'Strategy must declare non-empty requiredIndicators',
    });
  } else {
    for (const ind of config.requiredIndicators) {
      if (!KNOWN_SNAPSHOT_FIELDS.has(ind)) {
        errors.push({
          strategyId: id,
          field: 'requiredIndicators',
          message: `Unknown requiredIndicator '${ind}'`,
        });
      }
    }
  }

  // Condition tree validation + verify requiredIndicators cover key fields
  const referencedFields = new Set<string>();
  extractConditionFields(config.marketFilters, 'marketFilters', errors, id, referencedFields);
  extractConditionFields(config.entryTriggers, 'entryTriggers', errors, id, referencedFields);

  if (Array.isArray(config.requiredIndicators)) {
    const reqSet = new Set(config.requiredIndicators);
    for (const reqField of reqSet) {
      if (!referencedFields.has(reqField) && !KNOWN_SNAPSHOT_FIELDS.has(reqField)) {
        errors.push({
          strategyId: id,
          field: 'requiredIndicators',
          message: `Required indicator '${reqField}' is invalid`,
        });
      }
    }
  }

  // Legs & single-leg vs multi-leg validation
  if (!Array.isArray(config.legs) || config.legs.length === 0) {
    errors.push({ strategyId: id, field: 'legs', message: 'Strategy must define at least 1 leg' });
  } else {
    const legIds = new Set<string>();
    config.legs.forEach((leg, idx) => {
      if (legIds.has(leg.legId)) {
        errors.push({
          strategyId: id,
          field: `legs[${idx}].legId`,
          message: `Duplicate legId '${leg.legId}'`,
        });
      }
      legIds.add(leg.legId);
      validateLeg(leg, idx, config, errors);
    });

    const isMultiLegId =
      config.instrumentType === 'PAIR' ||
      /SPREAD|CONDOR|STRANGLE|CALENDAR|IRON|STRADDLE|RATIO|COLLAR|COVERED|PROTECTIVE/i.test(config.id);
    if (isMultiLegId && config.legs.length < 2) {
      errors.push({
        strategyId: id,
        field: 'legs',
        message: `Multi-leg strategy '${config.id}' must have at least 2 legs`,
      });
    }
    if ((config.instrumentType === 'CASH' || config.instrumentType === 'FUT') && config.legs.length !== 1) {
      errors.push({
        strategyId: id,
        field: 'legs',
        message: `Single-leg ${config.instrumentType} strategy '${config.id}' must define exactly 1 leg`,
      });
    }
    if (config.instrumentType === 'PAIR' && config.legs.length !== 2) {
      errors.push({
        strategyId: id,
        field: 'legs',
        message: `PAIR strategy '${config.id}' must define exactly 2 opposite-side equity legs`,
      });
    }
    if (config.instrumentType === 'PAIR' && config.legs.length === 2) {
      if (config.legs[0].side === config.legs[1].side) {
        errors.push({
          strategyId: id,
          field: 'legs',
          message: `PAIR strategy '${config.id}' requires one BUY and one SELL leg`,
        });
      }
    }
  }

  // Risk & Exit bounds
  const r = config.riskRules;
  if (!r || typeof r !== 'object') {
    errors.push({ strategyId: id, field: 'riskRules', message: 'Missing riskRules' });
  } else {
    if (r.capitalRiskPct <= 0 || r.capitalRiskPct > 25) {
      errors.push({
        strategyId: id,
        field: 'riskRules.capitalRiskPct',
        message: 'capitalRiskPct must be within (0, 25]',
      });
    }
    if (r.stopLossPct <= 0 || r.stopLossPct > 100) {
      errors.push({
        strategyId: id,
        field: 'riskRules.stopLossPct',
        message: 'stopLossPct must be within (0, 100]',
      });
    }
    if (r.targetPct <= 0 || r.targetPct > 500) {
      errors.push({
        strategyId: id,
        field: 'riskRules.targetPct',
        message: 'targetPct must be within (0, 500]',
      });
    }
    if (r.maxLossPct <= 0 || r.maxLossPct > 100) {
      errors.push({
        strategyId: id,
        field: 'riskRules.maxLossPct',
        message: 'maxLossPct must be within (0, 100]',
      });
    }
    if (r.maxDailyLossPct <= 0 || r.maxDailyLossPct > 20) {
      errors.push({
        strategyId: id,
        field: 'riskRules.maxDailyLossPct',
        message: 'maxDailyLossPct must be within (0, 20]',
      });
    }
    if (r.trailingStopPct !== undefined && (r.trailingStopPct <= 0 || r.trailingStopPct > 100)) {
      errors.push({
        strategyId: id,
        field: 'riskRules.trailingStopPct',
        message: 'trailingStopPct must be > 0',
      });
    }
  }

  const ex = config.exitRules;
  if (!ex || typeof ex !== 'object') {
    errors.push({ strategyId: id, field: 'exitRules', message: 'Missing exitRules' });
  } else {
    if (typeof ex.maxHoldingDays !== 'number' || ex.maxHoldingDays < 1 || ex.maxHoldingDays > 180) {
      errors.push({
        strategyId: id,
        field: 'exitRules.maxHoldingDays',
        message: 'maxHoldingDays must be between 1 and 180',
      });
    }
    if (ex.intradaySquareOffIst && !/^\d{2}:\d{2}$/.test(ex.intradaySquareOffIst)) {
      errors.push({
        strategyId: id,
        field: 'exitRules.intradaySquareOffIst',
        message: 'intradaySquareOffIst must be HH:MM (24h IST)',
      });
    }
    if (ex.exitCondition) {
      extractConditionFields(ex.exitCondition, 'exitRules.exitCondition', errors, id, referencedFields);
    }
  }

  return { valid: errors.length === 0, errors };
}

export function validateStrategyCatalog(configs: StrategyConfig[]): StrategyValidationResult {
  const errors: StrategyValidationError[] = [];
  const seenIds = new Set<string>();

  for (const cfg of configs) {
    if (cfg?.id) {
      if (seenIds.has(cfg.id)) {
        errors.push({ strategyId: cfg.id, field: 'id', message: `Duplicate strategy id '${cfg.id}'` });
      }
      seenIds.add(cfg.id);
    }
    const res = validateStrategyConfig(cfg);
    errors.push(...res.errors);
  }

  return { valid: errors.length === 0, errors };
}

export function assertValidStrategyCatalog(configs: StrategyConfig[]): void {
  const res = validateStrategyCatalog(configs);
  if (!res.valid) {
    const summary = res.errors.map((e) => `[${e.strategyId}:${e.field}] ${e.message}`).join('\n');
    throw new Error(`Strategy configuration validation failed:\n${summary}`);
  }
}
