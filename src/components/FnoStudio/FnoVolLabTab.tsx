import React, { useMemo, useState } from 'react';
import {
  Area,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  Legend,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Loader2, RefreshCw } from 'lucide-react';
import {
  computePutCallParityArbitrage,
  computeVolLabMetrics,
  type AnalyticOptionChain,
} from '../../utils/quantsappAnalyticsEngine';
import type { CalendarEvent } from '../../types/market';

export interface TermStructureNode {
  expiry: string;
  dteDays: number;
  atmIvPct: number;
  pcrOi: number;
  maxPainStrike: number;
  atmStraddleLtp: number;
  expectedMovePct: number;
  totalCeOi: number;
  totalPeOi: number;
}

export interface TermStructurePayload {
  symbol: string;
  canonicalSymbol: string;
  spotPrice: number;
  indiaVix: number;
  hv20Pct: number;
  regime: 'CONTANGO' | 'BACKWARDATION' | 'FLAT';
  calendarSpreadIvDiff: number;
  expiries: TermStructureNode[];
  updatedAtIso: string;
}

interface FnoVolLabTabProps {
  chain: AnalyticOptionChain | null;
  termStructure: TermStructurePayload | null;
  isLoadingTermStructure: boolean;
  onRefreshTermStructure: () => void;
  priceHistoryCloses?: number[];
  calendars?: CalendarEvent[];
}

