import React, { useEffect, useRef, useState } from 'react';
import {
  Activity,
  Bell,
  BookOpen,
  Calculator,
  ChevronDown,
  Crown,
  Database,
  Eye,
  Link2,
  LogIn,
  LogOut,
  Menu,
  Moon,
  OctagonAlert,
  RefreshCw,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Sun,
} from 'lucide-react';
import { BRAND } from '../../../shared/brand';
import type { FeedTimestamp, NavSectionId } from '../../types/market';
import type { AppDesign, AppTheme } from '../../hooks/useTheme';
import { DESK_MODE_OPTIONS, getWorkspaceHeaderMeta, type DeskMode } from '../../utils/workspaceNavigation';
import { hasBrokerCredentials, type BrokerConfig } from '../Modals/BrokerIntegrationModal';
import { useLiveTicksSnapshot } from '../../lib/liveTickStore';
import { useUiComplexity } from '../../hooks/useUiComplexity';
import { useSubscription } from '../../hooks/useSubscription';
import { useEthicalMode } from '../../hooks/useEthicalMode';
import { AlertBellDrawer } from '../Alerts/AlertBellDrawer';

interface TopHeaderProps {
  activeSection: NavSectionId;
  syncedAtIst: string;
  feedTimestamps: FeedTimestamp[];
  firestoreSynced: boolean;
  isSeeding: boolean;
  liveStockCount?: number;
  userEmail: string | null;
  theme: AppTheme;
  design?: AppDesign;
  onSetDesign?: (design: AppDesign) => void;
  colorblindSafe?: boolean;
  onToggleColorblindSafe?: () => void;
  brokerConfig: BrokerConfig;
  copilotOpen?: boolean;
  onToggleCopilot?: () => void;
  onSetTheme: (theme: AppTheme) => void;
  onOpenCommandPalette: () => void;
  onSeedDemoData: () => void;
  onOpenMobileMenu: () => void;
  onSignIn: () => void;
  onSignOut: () => void;
  onOpenBrokerModal: () => void;
  onOpenTrafficPool?: () => void;
  globalSyncInterval?: 'OFF' | '2m' | '15m' | '30m';
  onCycleGlobalSync?: () => void;
  dataSourceMode?: 'HYBRID' | 'FYERS_ONLY';
  onToggleDataSource?: () => void;
  deskMode?: DeskMode;
  onChangeDeskMode?: (mode: DeskMode) => void;
  onOpenCalculators?: () => void;
  onOpenAlertRules?: () => void;
  tutorialOpen?: boolean;
  onToggleTutorial?: () => void;
  tickerStripVisible?: boolean;
  onToggleTickerStrip?: () => void;
  onOpenLanding?: () => void;
}

