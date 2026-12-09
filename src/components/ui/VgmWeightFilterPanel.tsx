import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  Info,
  RefreshCw,
  RotateCcw,
  SlidersHorizontal,
  Terminal,
  X,
} from 'lucide-react';
import {
  adjustVgmWeight,
  computeWeightedVgmScore,
  countActiveVgmFilters,
  DEFAULT_VGM_WEIGHTS,
  extractStockVgmFactors,
  isDefaultVgmWeights,
  normalizeVgmWeights,
} from '../../../server/engines/vgmEngine';
import type {
  Grade,
  MomentumHorizonId,
  StockRecord,
  VgmFactorFilterState,
  VgmRangeFilter,
  VgmWeights,
} from '../../types/market';
import { parseVgmFormula } from '../../utils/vgmFormulaParser';

interface VgmWeightFilterPanelProps {
  state: VgmFactorFilterState;
  onChange: (next: VgmFactorFilterState) => void;
  stocks?: StockRecord[];
  vMinusMMin?: number | null;
  onChangeVMinusMMin?: (val: number | null) => void;
  scopeLabel?: string;
  matchSummary?: string;
  defaultFiltersOpen?: boolean;
  onSyncIntraday?: () => void;
  isSyncingIntraday?: boolean;
  intradaySyncNote?: string | null;
}

const GRADES: Array<Grade | 'ALL'> = ['ALL', 'A', 'B', 'C', 'D', 'F'];

const MOMENTUM_HORIZON_OPTIONS: Array<{
  id: MomentumHorizonId;
  label: string;
  shortLabel: string;
  hint: string;
}> = [
  { id: 'canonical', label: 'Canonical (1M–12M)', shortLabel: 'Canonical', hint: 'Universe default' },
  { id: 'longTerm', label: 'Long-Term (6M–12M)', shortLabel: 'Long-Term', hint: '6M/1Y & 200D' },
  { id: 'mediumTerm', label: 'Medium-Term (1M–3M)', shortLabel: 'Med-Term', hint: '1M/3M & 50D' },
  { id: 'swing', label: 'Swing (2D–15D)', shortLabel: 'Swing', hint: '5D/10D, EMA20, RSI/ADX' },
  { id: 'intraday', label: 'Intraday (Session)', shortLabel: 'Intraday', hint: 'Real-time OHLCV/VWAP' },
];

const WEIGHT_PRESETS: Array<{
  id: string;
  label: string;
  weights: VgmWeights;
}> = [
  { id: 'equal', label: 'Equal (Default)', weights: DEFAULT_VGM_WEIGHTS },
  { id: 'value', label: 'Value 60/25/15', weights: { value: 60, growth: 25, momentum: 15 } },
  { id: 'growth', label: 'Growth 20/55/25', weights: { value: 20, growth: 55, momentum: 25 } },
  { id: 'momentum', label: 'Momentum 15/30/55', weights: { value: 15, growth: 30, momentum: 55 } },
];

const FACTOR_META: Array<{
  key: keyof VgmWeights;
  code: 'V' | 'G' | 'M';
  label: string;
  accentClass: string;
}> = [
  { key: 'value', code: 'V', label: 'Valuation', accentClass: 'text-nv-info' },
  { key: 'growth', code: 'G', label: 'Growth', accentClass: 'text-nv-positive' },
  { key: 'momentum', code: 'M', label: 'Momentum', accentClass: 'text-nv-accent' },
];

type RangeKey = 'compositeRange' | 'weightedRange' | 'vRange' | 'gRange' | 'mRange';

function formatWeightPct(val: number, isDefault: boolean): string {
  if (isDefault) return '33.3%';
  return `${Math.round(val)}%`;
}

function parseOptionalBound(raw: string): number | null {
  const trimmed = raw.trim();
  if (trimmed === '') return null;
  const num = Number(trimmed);
  if (!Number.isFinite(num)) return null;
  return Math.max(0, Math.min(100, num));
}

