import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { Activity, Briefcase, CandlestickChart, CheckCircle2, Compass, LayoutDashboard, Loader2, RefreshCw, X } from 'lucide-react';
import { BrokerIntegrationModal, type BrokerConfig } from './components/Modals/BrokerIntegrationModal';
import { getAllSavedBrokerProfiles, loadSavedBrokerProfile } from './utils/brokerHeaders';
import { setDynamicFnoTickers } from './data/nseUniverses';
import {
  auth,
  signInWithGoogleDesk,
  signOutDesk,
  testFirestoreConnection,
} from './lib/firebase';
import {
  deleteCustomPdfTemplateFromFirestore,
  deleteGeneratedPostFromFirestore,
  loadBrandPresetsFromFirestore,
  loadCustomPdfTemplatesFromFirestore,
  loadGeneratedPostsFromFirestore,
  loadScheduledCarouselsFromFirestore,
  loadUserPortfolioFromFirestore,
  loadWatchlistSnapshotsFromFirestore,
  readFatIndexSyncMeta,
  readStocksDetailFromFirestore,
  saveBrandPresetToFirestore,
  saveCompanyDocumentToFirestore,
  saveCustomPdfTemplateToFirestore,
  saveGeneratedPostToFirestore,
  saveMarketNewsItemToFirestore,
  saveReg30DisclosuresFireAndForget,
  saveResearchReportToFirestore,
  saveScheduledCarouselToFirestore,
  saveUserPortfolioToFirestore,
  saveWatchlistSnapshotToFirestore,
  syncSeedDatasetToFirestore,
} from './lib/firestoreRepo';
import type {
  AutopilotQueueOverride,
  BrandPreset,
  CompanyDocument,
  CustomPdfTemplate,
  GeneratedSocialPost,
  ManagementGuidanceRow,
  MarketDataset,
  NavSectionId,
  NewsImpactItem,
  PortfolioModel,
  PublishingDay,
  Reg30Disclosure,
  ResearchReportRecord,
  SavedCustomScreen,
  ScheduledCarouselDeck,
  VgmFactorFilterState,
  WatchlistDailySnapshot,
} from './types/market';
import {
  computeVgmRankings,
  createDefaultVgmFilterState,
} from '../server/engines/vgmEngine';
import { isNiftyFnoTicker } from './data/nseUniverses';
import { liveTickStore } from './lib/liveTickStore';
import { normalizeBrokerTickSymbol } from './utils/liveTickBarUpdater';
import {
  buildBackfillSnapshots,
  buildLiveWatchlistSnapshot,
  getIstDateKey,
  type BackfillDatePointClient,
} from './utils/watchlistDiffEngine';
// Lazy-loaded on demand inside handleRunEditorialAutopilot
import { buildStockMfOwnership } from './utils/analytics';
import { mergeNormalizedStocksWithBase } from './utils/stockDisplay';
import { isOwnerSection, isOwnerUser } from './utils/ownerAccess';
import { ErrorBoundary } from './components/ErrorBoundary';
import { Sidebar } from './components/Shell/Sidebar';
import { TopHeader } from './components/Shell/TopHeader';
import { GlobalTickerStrip } from './components/Shell/GlobalTickerStrip';
import { WorkspaceSubNav } from './components/Shell/WorkspaceSubNav';
const LuxuryFloatingDock = lazy(() =>
  import('./components/Shell/LuxuryFloatingDock').then((m) => ({ default: m.LuxuryFloatingDock }))
);
const LuxuryMorningBriefing = lazy(() =>
  import('./components/Luxury/LuxuryMorningBriefing').then((m) => ({ default: m.LuxuryMorningBriefing }))
);
const LuxuryScreenerShowcase = lazy(() =>
  import('./components/Luxury/LuxuryScreenerShowcase').then((m) => ({ default: m.LuxuryScreenerShowcase }))
);
const TerminalCommandShell = lazy(() =>
  import('./components/Shell/TerminalCommandShell').then((m) => ({ default: m.TerminalCommandShell }))
);
const NeverlessLandingPage = lazy(() =>
  import('./components/Landing/NeverlessLandingPage').then((m) => ({ default: m.NeverlessLandingPage }))
);
const TerminalMorningBriefing = lazy(() =>
  import('./components/Terminal/TerminalMorningBriefing').then((m) => ({ default: m.TerminalMorningBriefing }))
);
import { getWorkspaceForSection, type DeskMode } from './utils/workspaceNavigation';
import type { QuickChartOpenOptions } from './components/Modals/QuickChartDrawer';
import type { JournalPrefillTrade, QuickToolTab } from './components/Modals/QuickToolsModal';
import type { DeskCopilotAction, DeskCopilotContext } from './components/Modals/DeskCopilotDrawer';
const QuickChartDrawer = lazy(() =>
  import('./components/Modals/QuickChartDrawer').then((m) => ({ default: m.QuickChartDrawer }))
);
const QuickToolsModal = lazy(() =>
  import('./components/Modals/QuickToolsModal').then((m) => ({ default: m.QuickToolsModal }))
);
const CommandPalette = lazy(() =>
  import('./components/Modals/CommandPalette').then((m) => ({ default: m.CommandPalette }))
);
const AlertRulesModal = lazy(() =>
  import('./components/Modals/AlertRulesModal').then((m) => ({ default: m.AlertRulesModal }))
);
const SectionTutorialDrawer = lazy(() =>
  import('./components/Modals/SectionTutorialDrawer').then((m) => ({ default: m.SectionTutorialDrawer }))
);
const StockInspectDrawer = lazy(() =>
  import('./components/Modals/StockInspectDrawer').then((m) => ({ default: m.StockInspectDrawer }))
);
const DeskCopilotDrawer = lazy(() =>
  import('./components/Modals/DeskCopilotDrawer').then((m) => ({ default: m.DeskCopilotDrawer }))
);
const TrafficWarehouseModal = lazy(() =>
  import('./components/Modals/TrafficWarehouseModal').then((m) => ({ default: m.TrafficWarehouseModal }))
);
import { MorningDeskBriefing } from './components/Views/MorningDeskBriefing';
import { computeSectorRankings } from './utils/analytics';
import { computeUniverseStageAnalyses } from './utils/stageAnalysisEngine';
import { useTheme } from './hooks/useTheme';
import { useStrategyForwardEngine } from './hooks/useStrategyForwardEngine';
import { ALTRON_WATCHLIST_SCANNER_ID } from './components/Charts/AltronHudOverlay';
const ChartsTerminalView = lazy(() =>
  import('./components/Views/ChartsTerminalView').then((m) => ({ default: m.ChartsTerminalView }))
);
const ScreenerView = lazy(() =>
  import('./components/Views/ScreenerView').then((m) => ({ default: m.ScreenerView }))
);
const SectorRrgView = lazy(() =>
  import('./components/Views/SectorRrgView').then((m) => ({ default: m.SectorRrgView }))
);
const PeerCompareView = lazy(() =>
  import('./components/Views/PeerCompareView').then((m) => ({ default: m.PeerCompareView }))
);
const ResearchStudio = lazy(() =>
  import('./pages/ResearchStudio').then((m) => ({ default: m.ResearchStudio }))
);
const MutualFundsView = lazy(() =>
  import('./components/Views/MutualFundsView').then((m) => ({ default: m.MutualFundsView }))
);
const FlowsDealsView = lazy(() =>
  import('./components/Views/FlowsDealsView').then((m) => ({ default: m.FlowsDealsView }))
);
const CalendarsView = lazy(() =>
  import('./components/Views/CalendarsView').then((m) => ({ default: m.CalendarsView }))
);
const NewsImpactView = lazy(() =>
  import('./components/Views/NewsImpactView').then((m) => ({ default: m.NewsImpactView }))
);
const CommoditiesView = lazy(() =>
  import('./components/Views/CommoditiesView').then((m) => ({ default: m.CommoditiesView }))
);
const PortfolioQuantView = lazy(() =>
  import('./components/Views/PortfolioQuantView').then((m) => ({ default: m.PortfolioQuantView }))
);
const ApexCommandDeskView = lazy(() =>
  import('./components/Screener/ApexCommandDeskView').then((m) => ({ default: m.ApexCommandDeskView }))
);
const ThetaDeskView = lazy(() =>
  import('./components/Screener/ThetaDeskView').then((m) => ({ default: m.ThetaDeskView }))
);
const ChartinkStrategyLab = lazy(() =>
  import('./components/StrategyLab/ChartinkStrategyLab').then((m) => ({ default: m.ChartinkStrategyLab }))
);
const DocumentVaultView = lazy(() =>
  import('./components/Views/DocumentVaultView').then((m) => ({ default: m.DocumentVaultView }))
);
const Reg30DisclosuresView = lazy(() =>
  import('./components/Views/Reg30DisclosuresView').then((m) => ({ default: m.Reg30DisclosuresView }))
);
const SocialContentStudioView = lazy(() =>
  import('./components/Views/SocialContentStudioView').then((m) => ({
    default: m.SocialContentStudioView,
  }))
);
const TutorialsView = lazy(() =>
  import('./components/Views/TutorialsView').then((m) => ({
    default: m.TutorialsView,
  }))
);
const ArchiveVaultPanel = lazy(() =>
  import('./components/Social/ArchiveVaultPanel').then((m) => ({ default: m.ArchiveVaultPanel }))
);
const SubscriptionAdminPanel = lazy(() =>
  import('./components/Billing/SubscriptionAdminPanel').then((m) => ({ default: m.SubscriptionAdminPanel }))
);
import { SubscriptionProvider } from './hooks/useSubscription';
import { PricingModal } from './components/Billing/PricingModal';
import { TelemetryBridge } from './components/Billing/TelemetryBridge';
import { OnboardingWizardModal, hasCompletedOnboarding } from './components/Onboarding/OnboardingWizardModal';
import { GlobalMacroPulseCard } from './components/Briefing/GlobalMacroPulseCard';
const GiftNiftyIntelCard = lazy(() =>
  import('./components/Intelligence/GiftNiftyIntelCard').then((m) => ({ default: m.GiftNiftyIntelCard }))
);
const DataExplorerView = lazy(() =>
  import('./components/Views/DataExplorerView').then((m) => ({ default: m.DataExplorerView }))
);
const PremarketShockRadarView = lazy(() =>
  import('./components/Intelligence/PremarketShockRadarView').then((m) => ({ default: m.PremarketShockRadarView }))
);
import { useEthicalMode } from './hooks/useEthicalMode';
import { useUiComplexity } from './hooks/useUiComplexity';
import { authFetch } from './lib/authFetch';
import { getOrCreateDeviceId } from './lib/deviceId';
const OptionsOpstraDeskView = lazy(() =>
  import('./components/Views/OptionsOpstraDeskView').then((m) => ({ default: m.OptionsOpstraDeskView }))
);
const TechnicalsView = lazy(() =>
  import('./components/Views/TechnicalsView').then((m) => ({ default: m.TechnicalsView }))
);

const WATCHLIST_SNAPSHOTS_KEY = 'nv_watchlist_snapshots_v1';

