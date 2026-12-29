import React, { useCallback, useEffect, useState } from 'react';
import {
  Download,
  Loader2,
  Play,
  Power,
  RefreshCw,
  Save,
  Square,
  Zap,
} from 'lucide-react';
import { authFetch } from '../../lib/authFetch';

type OrbTargetPreset = '5_15_25' | '10_20_30' | '15_30_50';

interface SleeveConfig {
  enabled: boolean;
  minStars: number;
  cutoffIst: string;
  slPct: number;
  targetPreset: OrbTargetPreset;
  beAfterT1: boolean;
  lockT1AfterT2: boolean;
  maxOpenPositions: number;
  capitalInr: number;
  riskPctPerTrade: number;
  fixedRiskInr: number | null;
  telegramAlertsEnabled: boolean;
}

interface SleevePos {
  id: string;
  ticker: string;
  side: 'LONG' | 'SHORT';
  stars: number;
  status: 'OPEN' | 'CLOSED';
  entryDateIst: string;
  entryTimeIst: string;
  exitTimeIst: string | null;
  entryOptionPrice: number;
  currentOptionPrice: number;
  currentGainPct: number;
  peakGainPct: number;
  slPct: number;
  activeSlPct: number;
  targetsPct: [number, number, number];
  t1Hit: boolean;
  t2Hit: boolean;
  t3Hit: boolean;
  riskBudgetInr: number;
  suggestedUnits: number;
  realizedPnlPct: number | null;
  exitReason: string | null;
}

interface SleeveStatus {
  config: SleeveConfig;
  lastTickAtIso: string | null;
  lastBarKey: string | null;
  ticksExecuted: number;
  stats: {
    openCount: number;
    closedCount: number;
    wins: number;
    losses: number;
    winRatePct: number;
    profitFactor: number | null;
    netPnlPct: number;
    avgPnlPct: number;
  };
  openPositions: SleevePos[];
  closedPositions: SleevePos[];
}

const TARGET_PRESETS: Array<{ id: OrbTargetPreset; label: string }> = [
  { id: '5_15_25', label: '5 / 15 / 25%' },
  { id: '10_20_30', label: '10 / 20 / 30%' },
  { id: '15_30_50', label: '15 / 30 / 50%' },
];