export const TopHeader: React.FC<TopHeaderProps> = ({
  activeSection,
  syncedAtIst,
  feedTimestamps,
  firestoreSynced,
  isSeeding,
  liveStockCount = 0,
  userEmail,
  theme,
  design = 'classic',
  onSetDesign,
  colorblindSafe = false,
  onToggleColorblindSafe,
  brokerConfig,
  copilotOpen = false,
  onToggleCopilot,
  onSetTheme,
  onOpenCommandPalette,
  onSeedDemoData,
  onOpenMobileMenu,
  onSignIn,
  onSignOut,
  onOpenBrokerModal,
  onOpenTrafficPool,
  globalSyncInterval = 'OFF',
  onCycleGlobalSync,
  deskMode = 'ALL',
  onChangeDeskMode,
  onOpenCalculators,
  onOpenAlertRules,
  tutorialOpen = false,
  onToggleTutorial,
  tickerStripVisible = true,
  onToggleTickerStrip,
  onOpenLanding,
}) => {
  const [statusMenuOpen, setStatusMenuOpen] = useState(false);
  const [settingsMenuOpen, setSettingsMenuOpen] = useState(false);
  const { mode: uiMode, setMode: setUiMode } = useUiComplexity();
  const { tier: planTier, openPricingModal } = useSubscription();
  const { ethicalOnly, toggle: toggleEthical } = useEthicalMode();
  const menuRef = useRef<HTMLDivElement>(null);
  const settingsRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!statusMenuOpen && !settingsMenuOpen) return;
    const onDocClick = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setStatusMenuOpen(false);
      }
      if (settingsRef.current && !settingsRef.current.contains(e.target as Node)) {
        setSettingsMenuOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setStatusMenuOpen(false);
        setSettingsMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onKey);
    };
  }, [statusMenuOpen, settingsMenuOpen]);

  const headerMeta = getWorkspaceHeaderMeta(activeSection);
  const isBrokerConfigured = hasBrokerCredentials(brokerConfig);
  const isBrokerVerified = Boolean(brokerConfig.connectionVerified && isBrokerConfigured);
  const isLiveReady = brokerConfig.executionMode === 'LIVE_EXECUTION' && isBrokerConfigured;
  const isStreamingBroker = Boolean(
    (brokerConfig.brokerId === 'FYERS' || brokerConfig.brokerId === 'UPSTOX') &&
      brokerConfig.accessToken
  );
  const tickSnapshot = useLiveTicksSnapshot();
  const [wsTelemetry, setWsTelemetry] = useState<{
    connected: boolean;
    subscribedCount: number;
    ticksReceived: number;
    lastError: string | null;
  } | null>(null);

  useEffect(() => {
    if (!isStreamingBroker) {
      setWsTelemetry(null);
      return;
    }
    let cancelled = false;
    const poll = () => {
      if (document.visibilityState === 'hidden') return;
      fetch('/api/broker/websocket-status')
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => {
          if (!cancelled && d?.status) {
            setWsTelemetry({
              connected: Boolean(d.status.connected),
              subscribedCount: Number(d.status.subscribedCount ?? 0),
              ticksReceived: Number(d.status.ticksReceived ?? 0),
              lastError: d.status.lastError ?? null,
            });
          }
        })
        .catch(() => {});
    };
    poll();
    const timer = window.setInterval(poll, 30_000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [isStreamingBroker, statusMenuOpen]);

  const connectionLabel = isLiveReady
    ? `${brokerConfig.brokerName.split(' ')[0]} Live`
    : isBrokerVerified
      ? `${brokerConfig.brokerName.split(' ')[0]} Paper`
      : liveStockCount > 0
        ? `NSE Live (${liveStockCount})`
        : 'Connecting';

  return (
    <header className="sticky top-0 z-30 h-10 bg-nv-chrome/95 backdrop-blur-md border-b border-nv-border px-2.5 sm:px-3.5 flex items-center justify-between gap-2 transition-colors duration-150 shrink-0">
      {/* Left Zone: Mobile Menu + Crisp Workspace Title */}
      <div className="flex items-center gap-2.5 shrink-0 min-w-0">
        <button
          type="button"
          onClick={onOpenMobileMenu}
          aria-label="Open navigation menu"
          className="lg:hidden inline-flex items-center justify-center w-8 h-8 rounded-md text-nv-ink-muted hover:text-nv-ink hover:bg-nv-surface-hover cursor-pointer"
        >
          <Menu className="w-4 h-4" />
        </button>

        <h1 className="text-[15px] font-semibold tracking-[-0.015em] text-nv-ink font-display whitespace-nowrap">
          {headerMeta.workspaceLabel}
        </h1>
      </div>

      {/* Center Zone: Prominent TradingView Global Search Bar */}
      <button
        type="button"
        onClick={onOpenCommandPalette}
        aria-label="Open global command palette"
        data-testid="global-search-trigger"
        className="hidden md:flex flex-1 items-center justify-between gap-2 min-w-[200px] max-w-[440px] h-[34px] px-3 bg-nv-surface hover:bg-nv-surface-2 border border-nv-border hover:border-nv-border-strong rounded-md text-[13px] text-nv-ink-muted transition-colors cursor-pointer"
      >
        <span className="flex items-center gap-2 min-w-0 truncate">
          <Search className="w-3.5 h-3.5 text-nv-ink-subtle shrink-0" />
          <span className="truncate">Search symbols, screeners, sectors or commands...</span>
        </span>
        <kbd className="num text-[11px] px-1.5 py-0.5 rounded bg-nv-canvas border border-nv-border text-nv-ink-subtle shrink-0">
          Ctrl+K
        </kbd>
      </button>

      {/* Right Zone: 3 Calm Utility Groups (Copilot · Market & Broker Menu · Theme & Account) */}
      <div className="flex items-center gap-2 shrink-0">
        <button
          type="button"
          onClick={onOpenCommandPalette}
          aria-label="Search workstation"
          className="md:hidden inline-flex items-center justify-center w-8 h-8 rounded-md bg-nv-surface border border-nv-border text-nv-ink-muted hover:text-nv-ink cursor-pointer"
        >
          <Search className="w-3.5 h-3.5" />
        </button>

        {/* 0. Simple / Pro Progressive-Disclosure Toggle */}
        <div
          role="group"
          aria-label="Interface complexity mode"
          data-testid="ui-complexity-toggle"
          className="hidden sm:inline-flex items-center rounded-md border border-nv-border bg-nv-canvas p-0.5 text-[10.5px] font-semibold shrink-0"
          title="Simple hides advanced power-user knobs for a calm daily workflow. Switch to Pro anytime for full controls."
        >
          {(['SIMPLE', 'PRO'] as const).map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => setUiMode(m)}
              className={`px-2 py-0.5 rounded cursor-pointer transition-colors ${
                uiMode === m
                  ? 'bg-nv-primary text-nv-on-primary'
                  : 'text-nv-ink-muted hover:text-nv-ink'
              }`}
            >
              {m === 'SIMPLE' ? 'Simple' : 'Pro'}
            </button>
          ))}
        </div>

        {/* 0a. Optional 1-Click Ethical / Shariah Compliance Toggle */}
        <button
          type="button"
          onClick={toggleEthical}
          title="Filter Screener & No-Code Lab to Ethical / Shariah-screened stocks (excludes conventional banks, alcohol, tobacco, defense & >33% debt)"
          className={`hidden lg:inline-flex items-center gap-1 h-[28px] px-2 rounded-md text-[10.5px] font-bold border cursor-pointer transition-colors shrink-0 ${
            ethicalOnly
              ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/45'
              : 'bg-nv-surface text-nv-ink-muted border-nv-border hover:text-nv-ink'
          }`}
        >
          <ShieldCheck className="w-3 h-3 shrink-0" />
          <span>{ethicalOnly ? 'Ethical ✓' : 'Ethical'}</span>
        </button>

        {/* 0b. SaaS Plan Tier Pill */}
        <button
          type="button"
          onClick={() => openPricingModal()}
          title="View VectorEdge subscription plans & pricing"
          className={`hidden md:inline-flex items-center gap-1 h-[28px] px-2 rounded-md text-[10.5px] font-bold uppercase tracking-wide border cursor-pointer transition-colors shrink-0 ${
            planTier === 'ELITE'
              ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/35'
              : planTier === 'PRO'
              ? 'bg-nv-accent/15 text-nv-accent border-nv-accent/35'
              : planTier === 'STARTER'
              ? 'bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border-indigo-500/35'
              : 'bg-nv-surface text-nv-ink-muted border-nv-border hover:text-nv-ink hover:border-nv-accent/50'
          }`}
        >
          <Crown className="w-3 h-3 shrink-0" />
          <span>{planTier === 'FREE' ? 'Plans' : planTier}</span>
        </button>

        {/* 1. Calm Primary Action: Docked AI Copilot Trigger (secondary tools live in Settings popover) */}
        {onToggleCopilot && (
          <button
            type="button"
            onClick={onToggleCopilot}
            aria-label="Ask Desk AI Copilot"
            aria-pressed={copilotOpen}
            data-testid="header-copilot-btn"
            title="Ask Desk AI Copilot (Ctrl+J)"
            className={`inline-flex items-center gap-1.5 h-[32px] px-3 rounded-md text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
              copilotOpen
                ? 'bg-nv-primary text-nv-on-primary'
                : 'bg-nv-accent/12 hover:bg-nv-accent/20 text-nv-accent border border-nv-accent/30'
            }`}
          >
            <Sparkles className="w-3.5 h-3.5 shrink-0" />
            <span>Copilot</span>
            <kbd className="hidden xl:inline num text-[10px] opacity-75 font-mono">Ctrl+J</kbd>
          </button>
        )}

        {/* 2. Consolidated Market Feed, Sync & Broker Gateway Popover */}
        <div className="relative" ref={menuRef}>
          <button
            type="button"
            onClick={() => setStatusMenuOpen((v) => !v)}
            aria-expanded={statusMenuOpen}
            aria-label="Market feeds, broker gateway and sync settings"
            data-testid="market-status-menu-btn"
            className="inline-flex items-center gap-2 h-[32px] px-2.5 text-xs font-medium text-nv-ink-2 hover:text-nv-ink bg-nv-surface hover:bg-nv-surface-2 border border-nv-border rounded-md transition-colors cursor-pointer whitespace-nowrap"
          >
            <span
              className={`inline-block w-2 h-2 rounded-full shrink-0 ${
                isSeeding
                  ? 'bg-nv-warn animate-pulse'
                  : isLiveReady || isBrokerVerified || liveStockCount > 0
                    ? 'bg-nv-positive'
                    : 'bg-nv-ink-subtle'
              }`}
            />
            <span className="hidden sm:inline">{connectionLabel}</span>
            {isStreamingBroker && (
              <span
                className={`hidden md:inline-flex items-center px-1.5 py-0.5 rounded text-[9.5px] font-mono font-semibold ${
                  wsTelemetry?.connected || tickSnapshot.status === 'open'
                    ? 'bg-emerald-500/15 text-nv-positive'
                    : wsTelemetry?.lastError
                    ? 'bg-rose-500/15 text-nv-negative'
                    : 'bg-amber-500/15 text-nv-warn'
                }`}
                title={
                  wsTelemetry?.lastError
                    ? `WS Error: ${wsTelemetry.lastError}`
                    : `Live WebSocket (${wsTelemetry?.subscribedCount ?? tickSnapshot.ticksBySymbol.size} symbols · ${wsTelemetry?.ticksReceived ?? 0} ticks)`
                }
              >
                {wsTelemetry?.connected || tickSnapshot.status === 'open'
                  ? `WS LIVE${wsTelemetry?.subscribedCount ? ` · ${wsTelemetry.subscribedCount}` : ''}`
                  : wsTelemetry?.lastError
                  ? 'WS ERR'
                  : 'WS SYNC'}
              </span>
            )}
            <ChevronDown className="w-3.5 h-3.5 text-nv-ink-subtle" />
          </button>

          {statusMenuOpen && (
            <div
              role="dialog"
              aria-label="Market data and broker settings"
              data-testid="market-status-popover"
              className="absolute right-0 mt-1.5 w-[340px] bg-nv-surface border border-nv-border-strong rounded-lg shadow-2xl p-3.5 z-50 space-y-3"
            >
              {/* Broker Section */}
              <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-nv-border">
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-nv-ink flex items-center gap-1.5">
                    <Link2 className="w-3.5 h-3.5 text-nv-accent shrink-0" />
                    <span className="truncate">
                      {isBrokerConfigured ? brokerConfig.brokerName : 'Broker Gateway'}
                    </span>
                  </div>
                  <div className="text-[11px] text-nv-ink-muted mt-0.5">
                    {isLiveReady
                      ? 'Live orders & real-time option chain active'
                      : isBrokerVerified
                        ? 'Verified API · Paper simulation active'
                        : 'Offline · Using public NSE & Yahoo feeds'}
                  </div>
                  {isStreamingBroker && wsTelemetry && (
                    <div className="text-[10.5px] font-mono mt-1 text-nv-ink-2">
                      WS:{' '}
                      <span className={wsTelemetry.connected ? 'text-nv-positive font-semibold' : 'text-nv-warn'}>
                        {wsTelemetry.connected ? 'CONNECTED' : 'CONNECTING'}
                      </span>{' '}
                      · {wsTelemetry.subscribedCount} syms · {wsTelemetry.ticksReceived} ticks
                      {wsTelemetry.lastError && (
                        <div className="text-nv-negative text-[10px] mt-0.5">{wsTelemetry.lastError}</div>
                      )}
                    </div>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setStatusMenuOpen(false);
                    onOpenBrokerModal();
                  }}
                  className="h-7 px-2.5 text-xs font-medium text-nv-ink bg-nv-surface-2 hover:bg-nv-surface-hover border border-nv-border rounded-md cursor-pointer shrink-0"
                >
                  {isBrokerConfigured ? 'Configure' : 'Connect'}
                </button>
              </div>

              {/* Multi-Broker Data Pool & DB Backfill Shortcut */}
              {onOpenTrafficPool && (
                <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-nv-border">
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-nv-ink flex items-center gap-1.5">
                      <Database className="w-3.5 h-3.5 text-nv-positive shrink-0" />
                      <span>Data Pool &amp; Backfill</span>
                    </div>
                    <div className="text-[11px] text-nv-ink-muted mt-0.5">
                      Upstox · Fyers · 5paisa parallel pool &amp; DB traffic
                    </div>
                  </div>
                  <button
                    type="button"
                    data-testid="open-data-pool-btn"
                    onClick={() => {
                      setStatusMenuOpen(false);
                      onOpenTrafficPool();
                    }}
                    className="h-7 px-2.5 text-xs font-semibold text-nv-on-primary bg-nv-primary hover:bg-nv-primary-hover rounded-md cursor-pointer shrink-0"
                  >
                    Open Pool
                  </button>
                </div>
              )}

              {/* Sync Controls */}
              <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-nv-border">
                <div>
                  <div className="text-xs font-semibold text-nv-ink">Live Data Refresh</div>
                  <div className="text-[11px] text-nv-ink-muted">
                    Synced <span className="num text-nv-ink-2">{syncedAtIst}</span>
                    {' · '}
                    <span className="text-nv-positive">
                      {firestoreSynced ? 'Cloud synced' : 'Live cache'}
                    </span>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => onSeedDemoData()}
                  disabled={isSeeding}
                  data-testid="sync-live-data-btn"
                  className="inline-flex items-center gap-1.5 h-7 px-2.5 text-xs font-semibold text-nv-on-primary bg-nv-primary hover:bg-nv-primary-hover disabled:opacity-60 rounded-md cursor-pointer shrink-0"
                >
                  {isSeeding ? (
                    <RefreshCw className="w-3 h-3 animate-spin" />
                  ) : (
                    <Database className="w-3 h-3" />
                  )}
                  <span>{isSeeding ? 'Syncing' : 'Sync Now'}</span>
                </button>
              </div>

              {/* Auto-Sync Cycle */}
              {onCycleGlobalSync && (
                <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-nv-border">
                  <span className="text-xs text-nv-ink-2">Background Auto-Sync</span>
                  <button
                    type="button"
                    onClick={onCycleGlobalSync}
                    className={`h-6.5 px-2.5 text-[11px] font-mono rounded border cursor-pointer transition-colors ${
                      globalSyncInterval !== 'OFF'
                        ? 'bg-nv-positive/15 text-nv-positive border-nv-positive/40 font-semibold'
                        : 'bg-nv-canvas text-nv-ink-muted hover:text-nv-ink border-nv-border'
                    }`}
                  >
                    Every: {globalSyncInterval}
                  </button>
                </div>
              )}

              {/* Feed Timestamps */}
              <div className="space-y-1.5 max-h-[180px] overflow-y-auto">
                <div className="text-[11px] font-medium text-nv-ink-subtle">
                  Active Market Feeds
                </div>
                {feedTimestamps.map((feed) => (
                  <div
                    key={feed.feed}
                    className="flex items-center justify-between gap-2 text-[11px]"
                  >
                    <span className="text-nv-ink-2 truncate">{feed.feed}</span>
                    <span className="num text-nv-ink-muted shrink-0">
                      {feed.recordCount} · <span className="text-nv-positive">{feed.lastSyncedIst}</span>
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* 3. Consolidated Controls & Appearance Popover (fits cleanly at 1024px–1280px+) */}
        {brokerConfig.executionMode === 'LIVE_EXECUTION' && (
          <button
            type="button"
            onClick={() => {
              void fetch('/api/algo/kill-switch', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ active: true }),
              });
            }}
            title="Emergency Kill Switch — immediately halt all live automated orders"
            className="inline-flex items-center gap-1 h-[32px] px-2.5 rounded-md bg-rose-600 hover:bg-rose-500 text-white text-[11px] font-bold shadow cursor-pointer shrink-0 whitespace-nowrap"
          >
            <OctagonAlert className="w-3.5 h-3.5" />
            KILL
          </button>
        )}

        <AlertBellDrawer
          onBeforeOpen={() => {
            setSettingsMenuOpen(false);
            setStatusMenuOpen(false);
          }}
        />
        <div className="relative" ref={settingsRef}>
          <button
            type="button"
            onClick={() => setSettingsMenuOpen((v) => !v)}
            aria-expanded={settingsMenuOpen}
            aria-label="Open workstation tools, theme and account menu"
            data-testid="header-controls-menu-btn"
            className="inline-flex items-center gap-1.5 h-[32px] px-2.5 rounded-md bg-nv-surface hover:bg-nv-surface-2 border border-nv-border text-xs font-medium text-nv-ink-2 hover:text-nv-ink transition-colors cursor-pointer whitespace-nowrap"
          >
            <SlidersHorizontal className="w-3.5 h-3.5 text-nv-ink-subtle" />
            <span className="hidden sm:inline">Menu</span>
            <ChevronDown className="w-3.5 h-3.5 text-nv-ink-subtle" />
          </button>

          {settingsMenuOpen && (
            <div
              role="dialog"
              aria-label="Workstation controls and appearance"
              data-testid="header-controls-popover"
              className="absolute right-0 mt-1.5 w-[290px] bg-nv-surface border border-nv-border-strong rounded-lg shadow-2xl p-3 z-50 space-y-3 text-xs"
            >
              {/* Design Style Switcher */}
              {onSetDesign && (
                <div className="space-y-1.5">
                  <div className="text-[10.5px] uppercase tracking-wider text-nv-ink-muted font-semibold">
                    Design Style
                  </div>
                  <div
                    data-testid="design-switcher"
                    role="group"
                    aria-label="Interface design style"
                    className="grid grid-cols-2 gap-1 bg-nv-canvas border border-nv-border rounded-md p-1"
                  >
                    {(['classic', 'editorial', 'quantum', 'terminal'] as const).map((d) => {
                      const active = design === d;
                      return (
                        <button
                          key={d}
                          type="button"
                          onClick={() => onSetDesign(d)}
                          data-testid={`design-option-${d}`}
                          className={`px-2 py-1.5 text-[11px] font-semibold rounded transition-colors cursor-pointer ${
                            active
                              ? 'bg-nv-primary text-nv-on-primary'
                              : 'text-nv-ink-muted hover:text-nv-ink hover:bg-nv-surface'
                          }`}
                        >
                          {d === 'classic'
                            ? 'Classic'
                            : d === 'editorial'
                            ? 'Editorial'
                            : d === 'quantum'
                            ? 'Quantum'
                            : 'Terminal'}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Desk Focus Mode */}
              {onChangeDeskMode && (
                <div className="space-y-1.5">
                  <div className="text-[10.5px] uppercase tracking-wider text-nv-ink-muted font-semibold">
                    Desk Focus
                  </div>
                  <div
                    className="grid grid-cols-3 gap-1 bg-nv-canvas border border-nv-border rounded-md p-1"
                    role="group"
                    aria-label="Desk focus mode"
                    data-testid="desk-mode-switcher"
                  >
                    {DESK_MODE_OPTIONS.map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        title={m.hint}
                        data-testid={`desk-mode-${m.id.toLowerCase()}`}
                        onClick={() => onChangeDeskMode(m.id)}
                        className={`px-1.5 py-1 text-[10.5px] font-medium rounded transition-colors cursor-pointer ${
                          deskMode === m.id
                            ? 'bg-nv-primary text-nv-on-primary font-semibold'
                            : 'text-nv-ink-muted hover:text-nv-ink'
                        }`}
                      >
                        {m.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Quick Actions */}
              <div className="grid grid-cols-2 gap-1.5 pt-2 border-t border-nv-border">
                {onOpenCalculators && (
                  <button
                    type="button"
                    data-testid="header-calculators-btn"
                    onClick={() => {
                      setSettingsMenuOpen(false);
                      onOpenCalculators();
                    }}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded bg-nv-canvas hover:bg-nv-surface-hover border border-nv-border text-nv-ink-2 cursor-pointer"
                  >
                    <Calculator className="w-3.5 h-3.5 text-nv-accent" />
                    <span>Tools</span>
                  </button>
                )}
                {onToggleTutorial && (
                  <button
                    type="button"
                    data-testid="header-tutorial-btn"
                    onClick={() => {
                      setSettingsMenuOpen(false);
                      onToggleTutorial();
                    }}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded bg-nv-canvas hover:bg-nv-surface-hover border border-nv-border text-nv-ink-2 cursor-pointer"
                  >
                    <BookOpen className="w-3.5 h-3.5 text-nv-accent" />
                    <span>Guide</span>
                  </button>
                )}
                {onOpenAlertRules && (
                  <button
                    type="button"
                    data-testid="smart-alerts-btn"
                    onClick={() => {
                      setSettingsMenuOpen(false);
                      onOpenAlertRules();
                    }}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded bg-nv-canvas hover:bg-nv-surface-hover border border-nv-border text-nv-ink-2 cursor-pointer"
                  >
                    <Bell className="w-3.5 h-3.5 text-nv-accent" />
                    <span>Alerts</span>
                  </button>
                )}
                {onOpenLanding && (
                  <button
                    type="button"
                    data-testid="open-landing-btn"
                    onClick={() => {
                      setSettingsMenuOpen(false);
                      onOpenLanding();
                    }}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded bg-nv-canvas hover:bg-nv-surface-hover border border-nv-border text-nv-ink-2 cursor-pointer"
                  >
                    <Sparkles className="w-3.5 h-3.5 text-nv-accent" />
                    <span>Landing</span>
                  </button>
                )}
              </div>

              {/* Appearance & Utility Toggles */}
              <div className="space-y-1.5 pt-2 border-t border-nv-border">
                <button
                  type="button"
                  data-testid="theme-switcher"
                  onClick={() => onSetTheme(theme === 'dark' ? 'light' : 'dark')}
                  className="w-full flex items-center justify-between px-2.5 py-1.5 rounded bg-nv-canvas hover:bg-nv-surface-hover border border-nv-border text-nv-ink-2 cursor-pointer"
                >
                  <span className="inline-flex items-center gap-1.5">
                    {theme === 'dark' ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
                    {theme === 'dark' ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
                  </span>
                </button>
                {onToggleTickerStrip && (
                  <button
                    type="button"
                    onClick={onToggleTickerStrip}
                    className="w-full flex items-center justify-between px-2.5 py-1.5 rounded bg-nv-canvas hover:bg-nv-surface-hover border border-nv-border text-nv-ink-2 cursor-pointer"
                  >
                    <span className="inline-flex items-center gap-1.5">
                      <Activity className="w-3.5 h-3.5" />
                      Ticker Strip
                    </span>
                    <span className="font-mono text-[10px] font-semibold">
                      {tickerStripVisible ? 'ON' : 'OFF'}
                    </span>
                  </button>
                )}
                {onToggleColorblindSafe && (
                  <button
                    type="button"
                    data-testid="colorblind-safe-toggle"
                    onClick={onToggleColorblindSafe}
                    className="w-full flex items-center justify-between px-2.5 py-1.5 rounded bg-nv-canvas hover:bg-nv-surface-hover border border-nv-border text-nv-ink-2 cursor-pointer"
                  >
                    <span className="inline-flex items-center gap-1.5">
                      <Eye className="w-3.5 h-3.5" />
                      Colorblind-Safe
                    </span>
                    <span className="font-mono text-[10px] font-semibold">
                      {colorblindSafe ? 'ON' : 'OFF'}
                    </span>
                  </button>
                )}
              </div>

              {/* Account */}
              <div className="pt-2 border-t border-nv-border">
                {userEmail ? (
                  <button
                    type="button"
                    onClick={() => {
                      setSettingsMenuOpen(false);
                      onSignOut();
                    }}
                    className="w-full flex items-center justify-between px-2.5 py-1.5 rounded bg-nv-canvas hover:bg-nv-surface-hover border border-nv-border text-nv-ink-2 cursor-pointer"
                  >
                    <span className="truncate max-w-[190px]">{userEmail}</span>
                    <LogOut className="w-3.5 h-3.5 text-nv-ink-subtle shrink-0" />
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setSettingsMenuOpen(false);
                      onSignIn();
                    }}
                    className="w-full flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded bg-nv-primary text-nv-on-primary font-semibold cursor-pointer"
                  >
                    <LogIn className="w-3.5 h-3.5" />
                    <span>Sign In with Google</span>
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </header>
  );
};
