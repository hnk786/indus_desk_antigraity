import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  BarChart3,
  Layers,
  Loader2,
  RefreshCw,
  Search,
  Send,
  ShieldCheck,
  SlidersHorizontal,
  TrendingUp,
} from 'lucide-react';
import {
  Bar,
  CartesianGrid,
  Cell,
  ComposedChart,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { useSubscription } from '../../hooks/useSubscription';
import { authFetch } from '../../lib/authFetch';
import type { Suite5AnalysisResult, Suite5TfRow, Suite5TimeframeKey } from '../../indicators/suite5/types';
import { Suite5ScannerPanel } from './Suite5ScannerPanel';

const INTERVAL_OPTIONS = [
  { id: '5m', label: '5m' },
  { id: '15m', label: '15m' },
  { id: '1h', label: '1H' },
  { id: '4h', label: '4H' },
  { id: '1d', label: '1D' },
  { id: '1wk', label: '1W' },
];

const HTF_OVERLAY_OPTIONS: Array<{ id: 'None' | Suite5TimeframeKey; label: string }> = [
  { id: 'None', label: 'None' },
  { id: 'M', label: '1M' },
  { id: 'W', label: '1W' },
  { id: 'D', label: '1D' },
  { id: '240', label: '4H' },
  { id: '60', label: '1H' },
  { id: '15', label: '15m' },
  { id: '5', label: '5m' },
];

const QUICK_SYMBOLS = ['NIFTY 50', 'BANKNIFTY', 'RELIANCE', 'HDFCBANK', 'TCS', 'INFY', 'SBIN', 'ICICIBANK'];

function coBadge(r: Suite5TfRow): string {
  if (r.preX) return 'bg-amber-500/20 text-amber-300 border border-amber-500/40';
  if (r.co === 'PCO') return 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40';
  if (r.co === 'NCO') return 'bg-rose-500/20 text-rose-300 border border-rose-500/40';
  return 'text-nv-muted';
}

function sqBadge(sq: number): string {
  if (sq >= 8) return 'bg-emerald-500/25 text-emerald-200';
  if (sq >= 6) return 'bg-cyan-500/20 text-cyan-200';
  if (sq >= 4) return 'bg-amber-500/20 text-amber-200';
  return 'bg-rose-500/20 text-rose-200';
}

function rsiBadge(r: number | null, rising: boolean): string {
  if (r === null) return '';
  if (r > 60 && rising) return 'bg-emerald-600/25 text-emerald-200';
  if (r > 60 && !rising) return 'bg-purple-600/25 text-purple-200';
  if (r < 40 && !rising) return 'bg-rose-600/25 text-rose-200';
  if (r < 40 && rising) return 'bg-cyan-600/25 text-cyan-200';
  return rising ? 'bg-emerald-500/10 text-emerald-300' : 'bg-amber-500/10 text-amber-300';
}

function adxBadge(adx: number | null, rising: boolean): string {
  if (adx === null) return '';
  if (adx >= 25 && rising) return 'bg-emerald-500/20 text-emerald-200';
  if (adx >= 25 && !rising) return 'bg-amber-500/20 text-amber-200';
  return 'text-nv-muted';
}

function fibBadge(zone: number, dir: -1 | 1): string {
  if (zone === 2 || zone === 3) {
    return dir === 1 ? 'bg-emerald-500/25 text-emerald-200 font-semibold' : 'bg-rose-500/25 text-rose-200 font-semibold';
  }
  if (zone === 0 || zone === 1) return dir === 1 ? 'bg-emerald-500/10 text-emerald-300' : 'bg-rose-500/10 text-rose-300';
  if (zone === 4 || zone === 5) return 'bg-amber-500/15 text-amber-300';
  return 'bg-purple-500/20 text-purple-300';
}

export const Suite5Dashboard: React.FC<{ initialSymbol?: string }> = ({ initialSymbol = 'NIFTY 50' }) => {
  const { isOwner } = useSubscription();

  const [viewMode, setViewMode] = useState<'WORKSTATION' | 'SCANNER'>('WORKSTATION');
  const [symbolInput, setSymbolInput] = useState(initialSymbol);
  const [symbol, setSymbol] = useState(initialSymbol);
  const [interval, setInterval] = useState('1d');
  const [compactMode, setCompactMode] = useState(false);
  const [rtMtf, setRtMtf] = useState(false);
  const [pnUsePct, setPnUsePct] = useState(true);
  const [pnOvSel, setPnOvSel] = useState<'None' | Suite5TimeframeKey>('None');
  const [sessFilter, setSessFilter] = useState(false);
  const [eodExit, setEodExit] = useState(false);
  const [acctSize, setAcctSize] = useState(100000);
  const [riskPct, setRiskPct] = useState(1.0);
  const [lotSize, setLotSize] = useState(1);

  // Settings & Quality Gate Drawer
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [fastLen, setFastLen] = useState(12);
  const [slowLen, setSlowLen] = useState(26);
  const [signalLen, setSignalLen] = useState(9);
  const [minGrade, setMinGrade] = useState<'Off' | 'B' | 'A'>('Off');
  const [regimeMode, setRegimeMode] = useState<'Off' | 'Block RANGE' | 'Block RANGE + VOLATILE'>('Off');
  const [fibGate, setFibGate] = useState<'Off' | 'Golden (38.2-61.8)' | 'Wide (23.6-78.6)'>('Off');
  const [snGate, setSnGate] = useState<'Off' | 'Block counter-sentiment' | 'Only with sentiment'>('Off');
  const [macdFilterMode, setMacdFilterMode] = useState<'Strict (3/3)' | 'Relaxed (2/3)'>('Strict (3/3)');
  const [beAfterT1, setBeAfterT1] = useState(true);
  const [trailStop, setTrailStop] = useState(true);
  const [partialPct, setPartialPct] = useState(50);

  // Overlay toggles
  const [showEmas, setShowEmas] = useState(true);
  const [showFibs, setShowFibs] = useState(true);
  const [showTargets, setShowTargets] = useState(true);
  const [showMarkers, setShowMarkers] = useState(true);

  const [data, setData] = useState<Suite5AnalysisResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tgStatus, setTgStatus] = useState<string | null>(null);

  const fetchAnalysis = useCallback(
    async (forceRefresh = false) => {
      setLoading(true);
      setError(null);
      try {
        const qs = new URLSearchParams({
          symbol,
          interval,
          rtMtf: String(rtMtf),
          pnUsePct: String(pnUsePct),
          pnOvSel,
          acctSize: String(acctSize),
          riskPct: String(riskPct),
          lotSize: String(lotSize),
          sessFilter: String(sessFilter),
          eodExit: String(eodExit),
          fastLen: String(fastLen),
          slowLen: String(slowLen),
          signalLen: String(signalLen),
          minGrade,
          regimeMode,
          fibGate,
          snGate,
          macdFilterMode,
          beAfterT1: String(beAfterT1),
          trailStop: String(trailStop),
          partialPct: String(partialPct),
          refresh: String(forceRefresh),
        });
        const res = await authFetch(`/api/suite5/analyze?${qs.toString()}`);
        const json = await res.json();
        if (!res.ok || !json.ok) throw new Error(json.error || `HTTP ${res.status}`);
        setData(json.data as Suite5AnalysisResult);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to load MACD MTF Suite 5');
      } finally {
        setLoading(false);
      }
    },
    [
      symbol, interval, rtMtf, pnUsePct, pnOvSel, acctSize, riskPct, lotSize,
      sessFilter, eodExit, fastLen, slowLen, signalLen, minGrade, regimeMode,
      fibGate, snGate, macdFilterMode, beAfterT1, trailStop, partialPct,
    ],
  );

  useEffect(() => {
    void fetchAnalysis(false);
  }, [fetchAnalysis]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = symbolInput.trim().toUpperCase();
    if (cleaned) setSymbol(cleaned);
  };

  const handleSendTelegram = async () => {
    if (!data) return;
    setTgStatus('Sending...');
    try {
      const res = await authFetch('/api/suite5/alert-telegram', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ snapshot: data }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) throw new Error(json.error || 'Failed');
      setTgStatus(`Sent (${json.sent})`);
    } catch (err) {
      setTgStatus(`Error: ${err instanceof Error ? err.message : 'Failed'}`);
    }
  };

  const renderMacdDot = (props: { cx?: number; cy?: number; payload?: { cross?: string | null; fade?: number; divCode?: number } }) => {
    if (!showMarkers || props.cx === undefined || props.cy === undefined || !props.payload) return null;
    const { cross, fade, divCode } = props.payload;
    if (cross === 'PCO') return <circle cx={props.cx} cy={props.cy} r={3.5} fill="#10b981" stroke="#0f172a" strokeWidth={1} />;
    if (cross === 'NCO') return <circle cx={props.cx} cy={props.cy} r={3.5} fill="#f43f5e" stroke="#0f172a" strokeWidth={1} />;
    if (divCode && divCode !== 0) {
      return <circle cx={props.cx} cy={props.cy} r={4} fill={divCode > 0 ? '#22d3ee' : '#fb923c'} stroke="#fff" strokeWidth={1} />;
    }
    if (fade && fade !== 0) {
      return <rect x={props.cx - 2.2} y={props.cy - 2.2} width={4.4} height={4.4} transform={`rotate(45 ${props.cx} ${props.cy})`} fill={fade === 1 ? '#f59e0b' : '#38bdf8'} />;
    }
    return null;
  };

  const goldenFibs = data?.chartFibLevels.filter((f) => f.isGolden) ?? [];

  return (
    <div className="space-y-3">
      {/* Control Header */}
      <div className="rounded-xl border border-nv-border bg-nv-surface p-3 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <Activity className="w-4 h-4 text-cyan-400" />
            <span className="text-sm font-semibold text-nv-text">MACD MTF + EMA · SUITE 5 (7-TF)</span>
            <div className="inline-flex rounded-lg border border-nv-border bg-nv-bg p-0.5 text-[11px]">
              <button
                type="button"
                onClick={() => setViewMode('WORKSTATION')}
                className={`px-2.5 py-0.5 rounded font-medium ${viewMode === 'WORKSTATION' ? 'bg-cyan-500/20 text-cyan-300' : 'text-nv-muted hover:text-nv-text'}`}
              >
                Workstation
              </button>
              <button
                type="button"
                onClick={() => setViewMode('SCANNER')}
                className={`px-2.5 py-0.5 rounded font-medium ${viewMode === 'SCANNER' ? 'bg-purple-500/20 text-purple-300' : 'text-nv-muted hover:text-nv-text'}`}
              >
                Batch Scanner (0 API)
              </button>
            </div>
            <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border ${rtMtf ? 'bg-amber-500/15 text-amber-300 border-amber-500/35' : 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35'}`}>
              {rtMtf ? 'Real-Time HTF' : 'Non-Repainting'}
            </span>
          </div>

          {viewMode === 'WORKSTATION' && (
            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              <form onSubmit={handleSubmit} className="flex items-center gap-1">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-nv-muted absolute left-2 top-1.5" />
                  <input
                    value={symbolInput}
                    onChange={(e) => setSymbolInput(e.target.value)}
                    placeholder="Ticker"
                    className="pl-7 pr-2 py-1 w-32 rounded-md border border-nv-border bg-nv-bg text-nv-text text-xs"
                  />
                </div>
                <button type="submit" className="px-2.5 py-1 rounded-md bg-cyan-500/20 text-cyan-300 border border-cyan-500/40 font-medium">
                  Load
                </button>
              </form>
              <div className="inline-flex rounded-lg border border-nv-border bg-nv-bg p-0.5">
                {INTERVAL_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setInterval(opt.id)}
                    className={`px-2 py-0.5 text-[11px] rounded ${interval === opt.id ? 'bg-cyan-500/20 text-cyan-300 font-semibold' : 'text-nv-muted hover:text-nv-text'}`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={() => setSettingsOpen((v) => !v)}
                className={`inline-flex items-center gap-1 px-2 py-1 rounded-md border text-[11px] ${settingsOpen ? 'border-cyan-500/40 bg-cyan-500/15 text-cyan-300' : 'border-nv-border bg-nv-bg text-nv-text'}`}
              >
                <SlidersHorizontal className="w-3.5 h-3.5" /> Gates
              </button>
              <button
                type="button"
                onClick={() => void fetchAnalysis(true)}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-nv-border bg-nv-bg text-nv-text hover:bg-nv-surface"
              >
                {loading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
                Refresh
              </button>
              {isOwner && data && (
                <button
                  type="button"
                  onClick={() => void handleSendTelegram()}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-cyan-500/40 bg-cyan-500/15 text-cyan-300 hover:bg-cyan-500/25"
                >
                  <Send className="w-3.5 h-3.5" /> Telegram
                </button>
              )}
              {tgStatus && <span className="text-[11px] text-cyan-300">{tgStatus}</span>}
            </div>
          )}
        </div>

        {viewMode === 'WORKSTATION' && (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
              <div className="flex flex-wrap items-center gap-1">
                {QUICK_SYMBOLS.map((sym) => (
                  <button
                    key={sym}
                    type="button"
                    onClick={() => {
                      setSymbolInput(sym);
                      setSymbol(sym);
                    }}
                    className={`px-2 py-0.5 rounded border ${symbol === sym ? 'bg-cyan-500/20 text-cyan-300 border-cyan-500/40' : 'border-nv-border text-nv-muted hover:text-nv-text'}`}
                  >
                    {sym}
                  </button>
                ))}
              </div>
              <div className="flex flex-wrap items-center gap-3 text-nv-muted">
                <label className="inline-flex items-center gap-1 cursor-pointer"><input type="checkbox" checked={compactMode} onChange={(e) => setCompactMode(e.target.checked)} />Compact</label>
                <label className="inline-flex items-center gap-1 cursor-pointer"><input type="checkbox" checked={rtMtf} onChange={(e) => setRtMtf(e.target.checked)} />RT MTF</label>
                <label className="inline-flex items-center gap-1 cursor-pointer"><input type="checkbox" checked={pnUsePct} onChange={(e) => setPnUsePct(e.target.checked)} />MACD %</label>
                <label className="inline-flex items-center gap-1 cursor-pointer"><input type="checkbox" checked={sessFilter} onChange={(e) => setSessFilter(e.target.checked)} />IST</label>
                <label className="inline-flex items-center gap-1 cursor-pointer"><input type="checkbox" checked={eodExit} onChange={(e) => setEodExit(e.target.checked)} />MIS</label>
                <label className="inline-flex items-center gap-1">
                  HTF Ov:
                  <select
                    value={pnOvSel}
                    onChange={(e) => setPnOvSel(e.target.value as 'None' | Suite5TimeframeKey)}
                    className="rounded border border-nv-border bg-nv-bg px-1.5 py-0.5 text-nv-text text-[11px]"
                  >
                    {HTF_OVERLAY_OPTIONS.map((o) => (
                      <option key={o.id} value={o.id}>{o.label}</option>
                    ))}
                  </select>
                </label>
              </div>
            </div>

            {settingsOpen && (
              <div className="pt-2.5 border-t border-nv-border/60 grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-2 text-[11px]">
                <label className="text-nv-muted">Fast<input type="number" value={fastLen} onChange={(e) => setFastLen(Number(e.target.value) || 12)} className="mt-0.5 w-full rounded border border-nv-border bg-nv-bg px-1.5 py-0.5 text-nv-text" /></label>
                <label className="text-nv-muted">Slow<input type="number" value={slowLen} onChange={(e) => setSlowLen(Number(e.target.value) || 26)} className="mt-0.5 w-full rounded border border-nv-border bg-nv-bg px-1.5 py-0.5 text-nv-text" /></label>
                <label className="text-nv-muted">Signal<input type="number" value={signalLen} onChange={(e) => setSignalLen(Number(e.target.value) || 9)} className="mt-0.5 w-full rounded border border-nv-border bg-nv-bg px-1.5 py-0.5 text-nv-text" /></label>
                <label className="text-nv-muted">Min Grade
                  <select value={minGrade} onChange={(e) => setMinGrade(e.target.value as 'Off' | 'B' | 'A')} className="mt-0.5 w-full rounded border border-nv-border bg-nv-bg px-1.5 py-0.5 text-nv-text">
                    <option value="Off">Off</option><option value="B">B (≥50)</option><option value="A">A (≥70)</option>
                  </select>
                </label>
                <label className="text-nv-muted">Regime
                  <select value={regimeMode} onChange={(e) => setRegimeMode(e.target.value as 'Off' | 'Block RANGE' | 'Block RANGE + VOLATILE')} className="mt-0.5 w-full rounded border border-nv-border bg-nv-bg px-1.5 py-0.5 text-nv-text">
                    <option value="Off">Off</option><option value="Block RANGE">Block RANGE</option><option value="Block RANGE + VOLATILE">Trend Only</option>
                  </select>
                </label>
                <label className="text-nv-muted">Fib Gate
                  <select value={fibGate} onChange={(e) => setFibGate(e.target.value as 'Off' | 'Golden (38.2-61.8)' | 'Wide (23.6-78.6)')} className="mt-0.5 w-full rounded border border-nv-border bg-nv-bg px-1.5 py-0.5 text-nv-text">
                    <option value="Off">Off</option><option value="Golden (38.2-61.8)">Golden</option><option value="Wide (23.6-78.6)">Wide</option>
                  </select>
                </label>
                <label className="text-nv-muted">Sentiment
                  <select value={snGate} onChange={(e) => setSnGate(e.target.value as 'Off' | 'Block counter-sentiment' | 'Only with sentiment')} className="mt-0.5 w-full rounded border border-nv-border bg-nv-bg px-1.5 py-0.5 text-nv-text">
                    <option value="Off">Off</option><option value="Block counter-sentiment">Block Counter</option><option value="Only with sentiment">With Only</option>
                  </select>
                </label>
                <label className="text-nv-muted">MACD Filter
                  <select value={macdFilterMode} onChange={(e) => setMacdFilterMode(e.target.value as 'Strict (3/3)' | 'Relaxed (2/3)')} className="mt-0.5 w-full rounded border border-nv-border bg-nv-bg px-1.5 py-0.5 text-nv-text">
                    <option value="Strict (3/3)">Strict (3/3)</option><option value="Relaxed (2/3)">Relaxed (2/3)</option>
                  </select>
                </label>
                <label className="text-nv-muted">T1 Partial %<input type="number" value={partialPct} onChange={(e) => setPartialPct(Number(e.target.value) || 50)} className="mt-0.5 w-full rounded border border-nv-border bg-nv-bg px-1.5 py-0.5 text-nv-text" /></label>
                <label className="inline-flex items-center gap-1 pt-4 text-nv-muted"><input type="checkbox" checked={beAfterT1} onChange={(e) => setBeAfterT1(e.target.checked)} />BE after T1</label>
                <label className="inline-flex items-center gap-1 pt-4 text-nv-muted"><input type="checkbox" checked={trailStop} onChange={(e) => setTrailStop(e.target.checked)} />Trail ATR SL</label>
              </div>
            )}
          </>
        )}
      </div>

      {viewMode === 'SCANNER' ? (
        <Suite5ScannerPanel
          onSelectSymbol={(sym) => {
            setSymbolInput(sym);
            setSymbol(sym);
            setViewMode('WORKSTATION');
          }}
        />
      ) : (
        <>
          {error && (
            <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
              {error}
            </div>
          )}

          {data && (
            <>
              {/* KPI Strip */}
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 text-xs">
                <div className="rounded-xl border border-nv-border bg-nv-surface p-2.5">
                  <div className="text-[11px] text-nv-muted">MTF Score (±{data.maxScore})</div>
                  <div className={`text-sm font-bold ${data.score >= 0 ? 'text-emerald-300' : 'text-rose-300'}`}>
                    {data.score >= 0 ? '+' : ''}{data.score} ({data.scoreTrend})
                  </div>
                </div>
                <div className="rounded-xl border border-nv-border bg-nv-surface p-2.5">
                  <div className="text-[11px] text-nv-muted">HTF Bias (M+W+D)</div>
                  <div className={`text-sm font-bold ${data.bias === 'BULL' ? 'text-emerald-300' : data.bias === 'BEAR' ? 'text-rose-300' : 'text-amber-300'}`}>
                    {data.bias} · {data.xoAlign}
                  </div>
                </div>
                <div className="rounded-xl border border-nv-border bg-nv-surface p-2.5">
                  <div className="text-[11px] text-nv-muted">Confluence / Cascade</div>
                  <div className="text-sm font-bold text-nv-text">
                    {data.bullCount}/{data.tfCount} Bull · Csc {Math.max(data.bullCascade, data.bearCascade)}/{data.tfCount}
                  </div>
                </div>
                <div className="rounded-xl border border-nv-border bg-nv-surface p-2.5">
                  <div className="text-[11px] text-nv-muted">Avg SQ / Regime</div>
                  <div className="text-sm font-bold text-cyan-300">
                    {data.avgSQ}/10 · {data.position.regimeTxt}
                  </div>
                </div>
                <div className="rounded-xl border border-nv-border bg-nv-surface p-2.5">
                  <div className="text-[11px] text-nv-muted">Trade Grade (B / S)</div>
                  <div className="text-sm font-bold text-nv-text">
                    {data.gradeBull.toFixed(0)} / {data.gradeBear.toFixed(0)}
                  </div>
                </div>
                <div className="rounded-xl border border-nv-border bg-nv-surface p-2.5">
                  <div className="text-[11px] text-nv-muted">Market Sentiment</div>
                  <div className={`text-sm font-bold ${data.sentiment.label === 'RISK-ON' ? 'text-emerald-300' : data.sentiment.label === 'RISK-OFF' ? 'text-rose-300' : 'text-amber-300'}`}>
                    {data.sentiment.label} {data.sentiment.score !== null ? `(${data.sentiment.score >= 0 ? '+' : ''}${data.sentiment.score})` : ''}
                  </div>
                </div>
              </div>

              {/* 23-Column Heatmap Matrix with Sticky TF Column + Footer Row */}
              <div className="rounded-xl border border-nv-border bg-nv-surface overflow-x-auto">
                <table className="w-full text-[11px] whitespace-nowrap">
                  <thead className="bg-nv-bg/80 text-nv-muted border-b border-nv-border">
                    {compactMode ? (
                      <tr>
                        <th className="sticky left-0 z-10 bg-nv-bg px-2 py-1.5 text-left">TF</th>
                        <th className="px-2 py-1.5 text-center">Signal</th>
                        <th className="px-2 py-1.5 text-center">Dir</th>
                        <th className="px-2 py-1.5 text-right">Bars</th>
                        <th className="px-2 py-1.5 text-right">ADX</th>
                      </tr>
                    ) : (
                      <tr>
                        {['TF', 'Signal', 'Regime', 'SQ/10', 'Bars', 'MA Dist', 'Rank%', 'DivStr', 'EMA', 'RSI', 'ADX', 'M/0%', 'RVol', 'ATR%', 'LRSlope', 'S/R', 'ZeroBars', 'POC', 'HTF Aln', 'VWAP%', 'BB%B', 'Candle', 'Fib'].map((h, i) => (
                          <th key={h} className={`px-2 py-1.5 font-medium ${i === 0 ? 'sticky left-0 z-10 bg-nv-bg text-left' : 'text-center'}`}>{h}</th>
                        ))}
                      </tr>
                    )}
                  </thead>
                  <tbody className="divide-y divide-nv-border/50">
                    {data.rows.map((r) =>
                      compactMode ? (
                        <tr key={r.tf}>
                          <td className="sticky left-0 z-10 bg-nv-surface px-2 py-1.5 font-bold text-nv-text">{r.tfLabel}</td>
                          <td className="px-2 py-1.5 text-center"><span className={`px-1.5 py-0.5 rounded text-[10px] ${coBadge(r)}`}>{r.signal}</span></td>
                          <td className={`px-2 py-1.5 text-center font-semibold ${r.macdUp ? 'text-emerald-300' : 'text-rose-300'}`}>{r.aboveZero ? '+' : '−'}{r.macdUp ? '↑' : '↓'}</td>
                          <td className="px-2 py-1.5 text-right text-nv-text">{r.barsSinceCo ?? '-'}</td>
                          <td className={`px-2 py-1.5 text-right ${adxBadge(r.adx, r.adxRising)}`}>{r.adx !== null ? `${r.adx}${r.adxRising ? '↑' : '↓'}` : '-'}</td>
                        </tr>
                      ) : (
                        <tr key={r.tf}>
                          <td className="sticky left-0 z-10 bg-nv-surface px-2 py-1.5 font-bold text-nv-text">{r.tfLabel}</td>
                          <td className="px-2 py-1.5 text-center"><span className={`px-1.5 py-0.5 rounded text-[10px] ${coBadge(r)}`}>{r.signal}</span></td>
                          <td className={`px-2 py-1.5 text-center font-semibold ${r.aboveZero ? 'text-emerald-300' : 'text-rose-300'}`}>{r.aboveZero ? '+' : '−'}{r.regime === '-' ? (r.macdUp ? '↑' : '↓') : r.regime}{r.histPeak !== 0 ? ' ⚠' : ''}</td>
                          <td className={`px-2 py-1.5 text-center font-semibold ${sqBadge(r.sq)}`}>{r.sq}/10</td>
                          <td className="px-2 py-1.5 text-center text-nv-text">{r.barsSinceCo ?? '-'}</td>
                          <td className="px-2 py-1.5 text-center text-nv-muted">50:{r.distE50Pct ?? '?'}% 200:{r.distE200Pct ?? '?'}%</td>
                          <td className="px-2 py-1.5 text-center text-nv-text">{r.macdRankPct !== null ? `${r.macdRankPct}%` : '-'}</td>
                          <td className="px-2 py-1.5 text-center text-nv-text">{r.divCode === 0 ? '-' : `${r.divCode === 1 ? 'RB' : r.divCode === -1 ? 'RBr' : r.divCode === 2 ? 'HB' : 'HBr'}:${r.divStrength}`}</td>
                          <td className={`px-2 py-1.5 text-center font-semibold ${r.emaAlign.startsWith('B') ? 'bg-emerald-500/15 text-emerald-300' : r.emaAlign.startsWith('S') ? 'bg-rose-500/15 text-rose-300' : 'text-nv-muted'}`}>{r.emaAlign}</td>
                          <td className={`px-2 py-1.5 text-center ${rsiBadge(r.rsi, r.rsiRising)}`}>{r.rsi !== null ? `${r.rsi}${r.rsiRising ? '↑' : '↓'}` : '-'}</td>
                          <td className={`px-2 py-1.5 text-center ${adxBadge(r.adx, r.adxRising)}`}>{r.adx !== null ? `${r.adx}${r.adxRising ? '↑' : '↓'}` : '-'}</td>
                          <td className={`px-2 py-1.5 text-center ${r.macdZeroPct !== null && r.macdZeroPct > 0 ? 'text-emerald-300' : 'text-rose-300'}`}>{r.macdZeroPct !== null ? `${r.macdZeroPct}%` : '-'}</td>
                          <td className="px-2 py-1.5 text-center text-nv-text">{r.rVol !== null ? `${r.rVol}x` : '-'}</td>
                          <td className="px-2 py-1.5 text-center text-nv-text">{r.atrPct !== null ? `${r.atrPct}%` : '-'}</td>
                          <td className="px-2 py-1.5 text-center text-nv-text">{r.lrSlopePct !== null ? `${r.lrSlopePct}%` : '-'}</td>
                          <td className="px-2 py-1.5 text-center text-nv-muted">R:{r.distResPct ?? '?'}% S:{r.distSupPct ?? '?'}%</td>
                          <td className="px-2 py-1.5 text-center text-nv-text">{r.zeroCrossBars !== null ? `${r.zeroCrossBars}b` : '-'}</td>
                          <td className={`px-2 py-1.5 text-center ${r.abovePoc ? 'bg-emerald-500/10 text-emerald-300' : 'bg-rose-500/10 text-rose-300'}`}>{r.pocDistPct !== null ? `${r.abovePoc ? 'Abv' : 'Blw'} ${r.pocDistPct}%` : '-'}</td>
                          <td className="px-2 py-1.5 text-center text-nv-text">{r.htfAlignTotal === 0 ? '-' : `${r.htfAlignScore}/${r.htfAlignTotal}`}</td>
                          <td className="px-2 py-1.5 text-center text-nv-text">{r.vwapDistPct !== null ? `${r.vwapDistPct}%` : '-'}</td>
                          <td className="px-2 py-1.5 text-center text-nv-text">{r.bbPctB !== null ? `${r.bbPctB}%` : '-'}</td>
                          <td className="px-2 py-1.5 text-center text-nv-text">{r.candleLabel}{r.bodyPct !== null ? ` ${r.bodyPct}%` : ''}</td>
                          <td className={`px-2 py-1.5 text-center ${fibBadge(r.fibZone, r.fibDir)}`}>{r.fibZoneLabel}</td>
                        </tr>
                      ),
                    )}
                  </tbody>
                  <tfoot className="bg-nv-bg/70 border-t border-nv-border font-semibold text-nv-text">
                    <tr>
                      <td className="sticky left-0 z-10 bg-nv-bg px-2 py-1.5">Score</td>
                      <td className={`px-2 py-1.5 text-center ${data.score >= 0 ? 'text-emerald-300' : 'text-rose-300'}`}>{data.score >= 0 ? '+' : ''}{data.score}/{data.maxScore}</td>
                      <td className="px-2 py-1.5 text-center">{data.bias}</td>
                      <td className="px-2 py-1.5 text-center text-cyan-300">SQ:{data.avgSQ}</td>
                      <td className="px-2 py-1.5 text-center" colSpan={compactMode ? 1 : 17}>
                        Conf {data.bullCount}/{data.tfCount} · Csc {Math.max(data.bullCascade, data.bearCascade)}/{data.tfCount} · {data.xoAlign} · Candle {data.candleAlignScore}/{data.tfCount}
                      </td>
                      {!compactMode && <td className="px-2 py-1.5 text-center">Fib</td>}
                      {!compactMode && <td className={`px-2 py-1.5 text-center ${fibBadge(data.rows[2]?.fibZone ?? 0, data.chartFibDir)}`}>{data.chartFibZoneLabel}</td>}
                    </tr>
                  </tfoot>
                </table>
              </div>

              {/* Synchronized Dual-Pane Charts */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                <div className="rounded-xl border border-nv-border bg-nv-surface p-3">
                  <div className="text-xs font-semibold text-nv-text mb-2 flex flex-wrap items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5"><TrendingUp className="w-3.5 h-3.5 text-emerald-400" /> Price ({data.symbol} · {interval.toUpperCase()})</span>
                    <div className="flex items-center gap-2 text-[10.5px] font-normal text-nv-muted">
                      <label className="inline-flex items-center gap-1 cursor-pointer"><input type="checkbox" checked={showEmas} onChange={(e) => setShowEmas(e.target.checked)} />EMAs</label>
                      <label className="inline-flex items-center gap-1 cursor-pointer"><input type="checkbox" checked={showFibs} onChange={(e) => setShowFibs(e.target.checked)} />Fibs</label>
                      <label className="inline-flex items-center gap-1 cursor-pointer"><input type="checkbox" checked={showTargets} onChange={(e) => setShowTargets(e.target.checked)} />T1/T2/SL</label>
                    </div>
                  </div>
                  <div className="h-56">
                    <ResponsiveContainer width="100%" height="100%">
                      <LineChart data={data.macdSeries} syncId="suite5-sync">
                        <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.12)" />
                        <XAxis dataKey="dateLabel" tick={{ fontSize: 10, fill: '#94a3b8' }} minTickGap={22} />
                        <YAxis domain={['auto', 'auto']} tick={{ fontSize: 10, fill: '#94a3b8' }} />
                        <Tooltip contentStyle={{ background: '#0f172a', border: '1px solid #334155', fontSize: 11 }} />
                        {showFibs && goldenFibs.map((f) => (
                          <ReferenceLine key={f.label} y={f.price} stroke="rgba(250,204,21,0.35)" strokeDasharray="3 3" label={{ value: f.label, position: 'insideTopRight', fill: '#facc15', fontSize: 9 }} />
                        ))}
                        {showTargets && data.position.activeT1 && (
                          <ReferenceLine y={data.position.activeT1} stroke="#0ce0b0" strokeDasharray="4 2" label={{ value: 'T1', position: 'insideLeft', fill: '#0ce0b0', fontSize: 9 }} />
                        )}
                        {showTargets && data.position.activeT2 && (
                          <ReferenceLine y={data.position.activeT2} stroke="#22d3ee" strokeDasharray="4 2" label={{ value: 'T2', position: 'insideLeft', fill: '#22d3ee', fontSize: 9 }} />
                        )}
                        {showTargets && data.position.activeSL && (
                          <ReferenceLine y={data.position.activeSL} stroke="#f43f5e" strokeDasharray="4 2" label={{ value: 'SL', position: 'insideLeft', fill: '#f43f5e', fontSize: 9 }} />
                        )}
                        <Line type="monotone" dataKey="close" name="Close" stroke="#e2e8f0" dot={false} strokeWidth={1.8} />
                        {showEmas && <Line type="monotone" dataKey="ema7" name="EMA 7" stroke="#facc15" dot={false} strokeWidth={1.1} />}
                        {showEmas && <Line type="monotone" dataKey="ema50" name="EMA 50" stroke="#38bdf8" dot={false} strokeWidth={1.4} />}
                        {showEmas && <Line type="monotone" dataKey="ema200" name="EMA 200" stroke="#fb923c" dot={false} strokeWidth={1.4} />}
                      </LineChart>
                    </ResponsiveContainer>
                  </div>
                </div>

                <div className="rounded-xl border border-nv-border bg-nv-surface p-3">
                  <div className="text-xs font-semibold text-nv-text mb-2 flex items-center justify-between">
                    <span className="inline-flex items-center gap-1.5"><BarChart3 className="w-3.5 h-3.5 text-cyan-400" /> MACD Sub-Pane ({pnUsePct ? '% Price' : 'Raw'}{pnOvSel !== 'None' ? ` + HTF ${pnOvSel}` : ''})</span>
                    <label className="inline-flex items-center gap-1 text-[10.5px] font-normal text-nv-muted cursor-pointer">
                      <input type="checkbox" checked={showMarkers} onChange={(e) => setShowMarkers(e.target.checked)} /> Markers
                    </label>
                  </div>
                  <div className="h-56">
                    <ResponsiveContainer width="100%" height="100%">
                      <ComposedChart data={data.macdSeries} syncId="suite5-sync">
                        <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.12)" />
                        <XAxis dataKey="dateLabel" tick={{ fontSize: 10, fill: '#94a3b8' }} minTickGap={22} />
                        <YAxis tick={{ fontSize: 10, fill: '#94a3b8' }} />
                        <ReferenceLine y={0} stroke="rgba(148,163,184,0.4)" strokeDasharray="3 3" />
                        <Tooltip contentStyle={{ background: '#0f172a', border: '1px solid #334155', fontSize: 11 }} />
                        <Bar dataKey="hist" name="Hist">
                          {data.macdSeries.map((pt, i) => (
                            <Cell key={i} fill={pt.hist >= 0 ? 'rgba(16,185,129,0.55)' : 'rgba(244,63,94,0.55)'} />
                          ))}
                        </Bar>
                        <Line type="monotone" dataKey="macd" name="MACD" stroke="#3b82f6" dot={renderMacdDot as never} strokeWidth={1.8} />
                        <Line type="monotone" dataKey="signal" name="Signal" stroke="#f97316" dot={false} strokeWidth={1.2} />
                        {pnOvSel !== 'None' && (
                          <>
                            <Line type="stepAfter" dataKey="htfMacd" name={`HTF MACD (${pnOvSel})`} stroke="#a855f7" dot={false} strokeWidth={1.6} strokeDasharray="4 2" />
                            <Line type="stepAfter" dataKey="htfSignal" name={`HTF Sig (${pnOvSel})`} stroke="#e879f9" dot={false} strokeWidth={1.1} strokeDasharray="2 2" />
                          </>
                        )}
                      </ComposedChart>
                    </ResponsiveContainer>
                  </div>
                </div>
              </div>

              {/* Bottom Grid: Position & Risk + Fib + Auto S/R / Sweeps */}
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-3 text-xs">
                <div className="rounded-xl border border-nv-border bg-nv-surface p-3 space-y-2">
                  <div className="font-semibold text-nv-text flex items-center justify-between">
                    <span className="inline-flex items-center gap-1.5"><ShieldCheck className="w-3.5 h-3.5 text-emerald-400" /> Position & Risk (₹ INR)</span>
                    <span className="text-[11px] text-nv-muted">{data.position.direction || 'NO POS'}</span>
                  </div>
                  <div className="grid grid-cols-3 gap-2 text-[11px]">
                    <label className="text-nv-muted">Capital ₹<input type="number" value={acctSize} onChange={(e) => setAcctSize(Number(e.target.value) || 100000)} className="mt-0.5 w-full rounded border border-nv-border bg-nv-bg px-1.5 py-0.5 text-nv-text" /></label>
                    <label className="text-nv-muted">Risk %<input type="number" step={0.25} value={riskPct} onChange={(e) => setRiskPct(Number(e.target.value) || 1)} className="mt-0.5 w-full rounded border border-nv-border bg-nv-bg px-1.5 py-0.5 text-nv-text" /></label>
                    <label className="text-nv-muted">Lot Size<input type="number" min={1} value={lotSize} onChange={(e) => setLotSize(Math.max(1, Number(e.target.value) || 1))} className="mt-0.5 w-full rounded border border-nv-border bg-nv-bg px-1.5 py-0.5 text-nv-text" /></label>
                  </div>
                  <div className="grid grid-cols-2 gap-y-1 text-[11px] pt-2 border-t border-nv-border/60">
                    <span className="text-nv-muted">Risk / Trade:</span><span className="text-right text-nv-text font-semibold">₹{data.position.riskAmtInr.toLocaleString('en-IN')}</span>
                    <span className="text-nv-muted">T1 / T2:</span><span className="text-right text-amber-300">{data.position.activeT1 ?? '—'} / {data.position.activeT2 ?? '—'}</span>
                    <span className="text-nv-muted">Active SL:</span><span className="text-right text-rose-300">{data.position.activeSL ?? '—'}</span>
                    <span className="text-nv-muted">R:R (T1 / T2):</span><span className="text-right text-cyan-300">{data.position.rrT1 ? `${data.position.rrT1}R` : '—'} / {data.position.rrT2 ? `${data.position.rrT2}R` : '—'}</span>
                    <span className="text-nv-muted">Stats (N / WR / PF):</span><span className="text-right text-nv-text">{data.position.stats.trades} / {data.position.stats.winRatePct ?? '—'}% / {data.position.stats.profitFactor ?? '—'}</span>
                    <span className="text-nv-muted">Equity / Max DD:</span><span className="text-right text-nv-text">{data.position.stats.equityR}R / {data.position.stats.maxDrawdownR}R</span>
                  </div>
                  <div className="text-[11px] text-nv-muted pt-1 border-t border-nv-border/60">
                    Proxies: <span className="text-nv-text">{data.sentiment.detail}</span>
                  </div>
                </div>

                <div className="rounded-xl border border-nv-border bg-nv-surface p-3 space-y-2">
                  <div className="font-semibold text-nv-text flex items-center justify-between">
                    <span className="inline-flex items-center gap-1.5"><Layers className="w-3.5 h-3.5 text-purple-400" /> Auto Fibonacci ({data.chartFibDir === 1 ? 'Bull Swing' : 'Bear Swing'})</span>
                    <span className="text-[11px] text-cyan-300">{data.chartFibZoneLabel}</span>
                  </div>
                  <div className="grid grid-cols-3 gap-1.5 text-[11px]">
                    {data.chartFibLevels.map((lv) => (
                      <div key={lv.label} className={`rounded border px-2 py-1 ${lv.isGolden ? 'border-amber-500/40 bg-amber-500/10 text-amber-200' : lv.isExtension ? 'border-purple-500/35 bg-purple-500/10 text-purple-200' : 'border-nv-border bg-nv-bg/50 text-nv-text'}`}>
                        <div className="text-[10px] opacity-80">{lv.label}</div>
                        <div className="font-semibold">{lv.price}</div>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="rounded-xl border border-nv-border bg-nv-surface p-3 space-y-2">
                  <div className="font-semibold text-nv-text">Auto-Merged S/R & Sweeps</div>
                  <div className="space-y-1 text-[11px]">
                    {data.srZones.length === 0 && <div className="text-nv-muted">No nearby merged zones.</div>}
                    {data.srZones.map((z, idx) => (
                      <div key={idx} className="flex items-center justify-between rounded px-2 py-1 bg-nv-bg/60 border border-nv-border/60">
                        <span className={z.type === 'R' ? 'text-rose-300 font-semibold' : 'text-emerald-300 font-semibold'}>
                          {z.type} {z.tags}{z.touches > 1 ? ` ×${z.touches}` : ''}
                        </span>
                        <span className="text-nv-text font-mono">{z.low.toFixed(1)} – {z.high.toFixed(1)}</span>
                      </div>
                    ))}
                  </div>
                  {data.sweeps.length > 0 && (
                    <div className="pt-2 border-t border-nv-border/60 text-[11px]">
                      <span className="text-nv-muted">Sweeps: </span>
                      {data.sweeps.slice(-4).map((sw, i) => (
                        <span key={i} className={`mr-2 font-semibold ${sw.direction === 'BULL' ? 'text-emerald-300' : 'text-rose-300'}`}>
                          {sw.direction === 'BULL' ? 'LS▲' : 'LS▼'} {sw.level.toFixed(1)}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              {/* Recent Trade Log */}
              {data.position.log.length > 0 && (
                <div className="rounded-xl border border-nv-border bg-nv-surface overflow-x-auto">
                  <table className="w-full text-[11px]">
                    <thead className="bg-nv-bg/60 text-nv-muted border-b border-nv-border">
                      <tr>
                        <th className="px-3 py-1.5 text-left">Signal</th>
                        <th className="px-3 py-1.5 text-center">Grade</th>
                        <th className="px-3 py-1.5 text-right">Entry</th>
                        <th className="px-3 py-1.5 text-right">Exit</th>
                        <th className="px-3 py-1.5 text-center">Outcome</th>
                        <th className="px-3 py-1.5 text-right">PnL %</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-nv-border/50">
                      {data.position.log.map((item, i) => (
                        <tr key={i}>
                          <td className="px-3 py-1.5 font-semibold text-nv-text">{item.type}</td>
                          <td className="px-3 py-1.5 text-center text-cyan-300">{item.grade}</td>
                          <td className="px-3 py-1.5 text-right text-nv-text">₹{item.entryPx.toFixed(2)}</td>
                          <td className="px-3 py-1.5 text-right text-nv-muted">{item.exitPx !== null ? `₹${item.exitPx.toFixed(2)}` : '—'}</td>
                          <td className={`px-3 py-1.5 text-center font-semibold ${item.outcome === 'TP' ? 'text-emerald-300' : item.outcome === 'SL' ? 'text-rose-300' : 'text-amber-300'}`}>{item.outcome}</td>
                          <td className={`px-3 py-1.5 text-right font-semibold ${item.pnlPct === null ? 'text-nv-muted' : item.pnlPct >= 0 ? 'text-emerald-300' : 'text-rose-300'}`}>
                            {item.pnlPct !== null ? `${item.pnlPct >= 0 ? '+' : ''}${item.pnlPct.toFixed(2)}%` : 'OPEN'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}
        </>
      )}
    </div>
  );
};
