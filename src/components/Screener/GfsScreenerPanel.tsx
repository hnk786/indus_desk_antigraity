import React, { useCallback, useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  CandlestickChart,
  Check,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Filter,
  Loader2,
  RefreshCw,
  Search,
  Send,
  Sparkles,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import type { StockRecord } from '../../types/market';
import type { GfsParams } from '../../../server/engines/gfsEngine';
import type { GfsWatchlistScanItem } from '../../../server/services/gfsService';
import { isNifty50Ticker, isNiftyFnoTicker } from '../../data/nseUniverses';
import { formatInr, formatSignedPct } from '../../utils/analytics';
import { getDisplaySector } from '../../utils/stockDisplay';
import { GradeBadge } from '../ui/Badges';
import type { QuickChartOpenOptions } from '../Modals/QuickChartDrawer';

interface GfsScreenerPanelProps {
  stocks: StockRecord[];
  watchlistSet?: Set<string>;
  onToggleWatchlist?: (ticker: string) => void;
  onInspectStock: (ticker: string) => void;
  onOpenChart?: (ticker: string, strategyId?: string) => void;
  onQuickChart?: (ticker: string, options?: QuickChartOpenOptions) => void;
  onOpenPositionSizer?: (ticker: string, stopPrice?: number) => void;
  onSendToChartsWatchlist?: (name: string, tickers: string[], strategyId?: string) => void;
}

type GfsSideFilter = 'ALL' | 'BULL' | 'BEAR';
type GfsStageFilter = 'ALL' | 'ACTIONABLE' | 'ACTIVE' | 'PENDING' | 'SIG' | 'ZONE_WATCH' | 'TREND_ALIGNED';

export const GfsScreenerPanel: React.FC<GfsScreenerPanelProps> = ({
  stocks,
  watchlistSet,
  onToggleWatchlist,
  onInspectStock,
  onOpenChart,
  onQuickChart,
  onOpenPositionSizer,
  onSendToChartsWatchlist,
}) => {
  const [universeScope, setUniverseScope] = useState<'NIFTY50' | 'FNO' | 'NIFTY500' | 'ALL'>('FNO');
  const [sideFilter, setSideFilter] = useState<GfsSideFilter>('ALL');
  const [stageFilter, setStageFilter] = useState<GfsStageFilter>('ACTIONABLE');
  const [useConfirmedMtw, setUseConfirmedMtw] = useState<boolean>(true);
  const [query, setQuery] = useState('');
  const [sortBy, setSortBy] = useState<'STAGE' | 'TOTAL_R' | 'WIN_RATE' | 'RSI_M' | 'RSI_D'>('STAGE');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');

  const [scanItems, setScanItems] = useState<GfsWatchlistScanItem[]>([]);
  const [isScanning, setIsScanning] = useState(false);
  const [scanStats, setScanStats] = useState<{
    scannedCount: number;
    bullTrendCount: number;
    bearTrendCount: number;
    bullActionableCount: number;
    bearActionableCount: number;
    updatedAtIso: string | null;
  }>({
    scannedCount: 0,
    bullTrendCount: 0,
    bearTrendCount: 0,
    bullActionableCount: 0,
    bearActionableCount: 0,
    updatedAtIso: null,
  });

  const targetTickers = useMemo(() => {
    let base = stocks;
    if (universeScope === 'NIFTY50') {
      base = stocks.filter((s) => isNifty50Ticker(s.ticker));
    } else if (universeScope === 'FNO') {
      base = stocks.filter((s) => isNiftyFnoTicker(s.ticker));
    } else if (universeScope === 'NIFTY500') {
      base = stocks.filter((s) => s.marketCapCr >= 1000);
    }
    return base.map((s) => s.ticker.toUpperCase());
  }, [stocks, universeScope]);

  const handleRunScan = useCallback(async () => {
    if (isScanning || targetTickers.length === 0) return;
    setIsScanning(true);
    try {
      const gfsParams: Partial<GfsParams> = {
        useConfirmed: useConfirmedMtw,
      };
      let brokerHeaders: Record<string, string> = {};
      try {
        const raw = localStorage.getItem('nv_broker_config_v1');
        if (raw) {
          const cfg = JSON.parse(raw);
          if (cfg?.brokerId && cfg?.apiKey) {
            brokerHeaders = {
              'x-broker-id': cfg.brokerId,
              'x-broker-key': cfg.apiKey,
              'x-broker-token': cfg.accessToken || cfg.apiSecret || '',
            };
          }
        }
      } catch {}

      const res = await fetch('/api/charts/gfs-scan', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...brokerHeaders,
        },
        body: JSON.stringify({
          tickers: targetTickers,
          params: gfsParams,
        }),
      });
      const data = (await res.json()) as {
        items?: GfsWatchlistScanItem[];
        scannedCount?: number;
        bullTrendCount?: number;
        bearTrendCount?: number;
        bullActionableCount?: number;
        bearActionableCount?: number;
        updatedAtIso?: string;
      };
      if (res.ok && data && Array.isArray(data.items)) {
        setScanItems(data.items);
        setScanStats({
          scannedCount: data.scannedCount ?? data.items.length,
          bullTrendCount: data.bullTrendCount ?? 0,
          bearTrendCount: data.bearTrendCount ?? 0,
          bullActionableCount: data.bullActionableCount ?? 0,
          bearActionableCount: data.bearActionableCount ?? 0,
          updatedAtIso: data.updatedAtIso ?? new Date().toISOString(),
        });
      }
    } catch {
      // ignore
    } finally {
      setIsScanning(false);
    }
  }, [isScanning, targetTickers, useConfirmedMtw]);

  React.useEffect(() => {
    void handleRunScan();
  }, [universeScope, useConfirmedMtw]);

  const stockMap = useMemo(() => new Map(stocks.map((s) => [s.ticker.toUpperCase(), s])), [stocks]);

  const filteredItems = useMemo(() => {
    const q = query.trim().toUpperCase();
    return scanItems.filter((item) => {
      if (q && !item.symbol.includes(q)) return false;
      if (sideFilter === 'BULL' && item.trendBias !== 'LONG') return false;
      if (sideFilter === 'BEAR' && item.trendBias !== 'SHORT') return false;

      const st = item.setupStage;
      if (stageFilter === 'ACTIONABLE') {
        if (st === 'NEUTRAL' || st.startsWith('TREND_')) return false;
      } else if (stageFilter === 'ACTIVE') {
        if (st !== 'ACTIVE_LONG' && st !== 'ACTIVE_SHORT') return false;
      } else if (stageFilter === 'PENDING') {
        if (st !== 'PENDING_LONG' && st !== 'PENDING_SHORT') return false;
      } else if (stageFilter === 'SIG') {
        if (st !== 'SIG_LONG' && st !== 'SIG_SHORT') return false;
      } else if (stageFilter === 'ZONE_WATCH') {
        if (st !== 'ZONE_WATCH_LONG' && st !== 'ZONE_WATCH_SHORT') return false;
      } else if (stageFilter === 'TREND_ALIGNED') {
        if (st !== 'TREND_LONG' && st !== 'TREND_SHORT') return false;
      }
      return true;
    }).sort((a, b) => {
      let v1 = 0;
      let v2 = 0;
      if (sortBy === 'STAGE') {
        const rank: Record<string, number> = {
          ACTIVE_LONG: 100,
          ACTIVE_SHORT: 100,
          SIG_LONG: 90,
          SIG_SHORT: 90,
          PENDING_LONG: 80,
          PENDING_SHORT: 80,
          ZONE_WATCH_LONG: 65,
          ZONE_WATCH_SHORT: 65,
          TREND_LONG: 40,
          TREND_SHORT: 40,
          NEUTRAL: 10,
        };
        v1 = rank[a.setupStage] ?? 0;
        v2 = rank[b.setupStage] ?? 0;
      } else if (sortBy === 'TOTAL_R') {
        v1 = a.stats.all.totalR ?? 0;
        v2 = b.stats.all.totalR ?? 0;
      } else if (sortBy === 'WIN_RATE') {
        v1 = a.stats.all.winRatePct ?? 0;
        v2 = b.stats.all.winRatePct ?? 0;
      } else if (sortBy === 'RSI_M') {
        v1 = a.rsiM ?? 0;
        v2 = b.rsiM ?? 0;
      } else if (sortBy === 'RSI_D') {
        v1 = a.rsiD ?? 0;
        v2 = b.rsiD ?? 0;
      }
      return sortDir === 'desc' ? v2 - v1 : v1 - v2;
    });
  }, [scanItems, query, sideFilter, stageFilter, sortBy, sortDir]);

  const handleSendBullToWatchlist = () => {
    const ticks = scanItems
      .filter((i) => i.trendBias === 'LONG' || i.setupStage.endsWith('_LONG'))
      .map((i) => i.symbol);
    if (ticks.length > 0 && onSendToChartsWatchlist) {
      onSendToChartsWatchlist('GFS Bullish M+W Watchlist', ticks, '__gfs_rsi_ls');
    }
  };

  const handleSendBearToWatchlist = () => {
    const ticks = scanItems
      .filter((i) => i.trendBias === 'SHORT' || i.setupStage.endsWith('_SHORT'))
      .map((i) => i.symbol);
    if (ticks.length > 0 && onSendToChartsWatchlist) {
      onSendToChartsWatchlist('GFS Bearish M+W Watchlist', ticks, '__gfs_rsi_ls');
    }
  };

  return (
    <div className="space-y-3" data-testid="gfs-screener-panel">
      {/* Top Banner / Controls */}
      <div className="bg-nv-surface border border-nv-border rounded-lg p-3 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <div className="w-7 h-7 rounded bg-nv-accent/15 flex items-center justify-center text-nv-accent">
              <Sparkles className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-nv-ink font-display">
                Grandfather-Father-Son RSI (Long + Short) Screener
              </h2>
              <p className="text-[11px] text-nv-ink-muted">
                Multi-timeframe DWM Scanner: Monthly (M) &amp; Weekly (W) Trend Aligned with Daily (D) Pullback/Rally Zones &amp; R-Multiple Backtests.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={isScanning || scanItems.length === 0}
              onClick={handleSendBullToWatchlist}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold bg-emerald-600/15 hover:bg-emerald-600/25 border border-emerald-500/40 text-emerald-700 dark:text-emerald-300 rounded cursor-pointer disabled:opacity-50"
            >
              <TrendingUp className="w-3.5 h-3.5" />
              <span>Send Bull Picks to Charts</span>
            </button>
            <button
              type="button"
              disabled={isScanning || scanItems.length === 0}
              onClick={handleSendBearToWatchlist}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold bg-rose-600/15 hover:bg-rose-600/25 border border-rose-500/40 text-rose-700 dark:text-rose-300 rounded cursor-pointer disabled:opacity-50"
            >
              <TrendingDown className="w-3.5 h-3.5" />
              <span>Send Bear Picks to Charts</span>
            </button>
            <button
              type="button"
              disabled={isScanning}
              onClick={() => void handleRunScan()}
              className="inline-flex items-center gap-1.5 h-7 px-3 text-xs font-semibold bg-nv-primary hover:bg-nv-primary-hover text-nv-on-primary rounded cursor-pointer disabled:opacity-50"
            >
              {isScanning ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
              <span>{isScanning ? 'Scanning M/W/D...' : 'Run Live Scan'}</span>
            </button>
          </div>
        </div>

        {/* Summary KPI Cards */}
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 pt-1">
          <div className="bg-nv-canvas border border-nv-border rounded p-2">
            <div className="text-[10px] text-nv-ink-muted">Scanned Universe</div>
            <div className="text-sm font-bold num text-nv-ink">
              {scanStats.scannedCount} <span className="text-[10px] font-normal text-nv-ink-muted">stocks</span>
            </div>
          </div>
          <div className="bg-nv-canvas border border-nv-border rounded p-2">
            <div className="text-[10px] text-nv-ink-muted">Bullish M+W Aligned</div>
            <div className="text-sm font-bold num text-emerald-600 dark:text-emerald-400">
              {scanStats.bullTrendCount} <span className="text-[10px] font-normal text-nv-ink-muted">({scanStats.bullActionableCount} act.)</span>
            </div>
          </div>
          <div className="bg-nv-canvas border border-nv-border rounded p-2">
            <div className="text-[10px] text-nv-ink-muted">Bearish M+W Aligned</div>
            <div className="text-sm font-bold num text-rose-600 dark:text-rose-400">
              {scanStats.bearTrendCount} <span className="text-[10px] font-normal text-nv-ink-muted">({scanStats.bearActionableCount} act.)</span>
            </div>
          </div>
          <div className="bg-nv-canvas border border-nv-border rounded p-2">
            <div className="text-[10px] text-nv-ink-muted">Closed M/W Mode</div>
            <div className="text-xs font-bold num text-nv-ink">
              {useConfirmedMtw ? 'Closed Bar [1] (No Repaint)' : 'Live Forming Bar'}
            </div>
          </div>
          <div className="bg-nv-canvas border border-nv-border rounded p-2">
            <div className="text-[10px] text-nv-ink-muted">Last Scanned</div>
            <div className="text-xs font-mono font-medium text-nv-ink truncate">
              {scanStats.updatedAtIso ? new Date(scanStats.updatedAtIso).toLocaleTimeString() : '—'}
            </div>
          </div>
        </div>

        {/* Filter Controls Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <div className="flex flex-wrap items-center gap-2">
            {/* Universe Selector + Explicit F&O Only Checkbox */}
            <div className="inline-flex items-center gap-1 bg-nv-canvas border border-nv-border rounded p-0.5 text-xs">
              {(['FNO', 'NIFTY50', 'NIFTY500', 'ALL'] as const).map((u) => (
                <button
                  key={u}
                  type="button"
                  onClick={() => setUniverseScope(u)}
                  className={`px-2 py-0.5 rounded text-[11px] font-semibold cursor-pointer ${
                    universeScope === u ? 'bg-nv-surface-2 text-nv-ink' : 'text-nv-ink-muted hover:text-nv-ink'
                  }`}
                >
                  {u === 'FNO' ? 'F&O' : u === 'NIFTY50' ? 'Nifty 50' : u === 'NIFTY500' ? 'Nifty 500' : 'All'}
                </button>
              ))}
            </div>
            <label
              className={`inline-flex items-center gap-1.5 h-7 px-2 rounded border text-[11px] font-semibold cursor-pointer whitespace-nowrap select-none ${
                universeScope === 'FNO'
                  ? 'bg-nv-accent/15 border-nv-accent/50 text-nv-accent'
                  : 'bg-nv-canvas border-nv-border text-nv-ink-2 hover:text-nv-ink'
              }`}
              title="Scan strictly F&O eligible stocks only"
            >
              <input
                type="checkbox"
                data-testid="gfs-fno-only-checkbox"
                checked={universeScope === 'FNO'}
                onChange={(e) => setUniverseScope(e.target.checked ? 'FNO' : 'NIFTY500')}
                className="accent-nv-accent cursor-pointer"
              />
              <span>F&amp;O Only</span>
            </label>

            {/* Side Filter */}
            <div className="inline-flex items-center gap-1 bg-nv-canvas border border-nv-border rounded p-0.5 text-xs">
              {(['ALL', 'BULL', 'BEAR'] as const).map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => setSideFilter(s)}
                  className={`px-2 py-0.5 rounded text-[11px] font-semibold cursor-pointer ${
                    sideFilter === s ? 'bg-nv-surface-2 text-nv-ink' : 'text-nv-ink-muted hover:text-nv-ink'
                  }`}
                >
                  {s === 'BULL' ? '▲ Bullish' : s === 'BEAR' ? '▼ Bearish' : 'All Sides'}
                </button>
              ))}
            </div>

            {/* Stage Filter */}
            <select
              value={stageFilter}
              onChange={(e) => setStageFilter(e.target.value as GfsStageFilter)}
              aria-label="Filter GFS setup stage"
              className="h-7 px-2 rounded bg-nv-canvas border border-nv-border text-xs text-nv-ink focus:outline-none cursor-pointer"
            >
              <option value="ACTIONABLE">Actionable Setups (Active/Pending/SIG)</option>
              <option value="ALL">All Scan Results</option>
              <option value="ACTIVE">Active Trades Only</option>
              <option value="PENDING">Pending Breakout / Breakdown</option>
              <option value="SIG">Signal Candlestick (SIG)</option>
              <option value="ZONE_WATCH">In Pullback / Rally Zone</option>
              <option value="TREND_ALIGNED">M+W Trend Aligned</option>
            </select>
          </div>

          <div className="flex items-center gap-2">
            <label className="inline-flex items-center gap-1.5 text-xs text-nv-ink cursor-pointer">
              <input
                type="checkbox"
                checked={useConfirmedMtw}
                onChange={(e) => setUseConfirmedMtw(e.target.checked)}
                className="accent-nv-accent"
              />
              <span>Closed M/W RSI [1]</span>
            </label>

            <div className="relative">
              <Search className="w-3.5 h-3.5 absolute left-2 top-1/2 -translate-y-1/2 text-nv-ink-muted pointer-events-none" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search ticker..."
                className="h-7 pl-7 pr-2 rounded bg-nv-canvas border border-nv-border text-xs text-nv-ink placeholder:text-nv-ink-subtle focus:outline-none w-32"
              />
            </div>
          </div>
        </div>
      </div>

      {/* Screener Results Table */}
      <div className="bg-nv-surface border border-nv-border rounded-lg overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-nv-surface-2 border-b border-nv-border text-[11px] font-semibold text-nv-ink-muted">
                <th className="px-3 py-2">Stock / Name</th>
                <th className="px-3 py-2">Setup Stage</th>
                <th className="px-3 py-2 text-center">Grandfather (M)</th>
                <th className="px-3 py-2 text-center">Father (W)</th>
                <th className="px-3 py-2 text-center">Son (Daily)</th>
                <th className="px-3 py-2 text-right">CMP (₹)</th>
                <th className="px-3 py-2 text-right">Entry / SL / T1</th>
                <th className="px-3 py-2 text-right">5Y Backtest (All R)</th>
                <th className="px-3 py-2 text-center">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-nv-border num">
              {filteredItems.length > 0 ? (
                filteredItems.map((item) => {
                  const st = stockMap.get(item.symbol);
                  const isLong = item.side === 'LONG' || item.trendBias === 'LONG';
                  const stageBadgeCls =
                    item.setupStage.startsWith('ACTIVE_')
                      ? 'bg-emerald-600 text-white font-bold'
                      : item.setupStage.startsWith('SIG_')
                      ? 'bg-amber-500 text-slate-950 font-bold'
                      : item.setupStage.startsWith('PENDING_')
                      ? 'bg-sky-500/20 text-nv-info border border-sky-500/40 font-semibold'
                      : 'bg-nv-surface-2 text-nv-ink-2 border border-nv-border';

                  return (
                    <tr key={item.symbol} className="hover:bg-nv-surface-hover transition-colors">
                      <td className="px-3 py-2">
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => onInspectStock(item.symbol)}
                            className="font-semibold text-nv-ink hover:underline cursor-pointer"
                          >
                            {item.symbol}
                          </button>
                          {st && <GradeBadge grade={st.vgmGrade} />}
                        </div>
                        <div className="text-[10px] text-nv-ink-subtle truncate max-w-[150px]">
                          {st ? getDisplaySector(st) : 'Equity'}
                        </div>
                      </td>

                      <td className="px-3 py-2">
                        <span className={`inline-block px-1.5 py-0.5 rounded text-[10px] font-mono ${stageBadgeCls}`}>
                          {item.setupStage.replace('_', ' ')}
                        </span>
                        <div className="text-[9.5px] text-nv-ink-subtle truncate max-w-[160px]">
                          {item.reasons[0] ?? ''}
                        </div>
                      </td>

                      <td className="px-3 py-2 text-center font-bold">
                        <span
                          title={`Monthly RSI (Closed): ${item.rsiMClosed?.toFixed(2) ?? '—'} | Live: ${item.rsiMLive?.toFixed(2) ?? '—'}`}
                          className={`px-1 py-0.5 rounded cursor-help ${
                            (item.rsiM ?? 0) > 60
                              ? 'text-emerald-600 dark:text-emerald-400 bg-emerald-500/10'
                              : (item.rsiM ?? 100) < 40
                              ? 'text-rose-600 dark:text-rose-400 bg-rose-500/10'
                              : 'text-nv-ink-muted'
                          }`}
                        >
                          {item.rsiM !== null ? item.rsiM.toFixed(1) : '—'}
                        </span>
                      </td>

                      <td className="px-3 py-2 text-center font-bold">
                        <span
                          title={`Weekly RSI (Closed): ${item.rsiWClosed?.toFixed(2) ?? '—'} | Live: ${item.rsiWLive?.toFixed(2) ?? '—'}`}
                          className={`px-1 py-0.5 rounded cursor-help ${
                            (item.rsiW ?? 0) > 60
                              ? 'text-emerald-600 dark:text-emerald-400 bg-emerald-500/10'
                              : (item.rsiW ?? 100) < 40
                              ? 'text-rose-600 dark:text-rose-400 bg-rose-500/10'
                              : 'text-nv-ink-muted'
                          }`}
                        >
                          {item.rsiW !== null ? item.rsiW.toFixed(1) : '—'}
                        </span>
                      </td>

                      <td className="px-3 py-2 text-center font-bold">
                        <span
                          title={`Daily RSI (Son): ${item.rsiD?.toFixed(2) ?? '—'} (Zone Check: L=[38-45], S=[55-62])`}
                          className={`px-1.5 py-0.5 rounded cursor-help ${
                            item.inZoneL
                              ? 'bg-emerald-600 text-white'
                              : item.inZoneS
                              ? 'bg-rose-600 text-white'
                              : 'bg-nv-surface-2 text-nv-ink-2 border border-nv-border'
                          }`}
                        >
                          {item.rsiD !== null ? item.rsiD.toFixed(1) : '—'}
                        </span>
                      </td>

                      <td className="px-3 py-2 text-right font-bold text-nv-ink">
                        {formatInr(item.cmp)}
                      </td>

                      <td className="px-3 py-2 text-right">
                        <div className="font-semibold text-sky-500">
                          {item.entryLevel !== null ? `E: ${formatInr(item.entryLevel)}` : '—'}
                        </div>
                        <div className="text-[10px] text-rose-500">
                          {item.stopLevel !== null ? `SL: ${formatInr(item.stopLevel)}` : ''}
                        </div>
                        <div className="text-[10px] text-emerald-500">
                          {item.t1Level !== null ? `T1: ${formatInr(item.t1Level)}` : ''}
                        </div>
                      </td>

                      <td className="px-3 py-2 text-right">
                        <div className={`font-bold ${item.stats.all.totalR >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
                          {item.stats.all.totalR >= 0 ? '+' : ''}{item.stats.all.totalR.toFixed(1)}R
                        </div>
                        <div className="text-[10px] text-nv-ink-subtle">
                          {item.stats.all.trades} trades · {item.stats.all.winRatePct !== null ? `${item.stats.all.winRatePct.toFixed(0)}% win` : '—'}
                        </div>
                      </td>

                      <td className="px-3 py-2 text-center">
                        <div className="flex items-center justify-center gap-1.5">
                          {onQuickChart && (
                            <button
                              type="button"
                              onClick={() => onQuickChart(item.symbol)}
                              className="px-1.5 py-0.5 bg-nv-surface-2 hover:bg-nv-surface-hover border border-nv-border rounded text-[10px] font-medium text-nv-ink cursor-pointer"
                              title="Miniature Quick Chart Preview"
                            >
                              Quick
                            </button>
                          )}
                          {onOpenChart && (
                            <button
                              type="button"
                              onClick={() => onOpenChart(item.symbol, '__gfs_rsi_ls')}
                              className="inline-flex items-center gap-0.5 px-2 py-0.5 bg-nv-accent/15 hover:bg-nv-accent/25 border border-nv-accent/40 rounded text-[10px] font-semibold text-nv-accent cursor-pointer"
                              title="Open in Charts Terminal with GFS Overlay active"
                            >
                              <span>Chart</span>
                              <ExternalLink className="w-2.5 h-2.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              ) : (
                <tr>
                  <td colSpan={9} className="px-3 py-8 text-center text-nv-ink-muted">
                    {isScanning
                      ? 'Scanning M/W/D GFS RSI setups across universe...'
                      : 'No stocks matched the active GFS filter criteria. Click Run Live Scan to refresh.'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
