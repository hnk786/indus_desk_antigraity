import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowDownRight,
  ArrowUpRight,
  CandlestickChart,
  Eye,
  LayoutGrid,
  Loader2,
  RefreshCw,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import {
  buildSectorIntradayHeatmap,
  type SectorIntradayBucket,
  type SectorIntradayConstituentItem,
} from '../../../server/engines/vgmEngine';
import type {
  HeatmapBaselineMode,
  SectorIndexIntradayResponse,
  SectorIndexIntradayTile,
  StockRecord,
} from '../../types/market';
import type { BrokerConfig } from '../Modals/BrokerIntegrationModal';
import { formatInr, formatSignedPct } from '../../utils/analytics';

interface SectorIntradayHeatmapProps {
  stocks: StockRecord[];
  brokerConfig?: BrokerConfig;
  onStocksUpdated?: (nextStocks: StockRecord[]) => void;
  onInspectStock: (ticker: string) => void;
  onOpenChart?: (ticker: string) => void;
  onSelectSector?: (sector: string) => void;
  selectedSectorExternal?: string;
  compactHeader?: boolean;
}

type HeatmapResolutionMode = 'INDICES' | 'EQUITY_SECTORS';
type HeatmapSortMode = 'RETURN_DESC' | 'RETURN_ASC' | 'ABS_MOVE' | 'WEIGHT';

function getDivergingHeatmapVisuals(pct: number | null): {
  bgStyle: React.CSSProperties;
  valueTextClass: string;
  barClass: string;
} {
  if (pct === null || !Number.isFinite(pct)) {
    return {
      bgStyle: {
        backgroundColor: 'var(--nv-canvas)',
        borderColor: 'var(--nv-border)',
      },
      valueTextClass: 'text-nv-ink-subtle',
      barClass: 'bg-nv-border-strong',
    };
  }

  const abs = Math.abs(pct);
  const alpha =
    abs >= 2.5
      ? 0.28
      : abs >= 1.5
      ? 0.22
      : abs >= 0.75
      ? 0.16
      : abs >= 0.25
      ? 0.11
      : abs > 0.02
      ? 0.06
      : 0.02;

  const borderAlpha =
    abs >= 2.0 ? 0.62 : abs >= 0.75 ? 0.45 : abs > 0.02 ? 0.28 : 0.18;

  if (pct > 0.02) {
    return {
      bgStyle: {
        backgroundColor: `rgba(16, 185, 129, ${alpha})`,
        borderColor: `rgba(16, 185, 129, ${borderAlpha})`,
      },
      valueTextClass: 'text-nv-positive',
      barClass: 'bg-nv-positive',
    };
  }
  if (pct < -0.02) {
    return {
      bgStyle: {
        backgroundColor: `rgba(239, 68, 68, ${alpha})`,
        borderColor: `rgba(239, 68, 68, ${borderAlpha})`,
      },
      valueTextClass: 'text-nv-negative',
      barClass: 'bg-nv-negative',
    };
  }

  return {
    bgStyle: {
      backgroundColor: 'var(--nv-canvas)',
      borderColor: 'var(--nv-border-strong)',
    },
    valueTextClass: 'text-nv-ink-2',
    barClass: 'bg-nv-ink-muted',
  };
}

function formatIndexLevel(val: number | null): string {
  if (val === null || !Number.isFinite(val)) return '—';
  return val.toLocaleString('en-IN', {
    minimumFractionDigits: 1,
    maximumFractionDigits: 2,
  });
}

function getSourceShortTag(src: string): string {
  if (src === 'BROKER_FYERS') return 'FYERS RT';
  if (src === 'YAHOO_REALTIME') return 'YAHOO RT';
  return 'N/A';
}

