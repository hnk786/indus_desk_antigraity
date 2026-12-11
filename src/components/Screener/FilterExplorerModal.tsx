import React, { useEffect, useMemo, useState } from 'react';
import { Plus, Search, X } from 'lucide-react';
import type { ScreenerHorizon, ScreenerTimeframe } from '../../types/market';
import {
  buildCrossPillarRule,
  CROSS_PILLAR_FIELD_CATALOG,
  FIELD_DEF_BY_KEY,
  HORIZON_META,
  HORIZON_TIMEFRAMES,
  SCREENER_TIMEFRAMES,
  type CrossPillarFieldDef,
  type CrossPillarFieldKey,
  type CrossPillarRule,
  type RuleOperator,
} from '../../utils/unifiedScreenerEngine';

interface FilterExplorerModalProps {
  open: boolean;
  activeHorizon: ScreenerHorizon;
  defaultTimeframe: ScreenerTimeframe;
  onClose: () => void;
  onAddRule: (rule: CrossPillarRule) => void;
}

type ExplorerGroupId =
  | 'ALL'
  | 'TREND_STRUCTURE'
  | 'PIVOTS_FIB_VOL'
  | 'MOMENTUM_VOLUME'
  | 'CANDLES_PATTERNS'
  | 'FUNDAMENTALS'
  | 'INTELLIGENCE';

const GROUP_DEFS: Array<{ id: ExplorerGroupId; label: string }> = [
  { id: 'ALL', label: 'All Parameters' },
  { id: 'TREND_STRUCTURE', label: 'Trend & Moving Avg' },
  { id: 'PIVOTS_FIB_VOL', label: 'CPR, Fib, BB & ATR' },
  { id: 'MOMENTUM_VOLUME', label: 'MACD, RSI, ADX & OBV' },
  { id: 'CANDLES_PATTERNS', label: 'Candles, Patterns & GFS' },
  { id: 'FUNDAMENTALS', label: '[F] Valuation & Quality' },
  { id: 'INTELLIGENCE', label: '[I] Forensics, DCF & VGM' },
];

const TREND_FIELDS = new Set<CrossPillarFieldKey>([
  'emaStack',
  'supertrendDir',
  'supertrendDistPct',
  'ichimokuCloud',
  'stage',
  'rsRating',
  'above200Dma',
  'above50Dma',
  'maScore',
  'techRating',
  'pctFrom52wHigh',
  'change1dPct',
  'change5dPct',
  'change1mPct',
  'change3mPct',
]);

const PIVOT_VOL_FIELDS = new Set<CrossPillarFieldKey>([
  'cprPosition',
  'cprWidthPct',
  'fibZone',
  'fibRetracementPct',
  'bbSqueezePct',
  'bbPercentB',
  'ttmSqueezeOn',
  'donchian20Breakout',
  'donchianPosPct',
  'aboveVwap20',
  'vwapDistPct',
  'atrPct',
  'isNr7',
]);

const MOMENTUM_FIELDS = new Set<CrossPillarFieldKey>([
  'macdState',
  'adx14',
  'diBias',
  'rsi14',
  'rsiDivergence',
  'obvTrend',
  'rvol20d',
  'stochK',
  'cci20',
  'williamsR',
  'mfi14',
  'cmf20',
  'roc12',
  'oscScore',
  'crossoverEvent',
]);

const PATTERN_FIELDS = new Set<CrossPillarFieldKey>([
  'candlestickPattern',
  'chartPattern',
  'breakoutStatus',
  'gfsStage',
  'gfsRsiM',
  'gfsRsiW',
  'gfsRsiD',
]);

function matchesGroup(def: CrossPillarFieldDef, group: ExplorerGroupId): boolean {
  if (group === 'ALL') return true;
  if (group === 'FUNDAMENTALS') return def.pillar === 'FUNDAMENTAL';
  if (group === 'INTELLIGENCE') return def.pillar === 'INTELLIGENCE';
  if (group === 'TREND_STRUCTURE') return TREND_FIELDS.has(def.field);
  if (group === 'PIVOTS_FIB_VOL') return PIVOT_VOL_FIELDS.has(def.field);
  if (group === 'MOMENTUM_VOLUME') return MOMENTUM_FIELDS.has(def.field);
  if (group === 'CANDLES_PATTERNS') return PATTERN_FIELDS.has(def.field);
  return true;
}

