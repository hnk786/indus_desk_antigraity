import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  CandlestickChart,
  ChevronRight,
  Code2,
  Eye,
  Filter,
  Loader2,
  Play,
  RefreshCw,
  Rocket,
  ShieldAlert,
  ShieldCheck,
  Sliders,
  TrendingUp,
  Zap,
} from 'lucide-react';
import {
  ALL_STRATEGIES,
  BONUS_TECHNICAL_STRATEGIES,
  CORE_20_STRATEGIES,
  buildIndicatorSnapshotFromTerminal,
  evaluatePositionExit,
  evaluateStrategy,
} from '../../../server/engines/strategy';
import { computeHierarchyRankings } from '../../../server/engines/vgmEngine';
import { isNiftyFnoTicker } from '../../data/nseUniverses';
import type {
  CalendarEvent,
  InstitutionalDeal,
  Reg30Disclosure,
  RrgQuadrant,
  SectorRotationItem,
  StockMfOwnership,
  StockRecord,
  TechnicalScanRecord,
} from '../../types/market';
import type {
  IndicatorSnapshot,
  MarketTick,
  Position,
  Signal,
  StrategyConfig,
  StrategyRegime,
  StrategySegment,
} from '../../types/strategy';
import { formatInr, formatSignedPct } from '../../utils/analytics';

interface StrategyEnginePanelProps {
  stocks: StockRecord[];
  nifty50Level?: number;
  indiaVix?: number | null;
  calendars?: CalendarEvent[];
  deals?: InstitutionalDeal[];
  disclosures?: Reg30Disclosure[];
  sectors?: SectorRotationItem[];
  ownershipMap?: Record<string, StockMfOwnership>;
  onInspectStock: (ticker: string) => void;
  onOpenChart?: (ticker: string, strategyId?: string) => void;
  onSendMatchesToWatchlist?: (listName: string, tickers: string[], strategyId?: string) => void;
  onDeployForward?: (strategyId: string) => void;
  onOpenBacktestTab?: (strategyId: string) => void;
}

const REGIME_STYLES: Record<StrategyRegime, string> = {
  BULLISH: 'text-nv-positive bg-nv-positive/10 border-nv-positive/30',
  BEARISH: 'text-nv-negative bg-nv-negative/10 border-nv-negative/30',
  NON_DIRECTIONAL: 'text-nv-info bg-nv-info/10 border-nv-info/30',
};

const REGIME_SHORT: Record<StrategyRegime, string> = {
  BULLISH: 'BULLISH',
  BEARISH: 'BEARISH',
  NON_DIRECTIONAL: 'NEUTRAL',
};

function renderRuleSummary(node: StrategyConfig['marketFilters'], depth = 0): string[] {
  if ('all' in node) {
    return node.all.flatMap((c) => renderRuleSummary(c, depth + 1));
  }
  if ('any' in node) {
    const parts = node.any.flatMap((c) => renderRuleSummary(c, depth + 1));
    return [`ANY OF (${parts.join(' OR ')})`];
  }
  if ('not' in node) {
    const parts = renderRuleSummary(node.not, depth + 1);
    return [`NOT (${parts.join(', ')})`];
  }
  if (node.description) return [node.description];
  const rhs = node.refField ?? (Array.isArray(node.value) ? `[${node.value.join(' .. ')}]` : String(node.value));
  return [`${node.field} ${node.op} ${rhs}`];
}

