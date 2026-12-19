import {
  defineDrawing,
  registerNativeIndicator,
  registerRendererLayer,
  stableSeriesId,
  type DrawingBox,
  type DrawingLabel,
  type DrawingLine,
  type DrawingShape,
  type Fill,
  type InputValue,
  type NativeIndicator,
  type NativeIndicatorContext,
  type NativeIndicatorOutput,
  type OHLCV,
  type PriceLine,
  type RendererLayerArgs,
  type RendererLayerInstance,
  type SeriesPoint,
  type SeriesSpec,
} from '@luxalgo/vela/plugin';
import type { Vela } from '@luxalgo/vela';
import type {
  ChartOhlcvBar,
  IndicatorInstanceConfig,
  IndicatorLevelsConfig,
  IndicatorPriceSource,
} from '../../types/market';
import {
  computeAltronOverlay,
  normalizeAltronParams,
  type AltronMtfBundle,
} from '../../../server/engines/altronEngine';
import {
  evaluateGfsOnDailyBars,
  normalizeGfsParams,
  type GfsEvaluationResult,
} from '../../../server/engines/gfsEngine';
import {
  evaluateHilegaMilegaSeries,
  normalizeHilegaMode,
  type HilegaMilegaBarPoint,
  type HilegaMilegaSignalType,
  type HilegaSensitivityMode,
} from '../../../server/engines/hilegaMilegaEngine';
import {
  computeVolumeProfileBins,
  findSessionBreakIndices,
} from './chartPhase2Helpers';
import {
  computeStrikeOiProfileBars,
  detectOiWriterRangeAndTraps,
  type OiProfileDisplayMode,
  type OiSessionSnapshot,
  type OiSrSummary,
} from './chartOiOverlayUtils';
import type { ExtendedChartBar } from './drawingTools';

// =============================================================================
// DRAWING TOOL MAPPING (Indus Tool ID <-> Vela Built-in / Plugin Type Key)
// =============================================================================

export const DRAWING_TOOL_TO_VELA_TYPE: Record<string, string> = {
  segment: 'trendline',
  rayLine: 'ray',
  straightLine: 'extendedline',
  horizontalStraightLine: 'hline',
  horizontalRayLine: 'hray',
  priceLine: 'pricelabel',
  verticalStraightLine: 'vline',
  anchoredVwap: 'anchoredvwap',
  parallelStraightLine: 'parallelchannel',
  priceChannelLine: 'disjointchannel',
  fibonacciLine: 'fibretracement',
  fibExtension: 'fibextension',
  measureRuler: 'datepricerange',
  fixedRangeVolumeProfile: 'fixedrangevp',
  longPosition: 'indus.longPosition',
  shortPosition: 'indus.shortPosition',
  rectBox: 'box',
  brush: 'freehand',
  simpleAnnotation: 'callout',
  simpleTag: 'pricenote',
  dcfTargetLine: 'indus.dcfTargetLine',
  alertTargetLine: 'indus.alertTargetLine',
  deskEventMarker: 'indus.deskEventMarker',
  strategyTradeConnector: 'indus.strategyTradeConnector',
};

const VELA_TO_DRAWING_TOOL: Record<string, string> = Object.fromEntries(
  Object.entries(DRAWING_TOOL_TO_VELA_TYPE).map(([k, v]) => [v, k])
);

export function mapDrawingToolToVela(toolId: string): string {
  return DRAWING_TOOL_TO_VELA_TYPE[toolId] ?? toolId;
}

export function mapVelaToolToDrawingId(velaType: string): string {
  return VELA_TO_DRAWING_TOOL[velaType] ?? velaType;
}

// =============================================================================
// HEIKIN-ASHI TRANSFORM
// =============================================================================

export function toHeikinAshiBars(bars: ChartOhlcvBar[]): ExtendedChartBar[] {
  const out: ExtendedChartBar[] = [];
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
      ...(typeof b.oi === 'number' ? { oi: b.oi } : {}),
      niftyClose: b.niftyClose,
      compareClose: b.compareClose,
    });
  }
  return out;
}

// =============================================================================
// SHARED EXTERNAL CONTEXT FOR DESK INDICATORS
// =============================================================================

export interface DeskCanvasLayerState {
  showVolumeProfile: boolean;
  showOiProfile?: boolean;
  oiProfileMode?: OiProfileDisplayMode;
  showOiWriterRange?: boolean;
  oiSummary?: OiSrSummary | null;
  oiSessionSnapshots?: OiSessionSnapshot[];
  visibleFrom?: number | null;
  visibleTo?: number | null;
  showSessionBreaks: boolean;
  intervalMode: 'intraday' | 'daily' | 'weekly';
  isDark: boolean;
}

export interface VelaPaneExternalContext {
  bars: ExtendedChartBar[];
  rawBars: ChartOhlcvBar[];
  altronMtf: AltronMtfBundle | null;
  gfsEvaluation?: GfsEvaluationResult | null;
  compareSymbol: string | null;
  deskCanvas: DeskCanvasLayerState;
  configsById: Map<string, IndicatorInstanceConfig>;
}

export interface VelaOiProfileLayerPayload {
  enabled: boolean;
  summary: OiSrSummary | null;
  mode: OiProfileDisplayMode;
  showWriterRange: boolean;
  isDark: boolean;
  isCompact?: boolean;
}

export const OI_PROFILE_LAYER_ID = 'indus.OI_PROFILE_LAYER';

export function pushVelaOiProfileLayerData(
  chart: Vela | null | undefined,
  payload: VelaOiProfileLayerPayload | null
): void {
  if (!chart) return;
  try {
    const renderer = chart.renderer as unknown as {
      setNativeData?: (type: string, data: unknown) => void;
    };
    renderer?.setNativeData?.(OI_PROFILE_LAYER_ID, payload);
  } catch {
    // ignore transient disposal race
  }
}

export function applyVelaRightMarginForOi(
  chart: Vela | null | undefined,
  enabled: boolean,
  isCompact = false
): void {
  if (!chart) return;
  try {
    const renderer = chart.renderer as unknown as {
      applyConfig?: (cfg: unknown) => void;
    };
    renderer?.applyConfig?.({
      margins: { right: enabled ? (isCompact ? 18 : 26) : 10 },
    });
  } catch {
    // ignore
  }
}

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const rad = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  ctx.lineTo(x + rad, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
  ctx.lineTo(x, y + rad);
  ctx.quadraticCurveTo(x, y, x + rad, y);
  ctx.closePath();
}

