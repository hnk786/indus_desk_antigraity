export interface ChartOverlayStyleSpec {
  line?: {
    style?: 'solid' | 'dashed';
    color?: string;
    size?: number;
    dashedValue?: number[];
  };
  rect?: {
    style?: 'stroke_fill' | 'fill' | 'stroke';
    color?: string;
    borderColor?: string;
    borderSize?: number;
    borderStyle?: 'solid' | 'dashed';
    borderDashedValue?: number[];
  };
  polygon?: {
    style?: 'stroke_fill' | 'fill' | 'stroke';
    color?: string;
    borderColor?: string;
    borderSize?: number;
    borderStyle?: 'solid' | 'dashed';
    borderDashedValue?: number[];
  };
  text?: {
    color?: string;
    backgroundColor?: string;
    borderColor?: string;
    borderSize?: number;
  };
}

import type {
  ChartDrawingStyle,
  ChartPriceAlert,
  SavedChartDrawing,
} from '../../types/market';

export const DRAWING_SWATCH_COLORS = [
  { id: 'sky', label: 'Sky Blue', hex: '#38BDF8' },
  { id: 'emerald', label: 'Emerald', hex: '#10B981' },
  { id: 'rose', label: 'Rose Red', hex: '#EF4444' },
  { id: 'amber', label: 'Amber Gold', hex: '#F59E0B' },
  { id: 'violet', label: 'Violet', hex: '#A78BFA' },
  { id: 'slate', label: 'Neutral Slate', hex: '#94A3B8' },
] as const;

