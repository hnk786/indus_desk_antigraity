import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { authFetch } from '../../lib/authFetch';
import { getActiveBrokerConfig } from '../../utils/brokerHeaders';
import {
  Activity,
  BarChart2,
  Eye,
  Play,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  Zap,
} from 'lucide-react';
import type {
  HilegaMilegaScanRow,
  HilegaTimeframe,
} from '../../../server/services/hilegaMilegaService';
import type { HilegaSensitivityMode } from '../../../server/engines/hilegaMilegaEngine';
import type { HmGateMode, HmTradingStyle } from '../../../server/engines/hilegaStarEngine';
import type { StockRecord } from '../../types/market';
import type { BrokerConfig } from '../Modals/BrokerIntegrationModal';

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

const TF_OPTIONS: Array<{ id: HilegaTimeframe; label: string; persona: string; defaultStyle: HmTradingStyle }> = [
  { id: '15m', label: '15m', persona: 'Intraday', defaultStyle: 'INTRADAY' },
  { id: '1h', label: '1H', persona: 'Hourly Swing', defaultStyle: 'SWING' },
  { id: '1d', label: '1D', persona: 'Swing', defaultStyle: 'SWING' },
  { id: '1w', label: '1W', persona: 'Positional', defaultStyle: 'POSITIONAL' },
  { id: '1M', label: '1M', persona: 'Investor', defaultStyle: 'INVESTMENT' },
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
  const [timeframe, setTimeframe] = useState<HilegaTimeframe>('1d');
  const [style, setStyle] = useState<HmTradingStyle>('SWING');
  const [gateMode, setGateMode] = useState<HmGateMode>('STRICT_50');
  const [mode, setMode] = useState<HilegaSensitivityMode>('STATE_MACHINE');
  const [signalFilter, setSignalFilter] = useState<SignalFilter>('ALL');
  const [hideSqueeze, setHideSqueeze] = useState(true);
  const [expandedTicker, setExpandedTicker] = useState<string | null>(null);
  const [rows, setRows] = useState<HilegaMilegaScanRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [lastScannedAt, setLastScannedAt] = useState<string | null>(null);
  const [scannedTf, setScannedTf] = useState<HilegaTimeframe | null>(null);
  const [scannedHtf, setScannedHtf] = useState<HilegaTimeframe | null>(null);
  const [wasCached, setWasCached] = useState(false);

  const scanSeqRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);

  const runScan = useCallback(
    async (forceRefresh = false) => {
      abortRef.current?.abort();
      const ctrl = new AbortController();
      abortRef.current = ctrl;
      const seq = ++scanSeqRef.current;

      setLoading(true);
      setError(null);
      try {
        const effectiveBroker =
          brokerConfig?.accessToken && brokerConfig.accessToken.trim().length > 4
            ? brokerConfig
            : getActiveBrokerConfig();
        const res = await authFetch('/api/hilega-milega/scan', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: ctrl.signal,
          body: JSON.stringify({
            timeframe,
            mode,
            style,
            gateMode,
            forceRefresh,
            brokerConfig: effectiveBroker,
          }),
        });
        const json = (await res.json()) as {
          ok?: boolean;
          timeframe?: HilegaTimeframe;
          htfTimeframe?: HilegaTimeframe | null;
          cached?: boolean;
          rows?: HilegaMilegaScanRow[];
          generatedAtIso?: string;
          error?: string;
        };
        if (seq !== scanSeqRef.current) return;
        if (!json.ok || !Array.isArray(json.rows)) {
          setError(json.error ?? 'Failed to run Hilega-Milega scan.');
          return;
        }
        setRows(json.rows);
        setScannedTf(json.timeframe ?? timeframe);
        setScannedHtf(json.htfTimeframe ?? null);
        setWasCached(Boolean(json.cached));
        setLastScannedAt(json.generatedAtIso ?? new Date().toISOString());
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        if (seq !== scanSeqRef.current) return;
        setError(err instanceof Error ? err.message : 'Scan request failed.');
      } finally {
        if (seq === scanSeqRef.current) {
          setLoading(false);
        }
      }
    },
    [timeframe, mode, style, gateMode, brokerConfig]
  );

  useEffect(() => {
    void runScan(false);
    return () => {
      abortRef.current?.abort();
    };
  }, [runScan]);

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
          <p className="text-[11px] text-nv-ink-muted flex flex-wrap items-center gap-2">
            <span>Universe: {stocks.length} stocks</span>
            {scannedTf && (
              <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/30 font-mono text-[10px] text-emerald-300">
                Active: {scannedTf.toUpperCase()}
                {scannedHtf ? ` (+ ${scannedHtf.toUpperCase()} HTF)` : ''}
                {wasCached ? ' · cached' : ''}
              </span>
            )}
            <span>
              {loading
                ? `Scanning ${timeframe.toUpperCase()}...`
                : lastScannedAt
                  ? `Updated ${new Date(lastScannedAt).toLocaleTimeString()}`
                  : 'Scanning...'}
            </span>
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
                onClick={() => {
                  setTimeframe(t.id);
                  setStyle(t.defaultStyle);
                }}
                title={`${t.persona} (${t.defaultStyle} 7★)`}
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

          <button
            type="button"
            onClick={() => void runScan(true)}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-nv-canvas border border-nv-border text-xs font-semibold text-nv-ink hover:border-sky-500/50 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            {loading ? 'Scanning...' : 'Refresh Scan'}
          </button>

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
      <div
        className={`rounded-xl border border-nv-border bg-nv-surface overflow-x-auto transition-opacity ${
          loading && filteredRows.length > 0 ? 'opacity-60 pointer-events-none' : ''
        }`}
      >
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
    </div>
  );
};
