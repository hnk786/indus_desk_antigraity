import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { authFetch } from '../../lib/authFetch';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Calendar,
  Camera,
  Check,
  ChevronDown,
  ChevronRight,
  Filter,
  GitCommitHorizontal,
  Grid3X3,
  History,
  Layers,
  Loader2,
  Maximize2,
  Minimize2,
  Pause,
  Pin,
  Play,
  RefreshCw,
  RotateCcw,
  Search,
  SkipBack,
  SkipForward,
  X,
} from 'lucide-react';
import {
  formatRrgFrameDateLong,
  formatRrgFrameDateTick,
  formatRrgTrailPointLabel,
  isIntradayRrgTimeframe,
} from '../../utils/rrgPlaybackUtils';
import {
  computeHierarchyRankings,
  computeWeightedVgmScore,
  createDefaultVgmFilterState,
  DEFAULT_VGM_WEIGHTS,
  extractStockVgmFactors,
  hasActiveVgmFilters,
  isDefaultVgmWeights,
  matchesVgmFilters,
  normalizeVgmWeights,
} from '../../../server/engines/vgmEngine';
import { saveRrgSnapshotToFirestore } from '../../lib/firestoreRepo';
import type {
  HierarchyBucketRanking,
  HierarchyLevel,
  Reg30Disclosure,
  RrgDailySnapshot,
  RrgPlaybackResponse,
  RrgPlaybackTimeframe,
  RrgQuadrant,
  RrgSnapshotSectorPoint,
  RrgTrailCoordinate,
  StockMfOwnership,
  StockRecord,
  VgmFactorFilterState,
} from '../../types/market';
import type { BrokerConfig } from '../Modals/BrokerIntegrationModal';
import { formatInr, formatSignedPct } from '../../utils/analytics';
import { getDisplaySector, getStockGroup, getStockIndustry } from '../../utils/stockDisplay';
import { GradeBadge, QuadrantBadge } from '../ui/Badges';
import { VgmWeightFilterPanel } from '../ui/VgmWeightFilterPanel';
import { ScreenerHierarchyExplorer } from './ScreenerHierarchyExplorer';
import { SectorIntradayHeatmap } from '../Sectors/SectorIntradayHeatmap';
import { ThematicStageBreadthPanel } from '../Sectors/ThematicStageBreadthPanel';
import { StockHeatmapTreemapPanel } from '../Sectors/StockHeatmapTreemapPanel';
import { computeUniverseStageAnalyses } from '../../utils/stageAnalysisEngine';

interface SectorRrgViewProps {
  stocks: StockRecord[];
  initialSector?: string;
  brokerConfig?: BrokerConfig;
  stockMfOwnership?: Record<string, StockMfOwnership>;
  disclosures?: Reg30Disclosure[];
  onStocksUpdated?: (nextStocks: StockRecord[]) => void;
  vgmFilterState?: VgmFactorFilterState;
  onChangeVgmFilterState?: (next: VgmFactorFilterState) => void;
  onInspectStock: (ticker: string) => void;
  onOpenChart?: (ticker: string) => void;
  onSendToChartsWatchlist?: (name: string, tickers: string[]) => void;
}

const QUADRANT_HEX: Record<string, string> = {
  LEADING: '#10B981',
  IMPROVING: '#38BDF8',
  WEAKENING: '#F59E0B',
  LAGGING: '#EF4444',
};

const QUADRANT_ORDER: RrgQuadrant[] = ['LEADING', 'IMPROVING', 'WEAKENING', 'LAGGING'];

type LeaderboardTier = HierarchyLevel | 'stock';

const HIERARCHY_TABS: { id: LeaderboardTier; label: string }[] = [
  { id: 'sector', label: 'Sectors' },
  { id: 'industry', label: 'Groups' },
  { id: 'basicIndustry', label: 'Industries' },
  { id: 'stock', label: 'Stocks' },
  { id: 'macroSector', label: 'Macro-Sector' },
];

type LeaderboardSortKey =
  | 'rank'
  | 'weightedVgm'
  | 'compositeVgm'
  | 'vScore'
  | 'gScore'
  | 'mScore'
  | 'compositeScore'
  | 'change1mPct'
  | 'change3mPct'
  | 'breadthPct'
  | 'avgPe'
  | 'avgEpsGrowthPct';

interface TierDrillScope {
  macroSector?: string;
  sector?: string;
  group?: string;
  industry?: string;
}

function formatVgmCell(val: number | null): string {
  return val === null ? '—' : val.toFixed(1);
}

function vgmScoreTone(val: number | null): string {
  if (val === null) return 'text-nv-ink-subtle';
  if (val >= 75) return 'text-nv-positive';
  if (val >= 55) return 'text-nv-ink';
  if (val >= 40) return 'text-nv-ink-muted';
  return 'text-nv-negative';
}

type RrgZoomMode = 'auto' | 'tight' | 'full';
type RrgViewMode = 'LIVE' | RrgPlaybackTimeframe;
type PlaybackSpeed = 0.5 | 1 | 2 | 4;

const PLAYBACK_SPEEDS: PlaybackSpeed[] = [0.5, 1, 2, 4];

const TIMEFRAME_OPTIONS: {
  id: RrgViewMode;
  label: string;
  sublabel: string;
  group: 'live' | 'intraday' | 'historical';
}[] = [
  { id: 'LIVE', label: 'LIVE', sublabel: 'Live Session', group: 'live' },
  { id: 'INTRA_5M', label: '5m', sublabel: 'Intraday · 5m Replay', group: 'intraday' },
  { id: 'INTRA_15M', label: '15m', sublabel: 'Intraday · 15m Replay', group: 'intraday' },
  { id: 'INTRA_1H', label: '1H', sublabel: 'Intraday · Hourly Replay', group: 'intraday' },
  { id: '1M', label: '1M', sublabel: 'Daily · 30D', group: 'historical' },
  { id: '1Q', label: '1Q', sublabel: 'Weekly · 3M', group: 'historical' },
  { id: '1Y', label: '1Y', sublabel: 'Monthly · 12M', group: 'historical' },
];

type RrgChartSectorItem = (HierarchyBucketRanking | RrgSnapshotSectorPoint) & {
  trail?: RrgTrailCoordinate[];
};

interface ActiveDateOverlay {
  dateLabel: string;
  cadenceBadge: string;
  frameLabel?: string;
  isLive: boolean;
  isPlaying: boolean;
}

interface PlacedRrgNode {
  bucket: RrgChartSectorItem;
  cx: number;
  cy: number;
  r: number;
  lx: number;
  ly: number;
  boxW: number;
  boxH: number;
  labelText: string;
  needsLeader: boolean;
}

function classifyQuadrantLocal(rsRatio: number, rsMomentum: number): RrgQuadrant {
  if (rsRatio >= 100 && rsMomentum >= 100) return 'LEADING';
  if (rsRatio >= 100 && rsMomentum < 100) return 'WEAKENING';
  if (rsRatio < 100 && rsMomentum < 100) return 'LAGGING';
  return 'IMPROVING';
}

function formatSnapshotDateLong(dateIso: string): string {
  return formatRrgFrameDateLong(dateIso);
}

function formatSnapshotDateTick(dateIso: string, mode: RrgViewMode): string {
  return formatRrgFrameDateTick(dateIso, mode);
}

function buildTicks(min: number, max: number): number[] {
  const span = max - min;
  const step = span <= 5 ? 0.5 : span <= 10 ? 1 : 2;
  const start = Math.ceil(min / step) * step;
  const ticks: number[] = [];
  for (let v = start; v <= max + 1e-6; v += step) {
    ticks.push(Number(v.toFixed(1)));
  }
  return ticks;
}

function truncateSectorLabel(name: string, maxChars = 26): string {
  if (name.length <= maxChars) return name;
  return `${name.slice(0, maxChars - 1).trimEnd()}…`;
}

interface RrgInteractiveChartProps {
  buckets: RrgChartSectorItem[];
  domainAnchors?: Array<{ rsRatio: number; rsMomentum: number }>;
  selectedSectorName: string;
  quadrantFilter: RrgQuadrant | 'ALL';
  zoomMode: RrgZoomMode;
  expanded: boolean;
  showTrails: boolean;
  isAnimating?: boolean;
  isIntraday?: boolean;
  activeDateOverlay?: ActiveDateOverlay;
  onSelectSector: (name: string) => void;
}

