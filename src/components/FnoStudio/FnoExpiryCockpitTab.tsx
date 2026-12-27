import React, { useMemo, useState } from 'react';
import {
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { CandlestickChart, ChevronDown, ChevronUp, Plus } from 'lucide-react';
import {
  computeExpiryCockpit,
  type AnalyticOptionChain,
  type DetailedChainSnapshot,
} from '../../utils/quantsappAnalyticsEngine';
import { makeStraddleSymbol } from '../../utils/liveTickBarUpdater';
import type {
  CalendarEvent,
  ChartInterval,
  InstitutionalDeal,
  Reg30Disclosure,
  StockRecord,
} from '../../types/market';
import { BrokerChartPane } from '../Charts/BrokerChartPane';
import { createIndicatorInstance } from '../Charts/indicatorRegistry';
import { computeOptionGainAnalysis } from '../../../shared/optionGainAndLiquidity';

interface FnoExpiryCockpitTabProps {
  chain: AnalyticOptionChain | null;
  snapshots: DetailedChainSnapshot[];
  onOpenStraddleChart: (straddleSymbol: string) => void;
  onLoadStraddleOrStrangle: (kind: 'SHORT_STRADDLE' | 'SHORT_STRANGLE' | 'LONG_STRADDLE') => void;
  stocks?: StockRecord[];
  deals?: InstitutionalDeal[];
  disclosures?: Reg30Disclosure[];
  calendars?: CalendarEvent[];
  isDark?: boolean;
  onInspectStock?: (ticker: string) => void;
}

function formatOiCompact(val: number): string {
  const abs = Math.abs(val);
  const sign = val < 0 ? '-' : '';
  if (abs >= 1e7) return `${sign}${(abs / 1e7).toFixed(2)}Cr`;
  if (abs >= 1e5) return `${sign}${(abs / 1e5).toFixed(1)}L`;
  if (abs >= 1e3) return `${sign}${(abs / 1e3).toFixed(1)}k`;
  return `${sign}${Math.round(abs)}`;
}

const SESSION_CHECKPOINTS = [
  { label: '09:15 Open', elapsedHrs: 0 },
  { label: '10:30 AM', elapsedHrs: 1.25 },
  { label: '12:00 PM', elapsedHrs: 2.75 },
  { label: '13:30 PM', elapsedHrs: 4.25 },
  { label: '14:30 PM', elapsedHrs: 5.25 },
  { label: '15:30 Close', elapsedHrs: 6.25 },
];

export const FnoExpiryCockpitTab: React.FC<FnoExpiryCockpitTabProps> = ({
  chain,
  snapshots,
  onOpenStraddleChart,
  onLoadStraddleOrStrangle,
  stocks = [],
  deals = [],
  disclosures = [],
  calendars = [],
  isDark = true,
  onInspectStock,
}) => {
  const [selectedMetricView, setSelectedMetricView] = useState<'LEVELS' | 'STRADDLE_PCR'>('LEVELS');
  const [showInlineStraddleChart, setShowInlineStraddleChart] = useState<boolean>(true);
  const [inlineInterval, setInlineInterval] = useState<ChartInterval>('5m');

  const inlineMainConfigs = useMemo(() => [createIndicatorInstance('VWAP')], []);
  const inlineSubConfigs = useMemo(
    () => [createIndicatorInstance('VOL'), createIndicatorInstance('OI')],
    []
  );

  const cockpit = useMemo(() => {
    if (!chain) return null;
    return computeExpiryCockpit(chain, snapshots);
  }, [chain, snapshots]);

  const optionGain = useMemo(() => {
    if (!chain || chain.rows.length === 0) return null;
    return computeOptionGainAnalysis({
      rows: chain.rows.map((r) => ({
        strike: r.strike,
        callOi: r.ce.oi,
        callLtp: r.ce.ltp,
        putOi: r.pe.oi,
        putLtp: r.pe.ltp,
      })),
      spotPrice: chain.spotPrice,
      lotSize: chain.lotSize,
    });
  }, [chain]);

  const hourlyDecaySchedule = useMemo(() => {
    if (!chain || !cockpit) return [];
    const lot = Math.max(1, chain.lotSize);
    const totalDayThetaPts = cockpit.dailyThetaDecayInr / lot;
    // Expiry afternoon decay accelerates non-linearly after 12:30 PM
    const weightCurve = [0, 0.14, 0.34, 0.58, 0.78, 1.0];
    return SESSION_CHECKPOINTS.map((cp, idx) => {
      const cumFrac = weightCurve[idx] ?? cp.elapsedHrs / 6.25;
      const cumDecayPts = Number((totalDayThetaPts * cumFrac).toFixed(2));
      const estStraddle = Math.max(0.5, Number((cockpit.straddleLtp - cumDecayPts).toFixed(2)));
      const cumGainInr = Math.round(cumDecayPts * lot);
      return {
        label: cp.label,
        elapsedHrs: cp.elapsedHrs,
        cumFracPct: Math.round(cumFrac * 100),
        estStraddle,
        cumDecayPts,
        cumGainInr,
      };
    });
  }, [chain, cockpit]);

  const { liveCallWallStrike, livePutWallStrike } = useMemo(() => {
    if (!chain) return { liveCallWallStrike: 0, livePutWallStrike: 0 };
    let cStrike = chain.atmStrike;
    let cOi = -1;
    let pStrike = chain.atmStrike;
    let pOi = -1;
    for (const r of chain.rows) {
      if (r.ce.oi > cOi) {
        cOi = r.ce.oi;
        cStrike = r.strike;
      }
      if (r.pe.oi > pOi) {
        pOi = r.pe.oi;
        pStrike = r.strike;
      }
    }
    return { liveCallWallStrike: cStrike, livePutWallStrike: pStrike };
  }, [chain]);

  if (!chain || !cockpit) {
    return (
      <div className="bg-nv-surface border border-nv-border rounded-lg p-8 text-center text-xs text-nv-ink-muted">
        Load an Option Chain to inspect live ATM Straddle decay, Pin-Risk magnet, and Max Pain migration.
      </div>
    );
  }

  const straddleSym = makeStraddleSymbol(
    chain.canonicalSymbol || chain.symbol,
    chain.selectedExpiry,
    cockpit.atmStrike
  );

  // Compute expected move bar positions
  const loMove = chain.expectedMove1Sigma.lower;
  const hiMove = chain.expectedMove1Sigma.upper;
  const span = Math.max(1, hiMove - loMove);
  const spotPinPct = Math.max(4, Math.min(96, ((chain.spotPrice - loMove) / span) * 100));
  const maxPainPinPct = Math.max(4, Math.min(96, ((chain.maxPainStrike - loMove) / span) * 100));
  const gammaPinPct = Math.max(4, Math.min(96, ((cockpit.pinMagnetStrike - loMove) / span) * 100));

  const openSnap = snapshots[0] ?? null;
  const straddleDiff = openSnap ? cockpit.straddleLtp - openSnap.straddleLtp : 0;
  const straddleDiffPct =
    openSnap && openSnap.straddleLtp > 0 ? (straddleDiff / openSnap.straddleLtp) * 100 : 0;
  const maxPainDiff = openSnap ? chain.maxPainStrike - openSnap.maxPainStrike : 0;
  const callWallDiff = openSnap ? liveCallWallStrike - openSnap.callWallStrike : 0;
  const putWallDiff = openSnap ? livePutWallStrike - openSnap.putWallStrike : 0;
  const pcrDiff = openSnap ? chain.pcrOi - openSnap.pcrOi : 0;

  const activeStock =
    stocks.find(
      (s) => s.ticker.toUpperCase() === (chain.canonicalSymbol || chain.symbol).toUpperCase()
    ) ?? null;

  return (
    <div className="space-y-4">
      {/* Action Header Bar */}
      <div className="bg-nv-surface border border-nv-border rounded-lg px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-xs font-semibold text-nv-ink">
            Expiry &amp; Straddle Cockpit · {chain.canonicalSymbol} ({chain.selectedExpiry} · {chain.dteDays}d DTE)
          </h3>
          <p className="text-[11px] text-nv-ink-subtle">
            Live combined ATM Straddle chart, Strangle breakevens, Gamma Pin magnet, and intraday Max Pain drift
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowInlineStraddleChart((v) => !v)}
            className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-md border border-nv-border bg-nv-canvas hover:bg-nv-surface-hover text-xs font-medium text-nv-ink cursor-pointer"
          >
            {showInlineStraddleChart ? (
              <ChevronUp className="w-3.5 h-3.5 text-nv-ink-muted" />
            ) : (
              <ChevronDown className="w-3.5 h-3.5 text-nv-ink-muted" />
            )}
            <span>{showInlineStraddleChart ? 'Hide Inline Straddle Chart' : 'Show Inline Straddle Chart'}</span>
          </button>
          <button
            type="button"
            onClick={() => onOpenStraddleChart(straddleSym)}
            className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md border border-nv-accent/50 bg-nv-accent/15 hover:bg-nv-accent/25 text-xs font-semibold text-nv-accent cursor-pointer"
          >
            <CandlestickChart className="w-3.5 h-3.5" />
            <span>Pop-Out {cockpit.atmStrike} Straddle Drawer</span>
          </button>
          <button
            type="button"
            onClick={() => onLoadStraddleOrStrangle('SHORT_STRADDLE')}
            className="inline-flex items-center gap-1 h-8 px-2.5 rounded-md border border-nv-border bg-nv-canvas hover:bg-nv-surface-hover text-xs font-medium text-nv-ink cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Short Straddle</span>
          </button>
          <button
            type="button"
            onClick={() => onLoadStraddleOrStrangle('SHORT_STRANGLE')}
            className="inline-flex items-center gap-1 h-8 px-2.5 rounded-md border border-nv-border bg-nv-canvas hover:bg-nv-surface-hover text-xs font-medium text-nv-ink cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Short Strangle</span>
          </button>
        </div>
      </div>

      {/* Quantsapp-Style Option Gain (₹ Cr Kept by Writers) */}
      {optionGain && optionGain.points.length > 0 && (
        <div
          data-testid="fno-option-gain-card"
          className="bg-nv-surface border border-nv-border rounded-lg p-3.5 space-y-2.5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-xs font-bold text-nv-ink">
                Option Gain (₹ Cr Net Kept by Writers)
              </div>
              <div className="text-[11px] text-nv-ink-muted">{optionGain.narrative}</div>
            </div>
            <span
              className={`px-2 py-0.5 rounded border text-[10px] font-mono font-bold ${
                optionGain.bias === 'PUTS_UNDER_PRESSURE'
                  ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                  : optionGain.bias === 'CALLS_UNDER_PRESSURE'
                  ? 'border-rose-500/40 bg-rose-500/15 text-rose-700 dark:text-rose-300'
                  : 'border-slate-500/40 bg-slate-500/10 text-nv-ink-2'
              }`}
            >
              {optionGain.bias.replace(/_/g, ' ')}
            </span>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-6 gap-2 text-[11px] num">
            <div className="rounded border border-nv-border bg-nv-canvas p-2">
              <div className="text-[10px] text-nv-ink-muted">Gain Level</div>
              <div className="font-mono font-bold text-emerald-700 dark:text-emerald-300">
                {optionGain.gainLevelStrike ?? '—'} · ₹{optionGain.gainLevelCr.toFixed(1)}Cr
              </div>
            </div>
            <div className="rounded border border-nv-border bg-nv-canvas p-2">
              <div className="text-[10px] text-nv-ink-muted">EQ Level</div>
              <div className="font-mono font-bold text-sky-700 dark:text-sky-300">
                {optionGain.eqLevelStrike ?? '—'}
              </div>
            </div>
            <div className="rounded border border-nv-border bg-nv-canvas p-2">
              <div className="text-[10px] text-nv-ink-muted">Profit Zone</div>
              <div className="font-mono font-bold text-nv-ink">
                {optionGain.profitZoneLow != null && optionGain.profitZoneHigh != null
                  ? `${optionGain.profitZoneLow}–${optionGain.profitZoneHigh}`
                  : '—'}
              </div>
            </div>
            <div className="rounded border border-nv-border bg-nv-canvas p-2">
              <div className="text-[10px] text-nv-ink-muted">Max Pain Payout</div>
              <div className="font-mono font-bold text-amber-700 dark:text-amber-300">
                {optionGain.maxPainStrike ?? '—'} · ₹{optionGain.maxPainPayoutCr.toFixed(1)}Cr
              </div>
            </div>
            <div className="rounded border border-nv-border bg-nv-canvas p-2">
              <div className="text-[10px] text-nv-ink-muted">CE Wall</div>
              <div className="font-mono font-bold text-rose-700 dark:text-rose-300">
                {optionGain.ceWallStrike ?? '—'}
              </div>
            </div>
            <div className="rounded border border-nv-border bg-nv-canvas p-2">
              <div className="text-[10px] text-nv-ink-muted">PE Wall</div>
              <div className="font-mono font-bold text-emerald-700 dark:text-emerald-300">
                {optionGain.peWallStrike ?? '—'}
              </div>
            </div>
          </div>
          {(() => {
            const maxAbs = Math.max(1, ...optionGain.points.map((p) => Math.abs(p.totalGainCr)));
            return (
              <div className="flex items-end gap-1 h-20 pt-2 overflow-x-auto">
                {optionGain.points.map((p) => {
                  const pct = Math.max(4, Math.round((Math.abs(p.totalGainCr) / maxAbs) * 100));
                  const isGain = p.strike === optionGain.gainLevelStrike;
                  const isPos = p.totalGainCr >= 0;
                  return (
                    <div
                      key={p.strike}
                      className="flex flex-col items-center justify-end min-w-[28px] h-full flex-1"
                      title={`${p.strike}: Total ₹${p.totalGainCr.toFixed(1)}Cr (CE ₹${p.callGainCr.toFixed(1)}Cr | PE ₹${p.putGainCr.toFixed(1)}Cr | Payout ₹${p.writerPayoutCr.toFixed(1)}Cr)`}
                    >
                      <div
                        className={`w-full rounded-t ${
                          isGain
                            ? 'bg-amber-500'
                            : isPos
                            ? 'bg-emerald-500/70'
                            : 'bg-rose-500/65'
                        }`}
                        style={{ height: `${pct}%` }}
                      />
                      <span className="text-[8.5px] font-mono text-nv-ink-muted mt-0.5 leading-none">
                        {p.strike}
                      </span>
                    </div>
                  );
                })}
              </div>
            );
          })()}
        </div>
      )}

      {/* Top 6 KPI Cards */}
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3 num">
        <div className="bg-nv-surface border border-nv-border rounded-lg p-3">
          <div className="text-[11px] text-nv-ink-muted">ATM Straddle ({cockpit.atmStrike})</div>
          <div className="text-base font-bold text-nv-ink mt-1">
            ₹{cockpit.straddleLtp.toFixed(2)}
          </div>
          <div className="text-[11px] text-nv-ink-subtle mt-0.5">
            Width ±{cockpit.straddleWidthPct.toFixed(2)}%
          </div>
        </div>

        <div className="bg-nv-surface border border-nv-border rounded-lg p-3">
          <div className="text-[11px] text-nv-ink-muted">Straddle Combined OI</div>
          <div className="text-base font-bold text-nv-ink mt-1">
            {formatOiCompact(cockpit.straddleOi)}
          </div>
          <div
            className={`text-[11px] mt-0.5 ${
              cockpit.straddleChgOi >= 0 ? 'text-nv-positive' : 'text-nv-negative'
            }`}
          >
            ΔOI {cockpit.straddleChgOi >= 0 ? '+' : ''}
            {formatOiCompact(cockpit.straddleChgOi)}
          </div>
        </div>

        <div className="bg-nv-surface border border-nv-border rounded-lg p-3">
          <div className="text-[11px] text-nv-ink-muted">Seller Theta Velocity</div>
          <div className="text-base font-bold text-nv-positive mt-1">
            +₹{cockpit.hourlyThetaDecayInr.toLocaleString('en-IN')} / hr
          </div>
          <div className="text-[11px] text-nv-ink-subtle mt-0.5">
            Daily Θ +₹{cockpit.dailyThetaDecayInr.toLocaleString('en-IN')}/lot
          </div>
        </div>

        <div className="bg-nv-surface border border-nv-border rounded-lg p-3">
          <div className="text-[11px] text-nv-ink-muted">Straddle Breakevens</div>
          <div className="text-sm font-bold text-nv-ink mt-1 truncate">
            {Math.round(cockpit.straddleLowerBe).toLocaleString('en-IN')} –{' '}
            {Math.round(cockpit.straddleUpperBe).toLocaleString('en-IN')}
          </div>
          <div className="text-[11px] text-nv-ink-subtle mt-0.5">
            1σ: {Math.round(loMove).toLocaleString('en-IN')}–{Math.round(hiMove).toLocaleString('en-IN')}
          </div>
        </div>

        <div className="bg-nv-surface border border-nv-border rounded-lg p-3">
          <div className="text-[11px] text-nv-ink-muted">
            OTM Strangle ({cockpit.strangleStrikes.peStrike}/{cockpit.strangleStrikes.ceStrike})
          </div>
          <div className="text-base font-bold text-nv-info mt-1">
            ₹{cockpit.strangleLtp.toFixed(2)}
          </div>
          <div className="text-[11px] text-nv-ink-subtle mt-0.5 truncate">
            BE {Math.round(cockpit.strangleLowerBe)}–{Math.round(cockpit.strangleUpperBe)}
          </div>
        </div>

        <div className="bg-nv-surface border border-nv-border rounded-lg p-3">
          <div className="text-[11px] text-nv-ink-muted">Expiry Pin Magnet</div>
          <div className="text-base font-bold text-nv-accent mt-1">
            ₹{cockpit.pinMagnetStrike.toLocaleString('en-IN')}
          </div>
          <div className="text-[11px] text-nv-ink-subtle mt-0.5">
            Max Pain ₹{chain.maxPainStrike.toLocaleString('en-IN')}
          </div>
        </div>
      </div>

      {/* Session Open vs Live Diff Strip */}
      {openSnap && (
        <div className="bg-nv-surface border border-nv-border rounded-lg px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 text-[11px] num">
          <div className="text-nv-ink-muted">
            <strong className="text-nv-ink font-sans">Session Baseline ({openSnap.timeLabel}) → Live</strong>
          </div>
          <div className="flex flex-wrap items-center gap-4">
            <span>
              Straddle Δ:{' '}
              <strong className={straddleDiff <= 0 ? 'text-nv-positive' : 'text-nv-negative'}>
                {straddleDiff >= 0 ? '+' : ''}
                {straddleDiff.toFixed(2)} ({straddleDiffPct >= 0 ? '+' : ''}
                {straddleDiffPct.toFixed(1)}%)
              </strong>
            </span>
            <span>
              Max Pain Shift:{' '}
              <strong className="text-nv-info">
                ₹{openSnap.maxPainStrike} → ₹{chain.maxPainStrike} ({maxPainDiff >= 0 ? '+' : ''}
                {maxPainDiff})
              </strong>
            </span>
            <span>
              Call R1:{' '}
              <strong className="text-nv-negative">
                ₹{openSnap.callWallStrike} → ₹{liveCallWallStrike} ({callWallDiff >= 0 ? '+' : ''}
                {callWallDiff})
              </strong>
            </span>
            <span>
              Put S1:{' '}
              <strong className="text-nv-positive">
                ₹{openSnap.putWallStrike} → ₹{livePutWallStrike} ({putWallDiff >= 0 ? '+' : ''}
                {putWallDiff})
              </strong>
            </span>
            <span>
              PCR Δ:{' '}
              <strong className={pcrDiff >= 0 ? 'text-nv-positive' : 'text-nv-negative'}>
                {openSnap.pcrOi.toFixed(2)} → {chain.pcrOi.toFixed(2)} ({pcrDiff >= 0 ? '+' : ''}
                {pcrDiff.toFixed(2)})
              </strong>
            </span>
          </div>
        </div>
      )}

      {/* Embedded Live Combined ATM Straddle Vela Chart */}
      {showInlineStraddleChart && (
        <div className="bg-nv-surface border border-nv-border rounded-lg overflow-hidden">
          <div className="px-3.5 py-2 bg-nv-chrome border-b border-nv-border flex flex-wrap items-center justify-between gap-2">
            <div>
              <h4 className="text-xs font-semibold text-nv-ink">
                Live Combined ATM Straddle Chart · {chain.canonicalSymbol} {cockpit.atmStrike} CE+PE (VWAP + Vol + OI)
              </h4>
              <p className="text-[11px] text-nv-ink-subtle">
                Intraday synthetic sum of ATM Call + Put premium — monitor VWAP rejection for short-straddle timing
              </p>
            </div>
            <div className="flex items-center gap-1">
              {(['1m', '5m', '15m', '1h'] as ChartInterval[]).map((iv) => (
                <button
                  key={iv}
                  type="button"
                  onClick={() => setInlineInterval(iv)}
                  className={`px-2 py-1 text-[11px] font-medium rounded border cursor-pointer ${
                    inlineInterval === iv
                      ? 'bg-nv-primary text-nv-on-primary border-nv-primary font-semibold'
                      : 'bg-nv-canvas border-nv-border text-nv-ink-muted hover:text-nv-ink'
                  }`}
                >
                  {iv}
                </button>
              ))}
            </div>
          </div>
          <div className="h-[360px] w-full">
            <BrokerChartPane
              paneKey="fno_expiry_inline_straddle"
              symbol={straddleSym}
              interval={inlineInterval}
              range="1mo"
              chartStyle="candle_solid"
              scaleType="normal"
              isDark={isDark}
              isActivePane={true}
              mainIndicatorConfigs={inlineMainConfigs}
              subIndicatorConfigs={inlineSubConfigs}
              compareSymbol={null}
              activeDrawingTool={null}
              magnetMode="normal"
              drawingsLocked={false}
              drawingsVisible={true}
              stayInDrawingMode={false}
              replayEnabled={false}
              deskOverlays={{
                showDcfTargets: false,
                show52wAndDma: false,
                showEventMarkers: false,
                showAutoSR: true,
                showPatterns: false,
                showVolumeProfile: false,
                showSessionBreaks: true,
                showOiSrLevels: false,
                showOiProfile: false,
                showOiWriterRange: false,
              }}
              savedDrawings={[]}
              stock={activeStock}
              allStocks={stocks}
              deals={deals}
              disclosures={disclosures}
              calendars={calendars}
              onActivatePane={() => {}}
              onDrawingComplete={() => {}}
              onDrawingsChange={() => {}}
              onInspectStock={(t) => onInspectStock?.(t)}
              onPaneChangeInterval={(iv) => setInlineInterval(iv)}
            />
          </div>
        </div>
      )}

      {/* Expected Move & Pinning Gauge */}
      <div className="bg-nv-surface border border-nv-border rounded-lg p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h4 className="text-xs font-semibold text-nv-ink">
              1σ Implied Range vs. Spot, Max Pain &amp; Gamma Pin Magnet
            </h4>
            <p className="text-[11px] text-nv-ink-subtle">
              Visualizing Spot proximity to key expiry gravity centers inside the {chain.expectedMove1Sigma.movePct.toFixed(2)}% expected cone
            </p>
          </div>
          <div className="flex items-center gap-3 text-[11px] num text-nv-ink-muted">
            <span>Spot: <strong className="text-nv-ink">₹{chain.spotPrice.toLocaleString('en-IN')}</strong></span>
            <span>·</span>
            <span>Max Pain: <strong className="text-nv-info">₹{chain.maxPainStrike.toLocaleString('en-IN')}</strong></span>
            <span>·</span>
            <span>Gamma Pin: <strong className="text-nv-accent">₹{cockpit.pinMagnetStrike.toLocaleString('en-IN')}</strong></span>
          </div>
        </div>

        <div className="relative h-8 bg-nv-canvas border border-nv-border rounded-md px-3 flex items-center">
          <div className="w-full h-1.5 bg-nv-border rounded-full relative">
            <div
              className="absolute top-1/2 -translate-y-1/2 w-3 h-3 rounded-full bg-nv-info border border-white/80"
              style={{ left: `calc(${maxPainPinPct}% - 6px)` }}
              title={`Max Pain: ₹${chain.maxPainStrike}`}
            />
            <div
              className="absolute top-1/2 -translate-y-1/2 w-3 h-3 rounded-full bg-nv-accent border border-white/80"
              style={{ left: `calc(${gammaPinPct}% - 6px)` }}
              title={`Gamma Pin Magnet: ₹${cockpit.pinMagnetStrike}`}
            />
            <div
              className="absolute top-1/2 -translate-y-1/2 w-3.5 h-3.5 rounded-full bg-nv-positive border-2 border-white shadow"
              style={{ left: `calc(${spotPinPct}% - 7px)` }}
              title={`Spot: ₹${chain.spotPrice}`}
            />
          </div>
        </div>

        <div className="flex justify-between text-[11px] num text-nv-ink-muted">
          <span>-1σ Lower: ₹{Math.round(loMove).toLocaleString('en-IN')}</span>
          <span>Straddle Cone: ₹{Math.round(cockpit.straddleLowerBe).toLocaleString('en-IN')} – ₹{Math.round(cockpit.straddleUpperBe).toLocaleString('en-IN')}</span>
          <span>+1σ Upper: ₹{Math.round(hiMove).toLocaleString('en-IN')}</span>
        </div>
      </div>

      {/* Hourly Theta Decay Schedule (09:15 -> 15:30) */}
      <div className="bg-nv-surface border border-nv-border rounded-lg overflow-hidden">
        <div className="px-3.5 py-2.5 bg-nv-chrome border-b border-nv-border flex flex-wrap items-center justify-between gap-2">
          <div>
            <h4 className="text-xs font-semibold text-nv-ink">
              Session Hourly Theta Decay Schedule (1 Lot Short {cockpit.atmStrike} Straddle)
            </h4>
            <p className="text-[11px] text-nv-ink-subtle">
              Projected non-linear intraday premium erosion assuming static Spot &amp; IV across NSE session checkpoints
            </p>
          </div>
          <span className="text-[11px] num text-nv-positive font-semibold">
            Target Full-Day Decay: +₹{cockpit.dailyThetaDecayInr.toLocaleString('en-IN')} / lot
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs num">
            <thead className="bg-nv-canvas border-b border-nv-border text-[11px] uppercase text-nv-ink-muted">
              <tr>
                <th className="px-3 py-2">NSE Checkpoint</th>
                <th className="px-3 py-2 text-right">Session Bleed %</th>
                <th className="px-3 py-2 text-right">Projected Straddle</th>
                <th className="px-3 py-2 text-right">Cum. Decay (Pts)</th>
                <th className="px-3 py-2 text-right">Seller Gain / Lot</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-nv-border/60">
              {hourlyDecaySchedule.map((row) => (
                <tr key={row.label} className="hover:bg-nv-surface-hover/50">
                  <td className="px-3 py-1.5 font-medium text-nv-ink font-sans">{row.label}</td>
                  <td className="px-3 py-1.5 text-right text-nv-ink-muted">{row.cumFracPct}%</td>
                  <td className="px-3 py-1.5 text-right text-nv-ink">₹{row.estStraddle.toFixed(2)}</td>
                  <td className="px-3 py-1.5 text-right text-nv-info">-{row.cumDecayPts.toFixed(2)}</td>
                  <td className="px-3 py-1.5 text-right font-semibold text-nv-positive">
                    +₹{row.cumGainInr.toLocaleString('en-IN')}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Intraday Session Migration Chart */}
      <div className="bg-nv-surface border border-nv-border rounded-lg p-3.5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-nv-border pb-2">
          <div>
            <h3 className="text-xs font-semibold text-nv-ink">
              Intraday Max Pain, Writer Walls &amp; Straddle Migration Timeline
            </h3>
            <p className="text-[11px] text-nv-ink-subtle">
              Tracks every recorded live snapshot while the desk is active ({cockpit.migration.length} points captured)
            </p>
          </div>
          <div className="flex items-center gap-1 p-0.5 bg-nv-chrome border border-nv-border rounded-md">
            <button
              type="button"
              onClick={() => setSelectedMetricView('LEVELS')}
              className={`px-2.5 py-1 text-[11px] font-medium rounded cursor-pointer ${
                selectedMetricView === 'LEVELS'
                  ? 'bg-nv-primary text-nv-on-primary'
                  : 'text-nv-ink-muted hover:text-nv-ink'
              }`}
            >
              Spot vs Walls &amp; Max Pain
            </button>
            <button
              type="button"
              onClick={() => setSelectedMetricView('STRADDLE_PCR')}
              className={`px-2.5 py-1 text-[11px] font-medium rounded cursor-pointer ${
                selectedMetricView === 'STRADDLE_PCR'
                  ? 'bg-nv-primary text-nv-on-primary'
                  : 'text-nv-ink-muted hover:text-nv-ink'
              }`}
            >
              Straddle Price vs PCR
            </button>
          </div>
        </div>

        {cockpit.migration.length < 2 ? (
          <div className="py-8 text-center text-xs text-nv-ink-subtle space-y-1">
            <div>
              Initial session snapshot locked at {cockpit.migration[0]?.timeLabel ?? 'now'} (Spot ₹
              {chain.spotPrice.toLocaleString('en-IN')} · Straddle ₹{cockpit.straddleLtp.toFixed(2)}).
            </div>
            <div>
              Turn on Auto-Stream (15s/30s/60s) or refresh Option Chain to plot live Max Pain, Writer Wall rolls, and Straddle decay here.
            </div>
          </div>
        ) : selectedMetricView === 'LEVELS' ? (
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={cockpit.migration} margin={{ top: 10, right: 16, left: 0, bottom: 4 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.16)" />
                <XAxis dataKey="timeLabel" tick={{ fontSize: 11, fill: '#94a3b8' }} />
                <YAxis domain={['auto', 'auto']} tick={{ fontSize: 11, fill: '#94a3b8' }} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#0f172a',
                    borderColor: '#334155',
                    borderRadius: 8,
                    fontSize: 12,
                  }}
                />
                <Legend wrapperStyle={{ fontSize: 11 }} />
                <Line type="monotone" dataKey="callWallStrike" name="Call R1 Wall" stroke="#f43f5e" strokeWidth={1.8} dot={false} />
                <Line type="monotone" dataKey="spotPrice" name="Spot" stroke="#38bdf8" strokeWidth={2.2} dot={{ r: 2 }} />
                <Line type="stepAfter" dataKey="maxPainStrike" name="Max Pain" stroke="#f59e0b" strokeWidth={1.8} strokeDasharray="4 3" dot={false} />
                <Line type="monotone" dataKey="putWallStrike" name="Put S1 Wall" stroke="#10b981" strokeWidth={1.8} dot={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        ) : (
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={cockpit.migration} margin={{ top: 10, right: 16, left: 0, bottom: 4 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.16)" />
                <XAxis dataKey="timeLabel" tick={{ fontSize: 11, fill: '#94a3b8' }} />
                <YAxis yAxisId="prem" domain={['auto', 'auto']} tick={{ fontSize: 11, fill: '#94a3b8' }} tickFormatter={(v) => `₹${v}`} />
                <YAxis yAxisId="pcr" orientation="right" domain={[0.3, 2.2]} tick={{ fontSize: 11, fill: '#94a3b8' }} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#0f172a',
                    borderColor: '#334155',
                    borderRadius: 8,
                    fontSize: 12,
                  }}
                />
                <Legend wrapperStyle={{ fontSize: 11 }} />
                <Line yAxisId="prem" type="monotone" dataKey="straddleLtp" name="ATM Straddle ₹" stroke="#f59e0b" strokeWidth={2.2} dot={{ r: 2 }} />
                <Line yAxisId="pcr" type="monotone" dataKey="pcrOi" name="OI PCR" stroke="#10b981" strokeWidth={2} dot={false} />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        )}
      </div>
    </div>
  );
};
