import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  BarChart2,
  BarChart3,
  Clock,
  Database,
  Eye,
  Play,
  RefreshCw,
  Send,
  ShieldAlert,
  Sparkles,
  Square,
  TrendingUp,
  Zap,
} from 'lucide-react';
import type {
  HilegaMilegaScanRow,
  HilegaTimeframe,
  HilegaUniverse,
} from '../../../server/services/hilegaMilegaService';
import type { HilegaSensitivityMode } from '../../../server/engines/hilegaMilegaEngine';
import type { HmGateMode, HmTradingStyle } from '../../../server/engines/hilegaStarEngine';
import type { StockRecord } from '../../types/market';
import type { BrokerConfig } from '../Modals/BrokerIntegrationModal';
import { HilegaReviewPanel } from './HilegaReviewPanel';
import { HilegaQuantJournalPanel } from './HilegaQuantJournalPanel';
import { HilegaExpiryHistoryPanel } from './HilegaExpiryHistoryPanel';
import { HilegaBacktestPanel } from './HilegaBacktestPanel';
import { HilegaLifecyclePanel } from './HilegaLifecyclePanel';

interface HilegaMilegaScreenerProps {
  stocks: StockRecord[];
  brokerConfig?: BrokerConfig;
  onInspectStock: (ticker: string) => void;
  onOpenChart?: (ticker: string, strategyId?: string) => void;
}

type SignalFilter =
  | 'ALL'
  | 'QUALIFIED'
  | 'REVERSAL_EARLY'
  | 'ADD_20'
  | 'BREAKOUT'
  | 'EXITS'
  | 'TOPS'
  | 'BOTTOMS';

const STYLE_OPTIONS: Array<{ id: HmTradingStyle; label: string; minBadge: string; hint: string }> = [
  { id: 'INTRADAY', label: 'Intraday', minBadge: '5★+', hint: '15m/5m + 1H HTF · VWAP, CPR, ORB, Candle, Vol Exhaustion' },
  { id: 'SWING', label: 'Swing', minBadge: '4–5★+', hint: '1D + 1W HTF · 20EMA ATR, 52W/Fib 61.8%, OBV/Delivery' },
  { id: 'POSITIONAL', label: 'Positional', minBadge: '4★+', hint: '1W + 1M HTF · 40W MA, ATH/Base, LH/HL Structure' },
  { id: 'INVESTMENT', label: 'Investment', minBadge: '4★+', hint: '1M + 1W · Real 10Y PE/PB, BEER, Breadth, VIX, FRED Macro' },
];

const MODE_OPTIONS: Array<{ id: HilegaSensitivityMode; label: string; hint: string }> = [
  { id: 'STATE_MACHINE', label: 'State Machine', hint: 'Exact Pine state machine (Reversal, Add @ 20 SMA, Breakout, Exits)' },
  { id: 'BALANCED_EARLY', label: 'Balanced Early', hint: 'EMA3×WMA21 + EMA(8) confirmation' },
  { id: 'AGGRESSIVE_EARLY', label: 'Aggressive Early', hint: 'Pure oscillator turn / divergence' },
  { id: 'CLASSIC_50', label: 'Classic (WMA>50)', hint: 'Traditional 50-cross confirmation' },
];

const TF_OPTIONS: Array<{ id: HilegaTimeframe; label: string; persona: string }> = [
  { id: '15m', label: '15m', persona: 'Intraday Trader' },
  { id: '1h', label: '1H', persona: 'Swing Trader' },
  { id: '1d', label: '1D', persona: 'Positional' },
  { id: '1w', label: '1W', persona: 'Investor' },
];

const SIGNAL_BADGE: Record<
  HilegaMilegaScanRow['signal'],
  { label: string; cls: string }
