import React, { useEffect, useMemo, useState } from 'react';
import { CandlestickChart, ExternalLink, Printer, Search } from 'lucide-react';
import {
  Area,
  AreaChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  computeDerivativesPositioningPulse,
  computeMarketBreadthInternals,
  type NseOptionChainPulse,
} from '../../../server/engines/breadthAndDerivativesEngine';
import { extractStockVgmFactors } from '../../../server/engines/vgmEngine';
import { getStockCommodityFxExposure } from '../../data/commodityFxExposureMap';
import { isNiftyFnoTicker } from '../../data/nseUniverses';
import type { Grade, MarketDataset, NavSectionId, StockRecord } from '../../types/market';
import { computeFlowSummary, computeSectorRankings, formatInr, formatInrCr } from '../../utils/analytics';
import { computeFnoScannerUniverse } from '../../utils/fnoScannerEngine';
import { computeUniverseStageAnalyses } from '../../utils/stageAnalysisEngine';
import { getDisplaySector } from '../../utils/stockDisplay';
import { openPrintableTearsheet } from '../../utils/tearsheetExport';

interface TerminalMorningBriefingProps {
  dataset: MarketDataset;
  onInspectStock: (ticker: string) => void;
  onOpenChart?: (ticker: string) => void;
  onNavigate: (section: NavSectionId) => void;
  onSelectSector: (sector: string) => void;
}

type CenterMode =
  | 'VGM'
  | 'S2_LONG'
  | 'S4_SHORT'
  | 'LONG'
  | 'SHORT'
  | 'GAINERS'
  | 'LOSERS'
  | 'DELIVERY';

type SortCol = 'VGM' | 'CMP' | 'CHG1D' | 'PE' | 'ROE' | 'DELIV';
type InspectorTab = 'SNAP' | 'CHART' | 'FUND' | 'MACRO';