export const FnoVolLabTab: React.FC<FnoVolLabTabProps> = ({
  chain,
  termStructure,
  isLoadingTermStructure,
  onRefreshTermStructure,
  priceHistoryCloses,
  calendars = [],
}) => {
  const [dealerExposureMode, setDealerExposureMode] = useState<'GEX' | 'VANNA' | 'CHARM'>('GEX');
  const [showParityAll, setShowParityAll] = useState<boolean>(false);

  const volLab = useMemo(() => {
    if (!chain) return null;
    return computeVolLabMetrics(chain, priceHistoryCloses);
  }, [chain, priceHistoryCloses]);

  const parityRows = useMemo(() => {
    if (!chain) return [];
    const all = computePutCallParityArbitrage(chain);
    if (showParityAll) return all;
    return all.filter((r) => Math.abs(r.strike - chain.atmStrike) <= chain.strikeStep * 5);
  }, [chain, showParityAll]);

  const relevantEvents = useMemo(() => {
    if (!chain) return [];
    const sym = (chain.canonicalSymbol || chain.symbol).toUpperCase();
    return calendars
      .filter((ev) => {
        const tickerMatch = ev.ticker?.toUpperCase() === sym;
        const macroHigh = ev.category === 'MACRO' && ev.impact === 'HIGH' && ev.region === 'INDIA';
        return tickerMatch || macroHigh;
      })
      .slice(0, 4);
  }, [calendars, chain]);

  if (!chain || !volLab) {
    return (
      <div className="bg-nv-surface border border-nv-border rounded-lg p-8 text-center text-xs text-nv-ink-muted">
        Load an Option Chain first to inspect IV Skew, Multi-Expiry Term Structure, Realized Volatility Cone, and Dealer GEX.
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Top Volatility & Dealer GEX KPIs */}
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3 num">
        <div className="bg-nv-surface border border-nv-border rounded-lg p-3">
          <div className="text-[11px] text-nv-ink-muted">25Δ Risk Reversal (Skew)</div>
          <div
            className={`text-base font-bold mt-1 ${
              volLab.riskReversal25d >= 1.5 ? 'text-nv-negative' : 'text-nv-ink'
            }`}
          >
            {volLab.riskReversal25d >= 0 ? '+' : ''}
            {volLab.riskReversal25d.toFixed(2)}%
          </div>
          <div className="text-[11px] text-nv-ink-subtle mt-0.5 truncate">
            25Δ Put {volLab.put25DeltaIv.toFixed(1)}% · Call {volLab.call25DeltaIv.toFixed(1)}%
          </div>
        </div>

        <div className="bg-nv-surface border border-nv-border rounded-lg p-3">
          <div className="text-[11px] text-nv-ink-muted">Vol Risk Premium (IV − HV20)</div>
          <div
            className={`text-base font-bold mt-1 ${
              volLab.vrpSpreadPct >= 0 ? 'text-nv-positive' : 'text-nv-info'
            }`}
          >
            {volLab.vrpSpreadPct >= 0 ? '+' : ''}
            {volLab.vrpSpreadPct.toFixed(2)}%
          </div>
          <div className="text-[11px] text-nv-ink-subtle mt-0.5 truncate">
            ATM IV {volLab.atmIvPct.toFixed(1)}% vs HV20 {volLab.hv20Pct.toFixed(1)}%
          </div>
        </div>

        <div className="bg-nv-surface border border-nv-border rounded-lg p-3">
          <div className="text-[11px] text-nv-ink-muted">Term Structure</div>
          <div
            className={`text-base font-bold mt-1 ${
              termStructure?.regime === 'BACKWARDATION'
                ? 'text-nv-accent'
                : termStructure?.regime === 'CONTANGO'
                ? 'text-nv-positive'
                : 'text-nv-ink'
            }`}
          >
            {termStructure ? termStructure.regime : 'Loading...'}
          </div>
          <div className="text-[11px] text-nv-ink-subtle mt-0.5">
            Back − Front IV: {termStructure ? `${termStructure.calendarSpreadIvDiff >= 0 ? '+' : ''}${termStructure.calendarSpreadIvDiff.toFixed(2)}%` : '-'}
          </div>
        </div>

        <div className="bg-nv-surface border border-nv-border rounded-lg p-3">
          <div className="text-[11px] text-nv-ink-muted">Net Dealer GEX</div>
          <div
            className={`text-base font-bold mt-1 ${
              volLab.netTotalGexCr >= 0 ? 'text-nv-positive' : 'text-nv-negative'
            }`}
          >
            {volLab.netTotalGexCr >= 0 ? '+' : ''}₹{volLab.netTotalGexCr.toFixed(1)} Cr
          </div>
          <div className="text-[11px] text-nv-ink-subtle mt-0.5 truncate">
            {volLab.dealerRegime === 'POSITIVE_GAMMA' ? 'Positive Gamma (Pinned)' : 'Negative Gamma (Trend)'}
          </div>
        </div>

        <div className="bg-nv-surface border border-nv-border rounded-lg p-3">
          <div className="text-[11px] text-nv-ink-muted">Zero-Gamma Flip Level</div>
          <div className="text-base font-bold text-nv-accent mt-1">
            {volLab.zeroGammaFlip !== null
              ? `₹${volLab.zeroGammaFlip.toLocaleString('en-IN')}`
              : 'Unbounded'}
          </div>
          <div className="text-[11px] text-nv-ink-subtle mt-0.5">
            Spot ₹{chain.spotPrice.toLocaleString('en-IN')}
          </div>
        </div>

        <div className="bg-nv-surface border border-nv-border rounded-lg p-3">
          <div className="text-[11px] text-nv-ink-muted">Gamma Magnet Walls</div>
          <div className="text-sm font-bold text-nv-ink mt-1 truncate">
            {volLab.maxPutGammaStrike.toLocaleString('en-IN')} / {volLab.maxCallGammaStrike.toLocaleString('en-IN')}
          </div>
          <div className="text-[11px] text-nv-ink-subtle mt-0.5">Put Floor / Call Pin</div>
        </div>
      </div>

      {/* Row 1 Charts: IV Skew Curve + Multi-Expiry Term Structure */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        <div className="xl:col-span-7 bg-nv-surface border border-nv-border rounded-lg p-3.5 space-y-2">
          <div className="flex items-center justify-between border-b border-nv-border pb-2">
            <div>
              <h3 className="text-xs font-semibold text-nv-ink">
                Strike IV Skew &amp; Volatility Smile ({chain.selectedExpiry})
              </h3>
              <p className="text-[11px] text-nv-ink-subtle">{volLab.skewVerdict}</p>
            </div>
            <span className="text-[11px] num text-nv-ink-muted">
              25Δ Butterfly +{volLab.butterfly25d.toFixed(2)}%
            </span>
          </div>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={volLab.skewPoints} margin={{ top: 10, right: 16, left: 0, bottom: 4 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.16)" />
                <XAxis
                  dataKey="strike"
                  tick={{ fontSize: 11, fill: '#94a3b8' }}
                  tickFormatter={(v) => Number(v).toLocaleString('en-IN')}
                />
                <YAxis
                  domain={['auto', 'auto']}
                  tick={{ fontSize: 11, fill: '#94a3b8' }}
                  tickFormatter={(v) => `${v}%`}
                />
                <ReferenceLine
                  x={chain.atmStrike}
                  stroke="#f59e0b"
                  strokeDasharray="4 4"
                  label={{ value: 'ATM', position: 'top', fill: '#f59e0b', fontSize: 10 }}
                />
                <Tooltip
                  formatter={(v, name) => [`${Number(v ?? 0).toFixed(2)}%`, String(name)]}
                  labelFormatter={(l) => `Strike ₹${Number(l).toLocaleString('en-IN')}`}
                  contentStyle={{
                    backgroundColor: '#0f172a',
                    borderColor: '#334155',
                    borderRadius: 8,
                    fontSize: 12,
                  }}
                />
                <Legend wrapperStyle={{ fontSize: 11 }} />
                <Line type="monotone" dataKey="peIv" name="Put IV %" stroke="#10b981" strokeWidth={2} dot={{ r: 2 }} />
                <Line type="monotone" dataKey="ceIv" name="Call IV %" stroke="#f43f5e" strokeWidth={2} dot={{ r: 2 }} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="xl:col-span-5 bg-nv-surface border border-nv-border rounded-lg p-3.5 space-y-2">
          <div className="flex items-center justify-between border-b border-nv-border pb-2">
            <div>
              <h3 className="text-xs font-semibold text-nv-ink">
                Multi-Expiry IV Term Structure
              </h3>
              <p className="text-[11px] text-nv-ink-subtle">
                ATM IV across upcoming Weekly &amp; Monthly expiries
              </p>
            </div>
            <button
              type="button"
              onClick={onRefreshTermStructure}
              disabled={isLoadingTermStructure}
              className="inline-flex items-center gap-1 h-7 px-2.5 text-[11px] font-medium rounded border border-nv-border bg-nv-canvas hover:bg-nv-surface-hover text-nv-ink cursor-pointer disabled:opacity-50"
            >
              {isLoadingTermStructure ? (
                <Loader2 className="w-3 h-3 animate-spin" />
              ) : (
                <RefreshCw className="w-3 h-3" />
              )}
              <span>Refresh</span>
            </button>
          </div>

          <div className="h-64">
            {termStructure && termStructure.expiries.length > 0 ? (
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart
                  data={termStructure.expiries}
                  margin={{ top: 10, right: 14, left: 0, bottom: 4 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.16)" />
                  <XAxis dataKey="expiry" tick={{ fontSize: 10, fill: '#94a3b8' }} />
                  <YAxis
                    yAxisId="iv"
                    domain={['auto', 'auto']}
                    tick={{ fontSize: 11, fill: '#94a3b8' }}
                    tickFormatter={(v) => `${v}%`}
                  />
                  <YAxis
                    yAxisId="pcr"
                    orientation="right"
                    domain={[0.3, 2.0]}
                    tick={{ fontSize: 10, fill: '#64748b' }}
                  />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#0f172a',
                      borderColor: '#334155',
                      borderRadius: 8,
                      fontSize: 12,
                    }}
                  />
                  <Legend wrapperStyle={{ fontSize: 11 }} />
                  <Area
                    yAxisId="iv"
                    type="monotone"
                    dataKey="atmIvPct"
                    name="ATM IV %"
                    stroke="#38bdf8"
                    fill="#38bdf8"
                    fillOpacity={0.18}
                    strokeWidth={2}
                  />
                  <Line
                    yAxisId="pcr"
                    type="monotone"
                    dataKey="pcrOi"
                    name="Expiry PCR"
                    stroke="#f59e0b"
                    strokeWidth={1.8}
                    dot={{ r: 3 }}
                  />
                </ComposedChart>
              </ResponsiveContainer>
            ) : (
              <div className="h-full flex items-center justify-center text-xs text-nv-ink-muted">
                {isLoadingTermStructure
                  ? 'Fetching multi-expiry term structure...'
                  : 'Click Refresh to fetch multi-expiry ATM IV curve.'}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Row 2: Dealer Gamma / Vanna / Charm Exposure + Volatility Cone / Multi-Expiry Table */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        <div className="xl:col-span-7 bg-nv-surface border border-nv-border rounded-lg p-3.5 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-nv-border pb-2">
            <div>
              <h3 className="text-xs font-semibold text-nv-ink">
                {dealerExposureMode === 'GEX'
                  ? 'Dealer Gamma Exposure (GEX) by Strike (₹ Cr / 1% Move)'
                  : dealerExposureMode === 'VANNA'
                  ? 'Dealer Vanna Exposure by Strike (₹ Cr Δ / +1% IV)'
                  : 'Dealer Charm Flow by Strike (₹ Cr Daily Δ Decay)'}
              </h3>
              <p className="text-[11px] text-nv-ink-subtle">
                {dealerExposureMode === 'GEX'
                  ? `Net GEX ₹${volLab.netTotalGexCr.toFixed(1)}Cr · Regime: ${volLab.dealerRegime === 'POSITIVE_GAMMA' ? 'Mean-Reverting' : 'Expansion'}`
                  : dealerExposureMode === 'VANNA'
                  ? `Net Vanna ${volLab.netTotalVannaCr >= 0 ? '+' : ''}₹${volLab.netTotalVannaCr.toFixed(2)}Cr per +1% IV shift`
                  : `Net Charm ${volLab.netTotalCharmCr >= 0 ? '+' : ''}₹${volLab.netTotalCharmCr.toFixed(2)}Cr daily un-hedging delta flow`}
              </p>
            </div>
            <div className="flex items-center gap-1 p-0.5 bg-nv-chrome border border-nv-border rounded-md">
              {(
                [
                  { id: 'GEX', label: 'Gamma (GEX)' },
                  { id: 'VANNA', label: 'Vanna (IV)' },
                  { id: 'CHARM', label: 'Charm (Time)' },
                ] as const
              ).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setDealerExposureMode(m.id)}
                  className={`px-2 py-0.5 text-[11px] font-medium rounded cursor-pointer ${
                    dealerExposureMode === m.id
                      ? 'bg-nv-primary text-nv-on-primary'
                      : 'text-nv-ink-muted hover:text-nv-ink'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>
          </div>

          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={volLab.skewPoints} margin={{ top: 10, right: 12, left: 0, bottom: 4 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.16)" />
                <XAxis
                  dataKey="strike"
                  tick={{ fontSize: 10, fill: '#94a3b8' }}
                  tickFormatter={(v) => Number(v).toLocaleString('en-IN')}
                />
                <YAxis
                  tick={{ fontSize: 11, fill: '#94a3b8' }}
                  tickFormatter={(v) => `₹${v}Cr`}
                />
                <ReferenceLine y={0} stroke="#64748b" />
                <ReferenceLine
                  x={chain.atmStrike}
                  stroke="#f59e0b"
                  strokeDasharray="4 4"
                />
                <Tooltip
                  formatter={(v) => [
                    `₹${Number(v ?? 0).toFixed(2)} Cr`,
                    dealerExposureMode === 'GEX'
                      ? 'Net GEX'
                      : dealerExposureMode === 'VANNA'
                      ? 'Net Vanna'
                      : 'Net Charm',
                  ]}
                  labelFormatter={(l) => `Strike ₹${Number(l).toLocaleString('en-IN')}`}
                  contentStyle={{
                    backgroundColor: '#0f172a',
                    borderColor: '#334155',
                    borderRadius: 8,
                    fontSize: 12,
                  }}
                />
                <Bar
                  dataKey={
                    dealerExposureMode === 'GEX'
                      ? 'netGexCr'
                      : dealerExposureMode === 'VANNA'
                      ? 'netVannaCr'
                      : 'netCharmCr'
                  }
                  radius={[3, 3, 0, 0]}
                >
                  {volLab.skewPoints.map((pt) => {
                    const val =
                      dealerExposureMode === 'GEX'
                        ? pt.netGexCr
                        : dealerExposureMode === 'VANNA'
                        ? pt.netVannaCr
                        : pt.netCharmCr;
                    return (
                      <Cell
                        key={pt.strike}
                        fill={
                          val >= 0
                            ? dealerExposureMode === 'GEX'
                              ? '#10b981'
                              : '#38bdf8'
                            : '#f43f5e'
                        }
                      />
                    );
                  })}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="xl:col-span-5 bg-nv-surface border border-nv-border rounded-lg p-3.5 space-y-3">
          <div className="border-b border-nv-border pb-2">
            <h3 className="text-xs font-semibold text-nv-ink">
              Volatility Cone (Implied vs Realized HV10–HV60)
            </h3>
            <p className="text-[11px] text-nv-ink-subtle">{volLab.ivVerdict}</p>
          </div>

          <div className="h-36">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={volLab.volCone} margin={{ top: 6, right: 8, left: 0, bottom: 2 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.16)" />
                <XAxis dataKey="horizonLabel" tick={{ fontSize: 11, fill: '#94a3b8' }} />
                <YAxis tick={{ fontSize: 10, fill: '#94a3b8' }} tickFormatter={(v) => `${v}%`} />
                <Tooltip
                  formatter={(v, name) => [`${Number(v ?? 0).toFixed(2)}%`, String(name)]}
                  contentStyle={{
                    backgroundColor: '#0f172a',
                    borderColor: '#334155',
                    borderRadius: 8,
                    fontSize: 12,
                  }}
                />
                <Legend wrapperStyle={{ fontSize: 11 }} />
                <Bar dataKey="realizedVolPct" name="Realized HV %" fill="#64748b" radius={[3, 3, 0, 0]} />
                <Bar dataKey="impliedVolPct" name="ATM IV %" fill="#38bdf8" radius={[3, 3, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>

          {termStructure && termStructure.expiries.length > 0 && (
            <div className="border-t border-nv-border pt-2">
              <table className="w-full text-left border-collapse text-[11px] num">
                <thead className="text-nv-ink-muted uppercase border-b border-nv-border/70">
                  <tr>
                    <th className="py-1">Expiry</th>
                    <th className="py-1 text-right">DTE</th>
                    <th className="py-1 text-right">ATM IV</th>
                    <th className="py-1 text-right">Straddle ₹</th>
                    <th className="py-1 text-right">1σ Move</th>
                    <th className="py-1 text-right">PCR</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-nv-border/40">
                  {termStructure.expiries.map((ex) => (
                    <tr key={ex.expiry}>
                      <td className="py-1 font-semibold text-nv-ink">{ex.expiry}</td>
                      <td className="py-1 text-right">{ex.dteDays}d</td>
                      <td className="py-1 text-right text-nv-info">{ex.atmIvPct.toFixed(1)}%</td>
                      <td className="py-1 text-right">₹{ex.atmStraddleLtp.toFixed(1)}</td>
                      <td className="py-1 text-right">±{ex.expectedMovePct.toFixed(1)}%</td>
                      <td className="py-1 text-right">{ex.pcrOi.toFixed(2)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {/* Upcoming Catalyst Event Volatility Context */}
      {relevantEvents.length > 0 && (
        <div className="bg-nv-surface border border-nv-border rounded-lg px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs">
          <span className="font-semibold text-nv-ink">Event Volatility Catalysts</span>
          <div className="flex flex-wrap items-center gap-4 text-[11px] text-nv-ink-muted">
            {relevantEvents.map((ev) => (
              <span key={ev.id}>
                <strong className="text-nv-ink">{ev.date}</strong> · {ev.title} ({ev.impact})
              </span>
            ))}
          </div>
        </div>
      )}

      {/* Put-Call Parity Arbitrage & Intrinsic / Extrinsic Decomposition */}
      <div className="bg-nv-surface border border-nv-border rounded-lg overflow-hidden">
        <div className="px-3.5 py-2.5 bg-nv-chrome border-b border-nv-border flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-xs font-semibold text-nv-ink">
              Put-Call Parity Arbitrage &amp; Time Value (Extrinsic) Scanner
            </h3>
            <p className="text-[11px] text-nv-ink-subtle">
              Synthetic Spot = K·e^(-rT) + CE − PE · Flags Conversion / Reversal mispricings ≥18 bps vs Spot
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowParityAll((v) => !v)}
            className="h-7 px-2.5 rounded border border-nv-border bg-nv-canvas hover:bg-nv-surface-hover text-[11px] font-medium text-nv-ink cursor-pointer"
          >
            {showParityAll ? 'Show Near ±5 Strikes' : 'Show All Strikes'}
          </button>
        </div>

        <div className="overflow-x-auto max-h-72">
          <table className="w-full text-right border-collapse text-xs num">
            <thead className="bg-nv-canvas border-b border-nv-border text-[11px] uppercase text-nv-ink-muted sticky top-0">
              <tr>
                <th className="px-3 py-2 text-left">Strike</th>
                <th className="px-2 py-2">CE LTP</th>
                <th className="px-2 py-2">CE Intrinsic</th>
                <th className="px-2 py-2">CE Time Val</th>
                <th className="px-2 py-2">PE LTP</th>
                <th className="px-2 py-2">PE Intrinsic</th>
                <th className="px-2 py-2">PE Time Val</th>
                <th className="px-2 py-2">Syn Spot</th>
                <th className="px-2 py-2">Basis Spread</th>
                <th className="px-3 py-2">Parity Signal</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-nv-border/50">
              {parityRows.map((p) => (
                <tr
                  key={p.strike}
                  className={p.strike === chain.atmStrike ? 'bg-nv-accent/10' : 'hover:bg-nv-surface-hover/40'}
                >
                  <td className="px-3 py-1.5 text-left font-bold text-nv-ink">
                    ₹{p.strike.toLocaleString('en-IN')}
                  </td>
                  <td className="px-2 py-1.5">{p.ceLtp.toFixed(1)}</td>
                  <td className="px-2 py-1.5 text-nv-ink-muted">{p.ceIntrinsic.toFixed(1)}</td>
                  <td className="px-2 py-1.5 text-nv-info">{p.ceExtrinsic.toFixed(1)}</td>
                  <td className="px-2 py-1.5">{p.peLtp.toFixed(1)}</td>
                  <td className="px-2 py-1.5 text-nv-ink-muted">{p.peIntrinsic.toFixed(1)}</td>
                  <td className="px-2 py-1.5 text-nv-info">{p.peExtrinsic.toFixed(1)}</td>
                  <td className="px-2 py-1.5 font-semibold text-nv-ink">
                    ₹{p.syntheticSpot.toLocaleString('en-IN')}
                  </td>
                  <td
                    className={`px-2 py-1.5 ${
                      p.paritySpreadBps >= 0 ? 'text-nv-positive' : 'text-nv-negative'
                    }`}
                  >
                    {p.paritySpreadPts >= 0 ? '+' : ''}
                    {p.paritySpreadPts.toFixed(1)} ({p.paritySpreadBps >= 0 ? '+' : ''}
                    {p.paritySpreadBps.toFixed(1)} bps)
                  </td>
                  <td
                    className={`px-3 py-1.5 font-semibold ${
                      p.arbitrageTag === 'CONVERSION'
                        ? 'text-nv-accent'
                        : p.arbitrageTag === 'REVERSAL'
                        ? 'text-nv-info'
                        : 'text-nv-ink-subtle'
                    }`}
                  >
                    {p.arbitrageTag === 'CONVERSION'
                      ? 'Conversion Arb'
                      : p.arbitrageTag === 'REVERSAL'
                      ? 'Reversal Arb'
                      : 'In Parity'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
