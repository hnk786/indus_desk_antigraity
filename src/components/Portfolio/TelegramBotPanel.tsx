import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Bot,
  Calculator,
  CheckCircle2,
  Copy,
  KeyRound,
  Pause,
  Play,
  Plus,
  Radio,
  RefreshCw,
  Save,
  Send,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
  Users,
  XCircle,
} from 'lucide-react';
import { ALL_STRATEGIES } from '../../../server/engines/strategy';
import { auth } from '../../lib/firebase';
import type { StrategyConfig, StrategyTradeRecord, ForwardDeploymentConfig } from '../../types/strategy';
import type {
  ComputedPositionSize,
  TelegramBotConfig,
  TelegramBotStatusSnapshot,
  TelegramBriefKind,
  TelegramClientCommandPermissions,
  TelegramDispatchLogEntry,
} from '../../types/telegram';
import { formatInr } from '../../utils/analytics';

function formatInrCompact(value: number): string {
  if (!Number.isFinite(value)) return '₹0';
  const sign = value < 0 ? '-' : '';
  const abs = Math.abs(value);
  if (abs >= 1e7) return `${sign}₹${(abs / 1e7).toFixed(2)} Cr`;
  if (abs >= 1e5) return `${sign}₹${(abs / 1e5).toFixed(2)} L`;
  return formatInr(value, 0);
}

interface TelegramBotPanelProps {
  deployments?: ForwardDeploymentConfig[];
  forwardTrades?: StrategyTradeRecord[];
  customStrategies?: StrategyConfig[];
  userEmail?: string | null;
}

type InnerTab = 'CONNECTION' | 'RISK_SIZING' | 'STRATEGIES' | 'CLIENT_INTEL' | 'LOGS';

const CLIENT_COMMAND_META: Array<{
  key: keyof TelegramClientCommandPermissions;
  cmd: string;
  label: string;
}> = [
  { key: 'stock360', cmd: '/stock', label: '360° Equity Snapshot' },
  { key: 'vgm', cmd: '/vgm', label: 'VGM Leaderboard' },
  { key: 'rrg', cmd: '/rrg', label: 'Sector RRG Quadrants' },
  { key: 'fiidii', cmd: '/fiidii', label: 'FII / DII & Bulk Deals' },
  { key: 'forensics', cmd: '/forensics', label: 'Forensic Audit (Beneish/Piotroski)' },
  { key: 'dcf', cmd: '/dcf', label: 'DCF / BFSI Fair Value' },
  { key: 'news', cmd: '/news', label: 'Reg 30 & News Impact' },
  { key: 'macro', cmd: '/macro', label: 'Macro & Corp Actions' },
  { key: 'scan', cmd: '/scan', label: 'ORB Strike / Momentum Flow MTF Scan' },
  { key: 'nlScreen', cmd: '/screen', label: 'AI Natural-Language Screener' },
  { key: 'aiReport', cmd: '/report', label: 'Gemini Research Memo' },
  { key: 'aiAsk', cmd: '/ask', label: 'AI Desk Copilot' },
  { key: 'sizeCalc', cmd: '/size', label: 'Position Size Calculator' },
  { key: 'aplus', cmd: '/aplus', label: 'A+++ Crown Jewel & Edge Setups' },
  { key: 'verdict', cmd: '/verdict', label: '7-Row Traffic-Light Verdict' },
  { key: 'calm', cmd: '/calm', label: 'Option-Seller Calm Zone' },
  { key: 'cycle', cmd: '/cycle', label: '10D Futures Built-Up Cycle' },
  { key: 'contrib', cmd: '/contrib', label: 'NIFTY Index Contribution & A/D' },
  { key: 'mcx', cmd: '/mcx', label: 'MCX F&O Desk Parity' },
  { key: 'mf', cmd: '/mf', label: 'MF Flows & Stock Ownership' },
];

async function ownerFetch(input: string, init?: RequestInit): Promise<Response> {
  const headers = new Headers(init?.headers ?? {});
  if (!headers.has('Content-Type') && init?.body) {
    headers.set('Content-Type', 'application/json');
  }
  const token = auth.currentUser ? await auth.currentUser.getIdToken() : '';
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }
  return fetch(input, { ...init, headers });
}