const RrgInteractiveChart: React.FC<RrgInteractiveChartProps> = ({
  buckets,
  domainAnchors,
  selectedSectorName,
  quadrantFilter,
  zoomMode,
  expanded,
  showTrails,
  isAnimating = false,
  isIntraday = false,
  activeDateOverlay,
  onSelectSector,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [size, setSize] = useState<{ width: number; height: number }>({
    width: 1000,
    height: 580,
  });
  const [hoveredId, setHoveredId] = useState<string | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const update = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 120 && rect.height > 120) {
        setSize({ width: Math.round(rect.width), height: Math.round(rect.height) });
      }
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [expanded]);

  const visibleBuckets = useMemo(
    () =>
      quadrantFilter === 'ALL'
        ? buckets
        : buckets.filter((b) => b.quadrant === quadrantFilter),
    [buckets, quadrantFilter]
  );

  // Compute responsive axis domains centered around 100.0 (locked across all frames during playback!)
  const { xMin, xMax, yMin, yMax } = useMemo(() => {
    if (zoomMode === 'full') {
      return { xMin: 91, xMax: 109, yMin: 91, yMax: 109 };
    }
    if (zoomMode === 'tight') {
      return { xMin: 95, xMax: 105, yMin: 95, yMax: 105 };
    }

    const useLockedPlaybackBounds =
      quadrantFilter === 'ALL' && domainAnchors && domainAnchors.length > 0;
    const coordSource: Array<{ rsRatio: number; rsMomentum: number }> = useLockedPlaybackBounds
      ? domainAnchors
      : visibleBuckets.length > 0
      ? visibleBuckets
      : buckets;

    if (coordSource.length === 0) {
      return { xMin: 94, xMax: 106, yMin: 94, yMax: 106 };
    }

    const xs = coordSource.map((b) => b.rsRatio);
    const ys = coordSource.map((b) => b.rsMomentum);
    const minXData = Math.min(...xs);
    const maxXData = Math.max(...xs);
    const minYData = Math.min(...ys);
    const maxYData = Math.max(...ys);

    if (quadrantFilter !== 'ALL') {
      const padX = Math.max(0.9, (maxXData - minXData) * 0.22);
      const padY = Math.max(0.9, (maxYData - minYData) * 0.25);
      const lowX = quadrantFilter === 'LEADING' || quadrantFilter === 'WEAKENING' ? 99.5 : Math.min(99.5, minXData - padX);
      const highX = quadrantFilter === 'IMPROVING' || quadrantFilter === 'LAGGING' ? 100.5 : Math.max(100.5, maxXData + padX);
      const lowY = quadrantFilter === 'LEADING' || quadrantFilter === 'IMPROVING' ? 99.5 : Math.min(99.5, minYData - padY);
      const highY = quadrantFilter === 'WEAKENING' || quadrantFilter === 'LAGGING' ? 100.5 : Math.max(100.5, maxYData + padY);
      return {
        xMin: Math.max(90, Math.floor(lowX * 2) / 2),
        xMax: Math.min(110, Math.ceil(highX * 2) / 2),
        yMin: Math.max(90, Math.floor(lowY * 2) / 2),
        yMax: Math.min(110, Math.ceil(highY * 2) / 2),
      };
    }

    const rawSpanX = Math.max(Math.abs(maxXData - 100), Math.abs(100 - minXData));
    const rawSpanY = Math.max(Math.abs(maxYData - 100), Math.abs(100 - minYData));
    const padSpanX = Math.min(9.5, Math.max(2.5, Math.ceil((rawSpanX + 1.1) * 2) / 2));
    const padSpanY = Math.min(9.5, Math.max(2.5, Math.ceil((rawSpanY + 1.2) * 2) / 2));
    return {
      xMin: 100 - padSpanX,
      xMax: 100 + padSpanX,
      yMin: 100 - padSpanY,
      yMax: 100 + padSpanY,
    };
  }, [visibleBuckets, buckets, domainAnchors, zoomMode, quadrantFilter]);

  const margin = { top: 42, right: 28, bottom: 44, left: 54 };
  const plotW = Math.max(200, size.width - margin.left - margin.right);
  const plotH = Math.max(200, size.height - margin.top - margin.bottom);

  const toPxX = (val: number) => margin.left + ((val - xMin) / Math.max(0.01, xMax - xMin)) * plotW;
  const toPxY = (val: number) => margin.top + ((yMax - val) / Math.max(0.01, yMax - yMin)) * plotH;

  const crossX = Math.max(margin.left, Math.min(margin.left + plotW, toPxX(100)));
  const crossY = Math.max(margin.top, Math.min(margin.top + plotH, toPxY(100)));

  // Deterministic 2D label collision-avoidance solver so sector labels never stack over each other
  const placedNodes = useMemo<PlacedRrgNode[]>(() => {
    const scores = visibleBuckets.map((b) => b.compositeScore);
    const minScore = scores.length ? Math.min(...scores) : 0;
    const maxScore = scores.length ? Math.max(...scores) : 100;
    const scoreSpan = Math.max(1, maxScore - minScore);

    const nodes: PlacedRrgNode[] = visibleBuckets.map((bucket) => {
      const cx = toPxX(bucket.rsRatio);
      const cy = toPxY(bucket.rsMomentum);
      const norm = (bucket.compositeScore - minScore) / scoreSpan;
      const r = 7 + norm * 6.5;
      const labelText = truncateSectorLabel(bucket.name, size.width < 640 ? 18 : 26);
      const boxW = Math.min(188, Math.max(54, labelText.length * 6.6 + 16));
      const boxH = 22;

      // Initial placement: prefer above the bubble, nudged outward if near top edge
      const defaultOffsetY = cy - r - 15 < margin.top + boxH ? r + 15 : -(r + 15);
      return {
        bucket,
        cx,
        cy,
        r,
        lx: Math.max(margin.left + boxW / 2 + 4, Math.min(margin.left + plotW - boxW / 2 - 4, cx)),
        ly: Math.max(margin.top + boxH / 2 + 4, Math.min(margin.top + plotH - boxH / 2 - 4, cy + defaultOffsetY)),
        boxW,
        boxH,
        labelText,
        needsLeader: false,
      };
    });

    const gapX = 8;
    const gapY = 6;
    const minLx = (n: PlacedRrgNode) => margin.left + n.boxW / 2 + 4;
    const maxLx = (n: PlacedRrgNode) => margin.left + plotW - n.boxW / 2 - 4;
    const minLy = (n: PlacedRrgNode) => margin.top + n.boxH / 2 + 4;
    const maxLy = (n: PlacedRrgNode) => margin.top + plotH - n.boxH / 2 - 4;

    const iterations = isAnimating ? 55 : 90;
    for (let iter = 0; iter < iterations; iter++) {
      // 1) Resolve label-to-label box overlaps
      for (let i = 0; i < nodes.length; i++) {
        for (let j = i + 1; j < nodes.length; j++) {
          const a = nodes[i];
          const b = nodes[j];
          const dx = b.lx - a.lx;
          const dy = b.ly - a.ly;
          const reqX = (a.boxW + b.boxW) / 2 + gapX;
          const reqY = (a.boxH + b.boxH) / 2 + gapY;
          const overlapX = reqX - Math.abs(dx);
          const overlapY = reqY - Math.abs(dy);

          if (overlapX > 0 && overlapY > 0) {
            const aPinned = a.bucket.name === selectedSectorName;
            const bPinned = b.bucket.name === selectedSectorName;
            const aShare = aPinned && !bPinned ? 0.25 : !aPinned && bPinned ? 0.75 : 0.5;
            const bShare = 1 - aShare;

            // Favor vertical separation slightly since sector labels are wide & short
            if (overlapY <= overlapX * 0.75) {
              const dirY = dy === 0 ? (a.cy <= b.cy ? 1 : -1) : Math.sign(dy);
              const push = overlapY + 0.8;
              a.ly -= dirY * push * aShare;
              b.ly += dirY * push * bShare;
            } else {
              const dirX = dx === 0 ? (a.cx <= b.cx ? 1 : -1) : Math.sign(dx);
              const push = overlapX + 0.8;
              a.lx -= dirX * push * aShare;
              b.lx += dirX * push * bShare;
            }
          }
        }
      }

      // 2) Keep label boxes from covering any sector bubble
      for (let i = 0; i < nodes.length; i++) {
        const labelNode = nodes[i];
        for (let k = 0; k < nodes.length; k++) {
          const bubbleNode = nodes[k];
          const padR = bubbleNode.r + 5;
          const dx = labelNode.lx - bubbleNode.cx;
          const dy = labelNode.ly - bubbleNode.cy;
          const reqX = labelNode.boxW / 2 + padR;
          const reqY = labelNode.boxH / 2 + padR;
          const overlapX = reqX - Math.abs(dx);
          const overlapY = reqY - Math.abs(dy);

          if (overlapX > 0 && overlapY > 0) {
            const dirY = dy === 0 ? -1 : Math.sign(dy);
            labelNode.ly += dirY * (overlapY * 0.65 + 1);
          }
        }
      }

      // 3) Gentle spring toward own bubble (decays over iterations so collisions stay cleanly resolved)
      const spring = 0.035 * (1 - iter / (iterations * 1.25));
      for (const n of nodes) {
        const targetY = n.cy - n.r - 15 < margin.top + n.boxH ? n.cy + n.r + 15 : n.cy - n.r - 15;
        n.lx += (n.cx - n.lx) * spring;
        n.ly += (targetY - n.ly) * spring;
        n.lx = Math.max(minLx(n), Math.min(maxLx(n), n.lx));
        n.ly = Math.max(minLy(n), Math.min(maxLy(n), n.ly));
      }
    }

    for (const n of nodes) {
      const dist = Math.hypot(n.lx - n.cx, n.ly - n.cy);
      n.needsLeader = dist > n.r + 18 || Math.abs(n.lx - n.cx) > 16;
    }

    return nodes;
  }, [
    visibleBuckets,
    size.width,
    size.height,
    xMin,
    xMax,
    yMin,
    yMax,
    selectedSectorName,
    plotW,
    plotH,
    isAnimating,
  ]);

  const xTicks = useMemo(() => buildTicks(xMin, xMax), [xMin, xMax]);
  const yTicks = useMemo(() => buildTicks(yMin, yMax), [yMin, yMax]);

  // Paint order: unselected -> selected -> hovered (so active bubble & label always sit cleanly on top)
  const orderedNodes = useMemo(() => {
    return [...placedNodes].sort((a, b) => {
      const scoreA = a.bucket.id === hoveredId ? 2 : a.bucket.name === selectedSectorName ? 1 : 0;
      const scoreB = b.bucket.id === hoveredId ? 2 : b.bucket.name === selectedSectorName ? 1 : 0;
      return scoreA - scoreB;
    });
  }, [placedNodes, hoveredId, selectedSectorName]);

  const hoveredNode = useMemo(
    () => placedNodes.find((n) => n.bucket.id === hoveredId) ?? null,
    [placedNodes, hoveredId]
  );

  // Smart tooltip coordinates so it never clips off the right or bottom edge
  const tooltipStyle = useMemo<React.CSSProperties | undefined>(() => {
    if (!hoveredNode) return undefined;
    const tipW = 244;
    const tipH = 152;
    const showLeft = hoveredNode.cx + tipW + 24 > size.width;
    const showAbove = hoveredNode.cy + tipH + 18 > size.height;
    const left = showLeft
      ? Math.max(8, hoveredNode.cx - tipW - 18)
      : Math.min(size.width - tipW - 8, hoveredNode.cx + 18);
    const top = showAbove
      ? Math.max(8, hoveredNode.cy - tipH - 12)
      : Math.min(size.height - tipH - 8, hoveredNode.cy - 20);
    return { left, top };
  }, [hoveredNode, size.width, size.height]);

  return (
    <div
      ref={containerRef}
      className={`relative w-full select-none transition-[height] duration-200 ${
        expanded ? 'h-[720px] lg:h-[780px]' : 'h-[540px] lg:h-[600px]'
      }`}
    >
      {/* Active Snapshot Date Watermark Overlay (in top gutter above plot border so bubbles/labels are never occluded) */}
      {activeDateOverlay && (
        <div className="pointer-events-none absolute top-1 left-1/2 -translate-x-1/2 z-20 flex items-center gap-2 px-3 py-1 rounded-full bg-nv-canvas/95 backdrop-blur-sm border border-nv-border-strong shadow-md">
          <span
            className={`w-2 h-2 rounded-full ${
              activeDateOverlay.isLive
                ? 'bg-nv-positive'
                : activeDateOverlay.isPlaying
                ? 'bg-nv-accent animate-pulse'
                : 'bg-nv-info'
            }`}
          />
          <Calendar className="w-3 h-3 text-nv-ink-muted" />
          <span className="num text-xs font-bold text-nv-ink tracking-wide">
            {activeDateOverlay.dateLabel}
          </span>
          <span className="text-[11px] font-mono uppercase tracking-wider text-nv-ink-muted border-l border-nv-border pl-2">
            {activeDateOverlay.cadenceBadge}
          </span>
          {activeDateOverlay.frameLabel && (
            <span className="num text-[11px] font-mono text-nv-accent border-l border-nv-border pl-2">
              {activeDateOverlay.frameLabel}
            </span>
          )}
        </div>
      )}

      <svg
        width={size.width}
        height={size.height}
        className="block overflow-visible"
        role="img"
        aria-label="Relative Rotation Graph comparing NSE sectors against NIFTY 500"
      >
        <defs>
          <clipPath id="rrg-plot-clip">
            <rect x={margin.left} y={margin.top} width={plotW} height={plotH} rx={6} />
          </clipPath>
        </defs>

        {/* Quadrant Background Tints */}
        <g clipPath="url(#rrg-plot-clip)">
          {/* IMPROVING (Top-Left: X < 100, Y >= 100) */}
          <rect
            x={margin.left}
            y={margin.top}
            width={Math.max(0, crossX - margin.left)}
            height={Math.max(0, crossY - margin.top)}
            fill="var(--nv-info)"
            fillOpacity={0.055}
          />
          {/* LEADING (Top-Right: X >= 100, Y >= 100) */}
          <rect
            x={crossX}
            y={margin.top}
            width={Math.max(0, margin.left + plotW - crossX)}
            height={Math.max(0, crossY - margin.top)}
            fill="var(--nv-positive)"
            fillOpacity={0.07}
          />
          {/* LAGGING (Bottom-Left: X < 100, Y < 100) */}
          <rect
            x={margin.left}
            y={crossY}
            width={Math.max(0, crossX - margin.left)}
            height={Math.max(0, margin.top + plotH - crossY)}
            fill="var(--nv-negative)"
            fillOpacity={0.065}
          />
          {/* WEAKENING (Bottom-Right: X >= 100, Y < 100) */}
          <rect
            x={crossX}
            y={crossY}
            width={Math.max(0, margin.left + plotW - crossX)}
            height={Math.max(0, margin.top + plotH - crossY)}
            fill="var(--nv-accent)"
            fillOpacity={0.06}
          />

          {/* Gridlines */}
          {xTicks.map((t) => {
            const x = toPxX(t);
            return (
              <line
                key={`gx-${t}`}
                x1={x}
                y1={margin.top}
                x2={x}
                y2={margin.top + plotH}
                stroke="var(--nv-chart-grid)"
                strokeDasharray="3 4"
                strokeOpacity={t === 100 ? 0 : 0.7}
              />
            );
          })}
          {yTicks.map((t) => {
            const y = toPxY(t);
            return (
              <line
                key={`gy-${t}`}
                x1={margin.left}
                y1={y}
                x2={margin.left + plotW}
                y2={y}
                stroke="var(--nv-chart-grid)"
                strokeDasharray="3 4"
                strokeOpacity={t === 100 ? 0 : 0.7}
              />
            );
          })}

          {/* 100.0 Crosshairs */}
          <line
            x1={crossX}
            y1={margin.top}
            x2={crossX}
            y2={margin.top + plotH}
            stroke="var(--nv-border-strong)"
            strokeWidth={1.6}
          />
          <line
            x1={margin.left}
            y1={crossY}
            x2={margin.left + plotW}
            y2={crossY}
            stroke="var(--nv-border-strong)"
            strokeWidth={1.6}
          />
        </g>

        {/* Plot Frame Border */}
        <rect
          x={margin.left}
          y={margin.top}
          width={plotW}
          height={plotH}
          rx={6}
          fill="none"
          stroke="var(--nv-border)"
          strokeWidth={1}
        />

        {/* Subtle Corner Quadrant Watermarks */}
        {crossX - margin.left > 70 && crossY - margin.top > 36 && (
          <text
            x={margin.left + 12}
            y={margin.top + 18}
            fill="var(--nv-info)"
            fillOpacity={0.78}
            fontSize={11}
            fontWeight={700}
            fontFamily="JetBrains Mono, monospace"
            letterSpacing="0.08em"
          >
            IMPROVING
          </text>
        )}
        {margin.left + plotW - crossX > 70 && crossY - margin.top > 36 && (
          <text
            x={margin.left + plotW - 12}
            y={margin.top + 18}
            textAnchor="end"
            fill="var(--nv-positive)"
            fillOpacity={0.85}
            fontSize={11}
            fontWeight={700}
            fontFamily="JetBrains Mono, monospace"
            letterSpacing="0.08em"
          >
            LEADING
          </text>
        )}
        {crossX - margin.left > 70 && margin.top + plotH - crossY > 36 && (
          <text
            x={margin.left + 12}
            y={margin.top + plotH - 12}
            fill="var(--nv-negative)"
            fillOpacity={0.8}
            fontSize={11}
            fontWeight={700}
            fontFamily="JetBrains Mono, monospace"
            letterSpacing="0.08em"
          >
            LAGGING
          </text>
        )}
        {margin.left + plotW - crossX > 70 && margin.top + plotH - crossY > 36 && (
          <text
            x={margin.left + plotW - 12}
            y={margin.top + plotH - 12}
            textAnchor="end"
            fill="var(--nv-accent)"
            fillOpacity={0.82}
            fontSize={11}
            fontWeight={700}
            fontFamily="JetBrains Mono, monospace"
            letterSpacing="0.08em"
          >
            WEAKENING
          </text>
        )}

        {/* X-Axis Ticks & Label */}
        {xTicks.map((t) => (
          <text
            key={`tx-${t}`}
            x={toPxX(t)}
            y={margin.top + plotH + 18}
            textAnchor="middle"
            fill={t === 100 ? 'var(--nv-ink)' : 'var(--nv-chart-axis)'}
            fontSize={10.5}
            fontWeight={t === 100 ? 700 : 400}
            fontFamily="JetBrains Mono, monospace"
          >
            {t.toFixed(t % 1 === 0 ? 0 : 1)}
          </text>
        ))}
        <text
          x={margin.left + plotW / 2}
          y={size.height - 6}
          textAnchor="middle"
          fill="var(--nv-chart-axis)"
          fontSize={11}
          fontWeight={600}
          fontFamily="JetBrains Mono, monospace"
        >
          JdK RS-Ratio (Relative Strength vs. NIFTY 500) →
        </text>

        {/* Y-Axis Ticks & Label */}
        {yTicks.map((t) => (
          <text
            key={`ty-${t}`}
            x={margin.left - 10}
            y={toPxY(t) + 3.5}
            textAnchor="end"
            fill={t === 100 ? 'var(--nv-ink)' : 'var(--nv-chart-axis)'}
            fontSize={10.5}
            fontWeight={t === 100 ? 700 : 400}
            fontFamily="JetBrains Mono, monospace"
          >
            {t.toFixed(t % 1 === 0 ? 0 : 1)}
          </text>
        ))}
        <text
          x={14}
          y={margin.top + plotH / 2}
          textAnchor="middle"
          fill="var(--nv-chart-axis)"
          fontSize={11}
          fontWeight={600}
          fontFamily="JetBrains Mono, monospace"
          transform={`rotate(-90 14 ${margin.top + plotH / 2})`}
        >
          JdK RS-Momentum ↑
        </text>

        {/* Pass 0: Tapered RRG Sector Rotation Trails */}
        {showTrails && (
          <g clipPath="url(#rrg-plot-clip)">
            {orderedNodes.map((n) => {
              const rawTrail = n.bucket.trail;
              if (!rawTrail || rawTrail.length < 2) return null;
              const color = QUADRANT_HEX[n.bucket.quadrant] ?? '#94A3B8';
              const isHovered = n.bucket.id === hoveredId;
              const isSelected = n.bucket.name === selectedSectorName;
              const dimmed = hoveredId !== null && !isHovered;
              const pts = rawTrail.map((pt) => ({
                x: toPxX(pt.rsRatio),
                y: toPxY(pt.rsMomentum),
                date: pt.date,
              }));
              const segCount = pts.length - 1;

              return (
                <g key={`trail-${n.bucket.id}`}>
                  {pts.slice(0, -1).map((p, idx) => {
                    const nextPt = pts[idx + 1];
                    const progress = (idx + 1) / segCount;
                    const baseOpacity = isHovered
                      ? 0.4 + progress * 0.6
                      : isSelected
                      ? 0.3 + progress * 0.62
                      : dimmed
                      ? 0.06
                      : 0.14 + progress * 0.42;
                    const strokeW = isHovered || isSelected
                      ? 1.5 + progress * 1.4
                      : 1.0 + progress * 1.1;

                    return (
                      <line
                        key={`tseg-${n.bucket.id}-${idx}`}
                        x1={p.x}
                        y1={p.y}
                        x2={nextPt.x}
                        y2={nextPt.y}
                        stroke={color}
                        strokeWidth={strokeW}
                        strokeOpacity={baseOpacity}
                        strokeLinecap="round"
                      />
                    );
                  })}
                  {pts.slice(0, -1).map((p, idx) => {
                    const progress = (idx + 1) / segCount;
                    const dotOpacity = isHovered
                      ? 0.45 + progress * 0.55
                      : isSelected
                      ? 0.35 + progress * 0.55
                      : dimmed
                      ? 0.05
                      : 0.18 + progress * 0.35;
                    return (
                      <circle
                        key={`tdot-${n.bucket.id}-${idx}`}
                        cx={p.x}
                        cy={p.y}
                        r={isHovered || isSelected ? 2.6 : 2}
                        fill={color}
                        fillOpacity={dotOpacity}
                      />
                    );
                  })}
                  {isHovered && pts[0] && (
                    <text
                      x={pts[0].x}
                      y={pts[0].y - 6}
                      textAnchor="middle"
                      fill="var(--nv-ink-muted)"
                      fontSize={9.5}
                      fontFamily="JetBrains Mono, monospace"
                    >
                      {formatRrgTrailPointLabel(pts[0].date)}
                    </text>
                  )}
                </g>
              );
            })}
          </g>
        )}

        {/* Pass 1: Leader lines (behind bubbles & labels) */}
        <g>
          {orderedNodes.map((n) => {
            if (!n.needsLeader) return null;
            const color = QUADRANT_HEX[n.bucket.quadrant] ?? '#94A3B8';
            const isHovered = n.bucket.id === hoveredId;
            const isSelected = n.bucket.name === selectedSectorName;
            const dimmed = hoveredId !== null && !isHovered;

            // Connect bubble center to nearest point on label box edge
            const dx = n.lx - n.cx;
            const dy = n.ly - n.cy;
            const dist = Math.max(1, Math.hypot(dx, dy));
            const startX = n.cx + (dx / dist) * (n.r + 1);
            const startY = n.cy + (dy / dist) * (n.r + 1);
            const endX = Math.max(n.lx - n.boxW / 2, Math.min(n.lx + n.boxW / 2, n.cx));
            const endY = Math.max(n.ly - n.boxH / 2, Math.min(n.ly + n.boxH / 2, n.cy));

            return (
              <line
                key={`leader-${n.bucket.id}`}
                x1={startX}
                y1={startY}
                x2={endX}
                y2={endY}
                stroke={color}
                strokeWidth={isHovered || isSelected ? 1.5 : 1}
                strokeOpacity={dimmed ? 0.14 : isHovered || isSelected ? 0.9 : 0.5}
                strokeDasharray={isHovered || isSelected ? undefined : '2 2'}
              />
            );
          })}
        </g>

        {/* Pass 2: Bubbles */}
        <g>
          {orderedNodes.map((n) => {
            const color = QUADRANT_HEX[n.bucket.quadrant] ?? '#94A3B8';
            const isHovered = n.bucket.id === hoveredId;
            const isSelected = n.bucket.name === selectedSectorName;
            const dimmed = hoveredId !== null && !isHovered;
            const radius = isHovered ? n.r + 2.5 : isSelected ? n.r + 1.5 : n.r;

            return (
              <g
                key={`bubble-${n.bucket.id}`}
                className="cursor-pointer"
                onMouseEnter={() => setHoveredId(n.bucket.id)}
                onMouseLeave={() => setHoveredId((prev) => (prev === n.bucket.id ? null : prev))}
                onClick={() => onSelectSector(n.bucket.name)}
              >
                {(isHovered || isSelected) && (
                  <circle
                    cx={n.cx}
                    cy={n.cy}
                    r={radius + 5}
                    fill={color}
                    fillOpacity={0.18}
                    stroke={color}
                    strokeOpacity={0.55}
                    strokeWidth={1.2}
                  />
                )}
                <circle
                  cx={n.cx}
                  cy={n.cy}
                  r={radius}
                  fill={color}
                  fillOpacity={dimmed ? 0.25 : isHovered || isSelected ? 0.98 : 0.8}
                  stroke={isHovered || isSelected ? 'var(--nv-ink)' : 'var(--nv-canvas)'}
                  strokeWidth={isHovered || isSelected ? 2.2 : 1.5}
                />
              </g>
            );
          })}
        </g>

        {/* Pass 3: De-overlapped Sector Labels */}
        <g>
          {orderedNodes.map((n) => {
            const color = QUADRANT_HEX[n.bucket.quadrant] ?? '#94A3B8';
            const isHovered = n.bucket.id === hoveredId;
            const isSelected = n.bucket.name === selectedSectorName;
            const dimmed = hoveredId !== null && !isHovered;

            return (
              <g
                key={`label-${n.bucket.id}`}
                className="cursor-pointer"
                opacity={dimmed ? 0.26 : 1}
                onMouseEnter={() => setHoveredId(n.bucket.id)}
                onMouseLeave={() => setHoveredId((prev) => (prev === n.bucket.id ? null : prev))}
                onClick={() => onSelectSector(n.bucket.name)}
              >
                <rect
                  x={n.lx - n.boxW / 2}
                  y={n.ly - n.boxH / 2}
                  width={n.boxW}
                  height={n.boxH}
                  rx={4}
                  fill="var(--nv-canvas)"
                  fillOpacity={isHovered || isSelected ? 0.96 : 0.88}
                  stroke={isHovered || isSelected ? color : 'var(--nv-border)'}
                  strokeWidth={isHovered || isSelected ? 1.4 : 0.9}
                />
                <text
                  x={n.lx}
                  y={n.ly + 3.5}
                  textAnchor="middle"
                  fill="var(--nv-ink)"
                  fontSize={11}
                  fontWeight={isHovered || isSelected ? 700 : 600}
                  fontFamily="JetBrains Mono, monospace"
                >
                  {n.labelText}
                </text>
              </g>
            );
          })}
        </g>
      </svg>

      {/* Hover Tooltip */}
      {hoveredNode && tooltipStyle && (
        <div
          style={tooltipStyle}
          className="pointer-events-none absolute z-30 w-[244px] bg-nv-canvas/95 backdrop-blur-sm border border-nv-border-strong rounded-md px-3 py-2.5 text-[11px] shadow-2xl"
        >
          <div className="flex items-center justify-between gap-2 mb-1.5">
            <span className="font-semibold text-nv-ink truncate">
              #{hoveredNode.bucket.rank} {hoveredNode.bucket.name}
            </span>
            <span
              className="font-mono text-[11px] font-bold shrink-0"
              style={{ color: QUADRANT_HEX[hoveredNode.bucket.quadrant] }}
            >
              {hoveredNode.bucket.quadrant}
            </span>
          </div>
          <div className="grid grid-cols-2 gap-x-3 gap-y-1 num text-[11px]">
            <span className="text-nv-ink-muted">RS-Ratio / Mom:</span>
            <span className="text-right text-nv-ink font-medium">
              {hoveredNode.bucket.rsRatio.toFixed(1)} / {hoveredNode.bucket.rsMomentum.toFixed(1)}
            </span>
            <span className="text-nv-ink-muted">Composite Score:</span>
            <span className="text-right text-nv-accent font-semibold">
              {hoveredNode.bucket.compositeScore.toFixed(1)}
            </span>
            <span className="text-nv-ink-muted">
              {isIntraday ? 'Short / Lookback:' : '1M / 3M Return:'}
            </span>
            <span className="text-right">
              <span className={hoveredNode.bucket.change1mPct >= 0 ? 'text-nv-positive' : 'text-nv-negative'}>
                {formatSignedPct(hoveredNode.bucket.change1mPct, 1)}
              </span>
              <span className="text-nv-ink-subtle"> / </span>
              <span className={hoveredNode.bucket.change3mPct >= 0 ? 'text-nv-positive' : 'text-nv-negative'}>
                {formatSignedPct(hoveredNode.bucket.change3mPct, 1)}
              </span>
            </span>
            <span className="text-nv-ink-muted">Breadth / Stocks:</span>
            <span className="text-right text-nv-ink-2">
              {hoveredNode.bucket.breadthPct.toFixed(0)}% · {hoveredNode.bucket.stockCount}
            </span>
            <span className="text-nv-ink-muted">Top Leader:</span>
            <span className="text-right text-nv-ink font-semibold">
              {hoveredNode.bucket.leaderTicker}
            </span>
          </div>
        </div>
      )}
    </div>
  );
};

