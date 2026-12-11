import React, { useState } from 'react';
import { ChevronDown, ChevronUp, Loader2, SlidersHorizontal, TrendingDown, TrendingUp } from 'lucide-react';
import type {
  GfsEvaluationResult,
  GfsParams,
  GfsStatsBucket,
} from '../../../server/engines/gfsEngine';
import type { ChartInterval } from '../../types/market';

export const GFS_WATCHLIST_SCANNER_ID = '__gfs_rsi_ls';

interface GfsHudOverlayProps {
  symbol: string;
  interval: ChartInterval;
  evaluation: GfsEvaluationResult | null;
  params: GfsParams;
  isLoadingMtf: boolean;
  isMultichart?: boolean;
  onOpenSettings?: () => void;
  onSwitchTo1d?: () => void;
}

function fmtRsi(v: number | null | undefined): string {
  return typeof v === 'number' && Number.isFinite(v) ? v.toFixed(1) : '—';
}

function fmtPx(v: number | null | undefined): string {
  if (typeof v !== 'number' || !Number.isFinite(v)) return '—';
  return v >= 1000 ? `₹${v.toFixed(1)}` : `₹${v.toFixed(2)}`;
}

function fmtR(v: number | null | undefined, showPlus = false): string {
  if (typeof v !== 'number' || !Number.isFinite(v)) return '—';
  const prefix = showPlus && v > 0 ? '+' : '';
  return `${prefix}${v.toFixed(2)}R`;
}

function fmtStatRow(b: GfsStatsBucket) {
  return {
    trades: String(b.trades),
    winRate: b.winRatePct !== null ? `${b.winRatePct.toFixed(1)}%` : '—',
    avgWin: b.avgWinR !== null ? `+${b.avgWinR.toFixed(2)}R` : '—',
    avgLoss: b.avgLossR !== null ? `-${b.avgLossR.toFixed(2)}R` : '—',
    exp: fmtR(b.expectancyR, true),
    tot: fmtR(b.totalR, true),
    pf: b.profitFactor !== null ? (b.profitFactor >= 99 ? '∞' : b.profitFactor.toFixed(2)) : '—',
    dd: `-${b.maxDrawdownR.toFixed(2)}R`,
  };
}

