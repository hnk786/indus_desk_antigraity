import React from 'react';
import { BRAND } from '../../../shared/brand';
import {
  Eye,
  LogIn,
  LogOut,
  Menu,
  Moon,
  Search,
  Sparkles,
  Sun,
} from 'lucide-react';
import type { NavSectionId } from '../../types/market';
import type { AppDesign, AppTheme, QuantumTone } from '../../hooks/useTheme';
import {
  getVisibleWorkspaces,
  getWorkspaceForSection,
  type DeskMode,
} from '../../utils/workspaceNavigation';

interface LuxuryFloatingDockProps {
  activeSection: NavSectionId;
  onSelectSection: (section: NavSectionId) => void;
  deskMode: DeskMode;
  isOwner: boolean;
  liveStockCount: number;
  syncedAtIst: string;
  userEmail: string | null;
  theme: AppTheme;
  design: AppDesign;
  quantumTone: QuantumTone;
  colorblindSafe: boolean;
  copilotOpen: boolean;
  onToggleCopilot: () => void;
  onSetTheme: (theme: AppTheme) => void;
  onSetDesign: (design: AppDesign) => void;
  onSetQuantumTone: (tone: QuantumTone) => void;
  onToggleColorblindSafe: () => void;
  onOpenCommandPalette: () => void;
  onOpenMobileMenu: () => void;
  onSignIn: () => void;
  onSignOut: () => void;
}