> = {
  BOTTOM_REVERSAL_BUY: {
    label: 'BOTTOM BUY',
    cls: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40',
  },
  ADD_LONG_20SMA: {
    label: 'ADD @ 20 SMA',
    cls: 'bg-teal-500/20 text-teal-300 border-teal-500/40',
  },
  HIGH_BREAKOUT_LONG: {
    label: 'HIGH BREAKOUT',
    cls: 'bg-indigo-500/20 text-indigo-300 border-indigo-500/40',
  },
  EXIT_LONG: {
    label: 'EXIT LONG',
    cls: 'bg-amber-500/20 text-amber-300 border-amber-500/40',
  },
  TOP_REVERSAL_SHORT: {
    label: 'TOP SHORT',
    cls: 'bg-rose-500/20 text-rose-300 border-rose-500/40',
  },
  ADD_SHORT_20SMA: {
    label: 'SHORT ADD @ 20 SMA',
    cls: 'bg-orange-500/20 text-orange-300 border-orange-500/40',
  },
  LOW_BREAKDOWN_SHORT: {
    label: 'LOW BREAKDOWN',
    cls: 'bg-red-500/20 text-red-300 border-red-500/40',
  },
  EXIT_SHORT: {
    label: 'EXIT SHORT',
    cls: 'bg-cyan-500/20 text-cyan-300 border-cyan-500/40',
  },
  EARLY_BULL_DIV: {
    label: 'EARLY BULL DIV',
    cls: 'bg-emerald-500/25 text-emerald-200 border-emerald-400/60',
  },
  EARLY_BUY_TURN: {
    label: 'EARLY BUY TURN',
    cls: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/50',
  },
  EARLY_WMA_HOOK: {
    label: 'EARLY WMA HOOK',
    cls: 'bg-teal-500/20 text-teal-300 border-teal-500/50',
  },
  BUY_ENTRY: {
    label: 'BUY ENTRY',
    cls: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40',
  },
  ADD_STRENGTH: {
    label: 'ADD (WMA > 50)',
    cls: 'bg-teal-500/20 text-teal-300 border-teal-500/40',
  },
  PULLBACK_20EMA: {
    label: '20 EMA PULLBACK',
    cls: 'bg-sky-500/20 text-sky-300 border-sky-500/40',
  },
  ADV_HIGH_BREAK: {
    label: 'ADV HIGH BREAK',
    cls: 'bg-indigo-500/20 text-indigo-300 border-indigo-500/40',
  },
  EARLY_BEAR_DIV: {
    label: 'EARLY BEAR DIV',
    cls: 'bg-rose-500/25 text-rose-200 border-rose-400/60',
  },
  EARLY_TRIM: {
    label: 'EARLY TRIM (50%)',
    cls: 'bg-amber-500/25 text-amber-200 border-amber-400/60',
  },
  EARLY_FULL_EXIT: {
    label: 'EARLY FULL EXIT',
    cls: 'bg-rose-500/25 text-rose-200 border-rose-500/60',
  },
  EARLY_SHORT: {
    label: 'EARLY SHORT',
    cls: 'bg-rose-500/20 text-rose-300 border-rose-500/50',
  },
  ADV_LOW_BREAK: {
    label: 'ADV BEAR TRAP',
    cls: 'bg-rose-500/20 text-rose-300 border-rose-500/40',
  },
  TOP_ZONE: {
    label: 'TOP (80–95 RSI)',
    cls: 'bg-amber-500/20 text-amber-300 border-amber-500/40',
  },
  BOTTOM_ZONE: {
    label: 'BOTTOM (10–20)',
    cls: 'bg-cyan-500/20 text-cyan-300 border-cyan-500/40',
  },
  FULL_EXIT: {
    label: 'EXIT (<50 & <20EMA)',
    cls: 'bg-rose-500/20 text-rose-300 border-rose-500/40',
  },
  SQUEEZE_SKIP: {
    label: 'BB SQUEEZE (SKIP)',
    cls: 'bg-slate-500/20 text-slate-300 border-slate-500/40',
  },
  NEUTRAL: {
    label: 'NEUTRAL',
    cls: 'bg-nv-canvas text-nv-ink-muted border-nv-border',
  },
};

