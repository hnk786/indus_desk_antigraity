import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  Copy,
  Download,
  Plus,
  Save,
  Search,
  Sparkles,
  Trash2,
  Upload,
  AlertCircle,
} from 'lucide-react';
import { validateStrategyConfig } from '../../../server/engines/strategy';
import type {
  PredicateOp,
  RuleConditionNode,
  RuleLeafCondition,
  StrategyConfig,
  StrategyInstrumentType,
  StrategyRegime,
  StrategySegment,
  StrategyUniverse,
} from '../../types/strategy';

export interface TraditionalFnoTemplate {
  id: string;
  name: string;
  outlook: 'BULLISH' | 'BEARISH' | 'NON_DIRECTIONAL' | 'VOLATILE';
  desc: string;
  legs: Array<{
    side: 'BUY' | 'SELL';
    instrument: 'CE' | 'PE' | 'FUT' | 'EQ';
    offsetSteps: number; // relative to ATM in strikeStep multiples (e.g. +2 = ATM + 2*step)
    lots: number;
    expiryOffset?: 'NEAR' | 'NEXT';
  }>;
}

export const TRADITIONAL_FNO_TEMPLATES: TraditionalFnoTemplate[] = [
  {
    id: 'iron_condor',
    name: 'Iron Condor',
    outlook: 'NON_DIRECTIONAL',
    desc: 'Sell OTM Call & Put (+2/-2 steps) + Buy protective wings (+4/-4 steps)',
    legs: [
      { side: 'SELL', instrument: 'CE', offsetSteps: 2, lots: 1 },
      { side: 'BUY', instrument: 'CE', offsetSteps: 4, lots: 1 },
      { side: 'SELL', instrument: 'PE', offsetSteps: -2, lots: 1 },
      { side: 'BUY', instrument: 'PE', offsetSteps: -4, lots: 1 },
    ],
  },
  {
    id: 'iron_fly',
    name: 'Iron Butterfly',
    outlook: 'NON_DIRECTIONAL',
    desc: 'Sell ATM Straddle + Buy protective OTM wings (±3 steps)',
    legs: [
      { side: 'SELL', instrument: 'CE', offsetSteps: 0, lots: 1 },
      { side: 'SELL', instrument: 'PE', offsetSteps: 0, lots: 1 },
      { side: 'BUY', instrument: 'CE', offsetSteps: 3, lots: 1 },
      { side: 'BUY', instrument: 'PE', offsetSteps: -3, lots: 1 },
    ],
  },
  {
    id: 'bull_call_spread',
    name: 'Bull Call Spread',
    outlook: 'BULLISH',
    desc: 'Buy ATM Call + Sell OTM Call (+2 steps) to cap debit & boost PoP',
    legs: [
      { side: 'BUY', instrument: 'CE', offsetSteps: 0, lots: 1 },
      { side: 'SELL', instrument: 'CE', offsetSteps: 2, lots: 1 },
    ],
  },
  {
    id: 'bull_put_spread',
    name: 'Bull Put Credit Spread',
    outlook: 'BULLISH',
    desc: 'Sell OTM Put (-1 step) + Buy lower Put (-3 steps) for defined-risk theta',
    legs: [
      { side: 'SELL', instrument: 'PE', offsetSteps: -1, lots: 1 },
      { side: 'BUY', instrument: 'PE', offsetSteps: -3, lots: 1 },
    ],
  },
  {
    id: 'bear_put_spread',
    name: 'Bear Put Spread',
    outlook: 'BEARISH',
    desc: 'Buy ATM Put + Sell OTM Put (-2 steps) for controlled downside debit',
    legs: [
      { side: 'BUY', instrument: 'PE', offsetSteps: 0, lots: 1 },
      { side: 'SELL', instrument: 'PE', offsetSteps: -2, lots: 1 },
    ],
  },
  {
    id: 'bear_call_spread',
    name: 'Bear Call Credit Spread',
    outlook: 'BEARISH',
    desc: 'Sell OTM Call (+1 step) + Buy higher Call (+3 steps) below resistance',
    legs: [
      { side: 'SELL', instrument: 'CE', offsetSteps: 1, lots: 1 },
      { side: 'BUY', instrument: 'CE', offsetSteps: 3, lots: 1 },
    ],
  },
  {
    id: 'short_strangle',
    name: 'Short Strangle',
    outlook: 'NON_DIRECTIONAL',
    desc: 'Sell OTM Call (+2 steps) & OTM Put (-2 steps) when IVR is elevated',
    legs: [
      { side: 'SELL', instrument: 'CE', offsetSteps: 2, lots: 1 },
      { side: 'SELL', instrument: 'PE', offsetSteps: -2, lots: 1 },
    ],
  },
  {
    id: 'long_straddle',
    name: 'Long Straddle',
    outlook: 'VOLATILE',
    desc: 'Buy ATM Call & ATM Put for event/squeeze volatility expansion',
    legs: [
      { side: 'BUY', instrument: 'CE', offsetSteps: 0, lots: 1 },
      { side: 'BUY', instrument: 'PE', offsetSteps: 0, lots: 1 },
    ],
  },
  {
    id: 'jade_lizard',
    name: 'Jade Lizard',
    outlook: 'BULLISH',
    desc: 'Sell OTM Put (-2 steps) + Bear Call Credit Spread (+1/+3 steps) with zero upside risk if credit > width',
    legs: [
      { side: 'SELL', instrument: 'PE', offsetSteps: -2, lots: 1 },
      { side: 'SELL', instrument: 'CE', offsetSteps: 1, lots: 1 },
      { side: 'BUY', instrument: 'CE', offsetSteps: 3, lots: 1 },
    ],
  },
  {
    id: 'call_ratio_backspread',
    name: 'Call Ratio Backspread',
    outlook: 'BULLISH',
    desc: 'Sell 1 ATM Call + Buy 2 OTM Calls (+2 steps) for explosive upside breakout',
    legs: [
      { side: 'SELL', instrument: 'CE', offsetSteps: 0, lots: 1 },
      { side: 'BUY', instrument: 'CE', offsetSteps: 2, lots: 2 },
    ],
  },
  {
    id: 'calendar_spread',
    name: 'ATM Call Calendar',
    outlook: 'NON_DIRECTIONAL',
    desc: 'Sell Near-Expiry ATM Call + Buy Next-Expiry ATM Call to harvest near theta',
    legs: [
      { side: 'SELL', instrument: 'CE', offsetSteps: 0, lots: 1, expiryOffset: 'NEAR' },
      { side: 'BUY', instrument: 'CE', offsetSteps: 0, lots: 1, expiryOffset: 'NEXT' },
    ],
  },
  {
    id: 'covered_call',
    name: 'Covered Call (Fut + Short CE)',
    outlook: 'BULLISH',
    desc: 'Long 1 Futures Lot + Sell 1 OTM Call (+2 steps) to generate yield',
    legs: [
      { side: 'BUY', instrument: 'FUT', offsetSteps: 0, lots: 1 },
      { side: 'SELL', instrument: 'CE', offsetSteps: 2, lots: 1 },
    ],
  },
  {
    id: 'protective_collar',
    name: 'Protective Collar',
    outlook: 'BULLISH',
    desc: 'Long Futures + Buy OTM Put (-2 steps) + Sell OTM Call (+2 steps)',
    legs: [
      { side: 'BUY', instrument: 'FUT', offsetSteps: 0, lots: 1 },
      { side: 'BUY', instrument: 'PE', offsetSteps: -2, lots: 1 },
      { side: 'SELL', instrument: 'CE', offsetSteps: 2, lots: 1 },
    ],
  },
];