export const LuxuryFloatingDock: React.FC<LuxuryFloatingDockProps> = ({
  activeSection,
  onSelectSection,
  deskMode,
  isOwner,
  liveStockCount,
  syncedAtIst,
  userEmail,
  theme,
  design,
  quantumTone,
  colorblindSafe,
  copilotOpen,
  onToggleCopilot,
  onSetTheme,
  onSetDesign,
  onSetQuantumTone,
  onToggleColorblindSafe,
  onOpenCommandPalette,
  onOpenMobileMenu,
  onSignIn,
  onSignOut,
}) => {
  const workspaces = getVisibleWorkspaces(isOwner, deskMode);
  const currentWs =
    workspaces.find((w) => w.id === getWorkspaceForSection(activeSection).id) ??
    getWorkspaceForSection(activeSection);

  return (
    <header
      data-testid="luxury-floating-dock"
      className="sticky top-0 z-40 shrink-0 backdrop-blur-xl bg-nv-chrome border-b border-nv-border"
    >
      {/* Primary Dock Row */}
      <div className="max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-10 h-[58px] flex items-center justify-between gap-4">
        {/* Left: Minimalist Wordmark + Live Pulse */}
        <div className="flex items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={() => onOpenMobileMenu()}
            aria-label="Open navigation menu"
            className="lg:hidden inline-flex items-center justify-center w-8 h-8 rounded-full border border-nv-border bg-nv-surface text-nv-ink-muted hover:text-nv-ink cursor-pointer"
          >
            <Menu className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={() => onSelectSection('briefing')}
            className="flex items-center gap-2.5 cursor-pointer group"
          >
            <span className="w-2 h-2 rounded-full bg-nv-primary shadow-[0_0_8px_var(--nv-primary)]" />
            <span className="font-display text-[13px] font-bold tracking-[0.22em] text-nv-ink uppercase">
              {BRAND.upperMark}
            </span>
            <span
              className="hidden xl:inline-block text-[10px] font-mono text-nv-ink-subtle tracking-wider border-l border-nv-border pl-2.5"
              title={`Synced ${syncedAtIst}`}
            >
              {liveStockCount} NSE
            </span>
          </button>
        </div>

        {/* Center: Floating Workspace Capsule Navigation */}
        <nav
          aria-label="Primary workspaces"
          className="hidden lg:flex items-center gap-0.5 p-1 rounded-full bg-nv-surface border border-nv-border"
        >
          {workspaces.map((ws) => {
            const isActive = currentWs.id === ws.id;
            return (
              <button
                key={ws.id}
                type="button"
                data-testid={`luxury-ws-${ws.id}`}
                onClick={() => onSelectSection(ws.defaultSection)}
                className={`px-3.5 py-1.5 rounded-full text-[12px] tracking-[0.01em] transition-all cursor-pointer whitespace-nowrap ${
                  isActive
                    ? 'bg-nv-primary text-nv-on-primary font-semibold'
                    : 'text-nv-ink-muted hover:text-nv-ink font-medium'
                }`}
              >
                {ws.shortLabel}
              </button>
            );
          })}
        </nav>

        {/* Right: Calm Utility Controls */}
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={onOpenCommandPalette}
            data-testid="luxury-command-palette-btn"
            className="hidden md:inline-flex items-center gap-2 h-8 px-3 rounded-full bg-nv-surface border border-nv-border text-[11px] text-nv-ink-muted hover:text-nv-ink hover:border-nv-border-strong transition-colors cursor-pointer"
          >
            <Search className="w-3.5 h-3.5" />
            <span>Search</span>
            <kbd className="font-mono text-[9.5px] px-1.5 py-0.5 rounded bg-nv-surface-2 text-nv-ink-subtle">
              ⌘K
            </kbd>
          </button>

          <button
            type="button"
            onClick={onToggleCopilot}
            title="AI Desk Copilot"
            aria-label="Toggle AI Desk Copilot"
            className={`inline-flex items-center justify-center w-8 h-8 rounded-full border transition-colors cursor-pointer ${
              copilotOpen
                ? 'bg-nv-primary text-nv-on-primary border-nv-primary'
                : 'bg-nv-surface border-nv-border text-nv-ink-muted hover:text-nv-ink'
            }`}
          >
            <Sparkles className="w-3.5 h-3.5" />
          </button>

          <div
            data-testid="quantum-tone-switcher"
            role="group"
            aria-label="Quantum tone palette"
            className="hidden sm:inline-flex items-center gap-0.5 bg-nv-surface border border-nv-border rounded-full p-0.5 h-8"
          >
            <button
              type="button"
              onClick={() => onSetQuantumTone('obsidian')}
              data-testid="quantum-tone-obsidian"
              title="Obsidian (Matte slate & ice-cyan)"
              className={`inline-flex items-center gap-1.5 px-2 h-[26px] text-[10.5px] font-medium rounded-full cursor-pointer transition-colors ${
                quantumTone === 'obsidian'
                  ? 'bg-nv-surface-2 text-nv-ink font-semibold'
                  : 'text-nv-ink-muted hover:text-nv-ink'
              }`}
            >
              <span className="w-2 h-2 rounded-full bg-[#22D3EE]" />
              <span>Obsidian</span>
            </button>
            <button
              type="button"
              onClick={() => onSetQuantumTone('royale')}
              data-testid="quantum-tone-royale"
              title="Royale (Velvet obsidian & champagne gold)"
              className={`inline-flex items-center gap-1.5 px-2 h-[26px] text-[10.5px] font-medium rounded-full cursor-pointer transition-colors ${
                quantumTone === 'royale'
                  ? 'bg-nv-surface-2 text-nv-ink font-semibold'
                  : 'text-nv-ink-muted hover:text-nv-ink'
              }`}
            >
              <span className="w-2 h-2 rounded-full bg-[#D4AF37]" />
              <span>Royale</span>
            </button>
          </div>

          <div
            data-testid="design-switcher"
            role="group"
            aria-label="Interface design style"
            className="hidden sm:inline-flex items-center bg-nv-surface border border-nv-border rounded-full p-0.5 h-8"
          >
            {(['classic', 'quantum', 'terminal'] as const).map((d) => {
              const active = design === d;
              return (
                <button
                  key={d}
                  type="button"
                  onClick={() => onSetDesign(d)}
                  data-testid={`design-option-${d}`}
                  title={
                    d === 'classic'
                      ? 'Switch to Classic Desk'
                      : d === 'quantum'
                      ? 'Quantum Luxury Desk'
                      : 'Terminal Pro Cockpit'
                  }
                  className={`px-2.5 h-[26px] text-[10.5px] font-semibold rounded-full transition-colors cursor-pointer whitespace-nowrap ${
                    active
                      ? 'bg-nv-primary text-nv-on-primary'
                      : 'text-nv-ink-muted hover:text-nv-ink'
                  }`}
                >
                  {d === 'classic' ? 'Classic' : d === 'quantum' ? 'Quantum' : 'Terminal'}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={onToggleColorblindSafe}
            data-testid="colorblind-safe-toggle"
            title={colorblindSafe ? 'Colorblind-safe palette ON (Blue/Orange)' : 'Enable colorblind-safe palette'}
            className={`inline-flex items-center justify-center w-8 h-8 rounded-full border transition-colors cursor-pointer ${
              colorblindSafe
                ? 'bg-nv-accent/15 border-nv-accent/50 text-nv-accent'
                : 'bg-nv-surface border-nv-border text-nv-ink-muted hover:text-nv-ink'
            }`}
          >
            <Eye className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={() => onSetTheme(theme === 'dark' ? 'light' : 'dark')}
            data-testid="theme-switcher"
            title={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
            className="inline-flex items-center justify-center w-8 h-8 rounded-full bg-nv-surface border border-nv-border text-nv-ink-muted hover:text-nv-ink transition-colors cursor-pointer"
          >
            {theme === 'dark' ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
          </button>

          {userEmail ? (
            <button
              type="button"
              onClick={onSignOut}
              title={`Signed in as ${userEmail} — sign out`}
              className="hidden sm:inline-flex items-center gap-1.5 h-8 px-3 rounded-full bg-nv-surface border border-nv-border text-[11px] text-nv-ink-2 hover:text-nv-ink cursor-pointer"
            >
              <span className="max-w-[78px] truncate">{userEmail.split('@')[0]}</span>
              <LogOut className="w-3 h-3 text-nv-ink-subtle" />
            </button>
          ) : (
            <button
              type="button"
              onClick={onSignIn}
              className="hidden sm:inline-flex items-center gap-1.5 h-8 px-3 rounded-full bg-nv-surface border border-nv-border text-[11px] text-nv-ink hover:border-nv-border-strong cursor-pointer"
            >
              <LogIn className="w-3 h-3" />
              <span>Sign In</span>
            </button>
          )}
        </div>
      </div>

      {/* Whisper-Quiet Contextual Sub-Nav Strip */}
      {currentWs.subTabs.length > 1 && (
        <div className="border-t border-nv-border/60">
          <div className="max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-10 flex items-center justify-center gap-6 overflow-x-auto no-scrollbar">
            {currentWs.subTabs.map((tab) => {
              const isActive = activeSection === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  data-testid={`luxury-subtab-${tab.id}`}
                  onClick={() => onSelectSection(tab.id)}
                  className={`relative h-[38px] text-[12px] tracking-[0.02em] transition-colors cursor-pointer whitespace-nowrap shrink-0 flex items-center ${
                    isActive
                      ? 'text-nv-ink font-semibold'
                      : 'text-nv-ink-muted hover:text-nv-ink font-medium'
                  }`}
                >
                  <span>{tab.label}</span>
                  {isActive && (
                    <span
                      aria-hidden="true"
                      className="absolute left-0 right-0 bottom-0 h-[1.5px] bg-nv-primary rounded-full"
                    />
                  )}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </header>
  );
};
