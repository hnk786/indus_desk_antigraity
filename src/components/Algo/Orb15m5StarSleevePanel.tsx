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
import {
  computeRunningCumulativePnlMap,
  formatInr,
  formatIstParts,
  formatShortExpiry,
  QUANT_EXIT_MODE_LABELS,
  QUANT_EXIT_MODE_LOTS,
  QUANT_EXIT_MODES,
  type DailyCapitalMetrics,
  type QuantExitMode,
  type TrancheLegRecord,
} from '../../../shared/paperTradeMetrics';
import { SL_PRESETS_BY_TF, TARGET_PRESETS_BY_TF } from '../../../shared/quantTargetPresets';
import { DailyCapitalSummaryStrip } from './DailyCapitalSummaryStrip';

type OrbTargetPreset = '5_15_25' | '10_20_30' | '15_30_50';

interface SleeveConfig {
  enabled: boolean;
  minStars: number;
  cutoffIst: string;
  slPct: number;
  targetPreset: OrbTargetPreset;
  customTargetsPct?: [number, number, number] | null;
  sizingMode?: 'LOT_MULTIPLE' | 'FIXED_RISK';
  exitMode?: QuantExitMode;
  lotMultiplier?: number;
  beBufferPct?: number;
  roundTripCostPct?: number;
  beAfterT1: boolean;
  lockT1AfterT2: boolean;
  maxOpenPositions: number;
  capitalInr: number;
  riskPctPerTrade: number;
  fixedRiskInr: number | null;
  telegramAlertsEnabled: boolean;
}

interface SleevePreviewPayload {
  ok: true;
  dateIst: string;
  exitMode: QuantExitMode;
  lotMultiplier: number;
  slPct: number;
  targetsPct: [number, number, number];
  beBufferPct: number;
  roundTripCostPct: number;
  current: DailyCapitalMetrics;
  whatIf: DailyCapitalMetrics;
}