export const HilegaMilegaScreener: React.FC<HilegaMilegaScreenerProps> = ({
  stocks,
  brokerConfig,
  onInspectStock,
  onOpenChart,
}) => {
  const [activeTab, setActiveTab] = useState<
    'SCAN' | 'LIFECYCLE' | 'REVIEW' | 'JOURNAL' | 'HISTORY' | 'BACKTEST'
  >('SCAN');
  const [universe, setUniverse] = useState<Exclude<HilegaUniverse, 'CUSTOM'>>('FNO_ALL');
  const [universeCounts, setUniverseCounts] = useState<
    Record<'NIFTY50' | 'FNO_ALL' | 'NIFTY_500' | 'ALL_NSE', number> | null
  >(null);
  const [skipIlliquid, setSkipIlliquid] = useState(false);
  const [timeframe, setTimeframe] = useState<HilegaTimeframe>('1d');
  const [style, setStyle] = useState<HmTradingStyle>('SWING');
  const [gateMode, setGateMode] = useState<HmGateMode>('STRICT_50');
  const [mode, setMode] = useState<HilegaSensitivityMode>('STATE_MACHINE');
  const [signalFilter, setSignalFilter] = useState<SignalFilter>('ALL');
  const [hideSqueeze, setHideSqueeze] = useState(true);
  const [expandedTicker, setExpandedTicker] = useState<string | null>(null);
  const [rows, setRows] = useState<HilegaMilegaScanRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [sendingTelegram, setSendingTelegram] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [lastScannedAt, setLastScannedAt] = useState<string | null>(null);
  const [lastScanKey, setLastScanKey] = useState<string | null>(null);
  const [scanProgress, setScanProgress] = useState<{
    scanned: number;
    total: number;
    cacheHits: number;
    skipped: number;
    alertsRecorded: number;
  } | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const currentConfigKey = `${universe}|${timeframe}|${style}|${mode}|${gateMode}|${skipIlliquid}`;
  const isSettingsDirty = lastScanKey !== null && lastScanKey !== currentConfigKey;

  useEffect(() => {
    let active = true;
    fetch('/api/hilega-milega/universes')
      .then((r) => r.json())
      .then(
        (json: {
          ok?: boolean;
          counts?: Record<'NIFTY50' | 'FNO_ALL' | 'NIFTY_500' | 'ALL_NSE', number>;
        }) => {
          if (active && json.ok && json.counts) {
            setUniverseCounts(json.counts);
          }
        }
      )
      .catch(() => {
        // non-fatal universe count fetch
      });
    return () => {
      active = false;
      abortRef.current?.abort();
    };
  }, []);

  const sortRowsLocal = useCallback(
    (list: HilegaMilegaScanRow[]) => {
      return [...list].sort((a, b) => {
        const aQ = a.sevenStar?.qualified ? 1 : 0;
        const bQ = b.sevenStar?.qualified ? 1 : 0;
        if (aQ !== bQ) return bQ - aQ;
        const aS = a.sevenStar?.finalStars ?? 0;
        const bS = b.sevenStar?.finalStars ?? 0;
        if (aS !== bS) return bS - aS;
        const aAct = a.signal !== 'NEUTRAL' && a.signal !== 'SQUEEZE_SKIP' ? 1 : 0;
        const bAct = b.signal !== 'NEUTRAL' && b.signal !== 'SQUEEZE_SKIP' ? 1 : 0;
        if (aAct !== bAct) return bAct - aAct;
        return b.score - a.score;
      });
    },
    []
  );

  const cancelScan = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    setLoading(false);
    setStatusMsg('Scan cancelled — showing all symbols scanned so far.');
  }, []);

  const runScan = useCallback(
    async (forceRefresh = false) => {
      abortRef.current?.abort();
      const ctrl = new AbortController();
      abortRef.current = ctrl;

      setLoading(true);
      setError(null);
      setStatusMsg(null);
      setRows([]);

      const hasLiveBroker = Boolean(brokerConfig?.accessToken);
      const chunkSize = hasLiveBroker ? 50 : 100;
      const merged = new Map<string, HilegaMilegaScanRow>();
      let offset = 0;
      let total = 0;
      let scannedSoFar = 0;
      let totalCacheHits = 0;
      let totalSkipped = 0;
      let totalAlertsRecorded = 0;

      setScanProgress({ scanned: 0, total: 0, cacheHits: 0, skipped: 0, alertsRecorded: 0 });

      try {
        while (!ctrl.signal.aborted) {
          const res = await fetch('/api/hilega-milega/scan', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            signal: ctrl.signal,
            body: JSON.stringify({
              universe,
              timeframe,
              mode,
              style,
              gateMode,
              skipIlliquid,
              offset,
              limit: chunkSize,
              forceRefresh,
              brokerConfig,
            }),
          });
          const json = (await res.json()) as {
            ok?: boolean;
            rows?: HilegaMilegaScanRow[];
            scannedCount?: number;
            totalUniverseCount?: number;
            hasMore?: boolean;
            nextOffset?: number;
            cacheHits?: number;
            skippedIlliquidCount?: number;
            generatedAtIso?: string;
            alertsRecorded?: number;
            error?: string;
          };
          if (!json.ok || !Array.isArray(json.rows)) {
            setError(json.error ?? 'Failed to run Hilega-Milega scan.');
            break;
          }

          for (const r of json.rows) {
            merged.set(r.ticker.toUpperCase(), r);
          }
          total = json.totalUniverseCount ?? merged.size;
          scannedSoFar += json.scannedCount ?? json.rows.length;
          totalCacheHits += json.cacheHits ?? 0;
          totalSkipped = json.skippedIlliquidCount ?? totalSkipped;
          totalAlertsRecorded += json.alertsRecorded ?? 0;

          setRows(sortRowsLocal(Array.from(merged.values())));
          setLastScannedAt(json.generatedAtIso ?? new Date().toISOString());
          setScanProgress({
            scanned: scannedSoFar,
            total,
            cacheHits: totalCacheHits,
            skipped: totalSkipped,
            alertsRecorded: totalAlertsRecorded,
          });

          if (!json.hasMore || !json.nextOffset || json.nextOffset <= offset) {
            setLastScanKey(currentConfigKey);
            setStatusMsg(
              `Completed ${scannedSoFar}/${total} (${totalCacheHits} cached${
                totalSkipped > 0 ? `, ${totalSkipped} illiquid skipped` : ''
              })${totalAlertsRecorded > 0 ? ` · logged ${totalAlertsRecorded} new 4★+ alert(s)` : ''}.`
            );
            break;
          }
          offset = json.nextOffset;
        }
      } catch (err) {
        if ((err as { name?: string })?.name !== 'AbortError') {
          setError(err instanceof Error ? err.message : 'Scan request failed.');
        }
      } finally {
        if (abortRef.current === ctrl) {
          abortRef.current = null;
          setLoading(false);
        }
      }
    },
    [
      universe,
      timeframe,
      mode,
      style,
      gateMode,
      skipIlliquid,
      brokerConfig,
      currentConfigKey,
      sortRowsLocal,
    ]
  );

  const sendTelegramAlert = async () => {
    const actionable = filteredRows.filter(
      (r) =>
        r.signal !== 'NEUTRAL' &&
        r.signal !== 'SQUEEZE_SKIP' &&
        r.signal !== 'EXIT_LONG' &&
        r.signal !== 'EXIT_SHORT'
    );
    const targets = actionable.length > 0 ? actionable.slice(0, 8) : filteredRows.slice(0, 5);
    if (targets.length === 0) {
      setStatusMsg('No setups available to broadcast.');
      return;
    }
    setSendingTelegram(true);
    try {
      const res = await fetch('/api/hilega-milega/telegram-alert', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rows: targets, style, mode }),
      });
      const json = (await res.json()) as { ok?: boolean; sentCount?: number; error?: string };
      if (json.ok) {
        setStatusMsg(
          `Broadcasted ${targets.length} Hilega-Milega setup(s) to Telegram (${json.sentCount ?? 0} client(s) notified).`
        );
      } else {
        setStatusMsg(json.error ?? 'Telegram broadcast failed.');
      }
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Telegram request error.');
    } finally {
      setSendingTelegram(false);
    }
  };

  const filteredRows = useMemo(() => {
    return rows.filter((r) => {
      if (hideSqueeze && r.bbSqueeze) return false;
      if (signalFilter === 'QUALIFIED') {
        return Boolean(r.sevenStar?.qualified);
      }
      if (signalFilter === 'REVERSAL_EARLY') {
        return (
          r.signal === 'BOTTOM_REVERSAL_BUY' ||
          r.signal === 'TOP_REVERSAL_SHORT' ||
          r.signal === 'EARLY_BULL_DIV' ||
          r.signal === 'EARLY_BUY_TURN' ||
          r.signal === 'EARLY_WMA_HOOK' ||
          r.signal === 'BUY_ENTRY' ||
          r.signal === 'EARLY_BEAR_DIV' ||
          r.signal === 'EARLY_SHORT'
        );
      }
      if (signalFilter === 'ADD_20') {
        return (
          r.signal === 'ADD_LONG_20SMA' ||
          r.signal === 'ADD_SHORT_20SMA' ||
          r.signal === 'ADD_STRENGTH' ||
          r.signal === 'PULLBACK_20EMA'
        );
      }
      if (signalFilter === 'BREAKOUT') {
        return (
          r.signal === 'HIGH_BREAKOUT_LONG' ||
          r.signal === 'LOW_BREAKDOWN_SHORT' ||
          r.signal === 'ADV_HIGH_BREAK' ||
          r.signal === 'ADV_LOW_BREAK'
        );
      }
      if (signalFilter === 'EXITS') {
        return (
          r.signal === 'EXIT_LONG' ||
          r.signal === 'EXIT_SHORT' ||
          r.signal === 'EARLY_TRIM' ||
          r.signal === 'EARLY_FULL_EXIT' ||
          r.signal === 'FULL_EXIT'
        );
      }
      if (signalFilter === 'TOPS') {
        return (
          r.signal === 'TOP_ZONE' ||
          (r.tbKind === 'TOP' && (r.tbStage === 'WATCH' || r.tbStage === 'ARMED' || r.tbStage === 'CONFIRMED'))
        );
      }
      if (signalFilter === 'BOTTOMS') {
        return (
          r.signal === 'BOTTOM_ZONE' ||
          (r.tbKind === 'BOTTOM' && (r.tbStage === 'WATCH' || r.tbStage === 'ARMED' || r.tbStage === 'CONFIRMED'))
        );
      }
      return true;
    });
  }, [rows, signalFilter, hideSqueeze]);

  const executeSignal = async (
    candidates: HilegaMilegaScanRow[],
    mode: 'PAPER' | 'LIVE_BROKER'
  ) => {
    if (candidates.length === 0) return;
    setStatusMsg(null);
    try {
      const res = await fetch('/api/hilega-milega/execute', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode,
          timeframe,
          brokerConfig,
          candidates: candidates.map((c) => ({
            ticker: c.ticker,
            side: c.side === 'SHORT' ? 'SELL' : 'BUY',
            entryPrice: c.entryPrice,
            stopLoss: c.stopLoss,
            cmp: c.cmp,
          })),
        }),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        processed?: Array<{ ticker: string; status: string; reason: string }>;
        error?: string;
      };
      if (!json.ok) {
        setStatusMsg(json.error ?? 'Execution failed.');
        return;
      }
      const count = json.processed?.length ?? 0;
      const sample = json.processed?.[0];
      setStatusMsg(
        count === 1 && sample
          ? `${sample.ticker}: ${sample.status} — ${sample.reason}`
          : `Dispatched ${count} Hilega-Milega (${timeframe}) trade(s) to ${mode}. Check Portfolio → Algo Execution.`
      );
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Algo dispatch error.');
    }
  };

  const actionableLongs = useMemo(
    () =>
      filteredRows.filter(
        (r) =>
          r.side === 'LONG' &&
          (r.signal === 'BOTTOM_REVERSAL_BUY' ||
            r.signal === 'ADD_LONG_20SMA' ||
            r.signal === 'HIGH_BREAKOUT_LONG' ||
            r.signal === 'EARLY_BULL_DIV' ||
            r.signal === 'EARLY_BUY_TURN' ||
            r.signal === 'EARLY_WMA_HOOK' ||
            r.signal === 'BUY_ENTRY' ||
            r.signal === 'ADD_STRENGTH' ||
            r.signal === 'PULLBACK_20EMA' ||
            r.signal === 'ADV_HIGH_BREAK')
      ),
    [filteredRows]
  );

  return (
    <div className="space-y-3">
      {/* Header & Controls */}
      <div className="rounded-xl border border-nv-border bg-nv-surface p-3.5 flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-0.5">
          <div className="flex items-center gap-2 text-xs font-bold text-nv-ink">
            <Activity className="w-4 h-4 text-emerald-400" />
            Hilega-Milega Unified Screener &amp; Algo Strategy
            <span className="px-2 py-0.5 rounded bg-nv-canvas border border-nv-border font-mono text-[10px] text-nv-ink-muted">
              RSI(9) · EMA(3)×WMA(21) · State Machine &amp; Early Lead · EMA(8/20) · BB Squeeze
            </span>
          </div>
          <p className="text-[11px] text-nv-ink-muted">
            Universe: {stocks.length} stocks ·{' '}
            {lastScannedAt ? `Updated ${new Date(lastScannedAt).toLocaleTimeString()}` : 'Scanning...'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* 4-Style 7-Star Selector */}
          <div className="inline-flex items-center rounded-lg bg-nv-canvas border border-nv-border p-0.5">
            {STYLE_OPTIONS.map((st) => (
              <button
                key={st.id}
                type="button"
                onClick={() => {
                  setStyle(st.id);
                  if (st.id === 'INTRADAY') setTimeframe('15m');
                  else if (st.id === 'SWING') setTimeframe('1d');
                  else if (st.id === 'POSITIONAL') setTimeframe('1w');
                  else setTimeframe('1M');
                }}
                title={st.hint}
                className={`px-2 py-1 rounded text-[11px] font-semibold cursor-pointer ${
                  style === st.id
                    ? 'bg-amber-400 text-slate-950 font-bold'
                    : 'text-nv-ink-muted hover:text-nv-ink'
                }`}
              >
                {st.label} <span className="hidden md:inline opacity-75 text-[10px]">{st.minBadge}</span>
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => setGateMode((g) => (g === 'STRICT_50' ? 'ALLOW_EARLY_TURN' : 'STRICT_50'))}
            title="Toggle ★2 Gate between Strict 50-cross and Early Extreme Turn (≥70/≤30)"
            className={`px-2 py-1 rounded-lg border text-[11px] font-semibold cursor-pointer ${
              gateMode === 'STRICT_50'
                ? 'bg-nv-canvas border-nv-border text-nv-ink-2'
                : 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
            }`}
          >
            Gate: {gateMode === 'STRICT_50' ? 'Strict 50' : 'Early Extreme'}
          </button>

          {/* Sensitivity Mode Switcher */}
          <div className="inline-flex items-center rounded-lg bg-nv-canvas border border-nv-border p-0.5">
            {MODE_OPTIONS.map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => setMode(m.id)}
                title={m.hint}
                className={`px-2 py-1 rounded text-[11px] font-semibold cursor-pointer ${
                  mode === m.id
                    ? 'bg-sky-500 text-slate-950 font-bold'
                    : 'text-nv-ink-muted hover:text-nv-ink'
                }`}
              >
                {m.label}
              </button>
            ))}
          </div>

          {/* Timeframe / Persona Switcher */}
          <div className="inline-flex items-center rounded-lg bg-nv-canvas border border-nv-border p-0.5">
            {TF_OPTIONS.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setTimeframe(t.id)}
                title={t.persona}
                className={`px-2.5 py-1 rounded text-[11px] font-semibold cursor-pointer ${
                  timeframe === t.id
                    ? 'bg-emerald-500 text-slate-950 font-bold'
                    : 'text-nv-ink-muted hover:text-nv-ink'
                }`}
              >
                {t.label} <span className="hidden sm:inline opacity-75">· {t.persona}</span>
              </button>
            ))}
          </div>

          <select
            value={universe}
            onChange={(e) => {
              const next = e.target.value as Exclude<HilegaUniverse, 'CUSTOM'>;
              setUniverse(next);
              setSkipIlliquid(next === 'ALL_NSE');
            }}
            aria-label="Universe filter"
            className="px-2 py-1.5 rounded-lg bg-nv-canvas border border-nv-border text-[11px] font-semibold text-nv-ink"
          >
            <option value="NIFTY50">
              Nifty 50{universeCounts ? ` (${universeCounts.NIFTY50})` : ''}
            </option>
            <option value="FNO_ALL">
              Nifty F&amp;O{universeCounts ? ` (${universeCounts.FNO_ALL})` : ''}
            </option>
            <option value="NIFTY_500">
              Nifty 500{universeCounts ? ` (${universeCounts.NIFTY_500})` : ''}
            </option>
            <option value="ALL_NSE">
              Entire NSE{universeCounts ? ` (${universeCounts.ALL_NSE})` : ''}
            </option>
          </select>

          <button
            type="button"
            onClick={() => void sendTelegramAlert()}
            disabled={sendingTelegram || rows.length === 0}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-sky-500/15 border border-sky-500/40 text-sky-300 text-xs font-semibold hover:bg-sky-500/25 cursor-pointer disabled:opacity-50"
          >
            <Send className="w-3.5 h-3.5" />
            {sendingTelegram ? 'Sending...' : 'Telegram'}
          </button>

          {loading ? (
            <button
              type="button"
              onClick={cancelScan}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-rose-500/20 border border-rose-500/40 text-xs font-bold text-rose-300 hover:bg-rose-500/30 cursor-pointer"
            >
              <Square className="w-3 h-3 fill-current" />
              Cancel Scan
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void runScan(rows.length > 0 && !isSettingsDirty)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer border ${
                lastScanKey === null || isSettingsDirty
                  ? 'bg-emerald-500 hover:bg-emerald-400 text-slate-950 border-emerald-400'
                  : 'bg-nv-canvas border-nv-border text-nv-ink hover:border-sky-500/50'
              }`}
            >
              <RefreshCw className="w-3.5 h-3.5" />
              {lastScanKey === null
                ? 'Start Scan'
                : isSettingsDirty
                  ? 'Scan New Settings'
                  : 'Refresh Scan'}
            </button>
          )}

          {actionableLongs.length > 0 && (
            <button
              type="button"
              onClick={() => void executeSignal(actionableLongs.slice(0, 5), 'PAPER')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-bold cursor-pointer"
            >
              <Play className="w-3.5 h-3.5" />
              Paper Execute Top {Math.min(5, actionableLongs.length)}
            </button>
          )}
        </div>
      </div>

      {/* 6-Tab Navigation Bar */}
      <div className="flex flex-wrap items-center gap-1.5 border-b border-nv-border pb-2">
        {(
          [
            { id: 'SCAN', label: 'Live Scan', icon: Activity },
            { id: 'LIFECYCLE', label: 'Signal Tracker (CE/PE)', icon: Zap },
            { id: 'REVIEW', label: 'Review Ledger', icon: Clock },
            { id: 'JOURNAL', label: 'Quant Journal', icon: TrendingUp },
            { id: 'HISTORY', label: 'Expiry History (DB)', icon: Database },
            { id: 'BACKTEST', label: 'Backtest', icon: BarChart3 },
          ] as const
        ).map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold border cursor-pointer transition-colors ${
                active
                  ? 'bg-amber-400 text-slate-950 border-amber-300'
                  : 'bg-nv-surface text-nv-ink-muted border-nv-border hover:text-nv-ink'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {tab.label}
            </button>
          );
        })}
      </div>

      {activeTab === 'LIFECYCLE' && (
        <HilegaLifecyclePanel
          brokerConfig={brokerConfig}
          onInspectStock={onInspectStock}
        />
      )}

      {activeTab === 'REVIEW' && (
        <HilegaReviewPanel
          brokerConfig={brokerConfig}
          defaultStyle={style}
          onInspectStock={onInspectStock}
        />
      )}

      {activeTab === 'JOURNAL' && (
        <HilegaQuantJournalPanel
          universe={universe}
          style={style}
          mode={mode}
          gateMode={gateMode}
          brokerConfig={brokerConfig}
        />
      )}

      {activeTab === 'HISTORY' && <HilegaExpiryHistoryPanel />}

      {activeTab === 'BACKTEST' && (
        <HilegaBacktestPanel
          universe={universe}
          style={style}
          mode={mode}
          gateMode={gateMode}
          brokerConfig={brokerConfig}
        />
      )}

      {activeTab === 'SCAN' && (
        <>

      {/* Signal Filter Pills */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-1">
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              { id: 'ALL', label: `All (${rows.length})` },
              { id: 'QUALIFIED', label: `Qualified ★ (${rows.filter((r) => r.sevenStar?.qualified).length})` },
              { id: 'REVERSAL_EARLY', label: 'Bottom/Top & Early Entry' },
              { id: 'ADD_20', label: 'Add @ 20 SMA/EMA' },
              { id: 'BREAKOUT', label: 'Breakout / Breakdown' },
              { id: 'EXITS', label: 'Exits / Trims' },
              { id: 'TOPS', label: 'Tops (80–95 RSI)' },
              { id: 'BOTTOMS', label: 'Bottoms (10–20 RSI)' },
            ] as Array<{ id: SignalFilter; label: string }>
          ).map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setSignalFilter(f.id)}
              className={`px-2.5 py-1 rounded-md text-[11px] font-semibold border cursor-pointer ${
                signalFilter === f.id
                  ? 'bg-sky-500/20 text-sky-300 border-sky-500/40'
                  : 'bg-nv-surface text-nv-ink-muted border-nv-border hover:text-nv-ink'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <label className="inline-flex items-center gap-1.5 text-xs text-nv-ink-2 cursor-pointer">
            <input
              type="checkbox"
              checked={skipIlliquid}
              onChange={(e) => setSkipIlliquid(e.target.checked)}
              className="accent-emerald-400"
            />
            Skip illiquid (&lt;₹10)
          </label>
          <label className="inline-flex items-center gap-1.5 text-xs text-nv-ink-2 cursor-pointer">
            <input
              type="checkbox"
              checked={hideSqueeze}
              onChange={(e) => setHideSqueeze(e.target.checked)}
              className="accent-amber-400"
            />
            Skip BB Squeeze (Sideways Markets)
          </label>
        </div>
      </div>

      {/* Progressive Chunked Scan Progress Bar */}
      {loading && scanProgress && (
        <div className="rounded-lg border border-sky-500/40 bg-sky-500/10 px-3 py-2 space-y-1.5">
          <div className="flex items-center justify-between text-[11px] font-semibold text-sky-200 tabular-nums">
            <span>
              Scanning {universe} ({timeframe} · {style}): {scanProgress.scanned}
              {scanProgress.total > 0 ? ` / ${scanProgress.total}` : ''}
              {scanProgress.total > 0
                ? ` (${Math.min(100, Math.round((scanProgress.scanned / scanProgress.total) * 100))}%)`
                : ''}
            </span>
            <span>
              {rows.length} loaded · {scanProgress.cacheHits} cached
              {scanProgress.skipped > 0 ? ` · ${scanProgress.skipped} skipped` : ''}
            </span>
          </div>
          <div className="h-1.5 w-full rounded-full bg-nv-canvas overflow-hidden">
            <div
              className="h-full bg-emerald-400 transition-all duration-300"
              style={{
                width:
                  scanProgress.total > 0
                    ? `${Math.min(100, (scanProgress.scanned / scanProgress.total) * 100)}%`
                    : '12%',
              }}
            />
          </div>
        </div>
      )}

      {/* Manual Scan Prompt when idle or settings changed */}
      {!loading && (lastScanKey === null || isSettingsDirty) && (
        <div className="rounded-lg border border-amber-500/35 bg-amber-500/10 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-200">
          <span>
            {lastScanKey === null
              ? `Ready to scan ${universe} on ${timeframe} (${style} · ${mode}). Auto-scan on switch is OFF.`
              : `Settings changed to ${universe} · ${timeframe} (${style} · ${mode}). Click "Scan New Settings" to run.`}
          </span>
          <button
            type="button"
            onClick={() => void runScan(false)}
            className="px-2.5 py-1 rounded bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold text-[11px] cursor-pointer"
          >
            Start Scan Now
          </button>
        </div>
      )}

      {statusMsg && (
        <div className="rounded-lg border border-sky-500/40 bg-sky-500/10 px-3 py-2 text-xs text-sky-300">
          {statusMsg}
        </div>
      )}

      {error && (
        <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-300 flex items-center gap-2">
          <ShieldAlert className="w-4 h-4" />
          {error}
        </div>
      )}

      {/* Results Table */}
      <div className="rounded-xl border border-nv-border bg-nv-surface overflow-x-auto">
        <table className="w-full text-left border-collapse text-xs">
          <thead>
            <tr className="border-b border-nv-border text-[10px] uppercase text-nv-ink-muted bg-nv-canvas/60">
              <th className="py-2 px-3">Ticker</th>
              <th className="py-2 px-2">VGM</th>
              <th className="py-2 px-2">CMP</th>
              <th className="py-2 px-2">RSI(9)</th>
              <th className="py-2 px-2">EMA(3)</th>
              <th className="py-2 px-2">WMA(21) / Spread</th>
              <th className="py-2 px-2">8 / 20 EMA</th>
              <th className="py-2 px-2">Signal</th>
              <th className="py-2 px-2">7★ Score</th>
              <th className="py-2 px-2">T/B Confluence</th>
              <th className="py-2 px-2">SL (Low / 20EMA)</th>
              <th className="py-2 px-3 text-right">Actions</th>
            </tr>
          </thead>
          <tbody>
            {filteredRows.length === 0 ? (
              <tr>
                <td colSpan={12} className="py-10 text-center text-nv-ink-muted">
                  {loading
                    ? `Scanning ${timeframe} candles for Hilega-Milega setups...`
                    : 'No stocks match the selected Hilega-Milega filter.'}
                </td>
              </tr>
            ) : (
              filteredRows.map((r) => {
                const badge = SIGNAL_BADGE[r.signal];
                const ss = r.sevenStar;
                const isExpanded = expandedTicker === r.ticker;
                return (
                  <React.Fragment key={r.ticker}>
                  <tr
                    className="border-b border-nv-border/60 hover:bg-nv-canvas/50 transition-colors"
                  >
                    <td className="py-2 px-3">
                      <div className="font-mono font-bold text-nv-ink">{r.ticker}</div>
                      <div className="text-[10px] text-nv-ink-muted">{r.sector}</div>
                    </td>
                    <td className="py-2 px-2 font-mono">
                      <span className="px-1.5 py-0.5 rounded bg-nv-canvas border border-nv-border text-[10px]">
                        {Math.round(r.vgmScore)}-{r.vgmGrade}
                      </span>
                    </td>
                    <td className="py-2 px-2 font-mono text-nv-ink">
                      ₹{r.cmp.toFixed(2)}
                    </td>
                    <td
                      className={`py-2 px-2 font-mono font-bold ${
                        r.rsi9 >= 80
                          ? 'text-amber-300'
                          : r.rsi9 > 50
                            ? 'text-emerald-400'
                            : r.rsi9 <= 20
                              ? 'text-cyan-300'
                              : 'text-rose-400'
                      }`}
                    >
                      {r.rsi9.toFixed(1)}
                    </td>
                    <td className="py-2 px-2 font-mono text-emerald-400">
                      {r.ema3.toFixed(1)}
                    </td>
                    <td className="py-2 px-2 font-mono text-rose-400">
                      {r.wma21.toFixed(1)}
                      <span
                        className={`block text-[10px] ${
                          (r.spread ?? r.ema3 - r.wma21) >= 0 ? 'text-emerald-400' : 'text-rose-400'
                        }`}
                      >
                        {(r.spread ?? r.ema3 - r.wma21) >= 0 ? '+' : ''}
                        {(r.spread ?? r.ema3 - r.wma21).toFixed(1)} sprd
                      </span>
                    </td>
                    <td className="py-2 px-2 font-mono text-nv-ink-2">
                      ₹{(r.ema8 ?? r.ema20).toFixed(1)} / ₹{r.ema20.toFixed(1)}
                      <span className="block text-[10px] text-nv-ink-muted">
                        8E {r.distToEma8Pct >= 0 ? '+' : ''}
                        {(r.distToEma8Pct ?? 0).toFixed(1)}% · 20E {r.distToEma20Pct >= 0 ? '+' : ''}
                        {r.distToEma20Pct.toFixed(1)}%
                      </span>
                    </td>
                    <td className="py-2 px-2">
                      <span
                        title={r.headline}
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[10px] font-bold ${badge.cls}`}
                      >
                        <Sparkles className="w-2.5 h-2.5" />
                        {badge.label}
                      </span>
                      <div className="text-[10px] text-nv-ink-muted mt-0.5 max-w-[230px] truncate">
                        {r.reasons[0] ?? r.headline}
                      </div>
                    </td>
                    <td className="py-2 px-2 font-mono">
                      {ss ? (
                        <button
                          type="button"
                          onClick={() => setExpandedTicker(isExpanded ? null : r.ticker)}
                          title="Click to inspect full 7-star breakdown"
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[10px] font-bold cursor-pointer ${
                            ss.qualified
                              ? ss.direction === 'TOP'
                                ? 'bg-rose-500/25 text-rose-200 border-rose-400/60'
                                : 'bg-emerald-500/25 text-emerald-200 border-emerald-400/60'
                              : 'bg-nv-canvas text-nv-ink-muted border-nv-border'
                          }`}
                        >
                          {ss.direction !== 'NONE' ? ss.direction : '—'} ★ {ss.finalStars}/{ss.activeStarsDenominator}
                          {ss.penaltyStars > 0 ? ` (-${ss.penaltyStars})` : ''}
                        </button>
                      ) : (
                        <span className="text-nv-ink-muted text-[10px]">—</span>
                      )}
                    </td>
                    <td className="py-2 px-2 font-mono">
                      {r.tbKind && r.tbKind !== 'NONE' && r.tbStage && r.tbStage !== 'NONE' ? (
                        <div title={(r.tbFactors ?? []).join(' · ')}>
                          <span
                            className={`inline-flex items-center px-1.5 py-0.5 rounded border text-[10px] font-bold ${
                              r.tbKind === 'TOP'
                                ? r.tbStage === 'CONFIRMED'
                                  ? 'bg-rose-500/25 text-rose-200 border-rose-400/60'
                                  : r.tbStage === 'ARMED'
                                    ? 'bg-amber-500/20 text-amber-300 border-amber-500/40'
                                    : 'bg-slate-500/15 text-slate-300 border-slate-500/30'
                                : r.tbStage === 'CONFIRMED'
                                  ? 'bg-teal-500/25 text-teal-200 border-teal-400/60'
                                  : r.tbStage === 'ARMED'
                                    ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                                    : 'bg-slate-500/15 text-slate-300 border-slate-500/30'
                            }`}
                          >
                            {r.tbKind === 'TOP' ? 'TOP' : 'BTM'}{' '}
                            {r.tbKind === 'TOP' ? (r.topScore ?? 0) : (r.bottomScore ?? 0)} · {r.tbStage}
                          </span>
                          {(r.tbFactors?.length ?? 0) > 0 && (
                            <div className="text-[10px] text-nv-ink-muted mt-0.5 max-w-[165px] truncate">
                              {r.tbFactors![0]}
                            </div>
                          )}
                        </div>
                      ) : (
                        <span className="text-nv-ink-muted text-[10px]">—</span>
                      )}
                    </td>
                    <td className="py-2 px-2 font-mono text-rose-300">
                      ₹{r.stopLoss.toFixed(2)}
                    </td>
                    <td className="py-2 px-3 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => onInspectStock(r.ticker)}
                          title="Inspect Fundamentals"
                          className="p-1.5 rounded bg-nv-canvas border border-nv-border text-nv-ink-2 hover:text-nv-ink cursor-pointer"
                        >
                          <Eye className="w-3.5 h-3.5" />
                        </button>
                        {onOpenChart && (
                          <button
                            type="button"
                            onClick={() => onOpenChart(r.ticker, 'HILEGA_MILEGA')}
                            title="Open Chart"
                            className="p-1.5 rounded bg-nv-canvas border border-nv-border text-sky-400 hover:bg-sky-500/15 cursor-pointer"
                          >
                            <BarChart2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => void executeSignal([r], 'PAPER')}
                          title="Send to Paper Algo (20 EMA / Candle Low SL)"
                          className="px-2 py-1 rounded bg-emerald-500/15 border border-emerald-500/40 text-emerald-300 hover:bg-emerald-500/25 text-[10px] font-bold cursor-pointer"
                        >
                          Paper
                        </button>
                        <button
                          type="button"
                          onClick={() => void executeSignal([r], 'LIVE_BROKER')}
                          title="Route Live Broker Order (Upstox/Fyers)"
                          className="inline-flex items-center gap-0.5 px-2 py-1 rounded bg-amber-500/15 border border-amber-500/40 text-amber-300 hover:bg-amber-500/25 text-[10px] font-bold cursor-pointer"
                        >
                          <Zap className="w-3 h-3" />
                          Live
                        </button>
                      </div>
                    </td>
                  </tr>
                  {isExpanded && ss && (
                    <tr className="bg-nv-canvas/70 border-b border-nv-border">
                      <td colSpan={12} className="px-4 py-3 text-[11px]">
                        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-2 mb-2">
                          {ss.stars.map((st) => (
                            <div
                              key={st.star}
                              className={`rounded border px-2 py-1.5 ${
                                st.na
                                  ? 'border-nv-border text-nv-ink-muted'
                                  : st.passed
                                    ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200'
                                    : 'border-nv-border bg-nv-surface text-nv-ink-muted'
                              }`}
                            >
                              <div className="font-bold">
                                {st.na ? '○' : st.passed ? '✔' : '✘'} ★{st.star} {st.label}
                              </div>
                              <div className="text-[10px] opacity-85 mt-0.5">{st.detail}</div>
                            </div>
                          ))}
                        </div>
                        <div className="flex flex-wrap items-center gap-4 text-[10px] text-nv-ink-2">
                          <span><strong>Style:</strong> {ss.style} ({ss.mainTimeframe} + {ss.htfTimeframe} HTF)</span>
                          <span><strong>Gate:</strong> {ss.gateModeUsed}</span>
                          <span><strong>Action:</strong> {ss.actionHint}</span>
                          <span><strong>Stop:</strong> {ss.stopHint}</span>
                          <span><strong>Exit:</strong> {ss.exitHint}</span>
                          {ss.penalties.length > 0 && (
                            <span className="text-amber-300">
                              <strong>Penalties:</strong> {ss.penalties.map((p) => `${p.code} (-${p.deduction}★)`).join(', ')}
                            </span>
                          )}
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
      </div>
        </>
      )}
    </div>
  );
};
