import React from 'react';
import {
  Copy,
  Eye,
  EyeOff,
  Lock,
  Trash2,
  Unlock,
  X,
} from 'lucide-react';
import type { ChartDrawingStyle, SavedChartDrawing } from '../../types/market';
import { DRAWING_SWATCH_COLORS } from './chartPhase1Helpers';

interface DrawingStyleToolbarProps {
  drawing: SavedChartDrawing;
  onUpdateStyle: (id: string, style: ChartDrawingStyle) => void;
  onToggleLock: (id: string) => void;
  onToggleVisibility: (id: string) => void;
  onClone: (id: string) => void;
  onDelete: (id: string) => void;
  onClose: () => void;
}

const WIDTH_OPTIONS = [1, 2, 3] as const;
const LINE_STYLES: Array<{ id: 'solid' | 'dashed' | 'dotted'; label: string }> = [
  { id: 'solid', label: 'Solid' },
  { id: 'dashed', label: 'Dash' },
  { id: 'dotted', label: 'Dot' },
];

export const DrawingStyleToolbar: React.FC<DrawingStyleToolbarProps> = ({
  drawing,
  onUpdateStyle,
  onToggleLock,
  onToggleVisibility,
  onClone,
  onDelete,
  onClose,
}) => {
  const curColor = drawing.style?.color ?? '#38BDF8';
  const curWidth = drawing.style?.lineWidth ?? 1.5;
  const curLineStyle = drawing.style?.lineStyle ?? 'solid';

  return (
    <div
      role="toolbar"
      aria-label="Selected drawing style controls"
      onMouseDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      className="absolute bottom-2.5 left-1/2 -translate-x-1/2 z-30 flex flex-wrap items-center justify-center gap-1 px-2 py-1 rounded-lg bg-nv-surface/95 border border-nv-border-strong shadow-lg backdrop-blur-sm text-[11px] max-w-[calc(100%-16px)]"
    >
      {/* Color Swatches */}
      <div className="flex items-center gap-1 pr-1 border-r border-nv-border">
        {DRAWING_SWATCH_COLORS.map((sw) => {
          const active = curColor.toUpperCase() === sw.hex.toUpperCase();
          return (
            <button
              key={sw.id}
              type="button"
              aria-label={`Drawing color ${sw.label}`}
              title={`Color: ${sw.label}`}
              onClick={() => onUpdateStyle(drawing.id, { ...drawing.style, color: sw.hex })}
              style={{ backgroundColor: sw.hex }}
              className={`w-3.5 h-3.5 rounded-full cursor-pointer transition-transform ${
                active ? 'ring-2 ring-nv-ink ring-offset-1 ring-offset-nv-surface scale-110' : 'opacity-85 hover:opacity-100'
              }`}
            />
          );
        })}
      </div>

      {/* Line Width */}
      <div className="flex items-center gap-0.5 pr-1 border-r border-nv-border">
        {WIDTH_OPTIONS.map((w) => {
          const active = Math.round(curWidth) === w;
          return (
            <button
              key={w}
              type="button"
              aria-label={`Line width ${w}px`}
              title={`Stroke width ${w}px`}
              onClick={() => onUpdateStyle(drawing.id, { ...drawing.style, lineWidth: w })}
              className={`px-1.5 h-5 rounded font-mono text-[10px] cursor-pointer transition-colors ${
                active
                  ? 'bg-nv-primary text-nv-on-primary font-semibold'
                  : 'text-nv-ink-muted hover:text-nv-ink hover:bg-nv-surface-hover'
              }`}
            >
              {w}px
            </button>
          );
        })}
      </div>

      {/* Line Style */}
      <div className="flex items-center gap-0.5 pr-1 border-r border-nv-border">
        {LINE_STYLES.map((st) => {
          const active = curLineStyle === st.id;
          return (
            <button
              key={st.id}
              type="button"
              aria-label={`Line style ${st.label}`}
              title={`Line style: ${st.label}`}
              onClick={() => onUpdateStyle(drawing.id, { ...drawing.style, lineStyle: st.id })}
              className={`px-1.5 h-5 rounded text-[10px] cursor-pointer transition-colors ${
                active
                  ? 'bg-nv-primary text-nv-on-primary font-semibold'
                  : 'text-nv-ink-muted hover:text-nv-ink hover:bg-nv-surface-hover'
              }`}
            >
              {st.label}
            </button>
          );
        })}
      </div>

      {/* Visibility, Lock, Clone, Delete */}
      <div className="flex items-center gap-0.5">
        <button
          type="button"
          aria-label={drawing.visible === false ? 'Show selected drawing' : 'Hide selected drawing'}
          title={drawing.visible === false ? 'Show drawing' : 'Hide drawing'}
          onClick={() => onToggleVisibility(drawing.id)}
          className="p-1 rounded text-nv-ink-muted hover:text-nv-ink hover:bg-nv-surface-hover cursor-pointer"
        >
          {drawing.visible === false ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
        </button>

        <button
          type="button"
          aria-label={drawing.lock ? 'Unlock selected drawing' : 'Lock selected drawing'}
          title={drawing.lock ? 'Unlock drawing' : 'Lock drawing'}
          onClick={() => onToggleLock(drawing.id)}
          className={`p-1 rounded cursor-pointer hover:bg-nv-surface-hover ${
            drawing.lock ? 'text-nv-warn' : 'text-nv-ink-muted hover:text-nv-ink'
          }`}
        >
          {drawing.lock ? <Lock className="w-3.5 h-3.5" /> : <Unlock className="w-3.5 h-3.5" />}
        </button>

        <button
          type="button"
          aria-label="Duplicate selected drawing"
          title="Duplicate drawing"
          onClick={() => onClone(drawing.id)}
          className="p-1 rounded text-nv-ink-muted hover:text-nv-ink hover:bg-nv-surface-hover cursor-pointer"
        >
          <Copy className="w-3.5 h-3.5" />
        </button>

        <button
          type="button"
          aria-label="Delete selected drawing"
          title="Delete drawing (Del)"
          onClick={() => onDelete(drawing.id)}
          className="p-1 rounded text-nv-ink-muted hover:text-nv-negative hover:bg-nv-negative/10 cursor-pointer"
        >
          <Trash2 className="w-3.5 h-3.5" />
        </button>

        <button
          type="button"
          aria-label="Close drawing toolbar"
          title="Deselect"
          onClick={onClose}
          className="p-1 rounded text-nv-ink-subtle hover:text-nv-ink cursor-pointer"
        >
          <X className="w-3 h-3" />
        </button>
      </div>
    </div>
  );
};
