import React, { useCallback, useState } from 'react';
import { RefreshCw, TrendingUp, Lightbulb } from 'lucide-react';
import type { HmQuantJournalReport } from '../../../server/engines/hilegaQuantJournalEngine';
import type { HilegaSensitivityMode } from '../../../server/engines/hilegaMilegaEngine';
import type { HmGateMode, HmTradingStyle } from '../../../server/engines/hilegaStarEngine';
import type { HilegaUniverse } from '../../../server/services/hilegaMilegaService';
import type { BrokerConfig } from '../Modals/BrokerIntegrationModal';

interface HilegaQuantJournalPanelProps {
  universe: Exclude<HilegaUniverse, 'CUSTOM'>;
  style: HmTradingStyle;
  mode: HilegaSensitivityMode;
  gateMode: HmGateMode;
  brokerConfig?: BrokerConfig;
}

const TAG_STYLE: Record<'PRIME' | 'NORM' | 'CHOP', string> = {
  PRIME: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40',
  NORM: 'bg-nv-canvas text-nv-ink-muted border-nv-border',
  CHOP: 'bg-rose-500/20 text-rose-300 border-rose-500/40',
};

export const HilegaQuantJournalPanel: React.FC<HilegaQuantJournalPanelProps> = ({
  universe,
  style,
  mode,
  gateMode,
  brokerConfig,
}) => {
  const [minStars, setMinStars] = useState<7 | 6 | 5 | 4>(4);
  const [directionMode, setDirectionMode] = useState<'BOTH' | 'LONG_ONLY'>('BOTH');
  const [sampleSize, setSampleSize] = useState<number>(25);
  const [report, setReport] = useState<HmQuantJournalReport | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadJournal = useCallback(
    async (forceRefresh = false) => {
      setLoading(true);
      setError(null);
      try {
        const res = await fetch('/api/hilega-milega/quant-journal', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            universe: universe === 'ALL_NSE' ? 'NIFTY_500' : universe,
            style,
            mode,
            gateMode,
            minStars,
            directionMode,
            maxSymbols: sampleSize,
            forceRefresh,
            brokerConfig,
          }),
        });
        const json = (await res.json()) as {
          ok?: boolean;
          report?: HmQuantJournalReport;
          error?: string;
        };
        if (!json.ok || !json.report) {
          setError(json.error ?? 'Failed to build Hilega-Milega quant journal.');
          return;
        }
        setReport(json.report);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Quant journal request failed.');
      } finally {
        setLoading(false);
      }
    },
    [universe, style, mode, gateMode, minStars, directionMode, sampleSize, brokerConfig]
  );

  const s = report?.summary;

  return (
    <div className="space-y-3">
      {/* Controls */}
      <div className="rounded-xl border border-nv-border bg-nv-surface p-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 text-xs font-bold text-nv-ink">
            <TrendingUp className="w-4 h-4 text-sky-400" />
            Quant Journal &amp; Edge Diagnostics
          </span>
          <div className="inline-flex items-center rounded-lg bg-nv-canvas border border-nv-border p-0.5">
            {([4, 5, 6, 7] as const).map((tier) => (
              <button
                key={tier}
                type="button"
                onClick={() => setMinStars(tier)}
                className={`px-2 py-1 rounded text-[11px] font-semibold cursor-pointer ${
                  minStars === tier
                    ? 'bg-amber-400 text-slate-950 font-bold'
                    : 'text-nv-ink-muted hover:text-nv-ink'
                }`}
              >
                {tier}★+
              </button>
            ))}
          </div>
          <div className="inline-flex items-center rounded-lg bg-nv-canvas border border-nv-border p-0.5">
            {(['BOTH', 'LONG_ONLY'] as const).map((d) => (
              <button
                key={d}
                type="button"
                onClick={() => setDirectionMode(d)}
                className={`px-2 py-1 rounded text-[11px] font-semibold cursor-pointer ${
                  directionMode === d
                    ? 'bg-sky-500 text-slate-950 font-bold'
                    : 'text-nv-ink-muted hover:text-nv-ink'
                }`}
              >
                {d === 'BOTH' ? 'Long + Short' : 'Long Only'}
              </button>
            ))}
          </div>
          <select
            value={sampleSize}
            onChange={(e) => setSampleSize(Number(e.target.value))}
            aria-label="Journal sample size"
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
          onClick={() => void loadJournal(report !== null)}
          disabled={loading}
          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer border ${
            report === null
              ? 'bg-emerald-500 hover:bg-emerald-400 text-slate-950 border-emerald-400'
              : 'bg-nv-canvas border-nv-border text-nv-ink hover:border-sky-500/50'
          }`}
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          {loading ? 'Analyzing...' : report === null ? 'Run Journal' : 'Refresh Journal'}
        </button>
      </div>

      {!loading && !report && !error && (
        <div className="rounded-xl border border-nv-border bg-nv-surface p-6 text-center text-xs text-nv-ink-muted">
          Auto-run is disabled. Select universe ({universe === 'ALL_NSE' ? 'NIFTY_500' : universe}), sample size ({sampleSize}), and click <strong>Run Journal</strong>.
        </div>
      )}

      {error && (
        <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
          {error}
        </div>
      )}

      {s && (
        <div className="grid grid-cols-2 md:grid-cols-6 gap-2 tabular-nums">
          <div className="rounded-lg border border-nv-border bg-nv-surface p-3">
            <div className="text-[10px] text-nv-ink-muted uppercase">Trades</div>
            <div className="text-lg font-bold text-nv-ink">{s.trades}</div>
            <div className="text-[10px] text-nv-ink-muted">
              {s.wins}W / {s.losses}L · {report?.symbolsEvaluated} syms
            </div>
          </div>
          <div className="rounded-lg border border-nv-border bg-nv-surface p-3">
            <div className="text-[10px] text-nv-ink-muted uppercase">Win Rate</div>
            <div className="text-lg font-bold text-nv-ink">{s.winRatePct.toFixed(1)}%</div>
            <div className="text-[10px] text-nv-ink-muted">Payoff {s.payoffRatio.toFixed(2)}x</div>
          </div>
          <div className="rounded-lg border border-nv-border bg-nv-surface p-3">
            <div className="text-[10px] text-nv-ink-muted uppercase">Profit Factor</div>
            <div
              className={`text-lg font-bold ${
                s.profitFactor >= 1.2 ? 'text-emerald-300' : s.profitFactor < 1 ? 'text-rose-300' : 'text-amber-300'
              }`}
            >
              {s.profitFactor.toFixed(2)}
            </div>
            <div className="text-[10px] text-nv-ink-muted">Sharpe {s.sharpeRatio.toFixed(2)}</div>
          </div>
          <div className="rounded-lg border border-nv-border bg-nv-surface p-3">
            <div className="text-[10px] text-nv-ink-muted uppercase">Expectancy</div>
            <div
              className={`text-lg font-bold ${s.expectancyPct >= 0 ? 'text-emerald-300' : 'text-rose-300'}`}
            >
              {s.expectancyPct > 0 ? '+' : ''}
              {s.expectancyPct.toFixed(2)}%
            </div>
            <div className="text-[10px] text-nv-ink-muted">Avg R {s.avgRMultiple.toFixed(2)}</div>
          </div>
          <div className="rounded-lg border border-nv-border bg-nv-surface p-3">
            <div className="text-[10px] text-nv-ink-muted uppercase">Max Drawdown</div>
            <div className="text-lg font-bold text-rose-300">-{s.maxDrawdownPct.toFixed(2)}%</div>
            <div className="text-[10px] text-nv-ink-muted">Portfolio curve</div>
          </div>
          <div className="rounded-lg border border-nv-border bg-nv-surface p-3">
            <div className="text-[10px] text-nv-ink-muted uppercase">MFE Capture</div>
            <div className="text-lg font-bold text-sky-300">{s.mfeCapturePct.toFixed(1)}%</div>
            <div className="text-[10px] text-nv-ink-muted">
              +{s.avgMfePct.toFixed(1)}% / {s.avgMaePct.toFixed(1)}%
            </div>
          </div>
        </div>
      )}

      {/* Insights */}
      {report && report.insights.length > 0 && (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2">
          {report.insights.map((ins, idx) => (
            <div
              key={idx}
              className={`rounded-lg border p-3 text-[11px] ${
                ins.tone === 'positive'
                  ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200'
                  : ins.tone === 'warning'
                    ? 'border-amber-500/40 bg-amber-500/10 text-amber-200'
                    : 'border-nv-border bg-nv-surface text-nv-ink-2'
              }`}
            >
              <div className="flex items-center gap-1.5 font-bold mb-1">
                <Lightbulb className="w-3.5 h-3.5" />
                {ins.title}
              </div>
              <div className="opacity-90">{ins.detail}</div>
            </div>
          ))}
        </div>
      )}

      {/* Timing & Signal Matrix */}
      {report && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
          <div className="rounded-xl border border-nv-border bg-nv-surface p-3">
            <div className="text-xs font-bold text-nv-ink mb-2">{report.timingAxisLabel}</div>
            <div className="space-y-1.5 tabular-nums text-[11px]">
              {report.timingBuckets.map((b) => (
                <div
                  key={b.bucket}
                  className="grid grid-cols-[72px_52px_60px_68px_1fr_56px] items-center gap-2 border-b border-nv-border/50 pb-1"
                >
                  <span className="font-semibold text-nv-ink">{b.bucket}</span>
                  <span className="text-right text-nv-ink-muted">{b.trades}t</span>
                  <span className="text-right text-nv-ink">{b.winRatePct.toFixed(0)}%</span>
                  <span
                    className={`text-right font-semibold ${
                      b.avgNetPct >= 0 ? 'text-emerald-300' : 'text-rose-300'
                    }`}
                  >
                    {b.avgNetPct > 0 ? '+' : ''}
                    {b.avgNetPct.toFixed(2)}%
                  </span>
                  <span className="text-right text-nv-ink-muted">PF {b.profitFactor.toFixed(2)}</span>
                  <span
                    className={`text-center px-1.5 py-0.5 rounded border text-[9px] font-bold ${TAG_STYLE[b.tag]}`}
                  >
                    {b.tag}
                  </span>
                </div>
              ))}
            </div>
          </div>

          <div className="rounded-xl border border-nv-border bg-nv-surface p-3">
            <div className="text-xs font-bold text-nv-ink mb-2">Signal Edge Matrix</div>
            <div className="space-y-1.5 tabular-nums text-[11px]">
              {report.signalMatrix.map((row) => (
                <div
                  key={`${row.signal}-${row.side}`}
                  className="grid grid-cols-[1fr_48px_52px_68px_76px] items-center gap-2 border-b border-nv-border/50 pb-1"
                >
                  <span className="text-nv-ink truncate">
                    <span
                      className={`font-semibold mr-1 ${
                        row.side === 'LONG' ? 'text-emerald-300' : 'text-rose-300'
                      }`}
                    >
                      {row.side === 'LONG' ? 'L' : 'S'}
                    </span>
                    {row.signal}
                  </span>
                  <span className="text-right text-nv-ink-muted">{row.trades}t</span>
                  <span className="text-right text-nv-ink">{row.winRatePct.toFixed(0)}%</span>
                  <span
                    className={`text-right font-semibold ${
                      row.avgNetPct >= 0 ? 'text-emerald-300' : 'text-rose-300'
                    }`}
                  >
                    {row.avgNetPct > 0 ? '+' : ''}
                    {row.avgNetPct.toFixed(2)}%
                  </span>
                  <span className="text-right text-nv-ink-muted">
                    ₹{row.netPnlInr.toLocaleString('en-IN')}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
