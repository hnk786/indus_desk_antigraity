import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  OctagonAlert,
  Play,
  RefreshCw,
  RotateCcw,
  Save,
  ShieldAlert,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import type {
  ExitSplitPreset,
  FnoExecutionMode,
  GateFunnelSummary,
  OrchestratorAuditEntry,
  OrchestratorConfig,
  OrchestratorMode,
  OrchestratorPresetId,
  OrchestratorTimeframe,
  PaperAlgoPosition,
  PendingApprovalCard,
  SideFilter,
  TrackRecordSummary,
} from '../../../server/services/algoOrchestrator';
import { normalizeSessionCutoff, SESSION_CUTOFF_OPTIONS } from '../../../shared/sessionWindow';
import {
  computeRunningCumulativePnlMap,
  formatInr,
  formatIstParts,
  formatShortExpiry,
  parseContractKey,
  QUANT_EXIT_MODE_LABELS,
  QUANT_EXIT_MODE_LOTS,
  QUANT_EXIT_MODES,
  type DailyCapitalMetrics,
  type QuantExitMode,
} from '../../../shared/paperTradeMetrics';
import {
  DEFAULT_TARGETS_BY_TF,
  normalizeJournalTimeframe,
  SL_PRESETS_BY_TF,
  TARGET_PRESETS_BY_TF,
} from '../../../shared/quantTargetPresets';
import { DailyCapitalSummaryStrip } from '../Algo/DailyCapitalSummaryStrip';
import { TONE_CLASSES } from '../../utils/setupDisplayLabels';

type SizingOption = '1.5x' | '1.0x' | '0.5x';

const PRESET_BUTTONS: Array<{
  id: Exclude<OrchestratorPresetId, 'CUSTOM'>;
  label: string;
  desc: string;
}> = [
  { id: 'CROWN_JEWEL', label: '👑 A+++ Crown Jewel', desc: 'Ultra-selective (0–2/day) · VRP<0% · <2 ATR · No Opp OI' },
  { id: 'INTRADAY_AP_PLUS', label: '⚡ A++ Intraday ORB✓', desc: 'Active Paper · 15m · 6★+ · ORB ✓ · Regime · 1.5x/1.0x' },
  { id: 'APEX_PP', label: 'Apex A++ (80%+)', desc: '15m · <12:00 · Regime · RVOL≥1.5 · -20% SL' },
  { id: 'SNIPER', label: 'Sniper Edge', desc: '1.5x · 6★+ · ORB ✓ · <12:00' },
  { id: 'BALANCED', label: 'Balanced Daily', desc: '15m+1h · 5★+ · 1/3-1/3-1/3' },
  { id: 'THETA', label: 'Theta Harvester', desc: 'VRP ≥12% · IVP ≥70% · +40% SL' },
  { id: 'DUAL', label: 'All-Weather Dual', desc: 'Buyer + VRP Spread · Max 6' },
];

const EXIT_SPLIT_OPTIONS: Array<{ id: ExitSplitPreset; label: string }> = QUANT_EXIT_MODES.map((id) => ({
  id,
  label: QUANT_EXIT_MODE_LABELS[id],
}));

interface OrchestratorPreviewPayload {
  ok: true;
  dateIst: string;
  exitMode: QuantExitMode;
  lotMultiplier: number;
  beBufferPct: number;
  roundTripCostPct: number;
  current: DailyCapitalMetrics;
  preview: DailyCapitalMetrics;
}

const ALL_TFS: OrchestratorTimeframe[] = ['15m', '1h', '1d', '1w'];
const ALL_SIZES: SizingOption[] = ['1.5x', '1.0x', '0.5x'];

interface OrchestratorStatusPayload {
  config: OrchestratorConfig;
  killSwitchActive: boolean;
  lastTickAtIso: string | null;
  lastBarKey: string | null;
  ticksExecuted: number;
  dailyRealizedPnlPct: number;
  dailyEntriesCount?: number;
  openPositionsCount: number;
  trackRecord?: TrackRecordSummary;
  dailyMetrics?: {
    today: DailyCapitalMetrics;
    byDay: DailyCapitalMetrics[];
  };
  pendingCards: PendingApprovalCard[];
  positions: PaperAlgoPosition[];
  auditLog: OrchestratorAuditEntry[];
  lastGateFunnel?: GateFunnelSummary | null;
}

interface OrchestratorReadinessPayload {
  mode: OrchestratorMode;
  activePreset: OrchestratorPresetId;
  upstoxWsConnected: boolean;
  fyersWsConnected: boolean;
  brokerWsLive: boolean;
  optionContractsSynced: number;
  optionBarsFlushed: number;
  wsBarsFlushed: number;
  wsStallWarning: boolean;
  telegramOwnerConfigured: boolean;
  telegramOwnerCount: number;
  fnoBanListReady: boolean;
  fnoBanCount: number;
  fnoBanAsOf: string | null;
  earningsCalendarTickers: number;
  graduationDaysLogged: number;
  graduationStatus: 'COLLECTING_DATA' | 'READY_FOR_SMALL_LIVE';
  requireSameDayEntry?: boolean;
  minBuyerDte?: number;
  dailyEntriesPersisted?: boolean;
  optionSpreadGuardActive?: boolean;
  executionScope?: 'PAPER_OR_SEMI_AUTO';
}

