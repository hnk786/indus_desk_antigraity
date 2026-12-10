import React, { useEffect, useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  Calendar,
  CandlestickChart,
  Eye,
  GitCompareArrows,
  Loader2,
  Search,
} from 'lucide-react';
import type { StockRecord } from '../../types/market';
import type { StockStageAnalysis } from '../../utils/stageAnalysisEngine';
import {
  computeMonthlySeasonalityFromBars,
  computeTechnicalCrossoverScanner,
  computeUniverseMonthSeasonality,
  computeUniverseSeasonalityLeaders,
  computeUniverseSectorSeasonalityMatrix,
  type CrossoverFreshness,
  type CrossoverScannerCategory,
  type OhlcBar,
  type SeasonalityAnalysis,
} from '../../utils/phase5Engines';

/* ============================================================================
 * 1. Fresh Technical Crossover Scanners Panel
 * ============================================================================ */

interface TechnicalCrossoversPanelProps {
  stocks: StockRecord[];
  analyses: Map<string, StockStageAnalysis>;
  onInspectStock: (ticker: string) => void;
  onOpenChart?: (ticker: string) => void;
}

const CROSSOVER_FILTERS: Array<{ id: 'ALL' | CrossoverScannerCategory; label: string }> = [
  { id: 'ALL', label: 'All Signals' },
  { id: 'GOLDEN_CROSS', label: 'Golden Cross (50/200)' },
  { id: 'DEATH_CROSS', label: 'Death Cross (50/200)' },
  { id: 'EMA_20_50_BULL', label: '20/50 EMA Bull' },
  { id: 'SUPERTREND_BULL', label: 'Supertrend (10,3) Bull' },
  { id: 'SUPERTREND_BEAR', label: 'Supertrend Bear' },
  { id: 'MACD_BULL', label: 'MACD Bull Cross' },
  { id: 'MACD_BEAR', label: 'MACD Bear Cross' },
  { id: 'RSI_BULL_REBOUND', label: 'RSI Rebound' },
];