export const GfsHudOverlay: React.FC<GfsHudOverlayProps> = ({
  symbol,
  interval,
  evaluation,
  params,
  isLoadingMtf,
  isMultichart = false,
  onOpenSettings,
  onSwitchTo1d,
}) => {
  const [infoCollapsed, setInfoCollapsed] = useState(false);
  const [statsCollapsed, setStatsCollapsed] = useState(false);

  const snap = evaluation?.snapshot ?? null;
  const stats = evaluation?.stats ?? null;

  if (!params.showTable && !params.showStats) return null;
  if (!snap && !isLoadingMtf) return null;

  const rsiM = snap?.rsiM;
  const rsiW = snap?.rsiW;
  const rsiD = snap?.rsiD;

  const rsiMCls =
    typeof rsiM === 'number'
      ? rsiM > params.gfMin
        ? 'bg-emerald-600 text-white'
        : rsiM < params.gfMax
        ? 'bg-red-600 text-white'
        : 'bg-nv-surface-2 text-nv-ink-2 border border-nv-border'
      : 'bg-nv-surface-2 text-nv-ink-muted border border-nv-border';

  const rsiWCls =
    typeof rsiW === 'number'
      ? rsiW > params.faMin
        ? 'bg-emerald-600 text-white'
        : rsiW < params.faMax
        ? 'bg-red-600 text-white'
        : 'bg-nv-surface-2 text-nv-ink-2 border border-nv-border'
      : 'bg-nv-surface-2 text-nv-ink-muted border border-nv-border';

  const rsiDCls = snap?.inZoneL
    ? 'bg-emerald-600 text-white'
    : snap?.inZoneS
    ? 'bg-red-600 text-white'
    : 'bg-nv-surface-2 text-nv-ink-2 border border-nv-border';

  const trendCls =
    snap?.trendBias === 'LONG'
      ? 'bg-emerald-600 text-white'
      : snap?.trendBias === 'SHORT'
      ? 'bg-red-600 text-white'
      : 'bg-nv-surface-2 text-nv-ink-2 border border-nv-border';

  const pendingText = snap?.pendingLong
    ? `LONG > ${fmtPx(snap.entryLevel)} (${snap.pendingBarsLeft ?? 0}b)`
    : snap?.pendingShort
    ? `SHORT < ${fmtPx(snap.entryLevel)} (${snap.pendingBarsLeft ?? 0}b)`
    : 'NONE';

  const pendingCls = snap?.pendingLong
    ? 'bg-emerald-600 text-white'
    : snap?.pendingShort
    ? 'bg-red-600 text-white'
    : 'bg-nv-surface-2 text-nv-ink-muted border border-nv-border';

  const tradeText = snap?.inLongTrade
    ? `LONG @ ${fmtPx(snap.entryLevel)}`
    : snap?.inShortTrade
    ? `SHORT @ ${fmtPx(snap.entryLevel)}`
    : 'FLAT';

  const tradeCls = snap?.inLongTrade
    ? 'bg-emerald-600 text-white'
    : snap?.inShortTrade
    ? 'bg-red-600 text-white'
    : 'bg-nv-surface-2 text-nv-ink-muted border border-nv-border';

  return (
    <div className="pointer-events-none absolute inset-0 z-20 overflow-hidden select-none">
      {/* Top-Right Stack: GFS Info Table + Stats Table */}
      <div className="pointer-events-none absolute top-2 right-[72px] flex flex-col items-end gap-1.5">
        {params.showTable && (
          <div className="pointer-events-auto w-[256px] rounded border border-nv-border-strong bg-nv-surface/95 shadow-lg text-[10px] font-mono text-nv-ink backdrop-blur-xs">
            <div className="flex items-center justify-between gap-1 px-2 py-1 bg-nv-surface-2 border-b border-nv-border rounded-t">
              <div className="flex items-center gap-1.5 min-w-0">
                <span className="font-bold tracking-wide text-nv-ink truncate">GFS RSI L/S</span>
                <span className="px-1 py-0.25 rounded-xs bg-nv-accent/15 text-nv-accent text-[9.5px] font-semibold">
                  {params.useConfirmed ? 'CLOSED M/W' : 'LIVE M/W'}
                </span>
                {isLoadingMtf && <Loader2 className="w-2.5 h-2.5 animate-spin text-nv-accent shrink-0" />}
              </div>
              <div className="flex items-center gap-0.5 shrink-0">
                {interval !== '1d' && onSwitchTo1d && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onSwitchTo1d();
                    }}
                    title="GFS RSI is designed for Daily charts — switch to 1D"
                    className="px-1 py-0.5 rounded bg-amber-500/15 border border-amber-500/40 text-amber-700 dark:text-amber-300 hover:bg-amber-500/25 text-[9.5px] cursor-pointer"
                  >
                    1D
                  </button>
                )}
                {onOpenSettings && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onOpenSettings();
                    }}
                    title="Configure GFS RSI (Long + Short) parameters"
                    aria-label="GFS settings"
                    className="p-0.5 rounded text-nv-ink-muted hover:text-nv-accent hover:bg-nv-surface-hover cursor-pointer"
                  >
                    <SlidersHorizontal className="w-3 h-3" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setInfoCollapsed((v) => !v);
                  }}
                  title={infoCollapsed ? 'Expand GFS Info Table' : 'Collapse GFS Info Table'}
                  className="p-0.5 rounded text-nv-ink-muted hover:text-nv-ink hover:bg-nv-surface-hover cursor-pointer"
                >
                  {infoCollapsed ? <ChevronDown className="w-3 h-3" /> : <ChevronUp className="w-3 h-3" />}
                </button>
              </div>
            </div>

            {!infoCollapsed && snap && (
              <div className="divide-y divide-nv-border text-[10.5px]">
                <div className="grid grid-cols-[1fr_auto] items-center px-2 py-0.5 gap-2">
                  <span className="text-nv-ink-muted">Grandfather (M) RSI</span>
                  <span className={`px-1.5 py-0.25 rounded-xs font-semibold num ${rsiMCls}`}>
                    {fmtRsi(rsiM)}
                  </span>
                </div>
                <div className="grid grid-cols-[1fr_auto] items-center px-2 py-0.5 gap-2">
                  <span className="text-nv-ink-muted">Father (W) RSI</span>
                  <span className={`px-1.5 py-0.25 rounded-xs font-semibold num ${rsiWCls}`}>
                    {fmtRsi(rsiW)}
                  </span>
                </div>
                <div className="grid grid-cols-[1fr_auto] items-center px-2 py-0.5 gap-2">
                  <span className="text-nv-ink-muted">Son (D) RSI</span>
                  <span className={`px-1.5 py-0.25 rounded-xs font-semibold num ${rsiDCls}`}>
                    {fmtRsi(rsiD)}
                    {snap.inZoneL ? ' (L-Zone)' : snap.inZoneS ? ' (S-Zone)' : ''}
                  </span>
                </div>
                <div className="grid grid-cols-[1fr_auto] items-center px-2 py-0.5 gap-2">
                  <span className="text-nv-ink-muted">Trend Bias (M+W)</span>
                  <span className={`inline-flex items-center gap-1 px-1.5 py-0.25 rounded-xs font-semibold ${trendCls}`}>
                    {snap.trendBias === 'LONG' && <TrendingUp className="w-2.5 h-2.5" />}
                    {snap.trendBias === 'SHORT' && <TrendingDown className="w-2.5 h-2.5" />}
                    <span>{snap.trendBias}</span>
                  </span>
                </div>
                <div className="grid grid-cols-[auto_1fr] items-center px-2 py-0.5 gap-2">
                  <span className="text-nv-ink-muted">Pending Signal</span>
                  <span className={`justify-self-end px-1.5 py-0.25 rounded-xs font-semibold num truncate max-w-[148px] ${pendingCls}`}>
                    {pendingText}
                  </span>
                </div>
                <div className="grid grid-cols-[auto_1fr] items-center px-2 py-0.5 gap-2">
                  <span className="text-nv-ink-muted">In Trade</span>
                  <span className={`justify-self-end px-1.5 py-0.25 rounded-xs font-semibold num truncate max-w-[148px] ${tradeCls}`}>
                    {tradeText}
                  </span>
                </div>
                {(snap.entryLevel || snap.stopLevel || snap.t1Level) && (
                  <div className="flex items-center justify-between px-2 py-0.5 text-[9.5px] bg-nv-surface-2/80 num">
                    <span className="text-sky-500">E:{fmtPx(snap.entryLevel)}</span>
                    <span className="text-rose-500">SL:{fmtPx(snap.stopLevel)}</span>
                    <span className="text-emerald-500">
                      T1:{fmtPx(snap.t1Level)}
                      {snap.rrRatio ? ` (${snap.rrRatio.toFixed(1)}R)` : ''}
                    </span>
                  </div>
                )}
              </div>
            )}

            {infoCollapsed && snap && (
              <div className="px-2 py-1 flex items-center justify-between gap-2 text-[10px]">
                <span className={`px-1 py-0.25 rounded-xs font-semibold ${trendCls}`}>
                  {snap.trendBias}
                </span>
                <span className="num text-nv-ink-muted">
                  M:{fmtRsi(rsiM)} W:{fmtRsi(rsiW)} D:{fmtRsi(rsiD)}
                </span>
              </div>
            )}
          </div>
        )}

        {params.showStats && stats && !isMultichart && (
          <div className="pointer-events-auto w-[256px] rounded border border-nv-border-strong bg-nv-surface/95 shadow-lg text-[9.5px] font-mono text-nv-ink backdrop-blur-xs">
            <div className="flex items-center justify-between px-2 py-1 bg-nv-surface-2 border-b border-nv-border rounded-t">
              <span className="font-bold text-nv-ink">
                {symbol} · R STATS (5Y DAILY)
              </span>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setStatsCollapsed((v) => !v);
                }}
                title={statsCollapsed ? 'Expand Stats Table' : 'Collapse Stats Table'}
                className="p-0.5 rounded text-nv-ink-muted hover:text-nv-ink hover:bg-nv-surface-hover cursor-pointer"
              >
                {statsCollapsed ? <ChevronDown className="w-3 h-3" /> : <ChevronUp className="w-3 h-3" />}
              </button>
            </div>
            {!statsCollapsed && (
              <div className="overflow-hidden">
                {(() => {
                  const l = fmtStatRow(stats.long);
                  const s = fmtStatRow(stats.short);
                  const a = fmtStatRow(stats.all);
                  const rows: Array<{ label: string; l: string; s: string; a: string; accent?: boolean }> = [
                    { label: 'Trades', l: l.trades, s: s.trades, a: a.trades },
                    { label: 'Win %', l: l.winRate, s: s.winRate, a: a.winRate },
                    { label: 'Avg W / L', l: `${l.avgWin}`, s: `${s.avgWin}`, a: `${a.avgWin}` },
                    { label: 'Exp (R)', l: l.exp, s: s.exp, a: a.exp },
                    { label: 'Total R', l: l.tot, s: s.tot, a: a.tot, accent: true },
                    { label: 'PF · DD', l: `${l.pf}`, s: `${s.pf}`, a: `${a.pf} · ${a.dd}` },
                  ];
                  return (
                    <table className="w-full text-right border-collapse">
                      <thead>
                        <tr className="bg-nv-surface-2/60 text-nv-ink-muted border-b border-nv-border">
                          <th className="text-left px-1.5 py-0.5 font-semibold">Metric</th>
                          <th className="px-1.5 py-0.5 text-emerald-500 font-semibold">Long</th>
                          <th className="px-1.5 py-0.5 text-rose-500 font-semibold">Short</th>
                          <th className="px-1.5 py-0.5 text-nv-ink font-semibold">All</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-nv-border/60 num">
                        {rows.map((r) => (
                          <tr key={r.label}>
                            <td className="text-left px-1.5 py-0.5 text-nv-ink-muted">{r.label}</td>
                            <td className="px-1.5 py-0.5 text-nv-ink">{r.l}</td>
                            <td className="px-1.5 py-0.5 text-nv-ink">{r.s}</td>
                            <td className={`px-1.5 py-0.5 font-semibold ${r.accent ? (stats.all.totalR >= 0 ? 'text-emerald-500' : 'text-rose-500') : 'text-nv-ink'}`}>
                              {r.a}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  );
                })()}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