function paintRightEdgeOiProfileCanvas(
  ctx: CanvasRenderingContext2D,
  canvas: HTMLCanvasElement,
  args: RendererLayerArgs
): void {
  const { bars, data, coords, scale, bounds, cursor } = args;
  const dpr = coords.dpr || 1;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, canvas.width / dpr, canvas.height / dpr);

  const payload = data as VelaOiProfileLayerPayload | null | undefined;
  if (
    !payload ||
    !payload.enabled ||
    !payload.summary ||
    bars.length === 0 ||
    bounds.height <= 0 ||
    coords.width <= 0
  ) {
    return;
  }

  const profileRows = computeStrikeOiProfileBars(
    payload.summary,
    scale.min,
    scale.max,
    80,
    payload.mode
  );
  if (profileRows.length === 0) return;

  const plotW = coords.width;
  const isDark = payload.isDark;
  const isCompact = Boolean(payload.isCompact) || plotW < 520;
  const panelWidth = isCompact
    ? Math.min(185, Math.max(128, Math.round(plotW * 0.36)))
    : Math.min(248, Math.max(168, Math.round(plotW * 0.25)));
  const panelLeft = Math.max(0, plotW - panelWidth);
  const paneTop = bounds.top;
  const paneBottom = bounds.top + bounds.height;

  ctx.save();
  ctx.beginPath();
  ctx.rect(0, paneTop, plotW, bounds.height);
  ctx.clip();

  // 1. Optional full-plot subtle Writer-Controlled Range Band (Put MAX ↓ -> Call MAX ↑)
  if (payload.showWriterRange) {
    const writerZones = detectOiWriterRangeAndTraps(payload.summary, scale.min, scale.max);
    if (
      writerZones.inRange &&
      writerZones.putSupportStrike != null &&
      writerZones.callResistanceStrike != null
    ) {
      const yTop = coords.priceToY(writerZones.callResistanceStrike, scale, bounds);
      const yBot = coords.priceToY(writerZones.putSupportStrike, scale, bounds);
      const bandTop = Math.min(yTop, yBot);
      const bandH = Math.abs(yBot - yTop);
      if (bandH >= 2) {
        ctx.fillStyle = isDark ? 'rgba(56, 189, 248, 0.042)' : 'rgba(14, 165, 233, 0.048)';
        ctx.fillRect(0, bandTop, plotW, bandH);
      }
    }
  }

  // 2. Right-edge pinned column backdrop gradient (flush against price axis)
  const bgGrad = ctx.createLinearGradient(Math.max(0, panelLeft - 18), 0, plotW, 0);
  bgGrad.addColorStop(0, isDark ? 'rgba(9, 13, 22, 0)' : 'rgba(248, 250, 252, 0)');
  bgGrad.addColorStop(0.14, isDark ? 'rgba(9, 13, 22, 0.56)' : 'rgba(248, 250, 252, 0.68)');
  bgGrad.addColorStop(1, isDark ? 'rgba(9, 13, 22, 0.78)' : 'rgba(248, 250, 252, 0.86)');
  ctx.fillStyle = bgGrad;
  ctx.fillRect(Math.max(0, panelLeft - 18), paneTop, plotW - Math.max(0, panelLeft - 18), bounds.height);

  // Subtle left hairline separating candle plot from right-edge OI ladder
  ctx.strokeStyle = isDark ? 'rgba(148, 163, 184, 0.16)' : 'rgba(100, 116, 139, 0.18)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(panelLeft + 0.5, paneTop);
  ctx.lineTo(panelLeft + 0.5, paneBottom);
  ctx.stroke();

  // Mode-specific geometry inside right-edge panel
  const mode = payload.mode;
  const needsSpine = mode === 'CHG_OI' || mode === 'NET_PUT_CALL';
  const spineX = Math.round(panelLeft + panelWidth * 0.56);
  const leftWingMaxW = Math.max(24, spineX - (panelLeft + 8));
  const rightWingMaxW = Math.max(22, plotW - 4 - spineX);
  const rightBarEdge = plotW - 2;
  const maxBarW = Math.max(36, panelWidth - 10);

  if (needsSpine) {
    const lowestY = coords.priceToY(profileRows[0].peBottom, scale, bounds);
    const highestY = coords.priceToY(profileRows[profileRows.length - 1].ceTop, scale, bounds);
    ctx.strokeStyle = isDark ? 'rgba(226, 232, 240, 0.34)' : 'rgba(51, 65, 85, 0.34)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(spineX + 0.5, Math.min(lowestY, highestY));
    ctx.lineTo(spineX + 0.5, Math.max(lowestY, highestY));
    ctx.stroke();
  }

  // Hover hit-test against right-edge OI column
  let hoveredIdx = -1;
  if (
    cursor &&
    cursor.x >= panelLeft - 8 &&
    cursor.x <= plotW &&
    cursor.y >= paneTop &&
    cursor.y <= paneBottom
  ) {
    let bestDist = Infinity;
    for (let i = 0; i < profileRows.length; i++) {
      const yMid = coords.priceToY(profileRows[i].strike, scale, bounds);
      const yCeT = coords.priceToY(profileRows[i].ceTop, scale, bounds);
      const yPeB = coords.priceToY(profileRows[i].peBottom, scale, bounds);
      const halfBand = Math.max(7, Math.abs(yPeB - yCeT) / 2 + 2);
      const d = Math.abs(cursor.y - yMid);
      if (d <= halfBand && d < bestDist) {
        bestDist = d;
        hoveredIdx = i;
      }
    }
  }

  // 3. Draw horizontal bars per strike
  for (let i = 0; i < profileRows.length; i++) {
    const row = profileRows[i];
    const yCeTop = coords.priceToY(row.ceTop, scale, bounds);
    const yCeBot = coords.priceToY(row.ceBottom, scale, bounds);
    const yPeTop = coords.priceToY(row.peTop, scale, bounds);
    const yPeBot = coords.priceToY(row.peBottom, scale, bounds);
    const yStrike = coords.priceToY(row.strike, scale, bounds);

    const ceY = Math.min(yCeTop, yCeBot);
    const ceH = Math.max(2, Math.abs(yCeBot - yCeTop));
    const peY = Math.min(yPeTop, yPeBot);
    const peH = Math.max(2, Math.abs(yPeBot - yPeTop));

    if (i === hoveredIdx) {
      const rowTop = Math.min(ceY, peY) - 1;
      const rowBot = Math.max(ceY + ceH, peY + peH) + 1;
      ctx.fillStyle = isDark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(15, 23, 42, 0.06)';
      ctx.fillRect(panelLeft, rowTop, panelWidth, Math.max(4, rowBot - rowTop));
    }

    const isCeBound = row.isTopCallWall || row.isMaxOiAbove;
    const isPeBound = row.isTopPutWall || row.isMaxOiBelow;

    if (mode === 'TOTAL_OI') {
      if (row.ceOi > 0) {
        const w = Math.max(2, Math.round(row.ceTotalRatio * maxBarW));
        ctx.fillStyle = isCeBound
          ? 'rgba(244, 63, 94, 0.58)'
          : row.isAtm
          ? 'rgba(244, 63, 94, 0.42)'
          : 'rgba(244, 63, 94, 0.28)';
        ctx.fillRect(rightBarEdge - w, ceY, w, ceH);
        if (isCeBound) {
          ctx.strokeStyle = 'rgba(251, 113, 133, 0.95)';
          ctx.lineWidth = 1;
          ctx.strokeRect(rightBarEdge - w + 0.5, ceY + 0.5, Math.max(1, w - 1), Math.max(1, ceH - 1));
        }
      }
      if (row.peOi > 0) {
        const w = Math.max(2, Math.round(row.peTotalRatio * maxBarW));
        ctx.fillStyle = isPeBound
          ? 'rgba(16, 185, 129, 0.58)'
          : row.isAtm
          ? 'rgba(16, 185, 129, 0.42)'
          : 'rgba(16, 185, 129, 0.28)';
        ctx.fillRect(rightBarEdge - w, peY, w, peH);
        if (isPeBound) {
          ctx.strokeStyle = 'rgba(52, 211, 153, 0.95)';
          ctx.lineWidth = 1;
          ctx.strokeRect(rightBarEdge - w + 0.5, peY + 0.5, Math.max(1, w - 1), Math.max(1, peH - 1));
        }
      }
    } else if (mode === 'CHG_OI') {
      if (row.ceOiChange !== 0) {
        if (row.ceRatio >= 0) {
          const w = Math.max(2, Math.round(row.ceRatio * leftWingMaxW));
          ctx.fillStyle = isCeBound ? 'rgba(244, 63, 94, 0.68)' : 'rgba(244, 63, 94, 0.44)';
          ctx.fillRect(spineX - w, ceY, w, ceH);
          if (isCeBound) {
            ctx.strokeStyle = '#FB7185';
            ctx.lineWidth = 1;
            ctx.strokeRect(spineX - w + 0.5, ceY + 0.5, Math.max(1, w - 1), Math.max(1, ceH - 1));
          }
        } else {
          const w = Math.max(2, Math.round(Math.abs(row.ceRatio) * rightWingMaxW));
          ctx.fillStyle = 'rgba(245, 158, 11, 0.16)';
          ctx.fillRect(spineX, ceY, w, ceH);
          ctx.save();
          ctx.setLineDash([3, 2]);
          ctx.strokeStyle = '#F59E0B';
          ctx.lineWidth = 1.2;
          ctx.strokeRect(spineX + 0.5, ceY + 0.5, Math.max(1, w - 1), Math.max(1, ceH - 1));
          ctx.restore();
        }
      }
      if (row.peOiChange !== 0) {
        if (row.peRatio >= 0) {
          const w = Math.max(2, Math.round(row.peRatio * leftWingMaxW));
          ctx.fillStyle = isPeBound ? 'rgba(16, 185, 129, 0.68)' : 'rgba(16, 185, 129, 0.44)';
          ctx.fillRect(spineX - w, peY, w, peH);
          if (isPeBound) {
            ctx.strokeStyle = '#34D399';
            ctx.lineWidth = 1;
            ctx.strokeRect(spineX - w + 0.5, peY + 0.5, Math.max(1, w - 1), Math.max(1, peH - 1));
          }
        } else {
          const w = Math.max(2, Math.round(Math.abs(row.peRatio) * rightWingMaxW));
          ctx.fillStyle = 'rgba(34, 211, 238, 0.16)';
          ctx.fillRect(spineX, peY, w, peH);
          ctx.save();
          ctx.setLineDash([3, 2]);
          ctx.strokeStyle = '#22D3EE';
          ctx.lineWidth = 1.2;
          ctx.strokeRect(spineX + 0.5, peY + 0.5, Math.max(1, w - 1), Math.max(1, peH - 1));
          ctx.restore();
        }
      }
    } else if (mode === 'COMBINED') {
      const cePad = ceH * 0.24;
      const pePad = peH * 0.24;
      if (row.ceOi > 0) {
        const totW = Math.max(2, Math.round(row.ceTotalRatio * maxBarW));
        ctx.fillStyle = 'rgba(244, 63, 94, 0.17)';
        ctx.fillRect(rightBarEdge - totW, ceY, totW, ceH);
        if (isCeBound) {
          ctx.strokeStyle = 'rgba(251, 113, 133, 0.6)';
          ctx.lineWidth = 1;
          ctx.strokeRect(rightBarEdge - totW + 0.5, ceY + 0.5, Math.max(1, totW - 1), Math.max(1, ceH - 1));
        }
      }
      if (row.ceOiChange !== 0) {
        const chgW = Math.max(2, Math.round(Math.abs(row.ceRatio) * maxBarW * 0.74));
        const isAdd = row.ceRatio >= 0;
        const innerH = Math.max(2, ceH - cePad * 2);
        const innerY = ceY + cePad;
        ctx.fillStyle = isAdd ? 'rgba(244, 63, 94, 0.76)' : 'rgba(245, 158, 11, 0.24)';
        ctx.fillRect(rightBarEdge - chgW, innerY, chgW, innerH);
        if (!isAdd) {
          ctx.save();
          ctx.setLineDash([3, 2]);
          ctx.strokeStyle = '#F59E0B';
          ctx.lineWidth = 1;
          ctx.strokeRect(rightBarEdge - chgW + 0.5, innerY + 0.5, Math.max(1, chgW - 1), Math.max(1, innerH - 1));
          ctx.restore();
        }
      }
      if (row.peOi > 0) {
        const totW = Math.max(2, Math.round(row.peTotalRatio * maxBarW));
        ctx.fillStyle = 'rgba(16, 185, 129, 0.17)';
        ctx.fillRect(rightBarEdge - totW, peY, totW, peH);
        if (isPeBound) {
          ctx.strokeStyle = 'rgba(52, 211, 153, 0.6)';
          ctx.lineWidth = 1;
          ctx.strokeRect(rightBarEdge - totW + 0.5, peY + 0.5, Math.max(1, totW - 1), Math.max(1, peH - 1));
        }
      }
      if (row.peOiChange !== 0) {
        const chgW = Math.max(2, Math.round(Math.abs(row.peRatio) * maxBarW * 0.74));
        const isAdd = row.peRatio >= 0;
        const innerH = Math.max(2, peH - pePad * 2);
        const innerY = peY + pePad;
        ctx.fillStyle = isAdd ? 'rgba(16, 185, 129, 0.76)' : 'rgba(34, 211, 238, 0.24)';
        ctx.fillRect(rightBarEdge - chgW, innerY, chgW, innerH);
        if (!isAdd) {
          ctx.save();
          ctx.setLineDash([3, 2]);
          ctx.strokeStyle = '#22D3EE';
          ctx.lineWidth = 1;
          ctx.strokeRect(rightBarEdge - chgW + 0.5, innerY + 0.5, Math.max(1, chgW - 1), Math.max(1, innerH - 1));
          ctx.restore();
        }
      }
    } else if (mode === 'NET_PUT_CALL') {
      const combTop = Math.min(ceY, peY);
      const combBot = Math.max(ceY + ceH, peY + peH);
      const barH = Math.max(3, Math.round((combBot - combTop) * 0.68));
      const barY = yStrike - barH / 2;
      if (row.netRatio >= 0) {
        const w = Math.max(2, Math.round(row.netRatio * leftWingMaxW));
        ctx.fillStyle = isPeBound ? 'rgba(16, 185, 129, 0.66)' : 'rgba(16, 185, 129, 0.38)';
        ctx.fillRect(spineX - w, barY, w, barH);
        if (isPeBound) {
          ctx.strokeStyle = '#34D399';
          ctx.lineWidth = 1;
          ctx.strokeRect(spineX - w + 0.5, barY + 0.5, Math.max(1, w - 1), Math.max(1, barH - 1));
        }
      } else {
        const w = Math.max(2, Math.round(Math.abs(row.netRatio) * rightWingMaxW));
        ctx.fillStyle = isCeBound ? 'rgba(244, 63, 94, 0.66)' : 'rgba(244, 63, 94, 0.38)';
        ctx.fillRect(spineX, barY, w, barH);
        if (isCeBound) {
          ctx.strokeStyle = '#FB7185';
          ctx.lineWidth = 1;
          ctx.strokeRect(spineX + 0.5, barY + 0.5, Math.max(1, w - 1), Math.max(1, barH - 1));
        }
      }
    }

    // Center strike tick inside panel
    ctx.strokeStyle = row.isAtm
      ? 'rgba(245, 158, 11, 0.65)'
      : row.isMaxOiAbove
      ? 'rgba(251, 113, 133, 0.65)'
      : row.isMaxOiBelow
      ? 'rgba(52, 211, 153, 0.65)'
      : isDark
      ? 'rgba(148, 163, 184, 0.18)'
      : 'rgba(71, 85, 105, 0.18)';
    ctx.lineWidth = row.isAtm || row.isMaxOiAbove || row.isMaxOiBelow ? 1 : 0.75;
    ctx.beginPath();
    ctx.moveTo(panelLeft, yStrike + 0.5);
    ctx.lineTo(rightBarEdge, yStrike + 0.5);
    ctx.stroke();
  }

  // 4. Right-aligned collision-free strike labels (highest priority first: ATM/MAX/Walls/Hover, then evenly strided)
  ctx.font = '600 10px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace';
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';

  const labelStep =
    profileRows.length <= 14
      ? 1
      : profileRows.length <= 28
      ? 2
      : Math.ceil(profileRows.length / 12);

  const drawnLabelYs: number[] = [];
  const canPlaceLabelAtY = (y: number): boolean => {
    if (y < paneTop + 26 || y > paneBottom - 10) return false;
    for (const prevY of drawnLabelYs) {
      if (Math.abs(y - prevY) < 13) return false;
    }
    return true;
  };

  const paintStrikeLabel = (rowIdx: number, highlight: boolean) => {
    const row = profileRows[rowIdx];
    const yStrike = coords.priceToY(row.strike, scale, bounds);
    if (!canPlaceLabelAtY(yStrike)) return;
    drawnLabelYs.push(yStrike);

    const isMaxPain = payload.summary!.maxPainStrike > 0 && row.strike === payload.summary!.maxPainStrike;
    const isKey =
      highlight ||
      row.isAtm ||
      row.isMaxOiAbove ||
      row.isMaxOiBelow ||
      row.isTopCallWall ||
      row.isTopPutWall ||
      isMaxPain ||
      row.isCallUnwindTrap ||
      row.isPutUnwindTrap;

    const textColor = row.isAtm
      ? '#FBBF24'
      : row.isMaxOiAbove || row.isTopCallWall
      ? '#FDA4AF'
      : row.isMaxOiBelow || row.isTopPutWall
      ? '#6EE7B7'
      : row.isCallUnwindTrap
      ? '#FCD34D'
      : row.isPutUnwindTrap
      ? '#67E8F9'
      : isDark
      ? 'rgba(226, 232, 240, 0.88)'
      : 'rgba(15, 23, 42, 0.88)';

    // Compact label inside narrower panes so numbers never clip outside panelLeft
    const text = isCompact
      ? `${row.strike.toLocaleString('en-IN')}${
          row.isAtm ? ' ATM' : row.isMaxOiAbove ? ' MAX↑' : row.isMaxOiBelow ? ' MAX↓' : ''
        }`
      : row.labelText;

    ctx.font = `${isKey ? '700' : '500'} 10px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace`;
    const metrics = ctx.measureText(text);
    const padX = 4;
    const pillW = Math.min(panelWidth - 6, metrics.width + padX * 2);
    const pillH = 13;
    const labelRightX = plotW - 4;

    if (highlight || isKey) {
      drawRoundedRectPath(ctx, labelRightX - pillW, yStrike - pillH / 2, pillW, pillH, 3);
      ctx.fillStyle = isDark ? 'rgba(9, 13, 22, 0.82)' : 'rgba(255, 255, 255, 0.88)';
      ctx.fill();
    } else {
      ctx.strokeStyle = isDark ? 'rgba(9, 13, 22, 0.78)' : 'rgba(255, 255, 255, 0.88)';
      ctx.lineWidth = 2.5;
      ctx.strokeText(text, labelRightX - 2, yStrike);
    }

    ctx.fillStyle = textColor;
    ctx.fillText(text, labelRightX - (highlight || isKey ? padX : 2), yStrike);
  };

  // Pass 1: Hovered + Key structural levels
  for (let i = 0; i < profileRows.length; i++) {
    const r = profileRows[i];
    const isMaxPain = payload.summary.maxPainStrike > 0 && r.strike === payload.summary.maxPainStrike;
    if (
      i === hoveredIdx ||
      r.isAtm ||
      r.isMaxOiAbove ||
      r.isMaxOiBelow ||
      r.isTopCallWall ||
      r.isTopPutWall ||
      isMaxPain ||
      r.isCallUnwindTrap ||
      r.isPutUnwindTrap
    ) {
      paintStrikeLabel(i, i === hoveredIdx);
    }
  }
  // Pass 2: Strided intermediate strikes
  for (let i = 0; i < profileRows.length; i++) {
    if (i % labelStep === 0) paintStrikeLabel(i, false);
  }

  // 5. Floating Hover Inspection Card beside the right-edge column
  if (hoveredIdx >= 0 && cursor) {
    const row = profileRows[hoveredIdx];
    const lines = row.tooltipText.split('\n');
    ctx.font = '600 10.5px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace';
    let maxTextW = 0;
    for (const ln of lines) {
      const w = ctx.measureText(ln).width;
      if (w > maxTextW) maxTextW = w;
    }
    const cardW = Math.min(plotW - 16, Math.round(maxTextW + 20));
    const lineH = 15;
    const cardH = lines.length * lineH + 14;
    const cardX = Math.max(8, panelLeft - cardW - 10);
    const idealY = cursor.y - cardH / 2;
    const cardY = Math.max(paneTop + 8, Math.min(paneBottom - cardH - 8, idealY));

    drawRoundedRectPath(ctx, cardX, cardY, cardW, cardH, 6);
    ctx.fillStyle = isDark ? 'rgba(15, 23, 42, 0.94)' : 'rgba(255, 255, 255, 0.96)';
    ctx.fill();
    ctx.strokeStyle = isDark ? 'rgba(148, 163, 184, 0.32)' : 'rgba(100, 116, 139, 0.30)';
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    for (let li = 0; li < lines.length; li++) {
      const textLine = lines[li];
      ctx.font =
        li === 0
          ? '700 10.5px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace'
          : '500 10.5px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace';
      ctx.fillStyle =
        li === 0
          ? isDark
            ? '#F8FAFC'
            : '#0F172A'
          : textLine.startsWith('Call OI')
          ? isDark
            ? '#FDA4AF'
            : '#BE123C'
          : textLine.startsWith('Put OI')
          ? isDark
            ? '#6EE7B7'
            : '#047857'
          : isDark
          ? '#CBD5E1'
          : '#334155';
      ctx.fillText(textLine, cardX + 10, cardY + 7 + li * lineH);
    }
  }

  ctx.restore();
}

function createRightEdgeOiProfileLayer(): RendererLayerInstance {
  let canvas: HTMLCanvasElement | null = null;
  let ctx: CanvasRenderingContext2D | null = null;
  return {
    mount(el: HTMLCanvasElement) {
      canvas = el;
      ctx = el.getContext('2d');
    },
    render(args: RendererLayerArgs) {
      if (!canvas || !ctx) return;
      paintRightEdgeOiProfileCanvas(ctx, canvas, args);
    },
    destroy() {
      canvas = null;
      ctx = null;
    },
  };
}

const externalContextByPane = new Map<string, VelaPaneExternalContext>();
const indicatorToPaneMap = new Map<string, string>();

export function setVelaPaneExternalContext(
  paneKey: string,
  ctx: VelaPaneExternalContext
): void {
  externalContextByPane.set(paneKey, ctx);
}

export function updateVelaPaneLiveBars(
  paneKey: string,
  bars: VelaPaneExternalContext['bars'],
  rawBars: VelaPaneExternalContext['rawBars']
): void {
  const existing = externalContextByPane.get(paneKey);
  if (!existing) return;
  existing.bars = bars;
  existing.rawBars = rawBars;
}

export function clearVelaPaneExternalContext(paneKey: string): void {
  externalContextByPane.delete(paneKey);
}

export function updateVelaDeskVisibleRange(
  paneKey: string,
  visibleFrom: number,
  visibleTo: number
): boolean {
  const existing = externalContextByPane.get(paneKey);
  if (!existing) return false;
  if (!existing.deskCanvas.showVolumeProfile && !existing.deskCanvas.showOiProfile) {
    return false;
  }
  existing.deskCanvas = {
    ...existing.deskCanvas,
    visibleFrom,
    visibleTo,
  };
  return true;
}

export function bindVelaIndicatorToPane(indicatorId: string, paneKey: string): void {
  indicatorToPaneMap.set(indicatorId, paneKey);
}

export function unbindVelaIndicator(indicatorId: string): void {
  indicatorToPaneMap.delete(indicatorId);
}

function getExternalForIndicator(
  ctx: NativeIndicatorContext,
  inputs: Record<string, InputValue>
): {
  paneCtx?: VelaPaneExternalContext;
  config?: IndicatorInstanceConfig;
} {
  const paneKey =
    (typeof inputs.__paneKey === 'string' ? inputs.__paneKey : undefined) ??
    indicatorToPaneMap.get(ctx.id);
  const paneCtx = paneKey ? externalContextByPane.get(paneKey) : undefined;
  const configId = typeof inputs.__configId === 'string' ? inputs.__configId : ctx.id;
  const config = paneCtx?.configsById.get(configId);
  return { paneCtx, config };
}

// =============================================================================
// TECHNICAL MATH HELPERS
// =============================================================================

function getSourceValue(bar: OHLCV, source: IndicatorPriceSource = 'close'): number {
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
    default:
      return bar.close;
  }
}

function calcSma(values: number[], period: number): Array<number | null> {
  const n = Math.max(1, Math.round(period));
  const out: Array<number | null> = new Array(values.length).fill(null);
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    sum += values[i];
    if (i >= n) sum -= values[i - n];
    if (i >= n - 1) out[i] = sum / n;
  }
  return out;
}

function calcEma(values: number[], period: number): Array<number | null> {
  const n = Math.max(1, Math.round(period));
  const out: Array<number | null> = new Array(values.length).fill(null);
  if (values.length < n) return out;
  let sum = 0;
  for (let i = 0; i < n; i++) sum += values[i];
  let ema = sum / n;
  out[n - 1] = ema;
  const k = 2 / (n + 1);
  for (let i = n; i < values.length; i++) {
    ema = values[i] * k + ema * (1 - k);
    out[i] = ema;
  }
  return out;
}

function calcWma(values: Array<number | null>, period: number): Array<number | null> {
  const n = Math.max(1, Math.round(period));
  const out: Array<number | null> = new Array(values.length).fill(null);
  const denom = (n * (n + 1)) / 2;
  for (let i = n - 1; i < values.length; i++) {
    let weighted = 0;
    let valid = true;
    for (let j = 0; j < n; j++) {
      const v = values[i - n + 1 + j];
      if (v == null || !Number.isFinite(v)) {
        valid = false;
        break;
      }
      weighted += v * (j + 1);
    }
    if (valid) out[i] = weighted / denom;
  }
  return out;
}

function calcHullMa(values: number[], period: number): Array<number | null> {
  const n = Math.max(2, Math.round(period));
  const half = Math.max(1, Math.floor(n / 2));
  const sqrtN = Math.max(1, Math.round(Math.sqrt(n)));
  const wmaHalf = calcWma(values, half);
  const wmaFull = calcWma(values, n);
  const diff: Array<number | null> = values.map((_, i) =>
    wmaHalf[i] != null && wmaFull[i] != null ? 2 * wmaHalf[i]! - wmaFull[i]! : null
  );
  return calcWma(diff, sqrtN);
}

function calcStdDev(values: number[], period: number, sma: Array<number | null>): Array<number | null> {
  const n = Math.max(1, Math.round(period));
  const out: Array<number | null> = new Array(values.length).fill(null);
  for (let i = n - 1; i < values.length; i++) {
    const mean = sma[i];
    if (mean == null) continue;
    let sq = 0;
    for (let j = i - n + 1; j <= i; j++) {
      const d = values[j] - mean;
      sq += d * d;
    }
    out[i] = Math.sqrt(sq / n);
  }
  return out;
}

function calcTrueRange(bars: readonly OHLCV[]): number[] {
  return bars.map((b, i) => {
    if (i === 0) return b.high - b.low;
    const prevClose = bars[i - 1].close;
    return Math.max(b.high - b.low, Math.abs(b.high - prevClose), Math.abs(b.low - prevClose));
  });
}

