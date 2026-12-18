import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  BarChart3,
  Download,
  RefreshCw,
  Search,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import type {
  PaperBreakdownRow,
  PaperTradeAnalyticsPayload,
} from '../../../server/engines/paperTradeAnalyticsEngine';

type BreakdownTab =
  | 'DAILY'
  | 'STRATEGY'
  | 'DIRECTION'
  | 'STARS'
  | 'TIME'
  | 'EXIT'
  | 'SECTOR';

const fmtInr = (n: number): string =>
  `${n >= 0 ? '+' : '-'}₹${Math.abs(Math.round(n)).toLocaleString('en-IN')}`;

const pnlColor = (n: number): string =>
  n > 0 ? 'text-emerald-400' : n < 0 ? 'text-rose-400' : 'text-nv-ink-muted';

export const PaperTradeAnalyticsPanel: React.FC = () => {
  const [data, setData] = useState<PaperTradeAnalyticsPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [tab, setTab] = useState<BreakdownTab>('DAILY');
  const [query, setQuery] = useState('');
  const [stratFilter, setStratFilter] = useState<'ALL' | 'ORB_15M' | 'BTST_STBT'>('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'OPEN' | 'PARTIAL' | 'CLOSED'>('ALL');

  const fetchAnalytics = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/algo/paper-analytics?mode=PAPER');
      const json = (await res.json()) as { ok?: boolean } & PaperTradeAnalyticsPayload;
      if (json.ok) {
        setData(json);
      }
    } catch {
      // non-fatal
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchAnalytics();
  }, [fetchAnalytics]);

  const filteredTrades = useMemo(() => {
    if (!data) return [];
    const q = query.trim().toUpperCase();
    return data.trades.filter((t) => {
      if (stratFilter !== 'ALL' && t.strategyMode !== stratFilter) return false;
      if (statusFilter !== 'ALL' && t.status !== statusFilter) return false;
      if (
        q &&
        !t.ticker.toUpperCase().includes(q) &&
        !t.underlyingTicker.toUpperCase().includes(q) &&
        !t.sector.toUpperCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [data, query, stratFilter, statusFilter]);

  const breakdownRows: PaperBreakdownRow[] = useMemo(() => {
    if (!data) return [];
    switch (tab) {
      case 'STRATEGY':
        return data.byStrategy;
      case 'DIRECTION':
        return data.byDirection;
      case 'STARS':
        return data.byStarTier;
      case 'TIME':
        return data.byTimeOfDay;
      case 'EXIT':
        return data.byExitReason;
      case 'SECTOR':
        return data.bySector;
      default:
        return [];
    }
  }, [data, tab]);

  const s = data?.summary;

  return (
    <div className="rounded-xl border border-nv-border bg-nv-surface p-4 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <BarChart3 className="w-4 h-4 text-sky-400" />
          <h3 className="text-sm font-bold text-nv-ink">
            Paper Trade Log &amp; Daily Quant Analytics
          </h3>
          <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-nv-canvas border border-nv-border text-nv-ink-muted">
            ORB 15m + BTST/STBT · ATM CE / PE · 09:15–15:30 IST
          </span>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void fetchAnalytics()}
            disabled={loading}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-nv-border bg-nv-canvas text-[11px] font-semibold text-nv-ink hover:border-sky-500/50 cursor-pointer"
          >
            <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
          <a
            href="/api/algo/paper-trades/export.csv?mode=PAPER"
            download="paper-trade-log.csv"
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-emerald-500/40 bg-emerald-500/15 text-[11px] font-semibold text-emerald-300 hover:bg-emerald-500/25"
          >
            <Download className="w-3 h-3" />
            Export CSV
          </a>
        </div>
      </div>

      {/* Overall KPI Strip */}
      {s && (
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2 text-xs">
          <div className="rounded-lg bg-nv-canvas border border-nv-border p-2.5">
            <div className="text-[10px] text-nv-ink-muted">Net P&amp;L</div>
            <div className={`font-mono font-bold mt-0.5 ${pnlColor(s.netPnlInr)}`}>
              {fmtInr(s.netPnlInr)}
            </div>
            <div className="text-[10px] text-nv-ink-subtle font-mono">
              Real {fmtInr(s.realizedPnlInr)}
            </div>
          </div>
          <div className="rounded-lg bg-nv-canvas border border-nv-border p-2.5">
            <div className="text-[10px] text-nv-ink-muted">Unrealized</div>
            <div className={`font-mono font-bold mt-0.5 ${pnlColor(s.unrealizedPnlInr)}`}>
              {fmtInr(s.unrealizedPnlInr)}
            </div>
            <div className="text-[10px] text-nv-ink-subtle">
              {s.openCount + s.partialCount} open
            </div>
          </div>
          <div className="rounded-lg bg-nv-canvas border border-nv-border p-2.5">
            <div className="text-[10px] text-nv-ink-muted">Win Rate</div>
            <div className="font-mono font-bold text-nv-ink mt-0.5">
              {s.winRatePct.toFixed(1)}%
            </div>
            <div className="text-[10px] text-nv-ink-subtle font-mono">
              {s.winCount}W / {s.lossCount}L ({s.tradingDays}d)
            </div>
          </div>
          <div className="rounded-lg bg-nv-canvas border border-nv-border p-2.5">
            <div className="text-[10px] text-nv-ink-muted">Profit Factor</div>
            <div className="font-mono font-bold text-nv-ink mt-0.5">
              {s.profitFactor !== null ? s.profitFactor.toFixed(2) : '—'}
            </div>
            <div className="text-[10px] text-nv-ink-subtle font-mono">
              Payoff {s.payoffRatio !== null ? s.payoffRatio.toFixed(2) : '—'}
            </div>
          </div>
          <div className="rounded-lg bg-nv-canvas border border-nv-border p-2.5">
            <div className="text-[10px] text-nv-ink-muted">Expectancy</div>
            <div className={`font-mono font-bold mt-0.5 ${pnlColor(s.expectancyInr)}`}>
              {fmtInr(s.expectancyInr)}
            </div>
            <div className="text-[10px] text-nv-ink-subtle font-mono">
              {s.expectancyR !== null ? `${s.expectancyR.toFixed(2)}R` : '—'}
            </div>
          </div>
          <div className="rounded-lg bg-nv-canvas border border-nv-border p-2.5">
            <div className="text-[10px] text-nv-ink-muted">Sharpe / Sortino</div>
            <div className="font-mono font-bold text-nv-ink mt-0.5">
              {s.sharpeRatio !== null ? s.sharpeRatio.toFixed(2) : '—'} /{' '}
              {s.sortinoRatio !== null ? s.sortinoRatio.toFixed(2) : '—'}
            </div>
            <div className="text-[10px] text-nv-ink-subtle">Annualized</div>
          </div>
          <div className="rounded-lg bg-nv-canvas border border-nv-border p-2.5">
            <div className="text-[10px] text-nv-ink-muted">Max Drawdown</div>
            <div className="font-mono font-bold text-rose-400 mt-0.5">
              -₹{Math.round(s.maxDrawdownInr).toLocaleString('en-IN')}
            </div>
            <div className="text-[10px] text-nv-ink-subtle font-mono">
              Streak {s.maxWinStreak}W / {s.maxLossStreak}L
            </div>
          </div>
          <div className="rounded-lg bg-nv-canvas border border-nv-border p-2.5">
            <div className="text-[10px] text-nv-ink-muted">MFE / MAE</div>
            <div className="font-mono font-bold text-nv-ink mt-0.5">
              {s.avgMfePct !== null ? `+${s.avgMfePct.toFixed(1)}%` : '—'} /{' '}
              {s.avgMaePct !== null ? `${s.avgMaePct.toFixed(1)}%` : '—'}
            </div>
            <div className="text-[10px] text-nv-ink-subtle font-mono">
              Avg {s.avgHoldMinutes !== null ? `${Math.round(s.avgHoldMinutes)}m` : '—'}
            </div>
          </div>
        </div>
      )}

      {/* Breakdown Switcher */}
      <div className="flex flex-wrap items-center gap-1.5">
        {(
          [
            { id: 'DAILY', label: 'Daily Win Rate & Equity' },
            { id: 'STRATEGY', label: 'ORB vs BTST/STBT' },
            { id: 'DIRECTION', label: 'ATM CE vs PE' },
            { id: 'STARS', label: 'Star Tiers' },
            { id: 'TIME', label: 'Time of Day (15m)' },
            { id: 'EXIT', label: 'Exit Reasons' },
            { id: 'SECTOR', label: 'Sectors' },
          ] as Array<{ id: BreakdownTab; label: string }>
        ).map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={`px-2.5 py-1 rounded-md text-[11px] font-semibold border cursor-pointer ${
              tab === t.id
                ? 'bg-sky-500/20 text-sky-300 border-sky-500/40'
                : 'bg-nv-canvas text-nv-ink-muted border-nv-border hover:text-nv-ink'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* Daily Rollup or Breakdown Table */}
      <div className="rounded-lg border border-nv-border bg-nv-canvas overflow-x-auto">
        {tab === 'DAILY' ? (
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-nv-border text-[10px] uppercase text-nv-ink-muted">
                <th className="py-2 px-3">Date (IST)</th>
                <th className="py-2 px-2">Trades</th>
                <th className="py-2 px-2">Win Rate</th>
                <th className="py-2 px-2">ORB 15m (WR / P&amp;L)</th>
                <th className="py-2 px-2">BTST/STBT (WR / P&amp;L)</th>
                <th className="py-2 px-2 text-right">Day P&amp;L</th>
                <th className="py-2 px-2 text-right">Cumulative</th>
                <th className="py-2 px-3 text-right">Drawdown</th>
              </tr>
            </thead>
            <tbody>
              {!data || data.dailyRollups.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-5 text-center text-nv-ink-muted text-[11px]">
                    No paper trades logged yet. Trades execute strictly during 09:15–15:30 IST on live broker option quotes.
                  </td>
                </tr>
              ) : (
                data.dailyRollups.map((d) => (
                  <tr key={d.dateIst} className="border-b border-nv-border/50 font-mono text-[11px]">
                    <td className="py-1.5 px-3 font-semibold text-nv-ink">{d.dateIst}</td>
                    <td className="py-1.5 px-2 text-nv-ink-2">
                      {d.trades} ({d.wins}W/{d.losses}L)
                    </td>
                    <td className={`py-1.5 px-2 font-bold ${d.winRatePct >= 50 ? 'text-emerald-400' : 'text-rose-400'}`}>
                      {d.winRatePct.toFixed(1)}%
                    </td>
                    <td className="py-1.5 px-2 text-nv-ink-2">
                      {d.orbCount > 0 ? (
                        <>
                          {d.orbCount} · {d.orbWinRatePct.toFixed(0)}% ·{' '}
                          <span className={pnlColor(d.orbPnlInr)}>{fmtInr(d.orbPnlInr)}</span>
                        </>
                      ) : (
                        '—'
                      )}
                    </td>
                    <td className="py-1.5 px-2 text-nv-ink-2">
                      {d.btstCount > 0 ? (
                        <>
                          {d.btstCount} · {d.btstWinRatePct.toFixed(0)}% ·{' '}
                          <span className={pnlColor(d.btstPnlInr)}>{fmtInr(d.btstPnlInr)}</span>
                        </>
                      ) : (
                        '—'
                      )}
                    </td>
                    <td className={`py-1.5 px-2 text-right font-bold ${pnlColor(d.netPnlInr)}`}>
                      {fmtInr(d.netPnlInr)}
                    </td>
                    <td className={`py-1.5 px-2 text-right ${pnlColor(d.cumulativePnlInr)}`}>
                      {fmtInr(d.cumulativePnlInr)}
                    </td>
                    <td className="py-1.5 px-3 text-right text-rose-400">
                      {d.drawdownInr > 0 ? `-₹${Math.round(d.drawdownInr).toLocaleString('en-IN')}` : '—'}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        ) : (
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-nv-border text-[10px] uppercase text-nv-ink-muted">
                <th className="py-2 px-3">Bucket</th>
                <th className="py-2 px-2">Trades</th>
                <th className="py-2 px-2">Wins</th>
                <th className="py-2 px-2">Win Rate</th>
                <th className="py-2 px-2 text-right">Avg %</th>
                <th className="py-2 px-2 text-right">Avg R</th>
                <th className="py-2 px-3 text-right">Net P&amp;L</th>
              </tr>
            </thead>
            <tbody>
              {breakdownRows.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-4 text-center text-nv-ink-muted text-[11px]">
                    No breakdown data yet.
                  </td>
                </tr>
              ) : (
                breakdownRows.map((row) => (
                  <tr key={row.bucket} className="border-b border-nv-border/50 font-mono text-[11px]">
                    <td className="py-1.5 px-3 font-semibold text-nv-ink">
                      {row.bucket}
                      {row.tag === 'GOLDEN_HOUR' && (
                        <span className="ml-1.5 px-1.5 py-0.5 rounded text-[9px] bg-emerald-500/20 text-emerald-300">
                          GOLDEN
                        </span>
                      )}
                      {row.tag === 'CHOP_ZONE' && (
                        <span className="ml-1.5 px-1.5 py-0.5 rounded text-[9px] bg-rose-500/20 text-rose-300">
                          CHOP
                        </span>
                      )}
                    </td>
                    <td className="py-1.5 px-2 text-nv-ink-2">{row.trades}</td>
                    <td className="py-1.5 px-2 text-nv-ink-2">{row.wins}</td>
                    <td className={`py-1.5 px-2 font-bold ${row.winRatePct >= 50 ? 'text-emerald-400' : 'text-rose-400'}`}>
                      {row.winRatePct.toFixed(1)}%
                    </td>
                    <td className={`py-1.5 px-2 text-right ${pnlColor(row.avgNetPct)}`}>
                      {row.avgNetPct >= 0 ? '+' : ''}
                      {row.avgNetPct.toFixed(2)}%
                    </td>
                    <td className="py-1.5 px-2 text-right text-nv-ink-2">
                      {row.avgR !== null ? `${row.avgR.toFixed(2)}R` : '—'}
                    </td>
                    <td className={`py-1.5 px-3 text-right font-bold ${pnlColor(row.netPnlInr)}`}>
                      {fmtInr(row.netPnlInr)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        )}
      </div>

      {/* Trade Log Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
        <div className="flex items-center gap-2 text-xs font-bold text-nv-ink">
          Every Logged Paper Trade ({filteredTrades.length})
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="w-3 h-3 absolute left-2 top-1/2 -translate-y-1/2 text-nv-ink-muted" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter ticker / sector..."
              className="pl-6 pr-2 py-1 rounded-md border border-nv-border bg-nv-canvas text-[11px] text-nv-ink w-40"
            />
          </div>
          <select
            value={stratFilter}
            onChange={(e) => setStratFilter(e.target.value as 'ALL' | 'ORB_15M' | 'BTST_STBT')}
            className="px-2 py-1 rounded-md border border-nv-border bg-nv-canvas text-[11px] text-nv-ink"
          >
            <option value="ALL">All Strategies</option>
            <option value="ORB_15M">Altron 15m ORB</option>
            <option value="BTST_STBT">Altron BTST / STBT</option>
          </select>
          <select
            value={statusFilter}
            onChange={(e) =>
              setStatusFilter(e.target.value as 'ALL' | 'OPEN' | 'PARTIAL' | 'CLOSED')
            }
            className="px-2 py-1 rounded-md border border-nv-border bg-nv-canvas text-[11px] text-nv-ink"
          >
            <option value="ALL">All Statuses</option>
            <option value="OPEN">Open</option>
            <option value="PARTIAL">Partial</option>
            <option value="CLOSED">Closed</option>
          </select>
        </div>
      </div>

      {/* Full Paper Trade Log Table */}
      <div className="rounded-lg border border-nv-border bg-nv-canvas overflow-x-auto max-h-96">
        <table className="w-full text-left border-collapse text-[11px]">
          <thead className="sticky top-0 bg-nv-surface z-10">
            <tr className="border-b border-nv-border text-[10px] uppercase text-nv-ink-muted">
              <th className="py-2 px-2.5">Date / Entry</th>
              <th className="py-2 px-2">Strategy</th>
              <th className="py-2 px-2">Contract</th>
              <th className="py-2 px-2">Side</th>
              <th className="py-2 px-2 text-right">Qty / Lot</th>
              <th className="py-2 px-2 text-right">Entry → Exit</th>
              <th className="py-2 px-2 text-right">SL / T1-T3</th>
              <th className="py-2 px-2 text-right">MFE / MAE</th>
              <th className="py-2 px-2 text-right">P&amp;L (₹ / %)</th>
              <th className="py-2 px-2 text-right">R</th>
              <th className="py-2 px-2.5">Source / Status</th>
            </tr>
          </thead>
          <tbody>
            {filteredTrades.length === 0 ? (
              <tr>
                <td colSpan={11} className="py-5 text-center text-nv-ink-muted">
                  No matching trades.
                </td>
              </tr>
            ) : (
              filteredTrades.map((t) => (
                <tr key={t.id} className="border-b border-nv-border/40 font-mono">
                  <td className="py-1.5 px-2.5 whitespace-nowrap">
                    <div className="text-nv-ink font-semibold">{t.dateIst}</div>
                    <div className="text-[10px] text-nv-ink-muted">
                      {t.entryTimeIst}
                      {t.exitTimeIst ? ` → ${t.exitTimeIst}` : ''}
                    </div>
                  </td>
                  <td className="py-1.5 px-2 whitespace-nowrap">
                    <span
                      className={`px-1.5 py-0.5 rounded text-[9.5px] font-bold ${
                        t.strategyMode === 'BTST_STBT'
                          ? 'bg-violet-500/20 text-violet-300'
                          : 'bg-sky-500/20 text-sky-300'
                      }`}
                    >
                      {t.strategyMode === 'BTST_STBT' ? 'BTST/STBT' : 'ORB 15m'}
                      {t.stars !== null ? ` ${t.stars}★` : ''}
                    </span>
                  </td>
                  <td className="py-1.5 px-2">
                    <div className="font-bold text-nv-ink">{t.ticker}</div>
                    <div className="text-[9.5px] text-nv-ink-muted">{t.sector}</div>
                  </td>
                  <td className="py-1.5 px-2 whitespace-nowrap">
                    <span
                      className={`inline-flex items-center gap-0.5 text-[10px] font-bold ${
                        t.signalSide === 'SHORT' || t.signalSide === 'STBT'
                          ? 'text-rose-400'
                          : 'text-emerald-400'
                      }`}
                    >
                      {t.signalSide === 'SHORT' || t.signalSide === 'STBT' ? (
                        <TrendingDown className="w-3 h-3" />
                      ) : (
                        <TrendingUp className="w-3 h-3" />
                      )}
                      {t.signalSide}
                      {t.optionType ? ` ${t.optionType}` : ''}
                    </span>
                  </td>
                  <td className="py-1.5 px-2 text-right whitespace-nowrap text-nv-ink-2">
                    {t.qty}
                    {t.lotSize ? (
                      <div className="text-[9px] text-nv-ink-subtle">lot {t.lotSize}</div>
                    ) : null}
                  </td>
                  <td className="py-1.5 px-2 text-right whitespace-nowrap text-nv-ink">
                    ₹{t.entryPrice.toFixed(2)} → ₹{(t.exitPrice ?? t.lastPrice).toFixed(2)}
                  </td>
                  <td className="py-1.5 px-2 text-right whitespace-nowrap text-[10px] text-nv-ink-muted">
                    <div>SL ₹{t.activeSl.toFixed(2)}</div>
                    <div>
                      {t.tp1 ? `₹${t.tp1.toFixed(0)}` : '—'}/{t.tp2 ? `₹${t.tp2.toFixed(0)}` : '—'}/
                      {t.tp3 ? `₹${t.tp3.toFixed(0)}` : '—'}
                    </div>
                  </td>
                  <td className="py-1.5 px-2 text-right whitespace-nowrap text-[10px]">
                    <span className="text-emerald-400">
                      {t.mfePct !== null ? `+${t.mfePct.toFixed(1)}%` : '—'}
                    </span>
                    <span className="text-nv-ink-subtle"> / </span>
                    <span className="text-rose-400">
                      {t.maePct !== null ? `${t.maePct.toFixed(1)}%` : '—'}
                    </span>
                  </td>
                  <td className={`py-1.5 px-2 text-right whitespace-nowrap font-bold ${pnlColor(t.netPnlInr)}`}>
                    <div>{fmtInr(t.netPnlInr)}</div>
                    <div className="text-[9.5px]">
                      {t.netPnlPct >= 0 ? '+' : ''}
                      {t.netPnlPct.toFixed(2)}%
                    </div>
                  </td>
                  <td className={`py-1.5 px-2 text-right whitespace-nowrap ${pnlColor(t.rMultiple)}`}>
                    {t.rMultiple.toFixed(2)}R
                  </td>
                  <td className="py-1.5 px-2.5 whitespace-nowrap">
                    <div className="text-[10px] font-semibold text-nv-ink">
                      {t.exitReason ?? t.status}
                    </div>
                    <div className="text-[9px] text-nv-ink-muted">{t.priceSource}</div>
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
