import React from 'react';
import {
  Activity,
  ArrowLeftRight,
  BarChart3,
  Briefcase,
  CalendarDays,
  CandlestickChart,
  ChevronLeft,
  ChevronRight,
  Compass,
  Crown,
  FileSpreadsheet,
  FileText,
  Filter,
  Flame,
  FolderArchive,
  Globe2,
  HardDrive,
  LayoutDashboard,
  Newspaper,
  PenTool,
  PieChart,
  Sparkles,
} from 'lucide-react';
import { BRAND } from '../../../shared/brand';
import type { NavSectionId } from '../../types/market';
import {
  getVisibleWorkspaces,
  getWorkspaceForSection,
  type DeskMode,
  type WorkspaceId,
} from '../../utils/workspaceNavigation';

export interface NavItem {
  id: NavSectionId;
  label: string;
  shortLabel: string;
  icon: React.FC<{ className?: string }>;
  ownerOnly?: boolean;
}

interface NavGroup {
  heading: string;
  items: NavItem[];
}

/**
 * Full section directory kept exported for CommandPalette (Ctrl+K) deep jumps.
 */
export const NAV_GROUPS: NavGroup[] = [
  {
    heading: 'Today',
    items: [
      { id: 'briefing', label: 'Market Overview', shortLabel: 'Overview', icon: LayoutDashboard },
      { id: 'gift-nifty', label: 'GIFT Nifty, ETFs & ADRs', shortLabel: 'GIFT Nifty', icon: Globe2 },
      { id: 'premarket-shocks', label: 'Pre-Market Shock Radar', shortLabel: 'Shock Radar', icon: Flame },
      { id: 'news-ai', label: 'News Impact Wire', shortLabel: 'News AI', icon: Newspaper },
      { id: 'calendars', label: 'Earnings & Calendars', shortLabel: 'Calendars', icon: CalendarDays },
      { id: 'tutorials', label: 'Video Tutorials & Help', shortLabel: 'Tutorials', icon: FileText },
    ],
  },
  {
    heading: 'Discover',
    items: [
      { id: 'screener', label: 'Nifty 500 Screener', shortLabel: 'Screener', icon: Filter },
      { id: 'no-code-lab', label: 'No-Code Strategy Lab (Chartink)', shortLabel: 'No-Code Lab', icon: Sparkles },
      { id: 'technicals', label: 'Intraday & Technicals', shortLabel: 'Technicals', icon: Activity },
      { id: 'sectors', label: 'Sector Rotation (RRG)', shortLabel: 'Sector RRG', icon: Compass },
    ],
  },
  {
    heading: 'Charts & Research',
    items: [
      { id: 'charts', label: 'Supercharts Terminal', shortLabel: 'Charts', icon: CandlestickChart },
      { id: 'compare', label: 'Peer Compare', shortLabel: 'Compare', icon: ArrowLeftRight },
      { id: 'studio', label: 'Research Notes Studio', shortLabel: 'Studio', icon: FileText },
      { id: 'doc-vault', label: 'Filings & Document Vault', shortLabel: 'Doc Vault', icon: FolderArchive },
    ],
  },
  {
    heading: 'F&O & Strategies',
    items: [
      { id: 'options-opstra', label: 'F&O & Strategy Studio', shortLabel: 'F&O Studio', icon: Activity },
      { id: 'edge-desk', label: 'Edge Desk (A+++ & Quant Journal)', shortLabel: 'Edge Desk', icon: Sparkles },
      { id: 'theta-desk', label: 'Theta Desk (Broker IV & VRP)', shortLabel: 'Theta Desk', icon: Filter },
      { id: 'commodities', label: 'Commodities & MCX F&O', shortLabel: 'MCX & Macro', icon: Flame },
    ],
  },
  {
    heading: 'Smart Money',
    items: [
      { id: 'flows', label: 'FII / DII & Deals', shortLabel: 'FII/DII', icon: BarChart3 },
      { id: 'mutual-funds', label: 'Mutual Funds', shortLabel: 'Mutual Funds', icon: PieChart },
      { id: 'reg30-disclosures', label: 'Reg. 30 & Insider Hub', shortLabel: 'Reg. 30', icon: FileSpreadsheet },
    ],
  },
  {
    heading: 'Portfolio & Algo',
    items: [
      { id: 'portfolio', label: 'Portfolio & Quant Lab', shortLabel: 'Portfolio', icon: Briefcase },
      { id: 'data-explorer', label: 'Client Data Warehouse & API Lab', shortLabel: 'Data & API', icon: HardDrive },
      { id: 'autopilot', label: 'Auto-Pilot & Telegram Alerts', shortLabel: 'Auto-Pilot', icon: Activity },
      {
        id: 'social-studio',
        label: 'Social Content Studio',
        shortLabel: 'Social Studio',
        icon: PenTool,
        ownerOnly: true,
      },
      {
        id: 'archive-vault',
        label: 'Archive Vault & Sync',
        shortLabel: 'Archive Vault',
        icon: HardDrive,
        ownerOnly: true,
      },
      {
        id: 'subscriptions',
        label: 'Subscriptions & MRR',
        shortLabel: 'Subscriptions',
        icon: Crown,
        ownerOnly: true,
      },
    ],
  },
];

