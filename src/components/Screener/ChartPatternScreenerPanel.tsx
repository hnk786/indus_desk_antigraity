import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Calculator,
  CandlestickChart,
  Check,
  Clock,
  Download,
  Eye,
  Filter,
  ListChecks,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  Send,
  Sparkles,
  Star,
  Trash2,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import { isNiftyFnoTicker } from '../../data/nseUniverses';
import type { StockRecord, TechnicalScanRecord } from '../../types/market';
import type {
  StructuralChartPatternSummary,
  StructuralPatternPolarity,
  StructuralPatternStatus,
  StructuralPatternType,
} from '../../utils/chartPatternEngine';
import type { StockStageAnalysis } from '../../utils/stageAnalysisEngine';
import { formatInr, formatSignedPct } from '../../utils/analytics';
import { getDisplaySector } from '../../utils/stockDisplay';
import {
  buildPipelineItemFromPattern,
  formatPatternAgeShort,
  formatPatternDateFull,
  formatPatternDateShort,
  makePipelineKey,
  usePatternPipeline,
  type PatternPipelineItem,
  type PatternPipelineStage,
} from '../../utils/patternPipeline';
import { GradeBadge } from '../ui/Badges';
import type { QuickChartOpenOptions } from '../Modals/QuickChartDrawer';

interface ChartPatternScreenerPanelProps {
  stocks: StockRecord[];
  analyses: Map<string, StockStageAnalysis>;
  watchlistSet?: Set<string>;
  onToggleWatchlist?: (ticker: string) => void;
  onInspectStock: (ticker: string) => void;
  onOpenChart?: (
    ticker: string,
    strategyId?: string,
    options?: { enablePatterns?: boolean; patternId?: string }
  ) => void;
  onQuickChart?: (ticker: string, options?: QuickChartOpenOptions) => void;
  onOpenPositionSizer?: (ticker: string, stopPrice?: number) => void;
  onSendToChartsWatchlist?: (name: string, tickers: string[]) => void;
}

type PatternFilterGroup =
  | 'ALL'
  | 'TRIANGLES'
  | 'BEARISH_REVERSALS'
  | StructuralPatternType;

type FormedWindowFilter = 'ALL' | 'TODAY' | '3D' | '7D' | '14D' | '30D';
type PatternSortBy = 'PRIORITY' | 'NEWEST_FORMED' | 'OLDEST_BASE' | 'CLOSEST_PIVOT' | 'HIGHEST_RR';

const PATTERN_FILTER_GROUPS: Array<{
  groupLabel: string;
  options: Array<{ id: PatternFilterGroup; label: string }>;
}> = [
  {
    groupLabel: 'Bullish Bases & Reversals',
    options: [
      { id: 'VCP', label: 'VCP (Volatility Contraction)' },
      { id: 'CUP_HANDLE', label: 'Cup & Handle' },
      { id: 'ROUNDING_BOTTOM', label: 'Rounding Bottom (Saucer)' },
      { id: 'DOUBLE_BOTTOM', label: 'Double Bottom (W)' },
      { id: 'TRIPLE_BOTTOM', label: 'Triple Bottom' },
      { id: 'INV_HEAD_SHOULDERS', label: 'Inv. Head & Shoulders' },
      { id: 'FLAT_BASE', label: 'Flat Base Box' },
    ],
  },
  {
    groupLabel: 'Triangles, Channels & Flags',
    options: [
      { id: 'TRIANGLES', label: 'All Triangles (Asc / Sym / Desc)' },
      { id: 'ASC_TRIANGLE', label: 'Ascending Triangle' },
      { id: 'SYM_TRIANGLE', label: 'Symmetrical Triangle' },
      { id: 'FALLING_WEDGE', label: 'Falling Wedge (Bullish)' },
      { id: 'BULL_FLAG', label: 'Bull Flag' },
      { id: 'BULL_PENNANT', label: 'Bull Pennant' },
      { id: 'ASC_CHANNEL', label: 'Ascending Channel' },
    ],
  },
  {
    groupLabel: 'Bearish Reversals & Breakdowns',
    options: [
      { id: 'BEARISH_REVERSALS', label: 'All Bearish Setups' },
      { id: 'DOUBLE_TOP', label: 'Double Top (M)' },
      { id: 'TRIPLE_TOP', label: 'Triple Top' },
      { id: 'HEAD_SHOULDERS', label: 'Head & Shoulders' },
      { id: 'DESC_TRIANGLE', label: 'Descending Triangle' },
      { id: 'RISING_WEDGE', label: 'Rising Wedge' },
      { id: 'BEAR_FLAG', label: 'Bear Flag' },
    ],
  },
];

const PIPELINE_STAGE_META: Record<
  PatternPipelineStage,
  { label: string; badgeCls: string }
> = {
  WATCHING: {
    label: 'Watching',
    badgeCls: 'bg-nv-canvas border-nv-border text-nv-ink-muted',
  },
  READY_AT_PIVOT: {
    label: 'Ready at Pivot',
    badgeCls: 'bg-nv-info/15 border-nv-info/40 text-nv-info',
  },
  TRIGGERED: {
    label: 'Triggered',
    badgeCls: 'bg-nv-positive/15 border-nv-positive/40 text-nv-positive',
  },
  ARCHIVED: {
    label: 'Archived',
    badgeCls: 'bg-nv-canvas border-nv-border text-nv-ink-subtle',
  },
};

// Module-level cache so switching Screener tabs preserves scanned patterns instantly
let cachedPatternScanMap: Record<string, TechnicalScanRecord> = {};
let cachedPatternScanAt = 0;

function matchesPatternGroup(
  patternType: StructuralPatternType,
  group: PatternFilterGroup
): boolean {
  if (group === 'ALL') return true;
  if (group === 'TRIANGLES') {
    return (
      patternType === 'ASC_TRIANGLE' ||
      patternType === 'SYM_TRIANGLE' ||
      patternType === 'DESC_TRIANGLE'
    );
  }
  if (group === 'BEARISH_REVERSALS') {
    return (
      patternType === 'DOUBLE_TOP' ||
      patternType === 'TRIPLE_TOP' ||
      patternType === 'HEAD_SHOULDERS' ||
      patternType === 'DESC_TRIANGLE' ||
      patternType === 'RISING_WEDGE' ||
      patternType === 'BEAR_FLAG'
    );
  }
  return patternType === group;
}

function matchesFormedWindow(
  pat: StructuralChartPatternSummary,
  win: FormedWindowFilter
): boolean {
  if (win === 'ALL') return true;
  const days =
    typeof pat.formedDaysAgo === 'number'
      ? pat.formedDaysAgo
      : typeof pat.formedBarsAgo === 'number'
        ? pat.formedBarsAgo
        : null;
  if (days === null) return false;
  if (win === 'TODAY') return days <= 1;
  if (win === '3D') return days <= 3;
  if (win === '7D') return days <= 7;
  if (win === '14D') return days <= 14;
  if (win === '30D') return days <= 30;
  return true;
}

