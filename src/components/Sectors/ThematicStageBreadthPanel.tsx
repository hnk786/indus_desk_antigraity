import React, { useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  CandlestickChart,
  Eye,
  Layers,
  Send,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { Reg30Disclosure, StockMfOwnership, StockRecord } from '../../types/market';
import { computeSectorRankings, formatInr, formatSignedPct } from '../../utils/analytics';
import { computeUniverseStageAnalyses } from '../../utils/stageAnalysisEngine';
import {
  computeSectorStageBreadth,
  computeThematicStageBreadth,
  type ThematicBreadthRecord,
  type ThemeRegimeTag,
} from '../../utils/phase3Engines';

interface ThematicStageBreadthPanelProps {
  stocks: StockRecord[];
  stockMfOwnership?: Record<string, StockMfOwnership>;
  disclosures?: Reg30Disclosure[];
  onInspectStock: (ticker: string) => void;
  onOpenChart?: (ticker: string) => void;
  onSendToChartsWatchlist?: (name: string, tickers: string[]) => void;
}

type GroupingMode = 'THEMES' | 'SECTORS';
type SortKey =
  | 'momentumRankScore'
  | 'stage2BreadthPct'
  | 'avgRsRating'
  | 'earlyStage2Or1bCount'
  | 'breakoutCount'
  | 'avg1dPct'
  | 'avg1mPct'
  | 'avg3mPct'
  | 'institutionalCleanPct';

const REGIME_TEXT_STYLE: Record<ThemeRegimeTag, string> = {
  LEADING: 'text-nv-positive font-semibold',
  ACCUMULATING: 'text-nv-info font-semibold',
  ROTATING: 'text-nv-accent font-medium',
  LAGGING: 'text-nv-negative font-medium',
};

const BREAKOUT_LABEL: Record<string, { label: string; cls: string }> = {
  CONFIRMED: { label: 'Confirmed 55D', cls: 'text-nv-positive font-semibold' },
  PENDING: { label: 'Pending ≤3%', cls: 'text-nv-info font-semibold' },
  COILING: { label: 'VCP Coiling', cls: 'text-nv-accent' },
  WEAK_RS: { label: 'Weak RS', cls: 'text-nv-ink-subtle' },
  NONE: { label: 'Inside Base', cls: 'text-nv-ink-subtle' },
};

export const ThematicStageBreadthPanel: React.FC<ThematicStageBreadthPanelProps> = ({
  stocks,
  stockMfOwnership,
  disclosures,
  onInspectStock,
  onOpenChart,
  onSendToChartsWatchlist,
}) => {
  const [groupingMode, setGroupingMode] = useState<GroupingMode>('THEMES');
  const [regimeFilter, setRegimeFilter] = useState<'ALL' | ThemeRegimeTag>('ALL');
  const [sortBy, setSortBy] = useState<SortKey>('momentumRankScore');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [selectedBucketId, setSelectedBucketId] = useState<string | null>(null);
  const [stage2LeadersOnly, setStage2LeadersOnly] = useState(false);
  const [fnoLeadersOnly, setFnoLeadersOnly] = useState(false);
  const [pushedMsg, setPushedMsg] = useState<string | null>(null);

  const analyses = useMemo(() => {
    const sectorRankings = computeSectorRankings(stocks);
    const sectorQuadMap = new Map(sectorRankings.map((s) => [s.sector, s.quadrant]));
    return computeUniverseStageAnalyses(stocks, {
      sectorQuadrantBySector: sectorQuadMap,
      stockMfOwnership,
      disclosures,
    });
  }, [stocks, stockMfOwnership, disclosures]);

  const themeData = useMemo(
    () => computeThematicStageBreadth(stocks, analyses),
    [stocks, analyses]
  );

  const sectorData = useMemo(
    () => computeSectorStageBreadth(stocks, analyses),
    [stocks, analyses]
  );

  const activeRecords = groupingMode === 'THEMES' ? themeData.themes : sectorData.sectors;
  const activeSummary = groupingMode === 'THEMES' ? themeData.summary : sectorData.summary;

  const filteredRecords = useMemo(() => {
    const list =
      regimeFilter === 'ALL'
        ? activeRecords
        : activeRecords.filter((r) => r.regimeTag === regimeFilter);

    return [...list].sort((a, b) => {
      const diff = a[sortBy] - b[sortBy];
      return sortDir === 'desc' ? -diff : diff;
    });
  }, [activeRecords, regimeFilter, sortBy, sortDir]);

  const selectedBucket: ThematicBreadthRecord | null = useMemo(() => {
    if (selectedBucketId) {
      const found = filteredRecords.find((r) => r.id === selectedBucketId);
      if (found) return found;
    }
    return filteredRecords[0] ?? null;
  }, [filteredRecords, selectedBucketId]);

  const visibleLeaders = useMemo(() => {
    if (!selectedBucket) return [];
    return selectedBucket.leaders.filter((row) => {
      if (stage2LeadersOnly && row.stage !== 'STAGE_2' && row.stage !== 'STAGE_1B') return false;
      if (fnoLeadersOnly && !row.isFno) return false;
      return true;
    });
  }, [selectedBucket, stage2LeadersOnly, fnoLeadersOnly]);

  const chartData = useMemo(
    () =>
      activeRecords.slice(0, 12).map((r) => ({
        id: r.id,
        name: r.shortName,
        fullName: r.name,
        stage2BreadthPct: r.stage2BreadthPct,
        avg1mPct: r.avg1mPct,
        avgRsRating: r.avgRsRating,
        regimeTag: r.regimeTag,
      })),
    [activeRecords]
  );

  const handleToggleSort = (col: SortKey) => {
    if (sortBy === col) {
      setSortDir((prev) => (prev === 'desc' ? 'asc' : 'desc'));
    } else {
      setSortBy(col);
      setSortDir('desc');
    }
  };

  const renderSortIcon = (col: SortKey) => {
    if (sortBy !== col) return null;
    return sortDir === 'desc' ? (
      <ArrowDown className="w-3 h-3 inline ml-0.5 text-nv-accent" />
    ) : (
      <ArrowUp className="w-3 h-3 inline ml-0.5 text-nv-accent" />
    );
  };

  const handlePushTheme = (bucket: ThematicBreadthRecord) => {
    if (!onSendToChartsWatchlist) return;
    const tickers = visibleLeaders.slice(0, 40).map((l) => l.ticker);
    if (tickers.length === 0) return;
    onSendToChartsWatchlist(`${bucket.shortName} Stage 2 (${tickers.length})`, tickers);
    setPushedMsg(`Pushed ${tickers.length} ${bucket.shortName} stocks to Charts Watchlist`);
    window.setTimeout(() => setPushedMsg(null), 3000);
  };

  return (
    <div className="space-y-3.5 pb-14" data-testid="thematic-stage-breadth-panel">
      {/* Top 5 KPI Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <div className="bg-nv-surface border border-nv-border rounded-lg px-3.5 py-2.5">
          <div className="text-[11px] font-medium text-nv-ink-muted">
            #1 Leading {groupingMode === 'THEMES' ? 'Theme' : 'Sector'}
          </div>
          <div className="mt-1 flex items-baseline justify-between gap-2 min-w-0">
            <span className="text-[15px] font-bold text-nv-ink font-display truncate">
              {activeSummary.topTheme?.shortName ?? '—'}
            </span>
            <span className="num font-mono text-xs font-semibold text-nv-positive shrink-0">
              {activeSummary.topTheme ? `${activeSummary.topTheme.stage2BreadthPct}% S2` : '—'}
            </span>
          </div>
        </div>

        <div className="bg-nv-surface border border-nv-border rounded-lg px-3.5 py-2.5">
          <div className="text-[11px] font-medium text-nv-ink-muted">In Leadership (≥50% S2)</div>
          <div className="mt-1 flex items-baseline justify-between gap-2">
            <span className="num font-mono text-lg font-bold text-nv-positive">
              {activeSummary.leadingCount}
            </span>
            <span className="num font-mono text-[11px] text-nv-ink-subtle">
              of {activeRecords.length} {groupingMode === 'THEMES' ? 'themes' : 'sectors'}
            </span>
          </div>
        </div>

        <div className="bg-nv-surface border border-nv-border rounded-lg px-3.5 py-2.5">
          <div className="text-[11px] font-medium text-nv-ink-muted">Fresh ES2 / S1B Coils</div>
          <div className="mt-1 flex items-baseline justify-between gap-2">
            <span className="num font-mono text-lg font-bold text-nv-info">
              {activeSummary.totalFreshEs2Or1b}
            </span>
            <span className="text-[11px] text-nv-ink-subtle">early rotation</span>
          </div>
        </div>

        <div className="bg-nv-surface border border-nv-border rounded-lg px-3.5 py-2.5">
          <div className="text-[11px] font-medium text-nv-ink-muted">Active 55D Breakouts</div>
          <div className="mt-1 flex items-baseline justify-between gap-2">
            <span className="num font-mono text-lg font-bold text-nv-accent">
              {activeSummary.totalActiveBreakouts}
            </span>
            <span className="text-[11px] text-nv-ink-subtle">confirmed + pend</span>
          </div>
        </div>

        <div className="bg-nv-surface border border-nv-border rounded-lg px-3.5 py-2.5 col-span-2 lg:col-span-1">
          <div className="text-[11px] font-medium text-nv-ink-muted">Cleanest Forensics</div>
          <div className="mt-1 flex items-baseline justify-between gap-2 min-w-0">
            <span className="text-[14px] font-bold text-nv-ink font-display truncate">
              {activeSummary.cleanestBucket?.shortName ?? '—'}
            </span>
            <span className="num font-mono text-xs font-semibold text-nv-positive shrink-0">
              {activeSummary.cleanestBucket
                ? `${activeSummary.cleanestBucket.institutionalCleanPct}%`
                : '—'}
            </span>
          </div>
        </div>
      </div>

      {/* Stage 2 Breadth Visual Chart (Left 7) + 1M Return Momentum Comparison (Right 5) */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-3.5">
        <div className="xl:col-span-7 bg-nv-surface border border-nv-border rounded-lg p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
            <div>
              <h3 className="text-[13px] font-semibold text-nv-ink font-display">
                Stage 2 Uptrend Breadth (%) by {groupingMode === 'THEMES' ? 'Indian Market Theme' : 'NSE Sector'}
              </h3>
              <p className="text-[11px] text-nv-ink-muted">
                Percentage of constituents trading in confirmed Weinstein Stage 2 uptrend · Click any bar to inspect leaders
              </p>
            </div>
            <div className="inline-flex items-center gap-1 bg-nv-canvas p-0.5 rounded-md border border-nv-border text-[11px]">
              <button
                type="button"
                data-testid="breadth-mode-themes"
                onClick={() => {
                  setGroupingMode('THEMES');
                  setSelectedBucketId(null);
                }}
                className={`px-2.5 py-1 rounded font-medium cursor-pointer whitespace-nowrap transition-colors ${
                  groupingMode === 'THEMES'
                    ? 'bg-nv-primary text-nv-on-primary'
                    : 'text-nv-ink-muted hover:text-nv-ink'
                }`}
              >
                12 Market Themes
              </button>
              <button
                type="button"
                data-testid="breadth-mode-sectors"
                onClick={() => {
                  setGroupingMode('SECTORS');
                  setSelectedBucketId(null);
                }}
                className={`px-2.5 py-1 rounded font-medium cursor-pointer whitespace-nowrap transition-colors ${
                  groupingMode === 'SECTORS'
                    ? 'bg-nv-primary text-nv-on-primary'
                    : 'text-nv-ink-muted hover:text-nv-ink'
                }`}
              >
                NSE Sectors ({sectorData.sectors.length})
              </button>
            </div>
          </div>

          <div className="h-[240px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chartData} margin={{ top: 6, right: 12, left: -14, bottom: 8 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--nv-chart-grid)" vertical={false} />
                <XAxis
                  dataKey="name"
                  tick={{ fill: 'var(--nv-chart-axis)', fontSize: 10, fontFamily: 'JetBrains Mono, monospace' }}
                  axisLine={{ stroke: 'var(--nv-chart-grid)' }}
                  tickLine={false}
                  interval={0}
                  angle={-18}
                  textAnchor="end"
                  height={44}
                />
                <YAxis
                  domain={[0, 100]}
                  tickFormatter={(v) => `${v}%`}
                  tick={{ fill: 'var(--nv-chart-axis)', fontSize: 10, fontFamily: 'JetBrains Mono, monospace' }}
                  axisLine={false}
                  tickLine={false}
                />
                <ReferenceLine y={50} stroke="var(--nv-border-strong)" strokeDasharray="3 3" />
                <Tooltip
                  cursor={{ fill: 'var(--nv-surface-hover)', opacity: 0.45 }}
                  contentStyle={{
                    backgroundColor: 'var(--nv-chart-tooltip-bg)',
                    borderColor: 'var(--nv-chart-tooltip-border)',
                    borderRadius: 6,
                    fontSize: 11,
                    fontFamily: 'JetBrains Mono, monospace',
                  }}
                  formatter={(value: unknown, _name: unknown, entry: { payload?: { fullName: string; avgRsRating: number; avg1mPct: number } }) => [
                    `${Number(value).toFixed(1)}% Stage 2 · Avg RS ${entry?.payload?.avgRsRating ?? 0} · 1M ${formatSignedPct(entry?.payload?.avg1mPct ?? 0, 1)}`,
                    entry?.payload?.fullName ?? 'Breadth',
                  ]}
                />
                <Bar
                  dataKey="stage2BreadthPct"
                  radius={[3, 3, 0, 0]}
                  maxBarSize={28}
                  isAnimationActive={false}
                  className="cursor-pointer"
                  onClick={(d) => {
                    const id = (d as unknown as { id?: string })?.id;
                    if (id) setSelectedBucketId(id);
                  }}
                >
                  {chartData.map((entry) => {
                    const fill =
                      entry.regimeTag === 'LEADING'
                        ? '#10B981'
                        : entry.regimeTag === 'ACCUMULATING'
                        ? '#38BDF8'
                        : entry.regimeTag === 'ROTATING'
                        ? '#F59E0B'
                        : '#EF4444';
                    return (
                      <Cell
                        key={entry.id}
                        fill={fill}
                        fillOpacity={selectedBucket?.id === entry.id ? 1 : 0.78}
                      />
                    );
                  })}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="xl:col-span-5 bg-nv-surface border border-nv-border rounded-lg p-3.5">
          <div className="flex items-center justify-between gap-2 mb-2.5">
            <div>
              <h3 className="text-[13px] font-semibold text-nv-ink font-display">
                1-Month Relative Rotation Return (%)
              </h3>
              <p className="text-[11px] text-nv-ink-muted">
                Equal-weighted 1M performance across active buckets
              </p>
            </div>
            <span className="num font-mono text-[11px] text-nv-ink-subtle">Top {chartData.length}</span>
          </div>

          <div className="h-[240px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={chartData}
                layout="vertical"
                margin={{ top: 2, right: 16, left: 4, bottom: 2 }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="var(--nv-chart-grid)" horizontal={false} />
                <XAxis
                  type="number"
                  tickFormatter={(v) => `${v}%`}
                  tick={{ fill: 'var(--nv-chart-axis)', fontSize: 10, fontFamily: 'JetBrains Mono, monospace' }}
                  axisLine={{ stroke: 'var(--nv-chart-grid)' }}
                  tickLine={false}
                />
                <YAxis
                  type="category"
                  dataKey="name"
                  width={104}
                  interval={0}
                  tick={{ fill: 'var(--nv-chart-axis)', fontSize: 10, fontFamily: 'JetBrains Mono, monospace' }}
                  axisLine={false}
                  tickLine={false}
                />
                <ReferenceLine x={0} stroke="var(--nv-border-strong)" />
                <Tooltip
                  cursor={{ fill: 'var(--nv-surface-hover)', opacity: 0.45 }}
                  contentStyle={{
                    backgroundColor: 'var(--nv-chart-tooltip-bg)',
                    borderColor: 'var(--nv-chart-tooltip-border)',
                    borderRadius: 6,
                    fontSize: 11,
                    fontFamily: 'JetBrains Mono, monospace',
                  }}
                  formatter={(v: unknown) => [`${Number(v) >= 0 ? '+' : ''}${Number(v).toFixed(2)}%`, '1M Return']}
                />
                <Bar
                  dataKey="avg1mPct"
                  radius={[0, 3, 3, 0]}
                  maxBarSize={14}
                  isAnimationActive={false}
                  className="cursor-pointer"
                  onClick={(d) => {
                    const id = (d as unknown as { id?: string })?.id;
                    if (id) setSelectedBucketId(id);
                  }}
                >
                  {chartData.map((entry) => (
                    <Cell
                      key={entry.id}
                      fill={entry.avg1mPct >= 0 ? '#10B981' : '#EF4444'}
                      fillOpacity={selectedBucket?.id === entry.id ? 1 : 0.78}
                    />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Thematic / Sector Stage 2 Breadth Matrix Table */}
      <div className="bg-nv-surface border border-nv-border rounded-lg overflow-hidden">
        <div className="px-3.5 py-2.5 border-b border-nv-border flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Layers className="w-4 h-4 text-nv-accent" />
            <h3 className="text-[13px] font-semibold text-nv-ink font-display">
              {groupingMode === 'THEMES'
                ? 'Indian Thematic Stage 2 Breadth & Rotation Matrix'
                : 'NSE Sector Stage 2 Breadth & Valuation Matrix'}
            </h3>
            <span className="num font-mono text-[11px] text-nv-ink-subtle">
              · {filteredRecords.length} buckets
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-1 text-[11px]">
            {(['ALL', 'LEADING', 'ACCUMULATING', 'ROTATING', 'LAGGING'] as const).map((tag) => (
              <button
                key={tag}
                type="button"
                onClick={() => setRegimeFilter(tag)}
                className={`px-2.5 py-1 rounded border font-medium cursor-pointer whitespace-nowrap transition-colors ${
                  regimeFilter === tag
                    ? 'bg-nv-surface-2 text-nv-ink border-nv-border-strong'
                    : 'bg-nv-canvas text-nv-ink-muted border-nv-border hover:text-nv-ink'
                }`}
              >
                {tag === 'ALL' ? 'All Regimes' : tag}
              </button>
            ))}
          </div>
        </div>

        <div className="overflow-x-auto" data-testid="thematic-breadth-table">
          <table className="w-full text-[12px] border-collapse">
            <thead>
              <tr className="bg-nv-chrome border-b border-nv-border text-[10px] uppercase tracking-wider text-nv-ink-subtle">
                <th className="text-left px-3 py-2 font-medium">
                  {groupingMode === 'THEMES' ? 'Theme' : 'NSE Sector'}
                </th>
                <th className="text-left px-2 py-2 font-medium">Regime</th>
                <th className="text-right px-2 py-2 font-medium">
                  <button type="button" onClick={() => handleToggleSort('stage2BreadthPct')} className="cursor-pointer hover:text-nv-ink">
                    S2 Breadth {renderSortIcon('stage2BreadthPct')}
                  </button>
                </th>
                <th className="text-right px-2 py-2 font-medium">
                  <button type="button" onClick={() => handleToggleSort('earlyStage2Or1bCount')} className="cursor-pointer hover:text-nv-ink">
                    ES2 / 1B {renderSortIcon('earlyStage2Or1bCount')}
                  </button>
                </th>
                <th className="text-right px-2 py-2 font-medium">
                  <button type="button" onClick={() => handleToggleSort('breakoutCount')} className="cursor-pointer hover:text-nv-ink">
                    55D BO {renderSortIcon('breakoutCount')}
                  </button>
                </th>
                <th className="text-right px-2 py-2 font-medium">
                  <button type="button" onClick={() => handleToggleSort('avgRsRating')} className="cursor-pointer hover:text-nv-ink">
                    Avg RS {renderSortIcon('avgRsRating')}
                  </button>
                </th>
                <th className="text-right px-2 py-2 font-medium">
                  <button type="button" onClick={() => handleToggleSort('avg1dPct')} className="cursor-pointer hover:text-nv-ink">
                    1D % {renderSortIcon('avg1dPct')}
                  </button>
                </th>
                <th className="text-right px-2 py-2 font-medium">
                  <button type="button" onClick={() => handleToggleSort('avg1mPct')} className="cursor-pointer hover:text-nv-ink">
                    1M % {renderSortIcon('avg1mPct')}
                  </button>
                </th>
                <th className="text-right px-2 py-2 font-medium">
                  <button type="button" onClick={() => handleToggleSort('avg3mPct')} className="cursor-pointer hover:text-nv-ink">
                    3M % {renderSortIcon('avg3mPct')}
                  </button>
                </th>
                <th className="text-right px-2 py-2 font-medium">
                  <button type="button" onClick={() => handleToggleSort('institutionalCleanPct')} className="cursor-pointer hover:text-nv-ink">
                    Inst Clean {renderSortIcon('institutionalCleanPct')}
                  </button>
                </th>
                <th className="text-right px-2 py-2 font-medium">
                  <button type="button" onClick={() => handleToggleSort('momentumRankScore')} className="cursor-pointer hover:text-nv-ink">
                    Rank {renderSortIcon('momentumRankScore')}
                  </button>
                </th>
                <th className="text-left px-3 py-2 font-medium">Top Stage 2 Leaders</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-nv-border/60">
              {filteredRecords.map((row) => {
                const isSelected = selectedBucket?.id === row.id;
                const top3 = row.leaders.slice(0, 3);
                return (
                  <tr
                    key={row.id}
                    data-testid={`theme-row-${row.id}`}
                    onClick={() => setSelectedBucketId(row.id)}
                    className={`cursor-pointer transition-colors ${
                      isSelected ? 'bg-nv-accent/8' : 'hover:bg-nv-surface-hover/70'
                    }`}
                  >
                    <td className="px-3 py-2 whitespace-nowrap">
                      <div className="font-semibold text-nv-ink">{row.name}</div>
                      <div className="text-[10.5px] text-nv-ink-subtle truncate max-w-[205px]">
                        {row.stockCount} stocks · {row.fnoCount} F&amp;O
                      </div>
                    </td>
                    <td className={`px-2 py-2 text-[11px] font-mono whitespace-nowrap ${REGIME_TEXT_STYLE[row.regimeTag]}`}>
                      {row.regimeTag}
                    </td>
                    <td className="px-2 py-2 whitespace-nowrap text-right">
                      <div className="inline-flex items-center gap-2 justify-end">
                        <div className="w-12 h-1.5 bg-nv-surface-2 rounded-full overflow-hidden hidden sm:block">
                          <div
                            className={`h-full rounded-full ${
                              row.stage2BreadthPct >= 50
                                ? 'bg-nv-positive'
                                : row.stage2BreadthPct >= 30
                                ? 'bg-sky-500'
                                : 'bg-nv-negative'
                            }`}
                            style={{ width: `${Math.min(100, row.stage2BreadthPct)}%` }}
                          />
                        </div>
                        <span className="num font-mono font-semibold text-nv-ink">
                          {row.stage2BreadthPct.toFixed(0)}%
                        </span>
                      </div>
                    </td>
                    <td className="num font-mono text-right px-2 py-2 text-nv-info font-semibold whitespace-nowrap">
                      {row.earlyStage2Or1bCount}
                    </td>
                    <td className="num font-mono text-right px-2 py-2 text-nv-accent font-semibold whitespace-nowrap">
                      {row.breakoutCount}
                    </td>
                    <td className="num font-mono text-right px-2 py-2 font-semibold text-nv-ink whitespace-nowrap">
                      {row.avgRsRating.toFixed(0)}
                    </td>
                    <td
                      className={`num font-mono text-right px-2 py-2 whitespace-nowrap ${
                        row.avg1dPct >= 0 ? 'text-nv-positive' : 'text-nv-negative'
                      }`}
                    >
                      {formatSignedPct(row.avg1dPct, 1)}
                    </td>
                    <td
                      className={`num font-mono text-right px-2 py-2 font-semibold whitespace-nowrap ${
                        row.avg1mPct >= 0 ? 'text-nv-positive' : 'text-nv-negative'
                      }`}
                    >
                      {formatSignedPct(row.avg1mPct, 1)}
                    </td>
                    <td
                      className={`num font-mono text-right px-2 py-2 font-medium whitespace-nowrap ${
                        row.avg3mPct >= 0 ? 'text-nv-positive' : 'text-nv-negative'
                      }`}
                    >
                      {formatSignedPct(row.avg3mPct, 1)}
                    </td>
                    <td className="num font-mono text-right px-2 py-2 text-nv-ink-2 whitespace-nowrap">
                      {row.institutionalCleanPct.toFixed(0)}%
                    </td>
                    <td className="num font-mono text-right px-2 py-2 font-bold text-nv-accent whitespace-nowrap">
                      {row.momentumRankScore.toFixed(0)}
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap text-[11px] font-mono text-nv-ink-2">
                      {top3.map((l, i) => (
                        <React.Fragment key={l.ticker}>
                          {i > 0 && <span className="text-nv-ink-subtle mx-1">·</span>}
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onInspectStock(l.ticker);
                            }}
                            className="hover:text-nv-accent cursor-pointer font-semibold"
                          >
                            {l.ticker}
                          </button>
                        </React.Fragment>
                      ))}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Selected Theme / Sector Constituent Drilldown */}
      {selectedBucket && (
        <div
          className="bg-nv-surface border border-nv-border rounded-lg overflow-hidden"
          data-testid="thematic-constituent-drilldown"
        >
          <div className="px-4 py-2.5 border-b border-nv-border bg-nv-chrome flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h4 className="text-[13px] font-semibold text-nv-ink font-display">
                  {selectedBucket.name} — Constituent Stage Leadership
                </h4>
                <span className="num font-mono text-[11px] text-nv-ink-muted">
                  · {selectedBucket.stage2Count}/{selectedBucket.stockCount} Stage 2 ({selectedBucket.stage2BreadthPct}%)
                </span>
              </div>
              <p className="text-[11px] text-nv-ink-muted">{selectedBucket.tagline}</p>
            </div>

            <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
              <button
                type="button"
                onClick={() => setStage2LeadersOnly((v) => !v)}
                className={`px-2.5 py-1 rounded border font-medium cursor-pointer whitespace-nowrap ${
                  stage2LeadersOnly
                    ? 'bg-nv-positive/15 text-nv-positive border-nv-positive/40'
                    : 'bg-nv-canvas text-nv-ink-muted border-nv-border hover:text-nv-ink'
                }`}
              >
                Stage 2 / 1B Only
              </button>
              <button
                type="button"
                onClick={() => setFnoLeadersOnly((v) => !v)}
                className={`px-2.5 py-1 rounded border font-medium cursor-pointer whitespace-nowrap ${
                  fnoLeadersOnly
                    ? 'bg-nv-info/15 text-nv-info border-nv-info/40'
                    : 'bg-nv-canvas text-nv-ink-muted border-nv-border hover:text-nv-ink'
                }`}
              >
                F&amp;O Liquid
              </button>
              {onSendToChartsWatchlist && (
                <button
                  type="button"
                  data-testid="push-theme-watchlist-btn"
                  onClick={() => handlePushTheme(selectedBucket)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded border border-nv-accent/40 bg-nv-accent/12 hover:bg-nv-accent/20 text-nv-accent font-semibold cursor-pointer whitespace-nowrap"
                >
                  <Send className="w-3 h-3" />
                  <span>Push {visibleLeaders.length} to Charts</span>
                </button>
              )}
            </div>
          </div>

          {pushedMsg && (
            <div className="px-4 py-1.5 bg-nv-positive/10 border-b border-nv-positive/25 text-[11px] text-nv-positive font-medium">
              {pushedMsg}
            </div>
          )}

          <div className="overflow-x-auto max-h-[340px] overflow-y-auto">
            <table className="w-full text-[12px] border-collapse">
              <thead className="sticky top-0 z-10 bg-nv-chrome border-b border-nv-border text-[10px] uppercase tracking-wider text-nv-ink-subtle">
                <tr>
                  <th className="text-left px-3 py-2 font-medium">Ticker</th>
                  <th className="text-right px-2 py-2 font-medium">CMP</th>
                  <th className="text-right px-2 py-2 font-medium">1D %</th>
                  <th className="text-right px-2 py-2 font-medium">1M %</th>
                  <th className="text-right px-2 py-2 font-medium">3M %</th>
                  <th className="text-right px-2 py-2 font-medium">RS</th>
                  <th className="text-left px-2 py-2 font-medium">Stage</th>
                  <th className="text-left px-2 py-2 font-medium">55D Pivot</th>
                  <th className="text-right px-2 py-2 font-medium">Inst</th>
                  <th className="text-right px-2 py-2 font-medium">Fwd PE</th>
                  <th className="text-right px-3 py-2 font-medium">Act</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-nv-border/50">
                {visibleLeaders.length === 0 ? (
                  <tr>
                    <td colSpan={11} className="px-4 py-6 text-center text-xs text-nv-ink-muted">
                      No constituents in {selectedBucket.name} match the active Stage 2 / F&amp;O filters.
                    </td>
                  </tr>
                ) : (
                  visibleLeaders.slice(0, 30).map((item) => {
                    const bo =
                      item.breakoutStatus === 'WEAK_RS' && item.rsRating >= 70
                        ? { label: 'Light-Vol BO', cls: 'text-nv-accent' }
                        : BREAKOUT_LABEL[item.breakoutStatus] ?? BREAKOUT_LABEL.NONE;
                    return (
                      <tr
                        key={item.ticker}
                        onClick={() => onInspectStock(item.ticker)}
                        className="hover:bg-nv-surface-hover/70 cursor-pointer transition-colors"
                      >
                        <td className="px-3 py-1.5 whitespace-nowrap">
                          <div className="flex items-center gap-1.5">
                            <span className="font-mono font-semibold text-nv-ink">{item.ticker}</span>
                            {item.isFno && (
                              <span className="text-[10px] font-mono text-nv-info">F&amp;O</span>
                            )}
                          </div>
                          <div className="text-[10.5px] text-nv-ink-subtle truncate max-w-[165px]">
                            {item.name}
                          </div>
                        </td>
                        <td className="num font-mono text-right px-2 py-1.5 font-semibold text-nv-ink whitespace-nowrap">
                          {formatInr(item.cmp)}
                        </td>
                        <td
                          className={`num font-mono text-right px-2 py-1.5 whitespace-nowrap ${
                            item.change1dPct >= 0 ? 'text-nv-positive' : 'text-nv-negative'
                          }`}
                        >
                          {formatSignedPct(item.change1dPct, 1)}
                        </td>
                        <td
                          className={`num font-mono text-right px-2 py-1.5 font-semibold whitespace-nowrap ${
                            item.change1mPct >= 0 ? 'text-nv-positive' : 'text-nv-negative'
                          }`}
                        >
                          {formatSignedPct(item.change1mPct, 1)}
                        </td>
                        <td
                          className={`num font-mono text-right px-2 py-1.5 whitespace-nowrap ${
                            item.change3mPct >= 0 ? 'text-nv-positive' : 'text-nv-negative'
                          }`}
                        >
                          {formatSignedPct(item.change3mPct, 1)}
                        </td>
                        <td className="num font-mono text-right px-2 py-1.5 font-bold text-nv-accent whitespace-nowrap">
                          {item.rsRating}
                        </td>
                        <td
                          className={`font-mono text-[11px] font-semibold px-2 py-1.5 whitespace-nowrap ${
                            item.stage === 'STAGE_2'
                              ? 'text-nv-positive'
                              : item.stage === 'STAGE_1B'
                              ? 'text-nv-info'
                              : item.stage === 'STAGE_3'
                              ? 'text-nv-accent'
                              : item.stage === 'STAGE_4'
                              ? 'text-nv-negative'
                              : 'text-nv-ink-muted'
                          }`}
                        >
                          {item.stageShort}
                        </td>
                        <td className={`text-[11px] px-2 py-1.5 whitespace-nowrap ${bo.cls}`}>
                          {bo.label}
                        </td>
                        <td className="num font-mono text-right px-2 py-1.5 whitespace-nowrap text-nv-ink-2">
                          {item.institutionalScore}/4
                        </td>
                        <td className="num font-mono text-right px-2 py-1.5 whitespace-nowrap text-nv-ink-2">
                          {item.fwdPe > 0 ? `${item.fwdPe.toFixed(1)}x` : '—'}
                        </td>
                        <td className="px-3 py-1.5 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1">
                            {onOpenChart && (
                              <button
                                type="button"
                                aria-label={`Open ${item.ticker} chart`}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onOpenChart(item.ticker);
                                }}
                                className="p-1 rounded border border-nv-border bg-nv-canvas hover:bg-nv-surface-hover text-nv-ink-2 cursor-pointer"
                              >
                                <CandlestickChart className="w-3.5 h-3.5 text-nv-accent" />
                              </button>
                            )}
                            <button
                              type="button"
                              aria-label={`Inspect ${item.ticker}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                onInspectStock(item.ticker);
                              }}
                              className="p-1 rounded border border-nv-border bg-nv-canvas hover:bg-nv-surface-hover text-nv-ink-2 cursor-pointer"
                            >
                              <Eye className="w-3.5 h-3.5" />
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
      )}
    </div>
  );
};
