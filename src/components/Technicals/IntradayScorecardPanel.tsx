import React, { useMemo, useState } from 'react';
import {
  Calculator,
  CandlestickChart,
  Eye,
  Search,
  ShieldCheck,
} from 'lucide-react';
import { formatInr, formatSignedPct } from '../../utils/analytics';
import {
  computePositionSize,
  summarizeSignalReturns,
  type IntradayScorecardSummary,
  type IntradaySignalRecord,
  type IntradayStrategyId,
} from '../../utils/intradayScorecardEngine';

interface IntradayScorecardPanelProps {
  signals: IntradaySignalRecord[];
  summary: IntradayScorecardSummary;
  onInspectStock: (ticker: string) => void;
  onOpenChart?: (ticker: string) => void;
}

const STRATEGY_TABS: { id: 'ALL' | IntradayStrategyId; label: string }[] = [
  { id: 'ALL', label: 'All Signals' },
  { id: 'ORB_BREAKOUT', label: 'ORB Breakout' },
  { id: 'VWAP_MOMENTUM', label: 'VWAP Momentum' },
  { id: 'GFS_PULLBACK', label: 'GFS 20-EMA Bounce' },
  { id: 'NR7_SQUEEZE', label: 'NR7 / BB Squeeze' },
  { id: 'INTRADAY_BREAKDOWN', label: 'VWAP Breakdown' },
];

const RISK_BUDGET_PRESETS = [5000, 10000, 25000, 50000];

