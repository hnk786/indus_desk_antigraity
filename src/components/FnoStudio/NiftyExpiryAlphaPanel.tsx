import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  BarChart3,
  Download,
  Loader2,
  RefreshCw,
  Send,
  ShieldAlert,
  ShieldCheck,
  Zap,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { authFetch } from '../../lib/authFetch';
import {
  computeRunningCumulativePnlMap,
  formatInr,
  formatIstParts,
  type DailyCapitalMetrics,
} from '../../../shared/paperTradeMetrics';
import { DailyCapitalSummaryStrip } from '../Algo/DailyCapitalSummaryStrip';
import { useSubscription } from '../../hooks/useSubscription';
import { UpgradeGate } from '../Billing/UpgradeGate';

type SymbolMode = 'NIFTY' | 'SENSEX';
type PanelTab = 'LIVE_HUD' | 'BACKTEST';

interface SleeveCard {
  sleeve: 'A' | 'B' | 'E' | 'C';
  name: string;
  side: 'CE' | 'PE';
  windowLabel: string;
  eodExitLabel: string;
  status: 'ACTIVE' | 'ARMED' | 'WAITING' | 'BLOCKED' | 'DONE' | 'DISABLED';
  reason: string;
  rpMultiplier: number;
  recommendedLots: number;
  estimatedSlPts: number;
  t1Pts: number;
  t2Pts: number | null;
  trailMode: string;
  entryPx: number | null;
  slPx: number | null;
  t1Px: number | null;
  t2Px: number | null;
  t1Hit: boolean;
  beMoved: boolean;
}

interface LivePayload {
  ok: true;
  symbol: SymbolMode;
  barsUsed: number;
  vixSource: string;
  giftContext?: {
    source: string;
    price: number;
    trueGapPts: number;
    trueGapPct: number;
    gapClass: string;
    divergenceLabel: string;
    divergencePts: number;
    expiryCaution: string;
    extremeGapWarning: boolean;
    sminMinusIndaPct: number | null;
  } | null;
  cached: boolean;
  snapshot: {
    symbol: SymbolMode;
    asOfMs: number;
    spotPrice: number;
    dayOpen: number;
    dayHigh: number;
    dayLow: number;
    twap: number;
    ema9: number;
    orbHigh: number | null;
    orbLow: number | null;
    orbLocked: boolean;
    orbRangePct: number;
    orbNotExhausted: boolean;
    orbTrendUpLock: boolean;
    orbTrendDnLock: boolean;
    consecAboveOrb: number;
    consecBelowOrb: number;
    boxHigh: number | null;
    boxLow: number | null;
    boxMid: number | null;
    boxBars: number;
    boxReady: boolean;
    gapPct: number;
    prior2dRet: number | null;
    prior3dRet: number | null;
    regimeLabel: string;
    isWideMode: boolean;
    isGammaLongSqz: boolean;
    isGammaShortCov: boolean;
    calendar: {
      isExpiryDay: boolean;
      isMonthlyExpiry: boolean;
      isHolidayShift: boolean;
      label: string;
    };
    vixStructure: {
      vixLevel: number | null;
      code: 1 | 2 | 3;
      label: string;
      morningVehicle: string;
      setupCVehicle: string;
      debitSpreadWidthPts: string;
    };
    agSignalCode: number;
    agSignalLabel: string;
    agRpMultiplier: number;
    agOrbPct: number;
    agVixStructCode: number;
    agOptHardSL: number | null;
    activeMorning: {
      sleeve: string;
      side: string;
      entryPx: number;
      slPx: number;
      t1Px: number;
      t2Px: number | null;
      t1Hit: boolean;
      beMoved: boolean;
      rpMultiplier: number;
    } | null;
    activeC: {
      sleeve: string;
      side: string;
      entryPx: number;
      slPx: number;
      t1Px: number;
      t1Hit: boolean;
      beMoved: boolean;
      rpMultiplier: number;
    } | null;
    sleeves: SleeveCard[];
    optionGuard: {
      optionType: 'CE' | 'PE' | null;
      optionEntryPx: number | null;
      optionVwap: number | null;
      hardSlPct: number;
      hardSlPx: number | null;
      activeSlPx: number | null;
      optionBeActive: boolean;
      ruleSummary: string;
    };
    eodMinutesToMorningExit: number;
    eodMinutesToHeroZeroExit: number;
  };
}

interface BacktestPayload {
  ok: true;
  symbol: SymbolMode;
  cached: boolean;
  result: {
    frictionPts: number;
    barsAnalyzed: number;
    dateRangeStart: string | null;
    dateRangeEnd: string | null;
    summary: {
      totalLegs: number;
      wins: number;
      losses: number;
      winRatePct: number;
      netEquivPts: number;
      profitFactor: number | null;
      wlRatio: number | null;
      maxDrawdownPts: number;
      returnOverDd: number | null;
    };
    longVsShort: {
      longsNetPts: number;
      longsPF: number | null;
      longsWR: number;
      longsLegs: number;
      shortsNetPts: number;
      shortsPF: number | null;
      shortsWR: number;
      shortsLegs: number;
    };
    bySleeve: Array<{
      sleeve: string;
      legs: number;
      wins: number;
      losses: number;
      winRatePct: number;
      netEquivPts: number;
      profitFactor: number | null;
      avgWinPts: number;
      avgLossPts: number;
    }>;
    equityCurve: Array<{ index: number; dateKey: string; equityPts: number; drawdownPts: number }>;
    trades: Array<{
      dateKey: string;
      sleeve: string;
      side: string;
      leg: string;
      entryPx: number;
      exitPx: number;
      qty: number;
      rpMultiplier: number;
      netEquivPts: number;
      reason: string;
    }>;
    benchmark: {
      label: string;
      frictionPts: number;
      netEquivPts: number;
      profitFactor: number;
      winRatePct: number;
      maxDrawdownPts: number;
      returnOverDd: number;
    } | null;
  };
}

