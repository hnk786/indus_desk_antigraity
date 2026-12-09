import {
  registerIndicator,
  registerOverlay,
  type DeepPartial,
  type Indicator,
  type IndicatorDrawParams,
  type IndicatorFigure,
  type KLineData,
  type OverlayFigure,
  type Styles,
} from 'klinecharts';
import type {
  ChartOhlcvBar,
  ChartStyleType,
  IndicatorInstanceConfig,
  IndicatorLevelsConfig,
  IndicatorPriceSource,
} from '../../types/market';
import {
  computeAltronOverlay,
  type AltronConfluenceZone,
  type AltronMarker,
  type AltronMtfBundle,
} from '../../../server/engines/altronEngine';
import {
  computeAnchoredVwapSeries,
  computeVolumeProfileBins,
  findSessionBreakIndices,
} from './chartPhase2Helpers';

export { INDICATOR_CATALOG } from './indicatorRegistry';
export type { IndicatorCatalogItem } from './indicatorRegistry';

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

export interface ExtendedKLineBar extends KLineData {
  niftyClose?: number;
  compareClose?: number;
}

export function toHeikinAshiBars(bars: ChartOhlcvBar[]): ExtendedKLineBar[] {
  const out: ExtendedKLineBar[] = [];
  for (let i = 0; i < bars.length; i++) {
    const b = bars[i];
    const haClose = (b.open + b.high + b.low + b.close) / 4;
    const haOpen = i === 0 ? (b.open + b.close) / 2 : (out[i - 1].open + out[i - 1].close) / 2;
    const haHigh = Math.max(b.high, haOpen, haClose);
    const haLow = Math.min(b.low, haOpen, haClose);
    out.push({
      timestamp: b.timestamp,
      open: Number(haOpen.toFixed(2)),
      high: Number(haHigh.toFixed(2)),
      low: Number(haLow.toFixed(2)),
      close: Number(haClose.toFixed(2)),
      volume: b.volume,
      niftyClose: b.niftyClose,
      compareClose: b.compareClose,
    });
  }
  return out;
}

// =============================================================================
// MATH & SOURCE HELPERS FOR CUSTOMIZABLE INDICATORS
// =============================================================================

function getConfig<D, C, E>(indicator: Indicator<D, C, E>): IndicatorInstanceConfig | undefined {
  const ext = indicator.extendData;
  if (ext && typeof ext === 'object') {
    return ext as unknown as IndicatorInstanceConfig;
  }
  return undefined;
}

function getParamNum<D, C, E>(
  indicator: Indicator<D, C, E>,
  key: string,
  fallback: number,
  paramIdx?: number
): number {
  const cfg = getConfig(indicator);
  const raw = cfg?.params?.[key];
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  if (typeof raw === 'string' && raw.trim() !== '' && Number.isFinite(Number(raw))) {
    return Number(raw);
  }
  if (paramIdx !== undefined && indicator.calcParams?.[paramIdx] !== undefined) {
    const v = Number(indicator.calcParams[paramIdx]);
    if (Number.isFinite(v)) return v;
  }
  return fallback;
}

function getParamStr<D, C, E>(
  indicator: Indicator<D, C, E>,
  key: string,
  fallback: string
): string {
  const cfg = getConfig(indicator);
  const raw = cfg?.params?.[key];
  return typeof raw === 'string' && raw.length > 0 ? raw : fallback;
}

function getParamBool<D, C, E>(
  indicator: Indicator<D, C, E>,
  key: string,
  fallback: boolean
): boolean {
  const cfg = getConfig(indicator);
  const raw = cfg?.params?.[key];
  return typeof raw === 'boolean' ? raw : fallback;
}

function getColor<D, C, E>(
  indicator: Indicator<D, C, E>,
  idx: number,
  fallback: string
): string {
  const cfg = getConfig(indicator);
  const c = cfg?.colors?.[idx];
  return typeof c === 'string' && c.length > 0 ? c : fallback;
}

function getLineWidth<D, C, E>(indicator: Indicator<D, C, E>, fallback = 1.5): number {
  const cfg = getConfig(indicator);
  return typeof cfg?.lineWidth === 'number' && cfg.lineWidth > 0 ? cfg.lineWidth : fallback;
}

function shouldRecalcAndRedraw<D, C, E>(
  prev: Indicator<D, C, E>,
  current: Indicator<D, C, E>
): { calc: boolean; draw: boolean } {
  const paramsChanged =
    JSON.stringify(prev.calcParams) !== JSON.stringify(current.calcParams) ||
    JSON.stringify(getConfig(prev)?.params ?? null) !== JSON.stringify(getConfig(current)?.params ?? null);
  const visualChanged =
    paramsChanged ||
    prev.visible !== current.visible ||
    prev.shortName !== current.shortName ||
    JSON.stringify(getConfig(prev) ?? null) !== JSON.stringify(getConfig(current) ?? null);
  return { calc: paramsChanged, draw: visualChanged };
}

function getBarPrice(bar: KLineData, source: IndicatorPriceSource | string): number {
  switch (source) {
    case 'open':
      return bar.open;
    case 'high':
      return bar.high;
    case 'low':
      return bar.low;
    case 'hl2':
      return (bar.high + bar.low) / 2;
    case 'hlc3':
      return (bar.high + bar.low + bar.close) / 3;
    case 'ohlc4':
      return (bar.open + bar.high + bar.low + bar.close) / 4;
    case 'close':
    default:
      return bar.close;
  }
}

function calcSma(values: Array<number | undefined>, period: number): Array<number | undefined> {
  const p = Math.max(1, Math.round(period));
  const out: Array<number | undefined> = new Array(values.length).fill(undefined);
  let sum = 0;
  let validCount = 0;
  const queue: Array<number | undefined> = [];

  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    queue.push(v);
    if (v !== undefined && Number.isFinite(v)) {
      sum += v;
      validCount += 1;
    }
    if (queue.length > p) {
      const removed = queue.shift();
      if (removed !== undefined && Number.isFinite(removed)) {
        sum -= removed;
        validCount -= 1;
      }
    }
    if (queue.length === p && validCount === p) {
      out[i] = sum / p;
    }
  }
  return out;
}

function calcEma(values: Array<number | undefined>, period: number): Array<number | undefined> {
  const p = Math.max(1, Math.round(period));
  const k = 2 / (p + 1);
  const out: Array<number | undefined> = new Array(values.length).fill(undefined);
  let ema: number | undefined;
  let seedSum = 0;
  let seedCnt = 0;

  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (v === undefined || !Number.isFinite(v)) continue;
    if (ema === undefined) {
      seedSum += v;
      seedCnt += 1;
      if (seedCnt === p) {
        ema = seedSum / p;
        out[i] = ema;
      }
    } else {
      ema = v * k + ema * (1 - k);
      out[i] = ema;
    }
  }
  return out;
}

function calcWma(values: Array<number | undefined>, period: number): Array<number | undefined> {
  const p = Math.max(1, Math.round(period));
  const denom = (p * (p + 1)) / 2;
  const out: Array<number | undefined> = new Array(values.length).fill(undefined);
  for (let i = p - 1; i < values.length; i++) {
    let weighted = 0;
    let ok = true;
    for (let j = 0; j < p; j++) {
      const v = values[i - (p - 1) + j];
      if (v === undefined || !Number.isFinite(v)) {
        ok = false;
        break;
      }
      weighted += v * (j + 1);
    }
    if (ok) out[i] = weighted / denom;
  }
  return out;
}

function calcRsi(values: number[], period: number): Array<number | undefined> {
  const p = Math.max(2, Math.round(period));
  const out: Array<number | undefined> = new Array(values.length).fill(undefined);
  if (values.length <= p) return out;

  let avgGain = 0;
  let avgLoss = 0;
  for (let i = 1; i <= p; i++) {
    const diff = values[i] - values[i - 1];
    if (diff > 0) avgGain += diff;
    else avgLoss += Math.abs(diff);
  }
  avgGain /= p;
  avgLoss /= p;
  out[p] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);

  for (let i = p + 1; i < values.length; i++) {
    const diff = values[i] - values[i - 1];
    const gain = diff > 0 ? diff : 0;
    const loss = diff < 0 ? Math.abs(diff) : 0;
    avgGain = (avgGain * (p - 1) + gain) / p;
    avgLoss = (avgLoss * (p - 1) + loss) / p;
    out[i] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  }
  return out;
}

function calcAtr(dataList: KLineData[], period: number): Array<number | undefined> {
  const p = Math.max(2, Math.round(period));
  const trs: number[] = [];
  const out: Array<number | undefined> = new Array(dataList.length).fill(undefined);
  let prevAtr = 0;

  for (let i = 0; i < dataList.length; i++) {
    const d = dataList[i];
    const prev = i > 0 ? dataList[i - 1] : d;
    const tr = Math.max(
      d.high - d.low,
      Math.abs(d.high - prev.close),
      Math.abs(d.low - prev.close)
    );
    trs.push(tr);
    if (i < p - 1) continue;
    if (i === p - 1) {
      prevAtr = trs.slice(0, p).reduce((a, b) => a + b, 0) / p;
    } else {
      prevAtr = (prevAtr * (p - 1) + tr) / p;
    }
    out[i] = prevAtr;
  }
  return out;
}

// =============================================================================
// CANVAS DRAWING HELPERS (OB/OS BANDS, SHADED CLOUDS, CPR PIVOTS, SQUEEZE DOTS)
// =============================================================================

function drawOscillatorLevelsAndZones<D extends Record<string, number | undefined>>(
  params: IndicatorDrawParams<D, unknown, unknown>,
  valueKey: string,
  defaultLevels: IndicatorLevelsConfig
): boolean {
  const { ctx, chart, indicator, bounding, xAxis, yAxis } = params;
  const cfg = getConfig(indicator);
  const levels = { ...defaultLevels, ...(cfg?.levels ?? {}) };
  if (levels.showLevels === false) return false;

  const ob = typeof levels.overbought === 'number' ? levels.overbought : undefined;
  const mid = typeof levels.midline === 'number' ? levels.midline : undefined;
  const os = typeof levels.oversold === 'number' ? levels.oversold : undefined;

  const left = 0;
  const right = bounding.width;

  // 1. Shaded Overbought / Oversold Zones
  if (levels.shadeZones && ob !== undefined && os !== undefined) {
    const yOb = yAxis.convertToPixel(ob);
    const yOs = yAxis.convertToPixel(os);
    const yTop = Math.max(0, Math.min(bounding.height, yOb));
    const yBot = Math.max(0, Math.min(bounding.height, yOs));

    // Zone above OB (from top of pane or maxValue down to yOb)
    if (yOb > 0) {
      ctx.fillStyle = 'rgba(239, 68, 68, 0.08)';
      ctx.fillRect(left, 0, bounding.width, Math.min(bounding.height, yTop));
    }
    // Zone below OS (from yOs down to bottom)
    if (yOs < bounding.height) {
      ctx.fillStyle = 'rgba(16, 185, 129, 0.08)';
      ctx.fillRect(left, Math.max(0, yBot), bounding.width, bounding.height - Math.max(0, yBot));
    }
  }

  // 2. Reference Horizontal Lines + Right Labels
  const drawRefLine = (val: number, color: string, dashed: number[], labelText: string) => {
    const y = yAxis.convertToPixel(val);
    if (!Number.isFinite(y) || y < 1 || y > bounding.height - 1) return;
    ctx.save();
    ctx.beginPath();
    ctx.setLineDash(dashed);
    ctx.strokeStyle = color;
    ctx.lineWidth = 1;
    ctx.moveTo(left, y);
    ctx.lineTo(right, y);
    ctx.stroke();

    ctx.setLineDash([]);
    ctx.font = '600 9.5px "JetBrains Mono", monospace';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'bottom';
    ctx.fillStyle = color;
    ctx.fillText(labelText, right - 4, y - 2);
    ctx.restore();
  };

  if (ob !== undefined) drawRefLine(ob, 'rgba(239, 68, 68, 0.72)', [4, 3], `${ob}`);
  if (mid !== undefined) drawRefLine(mid, 'rgba(148, 163, 184, 0.45)', [2, 3], `${mid}`);
  if (os !== undefined) drawRefLine(os, 'rgba(16, 185, 129, 0.72)', [4, 3], `${os}`);

  // 3. Breach Highlights on Extreme Crossings
  if (levels.highlightBreach && (ob !== undefined || os !== undefined)) {
    const range = chart.getVisibleRange();
    const from = Math.max(0, range.from - 1);
    const to = Math.min(indicator.result.length - 1, range.to + 1);
    for (let i = from; i <= to; i++) {
      const row = indicator.result[i];
      const v = row?.[valueKey];
      if (typeof v !== 'number' || !Number.isFinite(v)) continue;
      if ((ob !== undefined && v >= ob) || (os !== undefined && v <= os)) {
        const x = xAxis.convertToPixel(i);
        const y = yAxis.convertToPixel(v);
        if (x >= 0 && x <= bounding.width && y >= 0 && y <= bounding.height) {
          ctx.beginPath();
          ctx.arc(x, y, 2.3, 0, Math.PI * 2);
          ctx.fillStyle = ob !== undefined && v >= ob ? '#EF4444' : '#10B981';
          ctx.fill();
        }
      }
    }
  }

  return false;
}

function drawChannelFill<D extends Record<string, number | undefined>>(
  params: IndicatorDrawParams<D, unknown, unknown>,
  upperKey: string,
  lowerKey: string,
  fillColor: string
) {
  const { ctx, chart, indicator, xAxis, yAxis } = params;
  const range = chart.getVisibleRange();
  const from = Math.max(0, range.from - 1);
  const to = Math.min(indicator.result.length - 1, range.to + 1);
  const ptsUpper: Array<{ x: number; y: number }> = [];
  const ptsLower: Array<{ x: number; y: number }> = [];

  for (let i = from; i <= to; i++) {
    const row = indicator.result[i];
    const u = row?.[upperKey];
    const l = row?.[lowerKey];
    if (typeof u === 'number' && typeof l === 'number') {
      const x = xAxis.convertToPixel(i);
      ptsUpper.push({ x, y: yAxis.convertToPixel(u) });
      ptsLower.push({ x, y: yAxis.convertToPixel(l) });
    }
  }
  if (ptsUpper.length < 2) return;

  ctx.save();
  ctx.beginPath();
  ctx.moveTo(ptsUpper[0].x, ptsUpper[0].y);
  for (let i = 1; i < ptsUpper.length; i++) ctx.lineTo(ptsUpper[i].x, ptsUpper[i].y);
  for (let i = ptsLower.length - 1; i >= 0; i--) ctx.lineTo(ptsLower[i].x, ptsLower[i].y);
  ctx.closePath();
  ctx.fillStyle = fillColor;
  ctx.fill();
  ctx.restore();
}

