import React, { useMemo, useState } from 'react';
import {
  ArrowRight,
  Award,
  Camera,
  CandlestickChart,
  Eye,
  Flame,
  History,
  Loader2,
  Sparkles,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type {
  SavedCustomScreen,
  StockRecord,
  WatchlistDailySnapshot,
  WatchlistDiffEvent,
  WatchlistDiffEventType,
} from '../../types/market';
import { isNiftyFnoTicker } from '../../data/nseUniverses';
import { formatInr, formatSignedPct } from '../../utils/analytics';
import { STRATEGY_PLAYBOOKS } from '../../utils/strategyPlaybooks';
import { computeWatchlistDiffs } from '../../utils/watchlistDiffEngine';

interface PlaybookPulsePanelProps {
  stocks: StockRecord[];
  savedScreens: SavedCustomScreen[];
  snapshots: WatchlistDailySnapshot[];
  isBackfilling: boolean;
  onCaptureToday: () => void;
  onRunBackfill: () => void;
  onInspectStock: (ticker: string) => void;
  onOpenChart?: (ticker: string) => void;
  onSendToChartsWatchlist?: (name: string, tickers: string[]) => void;
}

const EVENT_BADGE: Record<
  WatchlistDiffEventType,
  { label: string; cls: string; icon: React.ReactNode }
> = {
  NEW_IN: {
    label: 'NEW IN',
    cls: 'bg-nv-positive/15 text-nv-positive border-nv-positive/35',
    icon: <TrendingUp className="w-3 h-3" />,
  },
  PROMOTED: {
    label: 'PROMOTED',
    cls: 'bg-sky-500/15 text-nv-info border-sky-500/35',
    icon: <ArrowRight className="w-3 h-3" />,
  },
  GRADUATED: {
    label: 'GRADUATED',
    cls: 'bg-amber-500/15 text-nv-warn border-amber-500/40',
    icon: <Award className="w-3 h-3" />,
  },
  DROPPED: {
    label: 'DROPPED',
    cls: 'bg-nv-negative/15 text-nv-negative border-nv-negative/35',
    icon: <TrendingDown className="w-3 h-3" />,
  },
};

export const PlaybookPulsePanel: React.FC<PlaybookPulsePanelProps> = ({
  stocks,
  savedScreens,
  snapshots,
  isBackfilling,
  onCaptureToday,
  onRunBackfill,
  onInspectStock,
  onOpenChart,
  onSendToChartsWatchlist,
}) => {
  const sortedSnapshots = useMemo(
    () => [...snapshots].sort((a, b) => a.date.localeCompare(b.date)),
    [snapshots]
  );

  const [compareMode, setCompareMode] = useState<'LATEST' | 'TIMELINE' | 'CUSTOM'>('LATEST');
  const [fromDate, setFromDate] = useState<string>('');
  const [toDate, setToDate] = useState<string>('');
  const [listFilter, setListFilter] = useState<string>('ALL');
  const [fnoOnly, setFnoOnly] = useState(false);
  const [eventFilter, setEventFilter] = useState<WatchlistDiffEventType | 'ALL'>('ALL');
  const [kindFilter, setKindFilter] = useState<'ALL' | 'PLAYBOOK' | 'SAVED_SCREEN'>('ALL');

  const resolvedFromDate = useMemo(() => {
    if (sortedSnapshots.length < 2) return '';
    if (compareMode === 'CUSTOM' && fromDate) return fromDate;
    return sortedSnapshots[sortedSnapshots.length - 2].date;
  }, [compareMode, fromDate, sortedSnapshots]);

  const resolvedToDate = useMemo(() => {
    if (sortedSnapshots.length < 2) return '';
    if (compareMode === 'CUSTOM' && toDate) return toDate;
    return sortedSnapshots[sortedSnapshots.length - 1].date;
  }, [compareMode, toDate, sortedSnapshots]);

  const rawEvents = useMemo<WatchlistDiffEvent[]>(() => {
    if (sortedSnapshots.length < 2) return [];
    if (compareMode === 'TIMELINE') {
      return computeWatchlistDiffs({
        snapshots: sortedSnapshots,
        currentStocks: stocks,
      });
    }
    return computeWatchlistDiffs({
      snapshots: sortedSnapshots,
      currentStocks: stocks,
      fromDate: resolvedFromDate,
      toDate: resolvedToDate,
    });
  }, [compareMode, resolvedFromDate, resolvedToDate, sortedSnapshots, stocks]);

  // Deduplicate PLAYBOOK_ALL vs PLAYBOOK_FNO cleanly:
  // When fnoOnly=true -> use PLAYBOOK_FNO (plus saved screens restricted to F&O stocks)
  // When fnoOnly=false -> use PLAYBOOK_ALL + SAVED_SCREEN (unless user specifically selected __fno list)
  const scopedEvents = useMemo(() => {
    return rawEvents.filter((ev) => {
      if (fnoOnly) {
        if (ev.kind === 'PLAYBOOK_ALL') return false;
        if (ev.kind === 'SAVED_SCREEN' && !isNiftyFnoTicker(ev.ticker)) return false;
      } else {
        if (ev.kind === 'PLAYBOOK_FNO') return false;
      }
      if (kindFilter === 'PLAYBOOK' && ev.kind === 'SAVED_SCREEN') return false;
      if (kindFilter === 'SAVED_SCREEN' && ev.kind !== 'SAVED_SCREEN') return false;
      if (listFilter !== 'ALL') {
        const normalizedId = fnoOnly && !listFilter.startsWith('screen:') ? `${listFilter}__fno` : listFilter;
        if (ev.listId !== normalizedId && ev.listId !== listFilter) return false;
      }
      return true;
    });
  }, [rawEvents, fnoOnly, kindFilter, listFilter]);

  const eventCounts = useMemo(() => {
    const counts = { ALL: scopedEvents.length, NEW_IN: 0, PROMOTED: 0, GRADUATED: 0, DROPPED: 0 };
    for (const ev of scopedEvents) {
      counts[ev.eventType] += 1;
    }
    return counts;
  }, [scopedEvents]);

  const displayedEvents = useMemo(() => {
    if (eventFilter === 'ALL') return scopedEvents;
    return scopedEvents.filter((ev) => ev.eventType === eventFilter);
  }, [scopedEvents, eventFilter]);

  // Per-playbook summary breadth cards
  const playbookSummary = useMemo(() => {
    const byList = new Map<
      string,
      {
        listId: string;
        listName: string;
        inCount: number;
        gradCount: number;
        dropCount: number;
        promoCount: number;
        avgEntryRet: number[];
        avgDropRet: number[];
      }
    >();
    for (const ev of scopedEvents) {
      const baseId = ev.listId.replace(/__fno$/, '');
      const existing = byList.get(baseId) ?? {
        listId: baseId,
        listName: ev.listName.replace(/\s*\(F&O\)$/, ''),
        inCount: 0,
        gradCount: 0,
        dropCount: 0,
        promoCount: 0,
        avgEntryRet: [],
        avgDropRet: [],
      };
      if (ev.eventType === 'NEW_IN') {
        existing.inCount += 1;
        existing.avgEntryRet.push(ev.postEventReturnPct);
      } else if (ev.eventType === 'PROMOTED') {
        existing.promoCount += 1;
        existing.avgEntryRet.push(ev.postEventReturnPct);
      } else if (ev.eventType === 'GRADUATED') {
        existing.gradCount += 1;
        existing.avgEntryRet.push(ev.postEventReturnPct);
      } else {
        existing.dropCount += 1;
        existing.avgDropRet.push(ev.postEventReturnPct);
      }
      byList.set(baseId, existing);
    }
    return Array.from(byList.values())
      .sort((a, b) => b.inCount + b.promoCount + b.gradCount - (a.inCount + a.promoCount + a.gradCount))
      .slice(0, 8);
  }, [scopedEvents]);

  const freshEntryTickers = useMemo(() => {
    return Array.from(
      new Set(
        displayedEvents
          .filter((e) => e.eventType === 'NEW_IN' || e.eventType === 'PROMOTED' || e.eventType === 'GRADUATED')
          .map((e) => e.ticker)
      )
    );
  }, [displayedEvents]);

  // Multi-day churn velocity across all captured snapshot transitions
  const dailyChurnSeries = useMemo(() => {
    if (sortedSnapshots.length < 2) return [];
    const allTimeline = computeWatchlistDiffs({
      snapshots: sortedSnapshots,
      currentStocks: stocks,
    }).filter((ev) => {
      if (fnoOnly) {
        if (ev.kind === 'PLAYBOOK_ALL') return false;
        if (ev.kind === 'SAVED_SCREEN' && !isNiftyFnoTicker(ev.ticker)) return false;
      } else if (ev.kind === 'PLAYBOOK_FNO') {
        return false;
      }
      if (kindFilter === 'PLAYBOOK' && ev.kind === 'SAVED_SCREEN') return false;
      if (kindFilter === 'SAVED_SCREEN' && ev.kind !== 'SAVED_SCREEN') return false;
      if (listFilter !== 'ALL') {
        const normalizedId =
          fnoOnly && !listFilter.startsWith('screen:') ? `${listFilter}__fno` : listFilter;
        if (ev.listId !== normalizedId && ev.listId !== listFilter) return false;
      }
      return true;
    });

    const byDate = new Map<
      string,
      { date: string; dateLabel: string; entries: number; graduated: number; dropped: number }
    >();
    for (const snap of sortedSnapshots.slice(1)) {
      byDate.set(snap.date, {
        date: snap.date,
        dateLabel: snap.date.slice(5),
        entries: 0,
        graduated: 0,
        dropped: 0,
      });
    }
    for (const ev of allTimeline) {
      const bucket = byDate.get(ev.date) ?? {
        date: ev.date,
        dateLabel: ev.date.slice(5),
        entries: 0,
        graduated: 0,
        dropped: 0,
      };
      if (ev.eventType === 'NEW_IN' || ev.eventType === 'PROMOTED') {
        bucket.entries += 1;
      } else if (ev.eventType === 'GRADUATED') {
        bucket.graduated += 1;
      } else {
        bucket.dropped += 1;
      }
      byDate.set(ev.date, bucket);
    }
    return Array.from(byDate.values()).sort((a, b) => a.date.localeCompare(b.date));
  }, [sortedSnapshots, stocks, fnoOnly, kindFilter, listFilter]);

  const playbookReturnSeries = useMemo(() => {
    return playbookSummary
      .map((card) => {
        const entryAvg =
          card.avgEntryRet.length > 0
            ? card.avgEntryRet.reduce((a, b) => a + b, 0) / card.avgEntryRet.length
            : 0;
        const dropAvg =
          card.avgDropRet.length > 0
            ? card.avgDropRet.reduce((a, b) => a + b, 0) / card.avgDropRet.length
            : 0;
        const shortLabel =
          card.listName.length > 16 ? `${card.listName.slice(0, 15)}…` : card.listName;
        return {
          name: shortLabel,
          fullName: card.listName,
          entryAvg: Number(entryAvg.toFixed(2)),
          dropAvg: Number(dropAvg.toFixed(2)),
          entryCount: card.inCount + card.promoCount + card.gradCount,
          dropCount: card.dropCount,
        };
      })
      .slice(0, 6);
  }, [playbookSummary]);

  return (
    <div className="space-y-4">
      {/* Header & Controls Card */}
      <div className="bg-nv-surface border border-nv-border rounded-lg p-3.5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div>
            <div className="flex items-center gap-2">
              <Flame className="w-4 h-4 text-nv-accent" />
              <h3 className="text-xs font-bold uppercase tracking-wider text-nv-ink">
                Dynamic Watchlist Entries, Graduations &amp; Drops
              </h3>
              <span className="num px-1.5 py-0.5 text-[11px] font-mono rounded bg-nv-canvas border border-nv-border text-nv-ink-muted">
                {sortedSnapshots.length} Daily Snapshots
              </span>
            </div>
            <p className="text-[11px] text-nv-ink-muted mt-0.5">
              Tracks every stock entering, graduating past upper M caps, migrating across playbooks, or dropping out of all 14 Smart Strategy Playbooks &amp; Saved Custom Screens.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={onCaptureToday}
              title="Capture or refresh today's full Live VGM + Saved Screen snapshot"
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-medium bg-nv-canvas hover:bg-nv-surface-hover border border-nv-border text-nv-ink rounded cursor-pointer"
            >
              <Camera className="w-3.5 h-3.5 text-nv-accent" />
              Capture Today
            </button>
            <button
              type="button"
              disabled={isBackfilling}
              onClick={onRunBackfill}
              title="Reconstruct last 5 NSE trading days using real historical Yahoo Finance daily OHLCV bars & DMAs"
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-medium bg-nv-canvas hover:bg-nv-surface-hover border border-nv-border text-nv-ink rounded cursor-pointer disabled:opacity-50"
            >
              {isBackfilling ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin text-nv-accent" />
              ) : (
                <History className="w-3.5 h-3.5 text-nv-info" />
              )}
              {isBackfilling ? 'Backfilling 5D...' : '5D Tech Backfill'}
            </button>
            {onSendToChartsWatchlist && freshEntryTickers.length > 0 && (
              <button
                type="button"
                onClick={() =>
                  onSendToChartsWatchlist(
                    `Pulse Signals (${freshEntryTickers.length})`,
                    freshEntryTickers.slice(0, 60)
                  )
                }
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-semibold bg-nv-accent/15 hover:bg-nv-accent/25 border border-nv-accent/45 text-nv-accent rounded cursor-pointer"
              >
                <CandlestickChart className="w-3.5 h-3.5" />
                Flip {freshEntryTickers.length} Signals in Charts
              </button>
            )}
          </div>
        </div>

        {/* Snapshot Date Pills */}
        {sortedSnapshots.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
            <span className="uppercase tracking-wider text-nv-ink-subtle font-semibold mr-1">
              Captured Dates:
            </span>
            {sortedSnapshots.map((s) => (
              <span
                key={s.date}
                title={
                  s.source === 'LIVE_VGM'
                    ? `Full Live VGM + Saved Screen Snapshot captured ${s.capturedAtIso}`
                    : `Price / 50D / 200D Momentum Backfill from daily OHLCV bars`
                }
                className={`num inline-flex items-center gap-1 px-2 py-0.5 rounded border font-mono ${
                  s.source === 'LIVE_VGM'
                    ? 'bg-nv-positive/10 text-nv-positive border-nv-positive/30'
                    : 'bg-nv-canvas text-nv-ink-muted border-nv-border'
                }`}
              >
                <span>{s.date}</span>
                <span className="text-[11px] opacity-80">
                  {s.source === 'LIVE_VGM' ? 'LIVE' : '5D TECH'}
                </span>
              </span>
            ))}
          </div>
        )}

        {/* Filter Controls */}
        <div className="pt-2 border-t border-nv-border flex flex-wrap items-center justify-between gap-2 text-[11px]">
          <div className="flex flex-wrap items-center gap-1.5">
            {(['LATEST', 'TIMELINE', 'CUSTOM'] as const).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setCompareMode(m)}
                className={`px-2 py-1 rounded border font-medium cursor-pointer ${
                  compareMode === m
                    ? 'bg-nv-primary text-nv-on-primary border-nv-primary'
                    : 'bg-nv-canvas text-nv-ink-2 border-nv-border hover:text-nv-ink'
                }`}
              >
                {m === 'LATEST'
                  ? resolvedFromDate && resolvedToDate
                    ? `Latest (${resolvedFromDate.slice(5)} → ${resolvedToDate.slice(5)})`
                    : 'Latest Diff'
                  : m === 'TIMELINE'
                  ? 'All 5D Transitions'
                  : 'Compare Dates'}
              </button>
            ))}

            {compareMode === 'CUSTOM' && sortedSnapshots.length >= 2 && (
              <div className="inline-flex items-center gap-1 ml-1">
                <select
                  value={resolvedFromDate}
                  onChange={(e) => setFromDate(e.target.value)}
                  className="h-7 px-2 bg-nv-canvas border border-nv-border rounded text-[11px] font-mono text-nv-ink"
                >
                  {sortedSnapshots.slice(0, -1).map((s) => (
                    <option key={s.date} value={s.date}>
                      {s.date}
                    </option>
                  ))}
                </select>
                <span className="text-nv-ink-subtle">→</span>
                <select
                  value={resolvedToDate}
                  onChange={(e) => setToDate(e.target.value)}
                  className="h-7 px-2 bg-nv-canvas border border-nv-border rounded text-[11px] font-mono text-nv-ink"
                >
                  {sortedSnapshots.slice(1).map((s) => (
                    <option key={s.date} value={s.date}>
                      {s.date}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <select
              value={kindFilter}
              onChange={(e) => setKindFilter(e.target.value as 'ALL' | 'PLAYBOOK' | 'SAVED_SCREEN')}
              className="h-7 px-2 bg-nv-canvas border border-nv-border rounded text-[11px] text-nv-ink"
            >
              <option value="ALL">All Lists (Playbooks + Saved)</option>
              <option value="PLAYBOOK">{STRATEGY_PLAYBOOKS.length} Strategy Playbooks</option>
              <option value="SAVED_SCREEN">Saved Custom Screens ({savedScreens.length})</option>
            </select>

            <select
              value={listFilter}
              onChange={(e) => setListFilter(e.target.value)}
              className="h-7 px-2 bg-nv-canvas border border-nv-border rounded text-[11px] text-nv-ink max-w-[230px]"
            >
              <option value="ALL">All Playbooks &amp; Saved Screens</option>
              <optgroup label="Bullish Smart Strategy Playbooks">
                {STRATEGY_PLAYBOOKS.filter((pb) => pb.direction === 'BULLISH').map((pb) => (
                  <option key={pb.id} value={pb.id}>
                    {pb.shortName}
                  </option>
                ))}
              </optgroup>
              <optgroup label="Bearish / Short Strategy Playbooks">
                {STRATEGY_PLAYBOOKS.filter((pb) => pb.direction === 'BEARISH').map((pb) => (
                  <option key={pb.id} value={pb.id}>
                    ↓ {pb.shortName}
                  </option>
                ))}
              </optgroup>
              {savedScreens.length > 0 && (
                <optgroup label="Your Saved Custom Screens">
                  {savedScreens.map((scr) => (
                    <option key={scr.id} value={`screen:${scr.id}`}>
                      {scr.name}
                    </option>
                  ))}
                </optgroup>
              )}
            </select>

            <button
              type="button"
              onClick={() => setFnoOnly((v) => !v)}
              className={`h-7 px-2.5 rounded border font-semibold cursor-pointer transition-colors ${
                fnoOnly
                  ? 'bg-nv-accent/20 text-nv-accent border-nv-accent/50'
                  : 'bg-nv-canvas text-nv-ink-muted border-nv-border hover:text-nv-ink'
              }`}
            >
              F&amp;O Only {fnoOnly ? '✓' : ''}
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-1">
            {(
              [
                { id: 'ALL', label: `All (${eventCounts.ALL})` },
                { id: 'NEW_IN', label: `New In (${eventCounts.NEW_IN})` },
                { id: 'PROMOTED', label: `Promoted (${eventCounts.PROMOTED})` },
                { id: 'GRADUATED', label: `Graduated (${eventCounts.GRADUATED})` },
                { id: 'DROPPED', label: `Dropped (${eventCounts.DROPPED})` },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setEventFilter(tab.id)}
                className={`px-2 py-1 rounded border text-[11px] font-semibold cursor-pointer ${
                  eventFilter === tab.id
                    ? 'bg-nv-accent/15 text-nv-accent border-nv-accent/45'
                    : 'bg-nv-canvas text-nv-ink-muted border-nv-border hover:text-nv-ink'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Playbook Pulse Visual Analytics */}
      {sortedSnapshots.length >= 2 && (dailyChurnSeries.length > 0 || playbookReturnSeries.length > 0) && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3" data-testid="pulse-charts-row">
          {/* Chart 1: Daily Watchlist Churn Velocity */}
          <div className="bg-nv-surface border border-nv-border rounded-lg p-3.5">
            <div className="flex items-center justify-between gap-2 mb-2.5">
              <div>
                <h4 className="text-[13px] font-semibold text-nv-ink font-display">
                  Daily Watchlist Churn Velocity
                </h4>
                <p className="text-[11px] text-nv-ink-muted">
                  Entries, graduations, and drops per captured trading day
                </p>
              </div>
              <span className="num text-[11px] font-mono text-nv-ink-subtle">
                {dailyChurnSeries.length} transitions
              </span>
            </div>
            <div className="h-[195px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={dailyChurnSeries} margin={{ top: 6, right: 8, left: -12, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--nv-chart-grid)" vertical={false} />
                  <XAxis
                    dataKey="dateLabel"
                    tick={{ fill: 'var(--nv-chart-axis)', fontSize: 10.5, fontFamily: 'JetBrains Mono' }}
                    axisLine={{ stroke: 'var(--nv-chart-grid)' }}
                    tickLine={false}
                  />
                  <YAxis
                    allowDecimals={false}
                    tick={{ fill: 'var(--nv-chart-axis)', fontSize: 10.5, fontFamily: 'JetBrains Mono' }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: 'var(--nv-chart-tooltip-bg)',
                      borderColor: 'var(--nv-chart-tooltip-border)',
                      borderRadius: 6,
                      fontSize: 11,
                      fontFamily: 'JetBrains Mono, monospace',
                    }}
                  />
                  <Legend
                    wrapperStyle={{ fontSize: 10.5, fontFamily: 'Plus Jakarta Sans, sans-serif' }}
                  />
                  <Bar
                    dataKey="entries"
                    name="Entries (+New/Promo)"
                    stackId="churn"
                    fill="#10B981"
                    radius={[0, 0, 0, 0]}
                    maxBarSize={34}
                  />
                  <Bar
                    dataKey="graduated"
                    name="Graduated (★)"
                    stackId="churn"
                    fill="#F59E0B"
                    radius={[3, 3, 0, 0]}
                    maxBarSize={34}
                  />
                  <Bar
                    dataKey="dropped"
                    name="Dropped (-Out)"
                    fill="#EF4444"
                    radius={[3, 3, 0, 0]}
                    maxBarSize={34}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Chart 2: Playbook Signal Alpha (Avg Post-Event Return %) */}
          <div className="bg-nv-surface border border-nv-border rounded-lg p-3.5">
            <div className="flex items-center justify-between gap-2 mb-2.5">
              <div>
                <h4 className="text-[13px] font-semibold text-nv-ink font-display">
                  Signal Return Since Event (%)
                </h4>
                <p className="text-[11px] text-nv-ink-muted">
                  Average post-signal price change: Entries/Graduations vs. Drops
                </p>
              </div>
              <span className="num text-[11px] font-mono text-nv-ink-subtle">
                Top {playbookReturnSeries.length} lists
              </span>
            </div>
            {playbookReturnSeries.length === 0 ? (
              <div className="h-[195px] flex items-center justify-center text-[11px] text-nv-ink-muted">
                No playbook events in active window.
              </div>
            ) : (
              <div className="h-[195px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={playbookReturnSeries}
                    margin={{ top: 6, right: 8, left: -12, bottom: 0 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="var(--nv-chart-grid)" vertical={false} />
                    <XAxis
                      dataKey="name"
                      tick={{ fill: 'var(--nv-chart-axis)', fontSize: 9.5, fontFamily: 'JetBrains Mono' }}
                      axisLine={{ stroke: 'var(--nv-chart-grid)' }}
                      tickLine={false}
                      interval={0}
                    />
                    <YAxis
                      tick={{ fill: 'var(--nv-chart-axis)', fontSize: 10.5, fontFamily: 'JetBrains Mono' }}
                      axisLine={false}
                      tickLine={false}
                      tickFormatter={(v) => `${v}%`}
                    />
                    <ReferenceLine y={0} stroke="var(--nv-border-strong)" />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: 'var(--nv-chart-tooltip-bg)',
                        borderColor: 'var(--nv-chart-tooltip-border)',
                        borderRadius: 6,
                        fontSize: 11,
                        fontFamily: 'JetBrains Mono, monospace',
                      }}
                      formatter={(val, name) => [`${Number(val) >= 0 ? '+' : ''}${Number(val).toFixed(2)}%`, String(name)]}
                    />
                    <Legend
                      wrapperStyle={{ fontSize: 10.5, fontFamily: 'Plus Jakarta Sans, sans-serif' }}
                    />
                    <Bar
                      dataKey="entryAvg"
                      name="Avg Entry / Grad %"
                      fill="#10B981"
                      radius={[3, 3, 0, 0]}
                      maxBarSize={24}
                    />
                    <Bar
                      dataKey="dropAvg"
                      name="Avg Dropped %"
                      fill="#EF4444"
                      radius={[3, 3, 0, 0]}
                      maxBarSize={24}
                    />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Playbook Breadth Flow Cards */}
      {playbookSummary.length > 0 && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
          {playbookSummary.map((card) => {
            const avgEntry =
              card.avgEntryRet.length > 0
                ? card.avgEntryRet.reduce((a, b) => a + b, 0) / card.avgEntryRet.length
                : null;
            return (
              <button
                key={card.listId}
                type="button"
                onClick={() =>
                  setListFilter((prev) => (prev === card.listId ? 'ALL' : card.listId))
                }
                className={`text-left p-2.5 rounded-lg border transition-colors cursor-pointer ${
                  listFilter === card.listId
                    ? 'bg-nv-accent/10 border-nv-accent/50'
                    : 'bg-nv-surface border-nv-border hover:border-nv-border-strong'
                }`}
              >
                <div className="text-[11px] font-semibold text-nv-ink truncate">
                  {card.listName}
                </div>
                <div className="flex items-center justify-between gap-2 mt-1.5 text-[11px] num">
                  <div className="flex items-center gap-1.5">
                    {card.inCount + card.promoCount > 0 && (
                      <span className="text-nv-positive font-semibold">
                        +{card.inCount + card.promoCount} In
                      </span>
                    )}
                    {card.gradCount > 0 && (
                      <span className="text-nv-warn font-semibold">
                        ★{card.gradCount} Grad
                      </span>
                    )}
                    {card.dropCount > 0 && (
                      <span className="text-nv-negative font-semibold">
                        -{card.dropCount} Out
                      </span>
                    )}
                  </div>
                  {avgEntry !== null && (
                    <span
                      className={`font-mono font-semibold ${
                        avgEntry >= 0 ? 'text-nv-positive' : 'text-nv-negative'
                      }`}
                      title="Average price return since signal date across entries/graduations"
                    >
                      {formatSignedPct(avgEntry, 1)}
                    </span>
                  )}
                </div>
              </button>
            );
          })}
        </div>
      )}

      {/* Activity Ledger Table */}
      <div className="bg-nv-surface border border-nv-border rounded-lg overflow-hidden">
        {sortedSnapshots.length < 2 ? (
          <div className="p-8 text-center space-y-2">
            <Sparkles className="w-6 h-6 text-nv-accent mx-auto" />
            <div className="text-xs font-semibold text-nv-ink">
              {isBackfilling
                ? 'Reconstructing 5 trading days of Watchlist transitions from live OHLCV bars...'
                : 'Need at least 2 daily snapshots to compute Entries & Drops'}
            </div>
            <p className="text-[11px] text-nv-ink-muted max-w-md mx-auto">
              Today&apos;s snapshot is captured automatically. Click &quot;5D Tech Backfill&quot; to bootstrap the past 5 trading days right now.
            </p>
          </div>
        ) : displayedEvents.length === 0 ? (
          <div className="p-8 text-center text-xs text-nv-ink-muted">
            No stock entries, graduations, or drops match the active Pulse filters for this date window.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-xs">
              <thead>
                <tr className="bg-nv-chrome border-b border-nv-border text-[11px] uppercase tracking-wider text-nv-ink-subtle">
                  <th className="text-left px-3 py-2 font-semibold">Date</th>
                  <th className="text-left px-2 py-2 font-semibold">Event</th>
                  <th className="text-left px-2 py-2 font-semibold">Ticker</th>
                  <th className="text-left px-2 py-2 font-semibold">Dynamic Watchlist</th>
                  <th className="text-left px-2 py-2 font-semibold">Trigger / Drop Diagnosis</th>
                  <th className="text-right px-2 py-2 font-semibold">V · G · M</th>
                  <th className="text-right px-2 py-2 font-semibold">Signal CMP</th>
                  <th className="text-right px-2 py-2 font-semibold">Live CMP</th>
                  <th className="text-right px-2 py-2 font-semibold">Since Event</th>
                  <th className="text-right px-3 py-2 font-semibold">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-nv-border/50">
                {displayedEvents.slice(0, 180).map((ev) => {
                  const badge = EVENT_BADGE[ev.eventType];
                  const m = ev.currMember ?? ev.prevMember;
                  return (
                    <tr
                      key={ev.id}
                      onClick={() => onInspectStock(ev.ticker)}
                      className="hover:bg-nv-surface-hover/80 transition-colors cursor-pointer"
                    >
                      <td className="px-3 py-2 whitespace-nowrap">
                        <div className="num font-mono text-[11px] text-nv-ink">{ev.date}</div>
                        <div className="text-[11px] font-mono text-nv-ink-subtle">
                          {ev.source === 'LIVE_VGM' ? 'Live VGM' : '5D Tech Backfill'}
                        </div>
                      </td>
                      <td className="px-2 py-2 whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          <span
                            className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[11px] font-mono font-semibold ${badge.cls}`}
                          >
                            {badge.icon}
                            {badge.label}
                          </span>
                          {ev.isReentry && (
                            <span
                              title={`Re-entered after ${ev.reentryGapDays ?? 1} trading day(s) out`}
                              className="px-1 py-0.5 rounded bg-nv-canvas border border-nv-border text-[11px] font-mono text-nv-ink-muted"
                            >
                              RE ({ev.reentryGapDays ?? 1}d)
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-2 py-2 whitespace-nowrap">
                        <div className="flex items-center gap-1">
                          <span className="font-mono font-semibold text-nv-ink">{ev.ticker}</span>
                          {isNiftyFnoTicker(ev.ticker) && (
                            <span className="px-1 py-0 text-[11px] font-mono rounded bg-nv-canvas border border-nv-border text-nv-ink-subtle">
                              F&amp;O
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-nv-ink-muted truncate max-w-[115px]">
                          {ev.sector}
                        </div>
                      </td>
                      <td className="px-2 py-2">
                        <div className="font-medium text-nv-ink truncate max-w-[190px]">
                          {ev.listName}
                        </div>
                        {ev.fromListName && (
                          <div className="text-[11px] text-nv-info truncate max-w-[190px]">
                            from {ev.fromListName}
                          </div>
                        )}
                      </td>
                      <td className="px-2 py-2 text-[11px] text-nv-ink-2 max-w-[230px]">
                        <span className="line-clamp-2">{ev.reason}</span>
                      </td>
                      <td className="num text-right px-2 py-2 font-mono text-[11px] text-nv-ink-2 whitespace-nowrap">
                        {m
                          ? `${m.v !== null ? m.v.toFixed(0) : '—'} · ${
                              m.g !== null ? m.g.toFixed(0) : '—'
                            } · ${m.m !== null ? m.m.toFixed(0) : '—'}`
                          : '—'}
                      </td>
                      <td className="num text-right px-2 py-2 text-nv-ink-2 whitespace-nowrap">
                        {ev.entryCmp > 0 ? formatInr(ev.entryCmp) : '—'}
                      </td>
                      <td className="num text-right px-2 py-2 font-semibold text-nv-ink whitespace-nowrap">
                        {ev.currentCmp > 0 ? formatInr(ev.currentCmp) : '—'}
                      </td>
                      <td
                        className={`num text-right px-2 py-2 font-semibold whitespace-nowrap ${
                          ev.postEventReturnPct >= 0 ? 'text-nv-positive' : 'text-nv-negative'
                        }`}
                      >
                        {formatSignedPct(ev.postEventReturnPct, 2)}
                      </td>
                      <td className="px-3 py-2 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onInspectStock(ev.ticker);
                            }}
                            title={`Inspect ${ev.ticker}`}
                            className="p-1 text-nv-ink-2 bg-nv-canvas hover:bg-nv-surface-hover border border-nv-border rounded cursor-pointer"
                          >
                            <Eye className="w-3.5 h-3.5" />
                          </button>
                          {onOpenChart && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onOpenChart(ev.ticker);
                              }}
                              title={`Open ${ev.ticker} in Charts Terminal`}
                              className="p-1 text-nv-ink-2 bg-nv-canvas hover:bg-nv-surface-hover border border-nv-border rounded cursor-pointer"
                            >
                              <CandlestickChart className="w-3.5 h-3.5 text-nv-accent" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
