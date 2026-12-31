import React, { useEffect, useState } from 'react';
import { authFetch } from '../../lib/authFetch';
import {
  CheckCircle2,
  Key,
  Link2,
  Loader2,
  Lock,
  Radio,
  RefreshCw,
  Server,
  ShieldCheck,
  Terminal,
  Zap,
} from 'lucide-react';
import { getAllSavedBrokerProfiles, loadSavedBrokerProfile, saveBrokerProfileEntry } from '../../utils/brokerHeaders';

export type BrokerId =
  | 'ZERODHA'
  | 'UPSTOX'
  | 'KOTAKNEO'
  | 'ANGELONE'
  | 'SHOONYA'
  | 'IBKR'
  | 'FYERS'
  | 'DHAN'
  | 'FIVEPAISA'
  | 'TRUEDATA'
  | 'WEBHOOK';

export interface BrokerConfig {
  brokerId: BrokerId;
  brokerName: string;
  apiKey: string;
  apiSecret: string;
  accessToken: string;
  clientId: string;
  webhookUrl: string;
  executionMode: 'PAPER' | 'LIVE_EXECUTION';
  connectionVerified?: boolean;
  verifiedMessage?: string;
  verifiedAtIso?: string;
  dataSourceMode?: 'HYBRID' | 'FYERS_ONLY';
}

export function hasBrokerCredentials(cfg?: Partial<BrokerConfig> | null): boolean {
  if (!cfg) return false;
  if (cfg.brokerId === 'WEBHOOK') return Boolean(cfg.webhookUrl?.trim());
  if (cfg.brokerId === 'TRUEDATA') {
    return Boolean(cfg.accessToken?.trim() || (cfg.clientId?.trim() && cfg.apiSecret?.trim()) || cfg.apiKey?.trim());
  }
  return Boolean(cfg.apiKey?.trim() || cfg.accessToken?.trim());
}

interface BrokerIntegrationModalProps {
  isOpen: boolean;
  onClose: () => void;
  currentConfig: BrokerConfig;
  onSaveConfig: (config: BrokerConfig) => void;
  onOpenDataPool?: () => void;
}

const BROKERS: Array<{ id: BrokerConfig['brokerId']; name: string; desc: string }> = [
  { id: 'FYERS', name: 'Fyers API v3', desc: 'Primary feed: Live Option Chain v3, continuous Near Futures + OI candles & fast F&O execution' },
  { id: 'UPSTOX', name: 'Upstox API v2/v3', desc: 'High-speed OAuth API for NSE_FO historical & intraday candles, Option Chain & execution' },
  { id: 'DHAN', name: 'Dhan HQ API v2', desc: 'Dhan HQ v2 API for live NSE_FNO charts + OI, Option Chain, Greeks & multi-leg baskets' },
  { id: 'FIVEPAISA', name: '5paisa Data API (Read-Only)', desc: '5paisa Xstream Market Data API for NSE/BSE & F&O historical candles (live order placement disabled)' },
  { id: 'KOTAKNEO', name: 'Kotak Neo Trade API v2', desc: 'Zero-brokerage Kotak Neo gateway for F&O execution & session auth (pairs with Fyers/Upstox/Dhan chart feed)' },
  { id: 'ZERODHA', name: 'Zerodha Kite Connect', desc: 'Official Kite Connect API v3 for equity cash, market quotes & F&O execution' },
  { id: 'TRUEDATA', name: 'TrueData Velocity / REST', desc: 'Authorized NSE/BSE L1 ticks, Options Chain & Live Greeks feed (Market Data)' },
  { id: 'ANGELONE', name: 'AngelOne SmartAPI', desc: 'REST & WebSocket SmartAPI for automated basket and strategy routing' },
  { id: 'SHOONYA', name: 'Shoonya (Finvasia)', desc: 'Zero-brokerage API gateway for NSE equity, futures & options' },
  { id: 'IBKR', name: 'Interactive Brokers (TWS)', desc: 'Global multi-asset API gateway for institutional desk execution' },
  { id: 'WEBHOOK', name: 'Custom JSON Webhook', desc: 'Push multi-leg basket payloads directly to your custom execution server' },
];