export const FilterExplorerModal: React.FC<FilterExplorerModalProps> = ({
  open,
  activeHorizon,
  defaultTimeframe,
  onClose,
  onAddRule,
}) => {
  const [group, setGroup] = useState<ExplorerGroupId>('ALL');
  const [query, setQuery] = useState('');
  const [showAllTfs, setShowAllTfs] = useState(false);

  const [selectedField, setSelectedField] = useState<CrossPillarFieldKey>('rsi14');
  const [op, setOp] = useState<RuleOperator>('gte');
  const [numVal, setNumVal] = useState('55');
  const [numMax, setNumMax] = useState('70');
  const [tf, setTf] = useState<ScreenerTimeframe>(defaultTimeframe);
  const [enumSelected, setEnumSelected] = useState<string[]>([]);
  const [boolVal, setBoolVal] = useState(true);

  const tfChoices = useMemo(
    () => (showAllTfs ? SCREENER_TIMEFRAMES : HORIZON_TIMEFRAMES[activeHorizon]),
    [showAllTfs, activeHorizon]
  );

  const selectField = (key: CrossPillarFieldKey) => {
    const def = FIELD_DEF_BY_KEY[key];
    setSelectedField(key);
    setOp(def.defaultOp);
    setTf(tfChoices.includes(defaultTimeframe) ? defaultTimeframe : tfChoices[0]);
    if (def.valueType === 'number') {
      setNumVal(String(def.defaultValue));
      setNumMax(String(def.defaultValueMax ?? Number(def.defaultValue) + 15));
    } else if (def.valueType === 'enum') {
      setEnumSelected(
        Array.isArray(def.defaultValue)
          ? def.defaultValue.map(String)
          : [String(def.defaultValue)]
      );
    } else {
      setBoolVal(Boolean(def.defaultValue));
    }
  };

  useEffect(() => {
    if (open) {
      setTf(tfChoices.includes(defaultTimeframe) ? defaultTimeframe : tfChoices[0]);
    }
  }, [open, defaultTimeframe, tfChoices]);

  const filteredFields = useMemo(() => {
    const q = query.trim().toLowerCase();
    return CROSS_PILLAR_FIELD_CATALOG.filter((def) => {
      if (!matchesGroup(def, group)) return false;
      if (!q) return true;
      return (
        def.label.toLowerCase().includes(q) ||
        def.shortLabel.toLowerCase().includes(q) ||
        def.field.toLowerCase().includes(q)
      );
    });
  }, [group, query]);

  if (!open) return null;

  const activeDef = FIELD_DEF_BY_KEY[selectedField];

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    let val: number | string | boolean | string[] = boolVal;
    let maxVal: number | undefined;
    if (activeDef.valueType === 'number') {
      const n = Number(numVal);
      if (!Number.isFinite(n)) return;
      val = n;
      if (op === 'between') {
        const m = Number(numMax);
        maxVal = Number.isFinite(m) ? m : n + 15;
      }
    } else if (activeDef.valueType === 'enum') {
      if (activeDef.defaultOp === 'in') {
        val = enumSelected.length > 0 ? enumSelected : [String(activeDef.options?.[0]?.value ?? '')];
      } else {
        val = enumSelected[0] ?? String(activeDef.options?.[0]?.value ?? '');
      }
    }
    const rule = buildCrossPillarRule(
      selectedField,
      activeDef.valueType === 'number' ? op : activeDef.defaultOp,
      val,
      maxVal,
      activeDef.supportsTimeframe ? tf : undefined
    );
    onAddRule(rule);
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/55 backdrop-blur-[1px] flex items-center justify-center p-3 sm:p-5"
      onClick={onClose}
      data-testid="filter-explorer-modal"
    >
      <div
        className="w-full max-w-4xl max-h-[86vh] bg-nv-surface border border-nv-border-strong rounded-lg shadow-2xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Modal Header */}
        <div className="px-4 py-3 bg-nv-chrome border-b border-nv-border flex items-center justify-between gap-3">
          <div className="min-w-0">
            <h3 className="text-sm font-bold text-nv-ink">Filter Explorer</h3>
            <p className="text-[11px] text-nv-ink-muted truncate">
              {HORIZON_META[activeHorizon].label} · Timeframes:{' '}
              {HORIZON_TIMEFRAMES[activeHorizon].join(', ')}
            </p>
          </div>
          <div className="relative flex-1 max-w-xs">
            <Search className="w-3.5 h-3.5 text-nv-ink-subtle absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search MACD, CPR, Fib, OBV, RSI, P/E..."
              className="w-full h-8 pl-8 pr-3 bg-nv-canvas border border-nv-border focus:border-nv-accent rounded text-xs text-nv-ink placeholder:text-nv-ink-subtle focus:outline-none"
            />
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Filter Explorer"
            className="p-1 rounded text-nv-ink-muted hover:text-nv-ink hover:bg-nv-canvas cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* 2-Pane Body */}
        <div className="flex-1 min-h-0 flex flex-col md:flex-row overflow-hidden">
          {/* Left Category Sidebar */}
          <nav className="md:w-52 shrink-0 bg-nv-chrome/60 border-b md:border-b-0 md:border-r border-nv-border p-2 flex md:flex-col gap-1 overflow-x-auto no-scrollbar">
            {GROUP_DEFS.map((g) => (
              <button
                key={g.id}
                type="button"
                onClick={() => setGroup(g.id)}
                className={`px-2.5 py-1.5 rounded text-left text-[11.5px] font-medium cursor-pointer whitespace-nowrap transition-colors ${
                  group === g.id
                    ? 'bg-nv-primary text-nv-on-primary font-semibold'
                    : 'text-nv-ink-2 hover:bg-nv-canvas hover:text-nv-ink'
                }`}
              >
                {g.label}
              </button>
            ))}
          </nav>

          {/* Middle Parameter List */}
          <div className="flex-1 min-w-0 overflow-y-auto divide-y divide-nv-border/50 bg-nv-canvas">
            {filteredFields.length === 0 ? (
              <div className="py-10 text-center text-xs text-nv-ink-muted">
                No matching metrics found for &ldquo;{query}&rdquo;.
              </div>
            ) : (
              filteredFields.map((def) => {
                const isSel = def.field === selectedField;
                return (
                  <button
                    key={def.field}
                    type="button"
                    data-testid={`explorer-field-${def.field}`}
                    onClick={() => selectField(def.field)}
                    className={`w-full px-3 py-2 flex items-center justify-between gap-2 text-left cursor-pointer transition-colors ${
                      isSel
                        ? 'bg-nv-accent/12 text-nv-ink'
                        : 'hover:bg-nv-surface-hover/70 text-nv-ink-2'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-nv-ink truncate">
                        {def.label}
                      </div>
                      <div className="text-[10.5px] font-mono text-nv-ink-subtle">
                        {def.pillar}
                        {def.supportsTimeframe ? ' · Multi-Timeframe' : ''}
                      </div>
                    </div>
                    <span className="text-[10.5px] font-mono text-nv-ink-muted shrink-0">
                      {def.shortLabel}
                    </span>
                  </button>
                );
              })
            )}
          </div>

          {/* Right Configuration Pane */}
          <form
            onSubmit={handleSubmit}
            className="md:w-80 shrink-0 bg-nv-surface border-t md:border-t-0 md:border-l border-nv-border p-3.5 flex flex-col justify-between gap-3 overflow-y-auto"
          >
            <div className="space-y-3">
              <div>
                <div className="text-[10px] font-mono uppercase tracking-wider text-nv-accent">
                  Configure Rule
                </div>
                <div className="text-sm font-bold text-nv-ink mt-0.5">{activeDef.label}</div>
              </div>

              {activeDef.supportsTimeframe && (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-[10.5px] font-mono">
                    <span className="text-nv-ink-muted uppercase tracking-wider">Timeframe</span>
                    <button
                      type="button"
                      onClick={() => setShowAllTfs((v) => !v)}
                      className="text-nv-info hover:underline cursor-pointer"
                    >
                      {showAllTfs ? `${HORIZON_META[activeHorizon].shortLabel} TFs` : 'All 7 TFs'}
                    </button>
                  </div>
                  <div className="flex flex-wrap gap-1 bg-nv-canvas border border-nv-border rounded p-1">
                    {tfChoices.map((optTf) => (
                      <button
                        key={optTf}
                        type="button"
                        onClick={() => setTf(optTf)}
                        className={`px-2 py-1 rounded text-[11px] font-mono cursor-pointer ${
                          tf === optTf
                            ? 'bg-nv-accent text-white font-semibold'
                            : 'text-nv-ink-muted hover:text-nv-ink'
                        }`}
                      >
                        {optTf}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {activeDef.valueType === 'number' && (
                <div className="space-y-2">
                  <label className="block text-[10.5px] font-mono uppercase tracking-wider text-nv-ink-muted">
                    Condition
                  </label>
                  <select
                    value={op}
                    onChange={(e) => setOp(e.target.value as RuleOperator)}
                    className="w-full h-8 px-2 bg-nv-canvas border border-nv-border rounded text-xs font-mono text-nv-ink"
                  >
                    <option value="gte">≥ At least</option>
                    <option value="lte">≤ At most</option>
                    <option value="between">Between</option>
                    {activeDef.supportsCross && (
                      <>
                        <option value="cross_up">↗ Cross Above</option>
                        <option value="cross_down">↘ Cross Below</option>
                      </>
                    )}
                  </select>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="number"
                      step={activeDef.step ?? 'any'}
                      value={numVal}
                      onChange={(e) => setNumVal(e.target.value)}
                      className="num flex-1 min-w-0 h-8 px-2 bg-nv-canvas border border-nv-border rounded text-xs font-mono text-nv-ink focus:outline-none focus:border-nv-accent"
                    />
                    {op === 'between' && (
                      <>
                        <span className="text-xs font-mono text-nv-ink-muted">to</span>
                        <input
                          type="number"
                          step={activeDef.step ?? 'any'}
                          value={numMax}
                          onChange={(e) => setNumMax(e.target.value)}
                          className="num flex-1 min-w-0 h-8 px-2 bg-nv-canvas border border-nv-border rounded text-xs font-mono text-nv-ink focus:outline-none focus:border-nv-accent"
                        />
                      </>
                    )}
                    {activeDef.unit && (
                      <span className="text-xs font-mono text-nv-ink-muted">{activeDef.unit}</span>
                    )}
                  </div>
                </div>
              )}

              {activeDef.valueType === 'enum' && (
                <div className="space-y-1.5">
                  <div className="text-[10.5px] font-mono uppercase tracking-wider text-nv-ink-muted">
                    {activeDef.defaultOp === 'in' ? 'Match Any Selected' : 'Condition'}
                  </div>
                  <div className="max-h-48 overflow-y-auto space-y-1">
                    {(activeDef.options ?? []).map((opt) => {
                      const checked = enumSelected.includes(opt.value);
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          onClick={() => {
                            if (activeDef.defaultOp !== 'in') {
                              setEnumSelected([opt.value]);
                              return;
                            }
                            setEnumSelected((prev) =>
                              prev.includes(opt.value)
                                ? prev.length > 1
                                  ? prev.filter((x) => x !== opt.value)
                                  : prev
                                : [...prev, opt.value]
                            );
                          }}
                          className={`w-full px-2.5 py-1.5 rounded border text-left text-[11px] font-mono cursor-pointer ${
                            checked
                              ? 'bg-nv-accent/15 border-nv-accent/50 text-nv-accent font-semibold'
                              : 'bg-nv-canvas border-nv-border text-nv-ink-2 hover:text-nv-ink'
                          }`}
                        >
                          {checked ? '✓ ' : ''}
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {activeDef.valueType === 'boolean' && (
                <div className="grid grid-cols-2 gap-1 bg-nv-canvas border border-nv-border rounded p-1 font-mono">
                  {[true, false].map((bv) => (
                    <button
                      key={String(bv)}
                      type="button"
                      onClick={() => setBoolVal(bv)}
                      className={`py-1.5 rounded text-xs cursor-pointer ${
                        boolVal === bv
                          ? 'bg-nv-primary text-nv-on-primary font-semibold'
                          : 'text-nv-ink-muted hover:text-nv-ink'
                      }`}
                    >
                      {bv ? 'Yes / Active' : 'No / False'}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <button
              type="submit"
              data-testid="explorer-apply-rule-btn"
              className="w-full h-9 bg-nv-primary hover:bg-nv-primary-hover text-nv-on-primary text-xs font-semibold rounded-md cursor-pointer inline-flex items-center justify-center gap-1.5 whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add Filter Rule</span>
            </button>
          </form>
        </div>
      </div>
    </div>
  );
};