export const PAGE_TITLES: Record<NavSectionId, string> = {
  briefing: 'Today',
  'gift-nifty': 'GIFT & Global',
  'premarket-shocks': 'GIFT & Global',
  charts: 'Charts & Research',
  screener: 'Discover',
  'no-code-lab': 'Discover',
  sectors: 'Discover',
  compare: 'Charts & Research',
  studio: 'Charts & Research',
  'doc-vault': 'Charts & Research',
  'mutual-funds': 'Smart Money',
  flows: 'Smart Money',
  'reg30-disclosures': 'Smart Money',
  calendars: 'Today',
  'news-ai': 'Today',
  commodities: 'F&O & Strategies',
  portfolio: 'Portfolio & Algo',
  'data-explorer': 'Portfolio & Algo',
  autopilot: 'Portfolio & Algo',
  'social-studio': 'Admin Studio',
  'archive-vault': 'Admin Studio',
  subscriptions: 'Admin Studio',
  'options-opstra': 'F&O & Strategies',
  'edge-desk': 'F&O & Strategies',
  'theta-desk': 'F&O & Strategies',
  technicals: 'Discover',
  tutorials: 'Video Tutorials',
};

const WORKSPACE_ICONS: Record<WorkspaceId, React.FC<{ className?: string }>> = {
  today: LayoutDashboard,
  'gift-intel': Globe2,
  discover: Compass,
  charts: CandlestickChart,
  fno: Activity,
  flows: BarChart3,
  portfolio: Briefcase,
  'owner-studio': Sparkles,
};

interface SidebarProps {
  activeSection: NavSectionId;
  onSelectSection: (section: NavSectionId) => void;
  collapsed: boolean;
  onToggleCollapse: () => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  isOwner: boolean;
  deskMode?: DeskMode;
  liveStockCount?: number;
}

const BrandMonogram: React.FC = () => (
  <span
    aria-hidden="true"
    className="w-7 h-7 rounded-md bg-nv-primary text-nv-on-primary flex items-center justify-center shrink-0 transition-colors"
  >
    <svg viewBox="0 0 24 24" className="w-4 h-4" fill="none">
      <path
        d="M5 17L9.5 11.5L13 14.5L19 7"
        stroke="currentColor"
        strokeWidth="2.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="19" cy="7" r="1.75" fill="currentColor" />
    </svg>
  </span>
);

