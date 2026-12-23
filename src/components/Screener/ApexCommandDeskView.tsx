import React, { useCallback, useEffect, useState } from 'react';
import { BRAND } from '../../../shared/brand';
import {
  normalizeSessionCutoff,
  SESSION_CUTOFF_OPTIONS,
  type SessionCutoff,
} from '../../../shared/sessionWindow';
import {
  BarChart3,
  Check,
  Copy,
  Layers,
  Moon,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  Sun,
} from 'lucide-react';
import type {
  ApexDeskSetup,
  ConvictionEdgeRow,
  HeadToHeadRow,
  SessionWindowStatRow,
  SizingRecommendation,
  SlSweepRow,
} from '../../../server/services/apexDeskService';
import {
  getConvictionDisplay,
  getOiDisplay,
  getSignalDisplay,
  TONE_CLASSES,
} from '../../utils/setupDisplayLabels';

interface ApexCommandDeskViewProps {
  onInspectStock: (ticker: string) => void;
  onOpenChart?: (ticker: string, strategyId?: string) => void;
}

const SIZING_STYLE: Record<SizingRecommendation, string> = {
  '1.5x': TONE_CLASSES.apex,
  '1.0x': TONE_CLASSES.bull,
  '0.5x': TONE_CLASSES.caution,
  SKIP: TONE_CLASSES.bear,
};

