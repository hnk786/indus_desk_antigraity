import React, { useEffect, useRef } from 'react';
import {
  BellPlus,
  Copy,
  Eye,
  EyeOff,
  Lock,
  Minus,
  RotateCcw,
  ShieldAlert,
  Trash2,
  TrendingDown,
  TrendingUp,
  Unlock,
  BarChart3,
  Layers,
  Sparkles,
} from 'lucide-react';
import { clampContextMenuPosition } from './chartPhase1Helpers';
import type { SavedChartDrawing } from '../../types/market';

export interface ChartContextMenuState {
  clientX: number;
  clientY: number;
  price: number | null;
  timestamp: number | null;
  inferredCondition: 'CROSSING_UP' | 'CROSSING_DOWN';
}

interface ChartContextMenuProps {
  menu: ChartContextMenuState | null;
  symbol: string;
  selectedDrawing: SavedChartDrawing | null;
  showAutoSR: boolean;
  showVolumeProfile: boolean;
  hasDrawings: boolean;
  onClose: () => void;
  onAddAlertAtPrice: (price: number, condition: 'CROSSING_UP' | 'CROSSING_DOWN') => void;
  onAddHorizontalLineAtPrice: (price: number) => void;
  onCopyPrice: (price: number) => void;
  onToggleAutoSR: () => void;
  onToggleVolumeProfile: () => void;
  showOiProfile?: boolean;
  onToggleOiProfile?: () => void;
  showPatterns?: boolean;
  onTogglePatterns?: () => void;
  onResetView: () => void;
  onClearDrawings: () => void;
  onToggleSelectedLock?: (id: string) => void;
  onToggleSelectedVisibility?: (id: string) => void;
  onDeleteSelectedDrawing?: (id: string) => void;
  onQuickTradeAtPrice?: (side: 'BUY' | 'SELL', price: number) => void;
}

