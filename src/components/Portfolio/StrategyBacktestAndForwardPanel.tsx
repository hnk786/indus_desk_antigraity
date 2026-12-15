import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDownUp,
  CandlestickChart,
  CheckCircle2,
  Database,
  Link2,
  Loader2,
  Pause,
  Play,
  RefreshCw,
  Rocket,
  Search,
  Sparkles,
  Square,
  Trash2,
  TrendingUp,
} from 'lucide-react';
import { AltronBacktestPanel } from './AltronBacktestPanel';
import { LiveForwardTradesLedger } from '../FnoStudio/LiveForwardTradesLedger';
import { hasBrokerCredentials, type BrokerConfig } from '../Modals/BrokerIntegrationModal';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  ALL_STRATEGIES,
  aggregateStrategyPerformance,
} from '../../../server/engines/strategy';
import { evaluateTechnoFundaUniverse } from '../../../server/engines/technoFundaGateEngine';
import { isNiftyFnoTicker } from '../../data/nseUniverses';
import { computeSectorRankings } from '../../utils/analytics';
import type { StockRecord } from '../../types/market';
import type {
  FnoBacktestMeta,
  ForwardDeploymentConfig,
  FyersRateLimitSnapshot,
  PendingForwardSignal,
  SkippedForwardSignalNotice,
  StrategyBatchLeaderboardEntry,
  StrategyConfig,
  StrategyRegime,
  StrategySegment,
  StrategyTradeRecord,
  UniverseScopeMode,
} from '../../types/strategy';
import { formatInr, formatSignedPct } from '../../utils/analytics';

interface StrategyBacktestAndForwardPanelProps {
  initialSubView?: 'BACKTESTER' | 'ALTRON_ORB' | 'FORWARD_BOOK';
  initialSelectedStrategyId?: string | null;
  subViewJumpSeq?: number;
  stocks: StockRecord[];
  watchlistTickers: string[];
  userEmail: string | null;
  deployments: ForwardDeploymentConfig[];
  forwardTrades: StrategyTradeRecord[];
  pinnedBacktestTrades: StrategyTradeRecord[];
  isEvaluatingForward: boolean;
  lastEvaluatedAtIso: string | null;
  forwardError: string | null;
  onDeployStrategy: (opts: {
    strategyId: string;
    universeMode: UniverseScopeMode;
    customTickers?: string[];
    capitalPerTradeInr?: number;
    maxConcurrentPositions?: number;
    maxDailyLossPct?: number;
  }) => Promise<ForwardDeploymentConfig | null>;
  onToggleDeploymentStatus: (deploymentId: string) => Promise<void>;
  onStopDeployment: (deploymentId: string) => Promise<void>;
  onRemoveDeployment: (deploymentId: string) => Promise<void>;
  onRunForwardTickNow: () => Promise<unknown>;
  onPinBacktestTrades: (trades: StrategyTradeRecord[]) => Promise<{ savedCount: number }>;
  onOpenChart?: (ticker: string, strategyId?: string) => void;
  brokerConfig?: BrokerConfig;
  onOpenBrokerModal?: () => void;
  customStrategies?: StrategyConfig[];
  pendingSignals?: PendingForwardSignal[];
  skippedEntries?: SkippedForwardSignalNotice[];
  fyersBudget?: FyersRateLimitSnapshot | null;
  squaringOffTradeId?: string | null;
  onSquareOffForwardTrade?: (tradeId: string) => Promise<boolean>;
}

type SortKey =
  | 'netPnlInr'
  | 'sharpeRatio'
  | 'winRatePct'
  | 'targetHits'
  | 'stopLossHits'
  | 'profitFactor'
  | 'avgPlannedRiskReward'
  | 'totalTrades';

const REGIME_TEXT: Record<StrategyRegime, string> = {
  BULLISH: 'text-nv-positive',
  BEARISH: 'text-nv-negative',
  NON_DIRECTIONAL: 'text-nv-info',
};

function formatInrCompact(val: number): string {
  const abs = Math.abs(val);
  const sign = val < 0 ? '-' : '';
  if (abs >= 1e7) return `${sign}₹${(abs / 1e7).toFixed(2)} Cr`;
  if (abs >= 1e5) return `${sign}₹${(abs / 1e5).toFixed(2)}L`;
  return `${sign}₹${Math.round(val).toLocaleString('en-IN')}`;
}

function exitReasonLabel(reason: StrategyTradeRecord['exitReason']): string {
  switch (reason) {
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
      return 'OPEN';
  }
}

export const StrategyBacktestAndForwardPanel: React.FC<
  StrategyBacktestAndForwardPanelProps