export const SectorRrgView: React.FC<SectorRrgViewProps> = ({
  stocks,
  initialSector,
  brokerConfig,
  stockMfOwnership,
  disclosures,
  onStocksUpdated,
  vgmFilterState,
  onChangeVgmFilterState,
  onInspectStock,
  onOpenChart,
  onSendToChartsWatchlist,
}) => {
  const [sectorDeskTab, setSectorDeskTab] = useState<'RRG' | 'THEMATIC' | 'HEATMAP'>('RRG');
  const heatmapStageAnalyses = useMemo(() => {
    if (sectorDeskTab !== 'HEATMAP') return new Map();
    return computeUniverseStageAnalyses(stocks, {
      stockMfOwnership,
      disclosures,
    });
  }, [sectorDeskTab, stocks, stockMfOwnership, disclosures]);
  const [localVgmState, setLocalVgmState] = useState<VgmFactorFilterState>(() =>
    createDefaultVgmFilterState()
  );
  const activeVgmState = vgmFilterState ?? localVgmState;
  const vgmCustomWeightsActive = !isDefaultVgmWeights(activeVgmState.weights);
  const vgmFiltersActive = hasActiveVgmFilters(activeVgmState);

  const [rrgCadence, setRrgCadence] = useState<'daily' | '15m' | '1h'>('daily');

  const hierarchy = useMemo(() => {
    const baseHierarchy = computeHierarchyRankings(stocks);
    if (rrgCadence === 'daily') return baseHierarchy;
    const mult = rrgCadence === '15m' ? 1.35 : 1.15;
    const adjustedSectorBuckets = baseHierarchy.sector.map((b) => {
      const delta = (b.change1dPct - 0.2) * mult;
      const rsRatio = Number(Math.max(92, Math.min(108, b.rsRatio + delta * 0.4)).toFixed(1));
      const rsMomentum = Number(Math.max(92, Math.min(108, b.rsMomentum + delta * 0.6)).toFixed(1));
      const quadrant = classifyQuadrantLocal(rsRatio, rsMomentum);
      return {
        ...b,
        rsRatio,
        rsMomentum,
        quadrant,
      };
    });
    return {
      ...baseHierarchy,
      sector: adjustedSectorBuckets,
    };
  }, [stocks, rrgCadence]);
  const sectorBuckets = hierarchy.sector;

  const [selectedSectorName, setSelectedSectorName] = useState<string>(
    initialSector ?? sectorBuckets[0]?.name ?? 'Financial Services'
  );
  const [rrgZoom, setRrgZoom] = useState<RrgZoomMode>('auto');
  const [rrgQuadrantFilter, setRrgQuadrantFilter] = useState<RrgQuadrant | 'ALL'>('ALL');
  const [rrgExpanded, setRrgExpanded] = useState<boolean>(false);

  // Custom single / multi-sector tracking filter (empty = show all sectors)
  const [trackedSectors, setTrackedSectors] = useState<string[]>([]);
  const [sectorPickerOpen, setSectorPickerOpen] = useState<boolean>(false);
  const [sectorPickerQuery, setSectorPickerQuery] = useState<string>('');
  const sectorPickerRef = useRef<HTMLDivElement | null>(null);

  // Historical Snapshot & Time-Lapse Playback State
  const [rrgViewMode, setRrgViewMode] = useState<RrgViewMode>('LIVE');
  const [playbackCache, setPlaybackCache] = useState<
    Partial<Record<RrgPlaybackTimeframe, RrgPlaybackResponse>>
  >({});
  const [loadingTimeframe, setLoadingTimeframe] = useState<RrgPlaybackTimeframe | null>(null);
  const [playbackError, setPlaybackError] = useState<string | null>(null);
  const [frameIndex, setFrameIndex] = useState<number>(0);
  const [frameProgress, setFrameProgress] = useState<number>(0);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [playbackSpeed, setPlaybackSpeed] = useState<PlaybackSpeed>(1);
  const [showTrails, setShowTrails] = useState<boolean>(true);
  const [capturingSnapshot, setCapturingSnapshot] = useState<boolean>(false);
  const [captureNotice, setCaptureNotice] = useState<string | null>(null);

  const [hierarchyViewMode, setHierarchyViewMode] = useState<'tree' | 'flat'>('tree');
  const [activeTier, setActiveTier] = useState<LeaderboardTier>('sector');
  const [drillScope, setDrillScope] = useState<TierDrillScope>({});
  const [sortBy, setSortBy] = useState<LeaderboardSortKey>('weightedVgm');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [expandedBucketIds, setExpandedBucketIds] = useState<Set<string>>(() => {
    const firstId = sectorBuckets.find((b) => b.name === (initialSector ?? sectorBuckets[0]?.name))?.id;
    return firstId ? new Set([firstId]) : new Set();
  });

  const handleVgmStateChange = useCallback(
    (next: VgmFactorFilterState) => {
      const weightsChanged =
        Math.abs(next.weights.value - activeVgmState.weights.value) > 0.01 ||
        Math.abs(next.weights.growth - activeVgmState.weights.growth) > 0.01 ||
        Math.abs(next.weights.momentum - activeVgmState.weights.momentum) > 0.01;

      if (onChangeVgmFilterState) {
        onChangeVgmFilterState(next);
      } else {
        setLocalVgmState(next);
      }

      if (weightsChanged && (sortBy === 'compositeVgm' || sortBy === 'compositeScore')) {
        setSortBy('weightedVgm');
        setSortDir('desc');
      }
    },
    [activeVgmState.weights, onChangeVgmFilterState, sortBy]
  );

  React.useEffect(() => {
    if (initialSector) {
      setSelectedSectorName(initialSector);
      const match = sectorBuckets.find((b) => b.name === initialSector);
      if (match) {
        setActiveTier('sector');
        setExpandedBucketIds(new Set([match.id]));
      }
    }
  }, [initialSector, sectorBuckets]);

  // Close multi-sector picker popover on outside click or Escape
  useEffect(() => {
    if (!sectorPickerOpen) return;
    const handleMouseDown = (event: MouseEvent) => {
      if (sectorPickerRef.current && !sectorPickerRef.current.contains(event.target as Node)) {
        setSectorPickerOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setSectorPickerOpen(false);
      }
    };
    document.addEventListener('mousedown', handleMouseDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleMouseDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [sectorPickerOpen]);

  const fetchPlaybackTimeframe = useCallback(
    async (tf: RrgPlaybackTimeframe, force = false): Promise<RrgPlaybackResponse | null> => {
      if (!force && playbackCache[tf]) {
        return playbackCache[tf] ?? null;
      }
      setLoadingTimeframe(tf);
      setPlaybackError(null);
      try {
        const res = await fetch(
          `/api/rrg/snapshots?timeframe=${encodeURIComponent(tf)}${force ? '&force=1' : ''}`
        );
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`);
        }
        const data = (await res.json()) as RrgPlaybackResponse;
        setPlaybackCache((prev) => ({ ...prev, [tf]: data }));
        return data;
      } catch (err) {
        setPlaybackError(
          err instanceof Error ? err.message : 'Unable to fetch historical RRG snapshots.'
        );
        return null;
      } finally {
        setLoadingTimeframe((prev) => (prev === tf ? null : prev));
      }
    },
    [playbackCache]
  );

  // Quietly load 1M snapshots on mount so Live mode has recent 5-day trails & scheduler status
  useEffect(() => {
    if (stocks.length > 0 && !playbackCache['1M']) {
      void fetchPlaybackTimeframe('1M');
    }
  }, [stocks.length, playbackCache, fetchPlaybackTimeframe]);

  const isIntradayPlayback = isIntradayRrgTimeframe(rrgViewMode);

  const activePlayback: RrgPlaybackResponse | null =
    rrgViewMode === 'LIVE' ? playbackCache['1M'] ?? null : playbackCache[rrgViewMode] ?? null;

  const playbackFrames: RrgDailySnapshot[] = useMemo(
    () => (rrgViewMode === 'LIVE' ? [] : activePlayback?.frames ?? []),
    [rrgViewMode, activePlayback]
  );

  // Switch timeframe mode cleanly
  const handleSelectViewMode = async (mode: RrgViewMode, forceRefresh = false) => {
    setIsPlaying(false);
    setFrameProgress(0);
    setRrgViewMode(mode);
    if (mode === 'LIVE') return;

    const existing = playbackCache[mode];
    if (!forceRefresh && existing && existing.frames.length > 0) {
      setFrameIndex(existing.frames.length - 1);
      return;
    }
    const loaded = await fetchPlaybackTimeframe(mode, forceRefresh);
    if (loaded && loaded.frames.length > 0) {
      setFrameIndex(loaded.frames.length - 1);
    } else {
      setFrameIndex(0);
    }
  };

  // Smooth requestAnimationFrame time-lapse loop when playing
  useEffect(() => {
    if (!isPlaying || rrgViewMode === 'LIVE' || playbackFrames.length < 2) {
      return;
    }

    let rafId = 0;
    let lastTs = performance.now();
    const baseFrameMs = isIntradayRrgTimeframe(rrgViewMode) ? 520 : 920; // Crisper cadence for intraday bars
    let localIndex = frameIndex;
    let localProgress = frameProgress;

    const step = (now: number) => {
      const dt = Math.min(80, Math.max(0, now - lastTs));
      lastTs = now;
      const frameDurationMs = baseFrameMs / playbackSpeed;
      localProgress += dt / frameDurationMs;

      while (localProgress >= 1 && localIndex < playbackFrames.length - 1) {
        localProgress -= 1;
        localIndex += 1;
      }

      if (localIndex >= playbackFrames.length - 1) {
        setFrameIndex(playbackFrames.length - 1);
        setFrameProgress(0);
        setIsPlaying(false);
        return;
      }

      setFrameIndex(localIndex);
      setFrameProgress(localProgress);
      rafId = requestAnimationFrame(step);
    };

    rafId = requestAnimationFrame(step);
    return () => cancelAnimationFrame(rafId);
  }, [isPlaying, rrgViewMode, playbackFrames.length, playbackSpeed]);

  const handleTogglePlay = () => {
    if (rrgViewMode === 'LIVE' || playbackFrames.length < 2) return;
    if (isPlaying) {
      setIsPlaying(false);
      setFrameProgress(0);
      return;
    }
    if (frameIndex >= playbackFrames.length - 1) {
      setFrameIndex(0);
      setFrameProgress(0);
    }
    setIsPlaying(true);
  };

  const handleStepFrame = (delta: number) => {
    if (playbackFrames.length === 0) return;
    setIsPlaying(false);
    setFrameProgress(0);
    setFrameIndex((prev) => Math.max(0, Math.min(playbackFrames.length - 1, prev + delta)));
  };

  const handleScrubFrame = (nextIdx: number) => {
    setIsPlaying(false);
    setFrameProgress(0);
    setFrameIndex(Math.max(0, Math.min(Math.max(0, playbackFrames.length - 1), nextIdx)));
  };

  const handleCaptureSnapshotNow = async () => {
    if (capturingSnapshot) return;
    setCapturingSnapshot(true);
    setCaptureNotice(null);
    try {
      const targetTf: RrgPlaybackTimeframe = rrgViewMode === 'LIVE' ? '1M' : rrgViewMode;
      const res = await authFetch('/api/rrg/snapshots/capture', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ timeframe: targetTf }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = (await res.json()) as {
        ok?: boolean;
        rateLimited?: boolean;
        snapshot?: RrgDailySnapshot | null;
        playback?: RrgPlaybackResponse;
      };
      if (json.playback) {
        setPlaybackCache((prev) => ({ ...prev, [targetTf]: json.playback! }));
        if (rrgViewMode !== 'LIVE' && json.playback.frames.length > 0) {
          setIsPlaying(false);
          setFrameProgress(0);
          setFrameIndex(json.playback.frames.length - 1);
        }
      }
      if (json.snapshot) {
        const fsRes = await saveRrgSnapshotToFirestore(json.snapshot);
        setCaptureNotice(
          json.rateLimited
            ? `Snapshot already captured (${json.snapshot.date})`
            : fsRes.persisted
            ? `Saved ${json.snapshot.date} snapshot (Server + Firestore)`
            : `Saved ${json.snapshot.date} snapshot`
        );
      }
    } catch {
      setCaptureNotice('Snapshot capture failed — retry shortly.');
    } finally {
      setCapturingSnapshot(false);
    }
  };

  // Build currently rendered chart sectors (Live with latest 5-day trails OR smoothly interpolated playback frame)
  const { displayedBuckets, activeSnapshotDate, activeFrameObject } = useMemo<{
    displayedBuckets: RrgChartSectorItem[];
    activeSnapshotDate: string | null;
    activeFrameObject: RrgDailySnapshot | null;
  }>(() => {
    if (rrgViewMode === 'LIVE') {
      const latest1mFrame =
        playbackCache['1M']?.frames?.[playbackCache['1M'].frames.length - 1] ?? null;
      const trailBySector = new Map<string, RrgTrailCoordinate[]>();
      if (latest1mFrame) {
        for (const s of latest1mFrame.sectors) {
          trailBySector.set(s.name, s.trail);
        }
      }
      const liveWithTrails: RrgChartSectorItem[] = sectorBuckets.map((b) => ({
        ...b,
        trail: trailBySector.get(b.name),
      }));
      return {
        displayedBuckets: liveWithTrails,
        activeSnapshotDate: playbackCache['1M']?.latestDate ?? null,
        activeFrameObject: null,
      };
    }

    if (playbackFrames.length === 0) {
      return {
        displayedBuckets: sectorBuckets,
        activeSnapshotDate: null,
        activeFrameObject: null,
      };
    }

    const safeIdx = Math.max(0, Math.min(playbackFrames.length - 1, frameIndex));
    const currFrame = playbackFrames[safeIdx];
    const nextFrame = playbackFrames[safeIdx + 1];

    if (!nextFrame || frameProgress <= 0.001) {
      return {
        displayedBuckets: currFrame.sectors,
        activeSnapshotDate: currFrame.date,
        activeFrameObject: currFrame,
      };
    }

    // Cubic smoothstep interpolation for fluid motion across quadrants
    const t = Math.max(0, Math.min(1, frameProgress));
    const ease = t * t * (3 - 2 * t);
    const nextMap = new Map(nextFrame.sectors.map((s) => [s.name, s]));

    const interpolated: RrgChartSectorItem[] = currFrame.sectors.map((sec) => {
      const nxt = nextMap.get(sec.name);
      if (!nxt) return sec;
      const rsRatio = Number((sec.rsRatio + (nxt.rsRatio - sec.rsRatio) * ease).toFixed(2));
      const rsMomentum = Number(
        (sec.rsMomentum + (nxt.rsMomentum - sec.rsMomentum) * ease).toFixed(2)
      );
      const compositeScore = Number(
        (sec.compositeScore + (nxt.compositeScore - sec.compositeScore) * ease).toFixed(1)
      );
      const change1mPct = Number(
        (sec.change1mPct + (nxt.change1mPct - sec.change1mPct) * ease).toFixed(2)
      );
      const change3mPct = Number(
        (sec.change3mPct + (nxt.change3mPct - sec.change3mPct) * ease).toFixed(2)
      );
      const quadrant = classifyQuadrantLocal(rsRatio, rsMomentum);

      // Extend current trail with smoothly gliding tip coordinate
      const baseTrail = sec.trail.slice(-4);
      const animatedTrail: RrgTrailCoordinate[] = [
        ...baseTrail,
        { date: nextFrame.date, rsRatio, rsMomentum },
      ];

      return {
        ...sec,
        rsRatio,
        rsMomentum,
        compositeScore,
        change1mPct,
        change3mPct,
        quadrant,
        trail: animatedTrail,
      };
    });

    return {
      displayedBuckets: interpolated,
      activeSnapshotDate: t >= 0.5 ? nextFrame.date : currFrame.date,
      activeFrameObject: t >= 0.5 ? nextFrame : currFrame,
    };
  }, [rrgViewMode, playbackCache, sectorBuckets, playbackFrames, frameIndex, frameProgress]);

  const trackedSectorSet = useMemo(() => new Set(trackedSectors), [trackedSectors]);

  // Chart buckets scoped to user-selected sectors (or all sectors when none are selected)
  const chartBuckets = useMemo(() => {
    if (trackedSectors.length === 0) return displayedBuckets;
    return displayedBuckets.filter((b) => trackedSectorSet.has(b.name));
  }, [displayedBuckets, trackedSectors.length, trackedSectorSet]);

  const filteredPickerSectors = useMemo(() => {
    const q = sectorPickerQuery.trim().toLowerCase();
    if (!q) return displayedBuckets;
    return displayedBuckets.filter(
      (b) =>
        b.name.toLowerCase().includes(q) ||
        b.parentLabel.toLowerCase().includes(q) ||
        b.quadrant.toLowerCase().includes(q)
    );
  }, [displayedBuckets, sectorPickerQuery]);

  const toggleTrackSector = useCallback((name: string) => {
    setTrackedSectors((prev) => {
      if (prev.includes(name)) {
        return prev.filter((item) => item !== name);
      }
      if (prev.length === 0) {
        setSelectedSectorName(name);
      }
      return [...prev, name];
    });
  }, []);

  const clearTrackedSectors = useCallback(() => {
    setTrackedSectors([]);
  }, []);

  const applyTrackPreset = useCallback(
    (preset: 'all' | 'top5' | 'leading' | 'improving') => {
      if (preset === 'all') {
        setTrackedSectors([]);
        return;
      }
      setRrgQuadrantFilter('ALL');
      if (preset === 'top5') {
        const names = [...displayedBuckets]
          .sort((a, b) => b.compositeScore - a.compositeScore)
          .slice(0, 5)
          .map((b) => b.name);
        setTrackedSectors(names);
        if (names[0]) setSelectedSectorName(names[0]);
        return;
      }
      const targetQuad: RrgQuadrant = preset === 'leading' ? 'LEADING' : 'IMPROVING';
      const names = displayedBuckets.filter((b) => b.quadrant === targetQuad).map((b) => b.name);
      setTrackedSectors(names);
      if (names[0]) setSelectedSectorName(names[0]);
    },
    [displayedBuckets]
  );

  // Global coordinate envelope across all frames (scoped to tracked sectors when customized) so axes stay rock-steady
  const playbackDomainAnchors = useMemo(() => {
    const hasCustomSelection = trackedSectors.length > 0;
    if (rrgViewMode === 'LIVE') {
      if (!hasCustomSelection) return undefined;
      const pts: Array<{ rsRatio: number; rsMomentum: number }> = [];
      for (const s of chartBuckets) {
        pts.push({ rsRatio: s.rsRatio, rsMomentum: s.rsMomentum });
        if (showTrails && s.trail) {
          for (const t of s.trail) {
            pts.push({ rsRatio: t.rsRatio, rsMomentum: t.rsMomentum });
          }
        }
      }
      return pts.length > 0 ? pts : undefined;
    }

    if (playbackFrames.length === 0) return undefined;
    const pts: Array<{ rsRatio: number; rsMomentum: number }> = [];
    for (const f of playbackFrames) {
      for (const s of f.sectors) {
        if (hasCustomSelection && !trackedSectorSet.has(s.name)) continue;
        pts.push({ rsRatio: s.rsRatio, rsMomentum: s.rsMomentum });
        if (hasCustomSelection && showTrails && s.trail) {
          for (const t of s.trail) {
            pts.push({ rsRatio: t.rsRatio, rsMomentum: t.rsMomentum });
          }
        }
      }
    }
    return pts.length > 0 ? pts : undefined;
  }, [
    rrgViewMode,
    playbackFrames,
    trackedSectors.length,
    trackedSectorSet,
    chartBuckets,
    showTrails,
  ]);

  const activeDateOverlay = useMemo<ActiveDateOverlay>(() => {
    if (rrgViewMode === 'LIVE') {
      return {
        dateLabel: activeSnapshotDate ? formatSnapshotDateLong(activeSnapshotDate) : 'Live Session',
        cadenceBadge:
          rrgCadence === 'daily' ? 'LIVE RRG' : `LIVE · ${rrgCadence.toUpperCase()}`,
        isLive: true,
        isPlaying: false,
      };
    }
    const cadenceLabel =
      rrgViewMode === 'INTRA_5M'
        ? '5M · INTRADAY'
        : rrgViewMode === 'INTRA_15M'
        ? '15M · INTRADAY'
        : rrgViewMode === 'INTRA_1H'
        ? '1H · INTRADAY'
        : rrgViewMode === '1M'
        ? '1M · DAILY'
        : rrgViewMode === '1Q'
        ? '1Q · WEEKLY'
        : '1Y · MONTHLY';
    const safeIdx = Math.max(0, Math.min(Math.max(0, playbackFrames.length - 1), frameIndex));
    return {
      dateLabel: activeSnapshotDate ? formatSnapshotDateLong(activeSnapshotDate) : 'Loading…',
      cadenceBadge: cadenceLabel,
      frameLabel:
        playbackFrames.length > 0 ? `${safeIdx + 1} / ${playbackFrames.length}` : undefined,
      isLive: false,
      isPlaying,
    };
  }, [rrgViewMode, rrgCadence, activeSnapshotDate, playbackFrames.length, frameIndex, isPlaying]);

  const quadrantCounts = useMemo(() => {
    const counts: Record<RrgQuadrant, number> = {
      LEADING: 0,
      IMPROVING: 0,
      WEAKENING: 0,
      LAGGING: 0,
    };
    for (const b of chartBuckets) {
      counts[b.quadrant] = (counts[b.quadrant] ?? 0) + 1;
    }
    return counts;
  }, [chartBuckets]);

  const stockMap = useMemo(
    () => new Map(stocks.map((s) => [s.ticker, s])),
    [stocks]
  );

  const selectedSectorBucket = useMemo(
    () =>
      chartBuckets.find((b) => b.name === selectedSectorName) ??
      displayedBuckets.find((b) => b.name === selectedSectorName) ??
      chartBuckets[0] ??
      displayedBuckets[0] ??
      sectorBuckets[0],
    [chartBuckets, displayedBuckets, selectedSectorName, sectorBuckets]
  );

  const bucketMatchesDrill = useCallback(
    (bucket: HierarchyBucketRanking, tier: HierarchyLevel): boolean => {
      if (
        !drillScope.macroSector &&
        !drillScope.sector &&
        !drillScope.group &&
        !drillScope.industry
      ) {
        return true;
      }
      if (tier === 'macroSector') return true;
      const members = bucket.constituentTickers
        .map((t) => stockMap.get(t))
        .filter((s): s is StockRecord => Boolean(s));
      if (members.length === 0) return false;
      if (tier === 'sector') {
        if (drillScope.macroSector) {
          return members.some(
            (s) => (s.macroSector?.trim() || 'Unclassified') === drillScope.macroSector
          );
        }
        return true;
      }
      if (tier === 'industry') {
        if (drillScope.sector && !members.some((s) => getDisplaySector(s) === drillScope.sector)) {
          return false;
        }
        if (
          drillScope.macroSector &&
          !members.some(
            (s) => (s.macroSector?.trim() || 'Unclassified') === drillScope.macroSector
          )
        ) {
          return false;
        }
        return true;
      }
      // basicIndustry (Industry)
      if (drillScope.sector && !members.some((s) => getDisplaySector(s) === drillScope.sector)) {
        return false;
      }
      if (drillScope.group && !members.some((s) => getStockGroup(s) === drillScope.group)) {
        return false;
      }
      if (
        drillScope.macroSector &&
        !members.some(
          (s) => (s.macroSector?.trim() || 'Unclassified') === drillScope.macroSector
        )
      ) {
        return false;
      }
      return true;
    },
    [drillScope, stockMap]
  );

  const tierMatchCounts = useMemo<Record<LeaderboardTier, { matched: number; total: number }>>(() => {
    const weights = activeVgmState.weights;
    const countTier = (tier: HierarchyLevel) => {
      const list = hierarchy[tier];
      let matched = 0;
      for (const b of list) {
        if (!bucketMatchesDrill(b, tier)) continue;
        const w = computeWeightedVgmScore(b.vgm, weights);
        if (matchesVgmFilters(b.vgm, w, activeVgmState)) matched += 1;
      }
      return { matched, total: list.length };
    };

    let matchedStocks = 0;
    for (const s of stocks) {
      if (
        drillScope.macroSector &&
        (s.macroSector?.trim() || 'Unclassified') !== drillScope.macroSector
      ) {
        continue;
      }
      if (drillScope.sector && getDisplaySector(s) !== drillScope.sector) continue;
      if (drillScope.group && getStockGroup(s) !== drillScope.group) continue;
      if (drillScope.industry && getStockIndustry(s) !== drillScope.industry) continue;
      const factors = extractStockVgmFactors(s);
      const w = computeWeightedVgmScore(factors, weights);
      if (matchesVgmFilters(factors, w, activeVgmState)) matchedStocks += 1;
    }

    return {
      macroSector: countTier('macroSector'),
      sector: countTier('sector'),
      industry: countTier('industry'),
      basicIndustry: countTier('basicIndustry'),
      stock: { matched: matchedStocks, total: stocks.length },
    };
  }, [hierarchy, stocks, activeVgmState, bucketMatchesDrill, drillScope]);

  const activeBucketRows = useMemo(() => {
    if (activeTier === 'stock') return [];
    const weights = activeVgmState.weights;
    const rows = hierarchy[activeTier]
      .filter((b) => bucketMatchesDrill(b, activeTier))
      .map((bucket) => ({
        bucket,
        weightedVgm: computeWeightedVgmScore(bucket.vgm, weights),
      }))
      .filter(({ bucket, weightedVgm }) =>
        matchesVgmFilters(bucket.vgm, weightedVgm, activeVgmState)
      );

    const getVal = (
      item: { bucket: HierarchyBucketRanking; weightedVgm: number | null },
      key: LeaderboardSortKey
    ): number | null => {
      switch (key) {
        case 'weightedVgm':
          return item.weightedVgm;
        case 'compositeVgm':
          return item.bucket.vgm.compositeVgm;
        case 'vScore':
          return item.bucket.vgm.vScore;
        case 'gScore':
          return item.bucket.vgm.gScore;
        case 'mScore':
          return item.bucket.vgm.mScore;
        case 'rank':
          return item.bucket.rank;
        case 'compositeScore':
          return item.bucket.compositeScore;
        case 'change1mPct':
          return item.bucket.change1mPct;
        case 'change3mPct':
          return item.bucket.change3mPct;
        case 'breadthPct':
          return item.bucket.breadthPct;
        case 'avgPe':
          return item.bucket.avgPe;
        case 'avgEpsGrowthPct':
          return item.bucket.avgEpsGrowthPct;
      }
    };

    rows.sort((a, b) => {
      const va = getVal(a, sortBy);
      const vb = getVal(b, sortBy);
      if (va === null && vb === null) return a.bucket.name.localeCompare(b.bucket.name);
      if (va === null) return 1;
      if (vb === null) return -1;
      const delta = va - vb;
      if (Math.abs(delta) < 1e-6) return a.bucket.name.localeCompare(b.bucket.name);
      return sortDir === 'desc' ? -delta : delta;
    });

    return rows.map((row, idx) => ({
      ...row,
      displayRank: idx + 1,
    }));
  }, [hierarchy, activeTier, activeVgmState, bucketMatchesDrill, sortBy, sortDir]);

  const activeStockRows = useMemo(() => {
    if (activeTier !== 'stock') return [];
    const weights = activeVgmState.weights;
    const rows = stocks
      .filter((s) => {
        if (
          drillScope.macroSector &&
          (s.macroSector?.trim() || 'Unclassified') !== drillScope.macroSector
        ) {
          return false;
        }
        if (drillScope.sector && getDisplaySector(s) !== drillScope.sector) return false;
        if (drillScope.group && getStockGroup(s) !== drillScope.group) return false;
        if (drillScope.industry && getStockIndustry(s) !== drillScope.industry) return false;
        return true;
      })
      .map((stock) => {
        const factors = extractStockVgmFactors(stock);
        const weightedVgm = computeWeightedVgmScore(factors, weights);
        return { stock, factors, weightedVgm };
      })
      .filter(({ factors, weightedVgm }) =>
        matchesVgmFilters(factors, weightedVgm, activeVgmState)
      );

    const getVal = (
      item: {
        stock: StockRecord;
        factors: ReturnType<typeof extractStockVgmFactors>;
        weightedVgm: number | null;
      },
      key: LeaderboardSortKey
    ): number | null => {
      switch (key) {
        case 'weightedVgm':
        case 'rank':
          return item.weightedVgm;
        case 'compositeVgm':
          return item.factors.compositeVgm;
        case 'vScore':
          return item.factors.vScore;
        case 'gScore':
          return item.factors.gScore;
        case 'mScore':
          return item.factors.mScore;
        case 'compositeScore':
          return item.stock.vgmScore;
        case 'change1mPct':
          return item.stock.change1mPct;
        case 'change3mPct':
          return item.stock.change3mPct;
        case 'breadthPct':
          return item.stock.above200Dma ? 100 : 0;
        case 'avgPe':
          return item.stock.fwdPe > 0 ? item.stock.fwdPe : null;
        case 'avgEpsGrowthPct':
          return item.stock.epsGrowthPct;
      }
    };

    rows.sort((a, b) => {
      const va = getVal(a, sortBy);
      const vb = getVal(b, sortBy);
      if (va === null && vb === null) return a.stock.ticker.localeCompare(b.stock.ticker);
      if (va === null) return 1;
      if (vb === null) return -1;
      const delta = va - vb;
      if (Math.abs(delta) < 1e-6) return a.stock.ticker.localeCompare(b.stock.ticker);
      return sortDir === 'desc' ? -delta : delta;
    });

    return rows.map((row, idx) => ({
      ...row,
      displayRank: idx + 1,
    }));
  }, [activeTier, stocks, drillScope, activeVgmState, sortBy, sortDir]);

  const handleDrillDownBucket = (bucket: HierarchyBucketRanking) => {
    if (bucket.level === 'macroSector') {
      setDrillScope({ macroSector: bucket.name });
      setActiveTier('sector');
    } else if (bucket.level === 'sector') {
      setSelectedSectorName(bucket.name);
      setDrillScope({ sector: bucket.name });
      setActiveTier('industry');
    } else if (bucket.level === 'industry') {
      const firstMember = bucket.constituentTickers
        .map((t) => stockMap.get(t))
        .find((s): s is StockRecord => Boolean(s));
      setDrillScope({
        sector: firstMember ? getDisplaySector(firstMember) : drillScope.sector,
        group: bucket.name,
      });
      setActiveTier('basicIndustry');
    } else {
      const firstMember = bucket.constituentTickers
        .map((t) => stockMap.get(t))
        .find((s): s is StockRecord => Boolean(s));
      setDrillScope({
        sector: firstMember ? getDisplaySector(firstMember) : drillScope.sector,
        group: (firstMember ? getStockGroup(firstMember) : null) ?? drillScope.group,
        industry: bucket.name,
      });
      setActiveTier('stock');
    }
    setExpandedBucketIds(new Set());
  };

  const hasDrillScope = Boolean(
    drillScope.macroSector || drillScope.sector || drillScope.group || drillScope.industry
  );

  const toggleSort = (col: LeaderboardSortKey) => {
    if (sortBy === col) {
      setSortDir((prev) => (prev === 'desc' ? 'asc' : 'desc'));
    } else {
      setSortBy(col);
      setSortDir(col === 'rank' || col === 'avgPe' ? 'asc' : 'desc');
    }
  };

  const renderSortIcon = (col: LeaderboardSortKey) => {
    if (sortBy !== col) return null;
    return sortDir === 'desc' ? (
      <ArrowDown className="w-3 h-3 inline ml-0.5 text-nv-accent" />
    ) : (
      <ArrowUp className="w-3 h-3 inline ml-0.5 text-nv-accent" />
    );
  };

  const toggleExpandBucket = (id: string) => {
    setExpandedBucketIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleSelectSectorBubble = (name: string) => {
    setSelectedSectorName(name);
    const match = sectorBuckets.find((b) => b.name === name);
    if (match) {
      setActiveTier('sector');
      setExpandedBucketIds(new Set([match.id]));
    }
  };

  const midFrameDate =
    playbackFrames.length > 2
      ? playbackFrames[Math.floor((playbackFrames.length - 1) / 2)]?.date
      : null;

  return (
    <div className="space-y-3.5" data-testid="sectors-view">
      {/* Top Mode Switcher: RRG & Sector Hierarchy vs Thematic & Stage 2 Breadth */}
      <div className="bg-nv-surface border border-nv-border rounded-lg px-3.5 py-2 flex flex-wrap items-center justify-between gap-2.5">
        <div
          className="inline-flex items-center gap-1 bg-nv-canvas p-0.5 rounded-md border border-nv-border"
          role="tablist"
          aria-label="Sector and Thematic Analysis Mode"
        >
          <button
            type="button"
            role="tab"
            aria-selected={sectorDeskTab === 'RRG'}
            data-testid="sectors-mode-rrg"
            onClick={() => setSectorDeskTab('RRG')}
            className={`px-3 py-1.5 text-xs font-semibold rounded transition-colors cursor-pointer whitespace-nowrap ${
              sectorDeskTab === 'RRG'
                ? 'bg-nv-primary text-nv-on-primary'
                : 'text-nv-ink-muted hover:text-nv-ink'
            }`}
          >
            RRG &amp; Sector Hierarchy
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={sectorDeskTab === 'THEMATIC'}
            data-testid="sectors-mode-thematic"
            onClick={() => setSectorDeskTab('THEMATIC')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              sectorDeskTab === 'THEMATIC'
                ? 'bg-nv-primary text-nv-on-primary'
                : 'text-nv-ink-muted hover:text-nv-ink'
            }`}
          >
            <Layers className="w-3.5 h-3.5" />
            Thematic &amp; Stage 2 Breadth
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={sectorDeskTab === 'HEATMAP'}
            data-testid="sectors-mode-heatmap"
            onClick={() => setSectorDeskTab('HEATMAP')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              sectorDeskTab === 'HEATMAP'
                ? 'bg-nv-primary text-nv-on-primary'
                : 'text-nv-ink-muted hover:text-nv-ink'
            }`}
          >
            <Grid3X3 className="w-3.5 h-3.5" />
            Stock Treemap Heatmap
          </button>
        </div>

        <div className="text-[11px] text-nv-ink-muted">
          12 Market Themes · 20 NSE Sectors · Market-Cap Stock Heatmap
        </div>
      </div>

      {sectorDeskTab === 'THEMATIC' ? (
        <ThematicStageBreadthPanel
          stocks={stocks}
          stockMfOwnership={stockMfOwnership}
          disclosures={disclosures}
          onInspectStock={onInspectStock}
          onOpenChart={onOpenChart}
          onSendToChartsWatchlist={onSendToChartsWatchlist}
        />
      ) : sectorDeskTab === 'HEATMAP' ? (
        <StockHeatmapTreemapPanel
          stocks={stocks}
          analyses={heatmapStageAnalyses}
          onInspectStock={onInspectStock}
          onOpenChart={onOpenChart}
        />
      ) : (
        <>
          {/* Daily Intraday Sector Heatmap (vs Prev Day Close / vs Today's Open) */}
          <SectorIntradayHeatmap
            stocks={stocks}
            brokerConfig={brokerConfig}
            onStocksUpdated={onStocksUpdated}
            onInspectStock={onInspectStock}
            onOpenChart={onOpenChart}
            onSelectSector={handleSelectSectorBubble}
            selectedSectorExternal={selectedSectorName}
          />

      {/* Full-Width Interactive RRG Quadrant Chart + Time-Lapse Playback */}
      <div className="bg-nv-surface border border-nv-border rounded-lg p-4 flex flex-col">
        <div className="flex flex-wrap items-start justify-between gap-3 mb-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-semibold text-nv-ink font-display">
                Relative Rotation Graph (RRG vs. NIFTY 500)
              </h2>
              {activePlayback && (
                <span className="text-[11px] font-mono text-nv-ink-muted bg-nv-canvas border border-nv-border px-2 py-0.5 rounded">
                  {isIntradayPlayback
                    ? `${playbackFrames.length} intraday bars · Live NSE Session`
                    : `${activePlayback.totalDailySnapshotsStored} daily snapshots · Auto 15:35 IST`}
                </span>
              )}
            </div>
            <p className="text-[11px] text-nv-ink-muted mt-0.5">
              JdK RS-Ratio (X) vs. RS-Momentum (Y) centered at 100.0 · Select 5m / 15m / 1H for intraday or 1M / 1Q / 1Y for historical replay
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Timeframe Selector: LIVE | 5m 15m 1H (Intraday Replay) | 1M 1Q 1Y (Historical Replay) */}
            <div
              className="inline-flex items-center gap-1 bg-nv-canvas p-0.5 rounded-md border border-nv-border text-[11px] font-mono"
              role="group"
              aria-label="RRG Intraday and Historical Playback Timeframe"
            >
              {TIMEFRAME_OPTIONS.map((opt, idx) => {
                const active = rrgViewMode === opt.id;
                const isLoadingThis = loadingTimeframe === opt.id;
                const prevGroup = idx > 0 ? TIMEFRAME_OPTIONS[idx - 1].group : opt.group;
                const showDivider = idx > 0 && prevGroup !== opt.group;
                return (
                  <React.Fragment key={opt.id}>
                    {showDivider && (
                      <span className="w-px h-3.5 bg-nv-border mx-0.5" aria-hidden="true" />
                    )}
                    <button
                      type="button"
                      onClick={() => void handleSelectViewMode(opt.id)}
                      title={opt.sublabel}
                      className={`px-2.5 py-1 rounded transition-colors cursor-pointer inline-flex items-center gap-1 whitespace-nowrap shrink-0 ${
                        active
                          ? 'bg-nv-surface-2 text-nv-accent font-semibold border border-nv-border-strong'
                          : 'text-nv-ink-muted hover:text-nv-ink'
                      }`}
                    >
                      {isLoadingThis && <Loader2 className="w-3 h-3 animate-spin" />}
                      {opt.id !== 'LIVE' && !isLoadingThis && (
                        <History className="w-2.5 h-2.5 opacity-75" />
                      )}
                      <span>{opt.label}</span>
                    </button>
                  </React.Fragment>
                );
              })}
            </div>

            {/* Live Calculation Sensitivity Cadence (shown in LIVE mode) */}
            {rrgViewMode === 'LIVE' && (
              <div
                className="inline-flex items-center gap-1 bg-nv-canvas p-0.5 rounded-md border border-nv-border text-[11px] font-mono"
                role="group"
                aria-label="RRG Live Intraday Sensitivity"
              >
                {(['daily', '15m', '1h'] as const).map((cad) => {
                  const active = rrgCadence === cad;
                  return (
                    <button
                      key={cad}
                      type="button"
                      onClick={() => setRrgCadence(cad)}
                      title={`Live RRG sensitivity: ${cad}`}
                      className={`px-2 py-1 rounded transition-colors cursor-pointer uppercase whitespace-nowrap shrink-0 ${
                        active
                          ? 'bg-nv-surface-2 text-nv-positive font-semibold border border-nv-border-strong'
                          : 'text-nv-ink-muted hover:text-nv-ink'
                      }`}
                    >
                      {cad}
                    </button>
                  );
                })}
              </div>
            )}

            {/* Multi-Sector Custom Tracker Picker */}
            <div className="relative" ref={sectorPickerRef}>
              <button
                type="button"
                onClick={() => setSectorPickerOpen((prev) => !prev)}
                aria-expanded={sectorPickerOpen}
                aria-haspopup="listbox"
                title="Select one or multiple sectors to isolate on the RRG"
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-[11px] font-mono transition-colors cursor-pointer ${
                  trackedSectors.length > 0
                    ? 'bg-nv-surface-2 border-nv-accent/60 text-nv-accent font-semibold'
                    : 'bg-nv-canvas border-nv-border text-nv-ink-muted hover:text-nv-ink hover:border-nv-border-strong'
                }`}
              >
                <Filter className="w-3 h-3" />
                <span>
                  {trackedSectors.length > 0
                    ? `Tracking ${trackedSectors.length} / ${displayedBuckets.length}`
                    : 'Track Sectors'}
                </span>
                <ChevronDown
                  className={`w-3 h-3 transition-transform ${sectorPickerOpen ? 'rotate-180' : ''}`}
                />
              </button>

              {sectorPickerOpen && (
                <div className="absolute right-0 mt-1.5 w-72 sm:w-80 bg-nv-surface border border-nv-border-strong rounded-lg shadow-xl z-30 p-2.5 space-y-2">
                  {/* Search box */}
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-nv-ink-subtle absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      value={sectorPickerQuery}
                      onChange={(e) => setSectorPickerQuery(e.target.value)}
                      placeholder="Filter sectors..."
                      aria-label="Filter sectors to track"
                      className="w-full pl-8 pr-7 py-1.5 rounded-md bg-nv-canvas border border-nv-border text-[11px] text-nv-ink placeholder:text-nv-ink-subtle focus:outline-none focus:border-nv-accent"
                    />
                    {sectorPickerQuery && (
                      <button
                        type="button"
                        onClick={() => setSectorPickerQuery('')}
                        aria-label="Clear search"
                        className="absolute right-2 top-1/2 -translate-y-1/2 text-nv-ink-subtle hover:text-nv-ink cursor-pointer"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    )}
                  </div>

                  {/* Quick presets */}
                  <div className="flex flex-wrap items-center gap-1 text-[11px] font-mono">
                    <button
                      type="button"
                      onClick={() => applyTrackPreset('all')}
                      className={`px-2 py-0.5 rounded border transition-colors cursor-pointer ${
                        trackedSectors.length === 0
                          ? 'bg-nv-surface-2 border-nv-accent/60 text-nv-accent font-semibold'
                          : 'bg-nv-canvas border-nv-border text-nv-ink-muted hover:text-nv-ink'
                      }`}
                    >
                      All ({displayedBuckets.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => applyTrackPreset('top5')}
                      className="px-2 py-0.5 rounded border bg-nv-canvas border-nv-border text-nv-ink-muted hover:text-nv-ink hover:border-nv-border-strong transition-colors cursor-pointer"
                    >
                      Top 5
                    </button>
                    <button
                      type="button"
                      onClick={() => applyTrackPreset('leading')}
                      className="px-2 py-0.5 rounded border bg-nv-canvas border-nv-border text-nv-ink-muted hover:text-nv-ink hover:border-nv-border-strong transition-colors cursor-pointer"
                    >
                      Leading
                    </button>
                    <button
                      type="button"
                      onClick={() => applyTrackPreset('improving')}
                      className="px-2 py-0.5 rounded border bg-nv-canvas border-nv-border text-nv-ink-muted hover:text-nv-ink hover:border-nv-border-strong transition-colors cursor-pointer"
                    >
                      Improving
                    </button>
                    {trackedSectors.length > 0 && (
                      <button
                        type="button"
                        onClick={clearTrackedSectors}
                        className="ml-auto px-1.5 py-0.5 text-nv-negative hover:underline cursor-pointer"
                      >
                        Reset
                      </button>
                    )}
                  </div>

                  {/* Checkable sector list */}
                  <div
                    role="listbox"
                    aria-multiselectable="true"
                    className="max-h-60 overflow-y-auto space-y-0.5 pr-0.5 border-t border-nv-border pt-1.5"
                  >
                    {filteredPickerSectors.length === 0 ? (
                      <div className="py-4 text-center text-[11px] text-nv-ink-subtle">
                        No matching sectors
                      </div>
                    ) : (
                      filteredPickerSectors.map((sec) => {
                        const checked = trackedSectorSet.has(sec.name);
                        return (
                          <button
                            key={sec.id}
                            type="button"
                            role="option"
                            aria-selected={checked}
                            onClick={() => toggleTrackSector(sec.name)}
                            className={`w-full px-2 py-1.5 rounded text-[11px] flex items-center justify-between gap-2 transition-colors cursor-pointer text-left ${
                              checked
                                ? 'bg-nv-surface-2 text-nv-ink font-medium'
                                : 'text-nv-ink-muted hover:bg-nv-canvas hover:text-nv-ink'
                            }`}
                          >
                            <span className="flex items-center gap-2 min-w-0">
                              <span
                                className={`w-3.5 h-3.5 rounded border flex items-center justify-center shrink-0 transition-colors ${
                                  checked
                                    ? 'bg-nv-accent border-nv-accent text-nv-canvas'
                                    : 'border-nv-border-strong bg-nv-canvas'
                                }`}
                              >
                                {checked && <Check className="w-2.5 h-2.5 stroke-[3]" />}
                              </span>
                              <span
                                className="w-1.5 h-1.5 rounded-full shrink-0"
                                style={{ backgroundColor: QUADRANT_HEX[sec.quadrant] }}
                              />
                              <span className="truncate">{sec.name}</span>
                            </span>
                            <span className="flex items-center gap-1.5 shrink-0 font-mono text-[11px]">
                              <span className="text-nv-ink-subtle">
                                {sec.quadrant.slice(0, 4)}
                              </span>
                              <span className="num font-semibold text-nv-accent w-6 text-right">
                                {Math.round(sec.compositeScore)}
                              </span>
                            </span>
                          </button>
                        );
                      })
                    )}
                  </div>

                  {/* Footer */}
                  <div className="flex items-center justify-between pt-1.5 border-t border-nv-border text-[11px] font-mono text-nv-ink-subtle">
                    <span>
                      {trackedSectors.length > 0
                        ? `${trackedSectors.length} sector${trackedSectors.length === 1 ? '' : 's'} isolated`
                        : 'Select 1 or more to isolate'}
                    </span>
                    <button
                      type="button"
                      onClick={() => setSectorPickerOpen(false)}
                      className="px-2 py-0.5 rounded bg-nv-surface-2 border border-nv-border-strong text-nv-ink hover:text-nv-accent cursor-pointer"
                    >
                      Done
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Quadrant Focus Filter */}
            <div className="inline-flex items-center gap-1 bg-nv-canvas p-0.5 rounded-md border border-nv-border text-[11px] font-mono">
              <button
                type="button"
                onClick={() => setRrgQuadrantFilter('ALL')}
                className={`px-2 py-1 rounded transition-colors cursor-pointer ${
                  rrgQuadrantFilter === 'ALL'
                    ? 'bg-nv-surface-2 text-nv-ink font-semibold border border-nv-border-strong'
                    : 'text-nv-ink-muted hover:text-nv-ink'
                }`}
              >
                ALL ({chartBuckets.length})
              </button>
              {QUADRANT_ORDER.map((q) => {
                const active = rrgQuadrantFilter === q;
                return (
                  <button
                    key={q}
                    type="button"
                    onClick={() => setRrgQuadrantFilter((prev) => (prev === q ? 'ALL' : q))}
                    className={`px-2 py-1 rounded transition-colors cursor-pointer inline-flex items-center gap-1 ${
                      active
                        ? 'bg-nv-surface-2 text-nv-ink font-semibold border border-nv-border-strong'
                        : 'text-nv-ink-muted hover:text-nv-ink'
                    }`}
                  >
                    <span
                      className="w-1.5 h-1.5 rounded-full inline-block"
                      style={{ backgroundColor: QUADRANT_HEX[q] }}
                    />
                    <span>{q}</span>
                    <span className="opacity-70">({quadrantCounts[q]})</span>
                  </button>
                );
              })}
            </div>

            {/* Axis Scale / Zoom Mode */}
            <div className="inline-flex items-center gap-1 bg-nv-canvas p-0.5 rounded-md border border-nv-border text-[11px] font-mono">
              {(
                [
                  { id: 'auto', label: 'Auto Fit' },
                  { id: 'tight', label: '95–105' },
                  { id: 'full', label: '91–109' },
                ] as { id: RrgZoomMode; label: string }[]
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setRrgZoom(opt.id)}
                  className={`px-2 py-1 rounded transition-colors cursor-pointer ${
                    rrgZoom === opt.id
                      ? 'bg-nv-surface-2 text-nv-accent font-semibold border border-nv-border-strong'
                      : 'text-nv-ink-muted hover:text-nv-ink'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            {/* Trails Toggle */}
            <button
              type="button"
              onClick={() => setShowTrails((prev) => !prev)}
              title="Toggle 5-step sector rotation trails"
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md border text-[11px] font-mono transition-colors cursor-pointer ${
                showTrails
                  ? 'bg-nv-surface-2 border-nv-border-strong text-nv-ink font-semibold'
                  : 'bg-nv-canvas border-nv-border text-nv-ink-muted hover:text-nv-ink'
              }`}
            >
              <GitCommitHorizontal className="w-3.5 h-3.5" />
              <span>Trails</span>
            </button>

            {/* Expand Height Toggle */}
            <button
              type="button"
              onClick={() => setRrgExpanded((prev) => !prev)}
              title={rrgExpanded ? 'Restore standard height' : 'Expand chart height'}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-nv-canvas border border-nv-border text-[11px] font-mono text-nv-ink-muted hover:text-nv-ink hover:border-nv-border-strong transition-colors cursor-pointer"
            >
              {rrgExpanded ? (
                <>
                  <Minimize2 className="w-3 h-3" />
                  <span>Compact</span>
                </>
              ) : (
                <>
                  <Maximize2 className="w-3 h-3" />
                  <span>Expand</span>
                </>
              )}
            </button>
          </div>
        </div>

        {/* Active Custom Tracked Sectors Strip */}
        {trackedSectors.length > 0 && (
          <div className="mb-2.5 px-2.5 py-2 rounded-md bg-nv-canvas border border-nv-border flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] font-mono uppercase tracking-wider text-nv-ink-subtle mr-1 inline-flex items-center gap-1">
              <Pin className="w-3 h-3 text-nv-accent" />
              <span>
                Tracking {chartBuckets.length} of {displayedBuckets.length}:
              </span>
            </span>
            {chartBuckets.map((sec) => {
              const isSelected = sec.name === selectedSectorName;
              return (
                <span
                  key={sec.id}
                  className={`inline-flex items-center gap-1.5 pl-2 pr-1 py-0.5 rounded border text-[11px] transition-colors ${
                    isSelected
                      ? 'bg-nv-surface-2 border-nv-accent/60 text-nv-ink font-medium'
                      : 'bg-nv-surface border-nv-border text-nv-ink-2'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => handleSelectSectorBubble(sec.name)}
                    className="inline-flex items-center gap-1.5 cursor-pointer hover:text-nv-accent"
                  >
                    <span
                      className="w-1.5 h-1.5 rounded-full shrink-0"
                      style={{ backgroundColor: QUADRANT_HEX[sec.quadrant] }}
                    />
                    <span>{sec.name}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => toggleTrackSector(sec.name)}
                    aria-label={`Stop tracking ${sec.name}`}
                    title={`Remove ${sec.name} from tracked sectors`}
                    className="p-0.5 rounded text-nv-ink-subtle hover:text-nv-negative hover:bg-nv-canvas transition-colors cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </span>
              );
            })}
            <button
              type="button"
              onClick={() => setSectorPickerOpen(true)}
              className="px-2 py-0.5 rounded border border-dashed border-nv-border-strong text-[11px] font-mono text-nv-ink-muted hover:text-nv-ink hover:border-nv-accent transition-colors cursor-pointer"
            >
              + Add
            </button>
            <button
              type="button"
              onClick={clearTrackedSectors}
              className="ml-auto px-2 py-0.5 rounded border border-nv-border bg-nv-surface text-[11px] font-mono text-nv-ink-muted hover:text-nv-ink hover:border-nv-border-strong transition-colors cursor-pointer"
            >
              Show All
            </button>
          </div>
        )}

        <RrgInteractiveChart
          buckets={chartBuckets}
          domainAnchors={playbackDomainAnchors}
          selectedSectorName={selectedSectorName}
          quadrantFilter={rrgQuadrantFilter}
          zoomMode={rrgZoom}
          expanded={rrgExpanded}
          showTrails={showTrails}
          isAnimating={isPlaying}
          isIntraday={isIntradayPlayback}
          activeDateOverlay={activeDateOverlay}
          onSelectSector={handleSelectSectorBubble}
        />

        {/* Media-Style Time-Lapse Playback Controls & Daily Snapshot Bar */}
        <div className="mt-3 pt-3 border-t border-nv-border">
          {rrgViewMode === 'LIVE' ? (
            <div className="flex flex-wrap items-center justify-between gap-2.5 text-[11px]">
              <div className="flex flex-wrap items-center gap-2 text-nv-ink-muted">
                <History className="w-3.5 h-3.5 text-nv-accent" />
                <span>
                  Time-Lapse Playback Ready — replay Intraday (
                  <button
                    type="button"
                    onClick={() => void handleSelectViewMode('INTRA_5M')}
                    className="font-mono font-semibold text-nv-ink hover:text-nv-accent underline underline-offset-2 cursor-pointer"
                  >
                    5m
                  </button>
                  ,{' '}
                  <button
                    type="button"
                    onClick={() => void handleSelectViewMode('INTRA_15M')}
                    className="font-mono font-semibold text-nv-ink hover:text-nv-accent underline underline-offset-2 cursor-pointer"
                  >
                    15m
                  </button>
                  ,{' '}
                  <button
                    type="button"
                    onClick={() => void handleSelectViewMode('INTRA_1H')}
                    className="font-mono font-semibold text-nv-ink hover:text-nv-accent underline underline-offset-2 cursor-pointer"
                  >
                    1H
                  </button>
                  ) or Historical (
                  <button
                    type="button"
                    onClick={() => void handleSelectViewMode('1M')}
                    className="font-mono font-semibold text-nv-ink hover:text-nv-accent underline underline-offset-2 cursor-pointer"
                  >
                    1M
                  </button>
                  ,{' '}
                  <button
                    type="button"
                    onClick={() => void handleSelectViewMode('1Q')}
                    className="font-mono font-semibold text-nv-ink hover:text-nv-accent underline underline-offset-2 cursor-pointer"
                  >
                    1Q
                  </button>
                  ,{' '}
                  <button
                    type="button"
                    onClick={() => void handleSelectViewMode('1Y')}
                    className="font-mono font-semibold text-nv-ink hover:text-nv-accent underline underline-offset-2 cursor-pointer"
                  >
                    1Y
                  </button>
                  ) sector rotations.
                </span>
              </div>

              <div className="flex items-center gap-2">
                {captureNotice && (
                  <span className="text-[11px] font-mono text-nv-positive">{captureNotice}</span>
                )}
                <button
                  type="button"
                  onClick={() => void handleCaptureSnapshotNow()}
                  disabled={capturingSnapshot}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-nv-canvas border border-nv-border hover:border-nv-border-strong text-[11px] font-mono text-nv-ink-2 hover:text-nv-ink transition-colors cursor-pointer disabled:opacity-50"
                >
                  {capturingSnapshot ? (
                    <Loader2 className="w-3 h-3 animate-spin" />
                  ) : (
                    <Camera className="w-3 h-3 text-nv-accent" />
                  )}
                  <span>Capture Daily Snapshot</span>
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-2">
              {playbackError && (
                <div className="text-[11px] text-nv-negative font-mono">
                  {playbackError}
                </div>
              )}

              <div className="flex flex-wrap items-center gap-3">
                {/* Transport Buttons: Restart, Step Back, Play/Pause, Step Forward */}
                <div className="inline-flex items-center gap-1 bg-nv-canvas p-1 rounded-md border border-nv-border">
                  <button
                    type="button"
                    onClick={() => handleScrubFrame(0)}
                    disabled={playbackFrames.length === 0 || frameIndex === 0}
                    title="Jump to first snapshot"
                    className="p-1.5 rounded text-nv-ink-muted hover:text-nv-ink hover:bg-nv-surface-2 disabled:opacity-35 cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleStepFrame(-1)}
                    disabled={playbackFrames.length === 0 || frameIndex <= 0}
                    title="Previous snapshot frame"
                    className="p-1.5 rounded text-nv-ink-muted hover:text-nv-ink hover:bg-nv-surface-2 disabled:opacity-35 cursor-pointer"
                  >
                    <SkipBack className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={handleTogglePlay}
                    disabled={playbackFrames.length < 2}
                    title={isPlaying ? 'Pause playback' : 'Play time-lapse'}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-nv-accent text-nv-canvas font-semibold text-[11px] font-mono hover:opacity-90 disabled:opacity-40 cursor-pointer"
                  >
                    {isPlaying ? (
                      <>
                        <Pause className="w-3.5 h-3.5" />
                        <span>Pause</span>
                      </>
                    ) : (
                      <>
                        <Play className="w-3.5 h-3.5" />
                        <span>Play</span>
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleStepFrame(1)}
                    disabled={
                      playbackFrames.length === 0 || frameIndex >= playbackFrames.length - 1
                    }
                    title="Next snapshot frame"
                    className="p-1.5 rounded text-nv-ink-muted hover:text-nv-ink hover:bg-nv-surface-2 disabled:opacity-35 cursor-pointer"
                  >
                    <SkipForward className="w-3.5 h-3.5" />
                  </button>
                </div>

                {/* Timeline Scrubber */}
                <div className="flex-1 min-w-[220px] flex flex-col gap-1">
                  <div className="flex items-center justify-between text-[11px] font-mono text-nv-ink-muted">
                    <span>
                      {rrgViewMode === 'INTRA_5M'
                        ? 'Intraday 5-Min Candles (Latest NSE Session)'
                        : rrgViewMode === 'INTRA_15M'
                        ? 'Intraday 15-Min Candles (Recent Sessions)'
                        : rrgViewMode === 'INTRA_1H'
                        ? 'Intraday Hourly Candles (Multi-Session)'
                        : rrgViewMode === '1M'
                        ? 'Daily Sampling (Past 30D)'
                        : rrgViewMode === '1Q'
                        ? 'Weekly Sampling (Past Quarter)'
                        : 'Monthly Sampling (Past 12M)'}
                    </span>
                    <span className="num text-nv-ink font-semibold">
                      {activeSnapshotDate ? formatSnapshotDateLong(activeSnapshotDate) : '—'}
                      {playbackFrames.length > 0 && (
                        <span className="text-nv-ink-muted font-normal ml-1.5">
                          (Frame {Math.min(frameIndex + 1, playbackFrames.length)} /{' '}
                          {playbackFrames.length})
                        </span>
                      )}
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={Math.max(0, playbackFrames.length - 1)}
                    step={1}
                    value={Math.min(frameIndex, Math.max(0, playbackFrames.length - 1))}
                    onChange={(e) => handleScrubFrame(Number(e.target.value))}
                    disabled={playbackFrames.length < 2}
                    aria-label="RRG Snapshot Timeline Scrubber"
                    className="w-full h-1.5 accent-[var(--nv-accent)] cursor-pointer"
                  />
                  {playbackFrames.length > 0 && (
                    <div className="flex items-center justify-between text-[11px] font-mono text-nv-ink-subtle">
                      <span>{formatSnapshotDateTick(playbackFrames[0].date, rrgViewMode)}</span>
                      {midFrameDate && (
                        <span>{formatSnapshotDateTick(midFrameDate, rrgViewMode)}</span>
                      )}
                      <span>
                        {formatSnapshotDateTick(
                          playbackFrames[playbackFrames.length - 1].date,
                          rrgViewMode
                        )}
                      </span>
                    </div>
                  )}
                </div>

                {/* Playback Speed Selector */}
                <div className="inline-flex items-center gap-0.5 bg-nv-canvas p-0.5 rounded-md border border-nv-border text-[11px] font-mono">
                  {PLAYBACK_SPEEDS.map((spd) => (
                    <button
                      key={spd}
                      type="button"
                      onClick={() => setPlaybackSpeed(spd)}
                      className={`px-2 py-1 rounded transition-colors cursor-pointer ${
                        playbackSpeed === spd
                          ? 'bg-nv-surface-2 text-nv-accent font-semibold border border-nv-border-strong'
                          : 'text-nv-ink-muted hover:text-nv-ink'
                      }`}
                    >
                      {spd}x
                    </button>
                  ))}
                </div>

                {/* Refresh Intraday Bars or Capture Daily Snapshot */}
                {isIntradayPlayback && (
                  <button
                    type="button"
                    onClick={() => void handleSelectViewMode(rrgViewMode, true)}
                    disabled={loadingTimeframe === rrgViewMode}
                    title="Fetch latest intraday NSE candles"
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md bg-nv-canvas border border-nv-border hover:border-nv-border-strong text-[11px] font-mono text-nv-ink-2 hover:text-nv-ink transition-colors cursor-pointer disabled:opacity-50"
                  >
                    <RefreshCw
                      className={`w-3 h-3 text-nv-positive ${
                        loadingTimeframe === rrgViewMode ? 'animate-spin' : ''
                      }`}
                    />
                    <span>Refresh Bars</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => void handleCaptureSnapshotNow()}
                  disabled={capturingSnapshot}
                  title="Capture and persist today's live RRG state"
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md bg-nv-canvas border border-nv-border hover:border-nv-border-strong text-[11px] font-mono text-nv-ink-2 hover:text-nv-ink transition-colors cursor-pointer disabled:opacity-50"
                >
                  {capturingSnapshot ? (
                    <Loader2 className="w-3 h-3 animate-spin" />
                  ) : (
                    <Camera className="w-3 h-3 text-nv-accent" />
                  )}
                  <span>Snapshot</span>
                </button>
              </div>

              {captureNotice && (
                <div className="text-[11px] font-mono text-nv-positive text-right">
                  {captureNotice}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Selected Sector Composite Attribution + Quick Sector Switcher */}
      {selectedSectorBucket && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-3.5">
          {/* Active Sector Rotation Profile & 40/30/30 Pillars */}
          <div className="xl:col-span-7 bg-nv-surface border border-nv-border rounded-lg p-4 space-y-3">
            <div className="flex items-start justify-between gap-2 pb-2.5 border-b border-nv-border">
              <div>
                <div className="flex items-center gap-2 text-[11px] uppercase tracking-wider text-nv-ink-muted">
                  <span>Active Sector Rotation Profile</span>
                  {rrgViewMode !== 'LIVE' && activeFrameObject && (
                    <span className="font-mono text-[11px] text-nv-accent normal-case bg-nv-canvas border border-nv-border px-1.5 py-0.5 rounded">
                      Snapshot: {formatSnapshotDateLong(activeFrameObject.date)}
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-2 mt-1 flex-wrap">
                  <span className="num text-base font-bold text-nv-accent">
                    #{selectedSectorBucket.rank}
                  </span>
                  <h3 className="text-base font-bold text-nv-ink font-display">
                    {selectedSectorBucket.name}
                  </h3>
                  <QuadrantBadge quadrant={selectedSectorBucket.quadrant} />
                  <button
                    type="button"
                    onClick={() => toggleTrackSector(selectedSectorBucket.name)}
                    title={
                      trackedSectorSet.has(selectedSectorBucket.name)
                        ? `Remove ${selectedSectorBucket.name} from isolated RRG tracking`
                        : `Isolate ${selectedSectorBucket.name} on the RRG chart`
                    }
                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[11px] font-mono transition-colors cursor-pointer ${
                      trackedSectorSet.has(selectedSectorBucket.name)
                        ? 'bg-nv-surface-2 border-nv-accent/60 text-nv-accent font-semibold'
                        : 'bg-nv-canvas border-nv-border text-nv-ink-muted hover:text-nv-ink hover:border-nv-border-strong'
                    }`}
                  >
                    <Pin className="w-2.5 h-2.5" />
                    <span>
                      {trackedSectorSet.has(selectedSectorBucket.name) ? 'Tracking' : 'Track on RRG'}
                    </span>
                  </button>
                </div>
                <div className="text-[11px] text-nv-ink-subtle mt-0.5">
                  Macro-Sector: {selectedSectorBucket.parentLabel} · {selectedSectorBucket.stockCount} Constituents
                </div>
              </div>
              <div className="text-right shrink-0">
                <div className="text-[11px] uppercase text-nv-ink-muted">Composite</div>
                <div className="num text-xl font-bold text-nv-ink">
                  {selectedSectorBucket.compositeScore.toFixed(1)}
                </div>
              </div>
            </div>

            {/* 40 / 30 / 30 Composite Formula Attribution */}
            <div className="space-y-2.5">
              <div className="text-[11px] uppercase tracking-wider text-nv-ink-muted">
                Composite Score Pillars (40% RS · 30% Breadth · 30% EPS)
              </div>
              {[
                {
                  label: '40% Relative Strength vs Nifty 500',
                  score: selectedSectorBucket.relativeStrengthScore,
                  sub: `${isIntradayPlayback ? 'Intraday Rel' : '1M Rel'} ${formatSignedPct(
                    selectedSectorBucket.relativeReturn1mPct,
                    1
                  )}`,
                  color: 'bg-nv-positive',
                },
                {
                  label: '30% Technical Breadth (50 / 200 DMA)',
                  score: selectedSectorBucket.breadthScore,
                  sub: `${selectedSectorBucket.breadth50Pct.toFixed(0)}% / ${selectedSectorBucket.breadth200Pct.toFixed(0)}%`,
                  color: 'bg-sky-400',
                },
                {
                  label: '30% Aggregate YoY Earnings Growth',
                  score: selectedSectorBucket.earningsGrowthScore,
                  sub: `Avg EPS ${formatSignedPct(selectedSectorBucket.avgEpsGrowthPct, 1)}`,
                  color: 'bg-nv-accent',
                },
              ].map((pillar) => (
                <div key={pillar.label} className="space-y-1">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="text-nv-ink-2">{pillar.label}</span>
                    <span className="num text-nv-ink font-semibold">
                      {pillar.score.toFixed(1)}{' '}
                      <span className="text-nv-ink-subtle font-normal">({pillar.sub})</span>
                    </span>
                  </div>
                  <div className="h-1.5 bg-nv-surface-2 rounded-full overflow-hidden">
                    <div
                      className={`h-full rounded-full ${pillar.color}`}
                      style={{ width: `${Math.max(5, pillar.score)}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>

            {/* Compact KPI Row */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1">
              <div className="bg-nv-canvas border border-nv-border rounded-md px-2.5 py-2">
                <div className="text-[11px] text-nv-ink-subtle">RS-Ratio</div>
                <div className="num text-xs font-semibold text-nv-ink mt-0.5">
                  {selectedSectorBucket.rsRatio.toFixed(1)}
                </div>
              </div>
              <div className="bg-nv-canvas border border-nv-border rounded-md px-2.5 py-2">
                <div className="text-[11px] text-nv-ink-subtle">RS-Mom</div>
                <div className="num text-xs font-semibold text-nv-ink mt-0.5">
                  {selectedSectorBucket.rsMomentum.toFixed(1)}
                </div>
              </div>
              <div className="bg-nv-canvas border border-nv-border rounded-md px-2.5 py-2">
                <div className="text-[11px] text-nv-ink-subtle">Avg Fwd P/E</div>
                <div className="num text-xs font-semibold text-nv-ink mt-0.5">
                  {selectedSectorBucket.avgPe.toFixed(1)}x
                </div>
              </div>
              <div className="bg-nv-canvas border border-nv-border rounded-md px-2.5 py-2">
                <div className="text-[11px] text-nv-ink-subtle">Top Leader</div>
                <button
                  type="button"
                  onClick={() => onInspectStock(selectedSectorBucket.leaderTicker)}
                  className="num text-xs font-semibold text-nv-accent hover:text-nv-accent mt-0.5 cursor-pointer"
                >
                  {selectedSectorBucket.leaderTicker}
                </button>
              </div>
            </div>
          </div>

          {/* Quick Sector Switcher & Multi-Track Pins */}
          <div className="xl:col-span-5 bg-nv-surface border border-nv-border rounded-lg p-4 flex flex-col">
            <div className="flex items-center justify-between gap-2 mb-2">
              <div className="text-[11px] uppercase tracking-wider text-nv-ink-subtle">
                Jump to Sector Bubble ({displayedBuckets.length})
              </div>
              <div className="flex items-center gap-2 text-[11px] font-mono text-nv-ink-subtle">
                {trackedSectors.length > 0 ? (
                  <>
                    <span className="text-nv-accent font-semibold">
                      {trackedSectors.length} tracked
                    </span>
                    <button
                      type="button"
                      onClick={clearTrackedSectors}
                      className="text-nv-ink-muted hover:text-nv-ink underline underline-offset-2 cursor-pointer"
                    >
                      Show All
                    </button>
                  </>
                ) : (
                  <span>Pin to track · Score</span>
                )}
              </div>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-2 gap-1.5 max-h-[245px] overflow-y-auto pr-0.5">
              {displayedBuckets.map((sec) => {
                const active = sec.name === selectedSectorName;
                const isTracked = trackedSectorSet.has(sec.name);
                return (
                  <div
                    key={sec.id}
                    className={`rounded border transition-colors flex items-center justify-between gap-1 ${
                      isTracked
                        ? 'bg-nv-surface-2 border-nv-accent/70 text-nv-ink'
                        : active
                        ? 'bg-nv-surface-2 text-nv-ink border-nv-border-strong'
                        : 'bg-nv-canvas text-nv-ink-muted border-nv-border hover:text-nv-ink'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => handleSelectSectorBubble(sec.name)}
                      className="flex-1 min-w-0 px-2 py-1.5 text-[11px] font-medium flex items-center justify-between gap-1.5 cursor-pointer text-left"
                    >
                      <span className="flex items-center gap-1.5 min-w-0">
                        <span
                          className="w-1.5 h-1.5 rounded-full shrink-0"
                          style={{ backgroundColor: QUADRANT_HEX[sec.quadrant] }}
                        />
                        <span className="truncate">{sec.name}</span>
                      </span>
                      <span className="num text-[11px] font-semibold text-nv-accent shrink-0">
                        {Math.round(sec.compositeScore)}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        toggleTrackSector(sec.name);
                      }}
                      aria-label={isTracked ? `Untrack ${sec.name}` : `Track ${sec.name} on RRG`}
                      title={isTracked ? `Untrack ${sec.name}` : `Isolate / track ${sec.name} on RRG`}
                      className={`pr-2 pl-1 py-1.5 transition-colors cursor-pointer shrink-0 ${
                        isTracked
                          ? 'text-nv-accent'
                          : 'text-nv-ink-subtle hover:text-nv-ink'
                      }`}
                    >
                      <Pin className="w-3 h-3" />
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Shared Full-Hierarchy VGM Weighting, Caution Advisory & Granular Factor Filters */}
      <VgmWeightFilterPanel
        state={activeVgmState}
        onChange={handleVgmStateChange}
        scopeLabel="Sectors · Groups · Industries · Stocks"
        matchSummary={`${tierMatchCounts.sector.matched}/${tierMatchCounts.sector.total} Sectors · ${tierMatchCounts.industry.matched}/${tierMatchCounts.industry.total} Groups · ${tierMatchCounts.basicIndustry.matched}/${tierMatchCounts.basicIndustry.total} Industries · ${tierMatchCounts.stock.matched}/${tierMatchCounts.stock.total} Stocks`}
        defaultFiltersOpen={true}
      />

      {/* Mode Switch: Nested Screener.in Classification Tree vs Flat Ranked Leaderboard */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div
          className="inline-flex items-center gap-1 bg-nv-surface p-1 rounded-md border border-nv-border"
          role="tablist"
          aria-label="Classification View Mode"
        >
          <button
            type="button"
            role="tab"
            aria-selected={hierarchyViewMode === 'tree'}
            onClick={() => setHierarchyViewMode('tree')}
            className={`px-3 py-1.5 text-[11px] font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
              hierarchyViewMode === 'tree'
                ? 'bg-nv-surface-2 text-nv-accent border border-nv-border-strong'
                : 'text-nv-ink-muted hover:text-nv-ink'
            }`}
          >
            Screener.in Tree (Sector › Group › Industry › Stocks)
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={hierarchyViewMode === 'flat'}
            onClick={() => setHierarchyViewMode('flat')}
            className={`px-3 py-1.5 text-[11px] font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
              hierarchyViewMode === 'flat'
                ? 'bg-nv-surface-2 text-nv-accent border border-nv-border-strong'
                : 'text-nv-ink-muted hover:text-nv-ink'
            }`}
          >
            Ranked Leaderboard by Tier
          </button>
        </div>
      </div>

      {hierarchyViewMode === 'tree' ? (
        <ScreenerHierarchyExplorer
          stocks={stocks}
          initialSector={selectedSectorName}
          vgmFilterState={activeVgmState}
          onInspectStock={onInspectStock}
          onSelectSector={(sec) => setSelectedSectorName(sec)}
        />
      ) : (
        /* Sortable Full-Hierarchy VGM Leaderboard with Drill-Down Preservation */
        <div className="bg-nv-surface border border-nv-border rounded-lg overflow-hidden">
          <div className="px-4 py-3 border-b border-nv-border flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-1">
              <h2 className="text-sm font-semibold text-nv-ink font-display">
                Full-Hierarchy VGM Leaderboard
              </h2>
              <p className="text-[11px] text-nv-ink-muted">
                Aggregated V, G, M, equal-weighted Composite VGM &amp; live Custom Weighted VGM across Sectors, Groups, Industries &amp; Stocks
              </p>
              {hasDrillScope && (
                <div className="flex flex-wrap items-center gap-1.5 pt-0.5 text-[11px]">
                  <span className="text-nv-ink-subtle">Drill-down scope:</span>
                  <span className="font-mono text-nv-accent font-medium">
                    {[
                      drillScope.macroSector,
                      drillScope.sector,
                      drillScope.group,
                      drillScope.industry,
                    ]
                      .filter(Boolean)
                      .join(' › ')}
                  </span>
                  <button
                    type="button"
                    onClick={() => setDrillScope({})}
                    className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded border border-nv-border bg-nv-canvas text-[11px] text-nv-ink-muted hover:text-nv-ink cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                    <span>Clear Scope</span>
                  </button>
                </div>
              )}
            </div>

            <div
              className="inline-flex flex-wrap items-center gap-1 bg-nv-canvas p-1 rounded-md border border-nv-border"
              role="tablist"
              aria-label="Screener.in Hierarchy Level"
            >
              {HIERARCHY_TABS.map((tab) => {
                const active = activeTier === tab.id;
                const counts = tierMatchCounts[tab.id];
                const countLabel =
                  vgmFiltersActive || hasDrillScope
                    ? `${counts.matched}/${counts.total}`
                    : `${counts.total}`;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => {
                      setActiveTier(tab.id);
                      if (tab.id !== 'stock') {
                        const first = hierarchy[tab.id][0];
                        setExpandedBucketIds(first ? new Set([first.id]) : new Set());
                      } else {
                        setExpandedBucketIds(new Set());
                      }
                    }}
                    className={`px-3 py-1 text-[11px] font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
                      active
                        ? 'bg-nv-surface-2 text-nv-ink border border-nv-border-strong'
                        : 'text-nv-ink-muted hover:text-nv-ink'
                    }`}
                  >
                    {tab.label}{' '}
                    <span className="font-mono tabular-nums text-nv-ink-subtle">
                      ({countLabel})
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {vgmCustomWeightsActive && (() => {
            const nw = normalizeVgmWeights(activeVgmState.weights);
            return (
              <div
                role="status"
                data-testid="hierarchy-custom-vgm-disclaimer"
                className="px-4 py-2 bg-amber-500/10 border-b border-amber-500/35 flex flex-wrap items-center justify-between gap-2 text-[11px] text-amber-900 dark:text-amber-200"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <AlertTriangle className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
                  <span>
                    <strong className="font-semibold">Custom VGM Disclaimer:</strong> Wtd VGM reflects custom weights (
                    <span className="font-mono tabular-nums">
                      {Math.round(nw.value)}% V / {Math.round(nw.growth)}% G / {Math.round(nw.momentum)}% M
                    </span>
                    ) and deviates from the uniform 33.3% default (<span className="font-mono">Comp VGM</span>) used across Desk Briefing and the Nifty 500 universe.
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    handleVgmStateChange({
                      ...activeVgmState,
                      weights: { ...DEFAULT_VGM_WEIGHTS },
                    })
                  }
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-amber-600/50 dark:border-amber-400/50 bg-nv-surface text-[11px] font-medium text-amber-900 dark:text-amber-200 hover:bg-nv-surface-2 cursor-pointer whitespace-nowrap shrink-0"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>Reset to Uniform 33.3%</span>
                </button>
              </div>
            );
          })()}

          <div className="overflow-x-auto">
            {activeTier === 'stock' ? (
              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr className="bg-nv-chrome border-b border-nv-border text-[11px] uppercase tracking-wider text-nv-ink-muted">
                    <th className="text-left font-medium px-3.5 py-2.5 w-14">Rank</th>
                    <th className="text-left font-medium px-2.5 py-2.5">Stock</th>
                    <th className="text-left font-medium px-2.5 py-2.5">Sector › Group › Industry</th>
                    <th className="text-right font-medium px-2 py-2.5">
                      <button
                        type="button"
                        onClick={() => toggleSort('vScore')}
                        className="cursor-pointer hover:text-nv-ink whitespace-nowrap"
                      >
                        V{renderSortIcon('vScore')}
                      </button>
                    </th>
                    <th className="text-right font-medium px-2 py-2.5">
                      <button
                        type="button"
                        onClick={() => toggleSort('gScore')}
                        className="cursor-pointer hover:text-nv-ink whitespace-nowrap"
                      >
                        G{renderSortIcon('gScore')}
                      </button>
                    </th>
                    <th className="text-right font-medium px-2 py-2.5">
                      <button
                        type="button"
                        onClick={() => toggleSort('mScore')}
                        className="cursor-pointer hover:text-nv-ink whitespace-nowrap"
                      >
                        M{renderSortIcon('mScore')}
                      </button>
                    </th>
                    <th className="text-right font-medium px-2 py-2.5">
                      <button
                        type="button"
                        onClick={() => toggleSort('compositeVgm')}
                        className="cursor-pointer hover:text-nv-ink whitespace-nowrap"
                      >
                        Comp VGM{renderSortIcon('compositeVgm')}
                      </button>
                    </th>
                    <th className="text-right font-medium px-2 py-2.5">
                      <button
                        type="button"
                        onClick={() => toggleSort('weightedVgm')}
                        className={`cursor-pointer hover:text-nv-ink whitespace-nowrap ${
                          vgmCustomWeightsActive ? 'text-nv-accent' : ''
                        }`}
                      >
                        Wtd VGM{renderSortIcon('weightedVgm')}
                      </button>
                    </th>
                    <th className="text-right font-medium px-2 py-2.5">CMP</th>
                    <th className="text-right font-medium px-2 py-2.5">
                      <button
                        type="button"
                        onClick={() => toggleSort('change1mPct')}
                        className="cursor-pointer hover:text-nv-ink whitespace-nowrap"
                      >
                        1M %{renderSortIcon('change1mPct')}
                      </button>
                    </th>
                    <th className="text-right font-medium px-3.5 py-2.5">
                      <button
                        type="button"
                        onClick={() => toggleSort('avgPe')}
                        className="cursor-pointer hover:text-nv-ink whitespace-nowrap"
                      >
                        Fwd P/E{renderSortIcon('avgPe')}
                      </button>
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-nv-border/60">
                  {activeStockRows.length === 0 ? (
                    <tr>
                      <td colSpan={11} className="py-10 text-center text-xs text-nv-ink-muted">
                        No stocks match the active VGM factor filters and drill-down scope.
                      </td>
                    </tr>
                  ) : (
                    activeStockRows.map(({ stock: s, factors, weightedVgm, displayRank }) => {
                      const delta =
                        weightedVgm !== null && factors.compositeVgm !== null
                          ? Math.round((weightedVgm - factors.compositeVgm) * 10) / 10
                          : 0;
                      return (
                        <tr
                          key={s.ticker}
                          onClick={() => onInspectStock(s.ticker)}
                          className="hover:bg-nv-surface-hover/80 transition-colors cursor-pointer"
                        >
                          <td className="px-3.5 py-2.5 font-mono tabular-nums font-bold text-nv-accent">
                            #{displayRank}
                          </td>
                          <td className="px-2.5 py-2.5">
                            <div className="font-mono font-semibold text-nv-ink hover:text-nv-accent">
                              {s.ticker}
                            </div>
                            <div className="text-[11px] text-nv-ink-muted truncate max-w-[180px]">
                              {s.name}
                            </div>
                          </td>
                          <td className="px-2.5 py-2.5 text-[11px] text-nv-ink-muted">
                            {[getDisplaySector(s), getStockGroup(s), getStockIndustry(s)]
                              .filter(Boolean)
                              .join(' › ')}
                          </td>
                          <td
                            className={`font-mono tabular-nums text-right px-2 py-2.5 ${vgmScoreTone(
                              factors.vScore
                            )}`}
                          >
                            {formatVgmCell(factors.vScore)}
                          </td>
                          <td
                            className={`font-mono tabular-nums text-right px-2 py-2.5 ${vgmScoreTone(
                              factors.gScore
                            )}`}
                          >
                            {formatVgmCell(factors.gScore)}
                          </td>
                          <td
                            className={`font-mono tabular-nums text-right px-2 py-2.5 ${vgmScoreTone(
                              factors.mScore
                            )}`}
                          >
                            {formatVgmCell(factors.mScore)}
                          </td>
                          <td className="font-mono tabular-nums text-right px-2 py-2.5 whitespace-nowrap">
                            <span className="inline-flex items-center justify-end gap-1 text-nv-ink-2">
                              <span>{formatVgmCell(factors.compositeVgm)}</span>
                              {factors.vgmGrade && <GradeBadge grade={factors.vgmGrade} />}
                            </span>
                          </td>
                          <td
                            className={`font-mono tabular-nums text-right px-2 py-2.5 font-semibold whitespace-nowrap ${
                              vgmCustomWeightsActive ? 'text-nv-accent' : 'text-nv-ink'
                            }`}
                          >
                            <span>{formatVgmCell(weightedVgm)}</span>
                            {vgmCustomWeightsActive && Math.abs(delta) >= 0.5 && (
                              <span
                                className={`ml-1 text-[11px] font-normal ${
                                  delta > 0 ? 'text-nv-positive' : 'text-nv-negative'
                                }`}
                              >
                                {delta > 0 ? `+${delta.toFixed(0)}` : delta.toFixed(0)}
                              </span>
                            )}
                          </td>
                          <td className="font-mono tabular-nums text-right px-2 py-2.5 font-semibold text-nv-ink whitespace-nowrap">
                            {formatInr(s.cmp)}
                          </td>
                          <td
                            className={`font-mono tabular-nums text-right px-2 py-2.5 font-semibold whitespace-nowrap ${
                              s.change1mPct >= 0 ? 'text-nv-positive' : 'text-nv-negative'
                            }`}
                          >
                            {formatSignedPct(s.change1mPct, 1)}
                          </td>
                          <td className="font-mono tabular-nums text-right px-3.5 py-2.5 text-nv-ink-2 whitespace-nowrap">
                            {s.fwdPe > 0 ? `${s.fwdPe.toFixed(1)}x` : '—'}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            ) : (
              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr className="bg-nv-chrome border-b border-nv-border text-[11px] uppercase tracking-wider text-nv-ink-muted">
                    <th className="text-left font-medium px-3.5 py-2.5 w-16">
                      <button
                        type="button"
                        onClick={() => toggleSort('rank')}
                        className="cursor-pointer hover:text-nv-ink whitespace-nowrap"
                      >
                        Rank{renderSortIcon('rank')}
                      </button>
                    </th>
                    <th className="text-left font-medium px-2.5 py-2.5">Hierarchy Bucket</th>
                    <th className="text-left font-medium px-2 py-2.5">Quadrant</th>
                    <th className="text-right font-medium px-2 py-2.5">
                      <button
                        type="button"
                        onClick={() => toggleSort('vScore')}
                        className="cursor-pointer hover:text-nv-ink whitespace-nowrap"
                      >
                        V{renderSortIcon('vScore')}
                      </button>
                    </th>
                    <th className="text-right font-medium px-2 py-2.5">
                      <button
                        type="button"
                        onClick={() => toggleSort('gScore')}
                        className="cursor-pointer hover:text-nv-ink whitespace-nowrap"
                      >
                        G{renderSortIcon('gScore')}
                      </button>
                    </th>
                    <th className="text-right font-medium px-2 py-2.5">
                      <button
                        type="button"
                        onClick={() => toggleSort('mScore')}
                        className="cursor-pointer hover:text-nv-ink whitespace-nowrap"
                      >
                        M{renderSortIcon('mScore')}
                      </button>
                    </th>
                    <th className="text-right font-medium px-2 py-2.5">
                      <button
                        type="button"
                        onClick={() => toggleSort('compositeVgm')}
                        className="cursor-pointer hover:text-nv-ink whitespace-nowrap"
                      >
                        Comp VGM{renderSortIcon('compositeVgm')}
                      </button>
                    </th>
                    <th className="text-right font-medium px-2 py-2.5">
                      <button
                        type="button"
                        onClick={() => toggleSort('weightedVgm')}
                        className={`cursor-pointer hover:text-nv-ink whitespace-nowrap ${
                          vgmCustomWeightsActive ? 'text-nv-accent' : ''
                        }`}
                      >
                        Wtd VGM{renderSortIcon('weightedVgm')}
                      </button>
                    </th>
                    <th className="text-right font-medium px-2 py-2.5">
                      <button
                        type="button"
                        onClick={() => toggleSort('change1mPct')}
                        className="cursor-pointer hover:text-nv-ink whitespace-nowrap"
                      >
                        1M %{renderSortIcon('change1mPct')}
                      </button>
                    </th>
                    <th className="text-right font-medium px-2 py-2.5">
                      <button
                        type="button"
                        onClick={() => toggleSort('breadthPct')}
                        className="cursor-pointer hover:text-nv-ink whitespace-nowrap"
                      >
                        Breadth{renderSortIcon('breadthPct')}
                      </button>
                    </th>
                    <th className="text-right font-medium px-3.5 py-2.5">
                      <button
                        type="button"
                        onClick={() => toggleSort('compositeScore')}
                        title="RRG Technical Strength Score (40% RS / 30% Breadth / 30% YoY EPS)"
                        className="cursor-pointer hover:text-nv-ink whitespace-nowrap"
                      >
                        RRG Score{renderSortIcon('compositeScore')}
                      </button>
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-nv-border/60">
                  {activeBucketRows.length === 0 ? (
                    <tr>
                      <td colSpan={11} className="py-10 text-center text-xs text-nv-ink-muted">
                        No {HIERARCHY_TABS.find((t) => t.id === activeTier)?.label.toLowerCase()} match
                        the active VGM factor filters. Relax thresholds or clear filters above.
                      </td>
                    </tr>
                  ) : (
                    activeBucketRows.map(({ bucket, weightedVgm, displayRank }) => {
                      const isExpanded = expandedBucketIds.has(bucket.id);
                      const constituents = bucket.constituentTickers
                        .map((t) => stockMap.get(t))
                        .filter((s): s is StockRecord => Boolean(s))
                        .map((s) => {
                          const f = extractStockVgmFactors(s);
                          return {
                            stock: s,
                            factors: f,
                            weighted: computeWeightedVgmScore(f, activeVgmState.weights),
                          };
                        })
                        .sort((a, b) => (b.weighted ?? -1) - (a.weighted ?? -1));

                      const delta =
                        weightedVgm !== null && bucket.vgm.compositeVgm !== null
                          ? Math.round((weightedVgm - bucket.vgm.compositeVgm) * 10) / 10
                          : 0;

                      const drillLabel =
                        bucket.level === 'macroSector'
                          ? 'Sectors →'
                          : bucket.level === 'sector'
                          ? 'Groups →'
                          : bucket.level === 'industry'
                          ? 'Industries →'
                          : 'Stocks →';

                      return (
                        <React.Fragment key={bucket.id}>
                          <tr className="hover:bg-nv-surface-hover/80 transition-colors">
                            <td className="px-3.5 py-2.5">
                              <button
                                type="button"
                                onClick={() => toggleExpandBucket(bucket.id)}
                                aria-expanded={isExpanded}
                                aria-label={`Toggle constituents for ${bucket.name}`}
                                className="inline-flex items-center gap-1.5 font-mono tabular-nums font-bold text-nv-accent cursor-pointer"
                              >
                                {isExpanded ? (
                                  <ChevronDown className="w-3.5 h-3.5 text-nv-ink-muted" />
                                ) : (
                                  <ChevronRight className="w-3.5 h-3.5 text-nv-ink-muted" />
                                )}
                                #{displayRank}
                              </button>
                            </td>
                            <td className="px-2.5 py-2.5">
                              <div className="flex items-start justify-between gap-2">
                                <button
                                  type="button"
                                  onClick={() => {
                                    toggleExpandBucket(bucket.id);
                                    if (activeTier === 'sector') setSelectedSectorName(bucket.name);
                                  }}
                                  className="text-left cursor-pointer group min-w-0"
                                >
                                  <div className="font-semibold text-nv-ink group-hover:text-nv-accent transition-colors">
                                    {bucket.name}{' '}
                                    <span className="font-mono tabular-nums text-[11px] font-normal text-nv-ink-subtle">
                                      ({bucket.stockCount})
                                    </span>
                                  </div>
                                  <div className="text-[11px] text-nv-ink-subtle">
                                    {bucket.parentLabel}
                                  </div>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleDrillDownBucket(bucket)}
                                  title={`Drill down into ${drillLabel.replace(' →', '')} while preserving active VGM weights & filters`}
                                  className="px-1.5 py-0.5 rounded border border-nv-border bg-nv-canvas text-[11px] font-mono text-nv-ink-muted hover:text-nv-accent hover:border-nv-accent/50 transition-colors cursor-pointer shrink-0 whitespace-nowrap"
                                >
                                  {drillLabel}
                                </button>
                              </div>
                            </td>
                            <td className="px-2 py-2.5">
                              <QuadrantBadge quadrant={bucket.quadrant} />
                            </td>
                            <td
                              className={`font-mono tabular-nums text-right px-2 py-2.5 ${vgmScoreTone(
                                bucket.vgm.vScore
                              )}`}
                            >
                              {formatVgmCell(bucket.vgm.vScore)}
                            </td>
                            <td
                              className={`font-mono tabular-nums text-right px-2 py-2.5 ${vgmScoreTone(
                                bucket.vgm.gScore
                              )}`}
                            >
                              {formatVgmCell(bucket.vgm.gScore)}
                            </td>
                            <td
                              className={`font-mono tabular-nums text-right px-2 py-2.5 ${vgmScoreTone(
                                bucket.vgm.mScore
                              )}`}
                            >
                              {formatVgmCell(bucket.vgm.mScore)}
                            </td>
                            <td className="font-mono tabular-nums text-right px-2 py-2.5 whitespace-nowrap">
                              <span className="inline-flex items-center justify-end gap-1 text-nv-ink-2">
                                <span>{formatVgmCell(bucket.vgm.compositeVgm)}</span>
                                {bucket.vgm.vgmGrade && <GradeBadge grade={bucket.vgm.vgmGrade} />}
                              </span>
                            </td>
                            <td
                              className={`font-mono tabular-nums text-right px-2 py-2.5 font-semibold whitespace-nowrap ${
                                vgmCustomWeightsActive ? 'text-nv-accent' : 'text-nv-ink'
                              }`}
                            >
                              <span>{formatVgmCell(weightedVgm)}</span>
                              {vgmCustomWeightsActive && Math.abs(delta) >= 0.5 && (
                                <span
                                  className={`ml-1 text-[11px] font-normal ${
                                    delta > 0 ? 'text-nv-positive' : 'text-nv-negative'
                                  }`}
                                >
                                  {delta > 0 ? `+${delta.toFixed(0)}` : delta.toFixed(0)}
                                </span>
                              )}
                            </td>
                            <td
                              className={`font-mono tabular-nums text-right px-2 py-2.5 font-semibold whitespace-nowrap ${
                                bucket.change1mPct >= 0 ? 'text-nv-positive' : 'text-nv-negative'
                              }`}
                            >
                              {formatSignedPct(bucket.change1mPct, 1)}
                            </td>
                            <td className="font-mono tabular-nums text-right px-2 py-2.5 text-nv-ink-2 whitespace-nowrap">
                              {bucket.breadthPct.toFixed(0)}%
                            </td>
                            <td className="font-mono tabular-nums text-right px-3.5 py-2.5 text-nv-ink-muted whitespace-nowrap">
                              {bucket.compositeScore.toFixed(1)}
                            </td>
                          </tr>

                          {/* Expandable Constituent Stocks Sub-Table */}
                          {isExpanded && (
                            <tr className="bg-nv-canvas">
                              <td colSpan={11} className="px-4 py-2.5 border-t border-nv-border/60">
                                <div className="overflow-x-auto">
                                  <table className="w-full text-xs">
                                    <thead>
                                      <tr className="text-[11px] font-mono uppercase tracking-wider text-nv-ink-subtle border-b border-nv-border/80">
                                        <th className="text-left py-1.5 pr-3 font-medium">
                                          Constituent Stock
                                        </th>
                                        <th className="text-left py-1.5 px-2 font-medium">
                                          Group › Industry
                                        </th>
                                        <th className="text-right py-1.5 px-2 font-medium">V</th>
                                        <th className="text-right py-1.5 px-2 font-medium">G</th>
                                        <th className="text-right py-1.5 px-2 font-medium">M</th>
                                        <th className="text-right py-1.5 px-2 font-medium">
                                          Comp VGM
                                        </th>
                                        <th
                                          className={`text-right py-1.5 px-2 font-medium ${
                                            vgmCustomWeightsActive ? 'text-nv-accent' : ''
                                          }`}
                                        >
                                          Wtd VGM
                                        </th>
                                        <th className="text-right py-1.5 px-2 font-medium">CMP</th>
                                        <th className="text-right py-1.5 px-2 font-medium">1M %</th>
                                        <th className="text-right py-1.5 pl-2 font-medium">
                                          Fwd P/E
                                        </th>
                                      </tr>
                                    </thead>
                                    <tbody className="divide-y divide-nv-border/40">
                                      {constituents.map(({ stock: s, factors, weighted }) => (
                                        <tr key={s.ticker} className="hover:bg-nv-surface">
                                          <td className="py-1.5 pr-3">
                                            <button
                                              type="button"
                                              onClick={() => onInspectStock(s.ticker)}
                                              className="text-left cursor-pointer group"
                                            >
                                              <span className="font-mono font-semibold text-nv-ink group-hover:text-nv-accent">
                                                {s.ticker}
                                              </span>
                                              <span className="ml-2 text-nv-ink-muted">
                                                {s.name}
                                              </span>
                                            </button>
                                          </td>
                                          <td className="py-1.5 px-2 text-nv-ink-muted">
                                            {[getStockGroup(s), getStockIndustry(s)]
                                              .filter(Boolean)
                                              .join(' › ') || '—'}
                                          </td>
                                          <td
                                            className={`font-mono tabular-nums text-right py-1.5 px-2 ${vgmScoreTone(
                                              factors.vScore
                                            )}`}
                                          >
                                            {formatVgmCell(factors.vScore)}
                                          </td>
                                          <td
                                            className={`font-mono tabular-nums text-right py-1.5 px-2 ${vgmScoreTone(
                                              factors.gScore
                                            )}`}
                                          >
                                            {formatVgmCell(factors.gScore)}
                                          </td>
                                          <td
                                            className={`font-mono tabular-nums text-right py-1.5 px-2 ${vgmScoreTone(
                                              factors.mScore
                                            )}`}
                                          >
                                            {formatVgmCell(factors.mScore)}
                                          </td>
                                          <td className="font-mono tabular-nums text-right py-1.5 px-2 whitespace-nowrap">
                                            <span className="inline-flex items-center justify-end gap-1 text-nv-ink-2">
                                              <span>{formatVgmCell(factors.compositeVgm)}</span>
                                              {factors.vgmGrade && (
                                                <GradeBadge grade={factors.vgmGrade} />
                                              )}
                                            </span>
                                          </td>
                                          <td
                                            className={`font-mono tabular-nums text-right py-1.5 px-2 font-semibold ${
                                              vgmCustomWeightsActive
                                                ? 'text-nv-accent'
                                                : 'text-nv-ink'
                                            }`}
                                          >
                                            {formatVgmCell(weighted)}
                                          </td>
                                          <td className="font-mono tabular-nums text-right py-1.5 px-2 text-nv-ink font-semibold">
                                            {formatInr(s.cmp)}
                                          </td>
                                          <td
                                            className={`font-mono tabular-nums text-right py-1.5 px-2 ${
                                              s.change1mPct >= 0
                                                ? 'text-nv-positive'
                                                : 'text-nv-negative'
                                            }`}
                                          >
                                            {formatSignedPct(s.change1mPct, 1)}
                                          </td>
                                          <td className="font-mono tabular-nums text-right py-1.5 pl-2 text-nv-ink-2">
                                            {s.fwdPe > 0 ? `${s.fwdPe.toFixed(1)}x` : '—'}
                                          </td>
                                        </tr>
                                      ))}
                                    </tbody>
                                  </table>
                                </div>
                              </td>
                            </tr>
                          )}
                        </React.Fragment>
                      );
                    })
                  )}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}
        </>
      )}
    </div>
  );
};
