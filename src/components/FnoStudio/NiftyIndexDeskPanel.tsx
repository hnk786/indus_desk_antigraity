import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  BarChart2,
  Compass,
  FlaskConical,
  Gauge,
  Layers,
  Play,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  TrendingDown,
  TrendingUp,
  Zap,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { HilegaSensitivityMode } from '../../../server/engines/hilegaMilegaEngine';
import type { AllowedIndexOiSymbol } from '../../../server/engines/indexOiEngine';
import type {
  NiftyBacktestMode,
  NiftyBacktestResult,
  NiftyBacktestVehicle,
} from '../../../server/engines/niftyIndexBacktester';
import type { NiftyTradingHorizon } from '../../../server/engines/niftyIndexEngine';
import type { NiftyDeskSnapshotResponse } from '../../../server/services/niftyIndexService';
import type { StrategyPayoffLeg } from '../../utils/optionsPricingEngine';
import type { BrokerConfig } from '../Modals/BrokerIntegrationModal';

interface NiftyIndexDeskPanelProps {
  brokerConfig?: BrokerConfig;
  onLoadLegsInPayoff: (legs: StrategyPayoffLeg[], label: string, symbol: AllowedIndexOiSymbol) => void;
  onOpenChart?: (ticker: string, strategyId?: string) => void;
}

function pillarColor(score: number): string {
  if (score >= 30) return 'text-emerald-400';
  if (score <= -30) return 'text-rose-400';
  return 'text-amber-300';
}

function pillarBarBg(score: number): string {
  if (score >= 30) return 'bg-emerald-500';
  if (score <= -30) return 'bg-rose-500';
  return 'bg-amber-400';
}

function playbookBadgeCls(playbook: string): string {
  if (playbook === 'TREND_BULL') return 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40';
  if (playbook === 'TREND_BEAR') return 'bg-rose-500/20 text-rose-300 border-rose-500/40';
  if (playbook === 'RANGE_PIN_CONDOR') return 'bg-sky-500/20 text-sky-300 border-sky-500/40';
  return 'bg-slate-500/20 text-slate-300 border-slate-500/40';
}

function formatInrCompact(val: number): string {
  const sign = val < 0 ? '-' : '';
  const abs = Math.abs(val);
  if (abs >= 1e5) return `${sign}₹${(abs / 1e5).toFixed(2)}L`;
  return `${sign}₹${Math.round(abs).toLocaleString('en-IN')}`;
}

