import React, { useMemo, useState } from 'react';
import { ArrowRight, BookmarkCheck, Layers, Trash2, X } from 'lucide-react';
import type { SavedCustomScreen, ScreenerHorizon } from '../../types/market';
import {
  HORIZON_META,
  HORIZON_TIMEFRAMES,
  UNIFIED_SCREEN_PRESETS,
  type UnifiedScreenPreset,
} from '../../utils/unifiedScreenerEngine';

interface TopDownPlaybookDrawerProps {
  open: boolean;
  activeHorizon: ScreenerHorizon;
  activePresetId: string;
  savedScreens: SavedCustomScreen[];
  onClose: () => void;
  onSelectPreset: (preset: UnifiedScreenPreset) => void;
  onSelectSaved: (screen: SavedCustomScreen) => void;
  onDeleteSaved?: (screenId: string) => Promise<void> | void;
}

type DrawerTab = 'ALL' | ScreenerHorizon | 'SAVED';

export const TopDownPlaybookDrawer: React.FC<TopDownPlaybookDrawerProps> = ({
  open,
  activeHorizon,
  activePresetId,
  savedScreens,
  onClose,
  onSelectPreset,
  onSelectSaved,
  onDeleteSaved,
}) => {
  const [tab, setTab] = useState<DrawerTab>(activeHorizon);

  const presets = useMemo(() => {
    if (tab === 'SAVED') return [];
    if (tab === 'ALL') return UNIFIED_SCREEN_PRESETS;
    return UNIFIED_SCREEN_PRESETS.filter((p) => p.horizon === tab || p.id === 'ALL_STOCKS');
  }, [tab]);

  if (!open) return null;

  const activeMeta =
    tab === 'INTRADAY' || tab === 'SWING' || tab === 'INVESTING'
      ? HORIZON_META[tab]
      : HORIZON_META[activeHorizon];

  return (
    <div
      className="fixed inset-0 z-50 bg-black/55 backdrop-blur-[1px] flex items-center justify-center p-3 sm:p-5"
      onClick={onClose}
      data-testid="playbook-library-modal"
    >
      <div
        className="w-full max-w-4xl max-h-[86vh] bg-nv-surface border border-nv-border-strong rounded-lg shadow-2xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-4 py-3 bg-nv-chrome border-b border-nv-border flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <Layers className="w-4 h-4 text-nv-accent shrink-0" />
            <div className="min-w-0">
              <h3 className="text-sm font-bold text-nv-ink truncate">
                Top-Down Screener Playbooks
              </h3>
              <p className="text-[11px] text-nv-ink-muted truncate">
                Multi-timeframe workflows aligning higher-timeframe bias with lower-timeframe entry triggers.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Playbook Library"
            className="p-1 rounded text-nv-ink-muted hover:text-nv-ink hover:bg-nv-canvas cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Horizon Tabs + Top-Down Hierarchy Strip */}
        <div className="px-4 py-2.5 bg-nv-canvas border-b border-nv-border flex flex-wrap items-center justify-between gap-2">
          <div className="inline-flex items-center gap-1 flex-wrap">
            {(
              [
                { id: 'INTRADAY', label: 'Intraday (5m · 15m · 1h)' },
                { id: 'SWING', label: 'Swing (1h · 4h · 1D · 1W)' },
                { id: 'INVESTING', label: 'Investing (1D · 1W · 1M)' },
                { id: 'ALL', label: `All (${UNIFIED_SCREEN_PRESETS.length})` },
                ...(savedScreens.length > 0
                  ? [{ id: 'SAVED' as const, label: `Saved (${savedScreens.length})` }]
                  : []),
              ] as Array<{ id: DrawerTab; label: string }>
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={`px-2.5 py-1 rounded text-[11px] font-semibold cursor-pointer whitespace-nowrap transition-colors ${
                  tab === t.id
                    ? 'bg-nv-primary text-nv-on-primary'
                    : 'bg-nv-surface border border-nv-border text-nv-ink-muted hover:text-nv-ink'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          <div className="hidden md:flex items-center gap-1.5 text-[11px] font-mono text-nv-ink-muted">
            {activeMeta.topDownFlow.map((step, idx) => (
              <React.Fragment key={step}>
                {idx > 0 && <ArrowRight className="w-3 h-3 text-nv-ink-subtle" />}
                <span className="text-nv-ink font-medium">{step}</span>
              </React.Fragment>
            ))}
          </div>
        </div>

        {/* Body Grid */}
        <div className="flex-1 overflow-y-auto p-4">
          {tab === 'SAVED' ? (
            savedScreens.length === 0 ? (
              <div className="py-12 text-center text-xs text-nv-ink-muted">
                No saved custom screens yet. Build filter rules and save them from Desk Tools.
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {savedScreens.map((scr) => (
                  <div
                    key={scr.id}
                    className="bg-nv-canvas border border-nv-border hover:border-nv-accent/60 rounded-lg p-3 flex items-start justify-between gap-2 transition-colors"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        onSelectSaved(scr);
                        onClose();
                      }}
                      className="text-left flex-1 min-w-0 cursor-pointer"
                    >
                      <div className="flex items-center gap-1.5 text-xs font-semibold text-nv-ink">
                        <BookmarkCheck className="w-3.5 h-3.5 text-nv-positive shrink-0" />
                        <span className="truncate">{scr.name}</span>
                      </div>
                      <div className="mt-1 text-[11px] font-mono text-nv-ink-muted">
                        Universe: {scr.universeFilter ?? 'ALL'} · Created{' '}
                        {new Date(scr.createdAtIso).toLocaleDateString('en-IN')}
                      </div>
                    </button>
                    {onDeleteSaved && (
                      <button
                        type="button"
                        onClick={() => void onDeleteSaved(scr.id)}
                        className="p-1 text-nv-ink-subtle hover:text-nv-negative cursor-pointer"
                        title="Delete saved screen"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
              {presets.map((preset) => {
                const isActive = preset.id === activePresetId;
                const tfs = Array.from(
                  new Set(
                    preset.rules
                      .map((r) => r.timeframe)
                      .filter((tf): tf is NonNullable<typeof tf> => Boolean(tf))
                  )
                );
                const horizonTfs = HORIZON_TIMEFRAMES[preset.horizon];
                return (
                  <button
                    key={preset.id}
                    type="button"
                    data-testid={`playbook-card-${preset.id}`}
                    onClick={() => {
                      onSelectPreset(preset);
                      onClose();
                    }}
                    className={`text-left rounded-lg p-3 border transition-colors cursor-pointer flex flex-col justify-between gap-2 ${
                      isActive
                        ? 'bg-nv-accent/10 border-nv-accent'
                        : 'bg-nv-canvas border-nv-border hover:border-nv-border-strong hover:bg-nv-surface-hover/50'
                    }`}
                  >
                    <div className="space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold text-nv-ink">{preset.name}</span>
                        <span className="text-[10px] font-mono font-semibold uppercase tracking-wider text-nv-accent shrink-0">
                          {preset.badge}
                        </span>
                      </div>
                      <p className="text-[11px] text-nv-ink-muted leading-relaxed">
                        {preset.description}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-nv-border/50 text-[10.5px] font-mono">
                      <div className="flex flex-wrap items-center gap-1.5 text-nv-info">
                        <span>{(tfs.length > 0 ? tfs : horizonTfs).join(' · ')}</span>
                      </div>
                      <span className="num text-nv-ink-subtle">
                        {preset.rules.length === 0
                          ? 'Full Universe'
                          : `${preset.rules.length} rule${preset.rules.length > 1 ? 's' : ''}`}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