> = ({
  initialSubView = 'BACKTESTER',
  initialSelectedStrategyId = null,
  subViewJumpSeq = 0,
  stocks,
  watchlistTickers,
  userEmail,
  deployments,
  forwardTrades,
  pinnedBacktestTrades,
  isEvaluatingForward,
  lastEvaluatedAtIso,
  forwardError,
  onDeployStrategy,
  onToggleDeploymentStatus,
  onStopDeployment,
  onRemoveDeployment,
  onRunForwardTickNow,
  onPinBacktestTrades,
  onOpenChart,
  brokerConfig: externalBrokerConfig,
  onOpenBrokerModal,
  customStrategies = [],
  pendingSignals = [],
  skippedEntries = [],
  fyersBudget = null,
  squaringOffTradeId = null,
  onSquareOffForwardTrade,
}) => {
  const [subView, setSubView] = useState<'BACKTESTER' | 'ALTRON_ORB' | 'FORWARD_BOOK'>(initialSubView);
  const brokerConfig: BrokerConfig = externalBrokerConfig ?? {
    brokerId: 'ZERODHA',
    brokerName: 'Zerodha Kite Connect',
    apiKey: '',
    apiSecret: '',
    accessToken: '',
    clientId: '',
    webhookUrl: '',
    executionMode: 'PAPER',
  };

  // Backtester configuration
  const [universeMode, setUniverseMode] = useState<UniverseScopeMode>('NIFTY_500');
  const [customInput, setCustomInput] = useState(
    'RELIANCE, HDFCBANK, ICICIBANK, TCS, INFY, LT, SBIN, TATAMOTORS, BAJFINANCE, SUNPHARMA'
  );
  const [lookbackDays, setLookbackDays] = useState<90 | 180 | 365 | 730>(365);
  const [capitalPerTradeInr, setCapitalPerTradeInr] = useState<number>(100_000);
  const [segmentFilter, setSegmentFilter] = useState<'ALL' | StrategySegment>('ALL');
  const [regimeFilter, setRegimeFilter] = useState<'ALL' | StrategyRegime>('ALL');

  // Batch Backtest Execution State
  const [isRunningBacktest, setIsRunningBacktest] = useState(false);
  const [backtestProgress, setBacktestProgress] = useState<{
    done: number;
    total: number;
    barsLoaded: number;
  }>({ done: 0, total: 0, barsLoaded: 0 });
  const [backtestTrades, setBacktestTrades] = useState<StrategyTradeRecord[]>([]);
  const [fnoBacktestMeta, setFnoBacktestMeta] = useState<FnoBacktestMeta | null>(null);
  const [backtestError, setBacktestError] = useState<string | null>(null);
  const [pinNotice, setPinNotice] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  // Leaderboard & Drilldown State
  const [selectedStrategyId, setSelectedStrategyId] = useState<string>(
    initialSelectedStrategyId ?? ALL_STRATEGIES[0].id
  );
  const [sortKey, setSortKey] = useState<SortKey>('netPnlInr');
  const [sortAsc, setSortAsc] = useState(false);
  const [tradeOutcomeFilter, setTradeOutcomeFilter] = useState<
    'ALL' | 'TARGET' | 'SL' | 'TRAIL' | 'TIME_IND' | 'OPEN'
  >('ALL');
  const [tradeSearch, setTradeSearch] = useState('');

  // Quick Forward Deploy Form State
  const [fwdDeployStratId, setFwdDeployStratId] = useState<string>(
    initialSelectedStrategyId ?? ALL_STRATEGIES[0].id
  );
  const [fwdDeployScope, setFwdDeployScope] = useState<UniverseScopeMode>('NIFTY_500');
  const [fwdDeployCapital, setFwdDeployCapital] = useState<number>(100_000);
  const [fwdMaxPositions, setFwdMaxPositions] = useState<number>(10);

  useEffect(() => {
    if (subViewJumpSeq > 0) {
      setSubView(initialSubView);
    }
  }, [initialSubView, subViewJumpSeq]);

  useEffect(() => {
    if (initialSelectedStrategyId) {
      setSelectedStrategyId(initialSelectedStrategyId);
      setFwdDeployStratId(initialSelectedStrategyId);
    }
  }, [initialSelectedStrategyId, subViewJumpSeq]);

  const combinedStrategies = useMemo(() => {
    const map = new Map<string, StrategyConfig>(ALL_STRATEGIES.map((s) => [s.id, s]));
    for (const cs of customStrategies) {
      if (cs?.id) map.set(cs.id, cs);
    }
    return Array.from(map.values());
  }, [customStrategies]);

  const strategyById = useMemo(
    () => new Map<string, StrategyConfig>(combinedStrategies.map((s) => [s.id, s])),
    [combinedStrategies]
  );

  const technoFundaPassedTickers = useMemo(() => {
    const sectorRrgMap = new Map(
      computeSectorRankings(stocks).map((r) => [r.sector, r.quadrant])
    );
    return evaluateTechnoFundaUniverse({
      stocks,
      preset: 'BALANCED_QUALITY',
      sectorRrgMap,
    }).passedTickers;
  }, [stocks]);

  // Target ticker list for selected backtest scope
  const targetBacktestTickers = useMemo(() => {
    const allNifty500 = stocks.map((s) => s.ticker.toUpperCase());
    if (universeMode === 'NIFTY_500') return allNifty500;
    if (universeMode === 'FNO_ELIGIBLE') {
      return allNifty500.filter((t) => isNiftyFnoTicker(t));
    }
    if (universeMode === 'TECHNO_FUNDA_QUALIFIED') {
      return technoFundaPassedTickers;
    }
    if (universeMode === 'ACTIVE_WATCHLIST') {
      return watchlistTickers.length > 0
        ? Array.from(new Set(watchlistTickers.map((t) => t.toUpperCase())))
        : allNifty500.slice(0, 30);
    }
    return Array.from(
      new Set(
        customInput
          .split(/[\s,]+/)
          .map((t) => t.trim().toUpperCase())
          .filter(Boolean)
      )
    );
  }, [universeMode, stocks, watchlistTickers, customInput, technoFundaPassedTickers]);

  const handleRunBacktest = async () => {
    if (targetBacktestTickers.length === 0 || isRunningBacktest) return;
    if (abortRef.current) abortRef.current.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;

    setIsRunningBacktest(true);
    setBacktestError(null);
    setFnoBacktestMeta(null);
    setPinNotice(null);
    setBacktestTrades([]);
    setBacktestProgress({ done: 0, total: targetBacktestTickers.length, barsLoaded: 0 });

    const CHUNK_SIZE = 100;
    const collected: StrategyTradeRecord[] = [];
    let barsLoaded = 0;
    let aggFnoMeta: FnoBacktestMeta | null = null;

    try {
      const sendBroker = hasBrokerCredentials(brokerConfig) ? brokerConfig : undefined;
      for (let i = 0; i < targetBacktestTickers.length; i += CHUNK_SIZE) {
        if (ctrl.signal.aborted) break;
        const chunk = targetBacktestTickers.slice(i, i + CHUNK_SIZE);
        const res = await fetch('/api/strategy/backtest/batch', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            tickers: chunk,
            lookbackDays,
            capitalPerTradeInr,
            customStrategies,
            closeOpenTradesAtEnd: false,
            brokerConfig: sendBroker,
          }),
          signal: ctrl.signal,
        });
        const payload = await res.json();
        if (!res.ok) {
          throw new Error(payload?.error || 'Batch backtest request failed.');
        }
        if (Array.isArray(payload.trades)) {
          collected.push(...payload.trades);
          setBacktestTrades([...collected]);
        }
        if (payload.fnoBacktestMeta) {
          const m = payload.fnoBacktestMeta as FnoBacktestMeta;
          if (!aggFnoMeta) {
            aggFnoMeta = { ...m, skippedDetails: [...(m.skippedDetails ?? [])] };
          } else {
            aggFnoMeta.evaluatedFnoSignals += m.evaluatedFnoSignals;
            aggFnoMeta.executedFnoTrades += m.executedFnoTrades;
            aggFnoMeta.skippedNoHistoryCount += m.skippedNoHistoryCount;
            aggFnoMeta.deferredRateLimitCount += m.deferredRateLimitCount;
            aggFnoMeta.skippedSyntheticCount = Math.max(
              aggFnoMeta.skippedSyntheticCount,
              m.skippedSyntheticCount
            );
            aggFnoMeta.skippedDetails = [
              ...(aggFnoMeta.skippedDetails ?? []),
              ...(m.skippedDetails ?? []),
            ].slice(0, 20);
            if (aggFnoMeta.mode === 'BROKER_LIVE_EXPIRY') {
              aggFnoMeta.message = `Current-Expiry Real F&O Backtest via Fyers /data/history: ${aggFnoMeta.executedFnoTrades} real trade${
                aggFnoMeta.executedFnoTrades === 1 ? '' : 's'
              } executed across ${aggFnoMeta.evaluatedFnoSignals} active-cycle signal${
                aggFnoMeta.evaluatedFnoSignals === 1 ? '' : 's'
              } (Nifty Weekly · Bank Nifty & Stock Options Monthly · 1 lot/leg, zero synthetic fallback)${
                aggFnoMeta.skippedNoHistoryCount > 0
                  ? ` · ${aggFnoMeta.skippedNoHistoryCount} skipped cleanly`
                  : ''
              }${
                aggFnoMeta.deferredRateLimitCount > 0
                  ? ` · ${aggFnoMeta.deferredRateLimitCount} deferred cleanly for 32 rpm budget`
                  : ''
              }.`;
            }
          }
          setFnoBacktestMeta({ ...aggFnoMeta });
        }
        barsLoaded += Number(payload.symbolsWithBars) || 0;
        setBacktestProgress({
          done: Math.min(targetBacktestTickers.length, i + chunk.length),
          total: targetBacktestTickers.length,
          barsLoaded,
        });
      }
    } catch (err) {
      if (!ctrl.signal.aborted) {
        setBacktestError(
          err instanceof Error ? err.message : 'Backtest interrupted.'
        );
      }
    } finally {
      setIsRunningBacktest(false);
    }
  };

  const handleAbortBacktest = () => {
    abortRef.current?.abort();
    setIsRunningBacktest(false);
  };

  // Aggregate All-24 Strategy Leaderboard from collected trades
  const leaderboardEntries = useMemo<StrategyBatchLeaderboardEntry[]>(() => {
    const byStrat = new Map<string, StrategyTradeRecord[]>();
    for (const s of combinedStrategies) byStrat.set(s.id, []);
    for (const t of backtestTrades) {
      const list = byStrat.get(t.strategyId);
      if (list) list.push(t);
    }

    const entries: StrategyBatchLeaderboardEntry[] = [];
    for (const strat of combinedStrategies) {
      if (segmentFilter !== 'ALL' && strat.segment !== segmentFilter) continue;
      if (regimeFilter !== 'ALL' && strat.regime !== regimeFilter) continue;

      const trades = byStrat.get(strat.id) ?? [];
      const { summary, equityCurve } = aggregateStrategyPerformance(
        strat,
        trades,
        capitalPerTradeInr * 10
      );
      const uniqueSyms = new Set(trades.map((t) => t.symbol));
      entries.push({
        summary,
        trades,
        equityCurve,
        symbolsScanned: backtestProgress.total || targetBacktestTickers.length,
        symbolsWithHits: uniqueSyms.size,
      });
    }

    entries.sort((a, b) => {
      const av = a.summary[sortKey];
      const bv = b.summary[sortKey];
      return sortAsc ? Number(av) - Number(bv) : Number(bv) - Number(av);
    });

    return entries;
  }, [
    combinedStrategies,
    backtestTrades,
    segmentFilter,
    regimeFilter,
    capitalPerTradeInr,
    backtestProgress.total,
    targetBacktestTickers.length,
    sortKey,
    sortAsc,
  ]);

  const selectedEntry = useMemo(
    () =>
      leaderboardEntries.find((e) => e.summary.strategyId === selectedStrategyId) ??
      leaderboardEntries[0] ??
      null,
    [leaderboardEntries, selectedStrategyId]
  );

  const filteredSelectedTrades = useMemo(() => {
    if (!selectedEntry) return [];
    const q = tradeSearch.trim().toUpperCase();
    return selectedEntry.trades
      .filter((t) => {
        if (q && !t.symbol.toUpperCase().includes(q)) return false;
        if (tradeOutcomeFilter === 'TARGET') return t.exitReason === 'PROFIT_TARGET_HIT';
        if (tradeOutcomeFilter === 'SL') {
          return (
            t.exitReason === 'STOP_LOSS_HIT' ||
            t.exitReason === 'MAX_DAILY_LOSS_CIRCUIT_BREAKER'
          );
        }
        if (tradeOutcomeFilter === 'TRAIL') return t.exitReason === 'TRAILING_STOP_HIT';
        if (tradeOutcomeFilter === 'TIME_IND') {
          return (
            t.exitReason === 'INDICATOR_EXIT_TRIGGERED' ||
            t.exitReason === 'MAX_HOLDING_DAYS_EXCEEDED' ||
            t.exitReason === 'INTRADAY_SQUAREOFF' ||
            t.exitReason === 'EXPIRY_SQUAREOFF'
          );
        }
        if (tradeOutcomeFilter === 'OPEN') return t.status === 'OPEN';
        return true;
      })
      .sort((a, b) => b.entryTimestampMs - a.entryTimestampMs);
  }, [selectedEntry, tradeSearch, tradeOutcomeFilter]);

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) setSortAsc((v) => !v);
    else {
      setSortKey(key);
      setSortAsc(false);
    }
  };

  // Forward Book Analytics per Strategy + Global Forward Summary
  const forwardStats = useMemo(() => {
    const activeCount = deployments.filter((d) => d.status === 'ACTIVE').length;
    const openTrades = forwardTrades.filter((t) => t.status === 'OPEN');
    const closedTrades = forwardTrades.filter((t) => t.status === 'CLOSED');
    const targetHits = closedTrades.filter((t) => t.exitReason === 'PROFIT_TARGET_HIT').length;
    const slHits = closedTrades.filter(
      (t) =>
        t.exitReason === 'STOP_LOSS_HIT' ||
        t.exitReason === 'MAX_DAILY_LOSS_CIRCUIT_BREAKER'
    ).length;
    const totalNetPnl = forwardTrades.reduce((a, t) => a + t.netPnlInr, 0);
    const totalCharges = forwardTrades.reduce((a, t) => a + t.estimatedChargesInr, 0);
    const winRatePct =
      closedTrades.length > 0
        ? (closedTrades.filter((t) => t.netPnlInr > 0).length / closedTrades.length) * 100
        : 0;

    // Per-strategy leaderboard for deployed / traded forward strategies
    const stratIds = Array.from(
      new Set([
        ...deployments.map((d) => d.strategyId),
        ...forwardTrades.map((t) => t.strategyId),
      ])
    );
    const perStrategy = stratIds
      .map((sid) => {
        const strat = strategyById.get(sid);
        if (!strat) return null;
        const trades = forwardTrades.filter((t) => t.strategyId === sid);
        return aggregateStrategyPerformance(strat, trades, 1_000_000).summary;
      })
      .filter((x): x is NonNullable<typeof x> => x !== null)
      .sort((a, b) => b.netPnlInr - a.netPnlInr);

    return {
      activeCount,
      openTradesCount: openTrades.length,
      closedTradesCount: closedTrades.length,
      targetHits,
      slHits,
      totalNetPnl,
      totalCharges,
      winRatePct,
      perStrategy,
    };
  }, [deployments, forwardTrades, strategyById]);

  return (
    <div className="space-y-3.5" data-testid="strategy-backtest-forward-panel">
      {/* Top Mode Switcher: Nifty 500 Historical Backtester vs Live Forward Book */}
      <div className="bg-nv-surface border border-nv-border rounded-lg p-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setSubView('BACKTESTER')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded border transition-colors cursor-pointer ${
              subView === 'BACKTESTER'
                ? 'bg-nv-accent/15 text-nv-accent border-nv-accent/40'
                : 'bg-nv-canvas text-nv-ink-muted hover:text-nv-ink border-nv-border'
            }`}
          >
            <TrendingUp className="w-3.5 h-3.5" />
            Nifty 500 Backtester &amp; Leaderboard
          </button>
          <button
            type="button"
            data-testid="tab-altron-backtester"
            onClick={() => setSubView('ALTRON_ORB')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded border transition-colors cursor-pointer ${
              subView === 'ALTRON_ORB'
                ? 'bg-nv-accent/15 text-nv-accent border-nv-accent/40'
                : 'bg-nv-canvas text-nv-ink-muted hover:text-nv-ink border-nv-border'
            }`}
          >
            <Sparkles className="w-3.5 h-3.5" />
            Altron 7★/6★/5★ ORB
          </button>
          <button
            type="button"
            onClick={() => setSubView('FORWARD_BOOK')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded border transition-colors cursor-pointer ${
              subView === 'FORWARD_BOOK'
                ? 'bg-nv-accent/15 text-nv-accent border-nv-accent/40'
                : 'bg-nv-canvas text-nv-ink-muted hover:text-nv-ink border-nv-border'
            }`}
          >
            <Rocket className="w-3.5 h-3.5" />
            <span>Live Forward Book ({forwardStats.activeCount} Active · {forwardStats.openTradesCount} Open)</span>
          </button>
          <button
            type="button"
            onClick={() => onOpenBrokerModal?.()}
            className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded border transition-colors cursor-pointer ${
              brokerConfig.executionMode === 'LIVE_EXECUTION'
                ? 'bg-emerald-500/15 text-nv-positive border-emerald-500/40'
                : 'bg-nv-primary/10 text-nv-primary border-nv-primary/30'
            }`}
          >
            <Link2 className="w-3.5 h-3.5" />
            <span>Broker: {brokerConfig.brokerName} ({brokerConfig.executionMode})</span>
          </button>
        </div>

        <div className="flex items-center gap-3 text-[11px] text-nv-ink-muted num">
          <span>
            Firestore Ledger:{' '}
            <strong className={userEmail ? 'text-nv-positive' : 'text-nv-ink'}>
              {userEmail ? `${pinnedBacktestTrades.length} Backtest · ${forwardTrades.length} Fwd Synced` : 'Local Session (Sign in to Sync)'}
            </strong>
          </span>
        </div>
      </div>

      {subView === 'ALTRON_ORB' ? (
        <AltronBacktestPanel
          stocks={stocks}
          watchlistTickers={watchlistTickers}
          brokerConfig={brokerConfig}
          onOpenChart={onOpenChart}
        />
      ) : subView === 'BACKTESTER' ? (
        <>
          {/* Backtester Configuration Strip */}
          <div className="bg-nv-surface border border-nv-border rounded-lg p-3.5 space-y-3">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div className="flex flex-wrap items-end gap-2.5">
                <label className="text-[11px] text-nv-ink-muted space-y-1">
                  <span className="block font-medium">Universe Scope</span>
                  <select
                    value={universeMode}
                    onChange={(e) => setUniverseMode(e.target.value as UniverseScopeMode)}
                    className="h-8 px-2.5 bg-nv-canvas border border-nv-border rounded text-xs text-nv-ink cursor-pointer"
                  >
                    <option value="NIFTY_500">Nifty 500 Full Universe ({stocks.length})</option>
                    <option value="TECHNO_FUNDA_QUALIFIED">Techno-Funda Qualified ({technoFundaPassedTickers.length})</option>
                    <option value="FNO_ELIGIBLE">Nifty F&amp;O Universe (~180)</option>
                    <option value="ACTIVE_WATCHLIST">Portfolio &amp; Watchlist ({watchlistTickers.length})</option>
                    <option value="CUSTOM">Custom Tickers</option>
                  </select>
                </label>

                <label className="text-[11px] text-nv-ink-muted space-y-1">
                  <span className="block font-medium">Lookback Window</span>
                  <select
                    value={lookbackDays}
                    onChange={(e) => setLookbackDays(Number(e.target.value) as 90 | 180 | 365 | 730)}
                    className="h-8 px-2.5 bg-nv-canvas border border-nv-border rounded text-xs text-nv-ink num cursor-pointer"
                  >
                    <option value={90}>90 Days</option>
                    <option value={180}>180 Days</option>
                    <option value={365}>1 Year (365D)</option>
                    <option value={730}>2 Years (730D)</option>
                  </select>
                </label>

                <label className="text-[11px] text-nv-ink-muted space-y-1">
                  <span className="block font-medium">Capital / Hit</span>
                  <select
                    value={capitalPerTradeInr}
                    onChange={(e) => setCapitalPerTradeInr(Number(e.target.value))}
                    className="h-8 px-2.5 bg-nv-canvas border border-nv-border rounded text-xs text-nv-ink num cursor-pointer"
                  >
                    <option value={50_000}>₹50,000</option>
                    <option value={100_000}>₹1,00,000</option>
                    <option value={250_000}>₹2,50,000</option>
                    <option value={500_000}>₹5,00,000</option>
                  </select>
                </label>

                <label className="text-[11px] text-nv-ink-muted space-y-1">
                  <span className="block font-medium">Segment</span>
                  <select
                    value={segmentFilter}
                    onChange={(e) => setSegmentFilter(e.target.value as 'ALL' | StrategySegment)}
                    className="h-8 px-2.5 bg-nv-canvas border border-nv-border rounded text-xs text-nv-ink cursor-pointer"
                  >
                    <option value="ALL">All (24)</option>
                    <option value="EQUITY">Equity (14)</option>
                    <option value="FNO">F&amp;O (10)</option>
                  </select>
                </label>

                <label className="text-[11px] text-nv-ink-muted space-y-1">
                  <span className="block font-medium">Regime</span>
                  <select
                    value={regimeFilter}
                    onChange={(e) => setRegimeFilter(e.target.value as 'ALL' | StrategyRegime)}
                    className="h-8 px-2.5 bg-nv-canvas border border-nv-border rounded text-xs text-nv-ink cursor-pointer"
                  >
                    <option value="ALL">All Regimes</option>
                    <option value="BULLISH">Bullish</option>
                    <option value="BEARISH">Bearish</option>
                    <option value="NON_DIRECTIONAL">Non-Directional</option>
                  </select>
                </label>
              </div>

              <div className="flex items-center gap-2">
                {isRunningBacktest ? (
                  <button
                    type="button"
                    onClick={handleAbortBacktest}
                    className="inline-flex items-center gap-1.5 h-8 px-3 text-xs font-semibold rounded border border-nv-negative/40 bg-nv-negative/15 text-nv-negative hover:bg-nv-negative/25 cursor-pointer"
                  >
                    <Square className="w-3.5 h-3.5" />
                    Stop ({backtestProgress.done}/{backtestProgress.total})
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => void handleRunBacktest()}
                    disabled={targetBacktestTickers.length === 0}
                    className="inline-flex items-center gap-1.5 h-8 px-3.5 text-xs font-semibold rounded bg-nv-primary hover:bg-nv-primary-hover text-nv-on-primary disabled:opacity-40 cursor-pointer"
                  >
                    <Play className="w-3.5 h-3.5" />
                    Run {universeMode === 'NIFTY_500' ? 'Nifty 500' : universeMode === 'FNO_ELIGIBLE' ? 'F&O' : targetBacktestTickers.length + '-Ticker'} Backtest (All 24)
                  </button>
                )}
              </div>
            </div>

            {universeMode === 'CUSTOM' && (
              <div>
                <input
                  type="text"
                  value={customInput}
                  onChange={(e) => setCustomInput(e.target.value)}
                  placeholder="Enter NSE tickers separated by commas (e.g. RELIANCE, HDFCBANK, TCS)"
                  className="w-full h-8 px-2.5 bg-nv-canvas border border-nv-border rounded text-xs num text-nv-ink"
                />
              </div>
            )}

            {(isRunningBacktest || backtestProgress.total > 0) && (
              <div className="space-y-1.5 pt-1 border-t border-nv-border">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] num text-nv-ink-muted">
                  <span className="inline-flex items-center gap-1.5">
                    {isRunningBacktest && <Loader2 className="w-3 h-3 animate-spin text-nv-accent" />}
                    Scanned <strong className="text-nv-ink">{backtestProgress.done}</strong> /{' '}
                    {backtestProgress.total} symbols · {backtestProgress.barsLoaded} valid 2Y OHLCV histories ·{' '}
                    <strong className="text-nv-ink">{backtestTrades.length}</strong> simulated strategy hits (NSE charges + SL-first tiebreaker)
                  </span>
                  <span>
                    {backtestProgress.total > 0
                      ? `${Math.round((backtestProgress.done / backtestProgress.total) * 100)}%`
                      : '0%'}
                  </span>
                </div>
                <div className="h-1.5 w-full bg-nv-canvas rounded overflow-hidden border border-nv-border">
                  <div
                    className="h-full bg-nv-accent transition-all duration-200"
                    style={{
                      width: `${
                        backtestProgress.total > 0
                          ? Math.min(100, (backtestProgress.done / backtestProgress.total) * 100)
                          : 0
                      }%`,
                    }}
                  />
                </div>
              </div>
            )}

            {fnoBacktestMeta && fnoBacktestMeta.mode !== 'EQUITY_ONLY' && (
              <div
                className={`text-xs rounded px-3 py-2 border flex flex-wrap items-center justify-between gap-2 ${
                  fnoBacktestMeta.mode === 'BROKER_LIVE_EXPIRY'
                    ? 'bg-emerald-500/10 border-emerald-500/30 text-nv-positive'
                    : 'bg-amber-500/10 border-amber-500/30 text-nv-warn'
                }`}
              >
                <span>{fnoBacktestMeta.message}</span>
                {fnoBacktestMeta.mode === 'BROKER_REQUIRED' && onOpenBrokerModal && (
                  <button
                    type="button"
                    onClick={onOpenBrokerModal}
                    className="px-2.5 py-1 rounded bg-nv-canvas border border-nv-border text-[11px] font-semibold text-nv-ink hover:text-nv-accent cursor-pointer"
                  >
                    Connect Fyers API v3
                  </button>
                )}
              </div>
            )}
            {backtestError && (
              <div className="text-xs text-nv-negative bg-nv-negative/10 border border-nv-negative/25 rounded px-3 py-2">
                {backtestError}
              </div>
            )}
            {pinNotice && (
              <div className="text-xs text-nv-positive bg-nv-positive/10 border border-nv-positive/25 rounded px-3 py-2">
                {pinNotice}
              </div>
            )}
          </div>

          {/* All-24 Strategy Performance Leaderboard */}
          <div className="bg-nv-surface border border-nv-border rounded-lg overflow-hidden">
            <div className="px-4 py-2.5 border-b border-nv-border flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-xs font-semibold text-nv-ink font-display">
                  All-24 Strategy Leaderboard — Target vs SL Hits · Win Rate · R:R · Sharpe Ratio
                </h3>
                <span className="text-[11px] text-nv-ink-subtle">
                  Click any strategy row to inspect its Equity Curve and Every-Hit Trade Ledger · Net P&amp;L includes NSE brokerage/STT/stamp charges
                </span>
              </div>
              {backtestTrades.length > 0 && (
                <button
                  type="button"
                  onClick={async () => {
                    const topTrades = [...backtestTrades]
                      .sort((a, b) => b.entryTimestampMs - a.entryTimestampMs)
                      .slice(0, 120);
                    const res = await onPinBacktestTrades(topTrades);
                    setPinNotice(
                      userEmail
                        ? `Stored ${res.savedCount} latest backtest hits into Firestore strategy_trade_ledger.`
                        : `Saved ${res.savedCount} backtest hits locally.`
                    );
                  }}
                  className="inline-flex items-center gap-1.5 h-7 px-2.5 text-[11px] font-medium rounded border border-nv-border bg-nv-canvas hover:bg-nv-surface-hover text-nv-ink cursor-pointer"
                >
                  <Database className="w-3 h-3 text-nv-accent" />
                  Save Latest 120 Hits to Ledger
                </button>
              )}
            </div>

            <div className="overflow-x-auto max-h-[420px] overflow-y-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="bg-nv-chrome border-b border-nv-border text-[11px] uppercase text-nv-ink-muted sticky top-0 z-10">
                  <tr>
                    <th className="px-3 py-2 font-medium">Strategy</th>
                    <th className="px-2 py-2 text-right font-medium">
                      <button type="button" onClick={() => toggleSort('totalTrades')} className="inline-flex items-center gap-1 cursor-pointer hover:text-nv-ink">
                        Hits <ArrowDownUp className="w-2.5 h-2.5" />
                      </button>
                    </th>
                    <th className="px-2 py-2 text-right font-medium text-nv-positive">
                      <button type="button" onClick={() => toggleSort('targetHits')} className="inline-flex items-center gap-1 cursor-pointer hover:text-nv-ink">
                        TGT Hits <ArrowDownUp className="w-2.5 h-2.5" />
                      </button>
                    </th>
                    <th className="px-2 py-2 text-right font-medium text-nv-negative">
                      <button type="button" onClick={() => toggleSort('stopLossHits')} className="inline-flex items-center gap-1 cursor-pointer hover:text-nv-ink">
                        SL Hits <ArrowDownUp className="w-2.5 h-2.5" />
                      </button>
                    </th>
                    <th className="px-2 py-2 text-right font-medium">Trail / Time</th>
                    <th className="px-2 py-2 text-right font-medium">
                      <button type="button" onClick={() => toggleSort('winRatePct')} className="inline-flex items-center gap-1 cursor-pointer hover:text-nv-ink">
                        Win % <ArrowDownUp className="w-2.5 h-2.5" />
                      </button>
                    </th>
                    <th className="px-2 py-2 text-right font-medium">
                      <button type="button" onClick={() => toggleSort('avgPlannedRiskReward')} className="inline-flex items-center gap-1 cursor-pointer hover:text-nv-ink">
                        Plan R:R <ArrowDownUp className="w-2.5 h-2.5" />
                      </button>
                    </th>
                    <th className="px-2 py-2 text-right font-medium">Real R</th>
                    <th className="px-2 py-2 text-right font-medium">
                      <button type="button" onClick={() => toggleSort('profitFactor')} className="inline-flex items-center gap-1 cursor-pointer hover:text-nv-ink">
                        PF <ArrowDownUp className="w-2.5 h-2.5" />
                      </button>
                    </th>
                    <th className="px-2 py-2 text-right font-medium">Max DD</th>
                    <th className="px-2 py-2 text-right font-medium">
                      <button type="button" onClick={() => toggleSort('sharpeRatio')} className="inline-flex items-center gap-1 cursor-pointer hover:text-nv-ink">
                        Sharpe <ArrowDownUp className="w-2.5 h-2.5" />
                      </button>
                    </th>
                    <th className="px-2 py-2 text-right font-medium">
                      <button type="button" onClick={() => toggleSort('netPnlInr')} className="inline-flex items-center gap-1 cursor-pointer hover:text-nv-ink">
                        Net P&amp;L ₹ <ArrowDownUp className="w-2.5 h-2.5" />
                      </button>
                    </th>
                    <th className="px-3 py-2 text-right font-medium">Deploy</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-nv-border/60">
                  {leaderboardEntries.map((entry) => {
                    const s = entry.summary;
                    const isSel = selectedEntry?.summary.strategyId === s.strategyId;
                    const isDeployed = deployments.some(
                      (d) => d.strategyId === s.strategyId && d.status === 'ACTIVE'
                    );
                    return (
                      <tr
                        key={s.strategyId}
                        onClick={() => setSelectedStrategyId(s.strategyId)}
                        className={`cursor-pointer transition-colors ${
                          isSel
                            ? 'bg-nv-accent/10 border-l-2 border-l-nv-accent'
                            : 'hover:bg-nv-surface-hover/70'
                        }`}
                      >
                        <td className="px-3 py-2">
                          <div className="font-semibold text-nv-ink">{s.shortName}</div>
                          <div className="text-[11px] num text-nv-ink-subtle flex items-center gap-1.5">
                            <span className={REGIME_TEXT[s.regime]}>{s.regime}</span>
                            <span>·</span>
                            <span>{s.segment}</span>
                            <span>·</span>
                            <span>{entry.symbolsWithHits} syms</span>
                          </div>
                        </td>
                        <td className="px-2 py-2 text-right num font-semibold text-nv-ink">
                          {s.totalTrades}
                          {s.openTrades > 0 && (
                            <span className="text-[11px] text-nv-ink-subtle ml-1">
                              ({s.openTrades}o)
                            </span>
                          )}
                        </td>
                        <td className="px-2 py-2 text-right num text-nv-positive font-semibold">
                          {s.targetHits}
                          <span className="text-[11px] opacity-75 ml-1">
                            ({s.targetHitRatePct.toFixed(0)}%)
                          </span>
                        </td>
                        <td className="px-2 py-2 text-right num text-nv-negative font-semibold">
                          {s.stopLossHits}
                          <span className="text-[11px] opacity-75 ml-1">
                            ({s.stopLossHitRatePct.toFixed(0)}%)
                          </span>
                        </td>
                        <td className="px-2 py-2 text-right num text-nv-ink-muted">
                          {s.trailingStopHits}/{s.indicatorOrTimeExits}
                        </td>
                        <td
                          className={`px-2 py-2 text-right num font-semibold ${
                            s.winRatePct >= 50 ? 'text-nv-positive' : 'text-nv-ink'
                          }`}
                        >
                          {s.winRatePct.toFixed(1)}%
                        </td>
                        <td className="px-2 py-2 text-right num text-nv-ink-2">
                          1:{s.avgPlannedRiskReward.toFixed(2)}
                        </td>
                        <td
                          className={`px-2 py-2 text-right num font-semibold ${
                            s.avgRealizedRMultiple >= 0 ? 'text-nv-positive' : 'text-nv-negative'
                          }`}
                        >
                          {s.avgRealizedRMultiple >= 0 ? '+' : ''}
                          {s.avgRealizedRMultiple.toFixed(2)}R
                        </td>
                        <td className="px-2 py-2 text-right num text-nv-ink">
                          {s.profitFactor.toFixed(2)}
                        </td>
                        <td className="px-2 py-2 text-right num text-nv-negative">
                          -{s.maxDrawdownPct.toFixed(1)}%
                        </td>
                        <td
                          className={`px-2 py-2 text-right num font-bold ${
                            s.sharpeRatio >= 1
                              ? 'text-nv-positive'
                              : s.sharpeRatio < 0
                              ? 'text-nv-negative'
                              : 'text-nv-ink'
                          }`}
                        >
                          {s.sharpeRatio.toFixed(2)}
                        </td>
                        <td
                          className={`px-2 py-2 text-right num font-bold whitespace-nowrap ${
                            s.netPnlInr >= 0 ? 'text-nv-positive' : 'text-nv-negative'
                          }`}
                        >
                          {s.netPnlInr >= 0 ? '+' : ''}
                          {formatInrCompact(s.netPnlInr)}
                        </td>
                        <td
                          className="px-3 py-2 text-right"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <button
                            type="button"
                            onClick={() => {
                              void onDeployStrategy({
                                strategyId: s.strategyId,
                                universeMode,
                                customTickers:
                                  universeMode === 'CUSTOM' ? targetBacktestTickers : undefined,
                                capitalPerTradeInr,
                              });
                              setSubView('FORWARD_BOOK');
                            }}
                            className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold rounded border cursor-pointer ${
                              isDeployed
                                ? 'bg-nv-positive/15 text-nv-positive border-nv-positive/35'
                                : 'bg-nv-canvas hover:bg-nv-surface-hover text-nv-accent border-nv-accent/35'
                            }`}
                          >
                            {isDeployed ? (
                              <>
                                <CheckCircle2 className="w-3 h-3" /> Live
                              </>
                            ) : (
                              <>
                                <Rocket className="w-3 h-3" /> Forward
                              </>
                            )}
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* Selected Strategy Drilldown: Equity Curve + Every-Hit Trade Ledger */}
          {selectedEntry && (
            <div className="space-y-3.5">
              {/* Summary Strip + Equity Curve */}
              <div className="bg-nv-surface border border-nv-border rounded-lg p-3.5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-xs font-bold text-nv-ink font-display">
                      {selectedEntry.summary.strategyName} ({selectedEntry.summary.strategyId})
                    </div>
                    <div className="text-[11px] text-nv-ink-muted num">
                      {selectedEntry.summary.totalTrades} total hits across{' '}
                      {selectedEntry.symbolsWithHits} symbols · Gross{' '}
                      {formatInrCompact(selectedEntry.summary.grossPnlInr)} · NSE Charges{' '}
                      {formatInrCompact(selectedEntry.summary.totalChargesInr)} · Expectancy{' '}
                      {formatInrCompact(selectedEntry.summary.expectancyInr)}/trade
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    {selectedEntry.trades.length > 0 && (
                      <button
                        type="button"
                        onClick={async () => {
                          const res = await onPinBacktestTrades(
                            selectedEntry.trades.slice(0, 80)
                          );
                          setPinNotice(
                            `Pinned ${res.savedCount} hits for ${selectedEntry.summary.shortName} to trade ledger.`
                          );
                        }}
                        className="inline-flex items-center gap-1 h-7 px-2.5 text-[11px] font-medium rounded border border-nv-border bg-nv-canvas hover:bg-nv-surface-hover text-nv-ink cursor-pointer"
                      >
                        <Database className="w-3 h-3 text-nv-accent" />
                        Save Strategy Hits
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        void onDeployStrategy({
                          strategyId: selectedEntry.summary.strategyId,
                          universeMode,
                          customTickers:
                            universeMode === 'CUSTOM' ? targetBacktestTickers : undefined,
                          capitalPerTradeInr,
                        });
                        setSubView('FORWARD_BOOK');
                      }}
                      className="inline-flex items-center gap-1 h-7 px-2.5 text-[11px] font-semibold rounded bg-nv-accent/15 border border-nv-accent/40 text-nv-accent hover:bg-nv-accent/25 cursor-pointer"
                    >
                      <Rocket className="w-3 h-3" />
                      Deploy for Forward Testing
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
                  <div className="p-2.5 rounded bg-nv-canvas border border-nv-border">
                    <div className="text-[11px] text-nv-ink-subtle">Target vs SL Hits</div>
                    <div className="num text-xs font-bold text-nv-ink mt-0.5">
                      <span className="text-nv-positive">{selectedEntry.summary.targetHits} TGT</span>{' '}
                      / <span className="text-nv-negative">{selectedEntry.summary.stopLossHits} SL</span>
                    </div>
                    <div className="num text-[11px] text-nv-ink-subtle mt-0.5">
                      Trail {selectedEntry.summary.trailingStopHits} · Ind/Time{' '}
                      {selectedEntry.summary.indicatorOrTimeExits}
                    </div>
                  </div>

                  <div className="p-2.5 rounded bg-nv-canvas border border-nv-border">
                    <div className="text-[11px] text-nv-ink-subtle">Win Rate &amp; Expectancy</div>
                    <div className="num text-xs font-bold text-nv-ink mt-0.5">
                      {selectedEntry.summary.winRatePct.toFixed(1)}%
                    </div>
                    <div className="num text-[11px] text-nv-ink-subtle mt-0.5">
                      Avg Win +{selectedEntry.summary.avgWinPct.toFixed(1)}% · Loss{' '}
                      {selectedEntry.summary.avgLossPct.toFixed(1)}%
                    </div>
                  </div>

                  <div className="p-2.5 rounded bg-nv-canvas border border-nv-border">
                    <div className="text-[11px] text-nv-ink-subtle">Planned vs Realized R:R</div>
                    <div className="num text-xs font-bold text-nv-accent mt-0.5">
                      1:{selectedEntry.summary.avgPlannedRiskReward.toFixed(2)} Plan
                    </div>
                    <div
                      className={`num text-[11px] mt-0.5 ${
                        selectedEntry.summary.avgRealizedRMultiple >= 0
                          ? 'text-nv-positive'
                          : 'text-nv-negative'
                      }`}
                    >
                      Avg {selectedEntry.summary.avgRealizedRMultiple >= 0 ? '+' : ''}
                      {selectedEntry.summary.avgRealizedRMultiple.toFixed(2)}R Realized
                    </div>
                  </div>

                  <div className="p-2.5 rounded bg-nv-canvas border border-nv-border">
                    <div className="text-[11px] text-nv-ink-subtle">Sharpe &amp; Sortino</div>
                    <div className="num text-xs font-bold text-nv-info mt-0.5">
                      Sharpe {selectedEntry.summary.sharpeRatio.toFixed(2)}
                    </div>
                    <div className="num text-[11px] text-nv-ink-subtle mt-0.5">
                      Sortino {selectedEntry.summary.sortinoRatio.toFixed(2)} · PF{' '}
                      {selectedEntry.summary.profitFactor.toFixed(2)}
                    </div>
                  </div>

                  <div className="p-2.5 rounded bg-nv-canvas border border-nv-border">
                    <div className="text-[11px] text-nv-ink-subtle">Net P&amp;L (After Costs)</div>
                    <div
                      className={`num text-xs font-bold mt-0.5 ${
                        selectedEntry.summary.netPnlInr >= 0
                          ? 'text-nv-positive'
                          : 'text-nv-negative'
                      }`}
                    >
                      {selectedEntry.summary.netPnlInr >= 0 ? '+' : ''}
                      {formatInrCompact(selectedEntry.summary.netPnlInr)}
                    </div>
                    <div className="num text-[11px] text-nv-ink-subtle mt-0.5">
                      Max DD -{selectedEntry.summary.maxDrawdownPct.toFixed(1)}%
                    </div>
                  </div>

                  <div className="p-2.5 rounded bg-nv-canvas border border-nv-border">
                    <div className="text-[11px] text-nv-ink-subtle">Holding &amp; Extremes</div>
                    <div className="num text-xs font-bold text-nv-ink mt-0.5">
                      Avg {selectedEntry.summary.avgHoldingDays.toFixed(1)}d
                    </div>
                    <div className="num text-[11px] text-nv-ink-subtle mt-0.5">
                      +{selectedEntry.summary.bestTradePct.toFixed(1)}% /{' '}
                      {selectedEntry.summary.worstTradePct.toFixed(1)}%
                    </div>
                  </div>
                </div>

                {selectedEntry.equityCurve.length > 1 && (
                  <div className="h-[190px] w-full bg-nv-canvas border border-nv-border rounded p-2">
                    <ResponsiveContainer width="100%" height="100%">
                      <AreaChart
                        data={selectedEntry.equityCurve}
                        margin={{ top: 8, right: 12, left: -4, bottom: 4 }}
                      >
                        <CartesianGrid strokeDasharray="3 3" stroke="var(--nv-chart-grid)" vertical={false} />
                        <XAxis
                          dataKey="dateKey"
                          tick={{ fill: 'var(--nv-chart-axis)', fontSize: 10, fontFamily: 'JetBrains Mono, monospace' }}
                          minTickGap={28}
                        />
                        <YAxis
                          tick={{ fill: 'var(--nv-chart-axis)', fontSize: 10, fontFamily: 'JetBrains Mono, monospace' }}
                          tickFormatter={(v) => formatInrCompact(Number(v))}
                          width={64}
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
                          formatter={(v: unknown) => [formatInrCompact(Number(v)), 'Cum. Net P&L']}
                        />
                        <Area
                          type="monotone"
                          dataKey="cumulativePnlInr"
                          stroke={
                            selectedEntry.summary.netPnlInr >= 0 ? '#10B981' : '#EF4444'
                          }
                          fill={
                            selectedEntry.summary.netPnlInr >= 0 ? '#10B981' : '#EF4444'
                          }
                          fillOpacity={0.14}
                          strokeWidth={1.75}
                          isAnimationActive={false}
                        />
                      </AreaChart>
                    </ResponsiveContainer>
                  </div>
                )}
              </div>

              {/* Every-Hit Trade Ledger Table */}
              <div className="bg-nv-surface border border-nv-border rounded-lg overflow-hidden">
                <div className="px-4 py-2.5 border-b border-nv-border flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-xs font-semibold text-nv-ink font-display">
                      Every-Hit Trade Log ({filteredSelectedTrades.length})
                    </span>
                    <div className="flex items-center gap-1">
                      {(
                        [
                          { id: 'ALL', label: 'All' },
                          { id: 'TARGET', label: 'Target Hits' },
                          { id: 'SL', label: 'SL Hits' },
                          { id: 'TRAIL', label: 'Trail SL' },
                          { id: 'TIME_IND', label: 'Ind / Time' },
                          { id: 'OPEN', label: 'Open' },
                        ] as const
                      ).map((f) => (
                        <button
                          key={f.id}
                          type="button"
                          onClick={() => setTradeOutcomeFilter(f.id)}
                          className={`px-2 py-0.5 text-[11px] rounded border cursor-pointer ${
                            tradeOutcomeFilter === f.id
                              ? 'bg-nv-accent/15 text-nv-accent border-nv-accent/40 font-semibold'
                              : 'bg-nv-canvas text-nv-ink-muted border-nv-border hover:text-nv-ink'
                          }`}
                        >
                          {f.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="relative">
                    <Search className="w-3 h-3 text-nv-ink-subtle absolute left-2 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={tradeSearch}
                      onChange={(e) => setTradeSearch(e.target.value)}
                      placeholder="Filter symbol..."
                      className="h-7 pl-6 pr-2 bg-nv-canvas border border-nv-border rounded text-[11px] num text-nv-ink w-36"
                    />
                  </div>
                </div>

                {filteredSelectedTrades.length === 0 ? (
                  <div className="p-6 text-center text-xs text-nv-ink-muted">
                    {backtestTrades.length === 0
                      ? 'Run the Nifty 500 or F&O Backtest above to populate trade hits, Target vs SL hit rates, R:R ratios, and Sharpe metrics.'
                      : 'No trade hits match the active outcome or symbol filter.'}
                  </div>
                ) : (
                  <div className="overflow-x-auto max-h-[380px] overflow-y-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead className="bg-nv-chrome border-b border-nv-border text-[11px] uppercase text-nv-ink-muted sticky top-0">
                        <tr>
                          <th className="px-3 py-2">Symbol</th>
                          <th className="px-2 py-2">Entry</th>
                          <th className="px-2 py-2">Exit</th>
                          <th className="px-2 py-2 text-right">SL / Target</th>
                          <th className="px-2 py-2 text-right">Plan R:R</th>
                          <th className="px-2 py-2 text-right">Real R</th>
                          <th className="px-2 py-2">Outcome</th>
                          <th className="px-2 py-2 text-right">MFE / MAE</th>
                          <th className="px-2 py-2 text-right">Charges</th>
                          <th className="px-2 py-2 text-right">Net P&amp;L</th>
                          <th className="px-3 py-2 text-right">Chart</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-nv-border/60">
                        {filteredSelectedTrades.slice(0, 150).map((t) => (
                          <React.Fragment key={t.tradeId}>
                            <tr className="hover:bg-nv-surface-hover/70">
                              <td className="px-3 py-1.5">
                                <div className="num font-semibold text-nv-ink">
                                  {t.symbol}
                                  {t.segment === 'FNO' && (
                                    <span className="ml-1.5 text-[11px] font-medium px-1 py-0.5 rounded bg-nv-accent/15 text-nv-accent border border-nv-accent/30">
                                      {t.resolvedLegs.length}L · {t.lots} lot
                                    </span>
                                  )}
                                </div>
                                <div className="text-[11px] num text-nv-ink-subtle">
                                  {t.direction} · {t.holdingDays}d
                                </div>
                              </td>
                              <td className="px-2 py-1.5 num">
                                <div className="text-nv-ink">{formatInr(t.entryPrice, 1)}</div>
                                <div className="text-[11px] text-nv-ink-subtle">
                                  {t.entryTimeIso.slice(0, 10)}
                                </div>
                              </td>
                              <td className="px-2 py-1.5 num">
                                <div className="text-nv-ink">
                                  {formatInr(t.exitPrice ?? t.currentPrice, 1)}
                                </div>
                                <div className="text-[11px] text-nv-ink-subtle">
                                  {(t.exitTimeIso ?? t.updatedAtIso ?? '').slice(0, 10) || 'LIVE'}
                                </div>
                              </td>
                              <td className="px-2 py-1.5 text-right num text-[11px]">
                                <div className="text-nv-negative">{formatInr(t.stopLossPrice, 1)}</div>
                                <div className="text-nv-positive">{formatInr(t.targetPrice, 1)}</div>
                              </td>
                              <td className="px-2 py-1.5 text-right num text-nv-ink-2">
                                1:{t.plannedRiskReward.toFixed(2)}
                              </td>
                              <td
                                className={`px-2 py-1.5 text-right num font-semibold ${
                                  t.realizedRMultiple >= 0 ? 'text-nv-positive' : 'text-nv-negative'
                                }`}
                              >
                                {t.realizedRMultiple >= 0 ? '+' : ''}
                                {t.realizedRMultiple.toFixed(2)}R
                              </td>
                              <td className="px-2 py-1.5">
                                <span
                                  className={`num text-[11px] font-semibold px-1.5 py-0.5 rounded border ${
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
                                  {exitReasonLabel(t.exitReason)}
                                </span>
                              </td>
                              <td className="px-2 py-1.5 text-right num text-[11px]">
                                <span className="text-nv-positive">+{t.mfePct.toFixed(1)}%</span> /{' '}
                                <span className="text-nv-negative">{t.maePct.toFixed(1)}%</span>
                              </td>
                              <td className="px-2 py-1.5 text-right num text-nv-ink-subtle">
                                {formatInr(t.estimatedChargesInr, 0)}
                              </td>
                              <td
                                className={`px-2 py-1.5 text-right num font-semibold whitespace-nowrap ${
                                  t.netPnlInr >= 0 ? 'text-nv-positive' : 'text-nv-negative'
                                }`}
                              >
                                <div>
                                  {t.netPnlInr >= 0 ? '+' : ''}
                                  {formatInr(t.netPnlInr, 0)}
                                </div>
                                <div className="text-[11px] opacity-80">
                                  {formatSignedPct(t.netPnlPct, 1)}
                                </div>
                              </td>
                              <td className="px-3 py-1.5 text-right">
                                {onOpenChart && (
                                  <button
                                    type="button"
                                    onClick={() => onOpenChart(t.symbol, t.strategyId)}
                                    title="Open on Pro Charts with Entry/Exit & SL/Target"
                                    className="p-1 text-nv-ink-muted hover:text-nv-accent cursor-pointer"
                                  >
                                    <CandlestickChart className="w-3.5 h-3.5" />
                                  </button>
                                )}
                              </td>
                            </tr>
                            {t.segment === 'FNO' && t.resolvedLegs && t.resolvedLegs.length > 0 && (
                              <tr className="bg-nv-canvas/60">
                                <td colSpan={11} className="px-4 py-1.5">
                                  <div className="flex flex-wrap gap-2 text-[11px] num">
                                    {t.resolvedLegs.map((leg) => (
                                      <div
                                        key={leg.legId}
                                        className="px-2 py-1 rounded bg-nv-surface border border-nv-border/70 flex items-center gap-2"
                                      >
                                        <span
                                          className={`font-bold ${
                                            leg.side === 'BUY' ? 'text-nv-positive' : 'text-nv-negative'
                                          }`}
                                        >
                                          {leg.side}
                                        </span>
                                        <span className="font-semibold text-nv-ink">
                                          {leg.contractLabel || `${leg.symbol} ${leg.strike ?? ''} ${leg.instrument}`}
                                        </span>
                                        <span className="text-nv-ink-subtle">
                                          ({leg.lots ?? 1}×{leg.lotSize ?? leg.quantity})
                                        </span>
                                        <span className="text-nv-ink-muted">
                                          In ₹{leg.entryPrice.toFixed(2)} →{' '}
                                          {leg.exitPrice !== undefined ? 'Out' : 'Cur'} ₹
                                          {(leg.exitPrice ?? leg.currentPrice).toFixed(2)}
                                        </span>
                                        <span
                                          className={`font-semibold ${
                                            (leg.legGrossPnlInr ?? 0) >= 0
                                              ? 'text-nv-positive'
                                              : 'text-nv-negative'
                                          }`}
                                        >
                                          {(leg.legGrossPnlInr ?? 0) >= 0 ? '+' : ''}
                                          {formatInr(leg.legGrossPnlInr ?? 0, 0)}
                                        </span>
                                      </div>
                                    ))}
                                  </div>
                                </td>
                              </tr>
                            )}
                          </React.Fragment>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          )}
        </>
      ) : (
        /* ===================================================================== */
        /* LIVE FORWARD TESTING (PAPER TRADING) BOOK                             */
        /* ===================================================================== */
        <div className="space-y-3.5">
          {/* Quick Deploy & Live Tick Controls */}
          <div className="bg-nv-surface border border-nv-border rounded-lg p-3.5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-xs font-semibold text-nv-ink font-display">
                  Deploy Strategy for Live Forward Testing (Paper Book)
                </h3>
                <p className="text-[11px] text-nv-ink-muted mt-0.5">
                  Auto-evaluates every 60 seconds and on terminal boot against live Yahoo/NSE daily bars; stores every Entry/Exit/SL/Target/R:R hit in Firestore.
                </p>
              </div>
              <button
                type="button"
                onClick={() => void onRunForwardTickNow()}
                disabled={isEvaluatingForward || forwardStats.activeCount === 0}
                className="inline-flex items-center gap-1.5 h-8 px-3 text-xs font-medium rounded border border-nv-accent/40 bg-nv-accent/15 text-nv-accent hover:bg-nv-accent/25 disabled:opacity-45 cursor-pointer"
              >
                {isEvaluatingForward ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="w-3.5 h-3.5" />
                )}
                {isEvaluatingForward ? 'Evaluating Market Tick...' : 'Run Live Tick Now'}
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5 items-end pt-2 border-t border-nv-border">
              <label className="text-[11px] text-nv-ink-muted space-y-1 lg:col-span-2">
                <span className="block">Strategy Playbook</span>
                <select
                  value={fwdDeployStratId}
                  onChange={(e) => setFwdDeployStratId(e.target.value)}
                  className="w-full h-8 px-2.5 bg-nv-canvas border border-nv-border rounded text-xs text-nv-ink cursor-pointer"
                >
                  {combinedStrategies.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.shortName} ({s.segment} · {s.regime})
                    </option>
                  ))}
                </select>
              </label>

              <label className="text-[11px] text-nv-ink-muted space-y-1">
                <span className="block">Scan Universe</span>
                <select
                  value={fwdDeployScope}
                  onChange={(e) => setFwdDeployScope(e.target.value as UniverseScopeMode)}
                  className="w-full h-8 px-2.5 bg-nv-canvas border border-nv-border rounded text-xs text-nv-ink cursor-pointer"
                >
                  <option value="NIFTY_500">Nifty 500 ({stocks.length})</option>
                  <option value="TECHNO_FUNDA_QUALIFIED">Techno-Funda Qualified ({technoFundaPassedTickers.length})</option>
                  <option value="FNO_ELIGIBLE">Nifty F&amp;O (~180)</option>
                  <option value="ACTIVE_WATCHLIST">Watchlist ({watchlistTickers.length})</option>
                </select>
              </label>

              <div className="grid grid-cols-2 gap-2">
                <label className="text-[11px] text-nv-ink-muted space-y-1">
                  <span className="block">Capital ₹</span>
                  <input
                    type="number"
                    min={10000}
                    step={25000}
                    value={fwdDeployCapital}
                    onChange={(e) => setFwdDeployCapital(Math.max(10000, Number(e.target.value) || 100000))}
                    className="w-full h-8 px-2 bg-nv-canvas border border-nv-border rounded text-xs num text-nv-ink"
                  />
                </label>
                <label className="text-[11px] text-nv-ink-muted space-y-1">
                  <span className="block">Max Pos</span>
                  <input
                    type="number"
                    min={1}
                    max={50}
                    value={fwdMaxPositions}
                    onChange={(e) => setFwdMaxPositions(Math.max(1, Math.min(50, Number(e.target.value) || 10)))}
                    className="w-full h-8 px-2 bg-nv-canvas border border-nv-border rounded text-xs num text-nv-ink"
                  />
                </label>
              </div>

              <button
                type="button"
                onClick={() =>
                  void onDeployStrategy({
                    strategyId: fwdDeployStratId,
                    universeMode: fwdDeployScope,
                    capitalPerTradeInr: fwdDeployCapital,
                    maxConcurrentPositions: fwdMaxPositions,
                  })
                }
                className="inline-flex items-center justify-center gap-1.5 h-8 px-3 text-xs font-semibold rounded bg-nv-primary hover:bg-nv-primary-hover text-nv-on-primary cursor-pointer"
              >
                <Rocket className="w-3.5 h-3.5" />
                Deploy Forward
              </button>
            </div>

            {forwardError && (
              <div className="text-xs text-nv-negative bg-nv-negative/10 border border-nv-negative/25 rounded px-3 py-2">
                {forwardError}
              </div>
            )}
          </div>

          {/* Global Forward Performance Summary Strip */}
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
            <div className="bg-nv-surface border border-nv-border rounded-lg p-3">
              <div className="text-[11px] text-nv-ink-muted">Active Bots</div>
              <div className="num text-base font-bold text-nv-ink mt-1">
                {forwardStats.activeCount} / {deployments.length}
              </div>
              <div className="num text-[11px] text-nv-ink-subtle mt-0.5">
                {lastEvaluatedAtIso ? `Last tick ${lastEvaluatedAtIso.slice(11, 19)}Z` : 'Awaiting tick'}
              </div>
            </div>

            <div className="bg-nv-surface border border-nv-border rounded-lg p-3">
              <div className="text-[11px] text-nv-ink-muted">Open / Closed Hits</div>
              <div className="num text-base font-bold text-nv-ink mt-1">
                {forwardStats.openTradesCount} Open · {forwardStats.closedTradesCount} Closed
              </div>
              <div className="num text-[11px] text-nv-ink-subtle mt-0.5">
                Paper Execution Ledger
              </div>
            </div>

            <div className="bg-nv-surface border border-nv-border rounded-lg p-3">
              <div className="text-[11px] text-nv-ink-muted">Target vs SL Hits</div>
              <div className="num text-base font-bold mt-1">
                <span className="text-nv-positive">{forwardStats.targetHits} TGT</span>{' '}
                <span className="text-nv-ink-subtle">/</span>{' '}
                <span className="text-nv-negative">{forwardStats.slHits} SL</span>
              </div>
              <div className="num text-[11px] text-nv-ink-subtle mt-0.5">
                Win Rate {forwardStats.winRatePct.toFixed(1)}%
              </div>
            </div>

            <div className="bg-nv-surface border border-nv-border rounded-lg p-3">
              <div className="text-[11px] text-nv-ink-muted">Forward Net P&amp;L</div>
              <div
                className={`num text-base font-bold mt-1 ${
                  forwardStats.totalNetPnl >= 0 ? 'text-nv-positive' : 'text-nv-negative'
                }`}
              >
                {forwardStats.totalNetPnl >= 0 ? '+' : ''}
                {formatInrCompact(forwardStats.totalNetPnl)}
              </div>
              <div className="num text-[11px] text-nv-ink-subtle mt-0.5">
                Charges {formatInrCompact(forwardStats.totalCharges)}
              </div>
            </div>

            <div className="bg-nv-surface border border-nv-border rounded-lg p-3">
              <div className="text-[11px] text-nv-ink-muted">Cloud Sync</div>
              <div className="num text-base font-bold text-nv-ink mt-1">
                {userEmail ? 'Firestore Active' : 'Local Only'}
              </div>
              <div className="num text-[11px] text-nv-ink-subtle mt-0.5">
                strategy_trade_ledger
              </div>
            </div>
          </div>

          {/* Active & Paused Forward Deployments Table */}
          <div className="bg-nv-surface border border-nv-border rounded-lg overflow-hidden">
            <div className="px-4 py-2.5 border-b border-nv-border flex items-center justify-between">
              <span className="text-xs font-semibold text-nv-ink font-display">
                Deployed Forward Strategies ({deployments.length})
              </span>
              <span className="text-[11px] text-nv-ink-subtle">
                Every strategy records Win Rate, Target/SL Hits &amp; Sharpe independently
              </span>
            </div>

            {deployments.length === 0 ? (
              <div className="p-6 text-center text-xs text-nv-ink-muted">
                No strategies deployed for live forward testing yet. Use the deployment bar above, or deploy directly from the Nifty 500 Backtest Leaderboard or Pro Charts.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="bg-nv-chrome border-b border-nv-border text-[11px] uppercase text-nv-ink-muted">
                    <tr>
                      <th className="px-3 py-2">Strategy</th>
                      <th className="px-2 py-2">Scope</th>
                      <th className="px-2 py-2">Status</th>
                      <th className="px-2 py-2 text-right">Capital/Hit</th>
                      <th className="px-2 py-2 text-right">Open / Closed</th>
                      <th className="px-2 py-2 text-right">TGT / SL</th>
                      <th className="px-2 py-2 text-right">Win %</th>
                      <th className="px-2 py-2 text-right">Sharpe</th>
                      <th className="px-2 py-2 text-right">Net P&amp;L</th>
                      <th className="px-3 py-2 text-right">Controls</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-nv-border/60">
                    {deployments.map((dep) => {
                      const summary = forwardStats.perStrategy.find(
                        (s) => s.strategyId === dep.strategyId
                      );
                      return (
                        <tr key={dep.deploymentId} className="hover:bg-nv-surface-hover/70">
                          <td className="px-3 py-2">
                            <div className="font-semibold text-nv-ink">{dep.shortName}</div>
                            <div className="text-[11px] num text-nv-ink-subtle">
                              {dep.segment} · <span className={REGIME_TEXT[dep.regime]}>{dep.regime}</span>
                            </div>
                          </td>
                          <td className="px-2 py-2 num text-[11px] text-nv-ink-2">
                            {dep.universeMode.replace(/_/g, ' ')}
                          </td>
                          <td className="px-2 py-2">
                            <span
                              className={`num text-[11px] font-semibold px-1.5 py-0.5 rounded border ${
                                dep.status === 'ACTIVE'
                                  ? 'text-nv-positive bg-nv-positive/10 border-nv-positive/30'
                                  : dep.status === 'PAUSED'
                                  ? 'text-nv-accent bg-nv-accent/10 border-nv-accent/30'
                                  : 'text-nv-ink-subtle bg-nv-canvas border-nv-border'
                              }`}
                            >
                              {dep.status}
                            </span>
                          </td>
                          <td className="px-2 py-2 text-right num text-nv-ink">
                            {formatInrCompact(dep.capitalPerTradeInr)}
                          </td>
                          <td className="px-2 py-2 text-right num text-nv-ink">
                            {summary?.openTrades ?? 0} / {summary?.closedTrades ?? 0}
                          </td>
                          <td className="px-2 py-2 text-right num">
                            <span className="text-nv-positive">{summary?.targetHits ?? 0}</span> /{' '}
                            <span className="text-nv-negative">{summary?.stopLossHits ?? 0}</span>
                          </td>
                          <td className="px-2 py-2 text-right num text-nv-ink">
                            {(summary?.winRatePct ?? 0).toFixed(1)}%
                          </td>
                          <td className="px-2 py-2 text-right num text-nv-info font-semibold">
                            {(summary?.sharpeRatio ?? 0).toFixed(2)}
                          </td>
                          <td
                            className={`px-2 py-2 text-right num font-semibold ${
                              (summary?.netPnlInr ?? 0) >= 0 ? 'text-nv-positive' : 'text-nv-negative'
                            }`}
                          >
                            {(summary?.netPnlInr ?? 0) >= 0 ? '+' : ''}
                            {formatInrCompact(summary?.netPnlInr ?? 0)}
                          </td>
                          <td className="px-3 py-2 text-right">
                            <div className="inline-flex items-center gap-1">
                              {dep.status !== 'STOPPED' && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => void onToggleDeploymentStatus(dep.deploymentId)}
                                    title={dep.status === 'ACTIVE' ? 'Pause Forward Bot' : 'Resume Forward Bot'}
                                    className="p-1 text-nv-ink-muted hover:text-nv-accent cursor-pointer"
                                  >
                                    {dep.status === 'ACTIVE' ? (
                                      <Pause className="w-3.5 h-3.5" />
                                    ) : (
                                      <Play className="w-3.5 h-3.5" />
                                    )}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => void onStopDeployment(dep.deploymentId)}
                                    title="Stop & Lock Deployment"
                                    className="p-1 text-nv-ink-muted hover:text-nv-negative cursor-pointer"
                                  >
                                    <Square className="w-3.5 h-3.5" />
                                  </button>
                                </>
                              )}
                              {dep.status === 'STOPPED' && (
                                <button
                                  type="button"
                                  onClick={() => void onRemoveDeployment(dep.deploymentId)}
                                  title="Delete Stopped Deployment"
                                  className="p-1 text-nv-ink-muted hover:text-nv-negative cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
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

          {/* Forward Live Positions & Closed Hit Ledger (Multi-Leg F&O Premiums + Timestamps + Square Off) */}
          <LiveForwardTradesLedger
            forwardTrades={forwardTrades}
            strategies={combinedStrategies}
            brokerConfig={brokerConfig}
            fyersBudget={fyersBudget}
            pendingSignals={pendingSignals}
            skippedEntries={skippedEntries}
            squaringOffTradeId={squaringOffTradeId}
            isEvaluatingForward={isEvaluatingForward}
            lastEvaluatedAtIso={lastEvaluatedAtIso}
            forwardError={forwardError}
            onSquareOffTrade={onSquareOffForwardTrade}
            onRunForwardTickNow={onRunForwardTickNow}
            onOpenChart={onOpenChart}
          />
        </div>
      )}
    </div>
  );
};