function hexToRgba(hexOrRgba: string, alpha: number): string {
  if (!hexOrRgba.startsWith('#')) return hexOrRgba;
  const raw = hexOrRgba.replace('#', '');
  const full = raw.length === 3 ? raw.split('').map((c) => c + c).join('') : raw;
  if (full.length !== 6) return `rgba(56, 189, 248, ${alpha})`;
  const r = parseInt(full.slice(0, 2), 16);
  const g = parseInt(full.slice(2, 4), 16);
  const b = parseInt(full.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

// =============================================================================
// CPR & PIVOTS PERIOD GROUPING
// =============================================================================

interface PivotPeriodLevels {
  startIdx: number;
  endIdx: number;
  p: number;
  tc: number;
  bc: number;
  r1: number;
  r2: number;
  r3: number;
  s1: number;
  s2: number;
  s3: number;
}

function getBucketKey(ts: number, mode: string, totalBars: number, bars: KLineData[]): string {
  const d = new Date(ts);
  const y = d.getUTCFullYear();
  const m = d.getUTCMonth();
  const day = d.getUTCDate();

  let effective = mode;
  if (effective === 'AUTO') {
    const avgGapMs =
      totalBars > 2
        ? (bars[totalBars - 1].timestamp - bars[0].timestamp) / (totalBars - 1)
        : 86400_000;
    if (avgGapMs < 12 * 3600_000) effective = 'DAILY';
    else if (avgGapMs < 4 * 86400_000) effective = 'WEEKLY';
    else effective = 'MONTHLY';
  }

  if (effective === 'DAILY') {
    return `${y}-${m + 1}-${day}`;
  }
  if (effective === 'WEEKLY') {
    // ISO Week key
    const utcDate = new Date(Date.UTC(y, m, day));
    const dayNum = utcDate.getUTCDay() || 7;
    utcDate.setUTCDate(utcDate.getUTCDate() + 4 - dayNum);
    const yearStart = new Date(Date.UTC(utcDate.getUTCFullYear(), 0, 1));
    const weekNo = Math.ceil((((utcDate.getTime() - yearStart.getTime()) / 86400000) + 1) / 7);
    return `${utcDate.getUTCFullYear()}-W${weekNo}`;
  }
  return `${y}-${m + 1}`;
}

function computePivotPeriods(
  bars: KLineData[],
  timeframe: string,
  formula: string
): PivotPeriodLevels[] {
  if (bars.length < 4) return [];
  const buckets: Array<{ startIdx: number; endIdx: number; high: number; low: number; close: number }> = [];

  let currentKey = '';
  for (let i = 0; i < bars.length; i++) {
    const k = getBucketKey(bars[i].timestamp, timeframe, bars.length, bars);
    if (k !== currentKey) {
      buckets.push({
        startIdx: i,
        endIdx: i,
        high: bars[i].high,
        low: bars[i].low,
        close: bars[i].close,
      });
      currentKey = k;
    } else {
      const cur = buckets[buckets.length - 1];
      cur.endIdx = i;
      if (bars[i].high > cur.high) cur.high = bars[i].high;
      if (bars[i].low < cur.low) cur.low = bars[i].low;
      cur.close = bars[i].close;
    }
  }

  const levels: PivotPeriodLevels[] = [];
  for (let b = 1; b < buckets.length; b++) {
    const prev = buckets[b - 1];
    const cur = buckets[b];
    const H = prev.high;
    const L = prev.low;
    const C = prev.close;
    const range = H - L;
    const p = (H + L + C) / 3;
    const bc = (H + L) / 2;
    const tc = p - bc + p;
    const cprTop = Math.max(tc, bc);
    const cprBot = Math.min(tc, bc);

    if (formula === 'CAMARILLA') {
      levels.push({
        startIdx: cur.startIdx,
        endIdx: cur.endIdx,
        p,
        tc: cprTop,
        bc: cprBot,
        r1: C + range * 1.1 / 12,
        r2: C + range * 1.1 / 6,
        r3: C + range * 1.1 / 4,
        s1: C - range * 1.1 / 12,
        s2: C - range * 1.1 / 6,
        s3: C - range * 1.1 / 4,
      });
    } else if (formula === 'FIBONACCI') {
      levels.push({
        startIdx: cur.startIdx,
        endIdx: cur.endIdx,
        p,
        tc: cprTop,
        bc: cprBot,
        r1: p + 0.382 * range,
        r2: p + 0.618 * range,
        r3: p + 1.0 * range,
        s1: p - 0.382 * range,
        s2: p - 0.618 * range,
        s3: p - 1.0 * range,
      });
    } else {
      levels.push({
        startIdx: cur.startIdx,
        endIdx: cur.endIdx,
        p,
        tc: cprTop,
        bc: cprBot,
        r1: 2 * p - L,
        r2: p + range,
        r3: H + 2 * (p - L),
        s1: 2 * p - H,
        s2: p - range,
        s3: L - 2 * (H - p),
      });
    }
  }
  return levels;
}

// =============================================================================
// REGISTER ALL CUSTOMIZABLE & INSTITUTIONAL KLINE INDICATORS
// =============================================================================

let extensionsRegistered = false;

export function registerInstitutionalKlineExtensions() {
  if (extensionsRegistered) return;
  extensionsRegistered = true;

  // ---------------------------------------------------------------------------
  // 0. INTERNAL DESK CANVAS LAYER (True Visible Volume Profile VPVR + Session Breaks)
  // ---------------------------------------------------------------------------
  registerIndicator<Record<string, never>, unknown, {
    showVpvr?: boolean;
    showSessionBreaks?: boolean;
    intervalMode?: 'intraday' | 'daily' | 'weekly';
    isDark?: boolean;
  }>({
    name: 'DESK_CANVAS_LAYERS',
    shortName: '',
    series: 'price',
    zLevel: -1,
    figures: [],
    createTooltipDataSource: () => ({ name: '', calcParamsText: '', features: [], legends: [] }),
    shouldUpdate: (prev, current) => {
      const changed =
        JSON.stringify(prev.extendData ?? null) !== JSON.stringify(current.extendData ?? null);
      return { calc: false, draw: changed || prev.visible !== current.visible };
    },
    calc: (dataList) => dataList.map(() => ({})),
    draw: ({ ctx, chart, indicator, bounding, xAxis, yAxis }) => {
      const ext = indicator.extendData ?? {};
      const dataList = chart.getDataList();
      if (!dataList || dataList.length < 2) return false;
      const vr = chart.getVisibleRange();
      const from = Math.max(0, vr.from);
      const to = Math.min(dataList.length - 1, vr.to);
      if (to < from) return false;

      // 1. Subtle IST Session Break vertical dashed lines
      if (ext.showSessionBreaks) {
        const breaks = findSessionBreakIndices(dataList, ext.intervalMode ?? 'daily');
        ctx.save();
        ctx.strokeStyle = ext.isDark ? 'rgba(148, 163, 184, 0.17)' : 'rgba(15, 23, 42, 0.12)';
        ctx.lineWidth = 1;
        ctx.setLineDash([3, 4]);
        let lastX = -999;
        for (const idx of breaks) {
          if (idx < from || idx > to) continue;
          const x = Math.round(xAxis.convertToPixel(idx)) + 0.5;
          if (x < 4 || x > bounding.width - 4) continue;
          ctx.beginPath();
          ctx.moveTo(x, 0);
          ctx.lineTo(x, bounding.height);
          ctx.stroke();

          if (x - lastX >= 56) {
            lastX = x;
            const istDate = new Date(dataList[idx].timestamp + 330 * 60 * 1000);
            const label =
              ext.intervalMode === 'intraday'
                ? istDate.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', timeZone: 'UTC' })
                : ext.intervalMode === 'daily'
                ? istDate.toLocaleDateString('en-IN', { month: 'short', year: '2-digit', timeZone: 'UTC' })
                : String(istDate.getUTCFullYear());
            ctx.save();
            ctx.setLineDash([]);
            ctx.font = '500 9px "JetBrains Mono", monospace';
            ctx.fillStyle = ext.isDark ? 'rgba(148, 163, 184, 0.55)' : 'rgba(71, 85, 105, 0.65)';
            ctx.textAlign = 'left';
            ctx.textBaseline = 'bottom';
            ctx.fillText(label, x + 4, bounding.height - 6);
            ctx.restore();
          }
        }
        ctx.restore();
      }

      // 2. True Visible Range Volume Profile (VPVR) Histogram + POC / VAH / VAL
      if (ext.showVpvr) {
        const visibleSlice = dataList.slice(from, to + 1);
        const vp = computeVolumeProfileBins(visibleSlice, 28);
        if (vp && vp.maxTotalVol > 0) {
          const maxBarW = Math.min(132, Math.max(46, Math.round(bounding.width * 0.165)));
          const binTolerance = Math.max(0.01, (vp.maxPrice - vp.minPrice) / (28 * 1.9));
          ctx.save();

          for (const bin of vp.bins) {
            if (bin.totalVol <= 0) continue;
            const yTop = yAxis.convertToPixel(bin.priceHigh);
            const yBot = yAxis.convertToPixel(bin.priceLow);
            const topY = Math.min(yTop, yBot) + 0.5;
            const barH = Math.max(1.5, Math.abs(yBot - yTop) - 1);
            if (topY > bounding.height || topY + barH < 0) continue;

            const inVa = bin.priceMid >= vp.val && bin.priceMid <= vp.vah;
            const isPoc = Math.abs(bin.priceMid - vp.poc) <= binTolerance;
            const buyW = (bin.buyVol / vp.maxTotalVol) * maxBarW;
            const sellW = (bin.sellVol / vp.maxTotalVol) * maxBarW;

            if (buyW > 0.4) {
              ctx.fillStyle = inVa
                ? 'rgba(16, 185, 129, 0.36)'
                : 'rgba(16, 185, 129, 0.16)';
              ctx.fillRect(bounding.width - 2 - buyW, topY, buyW, barH);
            }
            if (sellW > 0.4) {
              ctx.fillStyle = inVa
                ? 'rgba(239, 68, 68, 0.36)'
                : 'rgba(239, 68, 68, 0.16)';
              ctx.fillRect(bounding.width - 2 - buyW - sellW, topY, sellW, barH);
            }
            if (isPoc && buyW + sellW > 1) {
              ctx.strokeStyle = 'rgba(245, 158, 11, 0.85)';
              ctx.lineWidth = 1;
              ctx.strokeRect(
                bounding.width - 2 - buyW - sellW,
                topY,
                buyW + sellW,
                barH
              );
            }
          }

          // Synchronized POC, VAH & VAL reference lines + left-margin badges (zero collision with right S/R pills or top legend)
          const drawVpLine = (price: number, color: string, textColor: string, label: string, dashed: number[]) => {
            const y = yAxis.convertToPixel(price);
            if (!Number.isFinite(y) || y < 8 || y > bounding.height - 8) return;
            ctx.save();
            ctx.beginPath();
            ctx.setLineDash(dashed);
            ctx.strokeStyle = color;
            ctx.lineWidth = dashed.length === 0 ? 1.4 : 1;
            ctx.moveTo(0, y);
            ctx.lineTo(bounding.width, y);
            ctx.stroke();

            if (y >= 64 && y <= bounding.height - 22) {
              ctx.setLineDash([]);
              ctx.font = '600 9px "JetBrains Mono", monospace';
              const tw = ctx.measureText(label).width + 10;
              const bx = 8;
              ctx.fillStyle = ext.isDark ? 'rgba(15, 23, 42, 0.84)' : 'rgba(248, 250, 252, 0.92)';
              ctx.strokeStyle = color;
              ctx.lineWidth = 1;
              ctx.beginPath();
              ctx.roundRect(bx, y - 8, tw, 15, 3);
              ctx.fill();
              ctx.stroke();
              ctx.fillStyle = textColor;
              ctx.textAlign = 'center';
              ctx.textBaseline = 'middle';
              ctx.fillText(label, bx + tw / 2, y - 0.5);
            }
            ctx.restore();
          };

          const cyanText = ext.isDark ? '#22D3EE' : '#0E7490';
          const amberText = ext.isDark ? '#FBBF24' : '#B45309';
          drawVpLine(vp.vah, '#06B6D4', cyanText, `VAH ₹${vp.vah.toFixed(1)}`, [4, 4]);
          drawVpLine(vp.poc, '#F59E0B', amberText, `POC ₹${vp.poc.toFixed(1)}`, []);
          drawVpLine(vp.val, '#06B6D4', cyanText, `VAL ₹${vp.val.toFixed(1)}`, [4, 4]);

          ctx.restore();
        }
      }

      return false;
    },
  });

  // ---------------------------------------------------------------------------
  // 1. EMA RIBBON (4 customizable periods + source + custom colors)
  // ---------------------------------------------------------------------------
  registerIndicator<{ l1?: number; l2?: number; l3?: number; l4?: number }>({
    name: 'EMA',
    shortName: 'EMA',
    series: 'price',
    precision: 2,
    calcParams: [20, 50, 200, 0],
    shouldUpdate: shouldRecalcAndRedraw,
    regenerateFigures: (params) => {
      const defaults = ['#38BDF8', '#F59E0B', '#A78BFA', '#10B981'];
      const figs: Array<IndicatorFigure<{ l1?: number; l2?: number; l3?: number; l4?: number }>> = [];
      params.forEach((p, idx) => {
        const len = Number(p);
        if (len > 0) {
          figs.push({
            key: `l${idx + 1}`,
            title: `EMA${len}: `,
            type: 'line',
            styles: ({ indicator }) => ({
              color: getColor(indicator, idx, defaults[idx] ?? '#38BDF8'),
              size: getLineWidth(indicator, 1.5),
            }),
          });
        }
      });
      return figs;
    },
    calc: (dataList, indicator) => {
      const source = getParamStr(indicator, 'source', 'close');
      const prices = dataList.map((d) => getBarPrice(d, source));
      const p1 = getParamNum(indicator, 'p1', 20, 0);
      const p2 = getParamNum(indicator, 'p2', 50, 1);
      const p3 = getParamNum(indicator, 'p3', 200, 2);
      const p4 = getParamNum(indicator, 'p4', 0, 3);
      const s1 = p1 > 0 ? calcEma(prices, p1) : [];
      const s2 = p2 > 0 ? calcEma(prices, p2) : [];
      const s3 = p3 > 0 ? calcEma(prices, p3) : [];
      const s4 = p4 > 0 ? calcEma(prices, p4) : [];
      return dataList.map((_, i) => ({
        ...(p1 > 0 && s1[i] !== undefined ? { l1: Number(s1[i]!.toFixed(2)) } : {}),
        ...(p2 > 0 && s2[i] !== undefined ? { l2: Number(s2[i]!.toFixed(2)) } : {}),
        ...(p3 > 0 && s3[i] !== undefined ? { l3: Number(s3[i]!.toFixed(2)) } : {}),
        ...(p4 > 0 && s4[i] !== undefined ? { l4: Number(s4[i]!.toFixed(2)) } : {}),
      }));
    },
  });

  // ---------------------------------------------------------------------------
  // 2. SMA RIBBON (MA)
  // ---------------------------------------------------------------------------
  registerIndicator<{ l1?: number; l2?: number; l3?: number; l4?: number }>({
    name: 'MA',
    shortName: 'SMA',
    series: 'price',
    precision: 2,
    calcParams: [20, 50, 200, 0],
    shouldUpdate: shouldRecalcAndRedraw,
    regenerateFigures: (params) => {
      const defaults = ['#22D3EE', '#FB923C', '#C084FC', '#34D399'];
      const figs: Array<IndicatorFigure<{ l1?: number; l2?: number; l3?: number; l4?: number }>> = [];
      params.forEach((p, idx) => {
        const len = Number(p);
        if (len > 0) {
          figs.push({
            key: `l${idx + 1}`,
            title: `SMA${len}: `,
            type: 'line',
            styles: ({ indicator }) => ({
              color: getColor(indicator, idx, defaults[idx] ?? '#22D3EE'),
              size: getLineWidth(indicator, 1.5),
            }),
          });
        }
      });
      return figs;
    },
    calc: (dataList, indicator) => {
      const source = getParamStr(indicator, 'source', 'close');
      const prices = dataList.map((d) => getBarPrice(d, source));
      const p1 = getParamNum(indicator, 'p1', 20, 0);
      const p2 = getParamNum(indicator, 'p2', 50, 1);
      const p3 = getParamNum(indicator, 'p3', 200, 2);
      const p4 = getParamNum(indicator, 'p4', 0, 3);
      const s1 = p1 > 0 ? calcSma(prices, p1) : [];
      const s2 = p2 > 0 ? calcSma(prices, p2) : [];
      const s3 = p3 > 0 ? calcSma(prices, p3) : [];
      const s4 = p4 > 0 ? calcSma(prices, p4) : [];
      return dataList.map((_, i) => ({
        ...(p1 > 0 && s1[i] !== undefined ? { l1: Number(s1[i]!.toFixed(2)) } : {}),
        ...(p2 > 0 && s2[i] !== undefined ? { l2: Number(s2[i]!.toFixed(2)) } : {}),
        ...(p3 > 0 && s3[i] !== undefined ? { l3: Number(s3[i]!.toFixed(2)) } : {}),
        ...(p4 > 0 && s4[i] !== undefined ? { l4: Number(s4[i]!.toFixed(2)) } : {}),
      }));
    },
  });

  // ---------------------------------------------------------------------------
  // 3. HULL MOVING AVERAGE (HMA)
  // ---------------------------------------------------------------------------
  const computeHma = (prices: number[], period: number): Array<number | undefined> => {
    const p = Math.max(2, Math.round(period));
    const half = Math.max(1, Math.floor(p / 2));
    const sqrtP = Math.max(1, Math.round(Math.sqrt(p)));
    const wHalf = calcWma(prices, half);
    const wFull = calcWma(prices, p);
    const diff = prices.map((_, i) =>
      wHalf[i] !== undefined && wFull[i] !== undefined ? 2 * wHalf[i]! - wFull[i]! : undefined
    );
    return calcWma(diff, sqrtP);
  };

  registerIndicator<{ h1?: number; h2?: number }>({
    name: 'HULL_MA',
    shortName: 'HMA',
    series: 'price',
    precision: 2,
    calcParams: [21, 55],
    shouldUpdate: shouldRecalcAndRedraw,
    regenerateFigures: (params) => {
      const figs: Array<IndicatorFigure<{ h1?: number; h2?: number }>> = [
        {
          key: 'h1',
          title: `HMA${Number(params[0] ?? 21)}: `,
          type: 'line',
          styles: ({ indicator }) => ({
            color: getColor(indicator, 0, '#2DD4BF'),
            size: getLineWidth(indicator, 1.8),
          }),
        },
      ];
      if (Number(params[1] ?? 55) > 0) {
        figs.push({
          key: 'h2',
          title: `HMA${Number(params[1])}: `,
          type: 'line',
          styles: ({ indicator }) => ({
            color: getColor(indicator, 1, '#F472B6'),
            size: getLineWidth(indicator, 1.8),
          }),
        });
      }
      return figs;
    },
    calc: (dataList, indicator) => {
      const source = getParamStr(indicator, 'source', 'close');
      const prices = dataList.map((d) => getBarPrice(d, source));
      const p1 = getParamNum(indicator, 'p1', 21, 0);
      const p2 = getParamNum(indicator, 'p2', 55, 1);
      const h1 = computeHma(prices, p1);
      const h2 = p2 > 0 ? computeHma(prices, p2) : [];
      return dataList.map((_, i) => ({
        ...(h1[i] !== undefined ? { h1: Number(h1[i]!.toFixed(2)) } : {}),
        ...(p2 > 0 && h2[i] !== undefined ? { h2: Number(h2[i]!.toFixed(2)) } : {}),
      }));
    },
  });

  // ---------------------------------------------------------------------------
  // 4. TRIPLE EMA (TEMA)
  // ---------------------------------------------------------------------------
  registerIndicator<{ tema?: number }>({
    name: 'TEMA',
    shortName: 'TEMA',
    series: 'price',
    precision: 2,
    calcParams: [21],
    shouldUpdate: shouldRecalcAndRedraw,
    figures: [
      {
        key: 'tema',
        title: 'TEMA: ',
        type: 'line',
        styles: ({ indicator }) => ({
          color: getColor(indicator, 0, '#60A5FA'),
          size: getLineWidth(indicator, 1.8),
        }),
      },
    ],
    calc: (dataList, indicator) => {
      const source = getParamStr(indicator, 'source', 'close');
      const p = getParamNum(indicator, 'period', 21, 0);
      const prices = dataList.map((d) => getBarPrice(d, source));
      const e1 = calcEma(prices, p);
      const e2 = calcEma(e1, p);
      const e3 = calcEma(e2, p);
      return dataList.map((_, i) => {
        if (e1[i] === undefined || e2[i] === undefined || e3[i] === undefined) return {};
        const v = 3 * e1[i]! - 3 * e2[i]! + e3[i]!;
        return { tema: Number(v.toFixed(2)) };
      });
    },
  });

  // ---------------------------------------------------------------------------
  // 5. BOLLINGER BANDS (Customizable + Shaded Interior)
  // ---------------------------------------------------------------------------
  registerIndicator<{ up?: number; mid?: number; dn?: number }>({
    name: 'BOLL',
    shortName: 'BB',
    series: 'price',
    precision: 2,
    calcParams: [20, 2],
    shouldUpdate: shouldRecalcAndRedraw,
    figures: [
      {
        key: 'up',
        title: 'BB Up: ',
        type: 'line',
        styles: ({ indicator }) => ({
          color: getColor(indicator, 0, '#38BDF8'),
          size: getLineWidth(indicator, 1.3),
        }),
      },
      {
        key: 'mid',
        title: 'Basis: ',
        type: 'line',
        styles: ({ indicator }) => ({
          color: getColor(indicator, 1, '#94A3B8'),
          size: 1,
          style: 'dashed',
        }),
      },
      {
        key: 'dn',
        title: 'BB Dn: ',
        type: 'line',
        styles: ({ indicator }) => ({
          color: getColor(indicator, 2, '#38BDF8'),
          size: getLineWidth(indicator, 1.3),
        }),
      },
    ],
    draw: (params) => {
      if (getParamBool(params.indicator, 'showFill', true)) {
        drawChannelFill(
          params,
          'up',
          'dn',
          hexToRgba(getColor(params.indicator, 0, '#38BDF8'), 0.08)
        );
      }
      return false;
    },
    calc: (dataList, indicator) => {
      const p = Math.max(2, Math.round(getParamNum(indicator, 'period', 20, 0)));
      const mult = Math.max(0.2, getParamNum(indicator, 'stdDev', 2, 1));
      const source = getParamStr(indicator, 'source', 'close');
      const prices = dataList.map((d) => getBarPrice(d, source));
      const sma = calcSma(prices, p);
      return prices.map((_, i) => {
        const basis = sma[i];
        if (basis === undefined || i < p - 1) return {};
        let sq = 0;
        for (let k = i - p + 1; k <= i; k++) {
          const diff = prices[k] - basis;
          sq += diff * diff;
        }
        const sd = Math.sqrt(sq / p);
        return {
          up: Number((basis + mult * sd).toFixed(2)),
          mid: Number(basis.toFixed(2)),
          dn: Number((basis - mult * sd).toFixed(2)),
        };
      });
    },
  });

  // ---------------------------------------------------------------------------
  // 6. KELTNER CHANNELS
  // ---------------------------------------------------------------------------
  registerIndicator<{ up?: number; mid?: number; dn?: number }>({
    name: 'KELTNER',
    shortName: 'KC',
    series: 'price',
    precision: 2,
    calcParams: [20, 10, 2],
    shouldUpdate: shouldRecalcAndRedraw,
    figures: [
      {
        key: 'up',
        title: 'KC Up: ',
        type: 'line',
        styles: ({ indicator }) => ({
          color: getColor(indicator, 0, '#A78BFA'),
          size: getLineWidth(indicator, 1.3),
        }),
      },
      {
        key: 'mid',
        title: 'KC Mid: ',
        type: 'line',
        styles: ({ indicator }) => ({
          color: getColor(indicator, 1, '#CBD5E1'),
          size: 1,
          style: 'dashed',
        }),
      },
      {
        key: 'dn',
        title: 'KC Dn: ',
        type: 'line',
        styles: ({ indicator }) => ({
          color: getColor(indicator, 2, '#A78BFA'),
          size: getLineWidth(indicator, 1.3),
        }),
      },
    ],
    draw: (params) => {
      if (getParamBool(params.indicator, 'showFill', true)) {
        drawChannelFill(
          params,
          'up',
          'dn',
          hexToRgba(getColor(params.indicator, 0, '#A78BFA'), 0.08)
        );
      }
      return false;
    },
    calc: (dataList, indicator) => {
      const emaLen = Math.max(2, Math.round(getParamNum(indicator, 'emaPeriod', 20, 0)));
      const atrLen = Math.max(2, Math.round(getParamNum(indicator, 'atrPeriod', 10, 1)));
      const mult = Math.max(0.2, getParamNum(indicator, 'mult', 2, 2));
      const source = getParamStr(indicator, 'source', 'close');
      const prices = dataList.map((d) => getBarPrice(d, source));
      const ema = calcEma(prices, emaLen);
      const atr = calcAtr(dataList, atrLen);
      return dataList.map((_, i) => {
        if (ema[i] === undefined || atr[i] === undefined) return {};
        return {
          up: Number((ema[i]! + mult * atr[i]!).toFixed(2)),
          mid: Number(ema[i]!.toFixed(2)),
          dn: Number((ema[i]! - mult * atr[i]!).toFixed(2)),
        };
      });
    },
  });

  // ---------------------------------------------------------------------------
  // 7. DONCHIAN CHANNELS (Turtle Breakout)
  // ---------------------------------------------------------------------------
  registerIndicator<{ up?: number; mid?: number; dn?: number }>({
    name: 'DONCHIAN',
    shortName: 'DC',
    series: 'price',
    precision: 2,
    calcParams: [20],
    shouldUpdate: shouldRecalcAndRedraw,
    figures: [
      {
        key: 'up',
        title: 'DC High: ',
        type: 'line',
        styles: ({ indicator }) => ({
          color: getColor(indicator, 0, '#10B981'),
          size: getLineWidth(indicator, 1.4),
        }),
      },
      {
        key: 'mid',
        title: 'DC Mid: ',
        type: 'line',
        styles: ({ indicator }) => ({
          color: getColor(indicator, 1, '#94A3B8'),
          size: 1,
          style: 'dashed',
        }),
      },
      {
        key: 'dn',
        title: 'DC Low: ',
        type: 'line',
        styles: ({ indicator }) => ({
          color: getColor(indicator, 2, '#EF4444'),
          size: getLineWidth(indicator, 1.4),
        }),
      },
    ],
    draw: (params) => {
      if (getParamBool(params.indicator, 'showFill', true)) {
        drawChannelFill(
          params,
          'up',
          'dn',
          hexToRgba(getColor(params.indicator, 0, '#10B981'), 0.06)
        );
      }
      return false;
    },
    calc: (dataList, indicator) => {
      const p = Math.max(2, Math.round(getParamNum(indicator, 'period', 20, 0)));
      const showMid = getParamBool(indicator, 'showMidline', true);
      return dataList.map((_, i) => {
        if (i < p - 1) return {};
        let hi = -Infinity;
        let lo = Infinity;
        for (let k = i - p + 1; k <= i; k++) {
          if (dataList[k].high > hi) hi = dataList[k].high;
          if (dataList[k].low < lo) lo = dataList[k].low;
        }
        return {
          up: Number(hi.toFixed(2)),
          ...(showMid ? { mid: Number(((hi + lo) / 2).toFixed(2)) } : {}),
          dn: Number(lo.toFixed(2)),
        };
      });
    },
  });

  // ---------------------------------------------------------------------------
  // 8. LINEAR REGRESSION CHANNEL
  // ---------------------------------------------------------------------------
  registerIndicator<{ up?: number; mid?: number; dn?: number }>({
    name: 'LINEAR_REG',
    shortName: 'LRC',
    series: 'price',
    precision: 2,
    calcParams: [50, 2],
    shouldUpdate: shouldRecalcAndRedraw,
    figures: [
      {
        key: 'up',
        title: 'LRC +σ: ',
        type: 'line',
        styles: ({ indicator }) => ({ color: getColor(indicator, 0, '#F472B6'), size: 1.2 }),
      },
      {
        key: 'mid',
        title: 'LRC Fit: ',
        type: 'line',
        styles: ({ indicator }) => ({ color: getColor(indicator, 1, '#FBBF24'), size: 1.4 }),
      },
      {
        key: 'dn',
        title: 'LRC -σ: ',
        type: 'line',
        styles: ({ indicator }) => ({ color: getColor(indicator, 2, '#F472B6'), size: 1.2 }),
      },
    ],
    draw: (params) => {
      drawChannelFill(
        params,
        'up',
        'dn',
        hexToRgba(getColor(params.indicator, 0, '#F472B6'), 0.06)
      );
      return false;
    },
    calc: (dataList, indicator) => {
      const p = Math.max(5, Math.round(getParamNum(indicator, 'period', 50, 0)));
      const mult = Math.max(0.2, getParamNum(indicator, 'stdDev', 2, 1));
      const source = getParamStr(indicator, 'source', 'close');
      const prices = dataList.map((d) => getBarPrice(d, source));
      const meanX = (p - 1) / 2;
      let denomX = 0;
      for (let k = 0; k < p; k++) denomX += (k - meanX) * (k - meanX);

      return prices.map((_, i) => {
        if (i < p - 1 || denomX === 0) return {};
        let meanY = 0;
        for (let k = 0; k < p; k++) meanY += prices[i - p + 1 + k];
        meanY /= p;

        let num = 0;
        for (let k = 0; k < p; k++) {
          num += (k - meanX) * (prices[i - p + 1 + k] - meanY);
        }
        const slope = num / denomX;
        const intercept = meanY - slope * meanX;
        const regVal = intercept + slope * (p - 1);

        let sqErr = 0;
        for (let k = 0; k < p; k++) {
          const pred = intercept + slope * k;
          const err = prices[i - p + 1 + k] - pred;
          sqErr += err * err;
        }
        const sd = Math.sqrt(sqErr / p);
        return {
          up: Number((regVal + mult * sd).toFixed(2)),
          mid: Number(regVal.toFixed(2)),
          dn: Number((regVal - mult * sd).toFixed(2)),
        };
      });
    },
  });

  // ---------------------------------------------------------------------------
  // 9. SUPERTREND (Customizable ATR, Multiplier, Source, Ribbon Fill)
  // ---------------------------------------------------------------------------
  registerIndicator<{ up?: number; down?: number; st?: number; close?: number }>({
    name: 'SUPERTREND',
    shortName: 'ST',
    series: 'price',
    precision: 2,
    calcParams: [10, 3],
    shouldUpdate: shouldRecalcAndRedraw,
    figures: [
      {
        key: 'up',
        title: 'ST Up: ',
        type: 'line',
        styles: ({ indicator }) => ({
          color: getColor(indicator, 0, '#10B981'),
          size: getLineWidth(indicator, 1.8),
        }),
      },
      {
        key: 'down',
        title: 'ST Dn: ',
        type: 'line',
        styles: ({ indicator }) => ({
          color: getColor(indicator, 1, '#EF4444'),
          size: getLineWidth(indicator, 1.8),
        }),
      },
    ],
    draw: (params) => {
      if (!getParamBool(params.indicator, 'showFill', true)) return false;
      const { ctx, chart, indicator, xAxis, yAxis } = params;
      const range = chart.getVisibleRange();
      const from = Math.max(0, range.from - 1);
      const to = Math.min(indicator.result.length - 1, range.to + 1);
      const upColor = hexToRgba(getColor(indicator, 0, '#10B981'), 0.08);
      const dnColor = hexToRgba(getColor(indicator, 1, '#EF4444'), 0.08);

      for (let i = from; i < to; i++) {
        const r1 = indicator.result[i];
        const r2 = indicator.result[i + 1];
        if (!r1 || !r2 || r1.close === undefined || r2.close === undefined) continue;
        if (r1.up !== undefined && r2.up !== undefined) {
          ctx.beginPath();
          ctx.moveTo(xAxis.convertToPixel(i), yAxis.convertToPixel(r1.close));
          ctx.lineTo(xAxis.convertToPixel(i + 1), yAxis.convertToPixel(r2.close));
          ctx.lineTo(xAxis.convertToPixel(i + 1), yAxis.convertToPixel(r2.up));
          ctx.lineTo(xAxis.convertToPixel(i), yAxis.convertToPixel(r1.up));
          ctx.closePath();
          ctx.fillStyle = upColor;
          ctx.fill();
        } else if (r1.down !== undefined && r2.down !== undefined) {
          ctx.beginPath();
          ctx.moveTo(xAxis.convertToPixel(i), yAxis.convertToPixel(r1.close));
          ctx.lineTo(xAxis.convertToPixel(i + 1), yAxis.convertToPixel(r2.close));
          ctx.lineTo(xAxis.convertToPixel(i + 1), yAxis.convertToPixel(r2.down));
          ctx.lineTo(xAxis.convertToPixel(i), yAxis.convertToPixel(r1.down));
          ctx.closePath();
          ctx.fillStyle = dnColor;
          ctx.fill();
        }
      }
      return false;
    },
    calc: (dataList, indicator) => {
      const period = Math.max(2, Math.round(getParamNum(indicator, 'period', 10, 0)));
      const mult = Math.max(0.5, getParamNum(indicator, 'mult', 3, 1));
      const source = getParamStr(indicator, 'source', 'hl2');
      const atrSeries = calcAtr(dataList, period);
      const res: Array<{ up?: number; down?: number; st?: number; close?: number }> = [];

      let finalUpper = 0;
      let finalLower = 0;
      let trend = 1;

      for (let i = 0; i < dataList.length; i++) {
        const cur = dataList[i];
        const prev = i > 0 ? dataList[i - 1] : cur;
        const atr = atrSeries[i];
        if (atr === undefined) {
          res.push({});
          continue;
        }
        const basis = getBarPrice(cur, source);
        const basicUpper = basis + mult * atr;
        const basicLower = basis - mult * atr;

        if (i === period - 1) {
          finalUpper = basicUpper;
          finalLower = basicLower;
          trend = cur.close >= basis ? 1 : -1;
        } else {
          finalUpper =
            basicUpper < finalUpper || prev.close > finalUpper ? basicUpper : finalUpper;
          finalLower =
            basicLower > finalLower || prev.close < finalLower ? basicLower : finalLower;

          if (trend === 1 && cur.close < finalLower) trend = -1;
          else if (trend === -1 && cur.close > finalUpper) trend = 1;
        }

        res.push(
          trend === 1
            ? { up: Number(finalLower.toFixed(2)), st: Number(finalLower.toFixed(2)), close: cur.close }
            : { down: Number(finalUpper.toFixed(2)), st: Number(finalUpper.toFixed(2)), close: cur.close }
        );
      }
      return res;
    },
  });

  // ---------------------------------------------------------------------------
  // 9B. ALTRON OVERLAY — 15m ORB (2nd Consecutive Close), MTF Trend, Sniper Line, R1–R3/S1–S3
  // ---------------------------------------------------------------------------
  interface AltronKlinePoint {
    orH?: number;
    orL?: number;
    stUp?: number;
    stDn?: number;
    entry?: number;
    sl?: number;
    tp1?: number;
    tp2?: number;
    tp3?: number;
    tradeDir?: number;
    dayKey?: string;
    __markers?: AltronMarker[];
    __dayZones?: AltronConfluenceZone[];
  }

  registerIndicator<AltronKlinePoint>({
    name: 'ALTRON',
    shortName: 'Altron',
    series: 'price',
    precision: 2,
    shouldUpdate: shouldRecalcAndRedraw,
    figures: [
      { key: 'orH', title: 'ORB H: ', type: 'line', styles: () => ({ color: '#38BDF8', size: 2 }) },
      { key: 'orL', title: 'ORB L: ', type: 'line', styles: () => ({ color: '#F472B6', size: 2 }) },
      { key: 'stUp', title: 'Sniper↑: ', type: 'line', styles: () => ({ color: '#22C55E', size: 2 }) },
      { key: 'stDn', title: 'Sniper↓: ', type: 'line', styles: () => ({ color: '#EF4444', size: 2 }) },
      { key: 'entry', title: 'E: ', type: 'line', styles: () => ({ color: '#FFFFFF', size: 1 }) },
      { key: 'sl', title: 'SL: ', type: 'line', styles: () => ({ color: '#EF4444', size: 1 }) },
      { key: 'tp1', title: 'T1: ', type: 'line', styles: () => ({ color: '#4ADE80', size: 1 }) },
      { key: 'tp2', title: 'T2: ', type: 'line', styles: () => ({ color: '#4ADE80', size: 1 }) },
      { key: 'tp3', title: 'T3: ', type: 'line', styles: () => ({ color: '#4ADE80', size: 2 }) },
    ],
    calc: (dataList, indicator) => {
      const ext = indicator.extendData as
        | (IndicatorInstanceConfig & { __altronMtf?: AltronMtfBundle | null })
        | undefined;
      const bars: ChartOhlcvBar[] = dataList.map((b) => ({
        timestamp: b.timestamp,
        open: b.open,
        high: b.high,
        low: b.low,
        close: b.close,
        volume: b.volume ?? 0,
      }));
      const computed = computeAltronOverlay(bars, ext?.__altronMtf ?? null, ext?.params);
      const markersByIdx = new Map<number, AltronMarker[]>();
      for (const mk of computed.markers) {
        const list = markersByIdx.get(mk.barIndex);
        if (list) list.push(mk);
        else markersByIdx.set(mk.barIndex, [mk]);
      }
      const showZones = ext?.params?.showZones !== false;
      let prevDay = '';
      return computed.points.map((pt, idx) => {
        let dayZones: AltronConfluenceZone[] | undefined;
        if (showZones && pt.dayKey !== prevDay) {
          dayZones = computed.dayZonesByDay.get(pt.dayKey);
          prevDay = pt.dayKey;
        }
        return {
          orH: pt.orH ?? undefined,
          orL: pt.orL ?? undefined,
          stUp: pt.stUpLine ?? undefined,
          stDn: pt.stDnLine ?? undefined,
          entry: pt.entry ?? undefined,
          sl: pt.sl ?? undefined,
          tp1: pt.tp1 ?? undefined,
          tp2: pt.tp2 ?? undefined,
          tp3: pt.tp3 ?? undefined,
          tradeDir: pt.tradeDir,
          dayKey: pt.dayKey,
          __markers: markersByIdx.get(idx),
          ...(dayZones && dayZones.length > 0 ? { __dayZones: dayZones } : {}),
        };
      });
    },
    draw: (params) => {
      const { ctx, chart, indicator, xAxis, yAxis, bounding } = params;
      const results = indicator.result;
      if (!results || results.length === 0) return true;

      const range = chart.getVisibleRange();
      const from = Math.max(0, range.from - 2);
      const to = Math.min(results.length - 1, range.to + 2);

      const orHCol = getColor(indicator, 0, '#38BDF8');
      const orLCol = getColor(indicator, 1, '#F472B6');
      const stUpCol = getColor(indicator, 2, '#22C55E');
      const stDnCol = getColor(indicator, 3, '#EF4444');
      const lw = getLineWidth(indicator, 2);

      // Helper: draw linebr segments (breaks cleanly across undefined OR different trading days)
      const drawSteppedSeries = (
        key: 'orH' | 'orL' | 'stUp' | 'stDn' | 'entry' | 'sl' | 'tp1' | 'tp2' | 'tp3',
        color: string,
        lineWidth: number,
        breakOnDay: boolean,
        dashed?: number[]
      ) => {
        ctx.save();
        ctx.strokeStyle = color;
        ctx.lineWidth = lineWidth;
        if (dashed) ctx.setLineDash(dashed);
        let inPath = false;
        let prevDay = '';
        for (let i = from; i <= to; i++) {
          const row = results[i];
          const v = row?.[key];
          const day = row?.dayKey ?? '';
          if (typeof v !== 'number' || !Number.isFinite(v) || (breakOnDay && inPath && day !== prevDay)) {
            if (inPath) {
              ctx.stroke();
              inPath = false;
            }
          }
          if (typeof v === 'number' && Number.isFinite(v)) {
            const x = xAxis.convertToPixel(i);
            const y = yAxis.convertToPixel(v);
            if (!inPath) {
              ctx.beginPath();
              ctx.moveTo(x, y);
              inPath = true;
            } else {
              ctx.lineTo(x, y);
            }
            prevDay = day;
          }
        }
        if (inPath) ctx.stroke();
        ctx.restore();
      };

      // Subtle translucent ORB box tint per day
      ctx.save();
      let segStart = -1;
      let segDay = '';
      for (let i = from; i <= to + 1; i++) {
        const row = i <= to ? results[i] : undefined;
        const valid =
          row &&
          typeof row.orH === 'number' &&
          typeof row.orL === 'number' &&
          row.dayKey === segDay;
        if (!valid && segStart !== -1) {
          const endIdx = i - 1;
          const x1 = xAxis.convertToPixel(segStart);
          const x2 = xAxis.convertToPixel(endIdx);
          const rLast = results[endIdx];
          if (rLast?.orH !== undefined && rLast?.orL !== undefined && x2 >= x1) {
            const yTop = yAxis.convertToPixel(rLast.orH);
            const yBot = yAxis.convertToPixel(rLast.orL);
            ctx.fillStyle = 'rgba(56, 189, 248, 0.05)';
            ctx.fillRect(x1, yTop, Math.max(4, x2 - x1), Math.max(1, yBot - yTop));
          }
          segStart = -1;
        }
        if (
          row &&
          typeof row.orH === 'number' &&
          typeof row.orL === 'number' &&
          segStart === -1
        ) {
          segStart = i;
          segDay = row.dayKey ?? '';
        }
      }
      ctx.restore();

      // Draw translucent 27-level Confluence S/R bands per visible session
      ctx.save();
      let zDay = '';
      let zStart = -1;
      let zList: AltronConfluenceZone[] | undefined;
      const renderDayZones = (dStart: number, dEnd: number, zones: AltronConfluenceZone[]) => {
        const x1 = xAxis.convertToPixel(dStart);
        const x2 = xAxis.convertToPixel(dEnd);
        if (x2 < x1) return;
        for (const z of zones) {
          if (z.score < 2) continue;
          const yTop = yAxis.convertToPixel(z.zHi);
          const yBot = yAxis.convertToPixel(z.zLo);
          if (yBot < -40 || yTop > bounding.height + 40) continue;
          const bandH = Math.max(2, yBot - yTop);
          ctx.fillStyle = z.score >= 5 ? 'rgba(245, 158, 11, 0.13)' : 'rgba(56, 189, 248, 0.08)';
          ctx.fillRect(x1, yTop, Math.max(4, x2 - x1), bandH);
          ctx.strokeStyle = z.score >= 5 ? 'rgba(245, 158, 11, 0.45)' : 'rgba(56, 189, 248, 0.25)';
          ctx.lineWidth = z.score >= 5 ? 1 : 0.75;
          ctx.beginPath();
          ctx.moveTo(x1, (yTop + yBot) / 2);
          ctx.lineTo(x2, (yTop + yBot) / 2);
          ctx.stroke();
        }
      };
      for (let i = from; i <= to + 1; i++) {
        const row = i <= to ? results[i] : undefined;
        const dKey = row?.dayKey ?? '';
        if (zStart !== -1 && (i > to || dKey !== zDay)) {
          if (zList && zList.length > 0) renderDayZones(zStart, i - 1, zList);
          zStart = -1;
          zList = undefined;
        }
        if (row && dKey && dKey !== zDay) {
          zDay = dKey;
          zStart = i;
          // Look back if first bar of day is before visible `from`
          if (row.__dayZones) {
            zList = row.__dayZones;
          } else {
            for (let k = i; k >= 0; k--) {
              if (results[k]?.dayKey !== dKey) break;
              if (results[k]?.__dayZones) {
                zList = results[k].__dayZones;
                break;
              }
            }
          }
        }
      }
      ctx.restore();

      // Plot ORB H/L & Sniper Supertrend lines
      drawSteppedSeries('orH', orHCol, lw, true);
      drawSteppedSeries('orL', orLCol, lw, true);
      drawSteppedSeries('stUp', stUpCol, lw, false);
      drawSteppedSeries('stDn', stDnCol, lw, false);

      // Plot active trade levels (Entry, SL, T1, T2, T3)
      drawSteppedSeries('entry', '#E2E8F0', 1.2, true, [4, 3]);
      drawSteppedSeries('sl', '#EF4444', 1.4, true);
      drawSteppedSeries('tp1', 'rgba(74, 222, 128, 0.72)', 1.2, true);
      drawSteppedSeries('tp2', 'rgba(74, 222, 128, 0.86)', 1.4, true);
      drawSteppedSeries('tp3', '#4ADE80', 2.0, true);

      // Draw Armed triangles, BUY/SELL callouts, and R1/R2/R3/BE/SL markers
      ctx.save();
      ctx.textAlign = 'center';
      for (let i = from; i <= to; i++) {
        const list = results[i]?.__markers;
        if (!list || list.length === 0) continue;
        const x = xAxis.convertToPixel(i);
        if (x < -30 || x > bounding.width + 30) continue;

        let belowOffset = 0;
        let aboveOffset = 0;
        for (const mk of list) {
          const baseY = yAxis.convertToPixel(mk.price);
          if (mk.kind === 'ARMED_LONG' || mk.kind === 'ARMED_SHORT') {
            const triY = mk.below ? baseY + 12 + belowOffset : baseY - 12 - aboveOffset;
            ctx.fillStyle = mk.color;
            ctx.beginPath();
            if (mk.below) {
              ctx.moveTo(x, triY - 5);
              ctx.lineTo(x - 4.5, triY + 3);
              ctx.lineTo(x + 4.5, triY + 3);
              belowOffset += 12;
            } else {
              ctx.moveTo(x, triY + 5);
              ctx.lineTo(x - 4.5, triY - 3);
              ctx.lineTo(x + 4.5, triY - 3);
              aboveOffset += 12;
            }
            ctx.closePath();
            ctx.fill();
            continue;
          }

          const lines = mk.text.split('\n');
          const isSignal = mk.kind === 'BUY' || mk.kind === 'SELL';
          ctx.font = isSignal
            ? '700 10px ui-monospace, SFMono-Regular, Menlo, monospace'
            : '600 9.5px ui-monospace, SFMono-Regular, Menlo, monospace';
          const padX = isSignal ? 6 : 4;
          const padY = isSignal ? 4 : 2.5;
          const lineH = isSignal ? 12 : 11;
          const maxW = Math.max(...lines.map((l) => ctx.measureText(l).width));
          const boxW = maxW + padX * 2;
          const boxH = lines.length * lineH + padY * 2;
          const boxX = Math.max(4, Math.min(bounding.width - boxW - 4, x - boxW / 2));
          const boxY = mk.below
            ? baseY + 10 + belowOffset
            : baseY - 10 - boxH - aboveOffset;

          ctx.fillStyle = mk.color;
          ctx.beginPath();
          ctx.roundRect(boxX, boxY, boxW, boxH, 4);
          ctx.fill();

          ctx.fillStyle = '#FFFFFF';
          ctx.textBaseline = 'top';
          lines.forEach((ln, li) => {
            ctx.fillText(ln, boxX + boxW / 2, boxY + padY + li * lineH);
          });

          if (mk.below) belowOffset += boxH + 4;
          else aboveOffset += boxH + 4;
        }
      }
      ctx.restore();

      // Right-edge target & SL labels when a trade is open on the latest bar
      const last = results[results.length - 1];
      if (
        last &&
        last.tradeDir &&
        last.tradeDir !== 0 &&
        typeof last.entry === 'number' &&
        typeof last.sl === 'number'
      ) {
        const risk = Math.abs(last.entry - last.sl);
        const fmtRr = (tp: number) => (risk > 0 ? ` (1:${(Math.abs(tp - last.entry!) / risk).toFixed(1)})` : '');
        const names = last.tradeDir === 1 ? ['R1', 'R2', 'R3'] : ['S1', 'S2', 'S3'];
        const levels: Array<{ price?: number; text: string; bg: string }> = [
          {
            price: last.tp1,
            text: last.tp1 !== undefined ? `${names[0]} ${last.tp1.toFixed(1)}${fmtRr(last.tp1)}` : '',
            bg: '#14532D',
          },
          {
            price: last.tp2,
            text: last.tp2 !== undefined ? `${names[1]} ${last.tp2.toFixed(1)}${fmtRr(last.tp2)}` : '',
            bg: '#14532D',
          },
          {
            price: last.tp3,
            text: last.tp3 !== undefined ? `${names[2]} ${last.tp3.toFixed(1)}${fmtRr(last.tp3)}` : '',
            bg: '#14532D',
          },
          {
            price: last.sl,
            text: `SL ${last.sl.toFixed(1)}`,
            bg: '#7F1D1D',
          },
        ];

        ctx.save();
        ctx.font = '600 9.5px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.textAlign = 'right';
        ctx.textBaseline = 'middle';
        for (const lv of levels) {
          if (typeof lv.price !== 'number' || !lv.text) continue;
          const y = yAxis.convertToPixel(lv.price);
          if (y < 10 || y > bounding.height - 10) continue;
          const w = ctx.measureText(lv.text).width + 10;
          const h = 16;
          const rx = bounding.width - 6;
          ctx.fillStyle = lv.bg;
          ctx.beginPath();
          ctx.roundRect(rx - w, y - h / 2, w, h, 3);
          ctx.fill();
          ctx.fillStyle = '#FFFFFF';
          ctx.fillText(lv.text, rx - 5, y + 0.5);
        }
        ctx.restore();
      }

      return true;
    },
  });

  // ---------------------------------------------------------------------------
  // 10. ANCHORED VWAP + ±1σ / ±2σ STD-DEV BANDS
  // ---------------------------------------------------------------------------
  registerIndicator<{ vwap?: number; u1?: number; l1?: number; u2?: number; l2?: number }>({
    name: 'VWAP',
    shortName: 'AVWAP',
    series: 'price',
    precision: 2,
    shouldUpdate: shouldRecalcAndRedraw,
    figures: [
      {
        key: 'vwap',
        title: 'VWAP: ',
        type: 'line',
        styles: ({ indicator }) => ({
          color: getColor(indicator, 0, '#F59E0B'),
          size: getLineWidth(indicator, 1.8),
        }),
      },
      {
        key: 'u1',
        title: '+1σ: ',
        type: 'line',
        styles: ({ indicator }) => ({
          color: getColor(indicator, 1, 'rgba(245,158,11,0.55)'),
          size: 1,
          style: 'dashed',
        }),
      },
      {
        key: 'l1',
        title: '-1σ: ',
        type: 'line',
        styles: ({ indicator }) => ({
          color: getColor(indicator, 1, 'rgba(245,158,11,0.55)'),
          size: 1,
          style: 'dashed',
        }),
      },
      {
        key: 'u2',
        title: '+2σ: ',
        type: 'line',
        styles: ({ indicator }) => ({
          color: getColor(indicator, 2, 'rgba(245,158,11,0.35)'),
          size: 1,
          style: 'dashed',
        }),
      },
      {
        key: 'l2',
        title: '-2σ: ',
        type: 'line',
        styles: ({ indicator }) => ({
          color: getColor(indicator, 2, 'rgba(245,158,11,0.35)'),
          size: 1,
          style: 'dashed',
        }),
      },
    ],
    draw: (params) => {
      if (getParamBool(params.indicator, 'showBands', true)) {
        drawChannelFill(
          params,
          'u1',
          'l1',
          hexToRgba(getColor(params.indicator, 0, '#F59E0B'), 0.06)
        );
      }
      return false;
    },
    calc: (dataList, indicator) => {
      if (dataList.length === 0) return [];
      const anchorMode = getParamStr(indicator, 'anchorMode', 'ALL');
      const showBands = getParamBool(indicator, 'showBands', true);
      const mult1 = getParamNum(indicator, 'bandMult1', 1);
      const mult2 = getParamNum(indicator, 'bandMult2', 2);

      let anchorIdx = 0;
      if (anchorMode === 'LAST_60') {
        anchorIdx = Math.max(0, dataList.length - 60);
      } else if (anchorMode === 'YTD') {
        const latestYear = new Date(dataList[dataList.length - 1].timestamp).getUTCFullYear();
        const found = dataList.findIndex((b) => new Date(b.timestamp).getUTCFullYear() === latestYear);
        anchorIdx = found >= 0 ? found : 0;
      } else if (anchorMode === 'HIGH_52W') {
        const start = Math.max(0, dataList.length - 252);
        let maxH = -Infinity;
        for (let i = start; i < dataList.length; i++) {
          if (dataList[i].high > maxH) {
            maxH = dataList[i].high;
            anchorIdx = i;
          }
        }
      } else if (anchorMode === 'LOW_52W') {
        const start = Math.max(0, dataList.length - 252);
        let minL = Infinity;
        for (let i = start; i < dataList.length; i++) {
          if (dataList[i].low < minL) {
            minL = dataList[i].low;
            anchorIdx = i;
          }
        }
      }

      let cumPV = 0;
      let cumPV2 = 0;
      let cumVol = 0;

      return dataList.map((d, i) => {
        if (i < anchorIdx) return {};
        const tp = (d.high + d.low + d.close) / 3;
        const vol = d.volume && d.volume > 0 ? d.volume : 1;
        cumPV += tp * vol;
        cumPV2 += tp * tp * vol;
        cumVol += vol;
        const vwap = cumPV / cumVol;
        if (!showBands) {
          return { vwap: Number(vwap.toFixed(2)) };
        }
        const variance = Math.max(0, cumPV2 / cumVol - vwap * vwap);
        const sd = Math.sqrt(variance);
        return {
          vwap: Number(vwap.toFixed(2)),
          ...(mult1 > 0 ? { u1: Number((vwap + mult1 * sd).toFixed(2)), l1: Number((vwap - mult1 * sd).toFixed(2)) } : {}),
          ...(mult2 > 0 ? { u2: Number((vwap + mult2 * sd).toFixed(2)), l2: Number((vwap - mult2 * sd).toFixed(2)) } : {}),
        };
      });
    },
  });

  // ---------------------------------------------------------------------------
  // 11. ICHIMOKU CLOUD (Shaded Kumo Cloud + Chikou Span + Customizable Periods)
  // ---------------------------------------------------------------------------
  registerIndicator<{
    tenkan?: number;
    kijun?: number;
    spanA?: number;
    spanB?: number;
    chikou?: number;
  }>({
    name: 'ICHIMOKU',
    shortName: 'ICHI',
    series: 'price',
    precision: 2,
    calcParams: [9, 26, 52, 26],
    shouldUpdate: shouldRecalcAndRedraw,
    figures: [
      {
        key: 'tenkan',
        title: 'Tenkan: ',
        type: 'line',
        styles: ({ indicator }) => ({ color: getColor(indicator, 0, '#38BDF8'), size: 1.2 }),
      },
      {
        key: 'kijun',
        title: 'Kijun: ',
        type: 'line',
        styles: ({ indicator }) => ({ color: getColor(indicator, 1, '#F43F5E'), size: 1.3 }),
      },
      {
        key: 'spanA',
        title: 'SpanA: ',
        type: 'line',
        styles: ({ indicator }) => ({
          color: hexToRgba(getColor(indicator, 2, '#10B981'), 0.78),
          size: 1,
        }),
      },
      {
        key: 'spanB',
        title: 'SpanB: ',
        type: 'line',
        styles: ({ indicator }) => ({
          color: hexToRgba(getColor(indicator, 3, '#EF4444'), 0.78),
          size: 1,
        }),
      },
      {
        key: 'chikou',
        title: 'Chikou: ',
        type: 'line',
        styles: ({ indicator }) => ({
          color: hexToRgba(getColor(indicator, 4, '#A78BFA'), 0.65),
          size: 1.1,
          style: 'dashed',
        }),
      },
    ],
    draw: (params) => {
      if (!getParamBool(params.indicator, 'showCloud', true)) return false;
      const { ctx, chart, indicator, xAxis, yAxis } = params;
      const range = chart.getVisibleRange();
      const from = Math.max(0, range.from - 1);
      const to = Math.min(indicator.result.length - 1, range.to + 1);
      const bullFill = hexToRgba(getColor(indicator, 2, '#10B981'), 0.13);
      const bearFill = hexToRgba(getColor(indicator, 3, '#EF4444'), 0.13);

      for (let i = from; i < to; i++) {
        const r1 = indicator.result[i];
        const r2 = indicator.result[i + 1];
        if (
          r1?.spanA === undefined ||
          r1?.spanB === undefined ||
          r2?.spanA === undefined ||
          r2?.spanB === undefined
        ) {
          continue;
        }
        const x1 = xAxis.convertToPixel(i);
        const x2 = xAxis.convertToPixel(i + 1);
        const a1 = yAxis.convertToPixel(r1.spanA);
        const b1 = yAxis.convertToPixel(r1.spanB);
        const a2 = yAxis.convertToPixel(r2.spanA);
        const b2 = yAxis.convertToPixel(r2.spanB);

        ctx.beginPath();
        ctx.moveTo(x1, a1);
        ctx.lineTo(x2, a2);
        ctx.lineTo(x2, b2);
        ctx.lineTo(x1, b1);
        ctx.closePath();
        ctx.fillStyle = r1.spanA >= r1.spanB ? bullFill : bearFill;
        ctx.fill();
      }
      return false;
    },
    calc: (dataList, indicator) => {
      const tLen = Math.max(2, Math.round(getParamNum(indicator, 'tenkan', 9, 0)));
      const kLen = Math.max(3, Math.round(getParamNum(indicator, 'kijun', 26, 1)));
      const bLen = Math.max(5, Math.round(getParamNum(indicator, 'senkouB', 52, 2)));
      const disp = Math.max(1, Math.round(getParamNum(indicator, 'displacement', 26, 3)));
      const showChikou = getParamBool(indicator, 'showChikou', true);

      const midHL = (idx: number, len: number): number | undefined => {
        if (idx < len - 1) return undefined;
        let hi = -Infinity;
        let lo = Infinity;
        for (let k = idx - len + 1; k <= idx; k++) {
          if (dataList[k].high > hi) hi = dataList[k].high;
          if (dataList[k].low < lo) lo = dataList[k].low;
        }
        return Number(((hi + lo) / 2).toFixed(2));
      };

      const tenkans = dataList.map((_, i) => midHL(i, tLen));
      const kijuns = dataList.map((_, i) => midHL(i, kLen));
      const rawSpanBs = dataList.map((_, i) => midHL(i, bLen));

      return dataList.map((_, i) => {
        const srcIdx = i - disp;
        let spanA: number | undefined;
        let spanB: number | undefined;
        if (srcIdx >= 0 && tenkans[srcIdx] !== undefined && kijuns[srcIdx] !== undefined) {
          spanA = Number(((tenkans[srcIdx]! + kijuns[srcIdx]!) / 2).toFixed(2));
        }
        if (srcIdx >= 0 && rawSpanBs[srcIdx] !== undefined) {
          spanB = rawSpanBs[srcIdx];
        }
        const chikouIdx = i + disp;
        const chikou =
          showChikou && chikouIdx < dataList.length
            ? Number(dataList[chikouIdx].close.toFixed(2))
            : undefined;
        return {
          tenkan: tenkans[i],
          kijun: kijuns[i],
          spanA,
          spanB,
          chikou,
        };
      });
    },
  });

  // ---------------------------------------------------------------------------
  // 12. CPR & PIVOT POINTS (Standard / Camarilla / Fibonacci)
  // ---------------------------------------------------------------------------
  registerIndicator<{ pivot?: number; r1?: number; s1?: number }, unknown, IndicatorInstanceConfig>({
    name: 'CPR_PIVOTS',
    shortName: 'CPR',
    series: 'price',
    precision: 2,
    shouldUpdate: shouldRecalcAndRedraw,
    figures: [
      { key: 'pivot', title: 'P: ', type: 'circle', styles: () => ({ color: 'transparent' }) },
      { key: 'r1', title: 'R1: ', type: 'circle', styles: () => ({ color: 'transparent' }) },
      { key: 's1', title: 'S1: ', type: 'circle', styles: () => ({ color: 'transparent' }) },
    ],
    draw: (params) => {
      const { ctx, chart, indicator, bounding, xAxis, yAxis } = params;
      const dataList = chart.getDataList();
      if (dataList.length < 4) return true;

      const formula = getParamStr(indicator, 'formula', 'STANDARD');
      const timeframe = getParamStr(indicator, 'timeframe', 'AUTO');
      const showCpr = getParamBool(indicator, 'showCpr', true);
      const showExtended = getParamBool(indicator, 'showMidPivots', false);

      const pColor = getColor(indicator, 0, '#F59E0B');
      const rColor = getColor(indicator, 1, '#EF4444');
      const sColor = getColor(indicator, 2, '#10B981');

      const periods = computePivotPeriods(dataList, timeframe, formula);
      if (periods.length === 0) return true;

      const vis = chart.getVisibleRange();
      const visFrom = Math.max(0, vis.from - 2);
      const visTo = Math.min(dataList.length - 1, vis.to + 2);

      // Draw up to last 8 visible pivot periods for crystal readability
      const visiblePeriods = periods.filter((pr) => pr.endIdx >= visFrom && pr.startIdx <= visTo).slice(-8);

      const drawSeg = (x1: number, x2: number, price: number, color: string, width = 1, dashed: number[] = []) => {
        const y = yAxis.convertToPixel(price);
        if (!Number.isFinite(y) || y < 0 || y > bounding.height) return;
        ctx.save();
        ctx.beginPath();
        ctx.setLineDash(dashed);
        ctx.strokeStyle = color;
        ctx.lineWidth = width;
        ctx.moveTo(x1, y);
        ctx.lineTo(x2, y);
        ctx.stroke();
        ctx.restore();
      };

      const drawLabel = (x: number, price: number, text: string, color: string) => {
        const y = yAxis.convertToPixel(price);
        if (!Number.isFinite(y) || y < 8 || y > bounding.height - 6) return;
        ctx.save();
        ctx.font = '600 9.5px "JetBrains Mono", monospace';
        ctx.fillStyle = color;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'bottom';
        ctx.fillText(text, Math.min(bounding.width - 54, x + 4), y - 2);
        ctx.restore();
      };

      visiblePeriods.forEach((pr, idx) => {
        const isLast = idx === visiblePeriods.length - 1;
        const x1 = Math.max(0, xAxis.convertToPixel(pr.startIdx));
        const x2 = isLast
          ? bounding.width
          : Math.min(bounding.width, xAxis.convertToPixel(pr.endIdx));
        if (x2 <= x1) return;

        // Shaded CPR box (TC to BC)
        if (showCpr && formula === 'STANDARD') {
          const yTc = yAxis.convertToPixel(pr.tc);
          const yBc = yAxis.convertToPixel(pr.bc);
          if (Number.isFinite(yTc) && Number.isFinite(yBc)) {
            const top = Math.min(yTc, yBc);
            const h = Math.max(1.5, Math.abs(yBc - yTc));
            ctx.fillStyle = hexToRgba(pColor, 0.12);
            ctx.fillRect(x1, top, x2 - x1, h);
            drawSeg(x1, x2, pr.tc, hexToRgba(pColor, 0.7), 1, [2, 2]);
            drawSeg(x1, x2, pr.bc, hexToRgba(pColor, 0.7), 1, [2, 2]);
          }
        }

        drawSeg(x1, x2, pr.p, pColor, 1.4, []);
        drawSeg(x1, x2, pr.r1, rColor, 1.1, [4, 3]);
        drawSeg(x1, x2, pr.r2, hexToRgba(rColor, 0.72), 1, [2, 3]);
        drawSeg(x1, x2, pr.s1, sColor, 1.1, [4, 3]);
        drawSeg(x1, x2, pr.s2, hexToRgba(sColor, 0.72), 1, [2, 3]);
        if (showExtended) {
          drawSeg(x1, x2, pr.r3, hexToRgba(rColor, 0.5), 1, [2, 4]);
          drawSeg(x1, x2, pr.s3, hexToRgba(sColor, 0.5), 1, [2, 4]);
        }

        if (isLast) {
          const labelX = Math.max(x1, bounding.width - 78);
          drawLabel(labelX, pr.p, `P ${pr.p.toFixed(1)}`, pColor);
          drawLabel(labelX, pr.r1, `R1 ${pr.r1.toFixed(1)}`, rColor);
          drawLabel(labelX, pr.r2, `R2 ${pr.r2.toFixed(1)}`, rColor);
          drawLabel(labelX, pr.s1, `S1 ${pr.s1.toFixed(1)}`, sColor);
          drawLabel(labelX, pr.s2, `S2 ${pr.s2.toFixed(1)}`, sColor);
          if (showExtended) {
            drawLabel(labelX, pr.r3, `R3 ${pr.r3.toFixed(1)}`, rColor);
            drawLabel(labelX, pr.s3, `S3 ${pr.s3.toFixed(1)}`, sColor);
          }
        }
      });

      return true;
    },
    calc: (dataList, indicator) => {
      const formula = getParamStr(indicator, 'formula', 'STANDARD');
      const timeframe = getParamStr(indicator, 'timeframe', 'AUTO');
      const periods = computePivotPeriods(dataList, timeframe, formula);
      const out: Array<{ pivot?: number; r1?: number; s1?: number }> = new Array(dataList.length).fill({});
      for (const pr of periods) {
        for (let i = pr.startIdx; i <= pr.endIdx; i++) {
          out[i] = {
            pivot: Number(pr.p.toFixed(2)),
            r1: Number(pr.r1.toFixed(2)),
            s1: Number(pr.s1.toFixed(2)),
          };
        }
      }
      return out;
    },
  });

  // ---------------------------------------------------------------------------
  // 13. PARABOLIC SAR (Customizable AF step / maxStep)
  // ---------------------------------------------------------------------------
  registerIndicator<{ bull?: number; bear?: number }>({
    name: 'SAR',
    shortName: 'PSAR',
    series: 'price',
    precision: 2,
    calcParams: [0.02, 0.2],
    shouldUpdate: shouldRecalcAndRedraw,
    figures: [
      {
        key: 'bull',
        title: 'SAR+: ',
        type: 'circle',
        styles: ({ indicator }) => ({ color: getColor(indicator, 0, '#38BDF8') }),
      },
      {
        key: 'bear',
        title: 'SAR-: ',
        type: 'circle',
        styles: ({ indicator }) => ({ color: getColor(indicator, 1, '#F43F5E') }),
      },
    ],
    calc: (dataList, indicator) => {
      if (dataList.length < 2) return [];
      const step = Math.max(0.002, getParamNum(indicator, 'step', 0.02, 0));
      const maxStep = Math.max(step, getParamNum(indicator, 'maxStep', 0.2, 1));
      const res: Array<{ bull?: number; bear?: number }> = [{}];

      let isUp = dataList[1].close >= dataList[0].close;
      let af = step;
      let ep = isUp ? dataList[1].high : dataList[1].low;
      let sar = isUp ? dataList[0].low : dataList[0].high;

      for (let i = 1; i < dataList.length; i++) {
        const d = dataList[i];
        const prev = dataList[i - 1];
        if (i > 1) {
          sar = sar + af * (ep - sar);
          if (isUp) {
            sar = Math.min(sar, prev.low, i > 2 ? dataList[i - 2].low : prev.low);
            if (d.low < sar) {
              isUp = false;
              sar = ep;
              ep = d.low;
              af = step;
            } else {
              if (d.high > ep) {
                ep = d.high;
                af = Math.min(maxStep, af + step);
              }
            }
          } else {
            sar = Math.max(sar, prev.high, i > 2 ? dataList[i - 2].high : prev.high);
            if (d.high > sar) {
              isUp = true;
              sar = ep;
              ep = d.high;
              af = step;
            } else {
              if (d.low < ep) {
                ep = d.low;
                af = Math.min(maxStep, af + step);
              }
            }
          }
        }
        res.push(
          isUp ? { bull: Number(sar.toFixed(2)) } : { bear: Number(sar.toFixed(2)) }
        );
      }
      return res;
    },
  });

  // ---------------------------------------------------------------------------
  // 14. BULL & BEAR INDEX (BBI)
  // ---------------------------------------------------------------------------
  registerIndicator<{ bbi?: number }>({
    name: 'BBI',
    shortName: 'BBI',
    series: 'price',
    precision: 2,
    calcParams: [3, 6, 12, 24],
    shouldUpdate: shouldRecalcAndRedraw,
    figures: [
      {
        key: 'bbi',
        title: 'BBI: ',
        type: 'line',
        styles: ({ indicator }) => ({
          color: getColor(indicator, 0, '#FBBF24'),
          size: getLineWidth(indicator, 1.6),
        }),
      },
    ],
    calc: (dataList, indicator) => {
      const closes = dataList.map((d) => d.close);
      const s1 = calcSma(closes, getParamNum(indicator, 'p1', 3, 0));
      const s2 = calcSma(closes, getParamNum(indicator, 'p2', 6, 1));
      const s3 = calcSma(closes, getParamNum(indicator, 'p3', 12, 2));
      const s4 = calcSma(closes, getParamNum(indicator, 'p4', 24, 3));
      return dataList.map((_, i) => {
        if (s1[i] === undefined || s2[i] === undefined || s3[i] === undefined || s4[i] === undefined) {
          return {};
        }
        return { bbi: Number(((s1[i]! + s2[i]! + s3[i]! + s4[i]!) / 4).toFixed(2)) };
      });
    },
  });

  // ---------------------------------------------------------------------------
  // 15. MANSFIELD RS VS NIFTY 50 (with Signal MA + Baseline)
  // ---------------------------------------------------------------------------
  registerIndicator<{ rs?: number; sig?: number; zero?: number }>({
    name: 'RS_NIFTY',
    shortName: 'RS vs NIFTY50',
    precision: 2,
    calcParams: [52, 10],
    shouldUpdate: shouldRecalcAndRedraw,
    figures: [
      {
        key: 'rs',
        title: 'RS: ',
        type: 'bar',
        baseValue: 0,
        styles: ({ indicator, data }) => {
          const val = data.current?.rs ?? 0;
          return {
            color:
              val >= 0
                ? hexToRgba(getColor(indicator, 0, '#10B981'), 0.72)
                : hexToRgba(getColor(indicator, 1, '#EF4444'), 0.72),
          };
        },
      },
      {
        key: 'sig',
        title: 'RS MA: ',
        type: 'line',
        styles: ({ indicator }) => ({
          color: getColor(indicator, 2, '#38BDF8'),
          size: 1.4,
        }),
      },
      {
        key: 'zero',
        title: '',
        type: 'line',
        styles: () => ({ color: '#64748B', style: 'dashed', size: 1 }),
      },
    ],
    calc: (dataList, indicator) => {
      const lookback = Math.max(10, Math.round(getParamNum(indicator, 'lookback', 52, 0)));
      const signalMa = Math.max(0, Math.round(getParamNum(indicator, 'signalMa', 10, 1)));
      const showZero = getParamBool(indicator, 'showZero', true);

      const rawRatios: Array<number | null> = dataList.map((bar) => {
        const ext = bar as ExtendedKLineBar;
        if (typeof ext.niftyClose === 'number' && ext.niftyClose > 0 && bar.close > 0) {
          return (bar.close / ext.niftyClose) * 100;
        }
        return null;
      });

      const rsValues = rawRatios.map((r, i) => {
        if (r === null) return undefined;
        const start = Math.max(0, i - lookback + 1);
        let sum = 0;
        let cnt = 0;
        for (let k = start; k <= i; k++) {
          const v = rawRatios[k];
          if (v !== null) {
            sum += v;
            cnt += 1;
          }
        }
        const avg = cnt > 0 ? sum / cnt : r;
        return avg > 0 ? Number((((r / avg) - 1) * 100).toFixed(2)) : 0;
      });

      const sigValues = signalMa > 1 ? calcSma(rsValues, signalMa) : [];
      return dataList.map((_, i) => ({
        ...(rsValues[i] !== undefined ? { rs: rsValues[i] } : {}),
        ...(signalMa > 1 && sigValues[i] !== undefined ? { sig: Number(sigValues[i]!.toFixed(2)) } : {}),
        ...(showZero ? { zero: 0 } : {}),
      }));
    },
  });

  // ---------------------------------------------------------------------------
  // 16. COMPARE SYMBOL OVERLAY (%)
  // ---------------------------------------------------------------------------
  registerIndicator<{ stockPct?: number; comparePct?: number; zero?: number }>({
    name: 'COMPARE_SYM',
    shortName: 'COMPARE (%)',
    precision: 2,
    shouldUpdate: shouldRecalcAndRedraw,
    figures: [
      {
        key: 'stockPct',
        title: 'Stock %: ',
        type: 'line',
        styles: ({ indicator }) => ({ color: getColor(indicator, 0, '#10B981'), size: 1.8 }),
      },
      {
        key: 'comparePct',
        title: 'Bench %: ',
        type: 'line',
        styles: ({ indicator }) => ({ color: getColor(indicator, 1, '#F59E0B'), size: 1.8 }),
      },
      {
        key: 'zero',
        title: '',
        type: 'line',
        styles: () => ({ color: '#64748B', style: 'dashed', size: 1 }),
      },
    ],
    calc: (dataList, indicator) => {
      const showZero = getParamBool(indicator, 'showZero', true);
      let baseStock: number | null = null;
      let baseCompare: number | null = null;
      return dataList.map((bar) => {
        const ext = bar as ExtendedKLineBar;
        const compVal =
          typeof ext.compareClose === 'number' && ext.compareClose > 0
            ? ext.compareClose
            : typeof ext.niftyClose === 'number' && ext.niftyClose > 0
            ? ext.niftyClose
            : null;
        if (baseStock === null && bar.close > 0) baseStock = bar.close;
        if (baseCompare === null && compVal !== null) baseCompare = compVal;
        return {
          stockPct:
            baseStock && bar.close > 0
              ? Number((((bar.close - baseStock) / baseStock) * 100).toFixed(2))
              : undefined,
          comparePct:
            baseCompare && compVal !== null
              ? Number((((compVal - baseCompare) / baseCompare) * 100).toFixed(2))
              : undefined,
          ...(showZero ? { zero: 0 } : {}),
        };
      });
    },
  });

  // ---------------------------------------------------------------------------
  // 17. RSI (Customizable Length, Source, MA Smoothing, Overbought/Oversold Zones)
  // ---------------------------------------------------------------------------
  registerIndicator<{ rsi?: number; ma?: number }>({
    name: 'RSI',
    shortName: 'RSI',
    precision: 2,
    calcParams: [14, 9],
    minValue: 0,
    maxValue: 100,
    shouldUpdate: shouldRecalcAndRedraw,
    figures: [
      {
        key: 'rsi',
        title: 'RSI: ',
        type: 'line',
        styles: ({ indicator }) => ({
          color: getColor(indicator, 0, '#A78BFA'),
          size: getLineWidth(indicator, 1.7),
        }),
      },
      {
        key: 'ma',
        title: 'MA: ',
        type: 'line',
        styles: ({ indicator }) => ({
          color: getColor(indicator, 1, '#F59E0B'),
          size: 1.2,
        }),
      },
    ],
    draw: (params) =>
      drawOscillatorLevelsAndZones(params, 'rsi', {
        showLevels: true,
        overbought: 70,
        midline: 50,
        oversold: 30,
        shadeZones: true,
        highlightBreach: true,
      }),
    calc: (dataList, indicator) => {
      const period = Math.max(2, Math.round(getParamNum(indicator, 'period', 14, 0)));
      const source = getParamStr(indicator, 'source', 'close');
      const maType = getParamStr(indicator, 'maType', 'EMA');
      const maPeriod = Math.max(2, Math.round(getParamNum(indicator, 'maPeriod', 9, 1)));
      const prices = dataList.map((d) => getBarPrice(d, source));
      const rsis = calcRsi(prices, period);
      const maSeries =
        maType === 'SMA'
          ? calcSma(rsis, maPeriod)
          : maType === 'EMA'
          ? calcEma(rsis, maPeriod)
          : [];

      return dataList.map((_, i) => ({
        ...(rsis[i] !== undefined ? { rsi: Number(rsis[i]!.toFixed(2)) } : {}),
        ...(maType !== 'NONE' && maSeries[i] !== undefined
          ? { ma: Number(maSeries[i]!.toFixed(2)) }
          : {}),
      }));
    },
  });

  // ---------------------------------------------------------------------------
  // 18. STOCHASTIC RSI
  // ---------------------------------------------------------------------------
  registerIndicator<{ k?: number; d?: number }>({
    name: 'STOCH_RSI',
    shortName: 'StochRSI',
    precision: 2,
    calcParams: [14, 14, 3, 3],
    minValue: 0,
    maxValue: 100,
    shouldUpdate: shouldRecalcAndRedraw,
    figures: [
      {
        key: 'k',
        title: '%K: ',
        type: 'line',
        styles: ({ indicator }) => ({
          color: getColor(indicator, 0, '#38BDF8'),
          size: getLineWidth(indicator, 1.5),
        }),
      },
      {
        key: 'd',
        title: '%D: ',
        type: 'line',
        styles: ({ indicator }) => ({
          color: getColor(indicator, 1, '#F59E0B'),
          size: 1.3,
        }),
      },
    ],
    draw: (params) =>
      drawOscillatorLevelsAndZones(params, 'k', {
        showLevels: true,
        overbought: 80,
        midline: 50,
        oversold: 20,
        shadeZones: true,
        highlightBreach: false,
      }),
    calc: (dataList, indicator) => {
      const rsiLen = Math.max(2, Math.round(getParamNum(indicator, 'rsiPeriod', 14, 0)));
      const stochLen = Math.max(2, Math.round(getParamNum(indicator, 'stochPeriod', 14, 1)));
      const kSmooth = Math.max(1, Math.round(getParamNum(indicator, 'kSmooth', 3, 2)));
      const dSmooth = Math.max(1, Math.round(getParamNum(indicator, 'dSmooth', 3, 3)));
      const source = getParamStr(indicator, 'source', 'close');

      const prices = dataList.map((d) => getBarPrice(d, source));
      const rsis = calcRsi(prices, rsiLen);
      const rawStoch: Array<number | undefined> = new Array(dataList.length).fill(undefined);

      for (let i = 0; i < rsis.length; i++) {
        if (rsis[i] === undefined || i < stochLen - 1) continue;
        let lo = Infinity;
        let hi = -Infinity;
        let valid = true;
        for (let k = i - stochLen + 1; k <= i; k++) {
          const rv = rsis[k];
          if (rv === undefined) {
            valid = false;
            break;
          }
          if (rv < lo) lo = rv;
          if (rv > hi) hi = rv;
        }
        if (!valid) continue;
        rawStoch[i] = hi === lo ? 50 : ((rsis[i]! - lo) / (hi - lo)) * 100;
      }

      const kSeries = calcSma(rawStoch, kSmooth);
      const dSeries = calcSma(kSeries, dSmooth);
      return dataList.map((_, i) => ({
        ...(kSeries[i] !== undefined ? { k: Number(kSeries[i]!.toFixed(2)) } : {}),
        ...(dSeries[i] !== undefined ? { d: Number(dSeries[i]!.toFixed(2)) } : {}),
      }));
    },
  });

  // ---------------------------------------------------------------------------
  // 19. MACD (Customizable Fast/Slow/Signal, EMA/SMA, Source, 4-Color Histogram)
  // ---------------------------------------------------------------------------
  registerIndicator<{ dif?: number; dea?: number; macd?: number }>({
    name: 'MACD',
    shortName: 'MACD',
    precision: 2,
    calcParams: [12, 26, 9],
    shouldUpdate: shouldRecalcAndRedraw,
    figures: [
      {
        key: 'macd',
        title: 'Hist: ',
        type: 'bar',
        baseValue: 0,
        styles: ({ indicator, data }) => {
          const cur = data.current?.macd ?? 0;
          const prev = data.prev?.macd ?? 0;
          const fourColor = getParamBool(indicator, 'fourColor', true);
          if (!fourColor) {
            return { color: cur >= 0 ? 'rgba(16,185,129,0.75)' : 'rgba(239,68,68,0.75)' };
          }
          if (cur >= 0) {
            return { color: cur >= prev ? '#10B981' : 'rgba(16, 185, 129, 0.38)' };
          }
          return { color: cur <= prev ? '#EF4444' : 'rgba(239, 68, 68, 0.38)' };
        },
      },
      {
        key: 'dif',
        title: 'MACD: ',
        type: 'line',
        styles: ({ indicator }) => ({
          color: getColor(indicator, 0, '#38BDF8'),
          size: getLineWidth(indicator, 1.5),
        }),
      },
      {
        key: 'dea',
        title: 'Signal: ',
        type: 'line',
        styles: ({ indicator }) => ({
          color: getColor(indicator, 1, '#F59E0B'),
          size: getLineWidth(indicator, 1.4),
        }),
      },
    ],
    calc: (dataList, indicator) => {
      const fast = Math.max(2, Math.round(getParamNum(indicator, 'fast', 12, 0)));
      const slow = Math.max(fast + 1, Math.round(getParamNum(indicator, 'slow', 26, 1)));
      const sig = Math.max(2, Math.round(getParamNum(indicator, 'signal', 9, 2)));
      const maType = getParamStr(indicator, 'maType', 'EMA');
      const source = getParamStr(indicator, 'source', 'close');

      const prices = dataList.map((d) => getBarPrice(d, source));
      const fSeries = maType === 'SMA' ? calcSma(prices, fast) : calcEma(prices, fast);
      const sSeries = maType === 'SMA' ? calcSma(prices, slow) : calcEma(prices, slow);
      const difs = prices.map((_, i) =>
        fSeries[i] !== undefined && sSeries[i] !== undefined ? fSeries[i]! - sSeries[i]! : undefined
      );
      const deas = maType === 'SMA' ? calcSma(difs, sig) : calcEma(difs, sig);

      return dataList.map((_, i) => {
        if (difs[i] === undefined) return {};
        const dif = difs[i]!;
        const dea = deas[i];
        const macd = dea !== undefined ? dif - dea : undefined;
        return {
          dif: Number(dif.toFixed(2)),
          ...(dea !== undefined ? { dea: Number(dea.toFixed(2)) } : {}),
          ...(macd !== undefined ? { macd: Number(macd.toFixed(2)) } : {}),
        };
      });
    },
  });

  // ---------------------------------------------------------------------------
  // 20. TTM SQUEEZE & MOMENTUM HISTOGRAM
  // ---------------------------------------------------------------------------
  registerIndicator<{ mom?: number; sqz?: number }>({
    name: 'TTM_SQUEEZE',
    shortName: 'SQZ',
    precision: 2,
    calcParams: [20, 2, 20, 1.5, 20],
    shouldUpdate: shouldRecalcAndRedraw,
    figures: [
      {
        key: 'mom',
        title: 'Mom: ',
        type: 'bar',
        baseValue: 0,
        styles: ({ indicator, data }) => {
          const cur = data.current?.mom ?? 0;
          const prev = data.prev?.mom ?? 0;
          const upColor = getColor(indicator, 0, '#22D3EE');
          if (cur >= 0) {
            return { color: cur >= prev ? upColor : hexToRgba(upColor, 0.42) };
          }
          return { color: cur <= prev ? '#EF4444' : 'rgba(239, 68, 68, 0.42)' };
        },
      },
    ],
    draw: (params) => {
      const { ctx, chart, indicator, xAxis, yAxis, bounding } = params;
      const yZero = yAxis.convertToPixel(0);
      if (!Number.isFinite(yZero) || yZero < 0 || yZero > bounding.height) return false;

      // Zero baseline
      ctx.save();
      ctx.beginPath();
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.35)';
      ctx.lineWidth = 1;
      ctx.moveTo(0, yZero);
      ctx.lineTo(bounding.width, yZero);
      ctx.stroke();

      const onColor = getColor(indicator, 1, '#EF4444');
      const offColor = getColor(indicator, 2, '#10B981');
      const vis = chart.getVisibleRange();
      const from = Math.max(0, vis.from - 1);
      const to = Math.min(indicator.result.length - 1, vis.to + 1);
      for (let i = from; i <= to; i++) {
        const sqz = indicator.result[i]?.sqz;
        if (sqz === undefined) continue;
        const x = xAxis.convertToPixel(i);
        ctx.beginPath();
        ctx.arc(x, yZero, 2.5, 0, Math.PI * 2);
        ctx.fillStyle = sqz === 1 ? onColor : offColor;
        ctx.fill();
      }
      ctx.restore();
      return false;
    },
    calc: (dataList, indicator) => {
      const bbP = Math.max(5, Math.round(getParamNum(indicator, 'bbPeriod', 20, 0)));
      const bbM = Math.max(0.5, getParamNum(indicator, 'bbMult', 2, 1));
      const kcP = Math.max(5, Math.round(getParamNum(indicator, 'kcPeriod', 20, 2)));
      const kcM = Math.max(0.5, getParamNum(indicator, 'kcMult', 1.5, 3));
      const momP = Math.max(5, Math.round(getParamNum(indicator, 'momPeriod', 20, 4)));

      const closes = dataList.map((d) => d.close);
      const bbBasis = calcSma(closes, bbP);
      const kcBasis = calcSma(closes, kcP);
      const atr = calcAtr(dataList, kcP);

      // Value = close - avg(avg(highestHigh, lowestLow), sma(close, momP))
      const smaMom = calcSma(closes, momP);
      const deltaVals: Array<number | undefined> = dataList.map((d, i) => {
        if (i < momP - 1 || smaMom[i] === undefined) return undefined;
        let hi = -Infinity;
        let lo = Infinity;
        for (let k = i - momP + 1; k <= i; k++) {
          if (dataList[k].high > hi) hi = dataList[k].high;
          if (dataList[k].low < lo) lo = dataList[k].low;
        }
        const midline = ((hi + lo) / 2 + smaMom[i]!) / 2;
        return d.close - midline;
      });

      const meanX = (momP - 1) / 2;
      let denomX = 0;
      for (let k = 0; k < momP; k++) denomX += (k - meanX) * (k - meanX);

      return dataList.map((_, i) => {
        let mom: number | undefined;
        if (i >= momP * 2 - 2 && denomX > 0) {
          let sumY = 0;
          let ok = true;
          for (let k = 0; k < momP; k++) {
            const v = deltaVals[i - momP + 1 + k];
            if (v === undefined) {
              ok = false;
              break;
            }
            sumY += v;
          }
          if (ok) {
            const meanY = sumY / momP;
            let num = 0;
            for (let k = 0; k < momP; k++) {
              num += (k - meanX) * (deltaVals[i - momP + 1 + k]! - meanY);
            }
            const slope = num / denomX;
            const intercept = meanY - slope * meanX;
            mom = Number((intercept + slope * (momP - 1)).toFixed(2));
          }
        }

        let sqz: number | undefined;
        if (
          i >= bbP - 1 &&
          bbBasis[i] !== undefined &&
          kcBasis[i] !== undefined &&
          atr[i] !== undefined
        ) {
          let sq = 0;
          for (let k = i - bbP + 1; k <= i; k++) {
            const diff = closes[k] - bbBasis[i]!;
            sq += diff * diff;
          }
          const sd = Math.sqrt(sq / bbP);
          const bbUp = bbBasis[i]! + bbM * sd;
          const bbDn = bbBasis[i]! - bbM * sd;
          const kcUp = kcBasis[i]! + kcM * atr[i]!;
          const kcDn = kcBasis[i]! - kcM * atr[i]!;
          sqz = bbDn > kcDn && bbUp < kcUp ? 1 : 0;
        }

        return {
          ...(mom !== undefined ? { mom } : {}),
          ...(sqz !== undefined ? { sqz } : {}),
        };
      });
    },
  });

  // ---------------------------------------------------------------------------
  // 21. MONEY FLOW INDEX (MFI)
  // ---------------------------------------------------------------------------
  registerIndicator<{ mfi?: number }>({
    name: 'MFI',
    shortName: 'MFI',
    precision: 2,
    calcParams: [14],
    minValue: 0,
    maxValue: 100,
    shouldUpdate: shouldRecalcAndRedraw,
    figures: [
      {
        key: 'mfi',
        title: 'MFI: ',
        type: 'line',
        styles: ({ indicator }) => ({
          color: getColor(indicator, 0, '#34D399'),
          size: getLineWidth(indicator, 1.6),
        }),
      },
    ],
    draw: (params) =>
      drawOscillatorLevelsAndZones(params, 'mfi', {
        showLevels: true,
        overbought: 80,
        midline: 50,
        oversold: 20,
        shadeZones: true,
        highlightBreach: true,
      }),
    calc: (dataList, indicator) => {
      const p = Math.max(2, Math.round(getParamNum(indicator, 'period', 14, 0)));
      const tps = dataList.map((d) => (d.high + d.low + d.close) / 3);
      return dataList.map((_, i) => {
        if (i < p) return {};
        let posFlow = 0;
        let negFlow = 0;
        for (let k = i - p + 1; k <= i; k++) {
          const vol = dataList[k].volume && dataList[k].volume! > 0 ? dataList[k].volume! : 1;
          const mf = tps[k] * vol;
          if (tps[k] > tps[k - 1]) posFlow += mf;
          else if (tps[k] < tps[k - 1]) negFlow += mf;
        }
        const mfi = negFlow === 0 ? 100 : 100 - 100 / (1 + posFlow / negFlow);
        return { mfi: Number(mfi.toFixed(2)) };
      });
    },
  });

  // ---------------------------------------------------------------------------
  // 22. CHAIKIN MONEY FLOW (CMF)
  // ---------------------------------------------------------------------------
  registerIndicator<{ cmf?: number }>({
    name: 'CMF',
    shortName: 'CMF',
    precision: 3,
    calcParams: [20],
    shouldUpdate: shouldRecalcAndRedraw,
    figures: [
      {
        key: 'cmf',
        title: 'CMF: ',
        type: 'bar',
        baseValue: 0,
        styles: ({ indicator, data }) => {
          const val = data.current?.cmf ?? 0;
          return {
            color:
              val >= 0
                ? hexToRgba(getColor(indicator, 0, '#10B981'), 0.72)
                : hexToRgba(getColor(indicator, 1, '#EF4444'), 0.72),
          };
        },
      },
    ],
    draw: (params) =>
      drawOscillatorLevelsAndZones(params, 'cmf', {
        showLevels: true,
        overbought: 0.15,
        midline: 0,
        oversold: -0.15,
        shadeZones: true,
        highlightBreach: false,
      }),
    calc: (dataList, indicator) => {
      const p = Math.max(3, Math.round(getParamNum(indicator, 'period', 20, 0)));
      return dataList.map((_, i) => {
        if (i < p - 1) return {};
        let mfvSum = 0;
        let volSum = 0;
        for (let k = i - p + 1; k <= i; k++) {
          const d = dataList[k];
          const vol = d.volume && d.volume > 0 ? d.volume : 1;
          const hl = d.high - d.low;
          const mfm = hl > 0 ? ((d.close - d.low) - (d.high - d.close)) / hl : 0;
          mfvSum += mfm * vol;
          volSum += vol;
        }
        return { cmf: Number((volSum > 0 ? mfvSum / volSum : 0).toFixed(3)) };
      });
    },
  });

  // ---------------------------------------------------------------------------
  // 23. ADX / DMI (with Trend Strength Threshold Lines)
  // ---------------------------------------------------------------------------
  registerIndicator<{ adx?: number; pdi?: number; mdi?: number }>({
    name: 'DMI',
    shortName: 'ADX',
    precision: 2,
    calcParams: [14, 14],
    shouldUpdate: shouldRecalcAndRedraw,
    figures: [
      {
        key: 'adx',
        title: 'ADX: ',
        type: 'line',
        styles: ({ indicator }) => ({
          color: getColor(indicator, 0, '#FBBF24'),
          size: getLineWidth(indicator, 1.7),
        }),
      },
      {
        key: 'pdi',
        title: '+DI: ',
        type: 'line',
        styles: ({ indicator }) => ({ color: getColor(indicator, 1, '#10B981'), size: 1.2 }),
      },
      {
        key: 'mdi',
        title: '-DI: ',
        type: 'line',
        styles: ({ indicator }) => ({ color: getColor(indicator, 2, '#EF4444'), size: 1.2 }),
      },
    ],
    draw: (params) =>
      drawOscillatorLevelsAndZones(params, 'adx', {
        showLevels: true,
        overbought: 25,
        midline: 20,
        oversold: 15,
        shadeZones: false,
        highlightBreach: false,
      }),
    calc: (dataList, indicator) => {
      const diLen = Math.max(2, Math.round(getParamNum(indicator, 'diPeriod', 14, 0)));
      const adxLen = Math.max(2, Math.round(getParamNum(indicator, 'adxSmooth', 14, 1)));
      const res: Array<{ adx?: number; pdi?: number; mdi?: number }> = new Array(dataList.length).fill({});
      if (dataList.length <= diLen + 1) return res;

      const trList: number[] = [0];
      const pdmList: number[] = [0];
      const mdmList: number[] = [0];

      for (let i = 1; i < dataList.length; i++) {
        const cur = dataList[i];
        const prev = dataList[i - 1];
        const tr = Math.max(cur.high - cur.low, Math.abs(cur.high - prev.close), Math.abs(cur.low - prev.close));
        const upMove = cur.high - prev.high;
        const dnMove = prev.low - cur.low;
        trList.push(tr);
        pdmList.push(upMove > dnMove && upMove > 0 ? upMove : 0);
        mdmList.push(dnMove > upMove && dnMove > 0 ? dnMove : 0);
      }

      let smTr = trList.slice(1, diLen + 1).reduce((a, b) => a + b, 0);
      let smPdm = pdmList.slice(1, diLen + 1).reduce((a, b) => a + b, 0);
      let smMdm = mdmList.slice(1, diLen + 1).reduce((a, b) => a + b, 0);

      const dxArr: Array<number | undefined> = new Array(dataList.length).fill(undefined);
      const pdiArr: Array<number | undefined> = new Array(dataList.length).fill(undefined);
      const mdiArr: Array<number | undefined> = new Array(dataList.length).fill(undefined);

      for (let i = diLen; i < dataList.length; i++) {
        if (i > diLen) {
          smTr = smTr - smTr / diLen + trList[i];
          smPdm = smPdm - smPdm / diLen + pdmList[i];
          smMdm = smMdm - smMdm / diLen + mdmList[i];
        }
        const pdi = smTr > 0 ? (smPdm / smTr) * 100 : 0;
        const mdi = smTr > 0 ? (smMdm / smTr) * 100 : 0;
        const dx = pdi + mdi > 0 ? (Math.abs(pdi - mdi) / (pdi + mdi)) * 100 : 0;
        pdiArr[i] = pdi;
        mdiArr[i] = mdi;
        dxArr[i] = dx;
      }

      let adx: number | undefined;
      for (let i = diLen + adxLen - 1; i < dataList.length; i++) {
        if (adx === undefined) {
          let sum = 0;
          let cnt = 0;
          for (let k = i - adxLen + 1; k <= i; k++) {
            if (dxArr[k] !== undefined) {
              sum += dxArr[k]!;
              cnt += 1;
            }
          }
          if (cnt === adxLen) adx = sum / adxLen;
        } else if (dxArr[i] !== undefined) {
          adx = (adx * (adxLen - 1) + dxArr[i]!) / adxLen;
        }
        res[i] = {
          ...(pdiArr[i] !== undefined ? { pdi: Number(pdiArr[i]!.toFixed(2)) } : {}),
          ...(mdiArr[i] !== undefined ? { mdi: Number(mdiArr[i]!.toFixed(2)) } : {}),
          ...(adx !== undefined ? { adx: Number(adx.toFixed(2)) } : {}),
        };
      }
      return res;
    },
  });

  // ---------------------------------------------------------------------------
  // 24. STOCHASTIC KDJ (with OB/OS Levels & Zones)
  // ---------------------------------------------------------------------------
  registerIndicator<{ k?: number; d?: number; j?: number }>({
    name: 'KDJ',
    shortName: 'KDJ',
    precision: 2,
    calcParams: [9, 3, 3],
    shouldUpdate: shouldRecalcAndRedraw,
    figures: [
      { key: 'k', title: 'K: ', type: 'line', styles: ({ indicator }) => ({ color: getColor(indicator, 0, '#38BDF8'), size: 1.4 }) },
      { key: 'd', title: 'D: ', type: 'line', styles: ({ indicator }) => ({ color: getColor(indicator, 1, '#F59E0B'), size: 1.4 }) },
      { key: 'j', title: 'J: ', type: 'line', styles: ({ indicator }) => ({ color: getColor(indicator, 2, '#C084FC'), size: 1.3 }) },
    ],
    draw: (params) =>
      drawOscillatorLevelsAndZones(params, 'k', {
        showLevels: true,
        overbought: 80,
        midline: 50,
        oversold: 20,
        shadeZones: true,
        highlightBreach: false,
      }),
    calc: (dataList, indicator) => {
      const kLen = Math.max(2, Math.round(getParamNum(indicator, 'kPeriod', 9, 0)));
      const dLen = Math.max(1, Math.round(getParamNum(indicator, 'dPeriod', 3, 1)));
      const jLen = Math.max(1, Math.round(getParamNum(indicator, 'jSmooth', 3, 2)));
      let prevK = 50;
      let prevD = 50;
      return dataList.map((d, i) => {
        if (i < kLen - 1) return {};
        let hi = -Infinity;
        let lo = Infinity;
        for (let m = i - kLen + 1; m <= i; m++) {
          if (dataList[m].high > hi) hi = dataList[m].high;
          if (dataList[m].low < lo) lo = dataList[m].low;
        }
        const rsv = hi === lo ? 50 : ((d.close - lo) / (hi - lo)) * 100;
        const k = ((dLen - 1) * prevK + rsv) / dLen;
        const dd = ((jLen - 1) * prevD + k) / jLen;
        const j = 3 * k - 2 * dd;
        prevK = k;
        prevD = dd;
        return {
          k: Number(k.toFixed(2)),
          d: Number(dd.toFixed(2)),
          j: Number(j.toFixed(2)),
        };
      });
    },
  });

  // ---------------------------------------------------------------------------
  // 25. COMMODITY CHANNEL INDEX (CCI) with ±100 Zones
  // ---------------------------------------------------------------------------
  registerIndicator<{ cci?: number }>({
    name: 'CCI',
    shortName: 'CCI',
    precision: 2,
    calcParams: [20, 0.015],
    shouldUpdate: shouldRecalcAndRedraw,
    figures: [
      {
        key: 'cci',
        title: 'CCI: ',
        type: 'line',
        styles: ({ indicator }) => ({
          color: getColor(indicator, 0, '#38BDF8'),
          size: getLineWidth(indicator, 1.5),
        }),
      },
    ],
    draw: (params) =>
      drawOscillatorLevelsAndZones(params, 'cci', {
        showLevels: true,
        overbought: 100,
        midline: 0,
        oversold: -100,
        shadeZones: true,
        highlightBreach: true,
      }),
    calc: (dataList, indicator) => {
      const p = Math.max(2, Math.round(getParamNum(indicator, 'period', 20, 0)));
      const cConst = Math.max(0.001, getParamNum(indicator, 'constant', 0.015, 1));
      const tps = dataList.map((d) => (d.high + d.low + d.close) / 3);
      const sma = calcSma(tps, p);
      return dataList.map((_, i) => {
        const mean = sma[i];
        if (mean === undefined || i < p - 1) return {};
        let md = 0;
        for (let k = i - p + 1; k <= i; k++) md += Math.abs(tps[k] - mean);
        md /= p;
        const cci = md === 0 ? 0 : (tps[i] - mean) / (cConst * md);
        return { cci: Number(cci.toFixed(2)) };
      });
    },
  });

  // ---------------------------------------------------------------------------
  // 26. WILLIAMS %R (-20 / -80 Zones)
  // ---------------------------------------------------------------------------
  registerIndicator<{ wr?: number }>({
    name: 'WR',
    shortName: '%R',
    precision: 2,
    calcParams: [14],
    minValue: -100,
    maxValue: 0,
    shouldUpdate: shouldRecalcAndRedraw,
    figures: [
      {
        key: 'wr',
        title: '%R: ',
        type: 'line',
        styles: ({ indicator }) => ({
          color: getColor(indicator, 0, '#F472B6'),
          size: getLineWidth(indicator, 1.5),
        }),
      },
    ],
    draw: (params) =>
      drawOscillatorLevelsAndZones(params, 'wr', {
        showLevels: true,
        overbought: -20,
        midline: -50,
        oversold: -80,
        shadeZones: true,
        highlightBreach: false,
      }),
    calc: (dataList, indicator) => {
      const p = Math.max(2, Math.round(getParamNum(indicator, 'period', 14, 0)));
      return dataList.map((d, i) => {
        if (i < p - 1) return {};
        let hi = -Infinity;
        let lo = Infinity;
        for (let k = i - p + 1; k <= i; k++) {
          if (dataList[k].high > hi) hi = dataList[k].high;
          if (dataList[k].low < lo) lo = dataList[k].low;
        }
        const wr = hi === lo ? -50 : ((hi - d.close) / (hi - lo)) * -100;
        return { wr: Number(wr.toFixed(2)) };
      });
    },
  });

  // ---------------------------------------------------------------------------
  // 27. VOLUME + CUSTOM MA + HIGH-VOL SPIKE HIGHLIGHT
  // ---------------------------------------------------------------------------
  registerIndicator<{ vol?: number; ma1?: number; ma2?: number; isUp?: number; isSpike?: number }>({
    name: 'VOL',
    shortName: 'VOL',
    precision: 0,
    shouldFormatBigNumber: true,
    calcParams: [5, 20],
    shouldUpdate: shouldRecalcAndRedraw,
    regenerateFigures: (params) => {
      const figs: Array<IndicatorFigure<{ vol?: number; ma1?: number; ma2?: number; isUp?: number; isSpike?: number }>> = [
        {
          key: 'vol',
          title: 'Vol: ',
          type: 'bar',
          baseValue: 0,
          styles: ({ indicator, data }) => {
            const up = (data.current?.isUp ?? 1) === 1;
            const spike = (data.current?.isSpike ?? 0) === 1;
            const c = up ? getColor(indicator, 0, '#10B981') : getColor(indicator, 1, '#EF4444');
            return { color: hexToRgba(c, spike ? 0.96 : 0.56) };
          },
        },
      ];
      if (Number(params[0] ?? 5) > 0) {
        figs.push({
          key: 'ma1',
          title: `MA${Number(params[0] ?? 5)}: `,
          type: 'line',
          styles: ({ indicator }) => ({ color: getColor(indicator, 2, '#F59E0B'), size: 1.2 }),
        });
      }
      if (Number(params[1] ?? 20) > 0) {
        figs.push({
          key: 'ma2',
          title: `MA${Number(params[1] ?? 20)}: `,
          type: 'line',
          styles: ({ indicator }) => ({ color: getColor(indicator, 3, '#38BDF8'), size: 1.2 }),
        });
      }
      return figs;
    },
    calc: (dataList, indicator) => {
      const m1 = Math.max(0, Math.round(getParamNum(indicator, 'ma1', 5, 0)));
      const m2 = Math.max(0, Math.round(getParamNum(indicator, 'ma2', 20, 1)));
      const spikeMult = Math.max(1.05, getParamNum(indicator, 'spikeMult', 1.8));
      const vols = dataList.map((d) => d.volume ?? 0);
      const s1 = m1 > 0 ? calcSma(vols, m1) : [];
      const s2 = m2 > 0 ? calcSma(vols, m2) : [];
      const avg20 = calcSma(vols, 20);
      return dataList.map((d, i) => ({
        vol: vols[i],
        isUp: d.close >= d.open ? 1 : 0,
        isSpike: avg20[i] && avg20[i]! > 0 && vols[i] >= avg20[i]! * spikeMult ? 1 : 0,
        ...(m1 > 0 && s1[i] !== undefined ? { ma1: Math.round(s1[i]!) } : {}),
        ...(m2 > 0 && s2[i] !== undefined ? { ma2: Math.round(s2[i]!) } : {}),
      }));
    },
  });

  // ---------------------------------------------------------------------------
  // 28. ATR (₹ or ATR% of Close)
  // ---------------------------------------------------------------------------
  registerIndicator<{ atr?: number }>({
    name: 'ATR',
    shortName: 'ATR',
    precision: 2,
    calcParams: [14],
    shouldUpdate: shouldRecalcAndRedraw,
    figures: [
      {
        key: 'atr',
        title: 'ATR: ',
        type: 'line',
        styles: ({ indicator }) => ({
          color: getColor(indicator, 0, '#A78BFA'),
          size: getLineWidth(indicator, 1.6),
        }),
      },
    ],
    calc: (dataList, indicator) => {
      const period = Math.max(2, Math.round(getParamNum(indicator, 'period', 14, 0)));
      const asPct = getParamBool(indicator, 'asPct', false);
      const atrs = calcAtr(dataList, period);
      return dataList.map((d, i) => {
        const a = atrs[i];
        if (a === undefined) return {};
        const val = asPct && d.close > 0 ? (a / d.close) * 100 : a;
        return { atr: Number(val.toFixed(2)) };
      });
    },
  });

  // ---------------------------------------------------------------------------
  // 29. ON-BALANCE VOLUME (OBV) + Optional Signal MA
  // ---------------------------------------------------------------------------
  registerIndicator<{ obv?: number; ma?: number }>({
    name: 'OBV',
    shortName: 'OBV',
    precision: 0,
    shouldFormatBigNumber: true,
    calcParams: [20],
    shouldUpdate: shouldRecalcAndRedraw,
    figures: [
      {
        key: 'obv',
        title: 'OBV: ',
        type: 'line',
        styles: ({ indicator }) => ({
          color: getColor(indicator, 0, '#38BDF8'),
          size: getLineWidth(indicator, 1.5),
        }),
      },
      {
        key: 'ma',
        title: 'MA: ',
        type: 'line',
        styles: ({ indicator }) => ({ color: getColor(indicator, 1, '#F59E0B'), size: 1.2 }),
      },
    ],
    calc: (dataList, indicator) => {
      const maLen = Math.max(0, Math.round(getParamNum(indicator, 'maPeriod', 20, 0)));
      let cum = 0;
      const obvList: number[] = [];
      for (let i = 0; i < dataList.length; i++) {
        const vol = dataList[i].volume ?? 0;
        if (i > 0) {
          if (dataList[i].close > dataList[i - 1].close) cum += vol;
          else if (dataList[i].close < dataList[i - 1].close) cum -= vol;
        }
        obvList.push(cum);
      }
      const maSeries = maLen > 0 ? calcSma(obvList, maLen) : [];
      return obvList.map((v, i) => ({
        obv: v,
        ...(maLen > 0 && maSeries[i] !== undefined ? { ma: Math.round(maSeries[i]!) } : {}),
      }));
    },
  });

  // ---------------------------------------------------------------------------
  // 30. RATE OF CHANGE (ROC %)
  // ---------------------------------------------------------------------------
  registerIndicator<{ roc?: number }>({
    name: 'ROC',
    shortName: 'ROC%',
    precision: 2,
    calcParams: [12],
    shouldUpdate: shouldRecalcAndRedraw,
    figures: [
      {
        key: 'roc',
        title: 'ROC%: ',
        type: 'line',
        styles: ({ indicator }) => ({
          color: getColor(indicator, 0, '#22D3EE'),
          size: getLineWidth(indicator, 1.5),
        }),
      },
    ],
    draw: (params) =>
      drawOscillatorLevelsAndZones(params, 'roc', {
        showLevels: true,
        overbought: 10,
        midline: 0,
        oversold: -10,
        shadeZones: false,
        highlightBreach: false,
      }),
    calc: (dataList, indicator) => {
      const p = Math.max(1, Math.round(getParamNum(indicator, 'period', 12, 0)));
      const source = getParamStr(indicator, 'source', 'close');
      const prices = dataList.map((d) => getBarPrice(d, source));
      return prices.map((val, i) => {
        if (i < p || prices[i - p] === 0) return {};
        return { roc: Number((((val - prices[i - p]) / prices[i - p]) * 100).toFixed(2)) };
      });
    },
  });

  // ---------------------------------------------------------------------------
  // 31. AWESOME OSCILLATOR (AO)
  // ---------------------------------------------------------------------------
  registerIndicator<{ ao?: number }>({
    name: 'AO',
    shortName: 'AO',
    precision: 2,
    calcParams: [5, 34],
    shouldUpdate: shouldRecalcAndRedraw,
    figures: [
      {
        key: 'ao',
        title: 'AO: ',
        type: 'bar',
        baseValue: 0,
        styles: ({ indicator, data }) => {
          const cur = data.current?.ao ?? 0;
          const prev = data.prev?.ao ?? 0;
          return {
            color:
              cur >= prev
                ? hexToRgba(getColor(indicator, 0, '#10B981'), 0.78)
                : hexToRgba(getColor(indicator, 1, '#EF4444'), 0.78),
          };
        },
      },
    ],
    calc: (dataList, indicator) => {
      const fast = Math.max(2, Math.round(getParamNum(indicator, 'fast', 5, 0)));
      const slow = Math.max(fast + 1, Math.round(getParamNum(indicator, 'slow', 34, 1)));
      const mids = dataList.map((d) => (d.high + d.low) / 2);
      const sFast = calcSma(mids, fast);
      const sSlow = calcSma(mids, slow);
      return dataList.map((_, i) =>
        sFast[i] !== undefined && sSlow[i] !== undefined
          ? { ao: Number((sFast[i]! - sSlow[i]!).toFixed(2)) }
          : {}
      );
    },
  });

  // ---------------------------------------------------------------------------
  // 32. HISTORICAL VOLATILITY % (Annualized)
  // ---------------------------------------------------------------------------
  registerIndicator<{ hv?: number; ma?: number }>({
    name: 'HV',
    shortName: 'HV%',
    precision: 2,
    calcParams: [20, 50],
    shouldUpdate: shouldRecalcAndRedraw,
    figures: [
      {
        key: 'hv',
        title: 'HV%: ',
        type: 'line',
        styles: ({ indicator }) => ({
          color: getColor(indicator, 0, '#FB923C'),
          size: getLineWidth(indicator, 1.5),
        }),
      },
      {
        key: 'ma',
        title: 'Mean: ',
        type: 'line',
        styles: ({ indicator }) => ({
          color: getColor(indicator, 1, '#94A3B8'),
          size: 1.1,
          style: 'dashed',
        }),
      },
    ],
    draw: (params) =>
      drawOscillatorLevelsAndZones(params, 'hv', {
        showLevels: true,
        overbought: 45,
        midline: 25,
        oversold: 15,
        shadeZones: false,
        highlightBreach: false,
      }),
    calc: (dataList, indicator) => {
      const p = Math.max(5, Math.round(getParamNum(indicator, 'period', 20, 0)));
      const maLen = Math.max(0, Math.round(getParamNum(indicator, 'maPeriod', 50, 1)));
      const logRets: Array<number | undefined> = dataList.map((d, i) =>
        i > 0 && d.close > 0 && dataList[i - 1].close > 0
          ? Math.log(d.close / dataList[i - 1].close)
          : undefined
      );
      const hvSeries: Array<number | undefined> = logRets.map((_, i) => {
        if (i < p) return undefined;
        let sum = 0;
        for (let k = i - p + 1; k <= i; k++) {
          if (logRets[k] === undefined) return undefined;
          sum += logRets[k]!;
        }
        const mean = sum / p;
        let sq = 0;
        for (let k = i - p + 1; k <= i; k++) {
          const diff = logRets[k]! - mean;
          sq += diff * diff;
        }
        const stdev = Math.sqrt(sq / Math.max(1, p - 1));
        return Number((stdev * Math.sqrt(252) * 100).toFixed(2));
      });
      const maSeries = maLen > 0 ? calcSma(hvSeries, maLen) : [];
      return dataList.map((_, i) => ({
        ...(hvSeries[i] !== undefined ? { hv: hvSeries[i] } : {}),
        ...(maLen > 0 && maSeries[i] !== undefined ? { ma: Number(maSeries[i]!.toFixed(2)) } : {}),
      }));
    },
  });

  // ============================================================================
  // CUSTOM BROKER DRAWING OVERLAYS
  // ============================================================================

  // A. Supply/Demand Zone Rectangle (`rectBox`)
  registerOverlay({
    name: 'rectBox',
    totalStep: 3,
    needDefaultPointFigure: true,
    needDefaultXAxisFigure: true,
    needDefaultYAxisFigure: true,
    createPointFigures: ({ coordinates, overlay }) => {
      if (coordinates.length < 2) return [];
      const [p1, p2] = coordinates;
      const customPoly = overlay.styles?.polygon;
      return [
        {
          type: 'polygon',
          attrs: {
            coordinates: [
              p1,
              { x: p2.x, y: p1.y },
              p2,
              { x: p1.x, y: p2.y },
            ],
          },
          styles: {
            style: 'stroke_fill',
            color: customPoly?.color ?? 'rgba(56, 189, 248, 0.14)',
            borderColor: customPoly?.borderColor ?? '#38BDF8',
            borderSize: customPoly?.borderSize ?? 1.4,
            borderStyle: customPoly?.borderStyle ?? 'solid',
            borderDashedValue: customPoly?.borderDashedValue ?? [1, 0],
          },
        },
      ];
    },
  });

  // B. Price & Date Measure Ruler (`measureRuler`)
  registerOverlay({
    name: 'measureRuler',
    totalStep: 3,
    needDefaultPointFigure: true,
    needDefaultXAxisFigure: true,
    needDefaultYAxisFigure: true,
    createPointFigures: ({ coordinates, overlay }) => {
      if (coordinates.length < 2) return [];
      const [p1, p2] = coordinates;
      const v1 = overlay.points[0]?.value ?? 0;
      const v2 = overlay.points[1]?.value ?? 0;
      const idx1 = overlay.points[0]?.dataIndex ?? 0;
      const idx2 = overlay.points[1]?.dataIndex ?? 0;
      const diff = v2 - v1;
      const pct = v1 > 0 ? (diff / v1) * 100 : 0;
      const bars = Math.abs(idx2 - idx1);
      const isUp = diff >= 0;
      const accent = isUp ? '#10B981' : '#EF4444';
      const fill = isUp ? 'rgba(16, 185, 129, 0.15)' : 'rgba(239, 68, 68, 0.15)';

      return [
        {
          type: 'polygon',
          attrs: {
            coordinates: [
              p1,
              { x: p2.x, y: p1.y },
              p2,
              { x: p1.x, y: p2.y },
            ],
          },
          styles: { style: 'stroke_fill', color: fill, borderColor: accent, borderSize: 1.2 },
        },
        {
          type: 'line',
          attrs: { coordinates: [p1, p2] },
          styles: { color: accent, style: 'dashed', size: 1.2 },
        },
        {
          type: 'text',
          ignoreEvent: true,
          attrs: {
            x: (p1.x + p2.x) / 2,
            y: Math.min(p1.y, p2.y) - 8,
            text: `${diff >= 0 ? '+' : ''}${diff.toFixed(1)} (${pct >= 0 ? '+' : ''}${pct.toFixed(2)}%) · ${bars} bars`,
            align: 'center',
            baseline: 'bottom',
          },
          styles: {
            color: '#FFFFFF',
            backgroundColor: accent,
            paddingLeft: 6,
            paddingRight: 6,
            paddingTop: 3,
            paddingBottom: 3,
            borderRadius: 4,
            size: 11,
          },
        },
      ];
    },
  });

  // C. TradingView Long Position Risk:Reward Box (`longPosition`)
  registerOverlay({
    name: 'longPosition',
    totalStep: 4,
    needDefaultPointFigure: true,
    needDefaultXAxisFigure: false,
    needDefaultYAxisFigure: true,
    createPointFigures: ({ coordinates, overlay }) => {
      if (coordinates.length < 2) return [];
      const entry = coordinates[0];
      const target = coordinates[1];
      const stop = coordinates[2] ?? { x: target.x, y: entry.y + Math.abs(entry.y - target.y) * 0.5 };
      const rightX = Math.max(target.x, stop.x, entry.x + 90);

      const entryVal = overlay.points[0]?.value ?? 0;
      const targetVal = overlay.points[1]?.value ?? entryVal;
      const stopVal = overlay.points[2]?.value ?? entryVal * 0.95;
      const reward = Math.max(0, targetVal - entryVal);
      const risk = Math.max(0.01, entryVal - stopVal);
      const rr = reward / risk;
      const rewardPct = entryVal > 0 ? (reward / entryVal) * 100 : 0;
      const riskPct = entryVal > 0 ? (risk / entryVal) * 100 : 0;

      return [
        {
          type: 'polygon',
          attrs: {
            coordinates: [
              { x: entry.x, y: target.y },
              { x: rightX, y: target.y },
              { x: rightX, y: entry.y },
              { x: entry.x, y: entry.y },
            ],
          },
          styles: { style: 'stroke_fill', color: 'rgba(16, 185, 129, 0.18)', borderColor: '#10B981', borderSize: 1 },
        },
        {
          type: 'polygon',
          attrs: {
            coordinates: [
              { x: entry.x, y: entry.y },
              { x: rightX, y: entry.y },
              { x: rightX, y: stop.y },
              { x: entry.x, y: stop.y },
            ],
          },
          styles: { style: 'stroke_fill', color: 'rgba(239, 68, 68, 0.18)', borderColor: '#EF4444', borderSize: 1 },
        },
        {
          type: 'text',
          ignoreEvent: true,
          attrs: {
            x: (entry.x + rightX) / 2,
            y: entry.y - 4,
            text: `LONG · R:R ${rr.toFixed(2)}x · +${rewardPct.toFixed(1)}% / -${riskPct.toFixed(1)}%`,
            align: 'center',
            baseline: 'bottom',
          },
          styles: {
            color: '#FFFFFF',
            backgroundColor: '#0F172A',
            borderColor: '#10B981',
            borderSize: 1,
            paddingLeft: 6,
            paddingRight: 6,
            paddingTop: 2,
            paddingBottom: 2,
            borderRadius: 4,
            size: 10.5,
          },
        },
      ];
    },
  });

  // D. TradingView Short Position Risk:Reward Box (`shortPosition`)
  registerOverlay({
    name: 'shortPosition',
    totalStep: 4,
    needDefaultPointFigure: true,
    needDefaultXAxisFigure: false,
    needDefaultYAxisFigure: true,
    createPointFigures: ({ coordinates, overlay }) => {
      if (coordinates.length < 2) return [];
      const entry = coordinates[0];
      const target = coordinates[1];
      const stop = coordinates[2] ?? { x: target.x, y: entry.y - Math.abs(target.y - entry.y) * 0.5 };
      const rightX = Math.max(target.x, stop.x, entry.x + 90);

      const entryVal = overlay.points[0]?.value ?? 0;
      const targetVal = overlay.points[1]?.value ?? entryVal;
      const stopVal = overlay.points[2]?.value ?? entryVal * 1.05;
      const reward = Math.max(0, entryVal - targetVal);
      const risk = Math.max(0.01, stopVal - entryVal);
      const rr = reward / risk;
      const rewardPct = entryVal > 0 ? (reward / entryVal) * 100 : 0;
      const riskPct = entryVal > 0 ? (risk / entryVal) * 100 : 0;

      return [
        {
          type: 'polygon',
          attrs: {
            coordinates: [
              { x: entry.x, y: entry.y },
              { x: rightX, y: entry.y },
              { x: rightX, y: target.y },
              { x: entry.x, y: target.y },
            ],
          },
          styles: { style: 'stroke_fill', color: 'rgba(16, 185, 129, 0.18)', borderColor: '#10B981', borderSize: 1 },
        },
        {
          type: 'polygon',
          attrs: {
            coordinates: [
              { x: entry.x, y: stop.y },
              { x: rightX, y: stop.y },
              { x: rightX, y: entry.y },
              { x: entry.x, y: entry.y },
            ],
          },
          styles: { style: 'stroke_fill', color: 'rgba(239, 68, 68, 0.18)', borderColor: '#EF4444', borderSize: 1 },
        },
        {
          type: 'text',
          ignoreEvent: true,
          attrs: {
            x: (entry.x + rightX) / 2,
            y: entry.y - 4,
            text: `SHORT · R:R ${rr.toFixed(2)}x · +${rewardPct.toFixed(1)}% / -${riskPct.toFixed(1)}%`,
            align: 'center',
            baseline: 'bottom',
          },
          styles: {
            color: '#FFFFFF',
            backgroundColor: '#0F172A',
            borderColor: '#EF4444',
            borderSize: 1,
            paddingLeft: 6,
            paddingRight: 6,
            paddingTop: 2,
            paddingBottom: 2,
            borderRadius: 4,
            size: 10.5,
          },
        },
      ];
    },
  });

  // E. 3-Point Fibonacci Extension (`fibExtension`)
  registerOverlay({
    name: 'fibExtension',
    totalStep: 4,
    needDefaultPointFigure: true,
    needDefaultXAxisFigure: false,
    needDefaultYAxisFigure: true,
    createPointFigures: ({ coordinates, overlay, bounding }) => {
      if (coordinates.length < 2) return [];
      const figures: Array<{ type: string; attrs: unknown; styles?: unknown; ignoreEvent?: boolean }> = [
        {
          type: 'line',
          attrs: { coordinates: coordinates.slice(0, 3) },
          styles: { color: '#94A3B8', style: 'dashed', size: 1 },
        },
      ];

      if (coordinates.length === 3) {
        const v0 = overlay.points[0]?.value ?? 0;
        const v1 = overlay.points[1]?.value ?? 0;
        const v2 = overlay.points[2]?.value ?? 0;
        const y0 = coordinates[0].y;
        const y1 = coordinates[1].y;
        const y2 = coordinates[2].y;
        const dy = y1 - y0;
        const dv = v1 - v0;
        const levels = [0, 0.618, 1, 1.618, 2.618];
        const colors = ['#94A3B8', '#38BDF8', '#10B981', '#F59E0B', '#F43F5E'];

        levels.forEach((lvl, idx) => {
          const y = y2 + dy * lvl;
          const price = v2 + dv * lvl;
          figures.push({
            type: 'line',
            attrs: {
              coordinates: [
                { x: coordinates[2].x, y },
                { x: bounding.width, y },
              ],
            },
            styles: { color: colors[idx], style: 'solid', size: 1 },
          });
          figures.push({
            type: 'text',
            ignoreEvent: true,
            attrs: {
              x: coordinates[2].x + 6,
              y: y - 3,
              text: `${(lvl * 100).toFixed(1)}% (₹${price.toFixed(1)})`,
              align: 'left',
              baseline: 'bottom',
            },
            styles: { color: colors[idx], backgroundColor: 'transparent', size: 10 },
          });
        });
      }
      return figures;
    },
  });

  // F. Institutional Valuation / Level Horizontal Line (`dcfTargetLine`)
  registerOverlay<{ label: string; color: string }>({
    name: 'dcfTargetLine',
    totalStep: 2,
    needDefaultPointFigure: false,
    needDefaultXAxisFigure: false,
    needDefaultYAxisFigure: true,
    createPointFigures: ({ coordinates, bounding, overlay }) => {
      if (coordinates.length < 1) return [];
      const y = coordinates[0].y;
      const meta = overlay.extendData ?? { label: 'Target', color: '#10B981' };
      return [
        {
          type: 'line',
          ignoreEvent: true,
          attrs: {
            coordinates: [
              { x: 0, y },
              { x: bounding.width, y },
            ],
          },
          styles: { color: meta.color, style: 'dashed', size: 1.2 },
        },
        {
          type: 'text',
          ignoreEvent: true,
          attrs: {
            x: bounding.width - 8,
            y: y - 4,
            text: meta.label,
            align: 'right',
            baseline: 'bottom',
          },
          styles: {
            color: '#FFFFFF',
            backgroundColor: meta.color,
            paddingLeft: 5,
            paddingRight: 5,
            paddingTop: 2,
            paddingBottom: 2,
            borderRadius: 3,
            size: 10,
          },
        },
      ];
    },
  });

  // G. Institutional Event Pin (`deskEventMarker`)
  registerOverlay<{ badge: string; title: string; color: string }>({
    name: 'deskEventMarker',
    totalStep: 2,
    needDefaultPointFigure: false,
    needDefaultXAxisFigure: false,
    needDefaultYAxisFigure: false,
    createPointFigures: ({ coordinates, overlay }) => {
      if (coordinates.length < 1) return [];
      const { x, y } = coordinates[0];
      const meta = overlay.extendData ?? { badge: 'E', title: 'Event', color: '#F59E0B' };
      return [
        {
          type: 'text',
          attrs: {
            x,
            y: y - 14,
            text: `${meta.badge} · ${meta.title}`,
            align: 'center',
            baseline: 'bottom',
          },
          styles: {
            color: '#FFFFFF',
            backgroundColor: meta.color,
            paddingLeft: 5,
            paddingRight: 5,
            paddingTop: 2,
            paddingBottom: 2,
            borderRadius: 4,
            size: 10,
          },
        },
      ];
    },
  });

  // H. Strategy Trade Connector Line (`strategyTradeConnector`) — connects entry to exit cleanly
  registerOverlay<{ color: string; isSelected?: boolean }>({
    name: 'strategyTradeConnector',
    totalStep: 3,
    needDefaultPointFigure: false,
    needDefaultXAxisFigure: false,
    needDefaultYAxisFigure: false,
    createPointFigures: ({ coordinates, overlay }) => {
      if (coordinates.length < 2) return [];
      const [p1, p2] = coordinates;
      const meta = overlay.extendData ?? { color: '#10B981', isSelected: false };
      return [
        {
          type: 'line',
          ignoreEvent: true,
          attrs: {
            coordinates: [p1, p2],
          },
          styles: {
            color: meta.color,
            style: 'dashed',
            size: meta.isSelected ? 2 : 1.2,
            dashedValue: [4, 3],
          },
        },
        {
          type: 'circle',
          ignoreEvent: true,
          attrs: { x: p1.x, y: p1.y, r: meta.isSelected ? 4 : 3 },
          styles: { style: 'fill', color: '#38BDF8' },
        },
        {
          type: 'circle',
          ignoreEvent: true,
          attrs: { x: p2.x, y: p2.y, r: meta.isSelected ? 4 : 3 },
          styles: { style: 'fill', color: meta.color },
        },
      ];
    },
  });

  // I. Interactive On-Canvas Price Alert Line (`alertTargetLine`) — draggable vertically
  registerOverlay<{ label: string; color: string; triggered?: boolean }>({
    name: 'alertTargetLine',
    totalStep: 2,
    needDefaultPointFigure: false,
    needDefaultXAxisFigure: false,
    needDefaultYAxisFigure: true,
    createPointFigures: ({ coordinates, bounding, overlay }) => {
      if (coordinates.length < 1) return [];
      const y = coordinates[0].y;
      const meta = overlay.extendData ?? { label: 'ALERT', color: '#F59E0B', triggered: false };
      return [
        {
          type: 'line',
          attrs: {
            coordinates: [
              { x: 0, y },
              { x: bounding.width, y },
            ],
          },
          styles: {
            color: meta.color,
            style: 'dashed',
            size: meta.triggered ? 1.8 : 1.3,
            dashedValue: [5, 3],
          },
        },
        {
          type: 'text',
          attrs: {
            x: bounding.width - 10,
            y: y - 4,
            text: `🔔 ${meta.label}`,
            align: 'right',
            baseline: 'bottom',
          },
          styles: {
            color: '#FFFFFF',
            backgroundColor: meta.color,
            paddingLeft: 6,
            paddingRight: 6,
            paddingTop: 2,
            paddingBottom: 2,
            borderRadius: 3,
            size: 10,
          },
        },
      ];
    },
  });

  // J. Click-to-Anchor VWAP (`anchoredVwap`) — 1-click bar placement with optional ±1σ bands
  registerOverlay({
    name: 'anchoredVwap',
    totalStep: 2,
    needDefaultPointFigure: true,
    needDefaultXAxisFigure: true,
    needDefaultYAxisFigure: true,
    createPointFigures: ({ chart, coordinates, overlay, bounding, xAxis, yAxis }) => {
      if (coordinates.length < 1 || !xAxis || !yAxis) return [];
      const dataList = chart.getDataList();
      if (!dataList || dataList.length === 0) return [];
      const anchorTs =
        typeof overlay.points[0]?.timestamp === 'number'
          ? overlay.points[0].timestamp
          : dataList[Math.max(0, Math.min(dataList.length - 1, overlay.points[0]?.dataIndex ?? 0))]?.timestamp;
      if (typeof anchorTs !== 'number') return [];

      const avwap = computeAnchoredVwapSeries(dataList, anchorTs);
      if (!avwap || avwap.points.length === 0) return [];

      const strokeColor = overlay.styles?.line?.color ?? '#F59E0B';
      const strokeSize = overlay.styles?.line?.size ?? 1.8;
      const strokeStyle = overlay.styles?.line?.style ?? 'solid';
      const dashedValue = overlay.styles?.line?.dashedValue ?? [4, 3];

      const vwapCoords = avwap.points.map((p) => ({
        x: xAxis.convertToPixel(p.index),
        y: yAxis.convertToPixel(p.vwap),
      }));
      const upperCoords = avwap.points.map((p) => ({
        x: xAxis.convertToPixel(p.index),
        y: yAxis.convertToPixel(p.upper1),
      }));
      const lowerCoords = avwap.points.map((p) => ({
        x: xAxis.convertToPixel(p.index),
        y: yAxis.convertToPixel(p.lower1),
      }));

      const anchorCoord = vwapCoords[0] ?? coordinates[0];
      const lastPt = avwap.points[avwap.points.length - 1];
      const lastCoord = vwapCoords[vwapCoords.length - 1];
      const figures: OverlayFigure[] = [];

      if (vwapCoords.length >= 2) {
        figures.push({
          type: 'line',
          attrs: { coordinates: vwapCoords },
          styles: { color: strokeColor, size: strokeSize, style: strokeStyle, dashedValue },
        });
        figures.push({
          type: 'line',
          ignoreEvent: true,
          attrs: { coordinates: upperCoords },
          styles: {
            color: hexToRgba(strokeColor, 0.42),
            size: 1,
            style: 'dashed',
            dashedValue: [3, 3],
          },
        });
        figures.push({
          type: 'line',
          ignoreEvent: true,
          attrs: { coordinates: lowerCoords },
          styles: {
            color: hexToRgba(strokeColor, 0.42),
            size: 1,
            style: 'dashed',
            dashedValue: [3, 3],
          },
        });
      }

      figures.push({
        type: 'circle',
        attrs: { x: anchorCoord.x, y: anchorCoord.y, r: 4.5 },
        styles: {
          style: 'stroke_fill',
          color: strokeColor,
          borderColor: '#FFFFFF',
          borderSize: 1.5,
        },
      });

      if (lastPt && lastCoord) {
        const alignRight = lastCoord.x > bounding.width - 104;
        figures.push({
          type: 'text',
          ignoreEvent: true,
          attrs: {
            x: alignRight ? Math.min(bounding.width - 8, lastCoord.x - 6) : lastCoord.x + 6,
            y: lastCoord.y - 4,
            text: `AVWAP ₹${lastPt.vwap.toFixed(1)}`,
            align: alignRight ? 'right' : 'left',
            baseline: 'bottom',
          },
          styles: {
            color: '#FFFFFF',
            backgroundColor: strokeColor,
            paddingLeft: 5,
            paddingRight: 5,
            paddingTop: 2,
            paddingBottom: 2,
            borderRadius: 3,
            size: 10,
          },
        });
      }

      return figures;
    },
  });

  // K. Fixed-Range Volume Profile (`fixedRangeVolumeProfile`) — 2-point drag range histogram + POC/VAH/VAL
  registerOverlay({
    name: 'fixedRangeVolumeProfile',
    totalStep: 3,
    needDefaultPointFigure: true,
    needDefaultXAxisFigure: true,
    needDefaultYAxisFigure: true,
    createPointFigures: ({ chart, coordinates, overlay, xAxis, yAxis }) => {
      if (coordinates.length < 2 || !xAxis || !yAxis) return [];
      const dataList = chart.getDataList();
      if (!dataList || dataList.length === 0) return [];

      const resolveBarIndex = (pt: { dataIndex?: number; timestamp?: number } | undefined): number => {
        if (!pt) return -1;
        if (typeof pt.dataIndex === 'number' && pt.dataIndex >= 0 && pt.dataIndex < dataList.length) {
          return pt.dataIndex;
        }
        if (typeof pt.timestamp === 'number') {
          let best = 0;
          let bestDist = Infinity;
          for (let i = 0; i < dataList.length; i++) {
            const dist = Math.abs(dataList[i].timestamp - pt.timestamp);
            if (dist < bestDist) {
              bestDist = dist;
              best = i;
            }
          }
          return best;
        }
        return -1;
      };

      const idx1 = resolveBarIndex(overlay.points[0]);
      const idx2 = resolveBarIndex(overlay.points[1]);
      if (idx1 < 0 || idx2 < 0) return [];

      const fromIdx = Math.max(0, Math.min(idx1, idx2));
      const toIdx = Math.min(dataList.length - 1, Math.max(idx1, idx2));
      const rangeBars = dataList.slice(fromIdx, toIdx + 1);

      const accent =
        overlay.styles?.polygon?.borderColor ?? overlay.styles?.line?.color ?? '#38BDF8';
      const borderSize = overlay.styles?.polygon?.borderSize ?? overlay.styles?.line?.size ?? 1.2;

      const vp = computeVolumeProfileBins(rangeBars, 24);
      if (!vp || vp.maxTotalVol <= 0) {
        const [p1, p2] = coordinates;
        return [
          {
            type: 'polygon',
            attrs: { coordinates: [p1, { x: p2.x, y: p1.y }, p2, { x: p1.x, y: p2.y }] },
            styles: {
              style: 'stroke_fill',
              color: hexToRgba(accent, 0.08),
              borderColor: accent,
              borderSize,
            },
          },
        ];
      }

      const xA = xAxis.convertToPixel(fromIdx);
      const xB = xAxis.convertToPixel(toIdx);
      const boxLeft = Math.min(xA, xB);
      const boxRight = Math.max(xA, xB, boxLeft + 72);
      const topY = yAxis.convertToPixel(vp.maxPrice);
      const botY = yAxis.convertToPixel(vp.minPrice);
      const spanW = Math.max(48, boxRight - boxLeft);
      const maxHistW = spanW * 0.68;

      const figures: OverlayFigure[] = [
        {
          type: 'polygon',
          attrs: {
            coordinates: [
              { x: boxLeft, y: topY },
              { x: boxRight, y: topY },
              { x: boxRight, y: botY },
              { x: boxLeft, y: botY },
            ],
          },
          styles: {
            style: 'stroke_fill',
            color: hexToRgba(accent, 0.05),
            borderColor: hexToRgba(accent, 0.6),
            borderSize,
            borderStyle: 'dashed',
            borderDashedValue: [4, 3],
          },
        },
      ];

      for (const bin of vp.bins) {
        if (bin.totalVol <= 0) continue;
        const bTop = yAxis.convertToPixel(bin.priceHigh);
        const bBot = yAxis.convertToPixel(bin.priceLow);
        const yStart = Math.min(bTop, bBot) + 0.5;
        const barH = Math.max(1.5, Math.abs(bBot - bTop) - 1);
        const inVa = bin.priceMid >= vp.val && bin.priceMid <= vp.vah;
        const buyW = (bin.buyVol / vp.maxTotalVol) * maxHistW;
        const sellW = (bin.sellVol / vp.maxTotalVol) * maxHistW;

        if (buyW > 0.5) {
          figures.push({
            type: 'rect',
            ignoreEvent: true,
            attrs: { x: boxLeft + 1, y: yStart, width: buyW, height: barH },
            styles: { style: 'fill', color: `rgba(16, 185, 129, ${inVa ? 0.44 : 0.19})` },
          });
        }
        if (sellW > 0.5) {
          figures.push({
            type: 'rect',
            ignoreEvent: true,
            attrs: { x: boxLeft + 1 + buyW, y: yStart, width: sellW, height: barH },
            styles: { style: 'fill', color: `rgba(239, 68, 68, ${inVa ? 0.44 : 0.19})` },
          });
        }
      }

      const pocY = yAxis.convertToPixel(vp.poc);
      const vahY = yAxis.convertToPixel(vp.vah);
      const valY = yAxis.convertToPixel(vp.val);

      figures.push(
        {
          type: 'line',
          ignoreEvent: true,
          attrs: { coordinates: [{ x: boxLeft, y: pocY }, { x: boxRight, y: pocY }] },
          styles: { color: '#F59E0B', size: 1.6, style: 'solid' },
        },
        {
          type: 'line',
          ignoreEvent: true,
          attrs: { coordinates: [{ x: boxLeft, y: vahY }, { x: boxRight, y: vahY }] },
          styles: { color: '#06B6D4', size: 1, style: 'dashed', dashedValue: [3, 3] },
        },
        {
          type: 'line',
          ignoreEvent: true,
          attrs: { coordinates: [{ x: boxLeft, y: valY }, { x: boxRight, y: valY }] },
          styles: { color: '#06B6D4', size: 1, style: 'dashed', dashedValue: [3, 3] },
        },
        {
          type: 'text',
          ignoreEvent: true,
          attrs: (() => {
            const boxTopY = Math.min(topY, botY);
            const placeInside = boxTopY < 74;
            return {
              x: placeInside ? Math.max(8, boxLeft + 6) : (boxLeft + boxRight) / 2,
              y: placeInside ? Math.max(66, boxTopY + 6) : boxTopY - 6,
              text: `FRVP · POC ₹${vp.poc.toFixed(1)} · VA ₹${vp.val.toFixed(0)}–${vp.vah.toFixed(0)} (${rangeBars.length}b)`,
              align: placeInside ? 'left' : 'center',
              baseline: placeInside ? 'top' : 'bottom',
            };
          })(),
          styles: {
            color: '#FFFFFF',
            backgroundColor: '#0F172A',
            borderColor: '#F59E0B',
            borderSize: 1,
            paddingLeft: 6,
            paddingRight: 6,
            paddingTop: 2,
            paddingBottom: 2,
            borderRadius: 4,
            size: 10,
          },
        }
      );

      return figures;
    },
  });
}

export function buildKLineStyles(
  isDark: boolean,
  chartStyle: ChartStyleType
): DeepPartial<Styles> {
  const gridColor = isDark ? 'rgba(148, 163, 184, 0.09)' : 'rgba(15, 23, 42, 0.08)';
  const axisLineColor = isDark ? 'rgba(148, 163, 184, 0.22)' : 'rgba(15, 23, 42, 0.2)';
  const textColor = isDark ? '#94A3B8' : '#475569';
  const crossColor = isDark ? '#64748B' : '#94A3B8';
  const featureBg = isDark ? 'rgba(148, 163, 184, 0.14)' : 'rgba(15, 23, 42, 0.08)';

  const klineType =
    chartStyle === 'heikin_ashi'
      ? 'candle_solid'
      : chartStyle === 'line'
      ? 'area'
      : chartStyle;

  return {
    grid: {
      show: true,
      horizontal: { show: true, size: 1, color: gridColor, style: 'dashed', dashedValue: [3, 3] },
      vertical: { show: true, size: 1, color: gridColor, style: 'dashed', dashedValue: [3, 3] },
    },
    candle: {
      type: klineType,
      bar: {
        upColor: '#10B981',
        downColor: '#EF4444',
        noChangeColor: '#94A3B8',
        upBorderColor: '#10B981',
        downBorderColor: '#EF4444',
        noChangeBorderColor: '#94A3B8',
        upWickColor: '#10B981',
        downWickColor: '#EF4444',
        noChangeWickColor: '#94A3B8',
      },
      area: {
        lineSize: 2,
        lineColor: '#38BDF8',
        value: 'close',
        backgroundColor:
          chartStyle === 'line'
            ? [
                { offset: 0, color: 'rgba(56, 189, 248, 0.0)' },
                { offset: 1, color: 'rgba(56, 189, 248, 0.0)' },
              ]
            : [
                { offset: 0, color: 'rgba(56, 189, 248, 0.02)' },
                { offset: 1, color: 'rgba(56, 189, 248, 0.24)' },
              ],
      },
      priceMark: {
        show: true,
        high: { show: true, color: textColor, textSize: 10 },
        low: { show: true, color: textColor, textSize: 10 },
        last: {
          show: true,
          upColor: '#10B981',
          downColor: '#EF4444',
          noChangeColor: '#94A3B8',
          line: { show: true, style: 'dashed', dashedValue: [3, 3], size: 1 },
        },
      },
      tooltip: {
        showRule: 'always',
        showType: 'standard',
        legend: {
          size: 11,
          family: 'JetBrains Mono, monospace',
          color: textColor,
        },
      },
    },
    indicator: {
      tooltip: {
        showRule: 'always',
        showType: 'standard',
        legend: {
          size: 10.5,
          family: 'JetBrains Mono, monospace',
          color: textColor,
        },
        features: [
          {
            id: 'settings_indicator',
            position: 'middle',
            marginLeft: 6,
            marginTop: 1,
            marginRight: 2,
            marginBottom: 0,
            paddingLeft: 3,
            paddingTop: 1,
            paddingRight: 3,
            paddingBottom: 1,
            size: 10,
            color: textColor,
            activeColor: '#38BDF8',
            backgroundColor: featureBg,
            activeBackgroundColor: 'rgba(56, 189, 248, 0.2)',
            borderRadius: 3,
            type: 'icon_font',
            content: {
              family: 'sans-serif',
              code: '⚙',
            },
          },
          {
            id: 'remove_indicator',
            position: 'middle',
            marginLeft: 2,
            marginTop: 1,
            marginRight: 2,
            marginBottom: 0,
            paddingLeft: 3,
            paddingTop: 1,
            paddingRight: 3,
            paddingBottom: 1,
            size: 10,
            color: textColor,
            activeColor: '#EF4444',
            backgroundColor: featureBg,
            activeBackgroundColor: 'rgba(239, 68, 68, 0.2)',
            borderRadius: 3,
            type: 'icon_font',
            content: {
              family: 'sans-serif',
              code: '✕',
            },
          },
        ],
      },
    },
    xAxis: {
      show: true,
      axisLine: { show: true, color: axisLineColor, size: 1 },
      tickText: { show: true, color: textColor, size: 10.5, family: 'JetBrains Mono, monospace' },
      tickLine: { show: true, size: 1, length: 3, color: axisLineColor },
    },
    yAxis: {
      show: true,
      axisLine: { show: true, color: axisLineColor, size: 1 },
      tickText: { show: true, color: textColor, size: 10.5, family: 'JetBrains Mono, monospace' },
      tickLine: { show: true, size: 1, length: 3, color: axisLineColor },
    },
    separator: {
      size: 1,
      color: axisLineColor,
      fill: true,
      activeBackgroundColor: 'rgba(56, 189, 248, 0.25)',
    },
    crosshair: {
      show: true,
      horizontal: {
        show: true,
        line: { show: true, style: 'dashed', dashedValue: [4, 2], size: 1, color: crossColor },
        text: {
          show: true,
          style: 'fill',
          color: '#F8FAFC',
          size: 10.5,
          family: 'JetBrains Mono, monospace',
          weight: '600',
          borderStyle: 'solid',
          borderSize: 1,
          borderColor: isDark ? '#475569' : '#334155',
          borderRadius: 3,
          backgroundColor: isDark ? '#1E293B' : '#0F172A',
          paddingLeft: 5,
          paddingRight: 5,
          paddingTop: 3,
          paddingBottom: 3,
        },
      },
      vertical: {
        show: true,
        line: { show: true, style: 'dashed', dashedValue: [4, 2], size: 1, color: crossColor },
        text: {
          show: true,
          style: 'fill',
          color: '#F8FAFC',
          size: 10.5,
          family: 'JetBrains Mono, monospace',
          weight: '600',
          borderStyle: 'solid',
          borderSize: 1,
          borderColor: isDark ? '#38BDF8' : '#0284C7',
          borderRadius: 3,
          backgroundColor: isDark ? '#0F172A' : '#0F172A',
          paddingLeft: 6,
          paddingRight: 6,
          paddingTop: 3,
          paddingBottom: 3,
        },
      },
    },
  };
}