function loadLocalWatchlistSnapshots(): WatchlistDailySnapshot[] {
  try {
    const raw = localStorage.getItem(WATCHLIST_SNAPSHOTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveLocalWatchlistSnapshots(snaps: WatchlistDailySnapshot[]): void {
  try {
    localStorage.setItem(WATCHLIST_SNAPSHOTS_KEY, JSON.stringify(snaps.slice(-45)));
  } catch {
    // ignore storage quota errors
  }
}

function mergeWatchlistSnapshots(
  existing: WatchlistDailySnapshot[],
  incoming: WatchlistDailySnapshot[]
): WatchlistDailySnapshot[] {
  const byDate = new Map<string, WatchlistDailySnapshot>();
  for (const s of existing) {
    if (s?.date) byDate.set(s.date, s);
  }
  for (const inc of incoming) {
    if (!inc?.date) continue;
    const prev = byDate.get(inc.date);
    if (!prev) {
      byDate.set(inc.date, inc);
    } else if (prev.source === 'LIVE_VGM' && inc.source === 'PRICE_TECH_BACKFILL') {
      // Never overwrite an authentic LIVE_VGM snapshot with a historical price backfill
      continue;
    } else if (inc.source === 'LIVE_VGM' && prev.source !== 'LIVE_VGM') {
      byDate.set(inc.date, inc);
    } else if ((Date.parse(inc.capturedAtIso) || 0) >= (Date.parse(prev.capturedAtIso) || 0)) {
      byDate.set(inc.date, inc);
    }
  }
  return Array.from(byDate.values())
    .sort((a, b) => a.date.localeCompare(b.date))
    .slice(-45);
}

function buildEmptyClientDataset(): MarketDataset {
  const nowIso = new Date().toISOString();
  return {
    asOfDate: nowIso.slice(0, 10),
    syncedAtIso: nowIso,
    syncedAtIst: 'Connecting...',
    source: 'LIVE_NSE_YAHOO_AMFI',
    feedTimestamps: [],
    tape: [],
    commoditiesExtended: [],
    stocks: [],
    fiiDiiFlows: [],
    deals: [],
    calendars: [],
    news: [],
    mutualFunds: [],
    stockMfOwnership: {},
    companyDocuments: [],
    reg30Disclosures: [],
    alerts: [],
    reports: [],
    defaultPortfolio: {
      id: 'indus-live-core',
      name: 'Indus Core Nifty 500 Live Portfolio',
      benchmark: 'NIFTY 500',
      holdings: [],
      watchlist: [],
      savedScreens: [],
      updatedAtIso: nowIso,
    },
    brandPresets: [],
    generatedPosts: [],
    customPdfTemplates: [],
    scheduledCarousels: [],
    autopilotQueue: [],
  };
}

function WorkstationApp() {
  const [dataset, setDataset] = useState<MarketDataset>(() => buildEmptyClientDataset());
  const [isLoadingLive, setIsLoadingLive] = useState(true);
  const [liveLoadError, setLiveLoadError] = useState<string | null>(null);
  const [activeSection, setActiveSection] = useState<NavSectionId>(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      if (params.get('scan')) return 'no-code-lab';
      const sec = params.get('section');
      if (sec === 'no-code-lab' || sec === 'tutorials' || sec === 'edge-desk' || sec === 'theta-desk' || sec === 'screener') {
        return sec;
      }
    } catch {}
    return 'briefing';
  });
  const { setEthicalOnly } = useEthicalMode();
  const { setMode: setUiComplexityMode } = useUiComplexity();
  const [onboardingOpen, setOnboardingOpen] = useState<boolean>(() => !hasCompletedOnboarding());
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [alertRulesOpen, setAlertRulesOpen] = useState(false);
  const [isTrafficModalOpen, setIsTrafficModalOpen] = useState(false);
  const [optionPreset, setOptionPreset] = useState<{
    ticker: string;
    strategy: 'BULL_CALL_SPREAD' | 'BEAR_PUT_SPREAD' | 'IRON_CONDOR';
  } | null>(null);
  const [copilotOpen, setCopilotOpen] = useState(false);
  const [tutorialState, setTutorialState] = useState<{
    open: boolean;
    initialSection: NavSectionId | null;
  }>({ open: false, initialSection: null });
  const [inspectTicker, setInspectTicker] = useState<string | null>(null);
  const {
    theme,
    isDark,
    design,
    quantumTone,
    colorblindSafe,
    setTheme,
    setDesign,
    setQuantumTone,
    toggleColorblindSafe,
  } = useTheme();
  const [luxuryFullWorkbench, setLuxuryFullWorkbench] = useState(false);
  const [isGlobalBrokerModalOpen, setIsGlobalBrokerModalOpen] = useState(false);
  const [globalBrokerConfig, setGlobalBrokerConfig] = useState<BrokerConfig>(() => {
    try {
      const raw = localStorage.getItem('nv_broker_config_v1');
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed?.brokerId) return parsed;
      }
    } catch {}
    return {
      brokerId: 'ZERODHA',
      brokerName: 'Zerodha Kite Connect',
      apiKey: '',
      apiSecret: '',
      accessToken: '',
      clientId: '',
      webhookUrl: '',
      executionMode: 'PAPER',
    };
  });

  const [showLanding, setShowLanding] = useState<boolean>(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      if (params.get('scan')) return false;
      if (params.get('view') === 'landing') return true;
      if (params.get('view') === 'desk') return false;
      return window.localStorage.getItem('ve_skip_landing_v1') !== '1';
    } catch {
      return false;
    }
  });

  const handleLaunchFromLanding = useCallback(
    (
      targetSection?: NavSectionId,
      options?: { skipNextTime?: boolean; applyEditorialTheme?: boolean }
    ) => {
      if (options?.skipNextTime) {
        try {
          window.localStorage.setItem('ve_skip_landing_v1', '1');
        } catch {}
      }
      if (options?.applyEditorialTheme) {
        setDesign('editorial');
        setTheme('light');
      }
      if (targetSection) setActiveSection(targetSection);
      setShowLanding(false);
    },
    [setDesign, setTheme]
  );

  const [globalSyncInterval, setGlobalSyncInterval] = useState<'OFF' | '2m' | '15m' | '30m'>(() => {
    try {
      const raw = localStorage.getItem('nv_global_sync_interval');
      if (raw === '2m' || raw === '15m' || raw === '30m') return raw;
    } catch {}
    return 'OFF';
  });

  useEffect(() => {
    try {
      localStorage.setItem('nv_global_sync_interval', globalSyncInterval);
    } catch {}
  }, [globalSyncInterval]);

  useEffect(() => {
    // 0a. Sync all saved free data broker sessions (UPSTOX / FYERS / FIVEPAISA) into server in-memory pool when signed in
    const poolProfiles = getAllSavedBrokerProfiles();
    if (poolProfiles.length > 0 && auth.currentUser) {
      void authFetch('/api/brokers/pool', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ profiles: poolProfiles }),
      }).catch(() => {});
    }

    // 0. Dynamically retrieve active F&O stock universe from connected broker (Fyers / Upstox / 5paisa)
    void fetch('/api/fno/universe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ brokerConfig: globalBrokerConfig }),
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d?.ok && Array.isArray(d.tickers) && d.tickers.length > 0) {
          setDynamicFnoTickers(d.tickers, d.source);
          setDataset((prev) => ({ ...prev, stocks: [...prev.stocks] }));
        }
      })
      .catch(() => {});

    const secondaryStreamId = globalBrokerConfig?.brokerId === 'UPSTOX' ? 'FYERS' : 'UPSTOX';
    const secondaryProfile = loadSavedBrokerProfile(secondaryStreamId);
    const hasSecondaryStreamToken = Boolean(secondaryProfile?.accessToken?.trim());
    const mergedWsBrokerConfig = hasSecondaryStreamToken
      ? {
          ...globalBrokerConfig,
          dataBrokerId: secondaryStreamId,
          dataApiKey: secondaryProfile?.apiKey || '',
          dataAccessToken: secondaryProfile?.accessToken || '',
          dataClientId: secondaryProfile?.clientId || '',
        }
      : globalBrokerConfig;

    const isStreamBrokerActive = Boolean(
      ((globalBrokerConfig?.brokerId === 'FYERS' || globalBrokerConfig?.brokerId === 'UPSTOX') &&
        globalBrokerConfig?.accessToken) ||
        hasSecondaryStreamToken
    );

    // 1. Sync BOTH primary and secondary broker profiles to backend WS service (runs if ANY broker is connected)
    void fetch('/api/broker/websocket-config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ brokerConfig: mergedWsBrokerConfig }),
    }).catch(() => {});

    // 2. Manage single SSE live-ticks connection inside decoupled liveTickStore
    if (isStreamBrokerActive) {
      liveTickStore.start();
    } else {
      liveTickStore.stop();
      return;
    }

    // 3. Periodically blend latest live ticks into dataset (every 1.2s) for Screener/Holdings/Tape
    // without disturbing 60fps chart streaming or 140ms-batched Watchlist updates
    let lastSyncedVersion = liveTickStore.getSnapshot().version;
    const datasetFlushTimer = window.setInterval(() => {
      const snap = liveTickStore.getSnapshot();
      if (snap.version === lastSyncedVersion || snap.ticksBySymbol.size === 0) return;
      lastSyncedVersion = snap.version;

      setDataset((prev) => {
        let stocksChanged = false;
        const updatedStocks = prev.stocks.map((s) => {
          const tick = snap.ticksBySymbol.get(s.ticker.toUpperCase());
          if (!tick || tick.ltp <= 0 || tick.ltp === s.cmp) return s;
          stocksChanged = true;
          const chg =
            typeof tick.changePct === 'number' && Number.isFinite(tick.changePct)
              ? Number(tick.changePct.toFixed(2))
              : tick.prevClose && tick.prevClose > 0
              ? Number((((tick.ltp - tick.prevClose) / tick.prevClose) * 100).toFixed(2))
              : s.cmp > 0
              ? Number((((tick.ltp - s.cmp / (1 + s.change1dPct / 100)) / (s.cmp / (1 + s.change1dPct / 100))) * 100).toFixed(2))
              : s.change1dPct;
          return {
            ...s,
            cmp: tick.ltp,
            change1dPct: chg,
            high52w: Math.max(s.high52w, tick.ltp),
            low52w: Math.min(s.low52w, tick.ltp),
          };
        });

        let tapeChanged = false;
        const updatedTape = prev.tape.map((t) => {
          const norm = normalizeBrokerTickSymbol(t.symbol);
          const tick = snap.ticksBySymbol.get(norm) ?? snap.ticksBySymbol.get(t.symbol.toUpperCase());
          if (!tick || tick.ltp <= 0 || tick.ltp === t.lastValue) return t;
          tapeChanged = true;
          const chg =
            typeof tick.changePct === 'number' && Number.isFinite(tick.changePct)
              ? Number(tick.changePct.toFixed(2))
              : t.change1dPct;
          return {
            ...t,
            lastValue: tick.ltp,
            change1dPct: chg,
          };
        });

        if (!stocksChanged && !tapeChanged) return prev;
        return {
          ...prev,
          stocks: stocksChanged ? updatedStocks : prev.stocks,
          tape: tapeChanged ? updatedTape : prev.tape,
        };
      });
    }, 1200);

    return () => {
      window.clearInterval(datasetFlushTimer);
      liveTickStore.stop();
    };
  }, [globalBrokerConfig]);

  const handleCycleGlobalSync = useCallback(() => {
    setGlobalSyncInterval((prev) => {
      if (prev === 'OFF') return '2m';
      if (prev === '2m') return '15m';
      if (prev === '15m') return '30m';
      return 'OFF';
    });
  }, []);



  const [screenerSector, setScreenerSector] = useState<string>('ALL');
  const [screenerInitialMode, setScreenerInitialMode] = useState<
    'SCREENER' | 'STAGE2' | 'PULSE' | undefined
  >(undefined);
  const [rrgSector, setRrgSector] = useState<string>('Financial Services');
  const [vgmFilterState, setVgmFilterState] = useState<VgmFactorFilterState>(() =>
    createDefaultVgmFilterState()
  );
  const [compareTickers, setCompareTickers] = useState<string[]>(['TCS', 'INFY', 'HCLTECH']);
  const [studioTicker, setStudioTicker] = useState<string>('RELIANCE');
  const [chartSymbol, setChartSymbol] = useState<string>('RELIANCE');
  const [chartStrategyId, setChartStrategyId] = useState<string | null>(null);
  const [chartPatternRequest, setChartPatternRequest] = useState<{
    seq: number;
    ticker: string;
    patternId?: string;
  } | null>(null);
  const [pendingChartWatchlist, setPendingChartWatchlist] = useState<{
    id: string;
    name: string;
    tickers: string[];
  } | null>(null);
  const [portfolio, setPortfolio] = useState<PortfolioModel>(() => buildEmptyClientDataset().defaultPortfolio);

  const [user, setUser] = useState<User | null>(null);
  const [firestoreSynced, setFirestoreSynced] = useState(false);
  const [isSeeding, setIsSeeding] = useState(false);
  const [banner, setBanner] = useState<{ type: 'ok' | 'info' | 'err'; text: string } | null>(null);
  const [watchlistSnapshots, setWatchlistSnapshots] = useState<WatchlistDailySnapshot[]>(() =>
    loadLocalWatchlistSnapshots()
  );
  const [isBackfillingSnapshots, setIsBackfillingSnapshots] = useState(false);
  const [deskMode, setDeskMode] = useState<DeskMode>(() => {
    try {
      const saved = localStorage.getItem('nv_desk_mode_v1');
      if (saved === 'TRADER' || saved === 'INVESTOR' || saved === 'ALL') return saved;
    } catch {}
    return 'ALL';
  });
  const [tickerStripVisible, setTickerStripVisible] = useState<boolean>(() => {
    try {
      const raw = localStorage.getItem('nv_ticker_strip_v1');
      return raw === null ? true : raw === '1';
    } catch {}
    return true;
  });
  const [quickChartState, setQuickChartState] = useState<{
    ticker: string;
    pattern: QuickChartOpenOptions | null;
  } | null>(null);
  const handleOpenQuickChart = useCallback(
    (ticker: string, options?: QuickChartOpenOptions) => {
      setQuickChartState({ ticker, pattern: options ?? null });
    },
    []
  );
  const [quickToolsState, setQuickToolsState] = useState<{
    open: boolean;
    tab: QuickToolTab;
    ticker?: string;
    stopPrice?: number;
  }>({ open: false, tab: 'POSITION_SIZE' });
  const [prefillJournalTrade, setPrefillJournalTrade] = useState<JournalPrefillTrade | null>(null);
  const [universeScope, setUniverseScope] = useState<'NIFTY500' | 'ALL_NSE'>('NIFTY500');
  const [isLoadingAllNse, setIsLoadingAllNse] = useState(false);

  useEffect(() => {
    try {
      localStorage.setItem('nv_desk_mode_v1', deskMode);
    } catch {}
  }, [deskMode]);

  useEffect(() => {
    try {
      localStorage.setItem('nv_ticker_strip_v1', tickerStripVisible ? '1' : '0');
    } catch {}
  }, [tickerStripVisible]);
  const autoBackfillAttemptedRef = useRef(false);
  const lastLiveCaptureSigRef = useRef<string>('');

  const isOwner = useMemo(() => isOwnerUser(user), [user]);
  const prevSectionRef = useRef<NavSectionId>(activeSection);
  const sidebarPriorCollapsedRef = useRef<boolean | null>(null);

  useEffect(() => {
    const prev = prevSectionRef.current;
    if (prev !== activeSection) {
      if (activeSection === 'charts') {
        if (sidebarPriorCollapsedRef.current === null) {
          sidebarPriorCollapsedRef.current = sidebarCollapsed;
        }
        setSidebarCollapsed(true);
      } else if (prev === 'charts' && sidebarPriorCollapsedRef.current !== null) {
        setSidebarCollapsed(sidebarPriorCollapsedRef.current);
        sidebarPriorCollapsedRef.current = null;
      }
      prevSectionRef.current = activeSection;
    }
  }, [activeSection, sidebarCollapsed]);

  const handleNavigateSection = useCallback(
    (nextSection: NavSectionId) => {
      if (!isOwner && isOwnerSection(nextSection)) {
        setActiveSection('briefing');
        return;
      }
      setActiveSection(nextSection);
    },
    [isOwner]
  );

  // Strict frontend route guard: immediately bounce non-owners out of owner-only views
  useEffect(() => {
    if (!isOwner && isOwnerSection(activeSection)) {
      setActiveSection('briefing');
    }
  }, [isOwner, activeSection]);

  // 1. Fetch slim LIVE Nifty 500 market snapshot & validate Firestore connectivity on boot (zero seed data)
  useEffect(() => {
    let active = true;
    setIsLoadingLive(true);
    setLiveLoadError(null);

    const snapshotPromise = fetch('/api/market-snapshot')
      .then(async (res) => {
        const body = await res.json();
        if (!res.ok) {
          throw new Error(body?.error || 'Live Nifty 500 feed unavailable.');
        }
        return body as MarketDataset;
      })
      .then((data) => {
        if (!active) return false;
        if (data && Array.isArray(data.stocks) && data.stocks.length > 0) {
          setDataset((prev) => ({
            ...data,
            brandPresets:
              Array.isArray(data.brandPresets) && data.brandPresets.length > 0
                ? data.brandPresets
                : prev.brandPresets,
            generatedPosts:
              Array.isArray(data.generatedPosts) && data.generatedPosts.length > 0
                ? data.generatedPosts
                : prev.generatedPosts,
            customPdfTemplates:
              Array.isArray(data.customPdfTemplates) && data.customPdfTemplates.length > 0
                ? data.customPdfTemplates
                : prev.customPdfTemplates,
            scheduledCarousels:
              Array.isArray(data.scheduledCarousels) && data.scheduledCarousels.length > 0
                ? data.scheduledCarousels
                : prev.scheduledCarousels,
            autopilotQueue:
              Array.isArray(data.autopilotQueue) && data.autopilotQueue.length > 0
                ? data.autopilotQueue
                : prev.autopilotQueue,
          }));
          setPortfolio((prev) =>
            prev.holdings.length > 0 ? prev : data.defaultPortfolio
          );
          if (data.stocks[0]?.sector) {
            setRrgSector((prev) =>
              data.stocks.some((s) => s.sector === prev) ? prev : data.stocks[0].sector ?? 'Unclassified'
            );
          }
          return true;
        }
        return false;
      })
      .catch((err) => {
        if (active) {
          setLiveLoadError(
            err instanceof Error ? err.message : 'Unable to reach live Nifty 500 market endpoint.'
          );
        }
        return false;
      })
      .finally(() => {
        if (active) setIsLoadingLive(false);
      });

    testFirestoreConnection().then(async (ok) => {
      if (!active || !ok) return;
      const [meta, liveHydrated] = await Promise.all([
        readFatIndexSyncMeta().catch(() => null),
        snapshotPromise,
      ]);
      if (active && meta?.asOfDate) {
        setFirestoreSynced(true);
      }
      // Only fetch & re-rank 500 Firestore detail docs when the live backend snapshot is empty/unavailable
      if (active && !liveHydrated) {
        const fsStocks = await readStocksDetailFromFirestore().catch(() => null);
        if (active && fsStocks && fsStocks.normalized.length > 0) {
          setFirestoreSynced(true);
          setDataset((prev) => {
            const merged = mergeNormalizedStocksWithBase(fsStocks.normalized, prev.stocks);
            return {
              ...prev,
              stocks: merged.length > 0 ? computeVgmRankings(merged) : merged,
            };
          });
        }
      }
    });

    const unsub = onAuthStateChanged(auth, async (nextUser) => {
      if (!active) return;
      setUser(nextUser);
      if (nextUser?.emailVerified) {
        const [savedPort, savedWatchlistSnaps] = await Promise.all([
          loadUserPortfolioFromFirestore().catch(() => null),
          loadWatchlistSnapshotsFromFirestore().catch(() => []),
        ]);
        if (active && savedPort && savedPort.holdings.length > 0) {
          setPortfolio(savedPort);
          setFirestoreSynced(true);
        }
        if (active && savedWatchlistSnaps.length > 0) {
          setWatchlistSnapshots((prev) => {
            const merged = mergeWatchlistSnapshots(prev, savedWatchlistSnaps);
            saveLocalWatchlistSnapshots(merged);
            return merged;
          });
          setFirestoreSynced(true);
        }
        if (isOwnerUser(nextUser)) {
          const [savedPresets, savedPosts, savedTemplates, savedCarousels] = await Promise.all([
            loadBrandPresetsFromFirestore().catch(() => null),
            loadGeneratedPostsFromFirestore().catch(() => null),
            loadCustomPdfTemplatesFromFirestore().catch(() => null),
            loadScheduledCarouselsFromFirestore().catch(() => null),
          ]);
          if (
            active &&
            ((savedPresets && savedPresets.length > 0) ||
              (savedPosts && savedPosts.length > 0) ||
              (savedTemplates && savedTemplates.length > 0) ||
              (savedCarousels && savedCarousels.length > 0))
          ) {
            setDataset((prev) => ({
              ...prev,
              brandPresets: savedPresets && savedPresets.length > 0 ? savedPresets : prev.brandPresets,
              generatedPosts: savedPosts && savedPosts.length > 0 ? savedPosts : prev.generatedPosts,
              customPdfTemplates:
                savedTemplates && savedTemplates.length > 0
                  ? savedTemplates
                  : prev.customPdfTemplates,
              scheduledCarousels:
                savedCarousels && savedCarousels.length > 0
                  ? savedCarousels
                  : prev.scheduledCarousels,
            }));
          }
        }
      }
    });

    return () => {
      active = false;
      unsub();
    };
  }, []);

  // 2. Global Ctrl+K / Cmd+K shortcut for Command Palette
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const ownershipMap = useMemo(() => {
    if (dataset.stockMfOwnership && Object.keys(dataset.stockMfOwnership).length > 0) {
      return dataset.stockMfOwnership;
    }
    return buildStockMfOwnership(dataset.stocks, dataset.mutualFunds);
  }, [dataset.stockMfOwnership, dataset.stocks, dataset.mutualFunds]);

  const coveredTickers = useMemo(
    () => new Set(dataset.stocks.map((s) => s.ticker)),
    [dataset.stocks]
  );

  const captureTodayWatchlistSnapshot = useCallback(
    (force = false) => {
      if (dataset.stocks.length === 0) return;
      const todayKey = getIstDateKey();
      const savedScreens = portfolio.savedScreens ?? [];
      const sig = `${todayKey}|${dataset.syncedAtIso}|${savedScreens.map((s) => s.id).join(',')}`;
      if (!force && lastLiveCaptureSigRef.current === sig) return;
      lastLiveCaptureSigRef.current = sig;

      const snap = buildLiveWatchlistSnapshot({
        stocks: dataset.stocks,
        stockMfOwnership: ownershipMap,
        deals: dataset.deals,
        disclosures: dataset.reg30Disclosures,
        savedScreens,
        dateKey: todayKey,
        source: 'LIVE_VGM',
      });

      setWatchlistSnapshots((prev) => {
        const merged = mergeWatchlistSnapshots(prev, [snap]);
        saveLocalWatchlistSnapshots(merged);
        return merged;
      });

      if (auth.currentUser?.emailVerified) {
        void saveWatchlistSnapshotToFirestore(snap).catch(() => {});
      }
    },
    [
      dataset.stocks,
      dataset.syncedAtIso,
      dataset.deals,
      dataset.reg30Disclosures,
      ownershipMap,
      portfolio.savedScreens,
    ]
  );

  const runWatchlistBackfill5d = useCallback(async () => {
    if (dataset.stocks.length === 0 || isBackfillingSnapshots) return;
    setIsBackfillingSnapshots(true);
    try {
      // Prioritize NSE F&O stocks + top composite VGM leaders (240 max for fast 5D OHLCV bootstrap)
      const fnoStocks = dataset.stocks.filter((s) => isNiftyFnoTicker(s.ticker));
      const fnoSet = new Set(fnoStocks.map((s) => s.ticker.toUpperCase()));
      const nonFnoLeaders = [...dataset.stocks]
        .filter((s) => !fnoSet.has(s.ticker.toUpperCase()))
        .sort((a, b) => b.vgmScore - a.vgmScore)
        .slice(0, Math.max(0, 240 - fnoStocks.length));
      const targetTickers = [...fnoStocks, ...nonFnoLeaders].map((s) => s.ticker);

      const res = await fetch('/api/watchlists/backfill-5d', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tickers: targetTickers, days: 5 }),
      });
      if (!res.ok) return;
      const payload = (await res.json()) as {
        dates?: string[];
        byTicker?: Record<string, Record<string, BackfillDatePointClient>>;
      };
      if (!Array.isArray(payload.dates) || payload.dates.length === 0 || !payload.byTicker) {
        return;
      }

      const todayKey = getIstDateKey();
      const histDates = payload.dates.filter((d) => d < todayKey);
      const datesToBuild = histDates.length > 0 ? histDates : payload.dates.slice(0, -1);
      if (datesToBuild.length === 0) return;

      const backfilled = buildBackfillSnapshots({
        stocks: dataset.stocks,
        stockMfOwnership: ownershipMap,
        deals: dataset.deals,
        disclosures: dataset.reg30Disclosures,
        savedScreens: portfolio.savedScreens ?? [],
        dates: datesToBuild,
        byTicker: payload.byTicker,
      });

      const liveToday = buildLiveWatchlistSnapshot({
        stocks: dataset.stocks,
        stockMfOwnership: ownershipMap,
        deals: dataset.deals,
        disclosures: dataset.reg30Disclosures,
        savedScreens: portfolio.savedScreens ?? [],
        dateKey: todayKey,
        source: 'LIVE_VGM',
      });

      const existingLiveDates = new Set(
        watchlistSnapshots.filter((s) => s.source === 'LIVE_VGM').map((s) => s.date)
      );

      setWatchlistSnapshots((prev) => {
        const merged = mergeWatchlistSnapshots(prev, [...backfilled, liveToday]);
        saveLocalWatchlistSnapshots(merged);
        return merged;
      });

      if (auth.currentUser?.emailVerified) {
        for (const bf of backfilled) {
          if (!existingLiveDates.has(bf.date)) {
            void saveWatchlistSnapshotToFirestore(bf).catch(() => {});
          }
        }
        void saveWatchlistSnapshotToFirestore(liveToday).catch(() => {});
      }
    } catch {
      // Non-fatal: Pulse view remains functional and offers manual Backfill retry
    } finally {
      setIsBackfillingSnapshots(false);
    }
  }, [
    dataset.stocks,
    dataset.deals,
    dataset.reg30Disclosures,
    isBackfillingSnapshots,
    ownershipMap,
    portfolio.savedScreens,
    watchlistSnapshots,
  ]);

  // Auto-capture today's LIVE_VGM snapshot & auto-bootstrap 5D historical backfill once stocks hydrate
  useEffect(() => {
    if (dataset.stocks.length === 0) return;
    const timer = window.setTimeout(() => {
      captureTodayWatchlistSnapshot(false);
      if (!autoBackfillAttemptedRef.current && watchlistSnapshots.length < 2) {
        autoBackfillAttemptedRef.current = true;
        void runWatchlistBackfill5d();
      }
    }, 350);
    return () => window.clearTimeout(timer);
  }, [
    dataset.stocks.length,
    captureTodayWatchlistSnapshot,
    runWatchlistBackfill5d,
    watchlistSnapshots.length,
  ]);

  const inspectedStock = useMemo(
    () => (inspectTicker ? dataset.stocks.find((s) => s.ticker === inspectTicker) ?? null : null),
    [inspectTicker, dataset.stocks]
  );

  // On-demand 1-call audited financial & forensic enrichment + lazy MF holders whenever any stock is inspected
  useEffect(() => {
    if (!inspectTicker) return;
    let active = true;
    const upperTicker = inspectTicker.toUpperCase();
    const needsHolders = !(dataset.stockMfOwnership?.[upperTicker]?.holders?.length);

    fetch(`/api/stocks/${encodeURIComponent(inspectTicker)}/live-detail`)
      .then((res) => (res.ok ? res.json() : null))
      .then((payload: { ok?: boolean; stock?: MarketDataset['stocks'][number] } | null) => {
        if (!active || !payload?.ok || !payload.stock) return;
        const enriched = payload.stock;
        setDataset((prev) => ({
          ...prev,
          stocks: prev.stocks.map((s) => (s.ticker === enriched.ticker ? enriched : s)),
        }));
      })
      .catch(() => {
        // Non-fatal: drawer continues displaying live batch metrics
      });

    if (needsHolders) {
      fetch(`/api/stocks/${encodeURIComponent(upperTicker)}/mf-ownership`)
        .then((res) => (res.ok ? res.json() : null))
        .then((payload: { ownership?: MarketDataset['stockMfOwnership'][string] } | null) => {
          if (!active || !payload?.ownership) return;
          const fullOwnership = payload.ownership;
          setDataset((prev) => ({
            ...prev,
            stockMfOwnership: {
              ...prev.stockMfOwnership,
              [upperTicker]: fullOwnership,
            },
          }));
        })
        .catch(() => {});
    }

    return () => {
      active = false;
    };
  }, [inspectTicker]);

  const handleSeedDemoData = useCallback(async () => {
    setIsSeeding(true);
    setBanner(null);
    setLiveLoadError(null);
    try {
      const res = await fetch('/api/live-sync', { method: 'POST' });
      const payload = await res.json();
      if (!res.ok || !payload.dataset) {
        throw new Error(payload.error || 'Failed to sync live Nifty 500 data.');
      }

      const freshDataset = payload.dataset as MarketDataset;
      setDataset((prev) => ({
        ...freshDataset,
        brandPresets: prev.brandPresets,
        generatedPosts: prev.generatedPosts,
        customPdfTemplates: prev.customPdfTemplates,
        scheduledCarousels: prev.scheduledCarousels,
        autopilotQueue: prev.autopilotQueue,
      }));
      setPortfolio((prev) => (prev.holdings.length > 0 ? prev : freshDataset.defaultPortfolio));

      const counts = payload.liveCounts ?? {};
      let syncNote = `Synced ${freshDataset.stocks.length} live Nifty 500 stocks, ${
        counts.commodities ?? freshDataset.commoditiesExtended.length
      } macro/commodities, ${counts.news ?? freshDataset.news.length} live RSS headlines & ${
        counts.mutualFunds ?? freshDataset.mutualFunds.length
      } AMFI mutual funds (${counts.httpCallsUsed ?? 0} batched HTTP calls, 0 LLM calls).`;

      if (auth.currentUser?.emailVerified) {
        try {
          const fsResult = await syncSeedDatasetToFirestore(freshDataset);
          if (fsResult.syncedCollections > 0) {
            setFirestoreSynced(true);
            syncNote += ` Persisted ${fsResult.syncedCollections} collections to Firestore.`;
          }
        } catch (err) {
          const errMsg = err instanceof Error ? err.message : String(err);
          if (errMsg.includes('resource-exhausted') || errMsg.includes('Quota')) {
            syncNote += ' Live snapshot active (Firestore free tier daily write quota reached; using high-speed local memory & cache).';
          } else {
            syncNote += ' Live snapshot active (Firestore sync skipped).';
          }
        }
      }

      setBanner({ type: 'ok', text: syncNote });
    } catch (err) {
      setBanner({
        type: 'err',
        text: err instanceof Error ? err.message : 'Unable to refresh live Nifty 500 dataset.',
      });
    } finally {
      setIsSeeding(false);
    }
  }, []);

  useEffect(() => {
    if (globalSyncInterval === 'OFF') return;
    const ms =
      globalSyncInterval === '2m'
        ? 2 * 60 * 1000
        : globalSyncInterval === '15m'
        ? 15 * 60 * 1000
        : 30 * 60 * 1000;
    const timer = setInterval(() => {
      void handleSeedDemoData();
    }, ms);
    return () => clearInterval(timer);
  }, [globalSyncInterval, handleSeedDemoData]);

  const handleSignIn = useCallback(async () => {
    try {
      await signInWithGoogleDesk();
      setBanner({ type: 'ok', text: 'Signed in with Google. Cloud Firestore sync enabled.' });
    } catch (err) {
      setBanner({
        type: 'err',
        text: err instanceof Error ? err.message : 'Google sign-in cancelled.',
      });
    }
  }, []);

  const handleSignOut = useCallback(async () => {
    try {
      await authFetch('/api/auth/device/release', {
        method: 'POST',
        body: JSON.stringify({ deviceId: getOrCreateDeviceId() }),
      });
    } catch {
      // non-fatal
    }
    await signOutDesk();
    setBanner({ type: 'info', text: 'Signed out of desk session.' });
  }, []);

  const handleOpenReport = useCallback((ticker: string) => {
    setStudioTicker(ticker);
    setActiveSection('studio');
  }, []);

  const handleOpenChart = useCallback(
    (
      ticker: string,
      strategyId?: string,
      options?: { enablePatterns?: boolean; patternId?: string }
    ) => {
      const clean = ticker.trim().toUpperCase();
      setChartSymbol(clean);
      if (strategyId !== undefined) {
        setChartStrategyId(strategyId);
      }
      if (options?.enablePatterns) {
        setChartPatternRequest({
          seq: Date.now(),
          ticker: clean,
          patternId: options.patternId,
        });
      }
      setInspectTicker(null);
      setActiveSection('charts');
    },
    []
  );

  const handleSendToChartsWatchlist = useCallback((name: string, tickers: string[], strategyId?: string) => {
    if (tickers.length === 0) return;
    setPendingChartWatchlist({
      id: `wl_scr_${Date.now().toString(36)}`,
      name: name.slice(0, 80),
      tickers,
    });
    if (strategyId) {
      setChartStrategyId(strategyId);
    }
    setChartSymbol(tickers[0].toUpperCase());
    setActiveSection('charts');
  }, []);

  const handleSelectSector = useCallback((sector: string) => {
    setRrgSector(sector);
    setScreenerSector(sector);
    setActiveSection('sectors');
  }, []);

  const handleAddToCompare = useCallback(
    (ticker: string) => {
      const target = dataset.stocks.find((s) => s.ticker === ticker);
      if (!target) {
        setActiveSection('compare');
        return;
      }
      setCompareTickers((prev) => {
        const currentPrimary = dataset.stocks.find((s) => s.ticker === prev[0]);
        if (currentPrimary && currentPrimary.sector === target.sector) {
          if (prev.includes(ticker)) return prev;
          if (prev.length >= 4) return [prev[0], ...prev.slice(2), ticker];
          return [...prev, ticker];
        }
        // Switching to a new sector: make target the Primary Stock with top 2 same-sector peers
        const sameSectorPeers = dataset.stocks
          .filter((s) => s.sector === target.sector && s.ticker !== target.ticker)
          .sort((a, b) => b.vgmScore - a.vgmScore)
          .slice(0, 2)
          .map((s) => s.ticker);
        return [target.ticker, ...sameSectorPeers];
      });
      setActiveSection('compare');
    },
    [dataset.stocks]
  );

  // Global Cmd/Ctrl + J shortcut to toggle AI Desk Copilot, Shift+? to toggle Section Guide
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'j') {
        e.preventDefault();
        setCopilotOpen((prev) => !prev);
        return;
      }
      if (e.key === '?' && !e.metaKey && !e.ctrlKey && !e.altKey) {
        const target = e.target as HTMLElement | null;
        const tag = target?.tagName?.toUpperCase();
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable) {
          return;
        }
        e.preventDefault();
        setTutorialState((prev) => ({
          open: !prev.open,
          initialSection: null,
        }));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const copilotContext = useMemo<DeskCopilotContext>(() => {
    const activeTicker =
      inspectTicker ??
      (activeSection === 'charts'
        ? chartSymbol
        : activeSection === 'studio'
        ? studioTicker
        : null);

    const stockByTicker = new Map(dataset.stocks.map((s) => [s.ticker.toUpperCase(), s]));
    const holdingRows = portfolio.holdings.map((h) => {
      const live = stockByTicker.get(h.ticker.toUpperCase());
      const cmp = live?.cmp ?? h.avgCost;
      const value = cmp * h.quantity;
      const pnlPct = h.avgCost > 0 ? ((cmp - h.avgCost) / h.avgCost) * 100 : 0;
      return {
        ticker: h.ticker,
        quantity: h.quantity,
        avgCost: h.avgCost,
        cmp,
        value,
        pnlPct,
        sector: live?.sector ?? live?.macroSector ?? undefined,
      };
    });
    const totalValueInr = holdingRows.reduce((sum, r) => sum + r.value, 0);
    const topHoldings = [...holdingRows]
      .sort((a, b) => b.value - a.value)
      .slice(0, 20)
      .map((r) => ({
        ticker: r.ticker,
        quantity: r.quantity,
        avgCost: r.avgCost,
        cmp: r.cmp,
        weightPct: totalValueInr > 0 ? (r.value / totalValueInr) * 100 : 0,
        pnlPct: r.pnlPct,
        sector: r.sector,
      }));

    const mergedWatchlist = Array.from(
      new Set([
        ...(portfolio.watchlist ?? []).map((t) => t.trim().toUpperCase()),
        ...portfolio.holdings.map((h) => h.ticker.trim().toUpperCase()),
      ].filter(Boolean))
    ).slice(0, 30);

    return {
      activeSection,
      activeTicker,
      watchlistName: portfolio.name || 'Desk Watchlist',
      watchlistTickers: mergedWatchlist,
      portfolioSummary:
        portfolio.holdings.length > 0
          ? {
              name: portfolio.name,
              holdingsCount: portfolio.holdings.length,
              totalValueInr,
              topHoldings,
            }
          : undefined,
    };
  }, [activeSection, chartSymbol, dataset.stocks, inspectTicker, portfolio, studioTicker]);

  const handleExecuteCopilotAction = useCallback(
    (action: DeskCopilotAction) => {
      if (action.type === 'ADD_TO_WATCHLIST') {
        const incoming = action.tickers
          .map((t) => t.trim().toUpperCase())
          .filter(Boolean);
        if (incoming.length > 0) {
          setPortfolio((prev) => ({
            ...prev,
            watchlist: Array.from(new Set([...(prev.watchlist ?? []), ...incoming])),
            updatedAtIso: new Date().toISOString(),
          }));
        }
        return;
      }

      setCopilotOpen(false);
      switch (action.type) {
        case 'OPEN_CHART':
          handleOpenChart(action.ticker);
          return;
        case 'OPEN_CHART_ALTRON':
          handleOpenChart(action.ticker, ALTRON_WATCHLIST_SCANNER_ID);
          return;
        case 'INSPECT_STOCK':
          setInspectTicker(action.ticker.trim().toUpperCase());
          return;
        case 'OPEN_RESEARCH_STUDIO':
          handleOpenReport(action.ticker.trim().toUpperCase());
          return;
        case 'PUSH_WATCHLIST_TO_CHARTS':
          handleSendToChartsWatchlist(
            action.name,
            action.tickers,
            action.strategyId === '__altron_5star_orb'
              ? ALTRON_WATCHLIST_SCANNER_ID
              : action.strategyId
          );
          return;
        case 'COMPARE_PEERS':
          if (action.tickers.length > 0) {
            setCompareTickers(action.tickers.slice(0, 5));
          }
          setActiveSection('compare');
          return;
        case 'OPEN_SCREENER':
          if (action.sector) {
            setScreenerSector(action.sector);
          }
          setActiveSection('screener');
          return;
        case 'NAVIGATE_SECTION': {
          const validSections: NavSectionId[] = [
            'briefing',
            'charts',
            'screener',
            'sectors',
            'compare',
            'studio',
            'mutual-funds',
            'flows',
            'calendars',
            'news-ai',
            'commodities',
            'portfolio',
            'doc-vault',
            'reg30-disclosures',
            'options-opstra',
          ];
          const target = validSections.find((s) => s === action.section);
          if (target) handleNavigateSection(target);
          return;
        }
      }
    },
    [
      handleNavigateSection,
      handleOpenChart,
      handleOpenReport,
      handleSendToChartsWatchlist,
      setPortfolio,
    ]
  );

  const handleSaveReport = useCallback(async (report: ResearchReportRecord) => {
    setDataset((prev) => ({
      ...prev,
      reports: [report, ...prev.reports],
    }));
    if (auth.currentUser?.emailVerified) {
      await saveResearchReportToFirestore(report);
    }
  }, []);

  const handleAddScoredNews = useCallback(async (item: NewsImpactItem) => {
    setDataset((prev) => ({
      ...prev,
      news: [item, ...prev.news.filter((n) => n.id !== item.id)],
    }));
    const result = await saveMarketNewsItemToFirestore(item);
    if (result.persisted) {
      setFirestoreSynced(true);
    }
    return result;
  }, []);

  const handleSyncLiveNewsWire = useCallback(async (forceRefresh = false) => {
    try {
      const resp = await fetch(`/api/news-impact${forceRefresh ? '?refresh=1' : ''}`);
      if (!resp.ok) return null;
      const data = await resp.json();
      const incoming = Array.isArray(data?.items) ? (data.items as NewsImpactItem[]) : [];
      if (incoming.length > 0) {
        setDataset((prev) => {
          const seen = new Set<string>();
          const merged: NewsImpactItem[] = [];
          for (const item of [...prev.news.filter((n) => n.isCustomAnalyzed), ...incoming, ...prev.news]) {
            const key = item.headline.trim().toLowerCase().slice(0, 72);
            if (seen.has(key)) continue;
            seen.add(key);
            merged.push(item);
          }
          return { ...prev, news: merged };
        });
      }
      return {
        activeSourcesCount: Number(data?.activeSourcesCount ?? 0),
        totalSourcesConfigured: Number(data?.totalSourcesConfigured ?? 15),
        lastSyncedIso: typeof data?.lastSyncedIso === 'string' ? data.lastSyncedIso : new Date().toISOString(),
      };
    } catch {
      return null;
    }
  }, []);

  const handleSavePortfolio = useCallback(async (model: PortfolioModel) => {
    setPortfolio(model);
    if (auth.currentUser?.emailVerified) {
      await saveUserPortfolioToFirestore(model);
      setFirestoreSynced(true);
    }
  }, []);

  const handleSaveCustomScreen = useCallback(
    async (screen: SavedCustomScreen) => {
      const nextModel: PortfolioModel = {
        ...portfolio,
        savedScreens: [screen, ...(portfolio.savedScreens ?? [])].slice(0, 20),
        updatedAtIso: new Date().toISOString(),
      };
      setPortfolio(nextModel);
      if (auth.currentUser?.emailVerified) {
        await saveUserPortfolioToFirestore(nextModel);
        setFirestoreSynced(true);
      }
    },
    [portfolio]
  );

  const handleDeleteCustomScreen = useCallback(
    async (screenId: string) => {
      const nextModel: PortfolioModel = {
        ...portfolio,
        savedScreens: (portfolio.savedScreens ?? []).filter((s) => s.id !== screenId),
        updatedAtIso: new Date().toISOString(),
      };
      setPortfolio(nextModel);
      if (auth.currentUser?.emailVerified) {
        await saveUserPortfolioToFirestore(nextModel);
        setFirestoreSynced(true);
      }
    },
    [portfolio]
  );

  const portfolioTickers = useMemo(
    () =>
      Array.from(
        new Set([
          ...portfolio.holdings.map((h) => h.ticker),
          ...(portfolio.watchlist ?? []),
        ])
      ),
    [portfolio.holdings, portfolio.watchlist]
  );

  const watchlistSet = useMemo(
    () => new Set((portfolio.watchlist ?? []).map((t) => t.toUpperCase())),
    [portfolio.watchlist]
  );

  const handleToggleWatchlistTicker = useCallback(
    (rawTicker: string) => {
      const ticker = rawTicker.toUpperCase();
      const exists = (portfolio.watchlist ?? []).some((t) => t.toUpperCase() === ticker);
      const nextWatchlist = exists
        ? (portfolio.watchlist ?? []).filter((t) => t.toUpperCase() !== ticker)
        : [ticker, ...(portfolio.watchlist ?? [])];
      const nextPortfolio: PortfolioModel = {
        ...portfolio,
        watchlist: nextWatchlist,
        updatedAtIso: new Date().toISOString(),
      };
      setPortfolio(nextPortfolio);
      setBanner({
        type: 'ok',
        text: exists ? `Removed ${ticker} from Watchlist.` : `Added ${ticker} to Watchlist.`,
      });
    },
    [portfolio]
  );

  const handleOpenPositionSizer = useCallback((ticker?: string, stopPrice?: number) => {
    setQuickToolsState({ open: true, tab: 'POSITION_SIZE', ticker, stopPrice });
  }, []);

  const handleLoadAllNseUniverse = useCallback(async (silent = false) => {
    if (isLoadingAllNse) return;
    setIsLoadingAllNse(true);
    if (!silent) {
      setBanner({ type: 'info', text: 'Expanding universe to Entire NSE (~2,000+ equities)...' });
    }
    try {
      const res = await fetch('/api/universe/nse-all');
      const json = (await res.json()) as {
        ok?: boolean;
        stocks?: typeof dataset.stocks;
        addedCount?: number;
        totalCount?: number;
        error?: string;
      };
      if (!res.ok || !json.ok || !Array.isArray(json.stocks)) {
        throw new Error(json.error || 'Failed to expand All-NSE universe.');
      }
      setDataset((prev) => ({
        ...prev,
        stocks: json.stocks!,
      }));
      setUniverseScope('ALL_NSE');
      if (!silent) {
        setBanner({
          type: 'ok',
          text: `Expanded universe to ${json.totalCount ?? json.stocks.length} NSE equities (+${json.addedCount ?? 0} broader NSE stocks).`,
        });
      }
    } catch (err) {
      if (!silent) {
        setBanner({
          type: 'err',
          text: err instanceof Error ? err.message : 'Unable to expand All-NSE universe.',
        });
      }
    } finally {
      setIsLoadingAllNse(false);
    }
  }, [isLoadingAllNse]);

  const autoExpandedNseRef = useRef(false);
  useEffect(() => {
    if (
      !autoExpandedNseRef.current &&
      dataset.stocks.length > 0 &&
      universeScope === 'NIFTY500' &&
      !isLoadingAllNse
    ) {
      const timer = window.setTimeout(() => {
        if (autoExpandedNseRef.current) return;
        autoExpandedNseRef.current = true;
        void handleLoadAllNseUniverse(true);
      }, 3500);
      return () => window.clearTimeout(timer);
    }
  }, [dataset.stocks.length, universeScope, isLoadingAllNse, handleLoadAllNseUniverse]);

  const quickChartStock = useMemo(
    () =>
      quickChartState?.ticker
        ? dataset.stocks.find((s) => s.ticker === quickChartState.ticker) ?? null
        : null,
    [quickChartState, dataset.stocks]
  );

  const quickChartStageAnalysis = useMemo(() => {
    if (!quickChartStock) return null;
    const sectorRankings = computeSectorRankings(dataset.stocks);
    const sectorQuadMap = new Map(sectorRankings.map((s) => [s.sector, s.quadrant]));
    const analyses = computeUniverseStageAnalyses([quickChartStock], {
      sectorQuadrantBySector: sectorQuadMap,
      disclosures: dataset.reg30Disclosures,
    });
    return analyses.get(quickChartStock.ticker) ?? null;
  }, [quickChartStock, dataset.stocks, dataset.reg30Disclosures]);

  const forwardEngine = useStrategyForwardEngine({
    stocks: dataset.stocks,
    watchlistTickers: portfolioTickers,
    userEmail: user?.email ?? null,
    brokerConfig: globalBrokerConfig,
    onNotify: (text) => setBanner({ type: 'ok', text }),
  });

  const handleAddDocument = useCallback((doc: CompanyDocument) => {
    setDataset((prev) => ({
      ...prev,
      companyDocuments: [doc, ...(prev.companyDocuments ?? [])],
    }));
    void saveCompanyDocumentToFirestore(doc).then((res) => {
      if (res.persisted) setFirestoreSynced(true);
    });
  }, []);

  const handleAddReg30Disclosure = useCallback((disclosure: Reg30Disclosure) => {
    setDataset((prev) => {
      const nextDisclosures = [disclosure, ...(prev.reg30Disclosures ?? [])];
      saveReg30DisclosuresFireAndForget(nextDisclosures);
      return {
        ...prev,
        reg30Disclosures: nextDisclosures,
      };
    });
  }, []);

  const handleUpdateStockGuidance = useCallback(
    (ticker: string, rows: ManagementGuidanceRow[], sourceLabel: string, parsedAtIst: string) => {
      setDataset((prev) => ({
        ...prev,
        stocks: prev.stocks.map((s) =>
          s.ticker === ticker && s.forwardIntelligence
            ? {
                ...s,
                forwardIntelligence: {
                  ...s.forwardIntelligence,
                  guidanceRows: rows,
                  lastParsedSource: sourceLabel,
                  lastParsedAtIst: parsedAtIst,
                },
              }
            : s
        ),
      }));
    },
    []
  );

  const handleSaveBrandPreset = useCallback(
    async (updated: BrandPreset): Promise<{ ok: boolean; message?: string }> => {
      setDataset((prev) => ({
        ...prev,
        brandPresets: prev.brandPresets.some((p) => p.id === updated.id)
          ? prev.brandPresets.map((p) => (p.id === updated.id ? updated : p))
          : [...prev.brandPresets, updated],
      }));

      // Sync to server if authenticated with Firebase owner token
      if (auth.currentUser?.emailVerified) {
        try {
          const token = await auth.currentUser.getIdToken();
          await fetch(`/api/social/presets/${encodeURIComponent(updated.id)}`, {
            method: 'PUT',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify(updated),
          });
        } catch {
          // Non-fatal; Firestore write below handles cloud persistence
        }
      }

      const fsRes = await saveBrandPresetToFirestore(updated);
      return {
        ok: true,
        message: fsRes.persisted
          ? 'Brand preset saved to Firestore & owner workspace.'
          : fsRes.reason || 'Brand preset updated in workspace.',
      };
    },
    []
  );

  const handleAddGeneratedPost = useCallback(async (post: GeneratedSocialPost) => {
    setDataset((prev) => ({
      ...prev,
      generatedPosts: [post, ...(prev.generatedPosts ?? []).filter((p) => p.id !== post.id)].slice(
        0,
        60
      ),
    }));
    await saveGeneratedPostToFirestore(post);
  }, []);

  const handleUpdateGeneratedPost = useCallback(async (post: GeneratedSocialPost) => {
    setDataset((prev) => ({
      ...prev,
      generatedPosts: (prev.generatedPosts ?? []).map((p) => (p.id === post.id ? post : p)),
    }));

    if (auth.currentUser?.emailVerified) {
      try {
        const token = await auth.currentUser.getIdToken();
        await fetch(`/api/social/posts/${encodeURIComponent(post.id)}`, {
          method: 'PUT',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify(post),
        });
      } catch {
        // non-fatal
      }
    }
    await saveGeneratedPostToFirestore(post);
  }, []);

  const handleDeleteGeneratedPost = useCallback(async (postId: string) => {
    setDataset((prev) => ({
      ...prev,
      generatedPosts: (prev.generatedPosts ?? []).filter((p) => p.id !== postId),
    }));

    if (auth.currentUser?.emailVerified) {
      try {
        const token = await auth.currentUser.getIdToken();
        await fetch(`/api/social/posts/${encodeURIComponent(postId)}`, {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${token}` },
        });
      } catch {
        // non-fatal
      }
    }
    await deleteGeneratedPostFromFirestore(postId);
  }, []);

  const handleSavePdfTemplate = useCallback(
    async (template: CustomPdfTemplate): Promise<{ ok: boolean; message?: string }> => {
      setDataset((prev) => {
        const exists = prev.customPdfTemplates.some((t) => t.id === template.id);
        const nextTemplates = exists
          ? prev.customPdfTemplates.map((t) => (t.id === template.id ? template : t))
          : [template, ...prev.customPdfTemplates];
        return {
          ...prev,
          customPdfTemplates: nextTemplates,
        };
      });

      if (auth.currentUser?.emailVerified) {
        try {
          const token = await auth.currentUser.getIdToken();
          await fetch('/api/templates', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify(template),
          });
        } catch {
          // non-fatal
        }
      }

      const fsRes = await saveCustomPdfTemplateToFirestore(template);
      return {
        ok: true,
        message: fsRes.persisted
          ? 'Saved template metadata & split page chunks (<1 MiB/doc) to Firestore.'
          : fsRes.reason || 'Saved template to owner workspace.',
      };
    },
    []
  );

  const handleDeletePdfTemplate = useCallback(async (templateId: string) => {
    setDataset((prev) => ({
      ...prev,
      customPdfTemplates: prev.customPdfTemplates.filter((t) => t.id !== templateId),
    }));

    if (auth.currentUser?.emailVerified) {
      try {
        const token = await auth.currentUser.getIdToken();
        await fetch(`/api/templates/${encodeURIComponent(templateId)}`, {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${token}` },
        });
      } catch {
        // non-fatal
      }
    }
    await deleteCustomPdfTemplateFromFirestore(templateId);
  }, []);

  const handleSaveAutopilotQueue = useCallback(async (queue: AutopilotQueueOverride[]) => {
    setDataset((prev) => ({
      ...prev,
      autopilotQueue: queue,
    }));

    if (auth.currentUser?.emailVerified) {
      try {
        const token = await auth.currentUser.getIdToken();
        await fetch('/api/carousels/queue', {
          method: 'PUT',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ queue }),
        });
      } catch {
        // non-fatal
      }
    }
  }, []);

  const handleUpdateScheduledCarousel = useCallback(async (deck: ScheduledCarouselDeck) => {
    setDataset((prev) => ({
      ...prev,
      scheduledCarousels: prev.scheduledCarousels.some((c) => c.id === deck.id)
        ? prev.scheduledCarousels.map((c) => (c.id === deck.id ? deck : c))
        : [...prev.scheduledCarousels, deck],
    }));

    if (auth.currentUser?.emailVerified) {
      try {
        const token = await auth.currentUser.getIdToken();
        await fetch(`/api/carousels/${encodeURIComponent(deck.id)}`, {
          method: 'PUT',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify(deck),
        });
      } catch {
        // non-fatal
      }
    }
    await saveScheduledCarouselToFirestore(deck);
  }, []);

  const handleRunEditorialAutopilot = useCallback(
    async (options: {
      mode: 'today' | 'day' | 'week';
      dayOfWeek?: PublishingDay;
      queueOverrides?: AutopilotQueueOverride[];
    }): Promise<{ ok: boolean; message: string }> => {
      const effectiveQueue = options.queueOverrides ?? dataset.autopilotQueue;
      if (auth.currentUser?.emailVerified) {
        try {
          const { getTodayPublishingDay } = await import('./utils/pdfTemplateEngine');
          const token = await auth.currentUser.getIdToken();
          const day = options.dayOfWeek ?? getTodayPublishingDay();
          const dayOverride = effectiveQueue.find((q) => q.dayOfWeek === day);
          const res = await fetch('/api/run-editorial-autopilot', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({
              mode: options.mode,
              dayOfWeek: day,
              override: dayOverride,
              queueOverrides: effectiveQueue,
            }),
          });
          const payload = await res.json();
          if (!res.ok) {
            return {
              ok: false,
              message: payload.error || 'Owner authentication required to execute Editorial Autopilot.',
            };
          }

          const updatedDecks: ScheduledCarouselDeck[] = Array.isArray(payload.decks)
            ? payload.decks
            : payload.deck
            ? dataset.scheduledCarousels.map((c) =>
                c.dayOfWeek === payload.deck.dayOfWeek ? payload.deck : c
              )
            : dataset.scheduledCarousels;
          const addedPosts: GeneratedSocialPost[] = Array.isArray(payload.generatedPosts)
            ? payload.generatedPosts
            : payload.generatedPost
            ? [payload.generatedPost]
            : [];

          setDataset((prev) => {
            const addedIds = new Set(addedPosts.map((p) => p.id));
            return {
              ...prev,
              autopilotQueue: effectiveQueue,
              scheduledCarousels: updatedDecks,
              generatedPosts: [
                ...addedPosts,
                ...prev.generatedPosts.filter((p) => !addedIds.has(p.id)),
              ].slice(0, 60),
            };
          });

          await Promise.all([
            ...updatedDecks.map((d) => saveScheduledCarouselToFirestore(d)),
            ...addedPosts.map((p) => saveGeneratedPostToFirestore(p)),
          ]);

          return {
            ok: true,
            message:
              options.mode === 'week'
                ? `Generated all 6 Monday–Saturday carousel decks + synced 8-style posts & articles in ${payload.latencyMs ?? 0}ms.`
                : `Generated ${day} carousel deck + synced companion post & article in ${payload.latencyMs ?? 0}ms.`,
          };
        } catch (err) {
          return {
            ok: false,
            message: err instanceof Error ? err.message : 'Editorial Autopilot request failed.',
          };
        }
      }

      // Local dev preview execution when not yet signed in with Google owner token
      const [{ buildSeedScheduledCarousels }, { getTodayPublishingDay }] = await Promise.all([
        import('./data/carouselAutopilotSeed'),
        import('./utils/pdfTemplateEngine'),
      ]);
      const nowIso = new Date().toISOString();
      const regeneratedAll = buildSeedScheduledCarousels(
        dataset,
        dataset.customPdfTemplates,
        effectiveQueue,
        nowIso
      );
      const targetDay = options.dayOfWeek ?? getTodayPublishingDay();
      const nextDecks =
        options.mode === 'week'
          ? regeneratedAll
          : dataset.scheduledCarousels.map((c) =>
              c.dayOfWeek === targetDay
                ? regeneratedAll.find((r) => r.dayOfWeek === targetDay) ?? c
                : c
            );
      const addedPosts =
        options.mode === 'week'
          ? nextDecks.map((d) => d.companionPost)
          : nextDecks.filter((d) => d.dayOfWeek === targetDay).map((d) => d.companionPost);

      setDataset((prev) => {
        const addedIds = new Set(addedPosts.map((p) => p.id));
        return {
          ...prev,
          autopilotQueue: effectiveQueue,
          scheduledCarousels: nextDecks,
          generatedPosts: [
            ...addedPosts,
            ...prev.generatedPosts.filter((p) => !addedIds.has(p.id)),
          ].slice(0, 60),
        };
      });

      return {
        ok: true,
        message:
          options.mode === 'week'
            ? 'Refreshed full Mon–Sat week with live Indus Equity Desk metrics (sign in as owner for live Gemini 3.8 Flash + Firestore cloud sync).'
            : `Refreshed ${targetDay} deck with live Indus Equity Desk metrics (sign in as owner for live Gemini 3.8 Flash + Firestore cloud sync).`,
      };
    },
    [dataset]
  );

  if (showLanding) {
    return (
      <SubscriptionProvider user={user} isOwner={isOwner}>
        <Suspense
          fallback={
            <div className="min-h-screen bg-[#F8F3E7] text-[#1C1C1E] flex items-center justify-center text-sm font-medium">
              Loading VectorEdge...
            </div>
          }
        >
          <NeverlessLandingPage
            liveStockCount={dataset.stocks.length || 500}
            onLaunchDesk={handleLaunchFromLanding}
          />
        </Suspense>
        <PricingModal isSignedIn={Boolean(user)} onRequireSignIn={handleSignIn} />
      </SubscriptionProvider>
    );
  }

  return (
    <SubscriptionProvider user={user} isOwner={isOwner}>
    <div
      className={`min-h-screen bg-nv-canvas text-nv-ink transition-colors duration-150 ${
        design === 'quantum' || design === 'terminal' ? 'flex flex-col' : 'flex'
      }`}
    >
      {design === 'classic' || design === 'editorial' ? (
        <Sidebar
          activeSection={activeSection}
          onSelectSection={handleNavigateSection}
          collapsed={sidebarCollapsed}
          onToggleCollapse={() => setSidebarCollapsed((c) => !c)}
          mobileOpen={mobileMenuOpen}
          onCloseMobile={() => setMobileMenuOpen(false)}
          isOwner={isOwner}
          deskMode={deskMode}
          liveStockCount={dataset.stocks.length}
        />
      ) : mobileMenuOpen ? (
        <Sidebar
          activeSection={activeSection}
          onSelectSection={handleNavigateSection}
          collapsed={false}
          onToggleCollapse={() => setMobileMenuOpen(false)}
          mobileOpen={mobileMenuOpen}
          onCloseMobile={() => setMobileMenuOpen(false)}
          isOwner={isOwner}
          deskMode={deskMode}
          liveStockCount={dataset.stocks.length}
        />
      ) : null}

      <div className="flex-1 flex flex-col min-w-0">
        {design === 'terminal' ? (
          <Suspense fallback={null}>
            <TerminalCommandShell
              activeSection={activeSection}
              onSelectSection={handleNavigateSection}
              deskMode={deskMode}
              isOwner={isOwner}
              liveStockCount={dataset.stocks.length}
              syncedAtIst={dataset.syncedAtIst}
              stockTickers={dataset.stocks.map((s) => s.ticker)}
              onInspectStock={setInspectTicker}
              onOpenChart={(sym) => handleOpenChart(sym)}
              userEmail={user?.email ?? null}
              theme={theme}
              design={design}
              colorblindSafe={colorblindSafe}
              copilotOpen={copilotOpen}
              onToggleCopilot={() => setCopilotOpen((v) => !v)}
              onSetTheme={setTheme}
              onSetDesign={setDesign}
              onToggleColorblindSafe={toggleColorblindSafe}
              onOpenCommandPalette={() => setPaletteOpen(true)}
              onOpenMobileMenu={() => setMobileMenuOpen(true)}
              onSignIn={handleSignIn}
              onSignOut={handleSignOut}
            />
          </Suspense>
        ) : design === 'quantum' ? (
          <Suspense fallback={null}>
            <LuxuryFloatingDock
              activeSection={activeSection}
              onSelectSection={handleNavigateSection}
              deskMode={deskMode}
              isOwner={isOwner}
              liveStockCount={dataset.stocks.length}
              syncedAtIst={dataset.syncedAtIst}
              userEmail={user?.email ?? null}
              theme={theme}
              design={design}
              quantumTone={quantumTone}
              colorblindSafe={colorblindSafe}
              copilotOpen={copilotOpen}
              onToggleCopilot={() => setCopilotOpen((v) => !v)}
              onSetTheme={setTheme}
              onSetDesign={setDesign}
              onSetQuantumTone={setQuantumTone}
              onToggleColorblindSafe={toggleColorblindSafe}
              onOpenCommandPalette={() => setPaletteOpen(true)}
              onOpenMobileMenu={() => setMobileMenuOpen(true)}
              onSignIn={handleSignIn}
              onSignOut={handleSignOut}
            />
          </Suspense>
        ) : (
          <>
            <TopHeader
              activeSection={activeSection}
              syncedAtIst={dataset.syncedAtIst}
              feedTimestamps={dataset.feedTimestamps}
              firestoreSynced={firestoreSynced}
              isSeeding={isSeeding}
              liveStockCount={dataset.stocks.length}
              userEmail={user?.email ?? null}
              theme={theme}
              brokerConfig={globalBrokerConfig}
              copilotOpen={copilotOpen}
              onToggleCopilot={() => setCopilotOpen((v) => !v)}
              onSetTheme={setTheme}
              design={design}
              onSetDesign={setDesign}
              colorblindSafe={colorblindSafe}
              onToggleColorblindSafe={toggleColorblindSafe}
              onOpenCommandPalette={() => setPaletteOpen(true)}
              onSeedDemoData={handleSeedDemoData}
              onOpenMobileMenu={() => setMobileMenuOpen(true)}
              onSignIn={handleSignIn}
              onSignOut={handleSignOut}
              onOpenBrokerModal={() => setIsGlobalBrokerModalOpen(true)}
              onOpenTrafficPool={() => setIsTrafficModalOpen(true)}
              globalSyncInterval={globalSyncInterval}
              onCycleGlobalSync={handleCycleGlobalSync}
              deskMode={deskMode}
              onChangeDeskMode={setDeskMode}
              onOpenCalculators={() => setQuickToolsState({ open: true, tab: 'POSITION_SIZE' })}
              onOpenAlertRules={() => setAlertRulesOpen(true)}
              tutorialOpen={tutorialState.open}
              onToggleTutorial={() =>
                setTutorialState((prev) => ({ open: !prev.open, initialSection: null }))
              }
              tickerStripVisible={tickerStripVisible}
              onToggleTickerStrip={() => setTickerStripVisible((v) => !v)}
              onOpenLanding={() => setShowLanding(true)}
            />

            <GlobalTickerStrip
              tape={dataset.tape}
              commodities={dataset.commoditiesExtended}
              visible={tickerStripVisible}
              onSelectGift={() => handleNavigateSection('gift-nifty')}
              onSelectSymbol={(sym) => {
                const match = dataset.stocks.find((s) => s.ticker === sym);
                if (match) handleOpenQuickChart(match.ticker);
                else handleNavigateSection('commodities');
              }}
            />

            <WorkspaceSubNav
              activeSection={activeSection}
              onSelectSection={handleNavigateSection}
              deskMode={deskMode}
              isOwner={isOwner}
            />
          </>
        )}

        {banner && (
          <div
            role="status"
            className={`px-4 py-2 text-xs flex items-center justify-between gap-3 border-b ${
              banner.type === 'ok'
                ? 'bg-nv-positive/10 border-nv-positive/30 text-nv-positive'
                : banner.type === 'err'
                ? 'bg-nv-negative/10 border-nv-negative/30 text-nv-negative'
                : 'bg-nv-surface border-nv-border text-nv-ink-2'
            }`}
          >
            <span className="inline-flex items-center gap-2">
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
              {banner.text}
            </span>
            <button
              type="button"
              onClick={() => setBanner(null)}
              aria-label="Dismiss notification"
              className="hover:opacity-80 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        <main
          className={
            activeSection === 'charts'
              ? 'flex-1 p-1.5 sm:p-2 w-full'
              : design === 'terminal'
              ? 'flex-1 p-2 sm:p-2.5 w-full pb-12'
              : design === 'quantum'
              ? 'flex-1 px-4 sm:px-6 lg:px-10 py-6 max-w-[1440px] w-full mx-auto'
              : 'flex-1 p-2 sm:px-3 sm:py-2 max-w-[1680px] w-full mx-auto'
          }
        >
          {isLoadingLive && dataset.stocks.length === 0 ? (
            <div className="bg-nv-surface border border-nv-border rounded-xl p-10 flex flex-col items-center justify-center gap-3 text-center">
              <Loader2 className="w-6 h-6 text-nv-accent animate-spin" />
              <div className="text-sm font-semibold text-nv-ink">
                Loading Live NSE Nifty 500 Universe (All ~500 Tickers)
              </div>
              <p className="text-xs text-nv-ink-muted max-w-md">
                Fetching live batched quotes, 1Y OHLCV history, macro benchmarks, AMFI NAVs &amp; market RSS directly from exchange and market endpoints. Zero seed data.
              </p>
            </div>
          ) : liveLoadError && dataset.stocks.length === 0 ? (
            <div className="bg-nv-surface border border-nv-negative/40 rounded-xl p-8 flex flex-col items-center justify-center gap-3 text-center">
              <div className="text-sm font-semibold text-nv-negative">
                Live Market Feed Unavailable
              </div>
              <p className="text-xs text-nv-ink-muted max-w-md">{liveLoadError}</p>
              <button
                type="button"
                onClick={handleSeedDemoData}
                className="inline-flex items-center gap-1.5 h-8 px-3.5 text-xs font-semibold text-nv-on-primary bg-nv-primary hover:bg-nv-primary-hover rounded-lg cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Retry Live Nifty 500 Sync
              </button>
            </div>
          ) : null}

          <Suspense
            fallback={
              <div className="bg-nv-surface border border-nv-border rounded-lg p-6 text-xs text-nv-ink-muted flex items-center gap-2">
                <Loader2 className="w-4 h-4 animate-spin text-nv-accent" />
                Loading desk module...
              </div>
            }
          >
          {activeSection === 'tutorials' && (
            <TutorialsView onNavigateSection={setActiveSection} />
          )}
          {activeSection === 'briefing' && (
            <GlobalMacroPulseCard />
          )}
          {activeSection === 'gift-nifty' && (
            <GiftNiftyIntelCard
              variant="full"
              onInspectTicker={setInspectTicker}
            />
          )}
          {activeSection === 'premarket-shocks' && (
            <PremarketShockRadarView onInspectTicker={setInspectTicker} />
          )}
          {activeSection === 'data-explorer' && (
            <DataExplorerView />
          )}
          {dataset.stocks.length > 0 && activeSection === 'briefing' && (
            design === 'terminal' ? (
              <TerminalMorningBriefing
                dataset={dataset}
                onInspectStock={setInspectTicker}
                onOpenChart={handleOpenChart}
                onNavigate={setActiveSection}
                onSelectSector={handleSelectSector}
              />
            ) : design === 'quantum' ? (
              <LuxuryMorningBriefing
                dataset={dataset}
                onInspectStock={setInspectTicker}
                onOpenChart={handleOpenChart}
                onNavigate={setActiveSection}
                onSelectSector={handleSelectSector}
              />
            ) : (
              <MorningDeskBriefing
                dataset={dataset}
                brokerConfig={globalBrokerConfig}
                onStocksUpdated={(nextStocks) =>
                  setDataset((prev) => ({
                    ...prev,
                    stocks: nextStocks,
                  }))
                }
                onInspectStock={setInspectTicker}
                onOpenReport={handleOpenReport}
                onOpenChart={handleOpenChart}
                onNavigate={setActiveSection}
                onSelectSector={handleSelectSector}
                onOpenStageScanner={() => {
                  setScreenerInitialMode('STAGE2');
                  setActiveSection('screener');
                }}
              />
            )
          )}

          {activeSection === 'charts' && (
            <ChartsTerminalView
              initialSymbol={chartSymbol}
              initialStrategyId={chartStrategyId}
              onConsumedInitialStrategy={() => setChartStrategyId(null)}
              initialPatternRequest={chartPatternRequest}
              onConsumedPatternRequest={() => setChartPatternRequest(null)}
              pendingWatchlistPush={pendingChartWatchlist}
              onConsumedWatchlistPush={() => setPendingChartWatchlist(null)}
              stocks={dataset.stocks}
              tape={dataset.tape}
              portfolio={portfolio}
              deals={dataset.deals}
              disclosures={dataset.reg30Disclosures}
              calendars={dataset.calendars}
              stockMfOwnership={ownershipMap}
              watchlistSnapshots={watchlistSnapshots}
              brokerConfig={globalBrokerConfig}
              onStocksUpdated={(nextStocks) =>
                setDataset((prev) => ({
                  ...prev,
                  stocks: nextStocks,
                }))
              }
              isDark={isDark}
              userEmail={user?.email ?? null}
              onInspectStock={setInspectTicker}
              onDeployStrategyForward={(strategyId, symbol) => {
                void forwardEngine.deployStrategy({
                  strategyId,
                  universeMode: 'NIFTY_500',
                  customTickers: symbol ? [symbol] : undefined,
                });
              }}
            />
          )}

          {activeSection === 'screener' && design === 'quantum' && (
            <LuxuryScreenerShowcase
              stocks={dataset.stocks}
              onInspectStock={setInspectTicker}
              onOpenChart={handleOpenChart}
              fullWorkbenchOpen={luxuryFullWorkbench}
              onToggleFullWorkbench={() => setLuxuryFullWorkbench((v) => !v)}
            />
          )}

          {activeSection === 'screener' && (design !== 'quantum' || luxuryFullWorkbench) && (
            <ScreenerView
              stocks={dataset.stocks}
              initialSector={screenerSector}
              initialMode={screenerInitialMode}
              onConsumedInitialMode={() => setScreenerInitialMode(undefined)}
              stockMfOwnership={ownershipMap}
              deals={dataset.deals}
              disclosures={dataset.reg30Disclosures}
              brokerConfig={globalBrokerConfig}
              onStocksUpdated={(nextStocks) =>
                setDataset((prev) => ({
                  ...prev,
                  stocks: nextStocks,
                }))
              }
              vgmFilterState={vgmFilterState}
              onChangeVgmFilterState={setVgmFilterState}
              savedScreens={portfolio.savedScreens ?? []}
              onSaveCustomScreen={handleSaveCustomScreen}
              onDeleteCustomScreen={handleDeleteCustomScreen}
              onSendToChartsWatchlist={handleSendToChartsWatchlist}
              watchlistSet={watchlistSet}
              onToggleWatchlist={handleToggleWatchlistTicker}
              onQuickChart={handleOpenQuickChart}
              onOpenPositionSizer={handleOpenPositionSizer}
              onLaunchOptionStrategy={(ticker, strategy) => {
                setOptionPreset({ ticker, strategy });
                setActiveSection('options-opstra');
              }}
              universeScope={universeScope}
              isLoadingAllNse={isLoadingAllNse}
              onLoadAllNseUniverse={() => void handleLoadAllNseUniverse()}
              onInspectStock={setInspectTicker}
              onOpenReport={handleOpenReport}
              onOpenChart={handleOpenChart}
              onAddToCompare={handleAddToCompare}
              onNavigateSection={handleNavigateSection}
              watchlistSnapshots={watchlistSnapshots}
              isBackfillingSnapshots={isBackfillingSnapshots}
              onCaptureWatchlistSnapshot={() => captureTodayWatchlistSnapshot(true)}
              onRunWatchlistBackfill={() => void runWatchlistBackfill5d()}
            />
          )}

          {activeSection === 'sectors' && (
            <SectorRrgView
              stocks={dataset.stocks}
              initialSector={rrgSector}
              brokerConfig={globalBrokerConfig}
              stockMfOwnership={ownershipMap}
              disclosures={dataset.reg30Disclosures}
              onStocksUpdated={(nextStocks) =>
                setDataset((prev) => ({
                  ...prev,
                  stocks: nextStocks,
                }))
              }
              vgmFilterState={vgmFilterState}
              onChangeVgmFilterState={setVgmFilterState}
              onInspectStock={setInspectTicker}
              onOpenChart={handleOpenChart}
              onSendToChartsWatchlist={handleSendToChartsWatchlist}
            />
          )}

          {activeSection === 'compare' && (
            <PeerCompareView
              stocks={dataset.stocks}
              selectedTickers={compareTickers}
              onChangeTickers={setCompareTickers}
              onInspectStock={setInspectTicker}
            />
          )}

          {activeSection === 'studio' && (
            <ResearchStudio
              stocks={dataset.stocks}
              reports={dataset.reports}
              initialTicker={studioTicker}
              userEmail={user?.email ?? null}
              onSaveReport={handleSaveReport}
              onInspectStock={setInspectTicker}
              onUpdateStockGuidance={handleUpdateStockGuidance}
            />
          )}

          {activeSection === 'mutual-funds' && (
            <MutualFundsView
              schemes={dataset.mutualFunds}
              stocks={dataset.stocks}
              ownershipMap={ownershipMap}
              onInspectStock={setInspectTicker}
              onMfDataSynced={(nextSchemes, nextOwnership) =>
                setDataset((prev) => ({
                  ...prev,
                  mutualFunds: nextSchemes,
                  stockMfOwnership:
                    nextOwnership && Object.keys(nextOwnership).length > 0
                      ? nextOwnership
                      : prev.stockMfOwnership,
                }))
              }
            />
          )}

          {activeSection === 'flows' && (
            <FlowsDealsView
              flows={dataset.fiiDiiFlows}
              deals={dataset.deals}
              reg30Disclosures={dataset.reg30Disclosures}
              onInspectStock={setInspectTicker}
              onFlowsUpdated={(nextFlows, nextDeals) =>
                setDataset((prev) => ({
                  ...prev,
                  fiiDiiFlows: nextFlows,
                  deals: nextDeals,
                }))
              }
            />
          )}

          {activeSection === 'calendars' && (
            <CalendarsView
              events={dataset.calendars}
              portfolioTickers={portfolioTickers}
              stocks={dataset.stocks}
              holdings={portfolio.holdings}
              disclosures={dataset.reg30Disclosures}
              onInspectStock={setInspectTicker}
            />
          )}

          {activeSection === 'news-ai' && (
            <NewsImpactView
              news={dataset.news}
              stocks={dataset.stocks}
              userEmail={user?.email ?? null}
              onAddScoredNews={handleAddScoredNews}
              onSyncLiveWire={handleSyncLiveNewsWire}
              onInspectStock={setInspectTicker}
            />
          )}

          {activeSection === 'commodities' && (
            <CommoditiesView
              commodities={dataset.commoditiesExtended}
              stocks={dataset.stocks}
              onInspectStock={setInspectTicker}
              onOpenReport={handleOpenReport}
            />
          )}

          {activeSection === 'technicals' && (
            <TechnicalsView
              stocks={dataset.stocks}
              dataset={dataset}
              onInspectStock={setInspectTicker}
              onOpenChart={handleOpenChart}
            />
          )}

          {activeSection === 'no-code-lab' && (
            <ChartinkStrategyLab
              onInspectStock={setInspectTicker}
              onOpenChart={handleOpenChart}
              onSendToChartsWatchlist={handleSendToChartsWatchlist}
              stocks={dataset.stocks}
            />
          )}

          {activeSection === 'edge-desk' && (
            <ApexCommandDeskView
              brokerConfig={globalBrokerConfig}
              onInspectStock={setInspectTicker}
              onOpenChart={handleOpenChart}
            />
          )}

          {activeSection === 'theta-desk' && (
            <ThetaDeskView
              onInspectStock={setInspectTicker}
              onOpenChart={handleOpenChart}
            />
          )}

          {(activeSection === 'portfolio' || activeSection === 'autopilot') && (
            <PortfolioQuantView
              initialSubTab={activeSection === 'autopilot' ? 'ALGO_EXECUTION' : 'MONITOR'}
              portfolio={portfolio}
              stocks={dataset.stocks}
              nifty50Level={
                dataset.tape.find(
                  (t) =>
                    t.symbol.toUpperCase() === 'NIFTY 50' ||
                    t.label.toUpperCase().includes('NIFTY 50')
                )?.lastValue ??
                dataset.fiiDiiFlows[dataset.fiiDiiFlows.length - 1]?.niftyClose ??
                0
              }
              indiaVix={
                dataset.tape.find(
                  (t) =>
                    t.symbol.toUpperCase().includes('INDIA VIX') ||
                    t.label.toUpperCase().includes('INDIA VIX')
                )?.lastValue ?? null
              }
              tape={dataset.tape}
              fiiDiiFlows={dataset.fiiDiiFlows}
              commodities={dataset.commoditiesExtended}
              calendars={dataset.calendars}
              deals={dataset.deals}
              disclosures={dataset.reg30Disclosures}
              ownershipMap={ownershipMap}
              alerts={dataset.alerts}
              userEmail={user?.email ?? null}
              onUpdatePortfolio={setPortfolio}
              onSavePortfolio={handleSavePortfolio}
              onInspectStock={setInspectTicker}
              onOpenChart={handleOpenChart}
              onSendStrategyToChartsWatchlist={handleSendToChartsWatchlist}
              watchlistTickers={portfolioTickers}
              deployments={forwardEngine.deployments}
              forwardTrades={forwardEngine.forwardTrades}
              pinnedBacktestTrades={forwardEngine.pinnedBacktestTrades}
              isEvaluatingForward={forwardEngine.isEvaluatingForward}
              lastEvaluatedAtIso={forwardEngine.lastEvaluatedAtIso}
              forwardError={forwardEngine.forwardError}
              onDeployStrategy={forwardEngine.deployStrategy}
              onToggleDeploymentStatus={forwardEngine.toggleDeploymentStatus}
              onStopDeployment={forwardEngine.stopDeployment}
              onRemoveDeployment={forwardEngine.removeDeployment}
              onRunForwardTickNow={forwardEngine.runForwardTickNow}
              onPinBacktestTrades={forwardEngine.pinBacktestTradesToLedger}
              brokerConfig={globalBrokerConfig}
              onOpenBrokerModal={() => setIsGlobalBrokerModalOpen(true)}
              customStrategies={forwardEngine.customStrategies}
              pendingSignals={forwardEngine.pendingSignals}
              skippedEntries={forwardEngine.skippedEntries}
              fyersBudget={forwardEngine.fyersBudget}
              squaringOffTradeId={forwardEngine.squaringOffTradeId}
              onSquareOffForwardTrade={forwardEngine.squareOffTrade}
              prefillJournalTrade={prefillJournalTrade}
              onConsumedJournalPrefill={() => setPrefillJournalTrade(null)}
            />
          )}
          {activeSection === 'doc-vault' && (
            <DocumentVaultView
              documents={dataset.companyDocuments ?? []}
              coveredTickers={coveredTickers}
              onAddDocument={handleAddDocument}
              onInspectStock={setInspectTicker}
            />
          )}

          {activeSection === 'reg30-disclosures' && (
            <Reg30DisclosuresView
              disclosures={dataset.reg30Disclosures ?? []}
              coveredTickers={coveredTickers}
              onAddDisclosure={handleAddReg30Disclosure}
              onInspectStock={setInspectTicker}
            />
          )}

          {isOwner && activeSection === 'social-studio' && (
            <SocialContentStudioView
              dataset={dataset}
              brandPresets={dataset.brandPresets ?? []}
              generatedPosts={dataset.generatedPosts ?? []}
              customPdfTemplates={dataset.customPdfTemplates ?? []}
              scheduledCarousels={dataset.scheduledCarousels ?? []}
              autopilotQueue={dataset.autopilotQueue ?? []}
              stocks={dataset.stocks}
              userEmail={user?.email ?? null}
              onSignIn={handleSignIn}
              onSaveBrandPreset={handleSaveBrandPreset}
              onAddGeneratedPost={handleAddGeneratedPost}
              onUpdateGeneratedPost={handleUpdateGeneratedPost}
              onDeleteGeneratedPost={handleDeleteGeneratedPost}
              onSavePdfTemplate={handleSavePdfTemplate}
              onDeletePdfTemplate={handleDeletePdfTemplate}
              onSaveAutopilotQueue={handleSaveAutopilotQueue}
              onRunEditorialAutopilot={handleRunEditorialAutopilot}
              onUpdateScheduledCarousel={handleUpdateScheduledCarousel}
            />
          )}

          {isOwner && activeSection === 'archive-vault' && (
            <ArchiveVaultPanel
              dataset={dataset}
              userEmail={user?.email ?? null}
              onSignIn={handleSignIn}
            />
          )}

          {isOwner && activeSection === 'subscriptions' && (
            <SubscriptionAdminPanel />
          )}

          {activeSection === 'options-opstra' && (
            <OptionsOpstraDeskView
              stocks={dataset.stocks}
              tape={dataset.tape}
              fiiDiiFlows={dataset.fiiDiiFlows}
              calendars={dataset.calendars}
              reg30Disclosures={dataset.reg30Disclosures}
              deals={dataset.deals}
              ownershipMap={ownershipMap}
              brokerConfig={globalBrokerConfig}
              onOpenBrokerModal={() => setIsGlobalBrokerModalOpen(true)}
              onOpenChart={handleOpenChart}
              onInspectStock={setInspectTicker}
              customStrategies={forwardEngine.customStrategies}
              onSaveCustomStrategy={forwardEngine.saveCustomStrategy}
              onDeleteCustomStrategy={forwardEngine.deleteCustomStrategy}
              onDeployStrategyForward={forwardEngine.deployStrategy}
              forwardDeploymentsCount={
                forwardEngine.deployments.filter((d) => d.status === 'ACTIVE').length
              }
              forwardTrades={forwardEngine.forwardTrades}
              isEvaluatingForward={forwardEngine.isEvaluatingForward}
              lastEvaluatedAtIso={forwardEngine.lastEvaluatedAtIso}
              forwardError={forwardEngine.forwardError}
              pendingSignals={forwardEngine.pendingSignals}
              skippedEntries={forwardEngine.skippedEntries}
              fyersBudget={forwardEngine.fyersBudget}
              squaringOffTradeId={forwardEngine.squaringOffTradeId}
              onRunForwardTickNow={forwardEngine.runForwardTickNow}
              onSquareOffForwardTrade={forwardEngine.squareOffTrade}
              userEmail={user?.email ?? null}
              onNotify={(text) => setBanner({ type: 'info', text })}
              initialOptionPreset={optionPreset}
              onConsumedOptionPreset={() => setOptionPreset(null)}
            />
          )}
          </Suspense>
        </main>
      </div>

      <Suspense fallback={null}>
        {alertRulesOpen && (
          <AlertRulesModal open={alertRulesOpen} onClose={() => setAlertRulesOpen(false)} />
        )}
        {paletteOpen && (
          <CommandPalette
            open={paletteOpen}
            onClose={() => setPaletteOpen(false)}
            stocks={dataset.stocks}
            mutualFunds={dataset.mutualFunds}
            onInspectStock={setInspectTicker}
            onNavigate={handleNavigateSection}
            onSelectSector={handleSelectSector}
            onOpenTutorial={(section) =>
              setTutorialState({ open: true, initialSection: section ?? activeSection })
            }
            isOwner={isOwner}
          />
        )}

        {inspectedStock && (
          <StockInspectDrawer
            stock={inspectedStock}
            allStocks={dataset.stocks}
            mfOwnership={inspectedStock ? ownershipMap[inspectedStock.ticker] : undefined}
            commodities={dataset.commoditiesExtended}
            companyDocuments={dataset.companyDocuments ?? []}
            reg30Disclosures={dataset.reg30Disclosures ?? []}
            onClose={() => setInspectTicker(null)}
            onSelectStock={setInspectTicker}
            onOpenReport={handleOpenReport}
            onOpenChart={handleOpenChart}
            onAddToCompare={handleAddToCompare}
            onAddDocument={handleAddDocument}
            onUpdateStockGuidance={handleUpdateStockGuidance}
          />
        )}

        {isGlobalBrokerModalOpen && (
          <BrokerIntegrationModal
            isOpen={isGlobalBrokerModalOpen}
            onClose={() => setIsGlobalBrokerModalOpen(false)}
            currentConfig={globalBrokerConfig}
            onSaveConfig={setGlobalBrokerConfig}
            onOpenDataPool={() => {
              setIsGlobalBrokerModalOpen(false);
              setIsTrafficModalOpen(true);
            }}
          />
        )}

        {isTrafficModalOpen && (
          <Suspense fallback={null}>
            <TrafficWarehouseModal
              open={isTrafficModalOpen}
              onClose={() => setIsTrafficModalOpen(false)}
              brokerConfig={globalBrokerConfig}
            />
          </Suspense>
        )}

        {copilotOpen && (
          <DeskCopilotDrawer
            open={copilotOpen}
            onClose={() => setCopilotOpen(false)}
            context={copilotContext}
            brokerConfig={globalBrokerConfig}
            onExecuteAction={handleExecuteCopilotAction}
          />
        )}

        {tutorialState.open && (
          <SectionTutorialDrawer
            open={tutorialState.open}
            activeSection={activeSection}
            initialSection={tutorialState.initialSection}
            isOwner={isOwner}
            onClose={() => setTutorialState({ open: false, initialSection: null })}
            onNavigateSection={handleNavigateSection}
            onOpenCopilotWithPrompt={(prompt) => {
              navigator.clipboard?.writeText(prompt).catch(() => {});
              setTutorialState({ open: false, initialSection: null });
              setCopilotOpen(true);
              setBanner({
                type: 'info',
                text: `Copilot opened — sample prompt copied: "${prompt}"`,
              });
            }}
          />
        )}

        {quickChartStock && (
          <QuickChartDrawer
            stock={quickChartStock}
            stageAnalysis={quickChartStageAnalysis}
            selectedPattern={quickChartState?.pattern ?? null}
            isDark={isDark}
            isWatchlisted={quickChartStock ? watchlistSet.has(quickChartStock.ticker.toUpperCase()) : false}
            onClose={() => setQuickChartState(null)}
            onToggleWatchlist={handleToggleWatchlistTicker}
            onOpenSupercharts={handleOpenChart}
            onOpenPositionSizer={handleOpenPositionSizer}
            onInspectFull={setInspectTicker}
          />
        )}

        {quickToolsState.open && (
          <QuickToolsModal
            open={quickToolsState.open}
            initialTab={quickToolsState.tab}
            initialTicker={quickToolsState.ticker}
            initialStopPrice={quickToolsState.stopPrice}
            stocks={dataset.stocks}
            onClose={() => setQuickToolsState((prev) => ({ ...prev, open: false }))}
            onLogTradeToJournal={(prefill) => {
              setPrefillJournalTrade(prefill);
              setActiveSection('portfolio');
            }}
          />
        )}
      </Suspense>

      {/* Mobile Bottom Navigation Bar — aligned with 6-workspace TradingView model */}
      {(() => {
        const activeWorkspaceId = getWorkspaceForSection(activeSection).id;
        return (
          <nav aria-label="Mobile Navigation" className="lg:hidden fixed bottom-0 left-0 right-0 z-40 bg-nv-chrome/95 backdrop-blur border-t border-nv-border px-1.5 py-1.5 flex items-center justify-around shadow-lg">
            <button
              type="button"
              onClick={() => handleNavigateSection('briefing')}
              className={`flex flex-col items-center gap-0.5 py-1 px-2.5 rounded-md text-[11px] font-medium transition-colors cursor-pointer ${
                activeWorkspaceId === 'today'
                  ? 'text-nv-accent font-semibold'
                  : 'text-nv-ink-muted hover:text-nv-ink'
              }`}
            >
              <LayoutDashboard className="w-4 h-4" />
              <span>Today</span>
            </button>
            <button
              type="button"
              onClick={() => handleNavigateSection('screener')}
              className={`flex flex-col items-center gap-0.5 py-1 px-2.5 rounded-md text-[11px] font-medium transition-colors cursor-pointer ${
                activeWorkspaceId === 'discover'
                  ? 'text-nv-accent font-semibold'
                  : 'text-nv-ink-muted hover:text-nv-ink'
              }`}
            >
              <Compass className="w-4 h-4" />
              <span>Discover</span>
            </button>
            <button
              type="button"
              onClick={() => handleNavigateSection('charts')}
              className={`flex flex-col items-center gap-0.5 py-1 px-2.5 rounded-md text-[11px] font-medium transition-colors cursor-pointer ${
                activeWorkspaceId === 'charts'
                  ? 'text-nv-accent font-semibold'
                  : 'text-nv-ink-muted hover:text-nv-ink'
              }`}
            >
              <CandlestickChart className="w-4 h-4" />
              <span>Charts</span>
            </button>
            <button
              type="button"
              onClick={() => handleNavigateSection('options-opstra')}
              className={`flex flex-col items-center gap-0.5 py-1 px-2.5 rounded-md text-[11px] font-medium transition-colors cursor-pointer ${
                activeWorkspaceId === 'fno'
                  ? 'text-nv-accent font-semibold'
                  : 'text-nv-ink-muted hover:text-nv-ink'
              }`}
            >
              <Activity className="w-4 h-4" />
              <span>F&amp;O</span>
            </button>
            <button
              type="button"
              onClick={() => handleNavigateSection('portfolio')}
              className={`flex flex-col items-center gap-0.5 py-1 px-2.5 rounded-md text-[11px] font-medium transition-colors cursor-pointer ${
                activeWorkspaceId === 'portfolio'
                  ? 'text-nv-accent font-semibold'
                  : 'text-nv-ink-muted hover:text-nv-ink'
              }`}
            >
              <Briefcase className="w-4 h-4" />
              <span>Portfolio</span>
            </button>
          </nav>
        );
      })()}
      <PricingModal isSignedIn={Boolean(user)} onRequireSignIn={handleSignIn} />
      <OnboardingWizardModal
        open={onboardingOpen && !showLanding}
        onClose={() => setOnboardingOpen(false)}
        onApplyPreset={({ deskMode: nextDesk, uiMode: nextUi, ethicalOnly: nextEthical, targetSection }) => {
          setDeskMode(nextDesk);
          setUiComplexityMode(nextUi);
          if (nextEthical !== undefined) setEthicalOnly(nextEthical);
          setActiveSection(targetSection);
        }}
      />
      <TelemetryBridge
        activeSection={activeSection}
        user={user}
        design={design}
        isDark={isDark}
        deskMode={deskMode}
        brokerType={globalBrokerConfig?.brokerId || 'NONE'}
        onSignOut={() => void handleSignOut()}
      />
    </div>
    </SubscriptionProvider>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <WorkstationApp />
    </ErrorBoundary>
  );
}