interface ExpiryPaperTrade {
  id: string;
  dateKey: string;
  symbol: string;
  sleeve: 'A' | 'B' | 'E' | 'C';
  side: 'CE' | 'PE';
  direction: 'LONG' | 'SHORT';
  atmStrike: number;
  contractLabel: string;
  expiryDateIst?: string | null;
  lotSize?: number;
  lots?: number;
  qty?: number;
  rpMultiplier: number;
  entrySpotPx: number;
  currentSpotPx: number;
  exitSpotPx: number | null;
  spotPnlPts: number;
  equivPnlPts: number;
  entryOptionPrice?: number | null;
  currentOptionPrice?: number | null;
  exitOptionPrice?: number | null;
  optionGainPct?: number | null;
  priceKind?: 'OPTION' | 'SPOT_ONLY';
  marginRequiredInr?: number | null;
  pnlInr?: number | null;
  entryTimeIst?: string;
  exitTimeIst?: string | null;
  openedAtIso: string;
  closedAtIso: string | null;
  status: 'OPEN' | 'CLOSED';
  exitReason: string | null;
}

interface ExpiryPaperLedgerPayload {
  openCount: number;
  closedCount: number;
  wins: number;
  losses: number;
  winRatePct: number;
  netEquivPts: number;
  dailyMetrics?: {
    today: DailyCapitalMetrics;
    byDay: DailyCapitalMetrics[];
  };
  openTrades: ExpiryPaperTrade[];
  closedTrades: ExpiryPaperTrade[];
}

const STATUS_STYLE: Record<SleeveCard['status'], string> = {
  ACTIVE: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40',
  ARMED: 'bg-cyan-500/20 text-cyan-300 border-cyan-500/40',
  WAITING: 'bg-amber-500/15 text-amber-300 border-amber-500/35',
  BLOCKED: 'bg-rose-500/15 text-rose-300 border-rose-500/35',
  DONE: 'bg-slate-500/20 text-slate-300 border-slate-500/35',
  DISABLED: 'bg-slate-700/30 text-slate-400 border-slate-600/40',
};

