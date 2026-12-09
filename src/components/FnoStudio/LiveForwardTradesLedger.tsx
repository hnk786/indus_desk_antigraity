import React, { useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CandlestickChart,
  ChevronDown,
  ChevronRight,
  Clock,
  Filter,
  Loader2,
  Power,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import type { BrokerConfig } from '../Modals/BrokerIntegrationModal';
import type {
  FyersRateLimitSnapshot,
  PendingForwardSignal,
  SkippedForwardSignalNotice,
  StrategyConfig,
  StrategyTradeRecord,
} from '../../types/strategy';
import { formatInr, formatSignedPct } from '../../utils/analytics';

interface LiveForwardTradesLedgerProps {
  forwardTrades: StrategyTradeRecord[];
  strategies: StrategyConfig[];
  brokerConfig?: BrokerConfig;
  fyersBudget?: FyersRateLimitSnapshot | null;
  pendingSignals?: PendingForwardSignal[];
  skippedEntries?: SkippedForwardSignalNotice[];
  squaringOffTradeId?: string | null;
  isEvaluatingForward?: boolean;
  lastEvaluatedAtIso?: string | null;
  forwardError?: string | null;
  onSquareOffTrade?: (tradeId: string) => Promise<boolean>;
  onRunForwardTickNow?: () => Promise<unknown>;
  onOpenChart?: (ticker: string, strategyId?: string) => void;
  title?: string;
}

const istFormatter = new Intl.DateTimeFormat('en-IN', {
  timeZone: 'Asia/Kolkata',
  day: '2-digit',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false,
});

function formatIstDateTime(iso?: string): string {
  if (!iso) return '—';
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return iso.slice(0, 19);
  return `${istFormatter.format(new Date(ms))} IST`;
}

function exitOutcomeLabel(trade: StrategyTradeRecord): string {
  if (trade.status === 'OPEN') return 'OPEN · LIVE';
  if (trade.exitDetail?.toLowerCase().includes('manual square-off')) {
    return 'MANUAL SQ-OFF';
  }
  switch (trade.exitReason) {
    case 'PROFIT_TARGET_HIT':
      return 'TARGET HIT';
    case 'STOP_LOSS_HIT':
      return 'SL HIT';
    case 'TRAILING_STOP_HIT':
      return 'TRAIL SL';
    case 'INDICATOR_EXIT_TRIGGERED':
      return 'IND EXIT';
    case 'MAX_HOLDING_DAYS_EXCEEDED':
      return 'TIME EXIT';
    case 'INTRADAY_SQUAREOFF':
      return '15:15 SQ-OFF';
    case 'EXPIRY_SQUAREOFF':
      return 'EXP SQ-OFF';
    case 'MAX_DAILY_LOSS_CIRCUIT_BREAKER':
      return 'DAILY STOP';
    default:
      return 'CLOSED';
  }
}

export const LiveForwardTradesLedger: React.FC<LiveForwardTradesLedgerProps> = ({
  forwardTrades,
  strategies,
  brokerConfig,
  fyersBudget = null,
  pendingSignals = [],
  skippedEntries = [],
  squaringOffTradeId = null,
  isEvaluatingForward = false,
  lastEvaluatedAtIso = null,
  forwardError = null,
  onSquareOffTrade,
  onRunForwardTickNow,
  onOpenChart,
  title = 'Live Forward Hit Ledger — Multi-Leg F&O Premiums, Timestamps & Net P&L',
}) => {
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'OPEN' | 'CLOSED'>('ALL');
  const [segmentFilter, setSegmentFilter] = useState<'ALL' | 'FNO' | 'EQUITY'>('ALL');
  const [strategyFilter, setStrategyFilter] = useState<string>('ALL');
  const [collapsedTradeIds, setCollapsedTradeIds] = useState<Record<string, boolean>>({});
  const [showQueueDetail, setShowQueueDetail] = useState(false);

  const strategyById = useMemo(
    () => new Map(strategies.map((s) => [s.id, s])),
    [strategies]
  );

  const strategyFilterOptions = useMemo(() => {
    const counts = new Map<string, number>();
    for (const t of forwardTrades) {
      counts.set(t.strategyId, (counts.get(t.strategyId) ?? 0) + 1);
    }
    return Array.from(counts.entries()).map(([id, count]) => ({
      id,
      name: strategyById.get(id)?.shortName ?? id,
      count,
    }));
  }, [forwardTrades, strategyById]);

  const visibleTrades = useMemo(() => {
    return forwardTrades
      .filter((t) => {
        if (statusFilter === 'OPEN' && t.status !== 'OPEN') return false;
        if (statusFilter === 'CLOSED' && t.status !== 'CLOSED') return false;
        if (segmentFilter !== 'ALL' && t.segment !== segmentFilter) return false;
        if (strategyFilter !== 'ALL' && t.strategyId !== strategyFilter) return false;
        return true;
      })
      .sort((a, b) => b.entryTimestampMs - a.entryTimestampMs);
  }, [forwardTrades, segmentFilter, statusFilter, strategyFilter]);

  const toggleExpand = (tradeId: string, currentlyExpanded: boolean) => {
    setCollapsedTradeIds((prev) => ({
      ...prev,
      [tradeId]: currentlyExpanded,
    }));
  };

  const showFyersStrip =
    brokerConfig?.brokerId === 'FYERS' ||
    fyersBudget !== null ||
    pendingSignals.length > 0;

  return (
    <div className="bg-nv-surface border border-nv-border rounded-lg overflow-hidden">
      {/* Header & Filters */}
      <div className="px-4 py-2.5 border-b border-nv-border flex flex-wrap items-center justify-between gap-2 bg-nv-chrome/50">
        <div className="flex items-center gap-2 flex-wrap">
          <Activity className="w-3.5 h-3.5 text-nv-accent" />
          <span className="text-xs font-semibold text-nv-ink font-display">
            {title} ({visibleTrades.length})
          </span>
          <div className="flex items-center gap-1">
            {(['ALL', 'OPEN', 'CLOSED'] as const).map((f) => (
              <button
                key={f}
                type="button"
                onClick={() => setStatusFilter(f)}
                className={`px-2 py-0.5 text-[11px] rounded border cursor-pointer ${
                  statusFilter === f
                    ? 'bg-nv-accent/15 text-nv-accent border-nv-accent/40 font-semibold'
                    : 'bg-nv-canvas text-nv-ink-muted border-nv-border'
                }`}
              >
                {f}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-1">
            {(['ALL', 'FNO', 'EQUITY'] as const).map((seg) => (
              <button
                key={seg}
                type="button"
                onClick={() => setSegmentFilter(seg)}
                className={`px-2 py-0.5 text-[11px] rounded border cursor-pointer ${
                  segmentFilter === seg
                    ? 'bg-nv-primary/15 text-nv-primary border-nv-primary/40 font-semibold'
                    : 'bg-nv-canvas text-nv-ink-muted border-nv-border'
                }`}
              >
                {seg === 'FNO' ? 'F&O' : seg}
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-2 text-[11px] flex-wrap">
          <div className="inline-flex items-center gap-1.5">
            <Filter className="w-3 h-3 text-nv-ink-subtle" />
            <select
              value={strategyFilter}
              onChange={(e) => setStrategyFilter(e.target.value)}
              className="h-7 px-2 bg-nv-canvas border border-nv-border rounded text-[11px] text-nv-ink cursor-pointer"
            >
              <option value="ALL">All Strategies</option>
              {strategyFilterOptions.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {opt.name} ({opt.count})
                </option>
              ))}
            </select>
          </div>

          {onRunForwardTickNow && (
            <button
              type="button"
              onClick={() => void onRunForwardTickNow()}
              disabled={isEvaluatingForward}
              className="inline-flex items-center gap-1 h-7 px-2.5 text-[11px] font-medium rounded border border-nv-accent/40 bg-nv-accent/10 text-nv-accent hover:bg-nv-accent/20 disabled:opacity-45 cursor-pointer"
            >
              {isEvaluatingForward ? (
                <Loader2 className="w-3 h-3 animate-spin" />
              ) : (
                <RefreshCw className="w-3 h-3" />
              )}
              {isEvaluatingForward ? 'Syncing Live Quotes...' : 'Refresh Live Tick'}
            </button>
          )}
        </div>
      </div>

      {/* Fyers Standard Plan Anti-Ban Rate Meter + Pending Queue Strip */}
      {showFyersStrip && (
        <div className="px-4 py-2 border-b border-nv-border bg-nv-canvas/80 flex flex-wrap items-center justify-between gap-2 text-[11px] num">
          <div className="flex flex-wrap items-center gap-3">
            <span className="inline-flex items-center gap-1.5 text-nv-ink-2">
              <ShieldCheck className="w-3.5 h-3.5 text-nv-positive" />
              <span>
                Fyers Standard Budget:{' '}
                <strong className="text-nv-ink">
                  {fyersBudget?.usedLastMinute ?? 0}/{fyersBudget?.limitPerMinute ?? 32} rpm
                </strong>
                {' · '}
                <strong className="text-nv-ink">
                  {(fyersBudget?.usedToday ?? 0).toLocaleString('en-IN')}/
                  {(fyersBudget?.dailySoftCap ?? 4200).toLocaleString('en-IN')} today
                </strong>
              </span>
            </span>

            {fyersBudget?.isCooldownActive && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-rose-500/40 bg-rose-500/15 text-nv-negative font-semibold">
                <AlertTriangle className="w-3 h-3" />
                HTTP 429 Cooldown ({fyersBudget.cooldownRemainingSec}s remaining)
              </span>
            )}

            {pendingSignals.length > 0 && (
              <button
                type="button"
                onClick={() => setShowQueueDetail((v) => !v)}
                className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded border border-amber-500/40 bg-amber-500/15 text-nv-warn font-semibold cursor-pointer hover:bg-amber-500/25"
              >
                <Clock className="w-3 h-3" />
                Pending Entry Queue: {pendingSignals.length} (auto-draining)
              </button>
            )}
          </div>

          <span className="text-[11px] text-nv-ink-subtle">
            Zero Hallucination Active (No BSM Fallback)
            {lastEvaluatedAtIso ? ` · Tick ${formatIstDateTime(lastEvaluatedAtIso)}` : ''}
          </span>
        </div>
      )}

      {/* Expandable Pending Queue + Skipped No-Live-Quote Notices */}
      {(showQueueDetail || skippedEntries.length > 0) && (pendingSignals.length > 0 || skippedEntries.length > 0) && (
        <div className="px-4 py-2 border-b border-nv-border bg-amber-500/5 text-[11px] space-y-1">
          {pendingSignals.length > 0 && (
            <div className="text-nv-warn font-medium">
              Queued New Entries (will execute automatically when live quote/rate slot opens):{' '}
              <span className="num text-nv-ink">
                {pendingSignals
                  .slice(0, 8)
                  .map((p) => `${p.symbol} (${p.attempts}x)`)
                  .join(' · ')}
                {pendingSignals.length > 8 ? ` +${pendingSignals.length - 8} more` : ''}
              </span>
            </div>
          )}
          {skippedEntries.slice(0, 4).map((sk, idx) => (
            <div key={`${sk.deploymentId}_${sk.symbol}_${idx}`} className="text-nv-ink-muted flex items-center gap-1.5">
              <AlertTriangle className="w-3 h-3 text-nv-warn shrink-0" />
              <span>
                <strong className="num text-nv-ink">{sk.symbol}</strong> ({sk.strategyName}): {sk.reason}
              </span>
            </div>
          ))}
        </div>
      )}

      {forwardError && (
        <div className="px-4 py-2 border-b border-nv-border bg-nv-negative/10 text-xs text-nv-negative flex items-center gap-2">
          <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
          <span>{forwardError}</span>
        </div>
      )}

      {/* Trades Ledger */}
      {visibleTrades.length === 0 ? (
        <div className="p-6 text-center text-xs text-nv-ink-muted">
          No forward trades match your current filter. Deploy a strategy and run a live tick to open positions with real broker leg premiums.
        </div>
      ) : (
        <div className="divide-y divide-nv-border max-h-[620px] overflow-y-auto">
          {visibleTrades.map((t) => {
            const legs = t.resolvedLegs ?? [];
            const hasLegs = legs.length > 0;
            const defaultExpanded = t.segment === 'FNO' || hasLegs;
            const isExpanded =
              collapsedTradeIds[t.tradeId] !== undefined
                ? !collapsedTradeIds[t.tradeId]
                : defaultExpanded;

            const stratShort = strategyById.get(t.strategyId)?.shortName ?? t.strategyId;
            const totalLots = legs.reduce((acc, l) => acc + Math.max(1, l.lots ?? 1), 0);
            const hasStaleLeg = legs.some((l) => l.quoteStatus === 'STALE');

            // Compute Net Entry Premium Cashflow for F&O display (positive = debit, negative = credit)
            const netEntryPremiumPerLotOrTotal = legs.reduce((acc, l) => {
              const sign = l.side === 'BUY' ? 1 : -1;
              return acc + sign * l.entryPrice * l.quantity;
            }, 0);

            const isSquaringThis = squaringOffTradeId === t.tradeId;

            return (
              <div key={t.tradeId} className="bg-nv-surface hover:bg-nv-surface-hover/30 transition-colors">
                {/* Trade Summary Header Row */}
                <div className="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs">
                  {/* Left: Expand toggle + Symbol + Strategy */}
                  <div className="flex items-start gap-2 min-w-[210px]">
                    {hasLegs ? (
                      <button
                        type="button"
                        onClick={() => toggleExpand(t.tradeId, isExpanded)}
                        className="mt-0.5 p-0.5 rounded hover:bg-nv-chrome text-nv-ink-muted cursor-pointer"
                        title={isExpanded ? 'Collapse legs' : 'Expand legs'}
                      >
                        {isExpanded ? (
                          <ChevronDown className="w-3.5 h-3.5" />
                        ) : (
                          <ChevronRight className="w-3.5 h-3.5" />
                        )}
                      </button>
                    ) : (
                      <span className="w-4" />
                    )}
                    <div>
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="num font-bold text-nv-ink text-[13px]">{t.symbol}</span>
                        <span
                          className={`num text-[11px] font-semibold px-1.5 py-0.5 rounded border ${
                            t.segment === 'FNO'
                              ? 'bg-nv-accent/10 text-nv-accent border-nv-accent/30'
                              : 'bg-nv-canvas text-nv-ink-2 border-nv-border'
                          }`}
                        >
                          {t.segment === 'FNO'
                            ? `F&O · ${legs.length || 1}L (${totalLots || 1} lot)`
                            : `EQ · ${t.direction}`}
                        </span>
                        {hasStaleLeg && t.status === 'OPEN' && (
                          <span className="num text-[11px] px-1.5 py-0.5 rounded border border-amber-500/40 bg-amber-500/15 text-nv-warn">
                            STALE QUOTE
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-nv-ink-muted mt-0.5">
                        {stratShort} · Spot {formatInr(t.entryPrice, 1)} →{' '}
                        <strong className="text-nv-ink num">
                          {formatInr(t.exitPrice ?? t.currentPrice, 1)}
                        </strong>
                      </div>
                    </div>
                  </div>

                  {/* Middle: Trigger & Exit Timestamps + Entry Net Cashflow */}
                  <div className="flex flex-wrap items-center gap-4 text-[11px] num">
                    <div>
                      <div className="text-[11px] text-nv-ink-subtle uppercase">Triggered (IST)</div>
                      <div className="text-nv-ink font-medium">{formatIstDateTime(t.entryTimeIso)}</div>
                    </div>

                    <div>
                      <div className="text-[11px] text-nv-ink-subtle uppercase">
                        {t.status === 'CLOSED' ? 'Ended (IST)' : 'Status'}
                      </div>
                      <div className="text-nv-ink font-medium">
                        {t.status === 'CLOSED'
                          ? formatIstDateTime(t.exitTimeIso)
                          : 'LIVE MTM ACTIVE'}
                      </div>
                    </div>

                    {t.segment === 'FNO' && hasLegs && (
                      <div>
                        <div className="text-[11px] text-nv-ink-subtle uppercase">
                          {netEntryPremiumPerLotOrTotal >= 0 ? 'Net Entry Debit' : 'Net Entry Credit'}
                        </div>
                        <div className="text-nv-ink font-semibold">
                          ₹{Math.abs(Math.round(netEntryPremiumPerLotOrTotal)).toLocaleString('en-IN')}
                        </div>
                      </div>
                    )}

                    <div>
                      <div className="text-[11px] text-nv-ink-subtle uppercase">Outcome</div>
                      <span
                        className={`inline-block text-[11px] font-semibold px-1.5 py-0.5 rounded border mt-0.5 ${
                          t.exitReason === 'PROFIT_TARGET_HIT'
                            ? 'text-nv-positive bg-nv-positive/10 border-nv-positive/30'
                            : t.exitReason === 'STOP_LOSS_HIT' ||
                              t.exitReason === 'MAX_DAILY_LOSS_CIRCUIT_BREAKER'
                            ? 'text-nv-negative bg-nv-negative/10 border-nv-negative/30'
                            : t.status === 'OPEN'
                            ? 'text-nv-accent bg-nv-accent/10 border-nv-accent/30'
                            : 'text-nv-ink-2 bg-nv-canvas border-nv-border'
                        }`}
                      >
                        {exitOutcomeLabel(t)}
                      </span>
                    </div>
                  </div>

                  {/* Right: Charges + Net P&L + Manual Square Off + Chart */}
                  <div className="flex items-center gap-3 ml-auto num">
                    <div className="text-right">
                      <div className="text-[11px] text-nv-ink-subtle">
                        Gross {t.grossPnlInr >= 0 ? '+' : ''}
                        {formatInr(t.grossPnlInr, 0)} · Chg ₹{Math.round(t.estimatedChargesInr)}
                      </div>
                      <div
                        className={`text-sm font-bold ${
                          t.netPnlInr >= 0 ? 'text-nv-positive' : 'text-nv-negative'
                        }`}
                      >
                        {t.netPnlInr >= 0 ? '+' : ''}
                        {formatInr(t.netPnlInr, 0)}{' '}
                        <span className="text-[11px] font-semibold opacity-85">
                          ({formatSignedPct(t.netPnlPct, 1)})
                        </span>
                      </div>
                    </div>

                    {t.status === 'OPEN' && onSquareOffTrade && (
                      <button
                        type="button"
                        disabled={Boolean(squaringOffTradeId)}
                        onClick={() => void onSquareOffTrade(t.tradeId)}
                        title="Square off all open legs now at live broker market premiums"
                        className="inline-flex items-center gap-1 h-7 px-2.5 rounded border border-rose-500/45 bg-rose-500/15 hover:bg-rose-500/25 text-nv-negative text-[11px] font-semibold cursor-pointer disabled:opacity-45 whitespace-nowrap"
                      >
                        {isSquaringThis ? (
                          <Loader2 className="w-3 h-3 animate-spin" />
                        ) : (
                          <Power className="w-3 h-3" />
                        )}
                        {isSquaringThis ? 'Closing...' : 'Square Off'}
                      </button>
                    )}

                    {onOpenChart && (
                      <button
                        type="button"
                        onClick={() => onOpenChart(t.symbol, t.strategyId)}
                        title="Open on Pro Charts"
                        className="p-1.5 rounded border border-nv-border bg-nv-canvas text-nv-ink-muted hover:text-nv-accent cursor-pointer"
                      >
                        <CandlestickChart className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                {/* Expanded Multi-Leg Execution Table */}
                {isExpanded && hasLegs && (
                  <div className="px-4 pb-3 pt-1">
                    <div className="border border-nv-border rounded-md overflow-x-auto bg-nv-canvas/60">
                      <table className="w-full text-left border-collapse text-[11px] num">
                        <thead className="bg-nv-chrome/80 border-b border-nv-border text-[11px] uppercase text-nv-ink-muted">
                          <tr>
                            <th className="px-2.5 py-1.5">Side</th>
                            <th className="px-2 py-1.5">F&amp;O Contract / Leg</th>
                            <th className="px-2 py-1.5 text-right">Lots / Qty</th>
                            <th className="px-2 py-1.5 text-right">Entry Prem ₹</th>
                            <th className="px-2 py-1.5">Trigger Time</th>
                            <th className="px-2 py-1.5 text-right">
                              {t.status === 'CLOSED' ? 'Exit Prem ₹' : 'Live Prem ₹'}
                            </th>
                            <th className="px-2 py-1.5">End Time</th>
                            <th className="px-2 py-1.5 text-right">Leg P&amp;L</th>
                            <th className="px-2.5 py-1.5 text-right">Feed</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-nv-border/50">
                          {legs.map((leg) => {
                            const exitOrLivePrem =
                              t.status === 'CLOSED'
                                ? (leg.exitPrice ?? leg.currentPrice)
                                : leg.currentPrice;
                            const legGross =
                              leg.legGrossPnlInr ??
                              Number(
                                (
                                  (leg.side === 'BUY'
                                    ? exitOrLivePrem - leg.entryPrice
                                    : leg.entryPrice - exitOrLivePrem) * leg.quantity
                                ).toFixed(2)
                              );
                            const legNotional = Math.max(1, leg.entryPrice * leg.quantity);
                            const legPct =
                              leg.legPnlPct ?? Number(((legGross / legNotional) * 100).toFixed(2));
                            const label =
                              leg.contractLabel ||
                              `${leg.symbol} ${leg.expiryDate ?? ''} ${
                                leg.strike ? `${leg.strike} ` : ''
                              }${leg.instrument}`;

                            return (
                              <tr key={leg.legId} className="hover:bg-nv-surface-hover/40">
                                <td className="px-2.5 py-1.5">
                                  <span
                                    className={`px-1.5 py-0.5 rounded text-[11px] font-bold ${
                                      leg.side === 'BUY'
                                        ? 'bg-emerald-500/15 text-nv-positive border border-emerald-500/30'
                                        : 'bg-rose-500/15 text-nv-negative border border-rose-500/30'
                                    }`}
                                  >
                                    {leg.side}
                                  </span>
                                </td>
                                <td className="px-2 py-1.5 font-medium text-nv-ink whitespace-nowrap">
                                  <div>{label}</div>
                                  {leg.brokerSymbol && (
                                    <div className="text-[11px] text-nv-ink-subtle">
                                      {leg.brokerSymbol}
                                    </div>
                                  )}
                                </td>
                                <td className="px-2 py-1.5 text-right text-nv-ink-2 whitespace-nowrap">
                                  {leg.lots ?? 1}L ({leg.quantity})
                                </td>
                                <td className="px-2 py-1.5 text-right font-semibold text-nv-ink">
                                  ₹{leg.entryPrice.toFixed(2)}
                                </td>
                                <td className="px-2 py-1.5 text-nv-ink-muted whitespace-nowrap">
                                  {formatIstDateTime(leg.entryTimeIso ?? t.entryTimeIso)}
                                </td>
                                <td className="px-2 py-1.5 text-right font-semibold text-nv-ink">
                                  ₹{exitOrLivePrem.toFixed(2)}
                                </td>
                                <td className="px-2 py-1.5 text-nv-ink-muted whitespace-nowrap">
                                  {t.status === 'CLOSED'
                                    ? formatIstDateTime(leg.exitTimeIso ?? t.exitTimeIso)
                                    : 'LIVE MTM'}
                                </td>
                                <td
                                  className={`px-2 py-1.5 text-right font-semibold whitespace-nowrap ${
                                    legGross >= 0 ? 'text-nv-positive' : 'text-nv-negative'
                                  }`}
                                >
                                  {legGross >= 0 ? '+' : ''}
                                  ₹{Math.round(legGross).toLocaleString('en-IN')}{' '}
                                  <span className="text-[11px] opacity-80">
                                    ({legPct >= 0 ? '+' : ''}
                                    {legPct.toFixed(1)}%)
                                  </span>
                                </td>
                                <td className="px-2.5 py-1.5 text-right">
                                  <span
                                    className={`text-[11px] font-semibold px-1.5 py-0.5 rounded border ${
                                      leg.quoteStatus === 'STALE'
                                        ? 'text-nv-warn bg-amber-500/15 border-amber-500/30'
                                        : 'text-nv-positive bg-emerald-500/10 border-emerald-500/25'
                                    }`}
                                  >
                                    {leg.quoteStatus ?? (leg.pricingSource === 'FYERS_LIVE' ? 'FYERS' : 'LIVE')}
                                  </span>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
