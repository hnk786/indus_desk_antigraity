import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, Compass, FileText, PieChart, Search, TrendingUp, X } from 'lucide-react';
import type { MutualFundScheme, NavSectionId, StockRecord } from '../../types/market';
import { formatInr, formatSignedPct } from '../../utils/analytics';
import { getDisplaySector } from '../../utils/stockDisplay';
import { NAV_GROUPS } from '../Shell/Sidebar';
import { GradeBadge } from '../ui/Badges';

interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  stocks: StockRecord[];
  mutualFunds: MutualFundScheme[];
  onInspectStock: (ticker: string) => void;
  onNavigate: (section: NavSectionId) => void;
  onSelectSector: (sector: string) => void;
  onOpenTutorial?: (section?: NavSectionId) => void;
  isOwner: boolean;
}

interface PaletteEntry {
  id: string;
  group: 'EQUITY' | 'SECTOR' | 'MUTUAL FUND' | 'COMMAND';
  title: string;
  subtitle: string;
  rightText?: string;
  rightColor?: string;
  grade?: StockRecord['vgmGrade'];
  action: () => void;
}

export const CommandPalette: React.FC<CommandPaletteProps> = ({
  open,
  onClose,
  stocks,
  mutualFunds,
  onInspectStock,
  onNavigate,
  onSelectSector,
  onOpenTutorial,
  isOwner,
}) => {
  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      setQuery('');
      setSelectedIndex(0);
      setTimeout(() => inputRef.current?.focus(), 10);
    }
  }, [open]);

  const entries = useMemo<PaletteEntry[]>(() => {
    const q = query.trim().toLowerCase();
    const list: PaletteEntry[] = [];
    const sectorSet = new Set<string>();

    for (const s of stocks) {
      const displaySector = getDisplaySector(s);
      sectorSet.add(displaySector);
      if (
        !q ||
        s.ticker.toLowerCase().includes(q) ||
        s.name.toLowerCase().includes(q) ||
        displaySector.toLowerCase().includes(q)
      ) {
        list.push({
          id: `stock_${s.ticker}`,
          group: 'EQUITY',
          title: s.ticker,
          subtitle: `${s.name} · ${displaySector}`,
          rightText: `${formatInr(s.cmp, 1)}  ${formatSignedPct(s.change1dPct)}`,
          rightColor: s.change1dPct >= 0 ? 'text-nv-positive' : 'text-nv-negative',
          grade: s.vgmGrade,
          action: () => {
            onInspectStock(s.ticker);
            onClose();
          },
        });
      }
    }

    for (const sec of Array.from(sectorSet).sort((a, b) => a.localeCompare(b))) {
      if (!q || sec.toLowerCase().includes(q) || 'sector rrg'.includes(q)) {
        list.push({
          id: `sec_${sec}`,
          group: 'SECTOR',
          title: `${sec} Sector`,
          subtitle: 'Filter Nifty 500 Screener & RRG Ranking',
          action: () => {
            onSelectSector(sec);
            onClose();
          },
        });
      }
    }

    for (const mf of mutualFunds) {
      if (
        !q ||
        mf.schemeName.toLowerCase().includes(q) ||
        mf.amc.toLowerCase().includes(q) ||
        mf.category.toLowerCase().includes(q)
      ) {
        list.push({
          id: `mf_${mf.schemeCode}`,
          group: 'MUTUAL FUND',
          title: mf.schemeName,
          subtitle: `${mf.amc} · ${mf.category}`,
          rightText: `1Y ${formatSignedPct(mf.return1yPct, 1)}`,
          rightColor: 'text-nv-positive',
          action: () => {
            onNavigate('mutual-funds');
            onClose();
          },
        });
      }
    }

    for (const grp of NAV_GROUPS) {
      for (const item of grp.items) {
        if (item.ownerOnly && !isOwner) continue;
        if (!q || item.label.toLowerCase().includes(q) || grp.heading.toLowerCase().includes(q)) {
          list.push({
            id: `cmd_${item.id}`,
            group: 'COMMAND',
            title: item.label,
            subtitle: grp.heading,
            action: () => {
              onNavigate(item.id);
              onClose();
            },
          });
        }
        if (
          onOpenTutorial &&
          (!q ||
            `guide tutorial ${item.label}`.toLowerCase().includes(q) ||
            grp.heading.toLowerCase().includes(q))
        ) {
          list.push({
            id: `tut_${item.id}`,
            group: 'COMMAND',
            title: `Guide: ${item.label}`,
            subtitle: `Section Tutorial · ${grp.heading}`,
            action: () => {
              onOpenTutorial(item.id);
              onClose();
            },
          });
        }
      }
    }

    return list.slice(0, 14);
  }, [query, stocks, mutualFunds, onInspectStock, onNavigate, onSelectSector, onOpenTutorial, onClose, isOwner]);

  useEffect(() => {
    setSelectedIndex(0);
  }, [query]);

  if (!open) return null;

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setSelectedIndex((idx) => (entries.length ? (idx + 1) % entries.length : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setSelectedIndex((idx) => (entries.length ? (idx - 1 + entries.length) % entries.length : 0));
    } else if (e.key === 'Enter' && entries[selectedIndex]) {
      e.preventDefault();
      entries[selectedIndex].action();
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-start justify-center pt-[10vh] px-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Global Command Palette"
    >
      <div
        className="w-full max-w-[600px] bg-nv-surface border border-nv-border-strong rounded-lg shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={handleKeyDown}
      >
        {/* Search Input */}
        <div className="flex items-center gap-3 px-4 h-12 border-b border-nv-border">
          <Search className="w-4 h-4 text-nv-accent shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search Nifty 500 tickers (TCS, HINDALCO, M&M), Sectors, MFs, or Views..."
            aria-label="Command palette search"
            className="w-full bg-transparent text-sm text-nv-ink placeholder:text-nv-ink-subtle focus:outline-none"
          />
          <button
            type="button"
            onClick={onClose}
            aria-label="Close command palette"
            className="text-nv-ink-muted hover:text-nv-ink p-1 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Results */}
        <div className="max-h-[380px] overflow-y-auto divide-y divide-nv-border/60">
          {entries.length === 0 ? (
            <div className="py-10 text-center text-xs text-nv-ink-muted">
              No matching Nifty 500 equities, sectors, mutual funds, or commands found.
            </div>
          ) : (
            entries.map((entry, idx) => {
              const active = idx === selectedIndex;
              return (
                <button
                  key={entry.id}
                  type="button"
                  onClick={entry.action}
                  onMouseEnter={() => setSelectedIndex(idx)}
                  className={`w-full flex items-center justify-between gap-3 px-4 py-2.5 text-left transition-colors cursor-pointer ${
                    active ? 'bg-nv-surface-2' : 'hover:bg-nv-surface-hover'
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <span className="w-6 h-6 rounded bg-nv-canvas border border-nv-border flex items-center justify-center shrink-0 text-nv-ink-muted">
                      {entry.group === 'EQUITY' && <TrendingUp className="w-3.5 h-3.5 text-nv-accent" />}
                      {entry.group === 'SECTOR' && <Compass className="w-3.5 h-3.5 text-nv-positive" />}
                      {entry.group === 'MUTUAL FUND' && <PieChart className="w-3.5 h-3.5 text-nv-info" />}
                      {entry.group === 'COMMAND' && <FileText className="w-3.5 h-3.5 text-nv-ink-muted" />}
                    </span>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-[13px] font-semibold text-nv-ink truncate">
                          {entry.title}
                        </span>
                        <span className="text-[11px] font-mono text-nv-ink-subtle uppercase tracking-wider">
                          {entry.group}
                        </span>
                      </div>
                      <div className="text-[11px] text-nv-ink-muted truncate">{entry.subtitle}</div>
                    </div>
                  </div>

                  <div className="flex items-center gap-2.5 shrink-0">
                    {entry.grade && <GradeBadge grade={entry.grade} />}
                    {entry.rightText && (
                      <span className={`num text-xs font-medium ${entry.rightColor ?? 'text-nv-ink'}`}>
                        {entry.rightText}
                      </span>
                    )}
                    <ArrowRight className="w-3.5 h-3.5 text-nv-ink-subtle" />
                  </div>
                </button>
              );
            })
          )}
        </div>

        {/* Footer Hints */}
        <div className="px-4 py-2 bg-nv-chrome border-t border-nv-border flex items-center justify-between text-[11px] text-nv-ink-subtle">
          <span>Use ↑↓ to navigate · Enter to select · Esc to close</span>
          <span className="num">{entries.length} matches</span>
        </div>
      </div>
    </div>
  );
};
