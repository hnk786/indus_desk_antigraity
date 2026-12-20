import React, { useCallback, useState } from 'react';
import { RefreshCw, BarChart3 } from 'lucide-react';
import type {
  HmMultiTierBacktestResult,
  HmStarTier,
} from '../../../server/engines/hilegaBacktester';
import type { HilegaSensitivityMode } from '../../../server/engines/hilegaMilegaEngine';
import type { HmGateMode, HmTradingStyle } from '../../../server/engines/hilegaStarEngine';
import type { HilegaUniverse } from '../../../server/services/hilegaMilegaService';
import type { BrokerConfig } from '../Modals/BrokerIntegrationModal';

interface HilegaBacktestPanelProps {
  universe: Exclude<HilegaUniverse, 'CUSTOM'>;
  style: HmTradingStyle;
  mode: HilegaSensitivityMode;
  gateMode: HmGateMode;
  brokerConfig?: BrokerConfig;
}

export const HilegaBacktestPanel: React.FC<HilegaBacktestPanelProps> = ({
  universe,
  style,
  mode,
  gateMode,
  brokerConfig,
}) => {
  const [selectedTier, setSelectedTier] = useState<HmStarTier>(4);
  const [directionMode, setDirectionMode] = useState<'BOTH' | 'LONG_ONLY'>('BOTH');
  const [targetR, setTargetR] = useState<number>(2);
  const [sampleSize, setSampleSize] = useState<number>(25);
  const [result, setResult] = useState<HmMultiTierBacktestResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const runBacktest = useCallback(
    async (forceRefresh = false) => {
      setLoading(true);
      setError(null);
      try {
        const res = await fetch('/api/hilega-milega/backtest', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            universe: universe === 'ALL_NSE' ? 'NIFTY_500' : universe,
            style,
            mode,
            gateMode,
            directionMode,
            targetRMultiple: targetR,
            maxSymbols: sampleSize,
            forceRefresh,
            brokerConfig,
          }),
        });
        const json = (await res.json()) as {
          ok?: boolean;
          result?: HmMultiTierBacktestResult;
          error?: string;
        };
        if (!json.ok || !json.result) {
          setError(json.error ?? 'Failed to run Hilega-Milega backtest.');
          return;
        }
        setResult(json.result);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Backtest request failed.');
      } finally {
        setLoading(false);
      }
    },
    [universe, style, mode, gateMode, directionMode, targetR, sampleSize, brokerConfig]
  );

  const tier = result?.tiers[selectedTier];

  return (
    <div className="space-y-3">
      {/* Controls */}
      <div className="rounded-xl border border-nv-border bg-nv-surface p-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 text-xs font-bold text-nv-ink">
            <BarChart3 className="w-4 h-4 text-emerald-400" />
            Multi-Tier Backtest (7★ / 6★ / 5★ / 4★)
          </span>
          <div className="inline-flex items-center rounded-lg bg-nv-canvas border border-nv-border p-0.5">
            {([7, 6, 5, 4] as HmStarTier[]).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setSelectedTier(t)}
                className={`px-2 py-1 rounded text-[11px] font-semibold cursor-pointer ${
                  selectedTier === t
                    ? 'bg-amber-400 text-slate-950 font-bold'
                    : 'text-nv-ink-muted hover:text-nv-ink'
                }`}
              >
                {t}★+
              </button>
            ))}
          </div>
          <select
            value={directionMode}
            onChange={(e) => setDirectionMode(e.target.value as 'BOTH' | 'LONG_ONLY')}
            className="px-2 py-1 rounded-lg bg-nv-canvas border border-nv-border text-[11px] text-nv-ink"
          >
            <option value="BOTH">Long + Short</option>
            <option value="LONG_ONLY">Long Only</option>
          </select>
          <select
            value={targetR}
            onChange={(e) => setTargetR(Number(e.target.value))}
            className="px-2 py-1 rounded-lg bg-nv-canvas border border-nv-border text-[11px] text-nv-ink"
          >
            <option value={1.5}>Target 1.5R</option>
            <option value={2}>Target 2.0R</option>
            <option value={2.5}>Target 2.5R</option>
            <option value={3}>Target 3.0R</option>
          </select>
          <select
            value={sampleSize}
            onChange={(e) => setSampleSize(Number(e.target.value))}
            aria-label="Backtest sample size"
            className="px-2 py-1 rounded-lg bg-nv-canvas border border-nv-border text-[11px] text-nv-ink"
          >
            <option value={25}>25 Fast</option>
            <option value={100}>100 Symbols</option>
            <option value={250}>Up to 250 (F&amp;O)</option>
            <option value={500}>Up to 500 (Nifty 500)</option>
          </select>
        </div>

        <button
          type="button"
          onClick={() => void runBacktest(result !== null)}
          disabled={loading}
          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer border ${
            result === null
              ? 'bg-emerald-500 hover:bg-emerald-400 text-slate-950 border-emerald-400'
              : 'bg-nv-canvas border-nv-border text-nv-ink hover:border-sky-500/50'
          }`}
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          {loading ? 'Simulating...' : result === null ? 'Run Backtest' : 'Re-run Backtest'}
        </button>
      </div>

      {!loading && !result && !error && (
        <div className="rounded-xl border border-nv-border bg-nv-surface p-6 text-center text-xs text-nv-ink-muted">
          Auto-run is disabled. Select universe ({universe === 'ALL_NSE' ? 'NIFTY_500' : universe}), sample size ({sampleSize}), and click <strong>Run Backtest</strong>.
        </div>
      )}

      {error && (
        <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
          {error}
        </div>
      )}

      {/* Selected Tier KPIs */}
      {tier && (
        <div className="grid grid-cols-2 md:grid-cols-6 gap-2 tabular-nums">
          <div className="rounded-lg border border-nv-border bg-nv-surface p-3">
            <div className="text-[10px] text-nv-ink-muted uppercase">Trades ({tier.minStars}★+)</div>
            <div className="text-lg font-bold text-nv-ink">{tier.summary.trades}</div>
            <div className="text-[10px] text-nv-ink-muted">
              {tier.summary.longTrades}L · {tier.summary.shortTrades}S
            </div>
          </div>
          <div className="rounded-lg border border-nv-border bg-nv-surface p-3">
            <div className="text-[10px] text-nv-ink-muted uppercase">Win Rate</div>
            <div className="text-lg font-bold text-nv-ink">{tier.summary.winRatePct.toFixed(1)}%</div>
            <div className="text-[10px] text-nv-ink-muted">
              {tier.summary.wins}W / {tier.summary.losses}L
            </div>
          </div>
          <div className="rounded-lg border border-nv-border bg-nv-surface p-3">
            <div className="text-[10px] text-nv-ink-muted uppercase">Profit Factor</div>
            <div
              className={`text-lg font-bold ${
                tier.summary.profitFactor >= 1.2
                  ? 'text-emerald-300'
                  : tier.summary.profitFactor < 1
                    ? 'text-rose-300'
                    : 'text-amber-300'
              }`}
            >
              {tier.summary.profitFactor.toFixed(2)}
            </div>
            <div className="text-[10px] text-nv-ink-muted">
              Sharpe {tier.summary.sharpeRatio.toFixed(2)}
            </div>
          </div>
          <div className="rounded-lg border border-nv-border bg-nv-surface p-3">
            <div className="text-[10px] text-nv-ink-muted uppercase">Net P&amp;L</div>
            <div
              className={`text-lg font-bold ${
                tier.summary.netPnlInr >= 0 ? 'text-emerald-300' : 'text-rose-300'
              }`}
            >
              ₹{Math.round(tier.summary.netPnlInr).toLocaleString('en-IN')}
            </div>
            <div className="text-[10px] text-nv-ink-muted">
              Charges ₹{Math.round(tier.summary.totalChargesInr).toLocaleString('en-IN')}
            </div>
          </div>
          <div className="rounded-lg border border-nv-border bg-nv-surface p-3">
            <div className="text-[10px] text-nv-ink-muted uppercase">Avg Return</div>
            <div
              className={`text-lg font-bold ${
                tier.summary.avgNetPct >= 0 ? 'text-emerald-300' : 'text-rose-300'
              }`}
            >
              {tier.summary.avgNetPct > 0 ? '+' : ''}
              {tier.summary.avgNetPct.toFixed(2)}%
            </div>
            <div className="text-[10px] text-nv-ink-muted">
              Avg R {tier.summary.avgRMultiple.toFixed(2)}
            </div>
          </div>
          <div className="rounded-lg border border-nv-border bg-nv-surface p-3">
            <div className="text-[10px] text-nv-ink-muted uppercase">Max Drawdown</div>
            <div className="text-lg font-bold text-rose-300">
              -{tier.summary.maxDrawdownPct.toFixed(2)}%
            </div>
            <div className="text-[10px] text-nv-ink-muted">
              {result?.symbolsWithTrades}/{result?.symbolsTested} symbols
            </div>
          </div>
        </div>
      )}

      {/* Mode Comparison & Missing-Star Attribution */}
      {result && tier && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
          <div className="rounded-xl border border-nv-border bg-nv-surface p-3">
            <div className="text-xs font-bold text-nv-ink">
              Mode Comparison — All Setups ({result.style} · {result.symbolsTested} symbols)
            </div>
            <div className="text-[10px] text-nv-ink-muted mb-2">
              Unfiltered baseline · use 4★–7★ buttons above to filter by star tier
            </div>
            <div className="grid grid-cols-[1fr_52px_56px_48px_72px_68px] items-center gap-2 text-[10px] text-nv-ink-muted border-b border-nv-border pb-1 mb-1">
              <span>Mode</span>
              <span className="text-right">Trades</span>
              <span className="text-right">Win %</span>
              <span className="text-right">PF</span>
              <span className="text-right">Avg Ret</span>
              <span className="text-right">Max DD</span>
            </div>
            <div className="space-y-1 tabular-nums text-[11px]">
              {result.modeComparison.map((m) => (
                <div
                  key={m.mode}
                  className={`grid grid-cols-[1fr_52px_56px_48px_72px_68px] items-center gap-2 py-0.5 rounded ${
                    m.mode === result.mode ? 'bg-sky-500/10 font-semibold' : ''
                  }`}
                >
                  <span className="text-nv-ink truncate">{m.mode}</span>
                  <span className="text-right text-nv-ink-muted">{m.trades}</span>
                  <span className="text-right text-nv-ink">{m.winRatePct.toFixed(1)}%</span>
                  <span className="text-right text-nv-ink">{m.profitFactor.toFixed(2)}</span>
                  <span
                    className={`text-right ${
                      m.avgNetPct >= 0 ? 'text-emerald-300' : 'text-rose-300'
                    }`}
                  >
                    {m.avgNetPct > 0 ? '+' : ''}
                    {m.avgNetPct.toFixed(2)}%
                  </span>
                  <span className="text-right text-rose-300">-{m.maxDrawdownPct.toFixed(2)}%</span>
                </div>
              ))}
            </div>
          </div>

          <div className="rounded-xl border border-nv-border bg-nv-surface p-3">
            <div className="text-xs font-bold text-nv-ink mb-2">
              Missing-Star Attribution ({tier.minStars}★+ tier)
            </div>
            <div className="grid grid-cols-[1fr_56px_64px_64px_64px] items-center gap-2 text-[10px] text-nv-ink-muted border-b border-nv-border pb-1 mb-1">
              <span>Star Gate</span>
              <span className="text-right">W/O</span>
              <span className="text-right">Avg W/O</span>
              <span className="text-right">Avg With</span>
              <span className="text-right">Edge Δ</span>
            </div>
            <div className="space-y-1 tabular-nums text-[11px]">
              {tier.starAttribution.map((row) => (
                <div
                  key={row.starKey}
                  className="grid grid-cols-[1fr_56px_64px_64px_64px] items-center gap-2 py-0.5"
                >
                  <span className="text-nv-ink truncate">
                    <span className="font-mono text-amber-300 mr-1">{row.starKey}</span>
                    {row.label}
                  </span>
                  <span className="text-right text-nv-ink-muted">{row.tradesWithout}</span>
                  <span
                    className={`text-right ${
                      row.avgNetPctWithout >= 0 ? 'text-emerald-300' : 'text-rose-300'
                    }`}
                  >
                    {row.avgNetPctWithout > 0 ? '+' : ''}
                    {row.avgNetPctWithout.toFixed(2)}%
                  </span>
                  <span
                    className={`text-right ${
                      row.avgNetPctWith >= 0 ? 'text-emerald-300' : 'text-rose-300'
                    }`}
                  >
                    {row.avgNetPctWith > 0 ? '+' : ''}
                    {row.avgNetPctWith.toFixed(2)}%
                  </span>
                  <span
                    className={`text-right font-semibold ${
                      row.edgeDeltaPct >= 0 ? 'text-emerald-300' : 'text-rose-300'
                    }`}
                  >
                    {row.edgeDeltaPct > 0 ? '+' : ''}
                    {row.edgeDeltaPct.toFixed(2)}%
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Recent Simulated Trades */}
      {tier && tier.trades.length > 0 && (
        <div className="rounded-xl border border-nv-border bg-nv-surface overflow-x-auto">
          <div className="px-3 py-2 text-xs font-bold text-nv-ink border-b border-nv-border">
            Recent Simulated Trades ({tier.trades.slice(0, 40).length} of {tier.trades.length})
          </div>
          <table className="w-full text-left border-collapse text-[11px] tabular-nums">
            <thead className="bg-nv-canvas text-nv-ink-muted border-b border-nv-border">
              <tr>
                <th className="px-3 py-2">Entry</th>
                <th className="px-3 py-2">Ticker</th>
                <th className="px-3 py-2">Side</th>
                <th className="px-3 py-2">Signal</th>
                <th className="px-3 py-2">Stars</th>
                <th className="px-3 py-2 text-right">Entry ₹</th>
                <th className="px-3 py-2 text-right">Exit ₹</th>
                <th className="px-3 py-2 text-right">Net %</th>
                <th className="px-3 py-2 text-right">Net ₹</th>
                <th className="px-3 py-2">Exit Reason</th>
              </tr>
            </thead>
            <tbody>
              {tier.trades.slice(0, 40).map((t) => (
                <tr key={t.id} className="border-b border-nv-border/50">
                  <td className="px-3 py-1.5 text-nv-ink-muted whitespace-nowrap">
                    {t.entryDateIst}
                  </td>
                  <td className="px-3 py-1.5 font-bold text-nv-ink">{t.ticker}</td>
                  <td
                    className={`px-3 py-1.5 font-semibold ${
                      t.side === 'LONG' ? 'text-emerald-300' : 'text-rose-300'
                    }`}
                  >
                    {t.side}
                  </td>
                  <td className="px-3 py-1.5 text-nv-ink-2">{t.entrySignal}</td>
                  <td className="px-3 py-1.5 text-amber-300 font-semibold">{t.stars}★</td>
                  <td className="px-3 py-1.5 text-right text-nv-ink">{t.entryPrice.toFixed(2)}</td>
                  <td className="px-3 py-1.5 text-right text-nv-ink">{t.exitPrice.toFixed(2)}</td>
                  <td
                    className={`px-3 py-1.5 text-right font-semibold ${
                      t.netPnlPct >= 0 ? 'text-emerald-300' : 'text-rose-300'
                    }`}
                  >
                    {t.netPnlPct > 0 ? '+' : ''}
                    {t.netPnlPct.toFixed(2)}%
                  </td>
                  <td
                    className={`px-3 py-1.5 text-right ${
                      t.netPnlInr >= 0 ? 'text-emerald-300' : 'text-rose-300'
                    }`}
                  >
                    ₹{Math.round(t.netPnlInr).toLocaleString('en-IN')}
                  </td>
                  <td className="px-3 py-1.5 text-nv-ink-muted text-[10px]">{t.exitReason}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};