function csvEscape(v: string | number | undefined | null): string {
  const s = String(v ?? '');
  if (/[",\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

interface PatternMatchRow {
  stock: StockRecord;
  tech: TechnicalScanRecord;
  pattern: StructuralChartPatternSummary;
  stage: StockStageAnalysis | undefined;
}

export const ChartPatternScreenerPanel: React.FC<ChartPatternScreenerPanelProps> = ({
  stocks,
  analyses,
  watchlistSet,
  onToggleWatchlist,
  onInspectStock,
  onOpenChart,
  onQuickChart,
  onOpenPositionSizer,
  onSendToChartsWatchlist,
}) => {
  const [scanMap, setScanMap] = useState<Record<string, TechnicalScanRecord>>(
    () => cachedPatternScanMap
  );
  const [isScanning, setIsScanning] = useState(false);
  const [scanProgress, setScanProgress] = useState<{ done: number; total: number }>({
    done: 0,
    total: 0,
  });
  const [scanError, setScanError] = useState<string | null>(null);

  const [panelTab, setPanelTab] = useState<'SCANNER' | 'PIPELINE'>('SCANNER');
  const [query, setQuery] = useState('');
  const [patternGroup, setPatternGroup] = useState<PatternFilterGroup>('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | StructuralPatternStatus>('ALL');
  const [polarityFilter, setPolarityFilter] = useState<'ALL' | StructuralPatternPolarity>('ALL');
  const [formedWindow, setFormedWindow] = useState<FormedWindowFilter>('ALL');
  const [sortBy, setSortBy] = useState<PatternSortBy>('PRIORITY');
  const [minConfidence, setMinConfidence] = useState<number>(0);
  const [sectorFilter, setSectorFilter] = useState<string>('ALL');
  const [stage2Only, setStage2Only] = useState(false);
  const [fnoOnly, setFnoOnly] = useState(false);
  const [pipelineStageFilter, setPipelineStageFilter] = useState<'ALL' | PatternPipelineStage>('ALL');

  const {
    items: pipelineItems,
    addManyItems,
    removeItem,
    toggleItem,
    setItemStage,
    setItemNote,
    clearStageOrAll,
  } = usePatternPipeline();

  const pipelineKeySet = useMemo(
    () => new Set(pipelineItems.map((p) => p.key)),
    [pipelineItems]
  );

  const stockByTicker = useMemo(() => {
    const m = new Map<string, StockRecord>();
    for (const s of stocks) m.set(s.ticker.toUpperCase(), s);
    return m;
  }, [stocks]);

  const runPatternScan = useCallback(
    async (forceRefresh = false) => {
      if (stocks.length === 0 || isScanning) return;
      const tickers = stocks.map((s) => s.ticker.toUpperCase()).slice(0, 510);
      setIsScanning(true);
      setScanError(null);
      setScanProgress({ done: 0, total: tickers.length });

      const merged: Record<string, TechnicalScanRecord> = forceRefresh ? {} : { ...scanMap };
      try {
        const batchSize = 250;
        for (let i = 0; i < tickers.length; i += batchSize) {
          const batch = tickers.slice(i, i + batchSize);
          const resp = await fetch('/api/charts/technical-scan', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ tickers: batch, forceRefresh }),
          });
          if (!resp.ok) {
            const errJson = (await resp.json().catch(() => ({}))) as { error?: string };
            throw new Error(errJson.error || `Pattern scan returned HTTP ${resp.status}`);
          }
          const json = (await resp.json()) as {
            records?: Record<string, TechnicalScanRecord>;
          };
          if (json.records) {
            for (const [k, rec] of Object.entries(json.records)) {
              merged[k.toUpperCase()] = rec;
            }
            cachedPatternScanMap = { ...merged };
            cachedPatternScanAt = Date.now();
            setScanMap({ ...merged });
          }
          setScanProgress({ done: Math.min(i + batch.length, tickers.length), total: tickers.length });
        }
      } catch (err) {
        setScanError(err instanceof Error ? err.message : 'Pattern scan failed.');
      } finally {
        setIsScanning(false);
      }
    },
    [stocks, isScanning, scanMap]
  );

  // Auto-scan once when opening the Chart Patterns tab if cache is empty, stale, or missing formation timestamps
  useEffect(() => {
    if (stocks.length === 0) return;
    const sampleRec = Object.values(cachedPatternScanMap).find(
      (r) => Array.isArray(r.structuralPatterns) && r.structuralPatterns.length > 0
    );
    const hasTiming =
      !sampleRec || typeof sampleRec.structuralPatterns?.[0]?.formedAtTs === 'number';
    const hasFresh =
      hasTiming &&
      Object.keys(cachedPatternScanMap).length >= Math.min(100, stocks.length) &&
      Date.now() - cachedPatternScanAt < 20 * 60 * 1000;
    if (!hasFresh && !isScanning && Object.keys(scanMap).length === 0) {
      void runPatternScan(false);
    }
  }, [stocks.length, isScanning, scanMap, runPatternScan]);

  const sectors = useMemo(() => {
    const s = new Set<string>();
    for (const st of stocks) s.add(getDisplaySector(st));
    return ['ALL', ...Array.from(s).sort((a, b) => a.localeCompare(b))];
  }, [stocks]);

  const allMatches = useMemo<PatternMatchRow[]>(() => {
    const out: PatternMatchRow[] = [];
    for (const stock of stocks) {
      const tech = scanMap[stock.ticker.toUpperCase()];
      const pats = tech?.structuralPatterns;
      if (!tech || !Array.isArray(pats) || pats.length === 0) continue;
      const stage = analyses.get(stock.ticker.toUpperCase());
      for (const pat of pats) {
        out.push({ stock, tech, pattern: pat, stage });
      }
    }
    return out;
  }, [stocks, scanMap, analyses]);

  const filteredRows = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = allMatches.filter((row) => {
      if (q) {
        const hit =
          row.stock.ticker.toLowerCase().includes(q) ||
          row.stock.name.toLowerCase().includes(q) ||
          row.pattern.label.toLowerCase().includes(q);
        if (!hit) return false;
      }
      if (!matchesPatternGroup(row.pattern.patternType, patternGroup)) return false;
      if (statusFilter !== 'ALL' && row.pattern.status !== statusFilter) return false;
      if (polarityFilter !== 'ALL' && row.pattern.polarity !== polarityFilter) return false;
      if (!matchesFormedWindow(row.pattern, formedWindow)) return false;
      if (minConfidence > 0 && row.pattern.confidence < minConfidence) return false;
      if (sectorFilter !== 'ALL' && getDisplaySector(row.stock) !== sectorFilter) return false;
      if (stage2Only && (!row.stage || !row.stage.stage.startsWith('STAGE_2'))) return false;
      if (fnoOnly && !isNiftyFnoTicker(row.stock.ticker)) return false;
      return true;
    });

    const statusScore: Record<StructuralPatternStatus, number> = {
      BREAKOUT: 3,
      NEAR_PIVOT: 2,
      FORMING: 1,
    };

    list.sort((a, b) => {
      if (sortBy === 'NEWEST_FORMED') {
        const ta = a.pattern.formedAtTs ?? 0;
        const tb = b.pattern.formedAtTs ?? 0;
        if (tb !== ta) return tb - ta;
      } else if (sortBy === 'OLDEST_BASE') {
        if (b.pattern.durationBars !== a.pattern.durationBars) {
          return b.pattern.durationBars - a.pattern.durationBars;
        }
      } else if (sortBy === 'CLOSEST_PIVOT') {
        const da = Math.abs(a.pattern.distanceToBreakoutPct);
        const db = Math.abs(b.pattern.distanceToBreakoutPct);
        if (da !== db) return da - db;
      } else if (sortBy === 'HIGHEST_RR') {
        if (b.pattern.rrRatio !== a.pattern.rrRatio) {
          return b.pattern.rrRatio - a.pattern.rrRatio;
        }
      }

      const sDiff = statusScore[b.pattern.status] - statusScore[a.pattern.status];
      if (sDiff !== 0) return sDiff;
      if (b.pattern.confidence !== a.pattern.confidence) {
        return b.pattern.confidence - a.pattern.confidence;
      }
      return b.stock.marketCapCr - a.stock.marketCapCr;
    });
    return list;
  }, [
    allMatches,
    query,
    patternGroup,
    statusFilter,
    polarityFilter,
    formedWindow,
    sortBy,
    minConfidence,
    sectorFilter,
    stage2Only,
    fnoOnly,
  ]);

  const summaryStats = useMemo(() => {
    let breakouts = 0;
    let nearPivot = 0;
    let bullish = 0;
    let bearish = 0;
    let fresh7d = 0;
    const uniqueTickers = new Set<string>();
    for (const r of filteredRows) {
      uniqueTickers.add(r.stock.ticker);
      if (r.pattern.status === 'BREAKOUT') breakouts += 1;
      if (r.pattern.status === 'NEAR_PIVOT') nearPivot += 1;
      if (r.pattern.polarity === 'BULLISH') bullish += 1;
      if (r.pattern.polarity === 'BEARISH') bearish += 1;
      if (typeof r.pattern.formedDaysAgo === 'number' && r.pattern.formedDaysAgo <= 7) {
        fresh7d += 1;
      }
    }
    return {
      totalPatterns: filteredRows.length,
      uniqueStocks: uniqueTickers.size,
      breakouts,
      nearPivot,
      bullish,
      bearish,
      fresh7d,
    };
  }, [filteredRows]);

  const pipelineStageCounts = useMemo(() => {
    const counts: Record<PatternPipelineStage, number> = {
      WATCHING: 0,
      READY_AT_PIVOT: 0,
      TRIGGERED: 0,
      ARCHIVED: 0,
    };
    for (const item of pipelineItems) {
      counts[item.pipelineStage] = (counts[item.pipelineStage] ?? 0) + 1;
    }
    return counts;
  }, [pipelineItems]);

  const visiblePipelineItems = useMemo(() => {
    const filtered =
      pipelineStageFilter === 'ALL'
        ? pipelineItems
        : pipelineItems.filter((i) => i.pipelineStage === pipelineStageFilter);
    const stageOrder: Record<PatternPipelineStage, number> = {
      READY_AT_PIVOT: 4,
      TRIGGERED: 3,
      WATCHING: 2,
      ARCHIVED: 1,
    };
    return [...filtered].sort((a, b) => {
      const sd = stageOrder[b.pipelineStage] - stageOrder[a.pipelineStage];
      if (sd !== 0) return sd;
      return (b.formedAtTs ?? 0) - (a.formedAtTs ?? 0);
    });
  }, [pipelineItems, pipelineStageFilter]);

  const handleQueueTopFiltered = () => {
    const batch = filteredRows.slice(0, 15).map((r) =>
      buildPipelineItemFromPattern({
        ticker: r.stock.ticker,
        cmp: r.stock.cmp,
        pattern: r.pattern,
      })
    );
    addManyItems(batch);
    setPanelTab('PIPELINE');
  };

  const handleExportPipelineCsv = () => {
    if (visiblePipelineItems.length === 0) return;
    const headers = [
      'Ticker',
      'Pattern',
      'Pipeline Stage',
      'Detected Status',
      'Formed Date',
      'Started Date',
      'Age',
      'Base Bars',
      'Confidence %',
      'Live CMP',
      'Pivot',
      'Target',
      'Stop Loss',
      'R:R',
      'Note',
    ];
    const lines = [headers.join(',')];
    for (const item of visiblePipelineItems) {
      const liveCmp = stockByTicker.get(item.ticker)?.cmp ?? item.addedCmp;
      lines.push(
        [
          csvEscape(item.ticker),
          csvEscape(item.patternLabel),
          csvEscape(PIPELINE_STAGE_META[item.pipelineStage].label),
          csvEscape(item.detectedStatus),
          csvEscape(formatPatternDateFull(item.formedAtTs)),
          csvEscape(formatPatternDateFull(item.startedAtTs)),
          csvEscape(formatPatternAgeShort(item.formedDaysAgo, item.formedBarsAgo)),
          csvEscape(item.durationBars),
          csvEscape(item.confidence),
          csvEscape(liveCmp),
          csvEscape(item.breakoutPrice),
          csvEscape(item.targetPrice),
          csvEscape(item.stopLoss),
          csvEscape(item.rrRatio),
          csvEscape(item.note),
        ].join(',')
      );
    }
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `indus-pattern-pipeline-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const scannedCount = Object.keys(scanMap).length;

  return (
    <div className="space-y-2.5" data-testid="chart-pattern-screener-panel">
      {/* Header & Scan Controls */}
      <div className="bg-nv-surface border border-nv-border rounded-lg p-3 flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2 flex-wrap">
            <Sparkles className="w-4 h-4 text-nv-accent" />
            <h2 className="text-sm font-bold text-nv-ink">
              Structural Chart Pattern Screener
            </h2>
            <span className="px-2 py-0.5 rounded bg-nv-canvas border border-nv-border text-[11px] font-mono text-nv-ink-muted">
              {scannedCount}/{stocks.length} Scanned
            </span>

            {/* Scanner / Setup Pipeline Switcher */}
            <div className="inline-flex items-center gap-1 bg-nv-canvas border border-nv-border rounded-md p-0.5 ml-1">
              <button
                type="button"
                onClick={() => setPanelTab('SCANNER')}
                data-testid="pattern-tab-scanner"
                className={`px-2.5 py-0.5 rounded text-[11px] font-semibold cursor-pointer transition-colors ${
                  panelTab === 'SCANNER'
                    ? 'bg-nv-primary text-nv-on-primary'
                    : 'text-nv-ink-muted hover:text-nv-ink'
                }`}
              >
                Scanner Matches ({filteredRows.length})
              </button>
              <button
                type="button"
                onClick={() => setPanelTab('PIPELINE')}
                data-testid="pattern-tab-pipeline"
                className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded text-[11px] font-semibold cursor-pointer transition-colors ${
                  panelTab === 'PIPELINE'
                    ? 'bg-nv-primary text-nv-on-primary'
                    : 'text-nv-ink-muted hover:text-nv-ink'
                }`}
              >
                <ListChecks className="w-3 h-3" />
                <span>Setup Pipeline ({pipelineItems.length})</span>
              </button>
            </div>
          </div>
          <p className="text-[11.5px] text-nv-ink-muted">
            Detects 19 structural patterns—VCP, Cup &amp; Handle, Rounding Bottom, Double/Triple Bottom &amp; Top, Triangles, Falling/Rising Wedges, Bull/Bear Flags, Bull Pennant, Asc. Channel, H&amp;S, and Flat Base—with formation dates &amp; staged pipeline workflow.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {panelTab === 'SCANNER' && filteredRows.length > 0 && (
            <button
              type="button"
              onClick={handleQueueTopFiltered}
              data-testid="pattern-queue-top-btn"
              className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-md bg-nv-accent/15 hover:bg-nv-accent/25 border border-nv-accent/40 text-xs font-semibold text-nv-accent cursor-pointer"
              title="Add top 15 filtered setups into your Setup Pipeline"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Queue Top 15 to Pipeline</span>
            </button>
          )}

          {onSendToChartsWatchlist &&
            ((panelTab === 'SCANNER' && filteredRows.length > 0) ||
              (panelTab === 'PIPELINE' && visiblePipelineItems.length > 0)) && (
              <button
                type="button"
                onClick={() => {
                  const unique =
                    panelTab === 'PIPELINE'
                      ? Array.from(new Set(visiblePipelineItems.map((i) => i.ticker)))
                      : Array.from(new Set(filteredRows.map((r) => r.stock.ticker)));
                  const listName =
                    panelTab === 'PIPELINE'
                      ? 'Pattern Pipeline'
                      : `Pattern Scan (${patternGroup})`;
                  onSendToChartsWatchlist(listName, unique.slice(0, 60));
                }}
                className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-md bg-nv-canvas hover:bg-nv-surface-hover border border-nv-border text-xs font-medium text-nv-ink-2 hover:text-nv-ink cursor-pointer"
              >
                <Send className="w-3.5 h-3.5 text-nv-info" />
                <span>Send to Charts Watchlist</span>
              </button>
            )}

          <button
            type="button"
            disabled={isScanning}
            onClick={() => void runPatternScan(true)}
            data-testid="pattern-rescan-btn"
            className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md bg-nv-primary text-nv-on-primary text-xs font-semibold hover:opacity-90 disabled:opacity-50 cursor-pointer"
          >
            {isScanning ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                <span>
                  Scanning {scanProgress.done}/{scanProgress.total}...
                </span>
              </>
            ) : (
              <>
                <RefreshCw className="w-3.5 h-3.5" />
                <span>{scannedCount > 0 ? 'Rescan Patterns' : 'Scan Nifty 500 Patterns'}</span>
              </>
            )}
          </button>
        </div>
      </div>

      {scanError && (
        <div className="bg-nv-negative/10 border border-nv-negative/30 rounded-lg px-3 py-2 text-xs text-nv-negative">
          {scanError}
        </div>
      )}

      {panelTab === 'PIPELINE' ? (
        <div className="space-y-2.5" data-testid="pattern-pipeline-panel">
          {/* Pipeline Stage Filter Strip & Bulk Export */}
          <div className="bg-nv-surface border border-nv-border rounded-lg p-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: 'ALL', label: `All (${pipelineItems.length})` },
                  { id: 'READY_AT_PIVOT', label: `Ready at Pivot (${pipelineStageCounts.READY_AT_PIVOT})` },
                  { id: 'TRIGGERED', label: `Triggered (${pipelineStageCounts.TRIGGERED})` },
                  { id: 'WATCHING', label: `Watching (${pipelineStageCounts.WATCHING})` },
                  { id: 'ARCHIVED', label: `Archived (${pipelineStageCounts.ARCHIVED})` },
                ] as Array<{ id: 'ALL' | PatternPipelineStage; label: string }>
              ).map((st) => (
                <button
                  key={st.id}
                  type="button"
                  onClick={() => setPipelineStageFilter(st.id)}
                  className={`px-2.5 py-1 rounded-md text-[11.5px] font-medium border cursor-pointer transition-colors ${
                    pipelineStageFilter === st.id
                      ? 'bg-nv-accent/15 border-nv-accent/45 text-nv-accent font-semibold'
                      : 'bg-nv-canvas border-nv-border text-nv-ink-muted hover:text-nv-ink'
                  }`}
                >
                  {st.label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-2">
              {visiblePipelineItems.length > 0 && (
                <button
                  type="button"
                  onClick={handleExportPipelineCsv}
                  className="inline-flex items-center gap-1 h-7 px-2.5 rounded bg-nv-canvas hover:bg-nv-surface-hover border border-nv-border text-[11px] font-medium text-nv-ink-2 cursor-pointer"
                >
                  <Download className="w-3 h-3" />
                  <span>Export CSV</span>
                </button>
              )}
              {pipelineItems.length > 0 && (
                <button
                  type="button"
                  onClick={() =>
                    clearStageOrAll(
                      pipelineStageFilter === 'ALL' ? undefined : pipelineStageFilter
                    )
                  }
                  className="inline-flex items-center gap-1 h-7 px-2.5 rounded bg-nv-canvas hover:bg-nv-negative/10 border border-nv-border hover:border-nv-negative/35 text-[11px] font-medium text-nv-ink-muted hover:text-nv-negative cursor-pointer"
                >
                  <Trash2 className="w-3 h-3" />
                  <span>
                    {pipelineStageFilter === 'ALL' ? 'Clear All' : 'Clear Stage'}
                  </span>
                </button>
              )}
            </div>
          </div>

          {/* Pipeline Table */}
          <div className="bg-nv-surface border border-nv-border rounded-lg overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="bg-nv-chrome border-b border-nv-border text-[11px] text-nv-ink-subtle uppercase tracking-wider">
                    <th className="text-left px-3 py-2 font-semibold">Ticker</th>
                    <th className="text-left px-2.5 py-2 font-semibold">Pattern</th>
                    <th className="text-left px-2 py-2 font-semibold">Formed</th>
                    <th className="text-left px-2 py-2 font-semibold">Pipeline Stage</th>
                    <th className="text-right px-2 py-2 font-semibold">CMP</th>
                    <th className="text-right px-2 py-2 font-semibold">Pivot ₹</th>
                    <th className="text-right px-2 py-2 font-semibold">Target ₹</th>
                    <th className="text-right px-2 py-2 font-semibold">Stop ₹</th>
                    <th className="text-right px-2 py-2 font-semibold">R:R</th>
                    <th className="text-left px-2 py-2 font-semibold min-w-[180px]">Setup Note</th>
                    <th className="text-right px-3 py-2 font-semibold">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-nv-border">
                  {visiblePipelineItems.length === 0 ? (
                    <tr>
                      <td colSpan={11} className="px-4 py-10 text-center text-nv-ink-muted">
                        No setups staged in this pipeline view yet. Click{' '}
                        <strong className="text-nv-ink">+ Pipe</strong> on any Scanner row or{' '}
                        <strong className="text-nv-ink">+ Pipeline</strong> inside Quick Chart Preview to queue setups.
                      </td>
                    </tr>
                  ) : (
                    visiblePipelineItems.map((item: PatternPipelineItem) => {
                      const liveStock = stockByTicker.get(item.ticker);
                      const liveCmp = liveStock?.cmp ?? item.addedCmp;
                      const isWatch = watchlistSet?.has(item.ticker);
                      const isBull = item.polarity === 'BULLISH';
                      const isBear = item.polarity === 'BEARISH';

                      return (
                        <tr
                          key={item.key}
                          onClick={() =>
                            onQuickChart
                              ? onQuickChart(item.ticker, {
                                  patternId: item.patternId,
                                  patternType: item.patternType,
                                  patternLabel: item.patternLabel,
                                })
                              : onInspectStock(item.ticker)
                          }
                          className="hover:bg-nv-surface-hover transition-colors cursor-pointer"
                        >
                          <td className="px-3 py-2 whitespace-nowrap">
                            <div className="flex items-center gap-1.5">
                              {onToggleWatchlist && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    onToggleWatchlist(item.ticker);
                                  }}
                                  aria-label={`Toggle ${item.ticker} watchlist`}
                                  className="text-nv-ink-subtle hover:text-nv-warn cursor-pointer"
                                >
                                  <Star
                                    className={`w-3.5 h-3.5 ${
                                      isWatch ? 'fill-nv-warn text-nv-warn' : ''
                                    }`}
                                  />
                                </button>
                              )}
                              <div>
                                <div className="font-semibold text-nv-ink">{item.ticker}</div>
                                <div className="text-[10.5px] text-nv-ink-subtle truncate max-w-[120px]">
                                  {liveStock ? getDisplaySector(liveStock) : 'NSE Equity'}
                                </div>
                              </div>
                            </div>
                          </td>

                          <td className="px-2.5 py-2 whitespace-nowrap">
                            <span
                              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-semibold border ${
                                isBull
                                  ? 'bg-nv-positive/10 border-nv-positive/30 text-nv-positive'
                                  : isBear
                                    ? 'bg-nv-negative/10 border-nv-negative/30 text-nv-negative'
                                    : 'bg-nv-info/10 border-nv-info/30 text-nv-info'
                              }`}
                            >
                              {isBull ? (
                                <TrendingUp className="w-3 h-3" />
                              ) : isBear ? (
                                <TrendingDown className="w-3 h-3" />
                              ) : null}
                              <span>{item.patternLabel}</span>
                              <span className="font-mono opacity-80">{item.confidence}%</span>
                            </span>
                          </td>

                          <td
                            className="px-2 py-2 whitespace-nowrap"
                            title={`Base started: ${formatPatternDateFull(item.startedAtTs)} · Formed/Triggered: ${formatPatternDateFull(item.formedAtTs)}`}
                          >
                            <div className="font-mono font-medium text-nv-ink">
                              {formatPatternDateShort(item.formedAtTs)}
                            </div>
                            <div className="text-[10px] font-mono text-nv-ink-subtle">
                              {formatPatternAgeShort(item.formedDaysAgo, item.formedBarsAgo)} · {item.durationBars}b
                            </div>
                          </td>

                          <td
                            className="px-2 py-2 whitespace-nowrap"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <select
                              value={item.pipelineStage}
                              onChange={(e) =>
                                setItemStage(
                                  item.key,
                                  e.target.value as PatternPipelineStage
                                )
                              }
                              aria-label={`Pipeline stage for ${item.ticker}`}
                              className={`h-7 px-2 rounded border text-[11px] font-semibold cursor-pointer ${
                                PIPELINE_STAGE_META[item.pipelineStage].badgeCls
                              }`}
                            >
                              <option value="WATCHING">Watching</option>
                              <option value="READY_AT_PIVOT">Ready at Pivot</option>
                              <option value="TRIGGERED">Triggered</option>
                              <option value="ARCHIVED">Archived</option>
                            </select>
                          </td>

                          <td className="num text-right px-2 py-2 whitespace-nowrap">
                            <div className="font-medium text-nv-ink">{formatInr(liveCmp, 1)}</div>
                            {liveStock && (
                              <div
                                className={`text-[10.5px] ${
                                  liveStock.change1dPct >= 0
                                    ? 'text-nv-positive'
                                    : 'text-nv-negative'
                                }`}
                              >
                                {formatSignedPct(liveStock.change1dPct)}
                              </div>
                            )}
                          </td>

                          <td className="num text-right px-2 py-2 font-mono text-nv-ink-2 whitespace-nowrap">
                            {formatInr(item.breakoutPrice, 1)}
                          </td>
                          <td className="num text-right px-2 py-2 font-mono text-nv-positive whitespace-nowrap">
                            {formatInr(item.targetPrice, 1)}
                          </td>
                          <td className="num text-right px-2 py-2 font-mono text-nv-negative whitespace-nowrap">
                            {formatInr(item.stopLoss, 1)}
                          </td>
                          <td className="num text-right px-2 py-2 font-mono font-semibold text-nv-ink whitespace-nowrap">
                            {item.rrRatio.toFixed(1)}x
                          </td>

                          <td
                            className="px-2 py-2"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <input
                              type="text"
                              value={item.note}
                              onChange={(e) => setItemNote(item.key, e.target.value)}
                              placeholder="Entry trigger / note..."
                              className="w-full h-7 px-2 rounded bg-nv-canvas border border-nv-border text-[11px] text-nv-ink placeholder:text-nv-ink-subtle focus:outline-none focus:border-nv-accent"
                            />
                          </td>

                          <td className="px-3 py-2 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1">
                              {onQuickChart && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    onQuickChart(item.ticker, {
                                      patternId: item.patternId,
                                      patternType: item.patternType,
                                      patternLabel: item.patternLabel,
                                    });
                                  }}
                                  title={`Quick Chart Preview (${item.patternLabel})`}
                                  className="px-1.5 py-1 rounded bg-nv-canvas hover:bg-nv-surface-hover border border-nv-border text-[10.5px] font-medium text-nv-ink-2 cursor-pointer"
                                >
                                  Quick
                                </button>
                              )}
                              {onOpenPositionSizer && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    onOpenPositionSizer(item.ticker, item.stopLoss);
                                  }}
                                  title={`Position Size ${item.ticker} (Stop ₹${item.stopLoss})`}
                                  className="p-1 rounded bg-nv-canvas hover:bg-nv-surface-hover border border-nv-border text-nv-accent cursor-pointer"
                                >
                                  <Calculator className="w-3.5 h-3.5" />
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onInspectStock(item.ticker);
                                }}
                                title={`Inspect ${item.ticker}`}
                                className="p-1 rounded bg-nv-canvas hover:bg-nv-surface-hover border border-nv-border text-nv-ink-2 cursor-pointer"
                              >
                                <Eye className="w-3.5 h-3.5" />
                              </button>
                              {onOpenChart && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    onOpenChart(item.ticker, undefined, {
                                      enablePatterns: true,
                                      patternId: item.patternId,
                                    });
                                  }}
                                  title={`Open ${item.ticker} with Pattern Overlay`}
                                  className="p-1 rounded bg-nv-accent/15 hover:bg-nv-accent/25 border border-nv-accent/35 text-nv-accent cursor-pointer"
                                >
                                  <CandlestickChart className="w-3.5 h-3.5" />
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  removeItem(item.key);
                                }}
                                title="Remove from pipeline"
                                className="p-1 rounded bg-nv-canvas hover:bg-nv-negative/15 border border-nv-border text-nv-ink-muted hover:text-nv-negative cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      ) : (
        <>
          {/* Compact Filter Bar */}
          <div className="bg-nv-surface border border-nv-border rounded-lg p-2.5 space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative flex-1 min-w-[165px] max-w-[220px]">
                <Search className="w-3.5 h-3.5 text-nv-ink-subtle absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Filter ticker or pattern..."
                  className="w-full h-8 pl-8 pr-2.5 rounded-md bg-nv-canvas border border-nv-border text-xs text-nv-ink placeholder:text-nv-ink-subtle focus:outline-none focus:border-nv-accent"
                />
              </div>

              <select
                value={patternGroup}
                onChange={(e) => setPatternGroup(e.target.value as PatternFilterGroup)}
                aria-label="Filter by chart pattern"
                data-testid="pattern-type-select"
                className="h-8 px-2 rounded-md bg-nv-canvas border border-nv-border text-xs font-medium text-nv-ink max-w-[220px]"
              >
                <option value="ALL">Pattern: All Patterns (19)</option>
                {PATTERN_FILTER_GROUPS.map((grp) => (
                  <optgroup key={grp.groupLabel} label={grp.groupLabel}>
                    {grp.options.map((opt) => (
                      <option key={opt.id} value={opt.id}>
                        {opt.label}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>

              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as typeof statusFilter)}
                aria-label="Filter by pattern status"
                className="h-8 px-2 rounded-md bg-nv-canvas border border-nv-border text-xs text-nv-ink"
              >
                <option value="ALL">All Statuses</option>
                <option value="BREAKOUT">Breakout Confirmed</option>
                <option value="NEAR_PIVOT">Near Pivot (≤3.5%)</option>
                <option value="FORMING">Forming Setup</option>
              </select>

              <select
                value={formedWindow}
                onChange={(e) => setFormedWindow(e.target.value as FormedWindowFilter)}
                aria-label="Filter by when pattern formed"
                data-testid="pattern-formed-window-select"
                className="h-8 px-2 rounded-md bg-nv-canvas border border-nv-border text-xs text-nv-ink"
              >
                <option value="ALL">Formed: Any Date</option>
                <option value="TODAY">Formed Today (≤1D)</option>
                <option value="3D">Formed ≤ 3 Days</option>
                <option value="7D">Formed ≤ 7 Days</option>
                <option value="14D">Formed ≤ 14 Days</option>
                <option value="30D">Formed ≤ 30 Days</option>
              </select>

              <select
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as PatternSortBy)}
                aria-label="Sort pattern setups"
                data-testid="pattern-sort-select"
                className="h-8 px-2 rounded-md bg-nv-canvas border border-nv-border text-xs text-nv-ink"
              >
                <option value="PRIORITY">Sort: Priority &amp; Conf</option>
                <option value="NEWEST_FORMED">Sort: Newest Formed</option>
                <option value="OLDEST_BASE">Sort: Longest Base</option>
                <option value="CLOSEST_PIVOT">Sort: Closest to Pivot</option>
                <option value="HIGHEST_RR">Sort: Highest R:R</option>
              </select>

              <select
                value={polarityFilter}
                onChange={(e) => setPolarityFilter(e.target.value as typeof polarityFilter)}
                aria-label="Filter by pattern polarity"
                className="h-8 px-2 rounded-md bg-nv-canvas border border-nv-border text-xs text-nv-ink"
              >
                <option value="ALL">All Polarity</option>
                <option value="BULLISH">Bullish Setups</option>
                <option value="BEARISH">Bearish Setups</option>
              </select>

              <select
                value={minConfidence}
                onChange={(e) => setMinConfidence(Number(e.target.value))}
                aria-label="Filter by minimum confidence"
                className="h-8 px-2 rounded-md bg-nv-canvas border border-nv-border text-xs text-nv-ink"
              >
                <option value={0}>Any Confidence</option>
                <option value={65}>Confidence ≥ 65%</option>
                <option value={75}>Confidence ≥ 75%</option>
                <option value={85}>Confidence ≥ 85%</option>
              </select>

              <select
                value={sectorFilter}
                onChange={(e) => setSectorFilter(e.target.value)}
                aria-label="Filter by sector"
                className="h-8 px-2 rounded-md bg-nv-canvas border border-nv-border text-xs text-nv-ink max-w-[170px]"
              >
                {sectors.map((sec) => (
                  <option key={sec} value={sec}>
                    {sec === 'ALL' ? 'All Sectors' : sec}
                  </option>
                ))}
              </select>

              <button
                type="button"
                onClick={() => setStage2Only((v) => !v)}
                className={`inline-flex items-center gap-1 h-8 px-2.5 rounded-md border text-xs font-medium cursor-pointer ${
                  stage2Only
                    ? 'bg-nv-positive/15 border-nv-positive/40 text-nv-positive font-semibold'
                    : 'bg-nv-canvas border-nv-border text-nv-ink-muted hover:text-nv-ink'
                }`}
              >
                <Filter className="w-3 h-3" />
                <span>Stage 2 Only</span>
              </button>

              <label
                className={`inline-flex items-center gap-1.5 h-8 px-2.5 rounded-md border text-xs font-medium cursor-pointer whitespace-nowrap select-none ${
                  fnoOnly
                    ? 'bg-nv-accent/15 border-nv-accent/50 text-nv-accent font-semibold'
                    : 'bg-nv-canvas border-nv-border text-nv-ink-muted hover:text-nv-ink'
                }`}
                title="Show F&O eligible stocks only"
              >
                <input
                  type="checkbox"
                  data-testid="pattern-fno-only-checkbox"
                  checked={fnoOnly}
                  onChange={(e) => setFnoOnly(e.target.checked)}
                  className="accent-nv-accent cursor-pointer"
                />
                <span>F&amp;O Only</span>
              </label>
            </div>

            {/* Summary KPI Strip */}
            <div className="flex flex-wrap items-center gap-3 pt-1 text-[11px] text-nv-ink-muted border-t border-nv-border">
              <span>
                Matches: <strong className="text-nv-ink num">{summaryStats.totalPatterns}</strong> patterns across{' '}
                <strong className="text-nv-ink num">{summaryStats.uniqueStocks}</strong> stocks
              </span>
              <span className="text-nv-positive">
                Breakouts: <strong className="num">{summaryStats.breakouts}</strong>
              </span>
              <span className="text-nv-info">
                Near Pivot: <strong className="num">{summaryStats.nearPivot}</strong>
              </span>
              <span className="inline-flex items-center gap-1 text-nv-accent">
                <Clock className="w-3 h-3" />
                Formed ≤7D: <strong className="num">{summaryStats.fresh7d}</strong>
              </span>
              <span>
                Bullish <strong className="text-nv-positive num">{summaryStats.bullish}</strong> · Bearish{' '}
                <strong className="text-nv-negative num">{summaryStats.bearish}</strong>
              </span>
            </div>
          </div>

          {/* Results Table */}
          <div className="bg-nv-surface border border-nv-border rounded-lg overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="bg-nv-chrome border-b border-nv-border text-[11px] text-nv-ink-subtle uppercase tracking-wider">
                    <th className="text-left px-3 py-2 font-semibold">Ticker</th>
                    <th className="text-left px-2.5 py-2 font-semibold">Pattern</th>
                    <th className="text-left px-2 py-2 font-semibold">Status</th>
                    <th className="text-left px-2 py-2 font-semibold">Formed</th>
                    <th className="text-right px-2 py-2 font-semibold">Conf %</th>
                    <th className="text-right px-2 py-2 font-semibold">CMP</th>
                    <th className="text-right px-2 py-2 font-semibold">Pivot ₹</th>
                    <th className="text-right px-2 py-2 font-semibold">To Pivot</th>
                    <th className="text-right px-2 py-2 font-semibold">Target ₹</th>
                    <th className="text-right px-2 py-2 font-semibold">Stop ₹</th>
                    <th className="text-right px-2 py-2 font-semibold">R:R</th>
                    <th className="text-right px-2 py-2 font-semibold">Vol×</th>
                    <th className="text-center px-2 py-2 font-semibold">VGM</th>
                    <th className="text-left px-2 py-2 font-semibold">Stage</th>
                    <th className="text-right px-3 py-2 font-semibold">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-nv-border">
                  {filteredRows.length === 0 ? (
                    <tr>
                      <td colSpan={15} className="px-4 py-10 text-center text-nv-ink-muted">
                        {isScanning ? (
                          <div className="inline-flex items-center gap-2">
                            <Loader2 className="w-4 h-4 animate-spin text-nv-accent" />
                            <span>
                              Scanning 1Y daily OHLCV bars ({scanProgress.done}/{scanProgress.total})...
                            </span>
                          </div>
                        ) : scannedCount === 0 ? (
                          'Click "Scan Nifty 500 Patterns" above to run structural pattern detection.'
                        ) : (
                          'No structural chart patterns match the current filters. Try widening the Formed window or lowering minimum confidence.'
                        )}
                      </td>
                    </tr>
                  ) : (
                    filteredRows.slice(0, 120).map((row) => {
                      const isBull = row.pattern.polarity === 'BULLISH';
                      const isBear = row.pattern.polarity === 'BEARISH';
                      const isWatch = watchlistSet?.has(row.stock.ticker.toUpperCase());
                      const pipeKey = makePipelineKey(row.stock.ticker, row.pattern.id);
                      const inPipeline = pipelineKeySet.has(pipeKey);

                      return (
                        <tr
                          key={`${row.stock.ticker}_${row.pattern.id}`}
                          onClick={() =>
                            onOpenChart
                              ? onOpenChart(row.stock.ticker, undefined, {
                                  enablePatterns: true,
                                  patternId: row.pattern.id,
                                })
                              : onInspectStock(row.stock.ticker)
                          }
                          className="hover:bg-nv-surface-hover transition-colors cursor-pointer"
                        >
                          <td className="px-3 py-2 whitespace-nowrap">
                            <div className="flex items-center gap-1.5">
                              {onToggleWatchlist && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    onToggleWatchlist(row.stock.ticker);
                                  }}
                                  aria-label={`Toggle ${row.stock.ticker} watchlist`}
                                  className="text-nv-ink-subtle hover:text-nv-warn cursor-pointer"
                                >
                                  <Star
                                    className={`w-3.5 h-3.5 ${
                                      isWatch ? 'fill-nv-warn text-nv-warn' : ''
                                    }`}
                                  />
                                </button>
                              )}
                              <div>
                                <div className="font-semibold text-nv-ink">{row.stock.ticker}</div>
                                <div className="text-[10.5px] text-nv-ink-subtle truncate max-w-[125px]">
                                  {getDisplaySector(row.stock)}
                                </div>
                              </div>
                            </div>
                          </td>

                          <td className="px-2.5 py-2 whitespace-nowrap">
                            <span
                              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-semibold border ${
                                isBull
                                  ? 'bg-nv-positive/10 border-nv-positive/30 text-nv-positive'
                                  : isBear
                                    ? 'bg-nv-negative/10 border-nv-negative/30 text-nv-negative'
                                    : 'bg-nv-info/10 border-nv-info/30 text-nv-info'
                              }`}
                            >
                              {isBull ? (
                                <TrendingUp className="w-3 h-3" />
                              ) : isBear ? (
                                <TrendingDown className="w-3 h-3" />
                              ) : null}
                              <span>{row.pattern.label}</span>
                            </span>
                          </td>

                          <td className="px-2 py-2 whitespace-nowrap">
                            <span
                              className={`px-1.5 py-0.5 rounded text-[10.5px] font-mono font-semibold ${
                                row.pattern.status === 'BREAKOUT'
                                  ? 'bg-nv-positive/18 text-nv-positive'
                                  : row.pattern.status === 'NEAR_PIVOT'
                                    ? 'bg-nv-info/18 text-nv-info'
                                    : 'bg-nv-canvas text-nv-ink-muted border border-nv-border'
                              }`}
                            >
                              {row.pattern.status === 'BREAKOUT'
                                ? 'BREAKOUT'
                                : row.pattern.status === 'NEAR_PIVOT'
                                  ? 'NEAR PIVOT'
                                  : 'FORMING'}
                            </span>
                          </td>

                          <td
                            className="px-2 py-2 whitespace-nowrap"
                            title={`Base started: ${formatPatternDateFull(row.pattern.startedAtTs)} · ${row.pattern.status === 'BREAKOUT' ? 'Breakout' : 'Formed'}: ${formatPatternDateFull(row.pattern.formedAtTs)}`}
                          >
                            <div className="font-mono font-medium text-nv-ink">
                              {formatPatternDateShort(row.pattern.formedAtTs)}
                            </div>
                            <div className="text-[10px] font-mono text-nv-ink-subtle">
                              {formatPatternAgeShort(
                                row.pattern.formedDaysAgo,
                                row.pattern.formedBarsAgo
                              )}{' '}
                              · {row.pattern.durationBars}b
                            </div>
                          </td>

                          <td className="num text-right px-2 py-2 font-mono font-semibold text-nv-ink">
                            {row.pattern.confidence}%
                          </td>

                          <td className="num text-right px-2 py-2 whitespace-nowrap">
                            <div className="font-medium text-nv-ink">{formatInr(row.stock.cmp, 1)}</div>
                            <div
                              className={`text-[10.5px] ${
                                row.stock.change1dPct >= 0 ? 'text-nv-positive' : 'text-nv-negative'
                              }`}
                            >
                              {formatSignedPct(row.stock.change1dPct)}
                            </div>
                          </td>

                          <td className="num text-right px-2 py-2 font-mono text-nv-ink-2 whitespace-nowrap">
                            {formatInr(row.pattern.breakoutPrice, 1)}
                          </td>

                          <td
                            className={`num text-right px-2 py-2 font-mono whitespace-nowrap ${
                              row.pattern.distanceToBreakoutPct <= 0
                                ? 'text-nv-positive font-semibold'
                                : row.pattern.distanceToBreakoutPct <= 3.5
                                  ? 'text-nv-info'
                                  : 'text-nv-ink-muted'
                            }`}
                          >
                            {row.pattern.distanceToBreakoutPct > 0
                              ? `+${row.pattern.distanceToBreakoutPct.toFixed(1)}%`
                              : `${row.pattern.distanceToBreakoutPct.toFixed(1)}%`}
                          </td>

                          <td className="num text-right px-2 py-2 font-mono text-nv-positive whitespace-nowrap">
                            {formatInr(row.pattern.targetPrice, 1)}
                          </td>

                          <td className="num text-right px-2 py-2 font-mono text-nv-negative whitespace-nowrap">
                            {formatInr(row.pattern.stopLoss, 1)}
                          </td>

                          <td className="num text-right px-2 py-2 font-mono font-semibold text-nv-ink whitespace-nowrap">
                            {row.pattern.rrRatio.toFixed(1)}x
                          </td>

                          <td className="num text-right px-2 py-2 font-mono text-nv-ink-2 whitespace-nowrap">
                            {row.tech.volRatio20d ? `${row.tech.volRatio20d.toFixed(1)}x` : '—'}
                          </td>

                          <td className="text-center px-2 py-2">
                            <GradeBadge grade={row.stock.vgmGrade} />
                          </td>

                          <td className="px-2 py-2 whitespace-nowrap">
                            {row.stage ? (
                              <span
                                className={`px-1.5 py-0.5 rounded text-[10.5px] font-mono font-semibold ${
                                  row.stage.stage === 'STAGE_2'
                                    ? 'bg-nv-positive/15 text-nv-positive'
                                    : row.stage.stage === 'STAGE_1B'
                                      ? 'bg-nv-info/15 text-nv-info'
                                      : row.stage.stage === 'STAGE_4'
                                        ? 'bg-nv-negative/15 text-nv-negative'
                                        : 'bg-nv-canvas text-nv-ink-muted border border-nv-border'
                                }`}
                              >
                                {row.stage.stage.replace('_', ' ')}
                              </span>
                            ) : (
                              '—'
                            )}
                          </td>

                          <td className="px-3 py-2 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  toggleItem(
                                    buildPipelineItemFromPattern({
                                      ticker: row.stock.ticker,
                                      cmp: row.stock.cmp,
                                      pattern: row.pattern,
                                    })
                                  );
                                }}
                                title={
                                  inPipeline
                                    ? `Remove ${row.stock.ticker} (${row.pattern.label}) from Setup Pipeline`
                                    : `Add ${row.stock.ticker} (${row.pattern.label}) to Setup Pipeline`
                                }
                                data-testid={`pattern-pipeline-btn-${row.stock.ticker}-${row.pattern.id}`}
                                className={`inline-flex items-center gap-0.5 px-1.5 py-1 rounded border text-[10.5px] font-semibold cursor-pointer ${
                                  inPipeline
                                    ? 'bg-nv-positive/15 border-nv-positive/40 text-nv-positive'
                                    : 'bg-nv-canvas hover:bg-nv-surface-hover border-nv-border text-nv-ink-2'
                                }`}
                              >
                                {inPipeline ? (
                                  <Check className="w-3 h-3" />
                                ) : (
                                  <Plus className="w-3 h-3" />
                                )}
                                <span>Pipe</span>
                              </button>
                              {onQuickChart && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    onQuickChart(row.stock.ticker, {
                                      patternId: row.pattern.id,
                                      patternType: row.pattern.patternType,
                                      patternLabel: row.pattern.label,
                                    });
                                  }}
                                  title={`Quick Chart Preview (${row.pattern.label})`}
                                  className="px-1.5 py-1 rounded bg-nv-canvas hover:bg-nv-surface-hover border border-nv-border text-[10.5px] font-medium text-nv-ink-2 cursor-pointer"
                                >
                                  Quick
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onInspectStock(row.stock.ticker);
                                }}
                                title={`Inspect ${row.stock.ticker}`}
                                className="p-1 rounded bg-nv-canvas hover:bg-nv-surface-hover border border-nv-border text-nv-ink-2 cursor-pointer"
                              >
                                <Eye className="w-3.5 h-3.5" />
                              </button>
                              {onOpenChart && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    onOpenChart(row.stock.ticker, undefined, {
                                      enablePatterns: true,
                                      patternId: row.pattern.id,
                                    });
                                  }}
                                  title={`Open ${row.stock.ticker} with Pattern Overlay`}
                                  className="p-1 rounded bg-nv-accent/15 hover:bg-nv-accent/25 border border-nv-accent/35 text-nv-accent cursor-pointer"
                                >
                                  <CandlestickChart className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
};