function calcRma(values: number[], period: number): Array<number | null> {
  const n = Math.max(1, Math.round(period));
  const out: Array<number | null> = new Array(values.length).fill(null);
  if (values.length < n) return out;
  let sum = 0;
  for (let i = 0; i < n; i++) sum += values[i];
  let prev = sum / n;
  out[n - 1] = prev;
  for (let i = n; i < values.length; i++) {
    prev = (prev * (n - 1) + values[i]) / n;
    out[i] = prev;
  }
  return out;
}

function toSeriesPoints(bars: readonly OHLCV[], vals: Array<number | null>): SeriesPoint[] {
  return bars.map((b, i) => ({
    time: b.time,
    value: vals[i] != null && Number.isFinite(vals[i]!) ? Number(vals[i]!.toFixed(4)) : null,
  }));
}

function makeLineSeries(
  instanceId: string,
  title: string,
  ordinal: number,
  bars: readonly OHLCV[],
  vals: Array<number | null>,
  color: string,
  width = 1.5,
  lineStyle: 'solid' | 'dashed' | 'dotted' = 'solid',
  overlay = true
): SeriesSpec {
  return {
    id: stableSeriesId({ instanceId, kind: 'line', title, ordinal }),
    title,
    paneId: '',
    kind: 'line',
    overlay,
    points: toSeriesPoints(bars, vals),
    style: { color, width, lineStyle },
  };
}

function makePriceLines(
  instanceId: string,
  levels?: IndicatorLevelsConfig
): PriceLine[] {
  if (!levels?.showLevels) return [];
  const out: PriceLine[] = [];
  if (typeof levels.overbought === 'number') {
    out.push({
      id: stableSeriesId({ instanceId, kind: 'hline', title: 'upper', ordinal: 0 }),
      paneId: '',
      price: levels.overbought,
      color: 'rgba(239,68,68,0.65)',
      lineStyle: 'dashed',
      width: 1,
    });
  }
  if (typeof levels.midline === 'number') {
    out.push({
      id: stableSeriesId({ instanceId, kind: 'hline', title: 'middle', ordinal: 1 }),
      paneId: '',
      price: levels.midline,
      color: 'rgba(148,163,184,0.55)',
      lineStyle: 'dotted',
      width: 1,
    });
  }
  if (typeof levels.oversold === 'number') {
    out.push({
      id: stableSeriesId({ instanceId, kind: 'hline', title: 'lower', ordinal: 2 }),
      paneId: '',
      price: levels.oversold,
      color: 'rgba(16,185,129,0.65)',
      lineStyle: 'dashed',
      width: 1,
    });
  }
  return out;
}

function getConfigSource(cfg?: IndicatorInstanceConfig): IndicatorPriceSource {
  const s = cfg?.params?.source;
  if (
    s === 'open' ||
    s === 'high' ||
    s === 'low' ||
    s === 'hl2' ||
    s === 'hlc3' ||
    s === 'ohlc4'
  ) {
    return s;
  }
  return 'close';
}

function makeSimpleBox(params: {
  id: string;
  left: number;
  top: number;
  right: number;
  bottom: number;
  bgColor?: string;
  borderColor?: string;
  borderWidth?: number;
  borderStyle?: 'solid' | 'dashed' | 'dotted';
}): DrawingBox {
  return {
    id: params.id,
    paneId: '',
    xloc: 'bar_time',
    left: params.left,
    top: params.top,
    right: params.right,
    bottom: params.bottom,
    extend: 'none',
    bgColor: params.bgColor,
    borderColor: params.borderColor,
    borderWidth: params.borderWidth ?? 1,
    borderStyle: params.borderStyle ?? 'solid',
    textSize: 'small',
    hAlign: 'center',
    vAlign: 'center',
    wrap: false,
    fontFamily: 'default',
    bold: false,
    italic: false,
  };
}

function numParam(
  cfg: IndicatorInstanceConfig | undefined,
  inputs: Record<string, InputValue>,
  key: string,
  fallback: number
): number {
  const fromCfg = cfg?.params?.[key];
  if (typeof fromCfg === 'number' && Number.isFinite(fromCfg)) return fromCfg;
  const fromIn = inputs[key];
  if (typeof fromIn === 'number' && Number.isFinite(fromIn)) return fromIn;
  return fallback;
}

function boolParam(
  cfg: IndicatorInstanceConfig | undefined,
  inputs: Record<string, InputValue>,
  key: string,
  fallback: boolean
): boolean {
  const fromCfg = cfg?.params?.[key];
  if (typeof fromCfg === 'boolean') return fromCfg;
  const fromIn = inputs[key];
  if (typeof fromIn === 'boolean') return fromIn;
  return fallback;
}

function strParam(
  cfg: IndicatorInstanceConfig | undefined,
  inputs: Record<string, InputValue>,
  key: string,
  fallback: string
): string {
  const fromCfg = cfg?.params?.[key];
  if (typeof fromCfg === 'string' && fromCfg.trim()) return fromCfg;
  const fromIn = inputs[key];
  if (typeof fromIn === 'string' && fromIn.trim()) return fromIn;
  return fallback;
}

const HILEGA_MARKER_STYLE: Partial<
  Record<HilegaMilegaSignalType, { text: string; color: string; below: boolean }>
> = {
  BOTTOM_REVERSAL_BUY: { text: 'BTM BUY', color: '#10B981', below: true },
  ADD_LONG_20SMA: { text: 'ADD 20', color: '#14B8A6', below: true },
  HIGH_BREAKOUT_LONG: { text: 'HI BRK', color: '#6366F1', below: true },
  EXIT_SHORT: { text: 'EXIT S', color: '#06B6D4', below: true },
  TOP_REVERSAL_SHORT: { text: 'TOP SHT', color: '#F43F5E', below: false },
  ADD_SHORT_20SMA: { text: 'S-ADD 20', color: '#F97316', below: false },
  LOW_BREAKDOWN_SHORT: { text: 'LO BRK', color: '#EF4444', below: false },
  EXIT_LONG: { text: 'EXIT L', color: '#F59E0B', below: false },
  EARLY_BULL_DIV: { text: 'DIV+', color: '#10B981', below: true },
  EARLY_BUY_TURN: { text: 'EB', color: '#22C55E', below: true },
  EARLY_WMA_HOOK: { text: 'HK', color: '#34D399', below: true },
  BUY_ENTRY: { text: 'BUY', color: '#16A34A', below: true },
  PULLBACK_20EMA: { text: 'PB20', color: '#0EA5E9', below: true },
  ADD_STRENGTH: { text: 'ADD', color: '#14B8A6', below: true },
  ADV_HIGH_BREAK: { text: 'HB', color: '#6366F1', below: true },
  EARLY_BEAR_DIV: { text: 'DIV-', color: '#F43F5E', below: false },
  EARLY_TRIM: { text: 'TRIM', color: '#F59E0B', below: false },
  EARLY_FULL_EXIT: { text: 'EXIT!', color: '#EF4444', below: false },
  FULL_EXIT: { text: 'EXIT', color: '#DC2626', below: false },
  EARLY_SHORT: { text: 'SHRT', color: '#FB7185', below: false },
  ADV_LOW_BREAK: { text: 'TRAP', color: '#E11D48', below: false },
};

function computeHilegaStudy(
  bars: readonly OHLCV[],
  cfg: IndicatorInstanceConfig | undefined,
  inputs: Record<string, InputValue>,
  defaultMode: HilegaSensitivityMode = 'BALANCED_EARLY'
): { points: HilegaMilegaBarPoint[]; mode: HilegaSensitivityMode } {
  const src = getConfigSource(cfg);
  const rsiLen = Math.max(1, Math.round(numParam(cfg, inputs, 'rsiLen', 9)));
  const emaLen = Math.max(1, Math.round(numParam(cfg, inputs, 'emaLen', 3)));
  const wmaLen = Math.max(1, Math.round(numParam(cfg, inputs, 'wmaLen', 21)));
  const fastEmaLen = Math.max(3, Math.round(numParam(cfg, inputs, 'fastEmaLen', 8)));
  const mode = normalizeHilegaMode(strParam(cfg, inputs, 'signalMode', defaultMode));

  const points = evaluateHilegaMilegaSeries(
    bars.map((b) => ({
      time: b.time,
      open: b.open,
      high: b.high,
      low: b.low,
      close: getSourceValue(b, src),
      volume: b.volume ?? 0,
    })),
    { rsiLen, emaLen, wmaLen, fastEmaLen, mode }
  );
  return { points, mode };
}

function buildHilegaDrawingLabels(params: {
  instanceId: string;
  bars: readonly OHLCV[];
  points: HilegaMilegaBarPoint[];
  onPricePane: boolean;
  mode?: HilegaSensitivityMode;
  showTopBottomTags?: boolean;
  minTbScore?: number;
  markerCooldownBars?: number;
}): DrawingLabel[] {
  const {
    instanceId,
    bars,
    points,
    onPricePane,
    mode,
    showTopBottomTags = true,
    minTbScore = 70,
    markerCooldownBars = 4,
  } = params;
  const isStateMachine = mode === 'STATE_MACHINE';
  const labels: DrawingLabel[] = [];
  let lastBullBar = -100;
  let lastBearBar = -100;
  let lastDirection: 'BULL' | 'BEAR' | null = null;
  let lastTopBar = -100;
  let lastBotBar = -100;

  for (let i = 0; i < points.length; i++) {
    const pt = points[i];
    if (pt.rsi9 === null) continue;
    const b = bars[i];

    // High-conviction confluence TOP! / BTM! tags
    if (showTopBottomTags && pt.tbStage === 'CONFIRMED') {
      const tbActiveScore = pt.tbKind === 'TOP' ? (pt.topScore ?? 0) : (pt.bottomScore ?? 0);
      if (tbActiveScore >= minTbScore) {
        if (pt.tbKind === 'TOP' && i - lastTopBar >= 6) {
          lastTopBar = i;
          labels.push({
            id: stableSeriesId({ instanceId, kind: 'label', title: 'hm_tb_top', ordinal: labels.length }),
            paneId: '',
            xloc: 'bar_time',
            x: b.time,
            y: onPricePane ? b.high : pt.rsi9,
            yloc: onPricePane ? 'abovebar' : 'price',
            text: `TOP!`,
            style: 'label_down',
            color: '#E11D48',
            textColor: '#FFFFFF',
            size: 'small',
            textAlign: 'center',
            tooltip: `Confirmed Top (${tbActiveScore}/100): ${(pt.tbFactors ?? []).join(' · ')}`,
            fontFamily: 'default',
            bold: true,
          });
        } else if (pt.tbKind === 'BOTTOM' && i - lastBotBar >= 6) {
          lastBotBar = i;
          labels.push({
            id: stableSeriesId({ instanceId, kind: 'label', title: 'hm_tb_btm', ordinal: labels.length }),
            paneId: '',
            xloc: 'bar_time',
            x: b.time,
            y: onPricePane ? b.low : pt.rsi9,
            yloc: onPricePane ? 'belowbar' : 'price',
            text: `BTM!`,
            style: 'label_up',
            color: '#0D9488',
            textColor: '#FFFFFF',
            size: 'small',
            textAlign: 'center',
            tooltip: `Confirmed Bottom (${tbActiveScore}/100): ${(pt.tbFactors ?? []).join(' · ')}`,
            fontFamily: 'default',
            bold: true,
          });
        }
      }
    }

    const meta = HILEGA_MARKER_STYLE[pt.signal];
    if (!meta) continue;

    const dir: 'BULL' | 'BEAR' = meta.below ? 'BULL' : 'BEAR';
    const smCooldown = Math.max(0, Math.round(markerCooldownBars));
    if (isStateMachine) {
      if (smCooldown > 0) {
        if (dir === 'BULL') {
          if (i - lastBullBar < smCooldown) continue;
          lastBullBar = i;
        } else {
          if (i - lastBearBar < smCooldown) continue;
          lastBearBar = i;
        }
      }
    } else {
      // Prevent consecutive same-direction labels from stacking on nearby bars
      if (dir === 'BULL') {
        if (lastDirection === 'BULL' && i - lastBullBar < 8) continue;
        if (i - lastBullBar < 5) continue;
        lastBullBar = i;
      } else {
        if (lastDirection === 'BEAR' && i - lastBearBar < 8) continue;
        if (i - lastBearBar < 5) continue;
        lastBearBar = i;
      }
      lastDirection = dir;
    }

    labels.push({
      id: stableSeriesId({ instanceId, kind: 'label', title: `hm_${meta.text}`, ordinal: labels.length }),
      paneId: '',
      xloc: 'bar_time',
      x: b.time,
      y: onPricePane ? (meta.below ? b.low : b.high) : pt.rsi9,
      yloc: onPricePane ? (meta.below ? 'belowbar' : 'abovebar') : 'price',
      text: meta.text,
      style: meta.below ? 'label_up' : 'label_down',
      color: meta.color,
      textColor: '#FFFFFF',
      size: isStateMachine && !onPricePane ? 'small' : 'tiny',
      textAlign: 'center',
      tooltip: pt.snapshot?.headline,
      fontFamily: 'default',
      bold: true,
    });
  }

  return labels.slice(isStateMachine ? -24 : onPricePane ? -20 : -16);
}

function createSimpleNativeIndicator(params: {
  type: string;
  title: string;
  shortTitle?: string;
  overlay: boolean;
  compute: (
    bars: readonly OHLCV[],
    ctx: NativeIndicatorContext,
    inputs: Record<string, InputValue>,
    cfg?: IndicatorInstanceConfig,
    paneCtx?: VelaPaneExternalContext
  ) => NativeIndicatorOutput;
}) {
  registerNativeIndicator({
    type: params.type,
    title: params.title,
    shortTitle: params.shortTitle ?? params.title,
    paneHint: params.overlay ? 'price' : 'new',
    overlay: params.overlay,
    multiInstance: true,
    waitsForHistory: true,
    inputsSchema: () => [],
    defaultInputs: () => ({}),
    create: (): NativeIndicator => {
      let ctx: NativeIndicatorContext | null = null;
      let latestInputs: Record<string, InputValue> = {};
      const run = () => {
        if (!ctx) return;
        const bars = ctx.bars();
        if (bars.length === 0) {
          ctx.emit({ series: [] });
          return;
        }
        const { paneCtx, config } = getExternalForIndicator(ctx, latestInputs);
        ctx.emit(params.compute(bars, ctx, latestInputs, config, paneCtx));
      };
      return {
        start: (c, inputs) => {
          ctx = c;
          latestInputs = { ...inputs };
          run();
        },
        onBars: run,
        onViewport: () => {},
        setInputs: (inputs) => {
          latestInputs = { ...inputs };
          run();
        },
        suspend: () => {},
        resume: run,
        stop: () => {
          ctx = null;
        },
      };
    },
  });
}

// =============================================================================
// REGISTER ALL INSTITUTIONAL VELA INDICATORS & CUSTOM DRAWINGS
// =============================================================================

let extensionsRegistered = false;

