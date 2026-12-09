import React, { useMemo, useState } from 'react';
import {
  Activity,
  CandlestickChart,
  Download,
  Filter,
  Loader2,
  Play,
  Search,
  ShieldCheck,
  Sparkles,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import {
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type {
  AltronBacktestTradeRecord,
  AltronCohortMetrics,
  AltronEquityPoint,
  AltronSectorBreakdownRow,
  AltronStarAttributionRow,
  AltronTierBacktestResult,
} from '../../../server/engines/altronBacktester';
import type { AltronServerBacktestResponse } from '../../../server/services/altronService';
import { isNiftyFnoTicker } from '../../data/nseUniverses';
import type { StockRecord } from '../../types/market';
import { hasBrokerCredentials, type BrokerConfig } from '../Modals/BrokerIntegrationModal';

interface AltronBacktestPanelProps {
  stocks: StockRecord[];
  watchlistTickers: string[];
  brokerConfig: BrokerConfig;
  onOpenChart?: (ticker: string, strategyId?: string) => void;
}

type AltronUniverse = 'CUSTOM' | 'WATCHLIST' | 'FNO' | 'NIFTY500';
type AltronDirectionMode = 'BOTH' | 'LONG_ONLY';
type AltronLookback = '1mo' | '59d' | '90d' | '180d';
type CohortTradeFilter = 'ALL' | 'TOP2_LONG' | 'BOT2_SHORT' | 'LONG' | 'SHORT';

const DEFAULT_CUSTOM_TICKERS =
  'RELIANCE, TCS, HDFCBANK, INFY, ICICIBANK, SBIN, KOTAKBANK, SUNPHARMA, HINDALCO, DLF, MARUTI, BHARTIARTL';

function formatInrCompact(val: number): string {
  const abs = Math.abs(val);
  const sign = val < 0 ? '-' : '';
  if (abs >= 1e7) return `${sign}₹${(abs / 1e7).toFixed(2)} Cr`;
  if (abs >= 1e5) return `${sign}₹${(abs / 1e5).toFixed(2)}L`;
  return `${sign}₹${Math.round(abs).toLocaleString('en-IN')}`;
}

function exitReasonLabel(reason: AltronBacktestTradeRecord['exitReason']): string {
  switch (reason) {
    case 'TARGET_FULL_EXIT':
      return 'FULL TGT';
    case 'STOP_LOSS_HIT':
      return 'SL HIT';
    case 'BE_OR_RATCHET_STOP':
      return 'RATCHET/BE';
    case 'RUNNER_STOP':
      return 'RUNNER SL';
    case 'FAILED_BREAKOUT':
      return 'FAILED BO';
    case 'TREND_FLIP':
      return 'TREND FLIP';
    case 'TIME_EXIT':
      return '15:15 EXIT';
    case 'EOD_OPEN_MARK':
      return 'EOD MARK';
    default:
      return 'OPEN';
  }
}

export const AltronBacktestPanel: React.FC<AltronBacktestPanelProps> = ({
  stocks,
  watchlistTickers,
  brokerConfig,
  onOpenChart,
}) => {
  const [universe, setUniverse] = useState<AltronUniverse>('CUSTOM');
  const [customInput, setCustomInput] = useState(DEFAULT_CUSTOM_TICKERS);
  const [directionMode, setDirectionMode] = useState<AltronDirectionMode>('BOTH');
  const [lookbackRange, setLookbackRange] = useState<AltronLookback>('59d');
  const [capitalPerTradeInr, setCapitalPerTradeInr] = useState<number>(100_000);

  // Strategy rule toggles (confirmed specifications)
  const [noRunner, setNoRunner] = useState(true);
  const [autoSector, setAutoSector] = useState(true);
  const [useIchi, setUseIchi] = useState(false);
  const [require1dTrend, setRequire1dTrend] = useState(false);

  const [isLoading, setIsLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [result, setResult] = useState<AltronServerBacktestResponse | null>(null);

  const [activeTier, setActiveTier] = useState<7 | 6 | 5>(6);
  const [cohortFilter, setCohortFilter] = useState<CohortTradeFilter>('ALL');
  const [tradeSearch, setTradeSearch] = useState('');

  const fyersConnected = hasBrokerCredentials(brokerConfig) && brokerConfig.brokerId === 'FYERS';

  const resolvedTickers = useMemo(() => {
    if (universe === 'WATCHLIST') {
      return watchlistTickers.slice(0, 45);
    }
    if (universe === 'FNO') {
      return stocks
        .filter((s) => isNiftyFnoTicker(s.ticker))
        .slice(0, 35)
        .map((s) => s.ticker.toUpperCase());
    }
    if (universe === 'NIFTY500') {
      return stocks.slice(0, 45).map((s) => s.ticker.toUpperCase());
    }
    return Array.from(
      new Set(
        customInput
          .split(/[\s,;]+/)
          .map((t) => t.trim().toUpperCase())
          .filter((t) => t.length > 0 && t.length <= 24)
      )
    ).slice(0, 45);
  }, [universe, customInput, watchlistTickers, stocks]);

  const handleRunBacktest = async () => {
    if (resolvedTickers.length === 0) {
      setErrorMsg('Enter at least one NSE symbol or switch universe.');
      return;
    }
    setIsLoading(true);
    setErrorMsg(null);
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (hasBrokerCredentials(brokerConfig)) {
        headers['x-broker-id'] = brokerConfig.brokerId;
        if (brokerConfig.apiKey) headers['x-broker-key'] = brokerConfig.apiKey;
        if (brokerConfig.accessToken) headers['x-broker-token'] = brokerConfig.accessToken;
        if (brokerConfig.clientId) headers['x-broker-client-id'] = brokerConfig.clientId;
      }

      const resp = await fetch('/api/strategy/altron/backtest', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          universe,
          tickers: resolvedTickers,
          lookbackRange,
          capitalPerTradeInr,
          segment: directionMode === 'BOTH' ? 'FNO' : 'CASH',
          starTiers: [7, 6, 5],
          altronParams: {
            noRunner,
            autoSector,
            useIchi,
            require1dTrend,
            allowLong: true,
            allowShort: directionMode === 'BOTH',
          },
          brokerConfig: hasBrokerCredentials(brokerConfig) ? brokerConfig : undefined,
        }),
      });
      const json = (await resp.json()) as AltronServerBacktestResponse & { error?: string };
      if (!resp.ok || json.error) {
        throw new Error(json.error || `HTTP ${resp.status} while running Altron backtest`);
      }
      setResult(json);
      const curTier = json.tiers[activeTier];
      if (!curTier || curTier.summary.trades === 0) {
        if ((json.tiers[6]?.summary.trades ?? 0) > 0) setActiveTier(6);
        else if ((json.tiers[5]?.summary.trades ?? 0) > 0) setActiveTier(5);
        else if ((json.tiers[7]?.summary.trades ?? 0) > 0) setActiveTier(7);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to execute Altron 15m backtest.');
    } finally {
      setIsLoading(false);
    }
  };

  const activeTierData: AltronTierBacktestResult | null = result?.tiers?.[activeTier] ?? null;

  // Build combined multi-line equity series across 7★, 6★, 5★ indexed by date label
  const mergedEquitySeries = useMemo(() => {
    if (!result) return [];
    const dateSet = new Set<string>();
    const map7 = new Map<string, number>();
    const map6 = new Map<string, number>();
    const map5 = new Map<string, number>();

    for (const p of (result.tiers[7]?.equityCurve ?? []) as AltronEquityPoint[]) {
      dateSet.add(p.dateIst);
      map7.set(p.dateIst, p.cumulativePnlInr);
    }
    for (const p of (result.tiers[6]?.equityCurve ?? []) as AltronEquityPoint[]) {
      dateSet.add(p.dateIst);
      map6.set(p.dateIst, p.cumulativePnlInr);
    }
    for (const p of (result.tiers[5]?.equityCurve ?? []) as AltronEquityPoint[]) {
      dateSet.add(p.dateIst);
      map5.set(p.dateIst, p.cumulativePnlInr);
    }

    const sortedDates = Array.from(dateSet).sort();
    let last7 = 0;
    let last6 = 0;
    let last5 = 0;
    return sortedDates.map((d) => {
      if (map7.has(d)) last7 = map7.get(d)!;
      if (map6.has(d)) last6 = map6.get(d)!;
      if (map5.has(d)) last5 = map5.get(d)!;
      return {
        date: d,
        s7: Math.round(last7),
        s6: Math.round(last6),
        s5: Math.round(last5),
      };
    });
  }, [result]);

  const filteredTrades = useMemo(() => {
    const base: AltronBacktestTradeRecord[] = activeTierData?.trades ?? [];
    const q = tradeSearch.trim().toUpperCase();
    return base.filter((t: AltronBacktestTradeRecord) => {
      if (cohortFilter === 'TOP2_LONG' && !(t.direction === 'LONG' && t.inTop2BullishSector)) return false;
      if (cohortFilter === 'BOT2_SHORT' && !(t.direction === 'SHORT' && t.inBottom2BearishSector)) return false;
      if (cohortFilter === 'LONG' && t.direction !== 'LONG') return false;
      if (cohortFilter === 'SHORT' && t.direction !== 'SHORT') return false;
      if (
        q &&
        !t.symbol.includes(q) &&
        !(t.sectorIndexSymbol ?? '').toUpperCase().includes(q) &&
        !t.sectorName.toUpperCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [activeTierData, cohortFilter, tradeSearch]);

  const handleExportCsv = () => {
    if (filteredTrades.length === 0) return;
    const headers = [
      'Tier',
      'Date',
      'TimeIST',
      'Symbol',
      'SectorIndex',
      'SectorRank',
      'Top2Bullish',
      'Bottom2Bearish',
      'Direction',
      'Stars',
      'FailedStars',
      'Entry',
      'InitialSL',
      'WeightedExit',
      'ExitReason',
      'GrossRetPct',
      'NetPnlInr',
      'RealizedR',
      'ExitLegs',
    ];
    const rows = filteredTrades.map((t: AltronBacktestTradeRecord) => [
      `${t.minStarsTier}★`,
      t.entryDayKey,
      t.entryTimeIst,
      t.symbol,
      t.sectorIndexSymbol ?? t.sectorName,
      t.sectorRankAtEntry ?? '',
      t.inTop2BullishSector ? 'YES' : 'NO',
      t.inBottom2BearishSector ? 'YES' : 'NO',
      t.direction,
      `${t.stars}/7`,
      t.failedStars.join('+'),
      t.entryPrice.toFixed(2),
      t.initialSl.toFixed(2),
      t.weightedExitPrice.toFixed(2),
      t.exitReason,
      t.grossReturnPct.toFixed(2),
      t.netPnlInr.toFixed(2),
      t.realizedRMultiple.toFixed(2),
      t.exitLegs.map((l) => `${l.label}:${l.weightPct.toFixed(0)}%@${l.price.toFixed(2)}`).join(' | '),
    ]);
    const csv = [
      headers.join(','),
      ...rows.map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(',')),
    ].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `altron-${activeTier}star-15m-backtest.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const renderCohortCard = (
    title: string,
    accentClass: string,
    primary: AltronCohortMetrics,
    baseline: AltronCohortMetrics
  ) => {
    const winDelta = primary.winRatePct - baseline.winRatePct;
    const pnlDelta = primary.netPnlInr - baseline.netPnlInr;
    return (
      <div className="bg-nv-canvas border border-nv-border rounded-lg p-3 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className={`text-xs font-semibold ${accentClass}`}>{title}</div>
          <span className="text-[10px] num text-nv-ink-muted">
            Win Δ{' '}
            <strong className={winDelta >= 0 ? 'text-nv-positive' : 'text-nv-negative'}>
              {winDelta >= 0 ? '+' : ''}
              {winDelta.toFixed(1)}%
            </strong>{' '}
            vs Other
          </span>
        </div>

        <div className="grid grid-cols-2 gap-2 text-[11px]">
          <div className="bg-nv-surface border border-nv-border rounded p-2 space-y-1">
            <div className="text-[10px] uppercase tracking-wider text-nv-ink-muted">Selected Cohort</div>
            <div className="flex items-baseline justify-between">
              <span className="font-semibold text-nv-ink num">{primary.trades} trades</span>
              <span className={`font-semibold num ${primary.netPnlInr >= 0 ? 'text-nv-positive' : 'text-nv-negative'}`}>
                {formatInrCompact(primary.netPnlInr)}
              </span>
            </div>
            <div className="flex items-center justify-between text-[10px] text-nv-ink-muted num">
              <span>Win {primary.winRatePct.toFixed(1)}%</span>
              <span>PF {primary.profitFactor.toFixed(2)}</span>
              <span>Avg {primary.avgRMultiple.toFixed(2)}R</span>
            </div>
          </div>

          <div className="bg-nv-surface border border-nv-border rounded p-2 space-y-1">
            <div className="text-[10px] uppercase tracking-wider text-nv-ink-muted">Other Sectors</div>
            <div className="flex items-baseline justify-between">
              <span className="font-semibold text-nv-ink num">{baseline.trades} trades</span>
              <span className={`font-semibold num ${baseline.netPnlInr >= 0 ? 'text-nv-positive' : 'text-nv-negative'}`}>
                {formatInrCompact(baseline.netPnlInr)}
              </span>
            </div>
            <div className="flex items-center justify-between text-[10px] text-nv-ink-muted num">
              <span>Win {baseline.winRatePct.toFixed(1)}%</span>
              <span>PF {baseline.profitFactor.toFixed(2)}</span>
              <span>Avg {baseline.avgRMultiple.toFixed(2)}R</span>
            </div>
          </div>
        </div>

        <div className="text-[10px] text-nv-ink-muted flex items-center justify-between border-t border-nv-border pt-1.5 num">
          <span>Expectancy: {formatInrCompact(primary.expectancyInr)}/trade</span>
          <span>
            Net Spread:{' '}
            <strong className={pnlDelta >= 0 ? 'text-nv-positive' : 'text-nv-negative'}>
              {pnlDelta >= 0 ? '+' : ''}
              {formatInrCompact(pnlDelta)}
            </strong>
          </span>
        </div>
      </div>
    );
  };

  const starAttributionRows: AltronStarAttributionRow[] =
    result?.tiers[5]?.starAttribution ?? activeTierData?.starAttribution ?? [];

  return (
    <div className="space-y-4 pb-16">
      {/* Configuration Header */}
      <div className="bg-nv-surface border border-nv-border rounded-lg p-3.5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-nv-accent" />
              <h3 className="text-sm font-semibold text-nv-ink">
                Altron 7-Star Intraday Backtester (15m ORB · 7★ vs 6★ vs 5★)
              </h3>
            </div>
            <p className="text-[11px] text-nv-ink-muted mt-0.5">
              Compares 7/7, any 6/7, and any 5/7 star combinations simultaneously on real 15m OHLCV bars with 27-level
              confluence targets, NSE sector auto-resolution, and daily Top-2 Bullish / Bottom-2 Bearish sector cohorts.
            </p>
          </div>
          <button
            type="button"
            data-testid="altron-run-backtest-btn"
            onClick={() => void handleRunBacktest()}
            disabled={isLoading || resolvedTickers.length === 0}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded bg-nv-accent text-nv-canvas hover:opacity-90 disabled:opacity-50 cursor-pointer"
          >
            {isLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
            <span>{isLoading ? 'Running 15m Backtest...' : `Run 7★/6★/5★ (${resolvedTickers.length} Stocks)`}</span>
          </button>
        </div>

        {/* Inputs Row */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-2.5">
          <label className="text-[11px] text-nv-ink-muted space-y-1">
            <span className="block font-medium">Universe Scope</span>
            <select
              value={universe}
              onChange={(e) => setUniverse(e.target.value as AltronUniverse)}
              className="w-full h-8 px-2.5 bg-nv-canvas border border-nv-border rounded text-xs text-nv-ink cursor-pointer"
            >
              <option value="CUSTOM">Custom Symbols ({resolvedTickers.length})</option>
              <option value="WATCHLIST">Watchlist ({watchlistTickers.length})</option>
              <option value="FNO">Nifty F&amp;O Basket (Top 35)</option>
              <option value="NIFTY500">Nifty 500 Basket (Top 45)</option>
            </select>
          </label>

          <label className="text-[11px] text-nv-ink-muted space-y-1">
            <span className="block font-medium">Direction &amp; Product</span>
            <select
              value={directionMode}
              onChange={(e) => setDirectionMode(e.target.value as AltronDirectionMode)}
              className="w-full h-8 px-2.5 bg-nv-canvas border border-nv-border rounded text-xs text-nv-ink cursor-pointer"
            >
              <option value="BOTH">Long &amp; Short (Intraday MIS / F&amp;O)</option>
              <option value="LONG_ONLY">Long Only (Cash / CNC Intraday)</option>
            </select>
          </label>

          <label className="text-[11px] text-nv-ink-muted space-y-1">
            <span className="block font-medium">15m History Window</span>
            <select
              value={lookbackRange}
              onChange={(e) => setLookbackRange(e.target.value as AltronLookback)}
              className="w-full h-8 px-2.5 bg-nv-canvas border border-nv-border rounded text-xs text-nv-ink num cursor-pointer"
            >
              <option value="1mo">30 Days (15m)</option>
              <option value="59d">59 Days (Max Yahoo 15m)</option>
              <option value="90d">90 Days {fyersConnected ? '(Fyers)' : '(Clamped 59d w/o Fyers)'}</option>
              <option value="180d">180 Days {fyersConnected ? '(Fyers)' : '(Clamped 59d w/o Fyers)'}</option>
            </select>
          </label>

          <label className="text-[11px] text-nv-ink-muted space-y-1">
            <span className="block font-medium">Capital / Trade</span>
            <select
              value={capitalPerTradeInr}
              onChange={(e) => setCapitalPerTradeInr(Number(e.target.value))}
              className="w-full h-8 px-2.5 bg-nv-canvas border border-nv-border rounded text-xs text-nv-ink num cursor-pointer"
            >
              <option value={50_000}>₹50,000</option>
              <option value={100_000}>₹1,00,000</option>
              <option value={250_000}>₹2,50,000</option>
              <option value={500_000}>₹5,00,000</option>
            </select>
          </label>
        </div>

        {universe === 'CUSTOM' && (
          <label className="block text-[11px] text-nv-ink-muted space-y-1">
            <span className="block font-medium">Custom NSE Symbols (comma-separated)</span>
            <input
              type="text"
              value={customInput}
              onChange={(e) => setCustomInput(e.target.value)}
              placeholder="RELIANCE, TCS, HDFCBANK, INFY..."
              className="w-full h-8 px-2.5 bg-nv-canvas border border-nv-border rounded text-xs text-nv-ink font-mono"
            />
          </label>
        )}

        {/* Rule Toggles */}
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2 pt-1 border-t border-nv-border text-[11px] text-nv-ink">
          <label className="inline-flex items-center gap-1.5 cursor-pointer">
            <input
              type="checkbox"
              checked={noRunner}
              onChange={(e) => setNoRunner(e.target.checked)}
              className="accent-nv-accent rounded"
            />
            <span>Full Exit T1/T2/T3 (40/30/30 · No Runner)</span>
          </label>
          <label className="inline-flex items-center gap-1.5 cursor-pointer">
            <input
              type="checkbox"
              checked={autoSector}
              onChange={(e) => setAutoSector(e.target.checked)}
              className="accent-nv-accent rounded"
            />
            <span>Auto-Resolve NSE Sector Index (★7)</span>
          </label>
          <label className="inline-flex items-center gap-1.5 cursor-pointer">
            <input
              type="checkbox"
              checked={useIchi}
              onChange={(e) => setUseIchi(e.target.checked)}
              className="accent-nv-accent rounded"
            />
            <span>Ichimoku BUY Gate (Optional)</span>
          </label>
          <label className="inline-flex items-center gap-1.5 cursor-pointer">
            <input
              type="checkbox"
              checked={require1dTrend}
              onChange={(e) => setRequire1dTrend(e.target.checked)}
              className="accent-nv-accent rounded"
            />
            <span>Strict 1D Trend Hard Gate</span>
          </label>
        </div>

        {errorMsg && (
          <div className="text-xs text-nv-negative bg-red-500/10 border border-red-500/30 rounded px-3 py-2">
            {errorMsg}
          </div>
        )}

        {result && (
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-nv-ink-muted border-t border-nv-border pt-2">
            <span>
              Feed:{' '}
              <strong className={result.dataSource === 'FYERS_LIVE' ? 'text-nv-positive' : 'text-nv-ink'}>
                {result.dataSource === 'FYERS_LIVE' ? 'Fyers v3 Live History' : 'Yahoo 15m History'}
              </strong>{' '}
              ({result.lookbackRangeActual}) · {result.symbolsTested} stocks · {result.sectorIndicesLoaded.length}/11
              canonical NSE sectors ranked
              {result.cappedByYahoo ? ' · Connect Fyers for 90D/180D 15m range' : ''}
            </span>
            {result.failedSymbols.length > 0 && (
              <span className="text-amber-500">Skipped ({result.failedSymbols.length}): {result.failedSymbols.join(', ')}</span>
            )}
          </div>
        )}
      </div>

      {/* Empty prompt state before first run */}
      {!result && !isLoading && (
        <div className="bg-nv-surface border border-nv-border rounded-lg p-8 text-center space-y-2.5">
          <ShieldCheck className="w-8 h-8 text-nv-accent mx-auto opacity-80" />
          <div className="text-sm font-medium text-nv-ink">Ready to backtest Altron 7★, 6★ &amp; 5★ on real 15m bars</div>
          <p className="text-xs text-nv-ink-muted max-w-xl mx-auto">
            Click <strong>Run 7★/6★/5★</strong> above to evaluate all three star thresholds in one pass, compare equity
            curves, inspect Top-2 Bullish / Bottom-2 Bearish daily sector performance, and audit every exit leg.
          </p>
        </div>
      )}

      {result && (
        <>
          {/* Side-by-Side 7★ vs 6★ vs 5★ Comparison Cards */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {([7, 6, 5] as const).map((tier) => {
              const td = result.tiers[tier];
              if (!td) return null;
              const s = td.summary;
              const isSelected = activeTier === tier;
              const badgeColor =
                tier === 7 ? 'text-amber-400' : tier === 6 ? 'text-sky-400' : 'text-emerald-400';

              return (
                <button
                  key={tier}
                  type="button"
                  onClick={() => setActiveTier(tier)}
                  className={`text-left bg-nv-surface border rounded-lg p-3.5 transition-all cursor-pointer ${
                    isSelected
                      ? 'border-nv-accent ring-1 ring-nv-accent/40'
                      : 'border-nv-border hover:border-nv-ink-muted/50'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className={`text-xs font-bold ${badgeColor}`}>
                      {tier}★ {tier === 7 ? 'Full Confluence (7/7)' : `Any ${tier}+ of 7`}
                    </span>
                    <span className="text-[11px] num text-nv-ink-muted">
                      {s.trades} trades ({s.longTrades}L / {s.shortTrades}S)
                    </span>
                  </div>

                  <div className="mt-2 flex items-baseline justify-between">
                    <div className={`text-xl font-bold num ${s.netPnlInr >= 0 ? 'text-nv-positive' : 'text-nv-negative'}`}>
                      {formatInrCompact(s.netPnlInr)}
                    </div>
                    <div className="text-xs num text-nv-ink-muted">
                      PF <strong>{s.profitFactor.toFixed(2)}</strong> · Sharpe{' '}
                      <strong>{s.sharpeRatio.toFixed(2)}</strong>
                    </div>
                  </div>

                  <div className="mt-2.5 grid grid-cols-4 gap-1.5 text-[10px] border-t border-nv-border pt-2 num">
                    <div>
                      <div className="text-nv-ink-muted">Win %</div>
                      <div className="font-semibold text-nv-ink">{s.winRatePct.toFixed(1)}%</div>
                    </div>
                    <div>
                      <div className="text-nv-ink-muted">Avg R</div>
                      <div className="font-semibold text-nv-ink">{s.avgRMultiple.toFixed(2)}R</div>
                    </div>
                    <div>
                      <div className="text-nv-ink-muted">Expect.</div>
                      <div className="font-semibold text-nv-ink">{formatInrCompact(s.expectancyInr)}</div>
                    </div>
                    <div>
                      <div className="text-nv-ink-muted">Max DD</div>
                      <div className="font-semibold text-nv-negative">-{s.maxDrawdownPct.toFixed(1)}%</div>
                    </div>
                  </div>

                  <div className="mt-2 flex items-center justify-between text-[10px] text-nv-ink-muted num">
                    <span>Full Targets: {s.exitBreakdown.targetFull}</span>
                    <span>SL / Fail BO: {s.exitBreakdown.slHit + s.exitBreakdown.failedBo}</span>
                    <span>15:15 Exit: {s.exitBreakdown.timeExit}</span>
                  </div>
                </button>
              );
            })}
          </div>

          {/* Multi-Star Equity Curve Overlay */}
          {mergedEquitySeries.length > 0 && (
            <div className="bg-nv-surface border border-nv-border rounded-lg p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                <div className="flex items-center gap-2 text-xs font-semibold text-nv-ink">
                  <Activity className="w-3.5 h-3.5 text-nv-accent" />
                  <span>Cumulative Net P&amp;L Equity Curves (7★ vs 6★ vs 5★ · After NSE MIS Charges)</span>
                </div>
                <span className="text-[11px] text-nv-ink-muted num">
                  Focused Drilldown: <strong className="text-nv-accent">{activeTier}★ Tier</strong>
                </span>
              </div>
              <div className="h-56 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={mergedEquitySeries} margin={{ top: 8, right: 16, left: 4, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.16)" />
                    <XAxis dataKey="date" tick={{ fontSize: 10, fill: '#94a3b8' }} minTickGap={24} />
                    <YAxis
                      tick={{ fontSize: 10, fill: '#94a3b8' }}
                      tickFormatter={(v) => formatInrCompact(Number(v))}
                      width={68}
                    />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#0f172a',
                        borderColor: '#334155',
                        fontSize: '11px',
                        color: '#e2e8f0',
                      }}
                      formatter={(value, name) => [formatInrCompact(Number(value ?? 0)), String(name ?? '')]}
                    />
                    <Legend wrapperStyle={{ fontSize: '11px' }} />
                    <ReferenceLine y={0} stroke="#64748b" strokeDasharray="3 3" />
                    <Line type="monotone" dataKey="s7" name="7★ (7/7)" stroke="#f59e0b" strokeWidth={2} dot={false} />
                    <Line type="monotone" dataKey="s6" name="6★ (≥6/7)" stroke="#38bdf8" strokeWidth={2} dot={false} />
                    <Line type="monotone" dataKey="s5" name="5★ (≥5/7)" stroke="#22c55e" strokeWidth={2} dot={false} />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </div>
          )}

          {/* Top-2 Bullish & Bottom-2 Bearish Sector Cohorts */}
          {activeTierData && (
            <div className="bg-nv-surface border border-nv-border rounded-lg p-3.5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h4 className="text-xs font-semibold text-nv-ink flex items-center gap-1.5">
                    <TrendingUp className="w-3.5 h-3.5 text-nv-positive" />
                    <span>
                      Daily Top-2 Bullish &amp; Bottom-2 Bearish Sector Cohort Analysis ({activeTier}★ Tier)
                    </span>
                  </h4>
                  <p className="text-[11px] text-nv-ink-muted">
                    Evaluates point-in-time sector % return from 09:15 IST open across all 11 canonical NSE sector indices
                    strictly at entry bar (zero lookahead).
                  </p>
                </div>
                <div className="flex items-center gap-1.5">
                  {([7, 6, 5] as const).map((tier) => (
                    <button
                      key={tier}
                      type="button"
                      onClick={() => setActiveTier(tier)}
                      className={`px-2.5 py-1 text-[11px] font-medium rounded border cursor-pointer ${
                        activeTier === tier
                          ? 'bg-nv-accent/15 text-nv-accent border-nv-accent/40'
                          : 'bg-nv-canvas text-nv-ink-muted border-nv-border hover:text-nv-ink'
                      }`}
                    >
                      {tier}★
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                {renderCohortCard(
                  'LONG Trades: Top-2 Bullish Sectors vs Other Sectors',
                  'text-nv-positive',
                  activeTierData.sectorCohorts.longTop2Bullish,
                  activeTierData.sectorCohorts.longOtherSectors
                )}
                {renderCohortCard(
                  'SHORT Trades: Bottom-2 Bearish Sectors vs Other Sectors',
                  'text-nv-negative',
                  activeTierData.sectorCohorts.shortBottom2Bearish,
                  activeTierData.sectorCohorts.shortOtherSectors
                )}
              </div>

              {/* Per-Sector & Star-Attribution Split Grid */}
              <div className="grid grid-cols-1 xl:grid-cols-2 gap-3 pt-1">
                {/* Per Sector Breakdown */}
                <div className="bg-nv-canvas border border-nv-border rounded-lg overflow-hidden">
                  <div className="px-3 py-2 border-b border-nv-border text-[11px] font-semibold text-nv-ink">
                    Performance by Auto-Resolved NSE Sector ({activeTier}★)
                  </div>
                  <div className="overflow-x-auto max-h-56 overflow-y-auto">
                    <table className="w-full text-[11px]">
                      <thead className="bg-nv-surface text-nv-ink-muted border-b border-nv-border sticky top-0">
                        <tr>
                          <th className="text-left px-2.5 py-1.5 font-medium">Sector Index</th>
                          <th className="text-right px-2 py-1.5 font-medium">Trades (L/S)</th>
                          <th className="text-right px-2 py-1.5 font-medium">Top2/Bot2</th>
                          <th className="text-right px-2 py-1.5 font-medium">Win%</th>
                          <th className="text-right px-2.5 py-1.5 font-medium">Net P&amp;L</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-nv-border num">
                        {activeTierData.sectorCohorts.bySector.length === 0 ? (
                          <tr>
                            <td colSpan={5} className="px-3 py-4 text-center text-nv-ink-muted">
                              No closed trades recorded in {activeTier}★ tier.
                            </td>
                          </tr>
                        ) : (
                          activeTierData.sectorCohorts.bySector.map((sec: AltronSectorBreakdownRow) => (
                            <tr key={sec.indexSymbol} className="hover:bg-nv-surface/60">
                              <td className="px-2.5 py-1.5 font-sans">
                                <div className="font-medium text-nv-ink">{sec.indexSymbol}</div>
                                <div className="text-[10px] text-nv-ink-muted">{sec.sectorName}</div>
                              </td>
                              <td className="px-2 py-1.5 text-right text-nv-ink">
                                {sec.trades} ({sec.longTrades}L/{sec.shortTrades}S)
                              </td>
                              <td className="px-2 py-1.5 text-right text-nv-ink-muted">
                                {sec.top2Longs} / {sec.bottom2Shorts}
                              </td>
                              <td className="px-2 py-1.5 text-right text-nv-ink">{sec.winRatePct.toFixed(1)}%</td>
                              <td
                                className={`px-2.5 py-1.5 text-right font-semibold ${
                                  sec.netPnlInr >= 0 ? 'text-nv-positive' : 'text-nv-negative'
                                }`}
                              >
                                {formatInrCompact(sec.netPnlInr)}
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* Star Attribution Table */}
                <div className="bg-nv-canvas border border-nv-border rounded-lg overflow-hidden">
                  <div className="px-3 py-2 border-b border-nv-border text-[11px] font-semibold text-nv-ink">
                    Missed-Star Attribution (5★ Universe: Impact When Each Star Missed)
                  </div>
                  <div className="overflow-x-auto max-h-56 overflow-y-auto">
                    <table className="w-full text-[11px]">
                      <thead className="bg-nv-surface text-nv-ink-muted border-b border-nv-border sticky top-0">
                        <tr>
                          <th className="text-left px-2.5 py-1.5 font-medium">Star Missed</th>
                          <th className="text-right px-2 py-1.5 font-medium">Trades</th>
                          <th className="text-right px-2 py-1.5 font-medium">Win%</th>
                          <th className="text-right px-2 py-1.5 font-medium">PF · Avg R</th>
                          <th className="text-right px-2.5 py-1.5 font-medium">Net P&amp;L</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-nv-border num">
                        {starAttributionRows.map((st: AltronStarAttributionRow) => (
                          <tr key={st.missingStar} className="hover:bg-nv-surface/60">
                            <td className="px-2.5 py-1.5 font-sans font-medium text-nv-ink">{st.label}</td>
                            <td className="px-2 py-1.5 text-right text-nv-ink">{st.trades}</td>
                            <td className="px-2 py-1.5 text-right text-nv-ink">{st.winRatePct.toFixed(1)}%</td>
                            <td className="px-2 py-1.5 text-right text-nv-ink-muted">
                              {st.profitFactor.toFixed(2)} · {st.avgRMultiple.toFixed(2)}R
                            </td>
                            <td
                              className={`px-2.5 py-1.5 text-right font-semibold ${
                                st.netPnlInr >= 0 ? 'text-nv-positive' : 'text-nv-negative'
                              }`}
                            >
                              {formatInrCompact(st.netPnlInr)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Detailed Trade Ledger */}
          {activeTierData && (
            <div className="bg-nv-surface border border-nv-border rounded-lg overflow-hidden">
              <div className="px-3.5 py-2.5 border-b border-nv-border flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <Filter className="w-3.5 h-3.5 text-nv-ink-muted mr-1" />
                  {(
                    [
                      ['ALL', `All (${activeTierData.trades.length})`],
                      [
                        'TOP2_LONG',
                        `Top-2 Bullish Longs (${activeTierData.sectorCohorts.longTop2Bullish.trades})`,
                      ],
                      [
                        'BOT2_SHORT',
                        `Bottom-2 Bearish Shorts (${activeTierData.sectorCohorts.shortBottom2Bearish.trades})`,
                      ],
                      ['LONG', `All Longs (${activeTierData.summary.longTrades})`],
                      ['SHORT', `All Shorts (${activeTierData.summary.shortTrades})`],
                    ] as Array<[CohortTradeFilter, string]>
                  ).map(([val, label]) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => setCohortFilter(val)}
                      className={`px-2.5 py-1 text-[11px] rounded border cursor-pointer ${
                        cohortFilter === val
                          ? 'bg-nv-accent/15 text-nv-accent border-nv-accent/40 font-medium'
                          : 'bg-nv-canvas text-nv-ink-muted border-nv-border hover:text-nv-ink'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                <div className="flex items-center gap-2">
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-nv-ink-muted absolute left-2 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={tradeSearch}
                      onChange={(e) => setTradeSearch(e.target.value)}
                      placeholder="Filter symbol or sector..."
                      className="h-7 pl-7 pr-2.5 bg-nv-canvas border border-nv-border rounded text-xs text-nv-ink w-44"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={handleExportCsv}
                    disabled={filteredTrades.length === 0}
                    className="inline-flex items-center gap-1 h-7 px-2.5 text-[11px] bg-nv-canvas border border-nv-border rounded text-nv-ink hover:border-nv-accent disabled:opacity-40 cursor-pointer"
                  >
                    <Download className="w-3 h-3" />
                    <span>CSV</span>
                  </button>
                </div>
              </div>

              <div className="overflow-x-auto max-h-[420px] overflow-y-auto">
                <table className="w-full text-[11px]">
                  <thead className="bg-nv-canvas text-nv-ink-muted border-b border-nv-border sticky top-0 z-10">
                    <tr>
                      <th className="text-left px-3 py-2 font-medium">Entry (IST)</th>
                      <th className="text-left px-2.5 py-2 font-medium">Symbol · Sector Rank</th>
                      <th className="text-left px-2 py-2 font-medium">Side · ★</th>
                      <th className="text-right px-2 py-2 font-medium">Entry / SL</th>
                      <th className="text-left px-2.5 py-2 font-medium">Exit Legs &amp; Reason</th>
                      <th className="text-right px-2 py-2 font-medium">R · Net %</th>
                      <th className="text-right px-2.5 py-2 font-medium">Net P&amp;L</th>
                      <th className="text-right px-3 py-2 font-medium">Chart</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-nv-border num">
                    {filteredTrades.length === 0 ? (
                      <tr>
                        <td colSpan={8} className="px-4 py-8 text-center text-nv-ink-muted font-sans">
                          No trades match the active cohort filter in the {activeTier}★ tier.
                        </td>
                      </tr>
                    ) : (
                      filteredTrades.slice(0, 200).map((t: AltronBacktestTradeRecord) => {
                        const presetId =
                          activeTier === 7
                            ? 'FNO_ALTRON_7STAR_ORB'
                            : activeTier === 6
                            ? 'FNO_ALTRON_6STAR_ORB'
                            : 'FNO_ALTRON_5STAR_ORB';
                        return (
                          <tr key={t.tradeId} className="hover:bg-nv-canvas/70">
                            <td className="px-3 py-2 whitespace-nowrap">
                              <div className="text-nv-ink font-medium">{t.entryDayKey}</div>
                              <div className="text-[10px] text-nv-ink-muted">{t.entryTimeIst}</div>
                            </td>
                            <td className="px-2.5 py-2 font-sans">
                              <div className="flex items-center gap-1.5">
                                <span className="font-semibold text-nv-ink">{t.symbol}</span>
                                {t.inTop2BullishSector && (
                                  <span className="px-1.5 py-0.5 text-[9px] font-semibold bg-emerald-500/15 text-nv-positive rounded">
                                    TOP-2 BULL
                                  </span>
                                )}
                                {t.inBottom2BearishSector && (
                                  <span className="px-1.5 py-0.5 text-[9px] font-semibold bg-red-500/15 text-nv-negative rounded">
                                    BOT-2 BEAR
                                  </span>
                                )}
                              </div>
                              <div className="text-[10px] text-nv-ink-muted">
                                {t.sectorIndexSymbol ?? t.sectorName}
                                {t.sectorRankAtEntry
                                  ? ` · #${t.sectorRankAtEntry}/${t.totalSectorsRanked} (${
                                      t.sectorReturnAtEntryPct !== null
                                        ? `${t.sectorReturnAtEntryPct >= 0 ? '+' : ''}${t.sectorReturnAtEntryPct.toFixed(2)}%`
                                        : '—'
                                    })`
                                  : ''}
                              </div>
                            </td>
                            <td className="px-2 py-2 whitespace-nowrap">
                              <div className="flex items-center gap-1">
                                {t.direction === 'LONG' ? (
                                  <TrendingUp className="w-3 h-3 text-nv-positive" />
                                ) : (
                                  <TrendingDown className="w-3 h-3 text-nv-negative" />
                                )}
                                <span className={t.direction === 'LONG' ? 'text-nv-positive font-semibold' : 'text-nv-negative font-semibold'}>
                                  {t.direction}
                                </span>
                                <span className="text-amber-400 font-semibold">{t.stars}/7★</span>
                              </div>
                              {t.failedStars.length > 0 && (
                                <div className="text-[9px] text-nv-ink-muted">Miss: {t.failedStars.join(', ')}</div>
                              )}
                            </td>
                            <td className="px-2 py-2 text-right whitespace-nowrap">
                              <div className="text-nv-ink">₹{t.entryPrice.toFixed(2)}</div>
                              <div className="text-[10px] text-nv-ink-muted">SL ₹{t.initialSl.toFixed(2)}</div>
                            </td>
                            <td className="px-2.5 py-2 font-sans">
                              <div className="text-nv-ink font-medium text-[10px]">
                                {exitReasonLabel(t.exitReason)} · ₹{t.weightedExitPrice.toFixed(2)} ({t.exitTimeIst})
                              </div>
                              <div className="text-[10px] text-nv-ink-muted num truncate max-w-[230px]">
                                {t.exitLegs.map((l) => `${l.label} ${Math.round(l.weightPct)}%`).join(' + ')}
                              </div>
                            </td>
                            <td className="px-2 py-2 text-right whitespace-nowrap">
                              <div className={t.realizedRMultiple >= 0 ? 'text-nv-positive' : 'text-nv-negative'}>
                                {t.realizedRMultiple >= 0 ? '+' : ''}
                                {t.realizedRMultiple.toFixed(2)}R
                              </div>
                              <div className="text-[10px] text-nv-ink-muted">
                                {t.grossReturnPct >= 0 ? '+' : ''}
                                {t.grossReturnPct.toFixed(2)}%
                              </div>
                            </td>
                            <td
                              className={`px-2.5 py-2 text-right font-semibold whitespace-nowrap ${
                                t.netPnlInr >= 0 ? 'text-nv-positive' : 'text-nv-negative'
                              }`}
                            >
                              {t.netPnlInr >= 0 ? '+' : ''}
                              {formatInrCompact(t.netPnlInr)}
                            </td>
                            <td className="px-3 py-2 text-right">
                              {onOpenChart && (
                                <button
                                  type="button"
                                  onClick={() => onOpenChart(t.symbol, presetId)}
                                  title="Open on Charts Terminal with Altron Overlay"
                                  className="inline-flex items-center gap-1 px-2 py-1 text-[10px] bg-nv-canvas border border-nv-border rounded text-nv-ink hover:border-nv-accent hover:text-nv-accent cursor-pointer"
                                >
                                  <CandlestickChart className="w-3 h-3" />
                                  <span>Chart</span>
                                </button>
                              )}
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
};