export const TechnicalCrossoversPanel: React.FC<TechnicalCrossoversPanelProps> = ({
  stocks,
  analyses,
  onInspectStock,
  onOpenChart,
}) => {
  const [catFilter, setCatFilter] = useState<'ALL' | CrossoverScannerCategory>('ALL');
  const [freshness, setFreshness] = useState<'ALL' | CrossoverFreshness>('ALL');
  const [fnoOnly, setFnoOnly] = useState(false);
  const [cleanOnly, setCleanOnly] = useState(false);
  const [query, setQuery] = useState('');

  const { rows, summary } = useMemo(
    () => computeTechnicalCrossoverScanner(stocks, analyses),
    [stocks, analyses]
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter((r) => {
      if (catFilter !== 'ALL' && r.category !== catFilter) return false;
      if (freshness !== 'ALL' && r.freshness !== freshness) return false;
      if (fnoOnly && !r.isFno) return false;
      if (cleanOnly && !r.isInstitutionalClean) return false;
      if (
        q &&
        !r.ticker.toLowerCase().includes(q) &&
        !r.name.toLowerCase().includes(q) &&
        !r.sector.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [rows, catFilter, freshness, fnoOnly, cleanOnly, query]);

  return (
    <div className="space-y-3.5" data-testid="technical-crossovers-panel">
      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-6 gap-2.5">
        <div className="bg-nv-surface border border-nv-border rounded-lg px-3 py-2.5">
          <div className="text-[10.5px] uppercase tracking-wider text-nv-ink-muted">Fresh Today</div>
          <div className="mt-1 font-mono text-lg font-bold text-nv-positive">
            {summary.freshTodayCount}
          </div>
        </div>
        <div className="bg-nv-surface border border-nv-border rounded-lg px-3 py-2.5">
          <div className="text-[10.5px] uppercase tracking-wider text-nv-ink-muted">Golden Cross</div>
          <div className="mt-1 font-mono text-lg font-bold text-nv-positive">
            {summary.goldenCrossCount}
          </div>
        </div>
        <div className="bg-nv-surface border border-nv-border rounded-lg px-3 py-2.5">
          <div className="text-[10.5px] uppercase tracking-wider text-nv-ink-muted">Death Cross</div>
          <div className="mt-1 font-mono text-lg font-bold text-nv-negative">
            {summary.deathCrossCount}
          </div>
        </div>
        <div className="bg-nv-surface border border-nv-border rounded-lg px-3 py-2.5">
          <div className="text-[10.5px] uppercase tracking-wider text-nv-ink-muted">20/50 EMA Bull</div>
          <div className="mt-1 font-mono text-lg font-bold text-nv-info">
            {summary.emaBullCount}
          </div>
        </div>
        <div className="bg-nv-surface border border-nv-border rounded-lg px-3 py-2.5">
          <div className="text-[10.5px] uppercase tracking-wider text-nv-ink-muted">Supertrend Bull</div>
          <div className="mt-1 font-mono text-lg font-bold text-nv-accent">
            {summary.supertrendBullCount}
          </div>
        </div>
        <div className="bg-nv-surface border border-nv-border rounded-lg px-3 py-2.5">
          <div className="text-[10.5px] uppercase tracking-wider text-nv-ink-muted">MACD Bull Cross</div>
          <div className="mt-1 font-mono text-lg font-bold text-nv-ink">
            {summary.macdBullCount}
          </div>
        </div>
      </div>

      {/* Filter Bar */}
      <div className="bg-nv-surface border border-nv-border rounded-lg p-3 space-y-2.5">
        <div className="flex flex-wrap items-center gap-1.5">
          {CROSSOVER_FILTERS.map((f) => (
            <button
              key={f.id}
              type="button"
              data-testid={`crossover-filter-${f.id.toLowerCase()}`}
              onClick={() => setCatFilter(f.id)}
              className={`px-2.5 py-1 text-[11px] font-medium rounded border transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                catFilter === f.id
                  ? 'bg-nv-primary text-nv-on-primary border-nv-primary font-semibold'
                  : 'bg-nv-canvas text-nv-ink-muted border-nv-border hover:text-nv-ink'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-nv-border">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-nv-ink-subtle absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Filter ticker or sector..."
                className="h-7 pl-8 pr-2.5 w-52 text-xs bg-nv-canvas border border-nv-border rounded text-nv-ink placeholder:text-nv-ink-subtle focus:outline-none focus:border-nv-border-strong"
              />
            </div>

            <div className="inline-flex items-center gap-1 bg-nv-canvas border border-nv-border rounded p-0.5">
              {(
                [
                  { id: 'ALL', label: 'All Timing' },
                  { id: 'FRESH_TODAY', label: 'Fresh Today' },
                  { id: 'RECENT_5D', label: 'Last 5D' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setFreshness(opt.id)}
                  className={`px-2 py-0.5 text-[11px] rounded cursor-pointer whitespace-nowrap shrink-0 ${
                    freshness === opt.id
                      ? 'bg-nv-surface-2 text-nv-ink font-semibold'
                      : 'text-nv-ink-muted hover:text-nv-ink'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => setFnoOnly((v) => !v)}
              className={`h-7 px-2.5 text-[11px] rounded border cursor-pointer whitespace-nowrap shrink-0 ${
                fnoOnly
                  ? 'bg-nv-info/15 text-nv-info border-nv-info/40 font-semibold'
                  : 'bg-nv-canvas text-nv-ink-muted border-nv-border hover:text-nv-ink'
              }`}
            >
              F&amp;O Only
            </button>
            <button
              type="button"
              onClick={() => setCleanOnly((v) => !v)}
              className={`h-7 px-2.5 text-[11px] rounded border cursor-pointer whitespace-nowrap shrink-0 ${
                cleanOnly
                  ? 'bg-nv-positive/15 text-nv-positive border-nv-positive/40 font-semibold'
                  : 'bg-nv-canvas text-nv-ink-muted border-nv-border hover:text-nv-ink'
              }`}
            >
              Inst. Clean
            </button>
          </div>

          <span className="text-[11px] font-mono text-nv-ink-muted">
            Showing {Math.min(80, filtered.length)} of {filtered.length} crossover events
          </span>
        </div>
      </div>

      {/* Dense Crossover Table */}
      <div className="bg-nv-surface border border-nv-border rounded-lg overflow-x-auto">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="border-b border-nv-border bg-nv-canvas/60 text-[10.5px] uppercase tracking-wider text-nv-ink-muted font-mono">
              <th className="py-2 px-3">Ticker · Sector</th>
              <th className="py-2 px-2.5">Crossover Signal</th>
              <th className="py-2 px-2.5">Timing</th>
              <th className="py-2 px-2.5 text-right">CMP / 1D</th>
              <th className="py-2 px-2.5 text-right">RSI · RVOL</th>
              <th className="py-2 px-2.5">Stage · RS</th>
              <th className="py-2 px-2.5">Trigger Note</th>
              <th className="py-2 px-3 text-right">Act</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-nv-border text-xs">
            {filtered.slice(0, 80).map((r, idx) => (
              <tr
                key={`${r.ticker}-${r.category}-${idx}`}
                className="hover:bg-nv-surface-hover/50 transition-colors"
              >
                <td className="py-2 px-3">
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => onInspectStock(r.ticker)}
                      className="font-mono font-bold text-nv-ink hover:text-nv-info cursor-pointer"
                    >
                      {r.ticker}
                    </button>
                    {r.isFno && (
                      <span className="text-[9.5px] font-mono text-nv-info">F&amp;O</span>
                    )}
                  </div>
                  <div className="text-[10.5px] text-nv-ink-subtle truncate max-w-[140px]">
                    {r.sector}
                  </div>
                </td>
                <td className="py-2 px-2.5">
                  <span
                    className={`font-semibold ${
                      r.direction === 'BULLISH' ? 'text-nv-positive' : 'text-nv-negative'
                    }`}
                  >
                    {r.signalLabel}
                  </span>
                </td>
                <td className="py-2 px-2.5 font-mono text-[11px]">
                  <span
                    className={
                      r.freshness === 'FRESH_TODAY' ? 'text-nv-accent font-semibold' : 'text-nv-ink-muted'
                    }
                  >
                    {r.freshnessLabel}
                  </span>
                </td>
                <td className="py-2 px-2.5 text-right font-mono">
                  <div className="text-nv-ink font-medium">
                    ₹{r.cmp.toLocaleString('en-IN', { maximumFractionDigits: 1 })}
                  </div>
                  <div
                    className={`text-[10.5px] ${
                      r.change1dPct >= 0 ? 'text-nv-positive' : 'text-nv-negative'
                    }`}
                  >
                    {r.change1dPct >= 0 ? '+' : ''}
                    {r.change1dPct.toFixed(1)}%
                  </div>
                </td>
                <td className="py-2 px-2.5 text-right font-mono text-[11px]">
                  <div className="text-nv-ink">RSI {r.rsi14}</div>
                  <div className="text-nv-ink-muted">{r.rvol.toFixed(1)}x Vol</div>
                </td>
                <td className="py-2 px-2.5 font-mono text-[11px]">
                  <span className="text-nv-positive font-semibold">{r.stageShort}</span>
                  <span className="text-nv-ink-muted"> · RS {r.rsRating}</span>
                </td>
                <td className="py-2 px-2.5 text-[11px] text-nv-ink-muted max-w-[260px] truncate">
                  {r.detailNote}
                </td>
                <td className="py-2 px-3 text-right">
                  <div className="inline-flex items-center gap-1">
                    {onOpenChart && (
                      <button
                        type="button"
                        onClick={() => onOpenChart(r.ticker)}
                        title="Open Chart"
                        className="p-1 rounded bg-nv-canvas hover:bg-nv-surface-2 border border-nv-border text-nv-info cursor-pointer"
                      >
                        <CandlestickChart className="w-3.5 h-3.5" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onInspectStock(r.ticker)}
                      title="Inspect Stock"
                      className="p-1 rounded bg-nv-canvas hover:bg-nv-surface-2 border border-nv-border text-nv-ink-muted hover:text-nv-ink cursor-pointer"
                    >
                      <Eye className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </td>
              </tr>
            ))}
            {filtered.length === 0 && (
              <tr>
                <td colSpan={8} className="py-8 text-center text-xs text-nv-ink-muted">
                  No crossover signals matched your active filters.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
};

/* ============================================================================
 * 2. Multi-Year Stock & Nifty Calendar Seasonality Matrix Panel
 * ============================================================================ */

interface SeasonalityMatrixPanelProps {
  stocks: StockRecord[];
  analyses: Map<string, StockStageAnalysis>;
  onInspectStock: (ticker: string) => void;
  onOpenChart?: (ticker: string) => void;
}

const SECTOR_TO_INDEX_SYMBOL: Array<{ match: RegExp; symbol: string; label: string }> = [
  { match: /bank|financial|bfsi|nbfc/i, symbol: 'BANK NIFTY', label: 'Bank Nifty' },
  { match: /\bit\b|software|tech/i, symbol: 'NIFTY IT', label: 'Nifty IT' },
  { match: /auto/i, symbol: 'NIFTY AUTO', label: 'Nifty Auto' },
  { match: /pharma|health/i, symbol: 'NIFTY PHARMA', label: 'Nifty Pharma' },
  { match: /metal|mining/i, symbol: 'NIFTY METAL', label: 'Nifty Metal' },
  { match: /fmcg|consumer staples/i, symbol: 'NIFTY FMCG', label: 'Nifty FMCG' },
  { match: /energy|oil|gas|power/i, symbol: 'NIFTY ENERGY', label: 'Nifty Energy' },
  { match: /infra|capital goods|industrial|defence/i, symbol: 'NIFTY INFRA', label: 'Nifty Infra' },
  { match: /realty|real estate/i, symbol: 'NIFTY REALTY', label: 'Nifty Realty' },
  { match: /consum|durables|retail/i, symbol: 'NIFTY CONSUMPTION', label: 'Nifty Consumption' },
  { match: /media/i, symbol: 'NIFTY MEDIA', label: 'Nifty Media' },
  { match: /psu/i, symbol: 'NIFTY PSU BANK', label: 'Nifty PSU Bank' },
];

function resolveSectorIndexSymbol(sector: string): string {
  for (const entry of SECTOR_TO_INDEX_SYMBOL) {
    if (entry.match.test(sector)) return entry.symbol;
  }
  return 'NIFTY 50';
}

const QUICK_SEASONALITY_SYMBOLS = [
  { sym: 'NIFTY50', label: 'Nifty 50' },
  { sym: 'BANKNIFTY', label: 'Bank Nifty' },
  { sym: 'NIFTY IT', label: 'Nifty IT' },
  { sym: 'NIFTY PHARMA', label: 'Nifty Pharma' },
  { sym: 'NIFTY AUTO', label: 'Nifty Auto' },
  { sym: 'NIFTY METAL', label: 'Nifty Metal' },
  { sym: 'NIFTY FMCG', label: 'Nifty FMCG' },
  { sym: 'NIFTY ENERGY', label: 'Nifty Energy' },
  { sym: 'RELIANCE', label: 'RELIANCE' },
  { sym: 'HDFCBANK', label: 'HDFCBANK' },
  { sym: 'TCS', label: 'TCS' },
];

function heatCellClass(val: number | null): string {
  if (val === null) return 'text-nv-ink-subtle bg-nv-canvas/40';
  if (val >= 6) return 'bg-emerald-500/30 text-emerald-200 font-semibold';
  if (val >= 2) return 'bg-emerald-500/15 text-emerald-300';
  if (val > 0) return 'bg-emerald-500/8 text-emerald-300/90';
  if (val <= -6) return 'bg-rose-500/30 text-rose-200 font-semibold';
  if (val <= -2) return 'bg-rose-500/15 text-rose-300';
  return 'bg-rose-500/8 text-rose-300/90';
}

export const SeasonalityMatrixPanel: React.FC<SeasonalityMatrixPanelProps> = ({
  stocks,
  analyses,
  onInspectStock,
  onOpenChart,
}) => {
  const [viewTab, setViewTab] = useState<'UNIVERSE_SCAN' | 'SECTOR_MATRIX' | 'SINGLE_HEATMAP'>('UNIVERSE_SCAN');
  const [scanMonth, setScanMonth] = useState<number>(new Date().getMonth());
  const [minWinRate, setMinWinRate] = useState<number>(60);
  const [minAvgRet, setMinAvgRet] = useState<number>(0);
  const [scanUniverse, setScanUniverse] = useState<'ALL' | 'FNO' | 'NIFTY50'>('ALL');
  const [scanSector, setScanSector] = useState<string>('ALL');
  const [scanSort, setScanSort] = useState<'WIN_RATE' | 'AVG_RETURN' | 'RS'>('WIN_RATE');

  const [symbolInput, setSymbolInput] = useState('NIFTY50');
  const [activeSymbol, setActiveSymbol] = useState('NIFTY50');
  const [range, setRange] = useState<'5y' | '10y'>('5y');
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [analysis, setAnalysis] = useState<SeasonalityAnalysis | null>(null);

  const scanSectors = useMemo(() => {
    const set = new Set<string>();
    for (const s of stocks) {
      if (s.sector && s.sector !== 'Unclassified') set.add(s.sector);
    }
    return ['ALL', ...Array.from(set).sort()];
  }, [stocks]);

  const monthScanRows = useMemo(
    () =>
      computeUniverseMonthSeasonality(stocks, analyses, {
        monthIndex: scanMonth,
        minWinRatePct: minWinRate,
        minAvgReturnPct: minAvgRet,
        universe: scanUniverse,
        sector: scanSector,
        sortBy: scanSort,
      }),
    [stocks, analyses, scanMonth, minWinRate, minAvgRet, scanUniverse, scanSector, scanSort]
  );

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setLoading(true);
      setErrorMsg(null);
      try {
        const res = await fetch(
          `/api/market/ohlcv-history?symbol=${encodeURIComponent(activeSymbol)}&range=${range}&interval=1mo`
        );
        const data = (await res.json()) as {
          ok?: boolean;
          companyName?: string;
          bars?: OhlcBar[];
          sourceLabel?: string;
          error?: string;
        };
        if (cancelled) return;
        if (!data.ok || !Array.isArray(data.bars) || data.bars.length < 6) {
          setErrorMsg(data.error ?? `Insufficient multi-year history for ${activeSymbol}.`);
          setAnalysis(null);
        } else {
          setAnalysis(
            computeMonthlySeasonalityFromBars(
              activeSymbol,
              data.companyName ?? activeSymbol,
              data.bars,
              new Date().getMonth(),
              data.sourceLabel
            )
          );
        }
      } catch (err) {
        if (!cancelled) {
          setErrorMsg(err instanceof Error ? err.message : 'Unable to fetch seasonality data.');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    load();
    return () => {
      cancelled = true;
    };
  }, [activeSymbol, range]);

  const seasonalLeaders = useMemo(
    () => computeUniverseSeasonalityLeaders(stocks, analyses).slice(0, 18),
    [stocks, analyses]
  );

  const sectorMatrixRows = useMemo(
    () => computeUniverseSectorSeasonalityMatrix(stocks, analyses),
    [stocks, analyses]
  );

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = symbolInput.trim().toUpperCase();
    if (cleaned) setActiveSymbol(cleaned);
  };

  return (
    <div className="space-y-3.5" data-testid="seasonality-matrix-panel">
      {/* Mode Switcher: Universe Month Scanner vs Single Stock Deep Heatmap */}
      <div className="bg-nv-surface border border-nv-border rounded-lg p-3 flex flex-wrap items-center justify-between gap-2.5">
        <div>
          <h3 className="text-xs font-semibold text-nv-ink">
            NSE Seasonality Scanner &amp; Multi-Year Heatmap
          </h3>
          <p className="text-[11px] text-nv-ink-muted">
            Scan all loaded NSE stocks that closed higher in a chosen calendar month, or inspect a 5Y/10Y monthly return grid.
          </p>
        </div>
        <div className="inline-flex items-center gap-1 bg-nv-canvas border border-nv-border rounded p-0.5">
          <button
            type="button"
            data-testid="seasonality-tab-universe"
            onClick={() => setViewTab('UNIVERSE_SCAN')}
            className={`px-2.5 py-1 text-xs rounded cursor-pointer whitespace-nowrap ${
              viewTab === 'UNIVERSE_SCAN'
                ? 'bg-nv-primary text-nv-on-primary font-semibold'
                : 'text-nv-ink-muted hover:text-nv-ink'
            }`}
          >
            Universe Month Scanner ({monthScanRows.length})
          </button>
          <button
            type="button"
            data-testid="seasonality-tab-sectors"
            onClick={() => setViewTab('SECTOR_MATRIX')}
            className={`px-2.5 py-1 text-xs rounded cursor-pointer whitespace-nowrap ${
              viewTab === 'SECTOR_MATRIX'
                ? 'bg-nv-primary text-nv-on-primary font-semibold'
                : 'text-nv-ink-muted hover:text-nv-ink'
            }`}
          >
            Sector Matrix ({sectorMatrixRows.length})
          </button>
          <button
            type="button"
            data-testid="seasonality-tab-heatmap"
            onClick={() => setViewTab('SINGLE_HEATMAP')}
            className={`px-2.5 py-1 text-xs rounded cursor-pointer whitespace-nowrap ${
              viewTab === 'SINGLE_HEATMAP'
                ? 'bg-nv-primary text-nv-on-primary font-semibold'
                : 'text-nv-ink-muted hover:text-nv-ink'
            }`}
          >
            Single Stock 5Y/10Y Heatmap
          </button>
        </div>
      </div>

      {viewTab === 'UNIVERSE_SCAN' ? (
        <div className="space-y-3" data-testid="universe-month-seasonality-scanner">
          {/* Month Pills + Strictness Filters */}
          <div className="bg-nv-surface border border-nv-border rounded-lg p-3 space-y-2.5">
            <div className="flex flex-wrap items-center gap-1">
              {['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'].map((m, idx) => (
                <button
                  key={m}
                  type="button"
                  data-testid={`seasonality-month-${m.toLowerCase()}`}
                  onClick={() => setScanMonth(idx)}
                  className={`px-2.5 py-1 text-xs font-mono rounded border cursor-pointer transition-colors ${
                    scanMonth === idx
                      ? 'bg-nv-primary text-nv-on-primary border-nv-primary font-semibold'
                      : 'bg-nv-canvas text-nv-ink-muted border-nv-border hover:text-nv-ink'
                  }`}
                >
                  {m}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-nv-border">
              <div className="flex flex-wrap items-center gap-2 text-[11px]">
                <label className="inline-flex items-center gap-1.5 text-nv-ink-muted">
                  Up in at least
                  <select
                    value={minWinRate}
                    onChange={(e) => setMinWinRate(Number(e.target.value))}
                    className="h-7 px-2 bg-nv-canvas border border-nv-border rounded font-mono text-nv-ink"
                  >
                    <option value={50}>50% of years</option>
                    <option value={60}>60% of years</option>
                    <option value={70}>70% of years</option>
                    <option value={80}>80% of years</option>
                    <option value={90}>90% of years</option>
                  </select>
                </label>

                <label className="inline-flex items-center gap-1.5 text-nv-ink-muted">
                  Avg Return
                  <select
                    value={minAvgRet}
                    onChange={(e) => setMinAvgRet(Number(e.target.value))}
                    className="h-7 px-2 bg-nv-canvas border border-nv-border rounded font-mono text-nv-ink"
                  >
                    <option value={-100}>Any</option>
                    <option value={0}>&gt; 0%</option>
                    <option value={2}>≥ 2%</option>
                    <option value={4}>≥ 4%</option>
                  </select>
                </label>

                <label className="inline-flex items-center gap-1.5 text-nv-ink-muted">
                  Universe
                  <select
                    value={scanUniverse}
                    onChange={(e) => setScanUniverse(e.target.value as 'ALL' | 'FNO' | 'NIFTY50')}
                    className="h-7 px-2 bg-nv-canvas border border-nv-border rounded text-nv-ink"
                  >
                    <option value="ALL">All Loaded ({stocks.length})</option>
                    <option value="FNO">F&amp;O Only</option>
                    <option value="NIFTY50">Nifty 50</option>
                  </select>
                </label>

                <label className="inline-flex items-center gap-1.5 text-nv-ink-muted">
                  Sector
                  <select
                    value={scanSector}
                    onChange={(e) => setScanSector(e.target.value)}
                    className="h-7 px-2 bg-nv-canvas border border-nv-border rounded text-nv-ink max-w-[140px]"
                  >
                    {scanSectors.map((sec) => (
                      <option key={sec} value={sec}>
                        {sec === 'ALL' ? 'All Sectors' : sec}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="inline-flex items-center gap-1.5 text-nv-ink-muted">
                  Sort
                  <select
                    value={scanSort}
                    onChange={(e) => setScanSort(e.target.value as 'WIN_RATE' | 'AVG_RETURN' | 'RS')}
                    className="h-7 px-2 bg-nv-canvas border border-nv-border rounded text-nv-ink"
                  >
                    <option value="WIN_RATE">Win Rate</option>
                    <option value="AVG_RETURN">Avg Return</option>
                    <option value="RS">RS Rating</option>
                  </select>
                </label>
              </div>

              <span className="text-[11px] font-mono text-nv-ink-muted">
                {monthScanRows.length} of {stocks.length} stocks match
              </span>
            </div>
          </div>

          <div className="bg-nv-surface border border-nv-border rounded-lg overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-nv-border bg-nv-canvas/60 text-[10.5px] uppercase tracking-wider text-nv-ink-muted font-mono">
                  <th className="py-2 px-3">Stock · Sector</th>
                  <th className="py-2 px-2.5 text-right">Price / 1D</th>
                  <th className="py-2 px-2.5">Stage · RS</th>
                  <th className="py-2 px-2.5 text-right">Years Up</th>
                  <th className="py-2 px-2.5 text-right">Win Rate</th>
                  <th className="py-2 px-2.5 text-right">Avg Return</th>
                  <th className="py-2 px-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-nv-border">
                {monthScanRows.slice(0, 80).map((row) => (
                  <tr key={row.ticker} className="hover:bg-nv-surface-hover/50">
                    <td className="py-2 px-3">
                      <button
                        type="button"
                        onClick={() => onInspectStock(row.ticker)}
                        className="font-mono font-bold text-nv-ink hover:text-nv-info cursor-pointer"
                      >
                        {row.ticker}
                      </button>
                      {row.isFno && <span className="ml-1.5 text-[9.5px] font-mono text-nv-info">F&amp;O</span>}
                      <div className="text-[10.5px] text-nv-ink-subtle truncate max-w-[170px]">{row.sector}</div>
                    </td>
                    <td className="py-2 px-2.5 text-right font-mono">
                      <div className="text-nv-ink">₹{row.cmp.toLocaleString('en-IN', { maximumFractionDigits: 1 })}</div>
                      <div className={`text-[10.5px] ${row.change1dPct >= 0 ? 'text-nv-positive' : 'text-nv-negative'}`}>
                        {row.change1dPct >= 0 ? '+' : ''}{row.change1dPct.toFixed(1)}%
                      </div>
                    </td>
                    <td className="py-2 px-2.5 font-mono text-[11px]">
                      <span className="text-nv-positive font-semibold">{row.stageShort}</span>
                      <span className="text-nv-ink-muted"> · RS {row.rsRating}</span>
                    </td>
                    <td className="py-2 px-2.5 text-right font-mono text-nv-ink">
                      {row.yearsUp} of {row.sampleYears}
                    </td>
                    <td className="py-2 px-2.5 text-right font-mono font-bold text-nv-positive">
                      {row.winRatePct}%
                    </td>
                    <td className={`py-2 px-2.5 text-right font-mono font-semibold ${row.avgReturnPct >= 0 ? 'text-nv-positive' : 'text-nv-negative'}`}>
                      {row.avgReturnPct >= 0 ? '+' : ''}{row.avgReturnPct.toFixed(1)}%
                    </td>
                    <td className="py-2 px-3 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => {
                            setSymbolInput(row.ticker);
                            setActiveSymbol(row.ticker);
                            setViewTab('SINGLE_HEATMAP');
                          }}
                          className="px-2 py-1 text-[10.5px] font-medium bg-nv-canvas hover:bg-nv-surface-2 border border-nv-border rounded text-nv-info cursor-pointer"
                        >
                          10Y Grid
                        </button>
                        {onOpenChart && (
                          <button
                            type="button"
                            onClick={() => onOpenChart(row.ticker)}
                            className="p-1 rounded bg-nv-canvas hover:bg-nv-surface-2 border border-nv-border text-nv-ink-muted hover:text-nv-ink cursor-pointer"
                            title="Open Chart"
                          >
                            <CandlestickChart className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
                {monthScanRows.length === 0 && (
                  <tr>
                    <td colSpan={7} className="py-8 text-center text-xs text-nv-ink-muted">
                      No stocks match those seasonality thresholds. Lower Min Win Rate or Avg Return.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      ) : viewTab === 'SECTOR_MATRIX' ? (
        <div className="bg-nv-surface border border-nv-border rounded-lg overflow-hidden" data-testid="sector-seasonality-matrix">
          <div className="px-3.5 py-2.5 border-b border-nv-border flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-xs font-semibold text-nv-ink">
                NSE Sector Seasonality Heatmap (Jan–Dec Monthly Avg Return &amp; Win Rate)
              </div>
              <div className="text-[11px] text-nv-ink-muted">
                Aggregated across all Nifty 500 constituents per sector. Click any sector to scan its stocks.
              </div>
            </div>
            <span className="text-[10.5px] font-mono text-nv-ink-subtle">
              Current Month: {['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][new Date().getMonth()]}
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-[11px] font-mono">
              <thead className="bg-nv-canvas text-nv-ink-subtle border-b border-nv-border">
                <tr>
                  <th className="px-3 py-2 text-left sticky left-0 bg-nv-canvas z-10">Sector</th>
                  <th className="px-2 py-2 text-right">N</th>
                  <th className="px-2 py-2 text-right">RS</th>
                  <th className="px-2 py-2 text-right">S2%</th>
                  {['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'].map((m, idx) => (
                    <th
                      key={m}
                      className={`px-2 py-2 text-center ${
                        idx === new Date().getMonth() ? 'text-nv-accent font-bold' : ''
                      }`}
                    >
                      {m}
                    </th>
                  ))}
                  <th className="px-2.5 py-2 text-left">Best</th>
                  <th className="px-2.5 py-2 text-left">Worst</th>
                  <th className="px-2.5 py-2 text-right">5Y/10Y</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-nv-border/50">
                {sectorMatrixRows.map((row) => {
                  const indexSym = resolveSectorIndexSymbol(row.sector);
                  return (
                  <tr
                    key={row.sector}
                    onClick={() => {
                      setScanSector(row.sector);
                      setViewTab('UNIVERSE_SCAN');
                    }}
                    className="hover:bg-nv-surface-hover/60 cursor-pointer"
                  >
                    <td className="px-3 py-2 font-sans font-semibold text-nv-ink sticky left-0 bg-nv-surface z-10 whitespace-nowrap">
                      {row.sector}
                    </td>
                    <td className="px-2 py-2 text-right text-nv-ink-muted num">{row.stockCount}</td>
                    <td className="px-2 py-2 text-right text-nv-accent num">{row.avgRs}</td>
                    <td className="px-2 py-2 text-right text-nv-ink num">{row.stage2Pct}%</td>
                    {row.months.map((c) => (
                      <td
                        key={c.monthIndex}
                        className={`px-1.5 py-1.5 text-center num ${heatCellClass(c.avgReturnPct)} ${
                          c.monthIndex === new Date().getMonth() ? 'ring-1 ring-inset ring-nv-accent/60' : ''
                        }`}
                        title={
                          c.avgReturnPct !== null
                            ? `${row.sector} ${c.monthShort}: Avg ${c.avgReturnPct > 0 ? '+' : ''}${c.avgReturnPct.toFixed(1)}% · Win ${c.winRatePct?.toFixed(0)}% (n=${c.sampleSize})`
                            : 'No data'
                        }
                      >
                        {c.avgReturnPct !== null ? (
                          <div>
                            <div>
                              {c.avgReturnPct > 0 ? '+' : ''}
                              {c.avgReturnPct.toFixed(1)}%
                            </div>
                            <div className="text-[9px] opacity-75">
                              {c.winRatePct?.toFixed(0)}%W
                            </div>
                          </div>
                        ) : (
                          '—'
                        )}
                      </td>
                    ))}
                    <td className="px-2.5 py-2 text-emerald-400 whitespace-nowrap">
                      {row.bestMonth.monthShort}{' '}
                      {row.bestMonth.avgReturnPct !== null
                        ? `(${row.bestMonth.avgReturnPct > 0 ? '+' : ''}${row.bestMonth.avgReturnPct.toFixed(1)}%)`
                        : ''}
                    </td>
                    <td className="px-2.5 py-2 text-rose-400 whitespace-nowrap">
                      {row.worstMonth.monthShort}{' '}
                      {row.worstMonth.avgReturnPct !== null
                        ? `(${row.worstMonth.avgReturnPct > 0 ? '+' : ''}${row.worstMonth.avgReturnPct.toFixed(1)}%)`
                        : ''}
                    </td>
                    <td className="px-2.5 py-2 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setSymbolInput(indexSym);
                          setActiveSymbol(indexSym);
                          setViewTab('SINGLE_HEATMAP');
                        }}
                        className="px-2 py-0.5 rounded bg-nv-accent/15 text-nv-accent border border-nv-accent/35 hover:bg-nv-accent/25 text-[10px] font-semibold cursor-pointer"
                        title={`Open 5Y/10Y multi-year heatmap for ${indexSym}`}
                      >
                        {indexSym}
                      </button>
                    </td>
                  </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
      <>
      {/* Symbol Search (Supports ANY NSE ticker including beyond Nifty 500) */}
      <div className="bg-nv-surface border border-nv-border rounded-lg p-3 flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <form onSubmit={handleSearchSubmit} className="inline-flex items-center gap-1.5">
            <div className="relative">
              <Calendar className="w-3.5 h-3.5 text-nv-info absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                data-testid="seasonality-symbol-input"
                value={symbolInput}
                onChange={(e) => setSymbolInput(e.target.value.toUpperCase())}
                placeholder="Any NSE symbol (e.g. RELIANCE, CDSL)..."
                className="h-7.5 pl-8 pr-2.5 w-60 text-xs font-mono bg-nv-canvas border border-nv-border rounded text-nv-ink focus:outline-none focus:border-nv-border-strong"
              />
            </div>
            <button
              type="submit"
              data-testid="seasonality-load-btn"
              className="h-7.5 px-3 text-xs font-semibold bg-nv-primary text-nv-on-primary rounded cursor-pointer whitespace-nowrap shrink-0"
            >
              Analyze
            </button>
          </form>

          <div className="flex flex-wrap items-center gap-1">
            {QUICK_SEASONALITY_SYMBOLS.map((q) => (
              <button
                key={q.sym}
                type="button"
                onClick={() => {
                  setSymbolInput(q.sym);
                  setActiveSymbol(q.sym);
                }}
                className={`px-2 py-1 text-[11px] font-mono rounded border cursor-pointer whitespace-nowrap shrink-0 ${
                  activeSymbol === q.sym
                    ? 'bg-nv-info/15 text-nv-info border-nv-info/40 font-semibold'
                    : 'bg-nv-canvas text-nv-ink-muted border-nv-border hover:text-nv-ink'
                }`}
              >
                {q.label}
              </button>
            ))}
          </div>
        </div>

        <div className="inline-flex items-center gap-1 bg-nv-canvas border border-nv-border rounded p-0.5">
          {(['5y', '10y'] as const).map((r) => (
            <button
              key={r}
              type="button"
              onClick={() => setRange(r)}
              className={`px-2.5 py-1 text-[11px] font-mono rounded cursor-pointer whitespace-nowrap shrink-0 ${
                range === r
                  ? 'bg-nv-primary text-nv-on-primary font-semibold'
                  : 'text-nv-ink-muted hover:text-nv-ink'
              }`}
            >
              {r.toUpperCase()} History
            </button>
          ))}
        </div>
      </div>

      {loading && (
        <div className="bg-nv-surface border border-nv-border rounded-lg p-8 flex items-center justify-center gap-2 text-xs text-nv-ink-muted">
          <Loader2 className="w-4 h-4 animate-spin text-nv-info" />
          <span>Fetching multi-year NSE monthly seasonality for {activeSymbol}...</span>
        </div>
      )}

      {!loading && errorMsg && (
        <div className="bg-nv-surface border border-nv-negative/40 rounded-lg p-4 text-xs text-nv-negative">
          {errorMsg}
        </div>
      )}

      {!loading && analysis && (
        <>
          {/* 4-Card Seasonal Edge Summary */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="bg-nv-surface border border-nv-border rounded-lg px-3.5 py-2.5">
              <div className="text-[10.5px] uppercase tracking-wider text-nv-ink-muted">
                Current Month ({analysis.currentMonthCell?.monthShort})
              </div>
              <div className="mt-1 flex items-baseline justify-between">
                <span
                  className={`font-mono text-lg font-bold ${
                    (analysis.currentMonthCell?.avgReturnPct ?? 0) >= 0
                      ? 'text-nv-positive'
                      : 'text-nv-negative'
                  }`}
                >
                  {(analysis.currentMonthCell?.avgReturnPct ?? 0) >= 0 ? '+' : ''}
                  {analysis.currentMonthCell?.avgReturnPct.toFixed(2)}%
                </span>
                <span className="font-mono text-[11px] text-nv-ink-muted">
                  Win {analysis.currentMonthCell?.winRatePct}%
                </span>
              </div>
            </div>

            <div className="bg-nv-surface border border-nv-border rounded-lg px-3.5 py-2.5">
              <div className="text-[10.5px] uppercase tracking-wider text-nv-ink-muted">
                Next Month ({analysis.nextMonthCell?.monthShort})
              </div>
              <div className="mt-1 flex items-baseline justify-between">
                <span
                  className={`font-mono text-lg font-bold ${
                    (analysis.nextMonthCell?.avgReturnPct ?? 0) >= 0
                      ? 'text-nv-positive'
                      : 'text-nv-negative'
                  }`}
                >
                  {(analysis.nextMonthCell?.avgReturnPct ?? 0) >= 0 ? '+' : ''}
                  {analysis.nextMonthCell?.avgReturnPct.toFixed(2)}%
                </span>
                <span className="font-mono text-[11px] text-nv-ink-muted">
                  Win {analysis.nextMonthCell?.winRatePct}%
                </span>
              </div>
            </div>

            <div className="bg-nv-surface border border-nv-border rounded-lg px-3.5 py-2.5">
              <div className="text-[10.5px] uppercase tracking-wider text-nv-ink-muted">
                Strongest Month
              </div>
              <div className="mt-1 flex items-baseline justify-between">
                <span className="font-mono text-lg font-bold text-nv-positive">
                  {analysis.bestMonth?.monthShort} (+{analysis.bestMonth?.avgReturnPct.toFixed(1)}%)
                </span>
                <span className="font-mono text-[11px] text-nv-ink-muted">
                  {analysis.bestMonth?.winRatePct}% win
                </span>
              </div>
            </div>

            <div className="bg-nv-surface border border-nv-border rounded-lg px-3.5 py-2.5">
              <div className="text-[10.5px] uppercase tracking-wider text-nv-ink-muted">
                Weakest Month
              </div>
              <div className="mt-1 flex items-baseline justify-between">
                <span className="font-mono text-lg font-bold text-nv-negative">
                  {analysis.worstMonth?.monthShort} ({analysis.worstMonth?.avgReturnPct.toFixed(1)}%)
                </span>
                <span className="font-mono text-[11px] text-nv-ink-muted">
                  {analysis.yearsCovered} yrs
                </span>
              </div>
            </div>
          </div>

          {/* Jan-Dec Bar Chart */}
          <div className="bg-nv-surface border border-nv-border rounded-lg p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
              <div>
                <h3 className="text-xs font-semibold text-nv-ink">
                  {analysis.label} ({analysis.symbol}) — Monthly Average Return %
                </h3>
                <p className="text-[11px] text-nv-ink-muted">
                  {analysis.sourceLabel} · {analysis.yearsCovered} calendar years analyzed
                </p>
              </div>
            </div>

            <div className="h-56 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={analysis.months} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.12)" />
                  <XAxis dataKey="monthShort" tick={{ fontSize: 11, fill: '#94a3b8' }} />
                  <YAxis
                    tick={{ fontSize: 11, fill: '#94a3b8' }}
                    tickFormatter={(v: number) => `${v}%`}
                  />
                  <ReferenceLine y={0} stroke="#475569" />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#0f172a',
                      borderColor: '#334155',
                      fontSize: '11px',
                    }}
                    formatter={(val, _name, item) => {
                      const num = typeof val === 'number' ? val : Number(val ?? 0);
                      const payload = item?.payload as { winRatePct?: number; medianReturnPct?: number };
                      return [
                        `${num >= 0 ? '+' : ''}${num.toFixed(2)}% (Median ${
                          (payload?.medianReturnPct ?? 0) >= 0 ? '+' : ''
                        }${payload?.medianReturnPct ?? 0}% · Win ${payload?.winRatePct ?? 0}%)`,
                        'Avg Return',
                      ];
                    }}
                  />
                  <Bar dataKey="avgReturnPct" radius={[3, 3, 0, 0]} isAnimationActive={false}>
                    {analysis.months.map((entry) => (
                      <Cell
                        key={entry.monthShort}
                        fill={entry.avgReturnPct >= 0 ? '#10b981' : '#f43f5e'}
                      />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Year × Month Heatmap Matrix */}
          <div className="bg-nv-surface border border-nv-border rounded-lg overflow-x-auto">
            <div className="px-3.5 py-2 border-b border-nv-border flex items-center justify-between">
              <span className="text-xs font-semibold text-nv-ink">
                Year × Month Return Heatmap (%)
              </span>
              <span className="text-[11px] font-mono text-nv-ink-muted">
                Win Rate &amp; Average Row at Bottom
              </span>
            </div>
            <table className="w-full text-right border-collapse font-mono text-[11px]">
              <thead>
                <tr className="border-b border-nv-border bg-nv-canvas/60 text-nv-ink-muted">
                  <th className="py-2 px-3 text-left">Year</th>
                  {analysis.months.map((m) => (
                    <th key={m.monthShort} className="py-2 px-2">
                      {m.monthShort}
                    </th>
                  ))}
                  <th className="py-2 px-3">YTD</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-nv-border">
                {analysis.yearlyGrid.map((row) => (
                  <tr key={row.year}>
                    <td className="py-1.5 px-3 text-left font-bold text-nv-ink">{row.year}</td>
                    {row.months.map((val, idx) => (
                      <td key={idx} className={`py-1.5 px-2 ${heatCellClass(val)}`}>
                        {val === null ? '—' : `${val >= 0 ? '+' : ''}${val.toFixed(1)}`}
                      </td>
                    ))}
                    <td
                      className={`py-1.5 px-3 font-bold ${
                        (row.ytdPct ?? 0) >= 0 ? 'text-nv-positive' : 'text-nv-negative'
                      }`}
                    >
                      {row.ytdPct === null
                        ? '—'
                        : `${row.ytdPct >= 0 ? '+' : ''}${row.ytdPct.toFixed(1)}%`}
                    </td>
                  </tr>
                ))}
                <tr className="bg-nv-canvas/80 border-t-2 border-nv-border-strong font-semibold">
                  <td className="py-2 px-3 text-left text-nv-ink">Avg %</td>
                  {analysis.months.map((m) => (
                    <td
                      key={m.monthShort}
                      className={`py-2 px-2 ${
                        m.avgReturnPct >= 0 ? 'text-nv-positive' : 'text-nv-negative'
                      }`}
                    >
                      {m.avgReturnPct >= 0 ? '+' : ''}
                      {m.avgReturnPct.toFixed(1)}
                    </td>
                  ))}
                  <td className="py-2 px-3 text-nv-ink-muted">—</td>
                </tr>
                <tr className="bg-nv-canvas/60">
                  <td className="py-1.5 px-3 text-left text-nv-ink-muted">Win %</td>
                  {analysis.months.map((m) => (
                    <td key={m.monthShort} className="py-1.5 px-2 text-nv-ink-muted">
                      {Math.round(m.winRatePct)}%
                    </td>
                  ))}
                  <td className="py-1.5 px-3 text-nv-ink-muted">—</td>
                </tr>
              </tbody>
            </table>
          </div>
        </>
      )}

      {/* Indus Edge: Stage 2 + Seasonal Tailwind Confluence Table */}
      <div className="bg-nv-surface border border-nv-border rounded-lg overflow-x-auto">
        <div className="px-3.5 py-2.5 border-b border-nv-border flex items-center justify-between">
          <div className="flex items-center gap-1.5">
            <GitCompareArrows className="w-3.5 h-3.5 text-nv-positive" />
            <span className="text-xs font-semibold text-nv-ink">
              Seasonal Tailwind × Stage 2 Confluence Leaders (Nifty 500)
            </span>
          </div>
          <span className="text-[11px] font-mono text-nv-ink-muted">
            Click any ticker to load its 5Y calendar heatmap above
          </span>
        </div>
        <table className="w-full text-left border-collapse text-xs">
          <thead>
            <tr className="border-b border-nv-border bg-nv-canvas/60 text-[10.5px] uppercase tracking-wider text-nv-ink-muted font-mono">
              <th className="py-2 px-3">Ticker · Sector</th>
              <th className="py-2 px-2.5 text-right">CMP / 1D</th>
              <th className="py-2 px-2.5">Stage · RS</th>
              <th className="py-2 px-2.5 text-right">Up Months (12M)</th>
              <th className="py-2 px-2.5 text-right">Best Month</th>
              <th className="py-2 px-2.5">Confluence</th>
              <th className="py-2 px-3 text-right">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-nv-border">
            {seasonalLeaders.map((row) => (
              <tr key={row.ticker} className="hover:bg-nv-surface-hover/50">
                <td className="py-2 px-3">
                  <button
                    type="button"
                    onClick={() => {
                      setSymbolInput(row.ticker);
                      setActiveSymbol(row.ticker);
                    }}
                    className="font-mono font-bold text-nv-ink hover:text-nv-info cursor-pointer"
                  >
                    {row.ticker}
                  </button>
                  <div className="text-[10.5px] text-nv-ink-subtle">{row.sector}</div>
                </td>
                <td className="py-2 px-2.5 text-right font-mono">
                  <div className="text-nv-ink">
                    ₹{row.cmp.toLocaleString('en-IN', { maximumFractionDigits: 1 })}
                  </div>
                  <div
                    className={`text-[10.5px] ${
                      row.change1dPct >= 0 ? 'text-nv-positive' : 'text-nv-negative'
                    }`}
                  >
                    {row.change1dPct >= 0 ? '+' : ''}
                    {row.change1dPct.toFixed(1)}%
                  </div>
                </td>
                <td className="py-2 px-2.5 font-mono text-[11px]">
                  <span className="text-nv-positive font-semibold">{row.stageShort}</span>
                  <span className="text-nv-ink-muted"> · RS {row.rsRating}</span>
                </td>
                <td className="py-2 px-2.5 text-right font-mono text-nv-ink">
                  {row.positiveMonthsCount} / 11
                </td>
                <td className="py-2 px-2.5 text-right font-mono text-nv-positive">
                  {row.bestRecentMonthLabel} (+{row.bestRecentMonthPct.toFixed(1)}%)
                </td>
                <td className="py-2 px-2.5 text-[11px] font-medium">
                  <span
                    className={
                      row.seasonalTailwindTag === 'SEASONAL_STAGE2_TAILWIND'
                        ? 'text-nv-positive font-semibold'
                        : row.seasonalTailwindTag === 'SEASONAL_HEADWIND'
                        ? 'text-nv-negative'
                        : 'text-nv-info'
                    }
                  >
                    {row.seasonalTailwindTag === 'SEASONAL_STAGE2_TAILWIND'
                      ? 'Stage 2 + Seasonal Tailwind'
                      : row.seasonalTailwindTag === 'SEASONAL_HEADWIND'
                      ? 'Seasonal Headwind'
                      : 'Positive Momentum'}
                  </span>
                </td>
                <td className="py-2 px-3 text-right">
                  <div className="inline-flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => {
                        setSymbolInput(row.ticker);
                        setActiveSymbol(row.ticker);
                      }}
                      className="px-2 py-1 text-[10.5px] font-medium bg-nv-canvas hover:bg-nv-surface-2 border border-nv-border rounded text-nv-info cursor-pointer whitespace-nowrap"
                    >
                      5Y Matrix
                    </button>
                    {onOpenChart && (
                      <button
                        type="button"
                        onClick={() => onOpenChart(row.ticker)}
                        className="p-1 rounded bg-nv-canvas hover:bg-nv-surface-2 border border-nv-border text-nv-ink-muted hover:text-nv-ink cursor-pointer"
                        title="Open Chart"
                      >
                        <CandlestickChart className="w-3.5 h-3.5" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onInspectStock(row.ticker)}
                      className="p-1 rounded bg-nv-canvas hover:bg-nv-surface-2 border border-nv-border text-nv-ink-muted hover:text-nv-ink cursor-pointer"
                      title="Inspect Stock"
                    >
                      <Eye className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      </>
      )}
    </div>
  );
};