export const TelegramBotPanel: React.FC<TelegramBotPanelProps> = ({
  deployments = [],
  forwardTrades = [],
  customStrategies = [],
}) => {
  const [innerTab, setInnerTab] = useState<InnerTab>('CONNECTION');
  const [status, setStatus] = useState<TelegramBotStatusSnapshot | null>(null);
  const [draft, setDraft] = useState<TelegramBotConfig | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [banner, setBanner] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [authRequired, setAuthRequired] = useState(false);

  // Connection form inputs
  const [ownerIdsText, setOwnerIdsText] = useState('');
  const [channelIdsText, setChannelIdsText] = useState('');
  const [broadcastText, setBroadcastText] = useState('');
  const [sendingAction, setSendingAction] = useState<string | null>(null);

  // Strategy filter
  const [strategySearch, setStrategySearch] = useState('');

  // Invite creator
  const [inviteLabel, setInviteLabel] = useState('VIP Client');
  const [inviteTier, setInviteTier] = useState<'STANDARD' | 'PRO'>('PRO');
  const [inviteMaxUses, setInviteMaxUses] = useState(10);

  // Live position size preview calculator
  const [calcSymbol, setCalcSymbol] = useState('RELIANCE');
  const [calcSegment, setCalcSegment] = useState<'EQUITY' | 'FNO'>('EQUITY');
  const [calcEntry, setCalcEntry] = useState('2850');
  const [calcSl, setCalcSl] = useState('2800');
  const [calcTarget, setCalcTarget] = useState('2950');
  const [calcLotSize, setCalcLotSize] = useState('1');
  const [calcResult, setCalcResult] = useState<ComputedPositionSize | null>(null);

  // Logs filter
  const [logFilter, setLogFilter] = useState<string>('ALL');

  const allStrategies = useMemo(() => {
    const map = new Map<string, StrategyConfig>(ALL_STRATEGIES.map((s) => [s.id, s]));
    for (const cs of customStrategies) {
      if (cs?.id) map.set(cs.id, cs);
    }
    return Array.from(map.values());
  }, [customStrategies]);

  const loadStatus = useCallback(async () => {
    setLoading(true);
    try {
      const res = await ownerFetch('/api/telegram/status');
      if (res.status === 403) {
        setAuthRequired(true);
        setLoading(false);
        return;
      }
      const data = (await res.json()) as TelegramBotStatusSnapshot;
      if (!res.ok) throw new Error((data as unknown as { error?: string }).error || 'Failed to load Telegram status.');
      setAuthRequired(false);
      setStatus(data);
      setDraft(data.config);
      setOwnerIdsText(data.config.ownerChatIds.join(', '));
      setChannelIdsText(data.config.clientChannelIds.join(', '));
    } catch (err) {
      setBanner({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Unable to fetch Telegram bot status.',
      });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  const saveConfig = async (overrideDraft?: TelegramBotConfig): Promise<boolean> => {
    const payload = overrideDraft ?? draft;
    if (!payload) return false;
    setSaving(true);
    setBanner(null);
    try {
      const parsedOwnerIds = ownerIdsText
        .split(/[\s,]+/)
        .map((s) => s.trim())
        .filter(Boolean);
      const parsedChannelIds = channelIdsText
        .split(/[\s,]+/)
        .map((s) => s.trim())
        .filter(Boolean);

      const finalPayload: TelegramBotConfig = {
        ...payload,
        ownerChatIds: parsedOwnerIds,
        clientChannelIds: parsedChannelIds,
      };

      const res = await ownerFetch('/api/telegram/config', {
        method: 'PUT',
        body: JSON.stringify(finalPayload),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        error?: string;
        status?: TelegramBotStatusSnapshot;
      };
      if (!res.ok || !json.ok) throw new Error(json.error || `HTTP ${res.status}`);
      if (json.status) {
        setStatus(json.status);
        setDraft(json.status.config);
        setOwnerIdsText(json.status.config.ownerChatIds.join(', '));
        setChannelIdsText(json.status.config.clientChannelIds.join(', '));
      }
      setBanner({ kind: 'ok', text: 'Telegram bot configuration saved & applied.' });
      return true;
    } catch (err) {
      setBanner({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Failed to save configuration.',
      });
      return false;
    } finally {
      setSaving(false);
    }
  };

  const handleToggle = async (opts: { enabled?: boolean; paused?: boolean }) => {
    setSendingAction('toggle');
    setBanner(null);
    try {
      const res = await ownerFetch('/api/telegram/toggle', {
        method: 'POST',
        body: JSON.stringify(opts),
      });
      const json = (await res.json()) as { ok?: boolean; status?: TelegramBotStatusSnapshot; error?: string };
      if (!res.ok || !json.ok) throw new Error(json.error || 'Toggle failed.');
      if (json.status) {
        setStatus(json.status);
        setDraft(json.status.config);
      }
      setBanner({ kind: 'ok', text: 'Bot state updated.' });
    } catch (err) {
      setBanner({ kind: 'err', text: err instanceof Error ? err.message : 'Toggle failed.' });
    } finally {
      setSendingAction(null);
    }
  };

  const handleSendTest = async (audience: 'OWNER' | 'CLIENT' | 'BOTH') => {
    setSendingAction(`test_${audience}`);
    setBanner(null);
    try {
      const parsedOwnerIds = ownerIdsText
        .split(/[\s,]+/)
        .map((s) => s.trim())
        .filter(Boolean);
      const parsedChannelIds = channelIdsText
        .split(/[\s,]+/)
        .map((s) => s.trim())
        .filter(Boolean);
      const serverOwners = status?.config.ownerChatIds ?? [];
      const serverChannels = status?.config.clientChannelIds ?? [];
      const idsChanged =
        parsedOwnerIds.join(',') !== serverOwners.join(',') ||
        parsedChannelIds.join(',') !== serverChannels.join(',');

      if (idsChanged && (parsedOwnerIds.length > 0 || parsedChannelIds.length > 0)) {
        const saved = await saveConfig();
        if (!saved) return;
      }

      const res = await ownerFetch('/api/telegram/test', {
        method: 'POST',
        body: JSON.stringify({ audience }),
      });
      const json = (await res.json()) as { ok?: boolean; sentCount?: number; error?: string };
      if (!res.ok || !json.ok) throw new Error(json.error || 'Test signal failed.');
      setBanner({ kind: 'ok', text: `Test signal delivered to ${json.sentCount ?? 0} target(s).` });
      void loadStatus();
    } catch (err) {
      setBanner({ kind: 'err', text: err instanceof Error ? err.message : 'Test signal failed.' });
    } finally {
      setSendingAction(null);
    }
  };

  const handleSendBriefNow = async (kind: TelegramBriefKind) => {
    setSendingAction(`brief_${kind}`);
    setBanner(null);
    try {
      const res = await ownerFetch('/api/telegram/brief/send', {
        method: 'POST',
        body: JSON.stringify({ kind, target: 'BOTH' }),
      });
      const json = (await res.json()) as { ok?: boolean; sentCount?: number; error?: string };
      if (!res.ok || !json.ok) throw new Error(json.error || 'Brief delivery failed.');
      setBanner({ kind: 'ok', text: `${kind.replace('_', ' ')} brief delivered to ${json.sentCount ?? 0} target(s).` });
      void loadStatus();
    } catch (err) {
      setBanner({ kind: 'err', text: err instanceof Error ? err.message : 'Brief failed.' });
    } finally {
      setSendingAction(null);
    }
  };

  const handleRunAutomationJob = async (
    job:
      | 'ALTRON_SCAN'
      | 'GFS_SCAN'
      | 'FII_DII_EVENING'
      | 'WEEKLY_DIGEST'
      | 'WATCHLIST_MORNING'
      | 'OWNER_WEEKLY_ANALYTICS'
  ) => {
    setSendingAction(`auto_${job}`);
    setBanner(null);
    try {
      const res = await ownerFetch('/api/telegram/automation/run', {
        method: 'POST',
        body: JSON.stringify({ job }),
      });
      const json = (await res.json()) as { ok?: boolean; summary?: string; error?: string };
      if (!res.ok || !json.ok) throw new Error(json.error || 'Automation run failed.');
      setBanner({ kind: 'ok', text: json.summary || `${job} completed.` });
      void loadStatus();
    } catch (err) {
      setBanner({ kind: 'err', text: err instanceof Error ? err.message : 'Automation run failed.' });
    } finally {
      setSendingAction(null);
    }
  };

  const handleBroadcast = async () => {
    if (!broadcastText.trim()) return;
    setSendingAction('broadcast');
    setBanner(null);
    try {
      const res = await ownerFetch('/api/telegram/broadcast', {
        method: 'POST',
        body: JSON.stringify({ message: broadcastText.trim() }),
      });
      const json = (await res.json()) as { ok?: boolean; sentCount?: number; error?: string };
      if (!res.ok || !json.ok) throw new Error(json.error || 'Broadcast failed.');
      setBroadcastText('');
      setBanner({ kind: 'ok', text: `Broadcast delivered to ${json.sentCount ?? 0} client target(s).` });
      void loadStatus();
    } catch (err) {
      setBanner({ kind: 'err', text: err instanceof Error ? err.message : 'Broadcast failed.' });
    } finally {
      setSendingAction(null);
    }
  };

  const handlePreviewSize = async () => {
    setSendingAction('preview_size');
    setBanner(null);
    try {
      const res = await ownerFetch('/api/telegram/preview-size', {
        method: 'POST',
        body: JSON.stringify({
          symbol: calcSymbol,
          segment: calcSegment,
          entryPrice: Number(calcEntry),
          stopLossPrice: Number(calcSl),
          targetPrice: Number(calcTarget),
          lotSize: calcSegment === 'FNO' ? Number(calcLotSize) : 1,
        }),
      });
      const json = (await res.json()) as { ok?: boolean; result?: ComputedPositionSize; error?: string };
      if (!res.ok || !json.ok || !json.result) throw new Error(json.error || 'Calculation failed.');
      setCalcResult(json.result);
    } catch (err) {
      setBanner({ kind: 'err', text: err instanceof Error ? err.message : 'Size preview failed.' });
    } finally {
      setSendingAction(null);
    }
  };

  const handleCreateInvite = async () => {
    setSendingAction('invite');
    try {
      const res = await ownerFetch('/api/telegram/invites', {
        method: 'POST',
        body: JSON.stringify({
          label: inviteLabel,
          tier: inviteTier,
          maxUses: inviteMaxUses,
        }),
      });
      const json = (await res.json()) as { ok?: boolean; config?: TelegramBotConfig; error?: string };
      if (!res.ok || !json.ok) throw new Error(json.error || 'Invite creation failed.');
      if (json.config) setDraft(json.config);
      void loadStatus();
    } catch (err) {
      setBanner({ kind: 'err', text: err instanceof Error ? err.message : 'Failed to create invite.' });
    } finally {
      setSendingAction(null);
    }
  };

  const handleRevokeInvite = async (code: string) => {
    try {
      const res = await ownerFetch(`/api/telegram/invites/${encodeURIComponent(code)}`, {
        method: 'DELETE',
      });
      if (res.ok) void loadStatus();
    } catch {}
  };

  const handleToggleClient = async (chatId: string, active: boolean) => {
    try {
      const res = await ownerFetch(`/api/telegram/clients/${encodeURIComponent(chatId)}`, {
        method: 'PATCH',
        body: JSON.stringify({ active }),
      });
      if (res.ok) void loadStatus();
    } catch {}
  };

  const filteredStrategies = useMemo(() => {
    const q = strategySearch.trim().toLowerCase();
    if (!q) return allStrategies;
    return allStrategies.filter(
      (s) =>
        s.name.toLowerCase().includes(q) ||
        s.shortName.toLowerCase().includes(q) ||
        s.id.toLowerCase().includes(q) ||
        s.segment.toLowerCase().includes(q) ||
        s.regime.toLowerCase().includes(q)
    );
  }, [allStrategies, strategySearch]);

  const applyStrategyPreset = (
    target: 'OWNER' | 'CLIENT',
    preset: 'ALL' | 'NONE' | 'ALTRON' | 'EQ_BULL' | 'EQ_BEAR' | 'FNO_DIR' | 'FNO_NEUTRAL'
  ) => {
    if (!draft) return;
    let ids: string[] = [];
    if (preset === 'ALL') ids = allStrategies.map((s) => s.id);
    else if (preset === 'ALTRON') ids = allStrategies.filter((s) => s.id.includes('ALTRON')).map((s) => s.id);
    else if (preset === 'EQ_BULL')
      ids = allStrategies.filter((s) => s.segment === 'EQUITY' && s.regime === 'BULLISH').map((s) => s.id);
    else if (preset === 'EQ_BEAR')
      ids = allStrategies.filter((s) => s.segment === 'EQUITY' && s.regime === 'BEARISH').map((s) => s.id);
    else if (preset === 'FNO_DIR')
      ids = allStrategies.filter((s) => s.segment === 'FNO' && s.regime !== 'NON_DIRECTIONAL').map((s) => s.id);
    else if (preset === 'FNO_NEUTRAL')
      ids = allStrategies.filter((s) => s.segment === 'FNO' && s.regime === 'NON_DIRECTIONAL').map((s) => s.id);

    if (target === 'OWNER') {
      setDraft({
        ...draft,
        ownerStrategyMode: preset === 'ALL' ? 'ALL_ACTIVE' : 'SELECTED',
        ownerEnabledStrategyIds: ids,
      });
    } else {
      setDraft({
        ...draft,
        clientFeatures: {
          ...draft.clientFeatures,
          clientStrategyMode: preset === 'ALL' ? 'ALL_ACTIVE' : 'SELECTED',
          clientEnabledStrategyIds: ids,
        },
      });
    }
  };

  if (loading && !draft) {
    return (
      <div className="bg-nv-surface border border-nv-border rounded-lg p-6 text-xs text-nv-ink-muted flex items-center gap-2">
        <RefreshCw className="w-4 h-4 animate-spin text-nv-accent" />
        Loading Telegram Signal &amp; Intelligence Bot status...
      </div>
    );
  }

  if (authRequired) {
    return (
      <div className="bg-nv-surface border border-nv-border rounded-lg p-6 space-y-2">
        <div className="flex items-center gap-2 text-sm font-semibold text-nv-ink">
          <ShieldAlert className="w-4 h-4 text-nv-accent" />
          Owner Authentication Required
        </div>
        <p className="text-xs text-nv-ink-muted">
          Sign in with your verified Owner Google account in the top bar to configure Telegram Bot keys, client invites, risk guardrails, and signal routing.
        </p>
      </div>
    );
  }

  if (!draft || !status) return null;

  const filteredLogs: TelegramDispatchLogEntry[] =
    logFilter === 'ALL'
      ? status.recentLogs
      : status.recentLogs.filter((l) => l.kind === logFilter || l.status === logFilter);

  return (
    <div className="space-y-4">
      {/* Top KPI & Control Bar */}
      <div className="bg-nv-surface border border-nv-border rounded-lg p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-lg bg-nv-accent/15 border border-nv-accent/30 flex items-center justify-center">
              <Bot className="w-5 h-5 text-nv-accent" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-sm font-bold text-nv-ink">
                  Telegram Signal &amp; Client Intelligence Bot
                </h3>
                {status.pollingActive && !status.paused ? (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-semibold rounded bg-nv-positive/15 text-nv-positive border border-nv-positive/30">
                    <Radio className="w-3 h-3 animate-pulse" />
                    LIVE POLLING {status.botUsername ? `@${status.botUsername}` : ''}
                  </span>
                ) : status.paused ? (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-semibold rounded bg-amber-500/15 text-amber-400 border border-amber-500/30">
                    SIGNALS PAUSED
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-semibold rounded bg-nv-canvas text-nv-ink-muted border border-nv-border">
                    {status.tokenConfigured ? 'POLLING STOPPED' : 'TOKEN MISSING (.env)'}
                  </span>
                )}
                <span
                  title={status.lastSyncError || (status.lastSyncAtIso ? `Last synced: ${status.lastSyncAtIso}` : 'Persistence mode')}
                  className={`inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-semibold rounded border ${
                    status.lastSyncError
                      ? 'bg-nv-negative/15 text-nv-negative border-nv-negative/30'
                      : status.persistenceMode === 'FIRESTORE'
                      ? 'bg-sky-500/15 text-sky-300 border-sky-500/30'
                      : status.persistenceMode === 'GOOGLE_DRIVE'
                      ? 'bg-sky-500/15 text-sky-300 border-sky-500/30'
                      : 'bg-nv-canvas text-nv-ink-muted border-nv-border'
                  }`}
                >
                  {status.lastSyncError
                    ? 'SYNC ERROR'
                    : status.persistenceMode === 'FIRESTORE'
                    ? 'FIRESTORE SYNCED'
                    : status.persistenceMode === 'GOOGLE_DRIVE'
                    ? 'DRIVE SYNCED'
                    : 'LOCAL ONLY'}
                </span>
              </div>
              <p className="text-[11px] text-nv-ink-muted mt-0.5">
                Two-tier architecture: Owner risk-sized alerts ({deployments.filter((d) => d.status === 'ACTIVE').length} active forward deployments) + Client channel &amp; interactive desk intelligence.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void handleToggle({ paused: !status.paused })}
              disabled={sendingAction !== null}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded border border-nv-border bg-nv-canvas hover:border-nv-accent/40 text-nv-ink cursor-pointer"
            >
              {status.paused ? <Play className="w-3.5 h-3.5 text-nv-positive" /> : <Pause className="w-3.5 h-3.5 text-amber-400" />}
              {status.paused ? 'Resume Signals' : 'Pause Signals'}
            </button>
            <button
              type="button"
              onClick={() => void handleSendTest('BOTH')}
              disabled={sendingAction !== null}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded border border-nv-accent/40 bg-nv-accent/15 text-nv-accent hover:bg-nv-accent/25 cursor-pointer"
            >
              <Send className="w-3.5 h-3.5" />
              Send Test Signal
            </button>
            <button
              type="button"
              onClick={() => void saveConfig()}
              disabled={saving}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded bg-nv-positive text-slate-950 hover:opacity-90 cursor-pointer"
            >
              <Save className="w-3.5 h-3.5" />
              {saving ? 'Saving...' : 'Save Config'}
            </button>
            <button
              type="button"
              onClick={() => void loadStatus()}
              className="p-1.5 rounded border border-nv-border bg-nv-canvas text-nv-ink-muted hover:text-nv-ink cursor-pointer"
              title="Refresh Status"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>

        {/* Status Warnings */}
        {!status.tokenConfigured && (
          <div className="text-xs bg-amber-500/10 border border-amber-500/30 text-amber-300 rounded px-3 py-2 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>
              Set <code className="font-mono">TELEGRAM_BOT_TOKEN</code> in your <code className="font-mono">.env</code> file (from <code className="font-mono">@BotFather</code>) and restart the server to activate two-way polling.
            </span>
          </div>
        )}
        {status.conflictDetected && (
          <div className="text-xs bg-nv-negative/10 border border-nv-negative/30 text-nv-negative rounded px-3 py-2 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>409 Conflict detected: another server instance is polling this bot token.</span>
          </div>
        )}
        {banner && (
          <div
            className={`text-xs rounded px-3 py-2 flex items-center gap-2 border ${
              banner.kind === 'ok'
                ? 'bg-nv-positive/10 border-nv-positive/30 text-nv-positive'
                : 'bg-nv-negative/10 border-nv-negative/30 text-nv-negative'
            }`}
          >
            {banner.kind === 'ok' ? <CheckCircle2 className="w-4 h-4 shrink-0" /> : <XCircle className="w-4 h-4 shrink-0" />}
            <span>{banner.text}</span>
          </div>
        )}

        {/* 4 Summary Metrics */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3 pt-1">
          <div className="bg-nv-canvas border border-nv-border rounded p-2.5">
            <div className="text-[11px] text-nv-ink-muted">Owner Risk Budget</div>
            <div className="num text-sm font-bold text-nv-ink mt-0.5">
              {formatInrCompact(draft.riskProfile.accountEquityInr * (draft.riskProfile.riskPerTradePct / 100))} / trade
            </div>
            <div className="num text-[11px] text-nv-ink-subtle">
              {draft.riskProfile.riskPerTradePct}% of {formatInrCompact(draft.riskProfile.accountEquityInr)}
            </div>
          </div>
          <div className="bg-nv-canvas border border-nv-border rounded p-2.5">
            <div className="text-[11px] text-nv-ink-muted">Live Portfolio Heat</div>
            <div className="num text-sm font-bold text-nv-ink mt-0.5">
              {status.currentPortfolioHeatPct.toFixed(2)}% / {draft.riskProfile.maxPortfolioHeatPct}%
            </div>
            <div className="num text-[11px] text-nv-ink-subtle">
              {status.openPositionsCount || forwardTrades.filter((t) => t.status === 'OPEN').length} open positions
            </div>
          </div>
          <div className="bg-nv-canvas border border-nv-border rounded p-2.5">
            <div className="text-[11px] text-nv-ink-muted">Client Reach</div>
            <div className="num text-sm font-bold text-nv-ink mt-0.5">
              {draft.clientChannelIds.length} Channels · {status.activeClientsCount} Clients
            </div>
            <div className="num text-[11px] text-nv-ink-subtle">
              AI quota today: {status.globalAiCallsToday}/{draft.clientFeatures.maxAiCallsGlobalPerDay}
            </div>
          </div>
          <div className="bg-nv-canvas border border-nv-border rounded p-2.5">
            <div className="text-[11px] text-nv-ink-muted">Scheduled IST Briefs</div>
            <div className="num text-sm font-bold text-nv-ink mt-0.5">
              {[
                draft.schedule.preMarketEnabled ? draft.schedule.preMarketTimeIst : null,
                draft.schedule.midDayEnabled ? draft.schedule.midDayTimeIst : null,
                draft.schedule.postMarketEnabled ? draft.schedule.postMarketTimeIst : null,
              ]
                .filter(Boolean)
                .join(' · ') || 'Off'}
            </div>
            <div className="text-[11px] text-nv-ink-subtle">Mon–Fri IST Auto-Dispatch</div>
          </div>
        </div>
      </div>

      {/* Sub-Navigation Tabs */}
      <div className="flex flex-wrap gap-2">
        {(
          [
            ['CONNECTION', 'Connection & Broadcast', Radio],
            ['RISK_SIZING', 'Position Sizing & Risk', Calculator],
            ['STRATEGIES', `Strategies (${allStrategies.length})`, Activity],
            ['CLIENT_INTEL', 'Client Intelligence & Briefs', Users],
            ['LOGS', `Audit Log (${status.recentLogs.length})`, ShieldCheck],
          ] as Array<[InnerTab, string, React.ComponentType<{ className?: string }>]>
        ).map(([id, label, Icon]) => (
          <button
            key={id}
            type="button"
            onClick={() => setInnerTab(id)}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded border cursor-pointer ${
              innerTab === id
                ? 'bg-nv-accent/15 text-nv-accent border-nv-accent/40'
                : 'bg-nv-surface text-nv-ink-muted hover:text-nv-ink border-nv-border'
            }`}
          >
            <Icon className="w-3.5 h-3.5" />
            {label}
          </button>
        ))}
      </div>

      {/* TAB 1: CONNECTION & BROADCAST */}
      {innerTab === 'CONNECTION' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="bg-nv-surface border border-nv-border rounded-lg p-4 space-y-3">
            <h4 className="text-xs font-bold uppercase tracking-wide text-nv-ink">
              Chat IDs &amp; Delivery Toggles
            </h4>
            <div>
              <label className="block text-[11px] text-nv-ink-muted mb-1">
                Owner Private Chat ID(s) <span className="text-nv-ink-subtle">(comma-separated; send /start to bot to see yours)</span>
              </label>
              <input
                type="text"
                value={ownerIdsText}
                onChange={(e) => setOwnerIdsText(e.target.value)}
                placeholder="e.g. 123456789"
                className="w-full px-3 py-1.5 text-xs rounded bg-nv-canvas border border-nv-border text-nv-ink font-mono"
              />
            </div>
            <div>
              <label className="block text-[11px] text-nv-ink-muted mb-1">
                Client Broadcast Channel ID(s) <span className="text-nv-ink-subtle">(e.g. -1001234567890 or @channel_name)</span>
              </label>
              <input
                type="text"
                value={channelIdsText}
                onChange={(e) => setChannelIdsText(e.target.value)}
                placeholder="e.g. -1001987654321"
                className="w-full px-3 py-1.5 text-xs rounded bg-nv-canvas border border-nv-border text-nv-ink font-mono"
              />
              {channelIdsText
                .split(/[\s,]+/)
                .some((id) => /^100\d{6,}$/.test(id.trim())) && (
                <p className="text-[11px] text-amber-400 mt-1">
                  Channel IDs must start with a minus sign (<code>-100...</code>).
                </p>
              )}
            </div>

            <div className="grid grid-cols-2 gap-2 pt-1 text-xs">
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={draft.enabled}
                  onChange={(e) => setDraft({ ...draft, enabled: e.target.checked })}
                />
                <span>Enable Bot Polling</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={draft.notifyOnEntry}
                  onChange={(e) => setDraft({ ...draft, notifyOnEntry: e.target.checked })}
                />
                <span>Entry Signal Alerts</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={draft.notifyOnExit}
                  onChange={(e) => setDraft({ ...draft, notifyOnExit: e.target.checked })}
                />
                <span>Exit / SL / Target Alerts</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={draft.notifyOnRiskBreach}
                  onChange={(e) => setDraft({ ...draft, notifyOnRiskBreach: e.target.checked })}
                />
                <span>Daily Loss CB Alerts</span>
              </label>
            </div>

            <div className="flex flex-wrap gap-2 pt-2">
              <button
                type="button"
                onClick={() => void handleSendTest('OWNER')}
                disabled={sendingAction !== null}
                className="px-2.5 py-1 text-xs rounded border border-nv-border bg-nv-canvas hover:border-nv-accent/40 text-nv-ink cursor-pointer"
              >
                Test Owner Card
              </button>
              <button
                type="button"
                onClick={() => void handleSendTest('CLIENT')}
                disabled={sendingAction !== null}
                className="px-2.5 py-1 text-xs rounded border border-nv-border bg-nv-canvas hover:border-nv-accent/40 text-nv-ink cursor-pointer"
              >
                Test Client Card
              </button>
            </div>
          </div>

          <div className="bg-nv-surface border border-nv-border rounded-lg p-4 space-y-3">
            <h4 className="text-xs font-bold uppercase tracking-wide text-nv-ink">
              Client Channel Announcement Broadcast
            </h4>
            <p className="text-[11px] text-nv-ink-muted">
              Send a custom market note or desk update to all configured Client Channels and active subscribers (automatically appends your disclaimer).
            </p>
            <textarea
              rows={4}
              value={broadcastText}
              onChange={(e) => setBroadcastText(e.target.value)}
              placeholder="Write your desk update or commentary..."
              className="w-full px-3 py-2 text-xs rounded bg-nv-canvas border border-nv-border text-nv-ink"
            />
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => void handleBroadcast()}
                disabled={!broadcastText.trim() || sendingAction !== null}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded bg-nv-accent text-slate-950 disabled:opacity-50 cursor-pointer"
              >
                <Send className="w-3.5 h-3.5" />
                Broadcast to Clients
              </button>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: POSITION SIZING & RISK GUARDRAILS */}
      {innerTab === 'RISK_SIZING' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="bg-nv-surface border border-nv-border rounded-lg p-4 space-y-3">
            <h4 className="text-xs font-bold uppercase tracking-wide text-nv-ink">
              Owner Fixed-% Risk &amp; Portfolio Guardrails
            </h4>
            <div className="grid grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block text-[11px] text-nv-ink-muted mb-1">Account Equity (₹)</label>
                <input
                  type="number"
                  value={draft.riskProfile.accountEquityInr}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      riskProfile: { ...draft.riskProfile, accountEquityInr: Number(e.target.value) || 0 },
                    })
                  }
                  className="w-full px-2.5 py-1.5 rounded bg-nv-canvas border border-nv-border text-nv-ink num"
                />
              </div>
              <div>
                <label className="block text-[11px] text-nv-ink-muted mb-1">Risk / Trade (%)</label>
                <input
                  type="number"
                  step="0.1"
                  value={draft.riskProfile.riskPerTradePct}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      riskProfile: { ...draft.riskProfile, riskPerTradePct: Number(e.target.value) || 0 },
                    })
                  }
                  className="w-full px-2.5 py-1.5 rounded bg-nv-canvas border border-nv-border text-nv-ink num"
                />
              </div>
              <div>
                <label className="block text-[11px] text-nv-ink-muted mb-1">Max Capital / Trade (%)</label>
                <input
                  type="number"
                  step="1"
                  value={draft.riskProfile.maxCapitalPerTradePct}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      riskProfile: { ...draft.riskProfile, maxCapitalPerTradePct: Number(e.target.value) || 0 },
                    })
                  }
                  className="w-full px-2.5 py-1.5 rounded bg-nv-canvas border border-nv-border text-nv-ink num"
                />
              </div>
              <div>
                <label className="block text-[11px] text-nv-ink-muted mb-1">Max Open Positions</label>
                <input
                  type="number"
                  value={draft.riskProfile.maxOpenPositions}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      riskProfile: { ...draft.riskProfile, maxOpenPositions: Number(e.target.value) || 1 },
                    })
                  }
                  className="w-full px-2.5 py-1.5 rounded bg-nv-canvas border border-nv-border text-nv-ink num"
                />
              </div>
              <div>
                <label className="block text-[11px] text-nv-ink-muted mb-1">Max Portfolio Heat (%)</label>
                <input
                  type="number"
                  step="0.5"
                  value={draft.riskProfile.maxPortfolioHeatPct}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      riskProfile: { ...draft.riskProfile, maxPortfolioHeatPct: Number(e.target.value) || 0 },
                    })
                  }
                  className="w-full px-2.5 py-1.5 rounded bg-nv-canvas border border-nv-border text-nv-ink num"
                />
              </div>
              <div>
                <label className="block text-[11px] text-nv-ink-muted mb-1">Daily Loss Circuit Breaker (%)</label>
                <input
                  type="number"
                  step="0.5"
                  value={draft.riskProfile.dailyLossCircuitBreakerPct}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      riskProfile: { ...draft.riskProfile, dailyLossCircuitBreakerPct: Number(e.target.value) || 0 },
                    })
                  }
                  className="w-full px-2.5 py-1.5 rounded bg-nv-canvas border border-nv-border text-nv-ink num"
                />
              </div>
              <div>
                <label className="block text-[11px] text-nv-ink-muted mb-1">Min Risk : Reward (R:R)</label>
                <input
                  type="number"
                  step="0.1"
                  value={draft.riskProfile.minRiskReward}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      riskProfile: { ...draft.riskProfile, minRiskReward: Number(e.target.value) || 0 },
                    })
                  }
                  className="w-full px-2.5 py-1.5 rounded bg-nv-canvas border border-nv-border text-nv-ink num"
                />
              </div>
              <div>
                <label className="block text-[11px] text-nv-ink-muted mb-1">Max Positions / Symbol</label>
                <input
                  type="number"
                  value={draft.riskProfile.maxPerSymbolPositions}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      riskProfile: { ...draft.riskProfile, maxPerSymbolPositions: Number(e.target.value) || 1 },
                    })
                  }
                  className="w-full px-2.5 py-1.5 rounded bg-nv-canvas border border-nv-border text-nv-ink num"
                />
              </div>
            </div>
            <label className="flex items-center gap-2 text-xs cursor-pointer pt-1">
              <input
                type="checkbox"
                checked={draft.riskProfile.allowBlockedSignalAlerts}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    riskProfile: { ...draft.riskProfile, allowBlockedSignalAlerts: e.target.checked },
                  })
                }
              />
              <span>Notify owner on Telegram when a signal is blocked by risk gates</span>
            </label>
          </div>

          <div className="bg-nv-surface border border-nv-border rounded-lg p-4 space-y-3">
            <h4 className="text-xs font-bold uppercase tracking-wide text-nv-ink">
              Live Position Size Preview Calculator
            </h4>
            <div className="grid grid-cols-3 gap-2 text-xs">
              <div>
                <label className="block text-[11px] text-nv-ink-muted mb-1">Symbol</label>
                <input
                  type="text"
                  value={calcSymbol}
                  onChange={(e) => setCalcSymbol(e.target.value.toUpperCase())}
                  className="w-full px-2.5 py-1.5 rounded bg-nv-canvas border border-nv-border text-nv-ink"
                />
              </div>
              <div>
                <label className="block text-[11px] text-nv-ink-muted mb-1">Segment</label>
                <select
                  value={calcSegment}
                  onChange={(e) => setCalcSegment(e.target.value as 'EQUITY' | 'FNO')}
                  className="w-full px-2.5 py-1.5 rounded bg-nv-canvas border border-nv-border text-nv-ink"
                >
                  <option value="EQUITY">EQUITY</option>
                  <option value="FNO">FNO</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] text-nv-ink-muted mb-1">Lot Size</label>
                <input
                  type="number"
                  value={calcLotSize}
                  disabled={calcSegment === 'EQUITY'}
                  onChange={(e) => setCalcLotSize(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded bg-nv-canvas border border-nv-border text-nv-ink num disabled:opacity-40"
                />
              </div>
              <div>
                <label className="block text-[11px] text-nv-ink-muted mb-1">Entry ₹</label>
                <input
                  type="number"
                  value={calcEntry}
                  onChange={(e) => setCalcEntry(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded bg-nv-canvas border border-nv-border text-nv-ink num"
                />
              </div>
              <div>
                <label className="block text-[11px] text-nv-ink-muted mb-1">Stop-Loss ₹</label>
                <input
                  type="number"
                  value={calcSl}
                  onChange={(e) => setCalcSl(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded bg-nv-canvas border border-nv-border text-nv-ink num"
                />
              </div>
              <div>
                <label className="block text-[11px] text-nv-ink-muted mb-1">Target ₹</label>
                <input
                  type="number"
                  value={calcTarget}
                  onChange={(e) => setCalcTarget(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded bg-nv-canvas border border-nv-border text-nv-ink num"
                />
              </div>
            </div>
            <button
              type="button"
              onClick={() => void handlePreviewSize()}
              disabled={sendingAction !== null}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded bg-nv-accent/15 text-nv-accent border border-nv-accent/40 hover:bg-nv-accent/25 cursor-pointer"
            >
              <Calculator className="w-3.5 h-3.5" />
              Calculate Position &amp; Check Risk Gates
            </button>

            {calcResult && (
              <div className="bg-nv-canvas border border-nv-border rounded p-3 space-y-2 text-xs">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-nv-ink">
                    {calcSegment === 'FNO'
                      ? `${calcResult.recommendedLots} lots (${calcResult.recommendedQty} qty)`
                      : `${calcResult.recommendedQty} shares`}
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                      calcResult.approved
                        ? 'bg-nv-positive/15 text-nv-positive'
                        : 'bg-nv-negative/15 text-nv-negative'
                    }`}
                  >
                    {calcResult.approved ? 'APPROVED' : 'BLOCKED'}
                  </span>
                </div>
                <div className="grid grid-cols-3 gap-2 text-[11px] text-nv-ink-muted num">
                  <div>Capital: <strong className="text-nv-ink">{formatInr(calcResult.capitalRequiredInr)}</strong></div>
                  <div>Risk: <strong className="text-nv-ink">{formatInr(calcResult.plannedRiskInr)}</strong> ({calcResult.plannedRiskPct}%)</div>
                  <div>R:R: <strong className="text-nv-ink">1:{calcResult.plannedRiskReward}</strong></div>
                </div>
                <div className="space-y-1 pt-1 border-t border-nv-border">
                  {calcResult.gateChecks.map((g) => (
                    <div key={g.rule} className="flex items-center gap-1.5 text-[11px]">
                      {g.passed ? (
                        <CheckCircle2 className="w-3.5 h-3.5 text-nv-positive shrink-0" />
                      ) : (
                        <XCircle className="w-3.5 h-3.5 text-nv-negative shrink-0" />
                      )}
                      <span className={g.passed ? 'text-nv-ink-muted' : 'text-nv-negative'}>{g.detail}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 3: STRATEGY ROUTING */}
      {innerTab === 'STRATEGIES' && (
        <div className="bg-nv-surface border border-nv-border rounded-lg p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3 text-xs">
              <div>
                <span className="text-nv-ink-muted mr-2">Owner Mode:</span>
                <select
                  value={draft.ownerStrategyMode}
                  onChange={(e) =>
                    setDraft({ ...draft, ownerStrategyMode: e.target.value as 'ALL_ACTIVE' | 'SELECTED' })
                  }
                  className="px-2 py-1 rounded bg-nv-canvas border border-nv-border text-nv-ink"
                >
                  <option value="ALL_ACTIVE">All Active Forward Strategies</option>
                  <option value="SELECTED">Selected Only</option>
                </select>
              </div>
              <div>
                <span className="text-nv-ink-muted mr-2">Client Mode:</span>
                <select
                  value={draft.clientFeatures.clientStrategyMode}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      clientFeatures: {
                        ...draft.clientFeatures,
                        clientStrategyMode: e.target.value as 'ALL_ACTIVE' | 'SELECTED',
                      },
                    })
                  }
                  className="px-2 py-1 rounded bg-nv-canvas border border-nv-border text-nv-ink"
                >
                  <option value="ALL_ACTIVE">All Active Forward Strategies</option>
                  <option value="SELECTED">Selected Only</option>
                </select>
              </div>
              <label className="flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={draft.clientFeatures.enrichSignalsWithDeskIntel}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      clientFeatures: {
                        ...draft.clientFeatures,
                        enrichSignalsWithDeskIntel: e.target.checked,
                      },
                    })
                  }
                />
                <span>Enrich signals with VGM + RRG + Forensics</span>
              </label>
            </div>
            <input
              type="text"
              value={strategySearch}
              onChange={(e) => setStrategySearch(e.target.value)}
              placeholder="Search 44 strategies..."
              className="px-3 py-1.5 text-xs rounded bg-nv-canvas border border-nv-border text-nv-ink w-56"
            />
          </div>

          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
            <span className="text-nv-ink-muted mr-1">Owner Presets:</span>
            {(['ALL', 'NONE', 'ALTRON', 'EQ_BULL', 'EQ_BEAR', 'FNO_DIR', 'FNO_NEUTRAL'] as const).map((p) => (
              <button
                key={`ow_${p}`}
                type="button"
                onClick={() => applyStrategyPreset('OWNER', p)}
                className="px-2 py-0.5 rounded border border-nv-border bg-nv-canvas hover:border-nv-accent/40 text-nv-ink cursor-pointer"
              >
                {p}
              </button>
            ))}
            <span className="text-nv-ink-muted ml-3 mr-1">Client Presets:</span>
            {(['ALL', 'NONE', 'ALTRON', 'EQ_BULL', 'FNO_DIR'] as const).map((p) => (
              <button
                key={`cl_${p}`}
                type="button"
                onClick={() => applyStrategyPreset('CLIENT', p)}
                className="px-2 py-0.5 rounded border border-nv-border bg-nv-canvas hover:border-nv-accent/40 text-nv-ink cursor-pointer"
              >
                {p}
              </button>
            ))}
          </div>

          <div className="max-h-96 overflow-auto border border-nv-border rounded">
            <table className="w-full text-left border-collapse text-xs">
              <thead className="sticky top-0 bg-nv-canvas text-[11px] text-nv-ink-muted border-b border-nv-border">
                <tr>
                  <th className="py-2 px-3">Strategy</th>
                  <th className="py-2 px-2">Seg / Regime / TF</th>
                  <th className="py-2 px-2 text-center">Owner</th>
                  <th className="py-2 px-2 text-center">Client</th>
                  <th className="py-2 px-2">Risk % Override</th>
                  <th className="py-2 px-2">Cooldown (m)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-nv-border">
                {filteredStrategies.map((s) => {
                  const ov = draft.strategyOverrides[s.id] ?? {};
                  const ownerChecked =
                    ov.enabledOwner ??
                    (draft.ownerStrategyMode === 'ALL_ACTIVE' ||
                      draft.ownerEnabledStrategyIds.includes(s.id));
                  const clientChecked =
                    ov.enabledClient ??
                    (draft.clientFeatures.clientStrategyMode === 'ALL_ACTIVE' ||
                      draft.clientFeatures.clientEnabledStrategyIds.includes(s.id));

                  const updateOverride = (patch: Partial<typeof ov>) => {
                    setDraft({
                      ...draft,
                      strategyOverrides: {
                        ...draft.strategyOverrides,
                        [s.id]: { ...ov, ...patch },
                      },
                    });
                  };

                  return (
                    <tr key={s.id} className="hover:bg-nv-canvas/50">
                      <td className="py-1.5 px-3">
                        <div className="font-medium text-nv-ink">{s.name}</div>
                        <div className="text-[10px] font-mono text-nv-ink-subtle">{s.id}</div>
                      </td>
                      <td className="py-1.5 px-2 text-[11px] text-nv-ink-muted whitespace-nowrap">
                        {s.segment} · {s.regime} · {s.timeframe}
                      </td>
                      <td className="py-1.5 px-2 text-center">
                        <input
                          type="checkbox"
                          checked={ownerChecked}
                          onChange={(e) => updateOverride({ enabledOwner: e.target.checked })}
                        />
                      </td>
                      <td className="py-1.5 px-2 text-center">
                        <input
                          type="checkbox"
                          checked={clientChecked}
                          onChange={(e) => updateOverride({ enabledClient: e.target.checked })}
                        />
                      </td>
                      <td className="py-1.5 px-2">
                        <input
                          type="number"
                          step="0.1"
                          placeholder={`${draft.riskProfile.riskPerTradePct}`}
                          value={ov.riskPerTradePct ?? ''}
                          onChange={(e) =>
                            updateOverride({
                              riskPerTradePct: e.target.value ? Number(e.target.value) : undefined,
                            })
                          }
                          className="w-20 px-2 py-0.5 rounded bg-nv-canvas border border-nv-border text-nv-ink num"
                        />
                      </td>
                      <td className="py-1.5 px-2">
                        <input
                          type="number"
                          placeholder={`${draft.defaultCooldownMinutes}`}
                          value={ov.cooldownMinutes ?? ''}
                          onChange={(e) =>
                            updateOverride({
                              cooldownMinutes: e.target.value ? Number(e.target.value) : undefined,
                            })
                          }
                          className="w-20 px-2 py-0.5 rounded bg-nv-canvas border border-nv-border text-nv-ink num"
                        />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 4: CLIENT INTELLIGENCE, BRIEFS & ACCESS */}
      {innerTab === 'CLIENT_INTEL' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* Scheduled Briefs */}
            <div className="bg-nv-surface border border-nv-border rounded-lg p-4 space-y-3">
              <h4 className="text-xs font-bold uppercase tracking-wide text-nv-ink flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-nv-accent" />
                Scheduled Institutional Briefs (Mon–Fri IST)
              </h4>
              {(
                [
                  ['PRE_MARKET', 'Pre-Market Institutional Brief', 'preMarketEnabled', 'preMarketTimeIst'],
                  ['MID_DAY', 'Mid-Day Market & RRG Pulse', 'midDayEnabled', 'midDayTimeIst'],
                  ['POST_MARKET', 'Post-Market EOD Recap', 'postMarketEnabled', 'postMarketTimeIst'],
                ] as const
              ).map(([kind, title, enabledKey, timeKey]) => (
                <div
                  key={kind}
                  className="flex flex-wrap items-center justify-between gap-2 bg-nv-canvas border border-nv-border rounded p-2.5 text-xs"
                >
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={draft.schedule[enabledKey]}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          schedule: { ...draft.schedule, [enabledKey]: e.target.checked },
                        })
                      }
                    />
                    <span className="font-medium text-nv-ink">{title}</span>
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      value={draft.schedule[timeKey]}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          schedule: { ...draft.schedule, [timeKey]: e.target.value },
                        })
                      }
                      className="w-16 px-2 py-1 rounded bg-nv-surface border border-nv-border text-nv-ink font-mono text-center"
                    />
                    <button
                      type="button"
                      onClick={() => void handleSendBriefNow(kind)}
                      disabled={sendingAction !== null}
                      className="px-2.5 py-1 rounded border border-nv-accent/40 bg-nv-accent/15 text-nv-accent hover:bg-nv-accent/25 cursor-pointer"
                    >
                      Send Now
                    </button>
                  </div>
                </div>
              ))}

              <div className="pt-2 space-y-2 text-xs">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={draft.clientFeatures.enabled}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        clientFeatures: { ...draft.clientFeatures, enabled: e.target.checked },
                      })
                    }
                  />
                  <span>Enable Client Interactive Bot Access</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={draft.clientFeatures.broadcastSignalsToClients}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        clientFeatures: {
                          ...draft.clientFeatures,
                          broadcastSignalsToClients: e.target.checked,
                        },
                      })
                    }
                  />
                  <span>Broadcast Live Strategy Signals to Client Channels &amp; Subscribers</span>
                </label>

                <div className="rounded border border-nv-border bg-nv-canvas p-2.5 space-y-2">
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean(draft.clientFeatures.broadcastAutoPilotToClients)}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          clientFeatures: {
                            ...draft.clientFeatures,
                            broadcastAutoPilotToClients: e.target.checked,
                          },
                        })
                      }
                    />
                    <span className="font-medium text-nv-ink">
                      Auto-Pilot → Client Broadcast (Opt-in, OFF by default)
                    </span>
                  </label>
                  <div className="flex items-center gap-3 text-[11px] text-nv-ink-muted">
                    <span>Delay (sec):</span>
                    <input
                      type="number"
                      min={0}
                      step={30}
                      value={draft.clientFeatures.autoPilotClientDelaySec ?? 0}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          clientFeatures: {
                            ...draft.clientFeatures,
                            autoPilotClientDelaySec: Math.max(0, Number(e.target.value) || 0),
                          },
                        })
                      }
                      className="w-20 px-2 py-0.5 rounded bg-nv-surface border border-nv-border text-nv-ink num"
                    />
                    <span className="italic">
                      Client-safe formatter strips private ₹ account risk, Qty &amp; internal buttons and appends disclaimer.
                    </span>
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-2 pt-1">
                  <div>
                    <label className="block text-[10px] text-nv-ink-muted mb-1">Signal Delay (sec)</label>
                    <input
                      type="number"
                      value={draft.clientFeatures.clientSignalDelaySec}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          clientFeatures: {
                            ...draft.clientFeatures,
                            clientSignalDelaySec: Math.max(0, Number(e.target.value) || 0),
                          },
                        })
                      }
                      className="w-full px-2 py-1 rounded bg-nv-canvas border border-nv-border text-nv-ink num"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] text-nv-ink-muted mb-1">Client AI Cap/Day</label>
                    <input
                      type="number"
                      value={draft.clientFeatures.maxAiCallsPerClientPerDay}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          clientFeatures: {
                            ...draft.clientFeatures,
                            maxAiCallsPerClientPerDay: Math.max(1, Number(e.target.value) || 1),
                          },
                        })
                      }
                      className="w-full px-2 py-1 rounded bg-nv-canvas border border-nv-border text-nv-ink num"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] text-nv-ink-muted mb-1">Global AI Cap/Day</label>
                    <input
                      type="number"
                      value={draft.clientFeatures.maxAiCallsGlobalPerDay}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          clientFeatures: {
                            ...draft.clientFeatures,
                            maxAiCallsGlobalPerDay: Math.max(1, Number(e.target.value) || 1),
                          },
                        })
                      }
                      className="w-full px-2 py-1 rounded bg-nv-canvas border border-nv-border text-nv-ink num"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] text-nv-ink-muted mb-1">Client Compliance / Research Disclaimer Footer</label>
                  <textarea
                    rows={2}
                    value={draft.clientFeatures.disclaimerText}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        clientFeatures: { ...draft.clientFeatures, disclaimerText: e.target.value },
                      })
                    }
                    className="w-full px-2.5 py-1.5 rounded bg-nv-canvas border border-nv-border text-nv-ink text-xs"
                  />
                </div>
              </div>
            </div>

            {/* Client Command Permissions Matrix */}
            <div className="bg-nv-surface border border-nv-border rounded-lg p-4 space-y-3">
              <h4 className="text-xs font-bold uppercase tracking-wide text-nv-ink">
                Client Intelligence Command Permissions
              </h4>
              <p className="text-[11px] text-nv-ink-muted">
                Choose which desk engines subscribed clients can query directly from Telegram. Owner portfolio, positions, and admin commands are always blocked for clients.
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                {CLIENT_COMMAND_META.map((item) => (
                  <label
                    key={item.key}
                    className="flex items-center justify-between gap-2 bg-nv-canvas border border-nv-border rounded px-2.5 py-1.5 cursor-pointer"
                  >
                    <span>
                      <code className="text-nv-accent font-mono mr-1.5">{item.cmd}</code>
                      <span className="text-nv-ink">{item.label}</span>
                    </span>
                    <input
                      type="checkbox"
                      checked={draft.clientFeatures.allowedCommands[item.key] ?? true}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          clientFeatures: {
                            ...draft.clientFeatures,
                            allowedCommands: {
                              ...draft.clientFeatures.allowedCommands,
                              [item.key]: e.target.checked,
                            },
                          },
                        })
                      }
                    />
                  </label>
                ))}
              </div>
            </div>
          </div>

          {/* Client Invite Codes & Subscribers */}
          <div className="bg-nv-surface border border-nv-border rounded-lg p-4 space-y-3">
            <h4 className="text-xs font-bold uppercase tracking-wide text-nv-ink flex items-center gap-1.5">
              <Sparkles className="w-3.5 h-3.5 text-nv-accent" />
              Automated Jobs &amp; Event Monitors
            </h4>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2 text-xs">
              {(
                [
                  ['autoAltronScanEnabled', 'ORB Strike Intraday Scan (09:45/11:30/14:00)', 'ALTRON_SCAN'],
                  ['autoGfsScanEnabled', 'GFS MTF Scan (15:00 IST)', 'GFS_SCAN'],
                  ['fiiDiiEveningEnabled', 'FII/DII Evening Drop (18:30 IST)', 'FII_DII_EVENING'],
                  ['watchlistMorningEnabled', 'Watchlist Morning Digest (09:05 IST)', 'WATCHLIST_MORNING'],
                  ['weeklyDigestEnabled', 'Weekly Sunday Digest (18:00 IST)', 'WEEKLY_DIGEST'],
                  ['ownerWeeklyAnalyticsEnabled', 'Owner Weekly Analytics (Fri 16:30)', 'OWNER_WEEKLY_ANALYTICS'],
                ] as const
              ).map(([key, label, job]) => (
                <div
                  key={job}
                  className="flex items-center justify-between gap-2 bg-nv-canvas border border-nv-border rounded px-2.5 py-2"
                >
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean(draft.schedule[key])}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          schedule: { ...draft.schedule, [key]: e.target.checked },
                        })
                      }
                    />
                    <span className="text-nv-ink text-[11px]">{label}</span>
                  </label>
                  <button
                    type="button"
                    onClick={() => void handleRunAutomationJob(job)}
                    disabled={sendingAction !== null}
                    className="px-2 py-0.5 text-[10px] rounded border border-nv-accent/40 bg-nv-accent/15 text-nv-accent hover:bg-nv-accent/25 cursor-pointer shrink-0"
                  >
                    Run
                  </button>
                </div>
              ))}
            </div>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-2 text-xs pt-1">
              <label className="flex items-center gap-2 bg-nv-canvas border border-nv-border rounded px-2.5 py-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(draft.schedule.volatilityAlertEnabled)}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      schedule: { ...draft.schedule, volatilityAlertEnabled: e.target.checked },
                    })
                  }
                />
                <span className="text-[11px] text-nv-ink">VIX / NIFTY Spike Alert</span>
              </label>
              <label className="flex items-center gap-2 bg-nv-canvas border border-nv-border rounded px-2.5 py-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={draft.schedule.eventAlerts.reg30HighImpact}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      schedule: {
                        ...draft.schedule,
                        eventAlerts: { ...draft.schedule.eventAlerts, reg30HighImpact: e.target.checked },
                      },
                    })
                  }
                />
                <span className="text-[11px] text-nv-ink">Reg 30 High Impact</span>
              </label>
              <label className="flex items-center gap-2 bg-nv-canvas border border-nv-border rounded px-2.5 py-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={draft.schedule.eventAlerts.fiiDiiBlockDeals}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      schedule: {
                        ...draft.schedule,
                        eventAlerts: { ...draft.schedule.eventAlerts, fiiDiiBlockDeals: e.target.checked },
                      },
                    })
                  }
                />
                <span className="text-[11px] text-nv-ink">Large Block Deals</span>
              </label>
              <label className="flex items-center gap-2 bg-nv-canvas border border-nv-border rounded px-2.5 py-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={draft.schedule.eventAlerts.rrgQuadrantFlips}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      schedule: {
                        ...draft.schedule,
                        eventAlerts: { ...draft.schedule.eventAlerts, rrgQuadrantFlips: e.target.checked },
                      },
                    })
                  }
                />
                <span className="text-[11px] text-nv-ink">RRG Quadrant Flips</span>
              </label>
            </div>
            <div className="grid grid-cols-3 gap-2 text-xs">
              <div>
                <label className="block text-[10px] text-nv-ink-muted mb-1">Min Block Deal (₹ Cr)</label>
                <input
                  type="number"
                  value={draft.schedule.minBlockDealCr ?? 50}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      schedule: { ...draft.schedule, minBlockDealCr: Math.max(10, Number(e.target.value) || 50) },
                    })
                  }
                  className="w-full px-2 py-1 rounded bg-nv-canvas border border-nv-border text-nv-ink num"
                />
              </div>
              <div>
                <label className="block text-[10px] text-nv-ink-muted mb-1">VIX Spike Threshold (%)</label>
                <input
                  type="number"
                  value={draft.schedule.vixSpikePctThreshold ?? 10}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      schedule: { ...draft.schedule, vixSpikePctThreshold: Math.max(3, Number(e.target.value) || 10) },
                    })
                  }
                  className="w-full px-2 py-1 rounded bg-nv-canvas border border-nv-border text-nv-ink num"
                />
              </div>
              <div>
                <label className="block text-[10px] text-nv-ink-muted mb-1">NIFTY Move Threshold (%)</label>
                <input
                  type="number"
                  step="0.1"
                  value={draft.schedule.niftyMovePctThreshold ?? 1.5}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      schedule: { ...draft.schedule, niftyMovePctThreshold: Math.max(0.5, Number(e.target.value) || 1.5) },
                    })
                  }
                  className="w-full px-2 py-1 rounded bg-nv-canvas border border-nv-border text-nv-ink num"
                />
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="bg-nv-surface border border-nv-border rounded-lg p-4 space-y-3">
              <h4 className="text-xs font-bold uppercase tracking-wide text-nv-ink flex items-center gap-1.5">
                <KeyRound className="w-3.5 h-3.5 text-nv-accent" />
                Client Onboarding Invite Codes
              </h4>
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <input
                  type="text"
                  value={inviteLabel}
                  onChange={(e) => setInviteLabel(e.target.value)}
                  placeholder="Label (e.g. PMS Cohort)"
                  className="px-2.5 py-1.5 rounded bg-nv-canvas border border-nv-border text-nv-ink flex-1 min-w-32"
                />
                <select
                  value={inviteTier}
                  onChange={(e) => setInviteTier(e.target.value as 'STANDARD' | 'PRO')}
                  className="px-2 py-1.5 rounded bg-nv-canvas border border-nv-border text-nv-ink"
                >
                  <option value="PRO">PRO</option>
                  <option value="STANDARD">STANDARD</option>
                </select>
                <input
                  type="number"
                  value={inviteMaxUses}
                  onChange={(e) => setInviteMaxUses(Number(e.target.value) || 1)}
                  className="w-16 px-2 py-1.5 rounded bg-nv-canvas border border-nv-border text-nv-ink num"
                  title="Max Uses"
                />
                <button
                  type="button"
                  onClick={() => void handleCreateInvite()}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded bg-nv-accent text-slate-950 font-semibold cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Generate
                </button>
              </div>
              <div className="space-y-1.5 max-h-52 overflow-auto">
                {draft.inviteCodes.length === 0 ? (
                  <div className="text-[11px] text-nv-ink-muted py-2">
                    No invite codes yet. Generate one so clients can send <code className="font-mono">/subscribe CODE</code> to your bot.
                  </div>
                ) : (
                  draft.inviteCodes.map((inv) => (
                    <div
                      key={inv.code}
                      className="flex items-center justify-between bg-nv-canvas border border-nv-border rounded px-3 py-1.5 text-xs"
                    >
                      <div>
                        <code className="font-mono font-bold text-nv-accent">{inv.code}</code>
                        <span className="text-nv-ink-muted ml-2">
                          {inv.label} · {inv.tier} · {inv.uses}/{inv.maxUses} used
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            const link = status.botUsername
                              ? `https://t.me/${status.botUsername}?start=${inv.code}`
                              : `/subscribe ${inv.code}`;
                            void navigator.clipboard?.writeText(link);
                            setBanner({
                              kind: 'ok',
                              text: status.botUsername
                                ? `Copied deep-link: ${link}`
                                : `Copied command: ${link}`,
                            });
                          }}
                          className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] rounded border border-nv-accent/30 bg-nv-accent/10 text-nv-accent hover:bg-nv-accent/20 cursor-pointer"
                          title="Copy one-tap invite link"
                        >
                          <Copy className="w-3 h-3" />
                          {status.botUsername ? 'Copy Link' : 'Copy Cmd'}
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleRevokeInvite(inv.code)}
                          className="p-1 text-nv-negative hover:opacity-80 cursor-pointer"
                          title="Revoke"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>

            <div className="bg-nv-surface border border-nv-border rounded-lg p-4 space-y-3">
              <h4 className="text-xs font-bold uppercase tracking-wide text-nv-ink flex items-center gap-1.5">
                <Users className="w-3.5 h-3.5 text-nv-accent" />
                Subscribed Clients ({draft.clients.length})
              </h4>
              <div className="space-y-1.5 max-h-60 overflow-auto">
                {draft.clients.length === 0 ? (
                  <div className="text-[11px] text-nv-ink-muted py-2">
                    No clients subscribed yet.
                  </div>
                ) : (
                  draft.clients.map((c) => (
                    <div
                      key={c.chatId}
                      className="flex items-center justify-between bg-nv-canvas border border-nv-border rounded px-3 py-1.5 text-xs"
                    >
                      <div>
                        <div className="font-medium text-nv-ink">
                          {c.label} <span className="text-[10px] text-nv-accent">[{c.tier}]</span>
                        </div>
                        <div className="text-[10px] font-mono text-nv-ink-subtle">
                          ID {c.chatId} · AI today: {c.aiCallsToday} · Watch: {c.watchlistTickers?.length ?? 0} · Alerts: {(c.priceAlerts ?? []).filter((a) => !a.triggered).length}
                          {c.customEquityInr ? ` · Personal: ${formatInrCompact(c.customEquityInr)} @ ${c.customRiskPct}%` : ''}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleToggleClient(c.chatId, !c.active)}
                        className={`px-2 py-0.5 rounded text-[11px] font-medium border cursor-pointer ${
                          c.active
                            ? 'bg-nv-positive/15 text-nv-positive border-nv-positive/30'
                            : 'bg-nv-surface text-nv-ink-muted border-nv-border'
                        }`}
                      >
                        {c.active ? 'Active' : 'Suspended'}
                      </button>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 5: AUDIT & DISPATCH LOGS */}
      {innerTab === 'LOGS' && (
        <div className="bg-nv-surface border border-nv-border rounded-lg p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 className="text-xs font-bold uppercase tracking-wide text-nv-ink">
              Signal &amp; Intelligence Dispatch Audit Log
            </h4>
            <div className="flex flex-wrap gap-1.5 text-[11px]">
              {['ALL', 'ENTRY', 'EXIT', 'BLOCKED', 'RISK_BREACH', 'BRIEF', 'COMMAND', 'TEST', 'FAILED'].map(
                (f) => (
                  <button
                    key={f}
                    type="button"
                    onClick={() => setLogFilter(f)}
                    className={`px-2 py-0.5 rounded border cursor-pointer ${
                      logFilter === f
                        ? 'bg-nv-accent/15 text-nv-accent border-nv-accent/40'
                        : 'bg-nv-canvas text-nv-ink-muted border-nv-border'
                    }`}
                  >
                    {f}
                  </button>
                )
              )}
            </div>
          </div>
          <div className="max-h-96 overflow-auto border border-nv-border rounded">
            <table className="w-full text-left border-collapse text-xs">
              <thead className="sticky top-0 bg-nv-canvas text-[11px] text-nv-ink-muted border-b border-nv-border">
                <tr>
                  <th className="py-2 px-3">Time</th>
                  <th className="py-2 px-2">Kind</th>
                  <th className="py-2 px-2">Audience</th>
                  <th className="py-2 px-2">Symbol</th>
                  <th className="py-2 px-2">Status</th>
                  <th className="py-2 px-3">Summary</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-nv-border">
                {filteredLogs.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-6 text-center text-nv-ink-muted">
                      No log entries yet.
                    </td>
                  </tr>
                ) : (
                  filteredLogs.map((l) => (
                    <tr key={l.id} className="hover:bg-nv-canvas/50">
                      <td className="py-1.5 px-3 font-mono text-[11px] text-nv-ink-muted whitespace-nowrap">
                        {new Date(l.timestampIso).toLocaleTimeString('en-IN', { hour12: false })}
                      </td>
                      <td className="py-1.5 px-2 font-mono text-[11px] text-nv-ink">{l.kind}</td>
                      <td className="py-1.5 px-2 text-[11px] text-nv-ink-muted">{l.audience}</td>
                      <td className="py-1.5 px-2 font-semibold text-nv-ink">{l.symbol ?? '--'}</td>
                      <td className="py-1.5 px-2">
                        <span
                          className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                            l.status === 'SENT'
                              ? 'bg-nv-positive/15 text-nv-positive'
                              : l.status === 'BLOCKED'
                              ? 'bg-amber-500/15 text-amber-400'
                              : l.status === 'FAILED'
                              ? 'bg-nv-negative/15 text-nv-negative'
                              : 'bg-nv-canvas text-nv-ink-muted'
                          }`}
                        >
                          {l.status}
                        </span>
                      </td>
                      <td className="py-1.5 px-3 text-nv-ink-muted">
                        {l.summary}
                        {l.error && <span className="text-nv-negative ml-2">({l.error})</span>}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