export function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.trim().replace('#', '');
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean;
  if (!/^[0-9a-fA-F]{6}$/.test(full)) {
    return `rgba(56, 189, 248, ${alpha})`;
  }
  const r = parseInt(full.slice(0, 2), 16);
  const g = parseInt(full.slice(2, 4), 16);
  const b = parseInt(full.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${Math.max(0, Math.min(1, alpha))})`;
}

export function buildDrawingOverlayStyles(
  style: ChartDrawingStyle | undefined,
  isDark: boolean
): ChartOverlayStyleSpec | undefined {
  if (!style) return undefined;
  const color = style.color ?? '#38BDF8';
  const lineWidth =
    typeof style.lineWidth === 'number' && style.lineWidth > 0 ? style.lineWidth : 1.5;
  const lineStyle = style.lineStyle ?? 'solid';
  const dashedValue =
    lineStyle === 'dotted' ? [2, 3] : lineStyle === 'dashed' ? [6, 4] : [1, 0];
  const klineLineStyle = lineStyle === 'solid' ? 'solid' : 'dashed';
  const fillAlpha =
    typeof style.fillOpacity === 'number'
      ? Math.max(0.05, Math.min(0.6, style.fillOpacity))
      : 0.14;

  return {
    line: {
      style: klineLineStyle,
      color,
      size: lineWidth,
      dashedValue,
    },
    rect: {
      style: 'stroke_fill',
      color: hexToRgba(color, fillAlpha),
      borderColor: color,
      borderSize: lineWidth,
      borderStyle: klineLineStyle,
      borderDashedValue: dashedValue,
    },
    polygon: {
      style: 'stroke_fill',
      color: hexToRgba(color, fillAlpha),
      borderColor: color,
      borderSize: lineWidth,
      borderStyle: klineLineStyle,
      borderDashedValue: dashedValue,
    },
    text: {
      color: isDark ? '#F8FAFC' : '#0F172A',
      backgroundColor: hexToRgba(color, isDark ? 0.24 : 0.16),
      borderColor: color,
      borderSize: 1,
    },
  };
}

export function serializeDrawingsSignature(drawings: SavedChartDrawing[]): string {
  return JSON.stringify(
    drawings.map((d) => ({
      id: d.id,
      name: d.name,
      paneId: d.paneId,
      points: d.points.map((p) => ({
        t: typeof p.timestamp === 'number' ? p.timestamp : null,
        v: typeof p.value === 'number' ? Number(p.value.toFixed(4)) : null,
      })),
      extendData: d.extendData ?? null,
      lock: Boolean(d.lock),
      visible: d.visible !== false,
      style: d.style ?? null,
    }))
  );
}

export interface SymbolDrawingHistory {
  past: SavedChartDrawing[][];
  future: SavedChartDrawing[][];
}

const MAX_HISTORY_STEPS = 30;

export function cloneDrawings(drawings: SavedChartDrawing[]): SavedChartDrawing[] {
  return drawings.map((d) => ({
    ...d,
    points: d.points.map((p) => ({ ...p })),
    style: d.style ? { ...d.style } : undefined,
  }));
}

export function pushSymbolDrawingSnapshot(
  history: SymbolDrawingHistory | undefined,
  previousSnapshot: SavedChartDrawing[],
  nextSnapshot: SavedChartDrawing[]
): SymbolDrawingHistory {
  const prevSig = serializeDrawingsSignature(previousSnapshot);
  const nextSig = serializeDrawingsSignature(nextSnapshot);
  const current = history ?? { past: [], future: [] };
  if (prevSig === nextSig) return current;
  return {
    past: [...current.past, cloneDrawings(previousSnapshot)].slice(-MAX_HISTORY_STEPS),
    future: [],
  };
}

export function undoSymbolDrawingHistory(
  history: SymbolDrawingHistory | undefined,
  currentDrawings: SavedChartDrawing[]
): {
  nextHistory: SymbolDrawingHistory;
  restoredDrawings: SavedChartDrawing[] | null;
} {
  if (!history || history.past.length === 0) {
    return {
      nextHistory: history ?? { past: [], future: [] },
      restoredDrawings: null,
    };
  }
  const restored = cloneDrawings(history.past[history.past.length - 1]);
  return {
    nextHistory: {
      past: history.past.slice(0, -1),
      future: [cloneDrawings(currentDrawings), ...history.future].slice(0, MAX_HISTORY_STEPS),
    },
    restoredDrawings: restored,
  };
}

export function redoSymbolDrawingHistory(
  history: SymbolDrawingHistory | undefined,
  currentDrawings: SavedChartDrawing[]
): {
  nextHistory: SymbolDrawingHistory;
  restoredDrawings: SavedChartDrawing[] | null;
} {
  if (!history || history.future.length === 0) {
    return {
      nextHistory: history ?? { past: [], future: [] },
      restoredDrawings: null,
    };
  }
  const restored = cloneDrawings(history.future[0]);
  return {
    nextHistory: {
      past: [...history.past, cloneDrawings(currentDrawings)].slice(-MAX_HISTORY_STEPS),
      future: history.future.slice(1),
    },
    restoredDrawings: restored,
  };
}

export function isAlertTriggered(
  alert: Pick<ChartPriceAlert, 'active' | 'condition' | 'targetPrice'>,
  currentPrice: number
): boolean {
  if (!alert.active || !Number.isFinite(currentPrice) || currentPrice <= 0) {
    return false;
  }
  return alert.condition === 'CROSSING_UP'
    ? currentPrice >= alert.targetPrice
    : currentPrice <= alert.targetPrice;
}

export function inferAlertConditionForCursor(
  cursorPrice: number,
  currentPrice: number | null | undefined
): 'CROSSING_UP' | 'CROSSING_DOWN' {
  if (typeof currentPrice !== 'number' || !Number.isFinite(currentPrice) || currentPrice <= 0) {
    return 'CROSSING_UP';
  }
  return cursorPrice >= currentPrice ? 'CROSSING_UP' : 'CROSSING_DOWN';
}

export function formatAlertOverlayLabel(
  alert: Pick<ChartPriceAlert, 'condition' | 'targetPrice' | 'note'>,
  triggered: boolean
): string {
  const arrow = alert.condition === 'CROSSING_UP' ? '≥' : '≤';
  const priceStr =
    alert.targetPrice >= 100
      ? alert.targetPrice.toFixed(1)
      : alert.targetPrice.toFixed(2);
  const noteTrim = alert.note?.trim();
  const suffix = noteTrim && noteTrim !== 'Quick Chart Alert' && noteTrim !== 'Watchlist Quick Alert'
    ? ` · ${noteTrim.slice(0, 22)}`
    : '';
  return `${triggered ? 'HIT' : 'ALERT'} ${arrow} ₹${priceStr}${suffix}`;
}

export function clampContextMenuPosition(
  clientX: number,
  clientY: number,
  menuWidth: number,
  menuHeight: number,
  viewportWidth: number,
  viewportHeight: number,
  padding = 12
): { left: number; top: number } {
  const maxLeft = Math.max(padding, viewportWidth - menuWidth - padding);
  const maxTop = Math.max(padding, viewportHeight - menuHeight - padding);
  return {
    left: Math.min(Math.max(padding, clientX), maxLeft),
    top: Math.min(Math.max(padding, clientY), maxTop),
  };
}