interface SleevePos {
  id: string;
  ticker: string;
  side: 'LONG' | 'SHORT';
  stars: number;
  status: 'OPEN' | 'CLOSED';
  entryDateIst: string;
  entryTimeIst: string;
  signalTimeIst?: string | null;
  exitDateIst?: string | null;
  exitTimeIst: string | null;
  openedAtIso?: string;
  closedAtIso?: string | null;
  entryOptionPrice: number;
  currentOptionPrice: number;
  exitOptionPrice?: number | null;
  priceKind?: 'OPTION' | 'SPOT';
  contractKey?: string | null;
  optionType?: 'CE' | 'PE' | null;
  strike?: number | null;
  expiryDateIst?: string | null;
  contractLabel?: string | null;
  marginRequiredInr?: number | null;
  pnlInr?: number | null;
  lotSize?: number | null;
  lots?: number | null;
  exitMode?: QuantExitMode;
  costPct?: number;
  trancheLegs?: TrancheLegRecord[];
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
  dailyMetrics?: {
    today: DailyCapitalMetrics;
    byDay: DailyCapitalMetrics[];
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
  const [previewing, setPreviewing] = useState(false);
  const [preview, setPreview] = useState<SleevePreviewPayload | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [scope, setScope] = useState<'TODAY' | 'ALL'>('TODAY');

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

  const handlePreviewWhatIf = async () => {
    if (!draft) return;
    setPreviewing(true);
    setMsg(null);
    try {
      const res = await authFetch('/api/algo/orb-sleeve/recalc-preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(draft),
      });
      const json = await res.json();
      if (res.ok && json.ok) {
        setPreview(json as SleevePreviewPayload);
        setMsg(`What-If preview ready for ${json.dateIst} (non-destructive, nothing saved).`);
      } else {
        setMsg(json.error || 'Preview failed');
      }
    } finally {
      setPreviewing(false);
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
          <Zap className="w-4 h-4 text-cyan-600 dark:text-cyan-400" />
          <span className="text-sm font-bold text-nv-ink">Independent Paper Sleeve: 15m ORB 5★+</span>
          <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border ${status.config.enabled ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-600/35' : 'bg-nv-canvas text-nv-ink-muted border-nv-border'}`}>
            {status.config.enabled ? 'ACTIVE (PAPER)' : 'PAUSED'}
          </span>
          {status.lastBarKey && <span className="text-[11px] text-nv-ink-muted">Last tick: {status.lastBarKey}</span>}
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => void handleToggleEnabled()}
            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md border font-semibold cursor-pointer ${draft.enabled ? 'border-amber-600/40 bg-amber-500/15 text-amber-800 dark:text-amber-300' : 'border-emerald-600/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'}`}
          >
            <Power className="w-3.5 h-3.5" /> {draft.enabled ? 'Pause' : 'Enable'}
          </button>
          <button
            type="button"
            onClick={() => void handleRunTick()}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-cyan-600/40 bg-cyan-500/15 text-cyan-800 dark:text-cyan-300 font-semibold cursor-pointer"
          >
            <Play className="w-3.5 h-3.5" /> Run Tick
          </button>
          <button
            type="button"
            onClick={() => void handleSquareOff()}
            disabled={status.stats.openCount === 0}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-rose-600/40 bg-rose-500/15 text-rose-700 dark:text-rose-300 font-semibold disabled:opacity-40 cursor-pointer"
          >
            <Square className="w-3.5 h-3.5" /> Square Off
          </button>
          <a
            href="/api/algo/orb-sleeve/export-csv"
            download
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-nv-border bg-nv-canvas text-nv-ink hover:bg-nv-surface"
          >
            <Download className="w-3.5 h-3.5" /> CSV
          </a>
          <button
            type="button"
            onClick={() => void loadStatus()}
            className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-nv-border bg-nv-canvas text-nv-ink cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
          {msg && <span className="text-[11px] font-medium text-cyan-800 dark:text-cyan-300">{msg}</span>}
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
            className="w-full inline-flex items-center justify-center gap-1 px-2.5 py-1 rounded-md bg-emerald-500/20 border border-emerald-600/40 text-emerald-800 dark:text-emerald-300 font-semibold hover:bg-emerald-500/30 disabled:opacity-50 cursor-pointer"
          >
            {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />} Save
          </button>
        </div>
      </div>

      {/* Quick Checkboxes + KPI Strip */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
        <div className="flex flex-wrap items-center gap-3 text-nv-ink-muted">
          <label className="inline-flex items-center gap-1 cursor-pointer"><input type="checkbox" checked={draft.beAfterT1} onChange={(e) => setDraft({ ...draft, beAfterT1: e.target.checked })} />BE after T1</label>
          <label className="inline-flex items-center gap-1 cursor-pointer"><input type="checkbox" checked={draft.lockT1AfterT2} onChange={(e) => setDraft({ ...draft, lockT1AfterT2: e.target.checked })} />Lock T1 after T2</label>
          <label className="inline-flex items-center gap-1 cursor-pointer"><input type="checkbox" checked={draft.telegramAlertsEnabled} onChange={(e) => setDraft({ ...draft, telegramAlertsEnabled: e.target.checked })} />Telegram [ORB-15M-5★]</label>
        </div>
        <div className="flex flex-wrap items-center gap-3 font-mono">
          <span>Open: <strong className="text-cyan-700 dark:text-cyan-300">{status.stats.openCount}/{status.config.maxOpenPositions}</strong></span>
          <span>Closed: <strong>{status.stats.closedCount}</strong></span>
          <span>WR: <strong className="text-emerald-700 dark:text-emerald-300">{status.stats.winRatePct}%</strong></span>
          <span>PF: <strong className="text-cyan-700 dark:text-cyan-300">{status.stats.profitFactor ?? '—'}</strong></span>
          <span>Net: <strong className={status.stats.netPnlPct >= 0 ? 'text-emerald-700 dark:text-emerald-300' : 'text-rose-700 dark:text-rose-300'}>{status.stats.netPnlPct >= 0 ? '+' : ''}{status.stats.netPnlPct}%</strong></span>
        </div>
      </div>

      {/* Quant Journal Parity Controls (7 Exit Modes · Multi-Lot · Custom T1/T2/T3 · SL=0 · What-If) */}
      {(() => {
        const effExit: QuantExitMode = draft.exitMode ?? 'WHOLE_LOT_TRAIL';
        const effMult = Math.max(1, draft.lotMultiplier ?? 1);
        const effLots = QUANT_EXIT_MODE_LOTS[effExit] * effMult;
        const presetTargets: [number, number, number] =
          draft.targetPreset === '5_15_25'
            ? [5, 15, 25]
            : draft.targetPreset === '15_30_50'
              ? [15, 30, 50]
              : [10, 20, 30];
        const effTargets = draft.customTargetsPct ?? presetTargets;
        const setTargetAt = (idx: 0 | 1 | 2, val: number) => {
          const next: [number, number, number] = [effTargets[0], effTargets[1], effTargets[2]];
          next[idx] = val;
          setDraft({ ...draft, customTargetsPct: next });
        };
        return (
          <div className="rounded-lg border border-nv-border bg-nv-canvas p-2.5 space-y-2 text-[10.5px]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-bold text-nv-ink">Quant Journal Parity</span>
                <span className="px-1.5 py-0.5 rounded border border-nv-border bg-nv-surface font-mono text-[10px] text-nv-accent font-semibold">
                  {effLots}L / trade
                </span>
              </div>
              <button
                type="button"
                disabled={previewing}
                onClick={() => void handlePreviewWhatIf()}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-nv-accent/40 bg-nv-accent/10 text-nv-accent font-semibold hover:bg-nv-accent/20 cursor-pointer disabled:opacity-50"
              >
                {previewing ? <Loader2 className="w-3 h-3 animate-spin" /> : null}
                Preview What-If (No Save)
              </button>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2">
              <label className="text-nv-ink-muted col-span-2">
                Exit Mode (7 Quant Modes)
                <select
                  value={effExit}
                  onChange={(e) => setDraft({ ...draft, exitMode: e.target.value as QuantExitMode })}
                  className="mt-0.5 w-full rounded border border-nv-border bg-nv-surface px-1.5 py-1 text-nv-ink font-mono text-[10.5px]"
                >
                  {QUANT_EXIT_MODES.map((m) => (
                    <option key={m} value={m}>
                      {QUANT_EXIT_MODE_LABELS[m]}
                    </option>
                  ))}
                </select>
              </label>
              <label className="text-nv-ink-muted">
                Sizing Mode
                <select
                  value={draft.sizingMode ?? 'LOT_MULTIPLE'}
                  onChange={(e) =>
                    setDraft({ ...draft, sizingMode: e.target.value as 'LOT_MULTIPLE' | 'FIXED_RISK' })
                  }
                  className="mt-0.5 w-full rounded border border-nv-border bg-nv-surface px-1.5 py-1 text-nv-ink font-mono text-[10.5px]"
                >
                  <option value="LOT_MULTIPLE">Lot Multiple</option>
                  <option value="FIXED_RISK">Fixed Risk ₹</option>
                </select>
              </label>
              <label className="text-nv-ink-muted">
                Lot Mult (1–50)
                <input
                  type="number"
                  min={1}
                  max={50}
                  value={effMult}
                  onChange={(e) =>
                    setDraft({ ...draft, lotMultiplier: Math.max(1, Math.min(50, Number(e.target.value) || 1)) })
                  }
                  className="mt-0.5 w-full rounded border border-nv-border bg-nv-surface px-1.5 py-1 text-nv-ink font-mono"
                />
              </label>
              <label className="text-nv-ink-muted">
                BE Buffer %
                <input
                  type="number"
                  min={0}
                  max={20}
                  step={0.1}
                  value={draft.beBufferPct ?? 0}
                  onChange={(e) => setDraft({ ...draft, beBufferPct: Math.max(0, Number(e.target.value) || 0) })}
                  className="mt-0.5 w-full rounded border border-nv-border bg-nv-surface px-1.5 py-1 text-nv-ink font-mono"
                />
              </label>
              <label className="text-nv-ink-muted">
                Round-Trip Cost %
                <input
                  type="number"
                  min={0}
                  max={5}
                  step={0.1}
                  value={draft.roundTripCostPct ?? 1.5}
                  onChange={(e) =>
                    setDraft({ ...draft, roundTripCostPct: Math.max(0, Math.min(5, Number(e.target.value) || 0)) })
                  }
                  className="mt-0.5 w-full rounded border border-nv-border bg-nv-surface px-1.5 py-1 text-nv-ink font-mono"
                />
              </label>
              <div className="text-nv-ink-muted">
                <span>Custom T1/T2/T3%</span>
                <div className="mt-0.5 grid grid-cols-3 gap-1">
                  {([0, 1, 2] as const).map((i) => (
                    <input
                      key={i}
                      type="number"
                      min={1}
                      max={500}
                      value={effTargets[i]}
                      onChange={(e) => setTargetAt(i, Number(e.target.value) || 1)}
                      className="w-full rounded border border-nv-border bg-nv-surface px-1 py-1 text-nv-ink font-mono text-center"
                    />
                  ))}
                </div>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex flex-wrap items-center gap-1">
                <span className="text-nv-ink-muted">SL%:</span>
                {SL_PRESETS_BY_TF['15m'].map((sl) => (
                  <button
                    key={sl}
                    type="button"
                    onClick={() => setDraft({ ...draft, slPct: sl })}
                    className={`px-1.5 py-0.5 rounded border font-mono text-[10px] cursor-pointer ${
                      draft.slPct === sl
                        ? 'bg-nv-primary text-nv-on-primary border-nv-primary font-bold'
                        : 'bg-nv-surface border-nv-border text-nv-ink-muted hover:text-nv-ink'
                    }`}
                  >
                    {sl === 0 ? 'No SL' : `${sl}%`}
                  </button>
                ))}
              </div>
              <div className="flex flex-wrap items-center gap-1">
                <span className="text-nv-ink-muted">Targets:</span>
                {TARGET_PRESETS_BY_TF['15m'].map((t) => {
                  const key = t.join('/');
                  const active = effTargets.join('/') === key;
                  return (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setDraft({ ...draft, customTargetsPct: [t[0], t[1], t[2]] })}
                      className={`px-1.5 py-0.5 rounded border font-mono text-[10px] cursor-pointer ${
                        active
                          ? 'bg-nv-primary text-nv-on-primary border-nv-primary font-bold'
                          : 'bg-nv-surface border-nv-border text-nv-ink-muted hover:text-nv-ink'
                      }`}
                    >
                      {key}
                    </button>
                  );
                })}
              </div>
            </div>
            {preview && (
              <div className="rounded border border-nv-accent/35 bg-nv-surface px-2.5 py-1.5 font-mono text-[10.5px] flex flex-wrap items-center justify-between gap-2 tabular-nums">
                <span className="text-nv-ink-muted">
                  What-If ({preview.dateIst} · {QUANT_EXIT_MODE_LABELS[preview.exitMode]} · {preview.lotMultiplier}× · SL {preview.slPct === 0 ? 'OFF' : `${preview.slPct}%`} · {preview.targetsPct.join('/')})
                </span>
                <div className="flex flex-wrap items-center gap-3">
                  <span>
                    Current: <strong className={preview.current.totalPnlInr >= 0 ? 'text-nv-positive' : 'text-nv-negative'}>{formatInr(preview.current.totalPnlInr, true)}</strong> ({preview.current.roiOnPeakMarginPct.toFixed(1)}% ROI on {formatInr(preview.current.peakMarginInr)})
                  </span>
                  <span>→</span>
                  <span>
                    What-If: <strong className={preview.whatIf.totalPnlInr >= 0 ? 'text-nv-positive' : 'text-nv-negative'}>{formatInr(preview.whatIf.totalPnlInr, true)}</strong> ({preview.whatIf.roiOnPeakMarginPct.toFixed(1)}% ROI on {formatInr(preview.whatIf.peakMarginInr)} · Sum {preview.whatIf.cumulativeGainPctSum >= 0 ? '+' : ''}{preview.whatIf.cumulativeGainPctSum.toFixed(1)}%)
                  </span>
                </div>
              </div>
            )}
          </div>
        );
      })()}

      {/* Daily Capital Summary & Ledger */}
      {(() => {
        const todayKey = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
        const rawAll = [...status.openPositions, ...status.closedPositions];
        const todayRows = rawAll.filter((p) => p.entryDateIst === todayKey);
        const shownRows = scope === 'TODAY' ? todayRows : rawAll.slice(0, 80);
        const activeDay =
          scope === 'TODAY' && (status.dailyMetrics?.today?.tradesCount ?? 0) > 0
            ? status.dailyMetrics!.today
            : status.dailyMetrics?.byDay?.[0] ?? status.dailyMetrics?.today ?? null;
        const cumulMap = computeRunningCumulativePnlMap(
          shownRows.map((p) => ({
            id: p.id,
            dateIst: p.entryDateIst,
            status: p.status,
            openedAtIso: p.openedAtIso,
            closedAtIso: p.closedAtIso,
            entryTimeIst: p.entryTimeIst,
            exitTimeIst: p.exitTimeIst,
            marginRequiredInr: p.marginRequiredInr ?? null,
            pnlInr: p.pnlInr ?? null,
            gainPct: p.status === 'CLOSED' ? (p.realizedPnlPct ?? p.currentGainPct) : p.currentGainPct,
            isSpotFallback: p.priceKind === 'SPOT',
          })),
        );
        return (
          <div className="space-y-2.5">
            {activeDay && (
              <DailyCapitalSummaryStrip
                metrics={activeDay}
                title={`15m ORB 5★+ Daily Capital & P&L (${activeDay.dateIst})`}
                extraRight={
                  <div className="inline-flex rounded border border-nv-border overflow-hidden text-[10px] font-mono">
                    <button
                      type="button"
                      onClick={() => setScope('TODAY')}
                      className={`px-2 py-0.5 cursor-pointer ${
                        scope === 'TODAY'
                          ? 'bg-nv-primary text-nv-on-primary font-bold'
                          : 'bg-nv-surface text-nv-ink-muted hover:text-nv-ink'
                      }`}
                    >
                      Today ({todayRows.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setScope('ALL')}
                      className={`px-2 py-0.5 cursor-pointer ${
                        scope === 'ALL'
                          ? 'bg-nv-primary text-nv-on-primary font-bold'
                          : 'bg-nv-surface text-nv-ink-muted hover:text-nv-ink'
                      }`}
                    >
                      All ({rawAll.length})
                    </button>
                  </div>
                }
              />
            )}

            {shownRows.length > 0 && (
              <div className="rounded-lg border border-nv-border bg-nv-surface overflow-x-auto">
                <table className="w-full text-[11px] whitespace-nowrap tabular-nums">
                  <thead className="bg-nv-canvas text-nv-ink-muted border-b border-nv-border text-[10px] uppercase">
                    <tr>
                      <th className="px-2.5 py-1.5 text-left">Contract</th>
                      <th className="px-2 py-1.5 text-center">Side / ★</th>
                      <th className="px-2 py-1.5 text-left">Entry (₹ · IST)</th>
                      <th className="px-2 py-1.5 text-left">LTP / Exit (₹ · IST)</th>
                      <th className="px-2 py-1.5 text-right">Units</th>
                      <th className="px-2 py-1.5 text-right">Margin</th>
                      <th className="px-2 py-1.5 text-center">Targets / SL</th>
                      <th className="px-2 py-1.5 text-right">P&amp;L (₹ / %)</th>
                      <th className="px-2 py-1.5 text-right">Cumul. ₹</th>
                      <th className="px-2.5 py-1.5 text-center">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-nv-border/50 font-mono">
                    {shownRows.map((p) => {
                      const gain = p.status === 'CLOSED' ? (p.realizedPnlPct ?? p.currentGainPct) : p.currentGainPct;
                      const isSpot = p.priceKind === 'SPOT';
                      const exp = formatShortExpiry(p.expiryDateIst);
                      const strikeLabel =
                        p.strike && p.optionType
                          ? `${p.strike} ${p.optionType}`
                          : p.side === 'LONG'
                            ? 'CE'
                            : 'PE';
                      const fillTime = formatIstParts(p.openedAtIso)?.timeIst;
                      const exitPx = p.status === 'CLOSED' ? p.exitOptionPrice : p.currentOptionPrice;
                      const exitTime =
                        p.status === 'CLOSED'
                          ? (p.exitTimeIst ?? formatIstParts(p.closedAtIso)?.timeIst ?? '—')
                          : 'LIVE';
                      const cumul = cumulMap[p.id] ?? 0;
                      return (
                        <tr key={p.id}>
                          <td className="px-2.5 py-1.5">
                            <div className="font-bold text-nv-ink">
                              {p.ticker}{' '}
                              <span className="text-nv-accent">{strikeLabel}</span>
                              {isSpot && (
                                <span className="ml-1 px-1 py-0 rounded border border-nv-warn/40 bg-nv-warn/15 text-[9px] text-nv-warn">
                                  SPOT
                                </span>
                              )}
                            </div>
                            {exp && <div className="text-[9.5px] text-nv-ink-subtle">Exp {exp}</div>}
                          </td>
                          <td className="px-2 py-1.5 text-center">
                            <span className={`font-semibold ${p.side === 'LONG' ? 'text-nv-positive' : 'text-nv-negative'}`}>
                              {p.side}
                            </span>{' '}
                            <span className="text-nv-warn">{p.stars}★</span>
                          </td>
                          <td className="px-2 py-1.5">
                            <div className="font-bold text-nv-ink">₹{p.entryOptionPrice.toFixed(2)}</div>
                            <div className="text-[9.5px] text-nv-ink-subtle">
                              {p.entryTimeIst} IST
                              {fillTime && fillTime !== `${p.entryTimeIst} IST`
                                ? ` (fill ${fillTime.replace(' IST', '')})`
                                : ''}
                            </div>
                          </td>
                          <td className="px-2 py-1.5">
                            <div className="font-bold text-nv-ink">
                              {exitPx !== null && exitPx !== undefined ? `₹${exitPx.toFixed(2)}` : '—'}
                            </div>
                            <div className="text-[9.5px] text-nv-ink-subtle">{exitTime}</div>
                          </td>
                          <td className="px-2 py-1.5 text-right text-nv-ink">
                            {isSpot ? (
                              '—'
                            ) : (
                              <div>
                                <div>{p.suggestedUnits.toLocaleString('en-IN')}</div>
                                {p.lots && p.lotSize ? (
                                  <div className="text-[9.5px] text-nv-ink-subtle">{p.lots}L×{p.lotSize}</div>
                                ) : null}
                              </div>
                            )}
                          </td>
                          <td className="px-2 py-1.5 text-right font-semibold text-nv-ink">
                            {isSpot ? '—' : formatInr(p.marginRequiredInr)}
                          </td>
                          <td className="px-2 py-1.5 text-center text-[10px] text-nv-ink-muted">
                            <div>{p.targetsPct.join('/')}</div>
                            <div className={p.slPct === 0 && !p.t1Hit ? 'text-nv-warn' : 'text-nv-negative'}>
                              {p.slPct === 0 && !p.t1Hit ? 'NO SL' : `${p.activeSlPct}%`}
                            </div>
                          </td>
                          <td className="px-2 py-1.5 text-right">
                            <div className={`font-bold ${gain >= 0 ? 'text-nv-positive' : 'text-nv-negative'}`}>
                              {isSpot ? '—' : formatInr(p.pnlInr, true)}
                            </div>
                            <div className={`text-[10px] ${gain >= 0 ? 'text-nv-positive' : 'text-nv-negative'}`}>
                              {gain >= 0 ? '+' : ''}
                              {gain.toFixed(2)}%
                            </div>
                          </td>
                          <td className={`px-2 py-1.5 text-right font-bold ${cumul >= 0 ? 'text-nv-positive' : 'text-nv-negative'}`}>
                            {formatInr(cumul, true)}
                          </td>
                          <td className="px-2.5 py-1.5 text-center text-[10px] text-nv-ink-muted">
                            <div>{p.status === 'OPEN' ? 'OPEN' : p.exitReason ?? 'CLOSED'}</div>
                            {Array.isArray(p.trancheLegs) && p.trancheLegs.some((l) => l.leg !== 'OPEN') && (
                              <div className="flex flex-wrap justify-center gap-0.5 mt-0.5">
                                {p.trancheLegs
                                  .filter((l) => l.leg !== 'OPEN')
                                  .map((l, idx) => (
                                    <span
                                      key={idx}
                                      className="px-1 rounded border border-nv-border bg-nv-canvas text-[8.5px]"
                                    >
                                      {l.leg}:{l.lots}L
                                    </span>
                                  ))}
                              </div>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        );
      })()}
    </div>
  );
};
