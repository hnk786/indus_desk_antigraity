import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  BarChart3,
  Calendar,
  CandlestickChart,
  ChevronDown,
  ChevronRight,
  Clock,
  Download,
  Eye,
  Loader2,
  RefreshCw,
} from 'lucide-react';
import type { AltronQuantJournalPayload } from '../../../server/services/altronQuantJournalService';
import type { StockRecord } from '../../types/market';
import type { BrokerConfig } from '../Modals/BrokerIntegrationModal';
import { authFetch } from '../../lib/authFetch';
import { getActiveBrokerConfig } from '../../utils/brokerHeaders';

interface AltronQuantJournalPanelProps {
  stocks: StockRecord[];
  brokerConfig?: BrokerConfig;
  onInspectStock: (ticker: string) => void;
  onOpenChart?: (ticker: string) => void;
}

export const AltronQuantJournalPanel: React.FC<AltronQuantJournalPanelProps> = ({
  stocks,
  brokerConfig,
  onInspectStock,
  onOpenChart,
}) => {
  const [lookbackDays, setLookbackDays] = useState<10 | 15 | 25>(15);
  const [minOrbStars, setMinOrbStars] = useState<5 | 6 | 7>(5);
  const [minBtstStars, setMinBtstStars] = useState<6 | 7 | 8>(6);
  const [activeMode, setActiveMode] = useState<'COMBINED' | 'ORB' | 'BTST'>('COMBINED');
  const [data, setData] = useState<AltronQuantJournalPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [expandedDate, setExpandedDate] = useState<string | null>(null);

  const loadJournal = useCallback(
    async (forceRefresh = false) => {
      setLoading(true);
      setError(null);
      try {
        const effectiveBroker = brokerConfig?.accessToken
          ? brokerConfig
          : getActiveBrokerConfig();
        const resp = await authFetch('/api/altron/quant-journal', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            lookbackDays,
            minOrbStars,
            minBtstStars,
            costPct: 0.1,
            forceRefresh,
            brokerConfig: effectiveBroker,
            stocks: stocks.slice(0, 50).map((s) => ({ ticker: s.ticker, sector: s.sector })),
          }),
        });
        const json = (await resp.json()) as AltronQuantJournalPayload & { error?: string };
        if (!json.ok || !json.summary) {
          setError(json.error ?? 'Failed to load Quant Journal.');
          return;
        }
        setData(json);
        if (json.days.length > 0) {
          setExpandedDate(json.days[json.days.length - 1].dateIst);
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Quant Journal request failed.');
      } finally {
        setLoading(false);
      }
    },
    [brokerConfig, lookbackDays, minOrbStars, minBtstStars, stocks]
  );

  useEffect(() => {
    void loadJournal(false);
  }, [loadJournal]);

  const activeSummary = useMemo(() => {
    if (!data) return null;
    return activeMode === 'ORB'
      ? data.summary.orb
      : activeMode === 'BTST'
        ? data.summary.btst
        : data.summary.combined;
  }, [data, activeMode]);

  const daysDesc = useMemo(
    () => (data ? [...data.days].reverse() : []),
    [data]
  );

  const exportCsv = () => {
    if (!data) return;
    const header = [
      'Date',
      'Mode',
      'Ticker',
      'Sector',
      'Side',
      'Stars',
      'Stage',
      'EntryTimeIST',
      'Slot15mIST',
      'EntryPrice',
      'ExitPrice',
      'ExitTimeIST',
      'ExitReason',
      'NetPct',
      'RMultiple',
      'MFEPct',
      'MAEPct',
      'Win',
    ];
    const lines = [header.join(',')];
    for (const d of data.days) {
      for (const t of d.trades) {
        if (activeMode !== 'COMBINED' && t.mode !== activeMode) continue;
        lines.push(
          [
            t.dateIst,
            t.mode,
            t.ticker,
            `"${(t.sector || '').replace(/"/g, '""')}"`,
            t.side,
            `${t.stars}/${t.maxStars}`,
            t.stage ?? '',
            t.entryTimeIst,
            t.slot15mIst,
            t.entryPrice,
            t.exitPrice ?? '',
            t.exitTimeIst ?? '',
            t.exitReason,
            t.netPct,
            t.rMultiple ?? '',
            t.mfePct ?? '',
            t.maePct ?? '',
            t.isWin ? 'WIN' : 'LOSS',
          ].join(',')
        );
      }
    }
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `altron_quant_journal_${activeMode.toLowerCase()}_${lookbackDays}d.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="p-4 space-y-4">
      {/* Controls Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 bg-nv-canvas p-0.5 rounded border border-nv-border">
            {(['COMBINED', 'ORB', 'BTST'] as const).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setActiveMode(m)}
                className={`px-2.5 py-1 rounded text-[11px] font-bold cursor-pointer ${
                  activeMode === m
                    ? 'bg-sky-500 text-slate-950'
                    : 'text-nv-ink-muted hover:text-nv-ink'
                }`}
              >
                {m === 'COMBINED' ? 'Combined (ORB + BTST)' : m === 'ORB' ? 'ORB Only' : 'BTST / STBT Only'}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1 bg-nv-canvas p-0.5 rounded border border-nv-border">
            {([10, 15, 25] as const).map((d) => (
              <button
                key={d}
                type="button"
                onClick={() => setLookbackDays(d)}
                className={`px-2 py-0.5 rounded text-[11px] font-mono cursor-pointer ${
                  lookbackDays === d
                    ? 'bg-nv-surface-2 text-nv-ink font-semibold'
                    : 'text-nv-ink-muted hover:text-nv-ink'
                }`}
              >
                {d}D
              </button>
            ))}
          </div>

          <select
            value={minOrbStars}
            onChange={(e) => setMinOrbStars(Number(e.target.value) as 5 | 6 | 7)}
            className="h-7 px-2 rounded bg-nv-canvas border border-nv-border text-[11px] font-mono text-nv-ink"
          >
            <option value={5}>ORB ≥ 5★/7</option>
            <option value={6}>ORB ≥ 6★/7</option>
            <option value={7}>ORB = 7★/7</option>
          </select>

          <select
            value={minBtstStars}
            onChange={(e) => setMinBtstStars(Number(e.target.value) as 6 | 7 | 8)}
            className="h-7 px-2 rounded bg-nv-canvas border border-nv-border text-[11px] font-mono text-nv-ink"
          >
            <option value={6}>BTST ≥ 6★/9</option>
            <option value={7}>BTST ≥ 7★/9</option>
            <option value={8}>BTST ≥ 8★/9</option>
          </select>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={exportCsv}
            disabled={!data}
            className="inline-flex items-center gap-1 h-7 px-2.5 rounded bg-nv-canvas border border-nv-border text-[11px] font-semibold text-nv-ink-2 hover:text-nv-ink cursor-pointer"
          >
            <Download className="w-3 h-3" />
            Export CSV
          </button>
          <button
            type="button"
            onClick={() => void loadJournal(true)}
            disabled={loading}
            className="inline-flex items-center gap-1 h-7 px-2.5 rounded bg-nv-canvas border border-nv-border text-[11px] font-semibold text-nv-ink hover:border-sky-500/40 cursor-pointer"
          >
            <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} />
            {loading ? 'Rebuilding...' : 'Rebuild Journal'}
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
          {error}
        </div>
      )}

      {loading && !data ? (
        <div className="p-10 text-center text-xs text-nv-ink-muted flex items-center justify-center gap-2">
          <Loader2 className="w-4 h-4 animate-spin text-sky-400" />
          Replaying {lookbackDays} trading days across ORB &amp; BTST/STBT...
        </div>
      ) : data && activeSummary ? (
        <>
          {/* Fund-Grade Quant Scorecard */}
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2 text-xs">
            <div className="rounded-lg bg-nv-canvas border border-nv-border p-2.5">
              <div className="text-[10px] uppercase text-nv-ink-muted">Trades / Days</div>
              <div className="font-mono font-bold text-nv-ink">
                {activeSummary.totalTrades}
                <span className="text-[10px] font-normal text-nv-ink-muted ml-1">
                  ({activeSummary.tradingDays}d)
                </span>
              </div>
            </div>
            <div className="rounded-lg bg-nv-canvas border border-nv-border p-2.5">
              <div className="text-[10px] uppercase text-nv-ink-muted">Win Rate</div>
              <div className="font-mono font-bold text-emerald-400">
                {activeSummary.winRatePct}%
                <span className="text-[10px] font-normal text-nv-ink-muted ml-1">
                  ({activeSummary.winCount}W/{activeSummary.lossCount}L)
                </span>
              </div>
            </div>
            <div className="rounded-lg bg-nv-canvas border border-nv-border p-2.5">
              <div className="text-[10px] uppercase text-nv-ink-muted">Sharpe / Sortino</div>
              <div className="font-mono font-bold text-sky-300">
                {activeSummary.sharpeRatio ?? '—'} / {activeSummary.sortinoRatio ?? '—'}
              </div>
            </div>
            <div className="rounded-lg bg-nv-canvas border border-nv-border p-2.5">
              <div className="text-[10px] uppercase text-nv-ink-muted">Calmar / Max DD</div>
              <div className="font-mono font-bold text-nv-ink">
                {activeSummary.calmarRatio ?? '—'} /{' '}
                <span className="text-rose-400">-{activeSummary.maxDrawdownPct}%</span>
              </div>
            </div>
            <div className="rounded-lg bg-nv-canvas border border-nv-border p-2.5">
              <div className="text-[10px] uppercase text-nv-ink-muted">Profit Factor</div>
              <div className="font-mono font-bold text-nv-ink">
                {activeSummary.profitFactor ?? '—'}
                <span className="text-[10px] font-normal text-nv-ink-muted ml-1">
                  (Payoff {activeSummary.payoffRatio ?? '—'})
                </span>
              </div>
            </div>
            <div className="rounded-lg bg-nv-canvas border border-nv-border p-2.5">
              <div className="text-[10px] uppercase text-nv-ink-muted">Expectancy</div>
              <div
                className={`font-mono font-bold ${
                  activeSummary.expectancyPct >= 0 ? 'text-emerald-400' : 'text-rose-400'
                }`}
              >
                {activeSummary.expectancyPct >= 0 ? '+' : ''}
                {activeSummary.expectancyPct}%
                {activeSummary.expectancyR !== null && (
                  <span className="text-[10px] ml-1">
                    ({activeSummary.expectancyR >= 0 ? '+' : ''}
                    {activeSummary.expectancyR}R)
                  </span>
                )}
              </div>
            </div>
            <div className="rounded-lg bg-nv-canvas border border-nv-border p-2.5">
              <div className="text-[10px] uppercase text-nv-ink-muted">Compounded (Trade-Wt)</div>
              <div
                className={`font-mono font-bold ${
                  activeSummary.totalCompoundedPct >= 0 ? 'text-emerald-400' : 'text-rose-400'
                }`}
              >
                {activeSummary.totalCompoundedPct >= 0 ? '+' : ''}
                {activeSummary.totalCompoundedPct}%
              </div>
            </div>
            <div className="rounded-lg bg-nv-canvas border border-nv-border p-2.5">
              <div className="text-[10px] uppercase text-nv-ink-muted">Streaks (W / L)</div>
              <div className="font-mono font-bold text-nv-ink">
                <span className="text-emerald-400">{activeSummary.maxWinStreak}W</span> /{' '}
                <span className="text-rose-400">{activeSummary.maxLossStreak}L</span>
              </div>
            </div>
          </div>

          {/* 15-Minute Time-of-Day Heatmap */}
          <div className="rounded-xl border border-nv-border bg-nv-canvas/60 p-3 space-y-2">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5 text-xs font-bold text-nv-ink">
                <Clock className="w-4 h-4 text-amber-400" />
                Time-of-Day Trade Generation &amp; Success Rate (15m IST Slots)
              </div>
              <span className="text-[10px] font-mono text-nv-ink-muted">
                Golden Hour (≥60% WR, +Net) · Chop Zone (&lt;40% WR or negative expectancy)
              </span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-6 lg:grid-cols-8 gap-2">
              {data.timeOfDay.map((slot) => (
                <div
                  key={slot.slot15mIst}
                  className={`rounded-lg border p-2 text-[11px] font-mono ${
                    slot.tag === 'GOLDEN_HOUR'
                      ? 'border-emerald-500/45 bg-emerald-500/10'
                      : slot.tag === 'CHOP_ZONE'
                        ? 'border-rose-500/40 bg-rose-500/10'
                        : 'border-nv-border bg-nv-surface'
                  }`}
                >
                  <div className="flex items-center justify-between font-bold text-nv-ink">
                    <span>{slot.slot15mIst}</span>
                    <span className="text-[10px] text-nv-ink-muted">{slot.trades} tr</span>
                  </div>
                  <div
                    className={`font-bold mt-0.5 ${
                      slot.winRatePct >= 55
                        ? 'text-emerald-400'
                        : slot.winRatePct < 45
                          ? 'text-rose-400'
                          : 'text-amber-300'
                    }`}
                  >
                    {slot.winRatePct}% WR · {slot.avgNetPct >= 0 ? '+' : ''}
                    {slot.avgNetPct}%
                  </div>
                  <div className="text-[9.5px] text-nv-ink-muted">
                    ORB {slot.orbTrades} · BTST {slot.btstTrades} · FBO {slot.failedBoRatePct}%
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Marginal Edge Diagnostics */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-[11px]">
            <div className="rounded-xl border border-nv-border bg-nv-canvas/60 p-3 space-y-1.5">
              <div className="flex items-center gap-1.5 text-xs font-bold text-nv-ink">
                <BarChart3 className="w-3.5 h-3.5 text-sky-400" />
                MFE / MAE &amp; Star Edge
              </div>
              <div className="font-mono text-nv-ink-2">
                Avg MFE: <span className="text-emerald-400">+{data.diagnostics.mfeAvgPct}%</span> ·
                Avg MAE: <span className="text-rose-400">{data.diagnostics.maeAvgPct}%</span> ·
                Capture:{' '}
                <span className="text-sky-300">
                  {data.diagnostics.captureEfficiencyPct ?? '—'}%
                </span>
              </div>
              <div className="space-y-0.5 pt-1 font-mono">
                {data.diagnostics.orbByStars.map((r) => (
                  <div key={r.bucket} className="flex justify-between text-nv-ink-2">
                    <span>ORB {r.bucket} ({r.trades})</span>
                    <span>
                      {r.winRatePct}% WR · {r.avgNetPct >= 0 ? '+' : ''}
                      {r.avgNetPct}%
                    </span>
                  </div>
                ))}
              </div>
            </div>

            <div className="rounded-xl border border-nv-border bg-nv-canvas/60 p-3 space-y-1.5">
              <div className="flex items-center gap-1.5 text-xs font-bold text-nv-ink">
                <Activity className="w-3.5 h-3.5 text-emerald-400" />
                BTST Star &amp; Stage Edge
              </div>
              <div className="space-y-0.5 font-mono">
                {data.diagnostics.btstByStars.map((r) => (
                  <div key={r.bucket} className="flex justify-between text-nv-ink-2">
                    <span>BTST {r.bucket} ({r.trades})</span>
                    <span>
                      {r.winRatePct}% WR · {r.avgNetPct >= 0 ? '+' : ''}
                      {r.avgNetPct}%
                    </span>
                  </div>
                ))}
                {data.diagnostics.provisionalVsFinalBtst.map((r) => (
                  <div key={r.bucket} className="flex justify-between text-sky-300">
                    <span>{r.bucket} ({r.trades})</span>
                    <span>
                      {r.winRatePct}% WR · {r.avgNetPct >= 0 ? '+' : ''}
                      {r.avgNetPct}%
                    </span>
                  </div>
                ))}
              </div>
            </div>

            <div className="rounded-xl border border-nv-border bg-nv-canvas/60 p-3 space-y-1.5">
              <div className="flex items-center gap-1.5 text-xs font-bold text-nv-ink">
                <Calendar className="w-3.5 h-3.5 text-rose-400" />
                Missing-Star Drag
              </div>
              <div className="space-y-0.5 font-mono">
                {data.diagnostics.missingCheckImpact.slice(0, 5).map((r) => (
                  <div key={r.bucket} className="flex justify-between text-nv-ink-2">
                    <span>{r.bucket} ({r.trades})</span>
                    <span className={r.avgNetPct >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
                      {r.winRatePct}% WR · {r.avgNetPct >= 0 ? '+' : ''}
                      {r.avgNetPct}%
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Day-by-Day Performance Table + Expandable Trade Logs */}
          <div className="rounded-xl border border-nv-border overflow-hidden">
            <table className="w-full text-left border-collapse text-xs">
              <thead className="bg-nv-chrome border-b border-nv-border text-[10.5px] uppercase text-nv-ink-muted">
                <tr>
                  <th className="px-3 py-2">Trading Date</th>
                  <th className="px-2 py-2 text-center">ORB Trades</th>
                  <th className="px-2 py-2 text-right">ORB Avg %</th>
                  <th className="px-2 py-2 text-center">BTST Alerts</th>
                  <th className="px-2 py-2 text-right">BTST Avg %</th>
                  <th className="px-2 py-2 text-right">Combined Day %</th>
                  <th className="px-3 py-2 text-right">Cum. Equity %</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-nv-border/50">
                {daysDesc.map((d) => {
                  const isOpen = expandedDate === d.dateIst;
                  const visibleTrades =
                    activeMode === 'COMBINED'
                      ? d.trades
                      : d.trades.filter((t) => t.mode === activeMode);
                  return (
                    <React.Fragment key={d.dateIst}>
                      <tr
                        onClick={() => setExpandedDate(isOpen ? null : d.dateIst)}
                        className="hover:bg-nv-canvas/60 cursor-pointer"
                      >
                        <td className="px-3 py-2 font-mono font-bold text-nv-ink flex items-center gap-1.5">
                          {isOpen ? (
                            <ChevronDown className="w-3.5 h-3.5 text-sky-400" />
                          ) : (
                            <ChevronRight className="w-3.5 h-3.5 text-nv-ink-muted" />
                          )}
                          {d.dateIst}
                        </td>
                        <td className="px-2 py-2 text-center font-mono">
                          {d.orbCount} ({d.orbWinRatePct}% WR)
                        </td>
                        <td
                          className={`px-2 py-2 text-right font-mono font-semibold ${
                            d.orbNetPct >= 0 ? 'text-emerald-400' : 'text-rose-400'
                          }`}
                        >
                          {d.orbCount > 0 ? `${d.orbNetPct >= 0 ? '+' : ''}${d.orbNetPct}%` : '—'}
                        </td>
                        <td className="px-2 py-2 text-center font-mono">
                          {d.btstCount} ({d.btstWinRatePct}% WR)
                        </td>
                        <td
                          className={`px-2 py-2 text-right font-mono font-semibold ${
                            d.btstNetPct >= 0 ? 'text-emerald-400' : 'text-rose-400'
                          }`}
                        >
                          {d.btstCount > 0 ? `${d.btstNetPct >= 0 ? '+' : ''}${d.btstNetPct}%` : '—'}
                        </td>
                        <td
                          className={`px-2 py-2 text-right font-mono font-bold ${
                            d.combinedNetPct >= 0 ? 'text-emerald-400' : 'text-rose-400'
                          }`}
                        >
                          {d.combinedNetPct >= 0 ? '+' : ''}
                          {d.combinedNetPct}%
                        </td>
                        <td
                          className={`px-3 py-2 text-right font-mono font-bold ${
                            d.cumulativeEquityPct >= 0 ? 'text-sky-300' : 'text-rose-400'
                          }`}
                        >
                          {d.cumulativeEquityPct >= 0 ? '+' : ''}
                          {d.cumulativeEquityPct}%
                        </td>
                      </tr>
                      {isOpen && (
                        <tr className="bg-nv-canvas/80">
                          <td colSpan={7} className="p-3">
                            {visibleTrades.length === 0 ? (
                              <div className="text-[11px] text-nv-ink-muted">
                                No trades in {activeMode} mode on {d.dateIst}.
                              </div>
                            ) : (
                              <div className="overflow-x-auto">
                                <table className="w-full text-[11px] font-mono border-collapse">
                                  <thead>
                                    <tr className="text-[10px] uppercase text-nv-ink-muted border-b border-nv-border">
                                      <th className="py-1 px-2">Time (IST)</th>
                                      <th className="py-1 px-2">Mode</th>
                                      <th className="py-1 px-2">Ticker</th>
                                      <th className="py-1 px-2">Side</th>
                                      <th className="py-1 px-2">Stars</th>
                                      <th className="py-1 px-2 text-right">Entry</th>
                                      <th className="py-1 px-2 text-right">Exit</th>
                                      <th className="py-1 px-2">Reason</th>
                                      <th className="py-1 px-2 text-right">Net %</th>
                                      <th className="py-1 px-2 text-right">MFE / MAE</th>
                                      <th className="py-1 px-2 text-right">Actions</th>
                                    </tr>
                                  </thead>
                                  <tbody className="divide-y divide-nv-border/40">
                                    {visibleTrades.map((t) => (
                                      <tr key={t.id}>
                                        <td className="py-1 px-2 text-sky-400">{t.entryTimeIst}</td>
                                        <td className="py-1 px-2">{t.mode}</td>
                                        <td className="py-1 px-2 font-bold text-nv-ink">{t.ticker}</td>
                                        <td className="py-1 px-2">{t.side}</td>
                                        <td className="py-1 px-2">{t.stars}/{t.maxStars}★</td>
                                        <td className="py-1 px-2 text-right">₹{t.entryPrice}</td>
                                        <td className="py-1 px-2 text-right">
                                          {t.exitPrice !== null ? `₹${t.exitPrice}` : '—'}
                                        </td>
                                        <td className="py-1 px-2 text-nv-ink-muted">{t.exitReason}</td>
                                        <td
                                          className={`py-1 px-2 text-right font-bold ${
                                            t.isWin ? 'text-emerald-400' : 'text-rose-400'
                                          }`}
                                        >
                                          {t.netPct >= 0 ? '+' : ''}
                                          {t.netPct}%
                                        </td>
                                        <td className="py-1 px-2 text-right">
                                          {t.mfePct ?? '—'}% / {t.maePct ?? '—'}%
                                        </td>
                                        <td className="py-1 px-2 text-right">
                                          <div className="inline-flex gap-1">
                                            <button
                                              type="button"
                                              onClick={() => onInspectStock(t.ticker)}
                                              className="p-0.5 text-nv-ink-2 hover:text-nv-ink cursor-pointer"
                                            >
                                              <Eye className="w-3 h-3" />
                                            </button>
                                            {onOpenChart && (
                                              <button
                                                type="button"
                                                onClick={() => onOpenChart(t.ticker)}
                                                className="p-0.5 text-sky-400 cursor-pointer"
                                              >
                                                <CandlestickChart className="w-3 h-3" />
                                              </button>
                                            )}
                                          </div>
                                        </td>
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              </div>
                            )}
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      ) : null}
    </div>
  );
};
