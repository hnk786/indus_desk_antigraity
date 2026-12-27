import React from 'react';
import type { NavSectionId } from '../../types/market';
import { getVisibleWorkspaces, getWorkspaceForSection, type DeskMode } from '../../utils/workspaceNavigation';

interface WorkspaceSubNavProps {
  activeSection: NavSectionId;
  onSelectSection: (section: NavSectionId) => void;
  deskMode?: DeskMode;
  isOwner?: boolean;
}

/**
 * TradingView-style horizontal underline sub-navigation strip for workspaces
 * that group 2+ complementary tools (Today, Discover, Charts & Research, Smart Money).
 */
export const WorkspaceSubNav: React.FC<WorkspaceSubNavProps> = ({
  activeSection,
  onSelectSection,
  deskMode = 'ALL',
  isOwner = false,
}) => {
  const baseWs = getWorkspaceForSection(activeSection);
  const workspace =
    getVisibleWorkspaces(isOwner, deskMode).find((w) => w.id === baseWs.id) ?? baseWs;
  if (workspace.subTabs.length <= 1) return null;

  return (
    <div
      role="tablist"
      aria-label={`${workspace.label} views`}
      data-testid="workspace-subnav"
      className="bg-nv-chrome border-b border-nv-border px-3 sm:px-5 flex items-center gap-1 overflow-x-auto no-scrollbar shrink-0"
    >
      {workspace.subTabs.map((tab) => {
        const isActive = activeSection === tab.id;
        return (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={isActive}
            data-testid={`workspace-subtab-${tab.id}`}
            onClick={() => onSelectSection(tab.id)}
            className={`relative h-[30px] px-2.5 text-[12px] transition-colors cursor-pointer whitespace-nowrap shrink-0 flex items-center ${
              isActive
                ? 'text-nv-ink font-semibold'
                : 'text-nv-ink-muted hover:text-nv-ink font-medium'
            }`}
          >
            <span>{tab.label}</span>
            {isActive && (
              <span
                aria-hidden="true"
                className="absolute left-2 right-2 bottom-0 h-[2px] bg-nv-accent rounded-full"
              />
            )}
          </button>
        );
      })}
    </div>
  );
};
