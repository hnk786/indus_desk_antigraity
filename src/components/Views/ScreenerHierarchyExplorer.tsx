import React, { useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  ChevronUp,
  FolderTree,
  Layers,
  LayoutGrid,
  Search,
  X,
} from 'lucide-react';
import { ResponsiveContainer, Tooltip, Treemap } from 'recharts';
import {
  computeWeightedVgmScore,
  createDefaultVgmFilterState,
  extractStockVgmFactors,
  hasActiveVgmFilters,
  isDefaultVgmWeights,
  matchesVgmFilters,
} from '../../../server/engines/vgmEngine';
import { isNiftyFnoTicker } from '../../data/nseUniverses';
import type {
  StockRecord,
  VgmFactorFilterState,
  VgmFactorScores,
  VgmWeights,
} from '../../types/market';
import { formatInr, formatInrCr, formatSignedPct } from '../../utils/analytics';
import {
  buildScreenerHierarchyTree,
  formatPiotroskiScore,
  getStockPiotroskiScore,
  type ScreenerGroupNode,
  type ScreenerIndustryNode,
  type ScreenerSectorNode,
} from '../../utils/stockDisplay';
import { GradeBadge } from '../ui/Badges';

interface ScreenerHierarchyExplorerProps {
  stocks: StockRecord[];
  initialSector?: string;
  vgmFilterState?: VgmFactorFilterState;
  onInspectStock: (ticker: string) => void;
  onSelectSector?: (sectorName: string) => void;
}

type TreeSortMode =
  | 'weightedVgm'
  | 'compositeVgm'
  | 'vScore'
  | 'gScore'
  | 'mScore'
  | 'mcap'
  | 'change1m'
  | 'count'
  | 'alpha';

function formatScore(val: number | null): string {
  return val === null ? '—' : val.toFixed(1);
}

function scoreToneClass(val: number | null): string {
  if (val === null) return 'text-nv-ink-subtle';
  if (val >= 75) return 'text-nv-positive';
  if (val >= 55) return 'text-nv-ink';
  if (val >= 40) return 'text-nv-ink-muted';
  return 'text-nv-negative';
}

function getNodeSortValue(
  node: {
    name: string;
    totalMarketCapCr: number;
    avg1mPct: number;
    stockCount: number;
    vgm: VgmFactorScores;
  },
  mode: TreeSortMode,
  weights: VgmWeights
): number {
  switch (mode) {
    case 'weightedVgm':
      return computeWeightedVgmScore(node.vgm, weights) ?? -1;
    case 'compositeVgm':
      return node.vgm.compositeVgm ?? -1;
    case 'vScore':
      return node.vgm.vScore ?? -1;
    case 'gScore':
      return node.vgm.gScore ?? -1;
    case 'mScore':
      return node.vgm.mScore ?? -1;
    case 'change1m':
      return node.avg1mPct;
    case 'count':
      return node.stockCount;
    case 'mcap':
    default:
      return node.totalMarketCapCr;
  }
}

function sortNodes<
  T extends {
    name: string;
    totalMarketCapCr: number;
    avg1mPct: number;
    stockCount: number;
    vgm: VgmFactorScores;
  },
>(nodes: T[], mode: TreeSortMode, weights: VgmWeights): T[] {
  const copy = [...nodes];
  if (mode === 'alpha') {
    return copy.sort((a, b) => a.name.localeCompare(b.name));
  }
  return copy.sort(
    (a, b) =>
      getNodeSortValue(b, mode, weights) - getNodeSortValue(a, mode, weights) ||
      b.totalMarketCapCr - a.totalMarketCapCr ||
      a.name.localeCompare(b.name)
  );
}

function sortStocksByMode(
  items: StockRecord[],
  mode: TreeSortMode,
  weights: VgmWeights
): StockRecord[] {
  const copy = [...items];
  return copy.sort((a, b) => {
    if (mode === 'alpha') return a.ticker.localeCompare(b.ticker);
    if (mode === 'mcap' || mode === 'count') {
      return b.marketCapCr - a.marketCapCr || a.ticker.localeCompare(b.ticker);
    }
    if (mode === 'change1m') {
      return b.change1mPct - a.change1mPct || b.marketCapCr - a.marketCapCr;
    }
    const fa = extractStockVgmFactors(a);
    const fb = extractStockVgmFactors(b);
    const va =
      mode === 'weightedVgm'
        ? computeWeightedVgmScore(fa, weights) ?? -1
        : mode === 'compositeVgm'
        ? fa.compositeVgm ?? -1
        : mode === 'vScore'
        ? fa.vScore ?? -1
        : mode === 'gScore'
        ? fa.gScore ?? -1
        : fa.mScore ?? -1;
    const vb =
      mode === 'weightedVgm'
        ? computeWeightedVgmScore(fb, weights) ?? -1
        : mode === 'compositeVgm'
        ? fb.compositeVgm ?? -1
        : mode === 'vScore'
        ? fb.vScore ?? -1
        : mode === 'gScore'
        ? fb.gScore ?? -1
        : fb.mScore ?? -1;
    return vb - va || b.marketCapCr - a.marketCapCr;
  });
}

interface FilteredIndustryNode extends ScreenerIndustryNode {
  directMatch: boolean;
  totalStockCount: number;
}

interface FilteredGroupNode extends Omit<ScreenerGroupNode, 'industries'> {
  directMatch: boolean;
  industries: FilteredIndustryNode[];
}

interface FilteredSectorNode extends Omit<ScreenerSectorNode, 'groups'> {
  directMatch: boolean;
  groups: FilteredGroupNode[];
}