export const ChartContextMenu: React.FC<ChartContextMenuProps> = ({
  menu,
  symbol,
  selectedDrawing,
  showAutoSR,
  showVolumeProfile,
  hasDrawings,
  onClose,
  onAddAlertAtPrice,
  onAddHorizontalLineAtPrice,
  onCopyPrice,
  onToggleAutoSR,
  onToggleVolumeProfile,
  showOiProfile = false,
  onToggleOiProfile,
  showPatterns = false,
  onTogglePatterns,
  onResetView,
  onClearDrawings,
  onToggleSelectedLock,
  onToggleSelectedVisibility,
  onDeleteSelectedDrawing,
  onQuickTradeAtPrice,
}) => {
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!menu) return;
    const onMouseDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        onClose();
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('mousedown', onMouseDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [menu, onClose]);

  if (!menu) return null;

  const vw = typeof window !== 'undefined' ? window.innerWidth : 1440;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 900;
  const estimatedHeight = selectedDrawing ? 340 : 250;
  const pos = clampContextMenuPosition(menu.clientX, menu.clientY, 248, estimatedHeight, vw, vh);
  const priceLabel =
    menu.price !== null
      ? menu.price >= 100
        ? menu.price.toFixed(1)
        : menu.price.toFixed(2)
      : null;

  return (
    <div
      ref={menuRef}
      role="menu"
      aria-label={`Chart actions for ${symbol}`}
      style={{ left: pos.left, top: pos.top }}
      className="fixed z-[160] w-[248px] rounded-lg border border-nv-border-strong bg-nv-surface shadow-2xl py-1 text-xs text-nv-ink select-none"
    >
      <div className="px-3 py-1.5 border-b border-nv-border/70 flex items-center justify-between text-[10.5px] text-nv-ink-subtle">
        <span className="font-mono font-semibold text-nv-ink">{symbol}</span>
        {priceLabel && <span className="font-mono num text-nv-accent">₹{priceLabel}</span>}
      </div>

      {menu.price !== null && priceLabel && (
        <div className="py-1 border-b border-nv-border/60">
          {onQuickTradeAtPrice && (
            <div className="px-2 py-1 grid grid-cols-2 gap-1.5">
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  onQuickTradeAtPrice('BUY', menu.price!);
                  onClose();
                }}
                className="px-2 py-1 rounded bg-emerald-600/90 hover:bg-emerald-500 text-white font-semibold text-[11px] flex items-center justify-center gap-1 cursor-pointer"
              >
                <TrendingUp className="w-3 h-3" />
                Buy @ ₹{priceLabel}
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  onQuickTradeAtPrice('SELL', menu.price!);
                  onClose();
                }}
                className="px-2 py-1 rounded bg-rose-600/90 hover:bg-rose-500 text-white font-semibold text-[11px] flex items-center justify-center gap-1 cursor-pointer"
              >
                <TrendingDown className="w-3 h-3" />
                Sell @ ₹{priceLabel}
              </button>
            </div>
          )}

          <button
            type="button"
            role="menuitem"
            onClick={() => {
              onAddAlertAtPrice(menu.price!, menu.inferredCondition);
              onClose();
            }}
            className="w-full px-3 py-1.5 text-left hover:bg-nv-surface-hover flex items-center justify-between gap-2 cursor-pointer"
          >
            <span className="inline-flex items-center gap-2 text-nv-ink">
              <BellPlus className="w-3.5 h-3.5 text-nv-warn" />
              Add Alert {menu.inferredCondition === 'CROSSING_UP' ? '≥' : '≤'} ₹{priceLabel}
            </span>
          </button>

          <button
            type="button"
            role="menuitem"
            onClick={() => {
              onAddHorizontalLineAtPrice(menu.price!);
              onClose();
            }}
            className="w-full px-3 py-1.5 text-left hover:bg-nv-surface-hover flex items-center gap-2 text-nv-ink cursor-pointer"
          >
            <Minus className="w-3.5 h-3.5 text-nv-accent" />
            <span>Horizontal S/R at ₹{priceLabel}</span>
          </button>

          <button
            type="button"
            role="menuitem"
            onClick={() => {
              onCopyPrice(menu.price!);
              onClose();
            }}
            className="w-full px-3 py-1.5 text-left hover:bg-nv-surface-hover flex items-center gap-2 text-nv-ink-2 cursor-pointer"
          >
            <Copy className="w-3.5 h-3.5 text-nv-ink-muted" />
            <span>Copy Price (₹{priceLabel})</span>
          </button>
        </div>
      )}

      {selectedDrawing && (
        <div className="py-1 border-b border-nv-border/60">
          <div className="px-3 py-0.5 text-[10px] uppercase tracking-wider text-nv-ink-subtle font-semibold">
            Selected Drawing
          </div>
          {onToggleSelectedLock && (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                onToggleSelectedLock(selectedDrawing.id);
                onClose();
              }}
              className="w-full px-3 py-1.5 text-left hover:bg-nv-surface-hover flex items-center gap-2 text-nv-ink cursor-pointer"
            >
              {selectedDrawing.lock ? (
                <Unlock className="w-3.5 h-3.5 text-nv-warn" />
              ) : (
                <Lock className="w-3.5 h-3.5 text-nv-ink-muted" />
              )}
              <span>{selectedDrawing.lock ? 'Unlock Drawing' : 'Lock Drawing'}</span>
            </button>
          )}
          {onToggleSelectedVisibility && (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                onToggleSelectedVisibility(selectedDrawing.id);
                onClose();
              }}
              className="w-full px-3 py-1.5 text-left hover:bg-nv-surface-hover flex items-center gap-2 text-nv-ink cursor-pointer"
            >
              {selectedDrawing.visible === false ? (
                <Eye className="w-3.5 h-3.5 text-nv-accent" />
              ) : (
                <EyeOff className="w-3.5 h-3.5 text-nv-ink-muted" />
              )}
              <span>{selectedDrawing.visible === false ? 'Show Drawing' : 'Hide Drawing'}</span>
            </button>
          )}
          {onDeleteSelectedDrawing && (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                onDeleteSelectedDrawing(selectedDrawing.id);
                onClose();
              }}
              className="w-full px-3 py-1.5 text-left hover:bg-nv-negative/10 flex items-center gap-2 text-nv-negative cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Delete Selected Drawing</span>
            </button>
          )}
        </div>
      )}

      <div className="py-1">
        <button
          type="button"
          role="menuitem"
          onClick={() => {
            onToggleAutoSR();
            onClose();
          }}
          className="w-full px-3 py-1.5 text-left hover:bg-nv-surface-hover flex items-center justify-between gap-2 text-nv-ink-2 cursor-pointer"
        >
          <span className="inline-flex items-center gap-2">
            <ShieldAlert className="w-3.5 h-3.5 text-nv-ink-muted" />
            Auto Support / Resistance
          </span>
          <span className={`text-[10px] font-mono ${showAutoSR ? 'text-nv-positive' : 'text-nv-ink-subtle'}`}>
            {showAutoSR ? 'ON' : 'OFF'}
          </span>
        </button>

        <button
          type="button"
          role="menuitem"
          onClick={() => {
            onToggleVolumeProfile();
            onClose();
          }}
          className="w-full px-3 py-1.5 text-left hover:bg-nv-surface-hover flex items-center justify-between gap-2 text-nv-ink-2 cursor-pointer"
        >
          <span className="inline-flex items-center gap-2">
            <BarChart3 className="w-3.5 h-3.5 text-nv-ink-muted" />
            Volume Profile (VPVR)
          </span>
          <span className={`text-[10px] font-mono ${showVolumeProfile ? 'text-nv-positive' : 'text-nv-ink-subtle'}`}>
            {showVolumeProfile ? 'ON' : 'OFF'}
          </span>
        </button>

        {onToggleOiProfile && (
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              onToggleOiProfile();
              onClose();
            }}
            className="w-full px-3 py-1.5 text-left hover:bg-nv-surface-hover flex items-center justify-between gap-2 text-nv-ink-2 cursor-pointer"
          >
            <span className="inline-flex items-center gap-2">
              <Layers className="w-3.5 h-3.5 text-nv-accent" />
              Strike OI Profile (Call / Put)
            </span>
            <span className={`text-[10px] font-mono ${showOiProfile ? 'text-nv-positive' : 'text-nv-ink-subtle'}`}>
              {showOiProfile ? 'ON' : 'OFF'}
            </span>
          </button>
        )}

        {onTogglePatterns && (
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              onTogglePatterns();
              onClose();
            }}
            className="w-full px-3 py-1.5 text-left hover:bg-nv-surface-hover flex items-center justify-between gap-2 text-nv-ink-2 cursor-pointer"
          >
            <span className="inline-flex items-center gap-2">
              <Sparkles className="w-3.5 h-3.5 text-nv-info" />
              Chart Pattern Detector
            </span>
            <span className={`text-[10px] font-mono ${showPatterns ? 'text-nv-positive' : 'text-nv-ink-subtle'}`}>
              {showPatterns ? 'ON' : 'OFF'}
            </span>
          </button>
        )}

        <button
          type="button"
          role="menuitem"
          onClick={() => {
            onResetView();
            onClose();
          }}
          className="w-full px-3 py-1.5 text-left hover:bg-nv-surface-hover flex items-center gap-2 text-nv-ink-2 cursor-pointer"
        >
          <RotateCcw className="w-3.5 h-3.5 text-nv-ink-muted" />
          <span>Reset Chart View</span>
        </button>

        {hasDrawings && (
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              onClearDrawings();
              onClose();
            }}
            className="w-full px-3 py-1.5 text-left hover:bg-nv-negative/10 flex items-center gap-2 text-nv-negative cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>Clear All Drawings on {symbol}</span>
          </button>
        )}
      </div>
    </div>
  );
};