export const NiftyIndexDeskPanel: React.FC<NiftyIndexDeskPanelProps> = ({
  brokerConfig,
  onLoadLegsInPayoff,
  onOpenChart,
}) => {
  const [symbol, setSymbol] = useState<AllowedIndexOiSymbol>('NIFTY');
  const [horizon, setHorizon] = useState<NiftyTradingHorizon>('INTRADAY');
  const [hilegaMode, setHilegaMode] = useState<HilegaSensitivityMode>('BALANCED_EARLY');
  const [lots, setLots] = useState<number>(1);
  const [snap, setSnap] = useState<NiftyDeskSnapshotResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [execMsg, setExecMsg] = useState<string | null>(null);
  const [isExecuting, setIsExecuting] = useState(false);

  const [btTf, setBtTf] = useState<'15m' | '1h' | '1d'>('15m');
  const [btMode, setBtMode] = useState<NiftyBacktestMode>('REGIME_ADAPTIVE');
  const [btVehicle, setBtVehicle] = useState<NiftyBacktestVehicle>('ATM_OPTION_PROXY');
  const [btResult, setBtResult] = useState<NiftyBacktestResult | null>(null);
  const [btLoading, setBtLoading] = useState(false);

  const loadSnapshot = useCallback(
    async (forceRefresh = false) => {
      setLoading(true);
      setError(null);
      try {
        const res = await fetch('/api/index-desk/snapshot', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            symbol,
            horizon,
            lots,
            hilegaMode,
            forceRefresh,
            brokerConfig,
          }),
        });
        const json = (await res.json()) as NiftyDeskSnapshotResponse & { error?: string };
        if (!json.ok || !json.decision) {
          setError(json.error ?? `Failed to load ${symbol} Index Desk snapshot.`);
          return;
        }
        setSnap(json);
      } catch (err) {
        setError(err instanceof Error ? err.message : `${symbol} snapshot request failed.`);
      } finally {
        setLoading(false);
      }
    },
    [symbol, horizon, lots, hilegaMode, brokerConfig]
  );

  const runBacktest = useCallback(async () => {
    setBtLoading(true);
    try {
      const res = await fetch('/api/index-desk/backtest', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          symbol,
          timeframe: btTf,
          mode: btMode,
          vehicle: btVehicle,
          hilegaMode,
          lots,
          brokerConfig,
        }),
      });
      const json = (await res.json()) as NiftyBacktestResult & { error?: string };
      if (json.ok) {
        setBtResult(json);
      } else {
        setError(json.error ?? 'Backtest failed.');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Backtest request failed.');
    } finally {
      setBtLoading(false);
    }
  }, [symbol, btTf, btMode, btVehicle, hilegaMode, lots, brokerConfig]);

  useEffect(() => {
    setBtResult(null);
    void loadSnapshot(false);
  }, [loadSnapshot]);

  const handleLoadInPayoff = () => {
    if (!snap || snap.decision.recommendedLegs.length === 0) return;
    const mapped: StrategyPayoffLeg[] = snap.decision.recommendedLegs.map((l) => ({
      id: l.legId,
      side: l.side,
      instrument: l.instrument,
      strike: l.strike,
      expiryDate: l.expiryDate,
      lots: l.lots,
      lotSize: l.lotSize,
      entryPrice: l.estimatedPrice,
      ivPct: l.ivPct,
    }));
    onLoadLegsInPayoff(mapped, `${symbol} · ${snap.decision.vehicleLabel}`, symbol);
  };

  const handleExecute = async (mode: 'PAPER' | 'LIVE_BROKER') => {
    if (!snap || snap.decision.recommendedLegs.length === 0) return;
    setIsExecuting(true);
    setExecMsg(null);
    try {
      const d = snap.decision;
      const res = await fetch('/api/index-desk/execute', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          symbol,
          mode,
          playbook: d.playbook,
          vehicleLabel: d.vehicleLabel,
          side: d.side,
          spotPrice: d.spotPrice,
          stopLoss: d.riskPlan.spotStopLoss ?? 0,
          tp1: d.riskPlan.spotTarget1 ?? 0,
          tp2: d.riskPlan.spotTarget2 ?? 0,
          legs: d.recommendedLegs,
          brokerConfig,
        }),
      });
      const json = (await res.json()) as { ok?: boolean; message?: string; error?: string };
      if (!json.ok) {
        setExecMsg(json.error ?? json.message ?? `${symbol} execution failed.`);
      } else {
        setExecMsg(json.message ?? `${symbol} ${mode} order dispatched. Check Portfolio → Algo Execution.`);
      }
    } catch (err) {
      setExecMsg(err instanceof Error ? err.message : `${symbol} execution error.`);
    } finally {
      setIsExecuting(false);
    }
  };

  const d = snap?.decision;
  const t = snap?.telemetry;
  const idxOi = t?.indexOi;
  const maxStrikeOi =
    idxOi?.atmStrikes.reduce((acc, r) => Math.max(acc, r.ceOi, r.peOi), 1) ?? 1;

  const pillars = d
    ? [
        {
          title: '1. Macro, VIX & FII Flows',
          score: d.pillarScores.macroFlow,
          line1: `${t?.regime.regime ?? '-'} · Risk ${Math.round((t?.regime.riskScale ?? 0) * 100)}%`,
          line2: `FII Fut ${t?.fiiPulse ? `${t.fiiPulse.fiiIndexFutCr >= 0 ? '+' : ''}${t.fiiPulse.fiiIndexFutCr}Cr` : 'N/A'} · Breadth ${t?.breadthInternals.regime ?? '-'}`,
        },
        {
          title: symbol === 'SENSEX' ? '2. Sensex-30 & BNF Sync' : '2. Nifty-50 & BNF Sync',
          score: d.pillarScores.heavyweights,
          line1: t?.heavyweightBreadth.summary ?? '-',
          line2: t?.heavyweightBreadth.topLeaders.length
            ? `Top: ${t.heavyweightBreadth.topLeaders.map((m) => `${m.ticker} ${m.change1dPct >= 0 ? '+' : ''}${m.change1dPct}%`).join(', ')}`
            : 'Constituent sync',
        },
        {
          title: '3. Altron ORB & GFS Bias',
          score: d.pillarScores.structureOrb,
          line1: t?.altronHud
            ? `ORB ${t.altronHud.orStatus} (${t.altronHud.orL?.toFixed(0) ?? '-'}–${t.altronHud.orH?.toFixed(0) ?? '-'}) · ${t.altronHud.stars}/7★`
            : 'ORB unavailable',
          line2: `GFS 1D: ${t?.gfsSnapshot?.longTrend ? 'BULL' : t?.gfsSnapshot?.shortTrend ? 'BEAR' : 'NEUTRAL'} · ST ${t?.altronHud?.stUp ? 'UP' : 'DOWN'}`,
        },
        {
          title: '4. Hilega-Milega v2 MTF',
          score: d.pillarScores.hilegaEarly,
          line1: `15m: ${t?.hm15m?.signal ?? '-'} (${t?.hm15m?.rsi9.toFixed(1) ?? '-'})`,
          line2: `1H: ${t?.hm1h?.signal ?? '-'} · 1D: ${t?.hm1d?.signal ?? '-'}`,
        },
        {
          title: `5. ${symbol} Live OI Engine`,
          score: d.pillarScores.optionChain,
          line1: idxOi?.oiAvailable
            ? `${idxOi.oiRegime} · Near-ATM ΔOI ${idxOi.nearAtmChgFlowPct >= 0 ? '+' : ''}${idxOi.nearAtmChgFlowPct.toFixed(0)}%`
            : 'Live OI Unavailable (4-Pillar Mode)',
          line2: idxOi?.oiAvailable
            ? `Put Wall ${idxOi.putWallStrike ?? '-'} · Call Wall ${idxOi.callWallStrike ?? '-'} · MP ${t?.maxPainStrike ?? '-'}`
            : 'Connect Broker / Live NSE-BSE Feed for OI',
        },
      ]
    : [];

  return (
    <div className="space-y-4 pb-16 lg:pb-0">
      {/* Header Control Bar */}
      <div className="rounded-xl border border-nv-border bg-nv-surface p-3.5 flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-0.5">
          <div className="flex flex-wrap items-center gap-2 text-xs font-bold text-nv-ink">
            <Compass className="w-4 h-4 text-sky-400" />
            NIFTY &amp; SENSEX OI Command Center (Strictly NIFTY / SENSEX Only)
            {t && (
              <span className="px-2 py-0.5 rounded bg-nv-canvas border border-nv-border font-mono text-[10px] text-nv-ink-muted">
                Lot {t.lotSize} · Step {t.strikeStep} · Exp {t.expiryIso} ({t.dteDays.toFixed(1)}d) ·{' '}
                <span className={idxOi?.oiAvailable ? 'text-emerald-400' : 'text-amber-300'}>
                  {idxOi?.oiAvailable ? idxOi.sourceMode : 'OI UNAVAILABLE'}
                </span>
              </span>
            )}
          </div>
          <p className="text-[11px] text-nv-ink-muted">
            Fuses Near-ATM ΔOI Flow, Writer Traps, Dealer GEX, Constituent Breadth, Altron ORB &amp; Hilega-Milega v2
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Strict NIFTY / SENSEX Switcher */}
          <div className="inline-flex items-center rounded-lg bg-nv-canvas border border-nv-border p-0.5">
            {(['NIFTY', 'SENSEX'] as AllowedIndexOiSymbol[]).map((s) => (
              <button
                key={s}
                type="button"
                data-testid={`index-desk-symbol-${s.toLowerCase()}`}
                onClick={() => setSymbol(s)}
                className={`px-2.5 py-1 rounded text-[11px] font-bold cursor-pointer ${
                  symbol === s
                    ? 'bg-emerald-500 text-slate-950'
                    : 'text-nv-ink-muted hover:text-nv-ink'
                }`}
              >
                {s === 'NIFTY' ? 'NIFTY 50 (75)' : 'SENSEX (20)'}
              </button>
            ))}
          </div>

          <div className="inline-flex items-center rounded-lg bg-nv-canvas border border-nv-border p-0.5">
            {(['INTRADAY', 'SWING'] as NiftyTradingHorizon[]).map((h) => (
              <button
                key={h}
                type="button"
                onClick={() => setHorizon(h)}
                className={`px-2.5 py-1 rounded text-[11px] font-semibold cursor-pointer ${
                  horizon === h ? 'bg-sky-500 text-slate-950 font-bold' : 'text-nv-ink-muted hover:text-nv-ink'
                }`}
              >
                {h === 'INTRADAY' ? 'Intraday (15m)' : 'Swing (1D)'}
              </button>
            ))}
          </div>

          <select
            value={hilegaMode}
            onChange={(e) => setHilegaMode(e.target.value as HilegaSensitivityMode)}
            aria-label="Hilega Sensitivity Mode"
            className="h-8 px-2 rounded-lg bg-nv-canvas border border-nv-border text-xs text-nv-ink"
          >
            <option value="BALANCED_EARLY">HM: Balanced Early</option>
            <option value="AGGRESSIVE_EARLY">HM: Aggressive Early</option>
            <option value="STATE_MACHINE">HM: State Machine (Pine)</option>
            <option value="CLASSIC_50">HM: Classic 50</option>
          </select>

          <label className="inline-flex items-center gap-1.5 text-xs text-nv-ink-2 bg-nv-canvas border border-nv-border rounded-lg px-2 h-8">
            <span>Lots</span>
            <input
              type="number"
              min={1}
              max={20}
              value={lots}
              onChange={(e) => setLots(Math.max(1, Math.min(20, Number(e.target.value) || 1)))}
              className="w-11 bg-transparent font-mono text-nv-ink text-right focus:outline-none"
            />
          </label>

          {onOpenChart && (
            <button
              type="button"
              onClick={() => onOpenChart(symbol === 'SENSEX' ? 'SENSEX' : 'NIFTY 50', 'HILEGA_MILEGA')}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-nv-canvas border border-nv-border text-xs font-semibold text-sky-400 hover:border-sky-500/50 cursor-pointer"
            >
              <BarChart2 className="w-3.5 h-3.5" />
              {symbol} Chart
            </button>
          )}

          <button
            type="button"
            onClick={() => void loadSnapshot(true)}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-bold cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            {loading ? 'Analyzing...' : 'Refresh Pulse'}
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-300 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          {error}
        </div>
      )}

      {execMsg && (
        <div className="rounded-lg border border-sky-500/40 bg-sky-500/10 px-3 py-2 text-xs text-sky-300">
          {execMsg}
        </div>
      )}

      {/* Top Conviction Strip + 5 Pillars */}
      {d && t && (
        <>
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-3">
            {/* Composite Gauge Card */}
            <div className="lg:col-span-4 rounded-xl border border-nv-border bg-nv-surface p-4 flex flex-col justify-between gap-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="text-[11px] uppercase tracking-wider text-nv-ink-muted font-semibold">
                    {symbol} Spot &amp; Composite Score
                  </div>
                  <div className="flex items-baseline gap-2.5 mt-1">
                    <span className="text-2xl font-mono font-bold text-nv-ink">
                      {d.spotPrice.toLocaleString('en-IN')}
                    </span>
                    <span className={`text-lg font-mono font-bold ${pillarColor(d.compositeScore)}`}>
                      {d.compositeScore >= 0 ? '+' : ''}
                      {d.compositeScore} / 100
                    </span>
                  </div>
                </div>
                <span
                  className={`px-2.5 py-1 rounded-md border text-xs font-bold ${playbookBadgeCls(d.playbook)}`}
                >
                  {d.conviction === 'STAND_ASIDE' ? 'STAND ASIDE' : `${d.conviction} SETUP`}
                </span>
              </div>

              <div className="grid grid-cols-3 gap-2 text-xs pt-1 border-t border-nv-border/60">
                <div>
                  <span className="text-[10px] text-nv-ink-muted block">India VIX</span>
                  <span className="font-mono font-semibold text-nv-ink">
                    {t.vixLevel !== null ? t.vixLevel.toFixed(2) : 'N/A'}
                    {t.vixChangePct !== null && (
                      <span className={`ml-1 text-[10px] ${t.vixChangePct > 0 ? 'text-rose-400' : 'text-emerald-400'}`}>
                        {t.vixChangePct >= 0 ? '+' : ''}
                        {t.vixChangePct.toFixed(1)}%
                      </span>
                    )}
                  </span>
                </div>
                <div>
                  <span className="text-[10px] text-nv-ink-muted block">Near PCR / MaxPain</span>
                  <span className="font-mono font-semibold text-nv-ink">
                    {idxOi?.oiAvailable && idxOi.nearAtmPcrOi !== null ? idxOi.nearAtmPcrOi.toFixed(2) : '-'} /{' '}
                    {t.maxPainStrike ?? '-'}
                  </span>
                </div>
                <div>
                  <span className="text-[10px] text-nv-ink-muted block">OI Regime</span>
                  <span className="font-mono font-semibold text-sky-300">
                    {idxOi?.oiAvailable ? idxOi.oiRegime : 'OFFLINE'}
                  </span>
                </div>
              </div>
            </div>

            {/* Active Playbook & Risk Card */}
            <div className="lg:col-span-8 rounded-xl border border-nv-border bg-nv-surface p-4 flex flex-col justify-between gap-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    {d.side === 'LONG' ? (
                      <TrendingUp className="w-4 h-4 text-emerald-400" />
                    ) : d.side === 'SHORT' ? (
                      <TrendingDown className="w-4 h-4 text-rose-400" />
                    ) : (
                      <Gauge className="w-4 h-4 text-sky-400" />
                    )}
                    <span className="text-sm font-bold text-nv-ink">{d.playbookTitle}</span>
                  </div>
                  <div className="font-mono text-xs text-sky-300 font-semibold">{d.vehicleLabel}</div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {d.recommendedLegs.length > 0 && (
                    <>
                      <button
                        type="button"
                        onClick={handleLoadInPayoff}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-nv-canvas border border-nv-border text-xs font-semibold text-sky-300 hover:border-sky-500/50 cursor-pointer"
                      >
                        <Layers className="w-3.5 h-3.5" />
                        Load in Payoff
                      </button>
                      <button
                        type="button"
                        disabled={isExecuting}
                        onClick={() => void handleExecute('PAPER')}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-500/20 border border-emerald-500/50 text-emerald-300 hover:bg-emerald-500/30 text-xs font-bold cursor-pointer"
                      >
                        <Play className="w-3.5 h-3.5" />
                        Paper Execute
                      </button>
                      <button
                        type="button"
                        disabled={isExecuting}
                        onClick={() => void handleExecute('LIVE_BROKER')}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-500/20 border border-amber-500/50 text-amber-300 hover:bg-amber-500/30 text-xs font-bold cursor-pointer"
                      >
                        <Zap className="w-3.5 h-3.5" />
                        Route Live
                      </button>
                    </>
                  )}
                </div>
              </div>

              {/* Risk Plan Strip */}
              <div className="grid grid-cols-2 sm:grid-cols-6 gap-2 text-xs bg-nv-canvas/60 border border-nv-border/60 rounded-lg p-2.5">
                <div>
                  <span className="text-[10px] text-nv-ink-muted block">Spot SL</span>
                  <span className="font-mono font-bold text-rose-400">
                    {d.riskPlan.spotStopLoss ?? '-'}
                  </span>
                </div>
                <div>
                  <span className="text-[10px] text-nv-ink-muted block">Target 1 / 2</span>
                  <span className="font-mono font-bold text-emerald-400">
                    {d.riskPlan.spotTarget1 ?? '-'} / {d.riskPlan.spotTarget2 ?? '-'}
                  </span>
                </div>
                <div>
                  <span className="text-[10px] text-nv-ink-muted block">Net Prem</span>
                  <span className="font-mono font-semibold text-nv-ink">
                    {formatInrCompact(d.riskPlan.netPremiumInr)}
                  </span>
                </div>
                <div>
                  <span className="text-[10px] text-nv-ink-muted block">Max Profit</span>
                  <span className="font-mono font-semibold text-emerald-400">
                    {d.riskPlan.maxProfitInr !== null ? formatInrCompact(d.riskPlan.maxProfitInr) : 'Uncapped'}
                  </span>
                </div>
                <div>
                  <span className="text-[10px] text-nv-ink-muted block">Max Risk</span>
                  <span className="font-mono font-semibold text-rose-400">
                    {formatInrCompact(d.riskPlan.maxLossInr)}
                  </span>
                </div>
                <div>
                  <span className="text-[10px] text-nv-ink-muted block">Time Stop</span>
                  <span className="font-mono font-semibold text-nv-ink">
                    {d.riskPlan.timeStopIst}
                  </span>
                </div>
              </div>

              <div className="text-[11px] text-nv-ink-2 flex items-center gap-1.5">
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                <span>{d.riskPlan.trailRule}</span>
              </div>
            </div>
          </div>

          {/* 5 Pillars */}
          <div className="grid grid-cols-1 md:grid-cols-5 gap-2.5">
            {pillars.map((p) => {
              const barPct = Math.min(100, Math.max(6, Math.abs(p.score)));
              return (
                <div
                  key={p.title}
                  className="rounded-xl border border-nv-border bg-nv-surface p-3 space-y-1.5"
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-[11px] font-bold text-nv-ink">{p.title}</span>
                    <span className={`font-mono text-xs font-bold ${pillarColor(p.score)}`}>
                      {p.score >= 0 ? '+' : ''}
                      {p.score}
                    </span>
                  </div>
                  <div className="h-1.5 w-full rounded-full bg-nv-canvas overflow-hidden">
                    <div className={`h-full ${pillarBarBg(p.score)}`} style={{ width: `${barPct}%` }} />
                  </div>
                  <div className="text-[11px] text-nv-ink-2 leading-snug">{p.line1}</div>
                  <div className="text-[10px] text-nv-ink-muted leading-snug">{p.line2}</div>
                </div>
              );
            })}
          </div>

          {/* Live ATM ± 6 OI Strike Ladder (NIFTY / SENSEX Only) */}
          <div className="rounded-xl border border-nv-border bg-nv-surface p-3.5 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-bold text-nv-ink flex items-center gap-2">
                <BarChart2 className="w-4 h-4 text-emerald-400" />
                {symbol} Near-ATM OI Strike Ladder &amp; ΔOI Writer Battle (ATM ± 6 Strikes)
              </div>
              {idxOi?.oiAvailable && (
                <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono">
                  <span className="px-2 py-0.5 rounded bg-nv-canvas border border-nv-border text-emerald-300">
                    PE Δ {idxOi.totalPeChgLakhs >= 0 ? '+' : ''}
                    {idxOi.totalPeChgLakhs.toFixed(1)}L
                  </span>
                  <span className="px-2 py-0.5 rounded bg-nv-canvas border border-nv-border text-rose-300">
                    CE Δ {idxOi.totalCeChgLakhs >= 0 ? '+' : ''}
                    {idxOi.totalCeChgLakhs.toFixed(1)}L
                  </span>
                  <span className="px-2 py-0.5 rounded bg-nv-canvas border border-nv-border text-sky-300">
                    Wall Shift: {idxOi.wallShiftBias}
                  </span>
                </div>
              )}
            </div>

            {!idxOi?.oiAvailable ? (
              <div className="rounded-lg border border-amber-500/30 bg-amber-500/5 px-3 py-2.5 text-xs text-amber-200">
                Live Broker (`Upstox` / `Fyers` / `Dhan`) or Public {symbol === 'SENSEX' ? 'BSE' : 'NSE'} OI feed is currently unavailable (`{idxOi?.sourceMode ?? 'UNAVAILABLE'}`). Synthetic BSM OI is strictly ignored — connect a broker to unlock {symbol} live OI Walls, ΔOI Flow &amp; Writer Traps.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-[11px] font-mono">
                  <thead>
                    <tr className="border-b border-nv-border text-[10px] uppercase text-nv-ink-muted bg-nv-canvas/50">
                      <th className="py-1.5 px-2 text-right">Put ΔOI</th>
                      <th className="py-1.5 px-2 text-right">Put OI</th>
                      <th className="py-1.5 px-2 w-28">Support Bar</th>
                      <th className="py-1.5 px-2 text-center">Strike</th>
                      <th className="py-1.5 px-2 w-28">Resist Bar</th>
                      <th className="py-1.5 px-2">Call OI</th>
                      <th className="py-1.5 px-2">Call ΔOI</th>
                      <th className="py-1.5 px-2 text-right">Regime Tag</th>
                    </tr>
                  </thead>
                  <tbody>
                    {idxOi.atmStrikes.map((row) => {
                      const pePct = Math.round((row.peOi / maxStrikeOi) * 100);
                      const cePct = Math.round((row.ceOi / maxStrikeOi) * 100);
                      return (
                        <tr
                          key={row.strike}
                          className={`border-b border-nv-border/40 ${row.isAtm ? 'bg-sky-500/10' : ''}`}
                        >
                          <td className={`py-1 px-2 text-right ${row.peChgOi >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                            {row.peChgLakhs >= 0 ? '+' : ''}
                            {row.peChgLakhs.toFixed(2)}L
                          </td>
                          <td className="py-1 px-2 text-right text-nv-ink">{row.peOiLakhs.toFixed(2)}L</td>
                          <td className="py-1 px-2">
                            <div className="h-2 w-full bg-nv-canvas rounded overflow-hidden flex justify-end">
                              <div className="h-full bg-emerald-500/75" style={{ width: `${pePct}%` }} />
                            </div>
                          </td>
                          <td className="py-1 px-2 text-center font-bold text-nv-ink">
                            {row.strike}
                            {row.isAtm && <span className="ml-1 text-[9px] text-sky-400">ATM</span>}
                          </td>
                          <td className="py-1 px-2">
                            <div className="h-2 w-full bg-nv-canvas rounded overflow-hidden">
                              <div className="h-full bg-rose-500/75" style={{ width: `${cePct}%` }} />
                            </div>
                          </td>
                          <td className="py-1 px-2 text-nv-ink">{row.ceOiLakhs.toFixed(2)}L</td>
                          <td className={`py-1 px-2 ${row.ceChgOi >= 0 ? 'text-rose-400' : 'text-emerald-400'}`}>
                            {row.ceChgLakhs >= 0 ? '+' : ''}
                            {row.ceChgLakhs.toFixed(2)}L
                          </td>
                          <td className="py-1 px-2 text-right">
                            <span
                              className={`px-1.5 py-0.5 rounded text-[9px] font-bold ${
                                row.isCallTrap || row.isPutTrap
                                  ? 'bg-amber-500/20 text-amber-300'
                                  : row.isPutWall
                                    ? 'bg-emerald-500/20 text-emerald-300'
                                    : row.isCallWall
                                      ? 'bg-rose-500/20 text-rose-300'
                                      : 'bg-nv-canvas text-nv-ink-muted'
                              }`}
                            >
                              {row.isCallWall
                                ? 'CALL WALL'
                                : row.isPutWall
                                  ? 'PUT WALL'
                                  : row.buildupTag}
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Recommended Legs + Rationale / Warnings */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-3">
            <div className="lg:col-span-7 rounded-xl border border-nv-border bg-nv-surface overflow-x-auto">
              <div className="px-3.5 py-2.5 border-b border-nv-border text-xs font-bold text-nv-ink flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-sky-400" />
                Recommended {symbol} Option / Strategy Legs
              </div>
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-nv-border text-[10px] uppercase text-nv-ink-muted bg-nv-canvas/60">
                    <th className="py-2 px-3">Side</th>
                    <th className="py-2 px-2">Contract</th>
                    <th className="py-2 px-2">Qty</th>
                    <th className="py-2 px-2">Est LTP</th>
                    <th className="py-2 px-2">IV%</th>
                    <th className="py-2 px-3">Role</th>
                  </tr>
                </thead>
                <tbody>
                  {d.recommendedLegs.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-6 text-center text-nv-ink-muted">
                        Stand Aside — no active {symbol} legs recommended until regime or squeeze resolves.
                      </td>
                    </tr>
                  ) : (
                    d.recommendedLegs.map((l) => (
                      <tr key={l.legId} className="border-b border-nv-border/50">
                        <td className="py-2 px-3 font-mono font-bold">
                          <span className={l.side === 'BUY' ? 'text-emerald-400' : 'text-rose-400'}>
                            {l.side}
                          </span>
                        </td>
                        <td className="py-2 px-2 font-mono text-nv-ink">
                          {symbol} {l.strike ?? ''} {l.instrument} ({l.expiryDate})
                        </td>
                        <td className="py-2 px-2 font-mono text-nv-ink-2">
                          {l.lots * l.lotSize} ({l.lots}L)
                        </td>
                        <td className="py-2 px-2 font-mono text-nv-ink">₹{l.estimatedPrice.toFixed(2)}</td>
                        <td className="py-2 px-2 font-mono text-nv-ink-2">{l.ivPct.toFixed(1)}%</td>
                        <td className="py-2 px-3 text-[11px] text-nv-ink-muted">{l.role}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            <div className="lg:col-span-5 rounded-xl border border-nv-border bg-nv-surface p-3.5 space-y-2.5">
              <div className="text-xs font-bold text-nv-ink">Signal Rationale &amp; Guardrails</div>
              {d.warnings.length > 0 && (
                <div className="space-y-1">
                  {d.warnings.map((w, idx) => (
                    <div
                      key={idx}
                      className="rounded-md border border-amber-500/40 bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-200 flex items-start gap-1.5"
                    >
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-amber-400" />
                      <span>{w}</span>
                    </div>
                  ))}
                </div>
              )}
              <ul className="space-y-1 text-[11px] text-nv-ink-2 list-disc pl-4">
                {d.rationale.map((r, idx) => (
                  <li key={idx}>{r}</li>
                ))}
              </ul>
            </div>
          </div>
        </>
      )}

      {/* NIFTY / SENSEX Index Backtester Section */}
      <div className="rounded-xl border border-nv-border bg-nv-surface p-3.5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-bold text-nv-ink">
            <FlaskConical className="w-4 h-4 text-indigo-400" />
            {symbol} Historical Replay &amp; Attribution (Altron ORB + Hilega-Milega v2 Early Exits)
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={btTf}
              onChange={(e) => setBtTf(e.target.value as '15m' | '1h' | '1d')}
              className="h-8 px-2 rounded-lg bg-nv-canvas border border-nv-border text-xs text-nv-ink"
            >
              <option value="15m">15m Intraday (59d)</option>
              <option value="1h">1H Swing (6mo)</option>
              <option value="1d">1D Positional (2y)</option>
            </select>

            <select
              value={btMode}
              onChange={(e) => setBtMode(e.target.value as NiftyBacktestMode)}
              className="h-8 px-2 rounded-lg bg-nv-canvas border border-nv-border text-xs text-nv-ink"
            >
              <option value="REGIME_ADAPTIVE">Regime-Adaptive (+Condor)</option>
              <option value="DIRECTIONAL_ONLY">Directional Only</option>
            </select>

            <select
              value={btVehicle}
              onChange={(e) => setBtVehicle(e.target.value as NiftyBacktestVehicle)}
              className="h-8 px-2 rounded-lg bg-nv-canvas border border-nv-border text-xs text-nv-ink"
            >
              <option value="ATM_OPTION_PROXY">ATM Option Delta Proxy</option>
              <option value="FUTURES">{symbol} Futures (1.0x)</option>
            </select>

            <button
              type="button"
              onClick={() => void runBacktest()}
              disabled={btLoading}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-500 hover:bg-indigo-400 text-white text-xs font-bold cursor-pointer"
            >
              <Activity className={`w-3.5 h-3.5 ${btLoading ? 'animate-spin' : ''}`} />
              {btLoading ? 'Simulating...' : `Run ${symbol} Backtest`}
            </button>
          </div>
        </div>

        {btResult && (
          <div className="space-y-3">
            <div className="grid grid-cols-2 sm:grid-cols-6 gap-2 text-xs">
              <div className="rounded-lg bg-nv-canvas border border-nv-border p-2.5">
                <span className="text-[10px] text-nv-ink-muted block">Net PnL (After Fees)</span>
                <span
                  className={`font-mono font-bold text-sm ${
                    btResult.totalNetPnlInr >= 0 ? 'text-emerald-400' : 'text-rose-400'
                  }`}
                >
                  {formatInrCompact(btResult.totalNetPnlInr)}
                </span>
              </div>
              <div className="rounded-lg bg-nv-canvas border border-nv-border p-2.5">
                <span className="text-[10px] text-nv-ink-muted block">Trades / Win Rate</span>
                <span className="font-mono font-bold text-sm text-nv-ink">
                  {btResult.totalTrades} · {btResult.winRatePct}%
                </span>
              </div>
              <div className="rounded-lg bg-nv-canvas border border-nv-border p-2.5">
                <span className="text-[10px] text-nv-ink-muted block">Profit Factor</span>
                <span className="font-mono font-bold text-sm text-sky-300">
                  {btResult.profitFactor ?? '-'}
                </span>
              </div>
              <div className="rounded-lg bg-nv-canvas border border-nv-border p-2.5">
                <span className="text-[10px] text-nv-ink-muted block">Max Drawdown</span>
                <span className="font-mono font-bold text-sm text-rose-400">
                  {formatInrCompact(btResult.maxDrawdownInr)} ({btResult.maxDrawdownPct}%)
                </span>
              </div>
              <div className="rounded-lg bg-nv-canvas border border-nv-border p-2.5">
                <span className="text-[10px] text-nv-ink-muted block">Avg R-Multiple</span>
                <span className="font-mono font-bold text-sm text-nv-ink">
                  {btResult.avgRMultiple}R
                </span>
              </div>
              <div className="rounded-lg bg-nv-canvas border border-nv-border p-2.5">
                <span className="text-[10px] text-nv-ink-muted block">Est. Charges</span>
                <span className="font-mono font-bold text-sm text-amber-300">
                  {formatInrCompact(btResult.totalChargesInr)}
                </span>
              </div>
            </div>

            {btResult.equityCurve.length > 1 && (
              <div className="h-44 rounded-lg bg-nv-canvas border border-nv-border p-2">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={btResult.equityCurve}>
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.12)" />
                    <XAxis dataKey="label" tick={{ fontSize: 10, fill: '#94A3B8' }} minTickGap={24} />
                    <YAxis
                      tick={{ fontSize: 10, fill: '#94A3B8' }}
                      domain={['auto', 'auto']}
                      tickFormatter={(v) => `₹${Math.round(Number(v) / 1000)}k`}
                    />
                    <Tooltip
                      formatter={(val: unknown) => [
                        `₹${Math.round(Number(val)).toLocaleString('en-IN')}`,
                        'Equity',
                      ]}
                      contentStyle={{
                        backgroundColor: '#0F172A',
                        borderColor: '#334155',
                        fontSize: 11,
                      }}
                    />
                    <Area
                      type="monotone"
                      dataKey="equityInr"
                      stroke="#38BDF8"
                      fill="rgba(56,189,248,0.18)"
                      strokeWidth={2}
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            )}

            {btResult.trades.length > 0 && (
              <div className="overflow-x-auto rounded-lg border border-nv-border max-h-56">
                <table className="w-full text-left border-collapse text-[11px]">
                  <thead className="sticky top-0 bg-nv-canvas border-b border-nv-border text-[10px] uppercase text-nv-ink-muted">
                    <tr>
                      <th className="py-1.5 px-2.5">Playbook</th>
                      <th className="py-1.5 px-2">Entry</th>
                      <th className="py-1.5 px-2">Exit</th>
                      <th className="py-1.5 px-2">Reason</th>
                      <th className="py-1.5 px-2">Net PnL</th>
                      <th className="py-1.5 px-2.5 text-right">R</th>
                    </tr>
                  </thead>
                  <tbody>
                    {btResult.trades.slice(0, 20).map((tr) => (
                      <tr key={tr.id} className="border-b border-nv-border/40">
                        <td className="py-1.5 px-2.5 font-mono text-nv-ink">{tr.playbook}</td>
                        <td className="py-1.5 px-2 font-mono text-nv-ink-2">
                          {tr.entryTimeIst} @ {tr.entrySpot}
                        </td>
                        <td className="py-1.5 px-2 font-mono text-nv-ink-2">
                          {tr.exitTimeIst} @ {tr.exitSpot}
                        </td>
                        <td className="py-1.5 px-2 font-mono text-sky-300">{tr.exitReason}</td>
                        <td
                          className={`py-1.5 px-2 font-mono font-bold ${
                            tr.netPnlInr >= 0 ? 'text-emerald-400' : 'text-rose-400'
                          }`}
                        >
                          {formatInrCompact(tr.netPnlInr)}
                        </td>
                        <td className="py-1.5 px-2.5 text-right font-mono">{tr.rMultiple}R</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