export const Orb15m5StarSleevePanel: React.FC = () => {
  const [status, setStatus] = useState<SleeveStatus | null>(null);
  const [draft, setDraft] = useState<SleeveConfig | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  const loadStatus = useCallback(async () => {
    setLoading(true);
    try {
      const res = await authFetch('/api/algo/orb-sleeve/status');
      const json = await res.json();
      if (res.ok && json.ok) {
        setStatus(json.status as SleeveStatus);
        setDraft((prev) => prev ?? (json.status.config as SleeveConfig));
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  const handleSave = async () => {
    if (!draft) return;
    setSaving(true);
    setMsg(null);
    try {
      const res = await authFetch('/api/algo/orb-sleeve/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(draft),
      });
      const json = await res.json();
      if (res.ok && json.ok) {
        setStatus(json.status as SleeveStatus);
        setDraft(json.status.config as SleeveConfig);
        setMsg('Saved');
      } else {
        setMsg(json.error || 'Save failed');
      }
    } finally {
      setSaving(false);
    }
  };

  const handleToggleEnabled = async () => {
    if (!draft) return;
    const next = { ...draft, enabled: !draft.enabled };
    setDraft(next);
    const res = await authFetch('/api/algo/orb-sleeve/config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled: next.enabled }),
    });
    const json = await res.json();
    if (res.ok && json.ok) {
      setStatus(json.status as SleeveStatus);
      setDraft(json.status.config as SleeveConfig);
    }
  };

  const handleRunTick = async () => {
    setMsg('Running...');
    const res = await authFetch('/api/algo/orb-sleeve/tick', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ignoreCutoff: false }),
    });
    const json = await res.json();
    if (res.ok && json.ok) {
      setStatus(json.status as SleeveStatus);
      setMsg(`Opened ${json.result.opened}, Closed ${json.result.closed}`);
    } else {
      setMsg(json.error || 'Tick failed');
    }
  };

  const handleSquareOff = async () => {
    const res = await authFetch('/api/algo/orb-sleeve/square-off', { method: 'POST' });
    const json = await res.json();
    if (res.ok && json.ok) {
      setStatus(json.status as SleeveStatus);
      setMsg(`Squared off ${json.closedCount}`);
    }
  };

  if (!status || !draft) {
    return (
      <div className="rounded-xl border border-nv-border bg-nv-surface p-3 text-xs text-nv-muted flex items-center gap-2">
        <Loader2 className="w-3.5 h-3.5 animate-spin" /> Loading 15m ORB 5★+ Paper Sleeve...
      </div>
    );
  }

  const allPositions = [...status.openPositions, ...status.closedPositions.slice(0, 15)];

  return (
    <div className="rounded-xl border border-cyan-500/35 bg-nv-surface p-3.5 space-y-3 text-xs">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <Zap className="w-4 h-4 text-cyan-400" />
          <span className="text-sm font-bold text-nv-text">Independent Paper Sleeve: 15m ORB 5★+</span>
          <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border ${status.config.enabled ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40' : 'bg-slate-600/30 text-slate-300 border-slate-500/40'}`}>
            {status.config.enabled ? 'ACTIVE (PAPER)' : 'PAUSED'}
          </span>
          {status.lastBarKey && <span className="text-[11px] text-nv-muted">Last tick: {status.lastBarKey}</span>}
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => void handleToggleEnabled()}
            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md border font-semibold ${draft.enabled ? 'border-amber-500/40 bg-amber-500/15 text-amber-300' : 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'}`}
          >
            <Power className="w-3.5 h-3.5" /> {draft.enabled ? 'Pause' : 'Enable'}
          </button>
          <button
            type="button"
            onClick={() => void handleRunTick()}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-cyan-500/40 bg-cyan-500/15 text-cyan-300 font-semibold"
          >
            <Play className="w-3.5 h-3.5" /> Run Tick
          </button>
          <button
            type="button"
            onClick={() => void handleSquareOff()}
            disabled={status.stats.openCount === 0}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-rose-500/40 bg-rose-500/15 text-rose-300 font-semibold disabled:opacity-40"
          >
            <Square className="w-3.5 h-3.5" /> Square Off
          </button>
          <a
            href="/api/algo/orb-sleeve/export-csv"
            download
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-nv-border bg-nv-bg text-nv-text hover:bg-nv-surface"
          >
            <Download className="w-3.5 h-3.5" /> CSV
          </a>
          <button
            type="button"
            onClick={() => void loadStatus()}
            className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-nv-border bg-nv-bg text-nv-text"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
          {msg && <span className="text-[11px] text-cyan-300">{msg}</span>}
        </div>
      </div>

      {/* Variable Controls */}
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2 pt-2 border-t border-nv-border/60 text-[11px]">
        <label className="text-nv-muted">
          Cutoff (IST)
          <input type="text" value={draft.cutoffIst} onChange={(e) => setDraft({ ...draft, cutoffIst: e.target.value })} className="mt-0.5 w-full rounded border border-nv-border bg-nv-bg px-1.5 py-1 text-nv-text" />
        </label>
        <label className="text-nv-muted">
          SL % (0 = No SL)
          <input type="number" min={0} max={90} value={draft.slPct} onChange={(e) => setDraft({ ...draft, slPct: Number(e.target.value) || 0 })} className="mt-0.5 w-full rounded border border-nv-border bg-nv-bg px-1.5 py-1 text-nv-text" />
        </label>
        <label className="text-nv-muted">
          Targets
          <select value={draft.targetPreset} onChange={(e) => setDraft({ ...draft, targetPreset: e.target.value as OrbTargetPreset })} className="mt-0.5 w-full rounded border border-nv-border bg-nv-bg px-1.5 py-1 text-nv-text">
            {TARGET_PRESETS.map((p) => (
              <option key={p.id} value={p.id}>{p.label}</option>
            ))}
          </select>
        </label>
        <label className="text-nv-muted">
          Min Stars
          <input type="number" min={1} max={7} value={draft.minStars} onChange={(e) => setDraft({ ...draft, minStars: Math.max(1, Math.min(7, Number(e.target.value) || 5)) })} className="mt-0.5 w-full rounded border border-nv-border bg-nv-bg px-1.5 py-1 text-nv-text" />
        </label>
        <label className="text-nv-muted">
          Max Open Pos
          <input type="number" min={1} max={25} value={draft.maxOpenPositions} onChange={(e) => setDraft({ ...draft, maxOpenPositions: Math.max(1, Number(e.target.value) || 5) })} className="mt-0.5 w-full rounded border border-nv-border bg-nv-bg px-1.5 py-1 text-nv-text" />
        </label>
        <label className="text-nv-muted">
          Capital (₹)
          <input type="number" step={10000} value={draft.capitalInr} onChange={(e) => setDraft({ ...draft, capitalInr: Number(e.target.value) || 500000 })} className="mt-0.5 w-full rounded border border-nv-border bg-nv-bg px-1.5 py-1 text-nv-text" />
        </label>
        <label className="text-nv-muted">
          Risk % / Trade
          <input type="number" step={0.25} value={draft.riskPctPerTrade} onChange={(e) => setDraft({ ...draft, riskPctPerTrade: Number(e.target.value) || 1 })} className="mt-0.5 w-full rounded border border-nv-border bg-nv-bg px-1.5 py-1 text-nv-text" />
        </label>
        <div className="flex items-end">
          <button
            type="button"
            onClick={() => void handleSave()}
            disabled={saving}
            className="w-full inline-flex items-center justify-center gap-1 px-2.5 py-1 rounded-md bg-emerald-500/20 border border-emerald-500/40 text-emerald-300 font-semibold hover:bg-emerald-500/30 disabled:opacity-50"
          >
            {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />} Save
          </button>
        </div>
      </div>

      {/* Quick Checkboxes + KPI Strip */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
        <div className="flex flex-wrap items-center gap-3 text-nv-muted">
          <label className="inline-flex items-center gap-1 cursor-pointer"><input type="checkbox" checked={draft.beAfterT1} onChange={(e) => setDraft({ ...draft, beAfterT1: e.target.checked })} />BE after T1</label>
          <label className="inline-flex items-center gap-1 cursor-pointer"><input type="checkbox" checked={draft.lockT1AfterT2} onChange={(e) => setDraft({ ...draft, lockT1AfterT2: e.target.checked })} />Lock T1 after T2</label>
          <label className="inline-flex items-center gap-1 cursor-pointer"><input type="checkbox" checked={draft.telegramAlertsEnabled} onChange={(e) => setDraft({ ...draft, telegramAlertsEnabled: e.target.checked })} />Telegram [ORB-15M-5★]</label>
        </div>
        <div className="flex flex-wrap items-center gap-3 font-mono">
          <span>Open: <strong className="text-cyan-300">{status.stats.openCount}/{status.config.maxOpenPositions}</strong></span>
          <span>Closed: <strong>{status.stats.closedCount}</strong></span>
          <span>WR: <strong className="text-emerald-300">{status.stats.winRatePct}%</strong></span>
          <span>PF: <strong className="text-cyan-300">{status.stats.profitFactor ?? '—'}</strong></span>
          <span>Net: <strong className={status.stats.netPnlPct >= 0 ? 'text-emerald-300' : 'text-rose-300'}>{status.stats.netPnlPct >= 0 ? '+' : ''}{status.stats.netPnlPct}%</strong></span>
        </div>
      </div>

      {/* Ledger */}
      {allPositions.length > 0 && (
        <div className="rounded-lg border border-nv-border overflow-x-auto">
          <table className="w-full text-[11px] whitespace-nowrap">
            <thead className="bg-nv-bg/70 text-nv-muted border-b border-nv-border">
              <tr>
                <th className="px-2 py-1 text-left">Ticker</th>
                <th className="px-2 py-1 text-center">Side</th>
                <th className="px-2 py-1 text-center">★</th>
                <th className="px-2 py-1 text-center">Time</th>
                <th className="px-2 py-1 text-right">Entry</th>
                <th className="px-2 py-1 text-right">Units</th>
                <th className="px-2 py-1 text-center">Targets</th>
                <th className="px-2 py-1 text-center">Active SL</th>
                <th className="px-2 py-1 text-right">Gain %</th>
                <th className="px-2 py-1 text-center">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-nv-border/50">
              {allPositions.map((p) => {
                const gain = p.status === 'CLOSED' ? (p.realizedPnlPct ?? p.currentGainPct) : p.currentGainPct;
                return (
                  <tr key={p.id}>
                    <td className="px-2 py-1 font-bold text-nv-text">{p.ticker}</td>
                    <td className={`px-2 py-1 text-center font-semibold ${p.side === 'LONG' ? 'text-emerald-300' : 'text-rose-300'}`}>{p.side}</td>
                    <td className="px-2 py-1 text-center text-amber-300">{p.stars}★</td>
                    <td className="px-2 py-1 text-center text-nv-muted">{p.entryTimeIst}</td>
                    <td className="px-2 py-1 text-right text-nv-text">₹{p.entryOptionPrice.toFixed(2)}</td>
                    <td className="px-2 py-1 text-right text-nv-text">{p.suggestedUnits}</td>
                    <td className="px-2 py-1 text-center text-nv-muted">{p.targetsPct.join('/')}</td>
                    <td className="px-2 py-1 text-center text-rose-300">{p.slPct === 0 && !p.t1Hit ? 'NO SL' : `${p.activeSlPct}%`}</td>
                    <td className={`px-2 py-1 text-right font-semibold ${gain >= 0 ? 'text-emerald-300' : 'text-rose-300'}`}>{gain >= 0 ? '+' : ''}{gain.toFixed(2)}%</td>
                    <td className="px-2 py-1 text-center text-nv-muted">{p.status === 'OPEN' ? 'OPEN' : p.exitReason ?? 'CLOSED'}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};
