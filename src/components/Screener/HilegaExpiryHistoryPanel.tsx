import React, { useCallback, useEffect, useState } from 'react';
import { Database, RefreshCw } from 'lucide-react';
import type { HmOptionHistorySummaryResponse } from '../../../server/services/hilegaOptionHistoryService';

export const HilegaExpiryHistoryPanel: React.FC = () => {
  const [selectedSeries, setSelectedSeries] = useState<string>('');
  const [data, setData] = useState<HmOptionHistorySummaryResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadSummary = useCallback(async (seriesId?: string) => {
    setLoading(true);
    setError(null);
    try {
      const qs = seriesId ? `?seriesId=${encodeURIComponent(seriesId)}` : '';
      const res = await fetch(`/api/hilega-milega/option-history/summary${qs}`);
      const json = (await res.json()) as HmOptionHistorySummaryResponse & { error?: string };
      if (!json.ok) {
        setError(json.error ?? 'Failed to load expiry history DB.');
        return;
      }
      setData(json);
      if (!seriesId && json.activeSeries?.seriesId) {
        setSelectedSeries(json.activeSeries.seriesId);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Expiry history request failed.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadSummary(selectedSeries || undefined);
  }, [loadSummary, selectedSeries]);

  const c = data?.cumulative;

  return (
    <div className="space-y-3">
      <div className="rounded-xl border border-nv-border bg-nv-surface p-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 text-xs font-bold text-nv-ink">
            <Database className="w-4 h-4 text-emerald-400" />
            Expiry Cycle Option History (hm_option_stats.db)
          </span>
          {data && data.allSeries.length > 0 && (
            <select
              value={selectedSeries || data.activeSeries.seriesId}
              onChange={(e) => setSelectedSeries(e.target.value)}
              className="px-2 py-1 rounded-lg bg-nv-canvas border border-nv-border text-[11px] text-nv-ink"
            >
              {data.allSeries.map((s) => (
                <option key={s.seriesId} value={s.seriesId}>
                  {s.seriesId} ({s.firstTradingDayIst} → {s.expiryDateIst})
                </option>
              ))}
            </select>
          )}
        </div>

        <button
          type="button"
          onClick={() => void loadSummary(selectedSeries || undefined)}
          disabled={loading}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-nv-canvas border border-nv-border text-xs font-semibold text-nv-ink hover:border-sky-500/50 cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh DB
        </button>
      </div>

      {error && (
        <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
          {error}
        </div>
      )}

      {c && (
        <div className="grid grid-cols-2 md:grid-cols-5 gap-2 tabular-nums">
          <div className="rounded-lg border border-nv-border bg-nv-surface p-3">
            <div className="text-[10px] text-nv-ink-muted uppercase">Recorded Setups</div>
            <div className="text-lg font-bold text-nv-ink">{c.totalSetups}</div>
            <div className="text-[10px] text-nv-ink-muted">
              {c.evaluatedCount} eval · {c.tradingDaysCount} days
            </div>
          </div>
          <div className="rounded-lg border border-nv-border bg-nv-surface p-3">
            <div className="text-[10px] text-nv-ink-muted uppercase">Hit +10%</div>
            <div className="text-lg font-bold text-emerald-300">{c.hit10RatePct.toFixed(1)}%</div>
            <div className="text-[10px] text-nv-ink-muted">
              CE {c.ceHit10RatePct}% · PE {c.peHit10RatePct}%
            </div>
          </div>
          <div className="rounded-lg border border-nv-border bg-nv-surface p-3">
            <div className="text-[10px] text-nv-ink-muted uppercase">Hit +20%</div>
            <div className="text-lg font-bold text-sky-300">{c.hit20RatePct.toFixed(1)}%</div>
            <div className="text-[10px] text-nv-ink-muted">
              CE {c.ceHit20RatePct}% · PE {c.peHit20RatePct}%
            </div>
          </div>
          <div className="rounded-lg border border-nv-border bg-nv-surface p-3">
            <div className="text-[10px] text-nv-ink-muted uppercase">Avg Max Gain</div>
            <div className="text-lg font-bold text-amber-300">
              {c.avgMaxSameDayGainPct > 0 ? '+' : ''}
              {c.avgMaxSameDayGainPct.toFixed(2)}%
            </div>
            <div className="text-[10px] text-nv-ink-muted">Same-day peak</div>
          </div>
          <div className="rounded-lg border border-nv-border bg-nv-surface p-3">
            <div className="text-[10px] text-nv-ink-muted uppercase">Day Close WR</div>
            <div className="text-lg font-bold text-nv-ink">{c.dayCloseWinRatePct.toFixed(1)}%</div>
            <div className="text-[10px] text-nv-ink-muted">
              Avg {c.avgDayCloseGainPct > 0 ? '+' : ''}
              {c.avgDayCloseGainPct.toFixed(2)}%
            </div>
          </div>
        </div>
      )}

      {/* Daily Summaries */}
      {data && data.dailySummaries.length > 0 && (
        <div className="rounded-xl border border-nv-border bg-nv-surface overflow-x-auto">
          <div className="px-3 py-2 text-xs font-bold text-nv-ink border-b border-nv-border">
            Daily Expiry Series Breakdown
          </div>
          <table className="w-full text-left border-collapse text-[11px] tabular-nums">
            <thead className="bg-nv-canvas text-nv-ink-muted border-b border-nv-border">
              <tr>
                <th className="px-3 py-2">Trading Date</th>
                <th className="px-3 py-2 text-right">Setups</th>
                <th className="px-3 py-2 text-right">CE / PE</th>
                <th className="px-3 py-2 text-right">+10% Rate</th>
                <th className="px-3 py-2 text-right">+20% Rate</th>
                <th className="px-3 py-2 text-right">Avg Max Gain</th>
                <th className="px-3 py-2 text-right">Avg EOD Gain</th>
              </tr>
            </thead>
            <tbody>
              {data.dailySummaries.map((d) => (
                <tr key={d.tradingDateIst} className="border-b border-nv-border/50">
                  <td className="px-3 py-2 font-semibold text-nv-ink">{d.tradingDateIst}</td>
                  <td className="px-3 py-2 text-right text-nv-ink-2">{d.total}</td>
                  <td className="px-3 py-2 text-right text-nv-ink-muted">
                    {d.ceCount} / {d.peCount}
                  </td>
                  <td className="px-3 py-2 text-right text-emerald-300">
                    {d.hit10RatePct.toFixed(1)}%
                  </td>
                  <td className="px-3 py-2 text-right text-sky-300">
                    {d.hit20RatePct.toFixed(1)}%
                  </td>
                  <td className="px-3 py-2 text-right text-amber-300">
                    {d.avgMaxGainPct > 0 ? '+' : ''}
                    {d.avgMaxGainPct.toFixed(2)}%
                  </td>
                  <td className="px-3 py-2 text-right text-nv-ink">
                    {d.avgDayCloseGainPct > 0 ? '+' : ''}
                    {d.avgDayCloseGainPct.toFixed(2)}%
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Recent Signals */}
      <div className="rounded-xl border border-nv-border bg-nv-surface overflow-x-auto">
        <div className="px-3 py-2 text-xs font-bold text-nv-ink border-b border-nv-border">
          Stored F&amp;O Option Signal Log
        </div>
        <table className="w-full text-left border-collapse text-[11px] tabular-nums">
          <thead className="bg-nv-canvas text-nv-ink-muted border-b border-nv-border">
            <tr>
              <th className="px-3 py-2">Date</th>
              <th className="px-3 py-2">Ticker</th>
              <th className="px-3 py-2">Contract</th>
              <th className="px-3 py-2">Signal</th>
              <th className="px-3 py-2 text-right">Entry Opt</th>
              <th className="px-3 py-2 text-right">Max Gain</th>
              <th className="px-3 py-2 text-right">EOD Gain</th>
              <th className="px-3 py-2">Hits</th>
            </tr>
          </thead>
          <tbody>
            {!data || data.recentSignals.length === 0 ? (
              <tr>
                <td colSpan={8} className="px-4 py-8 text-center text-nv-ink-muted">
                  No option telemetry recorded yet for this expiry cycle. Connect Upstox/Fyers and run a Live Scan to populate hm_option_stats.db.
                </td>
              </tr>
            ) : (
              data.recentSignals.map((r) => (
                <tr
                  key={`${r.seriesId}-${r.tradingDateIst}-${r.ticker}-${r.signal}`}
                  className="border-b border-nv-border/50"
                >
                  <td className="px-3 py-2 text-nv-ink-muted">{r.tradingDateIst}</td>
                  <td className="px-3 py-2 font-bold text-nv-ink">{r.ticker}</td>
                  <td className="px-3 py-2 text-nv-ink-2">
                    {r.strike} {r.optionType} ({r.expiry})
                  </td>
                  <td className="px-3 py-2 text-nv-ink-2">{r.signal}</td>
                  <td className="px-3 py-2 text-right text-nv-ink">
                    {r.entryOptionPrice != null ? `₹${r.entryOptionPrice.toFixed(2)}` : '—'}
                  </td>
                  <td className="px-3 py-2 text-right text-emerald-300">
                    {r.maxSameDayGainPct != null
                      ? `${r.maxSameDayGainPct > 0 ? '+' : ''}${r.maxSameDayGainPct.toFixed(2)}%`
                      : '—'}
                  </td>
                  <td className="px-3 py-2 text-right text-nv-ink">
                    {r.dayCloseGainPct != null
                      ? `${r.dayCloseGainPct > 0 ? '+' : ''}${r.dayCloseGainPct.toFixed(2)}%`
                      : '—'}
                  </td>
                  <td className="px-3 py-2 text-[10px]">
                    {[r.hit10 ? '10%' : '', r.hit20 ? '20%' : '', r.hit30 ? '30%' : '']
                      .filter(Boolean)
                      .join(' · ') || '—'}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
};
