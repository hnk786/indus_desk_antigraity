import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  Loader2,
  Play,
  Plus,
  Save,
  Sliders,
  Trash2,
} from 'lucide-react';
import {
  NO_CODE_STRATEGY_PRESETS,
  runNoCodeStrategyBacktest,
  STRATEGY_INDICATOR_META,
  type NoCodeBacktestResult,
  type NoCodeStrategyRule,
  type NoCodeStrategySpec,
  type StrategyIndicatorField,
  type StrategyRuleOperator,
} from '../../utils/phase5Engines';
import type { OhlcBar } from '../../utils/phase5Engines';

const STORAGE_KEY = 'nv_phase5_nocode_strategies_v1';

const QUICK_SYMBOLS = ['RELIANCE', 'HDFCBANK', 'TCS', 'HAL', 'SBIN', 'TRENT', 'NIFTY50'];

function loadSavedStrategies(): NoCodeStrategySpec[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as NoCodeStrategySpec[]) : [];
  } catch {
    return [];
  }
}

export const NoCodeStrategyBacktesterPanel: React.FC = () => {
  const [symbolInput, setSymbolInput] = useState('RELIANCE');
  const [activeSymbol, setActiveSymbol] = useState('RELIANCE');
  const [range, setRange] = useState<'2y' | '3y' | '5y'>('3y');
  const [bars, setBars] = useState<OhlcBar[]>([]);
  const [sourceLabel, setSourceLabel] = useState('');
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [savedStrategies, setSavedStrategies] = useState<NoCodeStrategySpec[]>(() =>
    loadSavedStrategies()
  );
  const [spec, setSpec] = useState<NoCodeStrategySpec>(() => ({
    ...NO_CODE_STRATEGY_PRESETS[0],
    entryRules: NO_CODE_STRATEGY_PRESETS[0].entryRules.map((r) => ({ ...r })),
    exitRules: NO_CODE_STRATEGY_PRESETS[0].exitRules.map((r) => ({ ...r })),
  }));
  const [saveToast, setSaveToast] = useState<string | null>(null);

  const fetchBars = useCallback(async (sym: string, rng: '2y' | '3y' | '5y') => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await fetch(
        `/api/market/ohlcv-history?symbol=${encodeURIComponent(sym)}&range=${rng}&interval=1d`
      );
      const data = (await res.json()) as {
        ok?: boolean;
        bars?: OhlcBar[];
        sourceLabel?: string;
        error?: string;
      };
      if (!data.ok || !Array.isArray(data.bars) || data.bars.length < 40) {
        setErrorMsg(data.error ?? `Insufficient daily OHLCV history for ${sym}.`);
        setBars([]);
      } else {
        setBars(data.bars);
        setSourceLabel(data.sourceLabel ?? `NSE Daily (${rng.toUpperCase()})`);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to fetch NSE daily history.');
      setBars([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchBars(activeSymbol, range);
  }, [activeSymbol, range, fetchBars]);

  const result: NoCodeBacktestResult | null = useMemo(() => {
    if (bars.length < 40) return null;
    return runNoCodeStrategyBacktest(bars, spec);
  }, [bars, spec]);

  const addRule = (side: 'entry' | 'exit') => {
    const meta = STRATEGY_INDICATOR_META[0];
    const nextRule: NoCodeStrategyRule = {
      id: `${side}-${Date.now()}`,
      field: meta.field,
      operator: meta.defaultOp,
      value: meta.defaultValue,
    };
    setSpec((prev) =>
      side === 'entry'
        ? { ...prev, entryRules: [...prev.entryRules, nextRule] }
        : { ...prev, exitRules: [...prev.exitRules, nextRule] }
    );
  };

  const updateRule = (
    side: 'entry' | 'exit',
    ruleId: string,
    patch: Partial<NoCodeStrategyRule>
  ) => {
    setSpec((prev) => {
      const list = side === 'entry' ? prev.entryRules : prev.exitRules;
      const nextList = list.map((r) => {
        if (r.id !== ruleId) return r;
        const merged = { ...r, ...patch };
        if (patch.field) {
          const meta = STRATEGY_INDICATOR_META.find((m) => m.field === patch.field);
          if (meta) {
            merged.operator = meta.defaultOp;
            merged.value = meta.defaultValue;
          }
        }
        return merged;
      });
      return side === 'entry'
        ? { ...prev, entryRules: nextList }
        : { ...prev, exitRules: nextList };
    });
  };

  const removeRule = (side: 'entry' | 'exit', ruleId: string) => {
    setSpec((prev) =>
      side === 'entry'
        ? { ...prev, entryRules: prev.entryRules.filter((r) => r.id !== ruleId) }
        : { ...prev, exitRules: prev.exitRules.filter((r) => r.id !== ruleId) }
    );
  };

  const handleSaveStrategy = () => {
    const cleanName = spec.name.trim() || `Custom Strategy ${savedStrategies.length + 1}`;
    const toSave: NoCodeStrategySpec = {
      ...spec,
      id: `saved-${Date.now()}`,
      name: cleanName,
      entryRules: spec.entryRules.map((r) => ({ ...r })),
      exitRules: spec.exitRules.map((r) => ({ ...r })),
    };
    const next = [toSave, ...savedStrategies.filter((s) => s.name !== cleanName)].slice(0, 12);
    setSavedStrategies(next);
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      // ignore quota errors
    }
    setSaveToast(`Saved "${cleanName}" locally.`);
    setTimeout(() => setSaveToast(null), 2600);
  };

  const renderRuleRow = (side: 'entry' | 'exit', rule: NoCodeStrategyRule, idx: number) => {
    const meta =
      STRATEGY_INDICATOR_META.find((m) => m.field === rule.field) ?? STRATEGY_INDICATOR_META[0];
    const combinator = side === 'entry' ? spec.entryCombinator : spec.exitCombinator;
    return (
      <div
        key={rule.id}
        className="flex items-center gap-1.5 bg-nv-canvas border border-nv-border rounded px-2 py-1.5"
      >
        <span className="text-[10.5px] font-mono text-nv-ink-subtle w-7 shrink-0">
          {idx === 0 ? 'IF' : combinator}
        </span>
        <select
          value={rule.field}
          onChange={(e) =>
            updateRule(side, rule.id, { field: e.target.value as StrategyIndicatorField })
          }
          className="h-7 min-w-0 flex-1 px-1.5 text-xs bg-nv-surface border border-nv-border rounded text-nv-ink"
        >
          {STRATEGY_INDICATOR_META.map((m) => (
            <option key={m.field} value={m.field}>
              {m.label}
            </option>
          ))}
        </select>

        {meta.kind === 'boolean' ? (
          <select
            value={rule.operator}
            onChange={(e) =>
              updateRule(side, rule.id, {
                operator: e.target.value as StrategyRuleOperator,
                value: e.target.value === 'is_true' ? 1 : 0,
              })
            }
            className="h-7 shrink-0 px-1.5 text-xs font-mono bg-nv-surface border border-nv-border rounded text-nv-ink"
          >
            <option value="is_true">is TRUE</option>
            <option value="is_false">is FALSE</option>
          </select>
        ) : (
          <>
            <select
              value={rule.operator}
              onChange={(e) =>
                updateRule(side, rule.id, { operator: e.target.value as StrategyRuleOperator })
              }
              className="h-7 shrink-0 px-1.5 text-xs font-mono bg-nv-surface border border-nv-border rounded text-nv-ink"
            >
              <option value="gt">&gt;</option>
              <option value="lt">&lt;</option>
              <option value="cross_above">Cross ↑</option>
              <option value="cross_below">Cross ↓</option>
            </select>
            <input
              type="number"
              step="any"
              value={rule.value}
              onChange={(e) => updateRule(side, rule.id, { value: Number(e.target.value) || 0 })}
              className="h-7 w-14 shrink-0 px-1.5 text-xs font-mono bg-nv-surface border border-nv-border rounded text-nv-ink"
            />
          </>
        )}

        <button
          type="button"
          onClick={() => removeRule(side, rule.id)}
          className="shrink-0 p-1 text-nv-ink-subtle hover:text-nv-negative cursor-pointer"
          title="Remove rule"
        >
          <Trash2 className="w-3.5 h-3.5" />
        </button>
      </div>
    );
  };

  return (
    <div className="space-y-3.5" data-testid="nocode-strategy-backtester">
      {/* Top Symbol + Range + Presets Bar */}
      <div className="bg-nv-surface border border-nv-border rounded-lg p-3 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const clean = symbolInput.trim().toUpperCase();
              if (clean) setActiveSymbol(clean);
            }}
            className="flex flex-wrap items-center gap-2"
          >
            <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-nv-ink">
              <Sliders className="w-3.5 h-3.5 text-nv-accent" />
              <span>No-Code Strategy Backtester</span>
            </div>
            <input
              type="text"
              data-testid="nocode-symbol-input"
              value={symbolInput}
              onChange={(e) => setSymbolInput(e.target.value.toUpperCase())}
              placeholder="Any NSE symbol (e.g. RELIANCE, KPITTECH)..."
              className="h-7.5 px-2.5 w-48 text-xs font-mono bg-nv-canvas border border-nv-border rounded text-nv-ink focus:outline-none focus:border-nv-border-strong"
            />
            <button
              type="submit"
              data-testid="nocode-run-btn"
              className="inline-flex items-center gap-1.5 h-7.5 px-3 text-xs font-semibold bg-nv-primary text-nv-on-primary rounded cursor-pointer whitespace-nowrap shrink-0"
            >
              <Play className="w-3 h-3" />
              <span>Run Backtest</span>
            </button>

            <div className="flex flex-wrap items-center gap-1">
              {QUICK_SYMBOLS.map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => {
                    setSymbolInput(s);
                    setActiveSymbol(s);
                  }}
                  className={`px-2 py-1 text-[11px] font-mono rounded border cursor-pointer whitespace-nowrap shrink-0 ${
                    activeSymbol === s
                      ? 'bg-nv-info/15 text-nv-info border-nv-info/40 font-semibold'
                      : 'bg-nv-canvas text-nv-ink-muted border-nv-border hover:text-nv-ink'
                  }`}
                >
                  {s}
                </button>
              ))}
            </div>
          </form>

          <div className="inline-flex items-center gap-1 bg-nv-canvas border border-nv-border rounded p-0.5">
            {(['2y', '3y', '5y'] as const).map((r) => (
              <button
                key={r}
                type="button"
                onClick={() => setRange(r)}
                className={`px-2 py-1 text-[11px] font-mono rounded cursor-pointer whitespace-nowrap shrink-0 ${
                  range === r
                    ? 'bg-nv-primary text-nv-on-primary font-semibold'
                    : 'text-nv-ink-muted hover:text-nv-ink'
                }`}
              >
                {r.toUpperCase()}
              </button>
            ))}
          </div>
        </div>

        {/* Presets Row */}
        <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-nv-border">
          <span className="text-[11px] text-nv-ink-muted mr-1">Templates:</span>
          {NO_CODE_STRATEGY_PRESETS.map((preset) => (
            <button
              key={preset.id}
              type="button"
              onClick={() =>
                setSpec({
                  ...preset,
                  entryRules: preset.entryRules.map((r) => ({ ...r })),
                  exitRules: preset.exitRules.map((r) => ({ ...r })),
                })
              }
              className={`px-2.5 py-1 text-[11px] font-medium rounded border cursor-pointer whitespace-nowrap shrink-0 ${
                spec.id === preset.id
                  ? 'bg-nv-primary text-nv-on-primary border-nv-primary font-semibold'
                  : 'bg-nv-canvas text-nv-ink-muted border-nv-border hover:text-nv-ink'
              }`}
            >
              {preset.name}
            </button>
          ))}
          {savedStrategies.map((saved) => (
            <button
              key={saved.id}
              type="button"
              onClick={() =>
                setSpec({
                  ...saved,
                  entryRules: saved.entryRules.map((r) => ({ ...r })),
                  exitRules: saved.exitRules.map((r) => ({ ...r })),
                })
              }
              className="px-2.5 py-1 text-[11px] font-medium rounded border bg-nv-info/10 text-nv-info border-nv-info/35 cursor-pointer whitespace-nowrap shrink-0"
            >
              ★ {saved.name}
            </button>
          ))}
        </div>
      </div>

      {/* Rule Builder Grid (Entry + Exit + Risk Management) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3">
        <div className="lg:col-span-5 bg-nv-surface border border-nv-border rounded-lg p-3 space-y-2">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <span className="text-xs font-semibold text-nv-positive">Entry Rules (Buy)</span>
              <div className="inline-flex bg-nv-canvas border border-nv-border rounded p-0.5 text-[10.5px] font-mono">
                {(['AND', 'OR'] as const).map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => setSpec((p) => ({ ...p, entryCombinator: c }))}
                    className={`px-1.5 py-0.5 rounded cursor-pointer ${
                      spec.entryCombinator === c
                        ? 'bg-nv-primary text-nv-on-primary font-semibold'
                        : 'text-nv-ink-muted'
                    }`}
                  >
                    {c}
                  </button>
                ))}
              </div>
            </div>
            <button
              type="button"
              data-testid="nocode-add-entry-rule"
              onClick={() => addRule('entry')}
              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] bg-nv-canvas hover:bg-nv-surface-2 border border-nv-border rounded text-nv-ink cursor-pointer"
            >
              <Plus className="w-3 h-3" />
              <span>Add</span>
            </button>
          </div>
          <div className="space-y-1.5">
            {spec.entryRules.map((r, i) => renderRuleRow('entry', r, i))}
          </div>
        </div>

        <div className="lg:col-span-4 bg-nv-surface border border-nv-border rounded-lg p-3 space-y-2">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <span className="text-xs font-semibold text-nv-negative">Exit Rules (Sell)</span>
              <div className="inline-flex bg-nv-canvas border border-nv-border rounded p-0.5 text-[10.5px] font-mono">
                {(['AND', 'OR'] as const).map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => setSpec((p) => ({ ...p, exitCombinator: c }))}
                    className={`px-1.5 py-0.5 rounded cursor-pointer ${
                      spec.exitCombinator === c
                        ? 'bg-nv-primary text-nv-on-primary font-semibold'
                        : 'text-nv-ink-muted'
                    }`}
                  >
                    {c}
                  </button>
                ))}
              </div>
            </div>
            <button
              type="button"
              onClick={() => addRule('exit')}
              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] bg-nv-canvas hover:bg-nv-surface-2 border border-nv-border rounded text-nv-ink cursor-pointer"
            >
              <Plus className="w-3 h-3" />
              <span>Add</span>
            </button>
          </div>
          <div className="space-y-1.5">
            {spec.exitRules.map((r, i) => renderRuleRow('exit', r, i))}
          </div>
        </div>

        <div className="lg:col-span-3 bg-nv-surface border border-nv-border rounded-lg p-3 space-y-2">
          <div className="text-xs font-semibold text-nv-ink">Risk &amp; Save</div>
          <div className="grid grid-cols-2 gap-2 text-[11px]">
            <label className="space-y-1">
              <span className="text-nv-ink-muted">Stop Loss %</span>
              <input
                type="number"
                step="0.5"
                value={spec.stopLossPct}
                onChange={(e) => setSpec((p) => ({ ...p, stopLossPct: Number(e.target.value) || 0 }))}
                className="w-full h-7 px-2 font-mono bg-nv-canvas border border-nv-border rounded text-nv-ink"
              />
            </label>
            <label className="space-y-1">
              <span className="text-nv-ink-muted">Take Profit %</span>
              <input
                type="number"
                step="1"
                value={spec.takeProfitPct}
                onChange={(e) =>
                  setSpec((p) => ({ ...p, takeProfitPct: Number(e.target.value) || 0 }))
                }
                className="w-full h-7 px-2 font-mono bg-nv-canvas border border-nv-border rounded text-nv-ink"
              />
            </label>
            <label className="space-y-1">
              <span className="text-nv-ink-muted">Trailing Stop %</span>
              <input
                type="number"
                step="0.5"
                value={spec.trailingStopPct}
                onChange={(e) =>
                  setSpec((p) => ({ ...p, trailingStopPct: Number(e.target.value) || 0 }))
                }
                className="w-full h-7 px-2 font-mono bg-nv-canvas border border-nv-border rounded text-nv-ink"
              />
            </label>
            <label className="space-y-1">
              <span className="text-nv-ink-muted">Max Hold (Days)</span>
              <input
                type="number"
                step="5"
                value={spec.maxHoldDays}
                onChange={(e) =>
                  setSpec((p) => ({ ...p, maxHoldDays: Number(e.target.value) || 0 }))
                }
                className="w-full h-7 px-2 font-mono bg-nv-canvas border border-nv-border rounded text-nv-ink"
              />
            </label>
          </div>
          <div className="flex items-center gap-1.5 pt-1">
            <input
              type="text"
              value={spec.name}
              onChange={(e) => setSpec((p) => ({ ...p, name: e.target.value }))}
              className="flex-1 min-w-0 h-7 px-2 text-xs bg-nv-canvas border border-nv-border rounded text-nv-ink"
              placeholder="Strategy name..."
            />
            <button
              type="button"
              onClick={handleSaveStrategy}
              className="inline-flex items-center gap-1 h-7 px-2.5 text-[11px] font-semibold bg-nv-primary text-nv-on-primary rounded cursor-pointer whitespace-nowrap shrink-0"
            >
              <Save className="w-3 h-3" />
              <span>Save</span>
            </button>
          </div>
          {saveToast && <div className="text-[11px] text-nv-positive">{saveToast}</div>}
        </div>
      </div>

      {loading && (
        <div className="bg-nv-surface border border-nv-border rounded-lg p-8 flex items-center justify-center gap-2 text-xs text-nv-ink-muted">
          <Loader2 className="w-4 h-4 animate-spin text-nv-info" />
          <span>Running daily OHLCV simulation for {activeSymbol} ({range.toUpperCase()})...</span>
        </div>
      )}

      {!loading && errorMsg && (
        <div className="bg-nv-surface border border-nv-negative/40 rounded-lg p-4 text-xs text-nv-negative">
          {errorMsg}
        </div>
      )}

      {!loading && result && (
        <>
          {/* 6-KPI Backtest Performance Strip */}
          <div className="grid grid-cols-2 lg:grid-cols-6 gap-2.5" data-testid="nocode-backtest-kpis">
            <div className="bg-nv-surface border border-nv-border rounded-lg px-3 py-2.5">
              <div className="text-[10.5px] uppercase tracking-wider text-nv-ink-muted">
                Strategy Return
              </div>
              <div
                className={`mt-1 font-mono text-lg font-bold ${
                  result.metrics.totalReturnPct >= 0 ? 'text-nv-positive' : 'text-nv-negative'
                }`}
              >
                {result.metrics.totalReturnPct >= 0 ? '+' : ''}
                {result.metrics.totalReturnPct.toFixed(1)}%
              </div>
              <div className="text-[10.5px] font-mono text-nv-ink-subtle">
                CAGR {result.metrics.cagrPct.toFixed(1)}%
              </div>
            </div>

            <div className="bg-nv-surface border border-nv-border rounded-lg px-3 py-2.5">
              <div className="text-[10.5px] uppercase tracking-wider text-nv-ink-muted">
                Buy &amp; Hold / Alpha
              </div>
              <div className="mt-1 font-mono text-lg font-bold text-nv-ink">
                {result.metrics.buyHoldReturnPct >= 0 ? '+' : ''}
                {result.metrics.buyHoldReturnPct.toFixed(1)}%
              </div>
              <div
                className={`text-[10.5px] font-mono ${
                  result.metrics.alphaPct >= 0 ? 'text-nv-positive' : 'text-nv-negative'
                }`}
              >
                Alpha {result.metrics.alphaPct >= 0 ? '+' : ''}
                {result.metrics.alphaPct.toFixed(1)}%
              </div>
            </div>

            <div className="bg-nv-surface border border-nv-border rounded-lg px-3 py-2.5">
              <div className="text-[10.5px] uppercase tracking-wider text-nv-ink-muted">
                Win Rate
              </div>
              <div className="mt-1 font-mono text-lg font-bold text-nv-info">
                {result.metrics.winRatePct.toFixed(1)}%
              </div>
              <div className="text-[10.5px] font-mono text-nv-ink-subtle">
                {result.metrics.winningTrades}W / {result.metrics.losingTrades}L (
                {result.metrics.totalTrades})
              </div>
            </div>

            <div className="bg-nv-surface border border-nv-border rounded-lg px-3 py-2.5">
              <div className="text-[10.5px] uppercase tracking-wider text-nv-ink-muted">
                Profit Factor
              </div>
              <div className="mt-1 font-mono text-lg font-bold text-nv-positive">
                {result.metrics.profitFactor.toFixed(2)}
              </div>
              <div className="text-[10.5px] font-mono text-nv-ink-subtle">
                Exp {result.metrics.expectancyPct >= 0 ? '+' : ''}
                {result.metrics.expectancyPct.toFixed(2)}%
              </div>
            </div>

            <div className="bg-nv-surface border border-nv-border rounded-lg px-3 py-2.5">
              <div className="text-[10.5px] uppercase tracking-wider text-nv-ink-muted">
                Max Drawdown
              </div>
              <div className="mt-1 font-mono text-lg font-bold text-nv-negative">
                {result.metrics.maxDrawdownPct.toFixed(1)}%
              </div>
              <div className="text-[10.5px] font-mono text-nv-ink-subtle">
                Avg Hold {result.metrics.avgHoldDays}d
              </div>
            </div>

            <div className="bg-nv-surface border border-nv-border rounded-lg px-3 py-2.5">
              <div className="text-[10.5px] uppercase tracking-wider text-nv-ink-muted">
                Final Capital
              </div>
              <div className="mt-1 font-mono text-lg font-bold text-nv-ink">
                ₹{(result.metrics.finalEquityInr / 100000).toFixed(2)}L
              </div>
              <div className="text-[10.5px] font-mono text-nv-ink-subtle">Start ₹10.00L</div>
            </div>
          </div>

          {/* Equity Curve Chart */}
          <div className="bg-nv-surface border border-nv-border rounded-lg p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
              <div className="text-xs font-semibold text-nv-ink">
                Equity Curve — {activeSymbol} ({spec.name}) vs Buy &amp; Hold
              </div>
              <div className="text-[11px] font-mono text-nv-ink-muted">
                {sourceLabel} · {bars.length} sessions
              </div>
            </div>
            <div className="h-60 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart
                  data={result.equityCurve}
                  margin={{ top: 8, right: 12, left: 0, bottom: 0 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.12)" />
                  <XAxis dataKey="date" tick={{ fontSize: 10, fill: '#94a3b8' }} minTickGap={45} />
                  <YAxis
                    tick={{ fontSize: 10, fill: '#94a3b8' }}
                    tickFormatter={(v: number) => `₹${(v / 100000).toFixed(1)}L`}
                  />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#0f172a',
                      borderColor: '#334155',
                      fontSize: '11px',
                    }}
                    formatter={(val, name) => {
                      const num = typeof val === 'number' ? val : Number(val ?? 0);
                      return [
                        `₹${Math.round(num).toLocaleString('en-IN')}`,
                        name === 'strategyEquity' ? 'Strategy Equity' : 'Buy & Hold',
                      ];
                    }}
                  />
                  <Legend wrapperStyle={{ fontSize: '11px' }} />
                  <Area
                    type="monotone"
                    dataKey="strategyEquity"
                    name="Strategy Equity"
                    stroke="#10b981"
                    fill="#10b981"
                    fillOpacity={0.14}
                    strokeWidth={2}
                    isAnimationActive={false}
                  />
                  <Area
                    type="monotone"
                    dataKey="buyHoldEquity"
                    name="Buy & Hold"
                    stroke="#64748b"
                    fill="#64748b"
                    fillOpacity={0.05}
                    strokeWidth={1.5}
                    strokeDasharray="4 4"
                    isAnimationActive={false}
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Historical Trade Log */}
          <div className="bg-nv-surface border border-nv-border rounded-lg overflow-x-auto">
            <div className="px-3.5 py-2 border-b border-nv-border flex items-center justify-between">
              <span className="text-xs font-semibold text-nv-ink">
                Simulated Trade Log ({result.trades.length} trades)
              </span>
              <span className="text-[11px] font-mono text-nv-ink-muted">
                Avg Win +{result.metrics.avgWinPct}% · Avg Loss {result.metrics.avgLossPct}%
              </span>
            </div>
            <table className="w-full text-left border-collapse text-xs font-mono">
              <thead>
                <tr className="border-b border-nv-border bg-nv-canvas/60 text-[10.5px] uppercase text-nv-ink-muted">
                  <th className="py-2 px-3">#</th>
                  <th className="py-2 px-2.5">Entry Date</th>
                  <th className="py-2 px-2.5">Exit Date</th>
                  <th className="py-2 px-2.5 text-right">Entry ₹</th>
                  <th className="py-2 px-2.5 text-right">Exit ₹</th>
                  <th className="py-2 px-2.5 text-right">Return %</th>
                  <th className="py-2 px-2.5 text-right">P&amp;L ₹</th>
                  <th className="py-2 px-2.5 text-right">Hold</th>
                  <th className="py-2 px-3">Exit Reason</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-nv-border">
                {result.trades.slice(0, 30).map((t) => (
                  <tr key={t.id} className="hover:bg-nv-surface-hover/50">
                    <td className="py-1.5 px-3 text-nv-ink-subtle">{t.id}</td>
                    <td className="py-1.5 px-2.5 text-nv-ink">{t.entryDate}</td>
                    <td className="py-1.5 px-2.5 text-nv-ink">{t.exitDate}</td>
                    <td className="py-1.5 px-2.5 text-right text-nv-ink">
                      ₹{t.entryPrice.toLocaleString('en-IN')}
                    </td>
                    <td className="py-1.5 px-2.5 text-right text-nv-ink">
                      ₹{t.exitPrice.toLocaleString('en-IN')}
                    </td>
                    <td
                      className={`py-1.5 px-2.5 text-right font-semibold ${
                        t.returnPct >= 0 ? 'text-nv-positive' : 'text-nv-negative'
                      }`}
                    >
                      {t.returnPct >= 0 ? '+' : ''}
                      {t.returnPct.toFixed(2)}%
                    </td>
                    <td
                      className={`py-1.5 px-2.5 text-right ${
                        t.pnlInr >= 0 ? 'text-nv-positive' : 'text-nv-negative'
                      }`}
                    >
                      {t.pnlInr >= 0 ? '+' : ''}₹{t.pnlInr.toLocaleString('en-IN')}
                    </td>
                    <td className="py-1.5 px-2.5 text-right text-nv-ink-muted">{t.holdDays}d</td>
                    <td className="py-1.5 px-3 text-[11px] text-nv-ink-muted">
                      {t.exitReason.replace(/_/g, ' ')}
                    </td>
                  </tr>
                ))}
                {result.trades.length === 0 && (
                  <tr>
                    <td colSpan={9} className="py-6 text-center text-nv-ink-muted">
                      No trades triggered with current rules on {activeSymbol}. Try relaxing a rule
                      or switching templates.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
};
