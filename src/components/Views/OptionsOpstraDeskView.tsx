import React, { Suspense, lazy, useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  BarChart3,
  CandlestickChart,
  CheckCircle2,
  Clock,
  Compass,
  FlaskConical,
  Gauge,
  Layers,
  Link2,
  Loader2,
  Play,
  Plus,
  RefreshCw,
  Rocket,
  RotateCcw,
  Search,
  ShieldAlert,
  Sliders,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  ALL_STRATEGIES,
  aggregateStrategyPerformance,
  resolveOptionStrike,
} from '../../../server/engines/strategy';
import { computeHierarchyRankings } from '../../../server/engines/vgmEngine';
import { NIFTY_FNO_TICKERS } from '../../data/nseUniverses';
import type {
  CalendarEvent,
  FiiDiiSession,
  InstitutionalDeal,
  Reg30Disclosure,
  StockMfOwnership,
  StockRecord,
  TapeInstrument,
} from '../../types/market';
import type {
  FnoBacktestMeta,
  FyersRateLimitSnapshot,
  IndicatorSnapshot,
  PendingForwardSignal,
  Signal,
  SkippedForwardSignalNotice,
  StrategyConfig,
  StrategyTradeRecord,
  UniverseScopeMode,
} from '../../types/strategy';
import { computeSectorRankings, formatInr, formatSignedPct } from '../../utils/analytics';
import {
  RISK_FREE_RATE_INR,
  analyzeStrategyPayoff,
  bsmPrice,
  daysBetweenIso,
  type StrategyPayoffLeg,
} from '../../utils/optionsPricingEngine';
import { hasBrokerCredentials, type BrokerConfig } from '../Modals/BrokerIntegrationModal';
import { LiveForwardTradesLedger } from '../FnoStudio/LiveForwardTradesLedger';
import { PayoffAndStressChart } from '../FnoStudio/PayoffAndStressChart';
import {
  RuleBuilderAndCatalogTab,
  TRADITIONAL_FNO_TEMPLATES,
  type TraditionalFnoTemplate,
} from '../FnoStudio/RuleBuilderAndCatalogTab';
import { FnoOiScannerPanel } from '../FnoStudio/FnoOiScannerPanel';
import { NiftyIndexDeskPanel } from '../FnoStudio/NiftyIndexDeskPanel';
import { NiftyExpiryAlphaPanel } from '../FnoStudio/NiftyExpiryAlphaPanel';
import {
  FnoFlowAndTriggersTab,
  type FuturesBasisData,
} from '../FnoStudio/FnoFlowAndTriggersTab';
import {
  FnoVolLabTab,
  type TermStructurePayload,
} from '../FnoStudio/FnoVolLabTab';
import { FnoExpiryCockpitTab } from '../FnoStudio/FnoExpiryCockpitTab';
import { FnoOptimizerAndMatrixPanel } from '../FnoStudio/FnoOptimizerAndMatrixPanel';
const OptionReplayPanel = lazy(() =>
  import('../FnoStudio/OptionReplayPanel').then((m) => ({ default: m.OptionReplayPanel }))
);
const IndexContributionPanel = lazy(() =>
  import('../FnoStudio/IndexContributionPanel').then((m) => ({ default: m.IndexContributionPanel }))
);
import { computeOptionLiquidityRating } from '../../../shared/optionGainAndLiquidity';
import {
  classifyOptionBuildup,
  getDetailedChainSnapshots,
  recordDetailedChainSnapshot,
  type DetailedChainSnapshot,
} from '../../utils/quantsappAnalyticsEngine';
import { computeFnoScannerUniverse } from '../../utils/fnoScannerEngine';
import { computeUniverseStageAnalyses } from '../../utils/stageAnalysisEngine';
import type { ChartInterval, IndicatorInstanceConfig } from '../../types/market';
import { useTheme } from '../../hooks/useTheme';
import { BrokerChartPane } from '../Charts/BrokerChartPane';
import type { OiProfileDisplayMode } from '../Charts/chartOiOverlayUtils';
import { FnoQuickSwitchBar } from '../Charts/FnoQuickSwitchBar';
import { createIndicatorInstance } from '../Charts/indicatorRegistry';
import { buildBrokerRequestHeaders } from '../../utils/brokerHeaders';
import {
  formatCompactFnoSymbolLabel,
  makeNearFuturesSymbol,
  makeOptionContractSymbol,
  makeStraddleSymbol,
} from '../../utils/liveTickBarUpdater';

interface OptionSideQuote {
  symbol?: string;
  ltp: number;
  oi: number;
  chgOi: number;
  volume: number;
  iv: number;
  delta: number;
  gamma: number;
  theta: number;
  vega: number;
}

interface OptionChainRow {
  strike: number;
  isAtm: boolean;
  ce: OptionSideQuote;
  pe: OptionSideQuote;
}

interface OptionChainPayload {
  symbol: string;
  canonicalSymbol: string;
  spotPrice: number;
  indiaVix: number;
  hv20Pct: number;
  atmIvPct: number;
  ivRank: number;
  strikeStep: number;
  lotSize: number;
  atmStrike: number;
  selectedExpiry: string;
  expiries: string[];
  dteDays: number;
  pcrOi: number;
  maxPainStrike: number;
  expectedMove1Sigma: { lower: number; upper: number; movePct: number };
  sourceMode: 'BROKER_LIVE' | 'NSE_PUBLIC' | 'BSM_THEORETICAL';
  sourceLabel: string;
  hasLiveBrokerGreeks: boolean;
  brokerNotice?: string;
  updatedAtIso: string;
  nearFuturesSymbol?: string;
  nextFuturesSymbol?: string;
  rows: OptionChainRow[];
}

interface TechnicalSnapshotItem {
  ticker: string;
  cmp: number;
  rsi14?: number | null;
  adx14?: number | null;
  supertrendDir?: 'BULLISH' | 'BEARISH' | null;
  ttmSqueezeOn?: boolean;
  vpPoc?: number | null;
  vpVah?: number | null;
  vpVal?: number | null;
  pivotS1?: number | null;
  pivotR1?: number | null;
}

interface BasketReceipt {
  legId: string;
  symbol: string;
  side: 'BUY' | 'SELL';
  instrument: 'CE' | 'PE' | 'FUT' | 'EQ';
  strike?: number;
  expiryDate?: string;
  quantity: number;
  price: number;
  status: string;
  orderId?: string;
  message: string;
}

export interface OptionsOpstraDeskViewProps {
  stocks: StockRecord[];
  tape: TapeInstrument[];
  fiiDiiFlows: FiiDiiSession[];
  calendars: CalendarEvent[];
  reg30Disclosures: Reg30Disclosure[];
  deals: InstitutionalDeal[];
  ownershipMap: Record<string, StockMfOwnership>;
  brokerConfig: BrokerConfig;
  onOpenBrokerModal: () => void;
  onOpenChart: (ticker: string, strategyId?: string) => void;
  onInspectStock?: (ticker: string) => void;
  customStrategies: StrategyConfig[];
  onSaveCustomStrategy: (strat: StrategyConfig) => void;
  onDeleteCustomStrategy: (strategyId: string) => void;
  onDeployStrategyForward: (opts: {
    strategyId: string;
    universeMode: UniverseScopeMode;
    customTickers?: string[];
    capitalPerTradeInr?: number;
  }) => Promise<unknown>;
  forwardDeploymentsCount: number;
  forwardTrades?: StrategyTradeRecord[];
  isEvaluatingForward?: boolean;
  lastEvaluatedAtIso?: string | null;
  forwardError?: string | null;
  pendingSignals?: PendingForwardSignal[];
  skippedEntries?: SkippedForwardSignalNotice[];
  fyersBudget?: FyersRateLimitSnapshot | null;
  squaringOffTradeId?: string | null;
  onRunForwardTickNow?: () => Promise<unknown>;
  onSquareOffForwardTrade?: (tradeId: string) => Promise<boolean>;
  userEmail: string | null;
  onNotify: (msg: string) => void;
  initialOptionPreset?: {
    ticker: string;
    strategy: 'BULL_CALL_SPREAD' | 'BEAR_PUT_SPREAD' | 'IRON_CONDOR';
  } | null;
  onConsumedOptionPreset?: () => void;
}

type StudioTab =
  | 'NIFTY_DESK'
  | 'EXPIRY_ALPHA'
  | 'SCANNER'
  | 'CHAIN'
  | 'FLOW'
  | 'VOL_LAB'
  | 'EXPIRY'
  | 'PAYOFF'
  | 'CONTRIB'
  | 'REPLAY'
  | 'RULES'
  | 'BACKTEST_DEPLOY';

const INDEX_UNDERLYINGS = ['NIFTY', 'BANKNIFTY', 'SENSEX', 'FINNIFTY', 'MIDCPNIFTY'];

function formatOiCompact(val: number): string {
  if (val >= 1e7) return `${(val / 1e7).toFixed(2)}Cr`;
  if (val >= 1e5) return `${(val / 1e5).toFixed(1)}L`;
  if (val >= 1e3) return `${(val / 1e3).toFixed(1)}k`;
  return String(Math.round(val));
}

