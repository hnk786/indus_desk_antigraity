import React, { Suspense, lazy, useMemo, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  BookOpen,
  Briefcase,
  CalendarDays,
  ChevronDown,
  ChevronUp,
  Eye,
  Flame,
  Layers,
  LineChart as LineChartIcon,
  Plus,
  Rocket,
  Save,
  Send,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  PolarAngleAxis,
  PolarGrid,
  PolarRadiusAxis,
  Radar,
  RadarChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type {
  CalendarEvent,
  DeskAlert,
  FiiDiiSession,
  InstitutionalDeal,
  PortfolioHolding,
  PortfolioModel,
  Reg30Disclosure,
  SectorRotationItem,
  StockMfOwnership,
  StockRecord,
  TapeInstrument,
} from '../../types/market';
import type {
  ForwardDeploymentConfig,
  FyersRateLimitSnapshot,
  PendingForwardSignal,
  SkippedForwardSignalNotice,
  StrategyConfig,
  StrategyTradeRecord,
  UniverseScopeMode,
} from '../../types/strategy';
import type { BrokerConfig } from '../Modals/BrokerIntegrationModal';
import {
  computePortfolioAnalytics,
  formatInr,
  formatSignedPct,
} from '../../utils/analytics';
import { GradeBadge, SectorBadge } from '../ui/Badges';
import { QuantBacktesterPanel } from '../Portfolio/QuantBacktesterPanel';
const StrategyBacktestAndForwardPanel = lazy(() =>
  import('../Portfolio/StrategyBacktestAndForwardPanel').then((m) => ({
    default: m.StrategyBacktestAndForwardPanel,
  }))
);
const VgmBasketsPanel = lazy(() =>
  import('../Portfolio/VgmBasketsPanel').then((m) => ({ default: m.VgmBasketsPanel }))
);
import { PortfolioStageAlertPanel } from '../Portfolio/PortfolioStageAlertPanel';
import { TradeJournalPanel } from '../Portfolio/TradeJournalPanel';
const TelegramBotPanel = lazy(() =>
  import('../Portfolio/TelegramBotPanel').then((m) => ({ default: m.TelegramBotPanel }))
);
const AlgoControlCenter = lazy(() =>
  import('../Algo/AlgoControlCenter').then((m) => ({ default: m.AlgoControlCenter }))
);
import { StatementXrayPanel } from '../Portfolio/StatementXrayPanel';
import { computeUniverseStageAnalyses } from '../../utils/stageAnalysisEngine';
import type { JournalPrefillTrade } from '../Modals/QuickToolsModal';

interface PortfolioQuantViewProps {
  portfolio: PortfolioModel;
  stocks: StockRecord[];
  nifty50Level?: number;
  indiaVix?: number | null;
  tape?: TapeInstrument[];
  fiiDiiFlows?: FiiDiiSession[];
  commodities?: TapeInstrument[];
  calendars?: CalendarEvent[];
  deals?: InstitutionalDeal[];
  disclosures?: Reg30Disclosure[];
  sectors?: SectorRotationItem[];
  ownershipMap?: Record<string, StockMfOwnership>;
  alerts?: DeskAlert[];
  userEmail: string | null;
  onUpdatePortfolio: (next: PortfolioModel) => void;
  onSavePortfolio: (model: PortfolioModel) => Promise<void>;
  onInspectStock: (ticker: string) => void;
  onOpenChart?: (ticker: string, strategyId?: string) => void;
  onSendStrategyToChartsWatchlist?: (listName: string, tickers: string[], strategyId?: string) => void;
  watchlistTickers?: string[];
  deployments?: ForwardDeploymentConfig[];
  forwardTrades?: StrategyTradeRecord[];
  pinnedBacktestTrades?: StrategyTradeRecord[];
  isEvaluatingForward?: boolean;
  lastEvaluatedAtIso?: string | null;
  forwardError?: string | null;
  onDeployStrategy?: (opts: {
    strategyId: string;
    universeMode: UniverseScopeMode;
    customTickers?: string[];
    capitalPerTradeInr?: number;
    maxConcurrentPositions?: number;
    maxDailyLossPct?: number;
  }) => Promise<ForwardDeploymentConfig | null>;
  onToggleDeploymentStatus?: (deploymentId: string) => Promise<void>;
  onStopDeployment?: (deploymentId: string) => Promise<void>;
  onRemoveDeployment?: (deploymentId: string) => Promise<void>;
  onRunForwardTickNow?: () => Promise<unknown>;
  onPinBacktestTrades?: (trades: StrategyTradeRecord[]) => Promise<{ savedCount: number }>;
  brokerConfig?: BrokerConfig;
  onOpenBrokerModal?: () => void;
  customStrategies?: StrategyConfig[];
  pendingSignals?: PendingForwardSignal[];
  skippedEntries?: SkippedForwardSignalNotice[];
  fyersBudget?: FyersRateLimitSnapshot | null;
  squaringOffTradeId?: string | null;
  onSquareOffForwardTrade?: (tradeId: string) => Promise<boolean>;
  prefillJournalTrade?: JournalPrefillTrade | null;
  onConsumedJournalPrefill?: () => void;
  initialSubTab?: 'MONITOR' | 'ALGO_EXECUTION' | 'TELEGRAM_BOT' | null;
}

import { StrategyEnginePanel } from '../Portfolio/StrategyEnginePanel';
const PairTradingPanel = lazy(() =>
  import('../Portfolio/PairTradingPanel').then((m) => ({ default: m.PairTradingPanel }))
);
type PortfolioSubTab = 'MONITOR' | 'STATEMENT_XRAY' | 'STAGE_ALERTS' | 'JOURNAL' | 'BASKETS' | 'BACKTESTER' | 'PAIRS' | 'STRATEGIES' | 'STRATEGY_LAB' | 'ALGO_EXECUTION' | 'TELEGRAM_BOT';

type PortfolioGroupTab = 'HOLDINGS' | 'BASKETS_PAIRS' | 'JOURNAL' | 'STRATEGY_LAB' | 'ALGO' | 'TELEGRAM';
function getPortfolioGroup(tab: PortfolioSubTab): PortfolioGroupTab {
  if (tab === 'MONITOR' || tab === 'STATEMENT_XRAY' || tab === 'STAGE_ALERTS') return 'HOLDINGS';
  if (tab === 'BASKETS' || tab === 'PAIRS') return 'BASKETS_PAIRS';
  if (tab === 'JOURNAL') return 'JOURNAL';
  if (tab === 'STRATEGIES' || tab === 'STRATEGY_LAB' || tab === 'BACKTESTER') return 'STRATEGY_LAB';
  if (tab === 'ALGO_EXECUTION') return 'ALGO';
  return 'TELEGRAM';
}

interface CatalystFeedItem {
  id: string;
  ticker: string;
  scope: 'HOLDING' | 'WATCHLIST';
  kind: 'FORENSIC' | 'COMMODITY_HEADWIND' | 'CORP_ACTION';
  severity: 'CRITICAL' | 'WARNING' | 'INFO';
  badge: string;
  title: string;
  detail: string;
  meta: string;
}

function formatInrCompact(value: number): string {
  const abs = Math.abs(value);
  const sign = value < 0 ? '-' : '';
  if (abs >= 1e7) return `${sign}₹${(abs / 1e7).toFixed(2)} Cr`;
  if (abs >= 1e5) return `${sign}₹${(abs / 1e5).toFixed(2)}L`;
  return `${sign}₹${Math.round(abs).toLocaleString('en-IN')}`;
}

function recalculateWeights(
  holdings: PortfolioHolding[],
  stockMap: Map<string, StockRecord>
): PortfolioHolding[] {
  const values = holdings.map((h) => {
    const cmp = stockMap.get(h.ticker)?.cmp ?? h.avgCost;
    return Math.max(0, (h.quantity || 0) * cmp);
  });
  const totalVal = values.reduce((a, b) => a + b, 0);
  if (totalVal <= 0) return holdings;
  return holdings.map((h, i) => ({
    ...h,
    weightPct: Number(((values[i] / totalVal) * 100).toFixed(1)),
  }));
}

export const PortfolioQuantView: React.FC<PortfolioQuantViewProps> = ({
  portfolio,
  stocks,
  nifty50Level = 0,
  indiaVix = null,
  tape = [],
  fiiDiiFlows = [],
  commodities = [],
  calendars = [],
  deals = [],
  disclosures = [],
  sectors = [],
  ownershipMap = {},
  userEmail,
  onUpdatePortfolio,
  onSavePortfolio,
  onInspectStock,
  onOpenChart,
  onSendStrategyToChartsWatchlist,
  watchlistTickers = [],
  deployments = [],
  forwardTrades = [],
  pinnedBacktestTrades = [],
  isEvaluatingForward = false,
  lastEvaluatedAtIso = null,
  forwardError = null,
  onDeployStrategy = async () => null,
  onToggleDeploymentStatus = async () => {},
  onStopDeployment = async () => {},
  onRemoveDeployment = async () => {},
  onRunForwardTickNow = async () => null,
  onPinBacktestTrades = async () => ({ savedCount: 0 }),
  brokerConfig,
  onOpenBrokerModal,
  customStrategies = [],
  pendingSignals = [],
  skippedEntries = [],
  fyersBudget = null,
  squaringOffTradeId = null,
  onSquareOffForwardTrade,
  prefillJournalTrade = null,
  onConsumedJournalPrefill,
  initialSubTab = null,
}) => {
  const [subTab, setSubTab] = useState<PortfolioSubTab>(
    prefillJournalTrade ? 'JOURNAL' : initialSubTab ?? 'MONITOR'
  );
  React.useEffect(() => {
    if (prefillJournalTrade) {
      setSubTab('JOURNAL');
    } else if (initialSubTab) {
      setSubTab(initialSubTab);
    }
  }, [prefillJournalTrade, initialSubTab]);
  const [strategyLabSubView, setStrategyLabSubView] = useState<'BACKTESTER' | 'FORWARD_BOOK'>('BACKTESTER');
  const [strategyLabStrategyId, setStrategyLabStrategyId] = useState<string | null>(null);
  const [strategyLabJumpSeq, setStrategyLabJumpSeq] = useState(0);
  const [newTicker, setNewTicker] = useState('');
  const [newQty, setNewQty] = useState('100');
  const [newAvgCost, setNewAvgCost] = useState('');
  const [watchTicker, setWatchTicker] = useState('');
  const [catalystFilter, setCatalystFilter] = useState<
    'ALL' | 'FORENSIC' | 'COMMODITY_HEADWIND' | 'CORP_ACTION'
  >('ALL');
  const [saveNotice, setSaveNotice] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [isSyncingBroker, setIsSyncingBroker] = useState(false);
  const xrayStageMap = useMemo(() => {
    if (subTab !== 'STATEMENT_XRAY') return new Map();
    return computeUniverseStageAnalyses(stocks, {
      disclosures,
    });
  }, [subTab, stocks, disclosures]);
  const [showPortfolioCharts, setShowPortfolioCharts] = useState(true);
  const [pnlChartMetric, setPnlChartMetric] = useState<'pct' | 'inr'>('pct');

  const stockMap = useMemo(() => new Map(stocks.map((s) => [s.ticker, s])), [stocks]);
  const analytics = useMemo(
    () => computePortfolioAnalytics(portfolio.holdings, stocks),
    [portfolio.holdings, stocks]
  );

  const holdingsAttribution = useMemo(() => {
    const items = portfolio.holdings
      .map((h) => {
        const s = stockMap.get(h.ticker);
        if (!s) return null;
        const qty = h.quantity || 100;
        const invested = qty * h.avgCost;
        const mktVal = qty * s.cmp;
        const pnlInr = mktVal - invested;
        const pnlPct = invested > 0 ? (pnlInr / invested) * 100 : 0;
        const wtPct =
          analytics.currentValueInr > 0
            ? (mktVal / analytics.currentValueInr) * 100
            : h.weightPct;
        return {
          ticker: s.ticker,
          name: s.name,
          wtPct: Number(wtPct.toFixed(1)),
          pnlPct: Number(pnlPct.toFixed(1)),
          pnlInr: Math.round(pnlInr),
          pnlLakhs: Number((pnlInr / 100000).toFixed(2)),
          vgmGrade: s.vgmGrade,
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);

    return items.sort((a, b) =>
      pnlChartMetric === 'pct' ? b.pnlPct - a.pnlPct : b.pnlInr - a.pnlInr
    );
  }, [portfolio.holdings, stockMap, analytics.currentValueInr, pnlChartMetric]);

  const factorRadarData = useMemo(() => {
    let totalVal = 0;
    let vSum = 0;
    let gSum = 0;
    let mSum = 0;
    let qSum = 0;
    let lowVolSum = 0;

    for (const h of portfolio.holdings) {
      const s = stockMap.get(h.ticker);
      if (!s) continue;
      const val = Math.max(0, (h.quantity || 100) * s.cmp);
      totalVal += val;
      vSum += val * (s.vgmBreakdown?.valuePercentile ?? 50);
      gSum += val * (s.vgmBreakdown?.growthPercentile ?? 50);
      mSum += val * (s.vgmBreakdown?.momentumPercentile ?? 50);
      const roeScore = Math.max(0, Math.min(100, s.roePct * 3.2));
      qSum += val * roeScore;
      const stabilityScore = Math.max(15, Math.min(95, (1.6 - (s.beta || 1)) * 75));
      lowVolSum += val * stabilityScore;
    }

    if (totalVal <= 0) {
      return [
        { axis: 'Value', portfolio: 50, benchmark: 50 },
        { axis: 'Growth', portfolio: 50, benchmark: 50 },
        { axis: 'Momentum', portfolio: 50, benchmark: 50 },
        { axis: 'ROE Quality', portfolio: 50, benchmark: 50 },
        { axis: 'Low-Beta', portfolio: 50, benchmark: 50 },
      ];
    }

    return [
      { axis: 'Value', portfolio: Math.round(vSum / totalVal), benchmark: 50 },
      { axis: 'Growth', portfolio: Math.round(gSum / totalVal), benchmark: 50 },
      { axis: 'Momentum', portfolio: Math.round(mSum / totalVal), benchmark: 50 },
      { axis: 'ROE Quality', portfolio: Math.round(qSum / totalVal), benchmark: 50 },
      { axis: 'Low-Beta', portfolio: Math.round(lowVolSum / totalVal), benchmark: 50 },
    ];
  }, [portfolio.holdings, stockMap]);

  const watchlist = portfolio.watchlist ?? [];

  const availableStocks = useMemo(
    () => stocks.filter((s) => !portfolio.holdings.some((h) => h.ticker === s.ticker)),
    [stocks, portfolio.holdings]
  );

  const availableWatchlistStocks = useMemo(
    () =>
      stocks.filter(
        (s) =>
          !watchlist.includes(s.ticker) &&
          !portfolio.holdings.some((h) => h.ticker === s.ticker)
      ),
    [stocks, watchlist, portfolio.holdings]
  );

  // Live Portfolio Risk & Catalyst Feed (Forensic Red Flags + Commodity Headwinds + Upcoming Corporate Actions)
  const catalystFeed = useMemo<CatalystFeedItem[]>(() => {
    const items: CatalystFeedItem[] = [];
    const heldSet = new Set(portfolio.holdings.map((h) => h.ticker));
    const watchedSet = new Set(watchlist);
    const trackedTickers = Array.from(new Set([...heldSet, ...watchedSet]));

    // 1. Active Forensic Red Flags
    for (const ticker of trackedTickers) {
      const s = stockMap.get(ticker);
      if (!s?.forensicProfile?.activeRedFlags.length) continue;
      for (const flag of s.forensicProfile.activeRedFlags) {
        items.push({
          id: `for_${ticker}_${flag.code}`,
          ticker,
          scope: heldSet.has(ticker) ? 'HOLDING' : 'WATCHLIST',
          kind: 'FORENSIC',
          severity: flag.severity,
          badge: 'FORENSIC FLAG',
          title: `${ticker} · ${flag.label}`,
          detail: flag.detail,
          meta: s.forensicProfile.beneish
            ? `M-Score ${s.forensicProfile.beneish.score.toFixed(2)}`
            : 'Governance Check',
        });
      }
    }

    // 2. Active Commodity Headwinds affecting held/watched stocks
    for (const comm of commodities) {
      if (!Array.isArray(comm.marginSensitivities)) continue;
      for (const sens of comm.marginSensitivities) {
        if (sens.direction !== 'HEADWIND') continue;
        if (!heldSet.has(sens.ticker) && !watchedSet.has(sens.ticker)) continue;
        // Surface material headwinds (or elevated commodity prices)
        items.push({
          id: `comm_${comm.id}_${sens.ticker}`,
          ticker: sens.ticker,
          scope: heldSet.has(sens.ticker) ? 'HOLDING' : 'WATCHLIST',
          kind: 'COMMODITY_HEADWIND',
          severity: comm.trendSignal === 'BULLISH BREAKOUT' ? 'CRITICAL' : 'WARNING',
          badge: 'COMMODITY HEADWIND',
          title: `${sens.ticker} exposed to ${comm.label} (${comm.change1mPct >= 0 ? '+' : ''}${comm.change1mPct.toFixed(1)}% 1M)`,
          detail: sens.transmissionChannel,
          meta: `${sens.ebitdaBpsPer5PctMove} bps EBITDA / 5% move`,
        });
      }
    }

    // 3. Upcoming Corporate Actions affecting held/watched stocks
    for (const ev of calendars) {
      if (ev.category !== 'CORP_ACTION' || !ev.ticker) continue;
      if (!heldSet.has(ev.ticker) && !watchedSet.has(ev.ticker)) continue;
      items.push({
        id: `corp_${ev.id}`,
        ticker: ev.ticker,
        scope: heldSet.has(ev.ticker) ? 'HOLDING' : 'WATCHLIST',
        kind: 'CORP_ACTION',
        severity: 'INFO',
        badge: ev.corporateActionType ?? 'CORP ACTION',
        title: `${ev.ticker} · ${ev.termsOrRatio ?? ev.title}`,
        detail: `${ev.title} — Ex-Date ${ev.exDate ?? ev.date} (Record ${ev.recordDate ?? ev.date})`,
        meta:
          typeof ev.daysToEx === 'number'
            ? ev.daysToEx >= 0
              ? `T-${ev.daysToEx}d`
              : `Ex passed`
            : ev.date,
      });
    }

    // Sort: Forensic Red Flags first, then Commodity Headwinds, then Corporate Actions; holdings before watchlist
    const kindRank = { FORENSIC: 0, COMMODITY_HEADWIND: 1, CORP_ACTION: 2 };
    const sevRank = { CRITICAL: 0, WARNING: 1, INFO: 2 };
    return items.sort((a, b) => {
      if (kindRank[a.kind] !== kindRank[b.kind]) {
        return kindRank[a.kind] - kindRank[b.kind];
      }
      if (a.scope !== b.scope) return a.scope === 'HOLDING' ? -1 : 1;
      if (sevRank[a.severity] !== sevRank[b.severity]) {
        return sevRank[a.severity] - sevRank[b.severity];
      }
      return a.ticker.localeCompare(b.ticker);
    });
  }, [portfolio.holdings, watchlist, stockMap, commodities, calendars]);

  const visibleCatalystFeed = useMemo(
    () =>
      catalystFilter === 'ALL'
        ? catalystFeed
        : catalystFeed.filter((item) => item.kind === catalystFilter),
    [catalystFeed, catalystFilter]
  );

  const handleSelectNewTicker = (ticker: string) => {
    setNewTicker(ticker);
    const s = stockMap.get(ticker);
    if (s) {
      setNewAvgCost(String(Math.round(s.cmp * 0.94)));
    } else {
      setNewAvgCost('');
    }
  };

  const handleHoldingFieldChange = (
    ticker: string,
    field: 'quantity' | 'avgCost',
    rawVal: number
  ) => {
    const safeVal = Math.max(field === 'quantity' ? 1 : 0.5, Number.isFinite(rawVal) ? rawVal : 1);
    const nextHoldings = recalculateWeights(
      portfolio.holdings.map((h) =>
        h.ticker === ticker ? { ...h, [field]: safeVal } : h
      ),
      stockMap
    );
    onUpdatePortfolio({
      ...portfolio,
      holdings: nextHoldings,
      updatedAtIso: new Date().toISOString(),
    });
  };

  const handleRemove = (ticker: string) => {
    const nextHoldings = recalculateWeights(
      portfolio.holdings.filter((h) => h.ticker !== ticker),
      stockMap
    );
    onUpdatePortfolio({
      ...portfolio,
      holdings: nextHoldings,
      updatedAtIso: new Date().toISOString(),
    });
  };

  const handleAddPosition = (e: React.FormEvent) => {
    e.preventDefault();
    const s = stockMap.get(newTicker);
    const qty = Math.max(1, Math.round(Number(newQty)));
    const cost = Number(newAvgCost) > 0 ? Number(newAvgCost) : Math.round((s?.cmp ?? 100) * 0.94);
    if (!s || !Number.isFinite(qty) || qty <= 0) return;

    const nextHoldings = recalculateWeights(
      [
        ...portfolio.holdings,
        {
          ticker: s.ticker,
          quantity: qty,
          weightPct: 5,
          avgCost: cost,
          buyDateIso: new Date().toISOString().slice(0, 10),
        },
      ],
      stockMap
    );
    onUpdatePortfolio({
      ...portfolio,
      holdings: nextHoldings,
      watchlist: watchlist.filter((t) => t !== s.ticker),
      updatedAtIso: new Date().toISOString(),
    });
    setNewTicker('');
    setNewQty('100');
    setNewAvgCost('');
  };

  const handleAddWatchlist = (e: React.FormEvent) => {
    e.preventDefault();
    if (!watchTicker || watchlist.includes(watchTicker)) return;
    onUpdatePortfolio({
      ...portfolio,
      watchlist: [...watchlist, watchTicker],
      updatedAtIso: new Date().toISOString(),
    });
    setWatchTicker('');
  };

  const handleRemoveWatchlist = (ticker: string) => {
    onUpdatePortfolio({
      ...portfolio,
      watchlist: watchlist.filter((t) => t !== ticker),
      updatedAtIso: new Date().toISOString(),
    });
  };

  const handleSyncFromBroker = async () => {
    const brokerId = brokerConfig?.brokerId;
    if (
      !brokerId ||
      (brokerId !== 'UPSTOX' && brokerId !== 'FYERS' && brokerId !== 'FIVEPAISA') ||
      !brokerConfig.accessToken
    ) {
      setSaveNotice('Connect Upstox, Fyers, or 5paisa with a valid access token in Broker Settings first.');
      onOpenBrokerModal?.();
      return;
    }
    setIsSyncingBroker(true);
    setSaveNotice(null);
    try {
      const endpoint =
        brokerId === 'UPSTOX'
          ? '/api/broker/upstox/portfolio'
          : brokerId === 'FIVEPAISA'
          ? '/api/broker/5paisa/portfolio'
          : '/api/broker/fyers/portfolio';
      const payload =
        brokerId === 'UPSTOX'
          ? { accessToken: brokerConfig.accessToken }
          : brokerId === 'FIVEPAISA'
          ? {
              appKey: brokerConfig.apiKey,
              clientCode: brokerConfig.clientId,
              accessToken: brokerConfig.accessToken,
            }
          : { appId: brokerConfig.apiKey, accessToken: brokerConfig.accessToken };
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        error?: string;
        items?: Array<{ ticker: string; qty: number; avgPrice: number; ltp: number }>;
      };
      if (!res.ok || !json.ok) {
        setSaveNotice(json.error || `Failed to sync holdings from ${brokerId}.`);
        return;
      }
      const rawItems = (json.items ?? []).filter((item) => Math.abs(item.qty) > 0);
      const totalNotional = rawItems.reduce(
        (sum, it) => sum + Math.abs(it.qty) * (it.avgPrice > 0 ? it.avgPrice : it.ltp),
        0
      );
      const synced: PortfolioHolding[] = rawItems.map((item) => {
        const avgCost = item.avgPrice > 0 ? item.avgPrice : item.ltp;
        const notional = Math.abs(item.qty) * avgCost;
        return {
          ticker: item.ticker,
          quantity: Math.abs(item.qty),
          avgCost,
          weightPct: totalNotional > 0 ? Number(((notional / totalNotional) * 100).toFixed(2)) : 0,
        };
      });
      if (synced.length === 0) {
        setSaveNotice(`Connected to ${brokerId}, but no open holdings/positions were returned.`);
        return;
      }
      onUpdatePortfolio({
        ...portfolio,
        holdings: synced,
        updatedAtIso: new Date().toISOString(),
      });
      setSaveNotice(`Synced ${synced.length} live holdings/positions from ${brokerId}.`);
    } catch (err) {
      setSaveNotice(err instanceof Error ? err.message : 'Broker portfolio sync failed.');
    } finally {
      setIsSyncingBroker(false);
    }
  };

  const handleSave = async () => {
    setIsSaving(true);
    setSaveNotice(null);
    try {
      await onSavePortfolio(portfolio);
      setSaveNotice(
        userEmail
          ? 'Portfolio, watchlist & saved screens synced to Firestore (user_portfolios).'
          : 'Portfolio updated in local session. Sign in with Google to persist to Firestore.'
      );
    } catch (err) {
      setSaveNotice(err instanceof Error ? err.message : 'Save failed.');
    } finally {
      setIsSaving(false);
    }
  };

  const forensicCount = catalystFeed.filter((c) => c.kind === 'FORENSIC').length;
  const headwindCount = catalystFeed.filter((c) => c.kind === 'COMMODITY_HEADWIND').length;
  const corpCount = catalystFeed.filter((c) => c.kind === 'CORP_ACTION').length;

  const activeGroup = getPortfolioGroup(subTab);
  const activeDeployCount = deployments.filter((d) => d.status === 'ACTIVE').length;

  return (
    <div className="space-y-2" data-testid="portfolio-view">
      {/* Streamlined 6-Tab Navigation (grouped with secondary pills below) */}
      <div className="bg-nv-surface border border-nv-border rounded-lg p-2.5 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              data-testid="portfolio-tab-monitor"
              onClick={() => setSubTab('MONITOR')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded border transition-colors cursor-pointer whitespace-nowrap ${
                activeGroup === 'HOLDINGS'
                  ? 'bg-nv-accent/15 text-nv-accent border-nv-accent/40 font-semibold'
                  : 'bg-nv-canvas text-nv-ink-muted hover:text-nv-ink border-nv-border'
              }`}
            >
              <Briefcase className="w-3.5 h-3.5" />
              Holdings &amp; X-Ray ({portfolio.holdings.length})
            </button>
            <button
              type="button"
              data-testid="portfolio-tab-baskets"
              onClick={() => setSubTab(activeGroup === 'BASKETS_PAIRS' ? subTab : 'BASKETS')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded border transition-colors cursor-pointer whitespace-nowrap ${
                activeGroup === 'BASKETS_PAIRS'
                  ? 'bg-nv-accent/15 text-nv-accent border-nv-accent/40 font-semibold'
                  : 'bg-nv-canvas text-nv-ink-muted hover:text-nv-ink border-nv-border'
              }`}
            >
              <Layers className="w-3.5 h-3.5" />
              Baskets &amp; Pairs
            </button>
            <button
              type="button"
              data-testid="portfolio-tab-journal"
              onClick={() => setSubTab('JOURNAL')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded border transition-colors cursor-pointer whitespace-nowrap ${
                activeGroup === 'JOURNAL'
                  ? 'bg-nv-accent/15 text-nv-accent border-nv-accent/40 font-semibold'
                  : 'bg-nv-canvas text-nv-ink-muted hover:text-nv-ink border-nv-border'
              }`}
            >
              <BookOpen className="w-3.5 h-3.5" />
              Journal
            </button>
            <button
              type="button"
              data-testid="portfolio-tab-strategies"
              onClick={() => setSubTab(activeGroup === 'STRATEGY_LAB' ? subTab : 'STRATEGIES')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded border transition-colors cursor-pointer whitespace-nowrap ${
                activeGroup === 'STRATEGY_LAB'
                  ? 'bg-nv-accent/15 text-nv-accent border-nv-accent/40 font-semibold'
                  : 'bg-nv-canvas text-nv-ink-muted hover:text-nv-ink border-nv-border'
              }`}
            >
              <LineChartIcon className="w-3.5 h-3.5" />
              Strategy Lab
              {activeDeployCount > 0 && (
                <span className="num text-[11px] font-bold text-nv-positive">({activeDeployCount} Live)</span>
              )}
            </button>
            <button
              type="button"
              data-testid="portfolio-tab-algo-execution"
              onClick={() => setSubTab('ALGO_EXECUTION')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded border transition-colors cursor-pointer whitespace-nowrap ${
                activeGroup === 'ALGO'
                  ? 'bg-emerald-500/15 text-emerald-400 border-emerald-500/40 font-semibold'
                  : 'bg-nv-canvas text-nv-ink-muted hover:text-nv-ink border-nv-border'
              }`}
            >
              <Zap className="w-3.5 h-3.5" />
              Algo &amp; Auto-Pilot
            </button>
            <button
              type="button"
              data-testid="portfolio-tab-telegram-bot"
              onClick={() => setSubTab('TELEGRAM_BOT')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded border transition-colors cursor-pointer whitespace-nowrap ${
                activeGroup === 'TELEGRAM'
                  ? 'bg-nv-accent/15 text-nv-accent border-nv-accent/40 font-semibold'
                  : 'bg-nv-canvas text-nv-ink-muted hover:text-nv-ink border-nv-border'
              }`}
            >
              <Send className="w-3.5 h-3.5" />
              Telegram Bot
            </button>
          </div>

          <div className="flex items-center gap-2 text-[11px] text-nv-ink-muted">
            <button
              type="button"
              onClick={handleSyncFromBroker}
              disabled={isSyncingBroker}
              title="Import live Demat holdings & positions from connected Upstox/Fyers broker"
              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold rounded border border-sky-400/40 bg-sky-500/10 text-sky-400 hover:bg-sky-500/20 transition-colors cursor-pointer disabled:opacity-50"
            >
              <Zap className="w-3 h-3" />
              {isSyncingBroker ? 'Syncing...' : 'Sync Broker'}
            </button>
            <span className="num hidden sm:inline">
              Benchmark: <strong className="text-nv-ink">{subTab === 'BASKETS' ? 'NIFTY 50 (^NSEI)' : portfolio.benchmark}</strong>
            </span>
          </div>
        </div>

        {/* Secondary pills for grouped tabs */}
        {activeGroup === 'HOLDINGS' && (
          <div className="flex flex-wrap items-center gap-1 pt-1.5 border-t border-nv-border/60">
            {[
              { id: 'MONITOR' as const, label: 'Monitor', testId: 'portfolio-subtab-monitor' },
              { id: 'STATEMENT_XRAY' as const, label: 'Statement X-Ray (.XLSX/.CSV)', testId: 'portfolio-tab-statement-xray' },
              { id: 'STAGE_ALERTS' as const, label: 'Stage Health & Alerts', testId: 'portfolio-tab-stage-alerts' },
            ].map((p) => (
              <button
                key={p.id}
                type="button"
                data-testid={p.testId}
                onClick={() => setSubTab(p.id)}
                className={`px-2.5 py-1 rounded text-[11px] font-medium cursor-pointer border ${
                  subTab === p.id
                    ? 'bg-sky-500/15 text-sky-400 border-sky-400/40'
                    : 'bg-nv-canvas text-nv-ink-muted border-transparent hover:text-nv-ink'
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>
        )}

        {activeGroup === 'BASKETS_PAIRS' && (
          <div className="flex flex-wrap items-center gap-1 pt-1.5 border-t border-nv-border/60">
            {[
              { id: 'BASKETS' as const, label: 'VGM Baskets', testId: 'portfolio-subtab-baskets' },
              { id: 'PAIRS' as const, label: 'Pair Trading', testId: 'portfolio-tab-pairs' },
            ].map((p) => (
              <button
                key={p.id}
                type="button"
                data-testid={p.testId}
                onClick={() => setSubTab(p.id)}
                className={`px-2.5 py-1 rounded text-[11px] font-medium cursor-pointer border ${
                  subTab === p.id
                    ? 'bg-sky-500/15 text-sky-400 border-sky-400/40'
                    : 'bg-nv-canvas text-nv-ink-muted border-transparent hover:text-nv-ink'
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>
        )}

        {activeGroup === 'STRATEGY_LAB' && (
          <div className="flex flex-wrap items-center gap-1 pt-1.5 border-t border-nv-border/60">
            {[
              { id: 'STRATEGIES' as const, label: '20-Strategy Engine', testId: 'portfolio-subtab-strategies' },
              { id: 'STRATEGY_LAB' as const, label: 'Forward Book', testId: 'portfolio-tab-strategy-lab' },
              { id: 'BACKTESTER' as const, label: 'Quant Backtester', testId: 'portfolio-tab-backtester' },
            ].map((p) => (
              <button
                key={p.id}
                type="button"
                data-testid={p.testId}
                onClick={() => setSubTab(p.id)}
                className={`px-2.5 py-1 rounded text-[11px] font-medium cursor-pointer border ${
                  subTab === p.id
                    ? 'bg-sky-500/15 text-sky-400 border-sky-400/40'
                    : 'bg-nv-canvas text-nv-ink-muted border-transparent hover:text-nv-ink'
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>
        )}
      </div>

      <Suspense
        fallback={
          <div className="bg-nv-surface border border-nv-border rounded-lg p-8 text-center text-xs text-nv-ink-muted">
            Loading module...
          </div>
        }
      >

      {subTab === 'STAGE_ALERTS' ? (
        <PortfolioStageAlertPanel
          holdings={portfolio.holdings}
          watchlistTickers={watchlist}
          stocks={stocks}
          tape={tape}
          fiiDiiFlows={fiiDiiFlows}
          indiaVix={indiaVix}
          disclosures={disclosures}
          ownershipMap={ownershipMap}
          onInspectStock={onInspectStock}
          onOpenChart={onOpenChart}
        />
      ) : subTab === 'JOURNAL' ? (
        <TradeJournalPanel
          stocks={stocks}
          prefillTrade={prefillJournalTrade}
          onConsumedPrefill={onConsumedJournalPrefill}
          onInspectStock={onInspectStock}
        />
      ) : subTab === 'BASKETS' ? (
        <VgmBasketsPanel
          stocks={stocks}
          nifty50Level={nifty50Level}
          userEmail={userEmail}
          onInspectStock={onInspectStock}
          onOpenChart={onOpenChart}
        />
      ) : subTab === 'BACKTESTER' ? (
        <QuantBacktesterPanel stocks={stocks} onInspectStock={onInspectStock} />
      ) : subTab === 'STRATEGIES' ? (
        <StrategyEnginePanel
          stocks={stocks}
          nifty50Level={nifty50Level}
          indiaVix={indiaVix}
          calendars={calendars}
          deals={deals}
          disclosures={disclosures}
          sectors={sectors}
          ownershipMap={ownershipMap}
          onInspectStock={onInspectStock}
          onOpenChart={onOpenChart}
          onSendMatchesToWatchlist={onSendStrategyToChartsWatchlist}
          onOpenBacktestTab={(strategyId) => {
            setStrategyLabStrategyId(strategyId);
            setStrategyLabSubView('BACKTESTER');
            setStrategyLabJumpSeq((n) => n + 1);
            setSubTab('STRATEGY_LAB');
          }}
          onDeployForward={(strategyId) => {
            void onDeployStrategy({
              strategyId,
              universeMode: 'NIFTY_500',
            });
            setStrategyLabStrategyId(strategyId);
            setStrategyLabSubView('FORWARD_BOOK');
            setStrategyLabJumpSeq((n) => n + 1);
            setSubTab('STRATEGY_LAB');
          }}
        />
      ) : subTab === 'STRATEGY_LAB' ? (
        <StrategyBacktestAndForwardPanel
          initialSubView={strategyLabSubView}
          initialSelectedStrategyId={strategyLabStrategyId}
          subViewJumpSeq={strategyLabJumpSeq}
          stocks={stocks}
          watchlistTickers={watchlistTickers}
          userEmail={userEmail}
          deployments={deployments}
          forwardTrades={forwardTrades}
          pinnedBacktestTrades={pinnedBacktestTrades}
          isEvaluatingForward={isEvaluatingForward}
          lastEvaluatedAtIso={lastEvaluatedAtIso}
          forwardError={forwardError}
          onDeployStrategy={onDeployStrategy}
          onToggleDeploymentStatus={onToggleDeploymentStatus}
          onStopDeployment={onStopDeployment}
          onRemoveDeployment={onRemoveDeployment}
          onRunForwardTickNow={onRunForwardTickNow}
          onPinBacktestTrades={onPinBacktestTrades}
          onOpenChart={onOpenChart}
          brokerConfig={brokerConfig}
          onOpenBrokerModal={onOpenBrokerModal}
          customStrategies={customStrategies}
          pendingSignals={pendingSignals}
          skippedEntries={skippedEntries}
          fyersBudget={fyersBudget}
          squaringOffTradeId={squaringOffTradeId}
          onSquareOffForwardTrade={onSquareOffForwardTrade}
        />
      ) : subTab === 'STATEMENT_XRAY' ? (
        <StatementXrayPanel
          stocks={stocks}
          stageMap={xrayStageMap}
          portfolio={portfolio}
          onImportToPortfolio={onUpdatePortfolio}
          onInspectStock={onInspectStock}
          onOpenChart={onOpenChart}
        />
      ) : subTab === 'PAIRS' ? (
        <PairTradingPanel />
      ) : subTab === 'ALGO_EXECUTION' ? (
        <AlgoControlCenter
          brokerConfig={brokerConfig}
          onOpenBrokerModal={onOpenBrokerModal}
        />
      ) : subTab === 'TELEGRAM_BOT' ? (
        <TelegramBotPanel
          deployments={deployments}
          forwardTrades={forwardTrades}
          customStrategies={customStrategies}
          userEmail={userEmail}
        />
      ) : (
        <>
          {/* Top 6 Institutional Portfolio KPI Cards */}
          <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
            <div className="bg-nv-surface border border-nv-border rounded-lg p-3">
              <div className="text-[11px] text-nv-ink-muted">Total Invested</div>
              <div className="num text-base font-bold text-nv-ink mt-1">
                {formatInrCompact(analytics.totalInvestedInr)}
              </div>
              <div className="num text-[11px] text-nv-ink-subtle mt-0.5">
                {portfolio.holdings.length} Active Positions
              </div>
            </div>

            <div className="bg-nv-surface border border-nv-border rounded-lg p-3">
              <div className="text-[11px] text-nv-ink-muted">Current Value</div>
              <div className="num text-base font-bold text-nv-ink mt-1">
                {formatInrCompact(analytics.currentValueInr)}
              </div>
              <div
                className={`num text-[11px] mt-0.5 ${
                  analytics.weightedReturn1dPct >= 0 ? 'text-nv-positive' : 'text-nv-negative'
                }`}
              >
                1D: {formatSignedPct(analytics.weightedReturn1dPct)}
              </div>
            </div>

            <div className="bg-nv-surface border border-nv-border rounded-lg p-3">
              <div className="text-[11px] text-nv-ink-muted">Unrealized P&amp;L</div>
              <div
                className={`num text-base font-bold mt-1 ${
                  analytics.unrealizedPnlInr >= 0 ? 'text-nv-positive' : 'text-nv-negative'
                }`}
              >
                {analytics.unrealizedPnlInr >= 0 ? '+' : ''}
                {formatInrCompact(analytics.unrealizedPnlInr)}
              </div>
              <div
                className={`num text-[11px] font-semibold mt-0.5 ${
                  analytics.unrealizedPnlPct >= 0 ? 'text-nv-positive' : 'text-nv-negative'
                }`}
              >
                {formatSignedPct(analytics.unrealizedPnlPct, 2)}
              </div>
            </div>

            <div className="bg-nv-surface border border-nv-border rounded-lg p-3">
              <div className="text-[11px] text-nv-ink-muted">Portfolio XIRR</div>
              <div
                className={`num text-base font-bold mt-1 ${
                  analytics.portfolioXirrPct >= 0 ? 'text-nv-positive' : 'text-nv-negative'
                }`}
              >
                {formatSignedPct(analytics.portfolioXirrPct, 2)}
              </div>
              <div className="num text-[11px] text-nv-ink-subtle mt-0.5">
                Annualized Money-Weighted
              </div>
            </div>

            <div className="bg-nv-surface border border-nv-border rounded-lg p-3">
              <div className="text-[11px] text-nv-ink-muted">Weighted VGM Grade</div>
              <div className="mt-1 flex items-center gap-2">
                <GradeBadge grade={analytics.weightedVgmGrade} emphasis />
                <span className="num text-base font-bold text-nv-accent">
                  {analytics.weightedVgmScore}/100
                </span>
              </div>
              <div className="num text-[11px] text-nv-ink-subtle mt-0.5">
                Wtd P/E {analytics.weightedFwdPe.toFixed(1)}x · ROE {analytics.weightedRoePct.toFixed(0)}%
              </div>
            </div>

            <div className="bg-nv-surface border border-nv-border rounded-lg p-3">
              <div className="text-[11px] text-nv-ink-muted">Beta · Sharpe</div>
              <div className="num text-base font-bold text-nv-info mt-1">
                {analytics.portfolioBeta.toFixed(2)} · {analytics.estimatedSharpe.toFixed(2)}
              </div>
              <div className="num text-[11px] text-nv-negative mt-0.5">
                95% VaR DD: {analytics.maxDrawdownEstPct.toFixed(1)}%
              </div>
            </div>
          </div>

          {/* Portfolio Visual Analytics Strip: P&L Attribution & Weighted Factor Exposure */}
          {portfolio.holdings.length > 0 && (
            <div className="bg-nv-surface border border-nv-border rounded-lg overflow-hidden">
              <div className="px-4 py-2 border-b border-nv-border bg-nv-chrome flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <BarChart3 className="w-3.5 h-3.5 text-nv-accent" />
                  <h2 className="text-xs font-semibold text-nv-ink font-display">
                    Portfolio Return Attribution &amp; Factor DNA
                  </h2>
                  <span className="text-[11px] text-nv-ink-subtle hidden sm:inline">
                    Click any position bar to inspect dossier
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  {showPortfolioCharts && (
                    <div className="inline-flex rounded bg-nv-canvas border border-nv-border p-0.5 text-[11px] font-mono">
                      <button
                        type="button"
                        onClick={() => setPnlChartMetric('pct')}
                        className={`px-2 py-0.5 rounded cursor-pointer transition-colors ${
                          pnlChartMetric === 'pct'
                            ? 'bg-nv-accent/15 text-nv-accent font-semibold'
                            : 'text-nv-ink-muted hover:text-nv-ink'
                        }`}
                      >
                        Return %
                      </button>
                      <button
                        type="button"
                        onClick={() => setPnlChartMetric('inr')}
                        className={`px-2 py-0.5 rounded cursor-pointer transition-colors ${
                          pnlChartMetric === 'inr'
                            ? 'bg-nv-accent/15 text-nv-accent font-semibold'
                            : 'text-nv-ink-muted hover:text-nv-ink'
                        }`}
                      >
                        P&amp;L ₹ Lakhs
                      </button>
                    </div>
                  )}
                  <button
                    type="button"
                    onClick={() => setShowPortfolioCharts((v) => !v)}
                    className="inline-flex items-center gap-1 px-2 py-1 text-[11px] text-nv-ink-muted hover:text-nv-ink bg-nv-canvas border border-nv-border rounded cursor-pointer"
                  >
                    {showPortfolioCharts ? (
                      <>
                        <ChevronUp className="w-3 h-3" /> Hide Charts
                      </>
                    ) : (
                      <>
                        <ChevronDown className="w-3 h-3" /> Show Charts
                      </>
                    )}
                  </button>
                </div>
              </div>

              {showPortfolioCharts && (
                <div className="p-3.5 grid grid-cols-1 xl:grid-cols-12 gap-3.5 items-stretch">
                  {/* Left 8 cols: Holdings P&L Attribution */}
                  <div className="xl:col-span-8 bg-nv-canvas border border-nv-border rounded-md p-3 flex flex-col">
                    <div className="flex items-center justify-between mb-2">
                      <span className="text-[11px] font-medium text-nv-ink-2">
                        Holdings Unrealized {pnlChartMetric === 'pct' ? 'Return (%)' : 'P&L Attribution (₹ Lakhs)'}
                      </span>
                      <div className="flex items-center gap-3 text-[11px] text-nv-ink-muted">
                        <span className="inline-flex items-center gap-1">
                          <span className="w-2 h-2 rounded-sm bg-nv-positive inline-block" /> Gain
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <span className="w-2 h-2 rounded-sm bg-nv-negative inline-block" /> Loss
                        </span>
                      </div>
                    </div>
                    <div className="h-[210px] w-full">
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart
                          data={holdingsAttribution}
                          margin={{ top: 8, right: 12, left: -8, bottom: 8 }}
                        >
                          <CartesianGrid strokeDasharray="3 3" stroke="var(--nv-chart-grid)" vertical={false} />
                          <XAxis
                            dataKey="ticker"
                            tick={{ fill: 'var(--nv-chart-axis)', fontSize: 10, fontFamily: 'JetBrains Mono, monospace' }}
                            axisLine={{ stroke: 'var(--nv-chart-grid)' }}
                            tickLine={false}
                            interval={0}
                          />
                          <YAxis
                            tick={{ fill: 'var(--nv-chart-axis)', fontSize: 10, fontFamily: 'JetBrains Mono, monospace' }}
                            tickFormatter={(v) => (pnlChartMetric === 'pct' ? `${v}%` : `₹${v}L`)}
                            axisLine={false}
                            tickLine={false}
                            width={48}
                          />
                          <ReferenceLine y={0} stroke="var(--nv-border-strong)" />
                          <Tooltip
                            contentStyle={{
                              backgroundColor: 'var(--nv-chart-tooltip-bg)',
                              borderColor: 'var(--nv-chart-tooltip-border)',
                              borderRadius: 6,
                              fontSize: 11,
                              fontFamily: 'JetBrains Mono, monospace',
                            }}
                            formatter={(val: unknown, _name: unknown, entry: { payload?: { wtPct: number; pnlPct: number; pnlInr: number } }) => {
                              const p = entry?.payload;
                              if (!p) return [String(val), 'P&L'];
                              return [
                                `${p.pnlPct >= 0 ? '+' : ''}${p.pnlPct.toFixed(1)}% (${formatInrCompact(p.pnlInr)}) · Wt ${p.wtPct.toFixed(1)}%`,
                                'Position P&L',
                              ];
                            }}
                          />
                          <Bar
                            dataKey={pnlChartMetric === 'pct' ? 'pnlPct' : 'pnlLakhs'}
                            radius={[3, 3, 0, 0]}
                            maxBarSize={32}
                            isAnimationActive={false}
                            onClick={(data) => {
                              const payload = data as unknown as { ticker?: string };
                              if (payload?.ticker) onInspectStock(payload.ticker);
                            }}
                            className="cursor-pointer"
                          >
                            {holdingsAttribution.map((item) => {
                              const val = pnlChartMetric === 'pct' ? item.pnlPct : item.pnlInr;
                              return (
                                <Cell
                                  key={item.ticker}
                                  fill={val >= 0 ? '#10B981' : '#EF4444'}
                                />
                              );
                            })}
                          </Bar>
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                  </div>

                  {/* Right 4 cols: Weighted Factor Profile Radar */}
                  <div className="xl:col-span-4 bg-nv-canvas border border-nv-border rounded-md p-3 flex flex-col">
                    <div className="flex items-center justify-between mb-1">
                      <span className="text-[11px] font-medium text-nv-ink-2">
                        Weighted Factor Exposure vs Nifty Median
                      </span>
                      <span className="num text-[11px] text-nv-accent font-semibold">
                        VGM {analytics.weightedVgmScore}/100
                      </span>
                    </div>
                    <div className="h-[210px] w-full">
                      <ResponsiveContainer width="100%" height="100%">
                        <RadarChart cx="50%" cy="52%" outerRadius="68%" data={factorRadarData}>
                          <PolarGrid stroke="var(--nv-chart-grid)" />
                          <PolarAngleAxis
                            dataKey="axis"
                            tick={{ fill: 'var(--nv-chart-axis)', fontSize: 10, fontFamily: 'JetBrains Mono, monospace' }}
                          />
                          <PolarRadiusAxis angle={90} domain={[0, 100]} tick={false} axisLine={false} />
                          <Radar
                            name="Nifty 50p Baseline"
                            dataKey="benchmark"
                            stroke="var(--nv-border-strong)"
                            strokeDasharray="3 3"
                            fill="var(--nv-border-strong)"
                            fillOpacity={0.1}
                            isAnimationActive={false}
                          />
                          <Radar
                            name={portfolio.name}
                            dataKey="portfolio"
                            stroke="#F59E0B"
                            strokeWidth={2}
                            fill="#F59E0B"
                            fillOpacity={0.22}
                            isAnimationActive={false}
                          />
                          <Tooltip
                            contentStyle={{
                              backgroundColor: 'var(--nv-chart-tooltip-bg)',
                              borderColor: 'var(--nv-chart-tooltip-border)',
                              borderRadius: 6,
                              fontSize: 11,
                              fontFamily: 'JetBrains Mono, monospace',
                            }}
                            formatter={(val: unknown, name: unknown) => [`${val}/100`, String(name)]}
                          />
                        </RadarChart>
                      </ResponsiveContainer>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Main Split: Holdings Table + Watchlist / Sector Chart / Risk & Catalyst Feed */}
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-3.5 items-start">
            {/* Left 8 Cols: Holdings Book + Live Risk & Catalyst Feed */}
            <div className="xl:col-span-8 space-y-3.5">
              {/* Portfolio Holdings Card */}
              <div className="bg-nv-surface border border-nv-border rounded-lg overflow-hidden">
                <div className="px-4 py-2.5 border-b border-nv-border flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-[13px] font-semibold text-nv-ink font-display">
                      {portfolio.name}
                    </h2>
                    <span className="text-[11px] text-nv-ink-muted">
                      Edit Qty or Avg Buy Price inline · weights auto-rebalance by market value
                    </span>
                  </div>
                  <button
                    type="button"
                    data-testid="portfolio-save-btn"
                    onClick={handleSave}
                    disabled={isSaving}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-nv-on-primary bg-nv-primary hover:bg-nv-primary-hover rounded-md cursor-pointer"
                  >
                    <Save className="w-3.5 h-3.5" />
                    <span>{isSaving ? 'Saving...' : 'Save Portfolio'}</span>
                  </button>
                </div>

                {saveNotice && (
                  <div className="px-4 py-2 bg-nv-positive/10 border-b border-nv-positive/25 text-xs text-nv-positive">
                    {saveNotice}
                  </div>
                )}

                {/* Add Position Form (Ticker, Qty, Avg Buy Price) */}
                <form
                  onSubmit={handleAddPosition}
                  className="px-4 py-2.5 bg-nv-chrome border-b border-nv-border flex flex-wrap items-center gap-2"
                >
                  <select
                    value={newTicker}
                    onChange={(e) => handleSelectNewTicker(e.target.value)}
                    aria-label="Select stock to add to portfolio"
                    data-testid="portfolio-add-ticker"
                    className="h-8 px-2.5 bg-nv-canvas border border-nv-border rounded-md text-xs text-nv-ink flex-1 min-w-[200px]"
                  >
                    <option value="">Add Nifty 500 stock position...</option>
                    {availableStocks.map((s) => (
                      <option key={s.ticker} value={s.ticker}>
                        {s.ticker} — {s.name} ({s.sector ?? 'Unclassified'}, CMP {formatInr(s.cmp, 0)}, VGM {s.vgmGrade})
                      </option>
                    ))}
                  </select>
                  <label className="inline-flex items-center gap-1.5 text-[11px] text-nv-ink-muted">
                    <span>Qty</span>
                    <input
                      type="number"
                      min={1}
                      step={1}
                      value={newQty}
                      onChange={(e) => setNewQty(e.target.value)}
                      aria-label="Position quantity"
                      data-testid="portfolio-add-qty"
                      className="num w-20 h-8 px-2 bg-nv-canvas border border-nv-border rounded-md text-xs text-nv-ink"
                    />
                  </label>
                  <label className="inline-flex items-center gap-1.5 text-[11px] text-nv-ink-muted">
                    <span>Avg Buy ₹</span>
                    <input
                      type="number"
                      min={1}
                      step="0.5"
                      value={newAvgCost}
                      onChange={(e) => setNewAvgCost(e.target.value)}
                      placeholder="Auto"
                      aria-label="Average buy price"
                      data-testid="portfolio-add-cost"
                      className="num w-24 h-8 px-2 bg-nv-canvas border border-nv-border rounded-md text-xs text-nv-ink"
                    />
                  </label>
                  <button
                    type="submit"
                    disabled={!newTicker}
                    data-testid="portfolio-add-submit"
                    className="inline-flex items-center gap-1 h-8 px-3 text-xs font-medium text-nv-ink bg-nv-surface-2 hover:bg-nv-surface-hover disabled:opacity-40 border border-nv-border-strong rounded-md cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Add Position
                  </button>
                </form>

                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead className="bg-nv-chrome border-b border-nv-border text-[11px] uppercase text-nv-ink-muted">
                      <tr>
                        <th className="text-left px-3 py-2 font-medium">Ticker</th>
                        <th className="text-left px-1.5 py-2 font-medium">Sector</th>
                        <th className="text-center px-1.5 py-2 font-medium">VGM</th>
                        <th className="text-right px-2 py-2 font-medium">Qty</th>
                        <th className="text-right px-2 py-2 font-medium">Avg Buy</th>
                        <th className="text-right px-2 py-2 font-medium">CMP</th>
                        <th className="text-right px-2 py-2 font-medium">Mkt Value</th>
                        <th className="text-right px-2 py-2 font-medium">Wt %</th>
                        <th className="text-right px-2 py-2 font-medium">Unreal. P&amp;L</th>
                        <th className="text-right px-3 py-2 font-medium">Del</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-nv-border/60">
                      {portfolio.holdings.map((h) => {
                        const s = stockMap.get(h.ticker);
                        if (!s) return null;
                        const qty = h.quantity || 100;
                        const invested = qty * h.avgCost;
                        const mktVal = qty * s.cmp;
                        const pnlInr = mktVal - invested;
                        const pnlPct = invested > 0 ? (pnlInr / invested) * 100 : 0;
                        const wtPct =
                          analytics.currentValueInr > 0
                            ? (mktVal / analytics.currentValueInr) * 100
                            : h.weightPct;
                        const hasRedFlag = (s.forensicProfile?.activeRedFlags.length ?? 0) > 0;

                        return (
                          <tr key={h.ticker} className="hover:bg-nv-surface-hover/70">
                            <td className="px-3 py-2 whitespace-nowrap">
                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => onInspectStock(s.ticker)}
                                  className="num font-semibold text-nv-ink hover:text-nv-accent cursor-pointer"
                                >
                                  {s.ticker}
                                </button>
                                {hasRedFlag && (
                                  <span title="Active Forensic Red Flag">
                                    <AlertTriangle className="w-3 h-3 text-nv-negative" />
                                  </span>
                                )}
                              </div>
                            </td>
                            <td className="px-1.5 py-2">
                              <SectorBadge sector={s.sector ?? 'Unclassified'} />
                            </td>
                            <td className="px-1.5 py-2 text-center">
                              <GradeBadge grade={s.vgmGrade} />
                            </td>
                            <td className="px-2 py-1.5 text-right">
                              <input
                                type="number"
                                min={1}
                                step={1}
                                aria-label={`Quantity for ${s.ticker}`}
                                value={qty}
                                onChange={(e) =>
                                  handleHoldingFieldChange(
                                    h.ticker,
                                    'quantity',
                                    Number(e.target.value)
                                  )
                                }
                                className="num w-16 h-7 px-1.5 text-right bg-nv-canvas border border-nv-border rounded text-xs text-nv-ink"
                              />
                            </td>
                            <td className="px-2 py-1.5 text-right">
                              <input
                                type="number"
                                min={1}
                                step="0.5"
                                aria-label={`Avg buy price for ${s.ticker}`}
                                value={h.avgCost}
                                onChange={(e) =>
                                  handleHoldingFieldChange(
                                    h.ticker,
                                    'avgCost',
                                    Number(e.target.value)
                                  )
                                }
                                className="num w-20 h-7 px-1.5 text-right bg-nv-canvas border border-nv-border rounded text-xs text-nv-ink-2"
                              />
                            </td>
                            <td className="num text-right px-2 py-2 text-nv-ink font-semibold whitespace-nowrap">
                              {formatInr(s.cmp, 1)}
                            </td>
                            <td className="num text-right px-2 py-2 text-nv-ink-2 whitespace-nowrap">
                              {formatInrCompact(mktVal)}
                            </td>
                            <td className="num text-right px-2 py-2 text-nv-ink-muted whitespace-nowrap">
                              {wtPct.toFixed(1)}%
                            </td>
                            <td
                              className={`num text-right px-2 py-2 font-semibold whitespace-nowrap ${
                                pnlInr >= 0 ? 'text-nv-positive' : 'text-nv-negative'
                              }`}
                            >
                              <div>
                                {pnlInr >= 0 ? '+' : ''}
                                {formatInrCompact(pnlInr)}
                              </div>
                              <div className="text-[11px] opacity-85">
                                {formatSignedPct(pnlPct, 1)}
                              </div>
                            </td>
                            <td className="px-3 py-2 text-right">
                              <button
                                type="button"
                                onClick={() => handleRemove(h.ticker)}
                                aria-label={`Remove ${h.ticker}`}
                                className="p-1 text-nv-ink-subtle hover:text-nv-negative cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Live Portfolio Risk & Catalyst Feed */}
              <div
                className="bg-nv-surface border border-nv-border rounded-lg overflow-hidden"
                data-testid="portfolio-catalyst-feed"
              >
                <div className="px-4 py-2.5 border-b border-nv-border flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <ShieldAlert className="w-4 h-4 text-nv-accent" />
                    <h3 className="text-[13px] font-semibold text-nv-ink font-display">
                      Live Portfolio Risk &amp; Catalyst Feed
                    </h3>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-mono">
                    <button
                      type="button"
                      onClick={() => setCatalystFilter('ALL')}
                      className={`px-2 py-0.5 rounded border cursor-pointer ${
                        catalystFilter === 'ALL'
                          ? 'bg-nv-surface-2 text-nv-ink border-nv-border-strong'
                          : 'bg-nv-canvas text-nv-ink-muted border-nv-border'
                      }`}
                    >
                      All ({catalystFeed.length})
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setCatalystFilter((f) => (f === 'FORENSIC' ? 'ALL' : 'FORENSIC'))
                      }
                      className={`px-2 py-0.5 rounded border cursor-pointer ${
                        catalystFilter === 'FORENSIC'
                          ? 'bg-nv-negative/25 text-nv-negative border-nv-negative/60 font-semibold'
                          : 'bg-nv-negative/10 text-nv-negative border-nv-negative/30'
                      }`}
                    >
                      {forensicCount} Forensic
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setCatalystFilter((f) =>
                          f === 'COMMODITY_HEADWIND' ? 'ALL' : 'COMMODITY_HEADWIND'
                        )
                      }
                      className={`px-2 py-0.5 rounded border cursor-pointer ${
                        catalystFilter === 'COMMODITY_HEADWIND'
                          ? 'bg-nv-accent/25 text-nv-accent border-nv-accent/60 font-semibold'
                          : 'bg-nv-accent/10 text-nv-accent border-nv-accent/30'
                      }`}
                    >
                      {headwindCount} Commodity
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setCatalystFilter((f) => (f === 'CORP_ACTION' ? 'ALL' : 'CORP_ACTION'))
                      }
                      className={`px-2 py-0.5 rounded border cursor-pointer ${
                        catalystFilter === 'CORP_ACTION'
                          ? 'bg-nv-info/25 text-nv-info border-nv-info/60 font-semibold'
                          : 'bg-nv-info/10 text-nv-info border-nv-info/30'
                      }`}
                    >
                      {corpCount} Corp Actions
                    </button>
                  </div>
                </div>

                {visibleCatalystFeed.length === 0 ? (
                  <div className="p-6 text-center text-xs text-nv-ink-subtle">
                    No active forensic red flags, commodity headwinds, or upcoming corporate actions detected for current holdings or watchlist.
                  </div>
                ) : (
                  <div className="divide-y divide-nv-border/60 max-h-[360px] overflow-y-auto">
                    {visibleCatalystFeed.map((item) => (
                      <div
                        key={item.id}
                        onClick={() => onInspectStock(item.ticker)}
                        className="px-4 py-2.5 hover:bg-nv-surface-hover/80 cursor-pointer transition-colors flex items-start justify-between gap-3"
                      >
                        <div className="space-y-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span
                              className={`num inline-flex items-center gap-1 text-[11px] font-semibold px-1.5 py-0.5 rounded border ${
                                item.kind === 'FORENSIC'
                                  ? 'bg-nv-negative/15 text-nv-negative border-nv-negative/35'
                                  : item.kind === 'COMMODITY_HEADWIND'
                                  ? 'bg-nv-accent/15 text-nv-accent border-nv-accent/35'
                                  : 'bg-nv-info/15 text-nv-info border-nv-info/35'
                              }`}
                            >
                              {item.kind === 'FORENSIC' && <AlertTriangle className="w-2.5 h-2.5" />}
                              {item.kind === 'COMMODITY_HEADWIND' && <Flame className="w-2.5 h-2.5" />}
                              {item.kind === 'CORP_ACTION' && <CalendarDays className="w-2.5 h-2.5" />}
                              {item.badge}
                            </span>
                            <span
                              className={`num text-[11px] px-1.5 py-0.5 rounded border ${
                                item.scope === 'HOLDING'
                                  ? 'bg-nv-positive/10 text-nv-positive border-nv-positive/30'
                                  : 'bg-nv-surface-2 text-nv-ink-muted border-nv-border-strong'
                              }`}
                            >
                              {item.scope}
                            </span>
                            <span className="text-xs font-semibold text-nv-ink">
                              {item.title}
                            </span>
                          </div>
                          <p className="text-[11px] text-nv-ink-muted leading-snug">
                            {item.detail}
                          </p>
                        </div>
                        <span className="num text-[11px] font-semibold text-nv-ink-2 shrink-0 whitespace-nowrap">
                          {item.meta}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* Right 4 Cols: Sector Concentration Chart + Watchlist Manager */}
            <div className="xl:col-span-4 space-y-3.5">
              {/* Sector Concentration Bar Chart */}
              <div className="bg-nv-surface border border-nv-border rounded-lg p-4">
                <h2 className="text-[13px] font-semibold text-nv-ink font-display mb-3">
                  Sector Concentration (% Market Value)
                </h2>
                <div className="h-[220px] w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      data={analytics.sectorExposure}
                      layout="vertical"
                      margin={{ top: 4, right: 16, left: 4, bottom: 0 }}
                    >
                      <CartesianGrid strokeDasharray="3 3" stroke="var(--nv-chart-grid)" horizontal={false} />
                      <XAxis
                        type="number"
                        tick={{ fill: 'var(--nv-chart-axis)', fontSize: 10, fontFamily: 'JetBrains Mono' }}
                        tickFormatter={(v) => `${v}%`}
                      />
                      <YAxis
                        type="category"
                        dataKey="sector"
                        width={54}
                        tick={{ fill: 'var(--nv-chart-axis)', fontSize: 11 }}
                      />
                      <Tooltip
                        contentStyle={{
                          backgroundColor: 'var(--nv-chart-tooltip-bg)',
                          borderColor: 'var(--nv-chart-tooltip-border)',
                          borderRadius: 6,
                          fontSize: 11,
                          fontFamily: 'JetBrains Mono, monospace',
                        }}
                        formatter={(v) => [`${v}%`, 'Concentration']}
                      />
                      <Bar dataKey="weightPct" fill="var(--nv-accent)" radius={[0, 3, 3, 0]} maxBarSize={18} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>

              {/* Watchlist Manager */}
              <div
                className="bg-nv-surface border border-nv-border rounded-lg overflow-hidden"
                data-testid="portfolio-watchlist-card"
              >
                <div className="px-4 py-2.5 border-b border-nv-border flex items-center justify-between">
                  <div className="flex items-center gap-1.5">
                    <Eye className="w-3.5 h-3.5 text-nv-accent" />
                    <h3 className="text-[13px] font-semibold text-nv-ink font-display">
                      Desk Watchlist ({watchlist.length})
                    </h3>
                  </div>
                  <span className="text-[11px] text-nv-ink-subtle">Synced with Catalysts</span>
                </div>

                <form
                  onSubmit={handleAddWatchlist}
                  className="p-3 bg-nv-chrome border-b border-nv-border flex items-center gap-2"
                >
                  <select
                    value={watchTicker}
                    onChange={(e) => setWatchTicker(e.target.value)}
                    aria-label="Add stock to watchlist"
                    className="flex-1 h-8 px-2 bg-nv-canvas border border-nv-border rounded text-xs text-nv-ink"
                  >
                    <option value="">Add ticker to watchlist...</option>
                    {availableWatchlistStocks.map((s) => (
                      <option key={s.ticker} value={s.ticker}>
                        {s.ticker} — {s.sector ?? 'Unclassified'} (VGM {s.vgmGrade})
                      </option>
                    ))}
                  </select>
                  <button
                    type="submit"
                    disabled={!watchTicker}
                    className="inline-flex items-center gap-1 h-8 px-2.5 text-xs font-medium text-nv-ink bg-nv-surface-2 hover:bg-nv-surface-hover disabled:opacity-40 border border-nv-border-strong rounded cursor-pointer"
                  >
                    <Plus className="w-3 h-3" />
                    Watch
                  </button>
                </form>

                <div className="divide-y divide-nv-border/60">
                  {watchlist.length === 0 ? (
                    <div className="px-4 py-5 text-center text-xs text-nv-ink-subtle">
                      No tickers on watchlist yet.
                    </div>
                  ) : (
                    watchlist.map((ticker) => {
                      const s = stockMap.get(ticker);
                      if (!s) return null;
                      return (
                        <div
                          key={ticker}
                          className="px-4 py-2 flex items-center justify-between gap-2 hover:bg-nv-surface-hover/70"
                        >
                          <button
                            type="button"
                            onClick={() => onInspectStock(s.ticker)}
                            className="text-left cursor-pointer"
                          >
                            <div className="flex items-center gap-1.5">
                              <span className="num text-xs font-semibold text-nv-ink hover:text-nv-accent">
                                {s.ticker}
                              </span>
                              <GradeBadge grade={s.vgmGrade} />
                            </div>
                            <div className="text-[11px] text-nv-ink-subtle">{s.sector ?? 'Unclassified'}</div>
                          </button>

                          <div className="flex items-center gap-2.5">
                            <div className="text-right">
                              <div className="num text-xs font-semibold text-nv-ink">
                                {formatInr(s.cmp, 1)}
                              </div>
                              <div
                                className={`num text-[11px] ${
                                  s.change1dPct >= 0 ? 'text-nv-positive' : 'text-nv-negative'
                                }`}
                              >
                                {formatSignedPct(s.change1dPct)}
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={() => handleRemoveWatchlist(s.ticker)}
                              aria-label={`Remove ${s.ticker} from watchlist`}
                              className="p-1 text-nv-ink-subtle hover:text-nv-negative cursor-pointer"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            </div>
          </div>
        </>
      )}
      </Suspense>
    </div>
  );
};
