import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  BarChart3,
  Gauge,
  OctagonAlert,
  Play,
  RefreshCw,
  Save,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import type { BrokerConfig } from '../Modals/BrokerIntegrationModal';
import { PaperTradeAnalyticsPanel } from './PaperTradeAnalyticsPanel';

import type { ManagedTrade } from '../../../server/services/tradeManagementService';
import type {
  AttributionThrottleRule,
  MarketRegimeGovernorSnapshot,
  OiWallAssessment,
  SmartMoneyAccumulationSnapshot,
  TradeAttributionReport,
} from '../../../server/engines/algoIntelligenceEngine';

interface AlgoRiskConfig {
  killSwitchActive: boolean;
  maxDailyLossPct: number;
  maxCapitalPerTradeInr: number;
  maxRiskPerTradeInr: number;
  maxOpenPositions: number;
  maxOrdersPerMinute: number;
  autoSlOnExchange: boolean;
  autoSquareOffTimeIst: string;
  autoPromoteBtst: boolean;
  handsFreePaperAlgo: boolean;
  handsFreeMinStars: number;
  enableAltronOrbPaper?: boolean;
  enableAltronBtstPaper?: boolean;
  btstMinStars?: number;
  nonFnoPolicy?: 'SKIP_NON_FNO' | 'EQUITY_LONG_ONLY';
  enforceRegimeGovernor: boolean;
  enforceEventGuard: boolean;
  enforceOiWallFilter: boolean;
  enforceAttributionThrottle: boolean;
  enableNiftyIndexAutoPaper?: boolean;
  niftyMaxLotsPerTrade?: number;
  enableHilegaPaper?: boolean;
  hilegaStyle?: 'INTRADAY' | 'SWING' | 'POSITIONAL' | 'INVESTMENT';
  hilegaMode?: 'CLASSIC_50' | 'BALANCED_EARLY' | 'AGGRESSIVE_EARLY' | 'STATE_MACHINE';
  hilegaMinStars?: number;
  hilegaUniverse?: 'NIFTY50' | 'FNO_ALL' | 'NIFTY_500';
}

interface HandsFreeStatus {
  active: boolean;
  runningNow: boolean;
  lastScanSlotIst: string | null;
  lastScanAtIso: string | null;
  lastScanQualifiedCount: number;
  lastEnteredTickers: string[];
  lastError: string | null;
}

interface AlgoAuditEntry {
  id: string;
  timestampIso: string;
  symbol: string;
  side: 'BUY' | 'SELL';
  qty: number;
  productType: 'INTRADAY' | 'CNC' | 'NRML';
  strategyId: string;
  gateStatus: 'APPROVED' | 'BLOCKED' | 'FILLED' | 'FAILED';
  reason: string;
  broker?: string;
  brokerOrderId?: string;
  slOrderId?: string;
}

interface BrokerOrderRow {
  orderId: string;
  symbol: string;
  side: string;
  qty: number;
  status: string;
  price: number;
  product: string;
}

interface AlgoExecutionCockpitProps {
  brokerConfig?: BrokerConfig;
  onOpenBrokerModal?: () => void;
}