export const OptionsOpstraDeskView: React.FC<OptionsOpstraDeskViewProps> = ({
  stocks,
  tape,
  fiiDiiFlows,
  calendars,
  reg30Disclosures,
  deals,
  ownershipMap,
  brokerConfig,
  onOpenBrokerModal,
  onOpenChart,
  onInspectStock,
  customStrategies,
  onSaveCustomStrategy,
  onDeleteCustomStrategy,
  onDeployStrategyForward,
  forwardDeploymentsCount,
  forwardTrades = [],
  isEvaluatingForward = false,
  lastEvaluatedAtIso = null,
  forwardError = null,
  pendingSignals = [],
  skippedEntries = [],
  fyersBudget = null,
  squaringOffTradeId = null,
  onRunForwardTickNow,
  onSquareOffForwardTrade,
  onNotify,
  initialOptionPreset,
  onConsumedOptionPreset,
}) => {
  const { isDark } = useTheme();
  const [activeTab, setActiveTab] = useState<StudioTab>(() =>
    hasBrokerCredentials(brokerConfig) ? 'CHAIN' : 'SCANNER'
  );
  const [selectedSymbol, setSelectedSymbol] = useState<string>('NIFTY');
  const [symbolFilter, setSymbolFilter] = useState<string>('');
  const [selectedExpiry, setSelectedExpiry] = useState<string>('');

  const fnoScannerData = useMemo(() => {
    const sectorRankings = computeSectorRankings(stocks);
    const sectorQuadMap = new Map(sectorRankings.map((s) => [s.sector, s.quadrant]));
    const stageMap = computeUniverseStageAnalyses(stocks, {
      sectorQuadrantBySector: sectorQuadMap,
      stockMfOwnership: ownershipMap,
      disclosures: reg30Disclosures,
    });
    return computeFnoScannerUniverse(stocks, stageMap, tape);
  }, [stocks, ownershipMap, reg30Disclosures, tape]);
  const [showGreeksCols, setShowGreeksCols] = useState<boolean>(true);
  const [showOiGraph, setShowOiGraph] = useState<boolean>(false);
  const [oiGraphType, setOiGraphType] = useState<'DISTRIBUTION' | 'CHANGE' | 'PCR_OVERVIEW'>('DISTRIBUTION');

  const [chain, setChain] = useState<OptionChainPayload | null>(null);
  const [nextExpiryChain, setNextExpiryChain] = useState<OptionChainPayload | null>(null);
  const [autoPollSec, setAutoPollSec] = useState<0 | 15 | 30 | 60>(0);
  const [isLoadingChain, setIsLoadingChain] = useState<boolean>(false);
  const [chainError, setChainError] = useState<string | null>(null);
  const [chainSnapshots, setChainSnapshots] = useState<DetailedChainSnapshot[]>([]);
  const [termStructure, setTermStructure] = useState<
    (TermStructurePayload & { futuresBasis?: FuturesBasisData | null }) | null
  >(null);
  const [isLoadingTermStructure, setIsLoadingTermStructure] = useState<boolean>(false);
  const [techSnap, setTechSnap] = useState<TechnicalSnapshotItem | null>(null);
  const [chartDrawerSymbol, setChartDrawerSymbol] = useState<string | null>(null);
  const [chartDrawerInterval, setChartDrawerInterval] = useState<ChartInterval>('15m');
  const [drawerShowOiProfile, setDrawerShowOiProfile] = useState<boolean>(true);
  const [drawerOiProfileMode, setDrawerOiProfileMode] = useState<OiProfileDisplayMode>('TOTAL_OI');
  const [drawerShowOiWriterRange, setDrawerShowOiWriterRange] = useState<boolean>(true);
  const [drawerMainConfigs] = useState<IndicatorInstanceConfig[]>(() => [
    createIndicatorInstance('VWAP'),
    createIndicatorInstance('EMA'),
  ]);
  const [drawerSubConfigs, setDrawerSubConfigs] = useState<IndicatorInstanceConfig[]>(() => [
    createIndicatorInstance('VOL'),
    createIndicatorInstance('OI'),
    createIndicatorInstance('RSI'),
  ]);
  const drawerHasOiFlow = drawerSubConfigs.some((c) => c.name === 'OI_PCR');
  const toggleDrawerOiFlow = useCallback(() => {
    setDrawerSubConfigs((prev) =>
      prev.some((c) => c.name === 'OI_PCR')
        ? prev.filter((c) => c.name !== 'OI_PCR')
        : [...prev, createIndicatorInstance('OI_PCR')]
    );
  }, []);

  const [legs, setLegs] = useState<StrategyPayoffLeg[]>([]);
  const [activeTemplateLabel, setActiveTemplateLabel] = useState<string>('Iron Condor');

  // Stress testing sliders
  const [spotShockPct, setSpotShockPct] = useState<number>(0);
  const [ivShockPct, setIvShockPct] = useState<number>(0);
  const [targetDteSlider, setTargetDteSlider] = useState<number>(0);

  // Combined strategies catalog (39 built-in + user custom strategies)
  const allStrategies = useMemo(() => {
    const map = new Map<string, StrategyConfig>(ALL_STRATEGIES.map((s) => [s.id, s]));
    for (const cs of customStrategies) {
      if (cs?.id) map.set(cs.id, cs);
    }
    return Array.from(map.values());
  }, [customStrategies]);

  const [activeStrategy, setActiveStrategy] = useState<StrategyConfig>(
    () => allStrategies.find((s) => s.segment === 'FNO') ?? allStrategies[0]
  );

  // Signal Evaluation + Backtest State
  const [isEvaluatingSignal, setIsEvaluatingSignal] = useState(false);
  const [signalDiag, setSignalDiag] = useState<{
    matched: boolean;
    signal: Signal | null;
    failedFilters: string[];
    failedTriggers: string[];
    snapshot: IndicatorSnapshot | null;
  } | null>(null);

  const [backtestScope, setBacktestScope] = useState<'SINGLE' | 'FNO_TOP20'>('FNO_TOP20');
  const [backtestLookback, setBacktestLookback] = useState<90 | 180 | 365>(365);
  const [isRunningBacktest, setIsRunningBacktest] = useState(false);
  const [backtestTrades, setBacktestTrades] = useState<StrategyTradeRecord[] | null>(null);
  const [fnoBacktestMeta, setFnoBacktestMeta] = useState<FnoBacktestMeta | null>(null);
  const [backtestErr, setBacktestErr] = useState<string | null>(null);

  // Order Confirmation Modal State (in-app React modal — never window.confirm)
  const [basketModalOpen, setBasketModalOpen] = useState(false);
  const [isSubmittingBasket, setIsSubmittingBasket] = useState(false);
  const [basketResult, setBasketResult] = useState<{
    success: boolean;
    message: string;
    receipts: BasketReceipt[];
  } | null>(null);

  const stockMap = useMemo(
    () => new Map(stocks.map((s) => [s.ticker.toUpperCase(), s])),
    [stocks]
  );

  const sectorQuadrantMap = useMemo(() => {
    const m = new Map<string, string>();
    if (stocks.length > 0) {
      const hierarchy = computeHierarchyRankings(stocks);
      for (const sec of hierarchy.sector) m.set(sec.name, sec.quadrant);
    }
    return m;
  }, [stocks]);

  const selectableUnderlyings = useMemo(() => {
    const fnoList = Array.from(new Set([...INDEX_UNDERLYINGS, ...NIFTY_FNO_TICKERS]));
    const q = symbolFilter.trim().toUpperCase();
    if (!q) return fnoList;
    return fnoList.filter((sym) => sym.includes(q));
  }, [symbolFilter]);

  // Fetch Option Chain whenever underlying, explicit expiry, or brokerConfig changes
  const loadOptionChain = useCallback(
    async (sym: string, exp?: string) => {
      setIsLoadingChain(true);
      setChainError(null);
      try {
        const res = await fetch('/api/fno/option-chain', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...buildBrokerRequestHeaders(),
          },
          body: JSON.stringify({
            symbol: sym,
            expiry: exp || undefined,
            brokerConfig: hasBrokerCredentials(brokerConfig) ? brokerConfig : undefined,
          }),
        });
        const data = (await res.json()) as OptionChainPayload & { error?: string };
        if (!res.ok) {
          throw new Error(data?.error || 'Failed to fetch option chain.');
        }
        setChain(data);
        setSelectedExpiry(data.selectedExpiry);
        setTargetDteSlider((prev) => Math.min(prev, data.dteDays));
        const recorded = recordDetailedChainSnapshot(data);
        setChainSnapshots(recorded);
      } catch (err) {
        setChainError(err instanceof Error ? err.message : 'Unable to load option chain.');
      } finally {
        setIsLoadingChain(false);
      }
    },
    [brokerConfig]
  );

  const loadTermStructure = useCallback(
    async (sym: string) => {
      setIsLoadingTermStructure(true);
      try {
        const res = await fetch('/api/fno/term-structure', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...buildBrokerRequestHeaders(),
          },
          body: JSON.stringify({
            symbol: sym,
            brokerConfig: hasBrokerCredentials(brokerConfig) ? brokerConfig : undefined,
          }),
        });
        if (!res.ok) return;
        const data = (await res.json()) as TermStructurePayload & {
          futuresBasis?: FuturesBasisData | null;
        };
        if (data && Array.isArray(data.expiries)) {
          setTermStructure(data);
        }
      } catch {
        // ignore transient term-structure fetch errors
      } finally {
        setIsLoadingTermStructure(false);
      }
    },
    [brokerConfig]
  );

  useEffect(() => {
    setSelectedExpiry('');
    setSignalDiag(null);
    setBacktestTrades(null);
    setTermStructure(null);
    setNextExpiryChain(null);
    void loadOptionChain(selectedSymbol, undefined);
  }, [selectedSymbol, loadOptionChain]);

  // Auto-poll Option Chain live stream when enabled (Off | 15s | 30s | 60s)
  useEffect(() => {
    if (autoPollSec <= 0) return;
    const id = window.setInterval(() => {
      void loadOptionChain(selectedSymbol, selectedExpiry || undefined);
    }, autoPollSec * 1000);
    return () => window.clearInterval(id);
  }, [autoPollSec, selectedSymbol, selectedExpiry, loadOptionChain]);

  // Fetch Back-Expiry Option Chain on demand for Calendar & Diagonal Spreads in Optimizer
  useEffect(() => {
    if (activeTab !== 'PAYOFF' || !chain) return;
    const currentIdx = chain.expiries.indexOf(chain.selectedExpiry);
    const nextExp =
      currentIdx >= 0 && currentIdx + 1 < chain.expiries.length
        ? chain.expiries[currentIdx + 1]
        : chain.expiries.find((e) => e !== chain.selectedExpiry);
    if (!nextExp) {
      setNextExpiryChain(null);
      return;
    }
    if (
      nextExpiryChain &&
      (nextExpiryChain.canonicalSymbol || nextExpiryChain.symbol) ===
        (chain.canonicalSymbol || chain.symbol) &&
      nextExpiryChain.selectedExpiry === nextExp
    ) {
      return;
    }
    let cancelled = false;
    void fetch('/api/fno/option-chain', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...buildBrokerRequestHeaders(),
      },
      body: JSON.stringify({
        symbol: chain.canonicalSymbol || selectedSymbol,
        expiry: nextExp,
        brokerConfig: hasBrokerCredentials(brokerConfig) ? brokerConfig : undefined,
      }),
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: OptionChainPayload | null) => {
        if (!cancelled && data && Array.isArray(data.rows)) {
          setNextExpiryChain(data);
        }
      })
      .catch(() => {
        // non-blocking calendar chain fetch
      });
    return () => {
      cancelled = true;
    };
  }, [activeTab, chain, selectedSymbol, brokerConfig, nextExpiryChain]);

  // Keep snapshot buffer synced if symbol/expiry switches
  useEffect(() => {
    if (!chain) return;
    setChainSnapshots(
      getDetailedChainSnapshots(chain.canonicalSymbol || chain.symbol, chain.selectedExpiry)
    );
  }, [chain?.canonicalSymbol, chain?.symbol, chain?.selectedExpiry]);

  // Fetch multi-expiry IV term structure & futures basis when opening Flow, Vol Lab, or Expiry tabs
  useEffect(() => {
    if (
      (activeTab === 'FLOW' || activeTab === 'VOL_LAB' || activeTab === 'EXPIRY') &&
      (!termStructure || termStructure.symbol !== selectedSymbol)
    ) {
      void loadTermStructure(selectedSymbol);
    }
  }, [activeTab, selectedSymbol, termStructure, loadTermStructure]);

  // Fetch live Technical Snapshot for active symbol
  useEffect(() => {
    let active = true;
    const apiSym =
      selectedSymbol === 'NIFTY'
        ? 'NIFTY 50'
        : selectedSymbol === 'BANKNIFTY'
        ? 'BANK NIFTY'
        : selectedSymbol === 'FINNIFTY'
        ? 'NIFTY FIN SERVICE'
        : selectedSymbol === 'MIDCPNIFTY'
        ? 'NIFTY MIDCAP 100'
        : selectedSymbol;

    fetch('/api/charts/technical-scan', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tickers: [apiSym] }),
    })
      .then((r) => r.json())
      .then((payload) => {
        if (!active) return;
        const row = Array.isArray(payload?.rows) ? payload.rows[0] : null;
        setTechSnap(row ?? null);
      })
      .catch(() => {
        if (active) setTechSnap(null);
      });
    return () => {
      active = false;
    };
  }, [selectedSymbol]);

  const applyTemplateToChain = useCallback(
    (tpl: TraditionalFnoTemplate, targetChain: OptionChainPayload) => {
      const nextExpiry = targetChain.expiries[1] ?? targetChain.selectedExpiry;
      const newLegs: StrategyPayoffLeg[] = tpl.legs.map((tl, idx) => {
        const expDate =
          tl.expiryOffset === 'NEXT' ? nextExpiry : targetChain.selectedExpiry;
        if (tl.instrument === 'FUT' || tl.instrument === 'EQ') {
          return {
            id: `leg_${Date.now()}_${idx}`,
            side: tl.side,
            instrument: tl.instrument,
            expiryDate: expDate,
            lots: tl.lots,
            lotSize: tl.instrument === 'EQ' ? 1 : targetChain.lotSize,
            entryPrice: targetChain.spotPrice,
            ivPct: targetChain.atmIvPct,
          };
        }
        const strike = Number(
          (targetChain.atmStrike + tl.offsetSteps * targetChain.strikeStep).toFixed(2)
        );
        const row =
          targetChain.rows.find((r) => Math.abs(r.strike - strike) < targetChain.strikeStep * 0.4) ??
          null;
        const quote = row ? (tl.instrument === 'CE' ? row.ce : row.pe) : null;
        const remYears = Math.max(
          1 / 365,
          daysBetweenIso(new Date().toISOString().slice(0, 10), expDate) / 365
        );
        const fallbackPx = Number(
          bsmPrice(
            targetChain.spotPrice,
            strike,
            remYears,
            RISK_FREE_RATE_INR,
            targetChain.atmIvPct / 100,
            tl.instrument
          ).toFixed(2)
        );
        return {
          id: `leg_${Date.now()}_${idx}`,
          side: tl.side,
          instrument: tl.instrument,
          strike,
          expiryDate: expDate,
          lots: tl.lots,
          lotSize: targetChain.lotSize,
          entryPrice: quote ? quote.ltp : Math.max(0.5, fallbackPx),
          ivPct: quote ? quote.iv : targetChain.atmIvPct,
        };
      });
      setLegs(newLegs);
      setActiveTemplateLabel(tpl.name);
    },
    []
  );

  // Auto-seed an Iron Condor (or requested Screener preset) on chain load
  useEffect(() => {
    if (!chain) return;
    if (initialOptionPreset && initialOptionPreset.ticker.toUpperCase() === chain.symbol.toUpperCase()) {
      const targetName =
        initialOptionPreset.strategy === 'BULL_CALL_SPREAD'
          ? 'Bull Call'
          : initialOptionPreset.strategy === 'BEAR_PUT_SPREAD'
          ? 'Bear Put'
          : 'Iron Condor';
      const tpl =
        TRADITIONAL_FNO_TEMPLATES.find((t) =>
          t.name.toLowerCase().includes(targetName.toLowerCase())
        ) ?? TRADITIONAL_FNO_TEMPLATES[0];
      applyTemplateToChain(tpl, chain);
      setActiveTab('PAYOFF');
      onNotify(`Loaded ${tpl.name} on ${chain.symbol} from Screener bias.`);
      onConsumedOptionPreset?.();
      return;
    }
    const ironCondor = TRADITIONAL_FNO_TEMPLATES[0];
    applyTemplateToChain(ironCondor, chain);
  }, [chain?.symbol, chain?.selectedExpiry, initialOptionPreset]);

  useEffect(() => {
    if (initialOptionPreset?.ticker) {
      setSelectedSymbol(initialOptionPreset.ticker.toUpperCase());
      setActiveTab('PAYOFF');
    }
  }, [initialOptionPreset]);

  const handleApplyTemplate = (tpl: TraditionalFnoTemplate) => {
    if (!chain) return;
    applyTemplateToChain(tpl, chain);
    setActiveTab('PAYOFF');
    onNotify(`Loaded ${tpl.name} (${tpl.legs.length} legs) on ${chain.symbol}.`);
  };

  const handleSyncLegsFromStrategy = (strat: StrategyConfig) => {
    if (!chain) return;
    const nextLegs: StrategyPayoffLeg[] = strat.legs.map((sl, idx) => {
      const expDate =
        sl.expiryRule === 'NEXT_MONTH' && chain.expiries.length > 1
          ? chain.expiries[chain.expiries.length - 1]
          : chain.selectedExpiry;
      if (sl.instrument === 'FUT' || sl.instrument === 'EQ') {
        return {
          id: `sleg_${Date.now()}_${idx}`,
          side: sl.side,
          instrument: sl.instrument,
          expiryDate: expDate,
          lots: sl.lots,
          lotSize: sl.instrument === 'EQ' ? 1 : chain.lotSize,
          entryPrice: chain.spotPrice,
          ivPct: chain.atmIvPct,
        };
      }
      const strike = resolveOptionStrike(
        chain.spotPrice,
        sl.instrument,
        sl.strikeRule ?? 'ATM',
        chain.strikeStep
      );
      const row = chain.rows.find((r) => Math.abs(r.strike - strike) < chain.strikeStep * 0.4);
      const quote = row ? (sl.instrument === 'CE' ? row.ce : row.pe) : null;
      const remYears = Math.max(1 / 365, chain.dteDays / 365);
      const entryPrice = quote
        ? quote.ltp
        : Number(
            bsmPrice(
              chain.spotPrice,
              strike,
              remYears,
              RISK_FREE_RATE_INR,
              chain.atmIvPct / 100,
              sl.instrument
            ).toFixed(2)
          );
      return {
        id: `sleg_${Date.now()}_${idx}`,
        side: sl.side,
        instrument: sl.instrument,
        strike,
        expiryDate: expDate,
        lots: sl.lots,
        lotSize: chain.lotSize,
        entryPrice: Math.max(0.5, entryPrice),
        ivPct: quote?.iv ?? chain.atmIvPct,
      };
    });
    setLegs(nextLegs);
    setActiveTemplateLabel(strat.shortName);
    setActiveTab('PAYOFF');
    onNotify(`Synced ${nextLegs.length} leg(s) from "${strat.shortName}" onto ${chain.symbol}.`);
  };

  const handleSnapToIntelligenceLevels = () => {
    if (!chain) return;
    // Pick highest Put OI & highest Call OI as dynamic OI Walls, or Volume Profile VAL / VAH if closer!
    const otmPuts = chain.rows.filter((r) => r.strike < chain.spotPrice);
    const otmCalls = chain.rows.filter((r) => r.strike > chain.spotPrice);
    const putWallRow = otmPuts.sort((a, b) => b.pe.oi - a.pe.oi)[0];
    const callWallRow = otmCalls.sort((a, b) => b.ce.oi - a.ce.oi)[0];

    const rawShortPut =
      techSnap?.vpVal && techSnap.vpVal < chain.spotPrice
        ? Math.round(techSnap.vpVal / chain.strikeStep) * chain.strikeStep
        : putWallRow?.strike ?? chain.atmStrike - 2 * chain.strikeStep;
    const rawShortCall =
      techSnap?.vpVah && techSnap.vpVah > chain.spotPrice
        ? Math.round(techSnap.vpVah / chain.strikeStep) * chain.strikeStep
        : callWallRow?.strike ?? chain.atmStrike + 2 * chain.strikeStep;

    const shortPut = Math.min(rawShortPut, chain.atmStrike - chain.strikeStep);
    const shortCall = Math.max(rawShortCall, chain.atmStrike + chain.strikeStep);
    const longPut = Math.max(chain.strikeStep, shortPut - 2 * chain.strikeStep);
    const longCall = shortCall + 2 * chain.strikeStep;

    const priceFor = (strike: number, inst: 'CE' | 'PE'): { ltp: number; iv: number } => {
      const r = chain.rows.find((row) => Math.abs(row.strike - strike) < chain.strikeStep * 0.4);
      if (r) {
        const q = inst === 'CE' ? r.ce : r.pe;
        return { ltp: q.ltp, iv: q.iv };
      }
      const p = bsmPrice(
        chain.spotPrice,
        strike,
        Math.max(1 / 365, chain.dteDays / 365),
        RISK_FREE_RATE_INR,
        chain.atmIvPct / 100,
        inst
      );
      return { ltp: Math.max(0.5, Number(p.toFixed(2))), iv: chain.atmIvPct };
    };

    const sp = priceFor(shortPut, 'PE');
    const lp = priceFor(longPut, 'PE');
    const sc = priceFor(shortCall, 'CE');
    const lc = priceFor(longCall, 'CE');

    setLegs([
      {
        id: `snap_pe_s_${Date.now()}`,
        side: 'SELL',
        instrument: 'PE',
        strike: shortPut,
        expiryDate: chain.selectedExpiry,
        lots: 1,
        lotSize: chain.lotSize,
        entryPrice: sp.ltp,
        ivPct: sp.iv,
      },
      {
        id: `snap_pe_b_${Date.now()}`,
        side: 'BUY',
        instrument: 'PE',
        strike: longPut,
        expiryDate: chain.selectedExpiry,
        lots: 1,
        lotSize: chain.lotSize,
        entryPrice: lp.ltp,
        ivPct: lp.iv,
      },
      {
        id: `snap_ce_s_${Date.now()}`,
        side: 'SELL',
        instrument: 'CE',
        strike: shortCall,
        expiryDate: chain.selectedExpiry,
        lots: 1,
        lotSize: chain.lotSize,
        entryPrice: sc.ltp,
        ivPct: sc.iv,
      },
      {
        id: `snap_ce_b_${Date.now()}`,
        side: 'BUY',
        instrument: 'CE',
        strike: longCall,
        expiryDate: chain.selectedExpiry,
        lots: 1,
        lotSize: chain.lotSize,
        entryPrice: lc.ltp,
        ivPct: lc.iv,
      },
    ]);
    setActiveTemplateLabel('Intelligence-Snapped Iron Condor (VP / OI Walls)');
    onNotify(
      `Snapped short strikes to ${shortPut} PE & ${shortCall} CE using ${
        techSnap?.vpVal ? 'Volume Profile VAL/VAH' : 'OI Walls'
      }.`
    );
  };

  const handleToggleLegFromChain = (
    strike: number,
    instrument: 'CE' | 'PE',
    side: 'BUY' | 'SELL',
    quote: OptionSideQuote
  ) => {
    if (!chain) return;
    const newLeg: StrategyPayoffLeg = {
      id: `chain_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      side,
      instrument,
      strike,
      expiryDate: chain.selectedExpiry,
      lots: 1,
      lotSize: chain.lotSize,
      entryPrice: quote.ltp,
      ivPct: quote.iv,
    };
    setLegs((prev) => [...prev, newLeg]);
    setActiveTemplateLabel('Custom Multi-Leg Structure');
  };

  const handleAddSyntheticLeg = (instrument: 'FUT' | 'EQ', side: 'BUY' | 'SELL') => {
    if (!chain) return;
    setLegs((prev) => [
      ...prev,
      {
        id: `syn_${Date.now()}`,
        side,
        instrument,
        expiryDate: chain.selectedExpiry,
        lots: 1,
        lotSize: instrument === 'EQ' ? 1 : chain.lotSize,
        entryPrice: chain.spotPrice,
        ivPct: chain.atmIvPct,
      },
    ]);
    setActiveTemplateLabel('Custom Multi-Leg Structure');
  };

  const targetDateIso = useMemo(() => {
    const baseMs = Date.now() + targetDteSlider * 86_400_000;
    return new Date(baseMs).toISOString().slice(0, 10);
  }, [targetDteSlider]);

  // Payoff, Greeks, PoP & Margin calculation
  const payoffAnalysis = useMemo(() => {
    return analyzeStrategyPayoff({
      legs,
      spotPrice: chain?.spotPrice ?? 24000,
      baseIvPct: chain?.atmIvPct ?? 14.5,
      todayIso: new Date().toISOString().slice(0, 10),
      targetDateIso,
      spotShockPct,
      ivShockPct,
      strikeStep: chain?.strikeStep ?? 50,
    });
  }, [legs, chain?.spotPrice, chain?.atmIvPct, chain?.strikeStep, targetDateIso, spotShockPct, ivShockPct]);

  // App Intelligence Brief for active underlying
  const intelligenceBrief = useMemo(() => {
    const stock = stockMap.get(selectedSymbol) ?? null;
    const latestFlow = fiiDiiFlows.length > 0 ? fiiDiiFlows[fiiDiiFlows.length - 1] : null;
    const vixTape = tape.find((t) => t.symbol.toUpperCase().includes('INDIA VIX'));
    const indiaVix = chain?.indiaVix ?? vixTape?.lastValue ?? 14.5;

    if (!stock) {
      // Index brief: breadth + FII/DII flow + VIX regime
      const breadthBullPct =
        stocks.length > 0
          ? Math.round(
              (stocks.filter((s) => s.cmp > 0 && s.change1dPct > 0).length / stocks.length) * 100
            )
          : 50;
      const gradeABCount = stocks.filter(
        (s) => s.vgmGrade === 'A' || s.vgmGrade === 'B'
      ).length;
      return {
        isIndex: true,
        stock: null,
        sectorQuadrant: null,
        daysToBlackout: null,
        mfSignal: null,
        fiiNetCr: latestFlow?.fiiNetCr ?? null,
        diiNetCr: latestFlow?.diiNetCr ?? null,
        breadthBullPct,
        gradeABCount,
        indiaVix,
        riskWarning:
          indiaVix > 20 && payoffAnalysis.netPremiumInr > 0
            ? `Elevated India VIX (${indiaVix.toFixed(1)}): short-vol spreads face wider tail swings — ensure protective wings.`
            : null,
      };
    }

    const nowMs = Date.now();
    let daysToBlackout: number | null = null;
    for (const ev of calendars) {
      if ((ev.ticker ?? '').toUpperCase() !== stock.ticker.toUpperCase()) continue;
      if (ev.category !== 'EARNINGS') continue;
      const evMs = Date.parse(ev.exDateIso ?? ev.date);
      if (Number.isFinite(evMs) && evMs >= nowMs - 86_400_000) {
        const d = Math.max(0, Math.round((evMs - nowMs) / 86_400_000));
        if (daysToBlackout === null || d < daysToBlackout) daysToBlackout = d;
      }
    }
    const recentReg30 = reg30Disclosures.some(
      (r) =>
        r.ticker.toUpperCase() === stock.ticker.toUpperCase() &&
        Math.abs(nowMs - (Date.parse(r.dateIso) || 0)) <= 5 * 86_400_000
    );
    if (recentReg30 && (daysToBlackout === null || daysToBlackout > 2)) {
      daysToBlackout = 2;
    }

    const sectorQuadrant = stock.sector ? sectorQuadrantMap.get(stock.sector) ?? null : null;
    const mf = ownershipMap[stock.ticker.toUpperCase()] ?? null;
    const isNetCreditOrShort = payoffAnalysis.netPremiumInr > 0 || payoffAnalysis.isUnlimitedLoss;
    const beneishZone = stock.forensics?.beneishFlag ?? stock.beneishRiskFlag ?? 'CLEAN';

    let riskWarning: string | null = null;
    if (beneishZone === 'HIGH RISK' && isNetCreditOrShort) {
      riskWarning = `Forensic Guard: ${stock.ticker} is flagged HIGH RISK on Beneish M-Score. Avoid naked short puts or uncovered upside/downside credit positions.`;
    } else if (daysToBlackout !== null && daysToBlackout <= 5 && isNetCreditOrShort) {
      riskWarning = `Earnings / Reg. 30 Blackout: Event within ${daysToBlackout} day(s) for ${stock.ticker}. Short-gamma positions face gap risk.`;
    }

    return {
      isIndex: false,
      stock,
      sectorQuadrant,
      daysToBlackout,
      mfSignal: mf
        ? `AMFI MF 1M ${mf.momChangeBps >= 0 ? '+' : ''}${mf.momChangeBps} bps (${mf.increasedCount}↑/${mf.reducedCount}↓)`
        : null,
      fiiNetCr: latestFlow?.fiiNetCr ?? null,
      diiNetCr: latestFlow?.diiNetCr ?? null,
      breadthBullPct: null,
      gradeABCount: null,
      indiaVix,
      riskWarning,
    };
  }, [
    selectedSymbol,
    stockMap,
    fiiDiiFlows,
    tape,
    chain?.indiaVix,
    stocks,
    calendars,
    reg30Disclosures,
    sectorQuadrantMap,
    ownershipMap,
    payoffAnalysis.netPremiumInr,
    payoffAnalysis.isUnlimitedLoss,
  ]);

  const { maxOiVisual, ceWallStrike, peWallStrike } = useMemo(() => {
    if (!chain || chain.rows.length === 0) {
      return { maxOiVisual: 1, ceWallStrike: null as number | null, peWallStrike: null as number | null };
    }
    let m = 1;
    let maxCe = -1;
    let maxPe = -1;
    let cStrike: number | null = null;
    let pStrike: number | null = null;
    for (const r of chain.rows) {
      m = Math.max(m, r.ce.oi, r.pe.oi);
      if (r.ce.oi > maxCe) {
        maxCe = r.ce.oi;
        cStrike = r.strike;
      }
      if (r.pe.oi > maxPe) {
        maxPe = r.pe.oi;
        pStrike = r.strike;
      }
    }
    return { maxOiVisual: m, ceWallStrike: cStrike, peWallStrike: pStrike };
  }, [chain]);

  const handleEvaluateSignal = async () => {
    setIsEvaluatingSignal(true);
    setSignalDiag(null);
    try {
      const res = await fetch('/api/strategy/evaluate-single', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          symbol: selectedSymbol,
          strategyConfig: activeStrategy,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || 'Evaluation failed.');
      setSignalDiag({
        matched: Boolean(data.matched),
        signal: data.signal ?? null,
        failedFilters: Array.isArray(data.failedFilters) ? data.failedFilters : [],
        failedTriggers: Array.isArray(data.failedTriggers) ? data.failedTriggers : [],
        snapshot: data.snapshot ?? null,
      });
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to evaluate strategy signal.');
    } finally {
      setIsEvaluatingSignal(false);
    }
  };

  const handleRunStrategyBacktest = async () => {
    setIsRunningBacktest(true);
    setBacktestErr(null);
    setFnoBacktestMeta(null);
    try {
      const tickers =
        backtestScope === 'SINGLE'
          ? [selectedSymbol]
          : Array.from(
              new Set([selectedSymbol, 'NIFTY 50', 'BANKNIFTY', ...NIFTY_FNO_TICKERS.slice(0, 20)])
            );
      const res = await fetch('/api/strategy/backtest/batch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tickers,
          lookbackDays: backtestLookback,
          capitalPerTradeInr: 100_000,
          strategyIds: [activeStrategy.id],
          customStrategies: customStrategies,
          closeOpenTradesAtEnd: false,
          brokerConfig: hasBrokerCredentials(brokerConfig) ? brokerConfig : undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || 'Backtest request failed.');
      setBacktestTrades(Array.isArray(data.trades) ? data.trades : []);
      if (data.fnoBacktestMeta) {
        setFnoBacktestMeta(data.fnoBacktestMeta as FnoBacktestMeta);
      }
    } catch (err) {
      setBacktestErr(err instanceof Error ? err.message : 'Backtest failed.');
    } finally {
      setIsRunningBacktest(false);
    }
  };

  const backtestPerformance = useMemo(() => {
    if (!backtestTrades) return null;
    return aggregateStrategyPerformance(activeStrategy, backtestTrades, 500_000);
  }, [activeStrategy, backtestTrades]);

  const handleDeployForward = async () => {
    const isCustom = customStrategies.some((c) => c.id === activeStrategy.id);
    if (!isCustom && !ALL_STRATEGIES.some((s) => s.id === activeStrategy.id)) {
      onSaveCustomStrategy(activeStrategy);
    }
    await onDeployStrategyForward({
      strategyId: activeStrategy.id,
      universeMode: activeStrategy.segment === 'FNO' ? 'FNO_ELIGIBLE' : 'NIFTY_500',
      customTickers: [selectedSymbol],
      capitalPerTradeInr: 100_000,
    });
  };

  const handleSubmitBasket = async () => {
    if (legs.length === 0) return;
    setIsSubmittingBasket(true);
    setBasketResult(null);
    try {
      const res = await fetch('/api/fno/place-basket', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          symbol: selectedSymbol,
          strategyName: activeTemplateLabel,
          legs: legs.map((l) => ({
            legId: l.id,
            side: l.side,
            instrument: l.instrument,
            strike: l.strike,
            expiryDate: l.expiryDate,
            lots: l.lots,
            lotSize: l.lotSize,
            estimatedPrice: l.entryPrice,
          })),
          brokerConfig,
        }),
      });
      const data = await res.json();
      setBasketResult({
        success: Boolean(data.success),
        message: data.message || (data.success ? 'Basket submitted.' : 'Basket rejected.'),
        receipts: Array.isArray(data.receipts) ? data.receipts : [],
      });
      if (data.success) {
        onNotify(data.message);
      }
    } catch (err) {
      setBasketResult({
        success: false,
        message: err instanceof Error ? err.message : 'Network error submitting basket.',
        receipts: [],
      });
    } finally {
      setIsSubmittingBasket(false);
    }
  };

  const isBrokerFeedLive = chain?.sourceMode === 'BROKER_LIVE';
  const credsPresent = hasBrokerCredentials(brokerConfig);

  return (
    <div className="space-y-2">
      {/* Top Workstation Control Strip */}
      <div className="bg-nv-surface border border-nv-border rounded-lg p-3 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-nv-ink-subtle absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={symbolFilter}
                onChange={(e) => setSymbolFilter(e.target.value)}
                placeholder="Filter underlying..."
                className="h-8 w-32 pl-8 pr-2 bg-nv-canvas border border-nv-border rounded-md text-xs text-nv-ink"
              />
            </div>

            <select
              value={selectedSymbol}
              onChange={(e) => setSelectedSymbol(e.target.value)}
              aria-label="Select F&O underlying"
              className="h-8 px-2 bg-nv-canvas border border-nv-border rounded-md text-xs font-semibold text-nv-ink cursor-pointer"
            >
              {!selectableUnderlyings.includes(selectedSymbol) && (
                <option value={selectedSymbol}>{selectedSymbol}</option>
              )}
              {selectableUnderlyings.map((sym) => (
                <option key={sym} value={sym}>
                  {sym}
                </option>
              ))}
            </select>

            <select
              value={selectedExpiry}
              onChange={(e) => {
                const exp = e.target.value;
                setSelectedExpiry(exp);
                void loadOptionChain(selectedSymbol, exp);
              }}
              aria-label="Select expiry date"
              className="h-8 px-2 bg-nv-canvas border border-nv-border rounded-md text-xs num text-nv-ink cursor-pointer"
            >
              {(chain?.expiries ?? []).map((exp, idx) => (
                <option key={exp} value={exp}>
                  {exp} {idx === 0 ? '(Near)' : ''}
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={() => void loadOptionChain(selectedSymbol, selectedExpiry)}
              disabled={isLoadingChain}
              title="Refresh Option Chain & Greeks"
              className="inline-flex items-center justify-center w-8 h-8 rounded-md border border-nv-border bg-nv-canvas hover:bg-nv-surface-hover text-nv-ink-muted hover:text-nv-ink cursor-pointer disabled:opacity-40"
            >
              {isLoadingChain ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <RefreshCw className="w-3.5 h-3.5" />
              )}
            </button>

            <div
              className="inline-flex items-center h-8 p-0.5 rounded-md border border-nv-border bg-nv-canvas text-[11px]"
              title="Auto-stream live Option Chain snapshots for Straddle/OI migration tracking"
            >
              {([0, 15, 30, 60] as const).map((sec) => (
                <button
                  key={sec}
                  type="button"
                  onClick={() => setAutoPollSec(sec)}
                  className={`px-2 h-full rounded text-[11px] font-medium cursor-pointer num ${
                    autoPollSec === sec
                      ? 'bg-nv-primary text-nv-on-primary font-semibold'
                      : 'text-nv-ink-muted hover:text-nv-ink'
                  }`}
                >
                  {sec === 0 ? 'Stream Off' : `${sec}s`}
                </button>
              ))}
            </div>
          </div>

          {/* Spot + Volatility Readout + Honest Feed Status */}
          <div className="flex flex-wrap items-center gap-3 text-xs">
            <div className="num">
              <span className="text-nv-ink-subtle mr-1">Spot</span>
              <strong className="text-nv-ink text-[13px]">
                ₹{(chain?.spotPrice ?? 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}
              </strong>
              {intelligenceBrief.stock && (
                <span
                  className={`ml-1.5 text-[11px] font-medium ${
                    intelligenceBrief.stock.change1dPct >= 0 ? 'text-nv-positive' : 'text-nv-negative'
                  }`}
                >
                  {formatSignedPct(intelligenceBrief.stock.change1dPct)}
                </span>
              )}
            </div>

            <div className="num text-[11px] text-nv-ink-muted hidden xl:block whitespace-nowrap">
              IV <strong className="text-nv-ink">{chain?.atmIvPct?.toFixed(1) ?? '—'}%</strong>
              <span className="mx-1.5">·</span>
              HV20 <strong className="text-nv-ink">{chain?.hv20Pct?.toFixed(1) ?? '—'}%</strong>
              <span className="mx-1.5">·</span>
              VIX <strong className="text-nv-ink">{chain?.indiaVix?.toFixed(1) ?? '—'}</strong>
              <span className="mx-1.5">·</span>
              Lot <strong className="text-nv-ink">{chain?.lotSize ?? '—'}</strong>
              <span className="mx-1.5">·</span>
              DTE <strong className="text-nv-ink">{chain?.dteDays ?? '—'}d</strong>
            </div>

            <button
              type="button"
              onClick={onOpenBrokerModal}
              className={`inline-flex items-center gap-1.5 h-8 px-2.5 rounded-md border text-[11px] font-medium cursor-pointer transition-colors whitespace-nowrap ${
                isBrokerFeedLive
                  ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-500'
                  : 'bg-nv-canvas border-nv-border hover:border-nv-border-strong text-nv-ink-muted'
              }`}
              title="Switch or configure TrueData / Zerodha / Dhan / Fyers / Upstox feed"
            >
              <span
                className={`w-2 h-2 rounded-full ${
                  isBrokerFeedLive ? 'bg-emerald-500' : credsPresent ? 'bg-amber-500' : 'bg-nv-ink-subtle'
                }`}
              />
              <Link2 className="w-3 h-3" />
              <span>
                {isBrokerFeedLive
                  ? chain.sourceLabel
                  : credsPresent
                  ? `BSM Model (${brokerConfig.brokerId})`
                  : 'BSM · Connect Broker'}
              </span>
            </button>
          </div>
        </div>

        {/* App Intelligence Brief Strip */}
        <div className="pt-2 border-t border-nv-border flex flex-wrap items-center justify-between gap-2 text-[11px]">
          <div className="flex flex-wrap items-center gap-2 text-nv-ink-muted">
            {intelligenceBrief.stock ? (
              <>
                <span className="font-semibold text-nv-ink">
                  VGM {intelligenceBrief.stock.vgmGrade} ({intelligenceBrief.stock.vgmScore})
                </span>
                <span>·</span>
                {(() => {
                  const bZone =
                    intelligenceBrief.stock.forensics?.beneishFlag ??
                    intelligenceBrief.stock.beneishRiskFlag ??
                    'CLEAN';
                  const fScore =
                    intelligenceBrief.stock.forensics?.piotroskiScore ??
                    intelligenceBrief.stock.piotroskiFScore ??
                    '—';
                  return (
                    <span
                      className={
                        bZone === 'HIGH RISK'
                          ? 'text-nv-negative font-semibold'
                          : bZone === 'WATCH'
                          ? 'text-nv-warn font-medium'
                          : 'text-nv-positive font-medium'
                      }
                    >
                      Forensic {bZone} (F-Score {fScore})
                    </span>
                  );
                })()}
                {intelligenceBrief.sectorQuadrant && (
                  <>
                    <span>·</span>
                    <span>
                      Sector RRG:{' '}
                      <strong className="text-nv-ink">{intelligenceBrief.sectorQuadrant}</strong>
                    </span>
                  </>
                )}
                {intelligenceBrief.daysToBlackout !== null && (
                  <>
                    <span>·</span>
                    <span className="text-nv-warn font-medium">
                      Event Blackout: {intelligenceBrief.daysToBlackout}d
                    </span>
                  </>
                )}
                {intelligenceBrief.mfSignal && (
                  <>
                    <span>·</span>
                    <span>{intelligenceBrief.mfSignal}</span>
                  </>
                )}
              </>
            ) : (
              <>
                <span className="font-semibold text-nv-ink">Index Regime</span>
                <span>·</span>
                <span className="num">
                  Nifty Breadth:{' '}
                  <strong className="text-nv-ink">{intelligenceBrief.breadthBullPct}% Green</strong> (
                  {intelligenceBrief.gradeABCount} Grade A/B stocks)
                </span>
                {intelligenceBrief.fiiNetCr !== null && (
                  <>
                    <span>·</span>
                    <span
                      className={`num font-medium ${
                        intelligenceBrief.fiiNetCr >= 0 ? 'text-nv-positive' : 'text-nv-negative'
                      }`}
                    >
                      FII {intelligenceBrief.fiiNetCr >= 0 ? '+' : ''}
                      ₹{Math.round(intelligenceBrief.fiiNetCr).toLocaleString('en-IN')} Cr
                    </span>
                  </>
                )}
                {intelligenceBrief.diiNetCr !== null && (
                  <>
                    <span>·</span>
                    <span className="num text-nv-ink">
                      DII {intelligenceBrief.diiNetCr >= 0 ? '+' : ''}
                      ₹{Math.round(intelligenceBrief.diiNetCr).toLocaleString('en-IN')} Cr
                    </span>
                  </>
                )}
              </>
            )}

            {techSnap && (
              <>
                <span>·</span>
                <span className="num">
                  Tech:{' '}
                  <strong
                    className={
                      techSnap.supertrendDir === 'BULLISH' ? 'text-nv-positive' : 'text-nv-negative'
                    }
                  >
                    {techSnap.supertrendDir ?? 'NEUTRAL'}
                  </strong>{' '}
                  · RSI {techSnap.rsi14?.toFixed(0) ?? '—'} · ADX {techSnap.adx14?.toFixed(0) ?? '—'}
                  {techSnap.vpVal && techSnap.vpVah
                    ? ` · VA [${Math.round(techSnap.vpVal)}–${Math.round(techSnap.vpVah)}]`
                    : ''}
                </span>
              </>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleSnapToIntelligenceLevels}
              disabled={!chain}
              className="inline-flex items-center gap-1 h-7 px-2.5 rounded border border-nv-border bg-nv-canvas hover:bg-nv-surface-hover text-[11px] font-medium text-nv-ink cursor-pointer"
              title="Build Iron Condor anchored to Volume Profile Value Area or Option OI Walls"
            >
              <Zap className="w-3 h-3 text-nv-accent" />
              Snap to VP / OI Walls
            </button>
            <button
              type="button"
              onClick={() => onOpenChart(chain?.canonicalSymbol ?? selectedSymbol, activeStrategy.id)}
              className="inline-flex items-center gap-1 h-7 px-2.5 rounded border border-nv-border bg-nv-canvas hover:bg-nv-surface-hover text-[11px] font-medium text-nv-ink cursor-pointer"
            >
              <CandlestickChart className="w-3 h-3 text-nv-accent" />
              Open Chart
            </button>
          </div>
        </div>

        {intelligenceBrief.riskWarning && (
          <div className="flex items-center gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-nv-warn">
            <ShieldAlert className="w-4 h-4 shrink-0 text-nv-warn" />
            <span>{intelligenceBrief.riskWarning}</span>
          </div>
        )}

        {chain?.brokerNotice && (
          <div className="flex items-center gap-2 rounded-lg border border-nv-border bg-nv-canvas px-3 py-1.5 text-[11px] text-nv-ink-muted">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-nv-warn" />
            <span>{chain.brokerNotice}</span>
          </div>
        )}

        {chainError && (
          <div className="flex items-center gap-2 rounded-lg border border-nv-negative/40 bg-nv-negative/10 px-3 py-2 text-xs text-nv-negative">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{chainError}</span>
          </div>
        )}
      </div>

      {/* Streamlined 5-Tab Studio Navigation (grouped with secondary pills) */}
      <div className="bg-nv-surface border border-nv-border rounded-lg p-1.5 space-y-1.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1">
            {[
              {
                id: 'DESK_GROUP' as const,
                label: `Desk & Chain (${legs.length})`,
                icon: Compass,
                defaultTab: 'NIFTY_DESK' as const,
                members: ['NIFTY_DESK', 'EXPIRY_ALPHA', 'CHAIN', 'CONTRIB'] as const,
              },
              {
                id: 'FLOW_GROUP' as const,
                label: `Flow & OI (${fnoScannerData.summary.totalFno})`,
                icon: ShieldAlert,
                defaultTab: 'FLOW' as const,
                members: ['FLOW', 'SCANNER', 'REPLAY'] as const,
              },
              {
                id: 'VOL_GROUP' as const,
                label: 'Vol & Expiry',
                icon: Gauge,
                defaultTab: 'VOL_LAB' as const,
                members: ['VOL_LAB', 'EXPIRY'] as const,
              },
              {
                id: 'PAYOFF_GROUP' as const,
                label: 'Payoff',
                icon: Activity,
                defaultTab: 'PAYOFF' as const,
                members: ['PAYOFF'] as const,
              },
              {
                id: 'STRAT_GROUP' as const,
                label: `Strategies (${allStrategies.length})`,
                icon: Sliders,
                defaultTab: 'RULES' as const,
                members: ['RULES', 'BACKTEST_DEPLOY'] as const,
              },
            ].map((grp) => {
              const Icon = grp.icon;
              const active = (grp.members as readonly string[]).includes(activeTab);
              return (
                <button
                  key={grp.id}
                  type="button"
                  onClick={() => {
                    if (!active) setActiveTab(grp.defaultTab);
                  }}
                  className={`inline-flex items-center gap-1.5 h-8 px-2.5 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                    active
                      ? 'bg-nv-primary text-nv-on-primary font-semibold'
                      : 'text-nv-ink-muted hover:text-nv-ink hover:bg-nv-surface-hover'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>{grp.label}</span>
                </button>
              );
            })}
          </div>

          {(activeTab === 'CHAIN' ||
            activeTab === 'PAYOFF' ||
            activeTab === 'FLOW' ||
            activeTab === 'EXPIRY') && (
            <div className="flex items-center gap-2">
              <div className="text-[11px] num text-nv-ink-muted hidden md:block whitespace-nowrap">
                PoP <strong className="text-nv-ink">{payoffAnalysis.popPct.toFixed(1)}%</strong>
                <span className="mx-1.5">·</span>
              Margin{' '}
              <strong className="text-nv-ink">
                ₹{payoffAnalysis.estimatedMarginInr.toLocaleString('en-IN')}
              </strong>
            </div>
            <button
              type="button"
              disabled={legs.length === 0}
              onClick={() => {
                setBasketResult(null);
                setBasketModalOpen(true);
              }}
              className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md text-xs font-semibold bg-nv-positive hover:opacity-90 text-white disabled:opacity-40 cursor-pointer whitespace-nowrap"
            >
              <Zap className="w-3.5 h-3.5" />
              <span>
                Execute Basket ({brokerConfig.executionMode === 'LIVE_EXECUTION' ? 'Live' : 'Paper'})
              </span>
            </button>
          </div>
        )}
        </div>

        {/* Secondary pills for the active F&O group */}
        {(activeTab === 'NIFTY_DESK' || activeTab === 'EXPIRY_ALPHA' || activeTab === 'CHAIN' || activeTab === 'CONTRIB') && (
          <div className="flex flex-wrap items-center gap-1 pt-1 border-t border-nv-border/60">
            {[
              { id: 'NIFTY_DESK' as const, label: 'NIFTY / SENSEX Desk' },
              { id: 'EXPIRY_ALPHA' as const, label: 'Expiry Alpha v6' },
              { id: 'CHAIN' as const, label: `Option Chain (${legs.length})` },
              { id: 'CONTRIB' as const, label: 'Index Contrib & A/D' },
            ].map((p) => (
              <button
                key={p.id}
                type="button"
                data-testid={`fno-tab-${p.id.toLowerCase()}`}
                onClick={() => setActiveTab(p.id)}
                className={`px-2.5 py-1 rounded text-[11px] font-medium cursor-pointer border ${
                  activeTab === p.id
                    ? 'bg-sky-500/15 text-sky-400 border-sky-400/40'
                    : 'bg-nv-canvas text-nv-ink-muted border-transparent hover:text-nv-ink'
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>
        )}

        {(activeTab === 'FLOW' || activeTab === 'SCANNER' || activeTab === 'REPLAY') && (
          <div className="flex flex-wrap items-center gap-1 pt-1 border-t border-nv-border/60">
            {[
              { id: 'FLOW' as const, label: 'Flow & Triggers' },
              { id: 'SCANNER' as const, label: `OI Scanner (${fnoScannerData.summary.totalFno})` },
              { id: 'REPLAY' as const, label: 'Option Replay' },
            ].map((p) => (
              <button
                key={p.id}
                type="button"
                data-testid={`fno-tab-${p.id.toLowerCase()}`}
                onClick={() => setActiveTab(p.id)}
                className={`px-2.5 py-1 rounded text-[11px] font-medium cursor-pointer border ${
                  activeTab === p.id
                    ? 'bg-sky-500/15 text-sky-400 border-sky-400/40'
                    : 'bg-nv-canvas text-nv-ink-muted border-transparent hover:text-nv-ink'
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>
        )}

        {(activeTab === 'VOL_LAB' || activeTab === 'EXPIRY') && (
          <div className="flex flex-wrap items-center gap-1 pt-1 border-t border-nv-border/60">
            {[
              { id: 'VOL_LAB' as const, label: 'Vol Lab & GEX' },
              { id: 'EXPIRY' as const, label: 'Expiry & Straddle' },
            ].map((p) => (
              <button
                key={p.id}
                type="button"
                data-testid={`fno-tab-${p.id.toLowerCase()}`}
                onClick={() => setActiveTab(p.id)}
                className={`px-2.5 py-1 rounded text-[11px] font-medium cursor-pointer border ${
                  activeTab === p.id
                    ? 'bg-sky-500/15 text-sky-400 border-sky-400/40'
                    : 'bg-nv-canvas text-nv-ink-muted border-transparent hover:text-nv-ink'
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>
        )}

        {(activeTab === 'RULES' || activeTab === 'BACKTEST_DEPLOY') && (
          <div className="flex flex-wrap items-center gap-1 pt-1 border-t border-nv-border/60">
            {[
              { id: 'RULES' as const, label: `Rules (${allStrategies.length})` },
              {
                id: 'BACKTEST_DEPLOY' as const,
                label: `Backtest (${forwardTrades.filter((t) => t.status === 'OPEN').length})`,
              },
            ].map((p) => (
              <button
                key={p.id}
                type="button"
                data-testid={`fno-tab-${p.id.toLowerCase()}`}
                onClick={() => setActiveTab(p.id)}
                className={`px-2.5 py-1 rounded text-[11px] font-medium cursor-pointer border ${
                  activeTab === p.id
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

      {/* TAB: NIFTY & SENSEX EXPIRY ALPHA SUITE v6.0 */}
      {activeTab === 'EXPIRY_ALPHA' && <NiftyExpiryAlphaPanel />}

      {/* TAB: NIFTY & SENSEX OI COMMAND CENTER */}
      {activeTab === 'NIFTY_DESK' && (
        <NiftyIndexDeskPanel
          brokerConfig={brokerConfig}
          onOpenChart={(ticker, strategyId) => onOpenChart(ticker, strategyId)}
          onLoadLegsInPayoff={(nextLegs, label, targetSymbol) => {
            setSelectedSymbol(targetSymbol);
            setLegs(nextLegs);
            setActiveTemplateLabel(label);
            setActiveTab('PAYOFF');
            onNotify(`Loaded ${nextLegs.length}-leg ${targetSymbol} Playbook (${label}) into Payoff & Optimizer.`);
          }}
        />
      )}

      {/* TAB 0: F&O OI BUILDUP & PCR SCANNER */}
      {activeTab === 'SCANNER' && (
        <FnoOiScannerPanel
          rows={fnoScannerData.rows}
          summary={fnoScannerData.summary}
          onSelectChainSymbol={(ticker) => {
            setSelectedSymbol(ticker);
            setSelectedExpiry('');
            setActiveTab('CHAIN');
            onNotify(`Loaded live Option Chain & Greeks for ${ticker}.`);
          }}
          onOpenChart={(ticker) => onOpenChart(ticker)}
          onInspectStock={onInspectStock}
        />
      )}

      {/* TAB: QUANTSAPP FLOW, STRIKE BUILDUP MATRIX, TRIGGERS & BREADTH */}
      {activeTab === 'FLOW' && (
        <FnoFlowAndTriggersTab
          chain={chain}
          snapshots={chainSnapshots}
          futuresBasis={termStructure?.futuresBasis ?? null}
          fiiDiiFlows={fiiDiiFlows}
          scannerRows={fnoScannerData.rows}
          selectedSymbol={selectedSymbol}
          onSelectSymbol={(ticker) => {
            setSelectedSymbol(ticker);
            setSelectedExpiry('');
            onNotify(`Switched active underlying to ${ticker}.`);
          }}
          onOpenChart={(ticker) => onOpenChart(ticker)}
          onAddLegFromTrigger={(strike, side, action, ltp, iv) => {
            if (!chain) return;
            setLegs((prev) => [
              ...prev,
              {
                id: `trig_${Date.now()}_${strike}_${side}`,
                side: action,
                instrument: side,
                strike,
                expiryDate: chain.selectedExpiry,
                lots: 1,
                lotSize: chain.lotSize,
                entryPrice: ltp,
                ivPct: iv,
              },
            ]);
            setActiveTemplateLabel('Custom Squeeze / Trigger Structure');
            setActiveTab('PAYOFF');
            onNotify(`Added ${action} ${strike} ${side} from Trapped Writer Trigger.`);
          }}
        />
      )}

      {/* TAB: VOLATILITY LAB, 25D SKEW, TERM STRUCTURE & DEALER GEX */}
      {activeTab === 'VOL_LAB' && (
        <FnoVolLabTab
          chain={chain}
          termStructure={termStructure}
          isLoadingTermStructure={isLoadingTermStructure}
          onRefreshTermStructure={() => void loadTermStructure(selectedSymbol)}
          priceHistoryCloses={stockMap.get(selectedSymbol)?.priceHistory?.map((p) => p.close)}
          calendars={calendars}
        />
      )}

      {/* TAB: EXPIRY & ATM STRADDLE COCKPIT */}
      {activeTab === 'EXPIRY' && (
        <FnoExpiryCockpitTab
          chain={chain}
          snapshots={chainSnapshots}
          stocks={stocks}
          deals={deals}
          disclosures={reg30Disclosures}
          calendars={calendars}
          isDark={isDark}
          onInspectStock={onInspectStock}
          onOpenStraddleChart={(straddleSym) => {
            setChartDrawerInterval('15m');
            setChartDrawerSymbol(straddleSym);
          }}
          onLoadStraddleOrStrangle={(kind) => {
            if (!chain) return;
            const rows = [...chain.rows].sort((a, b) => a.strike - b.strike);
            const cIdx = Math.max(
              0,
              rows.findIndex((r) => r.strike === chain.atmStrike || r.isAtm)
            );
            const atm = rows[cIdx];
            if (!atm) return;
            const otmPe = rows[Math.max(0, cIdx - 2)] ?? atm;
            const otmCe = rows[Math.min(rows.length - 1, cIdx + 2)] ?? atm;

            if (kind === 'SHORT_STRADDLE') {
              setLegs([
                {
                  id: `exp_ce_${Date.now()}`,
                  side: 'SELL',
                  instrument: 'CE',
                  strike: atm.strike,
                  expiryDate: chain.selectedExpiry,
                  lots: 1,
                  lotSize: chain.lotSize,
                  entryPrice: atm.ce.ltp,
                  ivPct: atm.ce.iv,
                },
                {
                  id: `exp_pe_${Date.now() + 1}`,
                  side: 'SELL',
                  instrument: 'PE',
                  strike: atm.strike,
                  expiryDate: chain.selectedExpiry,
                  lots: 1,
                  lotSize: chain.lotSize,
                  entryPrice: atm.pe.ltp,
                  ivPct: atm.pe.iv,
                },
              ]);
              setActiveTemplateLabel(`ATM Short Straddle (${atm.strike})`);
            } else if (kind === 'SHORT_STRANGLE') {
              setLegs([
                {
                  id: `exp_ce_${Date.now()}`,
                  side: 'SELL',
                  instrument: 'CE',
                  strike: otmCe.strike,
                  expiryDate: chain.selectedExpiry,
                  lots: 1,
                  lotSize: chain.lotSize,
                  entryPrice: otmCe.ce.ltp,
                  ivPct: otmCe.ce.iv,
                },
                {
                  id: `exp_pe_${Date.now() + 1}`,
                  side: 'SELL',
                  instrument: 'PE',
                  strike: otmPe.strike,
                  expiryDate: chain.selectedExpiry,
                  lots: 1,
                  lotSize: chain.lotSize,
                  entryPrice: otmPe.pe.ltp,
                  ivPct: otmPe.pe.iv,
                },
              ]);
              setActiveTemplateLabel(`Short Strangle (${otmPe.strike}/${otmCe.strike})`);
            }
            setActiveTab('PAYOFF');
            onNotify(`Loaded ${kind.replace('_', ' ')} into Payoff & Matrix.`);
          }}
        />
      )}

      {/* TAB 1: OPTION CHAIN & ACTIVE LEG TRAY */}
      {activeTab === 'CHAIN' && (
        <div className="space-y-4">
          {/* Active Strategy Leg Tray */}
          <div className="bg-nv-surface border border-nv-border rounded-lg overflow-hidden">
            <div className="px-3.5 py-2.5 bg-nv-chrome border-b border-nv-border flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-semibold text-nv-ink">
                  Active Basket: {activeTemplateLabel} ({legs.length} Legs)
                </span>
                <div className="flex flex-wrap items-center gap-1">
                  {TRADITIONAL_FNO_TEMPLATES.slice(0, 6).map((tpl) => (
                    <button
                      key={tpl.id}
                      type="button"
                      onClick={() => handleApplyTemplate(tpl)}
                      className="h-6.5 px-2 text-[11px] font-medium rounded border border-nv-border bg-nv-canvas hover:bg-nv-surface-hover text-nv-ink-2 cursor-pointer"
                    >
                      {tpl.name}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => handleAddSyntheticLeg('FUT', 'BUY')}
                  className="inline-flex items-center gap-1 h-7 px-2 text-[11px] font-medium rounded border border-nv-border bg-nv-canvas hover:bg-nv-surface-hover text-nv-ink cursor-pointer"
                >
                  <Plus className="w-3 h-3" /> + FUT
                </button>
                <button
                  type="button"
                  onClick={() => handleAddSyntheticLeg('EQ', 'BUY')}
                  className="inline-flex items-center gap-1 h-7 px-2 text-[11px] font-medium rounded border border-nv-border bg-nv-canvas hover:bg-nv-surface-hover text-nv-ink cursor-pointer"
                >
                  <Plus className="w-3 h-3" /> + EQ
                </button>
                <button
                  type="button"
                  onClick={() => setLegs((prev) => prev.map((l) => ({ ...l, side: l.side === 'BUY' ? 'SELL' : 'BUY' })))}
                  disabled={legs.length === 0}
                  className="h-7 px-2 text-[11px] font-medium rounded border border-nv-border bg-nv-canvas hover:bg-nv-surface-hover text-nv-ink-muted cursor-pointer disabled:opacity-40"
                >
                  Flip Sides
                </button>
                <button
                  type="button"
                  onClick={() => setLegs([])}
                  disabled={legs.length === 0}
                  className="h-7 px-2 text-[11px] font-medium rounded border border-nv-border bg-nv-canvas hover:text-nv-negative text-nv-ink-muted cursor-pointer disabled:opacity-40"
                >
                  Clear
                </button>
              </div>
            </div>

            {legs.length === 0 ? (
              <div className="p-4 text-center text-xs text-nv-ink-subtle">
                Click <strong>B</strong> (Buy) or <strong>S</strong> (Sell) on any strike row in the Option Chain below, or choose a blueprint above.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="bg-nv-canvas border-b border-nv-border text-[11px] uppercase text-nv-ink-muted">
                    <tr>
                      <th className="px-3 py-2">Side</th>
                      <th className="px-2 py-2">Inst</th>
                      <th className="px-2 py-2">Strike</th>
                      <th className="px-2 py-2">Expiry</th>
                      <th className="px-2 py-2">Lots</th>
                      <th className="px-2 py-2 text-right">Entry ₹</th>
                      <th className="px-2 py-2 text-right">IV %</th>
                      <th className="px-3 py-2 text-right">Remove</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-nv-border/60 num">
                    {legs.map((leg) => (
                      <tr key={leg.id} className="hover:bg-nv-surface-hover/50">
                        <td className="px-3 py-1.5">
                          <button
                            type="button"
                            onClick={() =>
                              setLegs((prev) =>
                                prev.map((l) =>
                                  l.id === leg.id
                                    ? { ...l, side: l.side === 'BUY' ? 'SELL' : 'BUY' }
                                    : l
                                )
                              )
                            }
                            className={`px-2 py-0.5 rounded text-[11px] font-bold cursor-pointer ${
                              leg.side === 'BUY'
                                ? 'bg-emerald-500/15 text-nv-positive border border-emerald-500/30'
                                : 'bg-rose-500/15 text-nv-negative border border-rose-500/30'
                            }`}
                          >
                            {leg.side}
                          </button>
                        </td>
                        <td className="px-2 py-1.5 font-semibold text-nv-ink">{leg.instrument}</td>
                        <td className="px-2 py-1.5">
                          {leg.instrument === 'CE' || leg.instrument === 'PE' ? (
                            <select
                              value={leg.strike ?? chain?.atmStrike}
                              onChange={(e) => {
                                const k = Number(e.target.value);
                                const r = chain?.rows.find((row) => row.strike === k);
                                const q = r ? (leg.instrument === 'CE' ? r.ce : r.pe) : null;
                                setLegs((prev) =>
                                  prev.map((l) =>
                                    l.id === leg.id
                                      ? {
                                          ...l,
                                          strike: k,
                                          entryPrice: q ? q.ltp : l.entryPrice,
                                          ivPct: q ? q.iv : l.ivPct,
                                        }
                                      : l
                                  )
                                );
                              }}
                              className="h-7 px-1.5 bg-nv-canvas border border-nv-border rounded text-xs text-nv-ink"
                            >
                              {(chain?.rows ?? []).map((r) => (
                                <option key={r.strike} value={r.strike}>
                                  {r.strike}
                                </option>
                              ))}
                            </select>
                          ) : (
                            <span className="text-nv-ink-subtle">Spot / Fut</span>
                          )}
                        </td>
                        <td className="px-2 py-1.5">
                          <select
                            value={leg.expiryDate}
                            onChange={(e) =>
                              setLegs((prev) =>
                                prev.map((l) =>
                                  l.id === leg.id ? { ...l, expiryDate: e.target.value } : l
                                )
                              )
                            }
                            className="h-7 px-1.5 bg-nv-canvas border border-nv-border rounded text-xs text-nv-ink"
                          >
                            {(chain?.expiries ?? [leg.expiryDate]).map((exp) => (
                              <option key={exp} value={exp}>
                                {exp}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td className="px-2 py-1.5">
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() =>
                                setLegs((prev) =>
                                  prev.map((l) =>
                                    l.id === leg.id ? { ...l, lots: Math.max(1, l.lots - 1) } : l
                                  )
                                )
                              }
                              className="w-5 h-6 rounded border border-nv-border bg-nv-canvas text-nv-ink cursor-pointer"
                            >
                              -
                            </button>
                            <span className="w-6 text-center font-semibold text-nv-ink">
                              {leg.lots}
                            </span>
                            <button
                              type="button"
                              onClick={() =>
                                setLegs((prev) =>
                                  prev.map((l) =>
                                    l.id === leg.id ? { ...l, lots: l.lots + 1 } : l
                                  )
                                )
                              }
                              className="w-5 h-6 rounded border border-nv-border bg-nv-canvas text-nv-ink cursor-pointer"
                            >
                              +
                            </button>
                          </div>
                        </td>
                        <td className="px-2 py-1.5 text-right">
                          <input
                            type="number"
                            step="0.5"
                            value={leg.entryPrice}
                            onChange={(e) =>
                              setLegs((prev) =>
                                prev.map((l) =>
                                  l.id === leg.id
                                    ? { ...l, entryPrice: Math.max(0.05, Number(e.target.value) || 0.05) }
                                    : l
                                )
                              )
                            }
                            className="w-20 h-7 px-1.5 text-right bg-nv-canvas border border-nv-border rounded text-xs text-nv-ink"
                          />
                        </td>
                        <td className="px-2 py-1.5 text-right text-nv-ink-muted">
                          {leg.ivPct.toFixed(1)}%
                        </td>
                        <td className="px-3 py-1.5 text-right">
                          <button
                            type="button"
                            onClick={() => setLegs((prev) => prev.filter((l) => l.id !== leg.id))}
                            className="p-1 text-nv-ink-subtle hover:text-nv-negative cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Opstra Option Chain */}
          <div className="bg-nv-surface border border-nv-border rounded-lg overflow-hidden">
            <div className="px-3.5 py-2.5 bg-nv-chrome border-b border-nv-border flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex flex-wrap items-center gap-3 num text-nv-ink-muted">
                <span>
                  PCR (OI):{' '}
                  <strong
                    className={
                      (chain?.pcrOi ?? 1) >= 1.1
                        ? 'text-nv-positive'
                        : (chain?.pcrOi ?? 1) <= 0.75
                        ? 'text-nv-negative'
                        : 'text-nv-ink'
                    }
                  >
                    {chain?.pcrOi?.toFixed(2) ?? '—'}
                  </strong>
                </span>
                <span>·</span>
                <span>
                  Max Pain:{' '}
                  <strong className="text-nv-ink">
                    {chain?.maxPainStrike?.toLocaleString('en-IN') ?? '—'}
                  </strong>
                </span>
                <span>·</span>
                <span>
                  1σ Expected Range:{' '}
                  <strong className="text-nv-ink">
                    {chain
                      ? `${Math.round(chain.expectedMove1Sigma.lower).toLocaleString('en-IN')} – ${Math.round(
                          chain.expectedMove1Sigma.upper
                        ).toLocaleString('en-IN')}`
                      : '—'}
                  </strong>
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  data-testid="chain-open-near-fut-chart"
                  onClick={() => {
                    const canonical = chain?.canonicalSymbol ?? selectedSymbol;
                    setChartDrawerInterval('15m');
                    setChartDrawerSymbol(
                      chain?.nearFuturesSymbol ?? makeNearFuturesSymbol(canonical)
                    );
                  }}
                  className="inline-flex items-center gap-1 h-7 px-2.5 rounded border border-amber-500/40 bg-amber-500/12 text-amber-400 hover:bg-amber-500/20 text-[11px] font-mono font-semibold cursor-pointer whitespace-nowrap"
                >
                  <CandlestickChart className="w-3.5 h-3.5" />
                  <span>Near Fut Chart</span>
                </button>
                {chain && (
                  <button
                    type="button"
                    data-testid="chain-open-straddle-chart"
                    onClick={() => {
                      setChartDrawerInterval('15m');
                      setChartDrawerSymbol(
                        makeStraddleSymbol(
                          chain.canonicalSymbol ?? selectedSymbol,
                          chain.selectedExpiry,
                          chain.atmStrike
                        )
                      );
                    }}
                    className="inline-flex items-center gap-1 h-7 px-2.5 rounded border border-sky-500/40 bg-sky-500/12 text-sky-400 hover:bg-sky-500/20 text-[11px] font-mono font-semibold cursor-pointer whitespace-nowrap"
                  >
                    <Activity className="w-3.5 h-3.5" />
                    <span>ATM Straddle ({chain.atmStrike})</span>
                  </button>
                )}
                <label className="inline-flex items-center gap-1.5 text-[11px] text-nv-ink-muted cursor-pointer">
                  <input
                    type="checkbox"
                    checked={showOiGraph}
                    onChange={(e) => setShowOiGraph(e.target.checked)}
                  />
                  <span>Show OI Graph</span>
                </label>
                <label className="inline-flex items-center gap-1.5 text-[11px] text-nv-ink-muted cursor-pointer">
                  <input
                    type="checkbox"
                    checked={showGreeksCols}
                    onChange={(e) => setShowGreeksCols(e.target.checked)}
                  />
                  <span>Show Greeks (Δ · Γ · Θ · ν)</span>
                </label>
              </div>
            </div>

            {showOiGraph && chain && chain.rows && (() => {
              const totalCeOi = chain.rows.reduce((s, r) => s + r.ce.oi, 0);
              const totalPeOi = chain.rows.reduce((s, r) => s + r.pe.oi, 0);
              const totalCeChg = chain.rows.reduce((s, r) => s + r.ce.chgOi, 0);
              const totalPeChg = chain.rows.reduce((s, r) => s + r.pe.chgOi, 0);
              const sumOi = totalCeOi + totalPeOi;
              const putShare = sumOi > 0 ? (totalPeOi / sumOi) * 100 : 50;

              return (
                <div className="p-4 bg-nv-chrome border-b border-nv-border space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 bg-nv-surface p-1 rounded-lg border border-nv-border">
                      <button
                        type="button"
                        onClick={() => setOiGraphType('DISTRIBUTION')}
                        className={`px-2.5 py-1 rounded text-[11px] font-mono font-medium transition-colors cursor-pointer ${
                          oiGraphType === 'DISTRIBUTION'
                            ? 'bg-nv-primary text-nv-on-primary'
                            : 'text-nv-ink-muted hover:text-nv-ink'
                        }`}
                      >
                        1. OI Distribution (Walls)
                      </button>
                      <button
                        type="button"
                        onClick={() => setOiGraphType('CHANGE')}
                        className={`px-2.5 py-1 rounded text-[11px] font-mono font-medium transition-colors cursor-pointer ${
                          oiGraphType === 'CHANGE'
                            ? 'bg-nv-primary text-nv-on-primary'
                            : 'text-nv-ink-muted hover:text-nv-ink'
                        }`}
                      >
                        2. Change in OI (Buildup)
                      </button>
                      <button
                        type="button"
                        onClick={() => setOiGraphType('PCR_OVERVIEW')}
                        className={`px-2.5 py-1 rounded text-[11px] font-mono font-medium transition-colors cursor-pointer ${
                          oiGraphType === 'PCR_OVERVIEW'
                            ? 'bg-nv-primary text-nv-on-primary'
                            : 'text-nv-ink-muted hover:text-nv-ink'
                        }`}
                      >
                        3. PCR & Aggregate Overview
                      </button>
                    </div>

                    <div className="flex items-center gap-3 text-[11px] font-mono">
                      <span className="inline-flex items-center gap-1 text-nv-negative">
                        <span className="w-2.5 h-2.5 rounded-xs bg-[#FF3B69] inline-block" />
                        <span>Call (CE)</span>
                      </span>
                      <span className="inline-flex items-center gap-1 text-nv-positive">
                        <span className="w-2.5 h-2.5 rounded-xs bg-[#00E599] inline-block" />
                        <span>Put (PE)</span>
                      </span>
                    </div>
                  </div>

                  {oiGraphType === 'DISTRIBUTION' && (
                    <div className="h-[240px] w-full">
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart data={chain.rows} margin={{ top: 10, right: 10, left: 10, bottom: 20 }}>
                          <CartesianGrid strokeDasharray="3 3" stroke="#22304c" opacity={0.5} />
                          <XAxis
                            dataKey="strike"
                            stroke="#64748b"
                            tick={{ fontSize: 10 }}
                            tickFormatter={(val) => Number(val).toLocaleString('en-IN')}
                          />
                          <YAxis stroke="#64748b" tick={{ fontSize: 10 }} tickFormatter={formatOiCompact} />
                          <Tooltip
                            contentStyle={{
                              backgroundColor: '#0d1527',
                              borderColor: '#22304c',
                              borderRadius: '8px',
                              color: '#f8fafc',
                              fontSize: '11.5px',
                            }}
                            formatter={(val: unknown, name: any) => [
                              Number(val || 0).toLocaleString('en-IN'),
                              name === 'ce.oi' ? 'Call OI (Resistance)' : 'Put OI (Support)',
                            ]}
                            labelFormatter={(label) => `Strike: ₹${Number(label).toLocaleString('en-IN')}`}
                          />
                          <Bar dataKey="ce.oi" fill="#FF3B69" name="ce.oi" radius={[2, 2, 0, 0]} opacity={0.85} />
                          <Bar dataKey="pe.oi" fill="#00E599" name="pe.oi" radius={[2, 2, 0, 0]} opacity={0.85} />
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                  )}

                  {oiGraphType === 'CHANGE' && (
                    <div className="h-[240px] w-full">
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart data={chain.rows} margin={{ top: 10, right: 10, left: 10, bottom: 20 }}>
                          <CartesianGrid strokeDasharray="3 3" stroke="#22304c" opacity={0.5} />
                          <XAxis
                            dataKey="strike"
                            stroke="#64748b"
                            tick={{ fontSize: 10 }}
                            tickFormatter={(val) => Number(val).toLocaleString('en-IN')}
                          />
                          <YAxis stroke="#64748b" tick={{ fontSize: 10 }} tickFormatter={formatOiCompact} />
                          <Tooltip
                            contentStyle={{
                              backgroundColor: '#0d1527',
                              borderColor: '#22304c',
                              borderRadius: '8px',
                              color: '#f8fafc',
                              fontSize: '11.5px',
                            }}
                            formatter={(val: unknown, name: any) => [
                              Number(val || 0).toLocaleString('en-IN'),
                              name === 'ce.chgOi' ? 'Call Chg in OI' : 'Put Chg in OI',
                            ]}
                            labelFormatter={(label) => `Strike: ₹${Number(label).toLocaleString('en-IN')}`}
                          />
                          <Bar dataKey="ce.chgOi" fill="#FF3B69" name="ce.chgOi" radius={[2, 2, 0, 0]} opacity={0.85} />
                          <Bar dataKey="pe.chgOi" fill="#00E599" name="pe.chgOi" radius={[2, 2, 0, 0]} opacity={0.85} />
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                  )}

                  {oiGraphType === 'PCR_OVERVIEW' && (
                    <div className="p-4 bg-nv-surface rounded-xl border border-nv-border space-y-4">
                      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-center">
                        <div className="p-3 bg-nv-chrome rounded-lg border border-nv-border">
                          <div className="text-[11px] font-mono text-nv-ink-muted uppercase">Put-Call Ratio (PCR)</div>
                          <div className={`text-lg font-bold font-mono mt-1 ${
                            (chain.pcrOi ?? 1) >= 1.1 ? 'text-nv-positive' : (chain.pcrOi ?? 1) <= 0.75 ? 'text-nv-negative' : 'text-nv-ink'
                          }`}>
                            {chain.pcrOi?.toFixed(2) ?? '—'}
                          </div>
                        </div>
                        <div className="p-3 bg-nv-chrome rounded-lg border border-nv-border">
                          <div className="text-[11px] font-mono text-nv-ink-muted uppercase">Total Call OI (CE)</div>
                          <div className="text-lg font-bold font-mono text-nv-negative mt-1">
                            {formatOiCompact(totalCeOi)}
                          </div>
                        </div>
                        <div className="p-3 bg-nv-chrome rounded-lg border border-nv-border">
                          <div className="text-[11px] font-mono text-nv-ink-muted uppercase">Total Put OI (PE)</div>
                          <div className="text-lg font-bold font-mono text-nv-positive mt-1">
                            {formatOiCompact(totalPeOi)}
                          </div>
                        </div>
                        <div className="p-3 bg-nv-chrome rounded-lg border border-nv-border">
                          <div className="text-[11px] font-mono text-nv-ink-muted uppercase">Net OI Change</div>
                          <div className={`text-lg font-bold font-mono mt-1 ${
                            totalCeChg + totalPeChg >= 0 ? 'text-nv-positive' : 'text-nv-negative'
                          }`}>
                            {formatOiCompact(totalCeChg + totalPeChg)}
                          </div>
                        </div>
                      </div>

                      <div className="space-y-1.5">
                        <div className="flex justify-between text-xs font-mono text-nv-ink-muted">
                          <span>Put Support Share ({putShare.toFixed(1)}%)</span>
                          <span>Call Resistance Share ({(100 - putShare).toFixed(1)}%)</span>
                        </div>
                        <div className="h-3 w-full bg-nv-negative/30 rounded-full overflow-hidden flex">
                          <div
                            className="bg-nv-positive h-full transition-all"
                            style={{ width: `${putShare}%` }}
                            title="Put OI Share"
                          />
                          <div
                            className="bg-nv-negative h-full transition-all"
                            style={{ width: `${100 - putShare}%` }}
                            title="Call OI Share"
                          />
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              );
            })()}

            <div className="overflow-x-auto max-h-[540px] overflow-y-auto">
              <table className="w-full text-center border-collapse text-xs num">
                <thead className="bg-nv-canvas border-b border-nv-border text-[11px] uppercase text-nv-ink-muted sticky top-0 z-10">
                  <tr>
                    <th className="px-2 py-2 text-right">Call OI</th>
                    {showGreeksCols && (
                      <th className="px-1.5 py-2 text-right" title="Call Vega (ν per +1% IV)">
                        ν Vega
                      </th>
                    )}
                    {showGreeksCols && (
                      <th className="px-1.5 py-2 text-right" title="Call Gamma (Γ)">
                        Γ Gamma
                      </th>
                    )}
                    {showGreeksCols && (
                      <th className="px-1.5 py-2 text-right" title="Call Theta (Θ per day)">
                        Θ Theta
                      </th>
                    )}
                    {showGreeksCols && (
                      <th className="px-1.5 py-2 text-right" title="Call Delta (Δ)">
                        Δ Delta
                      </th>
                    )}
                    <th className="px-1.5 py-2 text-right">IV%</th>
                    <th className="px-2 py-2 text-right">Call LTP</th>
                    <th className="px-2 py-2">Add CE</th>
                    <th className="px-3 py-2 bg-nv-chrome text-nv-ink font-bold border-x border-nv-border">
                      Strike
                    </th>
                    <th className="px-2 py-2">Add PE</th>
                    <th className="px-2 py-2 text-left">Put LTP</th>
                    <th className="px-1.5 py-2 text-left">IV%</th>
                    {showGreeksCols && (
                      <th className="px-1.5 py-2 text-left" title="Put Delta (Δ)">
                        Δ Delta
                      </th>
                    )}
                    {showGreeksCols && (
                      <th className="px-1.5 py-2 text-left" title="Put Theta (Θ per day)">
                        Θ Theta
                      </th>
                    )}
                    {showGreeksCols && (
                      <th className="px-1.5 py-2 text-left" title="Put Gamma (Γ)">
                        Γ Gamma
                      </th>
                    )}
                    {showGreeksCols && (
                      <th className="px-1.5 py-2 text-left" title="Put Vega (ν per +1% IV)">
                        ν Vega
                      </th>
                    )}
                    <th className="px-2 py-2 text-left">Put OI</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-nv-border/50">
                  {(chain?.rows ?? []).map((row) => {
                    const ceBarW = Math.round((row.ce.oi / maxOiVisual) * 100);
                    const peBarW = Math.round((row.pe.oi / maxOiVisual) * 100);
                    const isMaxPain = chain?.maxPainStrike === row.strike;
                    const isCeWall = ceWallStrike === row.strike && row.ce.oi > 0;
                    const isPeWall = peWallStrike === row.strike && row.pe.oi > 0;
                    const ceLiq = computeOptionLiquidityRating({ ltp: row.ce.ltp, volume: row.ce.volume, oi: row.ce.oi });
                    const peLiq = computeOptionLiquidityRating({ ltp: row.pe.ltp, volume: row.pe.volume, oi: row.pe.oi });
                    const ceIntent = classifyOptionBuildup(
                      row.ce.chgOi,
                      row.ce.chgOi < 0 && row.strike >= (chain?.spotPrice ?? 0) ? 1 : -1
                    );
                    const peIntent = classifyOptionBuildup(
                      row.pe.chgOi,
                      row.pe.chgOi < 0 && row.strike <= (chain?.spotPrice ?? 0) ? 1 : -1
                    );
                    return (
                      <tr
                        key={row.strike}
                        className={`hover:bg-nv-surface-hover/60 ${
                          row.isAtm ? 'bg-nv-accent/10 font-semibold' : ''
                        }`}
                      >
                        <td className="px-2 py-1.5 text-right relative">
                          <div
                            className="absolute right-0 top-1 bottom-1 bg-rose-500/15 pointer-events-none"
                            style={{ width: `${ceBarW}%` }}
                          />
                          <div className="relative z-10 text-nv-ink-2 flex items-center justify-end gap-1">
                            {isCeWall && (
                              <span className="px-1 py-0 rounded bg-rose-500/20 text-rose-700 dark:text-rose-300 border border-rose-500/40 text-[8.5px] font-bold">
                                CE WALL
                              </span>
                            )}
                            <span
                              className="text-[9px] text-amber-700 dark:text-amber-300 font-mono"
                              title={`CE Liquidity ${ceLiq.rating.toFixed(1)}/5.0 (${ceLiq.label})`}
                            >
                              {ceLiq.rating.toFixed(1)}★
                            </span>
                            <span>{formatOiCompact(row.ce.oi)}</span>
                          </div>
                          <div className="relative z-10 text-[10px] text-nv-ink-subtle">
                            {row.ce.chgOi >= 0 ? '+' : ''}
                            {formatOiCompact(row.ce.chgOi)} ·{' '}
                            <span
                              className={
                                ceIntent === 'SHORT_COVERING'
                                  ? 'text-nv-info'
                                  : ceIntent === 'SHORT_BUILDUP'
                                  ? 'text-nv-negative'
                                  : 'text-nv-ink-muted'
                              }
                            >
                              {ceIntent === 'SHORT_COVERING'
                                ? 'Cover'
                                : ceIntent === 'SHORT_BUILDUP'
                                ? 'Write'
                                : ceIntent === 'LONG_UNWINDING'
                                ? 'Unwind'
                                : 'Build'}
                            </span>
                          </div>
                        </td>
                        {showGreeksCols && (
                          <td className="px-1.5 py-1.5 text-right text-nv-ink-subtle">
                            {row.ce.vega.toFixed(1)}
                          </td>
                        )}
                        {showGreeksCols && (
                          <td className="px-1.5 py-1.5 text-right text-nv-ink-subtle">
                            {row.ce.gamma.toFixed(4)}
                          </td>
                        )}
                        {showGreeksCols && (
                          <td className="px-1.5 py-1.5 text-right text-nv-ink-subtle">
                            {row.ce.theta.toFixed(1)}
                          </td>
                        )}
                        {showGreeksCols && (
                          <td className="px-1.5 py-1.5 text-right text-nv-ink-muted">
                            {row.ce.delta.toFixed(2)}
                          </td>
                        )}
                        <td className="px-1.5 py-1.5 text-right text-nv-ink-muted">
                          {row.ce.iv.toFixed(1)}
                        </td>
                        <td className="px-2 py-1.5 text-right font-semibold text-nv-ink">
                          {row.ce.ltp.toFixed(2)}
                        </td>
                        <td className="px-1.5 py-1.5">
                          <div className="inline-flex gap-1">
                            <button
                              type="button"
                              onClick={() => handleToggleLegFromChain(row.strike, 'CE', 'BUY', row.ce)}
                              className="w-5 h-5 rounded text-[11px] font-bold bg-emerald-500/15 text-nv-positive hover:bg-emerald-500/30 cursor-pointer"
                              title={`Buy ${row.strike} CE @ ₹${row.ce.ltp}`}
                            >
                              B
                            </button>
                            <button
                              type="button"
                              onClick={() => handleToggleLegFromChain(row.strike, 'CE', 'SELL', row.ce)}
                              className="w-5 h-5 rounded text-[11px] font-bold bg-rose-500/15 text-nv-negative hover:bg-rose-500/30 cursor-pointer"
                              title={`Sell ${row.strike} CE @ ₹${row.ce.ltp}`}
                            >
                              S
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                const canonical = chain?.canonicalSymbol ?? selectedSymbol;
                                const exp = chain?.selectedExpiry ?? selectedExpiry;
                                const ceContractSym =
                                  row.ce.symbol ||
                                  makeOptionContractSymbol(canonical, exp, row.strike, 'CE');
                                setChartDrawerInterval('15m');
                                setChartDrawerSymbol(ceContractSym);
                              }}
                              className="w-5 h-5 rounded inline-flex items-center justify-center bg-sky-500/12 text-sky-400 hover:bg-sky-500/25 cursor-pointer"
                              title={`Open ${row.strike} CE Chart`}
                              aria-label={`Open ${row.strike} CE Chart`}
                            >
                              <CandlestickChart className="w-3 h-3" />
                            </button>
                          </div>
                        </td>

                        <td className="px-3 py-1.5 bg-nv-chrome border-x border-nv-border font-bold text-nv-ink">
                          {row.strike.toLocaleString('en-IN')}
                          {row.isAtm ? ' · ATM' : isMaxPain ? ' · MP' : ''}
                        </td>

                        <td className="px-1.5 py-1.5">
                          <div className="inline-flex gap-1">
                            <button
                              type="button"
                              onClick={() => handleToggleLegFromChain(row.strike, 'PE', 'BUY', row.pe)}
                              className="w-5 h-5 rounded text-[11px] font-bold bg-emerald-500/15 text-nv-positive hover:bg-emerald-500/30 cursor-pointer"
                              title={`Buy ${row.strike} PE @ ₹${row.pe.ltp}`}
                            >
                              B
                            </button>
                            <button
                              type="button"
                              onClick={() => handleToggleLegFromChain(row.strike, 'PE', 'SELL', row.pe)}
                              className="w-5 h-5 rounded text-[11px] font-bold bg-rose-500/15 text-nv-negative hover:bg-rose-500/30 cursor-pointer"
                              title={`Sell ${row.strike} PE @ ₹${row.pe.ltp}`}
                            >
                              S
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                const canonical = chain?.canonicalSymbol ?? selectedSymbol;
                                const exp = chain?.selectedExpiry ?? selectedExpiry;
                                const peContractSym =
                                  row.pe.symbol ||
                                  makeOptionContractSymbol(canonical, exp, row.strike, 'PE');
                                setChartDrawerInterval('15m');
                                setChartDrawerSymbol(peContractSym);
                              }}
                              className="w-5 h-5 rounded inline-flex items-center justify-center bg-sky-500/12 text-sky-400 hover:bg-sky-500/25 cursor-pointer"
                              title={`Open ${row.strike} PE Chart`}
                              aria-label={`Open ${row.strike} PE Chart`}
                            >
                              <CandlestickChart className="w-3 h-3" />
                            </button>
                          </div>
                        </td>
                        <td className="px-2 py-1.5 text-left font-semibold text-nv-ink">
                          {row.pe.ltp.toFixed(2)}
                        </td>
                        <td className="px-1.5 py-1.5 text-left text-nv-ink-muted">
                          {row.pe.iv.toFixed(1)}
                        </td>
                        {showGreeksCols && (
                          <td className="px-1.5 py-1.5 text-left text-nv-ink-muted">
                            {row.pe.delta.toFixed(2)}
                          </td>
                        )}
                        {showGreeksCols && (
                          <td className="px-1.5 py-1.5 text-left text-nv-ink-subtle">
                            {row.pe.theta.toFixed(1)}
                          </td>
                        )}
                        {showGreeksCols && (
                          <td className="px-1.5 py-1.5 text-left text-nv-ink-subtle">
                            {row.pe.gamma.toFixed(4)}
                          </td>
                        )}
                        {showGreeksCols && (
                          <td className="px-1.5 py-1.5 text-left text-nv-ink-subtle">
                            {row.pe.vega.toFixed(1)}
                          </td>
                        )}
                        <td className="px-2 py-1.5 text-left relative">
                          <div
                            className="absolute left-0 top-1 bottom-1 bg-emerald-500/15 pointer-events-none"
                            style={{ width: `${peBarW}%` }}
                          />
                          <div className="relative z-10 text-nv-ink-2 flex items-center gap-1">
                            <span>{formatOiCompact(row.pe.oi)}</span>
                            <span
                              className="text-[9px] text-amber-700 dark:text-amber-300 font-mono"
                              title={`PE Liquidity ${peLiq.rating.toFixed(1)}/5.0 (${peLiq.label})`}
                            >
                              {peLiq.rating.toFixed(1)}★
                            </span>
                            {isPeWall && (
                              <span className="px-1 py-0 rounded bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 border border-emerald-500/40 text-[8.5px] font-bold">
                                PE WALL
                              </span>
                            )}
                          </div>
                          <div className="relative z-10 text-[10px] text-nv-ink-subtle">
                            {row.pe.chgOi >= 0 ? '+' : ''}
                            {formatOiCompact(row.pe.chgOi)} ·{' '}
                            <span
                              className={
                                peIntent === 'SHORT_COVERING'
                                  ? 'text-nv-info'
                                  : peIntent === 'SHORT_BUILDUP'
                                  ? 'text-nv-positive'
                                  : 'text-nv-ink-muted'
                              }
                            >
                              {peIntent === 'SHORT_COVERING'
                                ? 'Cover'
                                : peIntent === 'SHORT_BUILDUP'
                                ? 'Write'
                                : peIntent === 'LONG_UNWINDING'
                                ? 'Unwind'
                                : 'Build'}
                            </span>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              {(chain?.rows ?? []).length === 0 && (
                <div className="py-12 px-6 text-center space-y-3 bg-nv-surface/50">
                  <div className="text-sm font-semibold text-nv-ink">
                    {isLoadingChain
                      ? `Loading ${selectedSymbol} Option Chain...`
                      : `Connect a Broker for Live ${selectedSymbol} Option Chain & Greeks`}
                  </div>
                  <p className="text-xs text-nv-ink-muted max-w-md mx-auto">
                    {chainError ||
                      'Live strike-by-strike LTP, Open Interest, and Black-Scholes Greeks stream directly when Fyers, Dhan, or Upstox is connected. You can still screen all 200+ F&O stocks right now in the OI & PCR Scanner.'}
                  </p>
                  <div className="flex items-center justify-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={onOpenBrokerModal}
                      className="inline-flex items-center gap-1.5 h-8 px-3.5 text-xs font-semibold text-nv-on-primary bg-nv-primary hover:bg-nv-primary-hover rounded-md cursor-pointer"
                    >
                      <Link2 className="w-3.5 h-3.5" />
                      <span>Connect Broker</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveTab('SCANNER')}
                      className="inline-flex items-center gap-1.5 h-8 px-3.5 text-xs font-medium text-nv-ink bg-nv-surface-2 hover:bg-nv-surface-hover border border-nv-border rounded-md cursor-pointer"
                    >
                      <BarChart3 className="w-3.5 h-3.5 text-nv-accent" />
                      <span>Open OI &amp; PCR Scanner</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: PAYOFF, GREEKS & STRESS LAB */}
      {activeTab === 'PAYOFF' && (
        <div className="space-y-4">
          {/* Top 6 KPI Metrics */}
          <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3 num">
            <div className="bg-nv-surface border border-nv-border rounded-lg p-3">
              <div className="text-[11px] text-nv-ink-muted">Max Profit (Expiry)</div>
              <div className="text-base font-bold text-nv-positive mt-1">
                {payoffAnalysis.isUnlimitedProfit
                  ? 'Unlimited'
                  : `₹${Math.round(payoffAnalysis.maxProfitInr).toLocaleString('en-IN')}`}
              </div>
              <div className="text-[11px] text-nv-ink-subtle mt-0.5">
                {payoffAnalysis.isNetCredit ? 'Net Credit' : 'Net Debit'}: ₹
                {Math.abs(Math.round(payoffAnalysis.netPremiumInr)).toLocaleString('en-IN')}
              </div>
            </div>

            <div className="bg-nv-surface border border-nv-border rounded-lg p-3">
              <div className="text-[11px] text-nv-ink-muted">Max Loss (Expiry)</div>
              <div className="text-base font-bold text-nv-negative mt-1">
                {payoffAnalysis.isUnlimitedLoss
                  ? 'Unlimited'
                  : `₹${Math.round(payoffAnalysis.maxLossInr).toLocaleString('en-IN')}`}
              </div>
              <div className="text-[11px] text-nv-ink-subtle mt-0.5">
                R:R{' '}
                {payoffAnalysis.riskRewardRatio !== null
                  ? `1 : ${payoffAnalysis.riskRewardRatio.toFixed(2)}`
                  : 'Asymmetric'}
              </div>
            </div>

            <div className="bg-nv-surface border border-nv-border rounded-lg p-3">
              <div className="text-[11px] text-nv-ink-muted">Log-Normal PoP</div>
              <div className="text-base font-bold text-nv-ink mt-1">
                {payoffAnalysis.popPct.toFixed(1)}%
              </div>
              <div className="text-[11px] text-nv-ink-subtle mt-0.5">
                Nearest DTE: {payoffAnalysis.nearestDteDays}d
              </div>
            </div>

            <div className="bg-nv-surface border border-nv-border rounded-lg p-3">
              <div className="text-[11px] text-nv-ink-muted">Breakevens</div>
              <div className="text-sm font-bold text-nv-ink mt-1 truncate">
                {payoffAnalysis.breakevens.length > 0
                  ? payoffAnalysis.breakevens
                      .map((b) => Math.round(b).toLocaleString('en-IN'))
                      .join(' / ')
                  : 'None'}
              </div>
              <div className="text-[11px] text-nv-ink-subtle mt-0.5">
                1σ: {Math.round(payoffAnalysis.expectedMove1Sigma.lower)}–
                {Math.round(payoffAnalysis.expectedMove1Sigma.upper)}
              </div>
            </div>

            <div className="bg-nv-surface border border-nv-border rounded-lg p-3">
              <div className="text-[11px] text-nv-ink-muted">Stressed MTM P&amp;L</div>
              <div
                className={`text-base font-bold mt-1 ${
                  payoffAnalysis.stressedPnl >= 0 ? 'text-nv-positive' : 'text-nv-negative'
                }`}
              >
                {payoffAnalysis.stressedPnl >= 0 ? '+' : ''}
                ₹{Math.round(payoffAnalysis.stressedPnl).toLocaleString('en-IN')}
              </div>
              <div className="text-[11px] text-nv-ink-subtle mt-0.5">
                At Spot ₹{Math.round(payoffAnalysis.stressedSpot).toLocaleString('en-IN')}
              </div>
            </div>

            <div className="bg-nv-surface border border-nv-border rounded-lg p-3">
              <div className="text-[11px] text-nv-ink-muted">Est. SPAN Margin</div>
              <div className="text-base font-bold text-nv-ink mt-1">
                ₹{payoffAnalysis.estimatedMarginInr.toLocaleString('en-IN')}
              </div>
              <div className="text-[11px] text-nv-ink-subtle mt-0.5">
                Hedge-offset adjusted
              </div>
            </div>
          </div>

          {/* Chart + Stress Sliders */}
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
            <div className="xl:col-span-8 bg-nv-surface border border-nv-border rounded-lg p-3.5">
              <PayoffAndStressChart
                curve={payoffAnalysis.curve}
                spotPrice={chain?.spotPrice ?? 24000}
                stressedSpot={payoffAnalysis.stressedSpot}
                breakevens={payoffAnalysis.breakevens}
                maxPainStrike={chain?.maxPainStrike}
                expectedMove1Sigma={payoffAnalysis.expectedMove1Sigma}
                spotShockPct={spotShockPct}
                targetDteLabel={`${targetDteSlider}d`}
              />
            </div>

            <div className="xl:col-span-4 bg-nv-surface border border-nv-border rounded-lg p-4 flex flex-col justify-between space-y-4">
              <div className="space-y-4">
                <div className="flex items-center justify-between border-b border-nv-border pb-2">
                  <h3 className="text-xs font-semibold text-nv-ink">
                    Greeks &amp; Scenario Stress Lab
                  </h3>
                  <button
                    type="button"
                    onClick={() => {
                      setSpotShockPct(0);
                      setIvShockPct(0);
                      setTargetDteSlider(0);
                    }}
                    className="inline-flex items-center gap-1 text-[11px] text-nv-ink-muted hover:text-nv-ink cursor-pointer"
                  >
                    <RotateCcw className="w-3 h-3" /> Reset
                  </button>
                </div>

                <label className="block space-y-1 text-xs">
                  <div className="flex justify-between">
                    <span className="text-nv-ink-muted">Spot Shock</span>
                    <strong className="num text-nv-ink">
                      {spotShockPct > 0 ? '+' : ''}
                      {spotShockPct.toFixed(1)}% (₹{Math.round(payoffAnalysis.stressedSpot).toLocaleString('en-IN')})
                    </strong>
                  </div>
                  <input
                    type="range"
                    min={-15}
                    max={15}
                    step={0.5}
                    value={spotShockPct}
                    onChange={(e) => setSpotShockPct(Number(e.target.value))}
                    className="w-full"
                  />
                </label>

                <label className="block space-y-1 text-xs">
                  <div className="flex justify-between">
                    <span className="text-nv-ink-muted">IV Crush / Spike</span>
                    <strong className="num text-nv-ink">
                      {ivShockPct > 0 ? '+' : ''}
                      {ivShockPct.toFixed(1)}% vol
                    </strong>
                  </div>
                  <input
                    type="range"
                    min={-10}
                    max={25}
                    step={0.5}
                    value={ivShockPct}
                    onChange={(e) => setIvShockPct(Number(e.target.value))}
                    className="w-full"
                  />
                </label>

                <label className="block space-y-1 text-xs">
                  <div className="flex justify-between">
                    <span className="text-nv-ink-muted">Days Elapsed (Theta Decay)</span>
                    <strong className="num text-nv-ink">
                      T+{targetDteSlider}d / {chain?.dteDays ?? 7}d
                    </strong>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={Math.max(1, chain?.dteDays ?? 7)}
                    step={1}
                    value={targetDteSlider}
                    onChange={(e) => setTargetDteSlider(Number(e.target.value))}
                    className="w-full"
                  />
                </label>
              </div>

              {/* Net Portfolio Greeks */}
              <div className="pt-3 border-t border-nv-border grid grid-cols-2 gap-2.5 num text-xs">
                <div className="bg-nv-canvas border border-nv-border rounded p-2">
                  <div className="text-[11px] text-nv-ink-muted">Net Delta (Lots)</div>
                  <div className="font-bold text-nv-ink mt-0.5">
                    {payoffAnalysis.netGreeks.delta >= 0 ? '+' : ''}
                    {payoffAnalysis.netGreeks.delta.toFixed(3)}
                  </div>
                </div>
                <div className="bg-nv-canvas border border-nv-border rounded p-2">
                  <div className="text-[11px] text-nv-ink-muted">Net Theta / Day</div>
                  <div
                    className={`font-bold mt-0.5 ${
                      payoffAnalysis.netGreeks.thetaPerDay >= 0
                        ? 'text-nv-positive'
                        : 'text-nv-negative'
                    }`}
                  >
                    {payoffAnalysis.netGreeks.thetaPerDay >= 0 ? '+' : ''}
                    ₹{Math.round(payoffAnalysis.netGreeks.thetaPerDay).toLocaleString('en-IN')}
                  </div>
                </div>
                <div className="bg-nv-canvas border border-nv-border rounded p-2">
                  <div className="text-[11px] text-nv-ink-muted">Net Gamma</div>
                  <div className="font-bold text-nv-ink mt-0.5">
                    {payoffAnalysis.netGreeks.gamma.toFixed(4)}
                  </div>
                </div>
                <div className="bg-nv-canvas border border-nv-border rounded p-2">
                  <div className="text-[11px] text-nv-ink-muted">Net Vega (per 1% IV)</div>
                  <div className="font-bold text-nv-ink mt-0.5">
                    {payoffAnalysis.netGreeks.vegaPerPct >= 0 ? '+' : ''}
                    ₹{Math.round(payoffAnalysis.netGreeks.vegaPerPct).toLocaleString('en-IN')}
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Per-Leg Greeks & Stressed P&L Table */}
          {legs.length > 0 && (
            <div className="bg-nv-surface border border-nv-border rounded-lg overflow-hidden">
              <table className="w-full text-left border-collapse text-xs num">
                <thead className="bg-nv-chrome border-b border-nv-border text-[11px] uppercase text-nv-ink-muted">
                  <tr>
                    <th className="px-3 py-2">Leg</th>
                    <th className="px-2 py-2 text-right">Qty</th>
                    <th className="px-2 py-2 text-right">Entry ₹</th>
                    <th className="px-2 py-2 text-right">Stressed Mark ₹</th>
                    <th className="px-2 py-2 text-right">Δ</th>
                    <th className="px-2 py-2 text-right">Θ/day ₹</th>
                    <th className="px-2 py-2 text-right">ν ₹</th>
                    <th className="px-3 py-2 text-right">Stressed P&amp;L</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-nv-border/60">
                  {legs.map((leg, i) => {
                    const g = payoffAnalysis.perLeg[i];
                    if (!g) return null;
                    return (
                      <tr key={leg.id}>
                        <td className="px-3 py-2 font-semibold text-nv-ink">
                          <span
                            className={
                              leg.side === 'BUY' ? 'text-nv-positive mr-1.5' : 'text-nv-negative mr-1.5'
                            }
                          >
                            {leg.side}
                          </span>
                          {leg.strike ? `${leg.strike} ` : ''}
                          {leg.instrument} ({leg.expiryDate})
                        </td>
                        <td className="px-2 py-2 text-right">{leg.lots * leg.lotSize}</td>
                        <td className="px-2 py-2 text-right">{leg.entryPrice.toFixed(2)}</td>
                        <td className="px-2 py-2 text-right">{g.currentMarkPrice.toFixed(2)}</td>
                        <td className="px-2 py-2 text-right">{g.delta.toFixed(3)}</td>
                        <td className="px-2 py-2 text-right">{Math.round(g.thetaPerDay)}</td>
                        <td className="px-2 py-2 text-right">{Math.round(g.vegaPerPct)}</td>
                        <td
                          className={`px-3 py-2 text-right font-semibold ${
                            g.stressedPnl >= 0 ? 'text-nv-positive' : 'text-nv-negative'
                          }`}
                        >
                          {g.stressedPnl >= 0 ? '+' : ''}
                          ₹{Math.round(g.stressedPnl).toLocaleString('en-IN')}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          <FnoOptimizerAndMatrixPanel
            chain={chain}
            nextExpiryChain={nextExpiryChain}
            legs={legs}
            payoffAnalysis={payoffAnalysis}
            onApplyStrategyLegs={(nextLegs, label) => {
              setLegs(nextLegs);
              setActiveTemplateLabel(label);
              onNotify(`Loaded ${label} (${nextLegs.length} legs) into Payoff & Basket.`);
            }}
          />
        </div>
      )}

      {/* TAB 3: STRATEGY CATALOG & RULE STUDIO */}
      {activeTab === 'RULES' && (
        <RuleBuilderAndCatalogTab
          allStrategies={allStrategies}
          customStrategies={customStrategies}
          activeStrategy={activeStrategy}
          onSelectStrategy={setActiveStrategy}
          onSaveCustomStrategy={onSaveCustomStrategy}
          onDeleteCustomStrategy={onDeleteCustomStrategy}
          onApplyTraditionalTemplate={handleApplyTemplate}
          onSyncLegsFromStrategy={handleSyncLegsFromStrategy}
          onNotify={onNotify}
        />
      )}

      {/* TAB 4: SIGNAL CHECK, BACKTEST & DEPLOY */}
      {activeTab === 'CONTRIB' && (
        <Suspense fallback={<div className="p-6 text-center text-xs text-nv-ink-muted">Loading Index Contribution...</div>}>
          <IndexContributionPanel />
        </Suspense>
      )}

      {activeTab === 'REPLAY' && (
        <Suspense fallback={<div className="p-6 text-center text-xs text-nv-ink-muted">Loading Option Replay...</div>}>
          <OptionReplayPanel />
        </Suspense>
      )}

      {activeTab === 'BACKTEST_DEPLOY' && (
        <div className="space-y-4">
          {/* Action Strip */}
          <div className="bg-nv-surface border border-nv-border rounded-lg p-3.5 flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="text-xs font-semibold text-nv-ink">
                Selected Engine Strategy: {activeStrategy.name}
              </div>
              <div className="text-[11px] text-nv-ink-subtle mt-0.5">
                {activeStrategy.segment} · {activeStrategy.regime} · {activeStrategy.instrumentType} ·
                Forward Active Deployments: {forwardDeploymentsCount}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void handleEvaluateSignal()}
                disabled={isEvaluatingSignal}
                className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg border border-nv-border bg-nv-canvas hover:bg-nv-surface-hover text-xs font-medium text-nv-ink cursor-pointer disabled:opacity-40"
              >
                {isEvaluatingSignal ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <CheckCircle2 className="w-3.5 h-3.5 text-nv-accent" />
                )}
                Check Signal on {selectedSymbol}
              </button>

              <select
                value={backtestScope}
                onChange={(e) => setBacktestScope(e.target.value as 'SINGLE' | 'FNO_TOP20')}
                className="h-8 px-2 bg-nv-canvas border border-nv-border rounded-lg text-xs text-nv-ink"
              >
                <option value="SINGLE">{selectedSymbol} Only</option>
                <option value="FNO_TOP20">{selectedSymbol} + Top 20 F&amp;O</option>
              </select>

              <select
                value={backtestLookback}
                onChange={(e) => setBacktestLookback(Number(e.target.value) as 90 | 180 | 365)}
                className="h-8 px-2 bg-nv-canvas border border-nv-border rounded-lg text-xs num text-nv-ink"
              >
                <option value={90}>90D</option>
                <option value={180}>180D</option>
                <option value={365}>365D</option>
              </select>

              <button
                type="button"
                onClick={() => void handleRunStrategyBacktest()}
                disabled={isRunningBacktest}
                className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-nv-primary hover:bg-nv-primary-hover text-xs font-semibold text-nv-on-primary cursor-pointer disabled:opacity-40"
              >
                {isRunningBacktest ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Play className="w-3.5 h-3.5" />
                )}
                Run Engine Backtest
              </button>

              <button
                type="button"
                onClick={() => void handleDeployForward()}
                className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg border border-emerald-500/40 bg-emerald-500/15 hover:bg-emerald-500/25 text-xs font-semibold text-nv-positive cursor-pointer"
              >
                <Rocket className="w-3.5 h-3.5" />
                Deploy 60s Forward Engine
              </button>
            </div>
          </div>

          {/* Signal Evaluation Diagnostic */}
          {signalDiag && (
            <div className="bg-nv-surface border border-nv-border rounded-lg p-3.5 space-y-2 text-xs">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 font-semibold">
                  {signalDiag.matched ? (
                    <span className="text-nv-positive">
                      SIGNAL MATCHED on {selectedSymbol} ({signalDiag.signal?.confidenceScore}% conf)
                    </span>
                  ) : (
                    <span className="text-nv-warn">
                      NO SIGNAL RIGHT NOW on {selectedSymbol}
                    </span>
                  )}
                </div>
                {signalDiag.snapshot && (
                  <span className="num text-[11px] text-nv-ink-muted">
                    Close ₹{signalDiag.snapshot.close} · RSI14 {signalDiag.snapshot.rsi14?.toFixed(1) ?? '—'} ·
                    ADX {signalDiag.snapshot.adx14?.toFixed(1) ?? '—'} · IVR{' '}
                    {signalDiag.snapshot.ivRank?.toFixed(0) ?? '—'}
                  </span>
                )}
              </div>

              {signalDiag.matched && signalDiag.signal ? (
                <div className="space-y-1 text-nv-ink-2">
                  <div>
                    Entry ₹{signalDiag.signal.entryPrice} · SL ₹{signalDiag.signal.suggestedStopLoss} ·
                    Target ₹{signalDiag.signal.suggestedTarget}
                  </div>
                  <div className="text-[11px] text-nv-ink-muted">
                    Matched Reasons: {signalDiag.signal.matchedReasons.join(' · ')}
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2 text-[11px]">
                  {signalDiag.failedFilters.length > 0 && (
                    <div className="bg-nv-canvas border border-nv-border rounded p-2.5">
                      <div className="font-semibold text-nv-ink-muted mb-1">
                        Blocking Intelligence / Market Filters:
                      </div>
                      <ul className="list-disc pl-4 space-y-0.5 text-nv-ink">
                        {signalDiag.failedFilters.map((f, i) => (
                          <li key={i}>{f}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                  {signalDiag.failedTriggers.length > 0 && (
                    <div className="bg-nv-canvas border border-nv-border rounded p-2.5">
                      <div className="font-semibold text-nv-ink-muted mb-1">
                        Pending Entry Triggers:
                      </div>
                      <ul className="list-disc pl-4 space-y-0.5 text-nv-ink">
                        {signalDiag.failedTriggers.map((f, i) => (
                          <li key={i}>{f}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {fnoBacktestMeta && fnoBacktestMeta.mode !== 'EQUITY_ONLY' && (
            <div
              className={`rounded-lg p-3 text-xs border flex flex-wrap items-center justify-between gap-2 ${
                fnoBacktestMeta.mode === 'BROKER_LIVE_EXPIRY'
                  ? 'bg-emerald-500/10 border-emerald-500/30 text-nv-positive'
                  : 'bg-amber-500/10 border-amber-500/30 text-nv-warn'
              }`}
            >
              <div>
                <div className="font-semibold">
                  {fnoBacktestMeta.mode === 'BROKER_LIVE_EXPIRY'
                    ? 'Current Active Expiry F&O Backtest (Real Fyers /data/history Candles)'
                    : 'F&O Synthetic Backtesting Disabled (Zero Hallucination)'}
                </div>
                <div className="text-[11px] opacity-90 mt-0.5">{fnoBacktestMeta.message}</div>
              </div>
              {fnoBacktestMeta.mode === 'BROKER_REQUIRED' && (
                <button
                  type="button"
                  onClick={onOpenBrokerModal}
                  className="px-2.5 py-1 rounded bg-nv-canvas border border-nv-border text-[11px] font-semibold text-nv-ink hover:text-nv-accent cursor-pointer"
                >
                  Connect Fyers API v3
                </button>
              )}
            </div>
          )}

          {backtestErr && (
            <div className="bg-nv-negative/10 border border-nv-negative/30 rounded-lg p-3 text-xs text-nv-negative">
              {backtestErr}
            </div>
          )}

          {/* Backtest Results */}
          {backtestPerformance && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 md:grid-cols-5 gap-3 num">
                <div className="bg-nv-surface border border-nv-border rounded-lg p-3">
                  <div className="text-[11px] text-nv-ink-muted">Trades / Win Rate</div>
                  <div className="text-base font-bold text-nv-ink mt-1">
                    {backtestPerformance.summary.totalTrades} ·{' '}
                    {backtestPerformance.summary.winRatePct.toFixed(1)}%
                  </div>
                </div>
                <div className="bg-nv-surface border border-nv-border rounded-lg p-3">
                  <div className="text-[11px] text-nv-ink-muted">Net P&amp;L</div>
                  <div
                    className={`text-base font-bold mt-1 ${
                      backtestPerformance.summary.netPnlInr >= 0
                        ? 'text-nv-positive'
                        : 'text-nv-negative'
                    }`}
                  >
                    {formatInr(backtestPerformance.summary.netPnlInr, 0)}
                  </div>
                </div>
                <div className="bg-nv-surface border border-nv-border rounded-lg p-3">
                  <div className="text-[11px] text-nv-ink-muted">Profit Factor</div>
                  <div className="text-base font-bold text-nv-ink mt-1">
                    {backtestPerformance.summary.profitFactor.toFixed(2)}
                  </div>
                </div>
                <div className="bg-nv-surface border border-nv-border rounded-lg p-3">
                  <div className="text-[11px] text-nv-ink-muted">Sharpe Ratio</div>
                  <div className="text-base font-bold text-nv-ink mt-1">
                    {backtestPerformance.summary.sharpeRatio.toFixed(2)}
                  </div>
                </div>
                <div className="bg-nv-surface border border-nv-border rounded-lg p-3">
                  <div className="text-[11px] text-nv-ink-muted">Max Drawdown</div>
                  <div className="text-base font-bold text-nv-negative mt-1">
                    {backtestPerformance.summary.maxDrawdownPct.toFixed(1)}%
                  </div>
                </div>
              </div>

              {backtestPerformance.equityCurve.length > 1 && (
                <div className="bg-nv-surface border border-nv-border rounded-lg p-3.5">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-nv-ink mb-2">
                    <BarChart3 className="w-3.5 h-3.5 text-nv-accent" />
                    <span>Cumulative Strategy Equity Curve (After Brokerage &amp; STT)</span>
                  </div>
                  <div className="h-[220px] w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <AreaChart data={backtestPerformance.equityCurve}>
                        <CartesianGrid strokeDasharray="3 3" strokeOpacity={0.12} />
                        <XAxis dataKey="dateKey" tick={{ fontSize: 10 }} minTickGap={24} />
                        <YAxis tick={{ fontSize: 10 }} width={64} />
                        <Tooltip />
                        <ReferenceLine y={0} stroke="#64748b" strokeDasharray="3 3" />
                        <Area
                          type="monotone"
                          dataKey="cumulativePnlInr"
                          stroke="#10b981"
                          fill="#10b981"
                          fillOpacity={0.18}
                        />
                      </AreaChart>
                    </ResponsiveContainer>
                  </div>
                </div>
              )}

              {backtestTrades && backtestTrades.length > 0 && (
                <div className="bg-nv-surface border border-nv-border rounded-lg overflow-hidden max-h-[380px] overflow-y-auto">
                  <table className="w-full text-left border-collapse text-xs num">
                    <thead className="bg-nv-chrome border-b border-nv-border text-[11px] uppercase text-nv-ink-muted sticky top-0">
                      <tr>
                        <th className="px-3 py-2">Symbol / Contract</th>
                        <th className="px-2 py-2">Entry Time</th>
                        <th className="px-2 py-2 text-right">Spot In ₹</th>
                        <th className="px-2 py-2 text-right">Spot Out ₹</th>
                        <th className="px-2 py-2">Outcome</th>
                        <th className="px-2 py-2 text-right">Charges</th>
                        <th className="px-3 py-2 text-right">Net P&amp;L</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-nv-border/60">
                      {backtestTrades.slice(0, 60).map((t) => (
                        <React.Fragment key={t.tradeId}>
                          <tr className="hover:bg-nv-surface-hover/50">
                            <td className="px-3 py-1.5 font-semibold text-nv-ink">
                              {t.symbol}
                              {t.segment === 'FNO' && (
                                <span className="ml-1.5 text-[11px] font-medium px-1 py-0.5 rounded bg-nv-accent/15 text-nv-accent border border-nv-accent/30">
                                  {t.resolvedLegs.length}L · {t.lots} lot
                                </span>
                              )}
                            </td>
                            <td className="px-2 py-1.5 text-nv-ink-muted">{t.entryTimeIso.slice(0, 16).replace('T', ' ')}</td>
                            <td className="px-2 py-1.5 text-right">{t.entryPrice.toFixed(1)}</td>
                            <td className="px-2 py-1.5 text-right">
                              {(t.exitPrice ?? t.currentPrice).toFixed(1)}
                            </td>
                            <td className="px-2 py-1.5 text-[11px]">{t.exitReason}</td>
                            <td className="px-2 py-1.5 text-right text-nv-ink-muted">
                              {formatInr(t.estimatedChargesInr, 0)}
                            </td>
                            <td
                              className={`px-3 py-1.5 text-right font-semibold ${
                                t.netPnlInr >= 0 ? 'text-nv-positive' : 'text-nv-negative'
                              }`}
                            >
                              {formatInr(t.netPnlInr, 0)} ({formatSignedPct(t.netPnlPct, 1)})
                            </td>
                          </tr>
                          {t.segment === 'FNO' && t.resolvedLegs && t.resolvedLegs.length > 0 && (
                            <tr className="bg-nv-canvas/60">
                              <td colSpan={7} className="px-4 py-1.5">
                                <div className="flex flex-wrap gap-2 text-[11px]">
                                  {t.resolvedLegs.map((leg) => (
                                    <div
                                      key={leg.legId}
                                      className="px-2 py-1 rounded bg-nv-surface border border-nv-border/70 flex items-center gap-2"
                                    >
                                      <span
                                        className={`font-bold ${
                                          leg.side === 'BUY' ? 'text-nv-positive' : 'text-nv-negative'
                                        }`}
                                      >
                                        {leg.side}
                                      </span>
                                      <span className="font-semibold text-nv-ink">
                                        {leg.contractLabel || `${leg.symbol} ${leg.strike ?? ''} ${leg.instrument}`}
                                      </span>
                                      <span className="text-nv-ink-subtle">
                                        ({leg.lots ?? 1}×{leg.lotSize ?? leg.quantity})
                                      </span>
                                      <span className="text-nv-ink-muted">
                                        In ₹{leg.entryPrice.toFixed(2)} →{' '}
                                        {leg.exitPrice !== undefined ? 'Out' : 'Cur'} ₹
                                        {(leg.exitPrice ?? leg.currentPrice).toFixed(2)}
                                      </span>
                                      <span
                                        className={`font-semibold ${
                                          (leg.legGrossPnlInr ?? 0) >= 0
                                            ? 'text-nv-positive'
                                            : 'text-nv-negative'
                                        }`}
                                      >
                                        {(leg.legGrossPnlInr ?? 0) >= 0 ? '+' : ''}
                                        {formatInr(leg.legGrossPnlInr ?? 0, 0)}
                                      </span>
                                    </div>
                                  ))}
                                </div>
                              </td>
                            </tr>
                          )}
                        </React.Fragment>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {/* Live Forward Strategy Trades (Full Multi-Leg F&O Premiums, Timestamps & Manual Square Off) */}
          <LiveForwardTradesLedger
            forwardTrades={forwardTrades}
            strategies={allStrategies}
            brokerConfig={brokerConfig}
            fyersBudget={fyersBudget}
            pendingSignals={pendingSignals}
            skippedEntries={skippedEntries}
            squaringOffTradeId={squaringOffTradeId}
            isEvaluatingForward={isEvaluatingForward}
            lastEvaluatedAtIso={lastEvaluatedAtIso}
            forwardError={forwardError}
            onSquareOffTrade={onSquareOffForwardTrade}
            onRunForwardTickNow={onRunForwardTickNow}
            onOpenChart={onOpenChart}
            title="Live F&O & Strategy Forward Trades — Multi-Leg Entry/Exit Premiums & Net P&L"
          />
        </div>
      )}

      {/* IN-APP BASKET EXECUTION CONFIRMATION MODAL */}
      {basketModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
          <div className="bg-nv-surface border border-nv-border rounded-xl w-full max-w-xl shadow-2xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-nv-border bg-nv-chrome flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold text-nv-ink">
                  Confirm Multi-Leg Basket Order · {selectedSymbol}
                </h3>
                <p className="text-[11px] text-nv-ink-muted">
                  Hedge-first routing (BUY legs placed before SELL legs) via {brokerConfig.brokerName} (
                  {brokerConfig.executionMode})
                </p>
              </div>
              <button
                type="button"
                onClick={() => setBasketModalOpen(false)}
                className="p-1 text-nv-ink-muted hover:text-nv-ink cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 max-h-[65vh] overflow-y-auto text-xs">
              <div className="border border-nv-border rounded-lg overflow-hidden">
                <table className="w-full text-left border-collapse num">
                  <thead className="bg-nv-canvas border-b border-nv-border text-[11px] uppercase text-nv-ink-muted">
                    <tr>
                      <th className="px-3 py-2">Order Seq</th>
                      <th className="px-2 py-2">Side</th>
                      <th className="px-2 py-2">Contract</th>
                      <th className="px-2 py-2 text-right">Qty</th>
                      <th className="px-3 py-2 text-right">Est. Price ₹</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-nv-border/60">
                    {[...legs]
                      .sort((a, b) => (a.side === b.side ? 0 : a.side === 'BUY' ? -1 : 1))
                      .map((leg, i) => (
                        <tr key={leg.id}>
                          <td className="px-3 py-1.5 text-nv-ink-muted">#{i + 1}</td>
                          <td
                            className={`px-2 py-1.5 font-bold ${
                              leg.side === 'BUY' ? 'text-nv-positive' : 'text-nv-negative'
                            }`}
                          >
                            {leg.side}
                          </td>
                          <td className="px-2 py-1.5 text-nv-ink font-medium">
                            {selectedSymbol} {leg.strike ?? ''} {leg.instrument} ({leg.expiryDate})
                          </td>
                          <td className="px-2 py-1.5 text-right">{leg.lots * leg.lotSize}</td>
                          <td className="px-3 py-1.5 text-right">₹{leg.entryPrice.toFixed(2)}</td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>

              <div className="flex items-center justify-between bg-nv-canvas border border-nv-border rounded-lg px-3.5 py-2.5 num">
                <span className="text-nv-ink-muted">Estimated Margin Required</span>
                <strong className="text-sm text-nv-ink">
                  ₹{payoffAnalysis.estimatedMarginInr.toLocaleString('en-IN')}
                </strong>
              </div>

              {basketResult && (
                <div
                  className={`rounded-lg border p-3 space-y-2 ${
                    basketResult.success
                      ? 'bg-emerald-500/10 border-emerald-500/30 text-nv-positive'
                      : 'bg-rose-500/10 border-rose-500/30 text-nv-negative'
                  }`}
                >
                  <div className="font-semibold">{basketResult.message}</div>
                  {basketResult.receipts.length > 0 && (
                    <div className="space-y-1 text-[11px] font-mono">
                      {basketResult.receipts.map((r) => (
                        <div key={r.legId} className="flex justify-between gap-2">
                          <span>{r.message}</span>
                          <span>{r.orderId ?? r.status}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="px-5 py-3.5 border-t border-nv-border bg-nv-chrome flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setBasketModalOpen(false)}
                className="h-8 px-3.5 rounded-lg border border-nv-border text-xs font-medium text-nv-ink-muted hover:text-nv-ink cursor-pointer"
              >
                Close
              </button>
              <button
                type="button"
                disabled={isSubmittingBasket}
                onClick={() => void handleSubmitBasket()}
                className="inline-flex items-center gap-1.5 h-8 px-4 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold text-white cursor-pointer disabled:opacity-40"
              >
                {isSubmittingBasket ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Zap className="w-3.5 h-3.5" />
                )}
                Submit {legs.length}-Leg Basket
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Inline Slide-Over Option / Near Futures Chart Drawer */}
      {chartDrawerSymbol && (
        <div
          className="fixed inset-0 z-[125] bg-black/65 flex items-center justify-center p-3 sm:p-5"
          onClick={() => setChartDrawerSymbol(null)}
          role="dialog"
          aria-modal="true"
          aria-label="Derivative Contract Vela Chart"
        >
          <div
            className="w-full max-w-5xl h-[78vh] min-h-[500px] bg-nv-surface border border-nv-border-strong rounded-xl shadow-2xl overflow-hidden flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-3.5 py-2.5 bg-nv-chrome border-b border-nv-border flex flex-wrap items-center justify-between gap-2 shrink-0">
              <div className="flex flex-wrap items-center gap-2 min-w-0">
                <CandlestickChart className="w-4 h-4 text-nv-accent shrink-0" />
                <span className="text-xs font-bold font-mono text-nv-ink">
                  {formatCompactFnoSymbolLabel(chartDrawerSymbol)}
                </span>
                <FnoQuickSwitchBar
                  compact
                  symbol={chartDrawerSymbol}
                  spotPriceHint={chain?.spotPrice}
                  onSelectSymbol={(nextSym) => setChartDrawerSymbol(nextSym)}
                />
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <div className="inline-flex items-center bg-nv-canvas border border-nv-border rounded p-0.5 text-[11px] font-mono">
                  {(['5m', '15m', '1h', '4h', '1d'] as const).map((iv) => (
                    <button
                      key={iv}
                      type="button"
                      onClick={() => setChartDrawerInterval(iv)}
                      className={`px-2 py-0.5 rounded cursor-pointer whitespace-nowrap ${
                        chartDrawerInterval === iv
                          ? 'bg-nv-primary text-nv-on-primary font-semibold'
                          : 'text-nv-ink-muted hover:text-nv-ink'
                      }`}
                    >
                      {iv.toUpperCase()}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() => setDrawerShowOiProfile((v) => !v)}
                  className={`inline-flex items-center gap-1 h-7 px-2 rounded border text-[11px] font-mono cursor-pointer whitespace-nowrap transition-colors ${
                    drawerShowOiProfile
                      ? 'bg-nv-accent/15 border-nv-accent/50 text-nv-accent font-semibold'
                      : 'bg-nv-canvas border-nv-border text-nv-ink-muted hover:text-nv-ink'
                  }`}
                  title="Toggle horizontal Call/Put Open Interest profile per strike"
                >
                  <span>OI Profile</span>
                </button>
                {drawerShowOiProfile && (
                  <div className="inline-flex items-center bg-nv-canvas border border-nv-border rounded p-0.5 text-[10px] font-mono">
                    {(
                      [
                        { id: 'TOTAL_OI', label: 'OI' },
                        { id: 'CHG_OI', label: 'ΔOI' },
                        { id: 'COMBINED', label: 'Dual' },
                        { id: 'NET_PUT_CALL', label: 'Net' },
                      ] as const
                    ).map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => {
                          setDrawerOiProfileMode(m.id);
                          setDrawerShowOiProfile(true);
                        }}
                        className={`px-1.5 py-0.5 rounded cursor-pointer whitespace-nowrap ${
                          drawerOiProfileMode === m.id
                            ? 'bg-nv-accent text-white font-semibold'
                            : 'text-nv-ink-muted hover:text-nv-ink'
                        }`}
                      >
                        {m.label}
                      </button>
                    ))}
                  </div>
                )}
                <button
                  type="button"
                  onClick={() => setDrawerShowOiWriterRange((v) => !v)}
                  className={`inline-flex items-center h-7 px-2 rounded border text-[10.5px] font-mono cursor-pointer whitespace-nowrap transition-colors ${
                    drawerShowOiWriterRange
                      ? 'bg-sky-500/15 border-sky-400/50 text-nv-info font-semibold'
                      : 'bg-nv-canvas border-nv-border text-nv-ink-muted hover:text-nv-ink'
                  }`}
                  title="Shade Put S1 to Call R1 writer-controlled range on chart"
                >
                  <span>S1–R1</span>
                </button>
                <button
                  type="button"
                  onClick={toggleDrawerOiFlow}
                  className={`inline-flex items-center h-7 px-2 rounded border text-[10.5px] font-mono cursor-pointer whitespace-nowrap transition-colors ${
                    drawerHasOiFlow
                      ? 'bg-emerald-500/15 border-emerald-500/50 text-nv-positive font-semibold'
                      : 'bg-nv-canvas border-nv-border text-nv-ink-muted hover:text-nv-ink'
                  }`}
                  title="Add/remove Option Chain OI Flow & PCR (%) lower oscillator"
                >
                  <span>OI Flow</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const sym = chartDrawerSymbol;
                    setChartDrawerSymbol(null);
                    onOpenChart(sym);
                  }}
                  className="inline-flex items-center gap-1 h-7 px-2.5 rounded bg-nv-primary hover:bg-nv-primary-hover text-nv-on-primary text-[11px] font-semibold cursor-pointer whitespace-nowrap"
                >
                  <Rocket className="w-3 h-3" />
                  <span>Full Terminal</span>
                </button>
                <button
                  type="button"
                  onClick={() => setChartDrawerSymbol(null)}
                  className="p-1 rounded text-nv-ink-muted hover:text-nv-ink hover:bg-nv-surface-hover cursor-pointer"
                  aria-label="Close chart drawer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="flex-1 min-h-0">
              <BrokerChartPane
                paneKey="fno_studio_drawer"
                symbol={chartDrawerSymbol}
                interval={chartDrawerInterval}
                range={chartDrawerInterval === '1d' ? '1y' : chartDrawerInterval === '4h' ? '6mo' : '1mo'}
                chartStyle="candle_solid"
                scaleType="normal"
                isDark={isDark}
                isActivePane={true}
                mainIndicatorConfigs={drawerMainConfigs}
                subIndicatorConfigs={drawerSubConfigs}
                compareSymbol={null}
                activeDrawingTool={null}
                magnetMode="normal"
                drawingsLocked={false}
                drawingsVisible={true}
                stayInDrawingMode={false}
                replayEnabled={false}
                deskOverlays={{
                  showDcfTargets: false,
                  show52wAndDma: false,
                  showEventMarkers: false,
                  showAutoSR: true,
                  showPatterns: false,
                  showVolumeProfile: false,
                  showSessionBreaks: chartDrawerInterval !== '1d',
                  showOiSrLevels: false,
                  showOiProfile: drawerShowOiProfile,
                  oiProfileMode: drawerOiProfileMode,
                  showOiWriterRange: drawerShowOiWriterRange,
                }}
                savedDrawings={[]}
                stock={stockMap.get((chain?.canonicalSymbol ?? selectedSymbol).toUpperCase()) ?? null}
                allStocks={stocks}
                deals={deals}
                disclosures={reg30Disclosures}
                calendars={calendars}
                onActivatePane={() => {}}
                onDrawingComplete={() => {}}
                onDrawingsChange={() => {}}
                onInspectStock={(t) => onInspectStock?.(t)}
                onToggleOiProfile={() => setDrawerShowOiProfile((v) => !v)}
                onChangeOiProfileMode={(mode) => {
                  setDrawerOiProfileMode(mode);
                  setDrawerShowOiProfile(true);
                }}
                onPaneChangeInterval={(iv) => setChartDrawerInterval(iv)}
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
