import React, { useEffect } from 'react';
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
import type { AppDesign, AppTheme } from '../../hooks/useTheme';
import {
  getVisibleWorkspaces,
  getWorkspaceForSection,
  type DeskMode,
} from '../../utils/workspaceNavigation';

interface TerminalCommandShellProps {
  activeSection: NavSectionId;
  onSelectSection: (section: NavSectionId) => void;
  deskMode: DeskMode;
  isOwner: boolean;
  liveStockCount: number;
  syncedAtIst: string;
  userEmail: string | null;
  theme: AppTheme;
  design: AppDesign;
  colorblindSafe: boolean;
  copilotOpen: boolean;
  onToggleCopilot: () => void;
  onSetTheme: (theme: AppTheme) => void;
  onSetDesign: (design: AppDesign) => void;
  onToggleColorblindSafe: () => void;
  onOpenCommandPalette: () => void;
  onOpenMobileMenu: () => void;
  onSignIn: () => void;
  onSignOut: () => void;
}

export const TerminalCommandShell: React.FC<TerminalCommandShellProps> = ({
  activeSection,
  onSelectSection,
  deskMode,
  isOwner,
  liveStockCount,
  syncedAtIst,
  userEmail,
  theme,
  design,
  colorblindSafe,
  copilotOpen,
  onToggleCopilot,
  onSetTheme,
  onSetDesign,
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

  // Alt+1..7 workspace switching (avoids browser F1/F5 conflicts)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      const num = Number(e.key);
      if (num >= 1 && num <= workspaces.length) {
        e.preventDefault();
        onSelectSection(workspaces[num - 1].defaultSection);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [workspaces, onSelectSection]);

  return (
    <>
      {/* Compact 38px Command Header */}
      <header
        data-testid="terminal-command-header"
        className="sticky top-0 z-40 h-[38px] bg-nv-chrome border-b border-nv-border px-2.5 flex items-center justify-between gap-2 shrink-0"
      >
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            onClick={onOpenMobileMenu}
            aria-label="Open navigation menu"
            className="lg:hidden inline-flex items-center justify-center w-7 h-7 border border-nv-border bg-nv-surface text-nv-ink-muted hover:text-nv-ink cursor-pointer"
          >
            <Menu className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={() => onSelectSection('briefing')}
            className="flex items-center gap-1.5 font-mono text-[11px] font-bold tracking-wider text-nv-primary cursor-pointer shrink-0"
          >
            <span>INDUS // TERMINAL</span>
          </button>

          <span className="hidden xl:inline-block font-mono text-[10px] text-nv-ink-subtle border-l border-nv-border pl-2 shrink-0">
            {liveStockCount} NSE · {syncedAtIst}
          </span>

          {/* Inline Sub-View Switcher */}
          {currentWs.subTabs.length > 1 && (
            <div className="hidden md:flex items-center gap-0.5 border-l border-nv-border pl-2 overflow-x-auto no-scrollbar">
              {currentWs.subTabs.map((tab) => {
                const active = activeSection === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => onSelectSection(tab.id)}
                    className={`px-2 py-0.5 text-[10.5px] font-mono cursor-pointer whitespace-nowrap transition-colors ${
                      active
                        ? 'bg-nv-primary text-nv-on-primary font-bold'
                        : 'text-nv-ink-muted hover:text-nv-ink hover:bg-nv-surface-2'
                    }`}
                  >
                    {tab.shortLabel}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Right Command Utilities */}
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={onOpenCommandPalette}
            className="hidden sm:inline-flex items-center gap-1.5 h-6 px-2 border border-nv-border bg-nv-surface text-[10.5px] font-mono text-nv-ink-muted hover:text-nv-ink hover:border-nv-primary cursor-pointer"
          >
            <Search className="w-3 h-3 text-nv-primary" />
            <span>CMD / TICKER</span>
            <span className="text-[9.5px] text-nv-ink-subtle">⌘K</span>
          </button>

          <button
            type="button"
            onClick={onToggleCopilot}
            title="AI Desk Copilot"
            className={`inline-flex items-center justify-center w-6 h-6 border cursor-pointer ${
              copilotOpen
                ? 'bg-nv-primary text-nv-on-primary border-nv-primary'
                : 'bg-nv-surface border-nv-border text-nv-ink-muted hover:text-nv-ink'
            }`}
          >
            <Sparkles className="w-3 h-3" />
          </button>

          {/* 3-Way Design Switcher */}
          <div
            data-testid="design-switcher"
            role="group"
            aria-label="Interface design style"
            className="hidden sm:inline-flex items-center bg-nv-surface border border-nv-border p-0.5 h-6"
          >
            {(['classic', 'quantum', 'terminal'] as const).map((d) => {
              const active = design === d;
              return (
                <button
                  key={d}
                  type="button"
                  onClick={() => onSetDesign(d)}
                  data-testid={`design-option-${d}`}
                  className={`px-1.5 h-5 text-[10px] font-mono font-semibold cursor-pointer whitespace-nowrap ${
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
            title="Toggle colorblind-safe palette"
            className={`inline-flex items-center justify-center w-6 h-6 border cursor-pointer ${
              colorblindSafe
                ? 'bg-nv-accent/20 border-nv-accent text-nv-accent'
                : 'bg-nv-surface border-nv-border text-nv-ink-muted hover:text-nv-ink'
            }`}
          >
            <Eye className="w-3 h-3" />
          </button>

          <button
            type="button"
            onClick={() => onSetTheme(theme === 'dark' ? 'light' : 'dark')}
            data-testid="theme-switcher"
            title="Toggle light/dark theme"
            className="inline-flex items-center justify-center w-6 h-6 bg-nv-surface border border-nv-border text-nv-ink-muted hover:text-nv-ink cursor-pointer"
          >
            {theme === 'dark' ? <Sun className="w-3 h-3" /> : <Moon className="w-3 h-3" />}
          </button>

          {userEmail ? (
            <button
              type="button"
              onClick={onSignOut}
              title={`Signed in as ${userEmail}`}
              className="hidden sm:inline-flex items-center gap-1 h-6 px-2 bg-nv-surface border border-nv-border text-[10px] font-mono text-nv-ink-2 hover:text-nv-ink cursor-pointer"
            >
              <span className="max-w-[70px] truncate">{userEmail.split('@')[0]}</span>
              <LogOut className="w-2.5 h-2.5" />
            </button>
          ) : (
            <button
              type="button"
              onClick={onSignIn}
              className="hidden sm:inline-flex items-center gap-1 h-6 px-2 bg-nv-surface border border-nv-border text-[10px] font-mono text-nv-ink hover:border-nv-primary cursor-pointer"
            >
              <LogIn className="w-2.5 h-2.5" />
              <span>LOGIN</span>
            </button>
          )}
        </div>
      </header>

      {/* Bottom Sticky F1–F7 Function-Key Dock */}
      <footer
        data-testid="terminal-function-dock"
        className="fixed bottom-0 left-0 right-0 z-30 h-[32px] bg-nv-chrome border-t border-nv-border px-2 flex items-center justify-between gap-2 overflow-x-auto no-scrollbar shrink-0"
      >
        <div className="flex items-center gap-1">
          {workspaces.map((ws, idx) => {
            const isActive = currentWs.id === ws.id;
            return (
              <button
                key={ws.id}
                type="button"
                data-testid={`terminal-fn-${ws.id}`}
                onClick={() => onSelectSection(ws.defaultSection)}
                title={`${ws.label} (Alt+${idx + 1})`}
                className={`inline-flex items-center gap-1.5 h-6 px-2 font-mono text-[10.5px] border cursor-pointer whitespace-nowrap transition-colors ${
                  isActive
                    ? 'bg-nv-primary text-nv-on-primary border-nv-primary font-bold'
                    : 'bg-nv-surface text-nv-ink-muted border-nv-border hover:text-nv-ink hover:border-nv-border-strong'
                }`}
              >
                <span className={isActive ? 'opacity-90' : 'text-nv-primary'}>F{idx + 1}</span>
                <span>{ws.shortLabel.toUpperCase()}</span>
              </button>
            );
          })}
        </div>
        <span className="hidden lg:inline-block font-mono text-[9.5px] text-nv-ink-subtle shrink-0">
          ALT+1..{workspaces.length} SWITCH · ⌘K COMMAND
        </span>
      </footer>
    </>
  );
};