export const VgmWeightFilterPanel: React.FC<VgmWeightFilterPanelProps> = ({
  state,
  onChange,
  stocks = [],
  vMinusMMin = null,
  onChangeVMinusMMin,
  scopeLabel = 'Sectors · Groups · Industries · Stocks',
  matchSummary,
  defaultFiltersOpen = true,
  onSyncIntraday,
  isSyncingIntraday = false,
  intradaySyncNote = null,
}) => {
  const [filtersExpanded, setFiltersExpanded] = useState<boolean>(defaultFiltersOpen);
  const [formulaText, setFormulaText] = useState('');
  const [formulaNote, setFormulaNote] = useState<string | null>(null);

  const activeHorizon: MomentumHorizonId = state.momentumHorizon ?? 'canonical';
  const isCustomHorizon = activeHorizon !== 'canonical';
  const activeHorizonMeta =
    MOMENTUM_HORIZON_OPTIONS.find((h) => h.id === activeHorizon) ?? MOMENTUM_HORIZON_OPTIONS[0];

  const normWeights = normalizeVgmWeights(state.weights);
  const isDefaultWeights = isDefaultVgmWeights(normWeights);
  const isDefault = isDefaultWeights && !isCustomHorizon;
  const activeFilterCount =
    countActiveVgmFilters(state) + (vMinusMMin !== null ? 1 : 0);

  const rangeFields: Array<{
    key: RangeKey;
    label: string;
    shortHint: string;
  }> = [
    { key: 'compositeRange', label: 'Composite VGM', shortHint: 'Equal baseline' },
    {
      key: 'weightedRange',
      label: isCustomHorizon ? 'Lens / Wtd VGM' : 'Weighted VGM',
      shortHint: isCustomHorizon ? activeHorizonMeta.shortLabel : 'Custom tilt',
    },
    { key: 'vRange', label: 'Valuation (V)', shortHint: '0–100' },
    { key: 'gRange', label: 'Growth (G)', shortHint: '0–100' },
    {
      key: 'mRange',
      label: isCustomHorizon ? `M · ${activeHorizonMeta.shortLabel}` : 'Momentum (M)',
      shortHint: activeHorizonMeta.hint,
    },
  ];

  // Live 10-bin distribution histograms (0–100) + marginal match counts per score field
  const distributionStats = useMemo(() => {
    const emptyBins = () => [0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
    const bins: Record<RangeKey, number[]> = {
      compositeRange: emptyBins(),
      weightedRange: emptyBins(),
      vRange: emptyBins(),
      gRange: emptyBins(),
      mRange: emptyBins(),
    };
    const matchCounts: Record<RangeKey, number> = {
      compositeRange: 0,
      weightedRange: 0,
      vRange: 0,
      gRange: 0,
      mRange: 0,
    };

    let intradayReadyCount = 0;
    let intradayYahooCount = 0;
    let intradayBrokerCount = 0;

    const inRange = (val: number | null, r: VgmRangeFilter) => {
      if (val === null) return false;
      if (r.min !== null && val < r.min) return false;
      if (r.max !== null && val > r.max) return false;
      return true;
    };

    for (const s of stocks) {
      const f = extractStockVgmFactors(s, activeHorizon);
      const w = computeWeightedVgmScore(f, state.weights);
      const intra = s.vgmBreakdown?.momentumHorizons?.intraday;
      if (intra && intra.score !== null) {
        intradayReadyCount += 1;
        if (intra.source === 'YAHOO_REALTIME') intradayYahooCount += 1;
        else if (intra.source === 'BROKER_FYERS') intradayBrokerCount += 1;
      }

      const vals: Record<RangeKey, number | null> = {
        compositeRange: f.compositeVgm,
        weightedRange: w,
        vRange: f.vScore,
        gRange: f.gScore,
        mRange: f.mScore,
      };
      for (const k of Object.keys(bins) as RangeKey[]) {
        const val = vals[k];
        if (val !== null && Number.isFinite(val)) {
          const bIdx = Math.max(0, Math.min(9, Math.floor(val / 10)));
          bins[k][bIdx] += 1;
          if (inRange(val, state[k])) matchCounts[k] += 1;
        }
      }
    }
    return {
      bins,
      matchCounts,
      intradayReadyCount,
      intradayYahooCount,
      intradayBrokerCount,
    };
  }, [stocks, state, activeHorizon]);

  const handleWeightChange = (factor: keyof VgmWeights, rawVal: number) => {
    const nextWeights = adjustVgmWeight(state.weights, factor, rawVal);
    onChange({
      ...state,
      weights: nextWeights,
    });
  };

  const handleResetWeights = () => {
    onChange({
      ...state,
      momentumHorizon: 'canonical',
      weights: { ...DEFAULT_VGM_WEIGHTS },
    });
  };

  const handleClearFilters = () => {
    onChange({
      ...state,
      compositeGrade: 'ALL',
      compositeRange: { min: null, max: null },
      weightedRange: { min: null, max: null },
      vRange: { min: null, max: null },
      gRange: { min: null, max: null },
      mRange: { min: null, max: null },
    });
    if (onChangeVMinusMMin) onChangeVMinusMMin(null);
    setFormulaText('');
    setFormulaNote(null);
  };

  const handleRangeChange = (key: RangeKey, bound: 'min' | 'max', raw: string) => {
    const nextVal = parseOptionalBound(raw);
    const currentRange: VgmRangeFilter = state[key];
    onChange({
      ...state,
      [key]: {
        ...currentRange,
        [bound]: nextVal,
      },
    });
  };

  const handleApplyFormula = (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = parseVgmFormula(formulaText);
    if (parsed.matchedTokens.length === 0) {
      setFormulaNote('Try syntax like: V>=60 G>=60 M:60-90 or Comp>=65 V-M>20');
      return;
    }
    setFiltersExpanded(true);
    onChange({
      ...state,
      vRange: parsed.vRange,
      gRange: parsed.gRange,
      mRange: parsed.mRange,
      compositeRange: parsed.compositeRange,
      weightedRange: parsed.weightedRange,
    });
    if (onChangeVMinusMMin) onChangeVMinusMMin(parsed.vMinusMMin);
    setFormulaNote(`Applied: ${parsed.matchedTokens.join(' · ')}`);
  };

  const applyFilterShortcut = (
    preset: 'earlyIgnition' | 'coiledSpring' | 'highMG' | 'deepValue' | 'topComp'
  ) => {
    setFiltersExpanded(true);
    if (onChangeVMinusMMin) onChangeVMinusMMin(null);
    if (preset === 'earlyIgnition') {
      onChange({
        ...state,
        vRange: { min: 60, max: null },
        gRange: { min: 60, max: null },
        mRange: { min: 60, max: 89.9 },
        compositeRange: { min: null, max: null },
      });
      setFormulaText('V>=60 G>=60 M:60-90');
      setFormulaNote('Applied: Early VGM Ignition (V≥60 · G≥60 · M 60–89.9)');
      return;
    }
    if (preset === 'coiledSpring') {
      onChange({
        ...state,
        vRange: { min: 60, max: null },
        gRange: { min: 60, max: null },
        mRange: { min: 35, max: 59.9 },
        compositeRange: { min: null, max: null },
      });
      setFormulaText('V>=60 G>=60 M:35-60');
      setFormulaNote('Applied: Pre-Ignition Coiled Spring (V≥60 · G≥60 · M 35–59.9)');
      return;
    }
    if (preset === 'highMG') {
      onChange({
        ...state,
        gRange: { min: 65, max: null },
        mRange: { min: 65, max: null },
        vRange: { min: null, max: null },
      });
      return;
    }
    if (preset === 'deepValue') {
      onChange({
        ...state,
        vRange: { min: 75, max: null },
      });
      return;
    }
    onChange({
      ...state,
      compositeRange: { min: 65, max: null },
    });
  };

  return (
    <section
      className="bg-nv-surface border border-nv-border rounded-lg p-3 space-y-2"
      data-testid="vgm-weight-filter-panel"
    >
      {/* Header Row */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 min-w-0">
          <div className="inline-flex items-center gap-1.5">
            <SlidersHorizontal className="w-3.5 h-3.5 text-nv-accent shrink-0" />
            <h3 className="text-[12.5px] font-semibold text-nv-ink font-display whitespace-nowrap">
              VGM Weights &amp; Factor Bands
            </h3>
          </div>
          <span className="text-[11px] text-nv-ink-subtle font-mono tabular-nums truncate">
            {scopeLabel}
          </span>
          <span className="text-nv-border-strong hidden sm:inline">·</span>
          <span className="text-[11px] text-nv-ink-muted font-mono tabular-nums whitespace-nowrap">
            V {formatWeightPct(normWeights.value, isDefaultWeights)} / G{' '}
            {formatWeightPct(normWeights.growth, isDefaultWeights)} / M{' '}
            {formatWeightPct(normWeights.momentum, isDefaultWeights)}
          </span>
          <span className="text-nv-border-strong hidden sm:inline">·</span>
          <span
            className={`text-[11px] font-mono whitespace-nowrap ${
              isCustomHorizon ? 'text-nv-accent font-semibold' : 'text-nv-ink-muted'
            }`}
          >
            {activeHorizonMeta.shortLabel}
          </span>
          {matchSummary && (
            <>
              <span className="text-nv-border-strong hidden md:inline">·</span>
              <span className="text-[11px] font-mono tabular-nums text-nv-ink-2 whitespace-nowrap">
                {matchSummary}
              </span>
            </>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
          {!isDefault && (
            <button
              type="button"
              onClick={handleResetWeights}
              data-testid="vgm-reset-weights-btn"
              className="inline-flex items-center gap-1 px-2 py-1 rounded border border-nv-accent/50 bg-nv-surface-2 text-[11px] font-medium text-nv-accent hover:bg-nv-accent/15 transition-colors cursor-pointer whitespace-nowrap"
            >
              <RotateCcw className="w-3 h-3" />
              <span>Reset</span>
            </button>
          )}
          {activeFilterCount > 0 && (
            <button
              type="button"
              onClick={handleClearFilters}
              data-testid="vgm-clear-filters-btn"
              className="inline-flex items-center gap-1 px-2 py-1 rounded border border-nv-border bg-nv-canvas text-[11px] text-nv-ink-muted hover:text-nv-ink hover:border-nv-border-strong transition-colors cursor-pointer whitespace-nowrap"
            >
              <X className="w-3 h-3" />
              <span>Clear ({activeFilterCount})</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setFiltersExpanded((prev) => !prev)}
            aria-expanded={filtersExpanded}
            className="inline-flex items-center gap-1 px-2 py-1 rounded border border-nv-border bg-nv-canvas text-[11px] text-nv-ink-2 hover:text-nv-ink hover:border-nv-border-strong transition-colors cursor-pointer whitespace-nowrap"
          >
            <span>
              Bands{activeFilterCount > 0 ? ` (${activeFilterCount})` : ''}
            </span>
            {filtersExpanded ? (
              <ChevronUp className="w-3 h-3" />
            ) : (
              <ChevronDown className="w-3 h-3" />
            )}
          </button>
        </div>
      </div>

      {/* Momentum Horizon Lens Selector Bar */}
      <div
        className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-nv-border/80"
        data-testid="momentum-horizon-lens-bar"
      >
        <div className="flex flex-wrap items-center gap-1">
          <span className="text-[11px] font-semibold text-nv-ink-muted mr-1 whitespace-nowrap">
            Lens:
          </span>
          {MOMENTUM_HORIZON_OPTIONS.map((opt) => {
            const active = activeHorizon === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                aria-pressed={active}
                title={`${opt.label} — ${opt.hint}`}
                onClick={() =>
                  onChange({
                    ...state,
                    momentumHorizon: opt.id,
                  })
                }
                className={`px-2 py-0.5 rounded text-[11px] font-medium border transition-colors cursor-pointer whitespace-nowrap ${
                  active
                    ? 'bg-nv-accent/15 border-nv-accent/60 text-nv-accent font-semibold'
                    : 'bg-nv-canvas border-nv-border text-nv-ink-muted hover:text-nv-ink hover:border-nv-border-strong'
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>

        {(activeHorizon === 'intraday' || onSyncIntraday) && (
          <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono">
            {stocks.length > 0 && (
              <span
                className={
                  distributionStats.intradayReadyCount > 0
                    ? 'text-nv-positive'
                    : 'text-amber-500 dark:text-amber-400'
                }
                title="Intraday scores require real-time Yahoo or Fyers Broker quotes (zero proxy fallback)."
              >
                Intraday: {distributionStats.intradayReadyCount}/{stocks.length}
                {distributionStats.intradayReadyCount > 0 &&
                  ` (${distributionStats.intradayYahooCount}Y · ${distributionStats.intradayBrokerCount}B)`}
              </span>
            )}
            {onSyncIntraday && (
              <button
                type="button"
                onClick={onSyncIntraday}
                disabled={isSyncingIntraday}
                data-testid="sync-intraday-momentum-btn"
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-nv-border bg-nv-canvas hover:border-nv-accent/60 hover:text-nv-accent text-nv-ink-2 transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
              >
                <RefreshCw className={`w-3 h-3 ${isSyncingIntraday ? 'animate-spin text-nv-accent' : ''}`} />
                <span>{isSyncingIntraday ? 'Syncing...' : 'Sync Intraday'}</span>
              </button>
            )}
          </div>
        )}
      </div>

      {activeHorizon === 'intraday' && (intradaySyncNote || distributionStats.intradayReadyCount === 0) && (
        <div className="rounded border border-nv-border bg-nv-canvas px-2.5 py-1 text-[11px] text-nv-ink-muted">
          {intradaySyncNote ||
            (distributionStats.intradayReadyCount === 0
              ? 'Intraday momentum requires live Yahoo real-time or Fyers Broker quotes (N/A without live session data).'
              : '')}
        </div>
      )}

      {/* Custom Weight Controls + Presets */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-2.5 pt-1.5 border-t border-nv-border/80 items-stretch">
        <div className="lg:col-span-8 space-y-1.5">
          <div className="flex flex-wrap items-center justify-between gap-1.5">
            <div className="flex flex-wrap items-center gap-1">
              {WEIGHT_PRESETS.map((preset) => {
                const active =
                  preset.id === 'equal'
                    ? isDefaultWeights
                    : Math.round(normWeights.value) === preset.weights.value &&
                      Math.round(normWeights.growth) === preset.weights.growth &&
                      Math.round(normWeights.momentum) === preset.weights.momentum;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() =>
                      onChange({
                        ...state,
                        weights: { ...preset.weights },
                      })
                    }
                    className={`px-2 py-0.5 rounded text-[11px] font-medium border transition-colors cursor-pointer whitespace-nowrap ${
                      active
                        ? 'bg-nv-surface-2 border-nv-accent/60 text-nv-accent'
                        : 'bg-nv-canvas border-nv-border text-nv-ink-muted hover:text-nv-ink hover:border-nv-border-strong'
                    }`}
                  >
                    {preset.label}
                  </button>
                );
              })}
            </div>
            <span className="text-[10.5px] font-mono tabular-nums text-nv-ink-subtle whitespace-nowrap">
              Auto-normalized 100%
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            {FACTOR_META.map((factor) => {
              const rawPct = normWeights[factor.key];
              const sliderVal = Math.round(rawPct);
              return (
                <div
                  key={factor.key}
                  className="bg-nv-canvas border border-nv-border rounded px-2.5 pt-1.5 pb-2 space-y-1.5"
                >
                  <div className="flex items-center justify-between gap-1.5">
                    <label
                      htmlFor={`vgm-weight-${factor.key}`}
                      className="text-[11px] font-medium text-nv-ink-2 whitespace-nowrap"
                    >
                      <span className={`font-mono font-bold mr-1 ${factor.accentClass}`}>
                        {factor.code}
                      </span>
                      {factor.label}
                    </label>
                    <div className="inline-flex items-center gap-0.5">
                      <input
                        id={`vgm-weight-${factor.key}`}
                        type="number"
                        min={0}
                        max={100}
                        step={1}
                        aria-label={`${factor.label} weight percentage`}
                        value={isDefaultWeights ? 33 : sliderVal}
                        onChange={(e) => handleWeightChange(factor.key, Number(e.target.value))}
                        className="w-11 h-5 px-1 text-right font-mono tabular-nums text-[11px] font-semibold text-nv-ink bg-nv-surface border border-nv-border rounded focus:outline-none focus:border-nv-accent"
                      />
                      <span className="text-[10.5px] font-mono text-nv-ink-subtle">%</span>
                    </div>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    step={1}
                    aria-label={`${factor.label} weight slider`}
                    value={sliderVal}
                    onChange={(e) => handleWeightChange(factor.key, Number(e.target.value))}
                    className="w-full h-1 accent-[var(--nv-accent)] cursor-pointer block"
                  />
                </div>
              );
            })}
          </div>
        </div>

        {/* Compact Advisory Notice */}
        <div
          role={isDefault ? 'note' : 'status'}
          data-testid="vgm-weight-advisory"
          className={`lg:col-span-4 rounded border px-2.5 py-2 flex flex-col justify-between gap-1.5 transition-colors ${
            isDefault
              ? 'bg-nv-canvas border-nv-border text-nv-ink-muted'
              : 'bg-amber-500/10 border-amber-500/45 text-amber-900 dark:text-amber-200'
          }`}
        >
          <div className="flex items-start gap-1.5">
            {isDefault ? (
              <Info className="w-3.5 h-3.5 text-nv-ink-muted shrink-0 mt-0.5" />
            ) : (
              <AlertTriangle className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
            )}
            <div className="space-y-0.5 text-[11px] leading-snug">
              <div
                className={`font-semibold ${
                  isDefault ? 'text-nv-ink' : 'text-amber-900 dark:text-amber-100'
                }`}
              >
                {isDefault
                  ? 'Uniform Default (33.3% · Canonical)'
                  : isCustomHorizon && isDefaultWeights
                  ? `Custom Lens: ${activeHorizonMeta.shortLabel}`
                  : 'Custom VGM Lens Active'}
              </div>
              <p className={isDefault ? 'text-nv-ink-muted' : 'text-amber-900/90 dark:text-amber-100/90'}>
                {isDefault
                  ? 'Equal 33.3% V/G/M on canonical 1M–12M momentum synced across Desk, Screener & Reports.'
                  : `${Math.round(normWeights.value)}V/${Math.round(normWeights.growth)}G/${Math.round(
                      normWeights.momentum
                    )}M · ${activeHorizonMeta.shortLabel} active for Wtd VGM. Comp VGM stays uniform.`}
              </p>
            </div>
          </div>

          <div className="flex items-center justify-between gap-2">
            <span className="text-[10.5px] font-mono tabular-nums opacity-80">
              {isDefault ? 'Canonical baseline' : `${activeHorizonMeta.shortLabel} active`}
            </span>
            <button
              type="button"
              onClick={handleResetWeights}
              disabled={isDefault}
              className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[10.5px] font-medium transition-colors whitespace-nowrap ${
                isDefault
                  ? 'border-nv-border text-nv-ink-subtle opacity-50 cursor-not-allowed'
                  : 'border-amber-600/50 dark:border-amber-400/50 bg-nv-surface text-amber-900 dark:text-amber-200 hover:bg-nv-surface-2 cursor-pointer'
              }`}
            >
              <RotateCcw className="w-2.5 h-2.5" />
              <span>Canonical</span>
            </button>
          </div>
        </div>
      </div>

      {/* Granular Factor & Score Filters */}
      {filtersExpanded && (
        <div className="pt-2 border-t border-nv-border/80 space-y-2">
          {/* Quick Shorthand VGM Formula Bar + Presets */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <form onSubmit={handleApplyFormula} className="flex items-center gap-1.5 flex-1 min-w-[240px] max-w-[440px]">
              <div className="relative flex-1">
                <Terminal className="w-3 h-3 text-nv-accent absolute left-2 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={formulaText}
                  onChange={(e) => setFormulaText(e.target.value)}
                  placeholder="Formula: V>=60 G>=60 M:60-90  or  Comp>=65 V-M>20"
                  aria-label="VGM shorthand formula"
                  className="w-full h-6.5 pl-7 pr-2 bg-nv-canvas border border-nv-border focus:border-nv-accent rounded text-[11px] font-mono text-nv-ink placeholder:text-nv-ink-subtle focus:outline-none"
                />
              </div>
              <button
                type="submit"
                className="h-6.5 px-2.5 rounded bg-nv-accent text-white dark:text-[#090A0D] text-[11px] font-semibold hover:opacity-90 cursor-pointer whitespace-nowrap"
              >
                Apply
              </button>
            </form>

            {/* Quick Independent Factor Filter Shortcuts */}
            <div className="flex flex-wrap items-center gap-1 text-[11px]">
              <span className="text-nv-ink-subtle whitespace-nowrap mr-0.5">Quick:</span>
              <button
                type="button"
                onClick={() => applyFilterShortcut('earlyIgnition')}
                className="px-2 py-0.5 rounded border border-nv-accent/40 bg-nv-accent/10 text-nv-accent hover:bg-nv-accent/20 transition-colors cursor-pointer whitespace-nowrap font-medium"
              >
                V≥60·G≥60·M:60–90
              </button>
              <button
                type="button"
                onClick={() => applyFilterShortcut('coiledSpring')}
                className="px-2 py-0.5 rounded border border-nv-border bg-nv-canvas text-nv-ink-2 hover:text-nv-ink hover:border-nv-border-strong transition-colors cursor-pointer whitespace-nowrap"
              >
                V≥60·G≥60·M:35–60
              </button>
              <button
                type="button"
                onClick={() => applyFilterShortcut('deepValue')}
                className="px-2 py-0.5 rounded border border-nv-border bg-nv-canvas text-nv-ink-2 hover:text-nv-ink hover:border-nv-border-strong transition-colors cursor-pointer whitespace-nowrap"
              >
                V≥75
              </button>
              <button
                type="button"
                onClick={() => applyFilterShortcut('topComp')}
                className="px-2 py-0.5 rounded border border-nv-border bg-nv-canvas text-nv-ink-2 hover:text-nv-ink hover:border-nv-border-strong transition-colors cursor-pointer whitespace-nowrap"
              >
                Comp≥65
              </button>
            </div>
          </div>

          {(formulaNote || vMinusMMin !== null) && (
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-nv-accent bg-nv-accent/8 border border-nv-accent/25 rounded px-2.5 py-1">
              <span>{formulaNote || `V - M Spread ≥ ${vMinusMMin}`}</span>
              {vMinusMMin !== null && onChangeVMinusMMin && (
                <button
                  type="button"
                  onClick={() => onChangeVMinusMMin(null)}
                  className="inline-flex items-center gap-1 text-nv-ink-muted hover:text-nv-ink cursor-pointer"
                >
                  <X className="w-3 h-3" /> Clear V-M≥{vMinusMMin}
                </button>
              )}
            </div>
          )}

          {/* 5 Compact Min / Max Range Cards with Live 10-Bin Histograms */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-1.5">
            {rangeFields.map((field) => {
              const range = state[field.key];
              const active = range.min !== null || range.max !== null;
              const bins = distributionStats.bins[field.key];
              const maxBin = Math.max(1, ...bins);
              const matchCount = distributionStats.matchCounts[field.key];
              const minVal = range.min ?? 0;
              const maxVal = range.max ?? 100;

              return (
                <div
                  key={field.key}
                  className={`rounded border px-2 py-1.5 space-y-1 transition-colors ${
                    active
                      ? 'bg-nv-surface-2 border-nv-accent/55'
                      : 'bg-nv-canvas border-nv-border'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-[11px] font-semibold text-nv-ink truncate">
                      {field.label}
                    </span>
                    <span className="text-[10.5px] font-mono tabular-nums text-nv-ink-subtle shrink-0">
                      {stocks.length > 0 ? `${matchCount}` : field.shortHint}
                    </span>
                  </div>

                  {stocks.length > 0 && (
                    <div
                      className="h-4 flex items-end gap-[2px]"
                      title={`${field.label} distribution across ${stocks.length} stocks (highlighted = active band)`}
                    >
                      {bins.map((cnt, bi) => {
                        const binStart = bi * 10;
                        const binEnd = binStart + 10;
                        const inBand = binEnd > minVal && binStart <= maxVal;
                        const hPct = Math.max(10, Math.round((cnt / maxBin) * 100));
                        return (
                          <div
                            key={bi}
                            className={`flex-1 rounded-t-[1px] transition-colors ${
                              inBand
                                ? active
                                  ? 'bg-nv-accent'
                                  : 'bg-nv-ink-subtle/45'
                                : 'bg-nv-border/70'
                            }`}
                            style={{ height: `${hPct}%` }}
                          />
                        );
                      })}
                    </div>
                  )}

                  <div className="grid grid-cols-2 gap-1">
                    <input
                      type="number"
                      min={0}
                      max={100}
                      step={1}
                      placeholder="Min"
                      aria-label={`${field.label} minimum score`}
                      value={range.min ?? ''}
                      onChange={(e) => handleRangeChange(field.key, 'min', e.target.value)}
                      className="w-full h-6 px-1.5 rounded bg-nv-surface border border-nv-border font-mono tabular-nums text-[11px] text-nv-ink placeholder:text-nv-ink-subtle focus:outline-none focus:border-nv-accent"
                    />
                    <input
                      type="number"
                      min={0}
                      max={100}
                      step={1}
                      placeholder="Max"
                      aria-label={`${field.label} maximum score`}
                      value={range.max ?? ''}
                      onChange={(e) => handleRangeChange(field.key, 'max', e.target.value)}
                      className="w-full h-6 px-1.5 rounded bg-nv-surface border border-nv-border font-mono tabular-nums text-[11px] text-nv-ink placeholder:text-nv-ink-subtle focus:outline-none focus:border-nv-accent"
                    />
                  </div>

                  <div className="flex items-center justify-between gap-1 text-[10.5px] font-mono">
                    {(field.key === 'compositeRange' || field.key === 'weightedRange'
                      ? [
                          { label: '≥70', min: 70, max: null },
                          { label: '65–80', min: 65, max: 80 },
                          { label: '≥60', min: 60, max: null },
                        ]
                      : [
                          { label: '≥80', min: 80, max: null },
                          { label: '70–90', min: 70, max: 89.9 },
                          { label: '≥60', min: 60, max: null },
                        ]
                    ).map((chip) => {
                      const chipActive = range.min === chip.min && range.max === chip.max;
                      return (
                        <button
                          key={chip.label}
                          type="button"
                          onClick={() =>
                            onChange({
                              ...state,
                              [field.key]: chipActive
                                ? { min: null, max: null }
                                : { min: chip.min, max: chip.max },
                            })
                          }
                          className={`flex-1 py-0 rounded border text-center cursor-pointer transition-colors ${
                            chipActive
                              ? 'bg-nv-accent/20 text-nv-accent border-nv-accent/50'
                              : 'bg-nv-surface text-nv-ink-muted border-nv-border/70 hover:text-nv-ink'
                          }`}
                        >
                          {chip.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </section>
  );
};
