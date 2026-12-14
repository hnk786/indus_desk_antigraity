import React, { useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { CandlestickChart, Layers, ShieldAlert } from 'lucide-react';
import {
  computeIndexOiBreadthAndMwpl,
  computeOptionFlowAndTriggers,
  computeSessionStrikeMigration,
  type AnalyticOptionChain,
  type DetailedChainSnapshot,
  type FlowTimeWindow,
  type StrikeBuildupType,
} from '../../utils/quantsappAnalyticsEngine';
import type { FiiDiiSession } from '../../types/market';
import type { FnoScannerRow } from '../../utils/fnoScannerEngine';
import { formatSignedPct } from '../../utils/analytics';

export interface FuturesBasisData {
  nearSymbol: string;
  nextSymbol: string;
  spotPrice: number;
  nearFutPrice: number;
  nextFutPrice: number;
  nearFutOi: number;
  nextFutOi: number;
  basisPoints: number;
  basisPct: number;
  annualizedCarryPct: number;
  rolloverPct: number;
  rollCostPct: number;
  isEstimatedBasis: boolean;
}

interface FnoFlowAndTriggersTabProps {
  chain: AnalyticOptionChain | null;
  snapshots: DetailedChainSnapshot[];
  futuresBasis: FuturesBasisData | null;
  fiiDiiFlows?: FiiDiiSession[];
  scannerRows: FnoScannerRow[];
  selectedSymbol: string;
  onSelectSymbol: (ticker: string) => void;
  onOpenChart: (ticker: string) => void;
  onAddLegFromTrigger: (strike: number, side: 'CE' | 'PE', action: 'BUY' | 'SELL', ltp: number, iv: number) => void;
}

const BUILDUP_LABELS: Record<StrikeBuildupType, { label: string; textClass: string }> = {
  LONG_BUILDUP: { label: 'Long Build', textClass: 'text-nv-positive font-semibold' },
  SHORT_BUILDUP: { label: 'Short Write', textClass: 'text-nv-negative font-semibold' },
  SHORT_COVERING: { label: 'Short Cover', textClass: 'text-nv-info font-semibold' },
  LONG_UNWINDING: { label: 'Long Unwind', textClass: 'text-nv-accent font-semibold' },
  NEUTRAL: { label: 'Flat', textClass: 'text-nv-ink-subtle' },
};

function formatCompact(val: number): string {
  const abs = Math.abs(val);
  const sign = val < 0 ? '-' : '';
  if (abs >= 1e7) return `${sign}${(abs / 1e7).toFixed(2)}Cr`;
  if (abs >= 1e5) return `${sign}${(abs / 1e5).toFixed(1)}L`;
  if (abs >= 1e3) return `${sign}${(abs / 1e3).toFixed(1)}k`;
  return `${sign}${Math.round(abs)}`;
}

export const FnoFlowAndTriggersTab: React.FC<FnoFlowAndTriggersTabProps> = ({
  chain,
  snapshots,
  futuresBasis,
  fiiDiiFlows = [],
  scannerRows,
  selectedSymbol,
  onSelectSymbol,
  onOpenChart,
  onAddLegFromTrigger,
}) => {
  const [flowWindow, setFlowWindow] = useState<FlowTimeWindow>('SESSION');
  const [strikesBandFilter, setStrikesBandFilter] = useState<'NEAR' | 'ALL'>('NEAR');
  const [matrixMode, setMatrixMode] = useState<'INTENT' | 'MIGRATION'>('INTENT');

  const sessionMigrationRows = useMemo(() => {
    if (!chain) return [];
    return computeSessionStrikeMigration(chain, snapshots);
  }, [chain, snapshots]);

  const latestFii = useMemo(
    () => (fiiDiiFlows.length > 0 ? fiiDiiFlows[fiiDiiFlows.length - 1] : null),
    [fiiDiiFlows]
  );

  const flowData = useMemo(() => {
    if (!chain) return null;
    return computeOptionFlowAndTriggers(chain, flowWindow, snapshots);
  }, [chain, flowWindow, snapshots]);

  const breadthData = useMemo(
    () => computeIndexOiBreadthAndMwpl(scannerRows, selectedSymbol),
    [scannerRows, selectedSymbol]
  );

  const [officialBanList, setOfficialBanList] = useState<{
    inBan: Array<{ symbol: string; mwplPct: number | null }>;
    possibleEntrants: Array<{ symbol: string; mwplPct: number | null }>;
    note?: string;
  } | null>(null);

  React.useEffect(() => {
    let cancelled = false;
    fetch('/api/fno/ban-list')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!cancelled && d?.ok) {
          setOfficialBanList({
            inBan: Array.isArray(d.inBan) ? d.inBan : [],
            possibleEntrants: Array.isArray(d.possibleEntrants) ? d.possibleEntrants : [],
            note: d.note,
          });
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const displayRows = useMemo(() => {
    if (!flowData || !chain) return [];
    if (strikesBandFilter === 'ALL') return flowData.rows;
    const step = Math.max(1, chain.strikeStep);
    return flowData.rows.filter((r) => Math.abs(r.strike - chain.atmStrike) <= step * 7);
  }, [flowData, chain, strikesBandFilter]);

  const flowChartBars = useMemo(() => {
    if (!flowData) return [];
    return [
      { bucket: 'Put Write', valueCr: flowData.putWriteFlowCr, color: '#10b981' },
      { bucket: 'Call Buy', valueCr: flowData.callBuyFlowCr, color: '#38bdf8' },
      { bucket: 'Call Write', valueCr: flowData.callWriteFlowCr, color: '#f43f5e' },
      { bucket: 'Put Buy', valueCr: flowData.putBuyFlowCr, color: '#f59e0b' },
      { bucket: 'Short Cover', valueCr: flowData.shortCoverFlowCr, color: '#818cf8' },
    ];
  }, [flowData]);

  return (
    <div className="space-y-4">
      {/* Top 5 KPIs: Net Buyer vs Seller Flow, Flow Verdict & Futures Basis / Rollover */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3 num">
        <div className="bg-nv-surface border border-nv-border rounded-lg p-3">
          <div className="text-[11px] text-nv-ink-muted">Seller Notional Flow</div>
          <div className="text-base font-bold text-nv-ink mt-1">
            ₹{flowData ? flowData.netSellerCr.toFixed(1) : '0.0'} Cr
          </div>
          <div className="text-[11px] text-nv-ink-subtle mt-0.5 truncate">
            Put Write ₹{flowData?.putWriteFlowCr.toFixed(1) ?? '0'} · Call Write ₹{flowData?.callWriteFlowCr.toFixed(1) ?? '0'}
          </div>
        </div>

        <div className="bg-nv-surface border border-nv-border rounded-lg p-3">
          <div className="text-[11px] text-nv-ink-muted">Buyer Notional Flow</div>
          <div className="text-base font-bold text-nv-info mt-1">
            ₹{flowData ? flowData.netBuyerCr.toFixed(1) : '0.0'} Cr
          </div>
          <div className="text-[11px] text-nv-ink-subtle mt-0.5 truncate">
            Call Buy ₹{flowData?.callBuyFlowCr.toFixed(1) ?? '0'} · Put Buy ₹{flowData?.putBuyFlowCr.toFixed(1) ?? '0'}
          </div>
        </div>

        <div className="bg-nv-surface border border-nv-border rounded-lg p-3">
          <div className="text-[11px] text-nv-ink-muted">Futures Basis (Near)</div>
          <div
            className={`text-base font-bold mt-1 ${
              (futuresBasis?.basisPoints ?? 0) >= 0 ? 'text-nv-positive' : 'text-nv-negative'
            }`}
          >
            {futuresBasis
              ? `${futuresBasis.basisPoints >= 0 ? '+' : ''}${futuresBasis.basisPoints.toFixed(1)} (${futuresBasis.basisPct >= 0 ? '+' : ''}${futuresBasis.basisPct.toFixed(2)}%)`
              : '-'}
          </div>
          <div className="text-[11px] text-nv-ink-subtle mt-0.5">
            CoC {futuresBasis ? `${futuresBasis.annualizedCarryPct.toFixed(1)}% p.a.` : '-'}
            {futuresBasis?.isEstimatedBasis ? ' · Fair Basis' : ' · Live Fut'}
          </div>
        </div>

        <div className="bg-nv-surface border border-nv-border rounded-lg p-3">
          <div className="text-[11px] text-nv-ink-muted">Expiry Rollover &amp; Spread</div>
          <div className="text-base font-bold text-nv-ink mt-1">
            {futuresBasis && futuresBasis.rolloverPct > 0 ? `${futuresBasis.rolloverPct.toFixed(1)}%` : 'Spot/Near'}
          </div>
          <div className="text-[11px] text-nv-ink-subtle mt-0.5">
            Next-Near Roll Cost {futuresBasis ? `${futuresBasis.rollCostPct >= 0 ? '+' : ''}${futuresBasis.rollCostPct.toFixed(2)}%` : '-'}
          </div>
        </div>

        <div className="bg-nv-surface border border-nv-border rounded-lg p-3 col-span-2 lg:col-span-1">
          <div className="text-[11px] text-nv-ink-muted">Dominant Orderflow Regime</div>
          <div className="text-xs font-bold text-nv-ink mt-1 leading-snug">
            {flowData?.flowVerdict ?? 'Awaiting Option Chain'}
          </div>
          <div className="text-[11px] text-nv-ink-subtle mt-0.5">
            Snapshots captured: {flowData?.snapshotsCount ?? 0}
          </div>
        </div>
      </div>

      {/* Institutional FII/DII Derivatives & Cash Positioning Bar */}
      {latestFii && (
        <div className="bg-nv-surface border border-nv-border rounded-lg px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs num">
          <div className="font-sans">
            <span className="font-semibold text-nv-ink">Institutional F&amp;O &amp; Cash Activity</span>
            <span className="text-[11px] text-nv-ink-subtle ml-2">Session {latestFii.label || latestFii.date}</span>
          </div>
          <div className="flex flex-wrap items-center gap-4 text-[11px]">
            <span>
              FII Index Fut:{' '}
              <strong className={(latestFii.fiiIndexFutCr ?? 0) >= 0 ? 'text-nv-positive' : 'text-nv-negative'}>
                {latestFii.fiiIndexFutCr !== undefined
                  ? `${latestFii.fiiIndexFutCr >= 0 ? '+' : ''}₹${Math.round(latestFii.fiiIndexFutCr).toLocaleString('en-IN')} Cr`
                  : '—'}
              </strong>
            </span>
            <span>
              FII Index Opt:{' '}
              <strong className={(latestFii.fiiIndexOptCr ?? 0) >= 0 ? 'text-nv-positive' : 'text-nv-negative'}>
                {latestFii.fiiIndexOptCr !== undefined
                  ? `${latestFii.fiiIndexOptCr >= 0 ? '+' : ''}₹${Math.round(latestFii.fiiIndexOptCr).toLocaleString('en-IN')} Cr`
                  : '—'}
              </strong>
            </span>
            <span>
              FII Stock Fut:{' '}
              <strong className={(latestFii.fiiStockFutCr ?? 0) >= 0 ? 'text-nv-positive' : 'text-nv-negative'}>
                {latestFii.fiiStockFutCr !== undefined
                  ? `${latestFii.fiiStockFutCr >= 0 ? '+' : ''}₹${Math.round(latestFii.fiiStockFutCr).toLocaleString('en-IN')} Cr`
                  : '—'}
              </strong>
            </span>
            <span>
              FII/DII Cash Net:{' '}
              <strong className={latestFii.fiiNetCr >= 0 ? 'text-nv-positive' : 'text-nv-negative'}>
                {latestFii.fiiNetCr >= 0 ? '+' : ''}₹{Math.round(latestFii.fiiNetCr).toLocaleString('en-IN')}
              </strong>
              {' / '}
              <strong className={latestFii.diiNetCr >= 0 ? 'text-nv-positive' : 'text-nv-negative'}>
                {latestFii.diiNetCr >= 0 ? '+' : ''}₹{Math.round(latestFii.diiNetCr).toLocaleString('en-IN')} Cr
              </strong>
            </span>
          </div>
        </div>
      )}

      {/* Buyer vs Seller Breakdown + Trapped Writer Triggers */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        <div className="xl:col-span-5 bg-nv-surface border border-nv-border rounded-lg p-3.5 space-y-2">
          <div className="flex items-center justify-between border-b border-nv-border pb-2">
            <div>
              <h3 className="text-xs font-semibold text-nv-ink">
                Option Buyer vs. Writer Flow (₹ Cr)
              </h3>
              <p className="text-[11px] text-nv-ink-subtle">
                {flowData?.hasLiveTickComparison
                  ? `Comparing against live ${flowWindow} snapshot delta`
                  : 'Using intraday exchange ΔOI breakdown across strikes'}
              </p>
            </div>
            <div className="flex items-center gap-1 p-0.5 bg-nv-chrome border border-nv-border rounded-md">
              {(['SESSION', 'LAST_TICK', '5M', '15M', '1H'] as FlowTimeWindow[]).map((w) => (
                <button
                  key={w}
                  type="button"
                  onClick={() => setFlowWindow(w)}
                  className={`px-2 py-0.5 text-[11px] font-medium rounded cursor-pointer ${
                    flowWindow === w
                      ? 'bg-nv-primary text-nv-on-primary'
                      : 'text-nv-ink-muted hover:text-nv-ink'
                  }`}
                >
                  {w === 'SESSION' ? 'Day' : w === 'LAST_TICK' ? 'Tick' : w}
                </button>
              ))}
            </div>
          </div>

          <div className="h-52">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={flowChartBars} margin={{ top: 10, right: 12, left: 0, bottom: 4 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.16)" />
                <XAxis dataKey="bucket" tick={{ fontSize: 11, fill: '#94a3b8' }} />
                <YAxis tick={{ fontSize: 11, fill: '#94a3b8' }} tickFormatter={(v) => `₹${v}`} />
                <Tooltip
                  formatter={(value) => [`₹${Number(value ?? 0).toFixed(2)} Cr`, 'Flow']}
                  contentStyle={{
                    backgroundColor: '#0f172a',
                    borderColor: '#334155',
                    borderRadius: 8,
                    fontSize: 12,
                  }}
                />
                <Bar dataKey="valueCr" radius={[4, 4, 0, 0]}>
                  {flowChartBars.map((entry) => (
                    <Cell key={entry.bucket} fill={entry.color} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Option Trigger / Trapped Writer Radar */}
        <div className="xl:col-span-7 bg-nv-surface border border-nv-border rounded-lg overflow-hidden">
          <div className="px-3.5 py-2.5 bg-nv-chrome border-b border-nv-border flex items-center justify-between">
            <div>
              <h3 className="text-xs font-semibold text-nv-ink inline-flex items-center gap-1.5">
                <ShieldAlert className="w-3.5 h-3.5 text-nv-accent" />
                <span>Option Triggers · Trapped Writer Squeeze Radar</span>
              </h3>
              <p className="text-[11px] text-nv-ink-subtle">
                Strikes with heavy OI where Spot is threatening or breaching Writer Breakeven (`K ± Premium`)
              </p>
            </div>
            <span className="text-[11px] num text-nv-ink-muted">
              Spot ₹{chain?.spotPrice.toLocaleString('en-IN') ?? '-'}
            </span>
          </div>

          {!flowData || flowData.trappedWriters.length === 0 ? (
            <div className="p-6 text-center text-xs text-nv-ink-subtle">
              No major OI walls are currently within 1.25% of writer breakeven — writers remain comfortably hedged.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs num">
                <thead className="bg-nv-canvas border-b border-nv-border text-[11px] uppercase text-nv-ink-muted">
                  <tr>
                    <th className="px-3 py-2">Strike</th>
                    <th className="px-2 py-2">Status</th>
                    <th className="px-2 py-2 text-right">Writer OI</th>
                    <th className="px-2 py-2 text-right">ΔOI</th>
                    <th className="px-2 py-2 text-right">Writer BE</th>
                    <th className="px-2 py-2 text-right">Dist %</th>
                    <th className="px-2 py-2 text-right">Squeeze Score</th>
                    <th className="px-3 py-2 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-nv-border/60">
                  {flowData.trappedWriters.map((t) => {
                    const matchedRow = chain?.rows.find((r) => r.strike === t.strike);
                    const legQuote = t.side === 'CE' ? matchedRow?.ce : matchedRow?.pe;
                    return (
                      <tr key={`${t.strike}_${t.side}`} className="hover:bg-nv-surface-hover/50">
                        <td className="px-3 py-2 font-semibold text-nv-ink">
                          {t.strike.toLocaleString('en-IN')} {t.side}
                        </td>
                        <td
                          className={`px-2 py-2 font-semibold ${
                            t.status === 'BREACHED'
                              ? 'text-nv-negative'
                              : t.status === 'DANGER'
                              ? 'text-nv-accent'
                              : 'text-nv-info'
                          }`}
                        >
                          {t.status}
                        </td>
                        <td className="px-2 py-2 text-right">{formatCompact(t.writerOi)}</td>
                        <td
                          className={`px-2 py-2 text-right ${
                            t.writerDeltaOi < 0 ? 'text-nv-info font-semibold' : 'text-nv-ink-muted'
                          }`}
                        >
                          {t.writerDeltaOi >= 0 ? '+' : ''}
                          {formatCompact(t.writerDeltaOi)}
                        </td>
                        <td className="px-2 py-2 text-right text-nv-ink">
                          ₹{t.breakeven.toLocaleString('en-IN')}
                        </td>
                        <td className="px-2 py-2 text-right">{t.distancePct.toFixed(2)}%</td>
                        <td className="px-2 py-2 text-right font-bold text-nv-ink">
                          {t.squeezeFuelScore}/100
                        </td>
                        <td className="px-3 py-2 text-right">
                          <button
                            type="button"
                            onClick={() =>
                              onAddLegFromTrigger(
                                t.strike,
                                t.side,
                                'BUY',
                                legQuote?.ltp ?? t.ltp,
                                legQuote?.iv ?? chain?.atmIvPct ?? 14
                              )
                            }
                            className="px-2 py-1 text-[11px] font-medium rounded border border-nv-border bg-nv-canvas hover:bg-nv-surface-hover text-nv-ink cursor-pointer"
                            title="Add long gamma squeeze leg to Basket"
                          >
                            + Buy Hedge
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {/* Strike-by-Strike Buildup Matrix & Session OI Migration */}
      <div className="bg-nv-surface border border-nv-border rounded-lg overflow-hidden">
        <div className="px-3.5 py-2.5 bg-nv-chrome border-b border-nv-border flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-xs font-semibold text-nv-ink inline-flex items-center gap-1.5">
              <Layers className="w-3.5 h-3.5 text-nv-accent" />
              <span>
                {matrixMode === 'INTENT'
                  ? 'Strike-by-Strike Buildup Matrix (Call & Put Intent)'
                  : 'Session Strike OI Migration (Start vs Live)'}
              </span>
            </h3>
            <p className="text-[11px] text-nv-ink-subtle">
              {matrixMode === 'INTENT'
                ? `Price Δ × OI Δ classification across strikes · Period: ${flowWindow}`
                : 'Net Call & Put contracts added or shed between earliest session snapshot and current live chain'}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1 p-0.5 bg-nv-canvas border border-nv-border rounded-md">
              <button
                type="button"
                onClick={() => setMatrixMode('INTENT')}
                className={`px-2.5 py-1 text-[11px] font-medium rounded cursor-pointer ${
                  matrixMode === 'INTENT'
                    ? 'bg-nv-primary text-nv-on-primary'
                    : 'text-nv-ink-muted hover:text-nv-ink'
                }`}
              >
                Buildup Intent
              </button>
              <button
                type="button"
                onClick={() => setMatrixMode('MIGRATION')}
                className={`px-2.5 py-1 text-[11px] font-medium rounded cursor-pointer ${
                  matrixMode === 'MIGRATION'
                    ? 'bg-nv-primary text-nv-on-primary'
                    : 'text-nv-ink-muted hover:text-nv-ink'
                }`}
              >
                Session OI Shift
              </button>
            </div>
            {matrixMode === 'INTENT' && (
              <div className="flex items-center gap-1 p-0.5 bg-nv-canvas border border-nv-border rounded-md">
                <button
                  type="button"
                  onClick={() => setStrikesBandFilter('NEAR')}
                  className={`px-2.5 py-1 text-[11px] font-medium rounded cursor-pointer ${
                    strikesBandFilter === 'NEAR'
                      ? 'bg-nv-primary text-nv-on-primary'
                      : 'text-nv-ink-muted hover:text-nv-ink'
                  }`}
                >
                  ±7 Strikes
                </button>
                <button
                  type="button"
                  onClick={() => setStrikesBandFilter('ALL')}
                  className={`px-2.5 py-1 text-[11px] font-medium rounded cursor-pointer ${
                    strikesBandFilter === 'ALL'
                      ? 'bg-nv-primary text-nv-on-primary'
                      : 'text-nv-ink-muted hover:text-nv-ink'
                  }`}
                >
                  Full Chain
                </button>
              </div>
            )}
          </div>
        </div>

        <div className="overflow-x-auto max-h-[420px]">
          {matrixMode === 'INTENT' ? (
            <table className="w-full text-center border-collapse text-xs num">
              <thead className="bg-nv-canvas sticky top-0 z-10 border-b border-nv-border text-[11px] uppercase text-nv-ink-muted">
                <tr>
                  <th className="px-2 py-2 text-right">CE Intent</th>
                  <th className="px-2 py-2 text-right">CE ΔOI</th>
                  <th className="px-2 py-2 text-right">CE OI</th>
                  <th className="px-2 py-2 text-right">CE LTP</th>
                  <th className="px-3 py-2 bg-nv-chrome border-x border-nv-border font-bold text-nv-ink">
                    Strike
                  </th>
                  <th className="px-2 py-2 text-left">PE LTP</th>
                  <th className="px-2 py-2 text-left">PE OI</th>
                  <th className="px-2 py-2 text-left">PE ΔOI</th>
                  <th className="px-2 py-2 text-left">PE Intent</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-nv-border/50">
                {displayRows.map((r) => {
                  const ceMeta = BUILDUP_LABELS[r.ceBuildup];
                  const peMeta = BUILDUP_LABELS[r.peBuildup];
                  return (
                    <tr
                      key={r.strike}
                      className={r.isAtm ? 'bg-nv-accent/10' : 'hover:bg-nv-surface-hover/40'}
                    >
                      <td className={`px-2 py-1.5 text-right ${ceMeta.textClass}`}>{ceMeta.label}</td>
                      <td
                        className={`px-2 py-1.5 text-right ${
                          r.ceDeltaOi >= 0 ? 'text-nv-positive' : 'text-nv-negative'
                        }`}
                      >
                        {r.ceDeltaOi >= 0 ? '+' : ''}
                        {formatCompact(r.ceDeltaOi)}
                      </td>
                      <td className="px-2 py-1.5 text-right text-nv-ink-2">
                        {formatCompact(r.ceOi)}
                      </td>
                      <td className="px-2 py-1.5 text-right text-nv-ink">{r.ceLtp.toFixed(1)}</td>
                      <td className="px-3 py-1.5 bg-nv-chrome border-x border-nv-border font-bold text-nv-ink">
                        {r.strike.toLocaleString('en-IN')}
                        {r.isAtm ? ' · ATM' : ''}
                      </td>
                      <td className="px-2 py-1.5 text-left text-nv-ink">{r.peLtp.toFixed(1)}</td>
                      <td className="px-2 py-1.5 text-left text-nv-ink-2">
                        {formatCompact(r.peOi)}
                      </td>
                      <td
                        className={`px-2 py-1.5 text-left ${
                          r.peDeltaOi >= 0 ? 'text-nv-positive' : 'text-nv-negative'
                        }`}
                      >
                        {r.peDeltaOi >= 0 ? '+' : ''}
                        {formatCompact(r.peDeltaOi)}
                      </td>
                      <td className={`px-2 py-1.5 text-left ${peMeta.textClass}`}>{peMeta.label}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          ) : (
            <table className="w-full text-center border-collapse text-xs num">
              <thead className="bg-nv-canvas sticky top-0 z-10 border-b border-nv-border text-[11px] uppercase text-nv-ink-muted">
                <tr>
                  <th className="px-2 py-2 text-right">CE Start OI</th>
                  <th className="px-2 py-2 text-right">CE Now OI</th>
                  <th className="px-2 py-2 text-right">CE Shift</th>
                  <th className="px-3 py-2 bg-nv-chrome border-x border-nv-border font-bold text-nv-ink">
                    Strike
                  </th>
                  <th className="px-2 py-2 text-left">PE Shift</th>
                  <th className="px-2 py-2 text-left">PE Now OI</th>
                  <th className="px-2 py-2 text-left">PE Start OI</th>
                  <th className="px-3 py-2 text-right">Net Support Shift</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-nv-border/50">
                {sessionMigrationRows.map((m) => (
                  <tr
                    key={m.strike}
                    className={chain?.atmStrike === m.strike ? 'bg-nv-accent/10' : 'hover:bg-nv-surface-hover/40'}
                  >
                    <td className="px-2 py-1.5 text-right text-nv-ink-muted">{formatCompact(m.ceStartOi)}</td>
                    <td className="px-2 py-1.5 text-right text-nv-ink">{formatCompact(m.ceNowOi)}</td>
                    <td className={`px-2 py-1.5 text-right font-semibold ${m.ceSessionShift >= 0 ? 'text-nv-negative' : 'text-nv-info'}`}>
                      {m.ceSessionShift >= 0 ? '+' : ''}
                      {formatCompact(m.ceSessionShift)}
                    </td>
                    <td className="px-3 py-1.5 bg-nv-chrome border-x border-nv-border font-bold text-nv-ink">
                      {m.strike.toLocaleString('en-IN')}
                    </td>
                    <td className={`px-2 py-1.5 text-left font-semibold ${m.peSessionShift >= 0 ? 'text-nv-positive' : 'text-nv-accent'}`}>
                      {m.peSessionShift >= 0 ? '+' : ''}
                      {formatCompact(m.peSessionShift)}
                    </td>
                    <td className="px-2 py-1.5 text-left text-nv-ink">{formatCompact(m.peNowOi)}</td>
                    <td className="px-2 py-1.5 text-left text-nv-ink-muted">{formatCompact(m.peStartOi)}</td>
                    <td className={`px-3 py-1.5 text-right font-semibold ${m.netShiftBias >= 0 ? 'text-nv-positive' : 'text-nv-negative'}`}>
                      {m.netShiftBias >= 0 ? 'Bullish ' : 'Bearish '}
                      {m.netShiftBias >= 0 ? '+' : ''}
                      {formatCompact(m.netShiftBias)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {/* Market-Wide OI Breadth Contributors + OI Spurts & MWPL Ban Radar */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        <div className="xl:col-span-5 bg-nv-surface border border-nv-border rounded-lg p-3.5 space-y-3">
          <div className="flex items-center justify-between border-b border-nv-border pb-2">
            <div>
              <h3 className="text-xs font-semibold text-nv-ink">
                Index OI Breadth · Heavyweight Contributors
              </h3>
              <p className="text-[11px] text-nv-ink-subtle">
                Top bullish vs bearish F&amp;O stock OI drivers ({selectedSymbol})
              </p>
            </div>
            <span
              className={`text-xs font-bold num ${
                breadthData.netBreadthScore >= 0 ? 'text-nv-positive' : 'text-nv-negative'
              }`}
            >
              Net {breadthData.netBreadthScore >= 0 ? '+' : ''}
              {breadthData.netBreadthScore}
            </span>
          </div>

          <div className="h-52">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={[
                  ...breadthData.bullishContributors,
                  ...breadthData.bearishContributors,
                ]}
                layout="vertical"
                margin={{ top: 4, right: 16, left: 10, bottom: 4 }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.16)" />
                <XAxis type="number" tick={{ fontSize: 10, fill: '#94a3b8' }} />
                <YAxis
                  type="category"
                  dataKey="ticker"
                  width={76}
                  tick={{ fontSize: 11, fill: '#cbd5e1' }}
                />
                <ReferenceLine x={0} stroke="#64748b" />
                <Tooltip
                  formatter={(v) => [`${Number(v ?? 0).toFixed(1)} pts`, 'OI Push']}
                  contentStyle={{
                    backgroundColor: '#0f172a',
                    borderColor: '#334155',
                    borderRadius: 8,
                    fontSize: 12,
                  }}
                />
                <Bar dataKey="contributionScore" radius={[3, 3, 3, 3]}>
                  {[
                    ...breadthData.bullishContributors,
                    ...breadthData.bearishContributors,
                  ].map((item) => (
                    <Cell
                      key={item.ticker}
                      fill={item.contributionScore >= 0 ? '#10b981' : '#f43f5e'}
                    />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="xl:col-span-7 bg-nv-surface border border-nv-border rounded-lg overflow-hidden">
          <div className="px-3.5 py-2.5 bg-nv-chrome border-b border-nv-border flex items-center justify-between">
            <div>
              <h3 className="text-xs font-semibold text-nv-ink">
                OI Spurts &amp; MWPL Ban-Proximity Radar
              </h3>
              <p className="text-[11px] text-nv-ink-subtle">
                F&amp;O stocks showing sudden OI surges or approaching crowded F&amp;O position limits
              </p>
            </div>
            <span className="text-[11px] num text-nv-ink-muted">
              {breadthData.oiSpurtsAndMwpl.length} flagged
            </span>
          </div>

          {officialBanList && (
            <div className="px-3.5 py-2 bg-nv-canvas/80 border-b border-nv-border flex flex-wrap items-center gap-1.5 text-[11px]">
              <span className="font-semibold text-nv-ink-muted uppercase tracking-wider text-[10px] mr-1">
                Official NSE F&amp;O Ban:
              </span>
              {officialBanList.inBan.length === 0 ? (
                <span className="text-nv-positive font-mono text-[10.5px]">
                  {officialBanList.note || '0 stocks in Ban'}
                </span>
              ) : (
                officialBanList.inBan.map((b) => (
                  <button
                    key={b.symbol}
                    type="button"
                    onClick={() => onSelectSymbol(b.symbol)}
                    className="px-1.5 py-0.5 rounded bg-nv-negative/15 border border-nv-negative/40 text-nv-negative font-mono font-semibold text-[10.5px] cursor-pointer hover:bg-nv-negative/25"
                  >
                    {b.symbol}
                    {b.mwplPct !== null ? ` (${b.mwplPct.toFixed(0)}%)` : ' BAN'}
                  </button>
                ))
              )}
              {officialBanList.possibleEntrants.slice(0, 6).map((b) => (
                <button
                  key={b.symbol}
                  type="button"
                  onClick={() => onSelectSymbol(b.symbol)}
                  className="px-1.5 py-0.5 rounded bg-nv-warn/15 border border-nv-warn/40 text-nv-warn font-mono text-[10.5px] cursor-pointer hover:bg-nv-warn/25"
                >
                  {b.symbol}
                  {b.mwplPct !== null ? ` ${b.mwplPct.toFixed(0)}%` : ' 80%+'}
                </button>
              ))}
            </div>
          )}

          <div className="overflow-x-auto max-h-64">
            <table className="w-full text-left border-collapse text-xs num">
              <thead className="bg-nv-canvas border-b border-nv-border text-[11px] uppercase text-nv-ink-muted sticky top-0">
                <tr>
                  <th className="px-3 py-2">Ticker</th>
                  <th className="px-2 py-2">Zone</th>
                  <th className="px-2 py-2 text-right">Est. MWPL</th>
                  <th className="px-2 py-2 text-right">OI Δ %</th>
                  <th className="px-2 py-2 text-right">Price 1D %</th>
                  <th className="px-2 py-2 text-right">PCR</th>
                  <th className="px-3 py-2 text-right">Inspect</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-nv-border/50">
                {breadthData.oiSpurtsAndMwpl.map((row) => (
                  <tr key={row.ticker} className="hover:bg-nv-surface-hover/50">
                    <td className="px-3 py-1.5 font-semibold text-nv-ink">
                      <button
                        type="button"
                        onClick={() => onSelectSymbol(row.ticker)}
                        className="hover:underline cursor-pointer"
                      >
                        {row.ticker}
                      </button>
                    </td>
                    <td
                      className={`px-2 py-1.5 font-semibold ${
                        row.banStatus === 'BAN_ZONE'
                          ? 'text-nv-negative'
                          : row.banStatus === 'WATCH_80'
                          ? 'text-nv-accent'
                          : 'text-nv-info'
                      }`}
                    >
                      {row.banStatus === 'BAN_ZONE'
                        ? 'Ban Risk'
                        : row.banStatus === 'WATCH_80'
                        ? '80%+ MWPL'
                        : 'OI Spurt'}
                    </td>
                    <td className="px-2 py-1.5 text-right font-semibold text-nv-ink">
                      {row.estimatedMwplPct.toFixed(1)}%
                    </td>
                    <td
                      className={`px-2 py-1.5 text-right ${
                        row.oiChangePct >= 0 ? 'text-nv-positive' : 'text-nv-negative'
                      }`}
                    >
                      {formatSignedPct(row.oiChangePct)}
                    </td>
                    <td
                      className={`px-2 py-1.5 text-right ${
                        row.change1dPct >= 0 ? 'text-nv-positive' : 'text-nv-negative'
                      }`}
                    >
                      {formatSignedPct(row.change1dPct)}
                    </td>
                    <td className="px-2 py-1.5 text-right text-nv-ink-muted">
                      {row.pcrOi.toFixed(2)}
                    </td>
                    <td className="px-3 py-1.5 text-right">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => onSelectSymbol(row.ticker)}
                          className="px-2 py-0.5 text-[11px] rounded border border-nv-border bg-nv-canvas hover:bg-nv-surface-hover text-nv-ink cursor-pointer"
                        >
                          Chain
                        </button>
                        <button
                          type="button"
                          onClick={() => onOpenChart(row.ticker)}
                          className="p-1 rounded border border-nv-border bg-nv-canvas hover:bg-nv-surface-hover text-sky-400 cursor-pointer"
                          title={`Open ${row.ticker} Chart`}
                        >
                          <CandlestickChart className="w-3 h-3" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
};
