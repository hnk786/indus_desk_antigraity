import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Check,
  Columns3,
  RotateCcw,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import type { ScreenerTimeframe } from '../../types/market';
import {
  COLUMN_DEF_BY_ID,
  COLUMN_SET_DEFAULTS,
  makeScreenerColKey,
  mapRulesToColumnIds,
  parseScreenerColKey,
  SCREENER_COLUMN_CATALOG,
  SIGNATURE_COLUMN_BY_SET,
  type ScreenerColKey,
  type ScreenerColumnCategory,
  type ScreenerColumnId,
} from '../../utils/screenerColumns';
import {
  SCREENER_TIMEFRAMES,
  type CrossPillarRule,
  type UnifiedColumnSetId,
} from '../../utils/unifiedScreenerEngine';

interface ScreenerColumnsPopoverProps {
  columnSet: UnifiedColumnSetId;
  activeColumns: ScreenerColKey[];
  activeRules: CrossPillarRule[];
  isCustomized: boolean;
  allowedTimeframes?: ScreenerTimeframe[];
  onChangeColumns: (next: ScreenerColKey[]) => void;
  onResetDefault: () => void;
}

const CAT_BADGE: Record<ScreenerColumnCategory, { label: string; cls: string }> = {
  CORE: { label: 'Core', cls: 'text-nv-ink-muted' },
  FUNDAMENTAL: { label: 'F', cls: 'text-nv-info' },
  TECHNICAL: { label: 'T', cls: 'text-cyan-700 dark:text-cyan-300' },
  PATTERNS: { label: 'P', cls: 'text-sky-600 dark:text-sky-300' },
  GFS: { label: 'G', cls: 'text-nv-accent' },
  INTELLIGENCE: { label: 'I', cls: 'text-nv-positive' },
};