export const ApexCommandDeskView: React.FC<ApexCommandDeskViewProps> = ({
  onInspectStock,
  onOpenChart,
}) => {
  const [subTab, setSubTab] = useState<'DESK' | 'BRIEF' | 'H2H' | 'SL'>('DESK');
  const [slEngine, setSlEngine] = useState<'HILEGA' | 'ALTRON'>('HILEGA');
  const [beAfterT1, setBeAfterT1] = useState<boolean>(true);
  const [includeCosts, setIncludeCosts] = useState<boolean>(true);
  const [slCutoff, setSlCutoff] = useState<SessionCutoff>('13:30');
  const [sessionWinData, setSessionWinData] = useState<{
    engine: string;
    totalTrades: number;
    elapsedMs: number;
    rows: SessionWindowStatRow[];
  } | null>(null);
  const [slSweep, setSlSweep] = useState<{
    totalTrades: number;
    bestSlLabel: string;
    includeCosts?: boolean;
    costPct?: number;
    cutoff?: string;
    elapsedMs: number;
    rows: SlSweepRow[];
  } | null>(null);
  const [timeframe, setTimeframe] = useState<string>('ALL');
  const [sizingFilter, setSizingFilter] = useState<SizingRecommendation | 'ALL'>('ALL');
  const [briefMode, setBriefMode] = useState<'morning' | 'post'>('morning');
  const [copied, setCopied] = useState(false);

  const [deskData, setDeskData] = useState<{
    elapsedMs: number;
    summary: {
      totalSetups: number;
      apexCount: number;
      size15x: number;
      size10x: number;
      size05x: number;
      skipCount: number;
      oiCoverageCount: number;
      confluenceTodayCount: number;
    };
    setups: ApexDeskSetup[];
  } | null>(null);

  const [h2hData, setH2hData] = useState<{
    elapsedMs: number;
    byTimeframe: HeadToHeadRow[];
    byConviction: ConvictionEdgeRow[];
  } | null>(null);

  const [briefData, setBriefData] = useState<{
    title: string;
    headline: string;
    bullets: string[];
    telegramText: string;
  } | null>(null);

  const [loading, setLoading] = useState(false);

  const loadDesk = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({ timeframe, status: 'OPEN', sizing: sizingFilter });
      const res = await fetch(`/api/apex/desk?${qs.toString()}`);
      const json = await res.json();
      if (json.ok) setDeskData(json);
    } finally {
      setLoading(false);
    }
  }, [timeframe, sizingFilter]);

  const loadH2h = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/apex/head-to-head');
      const json = await res.json();
      if (json.ok) setH2hData(json);
    } finally {
      setLoading(false);
    }
  }, []);

  const loadBrief = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/apex/brief?mode=${briefMode}`);
      const json = await res.json();
      if (json.ok) setBriefData(json);
    } finally {
      setLoading(false);
    }
  }, [briefMode]);

  const loadSlSweep = useCallback(async () => {
    setLoading(true);
    try {
      const [sweepRes, winRes] = await Promise.all([
        fetch(
          `/api/apex/sl-sweep?engine=${slEngine}&beAfterT1=${beAfterT1 ? 'true' : 'false'}&includeCosts=${includeCosts ? 'true' : 'false'}&costPct=0.5&cutoff=${encodeURIComponent(slCutoff)}`
        ),
        fetch(`/api/apex/session-windows?engine=${slEngine}`),
      ]);
      const [sweepJson, winJson] = await Promise.all([sweepRes.json(), winRes.json()]);
      if (sweepJson.ok) setSlSweep(sweepJson);
      if (winJson.ok) setSessionWinData(winJson);
    } finally {
      setLoading(false);
    }
  }, [slEngine, beAfterT1, includeCosts, slCutoff]);

  useEffect(() => {
    if (subTab === 'DESK') void loadDesk();
    else if (subTab === 'H2H') void loadH2h();
    else if (subTab === 'SL') void loadSlSweep();
    else void loadBrief();
  }, [subTab, loadDesk, loadH2h, loadBrief, loadSlSweep]);

  const copyBrief = () => {
    if (!briefData?.telegramText) return;
    void navigator.clipboard.writeText(briefData.telegramText);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div className="space-y-3">
      {/* Top Cockpit Header */}
      <div className="rounded-xl border border-nv-border bg-nv-surface p-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 text-sm font-bold text-nv-ink">
            <Sparkles className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
            {BRAND.engines.desk.name}
          </span>
          <span className="text-[10px] px-2 py-0.5 rounded-full border border-nv-border bg-nv-canvas text-nv-ink-muted font-mono">
            Local SQLite · 0 API Calls
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          {(
            [
              { id: 'DESK', label: "Today's Apex", icon: Layers },
              { id: 'BRIEF', label: 'Morning / EOD Brief', icon: Sun },
              { id: 'H2H', label: `${BRAND.engines.orb.name} vs ${BRAND.engines.momentum.name}`, icon: BarChart3 },
              { id: 'SL', label: 'Stop-Loss Lab', icon: ShieldAlert },
            ] as const
          ).map((t) => {
            const Icon = t.icon;
            const active = subTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setSubTab(t.id)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border font-semibold cursor-pointer ${
                  active
                    ? 'bg-indigo-600 dark:bg-indigo-500 text-white border-indigo-600 dark:border-indigo-400'
                    : 'bg-nv-canvas text-nv-ink-2 border-nv-border hover:border-indigo-500/40'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {t.label}
              </button>
            );
          })}
          <button
            type="button"
            onClick={() => {
              if (subTab === 'DESK') void loadDesk();
              else if (subTab === 'H2H') void loadH2h();
              else if (subTab === 'SL') void loadSlSweep();
              else void loadBrief();
            }}
            disabled={loading}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-nv-canvas border border-nv-border text-nv-ink-2 hover:text-nv-ink cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* TAB 1: Today's Apex Confluence Queue + Sizing */}
      {subTab === 'DESK' && (
        <div className="space-y-3">
          {deskData && (
            <div className="grid grid-cols-2 sm:grid-cols-6 gap-2 tabular-nums">
              <div className="rounded-lg border border-nv-border bg-nv-surface p-2.5">
                <div className="text-[10px] text-nv-ink-muted uppercase">Open Queue</div>
                <div className="text-lg font-bold text-nv-ink">{deskData.summary.totalSetups}</div>
                <div className="text-[10px] text-nv-ink-muted">{deskData.elapsedMs}ms local</div>
              </div>
              <div className="rounded-lg border border-indigo-600/30 dark:border-indigo-400/40 bg-indigo-500/10 p-2.5">
                <div className="text-[10px] text-indigo-700 dark:text-indigo-200 uppercase font-semibold">1.5× Apex</div>
                <div className="text-lg font-bold text-nv-ink">{deskData.summary.size15x}</div>
                <div className="text-[10px] text-nv-ink-muted">Triple aligned</div>
              </div>
              <div className="rounded-lg border border-emerald-600/30 dark:border-emerald-500/40 bg-emerald-500/10 p-2.5">
                <div className="text-[10px] text-emerald-700 dark:text-emerald-300 uppercase font-semibold">1.0× Std</div>
                <div className="text-lg font-bold text-nv-ink">{deskData.summary.size10x}</div>
                <div className="text-[10px] text-nv-ink-muted">Full tailwind</div>
              </div>
              <div className="rounded-lg border border-amber-600/30 dark:border-amber-500/40 bg-amber-500/10 p-2.5">
                <div className="text-[10px] text-amber-800 dark:text-amber-300 uppercase font-semibold">0.5× Half</div>
                <div className="text-lg font-bold text-nv-ink">{deskData.summary.size05x}</div>
                <div className="text-[10px] text-nv-ink-muted">Split / early</div>
              </div>
              <div className="rounded-lg border border-rose-600/30 dark:border-rose-500/40 bg-rose-500/10 p-2.5">
                <div className="text-[10px] text-rose-700 dark:text-rose-300 uppercase font-semibold">Skip</div>
                <div className="text-lg font-bold text-nv-ink">{deskData.summary.skipCount}</div>
                <div className="text-[10px] text-nv-ink-muted">Conflicts</div>
              </div>
              <div className="rounded-lg border border-nv-border bg-nv-surface p-2.5">
                <div className="text-[10px] text-nv-ink-muted uppercase">OI Stamped</div>
                <div className="text-lg font-bold text-nv-ink">{deskData.summary.oiCoverageCount}</div>
                <div className="text-[10px] text-nv-ink-muted">Live F&amp;O OI</div>
              </div>
            </div>
          )}

          {/* Filters */}
          <div className="flex flex-wrap items-center gap-2 text-[11px]">
            <select
              value={timeframe}
              onChange={(e) => setTimeframe(e.target.value)}
              aria-label="Timeframe filter"
              className="px-2 py-1 rounded-lg bg-nv-surface border border-nv-border text-nv-ink"
            >
              <option value="ALL">All Timeframes</option>
              <option value="15m">15m</option>
              <option value="1h">1H</option>
              <option value="1d">1D</option>
              <option value="1w">1W</option>
            </select>
            {(['ALL', '1.5x', '1.0x', '0.5x', 'SKIP'] as const).map((sz) => (
              <button
                key={sz}
                type="button"
                onClick={() => setSizingFilter(sz)}
                className={`px-2.5 py-1 rounded-lg border font-bold cursor-pointer ${
                  sizingFilter === sz
                    ? 'bg-indigo-600 dark:bg-indigo-500 text-white border-indigo-600'
                    : 'bg-nv-surface text-nv-ink-2 border-nv-border'
                }`}
              >
                {sz === 'ALL' ? 'All Sizes' : sz}
              </button>
            ))}
          </div>

          <div className="rounded-xl border border-nv-border bg-nv-surface overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs tabular-nums">
              <thead className="bg-nv-canvas text-[10px] uppercase text-nv-ink-muted border-b border-nv-border">
                <tr>
                  <th className="px-3 py-2">Stock</th>
                  <th className="px-2 py-2">Setup</th>
                  <th className="px-2 py-2">Recommended Size</th>
                  <th className="px-2 py-2">Conviction &amp; Pillars</th>
                  <th className="px-2 py-2 text-right">Option Peak</th>
                  <th className="px-3 py-2 text-right">Action</th>
                </tr>
              </thead>
              <tbody>
                {!deskData || deskData.setups.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-8 text-center text-nv-ink-muted">
                      No open setups match this sizing filter.
                    </td>
                  </tr>
                ) : (
                  deskData.setups.map((s) => {
                    const sig = getSignalDisplay(s.entrySignal);
                    const cv = getConvictionDisplay(s.convictionTier);
                    const oi = getOiDisplay(s.oiBuildup);
                    return (
                      <tr key={s.id} className="border-b border-nv-border/50 hover:bg-nv-canvas/50">
                        <td className="px-3 py-2">
                          <div className="font-bold text-nv-ink font-mono">
                            {s.ticker}{' '}
                            <span className="text-[10px] font-normal text-nv-ink-muted">
                              {s.timeframe.toUpperCase()}
                            </span>
                          </div>
                          <div className="text-[10px] text-nv-ink-muted">{s.sector}</div>
                        </td>
                        <td className="px-2 py-2">
                          <span
                            title={sig.shortDesc}
                            className={`inline-flex items-center px-2 py-0.5 rounded border text-[10px] font-bold ${TONE_CLASSES[sig.tone]}`}
                          >
                            {s.side} · {sig.label}
                          </span>
                          <div className="text-[10px] text-nv-ink-muted mt-0.5">
                            {s.stars}★ · {s.entryDateIst} {s.entryTimeIst} IST
                          </div>
                        </td>
                        <td className="px-2 py-2">
                          <span
                            title={s.sizingReason}
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[10px] font-bold font-mono ${SIZING_STYLE[s.sizingMultiplier]}`}
                          >
                            {s.sizingMultiplier === 'SKIP' && <ShieldAlert className="w-3 h-3" />}
                            {s.sizingMultiplier}
                          </span>
                          <div className="text-[9.5px] text-nv-ink-muted mt-0.5 max-w-[180px] truncate">
                            {s.sizingReason}
                          </div>
                        </td>
                        <td className="px-2 py-2">
                          <div className="flex flex-wrap items-center gap-1 text-[9.5px]">
                            <span className={`px-1.5 py-0 rounded border font-semibold ${TONE_CLASSES[cv.tone]}`}>
                              {cv.label} {s.intelScore}
                            </span>
                            {s.altronConfluence && (
                              <span className={`px-1.5 py-0 rounded border font-bold ${TONE_CLASSES.apex}`}>
                                {BRAND.engines.orb.badge}
                              </span>
                            )}
                            {s.vgmGrade && (
                              <span className="px-1.5 py-0 rounded border border-nv-border bg-nv-canvas text-nv-ink-2">
                                VGM {s.vgmGrade}
                              </span>
                            )}
                            {s.rrgQuadrant && (
                              <span className="px-1.5 py-0 rounded border border-nv-border bg-nv-canvas text-nv-ink-2">
                                {s.rrgQuadrant}
                              </span>
                            )}
                            {s.oiBuildup && (
                              <span className={`px-1.5 py-0 rounded border font-semibold ${TONE_CLASSES[oi.tone]}`}>
                                {oi.label}
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="px-2 py-2 text-right font-mono">
                          {s.peakOptionGainPct != null ? (
                            <span
                              className={
                                s.peakOptionGainPct >= 0
                                  ? 'text-emerald-700 dark:text-emerald-300 font-bold'
                                  : 'text-rose-700 dark:text-rose-300 font-bold'
                              }
                            >
                              {s.peakOptionGainPct > 0 ? '+' : ''}
                              {s.peakOptionGainPct.toFixed(1)}%
                            </span>
                          ) : (
                            <span className="text-nv-ink-muted">—</span>
                          )}
                        </td>
                        <td className="px-3 py-2 text-right space-x-2">
                          <button
                            type="button"
                            onClick={() => onInspectStock(s.ticker)}
                            className="text-sky-700 dark:text-sky-400 hover:underline font-semibold cursor-pointer"
                          >
                            Inspect
                          </button>
                          {onOpenChart && (
                            <button
                              type="button"
                              onClick={() => onOpenChart(s.ticker, 'hilega-milega')}
                              className="text-emerald-700 dark:text-emerald-400 hover:underline font-semibold cursor-pointer"
                            >
                              Chart
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 2: Morning Gameplan & Post-Market Scorecard */}
      {subTab === 'BRIEF' && (
        <div className="space-y-3">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setBriefMode('morning')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-bold cursor-pointer ${
                briefMode === 'morning'
                  ? 'bg-amber-500/20 text-amber-800 dark:text-amber-300 border-amber-500/40'
                  : 'bg-nv-surface text-nv-ink-2 border-nv-border'
              }`}
            >
              <Sun className="w-3.5 h-3.5" />
              09:05 IST Morning Gameplan
            </button>
            <button
              type="button"
              onClick={() => setBriefMode('post')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-bold cursor-pointer ${
                briefMode === 'post'
                  ? 'bg-indigo-500/20 text-indigo-700 dark:text-indigo-200 border-indigo-500/40'
                  : 'bg-nv-surface text-nv-ink-2 border-nv-border'
              }`}
            >
              <Moon className="w-3.5 h-3.5" />
              15:40 IST Post-Market Scorecard
            </button>
            <button
              type="button"
              onClick={copyBrief}
              className="ml-auto inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-nv-surface border border-nv-border text-xs font-semibold text-nv-ink cursor-pointer"
            >
              {copied ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
              {copied ? 'Copied for Telegram' : 'Copy for Telegram'}
            </button>
          </div>

          {briefData && (
            <div className="rounded-xl border border-nv-border bg-nv-surface p-4 space-y-2">
              <div className="text-base font-bold text-nv-ink">{briefData.title}</div>
              <div className="text-xs font-semibold text-indigo-700 dark:text-indigo-300">
                {briefData.headline}
              </div>
              <ul className="space-y-1.5 pt-2 text-xs text-nv-ink-2">
                {briefData.bullets.map((b, idx) => (
                  <li key={idx} className="flex items-start gap-2">
                    <span className="text-emerald-600 dark:text-emerald-400 font-bold">•</span>
                    <span>{b}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}

      {/* TAB 3: Altron vs Hilega Head-to-Head + Conviction Edge */}
      {subTab === 'H2H' && h2hData && (
        <div className="space-y-3">
          <div className="rounded-xl border border-nv-border bg-nv-surface overflow-x-auto">
            <div className="px-3 py-2 border-b border-nv-border flex items-center justify-between text-xs">
              <span className="font-bold text-nv-ink">
                {BRAND.engines.orb.name} vs {BRAND.engines.momentum.name} — Head-to-Head (setup_analytics.db)
              </span>
              <span className="font-mono text-nv-ink-muted">{h2hData.elapsedMs}ms local SQL</span>
            </div>
            <table className="w-full text-left border-collapse text-xs tabular-nums">
              <thead className="bg-nv-canvas text-[10px] uppercase text-nv-ink-muted border-b border-nv-border">
                <tr>
                  <th className="px-3 py-2">Timeframe</th>
                  <th className="px-2 py-2">{BRAND.engines.orb.name} Win% (1R Hit)</th>
                  <th className="px-2 py-2">{BRAND.engines.momentum.name} Win% (1R Hit)</th>
                  <th className="px-2 py-2 text-right">Avg Peak (MFE)</th>
                  <th className="px-3 py-2 text-right">1R Leader</th>
                </tr>
              </thead>
              <tbody>
                {h2hData.byTimeframe.map((r) => (
                  <tr key={r.timeframe} className="border-b border-nv-border/50">
                    <td className="px-3 py-2 font-bold font-mono text-nv-ink">
                      {r.timeframe.toUpperCase()}
                    </td>
                    <td className="px-2 py-2">
                      <div className="font-bold text-nv-ink">
                        {r.altronHit1rPct.toFixed(1)}%{' '}
                        <span className="text-[10px] font-normal text-nv-ink-muted">
                          (5b close {r.altronWinRatePct.toFixed(0)}%)
                        </span>
                      </div>
                      <div className="h-1.5 w-28 rounded-full bg-nv-canvas overflow-hidden mt-0.5">
                        <div
                          className="h-full bg-sky-500"
                          style={{ width: `${Math.min(100, r.altronHit1rPct)}%` }}
                        />
                      </div>
                      <div className="text-[10px] text-nv-ink-muted">
                        {r.altronSignals.toLocaleString()} signals
                      </div>
                    </td>
                    <td className="px-2 py-2">
                      <div className="font-bold text-nv-ink">
                        {r.hilegaHit1rPct.toFixed(1)}%{' '}
                        <span className="text-[10px] font-normal text-nv-ink-muted">
                          (5b close {r.hilegaWinRatePct.toFixed(0)}%)
                        </span>
                      </div>
                      <div className="h-1.5 w-28 rounded-full bg-nv-canvas overflow-hidden mt-0.5">
                        <div
                          className="h-full bg-emerald-500"
                          style={{ width: `${Math.min(100, r.hilegaHit1rPct)}%` }}
                        />
                      </div>
                      <div className="text-[10px] text-nv-ink-muted">
                        {r.hilegaSignals.toLocaleString()} signals
                      </div>
                    </td>
                    <td className="px-2 py-2 text-right font-mono text-nv-ink-2">
                      O +{r.altronAvgMfePct.toFixed(1)}% · M +{r.hilegaAvgMfePct.toFixed(1)}%
                    </td>
                    <td className="px-3 py-2 text-right">
                      <span
                        className={`px-2 py-0.5 rounded border text-[10px] font-bold ${
                          r.winner === 'ALTRON'
                            ? TONE_CLASSES.tailwind
                            : r.winner === 'HILEGA'
                              ? TONE_CLASSES.bull
                              : TONE_CLASSES.neutral
                        }`}
                      >
                        {r.winner}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="rounded-xl border border-nv-border bg-nv-surface overflow-x-auto">
            <div className="px-3 py-2 border-b border-nv-border text-xs font-bold text-nv-ink">
              Conviction Tier Real Option Edge (hm_signal_lifecycle.db)
            </div>
            <table className="w-full text-left border-collapse text-xs tabular-nums">
              <thead className="bg-nv-canvas text-[10px] uppercase text-nv-ink-muted border-b border-nv-border">
                <tr>
                  <th className="px-3 py-2">Conviction Tier</th>
                  <th className="px-2 py-2 text-right">Trades (Open)</th>
                  <th className="px-2 py-2 text-right">Live Opt Sample</th>
                  <th className="px-2 py-2 text-right">Avg Peak Gain</th>
                  <th className="px-2 py-2 text-right">Win% (T1 Hit)</th>
                  <th className="px-3 py-2 text-right">Auto Size</th>
                </tr>
              </thead>
              <tbody>
                {h2hData.byConviction.map((c) => {
                  const cv = getConvictionDisplay(c.tier);
                  return (
                    <tr key={c.tier} className="border-b border-nv-border/50">
                      <td className="px-3 py-2">
                        <span className={`px-2 py-0.5 rounded border text-[10px] font-bold ${TONE_CLASSES[cv.tone]}`}>
                          {cv.label}
                        </span>
                      </td>
                      <td className="px-2 py-2 text-right text-nv-ink-2">
                        {c.trades} ({c.openCount})
                      </td>
                      <td className="px-2 py-2 text-right text-nv-ink-muted">{c.liveOptCount}</td>
                      <td
                        className={`px-2 py-2 text-right font-bold font-mono ${
                          c.avgPeakOptGainPct >= 0
                            ? 'text-emerald-700 dark:text-emerald-300'
                            : 'text-rose-700 dark:text-rose-300'
                        }`}
                      >
                        {c.avgPeakOptGainPct > 0 ? '+' : ''}
                        {c.avgPeakOptGainPct.toFixed(1)}%
                      </td>
                      <td className="px-2 py-2 text-right font-mono text-nv-ink">
                        {c.t1HitRatePct.toFixed(1)}%
                      </td>
                      <td className="px-3 py-2 text-right">
                        <span className={`px-2 py-0.5 rounded border text-[10px] font-bold font-mono ${SIZING_STYLE[c.recommendedSize]}`}>
                          {c.recommendedSize}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 4: Stop-Loss Lab (Real 0-API SL Sweep) */}
      {subTab === 'SL' && (
        <div className="space-y-3">
          <div className="rounded-xl border border-nv-border bg-nv-surface p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              {(['HILEGA', 'ALTRON'] as const).map((eng) => (
                <button
                  key={eng}
                  type="button"
                  onClick={() => setSlEngine(eng)}
                  className={`px-3 py-1 rounded-lg border font-bold cursor-pointer ${
                    slEngine === eng
                      ? 'bg-indigo-600 dark:bg-indigo-500 text-white border-indigo-600'
                      : 'bg-nv-canvas text-nv-ink-2 border-nv-border'
                  }`}
                >
                  {eng === 'HILEGA' ? BRAND.engines.momentum.name : BRAND.engines.orb.name}
                </button>
              ))}
              <label className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-nv-canvas border border-nv-border text-nv-ink-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={beAfterT1}
                  onChange={(e) => setBeAfterT1(e.target.checked)}
                  className="accent-emerald-500"
                />
                Move SL → Breakeven after T1 (+10%)
              </label>
              <label
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-nv-canvas border border-nv-border text-nv-ink-2 cursor-pointer"
                title="Deducts 0.5% round-trip drag per trade for brokerage, STT, exchange fees, and bid/ask slippage"
              >
                <input
                  type="checkbox"
                  checked={includeCosts}
                  onChange={(e) => setIncludeCosts(e.target.checked)}
                  className="accent-indigo-500"
                />
                Net of Costs (-0.5% drag)
              </label>
              <select
                aria-label="Entry Time Cutoff"
                value={slCutoff}
                onChange={(e) => setSlCutoff(normalizeSessionCutoff(e.target.value, 'ALL'))}
                className="px-2.5 py-1 rounded-lg bg-nv-canvas border border-nv-border text-nv-ink text-xs font-mono cursor-pointer"
              >
                {SESSION_CUTOFF_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    Entry: {opt.label}
                  </option>
                ))}
              </select>
            </div>
            {slSweep && (
              <span className="font-mono text-nv-ink-muted">
                n={slSweep.totalTrades.toLocaleString()}
                {slSweep.includeCosts ? ` · -${slSweep.costPct ?? 0.5}% drag` : ' · Gross'} · Best:{' '}
                <strong className="text-emerald-700 dark:text-emerald-300">
                  {slSweep.bestSlLabel}
                </strong>{' '}
                · {slSweep.elapsedMs}ms
              </span>
            )}
          </div>

          {slSweep && (
            <div className="rounded-xl border border-nv-border bg-nv-surface overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs tabular-nums">
                <thead className="bg-nv-canvas text-[10px] uppercase text-nv-ink-muted border-b border-nv-border">
                  <tr>
                    <th className="px-3 py-2">Option Initial SL</th>
                    <th className="px-2 py-2 text-right">Win %</th>
                    <th className="px-2 py-2 text-right">Avg Net %</th>
                    <th className="px-2 py-2 text-right">Profit Factor</th>
                    <th className="px-2 py-2 text-right">Worst Loss</th>
                    <th className="px-3 py-2 text-right">Losses Capped</th>
                  </tr>
                </thead>
                <tbody>
                  {slSweep.rows.map((r) => {
                    const isBest = r.slLabel === slSweep.bestSlLabel;
                    return (
                      <tr
                        key={r.slLabel}
                        className={`border-b border-nv-border/50 ${
                          isBest ? 'bg-emerald-500/10' : ''
                        }`}
                      >
                        <td className="px-3 py-2 font-mono font-bold text-nv-ink">
                          {r.slLabel}{' '}
                          {isBest && (
                            <span className="ml-1 px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 text-[9px] border border-emerald-500/40">
                              BEST PF
                            </span>
                          )}
                        </td>
                        <td className="px-2 py-2 text-right font-mono text-nv-ink">
                          {r.winRatePct.toFixed(1)}%
                        </td>
                        <td
                          className={`px-2 py-2 text-right font-mono font-bold ${
                            r.avgNetPct >= 0
                              ? 'text-emerald-700 dark:text-emerald-300'
                              : 'text-rose-700 dark:text-rose-300'
                          }`}
                        >
                          {r.avgNetPct > 0 ? '+' : ''}
                          {r.avgNetPct.toFixed(2)}%
                        </td>
                        <td className="px-2 py-2 text-right font-mono font-bold text-nv-ink">
                          {r.profitFactor.toFixed(2)}
                        </td>
                        <td className="px-2 py-2 text-right font-mono text-rose-700 dark:text-rose-300">
                          {r.worstLossPct.toFixed(2)}%
                        </td>
                        <td className="px-3 py-2 text-right font-mono text-nv-ink-muted">
                          {r.cappedLossCount.toLocaleString()}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {sessionWinData && sessionWinData.rows.length > 0 && (
            <div className="rounded-xl border border-nv-border bg-nv-surface overflow-x-auto">
              <div className="px-3 py-2 border-b border-nv-border flex items-center justify-between text-xs">
                <span className="font-bold text-nv-ink">
                  Win% by Entry Window (IST) — {slEngine === 'ALTRON' ? BRAND.engines.orb.name : `${BRAND.engines.momentum.name} 15m`}
                </span>
                <span className="font-mono text-nv-ink-muted">
                  n={sessionWinData.totalTrades.toLocaleString()} · {sessionWinData.elapsedMs}ms
                </span>
              </div>
              <table className="w-full text-left border-collapse text-xs tabular-nums">
                <thead className="bg-nv-canvas text-[10px] uppercase text-nv-ink-muted border-b border-nv-border">
                  <tr>
                    <th className="px-3 py-2">Session Window</th>
                    <th className="px-2 py-2 text-right">Trades</th>
                    <th className="px-2 py-2 text-right">Hit +10% (T1)</th>
                    <th className="px-2 py-2 text-right">Hit +20% (T2)</th>
                    <th className="px-2 py-2 text-right">Avg Peak</th>
                    <th className="px-3 py-2 text-right">Avg Close</th>
                  </tr>
                </thead>
                <tbody>
                  {sessionWinData.rows.map((w) => {
                    const isLate = w.bucket === 'LATE' || w.bucket === 'FINAL_HOUR';
                    return (
                      <tr
                        key={w.bucket}
                        className={`border-b border-nv-border/50 ${
                          w.bucket === 'MORNING_PRIME'
                            ? 'bg-emerald-500/10'
                            : isLate
                            ? 'bg-amber-500/5'
                            : ''
                        }`}
                      >
                        <td className="px-3 py-2 font-medium text-nv-ink">{w.label}</td>
                        <td className="px-2 py-2 text-right font-mono text-nv-ink-muted">
                          {w.trades.toLocaleString()}
                        </td>
                        <td className="px-2 py-2 text-right font-mono font-bold text-emerald-700 dark:text-emerald-300">
                          {w.hit10Pct.toFixed(1)}%
                        </td>
                        <td className="px-2 py-2 text-right font-mono text-nv-ink">
                          {w.hit20Pct.toFixed(1)}%
                        </td>
                        <td className="px-2 py-2 text-right font-mono text-sky-700 dark:text-sky-300">
                          +{w.avgPeakPct.toFixed(2)}%
                        </td>
                        <td
                          className={`px-3 py-2 text-right font-mono font-bold ${
                            w.avgClosePct >= 0
                              ? 'text-emerald-700 dark:text-emerald-300'
                              : 'text-rose-700 dark:text-rose-300'
                          }`}
                        >
                          {w.avgClosePct > 0 ? '+' : ''}
                          {w.avgClosePct.toFixed(2)}%
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
