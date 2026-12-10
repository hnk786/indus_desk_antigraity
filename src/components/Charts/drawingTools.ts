export type ChartMagnetMode = 'normal' | 'weak_magnet' | 'strong_magnet';

export interface DrawingToolDef {
  id: string;
  label: string;
  group: 'LINES' | 'CHANNELS_FIB' | 'MEASURE_RR' | 'SHAPES';
  shortcut?: string;
}

export const DRAWING_TOOLS: DrawingToolDef[] = [
  // Lines
  { id: 'segment', label: 'Trend Line', group: 'LINES', shortcut: 'Alt+T' },
  { id: 'rayLine', label: 'Ray Line', group: 'LINES' },
  { id: 'straightLine', label: 'Extended Line', group: 'LINES' },
  { id: 'horizontalStraightLine', label: 'Horizontal S/R', group: 'LINES', shortcut: 'Alt+H' },
  { id: 'horizontalRayLine', label: 'Horizontal Ray', group: 'LINES' },
  { id: 'priceLine', label: 'Price Level Tag', group: 'LINES' },
  { id: 'verticalStraightLine', label: 'Vertical Line', group: 'LINES', shortcut: 'Alt+V' },
  { id: 'anchoredVwap', label: 'Anchored VWAP (Click Bar)', group: 'LINES', shortcut: 'Alt+W' },
  // Channels & Fibonacci
  { id: 'parallelStraightLine', label: 'Parallel Channel', group: 'CHANNELS_FIB' },
  { id: 'priceChannelLine', label: 'Price Channel', group: 'CHANNELS_FIB' },
  { id: 'fibonacciLine', label: 'Fib Retracement', group: 'CHANNELS_FIB', shortcut: 'Alt+F' },
  { id: 'fibExtension', label: 'Fib Extension (3-Pt)', group: 'CHANNELS_FIB' },
  // Measure & Risk/Reward
  { id: 'measureRuler', label: 'Measure Ruler (Δ% / Bars)', group: 'MEASURE_RR' },
  { id: 'fixedRangeVolumeProfile', label: 'Fixed-Range Volume Profile', group: 'MEASURE_RR', shortcut: 'Alt+P' },
  { id: 'longPosition', label: 'Long Position (R:R)', group: 'MEASURE_RR' },
  { id: 'shortPosition', label: 'Short Position (R:R)', group: 'MEASURE_RR' },
  // Shapes & Annotations
  { id: 'rectBox', label: 'Supply / Demand Zone', group: 'SHAPES' },
  { id: 'brush', label: 'Freehand Brush', group: 'SHAPES' },
  { id: 'simpleAnnotation', label: 'Callout Note', group: 'SHAPES' },
  { id: 'simpleTag', label: 'Price Tag', group: 'SHAPES' },
];

export interface ExtendedChartBar {
  timestamp: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume?: number;
  turnover?: number;
  niftyClose?: number;
  compareClose?: number;
}