export const ScreenerColumnsPopover: React.FC<ScreenerColumnsPopoverProps> = ({
  columnSet,
  activeColumns,
  activeRules,
  isCustomized,
  allowedTimeframes,
  onChangeColumns,
  onResetDefault,
}) => {
  const tfChoices = useMemo(
    () => (allowedTimeframes && allowedTimeframes.length > 0 ? allowedTimeframes : SCREENER_TIMEFRAMES),
    [allowedTimeframes]
  );
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [catFilter, setCatFilter] = useState<'ALL' | ScreenerColumnCategory>('ALL');
  const [pickerTf, setPickerTf] = useState<ScreenerTimeframe>(
    tfChoices.includes('1D') ? '1D' : tfChoices[0]
  );

  useEffect(() => {
    if (!tfChoices.includes(pickerTf)) {
      setPickerTf(tfChoices.includes('1D') ? '1D' : tfChoices[0]);
    }
  }, [tfChoices, pickerTf]);

  const activeSet = useMemo(() => new Set(activeColumns), [activeColumns]);

  const filteredCatalog = useMemo(() => {
    const q = query.trim().toLowerCase();
    return SCREENER_COLUMN_CATALOG.filter((col) => {
      if (catFilter !== 'ALL' && col.category !== catFilter) return false;
      if (!q) return true;
      return (
        col.label.toLowerCase().includes(q) ||
        col.shortLabel.toLowerCase().includes(q) ||
        col.id.toLowerCase().includes(q)
      );
    });
  }, [query, catFilter]);

  const toggleCol = (id: ScreenerColumnId) => {
    const def = COLUMN_DEF_BY_ID[id];
    const colKey = def?.supportsTimeframe ? makeScreenerColKey(id, pickerTf) : id;
    if (activeSet.has(colKey)) {
      if (activeColumns.length <= 1) return;
      onChangeColumns(activeColumns.filter((c) => c !== colKey));
    } else {
      onChangeColumns([...activeColumns, colKey]);
    }
  };

  const removeExactKey = (colKey: ScreenerColKey) => {
    if (activeColumns.length <= 1) return;
    onChangeColumns(activeColumns.filter((c) => c !== colKey));
  };

  const changeActiveColTimeframe = (idx: number, nextTf: ScreenerTimeframe) => {
    const { colId } = parseScreenerColKey(activeColumns[idx]);
    const nextKey = makeScreenerColKey(colId, nextTf);
    const updated = [...activeColumns];
    updated[idx] = nextKey;
    // Deduplicate if that exact column@tf already exists elsewhere
    onChangeColumns(Array.from(new Set(updated)));
  };

  const moveCol = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= activeColumns.length) return;
    const next = [...activeColumns];
    const [item] = next.splice(index, 1);
    next.splice(target, 0, item);
    onChangeColumns(next);
  };

  return (
    <div className="relative">
      <button
        type="button"
        data-testid="screener-columns-btn"
        onClick={() => setOpen((v) => !v)}
        className={`inline-flex items-center gap-1.5 h-7 px-2.5 rounded border text-[11px] font-semibold cursor-pointer whitespace-nowrap transition-colors ${
          isCustomized || open
            ? 'bg-nv-accent/15 border-nv-accent/45 text-nv-accent'
            : 'bg-nv-canvas border-nv-border text-nv-ink-2 hover:text-nv-ink'
        }`}
        title="Show, hide, reorder, or change timeframes of table columns"
      >
        <Columns3 className="w-3.5 h-3.5" />
        <span>Columns ({activeColumns.length})</span>
      </button>

      {open && (
        <div
          data-testid="screener-columns-popover"
          className="fixed inset-x-3 top-28 sm:inset-x-auto sm:absolute sm:right-0 sm:top-full sm:mt-1.5 z-50 sm:w-[430px] bg-nv-surface border border-nv-border-strong rounded-lg shadow-2xl p-3 space-y-2.5"
        >
          {/* Header */}
          <div className="flex items-center justify-between gap-2">
            <div>
              <h4 className="text-xs font-bold text-nv-ink">Customize Screener Parameters</h4>
              <p className="text-[10.5px] text-nv-ink-muted">
                Ticker &amp; CMP stay pinned. Add side-by-side multi-timeframe tech columns.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="p-1 rounded text-nv-ink-muted hover:text-nv-ink cursor-pointer"
              aria-label="Close columns picker"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* 1-Click Focus Presets */}
          <div className="flex flex-wrap items-center gap-1.5 pb-2 border-b border-nv-border/60">
            <button
              type="button"
              data-testid="cols-match-rules-btn"
              onClick={() => onChangeColumns(mapRulesToColumnIds(activeRules, columnSet))}
              className="inline-flex items-center gap-1 px-2 py-1 rounded bg-nv-info/12 border border-nv-info/35 text-nv-info text-[10.5px] font-semibold cursor-pointer hover:bg-nv-info/20"
              title="Show only columns & timeframes matching your active filter rules"
            >
              <Sparkles className="w-3 h-3" />
              <span>Match Filters</span>
            </button>
            <button
              type="button"
              data-testid="cols-minimal-btn"
              onClick={() => onChangeColumns([...SIGNATURE_COLUMN_BY_SET[columnSet]])}
              className="px-2 py-1 rounded bg-nv-canvas border border-nv-border text-nv-ink-2 hover:text-nv-ink text-[10.5px] font-medium cursor-pointer"
              title="Strip table down to minimum signature parameter(s)"
            >
              Minimal
            </button>
            <button
              type="button"
              data-testid="cols-reset-default-btn"
              onClick={onResetDefault}
              disabled={!isCustomized}
              className="inline-flex items-center gap-1 px-2 py-1 rounded bg-nv-canvas border border-nv-border text-nv-ink-muted hover:text-nv-ink text-[10.5px] cursor-pointer disabled:opacity-40 ml-auto"
            >
              <RotateCcw className="w-3 h-3" />
              <span>Default ({COLUMN_SET_DEFAULTS[columnSet].length})</span>
            </button>
          </div>

          {/* Active Selected Columns (Reorderable + Per-Column Timeframe Selector) */}
          <div className="space-y-1">
            <div className="text-[10px] font-mono uppercase tracking-wider text-nv-ink-subtle">
              Active Columns Order ({activeColumns.length})
            </div>
            <div className="max-h-32 overflow-y-auto flex flex-wrap gap-1 p-1.5 rounded bg-nv-canvas border border-nv-border/70">
              {activeColumns.map((colKey, idx) => {
                const { colId, tf } = parseScreenerColKey(colKey);
                const def = COLUMN_DEF_BY_ID[colId];
                if (!def) return null;
                return (
                  <span
                    key={colKey}
                    className="inline-flex items-center gap-0.5 pl-1 pr-1 py-0.5 rounded bg-nv-surface border border-nv-border text-[10.5px] font-mono text-nv-ink"
                  >
                    <button
                      type="button"
                      disabled={idx === 0}
                      onClick={() => moveCol(idx, -1)}
                      className="p-0.5 text-nv-ink-subtle hover:text-nv-ink disabled:opacity-25 cursor-pointer"
                      title="Move left"
                    >
                      <ArrowUp className="w-2.5 h-2.5 -rotate-90" />
                    </button>
                    <button
                      type="button"
                      disabled={idx === activeColumns.length - 1}
                      onClick={() => moveCol(idx, 1)}
                      className="p-0.5 text-nv-ink-subtle hover:text-nv-ink disabled:opacity-25 cursor-pointer"
                      title="Move right"
                    >
                      <ArrowDown className="w-2.5 h-2.5 -rotate-90" />
                    </button>
                    <span className="px-0.5">{def.shortLabel}</span>
                    {def.supportsTimeframe && (
                      <select
                        aria-label={`Timeframe for ${def.shortLabel}`}
                        value={tf}
                        onChange={(e) =>
                          changeActiveColTimeframe(idx, e.target.value as ScreenerTimeframe)
                        }
                        className="bg-nv-canvas border border-nv-border rounded px-0.5 text-[9.5px] text-nv-info font-semibold cursor-pointer focus:outline-none"
                      >
                        {(tfChoices.includes(tf) ? tfChoices : [...tfChoices, tf]).map((t) => (
                          <option key={t} value={t}>
                            {t}
                          </option>
                        ))}
                      </select>
                    )}
                    {activeColumns.length > 1 && (
                      <button
                        type="button"
                        onClick={() => removeExactKey(colKey)}
                        className="p-0.5 text-nv-ink-muted hover:text-nv-negative cursor-pointer"
                        title={`Remove ${def.shortLabel}`}
                      >
                        <X className="w-2.5 h-2.5" />
                      </button>
                    )}
                  </span>
                );
              })}
            </div>
          </div>

          {/* Search, Category Tabs & Timeframe for Adding Tech Columns */}
          <div className="space-y-1.5">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-nv-ink-subtle absolute left-2 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search RSI, Stoch %K, CCI, MFI, VWAP, Fwd P/E..."
                className="w-full h-7 pl-7 pr-2 bg-nv-canvas border border-nv-border rounded text-[11px] text-nv-ink placeholder:text-nv-ink-subtle"
              />
            </div>

            <div className="flex items-center gap-1 overflow-x-auto no-scrollbar">
              {(
                [
                  { id: 'ALL', label: 'All' },
                  { id: 'FUNDAMENTAL', label: '[F] Fund' },
                  { id: 'TECHNICAL', label: '[T] Tech' },
                  { id: 'PATTERNS', label: 'Patterns' },
                  { id: 'GFS', label: 'GFS' },
                  { id: 'INTELLIGENCE', label: '[I] Intel' },
                  { id: 'CORE', label: 'Core' },
                ] as const
              ).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setCatFilter(t.id)}
                  className={`px-2 py-0.5 rounded text-[10.5px] font-semibold cursor-pointer whitespace-nowrap ${
                    catFilter === t.id
                      ? 'bg-nv-primary text-nv-on-primary'
                      : 'bg-nv-canvas text-nv-ink-muted hover:text-nv-ink'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>

            {/* Timeframe Picker for Technical/Pattern Columns */}
            <div className="flex items-center justify-between gap-1.5 px-2 py-1 rounded bg-nv-canvas border border-nv-border/70">
              <span className="text-[10px] font-mono text-nv-ink-muted whitespace-nowrap">
                Tech Col TF:
              </span>
              <div className="flex items-center gap-0.5">
                {tfChoices.map((tf) => (
                  <button
                    key={tf}
                    type="button"
                    data-testid={`col-picker-tf-${tf}`}
                    onClick={() => setPickerTf(tf)}
                    className={`px-1.5 py-0.5 rounded text-[10px] font-mono cursor-pointer ${
                      pickerTf === tf
                        ? 'bg-nv-info text-white font-semibold'
                        : 'text-nv-ink-muted hover:text-nv-ink'
                    }`}
                  >
                    {tf}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Parameter Checklist */}
          <div className="max-h-52 overflow-y-auto divide-y divide-nv-border/50 border border-nv-border/70 rounded bg-nv-canvas">
            {filteredCatalog.map((col) => {
              const colKey = col.supportsTimeframe
                ? makeScreenerColKey(col.id, pickerTf)
                : col.id;
              const checked = activeSet.has(colKey);
              const badge = CAT_BADGE[col.category];
              return (
                <button
                  key={col.id}
                  type="button"
                  data-testid={`col-toggle-${col.id}`}
                  onClick={() => toggleCol(col.id)}
                  className="w-full px-2.5 py-1.5 flex items-center justify-between gap-2 text-left hover:bg-nv-surface-hover cursor-pointer"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className={`w-3.5 h-3.5 rounded border flex items-center justify-center shrink-0 ${
                        checked
                          ? 'bg-nv-primary border-nv-primary text-nv-on-primary'
                          : 'border-nv-border-strong bg-nv-surface'
                      }`}
                    >
                      {checked && <Check className="w-2.5 h-2.5" />}
                    </span>
                    <span className="text-[11px] font-medium text-nv-ink truncate">
                      {col.label}
                      {col.supportsTimeframe && pickerTf !== '1D' && (
                        <span className="ml-1 text-[10px] font-mono text-nv-info">
                          [{pickerTf}]
                        </span>
                      )}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0 font-mono text-[10px]">
                    <span className="text-nv-ink-subtle">{col.shortLabel}</span>
                    <span className={`font-bold ${badge.cls}`}>[{badge.label}]</span>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