const SNAPSHOT_FIELD_PRESETS: Array<{ field: string; label: string; sample: string | number | boolean }> = [
  { field: 'compositeVgm', label: 'VGM Composite Score (0-100)', sample: 65 },
  { field: 'beneishZone', label: 'Forensic Beneish Zone (CLEAN/CAUTION/HIGH RISK)', sample: 'CLEAN' },
  { field: 'piotroskiFScore', label: 'Piotroski F-Score (0-9)', sample: 6 },
  { field: 'daysToEarningsOrReg30', label: 'Days To Earnings / Reg.30', sample: 7 },
  { field: 'sectorRrgQuadrant', label: 'Sector RRG Quadrant (LEADING/IMPROVING/...)', sample: 'LEADING' },
  { field: 'ivRank', label: 'IV Rank (0-100)', sample: 55 },
  { field: 'ivMinusHvSpread', label: 'IV minus HV20 Spread (%)', sample: 2 },
  { field: 'adx14', label: 'ADX (14)', sample: 22 },
  { field: 'rsi14', label: 'RSI (14)', sample: 55 },
  { field: 'rsi2', label: 'Connors RSI (2)', sample: 15 },
  { field: 'supertrendDir', label: 'Supertrend Direction (BULLISH/BEARISH)', sample: 'BULLISH' },
  { field: 'supertrendFreshFlip', label: 'Supertrend Fresh Flip (BULL_FLIP/BEAR_FLIP)', sample: 'BULL_FLIP' },
  { field: 'ttmSqueezeOn', label: 'TTM Squeeze Active (true/false)', sample: true },
  { field: 'ttmSqueezeFired', label: 'TTM Squeeze Fired (BULLISH/BEARISH)', sample: 'BULLISH' },
  { field: 'above200Dma', label: 'Above 200 DMA (true/false)', sample: true },
  { field: 'aboveVwap20', label: 'Above VWAP 20 (true/false)', sample: true },
  { field: 'isNarrowCpr', label: 'Narrow CPR Setup (true/false)', sample: true },
  { field: 'volRatio20d', label: 'Volume Ratio vs 20D Avg', sample: 1.5 },
  { field: 'deliveryPct', label: 'NSE Delivery %', sample: 45 },
  { field: 'amfiNetBuyers', label: 'AMFI Mutual Funds Net Buyers (true/false)', sample: true },
];