export const BrokerIntegrationModal: React.FC<BrokerIntegrationModalProps> = ({
  isOpen,
  onClose,
  currentConfig,
  onSaveConfig,
  onOpenDataPool,
}) => {
  const [config, setConfig] = useState<BrokerConfig>(() => currentConfig);
  const [isTesting, setIsTesting] = useState(false);
  const [isUpstoxOauth, setIsUpstoxOauth] = useState(false);
  const [fivePaisaReqToken, setFivePaisaReqToken] = useState('');
  const [fivePaisaUserId, setFivePaisaUserId] = useState('');
  const [isExchangingFivePaisa, setIsExchangingFivePaisa] = useState(false);
  const [copiedRedirect, setCopiedRedirect] = useState(false);
  const [poolSummary, setPoolSummary] = useState<{ connectedCount: number; totalSupported: number; combinedBulkReqPerMin: number } | null>(null);
  const [testResult, setTestResult] = useState<{ success: boolean; message: string } | null>(null);

  const syncServerPool = () => {
    const profiles = getAllSavedBrokerProfiles();
    void authFetch('/api/brokers/pool', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ profiles }),
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (j?.ok && j.pool) {
          setPoolSummary({
            connectedCount: j.pool.connectedCount,
            totalSupported: j.pool.totalSupported,
            combinedBulkReqPerMin: j.pool.combinedBulkReqPerMin,
          });
        }
      })
      .catch(() => {});
  };

  useEffect(() => {
    syncServerPool();
  }, []);

  const upstoxRedirectUri =
    typeof window !== 'undefined'
      ? `${window.location.origin}/api/broker/upstox/callback`
      : '';

  React.useEffect(() => {
    if (isOpen) {
      setConfig(currentConfig);
      setTestResult(null);
    }
  }, [isOpen, currentConfig]);

  React.useEffect(() => {
    if (!isOpen || config.brokerId !== 'UPSTOX') return;
    const onMessage = async (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      const msg = event.data as { type?: string; code?: string; error?: string } | null;
      if (!msg || msg.type !== 'INDUS_UPSTOX_AUTH_CODE') return;
      if (msg.error || !msg.code) {
        setIsUpstoxOauth(false);
        setTestResult({
          success: false,
          message: msg.error || 'Upstox OAuth authorization cancelled.',
        });
        return;
      }

      try {
        const resp = await fetch('/api/broker/upstox/exchange-token', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            code: msg.code,
            apiKey: config.apiKey,
            apiSecret: config.apiSecret,
            redirectUri: upstoxRedirectUri,
          }),
        });
        const data = await resp.json();
        if (resp.ok && data.success && data.accessToken) {
          const verifiedConfig: BrokerConfig = {
            ...config,
            accessToken: data.accessToken,
            clientId: data.clientId || config.clientId,
            connectionVerified: true,
            verifiedMessage: data.message || 'Upstox OAuth verified.',
            verifiedAtIso: new Date().toISOString(),
          };
          setConfig(verifiedConfig);
          saveBrokerProfileEntry(verifiedConfig);
          onSaveConfig(verifiedConfig);
          setTestResult({
            success: true,
            message: `${verifiedConfig.verifiedMessage} Saved & active.`,
          });
        } else {
          setTestResult({
            success: false,
            message: data.error || 'Upstox token exchange failed.',
          });
        }
      } catch {
        setTestResult({
          success: false,
          message: 'Network error exchanging Upstox authorization code.',
        });
      } finally {
        setIsUpstoxOauth(false);
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [isOpen, config, onSaveConfig, upstoxRedirectUri]);

  if (!isOpen) return null;

  const handleUpstoxOAuthLogin = async () => {
    if (!config.apiKey.trim() || !config.apiSecret.trim()) {
      setTestResult({
        success: false,
        message: 'Enter your Upstox API Key and API Secret first before launching OAuth login.',
      });
      return;
    }
    setIsUpstoxOauth(true);
    setTestResult(null);
    try {
      const resp = await fetch('/api/broker/upstox/auth-url', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          apiKey: config.apiKey.trim(),
          redirectUri: upstoxRedirectUri,
        }),
      });
      const data = await resp.json();
      if (!resp.ok || !data.authUrl) {
        setIsUpstoxOauth(false);
        setTestResult({ success: false, message: data.error || 'Failed to build Upstox auth URL.' });
        return;
      }
      const popup = window.open(data.authUrl, 'indus_upstox_oauth', 'width=540,height=700');
      if (!popup) {
        setIsUpstoxOauth(false);
        setTestResult({
          success: false,
          message: 'Popup blocked by browser. Allow popups or paste your Upstox Access Token manually.',
        });
      }
    } catch {
      setIsUpstoxOauth(false);
      setTestResult({ success: false, message: 'Failed to launch Upstox OAuth login.' });
    }
  };

  const handleFivePaisaExchange = async () => {
    const appKey = config.apiKey.trim();
    const encryKey = config.apiSecret.trim();
    const userId = (fivePaisaUserId || config.clientId).trim();
    const rawReqToken = fivePaisaReqToken.trim();
    const requestToken = (() => {
      const m = rawReqToken.match(/[?&]RequestToken=([^&\s]+)/i);
      return m ? decodeURIComponent(m[1]) : rawReqToken;
    })();
    if (!appKey || !encryKey || !userId || !requestToken) {
      setTestResult({
        success: false,
        message: 'Enter App Key, Encryption Key, 5paisa User ID, and Request Token first.',
      });
      return;
    }
    setIsExchangingFivePaisa(true);
    setTestResult(null);
    try {
      const resp = await fetch('/api/broker/5paisa/exchange-token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ appKey, encryKey, userId, requestToken }),
      });
      const data = await resp.json();
      if (resp.ok && data.success && data.accessToken) {
        const verifiedConfig: BrokerConfig = {
          ...config,
          accessToken: data.accessToken,
          clientId: data.clientCode || config.clientId,
          connectionVerified: true,
          verifiedMessage: data.message || '5paisa Xstream session verified.',
          verifiedAtIso: new Date().toISOString(),
        };
        setConfig(verifiedConfig);
        saveBrokerProfileEntry(verifiedConfig);
        onSaveConfig(verifiedConfig);
        syncServerPool();
        setFivePaisaReqToken('');
        setTestResult({
          success: true,
          message: `${verifiedConfig.verifiedMessage} Saved & active.`,
        });
      } else {
        setTestResult({
          success: false,
          message: data.error || '5paisa token exchange failed.',
        });
      }
    } catch {
      setTestResult({
        success: false,
        message: 'Network error exchanging 5paisa Request Token.',
      });
    } finally {
      setIsExchangingFivePaisa(false);
    }
  };

  const handleTestConnection = async () => {
    setIsTesting(true);
    setTestResult(null);
    try {
      const res = await fetch('/api/broker/connect-test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(config),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        const verifiedMsg = data.message || 'Broker API connection verified.';
        const verifiedConfig: BrokerConfig = {
          ...config,
          connectionVerified: true,
          verifiedMessage: verifiedMsg,
          verifiedAtIso: new Date().toISOString(),
        };
        setConfig(verifiedConfig);
        saveBrokerProfileEntry(verifiedConfig);
        onSaveConfig(verifiedConfig);
        setTestResult({
          success: true,
          message: `${verifiedMsg} Saved & active in header.`,
        });
      } else {
        setConfig((prev) => ({
          ...prev,
          connectionVerified: false,
          verifiedMessage: undefined,
          verifiedAtIso: undefined,
        }));
        setTestResult({
          success: false,
          message: data.error || 'Connection handshake failed. Verify credentials.',
        });
      }
    } catch {
      setTestResult({ success: false, message: 'Unable to reach local server verification route.' });
    } finally {
      setIsTesting(false);
    }
  };

  const handleSave = () => {
    saveBrokerProfileEntry(config);
    onSaveConfig(config);
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
      <div className="bg-nv-surface border border-nv-border-strong rounded-xl w-full max-w-2xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-nv-border bg-nv-chrome">
          <div className="flex items-center space-x-3">
            <div className="p-2 bg-nv-accent/12 rounded-lg text-nv-accent">
              <Link2 className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-nv-ink">Connect Broker &amp; Live Execution Gateway</h2>
              <p className="text-xs text-nv-ink-muted">Route strategy signals automatically to your broker account</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close broker modal"
            className="text-nv-ink-muted hover:text-nv-ink text-sm font-semibold px-2.5 py-1.5 rounded-md hover:bg-nv-surface-hover transition cursor-pointer"
          >
            ✕
          </button>
        </div>

        {/* Content */}
        <div className="p-6 overflow-y-auto space-y-5 flex-1">
          {/* Live Status Summary */}
          {config.connectionVerified && hasBrokerCredentials(config) && (
            <div className="rounded-lg border border-nv-positive/35 bg-nv-positive/10 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2 text-nv-positive font-semibold">
                <CheckCircle2 className="w-4 h-4 text-nv-positive shrink-0" />
                <span>{config.verifiedMessage || `${config.brokerName} API session verified`}</span>
              </div>
              <span className="text-[11px] font-mono text-nv-ink-2">
                {config.executionMode === 'LIVE_EXECUTION'
                  ? 'Live Data + Live Orders'
                  : 'Live Data + Paper Simulator'}
              </span>
            </div>
          )}

          {/* Execution Mode Selector */}
          <div className="bg-nv-surface-2/70 border border-nv-border rounded-lg p-4">
            <div className="flex items-center justify-between gap-2 mb-2.5">
              <label className="text-xs font-semibold text-nv-ink-2 tracking-wide">
                Execution Mode
              </label>
              <span className="text-[11px] text-nv-ink-muted">
                Paper mode still streams live market data when verified
              </span>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => setConfig({ ...config, executionMode: 'PAPER' })}
                className={`flex items-center justify-center space-x-2 py-2.5 px-4 rounded-lg border text-[13px] font-semibold transition cursor-pointer ${
                  config.executionMode === 'PAPER'
                    ? 'bg-nv-warn/12 border-nv-warn/50 text-nv-warn'
                    : 'bg-nv-surface border-nv-border text-nv-ink-muted hover:text-nv-ink hover:bg-nv-surface-hover'
                }`}
              >
                <Terminal className="w-4 h-4" />
                <span>Paper Trading Simulator</span>
              </button>
              <button
                type="button"
                onClick={() => setConfig({ ...config, executionMode: 'LIVE_EXECUTION' })}
                className={`flex items-center justify-center space-x-2 py-2.5 px-4 rounded-lg border text-[13px] font-semibold transition cursor-pointer ${
                  config.executionMode === 'LIVE_EXECUTION'
                    ? 'bg-nv-positive/12 border-nv-positive/50 text-nv-positive'
                    : 'bg-nv-surface border-nv-border text-nv-ink-muted hover:text-nv-ink hover:bg-nv-surface-hover'
                }`}
              >
                <Zap className="w-4 h-4" />
                <span>Live Broker Execution</span>
              </button>
            </div>
          </div>

          {/* Broker Selector */}
          <div>
            <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
              <label className="text-xs font-semibold text-nv-ink-2 tracking-wide">
                Select Broker API Gateway
              </label>
              {poolSummary && (
                onOpenDataPool ? (
                  <button
                    type="button"
                    onClick={onOpenDataPool}
                    className="px-2.5 py-0.5 rounded-full border border-emerald-600/35 bg-emerald-500/10 hover:bg-emerald-500/20 font-mono text-[10px] font-semibold text-emerald-700 dark:text-emerald-300 cursor-pointer"
                  >
                    Data Pool: {poolSummary.connectedCount}/{poolSummary.totalSupported} free · {poolSummary.combinedBulkReqPerMin} req/min → Open
                  </button>
                ) : (
                  <span className="px-2 py-0.5 rounded-full border border-emerald-600/35 bg-emerald-500/10 font-mono text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
                    Data Pool: {poolSummary.connectedCount}/{poolSummary.totalSupported} free · {poolSummary.combinedBulkReqPerMin} req/min
                  </span>
                )
              )}
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {BROKERS.map((b) => (
                <button
                  type="button"
                  key={b.id}
                  onClick={() => {
                    const savedProfile = loadSavedBrokerProfile(b.id);
                    if (savedProfile && savedProfile.brokerId === b.id) {
                      setConfig({
                        ...config,
                        ...savedProfile,
                        brokerId: b.id,
                        brokerName: b.name,
                      });
                    } else {
                      setConfig({
                        ...config,
                        brokerId: b.id,
                        brokerName: b.name,
                        connectionVerified: b.id === config.brokerId ? config.connectionVerified : false,
                        verifiedMessage: b.id === config.brokerId ? config.verifiedMessage : undefined,
                      });
                    }
                  }}
                  className={`border rounded-lg p-3.5 cursor-pointer transition flex flex-col justify-between text-left ${
                    config.brokerId === b.id
                      ? 'bg-nv-accent/10 border-nv-accent'
                      : 'bg-nv-surface-2/50 border-nv-border hover:border-nv-border-strong'
                  }`}
                >
                  <div className="flex items-center justify-between mb-1 w-full">
                    <span className="font-semibold text-[13px] text-nv-ink">{b.name}</span>
                    {config.brokerId === b.id && <CheckCircle2 className="w-4 h-4 text-nv-accent shrink-0" />}
                  </div>
                  <p className="text-xs text-nv-ink-muted leading-relaxed">{b.desc}</p>
                </button>
              ))}
            </div>
          </div>

          {/* Credentials Form */}
          <div className="space-y-4 bg-nv-surface-2/60 border border-nv-border rounded-lg p-4">
            <div className="flex items-center space-x-2 text-xs font-semibold text-nv-ink-2 tracking-wide mb-1">
              <Key className="w-4 h-4 text-nv-accent" />
              <span>API Credentials &amp; Session Keys</span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="text-xs text-nv-ink-muted block mb-1">
                  {config.brokerId === 'FIVEPAISA' ? 'App Key (head.Key)' : 'API Key / Client Key'}
                </label>
                <input
                  type="text"
                  value={config.apiKey}
                  onChange={(e) =>
                    setConfig({ ...config, apiKey: e.target.value, connectionVerified: false, verifiedMessage: undefined })
                  }
                  placeholder={
                    config.brokerId === 'FYERS'
                      ? 'e.g. XXXXXXXXXX-100 (App ID)'
                      : config.brokerId === 'FIVEPAISA'
                      ? 'e.g. 5paisa App Key from developer portal'
                      : 'e.g. kite_api_key_xyz99'
                  }
                  className="w-full bg-nv-canvas border border-nv-border rounded-md px-3 py-2 text-[13px] text-nv-ink placeholder:text-nv-ink-subtle focus:outline-none focus:border-nv-accent"
                />
              </div>
              <div>
                <label className="text-xs text-nv-ink-muted block mb-1">
                  {config.brokerId === 'FIVEPAISA' ? 'Encryption Key (for Request Token)' : 'API Secret / Password'}
                </label>
                <input
                  type="password"
                  value={config.apiSecret}
                  onChange={(e) =>
                    setConfig({ ...config, apiSecret: e.target.value, connectionVerified: false, verifiedMessage: undefined })
                  }
                  placeholder="••••••••••••••••"
                  className="w-full bg-nv-canvas border border-nv-border rounded-md px-3 py-2 text-[13px] text-nv-ink placeholder:text-nv-ink-subtle focus:outline-none focus:border-nv-accent"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="text-xs text-nv-ink-muted block mb-1">
                  {config.brokerId === 'FIVEPAISA' ? 'JWT Access Token (daily)' : 'Access Token / Session Token'}
                </label>
                <input
                  type="text"
                  value={config.accessToken}
                  onChange={(e) =>
                    setConfig({ ...config, accessToken: e.target.value, connectionVerified: false, verifiedMessage: undefined })
                  }
                  placeholder={
                    config.brokerId === 'FIVEPAISA'
                      ? 'Daily JWT token (expires 11:59 PM IST)'
                      : 'Generated daily access token'
                  }
                  className="w-full bg-nv-canvas border border-nv-border rounded-md px-3 py-2 text-[13px] text-nv-ink placeholder:text-nv-ink-subtle focus:outline-none focus:border-nv-accent"
                />
              </div>
              <div>
                <label className="text-xs text-nv-ink-muted block mb-1">
                  {config.brokerId === 'FIVEPAISA' ? 'Client Code (8-digit Demat ID)' : 'Client ID / User ID'}
                </label>
                <input
                  type="text"
                  value={config.clientId}
                  onChange={(e) =>
                    setConfig({ ...config, clientId: e.target.value, connectionVerified: false, verifiedMessage: undefined })
                  }
                  placeholder={config.brokerId === 'FIVEPAISA' ? 'e.g. 51234567' : 'e.g. AB1234'}
                  className="w-full bg-nv-canvas border border-nv-border rounded-md px-3 py-2 text-[13px] text-nv-ink placeholder:text-nv-ink-subtle focus:outline-none focus:border-nv-accent"
                />
              </div>
            </div>

            {config.brokerId === 'TRUEDATA' && (
              <div className="rounded-lg border border-nv-info/30 bg-nv-info/10 px-3 py-2 text-xs text-nv-ink-2 leading-relaxed">
                <strong className="text-nv-info">TrueData Velocity / REST:</strong> Enter your Bearer <strong>Access Token</strong> (or your TrueData <strong>Client ID / Username</strong> + <strong>Password in API Secret</strong> for automatic token exchange). Note: TrueData supplies live Spot, Option Chain &amp; Greeks feeds; switch to a trading broker or Webhook for live order execution.
              </div>
            )}

            {config.brokerId === 'FYERS' && (
              <div className="rounded-lg border border-nv-warn/35 bg-nv-warn/10 px-3 py-2 text-xs text-nv-ink-2 leading-relaxed">
                <strong className="text-nv-warn">Fyers API v3 Format:</strong> Put your Fyers <strong>App ID</strong> (looks like <code className="font-mono text-nv-ink">XXXXXXXXXX-100</code> from the Fyers API Dashboard, not your short Fyers login ID) in <strong>API Key / Client Key</strong>, and paste your raw daily <strong>Access Token</strong> (no <code className="font-mono text-nv-ink">Bearer </code> prefix). Fyers access tokens expire every day at <strong>6:30 AM IST</strong>.
              </div>
            )}

            {config.brokerId === 'UPSTOX' && (
              <div className="rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-3 py-2.5 text-xs text-nv-ink-2 space-y-2 leading-relaxed">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <strong className="text-nv-positive">Upstox API v2/v3 OAuth:</strong> Enter your Upstox <strong>API Key</strong> &amp; <strong>API Secret</strong>, register the Redirect URI below in your Upstox App, and click <strong>Login with Upstox OAuth</strong> (or paste a manual daily Access Token).
                  </div>
                  <button
                    type="button"
                    onClick={handleUpstoxOAuthLogin}
                    disabled={isUpstoxOauth}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-semibold text-xs cursor-pointer disabled:opacity-60 shrink-0"
                  >
                    {isUpstoxOauth ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Link2 className="w-3.5 h-3.5" />
                    )}
                    {isUpstoxOauth ? 'Waiting for Upstox...' : 'Login with Upstox OAuth'}
                  </button>
                </div>
                <div className="flex items-center justify-between gap-2 bg-nv-canvas border border-nv-border rounded px-2.5 py-1.5">
                  <span className="font-mono text-[11px] text-nv-ink truncate">
                    Redirect URI: {upstoxRedirectUri}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard?.writeText(upstoxRedirectUri);
                      setCopiedRedirect(true);
                      setTimeout(() => setCopiedRedirect(false), 1800);
                    }}
                    className="text-[11px] font-semibold text-nv-accent hover:underline cursor-pointer shrink-0"
                  >
                    {copiedRedirect ? 'Copied!' : 'Copy URI'}
                  </button>
                </div>
              </div>
            )}

            {config.brokerId === 'KOTAKNEO' && (
              <div className="rounded-lg border border-nv-info/30 bg-nv-info/10 px-3 py-2 text-xs text-nv-ink-2 leading-relaxed">
                <strong className="text-nv-info">Kotak Neo Trade API v2:</strong> Enter your Consumer Key in <strong>API Key</strong>, Session Auth/SID in <strong>Access Token</strong>, and Consumer Secret / MPIN if applicable. Saved Fyers, Upstox, or Dhan credentials automatically remain active as your secondary F&amp;O chart candle feed when Kotak Neo is selected for execution.
              </div>
            )}

            {config.brokerId === 'FIVEPAISA' && (
              <div className="rounded-lg border border-nv-info/35 bg-nv-info/10 px-3 py-2.5 text-xs text-nv-ink-2 space-y-2.5 leading-relaxed">
                <div>
                  <strong className="text-nv-info">5paisa Market Data API (Read-Only):</strong> Live order placement and trading endpoints are <strong>disabled</strong> — used only for NSE/BSE &amp; F&amp;O historical candles (no static IP required for market data). Paste your daily <strong>JWT Access Token</strong> (valid until <strong>11:59 PM IST</strong>), or exchange a fresh <strong>Request Token</strong> below.
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                  <input
                    type="text"
                    value={fivePaisaUserId}
                    onChange={(e) => setFivePaisaUserId(e.target.value)}
                    placeholder="5paisa User ID (for exchange)"
                    className="w-full bg-nv-canvas border border-nv-border rounded px-2.5 py-1.5 text-xs text-nv-ink placeholder:text-nv-ink-subtle focus:outline-none focus:border-nv-accent"
                  />
                  <input
                    type="password"
                    value={fivePaisaReqToken}
                    onChange={(e) => setFivePaisaReqToken(e.target.value)}
                    placeholder="Request Token from 5paisa login"
                    className="w-full bg-nv-canvas border border-nv-border rounded px-2.5 py-1.5 text-xs text-nv-ink placeholder:text-nv-ink-subtle focus:outline-none focus:border-nv-accent"
                  />
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      const vendorKey = config.apiKey.trim();
                      if (!vendorKey) {
                        setTestResult({ success: false, message: 'Enter your 5paisa App Key first to open login.' });
                        return;
                      }
                      const respUrl = encodeURIComponent(`${window.location.origin}/`);
                      window.open(
                        `https://dev-openapi.5paisa.com/WebVendorLogin/VLogin/Index?VendorKey=${encodeURIComponent(vendorKey)}&ResponseURL=${respUrl}`,
                        '_blank',
                        'noopener,noreferrer'
                      );
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-nv-border bg-nv-canvas hover:bg-nv-surface-2 text-nv-ink font-semibold text-xs cursor-pointer"
                  >
                    <Link2 className="w-3.5 h-3.5" />
                    Open 5paisa Login
                  </button>
                  <button
                    type="button"
                    disabled={isExchangingFivePaisa}
                    onClick={handleFivePaisaExchange}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-nv-primary hover:bg-nv-primary-hover text-nv-on-primary font-semibold text-xs cursor-pointer disabled:opacity-60"
                  >
                    {isExchangingFivePaisa ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <RefreshCw className="w-3.5 h-3.5" />
                    )}
                    {isExchangingFivePaisa ? 'Exchanging...' : 'Generate JWT Access Token'}
                  </button>
                </div>
              </div>
            )}

            {config.brokerId === 'WEBHOOK' && (
              <div>
                <label className="text-xs text-nv-ink-muted block mb-1">Custom Webhook JSON Endpoint URL (HTTPS public endpoint)</label>
                <input
                  type="text"
                  value={config.webhookUrl}
                  onChange={(e) =>
                    setConfig({ ...config, webhookUrl: e.target.value, connectionVerified: false, verifiedMessage: undefined })
                  }
                  placeholder="https://api.yourserver.com/orders/webhook"
                  className="w-full bg-nv-canvas border border-nv-border rounded-md px-3 py-2 text-[13px] text-nv-ink placeholder:text-nv-ink-subtle focus:outline-none focus:border-nv-accent"
                />
              </div>
            )}
          </div>

          {/* Test Connection Banner */}
          <div className="flex items-center justify-between gap-3 pt-1">
            <button
              type="button"
              disabled={isTesting}
              onClick={handleTestConnection}
              className="flex items-center space-x-2 bg-nv-surface-2 hover:bg-nv-surface-hover border border-nv-border text-nv-ink px-4 py-2 rounded-lg text-xs font-semibold transition disabled:opacity-50 cursor-pointer shrink-0"
            >
              {isTesting ? <Loader2 className="w-4 h-4 animate-spin text-nv-accent" /> : <ShieldCheck className="w-4 h-4 text-nv-accent" />}
              <span>Test API Connection</span>
            </button>
            {testResult && (
              <div className={`text-xs font-semibold px-3 py-1.5 rounded-lg border flex items-center space-x-1.5 ${
                testResult.success ? 'bg-nv-positive/10 border-nv-positive/35 text-nv-positive' : 'bg-nv-negative/10 border-nv-negative/35 text-nv-negative'
              }`}>
                <span>{testResult.message}</span>
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end space-x-3 px-6 py-4 border-t border-nv-border bg-nv-chrome">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-lg text-xs font-semibold text-nv-ink-muted hover:text-nv-ink hover:bg-nv-surface-hover transition cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleSave}
            className="px-5 py-2 rounded-lg text-xs font-semibold bg-nv-primary hover:bg-nv-primary-hover text-nv-on-primary transition flex items-center space-x-2 cursor-pointer"
          >
            <Lock className="w-3.5 h-3.5" />
            <span>Save &amp; Secure Broker Settings</span>
          </button>
        </div>
      </div>
    </div>
  );
};