export const ScreenerHierarchyExplorer: React.FC<ScreenerHierarchyExplorerProps> = ({
  stocks,
  initialSector,
  vgmFilterState,
  onInspectStock,
  onSelectSector,
}) => {
  const activeVgmState = useMemo(
    () => vgmFilterState ?? createDefaultVgmFilterState(),
    [vgmFilterState]
  );
  const [fnoOnly, setFnoOnly] = useState(false);
  const fullTree = useMemo(
    () => buildScreenerHierarchyTree(fnoOnly ? stocks.filter((s) => isNiftyFnoTicker(s.ticker)) : stocks),
    [stocks, fnoOnly]
  );
  const [searchQuery, setSearchQuery] = useState('');
  const [sortMode, setSortMode] = useState<TreeSortMode>('weightedVgm');
  const [showTreemap, setShowTreemap] = useState(true);
  const [treemapMetric, setTreemapMetric] = useState<'vgm' | 'change1m'>('vgm');
  const [treemapSectorScope, setTreemapSectorScope] = useState<string>('ALL');

  const isCustomWeights = !isDefaultVgmWeights(activeVgmState.weights);
  const vgmFiltersActive = hasActiveVgmFilters(activeVgmState);

  // Pre-expand the first (or initialSector) Sector -> Group -> Industry so all 4 tiers are immediately visible
  const [expandedSectors, setExpandedSectors] = useState<Set<string>>(() => {
    const first =
      fullTree.sectors.find((s) => s.name === initialSector) ?? fullTree.sectors[0];
    return first ? new Set([first.id]) : new Set();
  });

  const [expandedGroups, setExpandedGroups] = useState<Set<string>>(() => {
    const firstSec =
      fullTree.sectors.find((s) => s.name === initialSector) ?? fullTree.sectors[0];
    const firstGrp = firstSec?.groups[0];
    return firstGrp ? new Set([firstGrp.id]) : new Set();
  });

  const [expandedIndustries, setExpandedIndustries] = useState<Set<string>>(() => {
    const firstSec =
      fullTree.sectors.find((s) => s.name === initialSector) ?? fullTree.sectors[0];
    const firstInd = firstSec?.groups[0]?.industries[0];
    return firstInd ? new Set([firstInd.id]) : new Set();
  });

  React.useEffect(() => {
    if (!initialSector) return;
    const match = fullTree.sectors.find((s) => s.name === initialSector);
    if (!match) return;
    setExpandedSectors(new Set([match.id]));
    if (match.groups[0]) {
      setExpandedGroups(new Set([match.groups[0].id]));
      if (match.groups[0].industries[0]) {
        setExpandedIndustries(new Set([match.groups[0].industries[0].id]));
      }
    }
  }, [initialSector, fullTree.sectors]);

  // If dataset arrives asynchronously after mount, auto-open top Sector > Group > Industry once
  React.useEffect(() => {
    if (fullTree.sectors.length === 0) return;
    setExpandedSectors((prev) => {
      if (prev.size > 0) return prev;
      const first =
        fullTree.sectors.find((s) => s.name === initialSector) ?? fullTree.sectors[0];
      return first ? new Set([first.id]) : prev;
    });
    setExpandedGroups((prev) => {
      if (prev.size > 0) return prev;
      const firstSec =
        fullTree.sectors.find((s) => s.name === initialSector) ?? fullTree.sectors[0];
      return firstSec?.groups[0] ? new Set([firstSec.groups[0].id]) : prev;
    });
    setExpandedIndustries((prev) => {
      if (prev.size > 0) return prev;
      const firstSec =
        fullTree.sectors.find((s) => s.name === initialSector) ?? fullTree.sectors[0];
      const firstInd = firstSec?.groups[0]?.industries[0];
      return firstInd ? new Set([firstInd.id]) : prev;
    });
  }, [fullTree.sectors, initialSector]);

  const query = searchQuery.trim().toLowerCase();

  const visibleSectors = useMemo<FilteredSectorNode[]>(() => {
    const weights = activeVgmState.weights;
    const sortedSectors = sortNodes(fullTree.sectors, sortMode, weights);
    const out: FilteredSectorNode[] = [];

    for (const sec of sortedSectors) {
      const secTextMatch =
        !query ||
        sec.name.toLowerCase().includes(query) ||
        sec.macroSector.toLowerCase().includes(query);
      const secWtd = computeWeightedVgmScore(sec.vgm, weights);
      const secVgmMatch = matchesVgmFilters(sec.vgm, secWtd, activeVgmState);

      const sortedGroups = sortNodes(sec.groups, sortMode, weights);
      const keptGroups: FilteredGroupNode[] = [];

      for (const grp of sortedGroups) {
        const grpTextMatch = secTextMatch || grp.name.toLowerCase().includes(query);
        const grpWtd = computeWeightedVgmScore(grp.vgm, weights);
        const grpVgmMatch = matchesVgmFilters(grp.vgm, grpWtd, activeVgmState);

        const sortedIndustries = sortNodes(grp.industries, sortMode, weights);
        const keptIndustries: FilteredIndustryNode[] = [];

        for (const ind of sortedIndustries) {
          const indTextMatch = grpTextMatch || ind.name.toLowerCase().includes(query);
          const indWtd = computeWeightedVgmScore(ind.vgm, weights);
          const indVgmMatch = matchesVgmFilters(ind.vgm, indWtd, activeVgmState);

          const sortedStocks = sortStocksByMode(ind.stocks, sortMode, weights);
          const matchedStocks = sortedStocks.filter((st) => {
            const textOk =
              indTextMatch ||
              st.ticker.toLowerCase().includes(query) ||
              st.name.toLowerCase().includes(query);
            if (!textOk) return false;
            if (!vgmFiltersActive) return true;
            const stFactors = extractStockVgmFactors(st);
            const stWtd = computeWeightedVgmScore(stFactors, weights);
            return matchesVgmFilters(stFactors, stWtd, activeVgmState);
          });

          const includeIndustry = vgmFiltersActive
            ? (indTextMatch && indVgmMatch) || matchedStocks.length > 0
            : indTextMatch || matchedStocks.length > 0;

          if (includeIndustry) {
            keptIndustries.push({
              ...ind,
              directMatch: indVgmMatch,
              totalStockCount: ind.stockCount,
              stocks:
                matchedStocks.length > 0 || vgmFiltersActive || Boolean(query)
                  ? matchedStocks
                  : sortedStocks,
              stockCount:
                matchedStocks.length > 0 || vgmFiltersActive || Boolean(query)
                  ? matchedStocks.length
                  : sortedStocks.length,
            });
          }
        }

        const includeGroup = vgmFiltersActive
          ? (grpTextMatch && grpVgmMatch) || keptIndustries.length > 0
          : grpTextMatch || keptIndustries.length > 0;

        if (includeGroup) {
          keptGroups.push({
            ...grp,
            directMatch: grpVgmMatch,
            industries: keptIndustries,
            industryCount: keptIndustries.length,
            stockCount: keptIndustries.reduce((sum, i) => sum + i.stockCount, 0),
          });
        }
      }

      const includeSector = vgmFiltersActive
        ? (secTextMatch && secVgmMatch) || keptGroups.length > 0
        : secTextMatch || keptGroups.length > 0;

      if (includeSector) {
        out.push({
          ...sec,
          directMatch: secVgmMatch,
          groups: keptGroups,
          groupCount: keptGroups.length,
          industryCount: keptGroups.reduce((sum, g) => sum + g.industryCount, 0),
          stockCount: keptGroups.reduce((sum, g) => sum + g.stockCount, 0),
        });
      }
    }

    return out;
  }, [fullTree.sectors, query, sortMode, activeVgmState, vgmFiltersActive]);

  const toggleSector = (sec: FilteredSectorNode) => {
    setExpandedSectors((prev) => {
      const next = new Set(prev);
      if (next.has(sec.id)) next.delete(sec.id);
      else next.add(sec.id);
      return next;
    });
    if (onSelectSector) onSelectSector(sec.name);
  };

  const toggleGroup = (grpId: string) => {
    setExpandedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(grpId)) next.delete(grpId);
      else next.add(grpId);
      return next;
    });
  };

  const toggleIndustry = (indId: string) => {
    setExpandedIndustries((prev) => {
      const next = new Set(prev);
      if (next.has(indId)) next.delete(indId);
      else next.add(indId);
      return next;
    });
  };

  const expandAllSectors = () => {
    setExpandedSectors(new Set(visibleSectors.map((s) => s.id)));
  };

  const collapseAll = () => {
    setExpandedSectors(new Set());
    setExpandedGroups(new Set());
    setExpandedIndustries(new Set());
  };

  const activeTreemapSector = useMemo(
    () =>
      treemapSectorScope === 'ALL'
        ? null
        : visibleSectors.find((s) => s.name === treemapSectorScope) ?? null,
    [treemapSectorScope, visibleSectors]
  );

  const treemapData = useMemo(() => {
    const weights = activeVgmState.weights;
    if (activeTreemapSector) {
      return activeTreemapSector.groups
        .map((grp) => {
          const wtd = computeWeightedVgmScore(grp.vgm, weights);
          const sizeVal =
            grp.totalMarketCapCr > 0
              ? Math.round(grp.totalMarketCapCr)
              : Math.max(1, grp.stockCount * 1000);
          return {
            name: grp.name,
            id: grp.id,
            level: 'GROUP' as const,
            size: sizeVal,
            marketCapCr: grp.totalMarketCapCr,
            stockCount: grp.stockCount,
            wtdVgm: wtd,
            vScore: grp.vgm.vScore,
            gScore: grp.vgm.gScore,
            mScore: grp.vgm.mScore,
            avg1mPct: grp.avg1mPct,
            breadth200Pct: grp.breadth200Pct,
          };
        })
        .filter((d) => d.size > 0)
        .sort((a, b) => b.size - a.size);
    }

    return visibleSectors
      .map((sec) => {
        const wtd = computeWeightedVgmScore(sec.vgm, weights);
        const sizeVal =
          sec.totalMarketCapCr > 0
            ? Math.round(sec.totalMarketCapCr)
            : Math.max(1, sec.stockCount * 1000);
        return {
          name: sec.name,
          id: sec.id,
          level: 'SECTOR' as const,
          size: sizeVal,
          marketCapCr: sec.totalMarketCapCr,
          stockCount: sec.stockCount,
          wtdVgm: wtd,
          vScore: sec.vgm.vScore,
          gScore: sec.vgm.gScore,
          mScore: sec.vgm.mScore,
          avg1mPct: sec.avg1mPct,
          breadth200Pct: sec.breadth200Pct,
        };
      })
      .filter((d) => d.size > 0)
      .sort((a, b) => b.size - a.size);
  }, [activeTreemapSector, visibleSectors, activeVgmState.weights]);

  const treemapTotalCap = useMemo(
    () => treemapData.reduce((acc, item) => acc + item.marketCapCr, 0),
    [treemapData]
  );

  const getTreemapTileColor = (wtdVgm: number | null, avg1mPct: number) => {
    if (treemapMetric === 'change1m') {
      if (avg1mPct >= 5) return '#047857';
      if (avg1mPct >= 1) return '#10B981';
      if (avg1mPct >= 0) return '#0D9488';
      if (avg1mPct > -4) return '#DC2626';
      return '#991B1B';
    }
    if (wtdVgm === null) return '#334155';
    if (wtdVgm >= 72) return '#047857';
    if (wtdVgm >= 60) return '#0D9488';
    if (wtdVgm >= 50) return '#B45309';
    if (wtdVgm >= 40) return '#C2410C';
    return '#B91C1C';
  };

  const handleTreemapClick = (node: {
    id?: string;
    name?: string;
    level?: 'SECTOR' | 'GROUP';
  }) => {
    if (!node?.name || !node?.id) return;
    if (node.level === 'SECTOR') {
      const sec = visibleSectors.find((s) => s.id === node.id);
      if (sec) {
        setTreemapSectorScope(sec.name);
        setExpandedSectors((prev) => new Set(prev).add(sec.id));
        if (onSelectSector) onSelectSector(sec.name);
      }
    } else if (node.level === 'GROUP') {
      setExpandedGroups((prev) => new Set(prev).add(node.id!));
    }
  };

  const renderVgmMetricCells = (vgm: VgmFactorScores, isStockRow = false) => {
    const weighted = computeWeightedVgmScore(vgm, activeVgmState.weights);
    const delta =
      weighted !== null && vgm.compositeVgm !== null
        ? Math.round((weighted - vgm.compositeVgm) * 10) / 10
        : 0;
    const textSize = isStockRow ? 'text-[11px]' : 'text-[11px]';

    return (
      <>
        <div
          className={`hidden md:block col-span-1 text-right font-mono tabular-nums ${textSize} ${scoreToneClass(
            vgm.vScore
          )}`}
          title={`Valuation (V): ${formatScore(vgm.vScore)}`}
        >
          {formatScore(vgm.vScore)}
        </div>
        <div
          className={`hidden md:block col-span-1 text-right font-mono tabular-nums ${textSize} ${scoreToneClass(
            vgm.gScore
          )}`}
          title={`Growth (G): ${formatScore(vgm.gScore)}`}
        >
          {formatScore(vgm.gScore)}
        </div>
        <div
          className={`hidden md:block col-span-1 text-right font-mono tabular-nums ${textSize} ${scoreToneClass(
            vgm.mScore
          )}`}
          title={`Momentum (M): ${formatScore(vgm.mScore)}`}
        >
          {formatScore(vgm.mScore)}
        </div>
        <div
          className={`hidden md:flex col-span-1 items-center justify-end gap-1 font-mono tabular-nums ${textSize} text-nv-ink-2`}
          title="Equal-weighted Composite VGM baseline"
        >
          <span>{formatScore(vgm.compositeVgm)}</span>
          {vgm.vgmGrade && <GradeBadge grade={vgm.vgmGrade} />}
        </div>
        <div
          className={`hidden md:flex col-span-1 items-center justify-end gap-1 font-mono tabular-nums ${textSize} font-semibold ${
            isCustomWeights ? 'text-nv-accent' : 'text-nv-ink'
          }`}
          title={
            isCustomWeights
              ? `Custom Weighted VGM (${delta >= 0 ? '+' : ''}${delta.toFixed(1)} vs equal baseline)`
              : 'Weighted VGM (equal default)'
          }
        >
          <span>{formatScore(weighted)}</span>
          {isCustomWeights && Math.abs(delta) >= 0.5 && (
            <span
              className={`text-[11px] font-normal ${
                delta > 0 ? 'text-nv-positive' : 'text-nv-negative'
              }`}
            >
              {delta > 0 ? `+${delta.toFixed(0)}` : delta.toFixed(0)}
            </span>
          )}
        </div>
      </>
    );
  };

  return (
    <div
      className="bg-nv-surface border border-nv-border rounded-lg overflow-hidden"
      data-testid="screener-hierarchy-explorer"
    >
      {/* Explorer Header & Controls */}
      <div className="px-4 py-3 border-b border-nv-border flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-start gap-2.5">
          <FolderTree className="w-4 h-4 text-nv-accent mt-0.5 shrink-0" />
          <div>
            <h2 className="text-sm font-semibold text-nv-ink font-display">
              Screener.in Market Classification
            </h2>
            <p className="text-[11px] text-nv-ink-muted">
              Sector → Group → Industry → Stocks ·{' '}
              <span className="font-mono tabular-nums text-nv-accent font-medium">
                {visibleSectors.length}/{fullTree.sectorCount} Sectors · {fullTree.groupCount}{' '}
                Groups · {fullTree.industryCount} Industries · {fullTree.totalStocks} Stocks
              </span>
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Live Search Input */}
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-nv-ink-subtle absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Find sector, group, industry, or ticker..."
              aria-label="Filter Screener.in classification tree"
              className="h-7 pl-8 pr-7 w-64 bg-nv-canvas border border-nv-border rounded text-[11px] text-nv-ink placeholder:text-nv-ink-subtle focus:outline-none focus:border-nv-accent"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Clear search"
                className="absolute right-2 top-1/2 -translate-y-1/2 text-nv-ink-subtle hover:text-nv-ink cursor-pointer"
              >
                <X className="w-3 h-3" />
              </button>
            )}
          </div>
          <label
            className={`inline-flex items-center gap-1.5 h-7 px-2 rounded border text-[11px] font-semibold cursor-pointer whitespace-nowrap select-none ${
              fnoOnly
                ? 'bg-nv-accent/15 border-nv-accent/50 text-nv-accent'
                : 'bg-nv-canvas border-nv-border text-nv-ink-2 hover:text-nv-ink'
            }`}
            title="Show F&O eligible stocks only"
          >
            <input
              type="checkbox"
              data-testid="hierarchy-fno-only-checkbox"
              checked={fnoOnly}
              onChange={(e) => setFnoOnly(e.target.checked)}
              className="accent-nv-accent cursor-pointer"
            />
            <span>F&amp;O Only</span>
          </label>

          {/* Sort Mode Selector */}
          <select
            value={sortMode}
            onChange={(e) => setSortMode(e.target.value as TreeSortMode)}
            aria-label="Sort classification tree"
            className="h-7 px-2 bg-nv-canvas border border-nv-border rounded text-[11px] text-nv-ink-2 focus:outline-none focus:border-nv-accent"
          >
            <option value="weightedVgm">Sort: Weighted VGM</option>
            <option value="compositeVgm">Sort: Composite VGM</option>
            <option value="vScore">Sort: Valuation (V)</option>
            <option value="gScore">Sort: Growth (G)</option>
            <option value="mScore">Sort: Momentum (M)</option>
            <option value="mcap">Sort: Market Cap</option>
            <option value="change1m">Sort: 1M Return</option>
            <option value="count">Sort: Stock Count</option>
            <option value="alpha">Sort: A → Z</option>
          </select>

          <button
            type="button"
            onClick={() => setShowTreemap((v) => !v)}
            className={`inline-flex items-center gap-1 h-7 px-2.5 text-[11px] font-medium border rounded cursor-pointer whitespace-nowrap transition-colors ${
              showTreemap
                ? 'bg-nv-accent/15 text-nv-accent border-nv-accent/45'
                : 'text-nv-ink-2 bg-nv-canvas hover:bg-nv-surface-hover border-nv-border'
            }`}
          >
            <LayoutGrid className="w-3.5 h-3.5" />
            <span>Treemap</span>
            {showTreemap ? (
              <ChevronUp className="w-3 h-3" />
            ) : (
              <ChevronDown className="w-3 h-3" />
            )}
          </button>

          <button
            type="button"
            onClick={expandAllSectors}
            className="h-7 px-2.5 text-[11px] text-nv-ink-2 bg-nv-canvas hover:bg-nv-surface-hover border border-nv-border rounded cursor-pointer whitespace-nowrap"
          >
            Expand Sectors
          </button>
          <button
            type="button"
            onClick={collapseAll}
            className="h-7 px-2.5 text-[11px] text-nv-ink-muted hover:text-nv-ink bg-nv-canvas hover:bg-nv-surface-hover border border-nv-border rounded cursor-pointer whitespace-nowrap"
          >
            Collapse All
          </button>
        </div>
      </div>

      {/* Market-Cap & Factor Heatmap Treemap */}
      {showTreemap && treemapData.length > 0 && (
        <div
          className="px-4 py-3 bg-nv-canvas/55 border-b border-nv-border space-y-2.5"
          data-testid="hierarchy-treemap-panel"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2 text-[11px]">
              <span className="font-semibold text-nv-ink">
                Market-Cap Footprint
              </span>
              <span className="text-nv-ink-subtle">·</span>
              <div className="inline-flex items-center gap-1 font-mono text-[11px]">
                <button
                  type="button"
                  onClick={() => setTreemapSectorScope('ALL')}
                  className={`px-1.5 py-0.5 rounded cursor-pointer ${
                    !activeTreemapSector
                      ? 'bg-nv-accent/15 text-nv-accent font-semibold'
                      : 'text-nv-ink-muted hover:text-nv-ink'
                  }`}
                >
                  All Sectors ({visibleSectors.length})
                </button>
                {activeTreemapSector && (
                  <>
                    <span className="text-nv-ink-subtle">›</span>
                    <span className="px-1.5 py-0.5 rounded bg-nv-surface border border-nv-border text-nv-ink font-semibold">
                      {activeTreemapSector.name} ({activeTreemapSector.groups.length} Groups)
                    </span>
                  </>
                )}
              </div>
              <span className="text-[11px] text-nv-ink-subtle hidden sm:inline">
                Click any tile to drill down &amp; expand in tree
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div
                className="inline-flex items-center gap-0.5 bg-nv-surface border border-nv-border rounded p-0.5 text-[11px]"
                role="group"
                aria-label="Treemap color metric"
              >
                <button
                  type="button"
                  onClick={() => setTreemapMetric('vgm')}
                  className={`px-2 py-0.5 rounded cursor-pointer whitespace-nowrap ${
                    treemapMetric === 'vgm'
                      ? 'bg-nv-accent/15 text-nv-accent font-semibold'
                      : 'text-nv-ink-muted hover:text-nv-ink'
                  }`}
                >
                  Color: Wtd VGM
                </button>
                <button
                  type="button"
                  onClick={() => setTreemapMetric('change1m')}
                  className={`px-2 py-0.5 rounded cursor-pointer whitespace-nowrap ${
                    treemapMetric === 'change1m'
                      ? 'bg-nv-accent/15 text-nv-accent font-semibold'
                      : 'text-nv-ink-muted hover:text-nv-ink'
                  }`}
                >
                  Color: 1M Return %
                </button>
              </div>
            </div>
          </div>

          <div className="h-[220px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <Treemap
                data={treemapData}
                dataKey="size"
                nameKey="name"
                isAnimationActive={false}
                content={(props: unknown) => {
                  const p = props as {
                    x?: number;
                    y?: number;
                    width?: number;
                    height?: number;
                    name?: string;
                    wtdVgm?: number | null;
                    avg1mPct?: number;
                    marketCapCr?: number;
                    id?: string;
                    level?: 'SECTOR' | 'GROUP';
                    depth?: number;
                  };
                  if (
                    p.depth === 0 ||
                    p.x === undefined ||
                    p.y === undefined ||
                    !p.width ||
                    !p.height ||
                    p.width <= 2 ||
                    p.height <= 2
                  ) {
                    return <g />;
                  }
                  const fill = getTreemapTileColor(p.wtdVgm ?? null, p.avg1mPct ?? 0);
                  const showTitle = p.width >= 68 && p.height >= 28;
                  const showSub = p.width >= 82 && p.height >= 44;
                  const sharePct =
                    treemapTotalCap > 0 && (p.marketCapCr ?? 0) > 0
                      ? (((p.marketCapCr ?? 0) / treemapTotalCap) * 100).toFixed(1)
                      : null;
                  const metricText =
                    treemapMetric === 'vgm'
                      ? `VGM ${p.wtdVgm !== null && p.wtdVgm !== undefined ? p.wtdVgm.toFixed(0) : '—'}`
                      : formatSignedPct(p.avg1mPct ?? 0, 1);

                  return (
                    <g
                      onClick={() =>
                        handleTreemapClick({ id: p.id, name: p.name, level: p.level })
                      }
                      style={{ cursor: 'pointer' }}
                    >
                      <rect
                        x={p.x}
                        y={p.y}
                        width={p.width}
                        height={p.height}
                        fill={fill}
                        fillOpacity={0.88}
                        stroke="var(--nv-surface)"
                        strokeWidth={1.5}
                        rx={3}
                      />
                      {showTitle && (
                        <text
                          x={p.x + 6}
                          y={p.y + 16}
                          fill="#FFFFFF"
                          fontSize={p.width > 130 ? 11.5 : 10}
                          fontWeight={600}
                          fontFamily="Plus Jakarta Sans, sans-serif"
                        >
                          {(p.name ?? '').length > Math.floor(p.width / 7)
                            ? `${(p.name ?? '').slice(0, Math.max(4, Math.floor(p.width / 7) - 1))}…`
                            : p.name}
                        </text>
                      )}
                      {showSub && (
                        <text
                          x={p.x + 6}
                          y={p.y + 31}
                          fill="rgba(255,255,255,0.88)"
                          fontSize={10}
                          fontFamily="JetBrains Mono, monospace"
                        >
                          {metricText}
                          {sharePct ? ` · ${sharePct}%` : ''}
                        </text>
                      )}
                    </g>
                  );
                }}
              >
                <Tooltip
                  content={({ active, payload }) => {
                    if (!active || !payload || !payload[0]) return null;
                    const item = payload[0].payload as (typeof treemapData)[number] | undefined;
                    if (!item) return null;
                    return (
                      <div
                        className="px-2.5 py-2 rounded-md border shadow-sm text-[11px] font-mono space-y-1"
                        style={{
                          backgroundColor: 'var(--nv-chart-tooltip-bg)',
                          borderColor: 'var(--nv-chart-tooltip-border)',
                          color: 'var(--nv-ink)',
                        }}
                      >
                        <div className="font-sans font-semibold text-nv-ink">
                          {item.name}
                        </div>
                        <div className="text-nv-ink-muted">
                          {item.stockCount} stocks ·{' '}
                          {item.marketCapCr > 0 ? formatInrCr(item.marketCapCr) : '—'}
                        </div>
                        <div className="flex items-center gap-2.5">
                          <span>
                            Wtd VGM:{' '}
                            <strong className="text-nv-accent">
                              {item.wtdVgm !== null ? item.wtdVgm.toFixed(1) : '—'}
                            </strong>
                          </span>
                          <span>
                            1M:{' '}
                            <strong
                              className={
                                item.avg1mPct >= 0 ? 'text-nv-positive' : 'text-nv-negative'
                              }
                            >
                              {formatSignedPct(item.avg1mPct, 1)}
                            </strong>
                          </span>
                          <span>200D: {item.breadth200Pct.toFixed(0)}%</span>
                        </div>
                      </div>
                    );
                  }}
                />
              </Treemap>
            </ResponsiveContainer>
          </div>
        </div>
      )}

      {/* Column Legend */}
      <div className="hidden md:grid grid-cols-12 gap-2 px-4 py-2 bg-nv-chrome border-b border-nv-border text-[11px] font-mono uppercase tracking-wider text-nv-ink-subtle font-medium">
        <div className="col-span-4">Sector › Group › Industry</div>
        <div className="col-span-1 text-right">V</div>
        <div className="col-span-1 text-right">G</div>
        <div className="col-span-1 text-right">M</div>
        <div className="col-span-1 text-right">Comp VGM</div>
        <div className={`col-span-1 text-right ${isCustomWeights ? 'text-nv-accent' : ''}`}>
          Wtd VGM
        </div>
        <div className="col-span-1 text-right">Mkt Cap</div>
        <div className="col-span-1 text-right">1M %</div>
        <div className="col-span-1 text-right">Breadth</div>
      </div>

      {/* Nested 4-Tier Tree */}
      <div className="divide-y divide-nv-border/70">
        {visibleSectors.length === 0 ? (
          <div className="px-4 py-10 text-center text-xs text-nv-ink-muted">
            No sectors, groups, industries, or stocks match the active search and VGM factor filters.
          </div>
        ) : (
          visibleSectors.map((sector) => {
            const isSecOpen = Boolean(query) || vgmFiltersActive || expandedSectors.has(sector.id);
            return (
              <div key={sector.id} className="bg-nv-surface">
                {/* LEVEL 1: SECTOR */}
                <button
                  type="button"
                  onClick={() => toggleSector(sector)}
                  aria-expanded={isSecOpen}
                  className="w-full text-left px-4 py-2.5 grid grid-cols-12 gap-2 items-center hover:bg-nv-surface-hover/90 transition-colors cursor-pointer"
                >
                  <div className="col-span-12 md:col-span-4 flex items-center gap-2 min-w-0">
                    {isSecOpen ? (
                      <ChevronDown className="w-4 h-4 text-nv-accent shrink-0" />
                    ) : (
                      <ChevronRight className="w-4 h-4 text-nv-ink-subtle shrink-0" />
                    )}
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-[13px] font-semibold text-nv-ink truncate">
                          {sector.name}
                        </span>
                        <span className="text-[11px] font-mono text-nv-ink-subtle">Sector</span>
                        {vgmFiltersActive && !sector.directMatch && (
                          <span className="text-[11px] font-mono text-nv-ink-subtle">
                            · via matches
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-nv-ink-subtle font-mono tabular-nums">
                        {sector.groupCount} {sector.groupCount === 1 ? 'Group' : 'Groups'} ·{' '}
                        {sector.industryCount}{' '}
                        {sector.industryCount === 1 ? 'Industry' : 'Industries'} ·{' '}
                        {sector.stockCount} {sector.stockCount === 1 ? 'Stock' : 'Stocks'}
                      </div>
                    </div>
                  </div>

                  {renderVgmMetricCells(sector.vgm)}

                  <div className="hidden md:block col-span-1 text-right font-mono tabular-nums text-[11px] text-nv-ink-2">
                    {sector.totalMarketCapCr > 0 ? formatInrCr(sector.totalMarketCapCr) : '—'}
                  </div>
                  <div
                    className={`hidden md:block col-span-1 text-right font-mono tabular-nums text-[11px] font-semibold ${
                      sector.avg1mPct >= 0 ? 'text-nv-positive' : 'text-nv-negative'
                    }`}
                  >
                    {formatSignedPct(sector.avg1mPct, 1)}
                  </div>
                  <div className="hidden md:block col-span-1 text-right font-mono tabular-nums text-[11px] text-nv-ink-muted">
                    {sector.breadth200Pct.toFixed(0)}%
                  </div>
                </button>

                {/* LEVEL 2: GROUPS IN SECTOR */}
                {isSecOpen && (
                  <div className="bg-nv-canvas/60 border-t border-nv-border/60 divide-y divide-nv-border/40">
                    {sector.groups.map((group) => {
                      const isGrpOpen =
                        Boolean(query) || vgmFiltersActive || expandedGroups.has(group.id);
                      return (
                        <div key={group.id}>
                          <button
                            type="button"
                            onClick={() => toggleGroup(group.id)}
                            aria-expanded={isGrpOpen}
                            className="w-full text-left pl-9 pr-4 py-2 grid grid-cols-12 gap-2 items-center hover:bg-nv-surface-hover transition-colors cursor-pointer"
                          >
                            <div className="col-span-12 md:col-span-4 flex items-center gap-2 min-w-0">
                              {isGrpOpen ? (
                                <ChevronDown className="w-3.5 h-3.5 text-nv-info shrink-0" />
                              ) : (
                                <ChevronRight className="w-3.5 h-3.5 text-nv-ink-subtle shrink-0" />
                              )}
                              <Layers className="w-3.5 h-3.5 text-nv-info/75 shrink-0" />
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  <span className="text-[12px] font-medium text-nv-ink truncate">
                                    {group.name}
                                  </span>
                                  <span className="text-[11px] font-mono text-nv-info">Group</span>
                                  {vgmFiltersActive && !group.directMatch && (
                                    <span className="text-[11px] font-mono text-nv-ink-subtle">
                                      · via matches
                                    </span>
                                  )}
                                </div>
                                <div className="text-[11px] text-nv-ink-subtle font-mono tabular-nums">
                                  {group.industryCount}{' '}
                                  {group.industryCount === 1 ? 'Industry' : 'Industries'} ·{' '}
                                  {group.stockCount}{' '}
                                  {group.stockCount === 1 ? 'Stock' : 'Stocks'}
                                </div>
                              </div>
                            </div>

                            {renderVgmMetricCells(group.vgm)}

                            <div className="hidden md:block col-span-1 text-right font-mono tabular-nums text-[11px] text-nv-ink-muted">
                              {group.totalMarketCapCr > 0
                                ? formatInrCr(group.totalMarketCapCr)
                                : '—'}
                            </div>
                            <div
                              className={`hidden md:block col-span-1 text-right font-mono tabular-nums text-[11px] ${
                                group.avg1mPct >= 0 ? 'text-nv-positive' : 'text-nv-negative'
                              }`}
                            >
                              {formatSignedPct(group.avg1mPct, 1)}
                            </div>
                            <div className="hidden md:block col-span-1 text-right font-mono tabular-nums text-[11px] text-nv-ink-subtle">
                              {group.breadth200Pct.toFixed(0)}%
                            </div>
                          </button>

                          {/* LEVEL 3: INDUSTRIES IN GROUP */}
                          {isGrpOpen && (
                            <div className="bg-nv-chrome/70 border-t border-nv-border/50 divide-y divide-nv-border/35">
                              {group.industries.map((industry) => {
                                const isIndOpen =
                                  Boolean(query) || expandedIndustries.has(industry.id);
                                return (
                                  <div key={industry.id}>
                                    <button
                                      type="button"
                                      onClick={() => toggleIndustry(industry.id)}
                                      aria-expanded={isIndOpen}
                                      className="w-full text-left pl-14 pr-4 py-2 grid grid-cols-12 gap-2 items-center hover:bg-nv-surface-hover transition-colors cursor-pointer"
                                    >
                                      <div className="col-span-12 md:col-span-4 flex items-center gap-2 min-w-0">
                                        {isIndOpen ? (
                                          <ChevronDown className="w-3.5 h-3.5 text-nv-positive shrink-0" />
                                        ) : (
                                          <ChevronRight className="w-3.5 h-3.5 text-nv-ink-subtle shrink-0" />
                                        )}
                                        <span className="text-xs font-medium text-nv-ink-2 truncate">
                                          {industry.name}
                                        </span>
                                        <span className="text-[11px] font-mono text-nv-positive shrink-0">
                                          Industry ·{' '}
                                          {vgmFiltersActive &&
                                          industry.stockCount !== industry.totalStockCount
                                            ? `${industry.stockCount}/${industry.totalStockCount}`
                                            : industry.stockCount}
                                        </span>
                                      </div>

                                      {renderVgmMetricCells(industry.vgm)}

                                      <div className="hidden md:block col-span-1 text-right font-mono tabular-nums text-[11px] text-nv-ink-muted">
                                        {industry.totalMarketCapCr > 0
                                          ? formatInrCr(industry.totalMarketCapCr)
                                          : '—'}
                                      </div>
                                      <div
                                        className={`hidden md:block col-span-1 text-right font-mono tabular-nums text-[11px] ${
                                          industry.avg1mPct >= 0
                                            ? 'text-nv-positive'
                                            : 'text-nv-negative'
                                        }`}
                                      >
                                        {formatSignedPct(industry.avg1mPct, 1)}
                                      </div>
                                      <div className="hidden md:block col-span-1 text-right font-mono tabular-nums text-[11px] text-nv-ink-subtle">
                                        {industry.breadth200Pct.toFixed(0)}%
                                      </div>
                                    </button>

                                    {/* LEVEL 4: STOCKS IN INDUSTRY */}
                                    {isIndOpen && (
                                      <div className="pl-16 pr-4 py-2 bg-nv-canvas border-t border-nv-border/40 overflow-x-auto">
                                        {industry.stocks.length === 0 ? (
                                          <div className="py-3 text-[11px] text-nv-ink-muted">
                                            Industry matches aggregate VGM criteria, but no individual stocks in this industry meet all active factor bounds.
                                          </div>
                                        ) : (
                                          <table className="w-full text-[11px] border-collapse">
                                            <thead>
                                              <tr className="text-[11px] font-mono uppercase tracking-wider text-nv-ink-subtle border-b border-nv-border/70">
                                                <th className="text-left py-1.5 pr-3 font-medium">
                                                  Stock ({industry.stocks.length})
                                                </th>
                                                <th className="text-right py-1.5 px-2 font-medium">
                                                  V
                                                </th>
                                                <th className="text-right py-1.5 px-2 font-medium">
                                                  G
                                                </th>
                                                <th className="text-right py-1.5 px-2 font-medium">
                                                  M
                                                </th>
                                                <th className="text-right py-1.5 px-2 font-medium">
                                                  Comp VGM
                                                </th>
                                                <th
                                                  className={`text-right py-1.5 px-2 font-medium ${
                                                    isCustomWeights ? 'text-nv-accent' : ''
                                                  }`}
                                                >
                                                  Wtd VGM
                                                </th>
                                                <th className="text-right py-1.5 px-2 font-medium">
                                                  CMP
                                                </th>
                                                <th className="text-right py-1.5 px-2 font-medium">
                                                  1M %
                                                </th>
                                                <th className="text-right py-1.5 px-2 font-medium">
                                                  P/E
                                                </th>
                                                <th className="text-right py-1.5 pl-2 font-medium">
                                                  F-Score
                                                </th>
                                              </tr>
                                            </thead>
                                            <tbody className="divide-y divide-nv-border/35">
                                              {industry.stocks.map((st) => {
                                                const fScore = getStockPiotroskiScore(st);
                                                const stFactors = extractStockVgmFactors(st);
                                                const stWeighted = computeWeightedVgmScore(
                                                  stFactors,
                                                  activeVgmState.weights
                                                );
                                                return (
                                                  <tr
                                                    key={st.ticker}
                                                    onClick={() => onInspectStock(st.ticker)}
                                                    className="hover:bg-nv-surface-hover transition-colors cursor-pointer"
                                                  >
                                                    <td className="py-1.5 pr-3">
                                                      <span className="font-mono font-semibold text-nv-ink hover:text-nv-accent">
                                                        {st.ticker}
                                                      </span>
                                                      <span className="ml-2 text-nv-ink-muted">
                                                        {st.name}
                                                      </span>
                                                    </td>
                                                    <td
                                                      className={`font-mono tabular-nums text-right py-1.5 px-2 ${scoreToneClass(
                                                        stFactors.vScore
                                                      )}`}
                                                    >
                                                      {formatScore(stFactors.vScore)}
                                                    </td>
                                                    <td
                                                      className={`font-mono tabular-nums text-right py-1.5 px-2 ${scoreToneClass(
                                                        stFactors.gScore
                                                      )}`}
                                                    >
                                                      {formatScore(stFactors.gScore)}
                                                    </td>
                                                    <td
                                                      className={`font-mono tabular-nums text-right py-1.5 px-2 ${scoreToneClass(
                                                        stFactors.mScore
                                                      )}`}
                                                    >
                                                      {formatScore(stFactors.mScore)}
                                                    </td>
                                                    <td className="font-mono tabular-nums text-right py-1.5 px-2 whitespace-nowrap">
                                                      <span className="inline-flex items-center gap-1 text-nv-ink-2">
                                                        {formatScore(stFactors.compositeVgm)}
                                                        {stFactors.vgmGrade && (
                                                          <GradeBadge grade={stFactors.vgmGrade} />
                                                        )}
                                                      </span>
                                                    </td>
                                                    <td
                                                      className={`font-mono tabular-nums text-right py-1.5 px-2 font-semibold whitespace-nowrap ${
                                                        isCustomWeights
                                                          ? 'text-nv-accent'
                                                          : 'text-nv-ink'
                                                      }`}
                                                    >
                                                      {formatScore(stWeighted)}
                                                    </td>
                                                    <td className="font-mono tabular-nums text-right py-1.5 px-2 font-semibold text-nv-ink whitespace-nowrap">
                                                      {formatInr(st.cmp)}
                                                    </td>
                                                    <td
                                                      className={`font-mono tabular-nums text-right py-1.5 px-2 whitespace-nowrap ${
                                                        st.change1mPct >= 0
                                                          ? 'text-nv-positive'
                                                          : 'text-nv-negative'
                                                      }`}
                                                    >
                                                      {formatSignedPct(st.change1mPct, 1)}
                                                    </td>
                                                    <td className="font-mono tabular-nums text-right py-1.5 px-2 text-nv-ink-2 whitespace-nowrap">
                                                      {st.fwdPe > 0 ? `${st.fwdPe.toFixed(1)}x` : '—'}
                                                    </td>
                                                    <td className="font-mono tabular-nums text-right py-1.5 pl-2 text-nv-ink-muted whitespace-nowrap">
                                                      {formatPiotroskiScore(fScore)}
                                                    </td>
                                                  </tr>
                                                );
                                              })}
                                            </tbody>
                                          </table>
                                        )}
                                      </div>
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
};