function extractLeaves(node: RuleConditionNode): RuleLeafCondition[] {
  if ('all' in node) return node.all.flatMap(extractLeaves);
  if ('any' in node) return node.any.flatMap(extractLeaves);
  if ('not' in node) return extractLeaves(node.not);
  return [node];
}

function parseRuleInputValue(raw: string): string | number | boolean {
  const trimmed = raw.trim();
  if (trimmed === 'true') return true;
  if (trimmed === 'false') return false;
  const num = Number(trimmed);
  if (trimmed !== '' && Number.isFinite(num)) return num;
  return trimmed;
}

interface RuleBuilderAndCatalogTabProps {
  allStrategies: StrategyConfig[];
  customStrategies: StrategyConfig[];
  activeStrategy: StrategyConfig;
  onSelectStrategy: (strat: StrategyConfig) => void;
  onSaveCustomStrategy: (strat: StrategyConfig) => void;
  onDeleteCustomStrategy: (strategyId: string) => void;
  onApplyTraditionalTemplate: (tpl: TraditionalFnoTemplate) => void;
  onSyncLegsFromStrategy: (strat: StrategyConfig) => void;
  onNotify: (msg: string) => void;
}

export const RuleBuilderAndCatalogTab: React.FC<RuleBuilderAndCatalogTabProps> = ({
  allStrategies,
  customStrategies,
  activeStrategy,
  onSelectStrategy,
  onSaveCustomStrategy,
  onDeleteCustomStrategy,
  onApplyTraditionalTemplate,
  onSyncLegsFromStrategy,
  onNotify,
}) => {
  const [search, setSearch] = useState('');
  const [segmentFilter, setSegmentFilter] = useState<'ALL' | StrategySegment>('ALL');
  const [regimeFilter, setRegimeFilter] = useState<'ALL' | StrategyRegime>('ALL');
  const [draft, setDraft] = useState<StrategyConfig>(() => ({
    ...activeStrategy,
  }));
  const [showJsonPanel, setShowJsonPanel] = useState(false);
  const [jsonInput, setJsonInput] = useState('');

  React.useEffect(() => {
    setDraft(activeStrategy);
  }, [activeStrategy]);

  const customIds = useMemo(
    () => new Set(customStrategies.map((c) => c.id)),
    [customStrategies]
  );

  const filteredCatalog = useMemo(() => {
    const q = search.trim().toLowerCase();
    return allStrategies.filter((s) => {
      if (segmentFilter !== 'ALL' && s.segment !== segmentFilter) return false;
      if (regimeFilter !== 'ALL' && s.regime !== regimeFilter) return false;
      if (
        q &&
        !s.name.toLowerCase().includes(q) &&
        !s.shortName.toLowerCase().includes(q) &&
        !s.description.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [allStrategies, segmentFilter, regimeFilter, search]);

  const marketFilterLeaves = useMemo(() => extractLeaves(draft.marketFilters), [draft.marketFilters]);
  const entryTriggerLeaves = useMemo(() => extractLeaves(draft.entryTriggers), [draft.entryTriggers]);

  const validation = useMemo(() => validateStrategyConfig(draft), [draft]);

  const updateMarketLeaf = (idx: number, patch: Partial<RuleLeafCondition>) => {
    const next = marketFilterLeaves.map((leaf, i) => (i === idx ? { ...leaf, ...patch } : leaf));
    setDraft((prev) => ({ ...prev, marketFilters: { all: next } }));
  };

  const addMarketLeaf = () => {
    const next: RuleLeafCondition[] = [
      ...marketFilterLeaves,
      { field: 'beneishZone', op: 'neq', value: 'HIGH RISK' },
    ];
    setDraft((prev) => ({ ...prev, marketFilters: { all: next } }));
  };

  const removeMarketLeaf = (idx: number) => {
    const next = marketFilterLeaves.filter((_, i) => i !== idx);
    setDraft((prev) => ({
      ...prev,
      marketFilters: {
        all: next.length > 0 ? next : [{ field: 'close', op: 'gt', value: 0 }],
      },
    }));
  };

  const updateTriggerLeaf = (idx: number, patch: Partial<RuleLeafCondition>) => {
    const next = entryTriggerLeaves.map((leaf, i) => (i === idx ? { ...leaf, ...patch } : leaf));
    setDraft((prev) => ({ ...prev, entryTriggers: { all: next } }));
  };

  const addTriggerLeaf = () => {
    const next: RuleLeafCondition[] = [
      ...entryTriggerLeaves,
      { field: 'adx14', op: 'gt', value: 18 },
    ];
    setDraft((prev) => ({ ...prev, entryTriggers: { all: next } }));
  };

  const removeTriggerLeaf = (idx: number) => {
    const next = entryTriggerLeaves.filter((_, i) => i !== idx);
    setDraft((prev) => ({
      ...prev,
      entryTriggers: {
        all: next.length > 0 ? next : [{ field: 'close', op: 'gt', value: 0 }],
      },
    }));
  };

  const handleSaveAsCustom = () => {
    const isAlreadyCustom = customIds.has(draft.id);
    const id = isAlreadyCustom
      ? draft.id
      : `CUST_${draft.shortName.toUpperCase().replace(/[^A-Z0-9]+/g, '_').slice(0, 18)}_${Date.now().toString(36).toUpperCase()}`;
    const candidate: StrategyConfig = {
      ...draft,
      id,
      tags: Array.from(new Set([...(draft.tags || []), 'custom'])),
    };
    const check = validateStrategyConfig(candidate);
    if (!check.valid) {
      onNotify(`Cannot save: ${check.errors[0]?.message ?? 'Invalid rules'}`);
      return;
    }
    onSaveCustomStrategy(candidate);
    onSelectStrategy(candidate);
  };

  const handleCreateBlankCustom = () => {
    const blank: StrategyConfig = {
      id: `CUST_STRAT_${Date.now().toString(36).toUpperCase()}`,
      name: 'My Custom Nifty F&O Setup',
      shortName: 'Custom F&O',
      segment: 'FNO',
      regime: 'NON_DIRECTIONAL',
      instrumentType: 'OPT',
      universe: 'FNO_ELIGIBLE',
      timeframe: '1d',
      product: 'NRML',
      description: 'Custom multi-factor F&O setup with forensic & blackout protection.',
      onlineEdgeSource: 'Custom Desk',
      tags: ['custom', 'fno'],
      requiredIndicators: ['ivRank', 'adx14', 'beneishZone', 'daysToEarningsOrReg30'],
      marketFilters: {
        all: [
          { field: 'beneishZone', op: 'neq', value: 'HIGH RISK' },
          { field: 'daysToEarningsOrReg30', op: 'gt', value: 5 },
          { field: 'ivRank', op: 'gte', value: 45 },
        ],
      },
      entryTriggers: {
        all: [{ field: 'adx14', op: 'lt', value: 25 }],
      },
      legs: [
        { legId: 'ce_short', side: 'SELL', instrument: 'CE', lots: 1, strikeRule: 'OTM_2', expiryRule: 'CURRENT_WEEK' },
        { legId: 'pe_short', side: 'SELL', instrument: 'PE', lots: 1, strikeRule: 'OTM_2', expiryRule: 'CURRENT_WEEK' },
        { legId: 'ce_hedge', side: 'BUY', instrument: 'CE', lots: 1, strikeRule: 'WING_PLUS_3', expiryRule: 'CURRENT_WEEK' },
        { legId: 'pe_hedge', side: 'BUY', instrument: 'PE', lots: 1, strikeRule: 'WING_MINUS_3', expiryRule: 'CURRENT_WEEK' },
      ],
      exitRules: {
        targetType: 'PCT_MAX_CREDIT',
        stopType: 'HARD_PCT',
        maxHoldingDays: 7,
      },
      riskRules: {
        capitalRiskPct: 2,
        stopLossPct: 45,
        targetPct: 55,
        maxLossPct: 3,
        maxDailyLossPct: 3,
        isCreditStrategy: true,
      },
    };
    setDraft(blank);
  };

  const handleExportJson = () => {
    const blob = new Blob([JSON.stringify(draft, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${draft.id.toLowerCase()}.json`;
    a.click();
    URL.revokeObjectURL(url);
    onNotify(`Exported ${draft.shortName} JSON configuration.`);
  };

  const handleImportJson = () => {
    try {
      const parsed = JSON.parse(jsonInput) as StrategyConfig;
      const check = validateStrategyConfig(parsed);
      if (!check.valid) {
        onNotify(`Invalid strategy JSON: ${check.errors[0]?.message}`);
        return;
      }
      const next: StrategyConfig = {
        ...parsed,
        id: parsed.id.startsWith('CUST_') ? parsed.id : `CUST_${parsed.id}`,
      };
      onSaveCustomStrategy(next);
      onSelectStrategy(next);
      setShowJsonPanel(false);
      setJsonInput('');
    } catch {
      onNotify('Malformed JSON pasted. Fix syntax and try again.');
    }
  };

  return (
    <div className="space-y-4">
      {/* Traditional F&O Payoff Templates Strip */}
      <div className="bg-nv-surface border border-nv-border rounded-lg p-3.5 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-xs font-semibold text-nv-ink font-display">
              Traditional F&amp;O Payoff Blueprints (Instant Load into Option Chain &amp; Payoff)
            </h3>
            <p className="text-[11px] text-nv-ink-subtle">
              Click any classic NSE/BSE structure below to populate live ATM-centered strikes, BSM prices &amp; Greeks.
            </p>
          </div>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 xl:grid-cols-7 gap-2">
          {TRADITIONAL_FNO_TEMPLATES.map((tpl) => (
            <button
              key={tpl.id}
              type="button"
              onClick={() => onApplyTraditionalTemplate(tpl)}
              title={tpl.desc}
              className="text-left p-2.5 rounded-lg border border-nv-border bg-nv-canvas hover:border-nv-border-strong hover:bg-nv-surface-hover transition-colors cursor-pointer"
            >
              <div className="text-xs font-semibold text-nv-ink truncate">{tpl.name}</div>
              <div
                className={`text-[11px] font-mono mt-0.5 ${
                  tpl.outlook === 'BULLISH'
                    ? 'text-nv-positive'
                    : tpl.outlook === 'BEARISH'
                    ? 'text-nv-negative'
                    : tpl.outlook === 'VOLATILE'
                    ? 'text-nv-warn'
                    : 'text-nv-info'
                }`}
              >
                {tpl.outlook} · {tpl.legs.length} legs
              </div>
            </button>
          ))}
        </div>
      </div>

      {/* Main Split: Strategy Catalog (Left) + Declarative Rule Studio (Right) */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        {/* Catalog */}
        <div className="xl:col-span-5 bg-nv-surface border border-nv-border rounded-lg overflow-hidden flex flex-col max-h-[680px]">
          <div className="p-3 border-b border-nv-border bg-nv-chrome space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-nv-ink">
                Strategy Library ({filteredCatalog.length} / {allStrategies.length})
              </span>
              <button
                type="button"
                onClick={handleCreateBlankCustom}
                className="inline-flex items-center gap-1 h-7 px-2.5 text-[11px] font-semibold rounded bg-nv-primary text-nv-on-primary cursor-pointer"
              >
                <Plus className="w-3 h-3" />
                New Custom
              </button>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <div className="relative flex-1 min-w-[140px]">
                <Search className="w-3.5 h-3.5 text-nv-ink-subtle absolute left-2 top-2" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Filter 39 strategies..."
                  className="w-full h-7.5 pl-7 pr-2 bg-nv-canvas border border-nv-border rounded text-xs text-nv-ink"
                />
              </div>
              <select
                value={segmentFilter}
                onChange={(e) => setSegmentFilter(e.target.value as 'ALL' | StrategySegment)}
                className="h-7.5 px-2 bg-nv-canvas border border-nv-border rounded text-[11px] text-nv-ink"
              >
                <option value="ALL">All Seg</option>
                <option value="FNO">F&amp;O</option>
                <option value="EQUITY">Equity</option>
              </select>
              <select
                value={regimeFilter}
                onChange={(e) => setRegimeFilter(e.target.value as 'ALL' | StrategyRegime)}
                className="h-7.5 px-2 bg-nv-canvas border border-nv-border rounded text-[11px] text-nv-ink"
              >
                <option value="ALL">All Regime</option>
                <option value="BULLISH">Bullish</option>
                <option value="BEARISH">Bearish</option>
                <option value="NON_DIRECTIONAL">Non-Dir</option>
              </select>
            </div>
          </div>

          <div className="overflow-y-auto divide-y divide-nv-border/60 flex-1">
            {filteredCatalog.map((strat) => {
              const selected = strat.id === activeStrategy.id;
              const isCustom = customIds.has(strat.id);
              return (
                <div
                  key={strat.id}
                  onClick={() => onSelectStrategy(strat)}
                  className={`p-3 cursor-pointer transition-colors ${
                    selected ? 'bg-nv-accent/10' : 'hover:bg-nv-surface-hover/70'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-nv-ink truncate">
                        {strat.name}
                      </div>
                      <div className="text-[11px] font-mono text-nv-ink-muted mt-0.5">
                        {strat.segment} · {strat.regime} · {strat.instrumentType} · {strat.timeframe}
                        {isCustom ? ' · CUSTOM' : ''}
                      </div>
                    </div>
                    {isCustom && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onDeleteCustomStrategy(strat.id);
                        }}
                        title="Delete custom strategy"
                        className="p-1 text-nv-ink-subtle hover:text-nv-negative cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                  <p className="text-[11px] text-nv-ink-subtle mt-1 line-clamp-2 leading-relaxed">
                    {strat.description}
                  </p>
                </div>
              );
            })}
          </div>
        </div>

        {/* Rule Editor */}
        <div className="xl:col-span-7 bg-nv-surface border border-nv-border rounded-lg p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-nv-border">
            <div>
              <h3 className="text-sm font-semibold text-nv-ink font-display">
                Rule &amp; Risk Configurator
              </h3>
              <div className="flex items-center gap-2 mt-0.5 text-[11px]">
                {validation.valid ? (
                  <span className="inline-flex items-center gap-1 text-nv-positive">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    Valid StrategyConfig · Ready for Backtest &amp; Forward Engine
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 text-nv-negative">
                    <AlertCircle className="w-3.5 h-3.5" />
                    {validation.errors[0]?.field}: {validation.errors[0]?.message}
                  </span>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => onSyncLegsFromStrategy(draft)}
                className="inline-flex items-center gap-1 h-8 px-2.5 text-xs font-medium rounded border border-nv-border bg-nv-canvas hover:bg-nv-surface-hover text-nv-ink cursor-pointer"
              >
                <Sparkles className="w-3.5 h-3.5 text-nv-accent" />
                Load Strategy Legs
              </button>
              <button
                type="button"
                onClick={() => setShowJsonPanel((v) => !v)}
                className="inline-flex items-center gap-1 h-8 px-2.5 text-xs font-medium rounded border border-nv-border bg-nv-canvas hover:bg-nv-surface-hover text-nv-ink cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5" />
                JSON
              </button>
              <button
                type="button"
                onClick={handleExportJson}
                className="inline-flex items-center gap-1 h-8 px-2.5 text-xs font-medium rounded border border-nv-border bg-nv-canvas hover:bg-nv-surface-hover text-nv-ink cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={handleSaveAsCustom}
                disabled={!validation.valid}
                className="inline-flex items-center gap-1.5 h-8 px-3 text-xs font-semibold rounded bg-nv-primary hover:bg-nv-primary-hover text-nv-on-primary disabled:opacity-40 cursor-pointer"
              >
                {customIds.has(draft.id) ? <Save className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                {customIds.has(draft.id) ? 'Save Changes' : 'Save as Custom'}
              </button>
            </div>
          </div>

          {showJsonPanel && (
            <div className="bg-nv-canvas border border-nv-border rounded-lg p-3 space-y-2">
              <textarea
                rows={4}
                value={jsonInput}
                onChange={(e) => setJsonInput(e.target.value)}
                placeholder="Paste exported StrategyConfig JSON here to import..."
                className="w-full p-2 bg-nv-surface border border-nv-border rounded text-xs font-mono text-nv-ink"
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowJsonPanel(false)}
                  className="h-7 px-2.5 text-xs text-nv-ink-muted cursor-pointer"
                >
                  Close
                </button>
                <button
                  type="button"
                  onClick={handleImportJson}
                  className="h-7 px-3 text-xs font-semibold rounded bg-nv-primary text-nv-on-primary cursor-pointer"
                >
                  Import &amp; Validate
                </button>
              </div>
            </div>
          )}

          {/* Core Identity Fields */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
            <label className="col-span-2 space-y-1">
              <span className="text-[11px] text-nv-ink-muted">Strategy Name</span>
              <input
                type="text"
                value={draft.name}
                onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                className="w-full h-8 px-2.5 bg-nv-canvas border border-nv-border rounded text-nv-ink"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[11px] text-nv-ink-muted">Segment</span>
              <select
                value={draft.segment}
                onChange={(e) => setDraft({ ...draft, segment: e.target.value as StrategySegment })}
                className="w-full h-8 px-2 bg-nv-canvas border border-nv-border rounded text-nv-ink"
              >
                <option value="FNO">F&amp;O</option>
                <option value="EQUITY">Equity</option>
              </select>
            </label>
            <label className="space-y-1">
              <span className="text-[11px] text-nv-ink-muted">Regime</span>
              <select
                value={draft.regime}
                onChange={(e) => setDraft({ ...draft, regime: e.target.value as StrategyRegime })}
                className="w-full h-8 px-2 bg-nv-canvas border border-nv-border rounded text-nv-ink"
              >
                <option value="BULLISH">BULLISH</option>
                <option value="BEARISH">BEARISH</option>
                <option value="NON_DIRECTIONAL">NON_DIRECTIONAL</option>
              </select>
            </label>
            <label className="space-y-1">
              <span className="text-[11px] text-nv-ink-muted">Instrument</span>
              <select
                value={draft.instrumentType}
                onChange={(e) =>
                  setDraft({ ...draft, instrumentType: e.target.value as StrategyInstrumentType })
                }
                className="w-full h-8 px-2 bg-nv-canvas border border-nv-border rounded text-nv-ink"
              >
                <option value="OPT">OPT</option>
                <option value="FUT">FUT</option>
                <option value="CASH">CASH</option>
                <option value="PAIR">PAIR</option>
              </select>
            </label>
            <label className="space-y-1">
              <span className="text-[11px] text-nv-ink-muted">Universe</span>
              <select
                value={draft.universe}
                onChange={(e) =>
                  setDraft({ ...draft, universe: e.target.value as StrategyUniverse })
                }
                className="w-full h-8 px-2 bg-nv-canvas border border-nv-border rounded text-nv-ink"
              >
                <option value="FNO_ELIGIBLE">FNO_ELIGIBLE</option>
                <option value="NIFTY500">NIFTY500</option>
                <option value="INDEX_FNO">INDEX_FNO</option>
              </select>
            </label>
            <label className="space-y-1">
              <span className="text-[11px] text-nv-ink-muted">Stop Loss %</span>
              <input
                type="number"
                step="0.5"
                value={draft.riskRules.stopLossPct}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    riskRules: { ...draft.riskRules, stopLossPct: Math.max(0.5, Number(e.target.value) || 1) },
                  })
                }
                className="w-full h-8 px-2.5 bg-nv-canvas border border-nv-border rounded num text-nv-ink"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[11px] text-nv-ink-muted">Target %</span>
              <input
                type="number"
                step="0.5"
                value={draft.riskRules.targetPct}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    riskRules: { ...draft.riskRules, targetPct: Math.max(0.5, Number(e.target.value) || 1) },
                  })
                }
                className="w-full h-8 px-2.5 bg-nv-canvas border border-nv-border rounded num text-nv-ink"
              />
            </label>
          </div>

          {/* Market Intelligence Filters */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold uppercase tracking-wide text-nv-ink-muted">
                Intelligence &amp; Regime Filters ({marketFilterLeaves.length})
              </span>
              <button
                type="button"
                onClick={addMarketLeaf}
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-nv-accent cursor-pointer"
              >
                <Plus className="w-3 h-3" /> Add Filter
              </button>
            </div>
            <div className="space-y-1.5">
              {marketFilterLeaves.map((leaf, idx) => (
                <div key={idx} className="grid grid-cols-12 gap-1.5 items-center text-xs">
                  <select
                    value={leaf.field}
                    onChange={(e) => updateMarketLeaf(idx, { field: e.target.value })}
                    className="col-span-5 h-7.5 px-2 bg-nv-canvas border border-nv-border rounded text-nv-ink"
                  >
                    {!SNAPSHOT_FIELD_PRESETS.some((p) => p.field === leaf.field) && (
                      <option value={leaf.field}>{leaf.field}</option>
                    )}
                    {SNAPSHOT_FIELD_PRESETS.map((p) => (
                      <option key={p.field} value={p.field}>
                        {p.label}
                      </option>
                    ))}
                  </select>
                  <select
                    value={leaf.op}
                    onChange={(e) => updateMarketLeaf(idx, { op: e.target.value as PredicateOp })}
                    className="col-span-2 h-7.5 px-1.5 bg-nv-canvas border border-nv-border rounded font-mono text-nv-ink"
                  >
                    <option value="gt">&gt;</option>
                    <option value="gte">&gt;=</option>
                    <option value="lt">&lt;</option>
                    <option value="lte">&lt;=</option>
                    <option value="eq">=</option>
                    <option value="neq">!=</option>
                  </select>
                  <input
                    type="text"
                    value={Array.isArray(leaf.value) ? leaf.value.join(',') : String(leaf.value ?? leaf.refField ?? '')}
                    onChange={(e) => updateMarketLeaf(idx, { value: parseRuleInputValue(e.target.value) })}
                    className="col-span-4 h-7.5 px-2 bg-nv-canvas border border-nv-border rounded num text-nv-ink"
                  />
                  <button
                    type="button"
                    onClick={() => removeMarketLeaf(idx)}
                    className="col-span-1 flex justify-center text-nv-ink-subtle hover:text-nv-negative cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          </div>

          {/* Entry Triggers */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold uppercase tracking-wide text-nv-ink-muted">
                Entry Trigger Conditions ({entryTriggerLeaves.length})
              </span>
              <button
                type="button"
                onClick={addTriggerLeaf}
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-nv-accent cursor-pointer"
              >
                <Plus className="w-3 h-3" /> Add Trigger
              </button>
            </div>
            <div className="space-y-1.5">
              {entryTriggerLeaves.map((leaf, idx) => (
                <div key={idx} className="grid grid-cols-12 gap-1.5 items-center text-xs">
                  <select
                    value={leaf.field}
                    onChange={(e) => updateTriggerLeaf(idx, { field: e.target.value })}
                    className="col-span-5 h-7.5 px-2 bg-nv-canvas border border-nv-border rounded text-nv-ink"
                  >
                    {!SNAPSHOT_FIELD_PRESETS.some((p) => p.field === leaf.field) && (
                      <option value={leaf.field}>{leaf.field}</option>
                    )}
                    {SNAPSHOT_FIELD_PRESETS.map((p) => (
                      <option key={p.field} value={p.field}>
                        {p.label}
                      </option>
                    ))}
                  </select>
                  <select
                    value={leaf.op}
                    onChange={(e) => updateTriggerLeaf(idx, { op: e.target.value as PredicateOp })}
                    className="col-span-2 h-7.5 px-1.5 bg-nv-canvas border border-nv-border rounded font-mono text-nv-ink"
                  >
                    <option value="gt">&gt;</option>
                    <option value="gte">&gt;=</option>
                    <option value="lt">&lt;</option>
                    <option value="lte">&lt;=</option>
                    <option value="eq">=</option>
                    <option value="neq">!=</option>
                  </select>
                  <input
                    type="text"
                    value={Array.isArray(leaf.value) ? leaf.value.join(',') : String(leaf.value ?? leaf.refField ?? '')}
                    onChange={(e) => updateTriggerLeaf(idx, { value: parseRuleInputValue(e.target.value) })}
                    className="col-span-4 h-7.5 px-2 bg-nv-canvas border border-nv-border rounded num text-nv-ink"
                  />
                  <button
                    type="button"
                    onClick={() => removeTriggerLeaf(idx)}
                    className="col-span-1 flex justify-center text-nv-ink-subtle hover:text-nv-negative cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          </div>

          {/* Leg Rules Summary */}
          <div className="pt-2 border-t border-nv-border flex flex-wrap items-center justify-between gap-2 text-[11px] text-nv-ink-muted">
            <span>
              Structure: <strong className="text-nv-ink">{draft.legs.length} Leg(s)</strong> · Max Hold{' '}
              <strong className="num text-nv-ink">{draft.exitRules.maxHoldingDays}d</strong> · Max Risk/Pos{' '}
              <strong className="num text-nv-ink">{draft.riskRules.capitalRiskPct}%</strong>
            </span>
            <span className="num">ID: {draft.id}</span>
          </div>
        </div>
      </div>
    </div>
  );
};
