import type { NavSectionId } from '../types/market.ts';

export type DeskMode = 'ALL' | 'TRADER' | 'INVESTOR';

export const DESK_MODE_OPTIONS: Array<{ id: DeskMode; label: string; hint: string }> = [
  { id: 'ALL', label: 'Institutional', hint: 'Full workstation (all 6 workspaces)' },
  { id: 'TRADER', label: 'Trader / Swing', hint: 'Focus on Market Pulse, Screeners, 9:15 AM Technicals, Charts, F&O & Journal' },
  { id: 'INVESTOR', label: 'Investor', hint: 'Focus on Overview, Screeners, Peer Compare, Filings, Mutual Funds & Portfolio' },
];

export type WorkspaceId =
  | 'today'
  | 'gift-intel'
  | 'discover'
  | 'charts'
  | 'fno'
  | 'flows'
  | 'portfolio'
  | 'owner-studio';

export interface WorkspaceSubTab {
  id: NavSectionId;
  label: string;
  shortLabel: string;
}

export interface WorkspaceDefinition {
  id: WorkspaceId;
  label: string;
  shortLabel: string;
  defaultSection: NavSectionId;
  subTabs: WorkspaceSubTab[];
  ownerOnly?: boolean;
}

/**
 * Consolidated 6-workspace TradingView-style navigation architecture
 * (plus an owner-only studio workspace for publishing & archive ops).
 * Preserves 100% of existing NavSectionId destinations with zero feature loss.
 */
export const WORKSPACES: WorkspaceDefinition[] = [
  {
    id: 'today',
    label: 'Today',
    shortLabel: 'Today',
    defaultSection: 'briefing',
    subTabs: [
      { id: 'briefing', label: 'Market Overview', shortLabel: 'Overview' },
      { id: 'news-ai', label: 'News Impact Wire', shortLabel: 'News Wire' },
      { id: 'calendars', label: 'Earnings & Calendars', shortLabel: 'Calendars' },
    ],
  },
  {
    id: 'gift-intel',
    label: 'GIFT & Global',
    shortLabel: 'GIFT',
    defaultSection: 'gift-nifty',
    subTabs: [
      { id: 'gift-nifty', label: 'GIFT Nifty, ETFs & ADRs', shortLabel: 'GIFT Nifty' },
      { id: 'premarket-shocks', label: 'Pre-Market Shock Radar', shortLabel: 'Shock Radar' },
    ],
  },
  {
    id: 'discover',
    label: 'Discover',
    shortLabel: 'Discover',
    defaultSection: 'screener',
    subTabs: [
      { id: 'screener', label: 'Stock Screener', shortLabel: 'Screener' },
      { id: 'no-code-lab', label: 'No-Code Lab', shortLabel: 'No-Code Lab' },
      { id: 'technicals', label: 'Intraday & Technicals', shortLabel: 'Technicals' },
      { id: 'sectors', label: 'Sector Rotation (RRG)', shortLabel: 'Sectors & RRG' },
    ],
  },
  {
    id: 'charts',
    label: 'Charts & Research',
    shortLabel: 'Charts',
    defaultSection: 'charts',
    subTabs: [
      { id: 'charts', label: 'Supercharts', shortLabel: 'Supercharts' },
      { id: 'compare', label: 'Peer Compare', shortLabel: 'Peer Compare' },
      { id: 'studio', label: 'Research Notes', shortLabel: 'Research Notes' },
      { id: 'doc-vault', label: 'Filings & Vault', shortLabel: 'Doc Vault' },
    ],
  },
  {
    id: 'fno',
    label: 'F&O & Strategies',
    shortLabel: 'F&O',
    defaultSection: 'options-opstra',
    subTabs: [
      { id: 'options-opstra', label: 'F&O Studio', shortLabel: 'F&O Studio' },
      { id: 'edge-desk', label: 'Edge Desk', shortLabel: 'Edge Desk' },
      { id: 'theta-desk', label: 'Theta Desk', shortLabel: 'Theta Desk' },
      { id: 'commodities', label: 'Commodities & MCX', shortLabel: 'MCX & Macro' },
    ],
  },
  {
    id: 'flows',
    label: 'Smart Money',
    shortLabel: 'Flows',
    defaultSection: 'flows',
    subTabs: [
      { id: 'flows', label: 'FII / DII & Deals', shortLabel: 'FII/DII & Deals' },
      { id: 'mutual-funds', label: 'Mutual Funds', shortLabel: 'Mutual Funds' },
      { id: 'reg30-disclosures', label: 'Reg. 30 & Insider', shortLabel: 'Reg. 30' },
    ],
  },
  {
    id: 'portfolio',
    label: 'Portfolio & Algo',
    shortLabel: 'Portfolio',
    defaultSection: 'portfolio',
    subTabs: [
      { id: 'portfolio', label: 'Portfolio & Quant Lab', shortLabel: 'Portfolio' },
      { id: 'autopilot', label: 'Auto-Pilot & Alerts', shortLabel: 'Auto-Pilot' },
      { id: 'data-explorer', label: 'Data & API Lab', shortLabel: 'Data & API' },
    ],
  },
  {
    id: 'owner-studio',
    label: 'Admin Studio',
    shortLabel: 'Studio',
    defaultSection: 'social-studio',
    ownerOnly: true,
    subTabs: [
      { id: 'social-studio', label: 'Social Content Studio', shortLabel: 'Social Studio' },
      { id: 'archive-vault', label: 'Archive Vault & Sync', shortLabel: 'Archive Vault' },
      { id: 'subscriptions', label: 'Subscriptions & MRR', shortLabel: 'Subscriptions' },
    ],
  },
];

export function getVisibleWorkspaces(isOwner: boolean, deskMode: DeskMode = 'ALL'): WorkspaceDefinition[] {
  const base = WORKSPACES.filter((w) => !w.ownerOnly || isOwner);
  if (deskMode === 'TRADER') {
    const allowed: Set<WorkspaceId> = new Set(['today', 'gift-intel', 'discover', 'charts', 'fno', 'portfolio']);
    return base
      .filter((w) => allowed.has(w.id))
      .map((w) =>
        w.id === 'charts'
          ? { ...w, subTabs: w.subTabs.filter((t) => t.id === 'charts') }
          : w
      );
  }
  if (deskMode === 'INVESTOR') {
    const allowed: Set<WorkspaceId> = new Set(['today', 'gift-intel', 'discover', 'charts', 'flows', 'portfolio']);
    return base
      .filter((w) => allowed.has(w.id))
      .map((w) =>
        w.id === 'discover'
          ? { ...w, subTabs: w.subTabs.filter((t) => t.id !== 'technicals') }
          : w
      );
  }
  return base;
}

export function getWorkspaceForSection(section: NavSectionId): WorkspaceDefinition {
  for (const ws of WORKSPACES) {
    if (ws.defaultSection === section || ws.subTabs.some((t) => t.id === section)) {
      return ws;
    }
  }
  return WORKSPACES[0];
}

export function getWorkspaceHeaderMeta(section: NavSectionId): {
  workspaceLabel: string;
  sectionLabel: string;
  hasSubTabs: boolean;
} {
  const ws = getWorkspaceForSection(section);
  const sub = ws.subTabs.find((t) => t.id === section);
  return {
    workspaceLabel: ws.label,
    sectionLabel: sub?.label ?? ws.label,
    hasSubTabs: ws.subTabs.length > 1,
  };
}
