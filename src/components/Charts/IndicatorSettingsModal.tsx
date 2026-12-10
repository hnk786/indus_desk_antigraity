import React, { useState } from 'react';
import { RotateCcw, SlidersHorizontal, X } from 'lucide-react';
import type { IndicatorInstanceConfig } from '../../types/market';
import {
  createIndicatorInstance,
  INDICATOR_BY_NAME,
  type IndicatorCatalogItem,
} from './indicatorRegistry';

interface IndicatorSettingsModalProps {
  open: boolean;
  instance: IndicatorInstanceConfig | null;
  catalogLookup?: Map<string, IndicatorCatalogItem>;
  paneLabel?: string;
  showApplyToAll?: boolean;
  onClose: () => void;
  onChange: (updated: IndicatorInstanceConfig) => void;
  onApplyToAllPanes?: (updated: IndicatorInstanceConfig) => void;
}

const QUICK_PALETTE = [
  '#38BDF8',
  '#10B981',
  '#EF4444',
  '#F59E0B',
  '#A78BFA',
  '#F472B6',
  '#22D3EE',
  '#FB923C',
  '#94A3B8',
];

export const IndicatorSettingsModal: React.FC<IndicatorSettingsModalProps> = ({
  open,
  instance,
  catalogLookup,
  paneLabel,
  showApplyToAll = false,
  onClose,
  onChange,
  onApplyToAllPanes,
}) => {
  const [tab, setTab] = useState<'INPUTS' | 'LEVELS' | 'STYLE'>('INPUTS');

  if (!open || !instance) return null;
  const meta: IndicatorCatalogItem | undefined =
    catalogLookup?.get(instance.name) ??
    INDICATOR_BY_NAME.get(instance.name) ??
    (instance.pineSource
      ? {
          name: instance.name,
          label: instance.pineTitle || 'Pine Script',
          shortLabel: 'PINE',
          category: instance.category,
          description: 'Custom Pine Script indicator',
          defaultParams: {},
          paramSchema: Object.entries(instance.params).map(([key, val]) => ({
            key,
            label: key,
            type:
              typeof val === 'boolean'
                ? 'boolean'
                : typeof val === 'number'
                ? 'number'
                : 'text',
          })),
          defaultColors: ['#38BDF8'],
        }
      : undefined);
  if (!meta) return null;

  const hasLevels = Boolean(meta.levelsSchema);
  const effectiveTab = tab === 'LEVELS' && !hasLevels ? 'INPUTS' : tab;

  const updateParam = (key: string, value: number | string | boolean) => {
    onChange({
      ...instance,
      params: {
        ...instance.params,
        [key]: value,
      },
    });
  };

  const updateLevel = (patch: Partial<NonNullable<IndicatorInstanceConfig['levels']>>) => {
    onChange({
      ...instance,
      levels: {
        ...(meta.levelsSchema?.defaults ?? {}),
        ...(instance.levels ?? {}),
        ...patch,
      },
    });
  };

  const updateColor = (idx: number, hex: string) => {
    const next = [...(instance.colors ?? meta.defaultColors)];
    next[idx] = hex;
    onChange({
      ...instance,
      colors: next,
    });
  };

  const handleReset = () => {
    const fresh = createIndicatorInstance(instance.name, { id: instance.id, visible: instance.visible });
    onChange(fresh);
  };

  const levelQuickPresets =
    instance.name === 'RSI'
      ? [
          { label: '70 / 30 Classic', ob: 70, mid: 50, os: 30 },
          { label: '80 / 20 Extreme', ob: 80, mid: 50, os: 20 },
          { label: '60 / 40 Bull Regime', ob: 60, mid: 50, os: 40 },
        ]
      : instance.name === 'CCI'
      ? [
          { label: '+100 / -100 Standard', ob: 100, mid: 0, os: -100 },
          { label: '+200 / -200 Extreme', ob: 200, mid: 0, os: -200 },
        ]
      : instance.name === 'DMI'
      ? [
          { label: '25 / 15 Classic Trend', ob: 25, mid: 20, os: 15 },
          { label: '30 / 20 Strong Trend', ob: 30, mid: 20, os: 20 },
        ]
      : instance.name === 'STOCH_RSI' || instance.name === 'MFI' || instance.name === 'KDJ'
      ? [
          { label: '80 / 20 Classic', ob: 80, mid: 50, os: 20 },
          { label: '90 / 10 Extreme', ob: 90, mid: 50, os: 10 },
        ]
      : null;

  return (
    <div
      className="fixed inset-0 z-[130] bg-black/65 flex items-start justify-center pt-14 px-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={`${meta.label} Settings`}
    >
      <div
        className="w-full max-w-md bg-nv-surface border border-nv-border-strong rounded-xl shadow-2xl overflow-hidden flex flex-col max-h-[82vh]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-4 py-3 border-b border-nv-border flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <SlidersHorizontal className="w-4 h-4 text-nv-accent shrink-0" />
              <h3 className="text-sm font-bold text-nv-ink truncate">{meta.label}</h3>
            </div>
            <p className="text-[11px] text-nv-ink-muted mt-0.5 truncate">
              {paneLabel ? `${paneLabel} · ` : ''}
              {meta.description}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-nv-ink-muted hover:text-nv-ink cursor-pointer shrink-0"
            aria-label="Close settings"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Segmented Tabs */}
        <div className="px-4 pt-2.5 pb-2 border-b border-nv-border bg-nv-canvas flex items-center gap-1">
          <button
            type="button"
            onClick={() => setTab('INPUTS')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer transition-colors ${
              effectiveTab === 'INPUTS'
                ? 'bg-nv-primary text-nv-on-primary'
                : 'text-nv-ink-muted hover:text-nv-ink hover:bg-nv-surface-hover'
            }`}
          >
            Parameters
          </button>
          {hasLevels && (
            <button
              type="button"
              onClick={() => setTab('LEVELS')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer transition-colors ${
                effectiveTab === 'LEVELS'
                  ? 'bg-nv-primary text-nv-on-primary'
                  : 'text-nv-ink-muted hover:text-nv-ink hover:bg-nv-surface-hover'
              }`}
            >
              OB / OS Levels
            </button>
          )}
          <button
            type="button"
            onClick={() => setTab('STYLE')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer transition-colors ${
              effectiveTab === 'STYLE'
                ? 'bg-nv-primary text-nv-on-primary'
                : 'text-nv-ink-muted hover:text-nv-ink hover:bg-nv-surface-hover'
            }`}
          >
            Style &amp; Colors
          </button>
        </div>

        {/* Body */}
        <div className="p-4 overflow-y-auto space-y-3.5 text-xs">
          {effectiveTab === 'INPUTS' && (
            <div className="space-y-3">
              {meta.paramSchema.length === 0 ? (
                <div className="text-[11px] text-nv-ink-muted py-2">
                  No calculation inputs for this study. Customize colors in the Style tab.
                </div>
              ) : (
                meta.paramSchema.map((field) => {
                  const rawVal = instance.params[field.key];
                  if (field.type === 'boolean') {
                    const checked = Boolean(rawVal);
                    return (
                      <label
                        key={field.key}
                        className="flex items-center justify-between py-1.5 px-2.5 rounded-lg bg-nv-canvas border border-nv-border cursor-pointer hover:border-nv-border-strong"
                      >
                        <span className="font-medium text-nv-ink">{field.label}</span>
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) => updateParam(field.key, e.target.checked)}
                          className="accent-nv-accent w-4 h-4 cursor-pointer"
                        />
                      </label>
                    );
                  }
                  if (field.type === 'color') {
                    const colorVal = String(rawVal ?? '#38BDF8');
                    return (
                      <div key={field.key} className="flex items-center justify-between gap-3">
                        <label className="font-medium text-nv-ink-2">{field.label}</label>
                        <div className="flex items-center gap-2">
                          <input
                            type="color"
                            value={/^#[0-9a-fA-F]{6}$/.test(colorVal) ? colorVal : '#38BDF8'}
                            onChange={(e) => updateParam(field.key, e.target.value)}
                            className="w-7 h-7 rounded border border-nv-border bg-transparent cursor-pointer"
                          />
                          <input
                            type="text"
                            value={colorVal}
                            onChange={(e) => updateParam(field.key, e.target.value)}
                            className="h-8 px-2 rounded-md bg-nv-canvas border border-nv-border text-nv-ink font-mono text-xs w-24"
                          />
                        </div>
                      </div>
                    );
                  }
                  if (field.type === 'text') {
                    return (
                      <div key={field.key} className="flex items-center justify-between gap-3">
                        <label className="font-medium text-nv-ink-2">{field.label}</label>
                        <input
                          type="text"
                          value={String(rawVal ?? '')}
                          onChange={(e) => updateParam(field.key, e.target.value)}
                          className="h-8 px-2.5 rounded-md bg-nv-canvas border border-nv-border text-nv-ink font-mono text-xs w-44"
                        />
                      </div>
                    );
                  }
                  if (field.type === 'select') {
                    return (
                      <div key={field.key} className="flex items-center justify-between gap-3">
                        <label className="font-medium text-nv-ink-2">{field.label}</label>
                        <select
                          value={String(rawVal ?? field.options?.[0]?.value ?? '')}
                          onChange={(e) => updateParam(field.key, e.target.value)}
                          className="h-8 px-2.5 rounded-md bg-nv-canvas border border-nv-border text-nv-ink font-mono text-xs w-48 cursor-pointer"
                        >
                          {(field.options ?? []).map((opt) => (
                            <option key={opt.value} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                      </div>
                    );
                  }
                  return (
                    <div key={field.key} className="flex items-center justify-between gap-3">
                      <label className="font-medium text-nv-ink-2">{field.label}</label>
                      <input
                        type="number"
                        min={field.min}
                        max={field.max}
                        step={field.step ?? 1}
                        value={Number(rawVal ?? 0)}
                        onChange={(e) => {
                          const num = Number(e.target.value);
                          if (!Number.isFinite(num)) return;
                          const clamped = Math.max(
                            field.min ?? -1e9,
                            Math.min(field.max ?? 1e9, num)
                          );
                          updateParam(field.key, clamped);
                        }}
                        className="h-8 px-2.5 rounded-md bg-nv-canvas border border-nv-border text-nv-ink font-mono tabular-nums text-xs w-28 text-right"
                      />
                    </div>
                  );
                })
              )}
            </div>
          )}

          {effectiveTab === 'LEVELS' && meta.levelsSchema && (
            <div className="space-y-3.5">
              {levelQuickPresets && (
                <div className="space-y-1.5">
                  <div className="text-[11px] font-semibold text-nv-ink-subtle">
                    Quick Band Presets
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {levelQuickPresets.map((qp) => {
                      const active =
                        instance.levels?.overbought === qp.ob &&
                        instance.levels?.oversold === qp.os;
                      return (
                        <button
                          key={qp.label}
                          type="button"
                          onClick={() =>
                            updateLevel({
                              showLevels: true,
                              overbought: qp.ob,
                              midline: qp.mid,
                              oversold: qp.os,
                            })
                          }
                          className={`px-2.5 py-1 rounded-md text-[11px] font-mono border cursor-pointer transition-colors ${
                            active
                              ? 'bg-nv-primary text-nv-on-primary border-nv-primary font-semibold'
                              : 'bg-nv-canvas text-nv-ink-2 border-nv-border hover:bg-nv-surface-hover'
                          }`}
                        >
                          {qp.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              <label className="flex items-center justify-between py-1.5 px-2.5 rounded-lg bg-nv-canvas border border-nv-border cursor-pointer">
                <span className="font-medium text-nv-ink">Show Reference Lines</span>
                <input
                  type="checkbox"
                  checked={instance.levels?.showLevels !== false}
                  onChange={(e) => updateLevel({ showLevels: e.target.checked })}
                  className="accent-nv-accent w-4 h-4 cursor-pointer"
                />
              </label>

              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-3">
                  <label className="font-medium text-nv-negative">
                    {meta.levelsSchema.overboughtLabel ?? 'Overbought'}
                  </label>
                  <input
                    type="number"
                    min={meta.levelsSchema.min}
                    max={meta.levelsSchema.max}
                    step={meta.levelsSchema.step}
                    value={instance.levels?.overbought ?? meta.levelsSchema.defaults.overbought ?? 70}
                    onChange={(e) => {
                      const n = Number(e.target.value);
                      if (Number.isFinite(n)) updateLevel({ overbought: n });
                    }}
                    className="h-8 px-2.5 rounded-md bg-nv-canvas border border-nv-border text-nv-ink font-mono tabular-nums text-xs w-28 text-right"
                  />
                </div>

                <div className="flex items-center justify-between gap-3">
                  <label className="font-medium text-nv-ink-2">
                    {meta.levelsSchema.midlineLabel ?? 'Midline'}
                  </label>
                  <input
                    type="number"
                    min={meta.levelsSchema.min}
                    max={meta.levelsSchema.max}
                    step={meta.levelsSchema.step}
                    value={instance.levels?.midline ?? meta.levelsSchema.defaults.midline ?? 50}
                    onChange={(e) => {
                      const n = Number(e.target.value);
                      if (Number.isFinite(n)) updateLevel({ midline: n });
                    }}
                    className="h-8 px-2.5 rounded-md bg-nv-canvas border border-nv-border text-nv-ink font-mono tabular-nums text-xs w-28 text-right"
                  />
                </div>

                <div className="flex items-center justify-between gap-3">
                  <label className="font-medium text-nv-positive">
                    {meta.levelsSchema.oversoldLabel ?? 'Oversold'}
                  </label>
                  <input
                    type="number"
                    min={meta.levelsSchema.min}
                    max={meta.levelsSchema.max}
                    step={meta.levelsSchema.step}
                    value={instance.levels?.oversold ?? meta.levelsSchema.defaults.oversold ?? 30}
                    onChange={(e) => {
                      const n = Number(e.target.value);
                      if (Number.isFinite(n)) updateLevel({ oversold: n });
                    }}
                    className="h-8 px-2.5 rounded-md bg-nv-canvas border border-nv-border text-nv-ink font-mono tabular-nums text-xs w-28 text-right"
                  />
                </div>
              </div>

              <label className="flex items-center justify-between py-1.5 px-2.5 rounded-lg bg-nv-canvas border border-nv-border cursor-pointer">
                <span className="font-medium text-nv-ink">Shade OB / OS Extreme Zones</span>
                <input
                  type="checkbox"
                  checked={instance.levels?.shadeZones !== false}
                  onChange={(e) => updateLevel({ shadeZones: e.target.checked })}
                  className="accent-nv-accent w-4 h-4 cursor-pointer"
                />
              </label>

              <label className="flex items-center justify-between py-1.5 px-2.5 rounded-lg bg-nv-canvas border border-nv-border cursor-pointer">
                <span className="font-medium text-nv-ink">Highlight Extreme Breach Points</span>
                <input
                  type="checkbox"
                  checked={Boolean(instance.levels?.highlightBreach)}
                  onChange={(e) => updateLevel({ highlightBreach: e.target.checked })}
                  className="accent-nv-accent w-4 h-4 cursor-pointer"
                />
              </label>
            </div>
          )}

          {effectiveTab === 'STYLE' && (
            <div className="space-y-3.5">
              <div className="flex items-center justify-between gap-3">
                <label className="font-medium text-nv-ink-2">Line Thickness (px)</label>
                <div className="flex items-center gap-2">
                  <input
                    type="range"
                    min={1}
                    max={3.5}
                    step={0.25}
                    value={instance.lineWidth ?? meta.defaultLineWidth ?? 1.5}
                    onChange={(e) =>
                      onChange({ ...instance, lineWidth: Number(e.target.value) })
                    }
                    className="w-28 accent-nv-accent cursor-pointer"
                  />
                  <span className="font-mono tabular-nums text-nv-ink w-9 text-right">
                    {(instance.lineWidth ?? meta.defaultLineWidth ?? 1.5).toFixed(2)}
                  </span>
                </div>
              </div>

              <div className="space-y-2.5 pt-1">
                {(meta.colorLabels ?? meta.defaultColors.map((_, i) => `Series ${i + 1}`)).map(
                  (lbl, idx) => {
                    const current =
                      instance.colors?.[idx] ?? meta.defaultColors[idx] ?? '#38BDF8';
                    return (
                      <div key={lbl} className="space-y-1.5 p-2.5 rounded-lg bg-nv-canvas border border-nv-border">
                        <div className="flex items-center justify-between">
                          <span className="font-medium text-nv-ink">{lbl}</span>
                          <input
                            type="color"
                            value={current.startsWith('#') ? current.slice(0, 7) : '#38BDF8'}
                            onChange={(e) => updateColor(idx, e.target.value)}
                            className="w-7 h-6 rounded border border-nv-border bg-transparent cursor-pointer"
                          />
                        </div>
                        <div className="flex items-center gap-1.5 flex-wrap">
                          {QUICK_PALETTE.map((swatch) => (
                            <button
                              key={swatch}
                              type="button"
                              onClick={() => updateColor(idx, swatch)}
                              aria-label={`Set ${lbl} color to ${swatch}`}
                              className={`w-5 h-5 rounded border cursor-pointer transition-transform ${
                                current.toUpperCase() === swatch
                                  ? 'border-white scale-110'
                                  : 'border-nv-border hover:scale-105'
                              }`}
                              style={{ backgroundColor: swatch }}
                            />
                          ))}
                        </div>
                      </div>
                    );
                  }
                )}
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-4 py-2.5 border-t border-nv-border bg-nv-chrome flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={handleReset}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md bg-nv-surface hover:bg-nv-surface-hover border border-nv-border text-nv-ink-2 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Defaults
          </button>

          <div className="flex items-center gap-2">
            {showApplyToAll && onApplyToAllPanes && (
              <button
                type="button"
                onClick={() => {
                  onApplyToAllPanes(instance);
                  onClose();
                }}
                className="px-3 py-1.5 text-xs font-medium rounded-md bg-nv-surface hover:bg-nv-surface-hover border border-nv-border text-nv-accent cursor-pointer"
              >
                Apply to All Panes
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-1.5 text-xs font-semibold rounded-md bg-nv-primary text-nv-on-primary cursor-pointer"
            >
              Done
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
