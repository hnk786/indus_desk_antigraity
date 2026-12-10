import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CandlestickChart,
  Eye,
  Filter,
  Loader2,
  RefreshCw,
  Search,
  Send,
  Sparkles,
  Star,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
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
import { GradeBadge } from '../ui/Badges';

interface ChartPatternScreenerPanelProps {
  stocks: StockRecord[];
  analyses: Map<string, StockStageAnalysis>;
  watchlistSet?: Set<string>;
  onToggleWatchlist?: (ticker: string) => void;
  onInspectStock: (ticker: string) => void;
  onOpenChart?: (ticker: string) => void;
  onQuickChart?: (ticker: string) => void;
  onSendToChartsWatchlist?: (name: string, tickers: string[]) => void;
}

type PatternFilterGroup =
  | 'ALL'
  | 'VCP'
  | 'CUP_HANDLE'
  | 'DOUBLE_BOTTOM'
  | 'TRIANGLES'
  | 'BULL_FLAG'
  | 'INV_HEAD_SHOULDERS'
  | 'FLAT_BASE'
  | 'BEARISH_REVERSALS';

const PATTERN_FILTER_CHIPS: Array<{ id: PatternFilterGroup; label: string }> = [
  { id: 'ALL', label: 'All Patterns' },
  { id: 'VCP', label: 'VCP' },
  { id: 'CUP_HANDLE', label: 'Cup & Handle' },
  { id: 'DOUBLE_BOTTOM', label: 'Double Bottom (W)' },
  { id: 'TRIANGLES', label: 'Triangles' },
  { id: 'BULL_FLAG', label: 'Bull Flag' },
  { id: 'INV_HEAD_SHOULDERS', label: 'Inv. H&S' },
  { id: 'FLAT_BASE', label: 'Flat Base' },
  { id: 'BEARISH_REVERSALS', label: 'Bearish (M / H&S / Desc)' },
];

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
      patternType === 'HEAD_SHOULDERS' ||
      patternType === 'DESC_TRIANGLE' ||
      patternType === 'BEAR_FLAG'
    );
  }
  return patternType === group;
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

  const [query, setQuery] = useState('');
  const [patternGroup, setPatternGroup] = useState<PatternFilterGroup>('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | StructuralPatternStatus>('ALL');
  const [polarityFilter, setPolarityFilter] = useState<'ALL' | StructuralPatternPolarity>('ALL');
  const [minConfidence, setMinConfidence] = useState<number>(0);
  const [sectorFilter, setSectorFilter] = useState<string>('ALL');
  const [stage2Only, setStage2Only] = useState(false);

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

  // Auto-scan once when opening the Chart Patterns tab if cache is empty or > 20m old
  useEffect(() => {
    if (stocks.length === 0) return;
    const hasFresh =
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
      if (minConfidence > 0 && row.pattern.confidence < minConfidence) return false;
      if (sectorFilter !== 'ALL' && getDisplaySector(row.stock) !== sectorFilter) return false;
      if (stage2Only && (!row.stage || !row.stage.stage.startsWith('STAGE_2'))) return false;
      return true;
    });

    const statusScore: Record<StructuralPatternStatus, number> = {
      BREAKOUT: 3,
      NEAR_PIVOT: 2,
      FORMING: 1,
    };
    list.sort((a, b) => {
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
    minConfidence,
    sectorFilter,
    stage2Only,
  ]);

  const summaryStats = useMemo(() => {
    let breakouts = 0;
    let nearPivot = 0;
    let bullish = 0;
    let bearish = 0;
    const uniqueTickers = new Set<string>();
    for (const r of filteredRows) {
      uniqueTickers.add(r.stock.ticker);
      if (r.pattern.status === 'BREAKOUT') breakouts += 1;
      if (r.pattern.status === 'NEAR_PIVOT') nearPivot += 1;
      if (r.pattern.polarity === 'BULLISH') bullish += 1;
      if (r.pattern.polarity === 'BEARISH') bearish += 1;
    }
    return {
      totalPatterns: filteredRows.length,
      uniqueStocks: uniqueTickers.size,
      breakouts,
      nearPivot,
      bullish,
      bearish,
    };
  }, [filteredRows]);

  const scannedCount = Object.keys(scanMap).length;

  return (
    <div className="space-y-2.5" data-testid="chart-pattern-screener-panel">
      {/* Header & Scan Controls */}
      <div className="bg-nv-surface border border-nv-border rounded-lg p-3 flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-0.5">
          <div className="flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-nv-accent" />
            <h2 className="text-sm font-bold text-nv-ink">
              Structural Chart Pattern Screener
            </h2>
            <span className="px-2 py-0.5 rounded bg-nv-canvas border border-nv-border text-[11px] font-mono text-nv-ink-muted">
              {scannedCount}/{stocks.length} Scanned
            </span>
          </div>
          <p className="text-[11.5px] text-nv-ink-muted">
            Detects VCP, Cup &amp; Handle, Double Bottom/Top, Triangles, Bull Flags, Head &amp; Shoulders, and Flat Bases across 1Y daily OHLCV bars.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {onSendToChartsWatchlist && filteredRows.length > 0 && (
            <button
              type="button"
              onClick={() => {
                const unique = Array.from(new Set(filteredRows.map((r) => r.stock.ticker)));
                onSendToChartsWatchlist(`Pattern Scan (${patternGroup})`, unique.slice(0, 60));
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

      {/* Filter Bar */}
      <div className="bg-nv-surface border border-nv-border rounded-lg p-3 space-y-2.5">
        {/* Pattern Type Chips */}
        <div className="flex flex-wrap items-center gap-1.5">
          {PATTERN_FILTER_CHIPS.map((chip) => {
            const active = patternGroup === chip.id;
            return (
              <button
                key={chip.id}
                type="button"
                onClick={() => setPatternGroup(chip.id)}
                data-testid={`pattern-chip-${chip.id.toLowerCase()}`}
                className={`px-2.5 py-1 rounded-md text-[11.5px] font-medium border transition-colors cursor-pointer ${
                  active
                    ? 'bg-nv-accent/15 border-nv-accent/45 text-nv-accent font-semibold'
                    : 'bg-nv-canvas border-nv-border text-nv-ink-muted hover:text-nv-ink'
                }`}
              >
                {chip.label}
              </button>
            );
          })}
        </div>

        {/* Secondary Controls */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative flex-1 min-w-[180px] max-w-[260px]">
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
            className="h-8 px-2 rounded-md bg-nv-canvas border border-nv-border text-xs text-nv-ink max-w-[180px]"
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
                  <td colSpan={14} className="px-4 py-10 text-center text-nv-ink-muted">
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
                      'No structural chart patterns match the current filters. Try lowering minimum confidence or switching pattern type.'
                    )}
                  </td>
                </tr>
              ) : (
                filteredRows.slice(0, 120).map((row) => {
                  const isBull = row.pattern.polarity === 'BULLISH';
                  const isBear = row.pattern.polarity === 'BEARISH';
                  const isWatch = watchlistSet?.has(row.stock.ticker.toUpperCase());

                  return (
                    <tr
                      key={`${row.stock.ticker}_${row.pattern.id}`}
                      onClick={() => (onOpenChart ? onOpenChart(row.stock.ticker) : onInspectStock(row.stock.ticker))}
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
                          {onQuickChart && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onQuickChart(row.stock.ticker);
                              }}
                              title="Quick Chart Preview"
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
                                onOpenChart(row.stock.ticker);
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
    </div>
  );
};
