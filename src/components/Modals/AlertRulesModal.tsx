import React, { useState } from 'react';
import { Bell, Plus, Trash2, X, ShieldCheck, Send } from 'lucide-react';
import {
  loadSmartAlertLogs,
  loadSmartAlertRules,
  saveSmartAlertRules,
  type SmartAlertCondition,
  type SmartAlertRule,
} from '../../utils/smartAlertEngine';

interface AlertRulesModalProps {
  open: boolean;
  onClose: () => void;
  defaultTicker?: string;
}

const CONDITION_LABELS: Record<SmartAlertCondition, string> = {
  PRICE_ABOVE: 'Price Crosses Above (₹)',
  PRICE_BELOW: 'Price Crosses Below (₹)',
  ALTRON_ORB_MIN_STARS: 'Altron 15m ORB ≥ Stars',
  BTST_MIN_STARS: 'BTST / STBT ≥ Stars',
  OI_LONG_BUILDUP: 'F&O Long Buildup OI ≥ %',
};

export const AlertRulesModal: React.FC<AlertRulesModalProps> = ({
  open,
  onClose,
  defaultTicker = '*',
}) => {
  const [rules, setRules] = useState<SmartAlertRule[]>(loadSmartAlertRules);
  const [logs] = useState(loadSmartAlertLogs);
  const [ticker, setTicker] = useState(defaultTicker);
  const [condition, setCondition] = useState<SmartAlertCondition>('ALTRON_ORB_MIN_STARS');
  const [threshold, setThreshold] = useState<number>(6);
  const [cooldownMinutes, setCooldownMinutes] = useState<number>(15);
  const [sendTelegram, setSendTelegram] = useState<boolean>(true);

  if (!open) return null;

  const handleAddRule = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanedTicker = ticker.trim().toUpperCase() || '*';
    const nextRule: SmartAlertRule = {
      id: `rule_${Date.now()}`,
      ticker: cleanedTicker,
      condition,
      threshold: Number(threshold) || 0,
      cooldownMinutes: Math.max(1, Number(cooldownMinutes) || 15),
      sendTelegram,
      enabled: true,
      createdAt: new Date().toISOString(),
    };
    const updated = [nextRule, ...rules];
    setRules(updated);
    saveSmartAlertRules(updated);
  };

  const toggleRule = (id: string) => {
    const updated = rules.map((r) => (r.id === id ? { ...r, enabled: !r.enabled } : r));
    setRules(updated);
    saveSmartAlertRules(updated);
  };

  const removeRule = (id: string) => {
    const updated = rules.filter((r) => r.id !== id);
    setRules(updated);
    saveSmartAlertRules(updated);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 backdrop-blur-sm p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Smart Alert Rules Engine"
    >
      <div className="w-full max-w-2xl rounded-2xl border border-nv-border bg-nv-surface shadow-2xl overflow-hidden flex flex-col max-h-[85vh]">
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-nv-border flex items-center justify-between bg-nv-chrome">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-lg bg-sky-500/15 text-sky-400">
              <Bell className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-nv-ink">Unified Smart Alert Rules</h2>
              <p className="text-[11px] text-nv-ink-muted">
                Tick + Altron + OI rules with built-in per-symbol cooldown to prevent Telegram spam
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                onClose();
                window.dispatchEvent(new CustomEvent('vectoredge:open-alerts-hub', { detail: { tab: 'RULES' } }));
              }}
              className="px-2.5 py-1 rounded-lg border border-nv-border bg-nv-canvas hover:bg-nv-surface-hover text-[11px] font-semibold text-nv-accent cursor-pointer"
            >
              Server-Side Rules →
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-nv-ink-muted hover:text-nv-ink hover:bg-nv-surface-hover cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto space-y-5">
          {/* Add Rule Form */}
          <form
            onSubmit={handleAddRule}
            className="rounded-xl border border-nv-border bg-nv-elevated p-4 space-y-3"
          >
            <div className="text-xs font-semibold text-nv-ink">Create New Alert Rule</div>
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
              <div>
                <label className="block text-[10px] uppercase text-nv-ink-muted mb-1">
                  Symbol (* = Any)
                </label>
                <input
                  type="text"
                  value={ticker}
                  onChange={(e) => setTicker(e.target.value)}
                  placeholder="RELIANCE or *"
                  className="w-full rounded-lg bg-nv-surface border border-nv-border px-2.5 py-1.5 text-xs text-nv-ink"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-[10px] uppercase text-nv-ink-muted mb-1">
                  Condition
                </label>
                <select
                  value={condition}
                  onChange={(e) => setCondition(e.target.value as SmartAlertCondition)}
                  className="w-full rounded-lg bg-nv-surface border border-nv-border px-2.5 py-1.5 text-xs text-nv-ink"
                >
                  {Object.entries(CONDITION_LABELS).map(([k, lbl]) => (
                    <option key={k} value={k}>
                      {lbl}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[10px] uppercase text-nv-ink-muted mb-1">
                  Threshold
                </label>
                <input
                  type="number"
                  step="any"
                  value={threshold}
                  onChange={(e) => setThreshold(Number(e.target.value))}
                  className="w-full rounded-lg bg-nv-surface border border-nv-border px-2.5 py-1.5 text-xs text-nv-ink"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <div className="flex items-center gap-4">
                <label className="inline-flex items-center gap-1.5 text-xs text-nv-ink-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={sendTelegram}
                    onChange={(e) => setSendTelegram(e.target.checked)}
                    className="accent-sky-400"
                  />
                  <Send className="w-3.5 h-3.5 text-sky-400" />
                  Push to Telegram
                </label>
                <div className="inline-flex items-center gap-1.5 text-xs text-nv-ink-muted">
                  <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
                  Cooldown:
                  <input
                    type="number"
                    min={1}
                    max={240}
                    value={cooldownMinutes}
                    onChange={(e) => setCooldownMinutes(Number(e.target.value))}
                    className="w-14 rounded bg-nv-surface border border-nv-border px-1.5 py-0.5 text-xs text-nv-ink text-center"
                  />
                  min
                </div>
              </div>

              <button
                type="submit"
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-sky-500 hover:bg-sky-400 text-slate-950 font-semibold text-xs"
              >
                <Plus className="w-3.5 h-3.5" />
                Add Rule
              </button>
            </div>
          </form>

          {/* Active Rules */}
          <div className="space-y-2">
            <div className="text-xs font-semibold text-nv-ink-muted uppercase tracking-wider">
              Active Rules ({rules.length})
            </div>
            {rules.length === 0 ? (
              <div className="text-xs text-nv-ink-muted py-4 text-center rounded-xl border border-dashed border-nv-border">
                No alert rules yet. Add a rule above for price breakouts, Altron 6★/7★ ORB, or F&O Long Buildups.
              </div>
            ) : (
              rules.map((r) => (
                <div
                  key={r.id}
                  className="flex items-center justify-between gap-3 rounded-xl border border-nv-border bg-nv-elevated px-3.5 py-2.5"
                >
                  <div>
                    <div className="text-xs font-bold text-nv-ink">
                      {r.ticker === '*' ? 'ANY NIFTY 500' : r.ticker} •{' '}
                      <span className="text-sky-400">{CONDITION_LABELS[r.condition]}</span>{' '}
                      <span className="font-mono">{r.threshold}</span>
                    </div>
                    <div className="text-[11px] text-nv-ink-muted">
                      Cooldown: {r.cooldownMinutes}m •{' '}
                      {r.sendTelegram ? 'Telegram + In-App' : 'In-App Only'}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => toggleRule(r.id)}
                      className={`px-2.5 py-1 rounded-md text-[11px] font-semibold border ${
                        r.enabled
                          ? 'bg-emerald-500/15 text-emerald-400 border-emerald-500/40'
                          : 'bg-nv-surface text-nv-ink-muted border-nv-border'
                      }`}
                    >
                      {r.enabled ? 'Active' : 'Paused'}
                    </button>
                    <button
                      type="button"
                      onClick={() => removeRule(r.id)}
                      className="p-1.5 rounded-md text-rose-400 hover:bg-rose-500/10"
                      title="Delete rule"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>

          {/* Recent Triggers */}
          {logs.length > 0 && (
            <div className="space-y-1.5">
              <div className="text-xs font-semibold text-nv-ink-muted uppercase tracking-wider">
                Recent Triggers ({logs.length})
              </div>
              <div className="max-h-36 overflow-y-auto space-y-1">
                {logs.slice(0, 8).map((lg) => (
                  <div
                    key={lg.id}
                    className="flex items-center justify-between text-[11px] rounded-lg bg-nv-elevated px-3 py-1.5 border border-nv-border"
                  >
                    <span className="text-nv-ink">
                      <strong className="text-sky-400">{lg.ticker}</strong> — {lg.message}
                    </span>
                    <span className="text-nv-ink-muted font-mono">
                      {new Date(lg.triggeredAt).toLocaleTimeString('en-IN', {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
