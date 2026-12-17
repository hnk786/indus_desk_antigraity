import React, { useCallback, useEffect, useMemo, useState } from 'react';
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
  | 'LONG_SETUPS'
  | 'SHORT_SETUPS'
  | 'SQUEEZE_IGNITION'
  | 'DIV_EXHAUSTION';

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
  SQUEEZE_IGNITION_BUY: {
    label: 'SQZ IGNITION BUY',
    cls: 'bg-emerald-500/30 text-emerald-200 border-emerald-400/60',
  },
  BOTTOM_REVERSAL_BUY: {
    label: 'BOTTOM HOOK BUY',
    cls: 'bg-cyan-500/25 text-cyan-200 border-cyan-400/50',
  },
  SELL_ENTRY: {
    label: 'SELL / SHORT',
    cls: 'bg-rose-500/20 text-rose-300 border-rose-500/40',
  },
  SHORT_ADD_STRENGTH: {
    label: 'SHORT ADD (WMA<50)',
    cls: 'bg-rose-500/20 text-rose-300 border-rose-500/40',
  },
  SHORT_PULLBACK_20EMA: {
    label: '20 EMA REJECT SHORT',
    cls: 'bg-orange-500/20 text-orange-300 border-orange-500/40',
  },
  ADV_LOW_BREAK: {
    label: '50-LINE BULL TRAP',
    cls: 'bg-rose-500/25 text-rose-200 border-rose-400/50',
  },
  SQUEEZE_IGNITION_SELL: {
    label: 'SQZ IGNITION SHORT',
    cls: 'bg-rose-500/30 text-rose-200 border-rose-400/60',
  },
  BEAR_DIVERGENCE_TOP: {
    label: 'TOP BEAR DIV',
    cls: 'bg-amber-500/25 text-amber-200 border-amber-400/50',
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

const LONG_SIGNALS = new Set<HilegaMilegaScanRow['signal']>([
  'BUY_ENTRY',
  'ADD_STRENGTH',
  'PULLBACK_20EMA',
  'ADV_HIGH_BREAK',
  'SQUEEZE_IGNITION_BUY',
  'BOTTOM_REVERSAL_BUY',
]);

const SHORT_SIGNALS = new Set<HilegaMilegaScanRow['signal']>([
  'SELL_ENTRY',
  'SHORT_ADD_STRENGTH',
  'SHORT_PULLBACK_20EMA',
  'ADV_LOW_BREAK',
  'SQUEEZE_IGNITION_SELL',
  'BEAR_DIVERGENCE_TOP',
  'FULL_EXIT',
]);

export const HilegaMilegaScreener: React.FC<HilegaMilegaScreenerProps> = ({
  stocks,
  brokerConfig,
  onInspectStock,
  onOpenChart,
}) => {
  const [timeframe, setTimeframe] = useState<HilegaTimeframe>('1d');
  const [signalFilter, setSignalFilter] = useState<SignalFilter>('ALL');
  const [hideSqueeze, setHideSqueeze] = useState(true);
  const [useMtfFilter, setUseMtfFilter] = useState(true);
  const [onlyMtfAligned, setOnlyMtfAligned] = useState(false);
  const [rows, setRows] = useState<HilegaMilegaScanRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [lastScannedAt, setLastScannedAt] = useState<string | null>(null);

  const runScan = useCallback(
    async (forceRefresh = false) => {
      setLoading(true);
      setError(null);
      try {
        const res = await fetch('/api/hilega-milega/scan', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            timeframe,
            useMtfFilter,
            forceRefresh,
            brokerConfig,
          }),
        });
        const json = (await res.json()) as {
          ok?: boolean;
          rows?: HilegaMilegaScanRow[];
          generatedAtIso?: string;
          error?: string;
        };
        if (!json.ok || !Array.isArray(json.rows)) {
          setError(json.error ?? 'Failed to run Hilega-Milega scan.');
          return;
        }
        setRows(json.rows);
        setLastScannedAt(json.generatedAtIso ?? new Date().toISOString());
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Scan request failed.');
      } finally {
        setLoading(false);
      }
    },
    [timeframe, useMtfFilter, brokerConfig]
  );

  useEffect(() => {
    void runScan(false);
  }, [runScan]);

  const filteredRows = useMemo(() => {
    return rows.filter((r) => {
      if (hideSqueeze && r.bbSqueeze) return false;
      if (onlyMtfAligned && !r.mtfAligned) return false;
      if (signalFilter === 'LONG_SETUPS') return LONG_SIGNALS.has(r.signal);
      if (signalFilter === 'SHORT_SETUPS') return SHORT_SIGNALS.has(r.signal);
      if (signalFilter === 'SQUEEZE_IGNITION') {
        return (
          r.signal === 'SQUEEZE_IGNITION_BUY' ||
          r.signal === 'SQUEEZE_IGNITION_SELL'
        );
      }
      if (signalFilter === 'DIV_EXHAUSTION') {
        return (
          r.signal === 'BEAR_DIVERGENCE_TOP' ||
          r.signal === 'TOP_ZONE' ||
          r.signal === 'BOTTOM_ZONE' ||
          r.signal === 'BOTTOM_REVERSAL_BUY'
        );
      }
      return true;
    });
  }, [rows, signalFilter, hideSqueeze, onlyMtfAligned]);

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
    () => filteredRows.filter((r) => LONG_SIGNALS.has(r.signal) && r.mtfAligned),
    [filteredRows]
  );

  return (
    <div className="space-y-3">
      {/* Header & Controls */}
      <div className="rounded-xl border border-nv-border bg-nv-surface p-3.5 flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-0.5">
          <div className="flex items-center gap-2 text-xs font-bold text-nv-ink">
            <Activity className="w-4 h-4 text-emerald-400" />
            Hilega-Milega 12-Setup Playbook &amp; Algo Strategy
            <span className="px-2 py-0.5 rounded bg-nv-canvas border border-nv-border font-mono text-[10px] text-nv-ink-muted">
              RSI(9) · EMA(3) · WMA(21) · 20 EMA · BB Squeeze · MTF Anchor
            </span>
          </div>
          <p className="text-[11px] text-nv-ink-muted">
            Universe: {stocks.length} stocks ·{' '}
            {lastScannedAt ? `Updated ${new Date(lastScannedAt).toLocaleTimeString()}` : 'Scanning...'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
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
              { id: 'LONG_SETUPS', label: 'Long Setups (6)' },
              { id: 'SHORT_SETUPS', label: 'Short / Sell Setups (6)' },
              { id: 'SQUEEZE_IGNITION', label: 'BB Squeeze Ignition' },
              { id: 'DIV_EXHAUSTION', label: 'Divergence & Top/Bottom' },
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
              checked={onlyMtfAligned}
              onChange={(e) => {
                setUseMtfFilter(true);
                setOnlyMtfAligned(e.target.checked);
              }}
              className="accent-emerald-400"
            />
            HTF Aligned Only
          </label>
          <label className="inline-flex items-center gap-1.5 text-xs text-nv-ink-2 cursor-pointer">
            <input
              type="checkbox"
              checked={hideSqueeze}
              onChange={(e) => setHideSqueeze(e.target.checked)}
              className="accent-amber-400"
            />
            Skip BB Squeeze
          </label>
        </div>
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
      <div className="rounded-xl border border-nv-border bg-nv-surface overflow-x-auto">
        <table className="w-full text-left border-collapse text-xs">
          <thead>
            <tr className="border-b border-nv-border text-[10px] uppercase text-nv-ink-muted bg-nv-canvas/60">
              <th className="py-2 px-3">Ticker</th>
              <th className="py-2 px-2">VGM</th>
              <th className="py-2 px-2">CMP</th>
              <th className="py-2 px-2">RSI(9)</th>
              <th className="py-2 px-2">EMA(3)</th>
              <th className="py-2 px-2">WMA(21)</th>
              <th className="py-2 px-2">20 EMA</th>
              <th className="py-2 px-2">HTF Anchor</th>
              <th className="py-2 px-2">Signal</th>
              <th className="py-2 px-2">SL (Low / 20EMA)</th>
              <th className="py-2 px-3 text-right">Actions</th>
            </tr>
          </thead>
          <tbody>
            {filteredRows.length === 0 ? (
              <tr>
                <td colSpan={11} className="py-10 text-center text-nv-ink-muted">
                  {loading
                    ? `Scanning ${timeframe} candles + HTF anchor for Hilega-Milega setups...`
                    : 'No stocks match the selected Hilega-Milega filter.'}
                </td>
              </tr>
            ) : (
              filteredRows.map((r) => {
                const badge = SIGNAL_BADGE[r.signal];
                return (
                  <tr
                    key={r.ticker}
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
                    </td>
                    <td className="py-2 px-2 font-mono text-nv-ink-2">
                      ₹{r.ema20.toFixed(1)}
                      <span className="block text-[10px] text-nv-ink-muted">
                        {r.distToEma20Pct >= 0 ? '+' : ''}
                        {r.distToEma20Pct.toFixed(2)}%
                      </span>
                    </td>
                    <td className="py-2 px-2 font-mono text-[10.5px]">
                      {r.htfRsi9 !== null ? (
                        <span
                          className={`px-1.5 py-0.5 rounded border ${
                            r.mtfAligned
                              ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35'
                              : 'bg-amber-500/15 text-amber-300 border-amber-500/35'
                          }`}
                        >
                          {r.htfTimeframe.toUpperCase()} {r.htfRsi9.toFixed(0)}
                          {r.mtfAligned ? ' ✓' : ' ⚠'}
                        </span>
                      ) : (
                        <span className="text-nv-ink-muted">—</span>
                      )}
                    </td>
                    <td className="py-2 px-2">
                      <span
                        title={r.headline}
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[10px] font-bold ${badge.cls}`}
                      >
                        <Sparkles className="w-2.5 h-2.5" />
                        {badge.label}
                      </span>
                      <div className="text-[10px] text-nv-ink-muted mt-0.5 max-w-[210px] truncate">
                        {r.reasons[0] ?? r.headline}
                      </div>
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
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
};