export const StrategyEnginePanel: React.FC<StrategyEnginePanelProps> = ({
  stocks,
  nifty50Level = 22500,
  indiaVix = 14.5,
  calendars = [],
  deals = [],
  disclosures = [],
  sectors = [],
  ownershipMap = {},
  onInspectStock,
  onOpenChart,
  onSendMatchesToWatchlist,
  onDeployForward,
  onOpenBacktestTab,
}) => {
  const [segmentFilter, setSegmentFilter] = useState<'ALL' | StrategySegment>('ALL');
  const [regimeFilter, setRegimeFilter] = useState<'ALL' | StrategyRegime>('ALL');
  const [includeBonus, setIncludeBonus] = useState(true);
  const [selectedStrategyId, setSelectedStrategyId] = useState<string>(CORE_20_STRATEGIES[0].id);
  const [showRawJson, setShowRawJson] = useState(false);
  const [accountEquityInr, setAccountEquityInr] = useState(1_000_000);
  const [dailyAccountPnlPct, setDailyAccountPnlPct] = useState(0);

  // Live technical hydration via /api/charts/technical-scan
  const [techRecords, setTechRecords] = useState<Record<string, TechnicalScanRecord>>({});
  const [isScanning, setIsScanning] = useState(false);
  const [scanDoneCount, setScanDoneCount] = useState(0);
  const abortRef = useRef<AbortController | null>(null);

  // Exit guardrail simulator state
  const [simLegMovePct, setSimLegMovePct] = useState(4.5);
  const [simHwmPct, setSimHwmPct] = useState(9.0);
  const [simHeldDays, setSimHeldDays] = useState(3);
  const [simDailyLossPct, setSimDailyLossPct] = useState(-0.8);
  const [simIstTime, setSimIstTime] = useState('14:15');
  const [simExpiryBufferMins, setSimExpiryBufferMins] = useState(180);

  const sectorQuadrantMap = useMemo(() => {
    const map = new Map<string, RrgQuadrant>();
    for (const s of sectors) {
      map.set(s.sector, s.quadrant);
    }
    if (map.size === 0 && stocks.length > 0) {
      const hierarchy = computeHierarchyRankings(stocks);
      for (const sec of hierarchy.sector) {
        map.set(sec.name, sec.quadrant);
      }
    }
    return map;
  }, [sectors, stocks]);

  const fnoStocks = useMemo(
    () => stocks.filter((s) => isNiftyFnoTicker(s.ticker)),
    [stocks]
  );

  const hydrateTechnicalScan = useCallback(
    async (forceRefresh = false) => {
      const targetTickers = (fnoStocks.length > 0 ? fnoStocks : stocks)
        .slice(0, 220)
        .map((s) => s.ticker.toUpperCase());
      if (targetTickers.length === 0) return;

      if (abortRef.current) abortRef.current.abort();
      const ctrl = new AbortController();
      abortRef.current = ctrl;

      const missing = forceRefresh
        ? targetTickers
        : targetTickers.filter((t) => !techRecords[t]);
      if (missing.length === 0) return;

      setIsScanning(true);
      setScanDoneCount(targetTickers.length - missing.length);
      try {
        const chunkSize = 80;
        let done = targetTickers.length - missing.length;
        for (let i = 0; i < missing.length; i += chunkSize) {
          if (ctrl.signal.aborted) break;
          const chunk = missing.slice(i, i + chunkSize);
          const resp = await fetch('/api/charts/technical-scan', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ tickers: chunk, forceRefresh }),
            signal: ctrl.signal,
          });
          if (!resp.ok) break;
          const payload = (await resp.json()) as {
            records?: Record<string, TechnicalScanRecord>;
          };
          if (payload.records) {
            setTechRecords((prev) => ({ ...prev, ...payload.records }));
          }
          done = Math.min(targetTickers.length, done + chunk.length);
          setScanDoneCount(done);
        }
      } catch {
        // Silently ignore aborted scans
      } finally {
        if (!ctrl.signal.aborted) setIsScanning(false);
      }
    },
    [fnoStocks, stocks, techRecords]
  );

  useEffect(() => {
    if (stocks.length > 0 && Object.keys(techRecords).length === 0) {
      void hydrateTechnicalScan(false);
    }
    return () => {
      if (abortRef.current) abortRef.current.abort();
    };
  }, [stocks.length]); // eslint-disable-line react-hooks/exhaustive-deps

  const catalog = useMemo(
    () => (includeBonus ? ALL_STRATEGIES : CORE_20_STRATEGIES),
    [includeBonus]
  );

  const visibleStrategies = useMemo(
    () =>
      catalog.filter(
        (s) =>
          (segmentFilter === 'ALL' || s.segment === segmentFilter) &&
          (regimeFilter === 'ALL' || s.regime === regimeFilter)
      ),
    [catalog, segmentFilter, regimeFilter]
  );

  const selectedStrategy = useMemo(
    () =>
      visibleStrategies.find((s) => s.id === selectedStrategyId) ??
      visibleStrategies[0] ??
      CORE_20_STRATEGIES[0],
    [visibleStrategies, selectedStrategyId]
  );

  // Build MarketTick + IndicatorSnapshot pairs from live Nifty 500 + F&O terminal feed
  const marketInputs = useMemo(() => {
    const nowIso = new Date().toISOString();
    const entries: Array<{ tick: MarketTick; snapshot: IndicatorSnapshot; stock: StockRecord }> = [];

    for (const stock of stocks) {
      const ticker = stock.ticker.toUpperCase();
      const techScan = techRecords[ticker] ?? null;
      const tick: MarketTick = {
        symbol: ticker,
        timestampIso: nowIso,
        open: stock.cmp,
        high: stock.cmp,
        low: stock.cmp,
        close: stock.cmp,
        volume: 1_000_000,
        indiaVix: indiaVix ?? 14.5,
        dailyAccountPnlPct,
      };
      const snapshot = buildIndicatorSnapshotFromTerminal({
        stock,
        tick,
        techScan,
        mfOwnership: ownershipMap[ticker] ?? null,
        deals,
        disclosures,
        calendars,
        sectorQuadrantMap,
        indiaVix: indiaVix ?? 14.5,
        referenceTimestampIso: nowIso,
      });
      entries.push({ tick, snapshot, stock });
    }
    return entries;
  }, [
    stocks,
    techRecords,
    indiaVix,
    dailyAccountPnlPct,
    ownershipMap,
    deals,
    disclosures,
    calendars,
    sectorQuadrantMap,
  ]);

  // Evaluate every visible strategy across live market inputs
  const signalsByStrategyId = useMemo(() => {
    const out = new Map<string, Signal[]>();
    for (const strat of catalog) {
      const matched: Signal[] = [];
      for (const { tick, snapshot } of marketInputs) {
        const res = evaluateStrategy(strat, tick, snapshot, accountEquityInr);
        if (res.matched && res.signal) {
          matched.push(res.signal);
        }
      }
      matched.sort((a, b) => b.confidenceScore - a.confidenceScore);
      out.set(strat.id, matched);
    }
    return out;
  }, [catalog, marketInputs, accountEquityInr]);

  const totalLiveSignals = useMemo(() => {
    let sum = 0;
    for (const strat of visibleStrategies) {
      sum += signalsByStrategyId.get(strat.id)?.length ?? 0;
    }
    return sum;
  }, [visibleStrategies, signalsByStrategyId]);

  const selectedSignals = useMemo(
    () => signalsByStrategyId.get(selectedStrategy.id) ?? [],
    [signalsByStrategyId, selectedStrategy.id]
  );

  // Live Exit & Guardrail simulation on the selected strategy
  const exitSimulation = useMemo(() => {
    const spot = nifty50Level > 0 ? nifty50Level : 22500;
    const isShort = selectedStrategy.regime === 'BEARISH';
    const isCredit = Boolean(selectedStrategy.riskRules.isCreditStrategy);
    const allocatedCapital = accountEquityInr * (selectedStrategy.riskRules.capitalRiskPct / 100);

    const [hh, mm] = simIstTime.split(':').map((n) => Number(n));
    const istMinutes = (Number.isFinite(hh) ? hh : 14) * 60 + (Number.isFinite(mm) ? mm : 15);
    const expiryDate = '2026-04-09';
    // Expiry close is 15:30 IST (10:00Z). Construct tick timestamp consistent with buffer if F&O
    const baseDayUtc = Date.parse(`${expiryDate}T10:00:00.000Z`);
    const tickMs =
      selectedStrategy.segment === 'FNO' && selectedStrategy.exitRules.exitBeforeExpiryMins
        ? baseDayUtc - simExpiryBufferMins * 60_000
        : Date.UTC(2026, 3, 6 + simHeldDays, 0, 0) + (istMinutes - 330) * 60_000;
    const tickIso = new Date(tickMs).toISOString();
    const openedMs = tickMs - simHeldDays * 86_400_000;

    const entryPrice = 100;
    const signedMove = isShort ? -simLegMovePct : simLegMovePct;
    const currentPrice = isCredit
      ? Number((entryPrice * (1 - simLegMovePct / 100)).toFixed(2))
      : Number((entryPrice * (1 + signedMove / 100)).toFixed(2));

    const simPosition: Position = {
      positionId: 'sim_1',
      strategyId: selectedStrategy.id,
      symbol: selectedStrategy.universe === 'INDEX_FNO' ? 'NIFTY 50' : 'RELIANCE',
      segment: selectedStrategy.segment,
      regime: selectedStrategy.regime,
      openedAtIso: new Date(openedMs).toISOString(),
      allocatedCapital,
      initialNetCredit: isCredit ? allocatedCapital * 0.25 : undefined,
      expiryDate: selectedStrategy.segment === 'FNO' ? expiryDate : undefined,
      legs: [
        {
          legId: selectedStrategy.legs[0]?.legId ?? 'sim_leg',
          symbol: selectedStrategy.universe === 'INDEX_FNO' ? 'NIFTY 50' : 'RELIANCE',
          side: isCredit || isShort ? 'SELL' : 'BUY',
          instrument: selectedStrategy.legs[0]?.instrument ?? 'EQ',
          quantity: isCredit ? (allocatedCapital * 0.25) / entryPrice : allocatedCapital / entryPrice,
          entryPrice,
          currentPrice,
        },
      ],
      highWaterMarkPnlPct: simHwmPct,
      status: 'OPEN',
    };

    const simTick: MarketTick = {
      symbol: simPosition.symbol,
      timestampIso: tickIso,
      open: spot,
      high: spot,
      low: spot,
      close: Number((spot * (1 + simLegMovePct / 100)).toFixed(2)),
      volume: 1_000_000,
      dailyAccountPnlPct: simDailyLossPct,
    };

    const simSnap: IndicatorSnapshot = {
      symbol: simPosition.symbol,
      timestampIso: tickIso,
      close: simTick.close,
      rsi2: isShort ? 18 : 82,
      supertrendDir: selectedStrategy.regime === 'BEARISH' ? 'BEARISH' : 'BULLISH',
      sarDirection: selectedStrategy.regime === 'BEARISH' ? 'BEARISH' : 'BULLISH',
      vpPoc: spot * 1.04,
    };

    return evaluatePositionExit({
      position: simPosition,
      strategy: selectedStrategy,
      tick: simTick,
      snapshot: simSnap,
      accountEquityInr,
    });
  }, [
    selectedStrategy,
    accountEquityInr,
    nifty50Level,
    simLegMovePct,
    simHwmPct,
    simHeldDays,
    simDailyLossPct,
    simIstTime,
    simExpiryBufferMins,
  ]);

  const filterLines = useMemo(
    () => renderRuleSummary(selectedStrategy.marketFilters),
    [selectedStrategy]
  );
  const triggerLines = useMemo(
    () => renderRuleSummary(selectedStrategy.entryTriggers),
    [selectedStrategy]
  );

  return (
    <div className="space-y-3.5" data-testid="strategy-engine-panel">
      {/* Header & Global Strategy Filters */}
      <div className="bg-nv-surface border border-nv-border rounded-lg p-3.5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <Zap className="w-4 h-4 text-nv-accent" />
              <h2 className="text-sm font-semibold text-nv-ink font-display">
                Unified 20-Strategy Quantitative &amp; F&amp;O Rules Engine
              </h2>
              <span className="num text-[11px] px-2 py-0.5 rounded border border-nv-accent/30 bg-nv-accent/10 text-nv-accent font-semibold">
                {CORE_20_STRATEGIES.length} Core + {BONUS_TECHNICAL_STRATEGIES.length} Bonus · All Schema Verified
              </span>
            </div>
            <p className="text-[11px] text-nv-ink-muted mt-0.5">
              VGM, Beneish/Piotroski Forensics, Anchored VWAP, Connors RSI-2, TTM Squeeze, Narrow CPR &amp; IV-Rank spreads evaluated live against Nifty 500 &amp; F&amp;O feeds.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1.5 text-[11px] text-nv-ink-muted bg-nv-canvas border border-nv-border rounded px-2.5 py-1">
              <span>Desk Capital:</span>
              <select
                value={accountEquityInr}
                onChange={(e) => setAccountEquityInr(Number(e.target.value))}
                className="bg-transparent text-nv-ink font-semibold num focus:outline-none cursor-pointer"
              >
                <option value={500_000}>₹5.0L</option>
                <option value={1_000_000}>₹10.0L</option>
                <option value={2_500_000}>₹25.0L</option>
                <option value={5_000_000}>₹50.0L</option>
                <option value={10_000_000}>₹1.0 Cr</option>
              </select>
            </div>

            <div className="flex items-center gap-1.5 text-[11px] text-nv-ink-muted bg-nv-canvas border border-nv-border rounded px-2.5 py-1">
              <span>Day MTM %:</span>
              <input
                type="number"
                step="0.5"
                value={dailyAccountPnlPct}
                onChange={(e) => setDailyAccountPnlPct(Number(e.target.value) || 0)}
                className="w-12 bg-transparent text-nv-ink font-semibold num text-right focus:outline-none"
              />
            </div>

            <button
              type="button"
              onClick={() => void hydrateTechnicalScan(true)}
              disabled={isScanning}
              className="inline-flex items-center gap-1.5 h-8 px-3 text-xs font-medium rounded border border-nv-accent/40 bg-nv-accent/15 text-nv-accent hover:bg-nv-accent/25 disabled:opacity-50 cursor-pointer"
            >
              {isScanning ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <RefreshCw className="w-3.5 h-3.5" />
              )}
              {isScanning ? `Scanning ${scanDoneCount} F&O...` : 'Refresh Technical Scan'}
            </button>
          </div>
        </div>

        {/* Filter Chips */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-nv-border">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="inline-flex items-center gap-1 text-[11px] text-nv-ink-subtle mr-1">
              <Filter className="w-3 h-3" /> Segment:
            </span>
            {(['ALL', 'EQUITY', 'FNO'] as const).map((seg) => (
              <button
                key={seg}
                type="button"
                onClick={() => setSegmentFilter(seg)}
                className={`px-2.5 py-1 text-[11px] font-medium rounded border cursor-pointer transition-colors ${
                  segmentFilter === seg
                    ? 'bg-nv-accent/15 text-nv-accent border-nv-accent/40'
                    : 'bg-nv-canvas text-nv-ink-muted hover:text-nv-ink border-nv-border'
                }`}
              >
                {seg === 'ALL' ? 'All Segments' : seg === 'EQUITY' ? 'Equity (Cash & Pairs)' : 'F&O (Fut & Opts)'}
              </button>
            ))}

            <span className="text-nv-border mx-1">|</span>

            {(['ALL', 'BULLISH', 'BEARISH', 'NON_DIRECTIONAL'] as const).map((reg) => (
              <button
                key={reg}
                type="button"
                onClick={() => setRegimeFilter(reg)}
                className={`px-2.5 py-1 text-[11px] font-medium rounded border cursor-pointer transition-colors ${
                  regimeFilter === reg
                    ? 'bg-nv-accent/15 text-nv-accent border-nv-accent/40'
                    : 'bg-nv-canvas text-nv-ink-muted hover:text-nv-ink border-nv-border'
                }`}
              >
                {reg === 'ALL' ? 'All Regimes' : REGIME_SHORT[reg]}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-3 text-[11px]">
            <label className="inline-flex items-center gap-1.5 text-nv-ink-muted cursor-pointer">
              <input
                type="checkbox"
                checked={includeBonus}
                onChange={(e) => setIncludeBonus(e.target.checked)}
                className="accent-[var(--nv-accent)]"
              />
              Include 4 Bonus Technical Setups
            </label>
            <span className="num text-nv-ink-subtle">
              Live Triggers: <strong className="text-nv-ink">{totalLiveSignals}</strong> across {Object.keys(techRecords).length} hydrated
            </span>
          </div>
        </div>
      </div>

      {/* Main Split Grid: Left Strategy Catalog Table | Right Rule & Signal Inspector */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-3.5">
        {/* Left: 20/24 Strategy Matrix */}
        <div className="xl:col-span-5 bg-nv-surface border border-nv-border rounded-lg overflow-hidden">
          <div className="px-3.5 py-2.5 border-b border-nv-border flex items-center justify-between">
            <span className="text-xs font-semibold text-nv-ink font-display">
              Strategy Playbooks ({visibleStrategies.length})
            </span>
            <span className="num text-[11px] text-nv-ink-subtle">
              Click to inspect legs &amp; signals
            </span>
          </div>
          <div className="divide-y divide-nv-border/60 max-h-[680px] overflow-y-auto">
            {visibleStrategies.map((strat) => {
              const count = signalsByStrategyId.get(strat.id)?.length ?? 0;
              const isSelected = strat.id === selectedStrategy.id;
              return (
                <button
                  key={strat.id}
                  type="button"
                  onClick={() => setSelectedStrategyId(strat.id)}
                  className={`w-full text-left px-3.5 py-2.5 flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                    isSelected ? 'bg-nv-accent/10 border-l-2 border-l-nv-accent' : 'hover:bg-nv-surface-hover/70'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span
                        className={`text-[11px] font-semibold px-1.5 py-0.5 rounded border ${REGIME_STYLES[strat.regime]}`}
                      >
                        {REGIME_SHORT[strat.regime]}
                      </span>
                      <span className="text-[11px] num font-medium px-1.5 py-0.5 rounded bg-nv-canvas border border-nv-border text-nv-ink-muted">
                        {strat.segment} · {strat.instrumentType}
                      </span>
                      <span className="text-[11px] num text-nv-ink-subtle">
                        {strat.timeframe} · {strat.product}
                      </span>
                    </div>
                    <div className="text-xs font-semibold text-nv-ink mt-1 truncate">
                      {strat.name}
                    </div>
                    <div className="text-[11px] num text-nv-ink-subtle truncate">
                      {strat.id} · SL {strat.riskRules.stopLossPct}% / TGT {strat.riskRules.targetPct}%
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <span
                      className={`num text-xs font-bold px-2 py-0.5 rounded border ${
                        count > 0
                          ? 'text-nv-positive bg-nv-positive/10 border-nv-positive/30'
                          : 'text-nv-ink-subtle bg-nv-canvas border-nv-border'
                      }`}
                    >
                      {count}
                    </span>
                    <ChevronRight className="w-3.5 h-3.5 text-nv-ink-subtle" />
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Right: Selected Strategy Blueprint, Live Signals & Guardrail Simulator */}
        <div className="xl:col-span-7 space-y-3.5">
          {/* Blueprint Card */}
          <div className="bg-nv-surface border border-nv-border rounded-lg p-4 space-y-3">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <span
                    className={`text-[11px] font-semibold px-2 py-0.5 rounded border ${REGIME_STYLES[selectedStrategy.regime]}`}
                  >
                    {selectedStrategy.regime}
                  </span>
                  <span className="num text-[11px] text-nv-ink-muted">
                    {selectedStrategy.id}
                  </span>
                  <span className="text-[11px] px-1.5 py-0.5 rounded bg-nv-canvas border border-nv-border text-nv-accent">
                    {selectedStrategy.onlineEdgeSource}
                  </span>
                </div>
                <h3 className="text-sm font-bold text-nv-ink mt-1.5 font-display">
                  {selectedStrategy.name}
                </h3>
                <p className="text-xs text-nv-ink-muted mt-1 leading-relaxed">
                  {selectedStrategy.description}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {onOpenBacktestTab && (
                  <button
                    type="button"
                    onClick={() => onOpenBacktestTab(selectedStrategy.id)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded border border-nv-accent/40 bg-nv-accent/15 text-nv-accent hover:bg-nv-accent/25 cursor-pointer"
                  >
                    <TrendingUp className="w-3.5 h-3.5" />
                    Nifty 500 Backtest
                  </button>
                )}
                {onDeployForward && (
                  <button
                    type="button"
                    onClick={() => onDeployForward(selectedStrategy.id)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded border border-nv-positive/40 bg-nv-positive/15 text-nv-positive hover:bg-nv-positive/25 cursor-pointer"
                  >
                    <Rocket className="w-3.5 h-3.5" />
                    Deploy Forward
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setShowRawJson((v) => !v)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded border border-nv-border bg-nv-canvas hover:bg-nv-surface-hover text-nv-ink-muted hover:text-nv-ink cursor-pointer"
                >
                  <Code2 className="w-3.5 h-3.5" />
                  {showRawJson ? 'Rule View' : 'JSON Config'}
                </button>
              </div>
            </div>

            {showRawJson ? (
              <pre className="p-3 rounded bg-nv-canvas border border-nv-border text-[11px] num text-nv-ink overflow-x-auto max-h-72">
                {JSON.stringify(selectedStrategy, null, 2)}
              </pre>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
                <div className="p-2.5 rounded bg-nv-canvas border border-nv-border space-y-1.5">
                  <div className="text-[11px] font-semibold text-nv-ink-muted uppercase tracking-wider">
                    Market Filters &amp; Forensics
                  </div>
                  <ul className="space-y-1 text-[11px] text-nv-ink">
                    {filterLines.map((line, i) => (
                      <li key={i} className="flex items-start gap-1.5">
                        <ShieldCheck className="w-3 h-3 text-nv-accent mt-0.5 shrink-0" />
                        <span>{line}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                <div className="p-2.5 rounded bg-nv-canvas border border-nv-border space-y-1.5">
                  <div className="text-[11px] font-semibold text-nv-ink-muted uppercase tracking-wider">
                    Entry Triggers &amp; Leg Structure
                  </div>
                  <ul className="space-y-1 text-[11px] text-nv-ink">
                    {triggerLines.map((line, i) => (
                      <li key={i} className="flex items-start gap-1.5">
                        <Activity className="w-3 h-3 text-nv-positive mt-0.5 shrink-0" />
                        <span>{line}</span>
                      </li>
                    ))}
                  </ul>
                  <div className="pt-1.5 mt-1.5 border-t border-nv-border flex flex-wrap gap-1.5">
                    {selectedStrategy.legs.map((leg) => (
                      <span
                        key={leg.legId}
                        className={`num text-[11px] px-2 py-0.5 rounded border ${
                          leg.side === 'BUY'
                            ? 'text-nv-positive bg-nv-positive/10 border-nv-positive/30'
                            : 'text-nv-negative bg-nv-negative/10 border-nv-negative/30'
                        }`}
                      >
                        {leg.side} {leg.lots}x {leg.instrument}
                        {leg.strikeRule ? ` (${leg.strikeRule})` : ''}
                        {leg.expiryRule ? ` · ${leg.expiryRule}` : ''}
                      </span>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {/* Risk Guardrails Summary Bar */}
            <div className="grid grid-cols-3 sm:grid-cols-6 gap-2 pt-1">
              <div className="p-2 rounded bg-nv-canvas border border-nv-border">
                <div className="text-[11px] text-nv-ink-subtle">Capital Risk</div>
                <div className="num text-xs font-bold text-nv-ink">{selectedStrategy.riskRules.capitalRiskPct}%</div>
              </div>
              <div className="p-2 rounded bg-nv-canvas border border-nv-border">
                <div className="text-[11px] text-nv-ink-subtle">Stop Loss</div>
                <div className="num text-xs font-bold text-nv-negative">-{selectedStrategy.riskRules.stopLossPct}%</div>
              </div>
              <div className="p-2 rounded bg-nv-canvas border border-nv-border">
                <div className="text-[11px] text-nv-ink-subtle">
                  {selectedStrategy.riskRules.isCreditStrategy ? 'Credit Target' : 'Target'}
                </div>
                <div className="num text-xs font-bold text-nv-positive">+{selectedStrategy.riskRules.targetPct}%</div>
              </div>
              <div className="p-2 rounded bg-nv-canvas border border-nv-border">
                <div className="text-[11px] text-nv-ink-subtle">Trailing SL</div>
                <div className="num text-xs font-bold text-nv-ink">
                  {selectedStrategy.riskRules.trailingStopPct ? `${selectedStrategy.riskRules.trailingStopPct}%` : '—'}
                </div>
              </div>
              <div className="p-2 rounded bg-nv-canvas border border-nv-border">
                <div className="text-[11px] text-nv-ink-subtle">Max Hold</div>
                <div className="num text-xs font-bold text-nv-ink">{selectedStrategy.exitRules.maxHoldingDays}d</div>
              </div>
              <div className="p-2 rounded bg-nv-canvas border border-nv-border">
                <div className="text-[11px] text-nv-ink-subtle">Daily Breaker</div>
                <div className="num text-xs font-bold text-nv-negative">-{selectedStrategy.riskRules.maxDailyLossPct}%</div>
              </div>
            </div>
          </div>

          {/* Live Signals Table */}
          <div className="bg-nv-surface border border-nv-border rounded-lg overflow-hidden">
            <div className="px-4 py-2.5 border-b border-nv-border flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="text-xs font-semibold text-nv-ink font-display">
                  Live Signals — {selectedStrategy.shortName} ({selectedSignals.length})
                </span>
                <span className="text-[11px] text-nv-ink-subtle">
                  Universe: {selectedStrategy.universe} · Fail-closed on missing indicators
                </span>
              </div>
              {onSendMatchesToWatchlist && selectedSignals.length > 0 && (
                <button
                  type="button"
                  onClick={() =>
                    onSendMatchesToWatchlist(
                      selectedStrategy.shortName,
                      selectedSignals.slice(0, 40).map((s) => s.symbol),
                      selectedStrategy.id
                    )
                  }
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-medium rounded border border-nv-accent/40 bg-nv-accent/15 text-nv-accent hover:bg-nv-accent/25 cursor-pointer whitespace-nowrap"
                >
                  <CandlestickChart className="w-3.5 h-3.5" />
                  Send {Math.min(40, selectedSignals.length)} Matches to Chart Watchlist
                </button>
              )}
            </div>

            {selectedSignals.length === 0 ? (
              <div className="p-5 text-center text-xs text-nv-ink-muted">
                No stocks currently pass every filter &amp; trigger for <strong>{selectedStrategy.shortName}</strong> under current live market conditions.
                {Object.keys(techRecords).length === 0 && (
                  <span className="block mt-1 text-nv-ink-subtle">
                    Hydrating live Nifty 500 technical scan...
                  </span>
                )}
              </div>
            ) : (
              <div className="overflow-x-auto max-h-72 overflow-y-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="bg-nv-chrome text-[11px] text-nv-ink-muted uppercase sticky top-0">
                    <tr>
                      <th className="px-3 py-2">Symbol</th>
                      <th className="px-3 py-2 text-right">Spot</th>
                      <th className="px-3 py-2 text-right">SL / Target</th>
                      <th className="px-3 py-2">Resolved Orders (Strike · Expiry · Qty)</th>
                      <th className="px-3 py-2 text-right">Conf.</th>
                      <th className="px-3 py-2 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-nv-border/60">
                    {selectedSignals.slice(0, 25).map((sig) => (
                      <tr key={sig.signalId} className="hover:bg-nv-surface-hover/70">
                        <td className="px-3 py-2">
                          <div className="font-semibold text-nv-ink num">{sig.symbol}</div>
                          <div className="text-[11px] text-nv-ink-subtle num">
                            VGM {sig.snapshotHighlights.vgmScore ?? '—'} · RSI {sig.snapshotHighlights.rsi14?.toFixed(1) ?? '—'}
                          </div>
                        </td>
                        <td className="px-3 py-2 text-right num font-semibold text-nv-ink">
                          {formatInr(sig.entryPrice, 1)}
                        </td>
                        <td className="px-3 py-2 text-right num text-[11px]">
                          <div className="text-nv-negative">{formatInr(sig.suggestedStopLoss, 1)}</div>
                          <div className="text-nv-positive">{formatInr(sig.suggestedTarget, 1)}</div>
                        </td>
                        <td className="px-3 py-2">
                          <div className="flex flex-wrap gap-1">
                            {sig.legs.map((l) => (
                              <span
                                key={l.legId}
                                className="num text-[11px] px-1.5 py-0.5 rounded bg-nv-canvas border border-nv-border text-nv-ink"
                              >
                                {l.side} {l.quantity} {l.instrument}
                                {l.strike ? ` ${l.strike}` : ''}
                                {l.expiryDate ? ` (${l.expiryDate.slice(5)})` : ''}
                              </span>
                            ))}
                          </div>
                        </td>
                        <td className="px-3 py-2 text-right num font-bold text-nv-accent">
                          {sig.confidenceScore}%
                        </td>
                        <td className="px-3 py-2 text-right">
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => onInspectStock(sig.symbol)}
                              title="Inspect Forensic & Fundamentals"
                              className="p-1 text-nv-ink-muted hover:text-nv-accent cursor-pointer"
                            >
                              <Eye className="w-3.5 h-3.5" />
                            </button>
                            {onOpenChart && (
                              <button
                                type="button"
                                onClick={() => onOpenChart(sig.symbol, selectedStrategy.id)}
                                title="Open in Pro Charts with Strategy Marks"
                                className="p-1 text-nv-ink-muted hover:text-nv-accent cursor-pointer"
                              >
                                <CandlestickChart className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Interactive Risk & Exit Guardrail Simulator */}
          <div className="bg-nv-surface border border-nv-border rounded-lg p-3.5 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <Sliders className="w-3.5 h-3.5 text-nv-accent" />
                <span className="text-xs font-semibold text-nv-ink font-display">
                  Position Exit &amp; Risk Guardrail Sandbox ({selectedStrategy.shortName})
                </span>
              </div>
              <span
                className={`num text-[11px] font-bold px-2 py-0.5 rounded border inline-flex items-center gap-1 ${
                  exitSimulation.shouldExit
                    ? 'text-nv-negative bg-nv-negative/10 border-nv-negative/30'
                    : 'text-nv-positive bg-nv-positive/10 border-nv-positive/30'
                }`}
              >
                {exitSimulation.shouldExit ? (
                  <ShieldAlert className="w-3 h-3" />
                ) : (
                  <Play className="w-3 h-3" />
                )}
                {exitSimulation.reason}
              </span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-6 gap-2 text-[11px]">
              <label className="space-y-1">
                <span className="text-nv-ink-subtle block">Leg Move %</span>
                <input
                  type="number"
                  step="1"
                  value={simLegMovePct}
                  onChange={(e) => setSimLegMovePct(Number(e.target.value) || 0)}
                  className="w-full h-7 px-2 bg-nv-canvas border border-nv-border rounded num text-nv-ink"
                />
              </label>
              <label className="space-y-1">
                <span className="text-nv-ink-subtle block">Peak HWM %</span>
                <input
                  type="number"
                  step="1"
                  value={simHwmPct}
                  onChange={(e) => setSimHwmPct(Number(e.target.value) || 0)}
                  className="w-full h-7 px-2 bg-nv-canvas border border-nv-border rounded num text-nv-ink"
                />
              </label>
              <label className="space-y-1">
                <span className="text-nv-ink-subtle block">Days Held</span>
                <input
                  type="number"
                  min={0}
                  value={simHeldDays}
                  onChange={(e) => setSimHeldDays(Math.max(0, Number(e.target.value) || 0))}
                  className="w-full h-7 px-2 bg-nv-canvas border border-nv-border rounded num text-nv-ink"
                />
              </label>
              <label className="space-y-1">
                <span className="text-nv-ink-subtle block">Daily Acct %</span>
                <input
                  type="number"
                  step="0.5"
                  value={simDailyLossPct}
                  onChange={(e) => setSimDailyLossPct(Number(e.target.value) || 0)}
                  className="w-full h-7 px-2 bg-nv-canvas border border-nv-border rounded num text-nv-ink"
                />
              </label>
              <label className="space-y-1">
                <span className="text-nv-ink-subtle block">IST Clock</span>
                <input
                  type="text"
                  value={simIstTime}
                  onChange={(e) => setSimIstTime(e.target.value)}
                  className="w-full h-7 px-2 bg-nv-canvas border border-nv-border rounded num text-nv-ink"
                />
              </label>
              <label className="space-y-1">
                <span className="text-nv-ink-subtle block">Mins to Exp</span>
                <input
                  type="number"
                  min={0}
                  value={simExpiryBufferMins}
                  onChange={(e) => setSimExpiryBufferMins(Math.max(0, Number(e.target.value) || 0))}
                  className="w-full h-7 px-2 bg-nv-canvas border border-nv-border rounded num text-nv-ink"
                />
              </label>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] bg-nv-canvas border border-nv-border rounded px-3 py-2">
              <span className="text-nv-ink">{exitSimulation.detail}</span>
              <span className="num font-semibold text-nv-ink-muted">
                MTM: {exitSimulation.unrealizedPnl >= 0 ? '+' : ''}
                {formatInr(exitSimulation.unrealizedPnl, 0)} ({formatSignedPct(exitSimulation.unrealizedPnlPct)})
              </span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