export function registerInstitutionalVelaExtensions(): void {
  if (extensionsRegistered) return;
  extensionsRegistered = true;

  // 1. EMA / MA Ribbon (4 lines)
  for (const kind of ['EMA', 'MA'] as const) {
    createSimpleNativeIndicator({
      type: `indus.${kind}`,
      title: kind === 'EMA' ? 'EMA Ribbon' : 'SMA Ribbon',
      shortTitle: kind === 'EMA' ? 'EMA' : 'SMA',
      overlay: true,
      compute: (bars, ctx, inputs, cfg) => {
        const src = getConfigSource(cfg);
        const vals = bars.map((b) => getSourceValue(b, src));
        const periods = [
          numParam(cfg, inputs, 'p1', 9),
          numParam(cfg, inputs, 'p2', 20),
          numParam(cfg, inputs, 'p3', 50),
          numParam(cfg, inputs, 'p4', 200),
        ];
        const defaults = ['#38BDF8', '#F59E0B', '#A855F7', '#EF4444'];
        const colors = cfg?.colors?.length ? cfg.colors : defaults;
        const series: SeriesSpec[] = [];
        periods.forEach((p, idx) => {
          if (p <= 0) return;
          const out = kind === 'EMA' ? calcEma(vals, p) : calcSma(vals, p);
          series.push(
            makeLineSeries(
              ctx.id,
              `${kind}${p}`,
              idx,
              bars,
              out,
              colors[idx] ?? defaults[idx] ?? '#38BDF8',
              cfg?.lineWidth ?? 1.5
            )
          );
        });
        return { series };
      },
    });
  }

  // 2. HULL_MA
  createSimpleNativeIndicator({
    type: 'indus.HULL_MA',
    title: 'Hull Moving Average',
    shortTitle: 'HMA',
    overlay: true,
    compute: (bars, ctx, inputs, cfg) => {
      const vals = bars.map((b) => getSourceValue(b, getConfigSource(cfg)));
      const p1 = numParam(cfg, inputs, 'p1', 20);
      const p2 = numParam(cfg, inputs, 'p2', 55);
      const c1 = cfg?.colors?.[0] ?? '#22D3EE';
      const c2 = cfg?.colors?.[1] ?? '#F472B6';
      const series = [
        makeLineSeries(ctx.id, `HMA${p1}`, 0, bars, calcHullMa(vals, p1), c1, cfg?.lineWidth ?? 1.7),
      ];
      if (p2 > 0) {
        series.push(
          makeLineSeries(ctx.id, `HMA${p2}`, 1, bars, calcHullMa(vals, p2), c2, cfg?.lineWidth ?? 1.5)
        );
      }
      return { series };
    },
  });

  // 3. TEMA
  createSimpleNativeIndicator({
    type: 'indus.TEMA',
    title: 'Triple EMA (TEMA)',
    shortTitle: 'TEMA',
    overlay: true,
    compute: (bars, ctx, inputs, cfg) => {
      const vals = bars.map((b) => getSourceValue(b, getConfigSource(cfg)));
      const p = numParam(cfg, inputs, 'period', 20);
      const e1 = calcEma(vals, p);
      const e2 = calcEma(e1.map((v) => v ?? vals[0]), p);
      const e3 = calcEma(e2.map((v) => v ?? vals[0]), p);
      const tema = vals.map((_, i) =>
        e1[i] != null && e2[i] != null && e3[i] != null ? 3 * e1[i]! - 3 * e2[i]! + e3[i]! : null
      );
      return {
        series: [
          makeLineSeries(
            ctx.id,
            `TEMA${p}`,
            0,
            bars,
            tema,
            cfg?.colors?.[0] ?? '#34D399',
            cfg?.lineWidth ?? 1.6
          ),
        ],
      };
    },
  });

  // 4. BOLL
  createSimpleNativeIndicator({
    type: 'indus.BOLL',
    title: 'Bollinger Bands',
    shortTitle: 'BB',
    overlay: true,
    compute: (bars, ctx, inputs, cfg) => {
      const vals = bars.map((b) => getSourceValue(b, getConfigSource(cfg)));
      const p = numParam(cfg, inputs, 'period', 20);
      const mult = numParam(cfg, inputs, 'stdDev', 2);
      const mid = calcSma(vals, p);
      const sd = calcStdDev(vals, p, mid);
      const up = mid.map((m, i) => (m != null && sd[i] != null ? m + mult * sd[i]! : null));
      const dn = mid.map((m, i) => (m != null && sd[i] != null ? m - mult * sd[i]! : null));
      const cUp = cfg?.colors?.[0] ?? '#38BDF8';
      const cMid = cfg?.colors?.[1] ?? '#94A3B8';
      const cDn = cfg?.colors?.[2] ?? '#38BDF8';
      const sUp = makeLineSeries(ctx.id, 'BB Upper', 0, bars, up, cUp, 1.2);
      const sMid = makeLineSeries(ctx.id, 'BB Mid', 1, bars, mid, cMid, 1.2, 'dashed');
      const sDn = makeLineSeries(ctx.id, 'BB Lower', 2, bars, dn, cDn, 1.2);
      const fills: Fill[] = [
        {
          id: stableSeriesId({ instanceId: ctx.id, kind: 'fill', title: 'BB Fill', ordinal: 0 }),
          paneId: '',
          fromSeriesId: sUp.id,
          toSeriesId: sDn.id,
          color: 'rgba(56, 189, 248, 0.08)',
        },
      ];
      return { series: [sUp, sMid, sDn], fills };
    },
  });

  // 5. KELTNER
  createSimpleNativeIndicator({
    type: 'indus.KELTNER',
    title: 'Keltner Channels',
    shortTitle: 'KC',
    overlay: true,
    compute: (bars, ctx, inputs, cfg) => {
      const p = numParam(cfg, inputs, 'period', 20);
      const atrP = numParam(cfg, inputs, 'atrPeriod', 10);
      const mult = numParam(cfg, inputs, 'mult', 1.5);
      const closes = bars.map((b) => b.close);
      const mid = calcEma(closes, p);
      const atr = calcRma(calcTrueRange(bars), atrP);
      const up = mid.map((m, i) => (m != null && atr[i] != null ? m + mult * atr[i]! : null));
      const dn = mid.map((m, i) => (m != null && atr[i] != null ? m - mult * atr[i]! : null));
      const sUp = makeLineSeries(ctx.id, 'KC Upper', 0, bars, up, cfg?.colors?.[0] ?? '#A78BFA', 1.2);
      const sMid = makeLineSeries(ctx.id, 'KC Mid', 1, bars, mid, cfg?.colors?.[1] ?? '#C4B5FD', 1.2, 'dashed');
      const sDn = makeLineSeries(ctx.id, 'KC Lower', 2, bars, dn, cfg?.colors?.[2] ?? '#A78BFA', 1.2);
      return {
        series: [sUp, sMid, sDn],
        fills: [
          {
            id: stableSeriesId({ instanceId: ctx.id, kind: 'fill', title: 'KC Fill', ordinal: 0 }),
            paneId: '',
            fromSeriesId: sUp.id,
            toSeriesId: sDn.id,
            color: 'rgba(167, 139, 250, 0.07)',
          },
        ],
      };
    },
  });

  // 6. DONCHIAN
  createSimpleNativeIndicator({
    type: 'indus.DONCHIAN',
    title: 'Donchian Channels',
    shortTitle: 'DC',
    overlay: true,
    compute: (bars, ctx, inputs, cfg) => {
      const p = Math.max(2, Math.round(numParam(cfg, inputs, 'period', 20)));
      const up: Array<number | null> = new Array(bars.length).fill(null);
      const dn: Array<number | null> = new Array(bars.length).fill(null);
      const mid: Array<number | null> = new Array(bars.length).fill(null);
      for (let i = p - 1; i < bars.length; i++) {
        let hi = -Infinity;
        let lo = Infinity;
        for (let j = i - p + 1; j <= i; j++) {
          if (bars[j].high > hi) hi = bars[j].high;
          if (bars[j].low < lo) lo = bars[j].low;
        }
        up[i] = hi;
        dn[i] = lo;
        mid[i] = (hi + lo) / 2;
      }
      const sUp = makeLineSeries(ctx.id, 'DC Upper', 0, bars, up, cfg?.colors?.[0] ?? '#10B981', 1.2);
      const sMid = makeLineSeries(ctx.id, 'DC Mid', 1, bars, mid, cfg?.colors?.[1] ?? '#94A3B8', 1.1, 'dashed');
      const sDn = makeLineSeries(ctx.id, 'DC Lower', 2, bars, dn, cfg?.colors?.[2] ?? '#EF4444', 1.2);
      return { series: [sUp, sMid, sDn] };
    },
  });

  // 7. LINEAR_REG
  createSimpleNativeIndicator({
    type: 'indus.LINEAR_REG',
    title: 'Linear Regression Channel',
    shortTitle: 'LRC',
    overlay: true,
    compute: (bars, ctx, inputs, cfg) => {
      const p = Math.max(5, Math.round(numParam(cfg, inputs, 'period', 50)));
      const mult = numParam(cfg, inputs, 'stdDev', 2);
      const mid: Array<number | null> = new Array(bars.length).fill(null);
      const up: Array<number | null> = new Array(bars.length).fill(null);
      const dn: Array<number | null> = new Array(bars.length).fill(null);
      for (let i = p - 1; i < bars.length; i++) {
        let sumX = 0;
        let sumY = 0;
        let sumXY = 0;
        let sumXX = 0;
        for (let k = 0; k < p; k++) {
          const y = bars[i - p + 1 + k].close;
          sumX += k;
          sumY += y;
          sumXY += k * y;
          sumXX += k * k;
        }
        const slope = (p * sumXY - sumX * sumY) / (p * sumXX - sumX * sumX || 1);
        const intercept = (sumY - slope * sumX) / p;
        const reg = intercept + slope * (p - 1);
        let sq = 0;
        for (let k = 0; k < p; k++) {
          const err = bars[i - p + 1 + k].close - (intercept + slope * k);
          sq += err * err;
        }
        const dev = Math.sqrt(sq / p) * mult;
        mid[i] = reg;
        up[i] = reg + dev;
        dn[i] = reg - dev;
      }
      return {
        series: [
          makeLineSeries(ctx.id, 'LRC Upper', 0, bars, up, cfg?.colors?.[0] ?? '#F59E0B', 1.2, 'dashed'),
          makeLineSeries(ctx.id, 'LRC Mid', 1, bars, mid, cfg?.colors?.[1] ?? '#FBBF24', 1.5),
          makeLineSeries(ctx.id, 'LRC Lower', 2, bars, dn, cfg?.colors?.[2] ?? '#F59E0B', 1.2, 'dashed'),
        ],
      };
    },
  });

  // 8. SUPERTREND
  createSimpleNativeIndicator({
    type: 'indus.SUPERTREND',
    title: 'SuperTrend',
    shortTitle: 'ST',
    overlay: true,
    compute: (bars, ctx, inputs, cfg) => {
      const atrP = Math.max(2, Math.round(numParam(cfg, inputs, 'atrPeriod', 10)));
      const mult = numParam(cfg, inputs, 'multiplier', 3);
      const atr = calcRma(calcTrueRange(bars), atrP);
      const upArr: Array<number | null> = new Array(bars.length).fill(null);
      const dnArr: Array<number | null> = new Array(bars.length).fill(null);
      let finalUp = 0;
      let finalDn = 0;
      let trend = 1;
      for (let i = 0; i < bars.length; i++) {
        const a = atr[i];
        if (a == null) continue;
        const hl2 = (bars[i].high + bars[i].low) / 2;
        const basicUp = hl2 + mult * a;
        const basicDn = hl2 - mult * a;
        if (i === atrP - 1) {
          finalUp = basicUp;
          finalDn = basicDn;
          trend = bars[i].close >= hl2 ? 1 : -1;
        } else {
          finalUp = basicUp < finalUp || bars[i - 1].close > finalUp ? basicUp : finalUp;
          finalDn = basicDn > finalDn || bars[i - 1].close < finalDn ? basicDn : finalDn;
          if (trend === 1 && bars[i].close < finalDn) trend = -1;
          else if (trend === -1 && bars[i].close > finalUp) trend = 1;
        }
        if (trend === 1) upArr[i] = finalDn;
        else dnArr[i] = finalUp;
      }
      return {
        series: [
          makeLineSeries(ctx.id, 'ST Bull', 0, bars, upArr, cfg?.colors?.[0] ?? '#10B981', 1.8),
          makeLineSeries(ctx.id, 'ST Bear', 1, bars, dnArr, cfg?.colors?.[1] ?? '#EF4444', 1.8),
        ],
      };
    },
  });

  // 9. ALTRON Institutional Overlay
  createSimpleNativeIndicator({
    type: 'indus.ALTRON',
    title: 'Altron 7-Star Institutional',
    shortTitle: 'Altron',
    overlay: true,
    compute: (bars, ctx, _inputs, cfg, paneCtx) => {
      const rawBars = paneCtx?.rawBars ?? bars.map((b) => ({
        timestamp: b.time,
        open: b.open,
        high: b.high,
        low: b.low,
        close: b.close,
        volume: b.volume ?? 0,
      }));
      const altronParams = normalizeAltronParams(cfg?.params);
      const out = computeAltronOverlay(rawBars, paneCtx?.altronMtf ?? null, altronParams);
      const pts = out.points;
      const len = Math.min(bars.length, pts.length);
      const stUpArr: Array<number | null> = new Array(bars.length).fill(null);
      const stDnArr: Array<number | null> = new Array(bars.length).fill(null);
      const entryArr: Array<number | null> = new Array(bars.length).fill(null);
      const orbHi: Array<number | null> = new Array(bars.length).fill(null);
      const orbLo: Array<number | null> = new Array(bars.length).fill(null);

      for (let i = 0; i < len; i++) {
        const p = pts[i];
        stUpArr[i] = p.stUpLine ?? null;
        stDnArr[i] = p.stDnLine ?? null;
        entryArr[i] = p.entry ?? null;
        orbHi[i] = p.orH ?? null;
        orbLo[i] = p.orL ?? null;
      }

      const series: SeriesSpec[] = [
        makeLineSeries(ctx.id, 'Altron Bull', 0, bars, stUpArr, '#10B981', 2),
        makeLineSeries(ctx.id, 'Altron Bear', 1, bars, stDnArr, '#EF4444', 2),
        makeLineSeries(ctx.id, 'Altron Entry', 2, bars, entryArr, '#F59E0B', 1.3, 'dashed'),
        makeLineSeries(ctx.id, 'ORB High', 3, bars, orbHi, 'rgba(16,185,129,0.75)', 1, 'dotted'),
        makeLineSeries(ctx.id, 'ORB Low', 4, bars, orbLo, 'rgba(239,68,68,0.75)', 1, 'dotted'),
      ];

      const lastDayKey = pts[len - 1]?.dayKey;
      const dayZones = lastDayKey ? out.dayZonesByDay.get(lastDayKey) ?? [] : [];
      const dayStartBar = rawBars.find((b, i) => pts[i]?.dayKey === lastDayKey) ?? rawBars[0];
      const boxes: DrawingBox[] = dayZones.slice(0, 12).map((z, idx) =>
        makeSimpleBox({
          id: stableSeriesId({ instanceId: ctx.id, kind: 'box', title: `z_${idx}`, ordinal: idx }),
          left: dayStartBar?.timestamp ?? bars[0].time,
          top: z.zHi,
          right: bars[bars.length - 1].time,
          bottom: z.zLo,
          bgColor: 'rgba(56,189,248,0.10)',
          borderColor: 'rgba(56,189,248,0.40)',
          borderWidth: 1,
          borderStyle: 'solid',
        })
      );

      const labels: DrawingLabel[] = (out.markers ?? []).slice(-18).map((m, idx) => {
        const b = rawBars[m.barIndex];
        return {
          id: stableSeriesId({ instanceId: ctx.id, kind: 'label', title: `m_${idx}`, ordinal: idx }),
          paneId: '',
          xloc: 'bar_time',
          x: b?.timestamp ?? m.timestamp,
          y: m.price,
          yloc: m.below ? 'belowbar' : 'abovebar',
          text: m.text,
          style: m.below ? 'label_up' : 'label_down',
          color: m.color,
          textColor: '#FFFFFF',
          size: 'small',
          textAlign: 'center',
          fontFamily: 'default',
        };
      });

      return { series, boxes, labels };
    },
  });

  // 9B. GFS RSI (Grandfather-Father-Son Long + Short)
  createSimpleNativeIndicator({
    type: 'indus.GFS',
    title: 'Grandfather-Father-Son RSI (Long + Short)',
    shortTitle: 'GFS RSI L/S',
    overlay: true,
    compute: (bars, ctx, _inputs, cfg, paneCtx) => {
      const rawBars =
        paneCtx?.rawBars ??
        bars.map((b) => ({
          timestamp: b.time,
          open: b.open,
          high: b.high,
          low: b.low,
          close: b.close,
          volume: b.volume ?? 0,
        }));
      const gfsParams = normalizeGfsParams(cfg?.params);
      const evalRes =
        paneCtx?.gfsEvaluation ?? evaluateGfsOnDailyBars(rawBars, gfsParams);

      const ptByTs = new Map(evalRes.points.map((p) => [p.timestamp, p]));
      const lEntryArr: Array<number | null> = new Array(bars.length).fill(null);
      const lStopArr: Array<number | null> = new Array(bars.length).fill(null);
      const lT1Arr: Array<number | null> = new Array(bars.length).fill(null);
      const sEntryArr: Array<number | null> = new Array(bars.length).fill(null);
      const sStopArr: Array<number | null> = new Array(bars.length).fill(null);
      const sT1Arr: Array<number | null> = new Array(bars.length).fill(null);

      let minLow = Infinity;
      let maxHigh = -Infinity;
      for (const b of bars) {
        if (b.low < minLow) minLow = b.low;
        if (b.high > maxHigh) maxHigh = b.high;
      }
      if (!Number.isFinite(minLow)) minLow = 0;
      if (!Number.isFinite(maxHigh)) maxHigh = 1;

      const boxes: DrawingBox[] = [];
      let spanStartTs: number | null = null;
      let spanBias: 'LONG' | 'SHORT' | null = null;

      for (let i = 0; i < bars.length; i++) {
        const b = bars[i];
        const pt = ptByTs.get(b.time);
        if (!pt) continue;
        lEntryArr[i] = pt.lLineEntry ?? null;
        lStopArr[i] = pt.lLineStop ?? null;
        lT1Arr[i] = pt.lLineT1 ?? null;
        sEntryArr[i] = pt.sLineEntry ?? null;
        sStopArr[i] = pt.sLineStop ?? null;
        sT1Arr[i] = pt.sLineT1 ?? null;

        if (gfsParams.showBg) {
          const curBias: 'LONG' | 'SHORT' | null = pt.longTrend
            ? 'LONG'
            : pt.shortTrend
            ? 'SHORT'
            : null;
          if (curBias !== spanBias) {
            if (spanBias && spanStartTs !== null && i > 0) {
              boxes.push(
                makeSimpleBox({
                  id: stableSeriesId({
                    instanceId: ctx.id,
                    kind: 'box',
                    title: `bg_${spanBias}`,
                    ordinal: boxes.length,
                  }),
                  left: spanStartTs,
                  top: maxHigh * 1.01,
                  right: bars[i - 1].time,
                  bottom: minLow * 0.99,
                  bgColor:
                    spanBias === 'LONG'
                      ? 'rgba(16, 185, 129, 0.06)'
                      : 'rgba(239, 68, 68, 0.06)',
                  borderColor: 'transparent',
                  borderWidth: 0,
                })
              );
            }
            spanBias = curBias;
            spanStartTs = curBias ? b.time : null;
          }
        }
      }

      if (gfsParams.showBg && spanBias && spanStartTs !== null && bars.length > 0) {
        boxes.push(
          makeSimpleBox({
            id: stableSeriesId({
              instanceId: ctx.id,
              kind: 'box',
              title: `bg_${spanBias}`,
              ordinal: boxes.length,
            }),
            left: spanStartTs,
            top: maxHigh * 1.01,
            right: bars[bars.length - 1].time,
            bottom: minLow * 0.99,
            bgColor:
              spanBias === 'LONG'
                ? 'rgba(16, 185, 129, 0.06)'
                : 'rgba(239, 68, 68, 0.06)',
            borderColor: 'transparent',
            borderWidth: 0,
          })
        );
      }

      const series: SeriesSpec[] = [
        makeLineSeries(ctx.id, 'GFS Long Entry', 0, bars, lEntryArr, '#22C55E', 2, 'solid'),
        makeLineSeries(ctx.id, 'GFS Long SL', 1, bars, lStopArr, '#EF4444', 1.8, 'dashed'),
        makeLineSeries(ctx.id, 'GFS Long T1', 2, bars, lT1Arr, '#00E676', 1.8, 'solid'),
        makeLineSeries(ctx.id, 'GFS Short Entry', 3, bars, sEntryArr, '#F97316', 2, 'solid'),
        makeLineSeries(ctx.id, 'GFS Short SL', 4, bars, sStopArr, '#EF4444', 1.8, 'dashed'),
        makeLineSeries(ctx.id, 'GFS Short T1', 5, bars, sT1Arr, '#FF5252', 1.8, 'solid'),
      ];

      const minBarTs = bars[0]?.time ?? 0;
      const maxBarTs = bars[bars.length - 1]?.time ?? Infinity;
      const visibleMarkers = (evalRes.markers ?? [])
        .filter((m) => m.timestamp >= minBarTs && m.timestamp <= maxBarTs)
        .slice(-40);

      const labels: DrawingLabel[] = visibleMarkers.map((m, idx) => ({
        id: stableSeriesId({
          instanceId: ctx.id,
          kind: 'label',
          title: `gfs_${m.kind}`,
          ordinal: idx,
        }),
        paneId: '',
        xloc: 'bar_time',
        x: m.timestamp,
        y: m.price,
        yloc: m.below ? 'belowbar' : 'abovebar',
        text: m.text,
        style: m.below ? 'label_up' : 'label_down',
        color: m.color,
        textColor: '#FFFFFF',
        size: 'small',
        textAlign: 'center',
        fontFamily: 'default',
      }));

      return { series, boxes, labels };
    },
  });

  // 10. VWAP
  createSimpleNativeIndicator({
    type: 'indus.VWAP',
    title: 'Session VWAP + Bands',
    shortTitle: 'VWAP',
    overlay: true,
    compute: (bars, ctx, _inputs, cfg) => {
      let cumPV = 0;
      let cumV = 0;
      let cumP2V = 0;
      let prevDay = '';
      const vwap: Array<number | null> = [];
      const u1: Array<number | null> = [];
      const l1: Array<number | null> = [];
      for (const b of bars) {
        const day = new Date(b.time).toISOString().slice(0, 10);
        if (day !== prevDay) {
          cumPV = 0;
          cumV = 0;
          cumP2V = 0;
          prevDay = day;
        }
        const tp = (b.high + b.low + b.close) / 3;
        const vol = Math.max(1, b.volume ?? 1);
        cumPV += tp * vol;
        cumV += vol;
        cumP2V += tp * tp * vol;
        const v = cumPV / cumV;
        const variance = Math.max(0, cumP2V / cumV - v * v);
        const sd = Math.sqrt(variance);
        vwap.push(v);
        u1.push(v + sd);
        l1.push(v - sd);
      }
      return {
        series: [
          makeLineSeries(ctx.id, 'VWAP', 0, bars, vwap, cfg?.colors?.[0] ?? '#F59E0B', 1.8),
          makeLineSeries(ctx.id, 'VWAP +1σ', 1, bars, u1, cfg?.colors?.[1] ?? 'rgba(245,158,11,0.55)', 1, 'dashed'),
          makeLineSeries(ctx.id, 'VWAP -1σ', 2, bars, l1, cfg?.colors?.[2] ?? 'rgba(245,158,11,0.55)', 1, 'dashed'),
        ],
      };
    },
  });

  // 11. ICHIMOKU
  createSimpleNativeIndicator({
    type: 'indus.ICHIMOKU',
    title: 'Ichimoku Cloud',
    shortTitle: 'Ichimoku',
    overlay: true,
    compute: (bars, ctx, inputs, cfg) => {
      const convP = Math.round(numParam(cfg, inputs, 'tenkan', 9));
      const baseP = Math.round(numParam(cfg, inputs, 'kijun', 26));
      const spanBP = Math.round(numParam(cfg, inputs, 'senkouB', 52));
      const midHL = (idx: number, period: number): number | null => {
        if (idx < period - 1) return null;
        let hi = -Infinity;
        let lo = Infinity;
        for (let j = idx - period + 1; j <= idx; j++) {
          if (bars[j].high > hi) hi = bars[j].high;
          if (bars[j].low < lo) lo = bars[j].low;
        }
        return (hi + lo) / 2;
      };
      const tenkan = bars.map((_, i) => midHL(i, convP));
      const kijun = bars.map((_, i) => midHL(i, baseP));
      const spanA = bars.map((_, i) =>
        tenkan[i] != null && kijun[i] != null ? (tenkan[i]! + kijun[i]!) / 2 : null
      );
      const spanB = bars.map((_, i) => midHL(i, spanBP));
      const sTenkan = makeLineSeries(ctx.id, 'Tenkan', 0, bars, tenkan, cfg?.colors?.[0] ?? '#38BDF8', 1.3);
      const sKijun = makeLineSeries(ctx.id, 'Kijun', 1, bars, kijun, cfg?.colors?.[1] ?? '#EF4444', 1.3);
      const sSpanA = makeLineSeries(ctx.id, 'Span A', 2, bars, spanA, cfg?.colors?.[2] ?? '#10B981', 1);
      const sSpanB = makeLineSeries(ctx.id, 'Span B', 3, bars, spanB, cfg?.colors?.[3] ?? '#F43F5E', 1);
      return {
        series: [sTenkan, sKijun, sSpanA, sSpanB],
        fills: [
          {
            id: stableSeriesId({ instanceId: ctx.id, kind: 'fill', title: 'Kumo', ordinal: 0 }),
            paneId: '',
            fromSeriesId: sSpanA.id,
            toSeriesId: sSpanB.id,
            color: 'rgba(16, 185, 129, 0.10)',
          },
        ],
      };
    },
  });

  // 12. CPR_PIVOTS
  createSimpleNativeIndicator({
    type: 'indus.CPR_PIVOTS',
    title: 'CPR & Floor Pivots',
    shortTitle: 'CPR',
    overlay: true,
    compute: (bars, ctx) => {
      if (bars.length < 2) return { series: [] };
      const prev = bars[bars.length - 2];
      const p = (prev.high + prev.low + prev.close) / 3;
      const bc = (prev.high + prev.low) / 2;
      const tc = 2 * p - bc;
      const r1 = 2 * p - prev.low;
      const s1 = 2 * p - prev.high;
      const priceLines: PriceLine[] = [
        { id: stableSeriesId({ instanceId: ctx.id, kind: 'hline', title: 'P', ordinal: 0 }), paneId: '', price: p, color: '#F59E0B', lineStyle: 'solid', width: 1, title: 'Pivot' },
        { id: stableSeriesId({ instanceId: ctx.id, kind: 'hline', title: 'TC', ordinal: 1 }), paneId: '', price: tc, color: '#38BDF8', lineStyle: 'dashed', width: 1, title: 'TC' },
        { id: stableSeriesId({ instanceId: ctx.id, kind: 'hline', title: 'BC', ordinal: 2 }), paneId: '', price: bc, color: '#38BDF8', lineStyle: 'dashed', width: 1, title: 'BC' },
        { id: stableSeriesId({ instanceId: ctx.id, kind: 'hline', title: 'R1', ordinal: 3 }), paneId: '', price: r1, color: '#EF4444', lineStyle: 'dotted', width: 1, title: 'R1' },
        { id: stableSeriesId({ instanceId: ctx.id, kind: 'hline', title: 'S1', ordinal: 4 }), paneId: '', price: s1, color: '#10B981', lineStyle: 'dotted', width: 1, title: 'S1' },
      ];
      return { series: [], priceLines };
    },
  });

  // 13. SAR (Parabolic SAR)
  createSimpleNativeIndicator({
    type: 'indus.SAR',
    title: 'Parabolic SAR',
    shortTitle: 'SAR',
    overlay: true,
    compute: (bars, ctx, inputs, cfg) => {
      const step = numParam(cfg, inputs, 'step', 0.02);
      const maxAf = numParam(cfg, inputs, 'max', 0.2);
      const out: Array<number | null> = new Array(bars.length).fill(null);
      if (bars.length < 2) return { series: [] };
      let bull = bars[1].close >= bars[0].close;
      let af = step;
      let ep = bull ? bars[1].high : bars[1].low;
      let sar = bull ? bars[0].low : bars[0].high;
      for (let i = 1; i < bars.length; i++) {
        sar = sar + af * (ep - sar);
        if (bull) {
          if (bars[i].low < sar) {
            bull = false;
            sar = ep;
            ep = bars[i].low;
            af = step;
          } else if (bars[i].high > ep) {
            ep = bars[i].high;
            af = Math.min(maxAf, af + step);
          }
        } else {
          if (bars[i].high > sar) {
            bull = true;
            sar = ep;
            ep = bars[i].high;
            af = step;
          } else if (bars[i].low < ep) {
            ep = bars[i].low;
            af = Math.min(maxAf, af + step);
          }
        }
        out[i] = sar;
      }
      return {
        series: [
          {
            id: stableSeriesId({ instanceId: ctx.id, kind: 'line', title: 'SAR', ordinal: 0 }),
            title: 'SAR',
            paneId: '',
            kind: 'line',
            overlay: true,
            points: toSeriesPoints(bars, out),
            style: { color: cfg?.colors?.[0] ?? '#FBBF24', width: 2, lineStyle: 'dotted' },
          },
        ],
      };
    },
  });

  // 14. BBI (Bull & Bear Index)
  createSimpleNativeIndicator({
    type: 'indus.BBI',
    title: 'Bull & Bear Index (BBI)',
    shortTitle: 'BBI',
    overlay: true,
    compute: (bars, ctx, _inputs, cfg) => {
      const closes = bars.map((b) => b.close);
      const m3 = calcSma(closes, 3);
      const m6 = calcSma(closes, 6);
      const m12 = calcSma(closes, 12);
      const m24 = calcSma(closes, 24);
      const bbi = bars.map((_, i) =>
        m3[i] != null && m6[i] != null && m12[i] != null && m24[i] != null
          ? (m3[i]! + m6[i]! + m12[i]! + m24[i]!) / 4
          : null
      );
      return {
        series: [makeLineSeries(ctx.id, 'BBI', 0, bars, bbi, cfg?.colors?.[0] ?? '#38BDF8', 1.6)],
      };
    },
  });

  // 15. DESK_CANVAS_LAYERS (Visible Range Volume Profile + Horizontal Strike OI Profile + Session Breaks)
  createSimpleNativeIndicator({
    type: 'indus.DESK_CANVAS_LAYERS',
    title: 'Desk Canvas Layers',
    shortTitle: '',
    overlay: true,
    compute: (bars, ctx, _inputs, _cfg, paneCtx) => {
      const dc = paneCtx?.deskCanvas;
      if (!dc || (!dc.showVolumeProfile && !dc.showSessionBreaks && !dc.showOiProfile)) {
        return { series: [] };
      }
      const boxes: DrawingBox[] = [];
      const lines: DrawingLine[] = [];
      const labels: DrawingLabel[] = [];

      // Resolve visible index slice so right-aligned horizontal profiles scale cleanly with zoom & pan
      let visStartIdx = 0;
      let visEndIdx = bars.length - 1;
      if (
        bars.length > 0 &&
        typeof dc.visibleFrom === 'number' &&
        typeof dc.visibleTo === 'number' &&
        dc.visibleTo > dc.visibleFrom
      ) {
        let foundStart = -1;
        let foundEnd = -1;
        for (let i = 0; i < bars.length; i++) {
          const t = bars[i].time;
          if (t >= dc.visibleFrom && foundStart === -1) foundStart = i;
          if (t <= dc.visibleTo) foundEnd = i;
        }
        if (foundStart !== -1 && foundEnd > foundStart + 2) {
          visStartIdx = foundStart;
          visEndIdx = foundEnd;
        }
      }

      if (dc.showVolumeProfile && bars.length > 5) {
        const rawBars = paneCtx?.rawBars ?? bars.map((b) => ({
          timestamp: b.time,
          open: b.open,
          high: b.high,
          low: b.low,
          close: b.close,
          volume: b.volume ?? 0,
        }));
        const sliceRaw = rawBars.slice(visStartIdx, visEndIdx + 1);
        const vp = computeVolumeProfileBins(sliceRaw.length > 5 ? sliceRaw : rawBars, 24);
        if (vp && vp.bins.length > 0) {
          const visCount = Math.max(12, visEndIdx - visStartIdx + 1);
          const span = Math.max(5, Math.floor(visCount * 0.24));
          const rightTime = bars[visEndIdx].time;
          for (let i = 0; i < vp.bins.length; i++) {
            const bin = vp.bins[i];
            const pctOfMax = vp.maxTotalVol > 0 ? (bin.totalVol / vp.maxTotalVol) * 100 : 0;
            const isPoc = bin.priceLow <= vp.poc && vp.poc <= bin.priceHigh;
            const isValueArea = bin.priceMid >= vp.val && bin.priceMid <= vp.vah;
            const wBars = Math.max(1, Math.round((pctOfMax / 100) * span));
            const leftIdx = Math.max(visStartIdx, visEndIdx - wBars);
            boxes.push(
              makeSimpleBox({
                id: stableSeriesId({ instanceId: ctx.id, kind: 'box', title: `vp_${i}`, ordinal: i }),
                left: bars[leftIdx].time,
                top: bin.priceHigh,
                right: rightTime,
                bottom: bin.priceLow,
                bgColor: isPoc
                  ? 'rgba(245, 158, 11, 0.32)'
                  : isValueArea
                  ? 'rgba(56, 189, 248, 0.18)'
                  : 'rgba(148, 163, 184, 0.10)',
                borderColor: isPoc ? 'rgba(245, 158, 11, 0.7)' : undefined,
                borderWidth: isPoc ? 1 : 0,
                borderStyle: 'solid',
              })
            );
          }
        }
      }

      if (dc.showOiProfile && dc.oiSummary && bars.length > 3) {
        const mode: OiProfileDisplayMode = dc.oiProfileMode ?? 'TOTAL_OI';
        const visBars = bars.slice(visStartIdx, visEndIdx + 1);
        let visMinLow = Infinity;
        let visMaxHigh = -Infinity;
        for (const b of visBars) {
          if (b.low < visMinLow) visMinLow = b.low;
          if (b.high > visMaxHigh) visMaxHigh = b.high;
        }

        const profileRows = computeStrikeOiProfileBars(
          dc.oiSummary,
          visMinLow,
          visMaxHigh,
          80,
          mode
        );

        if (profileRows.length > 0) {
          const anchorLeftTime = bars[0].time;
          const anchorRightTime = bars[bars.length - 1].time;

          // Keep subtle full-width reference lines for MAX ↑, MAX ↓, and ATM plus transparent outer bar
          // bounds so Behavior A Y-axis autoscale still auto-frames [MAX ↓ ... MAX ↑] while all horizontal
          // OI bars + labels stay glued strictly to the right edge via indus.OI_PROFILE_LAYER.
          const lowestBarEdge = profileRows[0].peBottom;
          const highestBarEdge = profileRows[profileRows.length - 1].ceTop;
          lines.push(
            {
              id: stableSeriesId({ instanceId: ctx.id, kind: 'line', title: 'oi_autoscale_lo', ordinal: 0 }),
              paneId: '',
              xloc: 'bar_time',
              x1: anchorLeftTime,
              y1: lowestBarEdge,
              x2: anchorRightTime,
              y2: lowestBarEdge,
              extend: 'none',
              color: 'rgba(0, 0, 0, 0)',
              invisible: false,
              width: 1,
              style: 'solid',
              arrowLeft: false,
              arrowRight: false,
            },
            {
              id: stableSeriesId({ instanceId: ctx.id, kind: 'line', title: 'oi_autoscale_hi', ordinal: 0 }),
              paneId: '',
              xloc: 'bar_time',
              x1: anchorLeftTime,
              y1: highestBarEdge,
              x2: anchorRightTime,
              y2: highestBarEdge,
              extend: 'none',
              color: 'rgba(0, 0, 0, 0)',
              invisible: false,
              width: 1,
              style: 'solid',
              arrowLeft: false,
              arrowRight: false,
            }
          );

          for (let i = 0; i < profileRows.length; i++) {
            const row = profileRows[i];
            if (!row.isAtm && !row.isMaxOiAbove && !row.isMaxOiBelow) continue;
            lines.push({
              id: stableSeriesId({ instanceId: ctx.id, kind: 'line', title: `oi_lvl_${row.strike}`, ordinal: i }),
              paneId: '',
              xloc: 'bar_time',
              x1: anchorLeftTime,
              y1: row.strike,
              x2: anchorRightTime,
              y2: row.strike,
              extend: 'both',
              color: row.isAtm
                ? 'rgba(245, 158, 11, 0.52)'
                : row.isMaxOiAbove
                ? 'rgba(251, 113, 133, 0.45)'
                : 'rgba(52, 211, 153, 0.45)',
              invisible: false,
              width: 1,
              style: 'dashed',
              arrowLeft: false,
              arrowRight: false,
            });
          }
        }
      }

      if (dc.showSessionBreaks && bars.length > 2) {
        const rawBars = paneCtx?.rawBars ?? bars.map((b) => ({
          timestamp: b.time,
          open: b.open,
          high: b.high,
          low: b.low,
          close: b.close,
          volume: b.volume ?? 0,
        }));
        const breakIndices = findSessionBreakIndices(rawBars, dc.intervalMode);
        const minLo = Math.min(...bars.map((b) => b.low));
        const maxHi = Math.max(...bars.map((b) => b.high));
        for (let i = 0; i < breakIndices.length; i++) {
          const idx = breakIndices[i];
          const b = bars[idx];
          if (!b) continue;
          lines.push({
            id: stableSeriesId({ instanceId: ctx.id, kind: 'line', title: `sb_${i}`, ordinal: i }),
            paneId: '',
            xloc: 'bar_time',
            x1: b.time,
            y1: minLo,
            x2: b.time,
            y2: maxHi,
            extend: 'both',
            color: dc.isDark ? 'rgba(148,163,184,0.22)' : 'rgba(100,116,139,0.22)',
            invisible: false,
            width: 1,
            style: 'dotted',
            arrowLeft: false,
            arrowRight: false,
          });
        }
      }

      return { series: [], boxes, lines, labels };
    },
  });

  // 16. RS_NIFTY & COMPARE_SYM
  createSimpleNativeIndicator({
    type: 'indus.RS_NIFTY',
    title: 'Relative Strength vs Nifty 50',
    shortTitle: 'RS/NIFTY',
    overlay: false,
    compute: (bars, ctx, _inputs, cfg, paneCtx) => {
      const ext = paneCtx?.bars ?? [];
      let baseRatio: number | null = null;
      const rs = bars.map((b, i) => {
        const nc = ext[i]?.niftyClose;
        if (typeof nc !== 'number' || nc <= 0) return null;
        const r = b.close / nc;
        if (baseRatio === null) baseRatio = r;
        return baseRatio > 0 ? (r / baseRatio) * 100 : null;
      });
      return {
        series: [makeLineSeries(ctx.id, 'RS/Nifty', 0, bars, rs, cfg?.colors?.[0] ?? '#38BDF8', 1.6, 'solid', false)],
        priceLines: [
          {
            id: stableSeriesId({ instanceId: ctx.id, kind: 'hline', title: '100', ordinal: 0 }),
            paneId: '',
            price: 100,
            color: 'rgba(148,163,184,0.55)',
            lineStyle: 'dashed',
            width: 1,
          },
        ],
      };
    },
  });

  createSimpleNativeIndicator({
    type: 'indus.COMPARE_SYM',
    title: 'Compare Symbol (%)',
    shortTitle: 'Compare',
    overlay: false,
    compute: (bars, ctx, _inputs, cfg, paneCtx) => {
      const ext = paneCtx?.bars ?? [];
      let basePrimary: number | null = null;
      let baseCmp: number | null = null;
      const s1: Array<number | null> = [];
      const s2: Array<number | null> = [];
      for (let i = 0; i < bars.length; i++) {
        if (basePrimary === null) basePrimary = bars[i].close;
        s1.push(basePrimary > 0 ? ((bars[i].close - basePrimary) / basePrimary) * 100 : 0);
        const cc = ext[i]?.compareClose;
        if (typeof cc === 'number' && cc > 0) {
          if (baseCmp === null) baseCmp = cc;
          s2.push(baseCmp > 0 ? ((cc - baseCmp) / baseCmp) * 100 : null);
        } else {
          s2.push(null);
        }
      }
      return {
        title: paneCtx?.compareSymbol ? `Compare (${paneCtx.compareSymbol})` : 'Compare (%)',
        series: [
          makeLineSeries(ctx.id, 'Stock %', 0, bars, s1, cfg?.colors?.[0] ?? '#38BDF8', 1.5, 'solid', false),
          makeLineSeries(ctx.id, paneCtx?.compareSymbol ?? 'Peer %', 1, bars, s2, cfg?.colors?.[1] ?? '#F59E0B', 1.5, 'solid', false),
        ],
      };
    },
  });

  // 17. RSI & STOCH_RSI
  createSimpleNativeIndicator({
    type: 'indus.RSI',
    title: 'Relative Strength Index (RSI)',
    shortTitle: 'RSI',
    overlay: false,
    compute: (bars, ctx, inputs, cfg) => {
      const p = Math.max(2, Math.round(numParam(cfg, inputs, 'period', 14)));
      const gains: number[] = [0];
      const losses: number[] = [0];
      for (let i = 1; i < bars.length; i++) {
        const d = bars[i].close - bars[i - 1].close;
        gains.push(d > 0 ? d : 0);
        losses.push(d < 0 ? -d : 0);
      }
      const avgG = calcRma(gains, p);
      const avgL = calcRma(losses, p);
      const rsi = bars.map((_, i) => {
        if (avgG[i] == null || avgL[i] == null) return null;
        if (avgL[i] === 0) return 100;
        const rs = avgG[i]! / avgL[i]!;
        return 100 - 100 / (1 + rs);
      });
      return {
        series: [
          makeLineSeries(ctx.id, `RSI(${p})`, 0, bars, rsi, cfg?.colors?.[0] ?? '#A78BFA', 1.6, 'solid', false),
        ],
        priceLines: makePriceLines(ctx.id, cfg?.levels ?? { showLevels: true, overbought: 70, midline: 50, oversold: 30 }),
      };
    },
  });

  createSimpleNativeIndicator({
    type: 'indus.HILEGA_MILEGA_OVERLAY',
    title: 'Hilega-Milega Early Signals (EMA 8 · EMA 20)',
    shortTitle: 'HM Signals',
    overlay: true,
    compute: (bars, ctx, inputs, cfg) => {
      const { points: hmPoints, mode } = computeHilegaStudy(bars, cfg, inputs, 'BALANCED_EARLY');
      const fastEmaLen = Math.max(3, Math.round(numParam(cfg, inputs, 'fastEmaLen', 8)));
      const showSignals = boolParam(cfg, inputs, 'showSignals', true);
      const showTopBottomTags = boolParam(cfg, inputs, 'showTopBottomTags', true);
      const minTbScore = Math.max(50, Math.min(90, numParam(cfg, inputs, 'minTbScore', 70)));
      const markerCooldownBars = Math.max(0, Math.round(numParam(cfg, inputs, 'markerCooldownBars', 4)));
      const ema8 = hmPoints.map((p) => p.ema8);
      const ema20 = hmPoints.map((p) => p.ema20);
      const series: SeriesSpec[] = [
        makeLineSeries(ctx.id, `EMA(${fastEmaLen})`, 0, bars, ema8, cfg?.colors?.[0] ?? '#22D3EE', 1.5, 'dashed', true),
        makeLineSeries(ctx.id, 'EMA(20)', 1, bars, ema20, cfg?.colors?.[1] ?? '#F59E0B', 1.8, 'solid', true),
      ];
      const labels = showSignals || showTopBottomTags
        ? buildHilegaDrawingLabels({
            instanceId: ctx.id,
            bars,
            points: hmPoints,
            onPricePane: true,
            mode,
            showTopBottomTags,
            minTbScore,
            markerCooldownBars,
          })
        : [];
      return { series, labels };
    },
  });

  createSimpleNativeIndicator({
    type: 'indus.HILEGA_MILEGA',
    title: 'Hilega-Milega',
    shortTitle: 'Hilega-Milega',
    overlay: false,
    compute: (bars, ctx, inputs, cfg) => {
      const showSpreadHist = boolParam(cfg, inputs, 'showSpreadHist', false);
      const showSignals = boolParam(cfg, inputs, 'showSignals', true);
      const showTopBottomTags = boolParam(cfg, inputs, 'showTopBottomTags', true);
      const minTbScore = Math.max(50, Math.min(90, numParam(cfg, inputs, 'minTbScore', 70)));
      const markerCooldownBars = Math.max(0, Math.round(numParam(cfg, inputs, 'markerCooldownBars', 4)));

      const { points: hmPoints, mode } = computeHilegaStudy(bars, cfg, inputs, 'STATE_MACHINE');
      const rsi = hmPoints.map((p) => p.rsi9);
      const ema3 = hmPoints.map((p) => p.ema3);
      const wma21 = hmPoints.map((p) => p.wma21);

      const line50Vals = bars.map(() => 50);
      const rsiAbove50 = rsi.map((v) => (v != null ? Math.max(50, v) : null));
      const rsiBelow50 = rsi.map((v) => (v != null ? Math.min(50, v) : null));

      const sLine50 = makeLineSeries(
        ctx.id,
        'Line -50 ',
        0,
        bars,
        line50Vals,
        cfg?.colors?.[3] ?? '#16A34A',
        1.0,
        'solid',
        false
      );
      const sRsi = makeLineSeries(
        ctx.id,
        'RSI - Plot',
        1,
        bars,
        rsi,
        cfg?.colors?.[0] ?? '#000000',
        2.0,
        'solid',
        false
      );
      const sWma21 = makeLineSeries(
        ctx.id,
        'Strength',
        2,
        bars,
        wma21,
        cfg?.colors?.[2] ?? '#EF4444',
        2.0,
        'solid',
        false
      );
      const sEma3 = makeLineSeries(
        ctx.id,
        'Price',
        3,
        bars,
        ema3,
        cfg?.colors?.[1] ?? '#22C55E',
        2.0,
        'solid',
        false
      );
      const sFillAbove = makeLineSeries(
        ctx.id,
        '_hm_fill_above',
        4,
        bars,
        rsiAbove50,
        'rgba(0, 0, 0, 0)',
        0,
        'solid',
        false
      );
      const sFillBelow = makeLineSeries(
        ctx.id,
        '_hm_fill_below',
        5,
        bars,
        rsiBelow50,
        'rgba(0, 0, 0, 0)',
        0,
        'solid',
        false
      );

      const series: SeriesSpec[] = [sLine50, sFillAbove, sFillBelow];
      if (showSpreadHist) {
        series.push({
          id: stableSeriesId({ instanceId: ctx.id, kind: 'histogram', title: 'Spread', ordinal: 6 }),
          title: 'EMA3–WMA21 Spread',
          paneId: '',
          kind: 'histogram',
          overlay: false,
          points: bars.map((b, i) => {
            const sp = hmPoints[i]?.spread;
            const prevSp = i > 0 ? hmPoints[i - 1]?.spread : null;
            if (sp === null || !Number.isFinite(sp)) {
              return { time: b.time, value: null };
            }
            const rising = prevSp !== null && sp > prevSp;
            const color =
              sp >= 0
                ? rising
                  ? 'rgba(34, 197, 94, 0.52)'
                  : 'rgba(34, 197, 94, 0.22)'
                : rising
                  ? 'rgba(251, 191, 36, 0.44)'
                  : 'rgba(239, 68, 68, 0.42)';
            return {
              time: b.time,
              value: Number((50 + sp * 0.65).toFixed(4)),
              color,
            };
          }),
          style: { color: 'rgba(34, 197, 94, 0.35)', width: 2, lineStyle: 'solid', base: 50 },
        });
      }
      series.push(sRsi, sWma21, sEma3);

      const fills: Fill[] = [
        {
          id: stableSeriesId({ instanceId: ctx.id, kind: 'fill', title: 'HM Bull Fill (>50)', ordinal: 0 }),
          paneId: '',
          fromSeriesId: sFillAbove.id,
          toSeriesId: sLine50.id,
          color: 'rgba(255, 0, 0, 0.50)',
        },
        {
          id: stableSeriesId({ instanceId: ctx.id, kind: 'fill', title: 'HM Bear Fill (<50)', ordinal: 1 }),
          paneId: '',
          fromSeriesId: sFillBelow.id,
          toSeriesId: sLine50.id,
          color: 'rgba(0, 255, 255, 0.50)',
        },
      ];

      const labels = showSignals || showTopBottomTags
        ? buildHilegaDrawingLabels({
            instanceId: ctx.id,
            bars,
            points: hmPoints,
            onPricePane: false,
            mode,
            showTopBottomTags,
            minTbScore,
            markerCooldownBars,
          })
        : [];

      return {
        series,
        fills,
        labels,
        priceLines: makePriceLines(ctx.id, cfg?.levels),
      };
    },
  });

  createSimpleNativeIndicator({
    type: 'indus.STOCH_RSI',
    title: 'Stochastic RSI',
    shortTitle: 'StochRSI',
    overlay: false,
    compute: (bars, ctx, inputs, cfg) => {
      const p = Math.max(2, Math.round(numParam(cfg, inputs, 'rsiPeriod', 14)));
      const stochP = Math.max(2, Math.round(numParam(cfg, inputs, 'stochPeriod', 14)));
      const gains: number[] = [0];
      const losses: number[] = [0];
      for (let i = 1; i < bars.length; i++) {
        const d = bars[i].close - bars[i - 1].close;
        gains.push(d > 0 ? d : 0);
        losses.push(d < 0 ? -d : 0);
      }
      const avgG = calcRma(gains, p);
      const avgL = calcRma(losses, p);
      const rsi = bars.map((_, i) =>
        avgG[i] != null && avgL[i] != null
          ? avgL[i] === 0
            ? 100
            : 100 - 100 / (1 + avgG[i]! / avgL[i]!)
          : null
      );
      const rawK: Array<number | null> = rsi.map((r, i) => {
        if (r == null || i < stochP - 1) return null;
        let lo = Infinity;
        let hi = -Infinity;
        for (let j = i - stochP + 1; j <= i; j++) {
          const v = rsi[j];
          if (v == null) return null;
          if (v < lo) lo = v;
          if (v > hi) hi = v;
        }
        return hi === lo ? 50 : ((r - lo) / (hi - lo)) * 100;
      });
      const k = calcSma(rawK.map((v) => v ?? 50), 3);
      const d = calcSma(k.map((v) => v ?? 50), 3);
      return {
        series: [
          makeLineSeries(ctx.id, '%K', 0, bars, k, cfg?.colors?.[0] ?? '#38BDF8', 1.4, 'solid', false),
          makeLineSeries(ctx.id, '%D', 1, bars, d, cfg?.colors?.[1] ?? '#F59E0B', 1.4, 'solid', false),
        ],
        priceLines: makePriceLines(ctx.id, cfg?.levels ?? { showLevels: true, overbought: 80, oversold: 20 }),
      };
    },
  });

  // 18. MACD
  createSimpleNativeIndicator({
    type: 'indus.MACD',
    title: 'MACD',
    shortTitle: 'MACD',
    overlay: false,
    compute: (bars, ctx, inputs, cfg) => {
      const fast = Math.round(numParam(cfg, inputs, 'fast', 12));
      const slow = Math.round(numParam(cfg, inputs, 'slow', 26));
      const sig = Math.round(numParam(cfg, inputs, 'signal', 9));
      const closes = bars.map((b) => b.close);
      const eFast = calcEma(closes, fast);
      const eSlow = calcEma(closes, slow);
      const dif = closes.map((_, i) =>
        eFast[i] != null && eSlow[i] != null ? eFast[i]! - eSlow[i]! : null
      );
      const dea = calcEma(dif.map((v) => v ?? 0), sig);
      const hist = dif.map((v, i) => (v != null && dea[i] != null ? v - dea[i]! : null));
      return {
        series: [
          {
            id: stableSeriesId({ instanceId: ctx.id, kind: 'histogram', title: 'Hist', ordinal: 0 }),
            title: 'Hist',
            paneId: '',
            kind: 'histogram',
            overlay: false,
            points: toSeriesPoints(bars, hist),
            style: { color: cfg?.colors?.[2] ?? '#10B981', width: 2, lineStyle: 'solid' },
          },
          makeLineSeries(ctx.id, 'MACD', 1, bars, dif, cfg?.colors?.[0] ?? '#38BDF8', 1.4, 'solid', false),
          makeLineSeries(ctx.id, 'Signal', 2, bars, dea, cfg?.colors?.[1] ?? '#F59E0B', 1.4, 'solid', false),
        ],
      };
    },
  });

  // 19. VOL
  createSimpleNativeIndicator({
    type: 'indus.VOL',
    title: 'Volume + MAs',
    shortTitle: 'VOL',
    overlay: false,
    compute: (bars, ctx, _inputs, cfg) => {
      const vols = bars.map((b) => b.volume ?? 0);
      const ma20 = calcSma(vols, 20);
      return {
        series: [
          {
            id: stableSeriesId({ instanceId: ctx.id, kind: 'histogram', title: 'Volume', ordinal: 0 }),
            title: 'Volume',
            paneId: '',
            kind: 'histogram',
            overlay: false,
            points: bars.map((b) => ({ time: b.time, value: b.volume ?? 0 })),
            style: { color: cfg?.colors?.[0] ?? 'rgba(56, 189, 248, 0.55)', width: 2, lineStyle: 'solid' },
          },
          makeLineSeries(ctx.id, 'Vol MA20', 1, bars, ma20, cfg?.colors?.[1] ?? '#F59E0B', 1.2, 'solid', false),
        ],
      };
    },
  });

  // 20. Remaining Oscillators: TTM_SQUEEZE, MFI, CMF, DMI, KDJ, CCI, WR, ATR, OBV, ROC, AO, HV
  const registerOscillator = (
    name: string,
    title: string,
    calc: (bars: readonly OHLCV[], inputs: Record<string, InputValue>, cfg?: IndicatorInstanceConfig) => Array<{
      label: string;
      values: Array<number | null>;
      color: string;
      kind?: 'line' | 'histogram';
    }>,
    defaultLevels?: IndicatorLevelsConfig
  ) => {
    createSimpleNativeIndicator({
      type: `indus.${name}`,
      title,
      shortTitle: name,
      overlay: false,
      compute: (bars, ctx, inputs, cfg) => {
        const rows = calc(bars, inputs, cfg);
        return {
          series: rows.map((r, idx) =>
            r.kind === 'histogram'
              ? {
                  id: stableSeriesId({ instanceId: ctx.id, kind: 'histogram', title: r.label, ordinal: idx }),
                  title: r.label,
                  paneId: '',
                  kind: 'histogram',
                  overlay: false,
                  points: toSeriesPoints(bars, r.values),
                  style: { color: r.color, width: 2, lineStyle: 'solid' },
                }
              : makeLineSeries(ctx.id, r.label, idx, bars, r.values, r.color, 1.5, 'solid', false)
          ),
          priceLines: makePriceLines(ctx.id, cfg?.levels ?? defaultLevels),
        };
      },
    });
  };

  registerOscillator('ATR', 'Average True Range', (bars, inputs, cfg) => {
    const p = Math.round(numParam(cfg, inputs, 'period', 14));
    return [{ label: `ATR(${p})`, values: calcRma(calcTrueRange(bars), p), color: cfg?.colors?.[0] ?? '#F59E0B' }];
  });

  registerOscillator('OBV', 'On-Balance Volume', (bars, _inputs, cfg) => {
    const obv: number[] = [0];
    for (let i = 1; i < bars.length; i++) {
      const v = bars[i].volume ?? 0;
      obv.push(
        bars[i].close > bars[i - 1].close
          ? obv[i - 1] + v
          : bars[i].close < bars[i - 1].close
          ? obv[i - 1] - v
          : obv[i - 1]
      );
    }
    return [
      { label: 'OBV', values: obv, color: cfg?.colors?.[0] ?? '#38BDF8' },
      { label: 'OBV MA20', values: calcSma(obv, 20), color: cfg?.colors?.[1] ?? '#F59E0B' },
    ];
  });

  registerOscillator('ROC', 'Rate of Change (%)', (bars, inputs, cfg) => {
    const p = Math.max(1, Math.round(numParam(cfg, inputs, 'period', 12)));
    const roc = bars.map((b, i) =>
      i >= p && bars[i - p].close > 0 ? ((b.close - bars[i - p].close) / bars[i - p].close) * 100 : null
    );
    return [{ label: `ROC(${p})`, values: roc, color: cfg?.colors?.[0] ?? '#38BDF8' }];
  }, { showLevels: true, midline: 0 });

  registerOscillator('AO', 'Awesome Oscillator', (bars, _inputs, cfg) => {
    const hl2 = bars.map((b) => (b.high + b.low) / 2);
    const s5 = calcSma(hl2, 5);
    const s34 = calcSma(hl2, 34);
    const ao = hl2.map((_, i) => (s5[i] != null && s34[i] != null ? s5[i]! - s34[i]! : null));
    return [{ label: 'AO', values: ao, color: cfg?.colors?.[0] ?? '#10B981', kind: 'histogram' }];
  }, { showLevels: true, midline: 0 });

  registerOscillator('HV', 'Historical Volatility (%)', (bars, inputs, cfg) => {
    const p = Math.max(5, Math.round(numParam(cfg, inputs, 'period', 20)));
    const logRets = bars.map((b, i) => (i > 0 && bars[i - 1].close > 0 ? Math.log(b.close / bars[i - 1].close) : 0));
    const mean = calcSma(logRets, p);
    const sd = calcStdDev(logRets, p, mean);
    const hv = sd.map((v) => (v != null ? v * Math.sqrt(252) * 100 : null));
    return [{ label: `HV(${p})`, values: hv, color: cfg?.colors?.[0] ?? '#F472B6' }];
  });

  registerOscillator('WR', 'Williams %R', (bars, inputs, cfg) => {
    const p = Math.max(2, Math.round(numParam(cfg, inputs, 'period', 14)));
    const wr = bars.map((b, i) => {
      if (i < p - 1) return null;
      let hi = -Infinity;
      let lo = Infinity;
      for (let j = i - p + 1; j <= i; j++) {
        if (bars[j].high > hi) hi = bars[j].high;
        if (bars[j].low < lo) lo = bars[j].low;
      }
      return hi === lo ? -50 : ((hi - b.close) / (hi - lo)) * -100;
    });
    return [{ label: `%R(${p})`, values: wr, color: cfg?.colors?.[0] ?? '#A78BFA' }];
  }, { showLevels: true, overbought: -20, oversold: -80 });

  registerOscillator('CCI', 'Commodity Channel Index', (bars, inputs, cfg) => {
    const p = Math.max(2, Math.round(numParam(cfg, inputs, 'period', 20)));
    const tp = bars.map((b) => (b.high + b.low + b.close) / 3);
    const sma = calcSma(tp, p);
    const cci = tp.map((t, i) => {
      if (i < p - 1 || sma[i] == null) return null;
      let md = 0;
      for (let j = i - p + 1; j <= i; j++) md += Math.abs(tp[j] - sma[i]!);
      md /= p;
      return md === 0 ? 0 : (t - sma[i]!) / (0.015 * md);
    });
    return [{ label: `CCI(${p})`, values: cci, color: cfg?.colors?.[0] ?? '#38BDF8' }];
  }, { showLevels: true, overbought: 100, midline: 0, oversold: -100 });

  registerOscillator('KDJ', 'Stochastic KDJ', (bars, inputs, cfg) => {
    const p = Math.max(2, Math.round(numParam(cfg, inputs, 'period', 9)));
    const kArr: Array<number | null> = [];
    const dArr: Array<number | null> = [];
    const jArr: Array<number | null> = [];
    let k = 50;
    let d = 50;
    for (let i = 0; i < bars.length; i++) {
      if (i < p - 1) {
        kArr.push(null);
        dArr.push(null);
        jArr.push(null);
        continue;
      }
      let hi = -Infinity;
      let lo = Infinity;
      for (let j = i - p + 1; j <= i; j++) {
        if (bars[j].high > hi) hi = bars[j].high;
        if (bars[j].low < lo) lo = bars[j].low;
      }
      const rsv = hi === lo ? 50 : ((bars[i].close - lo) / (hi - lo)) * 100;
      k = (2 / 3) * k + (1 / 3) * rsv;
      d = (2 / 3) * d + (1 / 3) * k;
      kArr.push(k);
      dArr.push(d);
      jArr.push(3 * k - 2 * d);
    }
    return [
      { label: 'K', values: kArr, color: cfg?.colors?.[0] ?? '#38BDF8' },
      { label: 'D', values: dArr, color: cfg?.colors?.[1] ?? '#F59E0B' },
      { label: 'J', values: jArr, color: cfg?.colors?.[2] ?? '#A78BFA' },
    ];
  }, { showLevels: true, overbought: 80, oversold: 20 });

  registerOscillator('MFI', 'Money Flow Index', (bars, inputs, cfg) => {
    const p = Math.max(2, Math.round(numParam(cfg, inputs, 'period', 14)));
    const tp = bars.map((b) => (b.high + b.low + b.close) / 3);
    const mfi = bars.map((_, i) => {
      if (i < p) return null;
      let pos = 0;
      let neg = 0;
      for (let j = i - p + 1; j <= i; j++) {
        const mf = tp[j] * (bars[j].volume ?? 0);
        if (tp[j] > tp[j - 1]) pos += mf;
        else if (tp[j] < tp[j - 1]) neg += mf;
      }
      return neg === 0 ? 100 : 100 - 100 / (1 + pos / neg);
    });
    return [{ label: `MFI(${p})`, values: mfi, color: cfg?.colors?.[0] ?? '#10B981' }];
  }, { showLevels: true, overbought: 80, oversold: 20 });

  registerOscillator('CMF', 'Chaikin Money Flow', (bars, inputs, cfg) => {
    const p = Math.max(2, Math.round(numParam(cfg, inputs, 'period', 20)));
    const mfv = bars.map((b) => {
      const span = b.high - b.low;
      const mult = span === 0 ? 0 : ((b.close - b.low) - (b.high - b.close)) / span;
      return mult * (b.volume ?? 0);
    });
    const cmf = bars.map((_, i) => {
      if (i < p - 1) return null;
      let sumMfv = 0;
      let sumVol = 0;
      for (let j = i - p + 1; j <= i; j++) {
        sumMfv += mfv[j];
        sumVol += bars[j].volume ?? 0;
      }
      return sumVol === 0 ? 0 : sumMfv / sumVol;
    });
    return [{ label: `CMF(${p})`, values: cmf, color: cfg?.colors?.[0] ?? '#10B981', kind: 'histogram' }];
  }, { showLevels: true, midline: 0 });

  registerOscillator('DMI', 'ADX / DMI', (bars, inputs, cfg) => {
    const p = Math.max(2, Math.round(numParam(cfg, inputs, 'period', 14)));
    const tr = calcTrueRange(bars);
    const plusDm = bars.map((b, i) => {
      if (i === 0) return 0;
      const up = b.high - bars[i - 1].high;
      const dn = bars[i - 1].low - b.low;
      return up > dn && up > 0 ? up : 0;
    });
    const minusDm = bars.map((b, i) => {
      if (i === 0) return 0;
      const up = b.high - bars[i - 1].high;
      const dn = bars[i - 1].low - b.low;
      return dn > up && dn > 0 ? dn : 0;
    });
    const atr = calcRma(tr, p);
    const sPlus = calcRma(plusDm, p);
    const sMinus = calcRma(minusDm, p);
    const diPlus = bars.map((_, i) => (atr[i] && sPlus[i] != null ? (sPlus[i]! / atr[i]!) * 100 : null));
    const diMinus = bars.map((_, i) => (atr[i] && sMinus[i] != null ? (sMinus[i]! / atr[i]!) * 100 : null));
    const dx = bars.map((_, i) => {
      if (diPlus[i] == null || diMinus[i] == null) return 0;
      const sum = diPlus[i]! + diMinus[i]!;
      return sum === 0 ? 0 : (Math.abs(diPlus[i]! - diMinus[i]!) / sum) * 100;
    });
    const adx = calcRma(dx, p);
    return [
      { label: 'ADX', values: adx, color: cfg?.colors?.[0] ?? '#F59E0B' },
      { label: '+DI', values: diPlus, color: cfg?.colors?.[1] ?? '#10B981' },
      { label: '-DI', values: diMinus, color: cfg?.colors?.[2] ?? '#EF4444' },
    ];
  }, { showLevels: true, midline: 25 });

  registerOscillator('TTM_SQUEEZE', 'TTM Squeeze Momentum', (bars, inputs, cfg) => {
    const p = Math.max(5, Math.round(numParam(cfg, inputs, 'period', 20)));
    const closes = bars.map((b) => b.close);
    const sma = calcSma(closes, p);
    const mom = bars.map((b, i) => (sma[i] != null ? b.close - sma[i]! : null));
    return [{ label: 'Squeeze Mom', values: mom, color: cfg?.colors?.[0] ?? '#38BDF8', kind: 'histogram' }];
  }, { showLevels: true, midline: 0 });

  createSimpleNativeIndicator({
    type: 'indus.OI',
    title: 'Open Interest & Buildup Quadrant (F&O)',
    shortTitle: 'OI',
    overlay: false,
    compute: (bars, ctx, inputs, cfg, external) => {
      const raw = external?.rawBars ?? [];
      const oiVals: Array<number | null> = [];
      const oiMaVals: Array<number | null> = [];
      let hasAnyOi = false;
      for (let i = 0; i < raw.length; i++) {
        const oi = raw[i]?.oi;
        if (typeof oi === 'number' && Number.isFinite(oi) && oi >= 0) {
          hasAnyOi = true;
          oiVals.push(oi);
        } else {
          oiVals.push(null);
        }
      }
      if (!hasAnyOi) {
        return {
          series: [
            makeLineSeries(
              ctx.id,
              'OI (Contracts)',
              0,
              bars,
              bars.map(() => null),
              cfg?.colors?.[0] ?? '#F59E0B',
              1.4,
              'solid',
              false
            ),
          ],
        };
      }
      const maPeriod = Math.max(2, Math.round(numParam(cfg, inputs, 'maPeriod', 10)));
      const showQuadrantColors =
        cfg?.params?.quadrantColors !== false && inputs.quadrantColors !== false;
      for (let i = 0; i < bars.length; i++) {
        if (i < maPeriod - 1) {
          oiMaVals.push(null);
          continue;
        }
        let sum = 0;
        let count = 0;
        for (let j = i - maPeriod + 1; j <= i; j++) {
          const v = oiVals[j];
          if (v != null) {
            sum += v;
            count++;
          }
        }
        oiMaVals.push(count > 0 ? sum / count : null);
      }
      const points: SeriesPoint[] = bars.map((b, i) => {
        const val = oiVals[i] ?? null;
        if (!showQuadrantColors || i === 0 || val == null || oiVals[i - 1] == null) {
          return { time: b.time, value: val };
        }
        const priceUp = b.close >= bars[i - 1].close;
        const oiUp = val >= oiVals[i - 1]!;
        const color =
          priceUp && oiUp
            ? '#10B981' // Long Buildup
            : priceUp && !oiUp
            ? '#22D3EE' // Short Covering
            : !priceUp && oiUp
            ? '#F43F5E' // Short Buildup
            : '#F59E0B'; // Long Unwinding
        return { time: b.time, value: val, color };
      });
      return {
        series: [
          {
            id: stableSeriesId({ instanceId: ctx.id, kind: 'histogram', title: 'OI', ordinal: 0 }),
            title: 'OI (LB/SC/SB/LU)',
            paneId: '',
            kind: 'histogram',
            overlay: false,
            points,
            style: { color: cfg?.colors?.[0] ?? '#F59E0B', width: 2, lineStyle: 'solid' },
          },
          makeLineSeries(
            ctx.id,
            `OI SMA(${maPeriod})`,
            1,
            bars,
            oiMaVals,
            cfg?.colors?.[1] ?? '#38BDF8',
            1.4,
            'solid',
            false
          ),
        ],
      };
    },
  });

  // 18. OI_PCR (Option Chain Put-Call OI Dominance % & Intraday ΔOI Flow Sub-Pane)
  createSimpleNativeIndicator({
    type: 'indus.OI_PCR',
    title: 'Option Chain OI Flow & PCR (%)',
    shortTitle: 'OI Flow',
    overlay: false,
    compute: (bars, ctx, _inputs, cfg, external) => {
      const dc = external?.deskCanvas;
      const snaps = dc?.oiSessionSnapshots ?? [];
      const latestSummary = dc?.oiSummary;
      if (bars.length === 0 || (!latestSummary && snaps.length === 0)) {
        return {
          title: 'OI Flow (F&O)',
          series: [
            makeLineSeries(ctx.id, 'Put−Call OI %', 0, bars, bars.map(() => null), '#10B981', 1.6, 'solid', false),
          ],
        };
      }

      const ceOi = latestSummary?.totalCeOi ?? 0;
      const peOi = latestSummary?.totalPeOi ?? 0;
      const ceChg = latestSummary?.totalCeOiChange ?? 0;
      const peChg = latestSummary?.totalPeOiChange ?? 0;
      const fallbackDom =
        ceOi + peOi > 0 ? Number((((peOi - ceOi) / (ceOi + peOi)) * 100).toFixed(2)) : 0;
      const fallbackFlow =
        Math.abs(ceChg) + Math.abs(peChg) > 0
          ? Number((((peChg - ceChg) / (Math.abs(ceChg) + Math.abs(peChg))) * 100).toFixed(2))
          : 0;

      const domVals: Array<number | null> = new Array(bars.length).fill(null);
      const flowVals: Array<number | null> = new Array(bars.length).fill(null);

      // Map recorded session snapshots onto nearest trailing bars; if only 1 snapshot exists, anchor recent window
      if (snaps.length >= 2) {
        const sortedSnaps = [...snaps].sort((a, b) => a.timestamp - b.timestamp);
        let snapIdx = 0;
        const anchorStart = Math.max(0, bars.length - Math.min(bars.length, sortedSnaps.length + 12));
        for (let i = anchorStart; i < bars.length; i++) {
          const bt = bars[i].time;
          while (
            snapIdx + 1 < sortedSnaps.length &&
            Math.abs(sortedSnaps[snapIdx + 1].timestamp - bt) <=
              Math.abs(sortedSnaps[snapIdx].timestamp - bt)
          ) {
            snapIdx++;
          }
          const sn = sortedSnaps[snapIdx];
          domVals[i] = sn.dominancePct;
          flowVals[i] = sn.chgFlowPct;
        }
      } else {
        const startIdx = Math.max(0, bars.length - Math.min(24, bars.length));
        for (let i = startIdx; i < bars.length; i++) {
          domVals[i] = snaps[0]?.dominancePct ?? fallbackDom;
          flowVals[i] = snaps[0]?.chgFlowPct ?? fallbackFlow;
        }
      }

      const flowPoints: SeriesPoint[] = bars.map((b, i) => {
        const v = flowVals[i];
        return {
          time: b.time,
          value: v,
          color:
            v == null
              ? undefined
              : v >= 0
              ? 'rgba(16, 185, 129, 0.72)'
              : 'rgba(244, 63, 94, 0.72)',
        };
      });

      const pcrStr = latestSummary ? `PCR ${latestSummary.pcrOi.toFixed(2)}` : '';
      const dCeL = (ceChg / 100_000).toFixed(1);
      const dPeL = (peChg / 100_000).toFixed(1);

      return {
        title: pcrStr ? `OI Flow · ${pcrStr} · ΔP ${dPeL}L / ΔC ${dCeL}L` : 'OI Flow (%)',
        series: [
          {
            id: stableSeriesId({ instanceId: ctx.id, kind: 'histogram', title: 'ΔOI Flow %', ordinal: 0 }),
            title: 'Intraday ΔOI Flow %',
            paneId: '',
            kind: 'histogram',
            overlay: false,
            points: flowPoints,
            style: { color: cfg?.colors?.[1] ?? '#10B981', width: 2, lineStyle: 'solid', base: 0 },
          },
          makeLineSeries(
            ctx.id,
            'Put−Call Total OI %',
            1,
            bars,
            domVals,
            cfg?.colors?.[0] ?? '#38BDF8',
            1.7,
            'solid',
            false
          ),
        ],
        priceLines: [
          {
            id: stableSeriesId({ instanceId: ctx.id, kind: 'hline', title: 'zero', ordinal: 0 }),
            paneId: '',
            price: 0,
            color: 'rgba(148, 163, 184, 0.5)',
            lineStyle: 'dashed',
            width: 1,
          },
        ],
      };
    },
  });

  // ===========================================================================
  // CUSTOM DESK DRAWINGS (defineDrawing)
  // ===========================================================================

  defineDrawing<{ label?: string; color?: string }>({
    type: 'indus.dcfTargetLine',
    label: 'DCF / Reference Line',
    group: 'lines',
    anchors: [{ role: 'point', free: 'both', hint: 'Level' }],
    style: { lineColor: '#F59E0B', lineWidth: 1.5, lineStyle: 'dashed' },
    props: { label: '', color: '#F59E0B' },
    shapes: (c) => {
      const a = c.anchors[0];
      if (!a) return [];
      const y = c.y(a.price);
      const color = c.props.color || c.style.lineColor || '#F59E0B';
      const out: DrawingShape[] = [
        {
          kind: 'line',
          from: [0, y],
          to: [c.width, y],
          stroke: { color, width: 1.2, dash: 'dashed' },
        },
        {
          kind: 'tag',
          axis: 'price',
          value: a.price,
          color,
          text: c.props.label || c.price(a.price),
        },
      ];
      if (c.props.label) {
        out.push({
          kind: 'text',
          at: [c.width - 12, y - 6],
          text: c.props.label,
          color,
          size: 'small',
          align: 'right',
          baseline: 'bottom',
        });
      }
      return out;
    },
    valueAt: (_t, d) => d.anchors[0]?.price ?? null,
  });

  defineDrawing<{ label?: string; color?: string; triggered?: boolean }>({
    type: 'indus.alertTargetLine',
    label: 'Price Alert Line',
    group: 'lines',
    anchors: [{ role: 'point', free: 'both', hint: 'Alert Level' }],
    style: { lineColor: '#F59E0B', lineWidth: 1.5, lineStyle: 'dashed' },
    props: { label: 'Alert', color: '#F59E0B', triggered: false },
    shapes: (c) => {
      const a = c.anchors[0];
      if (!a) return [];
      const y = c.y(a.price);
      const color = c.props.triggered ? '#10B981' : c.props.color || '#F59E0B';
      return [
        {
          kind: 'line',
          from: [0, y],
          to: [c.width, y],
          stroke: { color, width: 1.5, dash: 'dashed' },
        },
        {
          kind: 'tag',
          axis: 'price',
          value: a.price,
          color,
          text: c.props.label || c.price(a.price),
        },
      ];
    },
    valueAt: (_t, d) => d.anchors[0]?.price ?? null,
  });

  defineDrawing<{ badge?: string; title?: string; color?: string }>({
    type: 'indus.deskEventMarker',
    label: 'Desk Event Marker',
    group: 'annotations',
    anchors: [{ role: 'point', free: 'both', hint: 'Bar' }],
    style: { lineColor: '#38BDF8', lineWidth: 1 },
    props: { badge: 'EVENT', title: '', color: '#38BDF8' },
    shapes: (c) => {
      const a = c.anchors[0];
      if (!a) return [];
      const x = c.x(a.time);
      const y = c.y(a.price) - 18;
      const color = c.props.color || '#38BDF8';
      return [
        {
          kind: 'marker',
          at: [x, y],
          shape: 'circle',
          size: 8,
          fill: color,
          stroke: { color: '#FFFFFF', width: 1 },
          tip: c.props.title ? `${c.props.badge}: ${c.props.title}` : c.props.badge,
        },
        {
          kind: 'text',
          at: [x, y - 10],
          text: `${c.props.badge ?? ''}${c.props.title ? ` ${c.props.title}` : ''}`,
          color,
          size: 'small',
          align: 'center',
          baseline: 'bottom',
        },
      ];
    },
  });

  defineDrawing<{ color?: string }>({
    type: 'indus.strategyTradeConnector',
    label: 'Strategy Trade Connector',
    group: 'lines',
    anchors: [
      { role: 'entry', free: 'both', hint: 'Entry' },
      { role: 'exit', free: 'both', hint: 'Exit' },
    ],
    style: { lineColor: '#10B981', lineWidth: 1.4, lineStyle: 'dashed' },
    props: { color: '#10B981' },
    shapes: (c) => {
      const [a, b] = c.anchors;
      if (!a || !b) return [];
      return [
        {
          kind: 'line',
          from: [c.x(a.time), c.y(a.price)],
          to: [c.x(b.time), c.y(b.price)],
          stroke: { color: c.props.color || '#10B981', width: 1.4, dash: 'dashed' },
        },
      ];
    },
  });

  // Long & Short Position R:R tools (2-click: entry & target/stop)
  for (const dir of ['long', 'short'] as const) {
    const isLong = dir === 'long';
    defineDrawing({
      type: isLong ? 'indus.longPosition' : 'indus.shortPosition',
      label: isLong ? 'Long Position (R:R)' : 'Short Position (R:R)',
      group: 'measure',
      anchors: [
        { role: 'entry', free: 'both', hint: 'Entry price' },
        { role: 'target', free: 'both', hint: 'Target / Stop price' },
      ],
      style: {
        lineColor: isLong ? '#10B981' : '#EF4444',
        lineWidth: 1.5,
      },
      shapes: (c) => {
        const [a, b] = c.anchors;
        if (!a || !b) return [];
        const x0 = c.x(a.time);
        const x1 = c.x(b.time);
        const yEntry = c.y(a.price);
        const yTarget = c.y(b.price);
        const stopPrice = a.price - (b.price - a.price) * 0.5;
        const yStop = c.y(stopPrice);
        return [
          {
            kind: 'rect',
            from: [x0, yEntry],
            to: [x1, yTarget],
            fill: 'rgba(16, 185, 129, 0.16)',
            stroke: { color: '#10B981', width: 1 },
          },
          {
            kind: 'rect',
            from: [x0, yEntry],
            to: [x1, yStop],
            fill: 'rgba(239, 68, 68, 0.16)',
            stroke: { color: '#EF4444', width: 1 },
          },
          {
            kind: 'text',
            at: [Math.min(x0, x1) + 6, yEntry - 6],
            text: `${isLong ? 'LONG' : 'SHORT'} R:R 2.0`,
            color: isLong ? '#10B981' : '#EF4444',
            size: 'small',
            align: 'left',
            baseline: 'bottom',
          },
        ];
      },
    });
  }

  defineDrawing<{
    mode?: 'POLYGON' | 'RECT' | 'BAND';
    upperCount?: number;
    fillColor?: string;
    strokeColor?: string;
    strokeWidth?: number;
    dash?: 'solid' | 'dashed' | 'dotted';
    smooth?: boolean;
  }>({
    type: 'indus.patternZone',
    label: 'Pattern Shaded Zone',
    group: 'shapes',
    toolbar: false,
    anchors: { min: 2, max: 64 },
    style: { lineColor: '#38BDF8', lineWidth: 1, fillColor: 'rgba(56, 189, 248, 0.14)' },
    props: {
      mode: 'POLYGON',
      upperCount: 2,
      fillColor: 'rgba(56, 189, 248, 0.14)',
      strokeColor: '',
      strokeWidth: 1,
      dash: 'solid',
      smooth: false,
    },
    shapes: (c) => {
      const pts = c.points;
      if (pts.length < 2) return [];
      const fill = c.props.fillColor || 'rgba(56, 189, 248, 0.14)';
      const stroke = c.props.strokeColor
        ? {
            color: c.props.strokeColor,
            width: c.props.strokeWidth ?? 1,
            dash: c.props.dash ?? 'solid',
          }
        : null;

      if (c.props.mode === 'RECT') {
        return [
          {
            kind: 'rect',
            from: pts[0],
            to: pts[1],
            radius: 3,
            fill,
            stroke,
            hit: false,
          },
        ];
      }

      if (c.props.mode === 'BAND' && pts.length >= 4) {
        const split = Math.max(2, Math.min(pts.length - 2, c.props.upperCount ?? Math.floor(pts.length / 2)));
        return [
          {
            kind: 'band',
            upper: pts.slice(0, split),
            lower: pts.slice(split),
            fill,
            stroke: null,
            hit: false,
          },
        ];
      }

      return [
        {
          kind: 'path',
          points: pts,
          closed: true,
          smooth: Boolean(c.props.smooth),
          fill,
          stroke,
          hit: false,
        },
      ];
    },
  });

  defineDrawing<{
    strokeColor?: string;
    strokeWidth?: number;
    dash?: 'solid' | 'dashed' | 'dotted';
    smooth?: boolean;
    opacity?: number;
  }>({
    type: 'indus.patternContour',
    label: 'Pattern Structural Line',
    group: 'lines',
    toolbar: false,
    anchors: { min: 2, max: 64 },
    style: { lineColor: '#38BDF8', lineWidth: 1.8 },
    props: {
      strokeColor: '#38BDF8',
      strokeWidth: 1.8,
      dash: 'solid',
      smooth: false,
      opacity: 1,
    },
    shapes: (c) => {
      const pts = c.points;
      if (pts.length < 2) return [];
      return [
        {
          kind: 'path',
          points: pts,
          closed: false,
          smooth: Boolean(c.props.smooth),
          stroke: {
            color: c.props.strokeColor || '#38BDF8',
            width: c.props.strokeWidth ?? 1.8,
            dash: c.props.dash ?? 'solid',
          },
          fill: null,
          opacity: c.props.opacity ?? 1,
          hit: false,
        },
      ];
    },
  });

  defineDrawing<{
    text?: string;
    color?: string;
    bgFill?: string;
    borderColor?: string;
    focused?: boolean;
    placement?: 'ABOVE' | 'BELOW';
  }>({
    type: 'indus.patternBadge',
    label: 'Pattern Badge',
    group: 'annotations',
    toolbar: false,
    anchors: { min: 1, max: 2 },
    style: { lineColor: '#38BDF8', lineWidth: 1 },
    props: {
      text: '',
      color: 'auto',
      bgFill: 'rgba(15, 23, 42, 0.90)',
      borderColor: '#38BDF8',
      focused: true,
      placement: 'ABOVE',
    },
    shapes: (c) => {
      const p = c.points[0];
      if (!p || !c.props.text) return [];
      const below = c.props.placement === 'BELOW';
      return [
        {
          kind: 'text',
          at: [p[0], below ? p[1] + 14 : p[1] - 14],
          text: c.props.text,
          color: c.props.color || 'auto',
          size: c.props.focused ? 'small' : 'tiny',
          bold: Boolean(c.props.focused),
          align: 'center',
          baseline: below ? 'top' : 'bottom',
          plate: {
            fill: c.props.bgFill || 'rgba(15, 23, 42, 0.90)',
            stroke: c.props.borderColor || '#38BDF8',
            radius: 4,
            padding: c.props.focused ? 5 : 4,
          },
          avoid: true,
          front: true,
          opacity: c.props.focused ? 1 : 0.85,
          hit: false,
        },
      ];
    },
  });

  defineDrawing<{
    labels?: string[];
    roles?: string[];
    color?: string;
    focused?: boolean;
  }>({
    type: 'indus.patternAnchors',
    label: 'Pattern Pivot Anchors',
    group: 'annotations',
    toolbar: false,
    anchors: { min: 1, max: 32 },
    style: { lineColor: '#38BDF8', lineWidth: 1 },
    props: {
      labels: [],
      roles: [],
      color: '#38BDF8',
      focused: true,
    },
    shapes: (c) => {
      const pts = c.points;
      if (pts.length === 0) return [];
      const labels = c.props.labels ?? [];
      const roles = c.props.roles ?? [];
      const color = c.props.color || '#38BDF8';
      const focused = Boolean(c.props.focused);
      const out: DrawingShape[] = [];

      for (let i = 0; i < pts.length; i++) {
        const pt = pts[i];
        const lbl = labels[i] ?? '';
        const role = roles[i] ?? 'PEAK';
        const anchorPrice = c.anchors[i]?.price;
        out.push({
          kind: 'marker',
          at: pt,
          shape: 'circle',
          size: focused ? 6 : 4,
          fill: color,
          stroke: { color: '#0F172A', width: 1 },
          opacity: focused ? 0.95 : 0.6,
          front: focused,
          ...(lbl && typeof anchorPrice === 'number'
            ? { tip: `${lbl} · ${c.price(anchorPrice)}` }
            : {}),
        });
        if (focused && lbl) {
          const isBottom = role === 'TROUGH' || role === 'HANDLE' || role === 'POLE';
          out.push({
            kind: 'text',
            at: [pt[0], isBottom ? pt[1] + 9 : pt[1] - 9],
            text: lbl,
            color,
            size: 'tiny',
            bold: true,
            align: 'center',
            baseline: isBottom ? 'top' : 'bottom',
            halo: true,
            avoid: true,
            front: true,
            hit: false,
          });
        }
      }
      return out;
    },
  });

  registerRendererLayer({
    id: OI_PROFILE_LAYER_ID,
    placement: 'above-data',
    repaintOnCursor: true,
    create: createRightEdgeOiProfileLayer,
  });
}