export const AlgoExecutionCockpit: React.FC<AlgoExecutionCockpitProps> = ({
  brokerConfig,
  onOpenBrokerModal,
}) => {
  const [config, setConfig] = useState<AlgoRiskConfig>({
    killSwitchActive: false,
    maxDailyLossPct: 2.0,
    maxCapitalPerTradeInr: 200000,
    maxRiskPerTradeInr: 3000,
    maxOpenPositions: 6,
    maxOrdersPerMinute: 6,
    autoSlOnExchange: true,
    autoSquareOffTimeIst: '15:15',
    autoPromoteBtst: true,
    handsFreePaperAlgo: false,
    handsFreeMinStars: 6,
    enableAltronOrbPaper: true,
    enableAltronBtstPaper: true,
    btstMinStars: 6,
    nonFnoPolicy: 'SKIP_NON_FNO',
    enforceRegimeGovernor: true,
    enforceEventGuard: true,
    enforceOiWallFilter: true,
    enforceAttributionThrottle: true,
    enableNiftyIndexAutoPaper: false,
    niftyMaxLotsPerTrade: 1,
    enableHilegaPaper: false,
    hilegaStyle: 'SWING',
    hilegaMode: 'STATE_MACHINE',
    hilegaMinStars: 5,
    hilegaUniverse: 'FNO_ALL',
  });
  const [handsFree, setHandsFree] = useState<HandsFreeStatus | null>(null);
  const [managedTrades, setManagedTrades] = useState<ManagedTrade[]>([]);
  const [expandedTradeId, setExpandedTradeId] = useState<string | null>(null);
  const [auditLog, setAuditLog] = useState<AlgoAuditEntry[]>([]);
  const [orderBook, setOrderBook] = useState<BrokerOrderRow[]>([]);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [isBusy, setIsBusy] = useState(false);

  // Algo Intelligence state (Market Regime, Attribution, Throttle, Smart Money, PEAD/Event Guard, OI Wall)
  const [intelligence, setIntelligence] = useState<{
    regime: MarketRegimeGovernorSnapshot;
    attribution: TradeAttributionReport;
    throttleRules: AttributionThrottleRule[];
    peadLeaders: Array<{ ticker: string; peadReason: string }>;
    eventBlockedTickers: Array<{ ticker: string; reason: string }>;
    smartMoneyLeaders: SmartMoneyAccumulationSnapshot[];
  } | null>(null);
  const [oiCheckSymbol, setOiCheckSymbol] = useState('RELIANCE');
  const [oiCheckSide, setOiCheckSide] = useState<'LONG' | 'SHORT'>('LONG');
  const [oiWallResult, setOiWallResult] = useState<OiWallAssessment | null>(null);
  const [oiWallError, setOiWallError] = useState<string | null>(null);
  const [oiCheckBusy, setOiCheckBusy] = useState(false);

  // Quick live test order state (default 1 share SBIN INTRADAY)
  const [testSymbol, setTestSymbol] = useState('SBIN');
  const [testSide, setTestSide] = useState<'BUY' | 'SELL'>('BUY');
  const [testQty, setTestQty] = useState(1);
  const [testProduct, setTestProduct] = useState<'INTRADAY' | 'CNC' | 'NRML'>('INTRADAY');
  const [testSl, setTestSl] = useState<string>('');

  const hasValidBroker =
    (brokerConfig?.brokerId === 'UPSTOX' || brokerConfig?.brokerId === 'FYERS') &&
    Boolean(brokerConfig?.accessToken);

  const loadAlgoStatus = useCallback(async () => {
    try {
      const [statusRes, tradesRes, intelRes] = await Promise.all([
        fetch('/api/algo/status'),
        fetch('/api/algo/trades'),
        fetch('/api/algo/intelligence'),
      ]);
      const json = (await statusRes.json()) as {
        ok?: boolean;
        config?: AlgoRiskConfig;
        handsFree?: HandsFreeStatus;
        auditLog?: AlgoAuditEntry[];
      };
      if (json.ok && json.config) setConfig((prev) => ({ ...prev, ...json.config }));
      if (json.handsFree) setHandsFree(json.handsFree);
      if (Array.isArray(json.auditLog)) setAuditLog(json.auditLog);
      if (tradesRes.ok) {
        const tradesJson = (await tradesRes.json()) as { ok?: boolean; trades?: ManagedTrade[] };
        if (tradesJson.ok && Array.isArray(tradesJson.trades)) {
          setManagedTrades(tradesJson.trades);
        }
      }
      if (intelRes.ok) {
        const intelJson = (await intelRes.json()) as {
          ok?: boolean;
          regime?: MarketRegimeGovernorSnapshot;
          attribution?: TradeAttributionReport;
          throttleRules?: AttributionThrottleRule[];
          peadLeaders?: Array<{ ticker: string; peadReason: string }>;
          eventBlockedTickers?: Array<{ ticker: string; reason: string }>;
          smartMoneyLeaders?: SmartMoneyAccumulationSnapshot[];
        };
        if (intelJson.ok && intelJson.regime && intelJson.attribution) {
          setIntelligence({
            regime: intelJson.regime,
            attribution: intelJson.attribution,
            throttleRules: Array.isArray(intelJson.throttleRules) ? intelJson.throttleRules : [],
            peadLeaders: Array.isArray(intelJson.peadLeaders) ? intelJson.peadLeaders : [],
            eventBlockedTickers: Array.isArray(intelJson.eventBlockedTickers)
              ? intelJson.eventBlockedTickers
              : [],
            smartMoneyLeaders: Array.isArray(intelJson.smartMoneyLeaders)
              ? intelJson.smartMoneyLeaders
              : [],
          });
        }
      }
    } catch {
      // Ignore transient load error
    }
  }, []);

  const handleCheckOiWall = async () => {
    const sym = oiCheckSymbol.trim().toUpperCase();
    if (!sym) return;
    setOiCheckBusy(true);
    setOiWallError(null);
    try {
      const res = await fetch('/api/algo/oi-wall-check', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          symbol: sym,
          side: oiCheckSide,
          brokerConfig,
        }),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        assessment?: OiWallAssessment;
        message?: string;
      };
      if (!json.ok || !json.assessment) {
        setOiWallResult(null);
        setOiWallError(json.message ?? 'Unable to fetch live Option Chain OI Wall.');
      } else {
        setOiWallResult(json.assessment);
      }
    } catch (e) {
      setOiWallResult(null);
      setOiWallError((e as Error).message);
    } finally {
      setOiCheckBusy(false);
    }
  };

  const handleTradeAction = async (
    tradeId: string,
    action: 'FLATTEN' | 'MOVE_SL_BE' | 'PROMOTE_BTST'
  ) => {
    setIsBusy(true);
    try {
      const res = await fetch(`/api/algo/trades/${encodeURIComponent(tradeId)}/action`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action }),
      });
      const json = (await res.json()) as { ok?: boolean; trades?: ManagedTrade[]; error?: string };
      if (json.ok && Array.isArray(json.trades)) {
        setManagedTrades(json.trades);
        setStatusMsg(`Trade updated (${action}).`);
      } else if (json.error) {
        setStatusMsg(json.error);
      }
    } finally {
      setIsBusy(false);
    }
  };

  useEffect(() => {
    void loadAlgoStatus();
    const timer = window.setInterval(() => {
      void loadAlgoStatus();
    }, 15_000);
    return () => window.clearInterval(timer);
  }, [loadAlgoStatus]);

  const handleToggleNiftyAutoPaper = async () => {
    setIsBusy(true);
    try {
      const nextVal = !config.enableNiftyIndexAutoPaper;
      const res = await fetch('/api/algo/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enableNiftyIndexAutoPaper: nextVal }),
      });
      const json = (await res.json()) as { ok?: boolean; config?: AlgoRiskConfig };
      if (json.ok && json.config) {
        setConfig((prev) => ({ ...prev, ...json.config }));
        setStatusMsg(
          nextVal
            ? 'NIFTY/SENSEX Auto-Paper ARMED — evaluates 5-pillar OI Playbook for NIFTY & SENSEX each 15m candle.'
            : 'NIFTY/SENSEX Auto-Paper PAUSED.'
        );
      }
    } finally {
      setIsBusy(false);
    }
  };

  const handleToggleHandsFreePaper = async () => {
    setIsBusy(true);
    try {
      const nextVal = !config.handsFreePaperAlgo;
      const res = await fetch('/api/algo/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ handsFreePaperAlgo: nextVal }),
      });
      const json = (await res.json()) as { ok?: boolean; config?: AlgoRiskConfig };
      if (json.ok && json.config) {
        setConfig((prev) => ({ ...prev, ...json.config }));
        setStatusMsg(
          nextVal
            ? 'Hands-Free Paper Algo ARMED — auto-routes every new 6★/7★ Techno-Funda setup every 15m.'
            : 'Hands-Free Paper Algo PAUSED.'
        );
      }
      await loadAlgoStatus();
    } finally {
      setIsBusy(false);
    }
  };

  const handleToggleHilegaPaper = async () => {
    setIsBusy(true);
    try {
      const nextVal = !config.enableHilegaPaper;
      const res = await fetch('/api/algo/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enableHilegaPaper: nextVal }),
      });
      const json = (await res.json()) as { ok?: boolean; config?: AlgoRiskConfig };
      if (json.ok && json.config) {
        setConfig((prev) => ({ ...prev, ...json.config }));
        setStatusMsg(
          nextVal
            ? `Hilega-Milega Auto-Paper ARMED (${json.config.hilegaStyle ?? 'SWING'} · ${json.config.hilegaMinStars ?? 5}★+).`
            : 'Hilega-Milega Auto-Paper PAUSED.'
        );
      }
      await loadAlgoStatus();
    } finally {
      setIsBusy(false);
    }
  };

  const handleRunHandsFreeNow = async () => {
    setIsBusy(true);
    setStatusMsg('Running Hands-Free Techno-Funda 6★/7★ Paper scan now...');
    try {
      const res = await fetch('/api/algo/hands-free/tick', { method: 'POST' });
      const json = (await res.json()) as {
        ok?: boolean;
        handsFree?: HandsFreeStatus;
        trades?: ManagedTrade[];
        auditLog?: AlgoAuditEntry[];
      };
      if (json.handsFree) setHandsFree(json.handsFree);
      if (Array.isArray(json.trades)) setManagedTrades(json.trades);
      if (Array.isArray(json.auditLog)) setAuditLog(json.auditLog);
      const entered = json.handsFree?.lastEnteredTickers ?? [];
      setStatusMsg(
        entered.length > 0
          ? `Hands-Free Paper scan complete: routed ${entered.join(', ')}.`
          : `Hands-Free Paper scan complete (${json.handsFree?.lastScanQualifiedCount ?? 0} Funda-qualified checked, 0 new 6★/7★ setups).`
      );
    } finally {
      setIsBusy(false);
    }
  };

  const handleToggleKillSwitch = async () => {
    setIsBusy(true);
    setStatusMsg(null);
    try {
      const res = await fetch('/api/algo/kill-switch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ active: !config.killSwitchActive }),
      });
      const json = (await res.json()) as {
        config?: AlgoRiskConfig;
        auditLog?: AlgoAuditEntry[];
      };
      if (json.config) setConfig(json.config);
      if (Array.isArray(json.auditLog)) setAuditLog(json.auditLog);
      setStatusMsg(
        !config.killSwitchActive
          ? 'EMERGENCY KILL SWITCH ENGAGED — all automated orders halted.'
          : 'Kill Switch disengaged — automated routing ready.'
      );
    } finally {
      setIsBusy(false);
    }
  };

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsBusy(true);
    try {
      const res = await fetch('/api/algo/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(config),
      });
      const json = (await res.json()) as { ok?: boolean; config?: AlgoRiskConfig };
      if (json.ok && json.config) {
        setConfig(json.config);
        setStatusMsg('Risk guardrails saved on execution server.');
      }
    } finally {
      setIsBusy(false);
    }
  };

  const handleFetchOrderBook = async () => {
    if (!hasValidBroker || !brokerConfig) {
      setStatusMsg('Connect Upstox or Fyers first to inspect your live order book (5paisa is Data API only).');
      onOpenBrokerModal?.();
      return;
    }
    setIsBusy(true);
    try {
      const res = await fetch('/api/algo/order/book', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          brokerId: brokerConfig.brokerId,
          apiKey: brokerConfig.apiKey,
          accessToken: brokerConfig.accessToken,
          clientId: brokerConfig.clientId,
        }),
      });
      const json = (await res.json()) as { ok?: boolean; orders?: BrokerOrderRow[]; error?: string };
      if (json.ok) {
        setOrderBook(json.orders ?? []);
        setStatusMsg(`Synced ${(json.orders ?? []).length} broker orders.`);
      } else {
        setStatusMsg(json.error || 'Failed to fetch broker order book.');
      }
    } finally {
      setIsBusy(false);
    }
  };

  const handlePlaceTestOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!hasValidBroker || !brokerConfig) {
      setStatusMsg('Connect Upstox or Fyers with a valid access token first (5paisa is Data API only).');
      onOpenBrokerModal?.();
      return;
    }
    setIsBusy(true);
    setStatusMsg(null);
    try {
      const slNum = Number(testSl);
      const res = await fetch('/api/algo/order/place', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          brokerId: brokerConfig.brokerId,
          apiKey: brokerConfig.apiKey,
          accessToken: brokerConfig.accessToken,
          clientId: brokerConfig.clientId,
          order: {
            symbol: testSymbol.trim().toUpperCase(),
            side: testSide,
            qty: Math.max(1, Number(testQty) || 1),
            orderType: 'MARKET',
            productType: testProduct,
            stopLossPrice: Number.isFinite(slNum) && slNum > 0 ? slNum : undefined,
            strategyId: 'ALGO_COCKPIT_MANUAL',
            estimatedPrice: 800,
          },
        }),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        message?: string;
        orderId?: string;
        auditLog?: AlgoAuditEntry[];
      };
      if (Array.isArray(json.auditLog)) setAuditLog(json.auditLog);
      setStatusMsg(
        json.ok
          ? `Order placed (${json.orderId ?? 'OK'}): ${json.message}`
          : json.message || 'Order blocked or rejected.'
      );
    } finally {
      setIsBusy(false);
    }
  };

  const handlePanicExit = async () => {
    setIsBusy(true);
    try {
      const res = await fetch('/api/algo/square-off-all', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          brokerId: brokerConfig?.brokerId,
          apiKey: brokerConfig?.apiKey,
          accessToken: brokerConfig?.accessToken,
          clientId: brokerConfig?.clientId,
        }),
      });
      const json = (await res.json()) as {
        message?: string;
        config?: AlgoRiskConfig;
        auditLog?: AlgoAuditEntry[];
      };
      if (json.config) setConfig(json.config);
      if (Array.isArray(json.auditLog)) setAuditLog(json.auditLog);
      setStatusMsg(json.message || 'Panic square-off dispatched.');
    } finally {
      setIsBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Top Status & Kill Switch Bar */}
      <div className="rounded-xl border border-nv-border bg-nv-surface p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-0.5">
          <div className="flex items-center gap-2">
            <Activity className="w-4 h-4 text-sky-400" />
            <h2 className="text-sm font-bold text-nv-ink">
              Automated Algo Execution Cockpit (Upstox &amp; Fyers)
            </h2>
            <span
              className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                brokerConfig?.executionMode === 'LIVE_EXECUTION'
                  ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/40'
                  : 'bg-amber-500/15 text-amber-400 border border-amber-500/40'
              }`}
            >
              {brokerConfig?.executionMode === 'LIVE_EXECUTION' ? 'LIVE EXECUTION ARMED' : 'PAPER MODE'}
            </span>
          </div>
          <p className="text-xs text-nv-ink-muted">
            Intraday signals (Altron 15m ORB) route as <strong>MIS / INTRADAY</strong>; BTST &amp; VGM swing signals route as <strong>CNC / NRML</strong>.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleToggleNiftyAutoPaper}
            disabled={isBusy}
            className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-bold border transition-colors cursor-pointer ${
              config.enableNiftyIndexAutoPaper && !config.killSwitchActive
                ? 'bg-sky-500/20 text-sky-300 border-sky-500/40'
                : 'bg-nv-canvas text-nv-ink-muted border-nv-border'
            }`}
          >
            <Gauge className="w-3.5 h-3.5" />
            {config.enableNiftyIndexAutoPaper && !config.killSwitchActive
              ? 'NIFTY/SENSEX Auto-Paper: ON'
              : 'NIFTY/SENSEX Auto-Paper: OFF'}
          </button>

          <button
            type="button"
            onClick={handleToggleHandsFreePaper}
            disabled={isBusy}
            className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-bold border transition-colors cursor-pointer ${
              config.handsFreePaperAlgo && !config.killSwitchActive
                ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                : 'bg-nv-canvas text-nv-ink-muted border-nv-border'
            }`}
          >
            <Activity className="w-3.5 h-3.5" />
            {config.handsFreePaperAlgo && !config.killSwitchActive
              ? 'Hands-Free Paper 6★/7★: ON'
              : 'Hands-Free Paper: OFF'}
          </button>

          <button
            type="button"
            onClick={handleToggleHilegaPaper}
            disabled={isBusy}
            className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-bold border transition-colors cursor-pointer ${
              config.enableHilegaPaper && !config.killSwitchActive
                ? 'bg-amber-500/20 text-amber-300 border-amber-500/40'
                : 'bg-nv-canvas text-nv-ink-muted border-nv-border'
            }`}
          >
            <Activity className="w-3.5 h-3.5" />
            {config.enableHilegaPaper && !config.killSwitchActive
              ? `HM Paper (${config.hilegaUniverse ?? 'FNO_ALL'} · ${config.hilegaStyle ?? 'SWING'} ${config.hilegaMinStars ?? 5}★): ON`
              : 'HM Paper: OFF'}
          </button>

          <button
            type="button"
            onClick={handleRunHandsFreeNow}
            disabled={isBusy || handsFree?.runningNow}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold bg-sky-500/15 text-sky-300 border border-sky-500/40 hover:bg-sky-500/25 cursor-pointer disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${handsFree?.runningNow ? 'animate-spin' : ''}`} />
            Run Paper Scan Now
          </button>

          <button
            type="button"
            onClick={handleToggleKillSwitch}
            disabled={isBusy}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-bold border transition-colors cursor-pointer ${
              config.killSwitchActive
                ? 'bg-rose-500 text-white border-rose-400 shadow-lg'
                : 'bg-rose-500/15 text-rose-400 border-rose-500/40 hover:bg-rose-500/25'
            }`}
          >
            <OctagonAlert className="w-4 h-4" />
            {config.killSwitchActive ? 'KILL SWITCH ENGAGED (Click to Reset)' : 'Engage Kill Switch'}
          </button>

          <button
            type="button"
            onClick={handlePanicExit}
            disabled={isBusy}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-bold bg-amber-500/15 text-amber-400 border border-amber-500/40 hover:bg-amber-500/25 cursor-pointer"
          >
            <AlertTriangle className="w-4 h-4" />
            Panic Square-Off All
          </button>
        </div>
      </div>

      {statusMsg && (
        <div className="rounded-lg border border-sky-500/35 bg-sky-500/10 px-3.5 py-2 text-xs text-sky-300">
          {statusMsg}
        </div>
      )}

      {/* Risk Guardrails + Manual Live Order Router */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <form
          onSubmit={handleSaveConfig}
          className="rounded-xl border border-nv-border bg-nv-surface p-4 space-y-3"
        >
          <div className="flex items-center gap-2 text-xs font-bold text-nv-ink">
            <ShieldCheck className="w-4 h-4 text-emerald-400" />
            Pre-Trade Risk Gate Settings
          </div>
          <div className="grid grid-cols-2 gap-3 text-xs">
            <div>
              <label className="block text-[10px] uppercase text-nv-ink-muted mb-1">
                Max Daily Loss (%)
              </label>
              <input
                type="number"
                step="0.1"
                value={config.maxDailyLossPct}
                onChange={(e) => setConfig({ ...config, maxDailyLossPct: Number(e.target.value) })}
                className="w-full rounded-lg bg-nv-canvas border border-nv-border px-2.5 py-1.5 text-nv-ink"
              />
            </div>
            <div>
              <label className="block text-[10px] uppercase text-nv-ink-muted mb-1">
                Max Capital / Trade (₹)
              </label>
              <input
                type="number"
                step="5000"
                value={config.maxCapitalPerTradeInr}
                onChange={(e) =>
                  setConfig({ ...config, maxCapitalPerTradeInr: Number(e.target.value) })
                }
                className="w-full rounded-lg bg-nv-canvas border border-nv-border px-2.5 py-1.5 text-nv-ink"
              />
            </div>
            <div>
              <label className="block text-[10px] uppercase text-nv-ink-muted mb-1">
                Max Risk / Trade (₹)
              </label>
              <input
                type="number"
                step="500"
                value={config.maxRiskPerTradeInr}
                onChange={(e) =>
                  setConfig({ ...config, maxRiskPerTradeInr: Number(e.target.value) })
                }
                className="w-full rounded-lg bg-nv-canvas border border-nv-border px-2.5 py-1.5 text-nv-ink"
              />
            </div>
            <div>
              <label className="block text-[10px] uppercase text-nv-ink-muted mb-1">
                Max Open Positions
              </label>
              <input
                type="number"
                value={config.maxOpenPositions}
                onChange={(e) => setConfig({ ...config, maxOpenPositions: Number(e.target.value) })}
                className="w-full rounded-lg bg-nv-canvas border border-nv-border px-2.5 py-1.5 text-nv-ink"
              />
            </div>
            <div>
              <label className="block text-[10px] uppercase text-nv-ink-muted mb-1">
                Max Orders / Min
              </label>
              <input
                type="number"
                value={config.maxOrdersPerMinute}
                onChange={(e) =>
                  setConfig({ ...config, maxOrdersPerMinute: Number(e.target.value) })
                }
                className="w-full rounded-lg bg-nv-canvas border border-nv-border px-2.5 py-1.5 text-nv-ink"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1 border-t border-nv-border/60 text-[11px]">
            <label className="inline-flex items-center gap-1.5 text-nv-ink-2 cursor-pointer">
              <input
                type="checkbox"
                checked={config.enforceRegimeGovernor}
                onChange={(e) => setConfig({ ...config, enforceRegimeGovernor: e.target.checked })}
                className="accent-sky-400"
              />
              Regime Gate
            </label>
            <label className="inline-flex items-center gap-1.5 text-nv-ink-2 cursor-pointer">
              <input
                type="checkbox"
                checked={config.enforceEventGuard}
                onChange={(e) => setConfig({ ...config, enforceEventGuard: e.target.checked })}
                className="accent-amber-400"
              />
              2D Earnings Guard
            </label>
            <label className="inline-flex items-center gap-1.5 text-nv-ink-2 cursor-pointer">
              <input
                type="checkbox"
                checked={config.enforceOiWallFilter}
                onChange={(e) => setConfig({ ...config, enforceOiWallFilter: e.target.checked })}
                className="accent-indigo-400"
              />
              F&amp;O OI Wall Gate
            </label>
            <label className="inline-flex items-center gap-1.5 text-nv-ink-2 cursor-pointer">
              <input
                type="checkbox"
                checked={config.enforceAttributionThrottle}
                onChange={(e) =>
                  setConfig({ ...config, enforceAttributionThrottle: e.target.checked })
                }
                className="accent-rose-400"
              />
              Auto-Throttle
            </label>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <div className="flex flex-wrap items-center gap-3">
              <label className="inline-flex items-center gap-2 text-xs text-nv-ink-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={config.autoSlOnExchange}
                  onChange={(e) => setConfig({ ...config, autoSlOnExchange: e.target.checked })}
                  className="accent-sky-400"
                />
                Auto SL-M on exchange
              </label>
              <label className="inline-flex items-center gap-2 text-xs text-nv-ink-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={config.autoPromoteBtst}
                  onChange={(e) => setConfig({ ...config, autoPromoteBtst: e.target.checked })}
                  className="accent-emerald-400"
                />
                15:15 Auto-Promote BTST
              </label>
            </div>
            <button
              type="submit"
              disabled={isBusy}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-sky-500 hover:bg-sky-400 text-slate-950 font-semibold text-xs cursor-pointer"
            >
              <Save className="w-3.5 h-3.5" />
              Save Guardrails
            </button>
          </div>
        </form>

        {/* Quick Live Order Test */}
        <form
          onSubmit={handlePlaceTestOrder}
          className="rounded-xl border border-nv-border bg-nv-surface p-4 space-y-3"
        >
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-xs font-bold text-nv-ink">
              <Play className="w-4 h-4 text-sky-400" />
              Direct Broker Order Router (Test / Manual)
            </div>
            <span className="text-[11px] font-mono text-nv-ink-muted">
              {hasValidBroker ? brokerConfig?.brokerId : 'No Broker Connected'}
            </span>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-xs">
            <div>
              <label className="block text-[10px] uppercase text-nv-ink-muted mb-1">Symbol</label>
              <input
                type="text"
                value={testSymbol}
                onChange={(e) => setTestSymbol(e.target.value)}
                className="w-full rounded-lg bg-nv-canvas border border-nv-border px-2 py-1.5 text-nv-ink uppercase"
              />
            </div>
            <div>
              <label className="block text-[10px] uppercase text-nv-ink-muted mb-1">Side</label>
              <select
                value={testSide}
                onChange={(e) => setTestSide(e.target.value as 'BUY' | 'SELL')}
                className="w-full rounded-lg bg-nv-canvas border border-nv-border px-2 py-1.5 text-nv-ink"
              >
                <option value="BUY">BUY</option>
                <option value="SELL">SELL</option>
              </select>
            </div>
            <div>
              <label className="block text-[10px] uppercase text-nv-ink-muted mb-1">Qty</label>
              <input
                type="number"
                min={1}
                value={testQty}
                onChange={(e) => setTestQty(Number(e.target.value))}
                className="w-full rounded-lg bg-nv-canvas border border-nv-border px-2 py-1.5 text-nv-ink"
              />
            </div>
            <div>
              <label className="block text-[10px] uppercase text-nv-ink-muted mb-1">Product</label>
              <select
                value={testProduct}
                onChange={(e) => setTestProduct(e.target.value as 'INTRADAY' | 'CNC' | 'NRML')}
                className="w-full rounded-lg bg-nv-canvas border border-nv-border px-2 py-1.5 text-nv-ink"
              >
                <option value="INTRADAY">INTRADAY (MIS)</option>
                <option value="CNC">CNC (Delivery)</option>
                <option value="NRML">NRML (F&amp;O)</option>
              </select>
            </div>
            <div>
              <label className="block text-[10px] uppercase text-nv-ink-muted mb-1">Auto SL (₹)</label>
              <input
                type="number"
                step="0.05"
                placeholder="Optional"
                value={testSl}
                onChange={(e) => setTestSl(e.target.value)}
                className="w-full rounded-lg bg-nv-canvas border border-nv-border px-2 py-1.5 text-nv-ink"
              />
            </div>
          </div>

          <div className="flex items-center justify-between pt-1">
            <button
              type="button"
              onClick={handleFetchOrderBook}
              disabled={isBusy}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-nv-border text-xs font-medium text-nv-ink-2 hover:text-nv-ink cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Sync Broker Order Book
            </button>
            <button
              type="submit"
              disabled={isBusy}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold text-xs cursor-pointer"
            >
              Route Live Order
            </button>
          </div>
        </form>
      </div>

      {/* Structural Trade Management System (TMS) — Active & Closed Positions */}
      <div className="rounded-xl border border-nv-border bg-nv-surface p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="flex items-center gap-2 text-xs font-bold text-nv-ink">
              <Activity className="w-4 h-4 text-emerald-400" />
              Managed Structural Positions ({managedTrades.length})
            </div>
            <p className="text-[11px] text-nv-ink-muted">
              Structural SL (Candle Low / ORB High) · Confluence Pivot Targets (40% / 30% / 30%) · Ratchet SL · 15:15 BTST Auto-Promote
            </p>
          </div>
          <div className="flex items-center gap-3 text-[11px] font-mono">
            <span className="px-2 py-0.5 rounded bg-nv-canvas border border-nv-border">
              Open:{' '}
              <strong>
                {managedTrades.filter((t) => t.status !== 'CLOSED').length}
              </strong>
            </span>
            <span className="px-2 py-0.5 rounded bg-nv-canvas border border-nv-border">
              Realized:{' '}
              <strong
                className={
                  managedTrades.reduce((a, t) => a + t.realizedPnlInr, 0) >= 0
                    ? 'text-emerald-400'
                    : 'text-rose-400'
                }
              >
                ₹{Math.round(managedTrades.reduce((a, t) => a + t.realizedPnlInr, 0)).toLocaleString('en-IN')}
              </strong>
            </span>
            <span className="px-2 py-0.5 rounded bg-nv-canvas border border-nv-border">
              Unrealized:{' '}
              <strong
                className={
                  managedTrades.reduce((a, t) => a + t.unrealizedPnlInr, 0) >= 0
                    ? 'text-emerald-400'
                    : 'text-rose-400'
                }
              >
                ₹{Math.round(managedTrades.reduce((a, t) => a + t.unrealizedPnlInr, 0)).toLocaleString('en-IN')}
              </strong>
            </span>
            <button
              type="button"
              onClick={() => void loadAlgoStatus()}
              className="text-sky-400 hover:underline cursor-pointer"
            >
              Evaluate Now
            </button>
          </div>
        </div>

        {managedTrades.length === 0 ? (
          <div className="text-xs text-nv-ink-muted py-5 text-center border border-dashed border-nv-border rounded-lg">
            No managed positions yet. Route any stock via <strong>⚡</strong> or <strong>PAPER / LIVE ALGO</strong> in Altron 15m ORB + BTST.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-[11px]">
              <thead className="bg-nv-canvas border-b border-nv-border text-[10px] uppercase text-nv-ink-muted">
                <tr>
                  <th className="px-2.5 py-2">Ticker / Mode</th>
                  <th className="px-2 py-2 text-right">Qty</th>
                  <th className="px-2 py-2 text-right">Entry / CMP</th>
                  <th className="px-2 py-2">Active Structural SL</th>
                  <th className="px-2 py-2">Confluence Targets (T1 / T2 / T3)</th>
                  <th className="px-2 py-2 text-right">P&amp;L / R</th>
                  <th className="px-2.5 py-2 text-right">Controls</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-nv-border/50">
                {managedTrades.map((t) => {
                  const totalPnl = t.realizedPnlInr + t.unrealizedPnlInr;
                  const expanded = expandedTradeId === t.id;
                  return (
                    <React.Fragment key={t.id}>
                      <tr
                        onClick={() => setExpandedTradeId(expanded ? null : t.id)}
                        className="hover:bg-nv-surface-hover/50 cursor-pointer"
                      >
                        <td className="px-2.5 py-2 font-mono">
                          <div className="flex items-center gap-1.5 font-bold text-nv-ink">
                            <span>{t.ticker}</span>
                            <span
                              className={`px-1 py-0.5 rounded text-[9px] ${
                                t.side === 'LONG'
                                  ? 'bg-emerald-500/15 text-emerald-400'
                                  : 'bg-rose-500/15 text-rose-400'
                              }`}
                            >
                              {t.side}
                            </span>
                            <span className="px-1 py-0.5 rounded text-[9px] bg-sky-500/15 text-sky-400">
                              {t.mode === 'PAPER' ? 'PAPER' : 'LIVE'} · {t.productType}
                            </span>
                          </div>
                          <div className="text-[10px] text-nv-ink-muted">
                            Status: {t.status}
                            {t.exitReason ? ` (${t.exitReason})` : ''}
                            {typeof t.technoFundaScore === 'number' ? ` · TF ${t.technoFundaScore}` : ''}
                          </div>
                        </td>
                        <td className="px-2 py-2 text-right font-mono">
                          {t.remainingQty}/{t.initialQty}
                        </td>
                        <td className="px-2 py-2 text-right font-mono">
                          <div>₹{t.entryPrice.toFixed(2)}</div>
                          <div className="text-nv-ink-muted">₹{t.lastPrice.toFixed(2)}</div>
                        </td>
                        <td className="px-2 py-2 font-mono">
                          <div className="text-rose-400 font-semibold">₹{t.activeSl.toFixed(2)}</div>
                          <div className="text-[9.5px] text-nv-ink-muted">
                            {t.stopStage} ({t.stopSource})
                          </div>
                        </td>
                        <td className="px-2 py-2 font-mono text-[10px]">
                          {[
                            { k: 'T1', lvl: t.tp1 },
                            { k: 'T2', lvl: t.tp2 },
                            { k: 'T3', lvl: t.tp3 },
                          ].map(({ k, lvl }) =>
                            lvl ? (
                              <span
                                key={k}
                                className={`inline-block mr-1.5 px-1.5 py-0.5 rounded ${
                                  lvl.booked
                                    ? 'bg-emerald-500/20 text-emerald-400 font-bold'
                                    : 'bg-nv-canvas text-nv-ink-2'
                                }`}
                                title={lvl.label}
                              >
                                {k}: ₹{lvl.price} {lvl.booked ? '✓' : `(${lvl.label})`}
                              </span>
                            ) : null
                          )}
                          {!t.tp1 && !t.tp2 && !t.tp3 && (
                            <span className="text-nv-ink-muted">Sniper Trail Only</span>
                          )}
                        </td>
                        <td className="px-2 py-2 text-right font-mono">
                          <div className={totalPnl >= 0 ? 'text-emerald-400 font-bold' : 'text-rose-400 font-bold'}>
                            {totalPnl >= 0 ? '+' : ''}₹{Math.round(totalPnl).toLocaleString('en-IN')}
                          </div>
                          <div className="text-[10px] text-nv-ink-muted">
                            {t.rMultiple >= 0 ? '+' : ''}
                            {t.rMultiple.toFixed(2)}R
                          </div>
                        </td>
                        <td
                          className="px-2.5 py-2 text-right"
                          onClick={(e) => e.stopPropagation()}
                        >
                          {t.status !== 'CLOSED' ? (
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleTradeAction(t.id, 'MOVE_SL_BE')}
                                className="px-1.5 py-0.5 rounded bg-nv-canvas border border-nv-border text-[10px] text-sky-400 hover:bg-nv-surface-hover cursor-pointer"
                              >
                                SL→BE
                              </button>
                              {t.productType === 'INTRADAY' && (
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => void handleTradeAction(t.id, 'PROMOTE_BTST')}
                                  className="px-1.5 py-0.5 rounded bg-nv-canvas border border-nv-border text-[10px] text-emerald-400 hover:bg-nv-surface-hover cursor-pointer"
                                >
                                  BTST
                                </button>
                              )}
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleTradeAction(t.id, 'FLATTEN')}
                                className="px-1.5 py-0.5 rounded bg-rose-500/15 border border-rose-500/35 text-[10px] text-rose-400 hover:bg-rose-500/25 cursor-pointer"
                              >
                                Flatten
                              </button>
                            </div>
                          ) : (
                            <span className="text-[10px] text-nv-ink-muted">Closed</span>
                          )}
                        </td>
                      </tr>
                      {expanded && (
                        <tr className="bg-nv-canvas/60">
                          <td colSpan={7} className="px-3 py-2 text-[10.5px] font-mono space-y-1">
                            <div className="font-bold text-nv-ink-muted">Structural Lifecycle Timeline:</div>
                            {t.events.map((ev, idx) => (
                              <div key={idx} className="text-nv-ink-2">
                                <span className="text-sky-400">[{ev.timeIst}]</span>{' '}
                                <span className="font-semibold">{ev.action}</span> — {ev.detail}
                              </div>
                            ))}
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Algo Intelligence Layer: Market Regime, Attribution, PEAD/Event Guard, F&O OI Wall */}
      {intelligence && (
        <div className="space-y-4">
          {/* #1 Intraday Market Regime & Breadth Governor */}
          <div
            className={`rounded-xl border p-4 space-y-2 ${
              intelligence.regime.regime === 'RISK_OFF_SELL'
                ? 'border-rose-500/40 bg-rose-500/10'
                : intelligence.regime.regime === 'RANGE_CHOP'
                  ? 'border-amber-500/40 bg-amber-500/10'
                  : 'border-emerald-500/40 bg-emerald-500/10'
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-bold text-nv-ink">
                <Gauge className="w-4 h-4 text-sky-400" />
                Intraday Market Regime &amp; Breadth Governor:
                <span
                  className={`px-2 py-0.5 rounded font-mono text-[11px] ${
                    intelligence.regime.regime === 'RISK_OFF_SELL'
                      ? 'bg-rose-500/20 text-rose-300'
                      : intelligence.regime.regime === 'RANGE_CHOP'
                        ? 'bg-amber-500/20 text-amber-300'
                        : 'bg-emerald-500/20 text-emerald-300'
                  }`}
                >
                  {intelligence.regime.regime}
                </span>
                <span className="px-2 py-0.5 rounded bg-nv-canvas border border-nv-border font-mono text-[11px] text-nv-ink-2">
                  Risk Scale: {Math.round(intelligence.regime.riskScale * 100)}%
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono text-nv-ink-2">
                <span>Advance: {intelligence.regime.advancePct}%</span>
                <span>&gt;50DMA: {intelligence.regime.above50DmaPct}%</span>
                <span>
                  Nifty: {intelligence.regime.niftyChangePct >= 0 ? '+' : ''}
                  {intelligence.regime.niftyChangePct.toFixed(2)}%
                </span>
                <span>
                  VIX:{' '}
                  {intelligence.regime.vixLevel !== null
                    ? intelligence.regime.vixLevel.toFixed(2)
                    : '—'}
                </span>
              </div>
            </div>
            <div className="text-[11px] text-nv-ink-muted">{intelligence.regime.summary}</div>
          </div>

          {/* #4 Closed-Loop Trade Attribution & Expectancy Engine */}
          <div className="rounded-xl border border-nv-border bg-nv-surface p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-bold text-nv-ink">
                <BarChart3 className="w-4 h-4 text-indigo-400" />
                Closed-Loop Trade Attribution &amp; Expectancy Engine
              </div>
              <span className="text-[11px] font-mono text-nv-ink-muted">
                {intelligence.attribution.topEdgeInsight}
              </span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-xs">
              <div className="rounded-lg bg-nv-canvas border border-nv-border p-2.5">
                <div className="text-[10px] uppercase text-nv-ink-muted">Win Rate</div>
                <div className="font-mono font-bold text-nv-ink">
                  {intelligence.attribution.winRatePct.toFixed(1)}%
                  <span className="text-[10px] font-normal text-nv-ink-muted ml-1">
                    ({intelligence.attribution.closedTrades} closed)
                  </span>
                </div>
              </div>
              <div className="rounded-lg bg-nv-canvas border border-nv-border p-2.5">
                <div className="text-[10px] uppercase text-nv-ink-muted">Avg R-Multiple</div>
                <div
                  className={`font-mono font-bold ${
                    intelligence.attribution.avgRMultiple >= 0 ? 'text-emerald-400' : 'text-rose-400'
                  }`}
                >
                  {intelligence.attribution.avgRMultiple >= 0 ? '+' : ''}
                  {intelligence.attribution.avgRMultiple.toFixed(2)}R
                </div>
              </div>
              <div className="rounded-lg bg-nv-canvas border border-nv-border p-2.5">
                <div className="text-[10px] uppercase text-nv-ink-muted">Expectancy / Trade</div>
                <div
                  className={`font-mono font-bold ${
                    intelligence.attribution.expectancyInr >= 0 ? 'text-emerald-400' : 'text-rose-400'
                  }`}
                >
                  {intelligence.attribution.expectancyInr >= 0 ? '+' : ''}₹
                  {intelligence.attribution.expectancyInr.toFixed(0)}
                </div>
              </div>
              <div className="rounded-lg bg-nv-canvas border border-nv-border p-2.5">
                <div className="text-[10px] uppercase text-nv-ink-muted">Profit Factor</div>
                <div className="font-mono font-bold text-nv-ink">
                  {intelligence.attribution.profitFactor !== null
                    ? intelligence.attribution.profitFactor.toFixed(2)
                    : '—'}
                </div>
              </div>
              <div className="rounded-lg bg-nv-canvas border border-nv-border p-2.5">
                <div className="text-[10px] uppercase text-nv-ink-muted">Total Net P&amp;L</div>
                <div
                  className={`font-mono font-bold ${
                    intelligence.attribution.totalNetPnlInr >= 0 ? 'text-emerald-400' : 'text-rose-400'
                  }`}
                >
                  {intelligence.attribution.totalNetPnlInr >= 0 ? '+' : ''}₹
                  {intelligence.attribution.totalNetPnlInr.toFixed(0)}
                </div>
              </div>
            </div>

            {intelligence.attribution.totalTrades > 0 && (
              <div className="grid grid-cols-1 md:grid-cols-3 gap-2 text-[11px] font-mono">
                {[
                  { label: 'By Stars', items: intelligence.attribution.byStars },
                  { label: 'By Funda Tier', items: intelligence.attribution.byFundaTier },
                  { label: 'By Session', items: intelligence.attribution.bySession },
                ].map((grp) => (
                  <div key={grp.label} className="rounded-lg bg-nv-canvas border border-nv-border p-2 space-y-1">
                    <div className="text-[10px] uppercase text-nv-ink-muted font-sans font-semibold">
                      {grp.label}
                    </div>
                    {grp.items.length === 0 ? (
                      <div className="text-nv-ink-muted">No samples</div>
                    ) : (
                      grp.items.map((b) => (
                        <div key={b.bucket} className="flex items-center justify-between text-nv-ink-2">
                          <span>{b.bucket} ({b.trades})</span>
                          <span className={b.netPnlInr >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
                            {b.winRatePct.toFixed(0)}% · {b.avgR >= 0 ? '+' : ''}
                            {b.avgR.toFixed(2)}R
                          </span>
                        </div>
                      ))
                    )}
                  </div>
                ))}
              </div>
            )}

            {/* Closed-Loop Attribution Auto-Throttle Rules */}
            <div className="rounded-lg bg-nv-canvas border border-nv-border px-3 py-2 text-[11px]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold text-nv-ink-2">Closed-Loop Auto-Throttling:</span>
                {intelligence.throttleRules.length === 0 ? (
                  <span className="font-mono text-emerald-400">
                    All buckets clear (auto-triggers at ≥8 trades with negative expectancy)
                  </span>
                ) : (
                  <div className="flex flex-wrap gap-1.5">
                    {intelligence.throttleRules.map((tr, i) => (
                      <span
                        key={`${tr.dimension}-${tr.bucket}-${i}`}
                        className={`px-2 py-0.5 rounded font-mono ${
                          tr.action === 'PAUSE'
                            ? 'bg-rose-500/20 text-rose-300 border border-rose-500/30'
                            : 'bg-amber-500/20 text-amber-300 border border-amber-500/30'
                        }`}
                      >
                        {tr.action}: {tr.reason}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* #2 Smart Money Accumulation + #5 PEAD & Event Guard + #3 F&O Option-Chain OI Wall Filter */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <div className="rounded-xl border border-nv-border bg-nv-surface p-4 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-xs font-bold text-nv-ink">
                  <Activity className="w-4 h-4 text-emerald-400" />
                  Smart Money Accumulation (#2)
                </div>
                <span className="text-[10px] font-mono text-nv-ink-muted">0–100 Institutional Score</span>
              </div>
              {intelligence.smartMoneyLeaders.length === 0 ? (
                <div className="text-[11px] text-nv-ink-muted">
                  No stocks scoring ≥55 institutional accumulation right now.
                </div>
              ) : (
                <div className="max-h-44 overflow-y-auto space-y-1.5 pr-1">
                  {intelligence.smartMoneyLeaders.map((sm) => (
                    <div
                      key={sm.ticker}
                      className="rounded-lg bg-nv-canvas border border-nv-border px-2.5 py-1.5 text-[11px] flex items-center justify-between gap-2"
                    >
                      <div>
                        <span className="font-mono font-bold text-nv-ink">{sm.ticker}</span>
                        <span className="text-nv-ink-muted ml-2 font-mono text-[10px]">
                          {sm.reasons.slice(0, 3).join(' · ') || sm.tier}
                        </span>
                      </div>
                      <span
                        className={`px-1.5 py-0.5 rounded font-mono font-bold text-[10px] ${
                          sm.tier === 'ACCUMULATION_LEADER'
                            ? 'bg-emerald-500/20 text-emerald-300'
                            : 'bg-sky-500/20 text-sky-300'
                        }`}
                      >
                        {sm.score}/100
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
            <div className="rounded-xl border border-nv-border bg-nv-surface p-4 space-y-2.5">
              <div className="flex items-center gap-1.5 text-xs font-bold text-nv-ink">
                <Sparkles className="w-4 h-4 text-amber-400" />
                PEAD Leaders &amp; Earnings Event Guard
              </div>
              <div className="space-y-1.5 text-[11px]">
                <div className="text-[10px] uppercase text-nv-ink-muted font-semibold">
                  Earnings Event Guard (Blocked within 2D)
                </div>
                {intelligence.eventBlockedTickers.length === 0 ? (
                  <div className="text-nv-ink-muted">No tickers blocked by upcoming earnings today.</div>
                ) : (
                  <div className="flex flex-wrap gap-1.5">
                    {intelligence.eventBlockedTickers.map((item) => (
                      <span
                        key={item.ticker}
                        title={item.reason}
                        className="px-2 py-0.5 rounded bg-rose-500/15 border border-rose-500/30 text-rose-300 font-mono"
                      >
                        {item.ticker} · {item.reason}
                      </span>
                    ))}
                  </div>
                )}
              </div>
              <div className="space-y-1.5 text-[11px] pt-1">
                <div className="text-[10px] uppercase text-nv-ink-muted font-semibold">
                  Post-Earnings Announcement Drift (PEAD) Leaders
                </div>
                {intelligence.peadLeaders.length === 0 ? (
                  <div className="text-nv-ink-muted">No active PEAD drift leaders detected in current scan.</div>
                ) : (
                  <div className="flex flex-wrap gap-1.5">
                    {intelligence.peadLeaders.map((p) => (
                      <span
                        key={p.ticker}
                        title={p.peadReason}
                        className="px-2 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 font-mono"
                      >
                        {p.ticker} · {p.peadReason}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            </div>

            <div className="rounded-xl border border-nv-border bg-nv-surface p-4 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-xs font-bold text-nv-ink">
                  <ShieldCheck className="w-4 h-4 text-sky-400" />
                  F&amp;O Option-Chain OI Wall Filter
                </div>
                <span className="text-[10px] font-mono text-nv-ink-muted">
                  Live Broker Option Chain Only
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <input
                  type="text"
                  value={oiCheckSymbol}
                  onChange={(e) => setOiCheckSymbol(e.target.value)}
                  placeholder="Symbol (e.g. RELIANCE)"
                  className="w-32 rounded-lg bg-nv-canvas border border-nv-border px-2.5 py-1.5 text-nv-ink uppercase font-mono text-xs"
                />
                <select
                  value={oiCheckSide}
                  onChange={(e) => setOiCheckSide(e.target.value as 'LONG' | 'SHORT')}
                  className="rounded-lg bg-nv-canvas border border-nv-border px-2 py-1.5 text-nv-ink text-xs"
                >
                  <option value="LONG">LONG</option>
                  <option value="SHORT">SHORT</option>
                </select>
                <button
                  type="button"
                  onClick={handleCheckOiWall}
                  disabled={oiCheckBusy}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-sky-500/20 border border-sky-500/40 text-sky-300 hover:bg-sky-500/30 font-semibold text-xs cursor-pointer"
                >
                  {oiCheckBusy ? 'Checking...' : 'Check OI Wall'}
                </button>
              </div>
              {oiWallError && (
                <div className="text-[11px] font-mono text-amber-300 bg-amber-500/10 border border-amber-500/30 rounded-lg p-2">
                  {oiWallError}
                </div>
              )}
              {oiWallResult && (
                <div className="rounded-lg bg-nv-canvas border border-nv-border p-2.5 text-[11px] font-mono space-y-1">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-bold text-nv-ink">
                      {oiWallResult.symbol} @ ₹{oiWallResult.spotPrice.toFixed(2)}
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded font-bold ${
                        oiWallResult.oiWallBlocked
                          ? 'bg-rose-500/20 text-rose-300'
                          : 'bg-emerald-500/20 text-emerald-300'
                      }`}
                    >
                      {oiWallResult.oiWallBlocked ? 'WALL BLOCKED' : 'CLEAR TO RUN'}
                    </span>
                  </div>
                  <div className="text-nv-ink-2">
                    Call Wall: {oiWallResult.callWallStrike ?? '—'} (
                    {oiWallResult.callWallDistPct !== null ? `${oiWallResult.callWallDistPct.toFixed(2)}%` : '—'}) ·
                    Put Wall: {oiWallResult.putWallStrike ?? '—'} (
                    {oiWallResult.putWallDistPct !== null ? `${oiWallResult.putWallDistPct.toFixed(2)}%` : '—'})
                    {oiWallResult.shortCoveringDetected ? ' · Short Covering ✓' : ''}
                  </div>
                  <div className="text-nv-ink-2">
                    PCR (OI): {oiWallResult.pcrOi !== null ? oiWallResult.pcrOi.toFixed(2) : '—'} · Net GEX:{' '}
                    {oiWallResult.netGexScore !== null ? `${oiWallResult.netGexScore >= 0 ? '+' : ''}${oiWallResult.netGexScore}` : '—'} (
                    {oiWallResult.gammaRegime})
                  </div>
                  <div className="text-nv-ink-muted font-sans">{oiWallResult.summary}</div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Risk Gate Audit Log & Live Order Book */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="rounded-xl border border-nv-border bg-nv-surface p-4 space-y-2">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5 text-xs font-bold text-nv-ink">
              <ShieldAlert className="w-4 h-4 text-sky-400" />
              Pre-Trade Risk Gate Audit Log ({auditLog.length})
            </div>
            <button
              type="button"
              onClick={() => void loadAlgoStatus()}
              className="text-[11px] text-sky-400 hover:underline cursor-pointer"
            >
              Refresh
            </button>
          </div>
          <div className="max-h-56 overflow-y-auto space-y-1.5">
            {auditLog.length === 0 ? (
              <div className="text-xs text-nv-ink-muted py-6 text-center">
                No automated order attempts recorded yet.
              </div>
            ) : (
              auditLog.map((a) => (
                <div
                  key={a.id}
                  className="rounded-lg border border-nv-border bg-nv-canvas px-3 py-2 text-[11px] flex items-center justify-between gap-2"
                >
                  <div>
                    <span className="font-bold text-nv-ink">
                      {a.symbol} • {a.side} {a.qty} ({a.productType})
                    </span>
                    <div className="text-nv-ink-muted">{a.reason}</div>
                  </div>
                  <span
                    className={`px-2 py-0.5 rounded font-bold shrink-0 ${
                      a.gateStatus === 'FILLED' || a.gateStatus === 'APPROVED'
                        ? 'bg-emerald-500/15 text-emerald-400'
                        : 'bg-rose-500/15 text-rose-400'
                    }`}
                  >
                    {a.gateStatus}
                  </span>
                </div>
              ))
            )}
          </div>
        </div>

        <div className="rounded-xl border border-nv-border bg-nv-surface p-4 space-y-2">
          <div className="text-xs font-bold text-nv-ink">
            Live Broker Order Book ({orderBook.length})
          </div>
          <div className="max-h-56 overflow-y-auto space-y-1.5">
            {orderBook.length === 0 ? (
              <div className="text-xs text-nv-ink-muted py-6 text-center">
                Click &ldquo;Sync Broker Order Book&rdquo; to inspect today&apos;s Upstox / Fyers orders.
              </div>
            ) : (
              orderBook.map((o) => (
                <div
                  key={o.orderId}
                  className="rounded-lg border border-nv-border bg-nv-canvas px-3 py-2 text-[11px] flex items-center justify-between gap-2"
                >
                  <div>
                    <span className="font-bold text-nv-ink">
                      {o.symbol} • {o.side} {o.qty} ({o.product})
                    </span>
                    <div className="text-nv-ink-muted font-mono">
                      ID: {o.orderId} • ₹{o.price.toFixed(2)}
                    </div>
                  </div>
                  <span className="px-2 py-0.5 rounded bg-sky-500/15 text-sky-400 font-semibold">
                    {o.status}
                  </span>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* Paper Trade Log & Daily Quant Analytics */}
      <PaperTradeAnalyticsPanel />
    </div>
  );
};