export const Sidebar: React.FC<SidebarProps> = ({
  activeSection,
  onSelectSection,
  collapsed,
  onToggleCollapse,
  mobileOpen,
  onCloseMobile,
  isOwner,
  deskMode = 'ALL',
  liveStockCount = 500,
}) => {
  const activeWorkspace = getWorkspaceForSection(activeSection);
  const allWorkspaces = getVisibleWorkspaces(isOwner, deskMode);
  const primaryWorkspaces = allWorkspaces.filter((w) => !w.ownerOnly);
  const ownerWorkspaces = allWorkspaces.filter((w) => w.ownerOnly);

  const navContent = (
    <div className="flex flex-col h-full bg-nv-chrome border-r border-nv-border select-none transition-colors duration-150">
      {/* Brand Header */}
      <div className="h-[50px] flex items-center justify-between px-3 border-b border-nv-border shrink-0">
        <button
          type="button"
          onClick={() => {
            onSelectSection('briefing');
            onCloseMobile();
          }}
          className="flex items-center gap-2.5 min-w-0 text-left cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-nv-accent rounded-md"
          aria-label={`${BRAND.name} Home`}
        >
          <BrandMonogram />
          {!collapsed && (
            <span className="text-[14px] font-bold tracking-[-0.02em] text-nv-ink font-display truncate whitespace-nowrap">
              {BRAND.shortName}
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={onToggleCollapse}
          aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          className="hidden lg:inline-flex items-center justify-center w-6 h-6 rounded text-nv-ink-subtle hover:text-nv-ink hover:bg-nv-surface-hover transition-colors cursor-pointer"
        >
          {collapsed ? <ChevronRight className="w-3.5 h-3.5" /> : <ChevronLeft className="w-3.5 h-3.5" />}
        </button>
      </div>

      {/* Consolidated 6-Workspace TradingView Rail */}
      <nav
        aria-label="Workstation Navigation"
        data-testid="workspace-sidebar-nav"
        className="flex-1 overflow-y-auto py-3 px-2 flex flex-col justify-between"
      >
        <div className="space-y-1">
          {!collapsed && (
            <div className="px-2.5 pb-1.5 text-[11px] font-medium text-nv-ink-subtle">
              Workspaces
            </div>
          )}

          {primaryWorkspaces.map((ws) => {
            const Icon = WORKSPACE_ICONS[ws.id];
            const isActive = activeWorkspace.id === ws.id;
            return (
              <button
                key={ws.id}
                type="button"
                data-testid={`workspace-nav-${ws.id}`}
                onClick={() => {
                  onSelectSection(ws.defaultSection);
                  onCloseMobile();
                }}
                title={collapsed ? ws.label : undefined}
                aria-current={isActive ? 'page' : undefined}
                className={`group relative w-full flex items-center gap-2.5 px-2.5 py-2.5 rounded-md text-[13px] transition-colors duration-150 cursor-pointer whitespace-nowrap ${
                  isActive
                    ? 'bg-nv-accent/12 text-nv-ink font-semibold'
                    : 'text-nv-ink-muted hover:text-nv-ink hover:bg-nv-surface/70 font-medium'
                } ${collapsed ? 'justify-center px-0' : ''}`}
              >
                <Icon
                  className={`w-[17px] h-[17px] shrink-0 transition-colors ${
                    isActive
                      ? 'text-nv-accent'
                      : 'text-nv-ink-subtle group-hover:text-nv-ink-2'
                  }`}
                />
                {!collapsed && (
                  <span className="truncate flex-1 text-left">{ws.label}</span>
                )}
                {!collapsed && ws.subTabs.length > 1 && (
                  <span
                    className={`num text-[10px] ${
                      isActive ? 'text-nv-accent' : 'text-nv-ink-subtle/80'
                    }`}
                  >
                    {ws.subTabs.length}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {/* Owner-Only Admin Studio Section */}
        {ownerWorkspaces.length > 0 && (
          <div className="pt-3 mt-3 border-t border-nv-border space-y-1">
            {!collapsed && (
              <div className="px-2.5 pb-1 text-[11px] font-medium text-nv-ink-subtle">
                Publishing
              </div>
            )}
            {ownerWorkspaces.map((ws) => {
              const Icon = WORKSPACE_ICONS[ws.id];
              const isActive = activeWorkspace.id === ws.id;
              return (
                <button
                  key={ws.id}
                  type="button"
                  data-testid={`workspace-nav-${ws.id}`}
                  onClick={() => {
                    onSelectSection(ws.defaultSection);
                    onCloseMobile();
                  }}
                  title={collapsed ? ws.label : undefined}
                  aria-current={isActive ? 'page' : undefined}
                  className={`group w-full flex items-center gap-2.5 px-2.5 py-2 rounded-md text-[13px] transition-colors duration-150 cursor-pointer whitespace-nowrap ${
                    isActive
                      ? 'bg-nv-accent/12 text-nv-ink font-semibold'
                      : 'text-nv-ink-muted hover:text-nv-ink hover:bg-nv-surface/70 font-medium'
                  } ${collapsed ? 'justify-center px-0' : ''}`}
                >
                  <Icon
                    className={`w-4 h-4 shrink-0 ${
                      isActive ? 'text-nv-accent' : 'text-nv-ink-subtle group-hover:text-nv-ink-2'
                    }`}
                  />
                  {!collapsed && <span className="truncate">{ws.label}</span>}
                </button>
              );
            })}
          </div>
        )}
      </nav>

      {/* Quiet Footer */}
      {!collapsed && (
        <div className="px-3.5 py-2.5 border-t border-nv-border text-[11px] text-nv-ink-subtle flex items-center justify-between">
          <span>{liveStockCount > 600 ? `NSE All (${liveStockCount})` : 'NSE Nifty 500'}</span>
          <span className="num text-nv-ink-muted">20 Sectors</span>
        </div>
      )}
    </div>
  );

  return (
    <>
      {/* Desktop Sidebar */}
      <aside
        className={`hidden lg:block shrink-0 transition-[width] duration-150 ${
          collapsed ? 'w-[58px]' : 'w-[208px]'
        }`}
      >
        <div className="sticky top-0 h-screen">{navContent}</div>
      </aside>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-black/60 backdrop-blur-[2px]"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <div className="relative w-[240px] max-w-[80vw] h-full z-10">{navContent}</div>
        </div>
      )}
    </>
  );
};