export const SectorIntradayHeatmap: React.FC<SectorIntradayHeatmapProps> = ({
  stocks,
  brokerConfig,
  onStocksUpdated,
  onInspectStock,
  onOpenChart,
  onSelectSector,
  selectedSectorExternal,
}) => {
  const [baseline, setBaseline] = useState<HeatmapBaselineMode>('PREV_CLOSE');
  const [sortMode, setSortMode] = useState<HeatmapSortMode>('RETURN_DESC');

  // Constituent heatmap computed strictly from zero-hallucination real-time stock feeds
  const constituentHeatmap = useMemo(
    () => buildSectorIntradayHeatmap(stocks, baseline),
    [stocks, baseline]
  );

  // Default to Official NSE Sectoral Indices if equity intraday coverage hasn't been synced yet
  const [resolution, setResolution] = useState<HeatmapResolutionMode>(() =>
    constituentHeatmap.eligibleStocks > 0 ? 'EQUITY_SECTORS' : 'INDICES'
  );

  // Live NSE Sectoral Index Intraday State
  const [indexData, setIndexData] = useState<SectorIndexIntradayResponse | null>(null);
  const [loadingIndices, setLoadingIndices] = useState<boolean>(false);
  const [indexError, setIndexError] = useState<string | null>(null);

  // Equity Sync State
  const [syncingEquities, setSyncingEquities] = useState<boolean>(false);
  const [syncingSectorName, setSyncingSectorName] = useState<string | null>(null);
  const [syncNote, setSyncNote] = useState<string | null>(null);

  // Drill-down Sector Focus
  const [focusedSector, setFocusedSector] = useState<string | null>(null);

  useEffect(() => {
    if (selectedSectorExternal && focusedSector === null) {
      // keep user-driven drill-down clean unless explicitly clicked
    }
  }, [selectedSectorExternal, focusedSector]);

  const hasBrokerCreds = Boolean(
    brokerConfig?.accessToken && brokerConfig.accessToken.trim().length > 5
  );

  const fetchIndicesHeatmap = useCallback(
    async (forceRefresh = false) => {
      setLoadingIndices(true);
      setIndexError(null);
      try {
        const res = await fetch('/api/sectors/intraday-heatmap', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            brokerConfig: hasBrokerCreds ? brokerConfig : undefined,
            forceRefresh,
          }),
        });
        const json = (await res.json()) as SectorIndexIntradayResponse & { error?: string };
        if (!res.ok || !json.ok) {
          throw new Error(json.error || `HTTP ${res.status}`);
        }
        setIndexData(json);
      } catch (err) {
        setIndexError(
          err instanceof Error ? err.message : 'Unable to load NSE sectoral intraday feed.'
        );
      } finally {
        setLoadingIndices(false);
      }
    },
    [brokerConfig, hasBrokerCreds]
  );

  useEffect(() => {
    void fetchIndicesHeatmap(false);
  }, [fetchIndicesHeatmap]);

  const handleSyncIntradayEquities = useCallback(
    async (explicitTickers?: string[], sectorLabel?: string) => {
      if (syncingEquities) return;
      setSyncingEquities(true);
      setSyncingSectorName(sectorLabel ?? null);
      setSyncNote(null);
      try {
        const res = await fetch('/api/momentum/sync-intraday', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            brokerConfig: hasBrokerCreds ? brokerConfig : undefined,
            tickers: explicitTickers,
          }),
        });
        const data = (await res.json()) as {
          ok?: boolean;
          stocks?: StockRecord[];
          stats?: {
            totalChecked: number;
            yahooRealtimeCount: number;
            brokerFallbackCount: number;
            unavailableCount: number;
            fyersCallsUsed: number;
          };
          fyersError?: string;
          syncedAtIst?: string;
          error?: string;
        };
        if (!res.ok || !data.ok) {
          throw new Error(data.error || 'Intraday quote sync failed.');
        }
        if (Array.isArray(data.stocks) && onStocksUpdated) {
          onStocksUpdated(data.stocks);
        }
        if (data.stats) {
          const st = data.stats;
          const liveCount = st.yahooRealtimeCount + st.brokerFallbackCount;
          const base = `${sectorLabel ? `${sectorLabel}: ` : ''}${liveCount}/${st.totalChecked} live at ${data.syncedAtIst ?? 'IST'} (Yahoo ${st.yahooRealtimeCount} · Fyers ${st.brokerFallbackCount} via ${st.fyersCallsUsed} calls · Unavailable ${st.unavailableCount}).`;
          setSyncNote(data.fyersError ? `${base} ${data.fyersError}` : base);
          if (liveCount > 0 && !sectorLabel) {
            setResolution('EQUITY_SECTORS');
          }
        }
      } catch (err) {
        setSyncNote(
          err instanceof Error ? err.message : 'Unable to sync intraday equity quotes.'
        );
      } finally {
        setSyncingEquities(false);
        setSyncingSectorName(null);
      }
    },
    [syncingEquities, hasBrokerCreds, brokerConfig, onStocksUpdated]
  );

  // Sorted Index Tiles based on selected baseline & sort mode
  const sortedIndices = useMemo<SectorIndexIntradayTile[]>(() => {
    const list = [...(indexData?.indices ?? [])];
    const getVal = (t: SectorIndexIntradayTile) =>
      baseline === 'PREV_CLOSE' ? t.prevCloseReturnPct : t.openReturnPct;

    list.sort((a, b) => {
      const va = getVal(a);
      const vb = getVal(b);
      if (va === null && vb === null) return a.symbol.localeCompare(b.symbol);
      if (va === null) return 1;
      if (vb === null) return -1;
      if (sortMode === 'RETURN_ASC') return va - vb;
      if (sortMode === 'ABS_MOVE') return Math.abs(vb) - Math.abs(va);
      return vb - va;
    });
    return list;
  }, [indexData, baseline, sortMode]);

  // Sorted Constituent Sector Buckets
  const sortedSectors = useMemo<SectorIntradayBucket[]>(() => {
    const list = [...constituentHeatmap.sectors];
    list.sort((a, b) => {
      if (sortMode === 'WEIGHT') {
        return b.totalMarketCapCr - a.totalMarketCapCr;
      }
      const va = a.capWeightedReturnPct;
      const vb = b.capWeightedReturnPct;
      if (va === null && vb === null) return b.totalMarketCapCr - a.totalMarketCapCr;
      if (va === null) return 1;
      if (vb === null) return -1;
      if (sortMode === 'RETURN_ASC') return va - vb;
      if (sortMode === 'ABS_MOVE') return Math.abs(vb) - Math.abs(va);
      return vb - va;
    });
    return list;
  }, [constituentHeatmap.sectors, sortMode]);

  const focusedSectorBucket = useMemo(
    () =>
      focusedSector
        ? constituentHeatmap.sectors.find((s) => s.sector === focusedSector) ?? null
        : null,
    [constituentHeatmap.sectors, focusedSector]
  );

  const indexStats = useMemo(() => {
    const list = indexData?.indices ?? [];
    let adv = 0;
    let dec = 0;
    let live = 0;
    for (const t of list) {
      const val = baseline === 'PREV_CLOSE' ? t.prevCloseReturnPct : t.openReturnPct;
      if (val !== null) {
        live += 1;
        if (val > 0.005) adv += 1;
        else if (val < -0.005) dec += 1;
      }
    }
    return { total: list.length, live, adv, dec };
  }, [indexData, baseline]);

  const baselineFormulaLabel =
    baseline === 'PREV_CLOSE'
      ? '(LTP − Previous Day Close) / Prev Close'
      : "(LTP − Today's Session Open) / Today's Open";

  const handleTileSectorClick = (sectorName: string) => {
    setFocusedSector((prev) => (prev === sectorName ? null : sectorName));
    if (onSelectSector) {
      onSelectSector(sectorName);
    }
  };

  return (
    <section
      aria-label="Daily Intraday Sector Heatmap"
      data-testid="sector-intraday-heatmap"
      className="bg-nv-surface border border-nv-border rounded-lg overflow-hidden"
    >
      {/* Header Toolbar */}
      <div className="px-4 py-3 border-b border-nv-border flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2.5">
            <LayoutGrid className="w-4 h-4 text-nv-accent shrink-0" />
            <h2 className="text-[14px] font-semibold text-nv-ink font-display">
              Daily Intraday Sector Heatmap
            </h2>
            <span className="num font-mono text-[11px] text-nv-ink-muted border-l border-nv-border pl-2.5">
              {resolution === 'INDICES' ? (
                <>
                  {indexData?.sessionDateIso ? `Session ${indexData.sessionDateIso} · ` : ''}
                  <span className="text-nv-ink font-semibold">{indexStats.live}</span>/
                  {indexStats.total || 13} Live Indices
                  {indexStats.live > 0 && (
                    <>
                      {' · '}
                      <span className="text-nv-positive">{indexStats.adv} Up</span>
                      {' / '}
                      <span className="text-nv-negative">{indexStats.dec} Down</span>
                    </>
                  )}
                </>
              ) : (
                <>
                  <span className="text-nv-ink font-semibold">
                    {constituentHeatmap.eligibleStocks}
                  </span>
                  /{constituentHeatmap.totalStocks} Live Equities ·{' '}
                  <span className="text-nv-positive">
                    {constituentHeatmap.advancingSectors} Sectors Up
                  </span>
                  {' / '}
                  <span className="text-nv-negative">
                    {constituentHeatmap.decliningSectors} Down
                  </span>
                </>
              )}
            </span>
          </div>
          <p className="text-[11px] text-nv-ink-muted mt-0.5 font-mono">
            Baseline:{' '}
            <span className="text-nv-ink font-semibold">
              {baseline === 'PREV_CLOSE' ? 'Previous Day Close' : "Today's Open"}
            </span>{' '}
            · {baselineFormulaLabel}
          </p>
        </div>

        {/* Interactive Controls */}
        <div className="flex flex-wrap items-center gap-2">
          {/* Core Requirement: Baseline Switcher (Prev Day Close vs Today's Open) */}
          <div
            role="group"
            aria-label="Intraday Heatmap Baseline"
            data-testid="heatmap-baseline-toggle"
            className="inline-flex items-center bg-nv-canvas p-0.5 rounded-md border border-nv-border text-[11px] font-mono"
          >
            <button
              type="button"
              data-testid="baseline-prev-close"
              aria-pressed={baseline === 'PREV_CLOSE'}
              onClick={() => setBaseline('PREV_CLOSE')}
              className={`px-2.5 py-1 rounded transition-colors cursor-pointer whitespace-nowrap ${
                baseline === 'PREV_CLOSE'
                  ? 'bg-nv-primary text-nv-on-primary font-semibold'
                  : 'text-nv-ink-muted hover:text-nv-ink'
              }`}
            >
              vs Prev Day Close
            </button>
            <button
              type="button"
              data-testid="baseline-today-open"
              aria-pressed={baseline === 'TODAY_OPEN'}
              onClick={() => setBaseline('TODAY_OPEN')}
              className={`px-2.5 py-1 rounded transition-colors cursor-pointer whitespace-nowrap ${
                baseline === 'TODAY_OPEN'
                  ? 'bg-nv-primary text-nv-on-primary font-semibold'
                  : 'text-nv-ink-muted hover:text-nv-ink'
              }`}
            >
              vs Today&apos;s Open
            </button>
          </div>

          {/* Universe Resolution Toggle: Sectoral Indices vs All 20 Equity Sectors */}
          <div
            role="group"
            aria-label="Heatmap Resolution Mode"
            className="inline-flex items-center bg-nv-canvas p-0.5 rounded-md border border-nv-border text-[11px] font-mono"
          >
            <button
              type="button"
              onClick={() => setResolution('INDICES')}
              className={`px-2.5 py-1 rounded transition-colors cursor-pointer whitespace-nowrap ${
                resolution === 'INDICES'
                  ? 'bg-nv-surface-2 text-nv-ink font-semibold border border-nv-border-strong'
                  : 'text-nv-ink-muted hover:text-nv-ink border border-transparent'
              }`}
            >
              Sectoral Indices (13)
            </button>
            <button
              type="button"
              onClick={() => setResolution('EQUITY_SECTORS')}
              className={`px-2.5 py-1 rounded transition-colors cursor-pointer whitespace-nowrap ${
                resolution === 'EQUITY_SECTORS'
                  ? 'bg-nv-surface-2 text-nv-ink font-semibold border border-nv-border-strong'
                  : 'text-nv-ink-muted hover:text-nv-ink border border-transparent'
              }`}
            >
              All 20 Sectors ({constituentHeatmap.eligibleStocks})
            </button>
          </div>

          {/* Sort Switcher */}
          <div className="inline-flex items-center gap-1 bg-nv-canvas px-2 py-1 rounded-md border border-nv-border text-[11px] font-mono text-nv-ink-muted">
            <SlidersHorizontal className="w-3 h-3 shrink-0" />
            <select
              aria-label="Sort Sector Heatmap"
              value={sortMode}
              onChange={(e) => setSortMode(e.target.value as HeatmapSortMode)}
              className="bg-transparent text-nv-ink font-medium focus:outline-none cursor-pointer"
            >
              <option value="RETURN_DESC">Top Gainers</option>
              <option value="RETURN_ASC">Top Losers</option>
              <option value="ABS_MOVE">Biggest Move |%|</option>
              {resolution === 'EQUITY_SECTORS' && (
                <option value="WEIGHT">Market Cap Weight</option>
              )}
            </select>
          </div>

          {/* Live Refresh / Sync Button */}
          {resolution === 'INDICES' ? (
            <button
              type="button"
              onClick={() => void fetchIndicesHeatmap(true)}
              disabled={loadingIndices}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md bg-nv-canvas hover:bg-nv-surface-hover border border-nv-border hover:border-nv-border-strong text-[11px] font-mono font-medium text-nv-ink transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
            >
              {loadingIndices ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin text-nv-accent" />
              ) : (
                <RefreshCw className="w-3.5 h-3.5 text-nv-accent" />
              )}
              <span>Refresh Indices</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void handleSyncIntradayEquities()}
              disabled={syncingEquities}
              data-testid="heatmap-sync-equities-btn"
              title="Sync sector-balanced Top 200 equities (Yahoo Real-Time first, Fyers broker fallback <= 4 API calls)"
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md bg-nv-canvas hover:bg-nv-surface-hover border border-nv-border hover:border-nv-border-strong text-[11px] font-mono font-medium text-nv-ink transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
            >
              {syncingEquities && !syncingSectorName ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin text-nv-accent" />
              ) : (
                <RefreshCw className="w-3.5 h-3.5 text-nv-accent" />
              )}
              <span>Sync Equities (200)</span>
            </button>
          )}
        </div>
      </div>

      {/* Sync / Error Notices */}
      {(indexError || indexData?.fyersError || syncNote) && (
        <div className="px-4 py-2 bg-nv-canvas border-b border-nv-border text-[11px] font-mono text-nv-ink-muted flex flex-wrap items-center justify-between gap-2">
          <span>{indexError || indexData?.fyersError || syncNote}</span>
          {syncNote && (
            <button
              type="button"
              onClick={() => setSyncNote(null)}
              className="text-nv-ink-subtle hover:text-nv-ink cursor-pointer"
              aria-label="Dismiss sync notice"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      )}

      {/* Main Heatmap Body */}
      <div className="p-3.5 space-y-3.5">
        {resolution === 'INDICES' ? (
          loadingIndices && !indexData ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
              {Array.from({ length: 12 }).map((_, i) => (
                <div
                  key={i}
                  className="h-[104px] rounded-md border border-nv-border bg-nv-canvas animate-pulse p-3"
                />
              ))}
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
              {sortedIndices.map((tile) => {
                const primaryPct =
                  baseline === 'PREV_CLOSE' ? tile.prevCloseReturnPct : tile.openReturnPct;
                const altPct =
                  baseline === 'PREV_CLOSE' ? tile.openReturnPct : tile.prevCloseReturnPct;
                const altLabel = baseline === 'PREV_CLOSE' ? 'Open' : 'Close';
                const visuals = getDivergingHeatmapVisuals(primaryPct);
                const isFocused = focusedSector === tile.mappedSector;

                return (
                  <button
                    key={tile.symbol}
                    type="button"
                    data-testid={`heatmap-index-tile-${tile.symbol}`}
                    onClick={() => handleTileSectorClick(tile.mappedSector)}
                    style={visuals.bgStyle}
                    className={`group text-left rounded-md border p-3 transition-all cursor-pointer flex flex-col justify-between min-h-[112px] ${
                      isFocused
                        ? 'ring-2 ring-nv-accent border-nv-accent'
                        : 'hover:brightness-95 dark:hover:brightness-110'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-[12px] font-bold text-nv-ink truncate">
                          {tile.symbol}
                        </div>
                        <div className="text-[11px] text-nv-ink-muted truncate">
                          {tile.mappedSector}
                        </div>
                      </div>
                      <span className="font-mono text-[10px] uppercase tracking-wider text-nv-ink-subtle shrink-0">
                        {getSourceShortTag(tile.feedSource)}
                      </span>
                    </div>

                    <div className="my-1.5 flex items-baseline justify-between gap-2">
                      <div
                        className={`num font-mono text-[19px] font-bold leading-none inline-flex items-center gap-1 whitespace-nowrap ${visuals.valueTextClass}`}
                      >
                        {primaryPct !== null ? (
                          <>
                            {primaryPct >= 0 ? (
                              <ArrowUpRight className="w-4 h-4 shrink-0" />
                            ) : (
                              <ArrowDownRight className="w-4 h-4 shrink-0" />
                            )}
                            <span>{formatSignedPct(primaryPct, 2)}</span>
                          </>
                        ) : (
                          <span>N/A</span>
                        )}
                      </div>
                      <span className="num font-mono text-[11px] font-medium text-nv-ink-2 whitespace-nowrap">
                        {formatIndexLevel(tile.last)}
                      </span>
                    </div>

                    <div className="space-y-1.5 pt-1.5 border-t border-nv-border/50">
                      <div className="flex items-center justify-between gap-2 text-[11px] font-mono num whitespace-nowrap">
                        <span className="text-nv-ink-muted">
                          {altLabel}:{' '}
                          <span
                            className={
                              altPct === null
                                ? 'text-nv-ink-subtle'
                                : altPct >= 0
                                ? 'text-nv-positive font-semibold'
                                : 'text-nv-negative font-semibold'
                            }
                          >
                            {altPct !== null ? formatSignedPct(altPct, 2) : 'N/A'}
                          </span>
                        </span>
                        <span className="text-nv-ink-subtle">
                          Gap:{' '}
                          <span className="text-nv-ink-2">
                            {tile.overnightGapPct !== null
                              ? formatSignedPct(tile.overnightGapPct, 2)
                              : 'N/A'}
                          </span>
                        </span>
                      </div>

                      {tile.dayRangePosPct !== null && (
                        <div
                          className="h-1 w-full rounded-full bg-nv-canvas/80 overflow-hidden"
                          title={`Intraday Low ${formatIndexLevel(tile.low)} · Open ${formatIndexLevel(tile.open)} · High ${formatIndexLevel(tile.high)}`}
                        >
                          <div
                            className={`h-full rounded-full ${visuals.barClass}`}
                            style={{ width: `${Math.max(4, tile.dayRangePosPct)}%` }}
                          />
                        </div>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          )
        ) : constituentHeatmap.eligibleStocks === 0 ? (
          /* Zero-Hallucination Empty State when NSE .NS Equities have not yet been synced */
          <div className="rounded-md border border-nv-border bg-nv-canvas p-6 text-center space-y-3">
            <div className="text-[13px] font-semibold text-nv-ink font-display">
              Zero-Hallucination Equity Intraday Mode Active (0 / {constituentHeatmap.totalStocks}{' '}
              Real-Time Quotes)
            </div>
            <p className="text-xs text-nv-ink-muted max-w-2xl mx-auto leading-relaxed">
              Yahoo NSE equity quotes currently report delayed metadata (15 min) or market is
              outside continuous session. No synthetic Open or Previous Close returns are displayed.
              {hasBrokerCreds
                ? ' Click below to pull real-time sector-balanced Top 200 equity OHLC quotes via Fyers (max 4 batch calls).'
                : ' Switch to "Sectoral Indices (13)" above for real-time NSE sectoral indices, or connect your Fyers Broker to hydrate real-time Open & Prev Close for all 20 sectors.'}
            </p>
            <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => void handleSyncIntradayEquities()}
                disabled={syncingEquities}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md bg-nv-primary text-nv-on-primary text-xs font-semibold cursor-pointer hover:opacity-90 disabled:opacity-50"
              >
                {syncingEquities ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="w-3.5 h-3.5" />
                )}
                <span>Sync Sector-Balanced 200 Equities</span>
              </button>
              <button
                type="button"
                onClick={() => setResolution('INDICES')}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md bg-nv-surface border border-nv-border-strong text-xs font-medium text-nv-ink cursor-pointer hover:bg-nv-surface-hover"
              >
                View 13 Live Sectoral Indices
              </button>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-2.5">
            {sortedSectors.map((sec) => {
              const primaryPct = sec.capWeightedReturnPct;
              const altPct =
                baseline === 'PREV_CLOSE' ? sec.openWeightedPct : sec.prevCloseWeightedPct;
              const altLabel = baseline === 'PREV_CLOSE' ? 'Open' : 'Close';
              const visuals = getDivergingHeatmapVisuals(primaryPct);
              const isHeavyWeight = sec.totalMarketCapCr >= 1_800_000 || sec.totalStockCount >= 40;
              const isFocused = focusedSector === sec.sector;

              return (
                <button
                  key={sec.sector}
                  type="button"
                  data-testid={`heatmap-sector-tile-${sec.sector}`}
                  onClick={() => handleTileSectorClick(sec.sector)}
                  style={visuals.bgStyle}
                  className={`group text-left rounded-md border p-3 transition-all cursor-pointer flex flex-col justify-between min-h-[116px] ${
                    isHeavyWeight ? 'sm:col-span-2' : 'col-span-1'
                  } ${
                    isFocused
                      ? 'ring-2 ring-nv-accent border-nv-accent'
                      : 'hover:brightness-95 dark:hover:brightness-110'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-[12px] font-bold text-nv-ink tracking-tight truncate">
                        {sec.sector}
                      </div>
                      <div className="num font-mono text-[11px] text-nv-ink-muted">
                        {sec.eligibleCount}/{sec.totalStockCount} live · Top:{' '}
                        <span className="text-nv-ink font-medium">
                          {sec.leader ? sec.leader.ticker : '—'}
                        </span>
                      </div>
                    </div>
                    {sec.avgIntradayRvol !== null && (
                      <span className="num font-mono text-[11px] text-nv-ink-2 shrink-0">
                        {sec.avgIntradayRvol.toFixed(1)}x RV
                      </span>
                    )}
                  </div>

                  <div className="my-1.5 flex items-baseline justify-between gap-2">
                    <div
                      className={`num font-mono text-[19px] font-bold leading-none inline-flex items-center gap-1 ${visuals.valueTextClass}`}
                    >
                      {primaryPct !== null ? (
                        <>
                          {primaryPct >= 0 ? (
                            <ArrowUpRight className="w-4 h-4 shrink-0" />
                          ) : (
                            <ArrowDownRight className="w-4 h-4 shrink-0" />
                          )}
                          <span>{formatSignedPct(primaryPct, 2)}</span>
                        </>
                      ) : (
                        <span>N/A</span>
                      )}
                    </div>
                    {sec.eligibleCount > 0 && (
                      <span className="num font-mono text-[11px] shrink-0">
                        <span className="text-nv-positive font-semibold">{sec.advancers}▲</span>{' '}
                        <span className="text-nv-negative font-semibold">{sec.decliners}▼</span>
                      </span>
                    )}
                  </div>

                  <div className="pt-1 border-t border-nv-border/50 flex items-center justify-between gap-2 text-[11px] font-mono num">
                    <span className="text-nv-ink-muted">
                      {altLabel}:{' '}
                      <span
                        className={
                          altPct === null
                            ? 'text-nv-ink-subtle'
                            : altPct >= 0
                            ? 'text-nv-positive font-semibold'
                            : 'text-nv-negative font-semibold'
                        }
                      >
                        {altPct !== null ? formatSignedPct(altPct, 2) : 'N/A'}
                      </span>
                    </span>
                    <span className="text-nv-ink-subtle">
                      EqWt:{' '}
                      <span className="text-nv-ink-2">
                        {sec.equalWeightedReturnPct !== null
                          ? formatSignedPct(sec.equalWeightedReturnPct, 2)
                          : 'N/A'}
                      </span>
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        )}

        {/* Drill-Down Constituent Equity Heatmap when a Sector is Focused */}
        {focusedSectorBucket && (
          <div
            data-testid="heatmap-sector-drilldown"
            className="rounded-md border border-nv-border-strong bg-nv-canvas p-3.5 space-y-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-nv-border">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-[13px] font-semibold text-nv-ink font-display">
                    {focusedSectorBucket.sector} — Constituent Intraday Heatmap
                  </h3>
                  <span className="num font-mono text-[11px] text-nv-ink-muted">
                    ({focusedSectorBucket.eligibleCount}/{focusedSectorBucket.totalStockCount}{' '}
                    Real-Time)
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-3 text-[11px] font-mono num mt-0.5 text-nv-ink-muted">
                  <span>
                    Cap-Wt ({baseline === 'PREV_CLOSE' ? 'Prev Close' : "Today's Open"}):{' '}
                    <span
                      className={
                        focusedSectorBucket.capWeightedReturnPct === null
                          ? 'text-nv-ink-subtle'
                          : focusedSectorBucket.capWeightedReturnPct >= 0
                          ? 'text-nv-positive font-semibold'
                          : 'text-nv-negative font-semibold'
                      }
                    >
                      {focusedSectorBucket.capWeightedReturnPct !== null
                        ? formatSignedPct(focusedSectorBucket.capWeightedReturnPct, 2)
                        : 'N/A'}
                    </span>
                  </span>
                  <span>
                    Avg Gap:{' '}
                    <span className="text-nv-ink">
                      {focusedSectorBucket.avgGapPct !== null
                        ? formatSignedPct(focusedSectorBucket.avgGapPct, 2)
                        : 'N/A'}
                    </span>
                  </span>
                  <span>
                    Breadth:{' '}
                    <span className="text-nv-positive font-semibold">
                      {focusedSectorBucket.advancers} Adv
                    </span>{' '}
                    /{' '}
                    <span className="text-nv-negative font-semibold">
                      {focusedSectorBucket.decliners} Dec
                    </span>
                  </span>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const sectorTickers = focusedSectorBucket.constituents
                      .slice(0, 50)
                      .map((c) => c.ticker);
                    void handleSyncIntradayEquities(sectorTickers, focusedSectorBucket.sector);
                  }}
                  disabled={syncingEquities}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-nv-surface border border-nv-border hover:border-nv-border-strong text-[11px] font-mono text-nv-ink cursor-pointer disabled:opacity-50"
                >
                  {syncingEquities && syncingSectorName === focusedSectorBucket.sector ? (
                    <Loader2 className="w-3 h-3 animate-spin text-nv-accent" />
                  ) : (
                    <RefreshCw className="w-3 h-3 text-nv-accent" />
                  )}
                  <span>
                    Sync Sector ({Math.min(50, focusedSectorBucket.constituents.length)})
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => setFocusedSector(null)}
                  aria-label="Close sector constituent drilldown"
                  className="p-1 rounded border border-nv-border bg-nv-surface text-nv-ink-muted hover:text-nv-ink cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-2 max-h-[340px] overflow-y-auto pr-0.5">
              {focusedSectorBucket.constituents.map((item: SectorIntradayConstituentItem) => {
                const visuals = getDivergingHeatmapVisuals(item.activeReturnPct);
                const altPct =
                  baseline === 'PREV_CLOSE' ? item.openReturnPct : item.prevCloseReturnPct;
                return (
                  <div
                    key={item.ticker}
                    style={visuals.bgStyle}
                    className="rounded border p-2.5 flex flex-col justify-between gap-1.5"
                  >
                    <div className="flex items-start justify-between gap-1">
                      <button
                        type="button"
                        onClick={() => onInspectStock(item.ticker)}
                        className="text-left min-w-0 group cursor-pointer"
                      >
                        <div className="font-mono text-xs font-bold text-nv-ink group-hover:text-nv-accent truncate">
                          {item.ticker}
                        </div>
                        <div className="num font-mono text-[11px] text-nv-ink-muted">
                          {formatInr(item.cmp)}
                        </div>
                      </button>
                      <div className="flex items-center gap-0.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => onInspectStock(item.ticker)}
                          title={`Inspect ${item.ticker}`}
                          className="p-1 rounded hover:bg-nv-surface/80 text-nv-ink-muted hover:text-nv-ink cursor-pointer"
                        >
                          <Eye className="w-3 h-3" />
                        </button>
                        {onOpenChart && (
                          <button
                            type="button"
                            onClick={() => onOpenChart(item.ticker)}
                            title={`Open ${item.ticker} chart`}
                            className="p-1 rounded hover:bg-nv-surface/80 text-nv-ink-muted hover:text-nv-accent cursor-pointer"
                          >
                            <CandlestickChart className="w-3 h-3" />
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="flex items-baseline justify-between gap-1">
                      <span className={`num font-mono text-[14px] font-bold ${visuals.valueTextClass}`}>
                        {item.activeReturnPct !== null
                          ? formatSignedPct(item.activeReturnPct, 2)
                          : 'N/A'}
                      </span>
                      {item.intradayRvol !== null && (
                        <span className="num font-mono text-[11px] text-nv-ink-muted">
                          {item.intradayRvol.toFixed(1)}x
                        </span>
                      )}
                    </div>

                    <div className="flex items-center justify-between text-[11px] font-mono num text-nv-ink-muted border-t border-nv-border/40 pt-1">
                      <span>
                        {baseline === 'PREV_CLOSE' ? 'Open' : 'Close'}:{' '}
                        {altPct !== null ? formatSignedPct(altPct, 1) : 'N/A'}
                      </span>
                      <span>
                        {item.feedSource === 'BROKER_FYERS'
                          ? 'FYERS'
                          : item.feedSource === 'YAHOO_REALTIME'
                          ? 'YAHOO'
                          : 'DELAYED'}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </section>
  );
};