export const TerminalMorningBriefing: React.FC<TerminalMorningBriefingProps> = ({
  dataset,
  onInspectStock,
  onOpenChart,
  onNavigate,
  onSelectSector,
}) => {
  const [centerMode, setCenterMode] = useState<CenterMode>('VGM');
  const [gradeFilter, setGradeFilter] = useState<'ALL' | Grade>('ALL');
  const [fnoOnly, setFnoOnly] = useState(false);
  const [query, setQuery] = useState('');
  const [sortCol, setSortCol] = useState<SortCol>('VGM');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [sectorMetric, setSectorMetric] = useState<'1M' | '1D'>('1M');
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>('SNAP');
  const [selectedTicker, setSelectedTicker] = useState<string>(
    () => dataset.stocks[0]?.ticker ?? 'RELIANCE'
  );
  const [optionChain, setOptionChain] = useState<{
    nifty: NseOptionChainPulse | null;
    bankNifty: NseOptionChainPulse | null;
  }>({ nifty: null, bankNifty: null });

  useEffect(() => {
    const ctrl = new AbortController();
    void fetch('/api/market-breadth', { signal: ctrl.signal })
      .then(async (r) =>
        r.ok
          ? ((await r.json()) as {
              optionChain?: {
                nifty?: NseOptionChainPulse | null;
                bankNifty?: NseOptionChainPulse | null;
              };
            })
          : null
      )
      .then((json) => {
        if (json?.optionChain) {
          setOptionChain({
            nifty: json.optionChain.nifty ?? null,
            bankNifty: json.optionChain.bankNifty ?? null,
          });
        }
      })
      .catch(() => {});
    return () => ctrl.abort();
  }, []);

  const breadth = useMemo(() => computeMarketBreadthInternals(dataset.stocks), [dataset.stocks]);
  const derivPulse = useMemo(
    () => (dataset.fiiDiiFlows.length > 0 ? computeDerivativesPositioningPulse(dataset.fiiDiiFlows) : null),
    [dataset.fiiDiiFlows]
  );
  const flowSummary = useMemo(() => computeFlowSummary(dataset.fiiDiiFlows), [dataset.fiiDiiFlows]);
  const sectors = useMemo(() => computeSectorRankings(dataset.stocks), [dataset.stocks]);
  const sortedSectors = useMemo(
    () =>
      [...sectors].sort((a, b) =>
        sectorMetric === '1M' ? b.change1mPct - a.change1mPct : b.change1dPct - a.change1dPct
      ),
    [sectors, sectorMetric]
  );

  const stageAnalyses = useMemo(() => {
    const sectorQuadMap = new Map(sectors.map((s) => [s.sector, s.quadrant]));
    return computeUniverseStageAnalyses(dataset.stocks, {
      sectorQuadrantBySector: sectorQuadMap,
      disclosures: dataset.reg30Disclosures,
    });
  }, [dataset.stocks, sectors, dataset.reg30Disclosures]);

  const fnoScanner = useMemo(
    () => computeFnoScannerUniverse(dataset.stocks, stageAnalyses, dataset.tape),
    [dataset.stocks, stageAnalyses, dataset.tape]
  );

  const stockMap = useMemo(
    () => new Map(dataset.stocks.map((s) => [s.ticker.toUpperCase(), s])),
    [dataset.stocks]
  );

  const centerRows: StockRecord[] = useMemo(() => {
    const q = query.trim().toLowerCase();
    let pool: StockRecord[];
    if (centerMode === 'S2_LONG') {
      pool = fnoScanner.rows
        .filter((r) => r.buildup === 'LONG_BUILDUP' && r.stage.startsWith('STAGE_2'))
        .map((r) => stockMap.get(r.ticker.toUpperCase()))
        .filter((s): s is StockRecord => Boolean(s));
    } else if (centerMode === 'S4_SHORT') {
      pool = fnoScanner.rows
        .filter((r) => r.buildup === 'SHORT_BUILDUP' && r.stage.startsWith('STAGE_4'))
        .map((r) => stockMap.get(r.ticker.toUpperCase()))
        .filter((s): s is StockRecord => Boolean(s));
    } else if (centerMode === 'LONG') {
      pool = fnoScanner.rows
        .filter((r) => r.buildup === 'LONG_BUILDUP')
        .map((r) => stockMap.get(r.ticker.toUpperCase()))
        .filter((s): s is StockRecord => Boolean(s));
    } else if (centerMode === 'SHORT') {
      pool = fnoScanner.rows
        .filter((r) => r.buildup === 'SHORT_BUILDUP')
        .map((r) => stockMap.get(r.ticker.toUpperCase()))
        .filter((s): s is StockRecord => Boolean(s));
    } else {
      pool = dataset.stocks;
    }

    const filtered = pool.filter((s) => {
      if (fnoOnly && !isNiftyFnoTicker(s.ticker)) return false;
      if (gradeFilter !== 'ALL' && s.vgmGrade !== gradeFilter) return false;
      if (
        q &&
        !s.ticker.toLowerCase().includes(q) &&
        !s.name.toLowerCase().includes(q) &&
        !getDisplaySector(s).toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });

    const getVal = (s: StockRecord): number => {
      if (sortCol === 'CMP') return s.cmp;
      if (sortCol === 'CHG1D') return s.change1dPct;
      if (sortCol === 'PE') return s.fwdPe > 0 ? s.fwdPe : 9999;
      if (sortCol === 'ROE') return s.roePct;
      if (sortCol === 'DELIV') return s.deliveryPct;
      return s.vgmScore ?? 0;
    };

    const sorted = [...filtered].sort((a, b) =>
      sortDir === 'desc' ? getVal(b) - getVal(a) : getVal(a) - getVal(b)
    );
    return sorted.slice(0, 40);
  }, [dataset.stocks, centerMode, fnoOnly, gradeFilter, query, sortCol, sortDir, fnoScanner.rows, stockMap]);

  const inspectedStock =
    stockMap.get(selectedTicker.toUpperCase()) ?? centerRows[0] ?? dataset.stocks[0] ?? null;

  // ArrowUp / ArrowDown row navigation inside Center Monitor
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;
      if (centerRows.length === 0) return;
      e.preventDefault();
      const idx = centerRows.findIndex((r) => r.ticker === inspectedStock?.ticker);
      const nextIdx =
        e.key === 'ArrowDown'
          ? Math.min(centerRows.length - 1, idx + 1)
          : Math.max(0, idx <= 0 ? 0 : idx - 1);
      setSelectedTicker(centerRows[nextIdx].ticker);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [centerRows, inspectedStock?.ticker]);

  const handleSortClick = (col: SortCol) => {
    if (sortCol === col) {
      setSortDir((d) => (d === 'desc' ? 'asc' : 'desc'));
    } else {
      setSortCol(col);
      setSortDir(col === 'PE' ? 'asc' : 'desc');
    }
  };

  const handleModeSwitch = (m: CenterMode) => {
    setCenterMode(m);
    if (m === 'GAINERS') {
      setSortCol('CHG1D');
      setSortDir('desc');
    } else if (m === 'LOSERS') {
      setSortCol('CHG1D');
      setSortDir('asc');
    } else if (m === 'DELIVERY') {
      setSortCol('DELIV');
      setSortDir('desc');
    } else {
      setSortCol('VGM');
      setSortDir('desc');
    }
  };

  const fnoSum = fnoScanner.summary;

  return (
    <div
      data-testid="terminal-morning-briefing"
      className="grid grid-cols-1 xl:grid-cols-12 gap-2 items-start"
    >
      {/* LEFT PANE (3 cols): Macro Tape, Breadth + PCR, 4-Quad & Sectors */}
      <div className="xl:col-span-3 space-y-2 min-w-0">
        {/* Index Quote Grid */}
        <div className="bg-nv-surface border border-nv-border">
          <div className="px-2.5 py-1.5 border-b border-nv-border bg-nv-chrome flex items-center justify-between">
            <span className="font-mono text-[10px] font-bold uppercase tracking-wider text-nv-primary">
              MACRO &amp; INDICES
            </span>
            <span className="font-mono text-[9.5px] text-nv-ink-subtle">{dataset.asOfDate}</span>
          </div>
          <div className="divide-y divide-nv-border/70">
            {dataset.tape.map((t) => {
              const pos = t.change1dPct >= 0;
              return (
                <div
                  key={t.id}
                  className="px-2.5 py-1 flex items-center justify-between text-[11px] font-mono"
                >
                  <span className="text-nv-ink-2 truncate">{t.symbol}</span>
                  <div className="flex items-center gap-2.5 shrink-0 num">
                    <span className="text-nv-ink font-semibold">
                      {t.lastValue.toLocaleString('en-IN', { maximumFractionDigits: 1 })}
                    </span>
                    <span className={`w-14 text-right ${pos ? 'text-nv-positive' : 'text-nv-negative'}`}>
                      {pos ? '+' : ''}{t.change1dPct.toFixed(2)}%
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Breadth, Flows & Index PCR Matrix */}
        <div className="bg-nv-surface border border-nv-border">
          <div className="px-2.5 py-1.5 border-b border-nv-border bg-nv-chrome flex items-center justify-between">
            <span className="font-mono text-[10px] font-bold uppercase tracking-wider text-nv-primary">
              BREADTH · FLOWS · PCR
            </span>
            <span className="font-mono text-[9.5px] text-nv-ink-subtle">
              A/D {breadth.adRatio}
            </span>
          </div>
          <div className="grid grid-cols-2 divide-x divide-y divide-nv-border/70 text-[10.5px] font-mono">
            <div className="p-2">
              <div className="text-[9px] text-nv-ink-subtle">REGIME</div>
              <div className="font-bold text-nv-ink mt-0.5 truncate">{breadth.regime}</div>
            </div>
            <div className="p-2">
              <div className="text-[9px] text-nv-ink-subtle">&gt;50D / &gt;200D</div>
              <div className="font-bold text-nv-ink mt-0.5 num">
                {breadth.above50DmaPct}% / {breadth.above200DmaPct}%
              </div>
            </div>
            <div className="p-2">
              <div className="text-[9px] text-nv-ink-subtle">FII / DII CASH</div>
              <div className="font-bold mt-0.5 num flex gap-1.5">
                <span className={flowSummary.latestFiiCr >= 0 ? 'text-nv-positive' : 'text-nv-negative'}>
                  {formatInrCr(flowSummary.latestFiiCr)}
                </span>
                <span className="text-nv-ink-subtle">/</span>
                <span className={flowSummary.latestDiiCr >= 0 ? 'text-nv-positive' : 'text-nv-negative'}>
                  {formatInrCr(flowSummary.latestDiiCr)}
                </span>
              </div>
            </div>
            <div className="p-2">
              <div className="text-[9px] text-nv-ink-subtle">FII DERIV</div>
              <div className="font-bold text-nv-ink mt-0.5 truncate">
                {derivPulse ? derivPulse.stance : '—'}
              </div>
            </div>
            <div className="p-2">
              <div className="text-[9px] text-nv-ink-subtle">NIFTY PCR / MP</div>
              <div className="font-bold text-nv-ink mt-0.5 num">
                {optionChain.nifty?.pcrOi != null ? optionChain.nifty.pcrOi.toFixed(2) : '—'}
                {optionChain.nifty?.maxPainStrike != null ? ` · ${optionChain.nifty.maxPainStrike}` : ''}
              </div>
            </div>
            <div className="p-2">
              <div className="text-[9px] text-nv-ink-subtle">BNF PCR / MP</div>
              <div className="font-bold text-nv-ink mt-0.5 num">
                {optionChain.bankNifty?.pcrOi != null ? optionChain.bankNifty.pcrOi.toFixed(2) : '—'}
                {optionChain.bankNifty?.maxPainStrike != null ? ` · ${optionChain.bankNifty.maxPainStrike}` : ''}
              </div>
            </div>
          </div>
        </div>

        {/* Clickable 4-Quadrant F&O Setup Counts */}
        <div className="bg-nv-surface border border-nv-border">
          <div className="px-2.5 py-1.5 border-b border-nv-border bg-nv-chrome flex items-center justify-between">
            <span className="font-mono text-[10px] font-bold uppercase tracking-wider text-nv-primary">
              F&amp;O SETUP QUADRANTS
            </span>
            <button
              type="button"
              onClick={() => onNavigate('options-opstra')}
              className="font-mono text-[9.5px] text-nv-ink-muted hover:text-nv-primary cursor-pointer"
            >
              OMON →
            </button>
          </div>
          <div className="grid grid-cols-4 divide-x divide-nv-border/70 text-center font-mono">
            <button
              type="button"
              onClick={() => handleModeSwitch('LONG')}
              className="py-1.5 hover:bg-nv-surface-hover cursor-pointer"
            >
              <div className="text-xs font-bold text-nv-positive num">{fnoSum.longBuildupCount}</div>
              <div className="text-[9px] text-nv-ink-subtle">LONG</div>
            </button>
            <button
              type="button"
              onClick={() => handleModeSwitch('SHORT')}
              className="py-1.5 hover:bg-nv-surface-hover cursor-pointer"
            >
              <div className="text-xs font-bold text-nv-negative num">{fnoSum.shortBuildupCount}</div>
              <div className="text-[9px] text-nv-ink-subtle">SHORT</div>
            </button>
            <div className="py-1.5">
              <div className="text-xs font-bold text-nv-info num">{fnoSum.shortCoveringCount}</div>
              <div className="text-[9px] text-nv-ink-subtle">COVER</div>
            </div>
            <div className="py-1.5">
              <div className="text-xs font-bold text-nv-warn num">{fnoSum.longUnwindingCount}</div>
              <div className="text-[9px] text-nv-ink-subtle">UNWIND</div>
            </div>
          </div>
        </div>

        {/* Sortable Sector Rotation Table */}
        <div className="bg-nv-surface border border-nv-border">
          <div className="px-2.5 py-1.5 border-b border-nv-border bg-nv-chrome flex items-center justify-between gap-2">
            <span className="font-mono text-[10px] font-bold uppercase tracking-wider text-nv-primary">
              SECTORS
            </span>
            <div className="flex items-center gap-1 font-mono text-[9.5px]">
              {(['1M', '1D'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setSectorMetric(m)}
                  className={`px-1.5 py-0.5 border cursor-pointer ${
                    sectorMetric === m
                      ? 'bg-nv-primary text-nv-on-primary border-nv-primary font-bold'
                      : 'bg-nv-surface text-nv-ink-muted border-nv-border'
                  }`}
                >
                  {m}%
                </button>
              ))}
              <button
                type="button"
                onClick={() => onNavigate('sectors')}
                className="ml-1 text-nv-ink-muted hover:text-nv-primary cursor-pointer"
              >
                RRG →
              </button>
            </div>
          </div>
          <div className="divide-y divide-nv-border/60 max-h-[210px] overflow-y-auto">
            {sortedSectors.map((sec) => {
              const val = sectorMetric === '1M' ? sec.change1mPct : sec.change1dPct;
              const pos = val >= 0;
              return (
                <button
                  key={sec.sector}
                  type="button"
                  onClick={() => onSelectSector(sec.sector)}
                  className="w-full px-2.5 py-1 flex items-center justify-between gap-2 text-[10.5px] font-mono hover:bg-nv-surface-hover cursor-pointer text-left"
                >
                  <span className="text-nv-ink truncate">{sec.sector}</span>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="text-[9px] text-nv-ink-subtle">{sec.quadrant.slice(0, 4)}</span>
                    <span className={`num w-12 text-right ${pos ? 'text-nv-positive' : 'text-nv-negative'}`}>
                      {pos ? '+' : ''}{val.toFixed(2)}%
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* CENTER PANE (6 cols): Searchable, Sortable Multi-Tab Equity Monitor */}
      <div className="xl:col-span-6 bg-nv-surface border border-nv-border min-w-0">
        <div className="p-2 border-b border-nv-border bg-nv-chrome space-y-1.5">
          <div className="flex flex-wrap items-center justify-between gap-1.5">
            <div className="flex flex-wrap items-center gap-1">
              {([
                ['VGM', 'VGM TOP'],
                ['S2_LONG', 'S2+LONG'],
                ['S4_SHORT', 'S4+SHORT'],
                ['LONG', 'LONG'],
                ['SHORT', 'SHORT'],
                ['GAINERS', 'GAINERS'],
                ['LOSERS', 'LOSERS'],
                ['DELIVERY', 'DELIV'],
              ] as const).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => handleModeSwitch(id)}
                  className={`px-2 py-0.5 font-mono text-[10px] border cursor-pointer ${
                    centerMode === id
                      ? 'bg-nv-primary text-nv-on-primary border-nv-primary font-bold'
                      : 'bg-nv-surface text-nv-ink-muted border-nv-border hover:text-nv-ink'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <label className="inline-flex items-center gap-1 font-mono text-[10px] text-nv-ink-muted cursor-pointer select-none">
              <input
                type="checkbox"
                checked={fnoOnly}
                onChange={(e) => setFnoOnly(e.target.checked)}
                className="accent-nv-primary cursor-pointer"
              />
              <span>F&amp;O ONLY</span>
            </label>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="relative flex-1 min-w-[150px] max-w-[240px]">
              <Search className="w-3 h-3 text-nv-ink-subtle absolute left-2 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Filter ticker / sector..."
                className="w-full h-6 pl-6 pr-2 bg-nv-surface border border-nv-border focus:border-nv-primary text-[10.5px] font-mono text-nv-ink placeholder:text-nv-ink-subtle focus:outline-none"
              />
            </div>

            <div className="flex items-center gap-0.5 font-mono text-[9.5px]">
              {(['ALL', 'A', 'B', 'C', 'D', 'F'] as const).map((g) => (
                <button
                  key={g}
                  type="button"
                  onClick={() => setGradeFilter(g)}
                  className={`px-1.5 py-0.5 border cursor-pointer ${
                    gradeFilter === g
                      ? 'bg-nv-primary text-nv-on-primary border-nv-primary font-bold'
                      : 'bg-nv-surface text-nv-ink-muted border-nv-border hover:text-nv-ink'
                  }`}
                >
                  {g}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="overflow-x-auto max-h-[680px]">
          <table className="w-full text-[11px] font-mono border-collapse">
            <thead className="sticky top-0 bg-nv-chrome border-b border-nv-border text-[9.5px] text-nv-ink-subtle uppercase">
              <tr>
                <th className="text-left px-2.5 py-1.5">Ticker</th>
                <th
                  onClick={() => handleSortClick('CMP')}
                  className="text-right px-2 py-1.5 cursor-pointer hover:text-nv-ink"
                >
                  CMP {sortCol === 'CMP' ? (sortDir === 'desc' ? '↓' : '↑') : ''}
                </th>
                <th
                  onClick={() => handleSortClick('CHG1D')}
                  className="text-right px-2 py-1.5 cursor-pointer hover:text-nv-ink"
                >
                  1D% {sortCol === 'CHG1D' ? (sortDir === 'desc' ? '↓' : '↑') : ''}
                </th>
                <th
                  onClick={() => handleSortClick('VGM')}
                  className="text-right px-2 py-1.5 cursor-pointer hover:text-nv-ink"
                >
                  VGM {sortCol === 'VGM' ? (sortDir === 'desc' ? '↓' : '↑') : ''}
                </th>
                <th
                  onClick={() => handleSortClick('PE')}
                  className="text-right px-2 py-1.5 cursor-pointer hover:text-nv-ink"
                >
                  P/E {sortCol === 'PE' ? (sortDir === 'desc' ? '↓' : '↑') : ''}
                </th>
                <th
                  onClick={() => handleSortClick('ROE')}
                  className="text-right px-2 py-1.5 cursor-pointer hover:text-nv-ink"
                >
                  ROE {sortCol === 'ROE' ? (sortDir === 'desc' ? '↓' : '↑') : ''}
                </th>
                <th
                  onClick={() => handleSortClick('DELIV')}
                  className="text-right px-2 py-1.5 cursor-pointer hover:text-nv-ink"
                >
                  DEL {sortCol === 'DELIV' ? (sortDir === 'desc' ? '↓' : '↑') : ''}
                </th>
                <th className="text-center px-1.5 py-1.5">Stg</th>
                <th className="text-left px-2.5 py-1.5">Commodity</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-nv-border/60">
              {centerRows.map((s) => {
                const pos = s.change1dPct >= 0;
                const active = inspectedStock?.ticker === s.ticker;
                const stg = stageAnalyses.get(s.ticker)?.stageShortBadge ?? '—';
                const exp = getStockCommodityFxExposure(s);
                return (
                  <tr
                    key={s.ticker}
                    onClick={() => setSelectedTicker(s.ticker)}
                    className={`cursor-pointer transition-colors ${
                      active ? 'bg-nv-primary/15' : 'hover:bg-nv-surface-hover'
                    }`}
                  >
                    <td className="px-2.5 py-1.5 font-bold text-nv-ink whitespace-nowrap">
                      {s.ticker}
                    </td>
                    <td className="px-2 py-1.5 text-right num text-nv-ink whitespace-nowrap">
                      {s.cmp.toFixed(1)}
                    </td>
                    <td
                      className={`px-2 py-1.5 text-right num font-semibold whitespace-nowrap ${
                        pos ? 'text-nv-positive' : 'text-nv-negative'
                      }`}
                    >
                      {pos ? '+' : ''}{s.change1dPct.toFixed(2)}%
                    </td>
                    <td className="px-2 py-1.5 text-right num whitespace-nowrap">
                      <span className="font-bold text-nv-primary">{Math.round(s.vgmScore)}p</span>
                      <span className="ml-1 text-nv-ink-subtle">{s.vgmGrade}</span>
                    </td>
                    <td className="px-2 py-1.5 text-right num text-nv-ink-muted whitespace-nowrap">
                      {s.fwdPe > 0 ? s.fwdPe.toFixed(1) : '—'}
                    </td>
                    <td className="px-2 py-1.5 text-right num text-nv-ink-muted whitespace-nowrap">
                      {s.roePct.toFixed(0)}%
                    </td>
                    <td className="px-2 py-1.5 text-right num text-nv-ink-muted whitespace-nowrap">
                      {s.deliveryPct.toFixed(0)}%
                    </td>
                    <td className="px-1.5 py-1.5 text-center text-nv-ink-2 whitespace-nowrap">{stg}</td>
                    <td className="px-2.5 py-1.5 text-[10px] text-nv-ink-muted truncate max-w-[130px]">
                      {exp.primaryCommodity.split('/')[0].trim()}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* RIGHT PANE (3 cols): 4-Tab Live Inline Quick-Inspector */}
      <div className="xl:col-span-3 bg-nv-surface border border-nv-border min-w-0">
        <div className="px-2.5 py-1.5 border-b border-nv-border bg-nv-chrome flex items-center justify-between gap-2">
          <span className="font-mono text-[10px] font-bold uppercase tracking-wider text-nv-primary">
            INSPECTOR
          </span>
          <div className="flex items-center gap-0.5 font-mono text-[9.5px]">
            {(['SNAP', 'CHART', 'FUND', 'MACRO'] as const).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setInspectorTab(t)}
                className={`px-1.5 py-0.5 border cursor-pointer ${
                  inspectorTab === t
                    ? 'bg-nv-primary text-nv-on-primary border-nv-primary font-bold'
                    : 'bg-nv-surface text-nv-ink-muted border-nv-border hover:text-nv-ink'
                }`}
              >
                {t}
              </button>
            ))}
          </div>
        </div>

        {inspectedStock ? (() => {
          const f = extractStockVgmFactors(inspectedStock);
          const exp = getStockCommodityFxExposure(inspectedStock);
          const sf = inspectedStock.statementFundamentals;
          const pos = inspectedStock.change1dPct >= 0;
          const rangeSpan = Math.max(0.01, inspectedStock.high52w - inspectedStock.low52w);
          const pos52w = Math.max(
            0,
            Math.min(100, ((inspectedStock.cmp - inspectedStock.low52w) / rangeSpan) * 100)
          );
          const chartPts =
            inspectedStock.priceHistory.length > 5
              ? inspectedStock.priceHistory.map((p) => ({ d: p.date, c: p.close }))
              : inspectedStock.priceHistory12m.map((p) => ({ d: p.month, c: p.close }));
          const matchingNews = dataset.news
            .filter((n) => n.headline.toUpperCase().includes(inspectedStock.ticker.toUpperCase()))
            .slice(0, 3);

          return (
            <div className="p-3 space-y-3 font-mono text-[11px]">
              {/* Common Stock Header */}
              <div className="flex items-start justify-between gap-2 pb-2 border-b border-nv-border">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="text-base font-bold text-nv-ink">{inspectedStock.ticker}</span>
                    <button
                      type="button"
                      onClick={() => onInspectStock(inspectedStock.ticker)}
                      title="Open Full Equity Dossier"
                      className="text-nv-ink-subtle hover:text-nv-primary cursor-pointer"
                    >
                      <ExternalLink className="w-3 h-3" />
                    </button>
                  </div>
                  <div className="text-[10px] text-nv-ink-subtle truncate">
                    {inspectedStock.name} · {getDisplaySector(inspectedStock)}
                  </div>
                </div>
                <div className="text-right shrink-0 num">
                  <div className="text-sm font-bold text-nv-ink">{formatInr(inspectedStock.cmp)}</div>
                  <div className={pos ? 'text-nv-positive font-semibold' : 'text-nv-negative font-semibold'}>
                    {pos ? '+' : ''}{inspectedStock.change1dPct.toFixed(2)}%
                  </div>
                </div>
              </div>

              {inspectorTab === 'SNAP' && (
                <div className="space-y-3">
                  <div className="grid grid-cols-4 gap-1 text-center bg-nv-canvas border border-nv-border p-1.5">
                    <div>
                      <div className="text-[9px] text-nv-ink-subtle">RANK</div>
                      <div className="font-bold text-nv-primary">
                        {Math.round(inspectedStock.vgmScore)}p ({inspectedStock.vgmGrade})
                      </div>
                    </div>
                    <div>
                      <div className="text-[9px] text-nv-ink-subtle">VAL</div>
                      <div className="font-bold text-nv-ink">{Math.round(f.vScore ?? 0)}</div>
                    </div>
                    <div>
                      <div className="text-[9px] text-nv-ink-subtle">GRW</div>
                      <div className="font-bold text-nv-ink">{Math.round(f.gScore ?? 0)}</div>
                    </div>
                    <div>
                      <div className="text-[9px] text-nv-ink-subtle">MOM</div>
                      <div className="font-bold text-nv-ink">{Math.round(f.mScore ?? 0)}</div>
                    </div>
                  </div>

                  {/* 52W Range Bar */}
                  <div className="space-y-1 text-[10px]">
                    <div className="flex justify-between text-nv-ink-subtle">
                      <span>52W L: {formatInr(inspectedStock.low52w, 0)}</span>
                      <span>52W H: {formatInr(inspectedStock.high52w, 0)}</span>
                    </div>
                    <div className="h-1.5 bg-nv-canvas border border-nv-border relative">
                      <div
                        className="absolute top-0 bottom-0 w-1.5 bg-nv-primary"
                        style={{ left: `calc(${pos52w}% - 3px)` }}
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-[10.5px]">
                    <div className="flex justify-between">
                      <span className="text-nv-ink-subtle">FWD P/E</span>
                      <span className="text-nv-ink">{inspectedStock.fwdPe.toFixed(1)}x</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-nv-ink-subtle">P/B</span>
                      <span className="text-nv-ink">{inspectedStock.pbRatio.toFixed(1)}x</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-nv-ink-subtle">EV/EBITDA</span>
                      <span className="text-nv-ink">{inspectedStock.evEbitda.toFixed(1)}x</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-nv-ink-subtle">ROE / ROCE</span>
                      <span className="text-nv-ink">
                        {inspectedStock.roePct.toFixed(0)}% / {inspectedStock.rocePct.toFixed(0)}%
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-nv-ink-subtle">DELIV %</span>
                      <span className="text-nv-ink">{inspectedStock.deliveryPct.toFixed(1)}%</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-nv-ink-subtle">PROM / PLDG</span>
                      <span className="text-nv-ink">
                        {inspectedStock.promoterHoldingPct.toFixed(0)}% / {inspectedStock.promoterPledgePct.toFixed(1)}%
                      </span>
                    </div>
                  </div>
                </div>
              )}

              {inspectorTab === 'CHART' && (
                <div className="space-y-2">
                  <div className="flex justify-between text-[10px] text-nv-ink-subtle">
                    <span>1Y TREND + 50/200 DMA</span>
                    <span>
                      50D {formatInr(inspectedStock.dma50, 0)} · 200D {formatInr(inspectedStock.dma200, 0)}
                    </span>
                  </div>
                  <div className="h-[185px] w-full bg-nv-canvas border border-nv-border p-1">
                    {chartPts.length >= 2 ? (
                      <ResponsiveContainer width="100%" height="100%">
                        <AreaChart data={chartPts} margin={{ top: 6, right: 4, bottom: 0, left: 0 }}>
                          <XAxis dataKey="d" hide />
                          <YAxis domain={['auto', 'auto']} hide />
                          <Tooltip
                            contentStyle={{
                              backgroundColor: 'var(--nv-surface)',
                              border: '1px solid var(--nv-border)',
                              fontSize: '10px',
                            }}
                          />
                          {inspectedStock.dma50 > 0 && (
                            <ReferenceLine y={inspectedStock.dma50} stroke="var(--nv-primary)" strokeDasharray="3 3" />
                          )}
                          {inspectedStock.dma200 > 0 && (
                            <ReferenceLine y={inspectedStock.dma200} stroke="var(--nv-info)" strokeDasharray="3 3" />
                          )}
                          <Area
                            type="monotone"
                            dataKey="c"
                            stroke={pos ? 'var(--nv-positive)' : 'var(--nv-negative)'}
                            fill={pos ? 'var(--nv-positive)' : 'var(--nv-negative)'}
                            fillOpacity={0.15}
                            strokeWidth={1.5}
                            isAnimationActive={false}
                          />
                        </AreaChart>
                      </ResponsiveContainer>
                    ) : (
                      <div className="h-full flex items-center justify-center text-[10px] text-nv-ink-subtle">
                        No local 1Y series — click CHART below.
                      </div>
                    )}
                  </div>
                </div>
              )}

              {inspectorTab === 'FUND' && (
                <div className="space-y-2.5 text-[10.5px]">
                  <div className="flex items-center justify-between">
                    <span className="text-[9.5px] font-bold text-nv-primary">STATEMENTS &amp; FORENSICS</span>
                    <span
                      className={`px-1.5 py-0.5 text-[9px] border ${
                        sf && sf.annualPeriodsCount > 0
                          ? 'bg-nv-positive/15 text-nv-positive border-nv-positive/40'
                          : 'bg-nv-warn/15 text-nv-warn border-nv-warn/40'
                      }`}
                    >
                      {sf && sf.annualPeriodsCount > 0 ? `${sf.annualPeriodsCount}Y/${sf.quarterlyPeriodsCount}Q AUDITED` : 'PARTIAL FEED'}
                    </span>
                  </div>
                  {sf && sf.annualPeriodsCount > 0 && (
                    <div className="grid grid-cols-2 gap-1.5 bg-nv-canvas border border-nv-border p-2">
                      <div className="flex justify-between"><span className="text-nv-ink-subtle">TTM REV</span><span>{sf.ttmRevenueCr != null ? formatInrCr(sf.ttmRevenueCr) : '—'}</span></div>
                      <div className="flex justify-between"><span className="text-nv-ink-subtle">TTM PAT</span><span>{sf.ttmPatCr != null ? formatInrCr(sf.ttmPatCr) : '—'}</span></div>
                      <div className="flex justify-between"><span className="text-nv-ink-subtle">TTM FCF</span><span>{sf.ttmFcfCr != null ? formatInrCr(sf.ttmFcfCr) : '—'}</span></div>
                      <div className="flex justify-between"><span className="text-nv-ink-subtle">NET DEBT</span><span>{sf.netDebtCr != null ? formatInrCr(sf.netDebtCr) : '—'}</span></div>
                      <div className="flex justify-between"><span className="text-nv-ink-subtle">Q REV YoY</span><span>{sf.quarterlyRevYoYPct != null ? `${sf.quarterlyRevYoYPct.toFixed(1)}%` : '—'}</span></div>
                      <div className="flex justify-between"><span className="text-nv-ink-subtle">Q PAT YoY</span><span>{sf.quarterlyPatYoYPct != null ? `${sf.quarterlyPatYoYPct.toFixed(1)}%` : '—'}</span></div>
                    </div>
                  )}
                  <div className="grid grid-cols-2 gap-1.5 bg-nv-canvas border border-nv-border p-2">
                    <div className="flex justify-between"><span className="text-nv-ink-subtle">PIOTROSKI</span><span>{inspectedStock.forensics?.piotroskiScore ?? '—'}/9</span></div>
                    <div className="flex justify-between"><span className="text-nv-ink-subtle">BENEISH M</span><span>{inspectedStock.forensics?.beneishMScore?.toFixed(2) ?? '—'}</span></div>
                    <div className="flex justify-between"><span className="text-nv-ink-subtle">D/E</span><span>{inspectedStock.forensics?.debtToEquity?.toFixed(2) ?? '—'}</span></div>
                    <div className="flex justify-between"><span className="text-nv-ink-subtle">FORENSIC</span><span>{inspectedStock.forensicProfile?.isEstimatedFallback ? 'ESTIMATED' : inspectedStock.forensics?.beneishFlag ?? '—'}</span></div>
                  </div>
                </div>
              )}

              {inspectorTab === 'MACRO' && (
                <div className="space-y-2.5 text-[10.5px]">
                  <div className="bg-nv-canvas border border-nv-border p-2 space-y-1">
                    <div className="flex justify-between items-center">
                      <span className="text-[9.5px] font-bold text-nv-primary">COMMODITY &amp; FX</span>
                      <span className="text-[9px] text-nv-ink-subtle">{exp.basis}</span>
                    </div>
                    <div className="font-semibold text-nv-ink">{exp.primaryCommodity}</div>
                    <div className="text-nv-ink-2">
                      {exp.primaryFxPair} ·{' '}
                      {exp.fxDirection === 'WEAK_INR_HELPS'
                        ? 'Weak INR Tailwind'
                        : exp.fxDirection === 'STRONG_INR_HELPS'
                        ? 'Strong INR Tailwind'
                        : 'Neutral / Hedged'}
                    </div>
                    <div className="text-[10px] text-nv-ink-muted leading-snug">{exp.rationale}</div>
                  </div>

                  <div className="space-y-1">
                    <div className="text-[9.5px] font-bold text-nv-ink-subtle">CATALYSTS</div>
                    {matchingNews.length > 0 ? (
                      matchingNews.map((n) => (
                        <div key={n.id} className="bg-nv-canvas border border-nv-border p-1.5 text-[10px] text-nv-ink-2 line-clamp-2">
                          {n.headline}
                        </div>
                      ))
                    ) : (
                      <div className="text-[10px] text-nv-ink-subtle">No ticker-specific news items cached.</div>
                    )}
                  </div>
                </div>
              )}

              {/* Direct Actions */}
              <div className="pt-2 border-t border-nv-border grid grid-cols-3 gap-1">
                <button
                  type="button"
                  onClick={() => onInspectStock(inspectedStock.ticker)}
                  className="py-1.5 bg-nv-primary text-nv-on-primary font-bold text-[10px] cursor-pointer"
                >
                  DOSSIER
                </button>
                {onOpenChart && (
                  <button
                    type="button"
                    onClick={() => onOpenChart(inspectedStock.ticker)}
                    className="py-1.5 bg-nv-surface-2 border border-nv-border text-nv-ink text-[10px] inline-flex items-center justify-center gap-1 cursor-pointer hover:border-nv-primary"
                  >
                    <CandlestickChart className="w-3 h-3" />
                    CHART
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => openPrintableTearsheet(inspectedStock)}
                  className="py-1.5 bg-nv-surface-2 border border-nv-border text-nv-ink text-[10px] inline-flex items-center justify-center gap-1 cursor-pointer hover:border-nv-primary"
                >
                  <Printer className="w-3 h-3" />
                  PDF
                </button>
              </div>
            </div>
          );
        })() : (
          <div className="p-4 text-xs text-nv-ink-subtle font-mono">Select any stock row.</div>
        )}
      </div>
    </div>
  );
};