export const NiftyExpiryAlphaPanel: React.FC = () => {
  const { hasTier, isOwner } = useSubscription();

  const [symbol, setSymbol] = useState<SymbolMode>('NIFTY');
  const [panelTab, setPanelTab] = useState<PanelTab>('LIVE_HUD');
  const [baseLots, setBaseLots] = useState<number>(1);
  const [gammaOnly, setGammaOnly] = useState<boolean>(false);
  const [holidayMode, setHolidayMode] = useState<boolean>(false);
  const [onlyExpiryDays, setOnlyExpiryDays] = useState<boolean>(true);
  const [optEntryInput, setOptEntryInput] = useState<string>('');
  const [frictionPts, setFrictionPts] = useState<number>(2);

  const [liveData, setLiveData] = useState<LivePayload | null>(null);
  const [liveLoading, setLiveLoading] = useState<boolean>(false);
  const [liveError, setLiveError] = useState<string | null>(null);

  const [btData, setBtData] = useState<BacktestPayload | null>(null);
  const [btLoading, setBtLoading] = useState<boolean>(false);
  const [btError, setBtError] = useState<string | null>(null);

  const [tgStatus, setTgStatus] = useState<string | null>(null);
  const [paperLedger, setPaperLedger] = useState<ExpiryPaperLedgerPayload | null>(null);

  const allowed = hasTier('PRO');

  const fetchPaperLedger = useCallback(async () => {
    if (!allowed) return;
    try {
      const res = await authFetch('/api/nifty-expiry/paper-ledger');
      const json = await res.json();
      if (res.ok && json.ok && json.ledger) {
        setPaperLedger(json.ledger as ExpiryPaperLedgerPayload);
      }
    } catch {
      // silent retry
    }
  }, [allowed]);

  const fetchLive = useCallback(
    async (forceRefresh = false) => {
      if (!allowed) return;
      setLiveLoading(true);
      setLiveError(null);
      try {
        const qs = new URLSearchParams({
          symbol,
          baseLots: String(baseLots),
          gammaOnly: String(gammaOnly),
          holidayMode: String(holidayMode),
          onlyExpiryDays: String(onlyExpiryDays),
          refresh: String(forceRefresh),
        });
        const parsedOpt = Number(optEntryInput);
        if (optEntryInput.trim() && Number.isFinite(parsedOpt) && parsedOpt > 0) {
          qs.set('optionEntryPx', String(parsedOpt));
        }
        const res = await authFetch(`/api/nifty-expiry/live?${qs.toString()}`);
        const json = await res.json();
        if (!res.ok || !json.ok) throw new Error(json.error || `HTTP ${res.status}`);
        setLiveData(json as LivePayload);
      } catch (err) {
        setLiveError(err instanceof Error ? err.message : 'Unable to load Expiry Alpha snapshot');
      } finally {
        setLiveLoading(false);
      }
    },
    [allowed, symbol, baseLots, gammaOnly, holidayMode, onlyExpiryDays, optEntryInput],
  );

  const fetchBacktest = useCallback(
    async (forceRefresh = false) => {
      if (!allowed) return;
      setBtLoading(true);
      setBtError(null);
      try {
        const qs = new URLSearchParams({
          symbol,
          frictionPts: String(frictionPts),
          onlyExpiryDays: String(onlyExpiryDays),
          gammaOnly: String(gammaOnly),
          holidayMode: String(holidayMode),
          refresh: String(forceRefresh),
        });
        const res = await authFetch(`/api/nifty-expiry/backtest?${qs.toString()}`);
        const json = await res.json();
        if (!res.ok || !json.ok) throw new Error(json.error || `HTTP ${res.status}`);
        setBtData(json as BacktestPayload);
      } catch (err) {
        setBtError(err instanceof Error ? err.message : 'Unable to run Expiry Alpha backtest');
      } finally {
        setBtLoading(false);
      }
    },
    [allowed, symbol, frictionPts, onlyExpiryDays, gammaOnly, holidayMode],
  );

  useEffect(() => {
    void fetchLive(false);
    void fetchPaperLedger();
  }, [fetchLive, fetchPaperLedger]);

  useEffect(() => {
    if (panelTab === 'BACKTEST') {
      void fetchBacktest(false);
    }
  }, [panelTab, fetchBacktest]);

  const handleSendTelegram = async () => {
    setTgStatus('Sending...');
    try {
      const res = await authFetch('/api/nifty-expiry/alert-telegram', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ symbol, baseLots, gammaOnly, holidayMode, onlyExpiryDays }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) throw new Error(json.error || 'Failed');
      setTgStatus(`Sent (${json.sent} chat${json.sent === 1 ? '' : 's'})`);
    } catch (err) {
      setTgStatus(`Error: ${err instanceof Error ? err.message : 'Failed'}`);
    }
  };

  const handleExportCsv = () => {
    if (!btData?.result.trades.length) return;
    const headers = ['Date', 'Sleeve', 'Side', 'Leg', 'Entry', 'Exit', 'Qty', 'RP_Mult', 'Net_Equiv_Pts', 'Reason'];
    const rows = btData.result.trades.map((t) =>
      [t.dateKey, t.sleeve, t.side, t.leg, t.entryPx.toFixed(1), t.exitPx.toFixed(1), t.qty, t.rpMultiplier, t.netEquivPts.toFixed(2), `"${t.reason}"`].join(','),
    );
    const csv = [headers.join(','), ...rows].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${symbol}_expiry_alpha_v6_${frictionPts}pt.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const optCalc = useMemo(() => {
    const val = Number(optEntryInput);
    if (!optEntryInput.trim() || !Number.isFinite(val) || val <= 0) return null;
    const beLocked = Boolean(liveData?.snapshot.optionGuard.optionBeActive);
    const hardSl = Number((val * 0.65).toFixed(2));
    return {
      entry: val,
      hardSl,
      activeSl: beLocked ? val : hardSl,
      beLocked,
    };
  }, [optEntryInput, liveData]);

  if (!allowed) {
    return (
      <UpgradeGate
        requiredTier="PRO"
        featureName="NIFTY & SENSEX Expiry Alpha Suite v6.0"
        description="4-sleeve expiry day engine with ORB exhaustion cap, Hybrid Risk-Parity sizing, VIX structure gate, mandatory Option-BE guard, and 5m backtester."
      />
    );
  }

  const snap = liveData?.snapshot;

  return (
    <div className="space-y-3">
      {/* Header Control Bar */}
      <div className="rounded-xl border border-nv-border bg-nv-surface p-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1.5 mr-1">
            <Zap className="w-4 h-4 text-amber-400" />
            <span className="text-sm font-semibold text-nv-text">Expiry Alpha v6.0</span>
          </div>
          <div className="inline-flex rounded-lg border border-nv-border bg-nv-bg p-0.5">
            {(['NIFTY', 'SENSEX'] as SymbolMode[]).map((sym) => (
              <button
                key={sym}
                type="button"
                onClick={() => setSymbol(sym)}
                className={`px-2.5 py-1 text-xs font-medium rounded-md transition ${
                  symbol === sym ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/40' : 'text-nv-muted hover:text-nv-text'
                }`}
              >
                {sym === 'NIFTY' ? 'NIFTY (Tue)' : 'SENSEX (Thu)'}
              </button>
            ))}
          </div>
          <div className="inline-flex rounded-lg border border-nv-border bg-nv-bg p-0.5">
            <button
              type="button"
              onClick={() => setPanelTab('LIVE_HUD')}
              className={`px-2.5 py-1 text-xs font-medium rounded-md flex items-center gap-1 ${
                panelTab === 'LIVE_HUD' ? 'bg-emerald-500/20 text-emerald-300' : 'text-nv-muted hover:text-nv-text'
              }`}
            >
              <Activity className="w-3.5 h-3.5" /> Live HUD
            </button>
            <button
              type="button"
              onClick={() => setPanelTab('BACKTEST')}
              className={`px-2.5 py-1 text-xs font-medium rounded-md flex items-center gap-1 ${
                panelTab === 'BACKTEST' ? 'bg-purple-500/20 text-purple-300' : 'text-nv-muted hover:text-nv-text'
              }`}
            >
              <BarChart3 className="w-3.5 h-3.5" /> Backtest & Benchmarks
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <label className="flex items-center gap-1 text-nv-muted">
            Base Lots:
            <input
              type="number"
              min={1}
              max={100}
              value={baseLots}
              onChange={(e) => setBaseLots(Math.max(1, Number(e.target.value) || 1))}
              className="w-14 rounded-md border border-nv-border bg-nv-bg px-1.5 py-1 text-nv-text text-xs"
            />
          </label>
          <label className="inline-flex items-center gap-1 cursor-pointer text-nv-muted">
            <input type="checkbox" checked={onlyExpiryDays} onChange={(e) => setOnlyExpiryDays(e.target.checked)} />
            Expiry Only
          </label>
          <label className="inline-flex items-center gap-1 cursor-pointer text-nv-muted">
            <input type="checkbox" checked={gammaOnly} onChange={(e) => setGammaOnly(e.target.checked)} />
            Gamma-Only
          </label>
          <label className="inline-flex items-center gap-1 cursor-pointer text-nv-muted">
            <input type="checkbox" checked={holidayMode} onChange={(e) => setHolidayMode(e.target.checked)} />
            Holiday Wide
          </label>
          <button
            type="button"
            onClick={() => (panelTab === 'LIVE_HUD' ? void fetchLive(true) : void fetchBacktest(true))}
            className="inline-flex items-center gap-1 rounded-md border border-nv-border bg-nv-bg px-2.5 py-1 text-nv-text hover:bg-nv-surface"
          >
            {(liveLoading || btLoading) ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
            Refresh
          </button>
          {isOwner && (
            <button
              type="button"
              onClick={() => void handleSendTelegram()}
              className="inline-flex items-center gap-1 rounded-md border border-cyan-500/40 bg-cyan-500/15 px-2.5 py-1 text-cyan-300 hover:bg-cyan-500/25"
            >
              <Send className="w-3.5 h-3.5" /> Telegram Card
            </button>
          )}
          {tgStatus && <span className="text-[11px] text-cyan-300">{tgStatus}</span>}
        </div>
      </div>

      {panelTab === 'LIVE_HUD' && (
        <>
          {liveError && (
            <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
              {liveError}
            </div>
          )}

          {snap && (
            <>
              {/* Status Strip */}
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className={`px-2 py-0.5 rounded-full border font-medium ${snap.calendar.isExpiryDay ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40' : 'bg-slate-700/30 text-slate-300 border-slate-600/40'}`}>
                  {snap.calendar.label}
                </span>
                {snap.calendar.isMonthlyExpiry && (
                  <span className="px-2 py-0.5 rounded-full border bg-amber-500/20 text-amber-300 border-amber-500/40 font-medium">
                    Monthly +0.25x Boost
                  </span>
                )}
                {snap.isWideMode && (
                  <span className="px-2 py-0.5 rounded-full border bg-purple-500/20 text-purple-300 border-purple-500/40 font-medium">
                    Wide Mode (SL 95p / T1 120p)
                  </span>
                )}
                {liveData?.giftContext && (
                  <span
                    title={liveData.giftContext.expiryCaution}
                    className={`px-2 py-0.5 rounded-full border font-mono text-[10.5px] font-medium ${
                      liveData.giftContext.extremeGapWarning
                        ? 'bg-rose-500/20 text-rose-700 dark:text-rose-300 border-rose-500/40'
                        : 'bg-sky-500/15 text-sky-800 dark:text-sky-300 border-sky-500/35'
                    }`}
                  >
                    GIFT [{liveData.giftContext.source}] {liveData.giftContext.trueGapPts >= 0 ? '+' : ''}
                    {liveData.giftContext.trueGapPts}p · {liveData.giftContext.gapClass} · {liveData.giftContext.divergenceLabel}
                  </span>
                )}
                <span className="ml-auto text-nv-muted">
                  Spot: <strong className="text-nv-text">{snap.spotPrice.toFixed(1)}</strong> · TWAP: <strong className="text-nv-text">{snap.twap.toFixed(1)}</strong> · 9 EMA: <strong className="text-nv-text">{snap.ema9.toFixed(1)}</strong> · Bars: {liveData?.barsUsed ?? 0}
                </span>
              </div>

              {/* 6-Row Alpha HUD (mirrors Expiry Spot v6.0) */}
              <div className="rounded-xl border border-nv-border bg-nv-surface overflow-hidden">
                <div className="px-3 py-2 border-b border-nv-border flex items-center justify-between bg-nv-bg/50">
                  <span className="text-xs font-semibold text-nv-text">6-Row Expiry Alpha HUD (Spot v6.0 + Option Exec v5.0)</span>
                  <span className="text-[11px] font-mono text-cyan-300">
                    AG_SignalCode={snap.agSignalCode} · AG_RP_Multiplier={snap.agRpMultiplier}x
                  </span>
                </div>
                <div className="divide-y divide-nv-border/60 text-xs">
                  <div className="grid grid-cols-1 md:grid-cols-12 px-3 py-2 gap-2">
                    <span className="md:col-span-3 font-medium text-nv-muted">1. Regime & Prior 2D/3D</span>
                    <span className="md:col-span-9 text-nv-text">
                      <strong>{snap.regimeLabel}</strong> · Gap: {snap.gapPct >= 0 ? '+' : ''}{snap.gapPct.toFixed(2)}% · Prior 2D: {snap.prior2dRet !== null ? `${snap.prior2dRet >= 0 ? '+' : ''}${snap.prior2dRet.toFixed(2)}%` : 'N/A'} · Prior 3D: {snap.prior3dRet !== null ? `${snap.prior3dRet >= 0 ? '+' : ''}${snap.prior3dRet.toFixed(2)}%` : 'N/A'}
                    </span>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-12 px-3 py-2 gap-2">
                    <span className="md:col-span-3 font-medium text-nv-muted">2. 09:15–09:30 ORB Cap</span>
                    <span className="md:col-span-9 flex flex-wrap items-center gap-2">
                      <span className={`font-semibold ${snap.orbNotExhausted ? 'text-emerald-300' : 'text-rose-300'}`}>
                        {snap.orbRangePct.toFixed(2)}% ({snap.orbNotExhausted ? 'OK ≤ 0.65%' : 'EXHAUSTED > 0.65% — AM A/B Disabled'})
                      </span>
                      <span className="text-nv-muted">
                        ORB: {snap.orbLow?.toFixed(1) ?? '—'} – {snap.orbHigh?.toFixed(1) ?? '—'}
                      </span>
                    </span>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-12 px-3 py-2 gap-2">
                    <span className="md:col-span-3 font-medium text-nv-muted">3. ORB Trend Lock (Kill Sw)</span>
                    <span className="md:col-span-9 text-nv-text">
                      {snap.orbTrendUpLock ? (
                        <span className="text-amber-300 font-semibold">UP LOCK (3+ bars above ORB High · Setup A blocked)</span>
                      ) : snap.orbTrendDnLock ? (
                        <span className="text-rose-300 font-semibold">DOWN LOCK (3+ bars below ORB Low · Setup B blocked / E armed)</span>
                      ) : (
                        <span className="text-nv-muted">NEUTRAL (Above: {snap.consecAboveOrb}/3 · Below: {snap.consecBelowOrb}/3)</span>
                      )}
                    </span>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-12 px-3 py-2 gap-2">
                    <span className="md:col-span-3 font-medium text-nv-muted">4. VIX Structure Gate</span>
                    <span className="md:col-span-9 flex flex-wrap items-center gap-2">
                      <span className="px-1.5 py-0.5 rounded bg-cyan-500/15 text-cyan-300 border border-cyan-500/30 font-mono text-[11px]">
                        VIX {snap.vixStructure.vixLevel ?? 'N/A'} (Code {snap.agVixStructCode})
                      </span>
                      <span className="text-nv-text font-medium">{snap.vixStructure.label}</span>
                      <span className="text-nv-muted">
                        AM: {snap.vixStructure.morningVehicle} · Setup C: {snap.vixStructure.setupCVehicle}
                      </span>
                    </span>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-12 px-3 py-2 gap-2">
                    <span className="md:col-span-3 font-medium text-nv-muted">5. Active Signal & Box</span>
                    <span className="md:col-span-9 text-nv-text">
                      <strong>{snap.agSignalLabel}</strong> · Midday Box: {snap.boxReady ? `${snap.boxLow?.toFixed(1)}–${snap.boxHigh?.toFixed(1)} (${snap.boxBars} bars, READY)` : `Coiling (${snap.boxBars}/6 bars)`}
                    </span>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-12 px-3 py-2 gap-2 items-center">
                    <span className="md:col-span-3 font-medium text-nv-muted">6. Option-BE & EOD Guard</span>
                    <span className="md:col-span-9 flex flex-wrap items-center gap-2">
                      {snap.optionGuard.optionBeActive ? (
                        <span className="inline-flex items-center gap-1 text-emerald-300 font-semibold">
                          <ShieldCheck className="w-3.5 h-3.5" /> OPTION-BE LOCKED
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-amber-300 font-medium">
                          <ShieldAlert className="w-3.5 h-3.5" /> -35% Hard Option SL
                        </span>
                      )}
                      <span className="text-nv-muted">
                        Flat Morning (14:45): {snap.eodMinutesToMorningExit}m · Flat Setup C (15:15): {snap.eodMinutesToHeroZeroExit}m
                      </span>
                    </span>
                  </div>
                </div>
              </div>

              {/* 4-Sleeve Playbook Grid */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                {snap.sleeves.map((s) => (
                  <div key={s.sleeve} className="rounded-xl border border-nv-border bg-nv-surface p-3 flex flex-col justify-between gap-2">
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-bold text-nv-text">
                          Setup {s.sleeve} · {s.side}
                        </span>
                        <span className={`px-1.5 py-0.5 text-[10px] font-semibold rounded border ${STATUS_STYLE[s.status]}`}>
                          {s.status}
                        </span>
                      </div>
                      <div className="text-[11px] font-medium text-nv-text">{s.name}</div>
                      <div className="text-[11px] text-nv-muted">{s.windowLabel} IST · Flat {s.eodExitLabel}</div>
                      <div className="text-[11px] text-nv-muted leading-snug">{s.reason}</div>
                    </div>
                    <div className="pt-2 border-t border-nv-border/60 grid grid-cols-2 gap-1 text-[11px]">
                      <div>
                        <div className="text-nv-muted">Sizing</div>
                        <div className="font-semibold text-cyan-300">{s.rpMultiplier}x ({s.recommendedLots} lot{s.recommendedLots === 1 ? '' : 's'})</div>
                      </div>
                      <div>
                        <div className="text-nv-muted">SL / T1 / T2</div>
                        <div className="font-semibold text-nv-text">{s.estimatedSlPts} / {s.t1Pts}{s.t2Pts ? ` / ${s.t2Pts}` : ''}p</div>
                      </div>
                      <div className="col-span-2 text-nv-muted">
                        Trail: <span className="text-nv-text">{s.trailMode}</span>
                      </div>
                    </div>
                  </div>
                ))}
              </div>

              {/* Mandatory Option-BE & -35% Hard SL Calculator */}
              <div className="rounded-xl border border-nv-border bg-nv-surface p-3 flex flex-wrap items-center justify-between gap-3 text-xs">
                <div className="flex items-center gap-2">
                  <ShieldAlert className="w-4 h-4 text-amber-400" />
                  <div>
                    <div className="font-semibold text-nv-text">Companion CE/PE Option-BE Calculator (v5.0)</div>
                    <div className="text-[11px] text-nv-muted">{snap.optionGuard.ruleSummary}</div>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  <label className="flex items-center gap-1.5 text-nv-muted">
                    Option Entry ₹
                    <input
                      type="number"
                      min={1}
                      placeholder="e.g. 140"
                      value={optEntryInput}
                      onChange={(e) => setOptEntryInput(e.target.value)}
                      className="w-24 rounded-md border border-nv-border bg-nv-bg px-2 py-1 text-nv-text"
                    />
                  </label>
                  {optCalc && (
                    <div className="flex items-center gap-3 font-mono text-[11px]">
                      <span className="text-rose-300">-35% Hard SL: <strong>₹{optCalc.hardSl.toFixed(2)}</strong></span>
                      <span className="text-emerald-300">Option-BE SL: <strong>₹{optCalc.entry.toFixed(2)}</strong></span>
                    </div>
                  )}
                </div>
              </div>

              {/* Live Paper Trades Ledger & Daily Capital Summary */}
              {paperLedger && (() => {
                const allTrades = [...paperLedger.openTrades, ...paperLedger.closedTrades];
                const summaryMetrics =
                  paperLedger.dailyMetrics?.today && paperLedger.dailyMetrics.today.tradesCount > 0
                    ? paperLedger.dailyMetrics.today
                    : paperLedger.dailyMetrics?.byDay?.[0] ?? null;
                const cumulMap = computeRunningCumulativePnlMap(
                  allTrades.map((t) => ({
                    id: t.id,
                    dateIst: t.dateKey,
                    status: t.status,
                    openedAtIso: t.openedAtIso,
                    closedAtIso: t.closedAtIso,
                    entryTimeIst: t.entryTimeIst,
                    exitTimeIst: t.exitTimeIst,
                    marginRequiredInr: t.marginRequiredInr ?? null,
                    pnlInr: t.pnlInr ?? null,
                    gainPct: t.optionGainPct ?? null,
                    isSpotFallback: t.priceKind !== 'OPTION',
                  })),
                );
                return (
                  <div className="space-y-2.5">
                    <DailyCapitalSummaryStrip
                      metrics={summaryMetrics}
                      title={
                        summaryMetrics
                          ? `Expiry Alpha Paper Trades Summary (${summaryMetrics.dateIst})`
                          : 'Expiry Alpha Paper Trades Summary'
                      }
                      extraRight={
                        <span className="font-mono text-[10.5px] text-nv-ink-muted">
                          WR: <strong className="text-nv-ink">{paperLedger.winRatePct}%</strong> · Net Eq:{' '}
                          <strong className={paperLedger.netEquivPts >= 0 ? 'text-nv-positive' : 'text-nv-negative'}>
                            {paperLedger.netEquivPts >= 0 ? '+' : ''}
                            {paperLedger.netEquivPts} pts
                          </strong>
                        </span>
                      }
                    />
                    <div className="rounded-xl border border-nv-border bg-nv-surface overflow-x-auto">
                      <div className="px-3 py-2 border-b border-nv-border flex items-center justify-between text-xs">
                        <span className="font-bold text-nv-ink">
                          Paper Trades Ledger ({allTrades.length})
                        </span>
                        <button
                          type="button"
                          onClick={() => void fetchPaperLedger()}
                          className="text-[10.5px] text-nv-accent hover:underline cursor-pointer"
                        >
                          Refresh Ledger
                        </button>
                      </div>
                      <table className="w-full text-[11px] whitespace-nowrap font-mono tabular-nums">
                        <thead className="bg-nv-canvas text-nv-ink-muted border-b border-nv-border text-[10px] uppercase">
                          <tr>
                            <th className="px-2.5 py-1.5 text-left">Contract</th>
                            <th className="px-2 py-1.5 text-center">Sleeve</th>
                            <th className="px-2 py-1.5 text-left">Entry (₹ / Spot · IST)</th>
                            <th className="px-2 py-1.5 text-left">Exit / LTP (₹ / Spot · IST)</th>
                            <th className="px-2 py-1.5 text-right">Qty / Lots</th>
                            <th className="px-2 py-1.5 text-right">Margin</th>
                            <th className="px-2 py-1.5 text-right">P&amp;L (₹ / % / Eq)</th>
                            <th className="px-2 py-1.5 text-right">Cumul. ₹</th>
                            <th className="px-2.5 py-1.5 text-center">Status</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-nv-border/50">
                          {allTrades.length === 0 ? (
                            <tr>
                              <td colSpan={9} className="px-3 py-5 text-center text-nv-ink-muted font-sans">
                                No Expiry Alpha paper trades logged yet. Triggers automatically on NSE expiry days (09:16–15:25 IST).
                              </td>
                            </tr>
                          ) : (
                            allTrades.map((t) => {
                              const isOpt = t.priceKind === 'OPTION' && typeof t.entryOptionPrice === 'number';
                              const entryTime = t.entryTimeIst ?? formatIstParts(t.openedAtIso)?.timeIst ?? '—';
                              const exitTime =
                                t.status === 'CLOSED'
                                  ? (t.exitTimeIst ?? formatIstParts(t.closedAtIso)?.timeIst ?? '—')
                                  : 'LIVE';
                              const exitOpt = t.status === 'CLOSED' ? t.exitOptionPrice : t.currentOptionPrice;
                              const exitSpot = t.status === 'CLOSED' ? (t.exitSpotPx ?? t.currentSpotPx) : t.currentSpotPx;
                              const cumul = cumulMap[t.id] ?? 0;
                              return (
                                <tr key={t.id}>
                                  <td className="px-2.5 py-1.5">
                                    <div className="font-bold text-nv-ink">
                                      {t.contractLabel}
                                      {!isOpt && (
                                        <span className="ml-1 px-1 rounded border border-nv-warn/40 bg-nv-warn/15 text-[9px] text-nv-warn">
                                          Spot-Only
                                        </span>
                                      )}
                                    </div>
                                    <div className="text-[9.5px] text-nv-ink-subtle">{t.dateKey}</div>
                                  </td>
                                  <td className="px-2 py-1.5 text-center text-nv-ink-2">
                                    Setup {t.sleeve} ({t.rpMultiplier}x)
                                  </td>
                                  <td className="px-2 py-1.5">
                                    <div className="font-bold text-nv-ink">
                                      {isOpt ? `₹${t.entryOptionPrice!.toFixed(2)}` : `Spot ${t.entrySpotPx}`}
                                    </div>
                                    <div className="text-[9.5px] text-nv-ink-subtle">{entryTime}</div>
                                  </td>
                                  <td className="px-2 py-1.5">
                                    <div className="font-bold text-nv-ink">
                                      {isOpt && exitOpt != null ? `₹${exitOpt.toFixed(2)}` : `Spot ${exitSpot}`}
                                    </div>
                                    <div className="text-[9.5px] text-nv-ink-subtle">{exitTime}</div>
                                  </td>
                                  <td className="px-2 py-1.5 text-right text-nv-ink-2">
                                    {t.qty ?? '—'} ({t.lots ?? '—'}L)
                                  </td>
                                  <td className="px-2 py-1.5 text-right font-semibold text-nv-ink">
                                    {isOpt ? formatInr(t.marginRequiredInr) : '—'}
                                  </td>
                                  <td className="px-2 py-1.5 text-right">
                                    <div className={`font-bold ${t.equivPnlPts >= 0 ? 'text-nv-positive' : 'text-nv-negative'}`}>
                                      {isOpt ? formatInr(t.pnlInr, true) : `${t.equivPnlPts >= 0 ? '+' : ''}${t.equivPnlPts} eq`}
                                    </div>
                                    <div className={`text-[9.5px] ${t.equivPnlPts >= 0 ? 'text-nv-positive' : 'text-nv-negative'}`}>
                                      {isOpt && t.optionGainPct != null
                                        ? `${t.optionGainPct >= 0 ? '+' : ''}${t.optionGainPct.toFixed(2)}% · `
                                        : ''}
                                      {t.spotPnlPts >= 0 ? '+' : ''}
                                      {t.spotPnlPts} spot pts
                                    </div>
                                  </td>
                                  <td className={`px-2 py-1.5 text-right font-bold ${cumul >= 0 ? 'text-nv-positive' : 'text-nv-negative'}`}>
                                    {isOpt ? formatInr(cumul, true) : '—'}
                                  </td>
                                  <td className="px-2.5 py-1.5 text-center text-[10px] text-nv-ink-muted">
                                    {t.status === 'OPEN' ? 'OPEN' : t.exitReason ?? 'CLOSED'}
                                  </td>
                                </tr>
                              );
                            })
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>
                );
              })()}
            </>
          )}
        </>
      )}

      {panelTab === 'BACKTEST' && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2">
              <span className="text-nv-muted">Round-Trip Friction:</span>
              {[0, 2, 3].map((f) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => setFrictionPts(f)}
                  className={`px-2.5 py-1 rounded-md border font-medium ${
                    frictionPts === f ? 'bg-purple-500/20 text-purple-300 border-purple-500/40' : 'border-nv-border text-nv-muted hover:text-nv-text'
                  }`}
                >
                  {f} pt{f === 1 ? '' : 's'}
                </button>
              ))}
            </div>
            {btData?.result.trades.length ? (
              <button
                type="button"
                onClick={handleExportCsv}
                className="inline-flex items-center gap-1 rounded-md border border-nv-border bg-nv-surface px-2.5 py-1 text-nv-text hover:bg-nv-bg"
              >
                <Download className="w-3.5 h-3.5" /> Export CSV
              </button>
            ) : null}
          </div>

          {btError && (
            <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
              {btError}
            </div>
          )}

          {btData && (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 text-xs">
                {[
                  { label: 'Net Equiv Pts', value: `${btData.result.summary.netEquivPts >= 0 ? '+' : ''}${btData.result.summary.netEquivPts}`, accent: btData.result.summary.netEquivPts >= 0 ? 'text-emerald-300' : 'text-rose-300' },
                  { label: 'Profit Factor', value: btData.result.summary.profitFactor ?? '—', accent: 'text-cyan-300' },
                  { label: 'Win Rate (Legs)', value: `${btData.result.summary.winRatePct}%`, accent: 'text-nv-text' },
                  { label: 'Max Drawdown', value: `${btData.result.summary.maxDrawdownPts}p`, accent: 'text-rose-300' },
                  { label: 'Longs (B CE)', value: `${btData.result.longVsShort.longsNetPts >= 0 ? '+' : ''}${btData.result.longVsShort.longsNetPts}`, accent: 'text-emerald-300' },
                  { label: 'Shorts (A+C+E)', value: `${btData.result.longVsShort.shortsNetPts >= 0 ? '+' : ''}${btData.result.longVsShort.shortsNetPts}`, accent: 'text-amber-300' },
                ].map((k) => (
                  <div key={k.label} className="rounded-xl border border-nv-border bg-nv-surface p-2.5">
                    <div className="text-[11px] text-nv-muted">{k.label}</div>
                    <div className={`text-sm font-bold ${k.accent}`}>{k.value}</div>
                  </div>
                ))}
              </div>

              {btData.result.benchmark && (
                <div className="rounded-lg border border-cyan-500/30 bg-cyan-500/10 px-3 py-2 text-[11px] text-cyan-200 flex flex-wrap items-center justify-between gap-2">
                  <span>
                    <strong>{btData.result.benchmark.label} Reference (2-Yr TV Deep Backtest):</strong> Net +{btData.result.benchmark.netEquivPts} pts · PF {btData.result.benchmark.profitFactor} · WR {btData.result.benchmark.winRatePct}% · DD {btData.result.benchmark.maxDrawdownPts} pts · Ret/DD {btData.result.benchmark.returnOverDd}x
                  </span>
                  <span className="text-cyan-300/80">Local window: {btData.result.dateRangeStart ?? '—'} → {btData.result.dateRangeEnd ?? '—'} ({btData.result.barsAnalyzed} 5m bars)</span>
                </div>
              )}

              {/* Equity Curve */}
              <div className="rounded-xl border border-nv-border bg-nv-surface p-3">
                <div className="text-xs font-semibold text-nv-text mb-2">Cumulative Equity Curve (1x-Equivalent Spot Points)</div>
                {btData.result.equityCurve.length > 0 ? (
                  <div className="h-52">
                    <ResponsiveContainer width="100%" height="100%">
                      <AreaChart data={btData.result.equityCurve}>
                        <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.12)" />
                        <XAxis dataKey="dateKey" tick={{ fontSize: 10, fill: '#94a3b8' }} minTickGap={24} />
                        <YAxis tick={{ fontSize: 10, fill: '#94a3b8' }} />
                        <ReferenceLine y={0} stroke="rgba(148,163,184,0.35)" />
                        <Tooltip contentStyle={{ background: '#0f172a', border: '1px solid #334155', fontSize: 11 }} />
                        <Area type="monotone" dataKey="equityPts" stroke="#22d3ee" fill="rgba(34,211,238,0.18)" strokeWidth={2} />
                      </AreaChart>
                    </ResponsiveContainer>
                  </div>
                ) : (
                  <div className="h-32 flex items-center justify-center text-xs text-nv-muted">
                    No closed expiry trades in the current cached 5m window ({btData.result.barsAnalyzed} bars). Try toggling &ldquo;Expiry Only&rdquo; off to preview all sessions.
                  </div>
                )}
              </div>

              {/* Per-Sleeve Table */}
              <div className="rounded-xl border border-nv-border bg-nv-surface overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="bg-nv-bg/60 text-nv-muted border-b border-nv-border">
                    <tr>
                      <th className="text-left px-3 py-2">Sleeve</th>
                      <th className="text-right px-3 py-2">Legs</th>
                      <th className="text-right px-3 py-2">W / L</th>
                      <th className="text-right px-3 py-2">Win Rate</th>
                      <th className="text-right px-3 py-2">Profit Factor</th>
                      <th className="text-right px-3 py-2">Net Equiv Pts</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-nv-border/50">
                    {btData.result.bySleeve.map((row) => (
                      <tr key={row.sleeve}>
                        <td className="px-3 py-2 font-semibold text-nv-text">Setup {row.sleeve}</td>
                        <td className="px-3 py-2 text-right text-nv-text">{row.legs}</td>
                        <td className="px-3 py-2 text-right text-nv-muted">{row.wins} / {row.losses}</td>
                        <td className="px-3 py-2 text-right text-nv-text">{row.winRatePct}%</td>
                        <td className="px-3 py-2 text-right text-cyan-300">{row.profitFactor ?? '—'}</td>
                        <td className={`px-3 py-2 text-right font-semibold ${row.netEquivPts >= 0 ? 'text-emerald-300' : 'text-rose-300'}`}>
                          {row.netEquivPts >= 0 ? '+' : ''}{row.netEquivPts}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
};
