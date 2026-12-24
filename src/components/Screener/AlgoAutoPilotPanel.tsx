import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  Check,
  Copy,
  OctagonAlert,
  Play,
  RefreshCw,
  ShieldAlert,
  X,
} from 'lucide-react';
import type {
  FnoExecutionMode,
  OrchestratorAuditEntry,
  OrchestratorConfig,
  OrchestratorMode,
  PaperAlgoPosition,
  PendingApprovalCard,
} from '../../../server/services/algoOrchestrator';
import { normalizeSessionCutoff, SESSION_CUTOFF_OPTIONS } from '../../../shared/sessionWindow';
import { TONE_CLASSES } from '../../utils/setupDisplayLabels';

interface OrchestratorStatusPayload {
  config: OrchestratorConfig;
  killSwitchActive: boolean;
  lastTickAtIso: string | null;
  lastBarKey: string | null;
  ticksExecuted: number;
  dailyRealizedPnlPct: number;
  openPositionsCount: number;
  pendingCards: PendingApprovalCard[];
  positions: PaperAlgoPosition[];
  auditLog: OrchestratorAuditEntry[];
}

export const AlgoAutoPilotPanel: React.FC = () => {
  const [status, setStatus] = useState<OrchestratorStatusPayload | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await fetch('/api/algo/orchestrator/status');
    const json = await res.json();
    if (json.ok && json.status) setStatus(json.status);
  }, []);

  useEffect(() => {
    void load();
    const id = setInterval(() => void load(), 10_000);
    return () => clearInterval(id);
  }, [load]);

  const updateCfg = async (patch: Partial<OrchestratorConfig>) => {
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
        setMsg(`Updated config → Mode: ${json.status.config.mode} · F&O: ${json.status.config.fnoMode}`);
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

  if (!status) {
    return (
      <div className="rounded-xl border border-nv-border bg-nv-surface p-6 text-xs text-nv-ink-muted text-center">
        Loading Autonomous Algo Control Room...
      </div>
    );
  }

  const { config } = status;

  return (
    <div className="space-y-3 text-xs">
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
              Nifty F&amp;O (217) · 15m Bar-Close Clock
            </span>
          </div>

          <div className="flex items-center gap-1.5">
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
            >
              <RefreshCw className="w-3.5 h-3.5" />
            </button>
          </div>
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
            <strong className={status.dailyRealizedPnlPct >= 0 ? 'text-emerald-700 dark:text-emerald-300' : 'text-rose-700 dark:text-rose-300'}>
              {status.dailyRealizedPnlPct > 0 ? '+' : ''}
              {status.dailyRealizedPnlPct.toFixed(2)}%
            </strong>
          </span>
        </div>

        {msg && (
          <div className="px-2.5 py-1.5 rounded border border-sky-600/30 bg-sky-500/10 text-sky-700 dark:text-sky-300 font-mono text-[11px]">
            {msg}
          </div>
        )}
      </div>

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
                <div className="text-[10.5px] text-nv-ink-muted">{c.reason}</div>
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

      {/* Positions Table */}
      <div className="rounded-xl border border-nv-border bg-nv-surface overflow-x-auto">
        <div className="px-3 py-2 border-b border-nv-border font-bold text-nv-ink flex justify-between">
          <span>Paper Algo Positions ({status.positions.length})</span>
          <span className="font-mono text-nv-ink-muted">
            Ticks: {status.ticksExecuted} {status.lastBarKey ? `· Last: ${status.lastBarKey}` : ''}
          </span>
        </div>
        <table className="w-full text-left border-collapse text-xs tabular-nums">
          <thead className="bg-nv-canvas text-[10px] uppercase text-nv-ink-muted border-b border-nv-border">
            <tr>
              <th className="px-3 py-2">Ticker</th>
              <th className="px-2 py-2">Strategy</th>
              <th className="px-2 py-2">SL / Trail Stage</th>
              <th className="px-2 py-2 text-right">Curr %</th>
              <th className="px-2 py-2 text-right">Peak %</th>
              <th className="px-3 py-2 text-right">Status</th>
            </tr>
          </thead>
          <tbody>
            {status.positions.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-3 py-6 text-center text-nv-ink-muted">
                  No paper positions yet. Switch mode to <strong>PAPER</strong> or click <strong>Run Tick Now</strong>.
                </td>
              </tr>
            ) : (
              status.positions.map((p) => (
                <tr key={p.id} className="border-b border-nv-border/50">
                  <td className="px-3 py-2 font-mono font-bold text-nv-ink">
                    {p.ticker} <span className="text-[10px] text-nv-ink-muted">{p.timeframe.toUpperCase()}</span>
                  </td>
                  <td className="px-2 py-2 font-mono text-[10.5px]">
                    {p.strategyType === 'OPTION_BUY' ? `BUY ${p.sizingMultiplier}` : 'CREDIT SPREAD'} · {p.side}
                  </td>
                  <td className="px-2 py-2 font-mono text-[10.5px]">
                    <div>{p.activeSlPct > 0 ? `+${p.activeSlPct}%` : `${p.activeSlPct}%`} · {p.trailStage}</div>
                    <div className="text-[9.5px] text-nv-ink-subtle">
                      T:{p.targetsPct.map((t, i) => `${i === 0 && p.t1Hit ? '✓' : i === 1 && p.t2Hit ? '✓' : i === 2 && p.t3Hit ? '✓' : ''}${t}%`).join('/')}
                      {p.lockedBankedPct > 0 ? ` · Banked +${p.lockedBankedPct.toFixed(1)}%` : ''}
                    </div>
                  </td>
                  <td
                    className={`px-2 py-2 text-right font-mono font-bold ${
                      p.currentGainPct >= 0 ? 'text-emerald-700 dark:text-emerald-300' : 'text-rose-700 dark:text-rose-300'
                    }`}
                  >
                    {p.currentGainPct > 0 ? '+' : ''}
                    {p.currentGainPct.toFixed(2)}%
                  </td>
                  <td className="px-2 py-2 text-right font-mono text-sky-700 dark:text-sky-300">
                    +{p.peakGainPct.toFixed(2)}%
                  </td>
                  <td className="px-3 py-2 text-right font-mono text-[10px]">
                    <span className={`px-1.5 py-0.5 rounded border font-bold ${p.status === 'OPEN' ? TONE_CLASSES.bull : TONE_CLASSES.neutral}`}>
                      {p.exitReason ?? p.status}
                    </span>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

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