export const IntradayScorecardPanel: React.FC<IntradayScorecardPanelProps> = ({
  signals,
  summary,
  onInspectStock,
  onOpenChart,
}) => {
  const [strategyFilter, setStrategyFilter] = useState<'ALL' | IntradayStrategyId>('ALL');
  const [directionFilter, setDirectionFilter] = useState<'ALL' | 'LONG' | 'SHORT'>('ALL');
  const [gapFilter, setGapFilter] = useState<'ALL' | 'GAP_UP_HELD' | 'GAP_DOWN_HELD' | 'HIGH_RVOL'>('ALL');
  const [fnoOnly, setFnoOnly] = useState<boolean>(false);
  const [cleanInstOnly, setCleanInstOnly] = useState<boolean>(false);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [selectedTicker, setSelectedTicker] = useState<string>(signals[0]?.ticker ?? '');
  const [riskBudgetInr, setRiskBudgetInr] = useState<number>(10000);

  const filteredSignals = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return signals.filter((s) => {
      if (strategyFilter !== 'ALL' && s.strategy !== strategyFilter) return false;
      if (directionFilter !== 'ALL' && s.direction !== directionFilter) return false;
      if (gapFilter === 'GAP_UP_HELD' && s.gapSetupType !== 'GAP_UP_HELD' && s.gapSetupType !== 'PDH_BREAK') return false;
      if (gapFilter === 'GAP_DOWN_HELD' && s.gapSetupType !== 'GAP_DOWN_HELD' && s.gapSetupType !== 'PDL_BREAK') return false;
      if (gapFilter === 'HIGH_RVOL' && s.timeNormalizedRvol < 1.5) return false;
      if (fnoOnly && !s.isFno) return false;
      if (cleanInstOnly && !s.isInstitutionalClean) return false;
      if (
        q &&
        !s.ticker.toLowerCase().includes(q) &&
        !s.name.toLowerCase().includes(q) &&
        !s.sector.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [signals, strategyFilter, directionFilter, gapFilter, fnoOnly, cleanInstOnly, searchQuery]);

  const isFiltered =
    strategyFilter !== 'ALL' ||
    directionFilter !== 'ALL' ||
    gapFilter !== 'ALL' ||
    fnoOnly ||
    cleanInstOnly ||
    searchQuery.trim().length > 0;

  const filteredReturnStats = useMemo(
    () => summarizeSignalReturns(filteredSignals),
    [filteredSignals]
  );

  const activeSignal = useMemo(
    () =>
      filteredSignals.find((s) => s.ticker === selectedTicker) ??
      filteredSignals[0] ??
      signals[0] ??
      null,
    [filteredSignals, signals, selectedTicker]
  );

  const sizing = useMemo(() => {
    if (!activeSignal) return null;
    return computePositionSize(riskBudgetInr, activeSignal.entryPrice, activeSignal.stopLoss);
  }, [activeSignal, riskBudgetInr]);

  return (
    <div className="space-y-3.5" data-testid="intraday-scorecard-panel">
      {/* Honest Snapshot Disclosure Banner */}
      <div className="rounded-lg border border-sky-500/30 bg-sky-500/10 px-3 py-2 text-[11px] text-sky-700 dark:text-sky-200 flex flex-wrap items-center justify-between gap-2">
        <span>
          <strong>Quote Snapshot Mode:</strong> Levels &amp; returns are computed strictly from real loaded CMP/OHLC quotes (no synthetic variance or fake timestamps). VWAP shown is estimated typical price <code>(H+L+2C)/4</code>.
        </span>
        <span className="text-[10.5px] opacity-85">
          For candle-exact timestamps &amp; backtested P&amp;L → <strong>Edge Desk → Quant Journal</strong>
        </span>
      </div>

      {/* 1. Live Session Scorecard Strip (including Cumulative & Avg Return) */}
      <div className="grid grid-cols-2 lg:grid-cols-6 gap-2.5">
        <div className="bg-nv-surface border border-nv-border rounded-lg px-3 py-2.5">
          <div className="text-[10px] uppercase tracking-wider text-nv-ink-muted font-medium">
            Active Signals
          </div>
          <div className="mt-1 flex items-baseline justify-between gap-1.5">
            <span className="num font-mono text-lg font-bold text-nv-ink">
              {summary.totalSignals}
            </span>
            <span className="num font-mono text-[10.5px] text-nv-ink-muted">
              <strong className="text-nv-positive">{summary.longCount}L</strong> /{' '}
              <strong className="text-nv-negative">{summary.shortCount}S</strong>
            </span>
          </div>
        </div>

        <div
          className="bg-nv-surface border border-nv-border rounded-lg px-3 py-2.5"
          data-testid="scorecard-cumulative-return-card"
        >
          <div className="text-[10px] uppercase tracking-wider text-nv-ink-muted font-medium">
            {isFiltered ? 'Filtered Cum. Ret' : 'Cumulative Return'}
          </div>
          <div className="mt-1 flex items-baseline justify-between gap-1.5">
            <span
              data-testid="scorecard-cumulative-return-value"
              className={`num font-mono text-lg font-bold ${
                filteredReturnStats.cumulativeReturnPct >= 0
                  ? 'text-nv-positive'
                  : 'text-nv-negative'
              }`}
            >
              {filteredReturnStats.cumulativeReturnPct >= 0 ? '+' : ''}
              {filteredReturnStats.cumulativeReturnPct.toFixed(1)}%
            </span>
            <span className="num font-mono text-[10.5px] text-nv-ink-muted whitespace-nowrap">
              {filteredReturnStats.avgReturnPerSignalPct >= 0 ? '+' : ''}
              {filteredReturnStats.avgReturnPerSignalPct.toFixed(2)}%/sig
            </span>
          </div>
        </div>

        <div className="bg-nv-surface border border-nv-border rounded-lg px-3 py-2.5">
          <div className="text-[10px] uppercase tracking-wider text-nv-ink-muted font-medium">
            Profit / Hit Rate
          </div>
          <div className="mt-1 flex items-baseline justify-between gap-1.5">
            <span className="num font-mono text-lg font-bold text-nv-positive">
              {summary.winOrProfitRatePct.toFixed(1)}%
            </span>
            <span className="num font-mono text-[10.5px] text-nv-ink-muted whitespace-nowrap">
              {summary.targetHitCount} T1 · {summary.runningProfitCount} +R
            </span>
          </div>
        </div>

        <div className="bg-nv-surface border border-nv-border rounded-lg px-3 py-2.5">
          <div className="text-[10px] uppercase tracking-wider text-nv-ink-muted font-medium">
            Avg Live R
          </div>
          <div className="mt-1 flex items-baseline justify-between gap-1.5">
            <span
              className={`num font-mono text-lg font-bold ${
                filteredReturnStats.avgLiveRMultiple >= 0
                  ? 'text-nv-positive'
                  : 'text-nv-negative'
              }`}
            >
              {filteredReturnStats.avgLiveRMultiple >= 0 ? '+' : ''}
              {filteredReturnStats.avgLiveRMultiple.toFixed(2)}R
            </span>
            <span className="text-[10.5px] text-nv-ink-muted whitespace-nowrap">
              {filteredReturnStats.triggeredCount} active
            </span>
          </div>
        </div>

        <div className="bg-nv-surface border border-nv-border rounded-lg px-3 py-2.5">
          <div className="text-[10px] uppercase tracking-wider text-nv-ink-muted font-medium">
            High-Conviction
          </div>
          <div className="mt-1 flex items-baseline justify-between gap-1.5">
            <span className="num font-mono text-lg font-bold text-nv-info">
              {summary.highConvictionCount}
            </span>
            <span className="text-[10.5px] text-nv-ink-muted whitespace-nowrap">Score ≥ 76</span>
          </div>
        </div>

        <div className="bg-nv-surface border border-nv-border rounded-lg px-3 py-2.5">
          <div className="text-[10px] uppercase tracking-wider text-nv-ink-muted font-medium">
            Momentum Sector
          </div>
          <div className="mt-1 flex items-baseline justify-between gap-1.5">
            <span className="text-sm font-bold text-nv-ink truncate">
              {summary.topMomentumSector}
            </span>
            <span className="text-[10.5px] text-nv-ink-muted shrink-0">Leader</span>
          </div>
        </div>
      </div>

      {/* 2. Strategy Filter Bar & Intraday Signal Table */}
      <section className="bg-nv-surface border border-nv-border rounded-lg overflow-hidden">
        <div className="px-3.5 py-2.5 border-b border-nv-border space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div
              className="inline-flex flex-wrap items-center gap-1 bg-nv-canvas border border-nv-border rounded-md p-0.5"
              role="tablist"
              aria-label="Intraday Strategy Filters"
            >
              {STRATEGY_TABS.map((tab) => {
                const count =
                  tab.id === 'ALL' ? summary.totalSignals : summary.byStrategy[tab.id];
                const active = strategyFilter === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    data-testid={`intraday-tab-${tab.id.toLowerCase()}`}
                    onClick={() => setStrategyFilter(tab.id)}
                    className={`px-2.5 py-1 text-[11px] font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
                      active
                        ? 'bg-nv-primary text-nv-on-primary font-semibold'
                        : 'text-nv-ink-muted hover:text-nv-ink'
                    }`}
                  >
                    {tab.label} ({count})
                  </button>
                );
              })}
            </div>

            <div className="relative">
              <Search className="w-3.5 h-3.5 text-nv-ink-subtle absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search ticker or sector..."
                aria-label="Search intraday signals"
                className="h-7 w-48 pl-7 pr-2.5 text-[11px] bg-nv-canvas border border-nv-border focus:border-nv-accent rounded text-nv-ink placeholder-nv-ink-subtle focus:outline-none"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {(['ALL', 'LONG', 'SHORT'] as const).map((dir) => (
                <button
                  key={dir}
                  type="button"
                  data-testid={`intraday-dir-${dir.toLowerCase()}`}
                  onClick={() => setDirectionFilter(dir)}
                  className={`px-2.5 py-1 text-[11px] rounded border cursor-pointer whitespace-nowrap transition-colors ${
                    directionFilter === dir
                      ? dir === 'LONG'
                        ? 'bg-nv-positive/15 text-nv-positive border-nv-positive/40 font-semibold'
                        : dir === 'SHORT'
                        ? 'bg-nv-negative/15 text-nv-negative border-nv-negative/40 font-semibold'
                        : 'bg-nv-surface-2 text-nv-ink border-nv-border-strong font-semibold'
                      : 'bg-nv-canvas text-nv-ink-muted border-nv-border hover:text-nv-ink'
                  }`}
                >
                  {dir === 'ALL' ? 'Long & Short' : dir === 'LONG' ? 'Long Only' : 'Short Only'}
                </button>
              ))}

              <button
                type="button"
                data-testid="intraday-fno-only-btn"
                aria-pressed={fnoOnly}
                onClick={() => setFnoOnly((v) => !v)}
                className={`px-2.5 py-1 text-[11px] rounded border cursor-pointer whitespace-nowrap transition-colors ${
                  fnoOnly
                    ? 'bg-nv-info/15 text-nv-info border-nv-info/40 font-semibold'
                    : 'bg-nv-canvas text-nv-ink-muted border-nv-border hover:text-nv-ink'
                }`}
              >
                F&amp;O Liquid Only
              </button>

              <button
                type="button"
                data-testid="intraday-clean-inst-btn"
                aria-pressed={cleanInstOnly}
                onClick={() => setCleanInstOnly((v) => !v)}
                className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11px] rounded border cursor-pointer whitespace-nowrap transition-colors ${
                  cleanInstOnly
                    ? 'bg-nv-positive/15 text-nv-positive border-nv-positive/40 font-semibold'
                    : 'bg-nv-canvas text-nv-ink-muted border-nv-border hover:text-nv-ink'
                }`}
              >
                <ShieldCheck className="w-3 h-3" />
                <span>Inst. Clean (≥3/4)</span>
              </button>

              <select
                value={gapFilter}
                onChange={(e) => setGapFilter(e.target.value as 'ALL' | 'GAP_UP_HELD' | 'GAP_DOWN_HELD' | 'HIGH_RVOL')}
                aria-label="Filter 9:15 AM Gap and Time-Normalized RVOL"
                data-testid="intraday-gap-filter"
                className="h-7 px-2 text-[11px] bg-nv-canvas border border-nv-border rounded text-nv-ink"
              >
                <option value="ALL">9:15 AM: All Intraday</option>
                <option value="GAP_UP_HELD">Gap Up &amp; Held / PDH</option>
                <option value="GAP_DOWN_HELD">Gap Down &amp; Stayed Below</option>
                <option value="HIGH_RVOL">Time-Norm RVol ≥ 1.5x</option>
              </select>
            </div>

            <span className="text-[11px] text-nv-ink-subtle">
              Showing <strong className="num font-mono text-nv-ink">{filteredSignals.length}</strong> setups · Cum. Return{' '}
              <strong
                className={`num font-mono ${
                  filteredReturnStats.cumulativeReturnPct >= 0
                    ? 'text-nv-positive'
                    : 'text-nv-negative'
                }`}
              >
                {filteredReturnStats.cumulativeReturnPct >= 0 ? '+' : ''}
                {filteredReturnStats.cumulativeReturnPct.toFixed(2)}%
              </strong>
            </span>
          </div>
        </div>

        <div className="overflow-x-auto max-h-[460px] overflow-y-auto">
          <table
            className="w-full text-[11.5px] border-collapse"
            data-testid="intraday-scorecard-table"
          >
            <thead className="sticky top-0 z-10 bg-nv-chrome border-b border-nv-border text-[10px] uppercase tracking-wider text-nv-ink-muted">
              <tr>
                <th className="text-left px-2.5 py-2 font-medium">Ticker</th>
                <th className="text-left px-1.5 py-2 font-medium whitespace-nowrap">Entry / Exit Time</th>
                <th className="text-right px-1.5 py-2 font-medium">Entry</th>
                <th className="text-right px-1.5 py-2 font-medium">CMP / 1D</th>
                <th className="text-right px-1.5 py-2 font-medium">Curr. Return</th>
                <th className="text-left px-1.5 py-2 font-medium">Strategy</th>
                <th className="text-left px-1.5 py-2 font-medium">Status</th>
                <th className="text-right px-1.5 py-2 font-medium">Stop / Risk</th>
                <th className="text-right px-1.5 py-2 font-medium">T1 (1.5R)</th>
                <th className="text-right px-1.5 py-2 font-medium">VWAP Δ%</th>
                <th className="text-right px-1.5 py-2 font-medium">RVOL</th>
                <th className="text-left px-1.5 py-2 font-medium">Stage · RS</th>
                <th className="text-right px-1.5 py-2 font-medium">Score</th>
                <th className="text-right px-2.5 py-2 font-medium">Act</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-nv-border/60">
              {filteredSignals.length === 0 ? (
                <tr>
                  <td colSpan={14} className="px-4 py-10 text-center text-xs text-nv-ink-muted">
                    No active intraday signals match your current filters.
                  </td>
                </tr>
              ) : (
                filteredSignals.slice(0, 75).map((sig) => {
                  const isSelected = activeSignal?.ticker === sig.ticker;
                  const isArmedOnly = sig.strategy === 'NR7_SQUEEZE';
                  const statusClass =
                    sig.status === 'TARGET_HIT'
                      ? 'text-nv-positive font-semibold'
                      : sig.status === 'RUNNING_PROFIT'
                      ? 'text-nv-info font-semibold'
                      : sig.status === 'STOPPED'
                      ? 'text-nv-negative font-semibold'
                      : 'text-nv-accent font-medium';

                  return (
                    <tr
                      key={sig.ticker}
                      onClick={() => setSelectedTicker(sig.ticker)}
                      className={`transition-colors cursor-pointer ${
                        isSelected ? 'bg-nv-surface-2' : 'hover:bg-nv-surface-hover/65'
                      }`}
                    >
                      <td className="px-2.5 py-2 whitespace-nowrap">
                        <div className="flex items-center gap-1.5">
                          <span className="font-mono font-bold text-nv-ink">{sig.ticker}</span>
                          {sig.isFno && (
                            <span className="text-[9.5px] font-mono font-semibold text-nv-info">
                              F&amp;O
                            </span>
                          )}
                        </div>
                        <div className="text-[10px] text-nv-ink-subtle truncate max-w-[108px]">
                          {sig.sector}
                        </div>
                      </td>

                      <td className="px-1.5 py-2 whitespace-nowrap">
                        <div className="font-mono text-[11px] text-nv-ink font-semibold">
                          {sig.entryTime}
                        </div>
                        <div className="font-mono text-[10px] text-nv-ink-muted">
                          {sig.exitTime}
                        </div>
                      </td>

                      <td className="px-1.5 py-2 text-right num font-mono text-nv-ink-2 whitespace-nowrap">
                        {formatInr(sig.entryPrice)}
                      </td>

                      <td className="px-1.5 py-2 text-right num font-mono whitespace-nowrap">
                        <div className="font-semibold text-nv-ink">{formatInr(sig.cmp)}</div>
                        <div
                          className={`text-[10px] ${
                            sig.change1dPct >= 0 ? 'text-nv-positive' : 'text-nv-negative'
                          }`}
                        >
                          {formatSignedPct(sig.change1dPct)}
                        </div>
                      </td>

                      <td className="px-1.5 py-2 text-right num font-mono whitespace-nowrap">
                        {isArmedOnly ? (
                          <>
                            <div className="font-medium text-nv-ink-muted">0.00%</div>
                            <div className="text-[10px] text-nv-ink-subtle">Armed</div>
                          </>
                        ) : (
                          <>
                            <div
                              className={`font-bold ${
                                sig.currentReturnPct > 0
                                  ? 'text-nv-positive'
                                  : sig.currentReturnPct < 0
                                  ? 'text-nv-negative'
                                  : 'text-nv-ink-2'
                              }`}
                            >
                              {sig.currentReturnPct >= 0 ? '+' : ''}
                              {sig.currentReturnPct.toFixed(2)}%
                            </div>
                            <div className="text-[10px] text-nv-ink-subtle">
                              {sig.liveRMultiple >= 0 ? '+' : ''}
                              {sig.liveRMultiple.toFixed(2)}R
                            </div>
                          </>
                        )}
                      </td>

                      <td className="px-1.5 py-2 whitespace-nowrap">
                        <div className="font-medium text-nv-ink">{sig.strategyLabel}</div>
                        <div
                          className={`text-[10px] font-mono ${
                            sig.direction === 'LONG' ? 'text-nv-positive' : 'text-nv-negative'
                          }`}
                        >
                          {sig.direction}
                        </div>
                      </td>

                      <td className="px-1.5 py-2 whitespace-nowrap">
                        <span className={`font-mono text-[11px] ${statusClass}`}>
                          {sig.statusLabel}
                        </span>
                      </td>

                      <td className="px-1.5 py-2 text-right num font-mono whitespace-nowrap">
                        <div className="text-nv-negative font-semibold">
                          {formatInr(sig.stopLoss)}
                        </div>
                        <div className="text-[10px] text-nv-ink-subtle">
                          {sig.riskPct.toFixed(1)}% Risk
                        </div>
                      </td>

                      <td className="px-1.5 py-2 text-right num font-mono font-semibold text-nv-positive whitespace-nowrap">
                        {formatInr(sig.target1)}
                      </td>

                      <td className="px-1.5 py-2 text-right num font-mono whitespace-nowrap">
                        <span
                          className={
                            sig.distFromVwapPct >= 0 ? 'text-nv-positive' : 'text-nv-negative'
                          }
                        >
                          {sig.distFromVwapPct >= 0 ? '+' : ''}
                          {sig.distFromVwapPct.toFixed(2)}%
                        </span>
                      </td>

                      <td className="px-1.5 py-2 text-right num font-mono whitespace-nowrap">
                        <div className={sig.timeNormalizedRvol >= 1.5 ? 'text-nv-positive font-semibold' : 'text-nv-ink-2'}>
                          {sig.timeNormalizedRvol.toFixed(1)}×
                        </div>
                        <div className="text-[10px] text-nv-ink-subtle" title={`Gap ${sig.gapPct >= 0 ? '+' : ''}${sig.gapPct}% · Range Pos ${sig.closeInRangePct}%`}>
                          {sig.gapSetupType === 'GAP_UP_HELD'
                            ? 'GapUp✓'
                            : sig.gapSetupType === 'GAP_DOWN_HELD'
                            ? 'GapDn✓'
                            : `Rng ${sig.closeInRangePct}%`}
                        </div>
                      </td>

                      <td className="px-1.5 py-2 whitespace-nowrap font-mono">
                        <div
                          className={`font-bold ${
                            sig.stage === 'STAGE_2'
                              ? 'text-nv-positive'
                              : sig.stage === 'STAGE_1B'
                              ? 'text-nv-info'
                              : sig.stage === 'STAGE_4'
                              ? 'text-nv-negative'
                              : 'text-nv-ink-2'
                          }`}
                        >
                          {sig.stageShortBadge}
                        </div>
                        <div className="text-[10px] text-nv-ink-subtle">RS {sig.rsRating}</div>
                      </td>

                      <td className="px-1.5 py-2 text-right num font-mono font-bold whitespace-nowrap">
                        <span
                          className={
                            sig.confluenceScore >= 76 ? 'text-nv-positive' : 'text-nv-ink'
                          }
                        >
                          {sig.confluenceScore}
                        </span>
                      </td>

                      <td className="px-2.5 py-2 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-0.5">
                          {onOpenChart && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onOpenChart(sig.ticker);
                              }}
                              aria-label={`Open ${sig.ticker} chart`}
                              title="Open in Charts Terminal"
                              className="p-1 rounded text-nv-ink-muted hover:text-nv-accent hover:bg-nv-canvas cursor-pointer"
                            >
                              <CandlestickChart className="w-3.5 h-3.5" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onInspectStock(sig.ticker);
                            }}
                            aria-label={`Inspect ${sig.ticker}`}
                            title="Inspect Full Dossier"
                            className="p-1 rounded text-nv-ink-muted hover:text-nv-ink hover:bg-nv-canvas cursor-pointer"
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
            {filteredSignals.length > 0 && (
              <tfoot
                className="sticky bottom-0 z-10 bg-nv-chrome border-t border-nv-border-strong text-[11px] font-mono"
                data-testid="intraday-cumulative-footer"
              >
                <tr>
                  <td colSpan={3} className="px-2.5 py-2 font-sans font-semibold text-nv-ink">
                    Cumulative Scorecard ({filteredReturnStats.triggeredCount} Triggered /{' '}
                    {filteredSignals.length} Shown)
                  </td>
                  <td className="px-1.5 py-2 text-right num whitespace-nowrap">
                    <div
                      className={`font-bold ${
                        filteredReturnStats.cumulativeReturnPct >= 0
                          ? 'text-nv-positive'
                          : 'text-nv-negative'
                      }`}
                    >
                      {filteredReturnStats.cumulativeReturnPct >= 0 ? '+' : ''}
                      {filteredReturnStats.cumulativeReturnPct.toFixed(2)}%
                    </div>
                    <div className="text-[10px] text-nv-ink-muted">
                      Avg {filteredReturnStats.avgReturnPerSignalPct >= 0 ? '+' : ''}
                      {filteredReturnStats.avgReturnPerSignalPct.toFixed(2)}%
                    </div>
                  </td>
                  <td colSpan={9} className="px-2.5 py-2 text-right text-nv-ink-muted">
                    Avg Live R:{' '}
                    <strong
                      className={
                        filteredReturnStats.avgLiveRMultiple >= 0
                          ? 'text-nv-positive'
                          : 'text-nv-negative'
                      }
                    >
                      {filteredReturnStats.avgLiveRMultiple >= 0 ? '+' : ''}
                      {filteredReturnStats.avgLiveRMultiple.toFixed(2)}R
                    </strong>
                    {isFiltered && (
                      <span className="ml-3 text-nv-ink-subtle">
                        Full Session Cum. Return:{' '}
                        <strong className="text-nv-ink">
                          {summary.cumulativeReturnPct >= 0 ? '+' : ''}
                          {summary.cumulativeReturnPct.toFixed(2)}%
                        </strong>
                      </span>
                    )}
                  </td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </section>

      {/* 3. Interactive Execution Plan & Risk-Based Position Sizer */}
      {activeSignal && sizing && (
        <section
          className="bg-nv-surface border border-nv-border rounded-lg p-4 space-y-3"
          data-testid="intraday-position-sizer"
        >
          <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-nv-border">
            <div>
              <div className="flex items-center gap-2">
                <Calculator className="w-4 h-4 text-nv-accent" />
                <h3 className="text-sm font-semibold text-nv-ink font-display">
                  Execution Plan &amp; Position Sizer — {activeSignal.ticker} ({activeSignal.strategyLabel})
                </h3>
              </div>
              <p className="text-[11px] text-nv-ink-muted mt-0.5">
                {activeSignal.setupReason} · CMP{' '}
                <strong className="num font-mono text-nv-ink">{formatInr(activeSignal.cmp)}</strong> ·
                Curr. Return{' '}
                <strong
                  className={`num font-mono ${
                    activeSignal.currentReturnPct >= 0 ? 'text-nv-positive' : 'text-nv-negative'
                  }`}
                >
                  {activeSignal.currentReturnPct >= 0 ? '+' : ''}
                  {activeSignal.currentReturnPct.toFixed(2)}%
                </strong>{' '}
                · Stage {activeSignal.stageShortBadge} · RS {activeSignal.rsRating} · Inst.{' '}
                {activeSignal.institutionalScore}/4
              </p>
            </div>
            <div className="flex items-center gap-2">
              {onOpenChart && (
                <button
                  type="button"
                  onClick={() => onOpenChart(activeSignal.ticker)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-nv-ink-2 hover:text-nv-ink bg-nv-canvas border border-nv-border rounded cursor-pointer"
                >
                  <CandlestickChart className="w-3.5 h-3.5 text-nv-accent" />
                  <span>Open Chart</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => onInspectStock(activeSignal.ticker)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-nv-primary hover:bg-nv-primary-hover text-nv-on-primary rounded cursor-pointer"
              >
                <span>Inspect Dossier</span>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-center">
            {/* Risk Budget Selector */}
            <div className="lg:col-span-4 space-y-2">
              <div className="text-[11px] font-medium text-nv-ink-muted">
                Risk Per Trade Budget (INR)
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {RISK_BUDGET_PRESETS.map((amt) => (
                  <button
                    key={amt}
                    type="button"
                    data-testid={`risk-budget-${amt}`}
                    onClick={() => setRiskBudgetInr(amt)}
                    className={`px-2.5 py-1 text-[11px] font-mono rounded border cursor-pointer transition-colors ${
                      riskBudgetInr === amt
                        ? 'bg-nv-accent/15 text-nv-accent border-nv-accent/45 font-semibold'
                        : 'bg-nv-canvas text-nv-ink-muted border-nv-border hover:text-nv-ink'
                    }`}
                  >
                    ₹{(amt / 1000).toFixed(0)}k
                  </button>
                ))}
                <input
                  type="number"
                  min={1000}
                  step={1000}
                  value={riskBudgetInr}
                  onChange={(e) => setRiskBudgetInr(Math.max(500, Number(e.target.value) || 0))}
                  aria-label="Custom risk budget INR"
                  className="w-24 h-7 px-2 text-[11px] font-mono bg-nv-canvas border border-nv-border rounded text-nv-ink focus:outline-none focus:border-nv-accent"
                />
              </div>
              <div className="text-[11px] font-mono text-nv-ink-subtle">
                Entry {formatInr(activeSignal.entryPrice)} · CMP {formatInr(activeSignal.cmp)} · SL{' '}
                {formatInr(activeSignal.stopLoss)} ({activeSignal.riskPct.toFixed(1)}%)
              </div>
            </div>

            {/* Calculated Sizing & R:R Readouts */}
            <div className="lg:col-span-8 grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2 lg:pt-0 lg:border-l lg:border-nv-border lg:pl-4">
              <div>
                <div className="text-[10.5px] text-nv-ink-subtle">Recommended Qty</div>
                <div
                  className="num font-mono text-lg font-bold text-nv-ink"
                  data-testid="sizer-quantity-value"
                >
                  {sizing.quantity.toLocaleString('en-IN')} sh
                </div>
                <div className="text-[10.5px] font-mono text-nv-ink-muted">
                  Actual Risk ₹{sizing.actualRiskInr.toLocaleString('en-IN')}
                </div>
              </div>

              <div>
                <div className="text-[10.5px] text-nv-ink-subtle">Capital Required</div>
                <div className="num font-mono text-lg font-bold text-nv-ink">
                  ₹{(sizing.capitalRequiredInr / 100000).toFixed(2)}L
                </div>
                <div className="text-[10.5px] font-mono text-nv-ink-muted">
                  1× Cash · ~₹{(sizing.capitalRequiredInr / 500000).toFixed(2)}L MIS
                </div>
              </div>

              <div>
                <div className="text-[10.5px] text-nv-ink-subtle">Target 1 (1.5R)</div>
                <div className="num font-mono text-lg font-bold text-nv-positive">
                  {formatInr(activeSignal.target1)}
                </div>
                <div className="text-[10.5px] font-mono text-nv-positive">
                  +₹{sizing.potential1_5RProfitInr.toLocaleString('en-IN')}
                </div>
              </div>

              <div>
                <div className="text-[10.5px] text-nv-ink-subtle">Target 2 (2.5R)</div>
                <div className="num font-mono text-lg font-bold text-nv-positive">
                  {formatInr(activeSignal.target2)}
                </div>
                <div className="text-[10.5px] font-mono text-nv-positive">
                  +₹{sizing.potential2_5RProfitInr.toLocaleString('en-IN')}
                </div>
              </div>
            </div>
          </div>
        </section>
      )}
    </div>
  );
};