export const AlgoAutoPilotPanel: React.FC = () => {
  const [status, setStatus] = useState<OrchestratorStatusPayload | null>(null);
  const [readiness, setReadiness] = useState<OrchestratorReadinessPayload | null>(null);
  const [draft, setDraft] = useState<OrchestratorConfig | null>(null);
  const [showCustomizer, setShowCustomizer] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [posScope, setPosScope] = useState<'TODAY' | 'ALL'>('TODAY');
  const [preview, setPreview] = useState<OrchestratorPreviewPayload | null>(null);
  const [previewBusy, setPreviewBusy] = useState(false);

  const load = useCallback(async () => {
    const [res, rRes] = await Promise.all([
      fetch('/api/algo/orchestrator/status'),
      fetch('/api/algo/orchestrator/readiness').catch(() => null),
    ]);
    const json = await res.json();
    if (json.ok && json.status) {
      setStatus(json.status);
      setDraft((prev) => prev ?? json.status.config);
    }
    if (rRes && rRes.ok) {
      const rJson = await rRes.json().catch(() => null);
      if (rJson?.ok && rJson.readiness) setReadiness(rJson.readiness);
    }
  }, []);

  const testTelegramPing = async () => {
    setBusy(true);
    try {
      const res = await fetch('/api/algo/orchestrator/test-telegram', { method: 'POST' });
      const json = await res.json();
      setMsg(
        json.ok
          ? `Telegram ping delivered to ${json.sentTo} owner chat(s).`
          : `Telegram ping failed: ${json.error || 'Owner chat ID not configured.'}`
      );
      await load();
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    void load();
    const id = setInterval(() => void load(), 10_000);
    return () => clearInterval(id);
  }, [load]);

  const updateCfg = async (patch: Partial<OrchestratorConfig>, note?: string) => {
    setBusy(true);
    try {
      const res = await fetch('/api/algo/orchestrator/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
      const json = await res.json();
      if (json.ok && json.status) {
        setStatus(json.status);
        setDraft(json.status.config);
        setMsg(
          note ??
            `Saved → Mode: ${json.status.config.mode} · F&O: ${json.status.config.fnoMode} · Preset: ${json.status.config.activePreset}`
        );
      }
    } finally {
      setBusy(false);
    }
  };

  const applyPreset = async (preset: Exclude<OrchestratorPresetId, 'CUSTOM'>) => {
    setBusy(true);
    try {
      const res = await fetch('/api/algo/orchestrator/preset', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ preset }),
      });
      const json = await res.json();
      if (res.ok && json.ok && json.status) {
        setStatus(json.status);
        setDraft(json.status.config);
        const p = PRESET_BUTTONS.find((b) => b.id === preset);
        setMsg(`Applied preset "${p?.label ?? preset}" (persisted to server/.cache/autopilot_config.json).`);
      } else {
        setMsg(`Failed to apply preset "${preset}": ${json?.error || `HTTP ${res.status}`}`);
      }
    } finally {
      setBusy(false);
    }
  };

  const resetLedger = async () => {
    setBusy(true);
    try {
      const res = await fetch('/api/algo/orchestrator/reset-ledger', { method: 'POST' });
      const json = await res.json();
      if (json.ok && json.status) {
        setStatus(json.status);
        setMsg(`Reset ledger: cleared ${json.clearedClosed} closed trade(s), daily realized P&L → 0.00%.`);
      }
    } finally {
      setBusy(false);
    }
  };

  const runTick = async (manualDryRun: boolean) => {
    setBusy(true);
    try {
      const res = await fetch('/api/algo/orchestrator/tick', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ manualDryRun }),
      });
      const json = await res.json();
      if (json.ok) {
        setStatus(json.status);
        setMsg(
          `Tick done: evaluated ${json.evaluated} · paper entered ${json.executedPaper} · queued ${json.queuedSemiAuto} · blocked ${json.blocked}`
        );
      }
    } finally {
      setBusy(false);
    }
  };

  const decideCard = async (idempotencyKey: string, decision: 'APPROVE' | 'SKIP') => {
    setBusy(true);
    try {
      const res = await fetch('/api/algo/orchestrator/approve', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idempotencyKey, decision }),
      });
      const json = await res.json();
      if (json.ok && json.status) setStatus(json.status);
    } finally {
      setBusy(false);
    }
  };

  const toggleKillSwitch = async () => {
    if (!status) return;
    setBusy(true);
    try {
      const nextActive = !status.killSwitchActive;
      const res = await fetch('/api/algo/kill-switch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ active: nextActive }),
      });
      const json = await res.json();
      if (json?.ok || res.ok) {
        setMsg(
          nextActive
            ? 'EMERGENCY KILL SWITCH ENGAGED — all automated orders halted.'
            : 'Kill Switch disengaged — Auto-Pilot ready.'
        );
        await load();
      } else {
        setMsg(json?.error || 'Failed to toggle Kill Switch.');
      }
    } catch {
      setMsg('Network error toggling Kill Switch.');
    } finally {
      setBusy(false);
    }
  };

  const squareOff = async () => {
    setBusy(true);
    try {
      const res = await fetch('/api/algo/orchestrator/square-off', { method: 'POST' });
      const json = await res.json();
      if (json.ok && json.status) {
        setStatus(json.status);
        setMsg(`Squared off ${json.closed} open paper position(s).`);
      }
    } finally {
      setBusy(false);
    }
  };

  const previewWhatIf = async () => {
    const payload = draft ?? status?.config;
    if (!payload) return;
    setPreviewBusy(true);
    try {
      const res = await fetch('/api/algo/orchestrator/recalc-preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (res.ok && json.ok) {
        setPreview(json as OrchestratorPreviewPayload);
        setMsg(`What-If preview ready for ${json.dateIst} (non-destructive, nothing saved).`);
      } else {
        setMsg(json?.error || 'Preview recalculation failed.');
      }
    } finally {
      setPreviewBusy(false);
    }
  };

  if (!status) {
    return (
      <div className="rounded-xl border border-nv-border bg-nv-surface p-6 text-xs text-nv-ink-muted text-center">
        Loading Autonomous Algo Control Room...
      </div>
    );
  }

  const { config } = status;
  const activeDraft = draft ?? config;

  const toggleDraftTf = (tf: OrchestratorTimeframe) => {
    setDraft((prev) => {
      const base = prev ?? config;
      const has = base.allowedTimeframes.includes(tf);
      const next = has ? base.allowedTimeframes.filter((x) => x !== tf) : [...base.allowedTimeframes, tf];
      if (next.length === 0) return base;
      return { ...base, allowedTimeframes: next };
    });
  };

  const toggleDraftSize = (sz: SizingOption) => {
    setDraft((prev) => {
      const base = prev ?? config;
      const has = base.allowedSizes.includes(sz);
      const next = has ? base.allowedSizes.filter((x) => x !== sz) : [...base.allowedSizes, sz];
      if (next.length === 0) return base;
      return { ...base, allowedSizes: next };
    });
  };

  return (
    <div className="space-y-3 text-xs">
      {/* Pre-Flight Readiness Strip */}
      {readiness && (
        <div className="rounded-xl border border-nv-border bg-nv-surface px-3 py-2 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5 text-[10.5px] font-mono">
            <span className="font-sans font-bold text-nv-ink-muted mr-1 uppercase tracking-wide text-[10px]">
              Pre-Flight
            </span>
            <span
              className={`px-2 py-0.5 rounded border font-semibold ${
                readiness.brokerWsLive
                  ? 'border-emerald-600/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                  : 'border-amber-600/35 bg-amber-500/10 text-amber-800 dark:text-amber-300'
              }`}
            >
              WS: {readiness.brokerWsLive ? 'LIVE' : 'IDLE'}
            </span>
            <span
              className={`px-2 py-0.5 rounded border font-semibold ${
                readiness.optionContractsSynced > 0
                  ? 'border-emerald-600/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                  : 'border-nv-border bg-nv-canvas text-nv-ink-muted'
              }`}
            >
              Opt Legs: {readiness.optionContractsSynced}
            </span>
            <span
              className={`px-2 py-0.5 rounded border font-semibold ${
                readiness.telegramOwnerConfigured
                  ? 'border-emerald-600/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                  : 'border-rose-600/35 bg-rose-500/10 text-rose-700 dark:text-rose-300'
              }`}
            >
              TG: {readiness.telegramOwnerConfigured ? `PAIRED (${readiness.telegramOwnerCount})` : 'CHAT ID MISSING'}
            </span>
            <span
              className={`px-2 py-0.5 rounded border font-semibold ${
                readiness.fnoBanListReady
                  ? 'border-emerald-600/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                  : 'border-nv-border bg-nv-canvas text-nv-ink-muted'
              }`}
            >
              F&amp;O Ban: {readiness.fnoBanListReady ? `${readiness.fnoBanCount} banned` : 'WARMING'}
            </span>
            <span
              className={`px-2 py-0.5 rounded border font-semibold ${
                readiness.earningsCalendarTickers > 0
                  ? 'border-emerald-600/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                  : 'border-nv-border bg-nv-canvas text-nv-ink-muted'
              }`}
            >
              Earnings: {readiness.earningsCalendarTickers}
            </span>
            <span className="px-2 py-0.5 rounded border border-nv-border bg-nv-canvas text-nv-ink-2 font-semibold">
              Grad: {readiness.graduationDaysLogged}/30d
            </span>
            <span
              className={`px-2 py-0.5 rounded border font-semibold ${
                readiness.requireSameDayEntry !== false ? TONE_CLASSES.bull : TONE_CLASSES.caution
              }`}
              title="Blocks stale prior-day OPEN signals from auto-entering at 09:30 IST"
            >
              Same-Day: {readiness.requireSameDayEntry !== false ? 'ON' : 'OFF'}
            </span>
            <span
              className={`px-2 py-0.5 rounded border font-semibold ${
                (readiness.minBuyerDte ?? 0) > 0 ? TONE_CLASSES.bull : TONE_CLASSES.neutral
              }`}
              title="Optional OPTION_BUY minimum DTE guard (0 = OFF, allows 1-DTE expiry-week trades)"
            >
              Buyer DTE: {(readiness.minBuyerDte ?? 0) > 0 ? `≥${readiness.minBuyerDte}d` : 'OFF (All)'}
            </span>
            <span
              className={`px-2 py-0.5 rounded border font-semibold ${TONE_CLASSES.caution}`}
              title="Live bid/ask quotes are not yet passed in bar-close ticks; maxSpreadPct is inactive until broker quote wire-up"
            >
              Bid/Ask Guard: Pending
            </span>
            <span
              className={`px-2 py-0.5 rounded border font-semibold ${TONE_CLASSES.neutral}`}
              title="Auto-Pilot executes Paper / 1-tap Telegram Semi-Auto only — zero live real-money orders"
            >
              Paper-Only
            </span>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={() => void testTelegramPing()}
            className="px-2 py-1 rounded border border-sky-600/35 bg-sky-500/10 text-sky-700 dark:text-sky-300 hover:bg-sky-500/20 font-semibold text-[10.5px] cursor-pointer disabled:opacity-50"
          >
            Test TG Ping
          </button>
        </div>
      )}

      {/* Control Header */}
      <div className="rounded-xl border border-nv-border bg-nv-surface p-3 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Activity className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
            <span className="font-bold text-sm text-nv-ink">Autonomous Algo Control Room</span>
            <span
              className={`px-2 py-0.5 rounded border text-[10px] font-mono font-bold ${
                status.killSwitchActive
                  ? TONE_CLASSES.bear
                  : config.mode === 'OFF'
                  ? TONE_CLASSES.neutral
                  : config.mode === 'PAPER'
                  ? TONE_CLASSES.bull
                  : TONE_CLASSES.apex
              }`}
            >
              {status.killSwitchActive ? 'KILL SWITCH' : config.mode}
            </span>
            <span className="px-2 py-0.5 rounded border border-nv-border bg-nv-canvas text-[10px] font-mono text-nv-ink-muted">
              Preset: {config.activePreset}
            </span>
            <span className="px-2 py-0.5 rounded border border-nv-border bg-nv-canvas text-[10px] font-mono text-nv-ink-muted">
              Nifty F&amp;O (217) · 15m Bar-Close Clock
            </span>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                if (!showCustomizer) setDraft(config);
                setShowCustomizer((v) => !v);
              }}
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md border font-bold cursor-pointer ${
                showCustomizer
                  ? 'border-amber-500/50 bg-amber-500/15 text-amber-800 dark:text-amber-200'
                  : 'border-nv-border bg-nv-canvas text-nv-ink-2'
              }`}
            >
              <SlidersHorizontal className="w-3 h-3" />
              Customize Rules
              {showCustomizer ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
            </button>
            <button
              type="button"
              onClick={() => void runTick(config.mode === 'OFF')}
              disabled={busy}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-indigo-600/35 bg-indigo-500/10 text-indigo-700 dark:text-indigo-200 font-bold cursor-pointer"
            >
              <Play className="w-3 h-3 fill-current" />
              Run Tick Now
            </button>
            <button
              type="button"
              onClick={() => void toggleKillSwitch()}
              disabled={busy}
              data-testid="autopilot-kill-switch-btn"
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md border font-bold cursor-pointer disabled:opacity-40 ${
                status.killSwitchActive
                  ? 'border-rose-500 bg-rose-600 text-white'
                  : 'border-rose-600/40 bg-rose-500/10 text-rose-700 dark:text-rose-300 hover:bg-rose-500/20'
              }`}
            >
              <ShieldAlert className="w-3 h-3" />
              {status.killSwitchActive ? 'Reset Kill Switch' : 'Kill Switch'}
            </button>
            <button
              type="button"
              onClick={() => void squareOff()}
              disabled={busy || status.openPositionsCount === 0}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-rose-600/35 bg-rose-500/10 text-rose-700 dark:text-rose-300 font-bold cursor-pointer disabled:opacity-40"
            >
              <OctagonAlert className="w-3 h-3" />
              Square Off ({status.openPositionsCount})
            </button>
            <button
              type="button"
              onClick={() => void load()}
              className="p-1.5 rounded-md border border-nv-border bg-nv-canvas text-nv-ink-2 cursor-pointer"
              aria-label="Refresh Auto-Pilot status"
            >
              <RefreshCw className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* 5 One-Click Strategy Presets */}
        <div className="grid grid-cols-2 lg:grid-cols-5 gap-2 pt-1 border-t border-nv-border/60">
          {PRESET_BUTTONS.map((p) => {
            const active = config.activePreset === p.id;
            return (
              <button
                key={p.id}
                type="button"
                disabled={busy}
                onClick={() => void applyPreset(p.id)}
                className={`text-left rounded-lg border px-2.5 py-1.5 transition cursor-pointer ${
                  active
                    ? 'border-indigo-600 bg-indigo-500/15 text-indigo-800 dark:text-indigo-200'
                    : 'border-nv-border bg-nv-canvas text-nv-ink-2 hover:border-indigo-500/40'
                }`}
              >
                <div className="font-bold text-[11px] flex items-center justify-between">
                  <span>{p.label}</span>
                  {active && <Check className="w-3 h-3" />}
                </div>
                <div className="text-[10px] font-mono text-nv-ink-muted truncate">{p.desc}</div>
              </button>
            );
          })}
        </div>

        {/* Mode + F&O Mode + Risk Limits */}
        <div className="flex flex-wrap items-center gap-3 pt-1 border-t border-nv-border/60">
          <div className="flex items-center gap-1">
            <span className="text-[10px] uppercase text-nv-ink-muted mr-1">Mode:</span>
            {(['OFF', 'PAPER', 'SEMI_AUTO'] as OrchestratorMode[]).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => void updateCfg({ mode: m })}
                className={`px-2.5 py-1 rounded border font-mono font-bold cursor-pointer ${
                  config.mode === m
                    ? 'bg-indigo-600 dark:bg-indigo-500 text-white border-indigo-600'
                    : 'bg-nv-canvas text-nv-ink-2 border-nv-border'
                }`}
              >
                {m}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1">
            <span className="text-[10px] uppercase text-nv-ink-muted mr-1">F&amp;O Mode:</span>
            {(
              [
                { id: 'OPTION_BUY', label: 'Option Buy' },
                { id: 'OPTION_SELL_SPREAD', label: 'Credit Spread (VRP)' },
                { id: 'BOTH', label: 'Both' },
              ] as Array<{ id: FnoExecutionMode; label: string }>
            ).map((fm) => (
              <button
                key={fm.id}
                type="button"
                onClick={() => void updateCfg({ fnoMode: fm.id })}
                className={`px-2.5 py-1 rounded border font-semibold cursor-pointer ${
                  config.fnoMode === fm.id
                    ? 'bg-emerald-600 dark:bg-emerald-500 text-white border-emerald-600'
                    : 'bg-nv-canvas text-nv-ink-2 border-nv-border'
                }`}
              >
                {fm.label}
              </button>
            ))}
          </div>

          <select
            value={config.cutoff}
            onChange={(e) => void updateCfg({ cutoff: normalizeSessionCutoff(e.target.value, '13:30') })}
            className="px-2 py-1 rounded border border-nv-border bg-nv-canvas text-nv-ink font-mono"
            aria-label="Algo entry cutoff"
          >
            {SESSION_CUTOFF_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                Cutoff: {o.label}
              </option>
            ))}
          </select>

          <span className="font-mono text-nv-ink-muted">
            Max Open: <strong className="text-nv-ink">{config.maxOpenPositions}</strong> · Max Loss:{' '}
            <strong className="text-rose-700 dark:text-rose-300">-{config.maxDailyLossPct}%</strong> · Realized:{' '}
            <strong
              className={
                status.dailyRealizedPnlPct >= 0
                  ? 'text-emerald-700 dark:text-emerald-300'
                  : 'text-rose-700 dark:text-rose-300'
              }
            >
              {status.dailyRealizedPnlPct > 0 ? '+' : ''}
              {status.dailyRealizedPnlPct.toFixed(2)}%
            </strong>
          </span>
        </div>

        {/* Collapsible Strategy Rules Customizer */}
        {showCustomizer && (
          <div className="grid md:grid-cols-2 gap-2.5 pt-2 border-t border-nv-border/60">
            {/* Card 1: Entry Filters */}
            <div className="rounded-lg border border-nv-border bg-nv-canvas p-2.5 space-y-2">
              <div className="font-bold text-nv-ink text-[11px]">1. Entry Filters</div>
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[10px] text-nv-ink-muted w-14">Timeframes</span>
                {ALL_TFS.map((tf) => (
                  <button
                    key={tf}
                    type="button"
                    onClick={() => toggleDraftTf(tf)}
                    className={`px-2 py-0.5 rounded border font-mono text-[10px] font-bold cursor-pointer ${
                      activeDraft.allowedTimeframes.includes(tf)
                        ? 'bg-indigo-600 dark:bg-indigo-500 text-white border-indigo-600'
                        : 'bg-nv-surface text-nv-ink-2 border-nv-border'
                    }`}
                  >
                    {tf.toUpperCase()}
                  </button>
                ))}
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[10px] text-nv-ink-muted w-14">Sizes</span>
                {ALL_SIZES.map((sz) => (
                  <button
                    key={sz}
                    type="button"
                    onClick={() => toggleDraftSize(sz)}
                    className={`px-2 py-0.5 rounded border font-mono text-[10px] font-bold cursor-pointer ${
                      activeDraft.allowedSizes.includes(sz)
                        ? 'bg-emerald-600 dark:bg-emerald-500 text-white border-emerald-600'
                        : 'bg-nv-surface text-nv-ink-2 border-nv-border'
                    }`}
                  >
                    {sz}
                  </button>
                ))}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <label className="flex items-center gap-1 text-[10.5px] text-nv-ink-muted">
                  Min Stars
                  <select
                    value={activeDraft.minStars}
                    onChange={(e) => setDraft({ ...activeDraft, minStars: Number(e.target.value) })}
                    className="px-1.5 py-0.5 rounded border border-nv-border bg-nv-surface text-nv-ink font-mono"
                  >
                    {[4, 5, 6, 7].map((s) => (
                      <option key={s} value={s}>
                        {s}★+
                      </option>
                    ))}
                  </select>
                </label>
                <label className="flex items-center gap-1 text-[10.5px] text-nv-ink-muted">
                  Side
                  <select
                    value={activeDraft.sideFilter}
                    onChange={(e) => setDraft({ ...activeDraft, sideFilter: e.target.value as SideFilter })}
                    className="px-1.5 py-0.5 rounded border border-nv-border bg-nv-surface text-nv-ink font-mono"
                  >
                    <option value="BOTH">Both</option>
                    <option value="LONG">Long / CE</option>
                    <option value="SHORT">Short / PE</option>
                  </select>
                </label>
                <label className="flex items-center gap-1 text-[10.5px] text-nv-ink-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={activeDraft.requireOrbConfluence}
                    onChange={(e) => setDraft({ ...activeDraft, requireOrbConfluence: e.target.checked })}
                  />
                  ORB ✓ Required
                </label>
                <label className="flex items-center gap-1 text-[10.5px] text-nv-ink-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(activeDraft.requireRegimeAligned)}
                    onChange={(e) => setDraft({ ...activeDraft, requireRegimeAligned: e.target.checked })}
                  />
                  Regime Aligned
                </label>
                <label className="flex items-center gap-1 text-[10.5px] text-amber-700 dark:text-amber-300 font-bold cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(activeDraft.requireCrownJewel)}
                    onChange={(e) => setDraft({ ...activeDraft, requireCrownJewel: e.target.checked })}
                  />
                  👑 A+++ Crown Jewel
                </label>
                <label className="text-[10px] text-nv-ink-muted flex items-center gap-1">
                  <select
                    aria-label="Crown Jewel mode"
                    value={activeDraft.crownJewelMode ?? 'BALANCED'}
                    onChange={(e) =>
                      setDraft({
                        ...activeDraft,
                        crownJewelMode: e.target.value as 'BALANCED' | 'ULTRA_STRICT',
                      })
                    }
                    className="px-1.5 py-0.5 rounded border border-nv-border bg-nv-surface text-nv-ink font-mono text-[10px]"
                  >
                    <option value="BALANCED">Balanced</option>
                    <option value="ULTRA_STRICT">Ultra</option>
                  </select>
                </label>
              </div>
              <div className="grid grid-cols-2 gap-1.5 pt-1">
                <label className="text-[10px] text-nv-ink-muted flex flex-col gap-0.5">
                  <span>Min RVOL× (0=off)</span>
                  <input
                    type="number"
                    min={0}
                    max={10}
                    step={0.1}
                    value={activeDraft.minRvol ?? 0}
                    onChange={(e) => setDraft({ ...activeDraft, minRvol: Number(e.target.value) })}
                    className="w-full px-1.5 py-0.5 rounded border border-nv-border bg-nv-surface text-nv-ink font-mono"
                  />
                </label>
                <label className="text-[10px] text-nv-ink-muted flex flex-col gap-0.5">
                  <span>Max Buyer VRP%</span>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    step={1}
                    value={activeDraft.maxBuyerVrpPct ?? 50}
                    onChange={(e) => setDraft({ ...activeDraft, maxBuyerVrpPct: Number(e.target.value) })}
                    className="w-full px-1.5 py-0.5 rounded border border-nv-border bg-nv-surface text-nv-ink font-mono"
                  />
                </label>
              </div>
            </div>

            {/* Card 2: T1/T2/T3 & SL Rules */}
            <div className="rounded-lg border border-nv-border bg-nv-canvas p-2.5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold text-nv-ink text-[11px]">2. Quant Exit Modes, Lots, SL &amp; Targets</span>
                <span className="px-1.5 py-0.5 rounded border border-nv-border bg-nv-surface font-mono text-[10px] text-nv-accent font-bold">
                  {QUANT_EXIT_MODE_LOTS[activeDraft.exitSplitPreset] * Math.max(1, activeDraft.lotMultiplier ?? 1)}L / trade
                </span>
              </div>
              <label className="flex items-center justify-between gap-2 text-[10.5px] text-nv-ink-muted">
                <span>Exit Mode (7)</span>
                <select
                  value={activeDraft.exitSplitPreset}
                  onChange={(e) =>
                    setDraft({ ...activeDraft, exitSplitPreset: e.target.value as ExitSplitPreset })
                  }
                  className="px-1.5 py-0.5 rounded border border-nv-border bg-nv-surface text-nv-ink font-mono text-[10.5px]"
                >
                  {EXIT_SPLIT_OPTIONS.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </label>
              <div className="grid grid-cols-3 gap-1.5">
                <label className="text-[10px] text-nv-ink-muted flex flex-col gap-0.5">
                  <span>Sizing Mode</span>
                  <select
                    value={activeDraft.sizingMode ?? 'LOT_MULTIPLE'}
                    onChange={(e) =>
                      setDraft({
                        ...activeDraft,
                        sizingMode: e.target.value as 'LOT_MULTIPLE' | 'FIXED_RISK',
                      })
                    }
                    className="w-full px-1 py-0.5 rounded border border-nv-border bg-nv-surface text-nv-ink font-mono text-[10px]"
                  >
                    <option value="LOT_MULTIPLE">Lot Multiple</option>
                    <option value="FIXED_RISK">Fixed Risk ₹</option>
                  </select>
                </label>
                <label className="text-[10px] text-nv-ink-muted flex flex-col gap-0.5">
                  <span>Lot Mult (1–50)</span>
                  <input
                    type="number"
                    min={1}
                    max={50}
                    step={1}
                    value={activeDraft.lotMultiplier ?? 1}
                    onChange={(e) =>
                      setDraft({
                        ...activeDraft,
                        lotMultiplier: Math.max(1, Math.min(50, Number(e.target.value) || 1)),
                      })
                    }
                    className="w-full px-1.5 py-0.5 rounded border border-nv-border bg-nv-surface text-nv-ink font-mono"
                  />
                </label>
                <label className="text-[10px] text-nv-ink-muted flex flex-col gap-0.5">
                  <span>BE Buffer %</span>
                  <input
                    type="number"
                    min={0}
                    max={20}
                    step={0.1}
                    value={activeDraft.beBufferPct ?? 0}
                    onChange={(e) =>
                      setDraft({ ...activeDraft, beBufferPct: Math.max(0, Number(e.target.value) || 0) })
                    }
                    className="w-full px-1.5 py-0.5 rounded border border-nv-border bg-nv-surface text-nv-ink font-mono"
                  />
                </label>
              </div>
              <div className="flex flex-wrap items-center gap-3 pt-1">
                <label className="flex items-center gap-1 text-[10.5px] text-nv-ink-2 cursor-pointer" title="Prevents stale prior-day OPEN signals from auto-entering on Monday open">
                  <input
                    type="checkbox"
                    checked={activeDraft.requireSameDayEntry ?? true}
                    onChange={(e) => setDraft({ ...activeDraft, requireSameDayEntry: e.target.checked })}
                  />
                  Same-Day Entries Only
                </label>
                <label className="inline-flex items-center gap-1 text-[10.5px] text-nv-ink-muted" title="0 = OFF (allows expiry-week 1-DTE trades); set 2+ to avoid final-session gamma/theta crush">
                  <span>Min Buyer DTE (0=off)</span>
                  <input
                    type="number"
                    min={0}
                    max={30}
                    step={1}
                    value={activeDraft.minBuyerDte ?? 0}
                    onChange={(e) => setDraft({ ...activeDraft, minBuyerDte: Number(e.target.value) })}
                    className="w-12 px-1 py-0.5 rounded border border-nv-border bg-nv-surface text-nv-ink font-mono"
                  />
                </label>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <label className="flex items-center gap-1 text-[10.5px] text-nv-ink-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={activeDraft.beAfterT1}
                    onChange={(e) => setDraft({ ...activeDraft, beAfterT1: e.target.checked })}
                  />
                  BE after T1
                </label>
                <label className="flex items-center gap-1 text-[10.5px] text-nv-ink-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={activeDraft.lockT1AfterT2}
                    onChange={(e) => setDraft({ ...activeDraft, lockT1AfterT2: e.target.checked })}
                  />
                  Lock T1 after T2
                </label>
              </div>
              <div className="space-y-1.5 pt-0.5">
                {ALL_TFS.map((tf) => {
                  const jtf = normalizeJournalTimeframe(tf);
                  const slPresets = SL_PRESETS_BY_TF[jtf];
                  const tgtPresets = TARGET_PRESETS_BY_TF[jtf];
                  const fallbackT = DEFAULT_TARGETS_BY_TF[jtf];
                  const curT: [number, number, number] =
                    activeDraft.targetsOverrideByTf?.[tf] ?? [fallbackT[0], fallbackT[1], fallbackT[2]];
                  const setTfTarget = (idx: 0 | 1 | 2, val: number) => {
                    const nextT: [number, number, number] = [curT[0], curT[1], curT[2]];
                    nextT[idx] = val;
                    setDraft({
                      ...activeDraft,
                      targetsOverrideByTf: {
                        '15m': activeDraft.targetsOverrideByTf?.['15m'] ?? [...DEFAULT_TARGETS_BY_TF['15m']],
                        '1h': activeDraft.targetsOverrideByTf?.['1h'] ?? [...DEFAULT_TARGETS_BY_TF['1h']],
                        '1d': activeDraft.targetsOverrideByTf?.['1d'] ?? [...DEFAULT_TARGETS_BY_TF['1d']],
                        '1w': activeDraft.targetsOverrideByTf?.['1w'] ?? [...DEFAULT_TARGETS_BY_TF['1d']],
                        [tf]: nextT,
                      },
                    });
                  };
                  const setTfTargetsTriple = (t: readonly [number, number, number]) => {
                    setDraft({
                      ...activeDraft,
                      targetsOverrideByTf: {
                        '15m': activeDraft.targetsOverrideByTf?.['15m'] ?? [...DEFAULT_TARGETS_BY_TF['15m']],
                        '1h': activeDraft.targetsOverrideByTf?.['1h'] ?? [...DEFAULT_TARGETS_BY_TF['1h']],
                        '1d': activeDraft.targetsOverrideByTf?.['1d'] ?? [...DEFAULT_TARGETS_BY_TF['1d']],
                        '1w': activeDraft.targetsOverrideByTf?.['1w'] ?? [...DEFAULT_TARGETS_BY_TF['1d']],
                        [tf]: [t[0], t[1], t[2]],
                      },
                    });
                  };
                  return (
                    <div key={tf} className="rounded border border-nv-border/60 bg-nv-surface p-1.5 space-y-1">
                      <div className="flex flex-wrap items-center justify-between gap-1.5 text-[10px]">
                        <span className="font-mono font-bold text-nv-ink w-8">{tf.toUpperCase()}</span>
                        <div className="flex items-center gap-1">
                          <span className="text-nv-ink-muted">SL%</span>
                          <input
                            type="number"
                            min={0}
                            max={60}
                            step={1}
                            value={activeDraft.slOverridePct[tf]}
                            onChange={(e) =>
                              setDraft({
                                ...activeDraft,
                                slOverridePct: {
                                  ...activeDraft.slOverridePct,
                                  [tf]: Math.max(0, Number(e.target.value) || 0),
                                },
                              })
                            }
                            className="w-11 px-1 py-0.5 rounded border border-nv-border bg-nv-canvas text-nv-ink font-mono text-center"
                          />
                          {slPresets.map((sl) => (
                            <button
                              key={sl}
                              type="button"
                              onClick={() =>
                                setDraft({
                                  ...activeDraft,
                                  slOverridePct: { ...activeDraft.slOverridePct, [tf]: sl },
                                })
                              }
                              className={`px-1 py-0 rounded border font-mono text-[9px] cursor-pointer ${
                                activeDraft.slOverridePct[tf] === sl
                                  ? 'bg-nv-primary text-nv-on-primary border-nv-primary font-bold'
                                  : 'bg-nv-canvas border-nv-border text-nv-ink-muted'
                              }`}
                            >
                              {sl === 0 ? 'OFF' : sl}
                            </button>
                          ))}
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-1 text-[9.5px]">
                        <span className="text-nv-ink-muted">Tgt</span>
                        {([0, 1, 2] as const).map((i) => (
                          <input
                            key={i}
                            type="number"
                            min={1}
                            max={500}
                            value={curT[i]}
                            onChange={(e) => setTfTarget(i, Number(e.target.value) || 1)}
                            className="w-11 px-1 py-0.5 rounded border border-nv-border bg-nv-canvas text-nv-ink font-mono text-center"
                          />
                        ))}
                        {tgtPresets.map((t) => {
                          const label = t.join('/');
                          return (
                            <button
                              key={label}
                              type="button"
                              onClick={() => setTfTargetsTriple(t)}
                              className={`px-1 py-0 rounded border font-mono text-[9px] cursor-pointer ${
                                curT.join('/') === label
                                  ? 'bg-nv-primary text-nv-on-primary border-nv-primary font-bold'
                                  : 'bg-nv-canvas border-nv-border text-nv-ink-muted'
                              }`}
                            >
                              {label}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Card 3: Theta Desk Seller Rules */}
            <div className="rounded-lg border border-nv-border bg-nv-canvas p-2.5 space-y-2">
              <div className="font-bold text-nv-ink text-[11px]">3. Theta Desk Seller Rules (Credit Spread)</div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                <label className="text-[10px] text-nv-ink-muted flex flex-col gap-0.5">
                  <span>Min VRP%</span>
                  <input
                    type="number"
                    min={0}
                    max={50}
                    step={0.5}
                    value={activeDraft.minVrpPct}
                    onChange={(e) => setDraft({ ...activeDraft, minVrpPct: Number(e.target.value) })}
                    className="w-full px-1.5 py-0.5 rounded border border-nv-border bg-nv-surface text-nv-ink font-mono"
                  />
                </label>
                <label className="text-[10px] text-nv-ink-muted flex flex-col gap-0.5">
                  <span>Min IVP%</span>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    step={5}
                    value={activeDraft.minIvpPct}
                    onChange={(e) => setDraft({ ...activeDraft, minIvpPct: Number(e.target.value) })}
                    className="w-full px-1.5 py-0.5 rounded border border-nv-border bg-nv-surface text-nv-ink font-mono"
                  />
                </label>
                <label className="text-[10px] text-nv-ink-muted flex flex-col gap-0.5">
                  <span>Min DTE</span>
                  <input
                    type="number"
                    min={1}
                    max={60}
                    step={1}
                    value={activeDraft.minDte}
                    onChange={(e) => setDraft({ ...activeDraft, minDte: Number(e.target.value) })}
                    className="w-full px-1.5 py-0.5 rounded border border-nv-border bg-nv-surface text-nv-ink font-mono"
                  />
                </label>
                <label className="text-[10px] text-nv-ink-muted flex flex-col gap-0.5">
                  <span>Short SL%</span>
                  <input
                    type="number"
                    min={10}
                    max={150}
                    step={5}
                    value={activeDraft.shortSlPct}
                    onChange={(e) => setDraft({ ...activeDraft, shortSlPct: Number(e.target.value) })}
                    className="w-full px-1.5 py-0.5 rounded border border-nv-border bg-nv-surface text-nv-ink font-mono"
                  />
                </label>
              </div>
            </div>

            {/* Card 4: Risk, Cost & Actions */}
            <div className="rounded-lg border border-nv-border bg-nv-canvas p-2.5 space-y-2 flex flex-col justify-between">
              <div className="space-y-2">
                <div className="font-bold text-nv-ink text-[11px]">4. Risk &amp; Cost Controls</div>
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-1.5">
                  <label className="text-[10px] text-nv-ink-muted flex flex-col gap-0.5">
                    <span>Capital (₹)</span>
                    <input
                      type="number"
                      min={10000}
                      step={50000}
                      value={activeDraft.accountCapitalInr ?? 500000}
                      onChange={(e) => setDraft({ ...activeDraft, accountCapitalInr: Number(e.target.value) })}
                      className="w-full px-1.5 py-0.5 rounded border border-nv-border bg-nv-surface text-nv-ink font-mono"
                    />
                  </label>
                  <label className="text-[10px] text-nv-ink-muted flex flex-col gap-0.5">
                    <span>Risk / Trade%</span>
                    <input
                      type="number"
                      min={0.1}
                      max={5}
                      step={0.1}
                      value={activeDraft.riskPerTradePct ?? 1}
                      onChange={(e) => setDraft({ ...activeDraft, riskPerTradePct: Number(e.target.value) })}
                      className="w-full px-1.5 py-0.5 rounded border border-nv-border bg-nv-surface text-nv-ink font-mono"
                    />
                  </label>
                  <label className="text-[10px] text-nv-ink-muted flex flex-col gap-0.5">
                    <span>Max Open</span>
                    <input
                      type="number"
                      min={1}
                      max={20}
                      step={1}
                      value={activeDraft.maxOpenPositions}
                      onChange={(e) => setDraft({ ...activeDraft, maxOpenPositions: Number(e.target.value) })}
                      className="w-full px-1.5 py-0.5 rounded border border-nv-border bg-nv-surface text-nv-ink font-mono"
                    />
                  </label>
                  <label className="text-[10px] text-nv-ink-muted flex flex-col gap-0.5">
                    <span>Max Loss%</span>
                    <input
                      type="number"
                      min={0.5}
                      max={15}
                      step={0.5}
                      value={activeDraft.maxDailyLossPct}
                      onChange={(e) => setDraft({ ...activeDraft, maxDailyLossPct: Number(e.target.value) })}
                      className="w-full px-1.5 py-0.5 rounded border border-nv-border bg-nv-surface text-nv-ink font-mono"
                    />
                  </label>
                  <label className="text-[10px] text-nv-ink-muted flex flex-col gap-0.5">
                    <span>Cost Drag%</span>
                    <input
                      type="number"
                      min={0}
                      max={3}
                      step={0.1}
                      value={activeDraft.roundTripCostPct}
                      onChange={(e) => setDraft({ ...activeDraft, roundTripCostPct: Number(e.target.value) })}
                      className="w-full px-1.5 py-0.5 rounded border border-nv-border bg-nv-surface text-nv-ink font-mono"
                    />
                  </label>
                </div>
                <div className="flex flex-wrap items-center gap-2 text-[10px] text-nv-ink-2">
                  <label className="inline-flex items-center gap-1 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={activeDraft.blockEarningsWindow ?? true}
                      onChange={(e) => setDraft({ ...activeDraft, blockEarningsWindow: e.target.checked })}
                    />
                    Earnings ±2d blackout
                  </label>
                  <label className="inline-flex items-center gap-1">
                    <span className="text-nv-ink-muted">Max Spread%</span>
                    <input
                      type="number"
                      min={0.2}
                      max={10}
                      step={0.1}
                      value={activeDraft.maxSpreadPct ?? 1.5}
                      onChange={(e) => setDraft({ ...activeDraft, maxSpreadPct: Number(e.target.value) })}
                      className="w-14 px-1 py-0.5 rounded border border-nv-border bg-nv-surface text-nv-ink font-mono"
                    />
                  </label>
                  <label className="inline-flex items-center gap-1">
                    <span className="text-nv-ink-muted">Max/Sector</span>
                    <input
                      type="number"
                      min={1}
                      max={10}
                      step={1}
                      value={activeDraft.maxPositionsPerSector ?? 2}
                      onChange={(e) => setDraft({ ...activeDraft, maxPositionsPerSector: Number(e.target.value) })}
                      className="w-12 px-1 py-0.5 rounded border border-nv-border bg-nv-surface text-nv-ink font-mono"
                    />
                  </label>
                  <label className="inline-flex items-center gap-1" title="Sticky daily entry cap — intentionally survives Reset Ledger">
                    <span className="text-nv-ink-muted">Daily Cap</span>
                    <input
                      type="number"
                      min={1}
                      max={50}
                      step={1}
                      value={activeDraft.stickyDailyEntryCap ?? 6}
                      onChange={(e) => setDraft({ ...activeDraft, stickyDailyEntryCap: Number(e.target.value) })}
                      className="w-12 px-1 py-0.5 rounded border border-nv-border bg-nv-surface text-nv-ink font-mono"
                    />
                    <span className="font-mono text-nv-ink-muted">({status?.dailyEntriesCount ?? 0} today)</span>
                  </label>
                  <span className="ml-auto flex items-center gap-1">
                    {[0, 0.5, 1.0, 1.5].map((c) => (
                      <button
                        key={c}
                        type="button"
                        onClick={() => setDraft({ ...activeDraft, roundTripCostPct: c })}
                        className={`px-1.5 py-0.5 rounded border font-mono cursor-pointer ${
                          activeDraft.roundTripCostPct === c
                            ? 'bg-indigo-600 text-white border-indigo-600'
                            : 'bg-nv-surface border-nv-border text-nv-ink-muted'
                        }`}
                      >
                        {c === 0 ? '0%' : `-${c}%`}
                      </button>
                    ))}
                  </span>
                </div>
                {preview && (
                  <div className="rounded border border-nv-accent/35 bg-nv-surface px-2 py-1.5 font-mono text-[10px] space-y-0.5 tabular-nums">
                    <div className="text-nv-ink-muted font-semibold">
                      What-If ({preview.dateIst} · {QUANT_EXIT_MODE_LABELS[preview.exitMode]} · {preview.lotMultiplier}× · Cost {preview.roundTripCostPct}%)
                    </div>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5">
                      <span>
                        Current: <strong className={preview.current.totalPnlInr >= 0 ? 'text-nv-positive' : 'text-nv-negative'}>{formatInr(preview.current.totalPnlInr, true)}</strong> ({preview.current.roiOnPeakMarginPct.toFixed(1)}% ROI on {formatInr(preview.current.peakMarginInr)})
                      </span>
                      <span>→</span>
                      <span>
                        What-If: <strong className={preview.preview.totalPnlInr >= 0 ? 'text-nv-positive' : 'text-nv-negative'}>{formatInr(preview.preview.totalPnlInr, true)}</strong> ({preview.preview.roiOnPeakMarginPct.toFixed(1)}% ROI on {formatInr(preview.preview.peakMarginInr)} · Sum {preview.preview.cumulativeGainPctSum >= 0 ? '+' : ''}{preview.preview.cumulativeGainPctSum.toFixed(1)}%)
                      </span>
                    </div>
                  </div>
                )}
              </div>
              <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  disabled={previewBusy}
                  onClick={() => void previewWhatIf()}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-nv-accent/40 bg-nv-accent/10 text-nv-accent font-bold cursor-pointer disabled:opacity-50"
                >
                  {previewBusy ? 'Calc...' : 'Preview What-If (No Save)'}
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={async () => {
                    try {
                      const res = await fetch('/api/algo/orchestrator/webhook-token', { method: 'POST' });
                      const json = await res.json();
                      if (json?.ok && json.webhookPath) {
                        const url = `${window.location.origin}${json.webhookPath}`;
                        await navigator.clipboard.writeText(url);
                        setCopiedKey('tv-webhook');
                        setMsg(`Copied TradingView webhook URL: ${url}`);
                        setTimeout(() => setCopiedKey(null), 2000);
                      } else {
                        setMsg(json?.error || 'Could not generate webhook URL.');
                      }
                    } catch {
                      setMsg('Failed to copy webhook URL.');
                    }
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-sky-600/35 bg-sky-500/10 text-sky-700 dark:text-sky-300 font-bold cursor-pointer mr-auto"
                >
                  {copiedKey === 'tv-webhook' ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                  {copiedKey === 'tv-webhook' ? 'Copied TV Webhook' : 'Copy TradingView Webhook URL'}
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void resetLedger()}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-rose-600/35 bg-rose-500/10 text-rose-700 dark:text-rose-300 font-bold cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" />
                  Reset Ledger
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    void updateCfg(
                      activeDraft,
                      `Saved custom rules (persisted to server/.cache/autopilot_config.json).`
                    )
                  }
                  className="inline-flex items-center gap-1 px-3 py-1 rounded bg-indigo-600 dark:bg-indigo-500 text-white font-bold cursor-pointer"
                >
                  <Save className="w-3 h-3" />
                  Save Rules
                </button>
              </div>
            </div>
          </div>
        )}

        {msg && (
          <div className="px-2.5 py-1.5 rounded border border-sky-600/30 bg-sky-500/10 text-sky-700 dark:text-sky-300 font-mono text-[11px]">
            {msg}
          </div>
        )}
      </div>

      {/* Forward Graduation Meter (Persisted Track Record) */}
      {status.trackRecord && (
        <div className="rounded-xl border border-nv-border bg-nv-surface p-2.5 flex flex-wrap items-center justify-between gap-2 text-[11px]">
          <div className="flex flex-wrap items-center gap-2 font-mono">
            <span
              className={`px-2 py-0.5 rounded border text-[10px] font-bold ${
                status.trackRecord.graduationStatus === 'READY_FOR_SMALL_LIVE'
                  ? TONE_CLASSES.bull
                  : TONE_CLASSES.caution
              }`}
            >
              {status.trackRecord.graduationStatus === 'READY_FOR_SMALL_LIVE'
                ? 'READY FOR SMALL LIVE'
                : 'COLLECTING PROOF'}
            </span>
            <span className="text-nv-ink-muted">
              Days: <strong className="text-nv-ink">{status.trackRecord.tradingDaysLogged}/30</strong>
            </span>
            <span className="text-nv-ink-muted">
              Regimes: <strong className="text-nv-ink">{status.trackRecord.regimesProven}/2</strong>
            </span>
            <span className="text-nv-ink-muted">
              Closed: <strong className="text-nv-ink">{status.trackRecord.closedTrades}</strong>
            </span>
            <span className="text-nv-ink-muted">
              PF: <strong className={status.trackRecord.profitFactor >= 1.5 ? 'text-emerald-700 dark:text-emerald-300' : 'text-nv-ink'}>{status.trackRecord.profitFactor.toFixed(2)}</strong>
            </span>
            <span className="text-nv-ink-muted">
              Max DD: <strong className="text-rose-700 dark:text-rose-300">-{status.trackRecord.maxDrawdownPct.toFixed(1)}%</strong>
            </span>
            <span className="text-nv-ink-muted">
              Max Loss Streak: <strong className="text-nv-ink">{status.trackRecord.longestLosingStreak}</strong>
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5 font-mono text-[10px] text-nv-ink-muted">
            <span>Bull: {status.trackRecord.byRegime.BULLISH.trades}t (PF {status.trackRecord.byRegime.BULLISH.profitFactor})</span>
            <span>· Bear: {status.trackRecord.byRegime.BEARISH.trades}t (PF {status.trackRecord.byRegime.BEARISH.profitFactor})</span>
            <span>· Chop: {status.trackRecord.byRegime.NEUTRAL.trades}t (PF {status.trackRecord.byRegime.NEUTRAL.profitFactor})</span>
          </div>
        </div>
      )}

      {/* Pending SEMI_AUTO Approval Cards */}
      {status.pendingCards.length > 0 && (
        <div className="rounded-xl border border-indigo-600/35 bg-nv-surface p-3 space-y-2">
          <div className="font-bold text-nv-ink flex items-center gap-1.5">
            <ShieldAlert className="w-4 h-4 text-indigo-500" />
            Pending 1-Tap Approvals ({status.pendingCards.length})
          </div>
          <div className="grid sm:grid-cols-2 gap-2">
            {status.pendingCards.map((c) => (
              <div key={c.idempotencyKey} className="rounded-lg border border-nv-border bg-nv-canvas p-2.5 space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="font-bold font-mono text-nv-ink">
                    {c.ticker} · {c.timeframe.toUpperCase()} {c.side} · {c.stars}★
                  </span>
                  <span className={`px-1.5 py-0.5 rounded border text-[9.5px] font-bold font-mono ${TONE_CLASSES.apex}`}>
                    {c.strategyType === 'OPTION_BUY' ? `BUY ${c.sizingMultiplier}` : 'CREDIT SPREAD'}
                  </span>
                </div>
                <div className="text-[10.5px] text-nv-ink-muted">
                  {c.reason}
                  {c.maxRiskInr ? ` · Max Risk ₹${c.maxRiskInr.toLocaleString('en-IN')} (${c.suggestedUnits ?? 0} qty)` : ''}
                </div>
                <div className="flex items-center gap-1.5 pt-1">
                  <button
                    type="button"
                    onClick={() => void decideCard(c.idempotencyKey, 'APPROVE')}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-emerald-600 text-white font-bold cursor-pointer"
                  >
                    <Check className="w-3 h-3" />
                    Approve
                  </button>
                  <button
                    type="button"
                    onClick={() => void decideCard(c.idempotencyKey, 'SKIP')}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-nv-border bg-nv-surface text-nv-ink-2 font-semibold cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                    Skip
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      void navigator.clipboard.writeText(c.telegramText);
                      setCopiedKey(c.idempotencyKey);
                      setTimeout(() => setCopiedKey(null), 1500);
                    }}
                    className="ml-auto inline-flex items-center gap-1 px-2 py-1 rounded border border-nv-border bg-nv-surface text-nv-ink-muted cursor-pointer"
                  >
                    <Copy className="w-3 h-3" />
                    {copiedKey === c.idempotencyKey ? 'Copied' : 'TG'}
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Today's Live Gate Funnel */}
      {status.lastGateFunnel && (
        <div className="rounded-xl border border-nv-border bg-nv-surface p-3 space-y-2 text-[11px]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-bold text-nv-ink">
              Today&apos;s Gate Funnel ({status.lastGateFunnel.dateIst})
            </span>
            <div className="flex flex-wrap items-center gap-1.5 font-mono text-[10px]">
              <span className="px-1.5 py-0.5 rounded bg-nv-canvas border border-nv-border">
                Today: <strong className="text-nv-ink">{status.lastGateFunnel.sameDayCount}</strong>
              </span>
              <span className="text-nv-ink-subtle">→</span>
              <span className="px-1.5 py-0.5 rounded bg-nv-canvas border border-nv-border">
                ORB✓: <strong className="text-nv-ink">{status.lastGateFunnel.orbCount}</strong>
              </span>
              <span className="text-nv-ink-subtle">→</span>
              <span className="px-1.5 py-0.5 rounded bg-nv-canvas border border-nv-border">
                Regime: <strong className="text-nv-ink">{status.lastGateFunnel.regimeAlignedCount}</strong>
              </span>
              <span className="text-nv-ink-subtle">→</span>
              <span className="px-1.5 py-0.5 rounded bg-nv-canvas border border-nv-border">
                Size: <strong className="text-nv-ink">{status.lastGateFunnel.sizeMatchedCount}</strong>
              </span>
              <span className="text-nv-ink-subtle">→</span>
              <span className="px-1.5 py-0.5 rounded bg-nv-canvas border border-nv-border">
                VRP Ready: <strong className="text-nv-ink">{status.lastGateFunnel.vrpReadyCount}</strong>
              </span>
              <span className="text-nv-ink-subtle">→</span>
              <span className="px-1.5 py-0.5 rounded bg-nv-canvas border border-nv-border">
                CJ: <strong className="text-nv-ink">{status.lastGateFunnel.crownJewelCount}</strong>
              </span>
              <span className="text-nv-ink-subtle">→</span>
              <span className={`px-1.5 py-0.5 rounded border font-bold ${status.lastGateFunnel.passedCount > 0 ? TONE_CLASSES.bull : TONE_CLASSES.neutral}`}>
                Passed: {status.lastGateFunnel.passedCount}
              </span>
            </div>
          </div>

          {status.lastGateFunnel.topBlockReasons.length > 0 && (
            <div className="flex flex-wrap gap-1.5 text-[10px] font-mono">
              {status.lastGateFunnel.topBlockReasons.map((b, idx) => (
                <span
                  key={idx}
                  className="px-2 py-0.5 rounded border border-nv-border bg-nv-canvas text-nv-ink-muted"
                >
                  <strong className="text-nv-ink">{b.count}×</strong> {b.reason}
                </span>
              ))}
            </div>
          )}

          {status.lastGateFunnel.nearMissCandidates.length > 0 && (
            <div className="flex flex-wrap gap-1.5 text-[10px] font-mono">
              {status.lastGateFunnel.nearMissCandidates.map((nm, idx) => (
                <span
                  key={idx}
                  className="px-2 py-0.5 rounded border border-amber-500/30 bg-amber-500/10 text-amber-800 dark:text-amber-200"
                  title={nm.reason}
                >
                  {nm.ticker} {nm.side} {nm.timeIst} · {nm.grade}/{nm.sizing}
                  {nm.vrpPct !== null ? ` · VRP ${nm.vrpPct > 0 ? '+' : ''}${nm.vrpPct.toFixed(1)}%` : ''}
                  {nm.rvol !== null ? ` · RVOL ${nm.rvol.toFixed(2)}×` : ''}
                </span>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Positions Table */}
      {(() => {
        const todayKey = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
        const todayRows = status.positions.filter(
          (p) => p.entryDateIst === todayKey || (p.openedAtIso ?? '').startsWith(todayKey),
        );
        const visiblePositions = posScope === 'TODAY' ? todayRows : status.positions;
        const activeDayMetrics =
          posScope === 'TODAY' && (status.dailyMetrics?.today?.tradesCount ?? 0) > 0
            ? status.dailyMetrics!.today
            : status.dailyMetrics?.byDay?.[0] ?? status.dailyMetrics?.today ?? null;
        const cumulMap = computeRunningCumulativePnlMap(
          visiblePositions.map((p) => ({
            id: p.id,
            dateIst: p.entryDateIst,
            status: p.status,
            openedAtIso: p.openedAtIso,
            closedAtIso: p.closedAtIso,
            entryTimeIst: p.entryTimeIst,
            exitTimeIst: p.exitTimeIst ?? null,
            marginRequiredInr: p.marginRequiredInr ?? null,
            pnlInr: p.status === 'CLOSED' ? (p.realizedPnlInr ?? p.pnlInr ?? null) : (p.pnlInr ?? null),
            gainPct: p.currentGainPct,
          })),
        );
        return (
          <div className="space-y-2.5">
            {activeDayMetrics && (
              <DailyCapitalSummaryStrip
                metrics={activeDayMetrics}
                title={
                  posScope === 'TODAY'
                    ? `Daily Capital & P&L Summary (${activeDayMetrics.dateIst})`
                    : `Latest Day Summary (${activeDayMetrics.dateIst})`
                }
              />
            )}
            <div className="rounded-xl border border-nv-border bg-nv-surface overflow-x-auto">
              <div className="px-3 py-2 border-b border-nv-border font-bold text-nv-ink flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span>Paper Algo Positions ({visiblePositions.length})</span>
                  <div className="inline-flex rounded border border-nv-border overflow-hidden text-[10px] font-mono">
                    <button
                      type="button"
                      onClick={() => setPosScope('TODAY')}
                      className={`px-2 py-0.5 cursor-pointer ${
                        posScope === 'TODAY'
                          ? 'bg-nv-primary text-nv-on-primary font-bold'
                          : 'bg-nv-canvas text-nv-ink-muted hover:text-nv-ink'
                      }`}
                    >
                      Today ({todayRows.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setPosScope('ALL')}
                      className={`px-2 py-0.5 cursor-pointer ${
                        posScope === 'ALL'
                          ? 'bg-nv-primary text-nv-on-primary font-bold'
                          : 'bg-nv-canvas text-nv-ink-muted hover:text-nv-ink'
                      }`}
                    >
                      All ({status.positions.length})
                    </button>
                  </div>
                </div>
                <span className="font-mono text-nv-ink-muted">
                  Ticks: {status.ticksExecuted} {status.lastBarKey ? `· Last: ${status.lastBarKey}` : ''}
                </span>
              </div>
              <table className="w-full text-left border-collapse text-[11px] tabular-nums whitespace-nowrap">
                <thead className="bg-nv-canvas text-[9.5px] uppercase text-nv-ink-muted border-b border-nv-border">
                  <tr>
                    <th className="px-2 py-1.5">Contract</th>
                    <th className="px-1.5 py-1.5">Side / Qty</th>
                    <th className="px-1.5 py-1.5">Entry (₹·IST)</th>
                    <th className="px-1.5 py-1.5">LTP/Exit</th>
                    <th className="px-1.5 py-1.5 text-right">Margin</th>
                    <th className="px-1.5 py-1.5">SL / Tgt</th>
                    <th className="px-1.5 py-1.5 text-right">P&amp;L (₹/%)</th>
                    <th className="px-1.5 py-1.5 text-right">Cumul. ₹</th>
                    <th className="px-2 py-1.5 text-right">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {visiblePositions.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="px-3 py-6 text-center text-nv-ink-muted space-y-1">
                        <div>
                          {posScope === 'TODAY'
                            ? 'No Primary Auto-Pilot trades opened today yet.'
                            : 'No paper positions yet. Switch mode to PAPER or click Run Tick Now.'}
                        </div>
                        {posScope === 'TODAY' && status.positions.length > 0 && (
                          <div>
                            <button
                              type="button"
                              onClick={() => setPosScope('ALL')}
                              className="text-nv-accent underline font-semibold cursor-pointer"
                            >
                              View {status.positions.length} historical row(s)
                            </button>
                            {' · '}
                            <span className="text-[11px]">
                              Try preset <strong>⚡ A++ Intraday ORB✓</strong> for more active paper entries.
                            </span>
                          </div>
                        )}
                      </td>
                    </tr>
                  ) : (
                    visiblePositions.map((p) => {
                      const parsed = parseContractKey(p.contractKey);
                      const strikeLabel =
                        p.strike && p.optionType
                          ? `${p.strike} ${p.optionType}`
                          : parsed.shortLabel ?? (p.side === 'LONG' ? 'CE' : 'PE');
                      const expLabel = formatShortExpiry(p.expiryDateIst ?? parsed.expiryDateIst);
                      const openIst = formatIstParts(p.openedAtIso)?.timeIst;
                      const exitPx = p.status === 'CLOSED' ? (p.exitOptionPrice ?? p.currentOptionPrice) : p.currentOptionPrice;
                      const exitTime = p.status === 'CLOSED' ? (p.exitTimeIst ?? formatIstParts(p.closedAtIso)?.timeIst ?? '—') : 'LIVE';
                      const pnlVal = p.status === 'CLOSED' ? (p.realizedPnlInr ?? p.pnlInr ?? null) : (p.pnlInr ?? null);
                      const cumulVal = cumulMap[p.id] ?? 0;
                      return (
                        <tr key={p.id} className="border-b border-nv-border/50">
                          <td className="px-2 py-1.5 font-mono">
                            <div className="font-bold text-nv-ink">
                              {p.ticker}{' '}
                              <span className="text-nv-accent">{strikeLabel}</span>
                            </div>
                            <div className="text-[9px] text-nv-ink-subtle">
                              {p.timeframe.toUpperCase()}
                              {expLabel ? ` · ${expLabel}` : ''}
                            </div>
                          </td>
                          <td className="px-1.5 py-1.5 font-mono text-[10px]">
                            <div className="font-semibold text-nv-ink-2">
                              {p.strategyType === 'OPTION_BUY' ? p.sizingMultiplier : 'SPR'} · {p.side}
                            </div>
                            <div className="text-[9px] text-nv-ink-subtle">
                              {(p.suggestedUnits ?? 0).toLocaleString('en-IN')} qty
                              {p.lots && p.lotSize ? ` · ${p.lots}L×${p.lotSize}` : ''}
                            </div>
                          </td>
                          <td className="px-1.5 py-1.5 font-mono text-[10px]" title={openIst ? `Signal ${p.entryTimeIst} IST · Fill ${openIst}` : `${p.entryTimeIst} IST`}>
                            <div className="font-bold text-nv-ink">₹{p.entryOptionPrice.toFixed(2)}</div>
                            <div className="text-[9px] text-nv-ink-subtle">{p.entryTimeIst} IST</div>
                          </td>
                          <td className="px-1.5 py-1.5 font-mono text-[10px]">
                            <div className="font-bold text-nv-ink">
                              ₹{exitPx.toFixed(2)}
                              {p.status === 'CLOSED' && p.exitOptionPrice == null && (
                                <span className="ml-0.5 text-[8.5px] text-nv-warn font-normal">*</span>
                              )}
                            </div>
                            <div className="text-[9px] text-nv-ink-subtle">{exitTime}</div>
                          </td>
                          <td className="px-1.5 py-1.5 text-right font-mono text-[10px] font-semibold text-nv-ink">
                            {formatInr(p.marginRequiredInr)}
                          </td>
                          <td className="px-1.5 py-1.5 font-mono text-[9.5px]">
                            <div>
                              {p.activeSlPct > 0 ? `+${p.activeSlPct}%` : `${p.activeSlPct}%`} · {p.trailStage.replace('_LOCKED', '')}
                            </div>
                            <div className="text-[9px] text-nv-ink-subtle">
                              {p.targetsPct.map((t, i) => `${i === 0 && p.t1Hit ? '✓' : i === 1 && p.t2Hit ? '✓' : i === 2 && p.t3Hit ? '✓' : ''}${t}`).join('/')}
                            </div>
                          </td>
                          <td className="px-1.5 py-1.5 text-right font-mono">
                            <div
                              className={`font-bold text-[10.5px] ${
                                p.currentGainPct >= 0 ? 'text-nv-positive' : 'text-nv-negative'
                              }`}
                            >
                              {formatInr(pnlVal, true)}
                            </div>
                            <div
                              className={`text-[9.5px] ${
                                p.currentGainPct >= 0 ? 'text-nv-positive' : 'text-nv-negative'
                              }`}
                            >
                              {p.currentGainPct > 0 ? '+' : ''}
                              {p.currentGainPct.toFixed(1)}%
                            </div>
                          </td>
                          <td
                            className={`px-1.5 py-1.5 text-right font-mono font-bold text-[10.5px] ${
                              cumulVal >= 0 ? 'text-nv-positive' : 'text-nv-negative'
                            }`}
                          >
                            {formatInr(cumulVal, true)}
                          </td>
                          <td className="px-2 py-1.5 text-right font-mono text-[9.5px]">
                            <div>
                              <span
                                title={p.exitReason ?? p.status}
                                className={`px-1.5 py-0.5 rounded border font-bold ${p.status === 'OPEN' ? TONE_CLASSES.bull : TONE_CLASSES.neutral}`}
                              >
                                {p.exitReason === 'MANUAL_SQUARE_OFF' ? 'SQ_OFF' : (p.exitReason ?? p.status)}
                              </span>
                            </div>
                            {Array.isArray(p.trancheLegs) && p.trancheLegs.some((l) => l.leg !== 'OPEN') && (
                              <div className="flex flex-wrap justify-end gap-0.5 mt-0.5">
                                {p.trancheLegs
                                  .filter((l) => l.leg !== 'OPEN')
                                  .map((l, idx) => (
                                    <span
                                      key={idx}
                                      className="px-1 rounded border border-nv-border bg-nv-canvas text-[8px] text-nv-ink-muted"
                                    >
                                      {l.leg}:{l.lots}L
                                    </span>
                                  ))}
                              </div>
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
        );
      })()}

      {/* Decision Audit Feed */}
      <div className="rounded-xl border border-nv-border bg-nv-surface p-3 space-y-1.5">
        <div className="font-bold text-nv-ink">Live Decision Audit Feed (Last 40)</div>
        {status.auditLog.length === 0 ? (
          <div className="text-nv-ink-muted">No decisions recorded yet.</div>
        ) : (
          <div className="max-h-48 overflow-y-auto divide-y divide-nv-border/40 font-mono text-[10.5px]">
            {status.auditLog.map((a, i) => (
              <div key={i} className="py-1 flex items-center justify-between gap-2">
                <span className="text-nv-ink font-bold whitespace-nowrap">
                  {a.ticker} ({a.timeframe}) · {a.action}
                </span>
                <span className="text-nv-ink-muted truncate">{a.reason}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
