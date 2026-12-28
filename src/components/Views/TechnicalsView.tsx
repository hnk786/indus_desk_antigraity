import React, { useMemo, useState } from 'react';
import { isNiftyFnoTicker } from '../../data/nseUniverses';
import {
  Activity,
  Calendar,
  CandlestickChart,
  GitCompareArrows,
  Layers,
  Play,
  Search,
  Sliders,
  Zap,
} from 'lucide-react';
import type { MarketDataset, StockRecord } from '../../types/market';
import { computeSectorRankings } from '../../utils/analytics';
import {
  computeIntradayScorecard,
  computeRealTechnicalOscillators,
  type RealTechnicalOscillatorRow,
} from '../../utils/intradayScorecardEngine';
import { computeUniverseStageAnalyses } from '../../utils/stageAnalysisEngine';
import { IntradayScorecardPanel } from '../Technicals/IntradayScorecardPanel';
import {
  SeasonalityMatrixPanel,
  TechnicalCrossoversPanel,
} from '../Technicals/TechnicalCrossoversAndSeasonalityPanel';
import { NoCodeStrategyBacktesterPanel } from '../Technicals/NoCodeStrategyBacktesterPanel';
import { Suite5Dashboard } from '../Suite5Chart/Suite5Dashboard';

interface TechnicalsViewProps {
  stocks: StockRecord[];
  dataset: MarketDataset;
  onInspectStock: (ticker: string) => void;
  onOpenChart?: (ticker: string) => void;
}

type TechnicalDeskMode = 'SCORECARD' | 'PRE_OPEN_GAP' | 'CROSSOVERS' | 'SEASONALITY' | 'NOCODE' | 'SUITE5' | 'OSCILLATORS';
type SetupFilter = 'ALL' | RealTechnicalOscillatorRow['setupCategory'];

export const TechnicalsView: React.FC<TechnicalsViewProps> = ({
  stocks,
  dataset,
  onInspectStock,
  onOpenChart,
}) => {
  const [deskMode, setDeskMode] = useState<TechnicalDeskMode>('SCORECARD');
  const [setupFilter, setSetupFilter] = useState<SetupFilter>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [fnoOnly, setFnoOnly] = useState(false);
  const [selectedStockTicker, setSelectedStockTicker] = useState<string>(stocks[0]?.ticker ?? 'HDFCBANK');

  const stageAnalyses = useMemo(() => {
    const sectorRankings = computeSectorRankings(stocks);
    const sectorQuadMap = new Map(sectorRankings.map((s) => [s.sector, s.quadrant]));
    return computeUniverseStageAnalyses(stocks, {
      sectorQuadrantBySector: sectorQuadMap,
      disclosures: dataset.reg30Disclosures,
    });
  }, [stocks, dataset.reg30Disclosures]);

  const preOpenGapRows = useMemo(() => {
    return stocks
      .map((s) => {
        const prevClose =
          s.intradayPrevClose && s.intradayPrevClose > 0
            ? s.intradayPrevClose
            : s.cmp / (1 + (s.change1dPct || 0) / 100);
        const openOrCmp = s.intradayOpen && s.intradayOpen > 0 ? s.intradayOpen : s.cmp;
        const gapPct = prevClose > 0 ? ((openOrCmp - prevClose) / prevClose) * 100 : s.change1dPct || 0;
        const atrProxy = Math.max(s.cmp * 0.015, Math.abs(s.cmp - (s.dma50 || s.cmp)) * 0.15);
        const gapAtr = atrProxy > 0 ? Math.abs(openOrCmp - prevClose) / atrProxy : 0;
        const stage = stageAnalyses.get(s.ticker)?.stage ?? 'STAGE_2';
        const classification =
          gapAtr > 1.25
            ? 'Exhaustion / Gap-Fill Watch'
            : stage === 'STAGE_2' && gapPct > 0.5
            ? 'Gap-and-Go (S2 Bull)'
            : stage === 'STAGE_4' && gapPct < -0.5
            ? 'Gap-and-Go (S4 Bear)'
            : 'Inside Range / Normal';
        return {
          ticker: s.ticker,
          name: s.name,
          cmp: s.cmp,
          gapPct,
          gapAtr,
          stage,
          classification,
          isFno: isNiftyFnoTicker(s.ticker),
          rvol: s.swingVolRatio20d ?? 1,
        };
      })
      .filter((r) => (!fnoOnly || r.isFno) && Math.abs(r.gapPct) >= 0.4)
      .sort((a, b) => Math.abs(b.gapPct) - Math.abs(a.gapPct))
      .slice(0, 60);
  }, [fnoOnly, stageAnalyses, stocks]);

  const intradayData = useMemo(
    () => computeIntradayScorecard(stocks, stageAnalyses),
    [stocks, stageAnalyses]
  );

  const technicalRows = useMemo(
    () => computeRealTechnicalOscillators(stocks, stageAnalyses),
    [stocks, stageAnalyses]
  );

  const filteredRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return technicalRows.filter((row) => {
      const matchQuery =
        !q ||
        row.ticker.toLowerCase().includes(q) ||
        row.companyName.toLowerCase().includes(q) ||
        row.sector.toLowerCase().includes(q);
      const matchSetup = setupFilter === 'ALL' || row.setupCategory === setupFilter;
      const matchFno = !fnoOnly || isNiftyFnoTicker(row.ticker);
      return matchQuery && matchSetup && matchFno;
    });
  }, [technicalRows, searchQuery, setupFilter, fnoOnly]);

  const summary = useMemo(() => {
    const total = technicalRows.length;
    const oversoldRebounds = technicalRows.filter((r) => r.setupCategory === 'OVERSOLD_REBOUND').length;
    const squeezeCoils = technicalRows.filter((r) => r.setupCategory === 'SQUEEZE_COIL').length;
    const bullishStacks = technicalRows.filter((r) => r.maAlignment === 'BULLISH STACK (20>50>200)').length;
    const volumeSurges = technicalRows.filter((r) => r.rvol >= 1.5).length;
    return { total, oversoldRebounds, squeezeCoils, bullishStacks, volumeSurges };
  }, [technicalRows]);

  const activeStockTech = useMemo(
    () => technicalRows.find((r) => r.ticker === selectedStockTicker) ?? technicalRows[0],
    [technicalRows, selectedStockTicker]
  );

  return (
    <div className="space-y-2 pb-10" data-testid="technicals-view">
      {/* Top 2-Mode Institutional Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-2 bg-nv-surface border border-nv-border rounded-lg px-3.5 py-2">
        <div
          className="inline-flex items-center gap-1 bg-nv-canvas border border-nv-border rounded-md p-0.5"
          role="tablist"
          aria-label="Technicals Desk Modes"
        >
          <button
            type="button"
            role="tab"
            aria-selected={deskMode === 'SCORECARD'}
            data-testid="technicals-mode-scorecard"
            onClick={() => setDeskMode('SCORECARD')}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              deskMode === 'SCORECARD'
                ? 'bg-nv-primary text-nv-on-primary font-semibold'
                : 'text-nv-ink-muted hover:text-nv-ink'
            }`}
          >
            <Zap className="w-3.5 h-3.5" />
            <span>Intraday Scorecard ({intradayData.summary.totalSignals})</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={deskMode === 'CROSSOVERS'}
            data-testid="technicals-mode-crossovers"
            onClick={() => setDeskMode('CROSSOVERS')}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              deskMode === 'CROSSOVERS'
                ? 'bg-nv-primary text-nv-on-primary font-semibold'
                : 'text-nv-ink-muted hover:text-nv-ink'
            }`}
          >
            <GitCompareArrows className="w-3.5 h-3.5" />
            <span>Crossover Scanners</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={deskMode === 'PRE_OPEN_GAP'}
            data-testid="technicals-mode-preopen-gap"
            onClick={() => setDeskMode('PRE_OPEN_GAP')}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              deskMode === 'PRE_OPEN_GAP'
                ? 'bg-nv-primary text-nv-on-primary font-semibold'
                : 'text-nv-ink-muted hover:text-nv-ink'
            }`}
          >
            <Zap className="w-3.5 h-3.5" />
            <span>Pre-Open Gap Radar</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={deskMode === 'SEASONALITY'}
            data-testid="technicals-mode-seasonality"
            onClick={() => setDeskMode('SEASONALITY')}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              deskMode === 'SEASONALITY'
                ? 'bg-nv-primary text-nv-on-primary font-semibold'
                : 'text-nv-ink-muted hover:text-nv-ink'
            }`}
          >
            <Calendar className="w-3.5 h-3.5" />
            <span>Seasonality Matrix</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={deskMode === 'NOCODE'}
            data-testid="technicals-mode-nocode"
            onClick={() => setDeskMode('NOCODE')}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              deskMode === 'NOCODE'
                ? 'bg-nv-primary text-nv-on-primary font-semibold'
                : 'text-nv-ink-muted hover:text-nv-ink'
            }`}
          >
            <Play className="w-3.5 h-3.5" />
            <span>No-Code Strategy Lab</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={deskMode === 'SUITE5'}
            data-testid="technicals-mode-suite5"
            onClick={() => setDeskMode('SUITE5')}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              deskMode === 'SUITE5'
                ? 'bg-nv-primary text-nv-on-primary font-semibold'
                : 'text-nv-ink-muted hover:text-nv-ink'
            }`}
          >
            <Activity className="w-3.5 h-3.5" />
            <span>MACD Suite 5</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={deskMode === 'OSCILLATORS'}
            data-testid="technicals-mode-oscillators"
            onClick={() => setDeskMode('OSCILLATORS')}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              deskMode === 'OSCILLATORS'
                ? 'bg-nv-primary text-nv-on-primary font-semibold'
                : 'text-nv-ink-muted hover:text-nv-ink'
            }`}
          >
            <Sliders className="w-3.5 h-3.5" />
            <span>Oscillators &amp; Pivots</span>
          </button>
        </div>

        <div className="text-[11px] font-mono text-nv-ink-muted hidden xl:block whitespace-nowrap">
          Cum. Return{' '}
          <strong
            className={
              intradayData.summary.cumulativeReturnPct >= 0
                ? 'text-nv-positive'
                : 'text-nv-negative'
            }
          >
            {intradayData.summary.cumulativeReturnPct >= 0 ? '+' : ''}
            {intradayData.summary.cumulativeReturnPct.toFixed(1)}%
          </strong>{' '}
          · Hit Rate{' '}
          <strong className="text-nv-positive">
            {intradayData.summary.winOrProfitRatePct.toFixed(1)}%
          </strong>
        </div>
      </div>

      {deskMode === 'SCORECARD' ? (
        <IntradayScorecardPanel
          signals={intradayData.signals}
          summary={intradayData.summary}
          onInspectStock={onInspectStock}
          onOpenChart={onOpenChart}
        />
      ) : deskMode === 'PRE_OPEN_GAP' ? (
        <div className="bg-nv-surface border border-nv-border rounded-lg p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-nv-ink">
                Pre-Open (9:00–9:08 AM) Gap &amp; Gap-to-ATR Radar
              </h3>
              <p className="text-xs text-nv-ink-muted">
                Classifies Nifty 500 &amp; F&amp;O opening gaps into Gap-and-Go vs Exhaustion (&gt;1.25 ATR)
              </p>
            </div>
            <label className="inline-flex items-center gap-1.5 text-xs text-nv-ink-2 cursor-pointer">
              <input
                type="checkbox"
                checked={fnoOnly}
                onChange={(e) => setFnoOnly(e.target.checked)}
                className="accent-sky-400"
              />
              F&amp;O Only
            </label>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-nv-border text-nv-ink-muted text-left">
                  <th className="py-2 pr-3">Symbol</th>
                  <th className="py-2 px-2 text-right">CMP</th>
                  <th className="py-2 px-2 text-right">Gap %</th>
                  <th className="py-2 px-2 text-right">Gap / ATR</th>
                  <th className="py-2 px-2">Stage</th>
                  <th className="py-2 px-2">Bias Classification</th>
                  <th className="py-2 pl-2 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-nv-border/60">
                {preOpenGapRows.map((row) => (
                  <tr key={row.ticker} className="hover:bg-nv-surface-hover">
                    <td className="py-2 pr-3 font-semibold text-nv-ink">
                      {row.ticker}{' '}
                      {row.isFno && (
                        <span className="ml-1 px-1 py-0.5 text-[9px] rounded bg-sky-500/15 text-sky-400">
                          F&amp;O
                        </span>
                      )}
                    </td>
                    <td className="py-2 px-2 text-right font-mono">₹{row.cmp.toFixed(2)}</td>
                    <td
                      className={`py-2 px-2 text-right font-mono font-semibold ${
                        row.gapPct >= 0 ? 'text-nv-positive' : 'text-nv-negative'
                      }`}
                    >
                      {row.gapPct >= 0 ? '+' : ''}
                      {row.gapPct.toFixed(2)}%
                    </td>
                    <td className="py-2 px-2 text-right font-mono text-nv-ink-2">
                      {row.gapAtr.toFixed(2)}x
                    </td>
                    <td className="py-2 px-2 font-mono">{row.stage}</td>
                    <td className="py-2 px-2">
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-semibold ${
                          row.classification.includes('Bull')
                            ? 'bg-emerald-500/15 text-emerald-400'
                            : row.classification.includes('Bear')
                            ? 'bg-rose-500/15 text-rose-400'
                            : row.classification.includes('Exhaustion')
                            ? 'bg-amber-500/15 text-amber-400'
                            : 'bg-nv-canvas text-nv-ink-muted'
                        }`}
                      >
                        {row.classification}
                      </span>
                    </td>
                    <td className="py-2 pl-2 text-right space-x-1.5">
                      <button
                        type="button"
                        onClick={() => onInspectStock(row.ticker)}
                        className="px-2 py-1 rounded border border-nv-border text-[11px] hover:border-sky-400/50"
                      >
                        Inspect
                      </button>
                      {onOpenChart && (
                        <button
                          type="button"
                          onClick={() => onOpenChart(row.ticker)}
                          className="px-2 py-1 rounded bg-sky-500/15 text-sky-400 text-[11px] font-semibold hover:bg-sky-500/25"
                        >
                          Chart
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : deskMode === 'CROSSOVERS' ? (
        <TechnicalCrossoversPanel
          stocks={stocks}
          analyses={stageAnalyses}
          onInspectStock={onInspectStock}
          onOpenChart={onOpenChart}
        />
      ) : deskMode === 'SEASONALITY' ? (
        <SeasonalityMatrixPanel
          stocks={stocks}
          analyses={stageAnalyses}
          onInspectStock={onInspectStock}
          onOpenChart={onOpenChart}
        />
      ) : deskMode === 'NOCODE' ? (
        <NoCodeStrategyBacktesterPanel />
      ) : deskMode === 'SUITE5' ? (
        <Suite5Dashboard initialSymbol={selectedStockTicker} />
      ) : (
        <>
          {/* 1. Real-Data Technical Summary Strip */}
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
            <div className="bg-nv-surface border border-nv-border rounded-lg px-3.5 py-2.5">
              <div className="text-[10.5px] uppercase tracking-wider text-nv-ink-muted font-medium">
                Scanned Universe
              </div>
              <div className="mt-1 flex items-baseline justify-between">
                <span className="num font-mono text-lg font-bold text-nv-ink">{summary.total}</span>
                <span className="text-[11px] text-nv-ink-muted">NSE Equities</span>
              </div>
            </div>

            <div className="bg-nv-surface border border-nv-border rounded-lg px-3.5 py-2.5">
              <div className="text-[10.5px] uppercase tracking-wider text-nv-ink-muted font-medium">
                Bullish MA Stack
              </div>
              <div className="mt-1 flex items-baseline justify-between">
                <span className="num font-mono text-lg font-bold text-nv-positive">
                  {summary.bullishStacks}
                </span>
                <span className="text-[11px] text-nv-ink-muted">20 &gt; 50 &gt; 200</span>
              </div>
            </div>

            <div className="bg-nv-surface border border-nv-border rounded-lg px-3.5 py-2.5">
              <div className="text-[10.5px] uppercase tracking-wider text-nv-ink-muted font-medium">
                BB Squeeze Coils
              </div>
              <div className="mt-1 flex items-baseline justify-between">
                <span className="num font-mono text-lg font-bold text-nv-info">
                  {summary.squeezeCoils}
                </span>
                <span className="text-[11px] text-nv-ink-muted">Low-Vol Tight</span>
              </div>
            </div>

            <div className="bg-nv-surface border border-nv-border rounded-lg px-3.5 py-2.5">
              <div className="text-[10.5px] uppercase tracking-wider text-nv-ink-muted font-medium">
                RSI Oversold Bounce
              </div>
              <div className="mt-1 flex items-baseline justify-between">
                <span className="num font-mono text-lg font-bold text-nv-accent">
                  {summary.oversoldRebounds}
                </span>
                <span className="text-[11px] text-nv-ink-muted">RSI ≤ 42 Turn</span>
              </div>
            </div>

            <div className="bg-nv-surface border border-nv-border rounded-lg px-3.5 py-2.5">
              <div className="text-[10.5px] uppercase tracking-wider text-nv-ink-muted font-medium">
                Volume Surge
              </div>
              <div className="mt-1 flex items-baseline justify-between">
                <span className="num font-mono text-lg font-bold text-nv-positive">
                  {summary.volumeSurges}
                </span>
                <span className="text-[11px] text-nv-ink-muted">≥ 1.5× RVOL</span>
              </div>
            </div>
          </div>

          {/* 2. Setup Filter Bar & Real Oscillators Table */}
          <section className="bg-nv-surface border border-nv-border rounded-lg overflow-hidden">
            <div className="px-4 py-2.5 border-b border-nv-border flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-1 bg-nv-canvas p-0.5 rounded border border-nv-border">
                {(
                  [
                    ['ALL', 'All Equities'],
                    ['BULLISH_STACK', 'Bullish MA Stack'],
                    ['SQUEEZE_COIL', 'BB Squeeze Coil'],
                    ['RVOL_SURGE', 'Volume Surge'],
                    ['OVERSOLD_REBOUND', 'RSI Oversold Bounce'],
                  ] as const
                ).map(([setup, label]) => (
                  <button
                    key={setup}
                    type="button"
                    onClick={() => setSetupFilter(setup)}
                    className={`px-2.5 py-1 text-xs rounded transition-colors cursor-pointer whitespace-nowrap ${
                      setupFilter === setup
                        ? 'bg-nv-primary text-nv-on-primary font-semibold'
                        : 'text-nv-ink-muted hover:text-nv-ink'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              <div className="relative w-full sm:w-60">
                <Search className="w-3.5 h-3.5 text-nv-ink-subtle absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search ticker, company or sector..."
                  className="w-full h-7 pl-8 pr-3 bg-nv-canvas border border-nv-border focus:border-nv-accent rounded text-xs text-nv-ink placeholder-nv-ink-subtle focus:outline-none"
                />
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
                  data-testid="technicals-fno-only-checkbox"
                  checked={fnoOnly}
                  onChange={(e) => setFnoOnly(e.target.checked)}
                  className="accent-nv-accent cursor-pointer"
                />
                <span>F&amp;O Only</span>
              </label>
            </div>

            <div className="overflow-x-auto max-h-[460px] overflow-y-auto">
              <table className="w-full text-[11.5px] border-collapse" data-testid="technicals-oscillators-table">
                <thead className="sticky top-0 z-10 bg-nv-chrome border-b border-nv-border text-[10px] uppercase tracking-wider text-nv-ink-muted">
                  <tr>
                    <th className="text-left px-3 py-2 font-medium">Stock / Ticker</th>
                    <th className="text-left px-2 py-2 font-medium">Sector</th>
                    <th className="text-right px-2 py-2 font-medium">CMP / 1D</th>
                    <th className="text-left px-2 py-2 font-medium">Stage · RS</th>
                    <th className="text-right px-2 py-2 font-medium">RSI (14)</th>
                    <th className="text-left px-2 py-2 font-medium">Momentum Signal</th>
                    <th className="text-left px-2 py-2 font-medium">MA Alignment</th>
                    <th className="text-right px-2 py-2 font-medium">RVOL</th>
                    <th className="text-right px-3 py-2 font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-nv-border/60">
                  {filteredRows.slice(0, 60).map((row) => {
                    const isSelected = activeStockTech?.ticker === row.ticker;
                    return (
                      <tr
                        key={row.ticker}
                        onClick={() => setSelectedStockTicker(row.ticker)}
                        className={`transition-colors cursor-pointer ${
                          isSelected ? 'bg-nv-surface-2' : 'hover:bg-nv-surface-hover/70'
                        }`}
                      >
                        <td className="px-3 py-2 whitespace-nowrap">
                          <div className="flex items-center gap-1.5">
                            <span className="num font-mono font-bold text-nv-ink">{row.ticker}</span>
                            {row.isFno && (
                              <span className="text-[9.5px] font-mono text-nv-info font-semibold">
                                F&amp;O
                              </span>
                            )}
                          </div>
                          <div className="text-[10px] text-nv-ink-subtle truncate max-w-[140px]">
                            {row.companyName}
                          </div>
                        </td>
                        <td className="px-2 py-2 text-nv-ink-muted whitespace-nowrap">
                          {row.sector}
                        </td>
                        <td className="px-2 py-2 text-right num font-mono whitespace-nowrap">
                          <div className="font-semibold text-nv-ink">
                            ₹{row.cmp.toLocaleString('en-IN')}
                          </div>
                          <div
                            className={`text-[10px] ${
                              row.change1dPct >= 0 ? 'text-nv-positive' : 'text-nv-negative'
                            }`}
                          >
                            {row.change1dPct >= 0 ? '+' : ''}
                            {row.change1dPct.toFixed(2)}%
                          </div>
                        </td>
                        <td className="px-2 py-2 font-mono whitespace-nowrap">
                          <span className="font-bold text-nv-ink">{row.stageShortBadge}</span>
                          <span className="ml-1.5 text-[10px] text-nv-ink-subtle">RS {row.rsRating}</span>
                        </td>
                        <td className="px-2 py-2 text-right num font-mono font-bold whitespace-nowrap">
                          <span
                            className={
                              row.rsi14 >= 70
                                ? 'text-nv-negative'
                                : row.rsi14 <= 38
                                ? 'text-nv-positive'
                                : 'text-nv-ink'
                            }
                          >
                            {row.rsi14.toFixed(1)}
                          </span>
                        </td>
                        <td className="px-2 py-2 font-mono text-[11px] whitespace-nowrap">
                          <span
                            className={
                              row.momentumSignal === 'STRONG BULLISH' ||
                              row.momentumSignal === 'OVERSOLD BOUNCE'
                                ? 'text-nv-positive font-semibold'
                                : row.momentumSignal === 'BB SQUEEZE COIL'
                                ? 'text-nv-info font-semibold'
                                : row.momentumSignal === 'BEARISH PRESSURE'
                                ? 'text-nv-negative font-semibold'
                                : 'text-nv-ink-muted'
                            }
                          >
                            {row.momentumSignal}
                          </span>
                        </td>
                        <td className="px-2 py-2 text-[11px] font-mono text-nv-ink-2 whitespace-nowrap">
                          {row.maAlignment}
                        </td>
                        <td className="px-2 py-2 text-right num font-mono whitespace-nowrap">
                          <span className={row.rvol >= 1.5 ? 'text-nv-positive font-bold' : 'text-nv-ink-muted'}>
                            {row.rvol.toFixed(2)}×
                          </span>
                        </td>
                        <td className="px-3 py-2 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1">
                            {onOpenChart && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onOpenChart(row.ticker);
                                }}
                                aria-label={`Open ${row.ticker} chart`}
                                className="p-1 rounded text-nv-ink-muted hover:text-nv-accent hover:bg-nv-canvas cursor-pointer"
                              >
                                <CandlestickChart className="w-3.5 h-3.5" />
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onInspectStock(row.ticker);
                              }}
                              className="px-2 py-1 text-[10.5px] font-semibold text-nv-accent bg-nv-accent/10 hover:bg-nv-accent/20 border border-nv-accent/35 rounded cursor-pointer"
                            >
                              Inspect
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>

          {/* 3. Floor Pivot Points & Oscillator Diagnostics */}
          {activeStockTech && (
            <section className="bg-nv-surface border border-nv-border rounded-lg p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-nv-border pb-2.5">
                <div>
                  <div className="flex items-center gap-2">
                    <Activity className="w-4 h-4 text-nv-accent" />
                    <h3 className="text-sm font-semibold text-nv-ink font-display">
                      Floor Pivots &amp; Technical Diagnostics — {activeStockTech.ticker} ({activeStockTech.companyName})
                    </h3>
                  </div>
                  <p className="text-[11px] text-nv-ink-muted mt-0.5">
                    Derived from live intraday H/L/C quotes, 20/50/200-DMA structure, and Stage RS telemetry.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onInspectStock(activeStockTech.ticker)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-nv-primary hover:bg-nv-primary-hover text-nv-on-primary font-semibold rounded text-xs cursor-pointer"
                >
                  Open Full Forensic Report
                </button>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
                <div className="space-y-1.5 font-mono">
                  <div className="font-sans font-semibold text-nv-ink flex items-center gap-1.5 mb-2">
                    <Layers className="w-3.5 h-3.5 text-nv-accent" />
                    <span>Classic Floor Pivots</span>
                  </div>
                  <div className="flex justify-between py-1 border-b border-nv-border/50 text-nv-negative">
                    <span>Resistance 2 (R2)</span>
                    <span className="num font-bold">₹{activeStockTech.r2}</span>
                  </div>
                  <div className="flex justify-between py-1 border-b border-nv-border/50 text-nv-negative">
                    <span>Resistance 1 (R1)</span>
                    <span className="num font-bold">₹{activeStockTech.r1}</span>
                  </div>
                  <div className="flex justify-between py-1 border-b border-nv-border/50 text-nv-ink font-bold">
                    <span>Pivot Point (PP)</span>
                    <span className="num">₹{activeStockTech.pivot}</span>
                  </div>
                  <div className="flex justify-between py-1 border-b border-nv-border/50 text-nv-positive">
                    <span>Support 1 (S1)</span>
                    <span className="num font-bold">₹{activeStockTech.s1}</span>
                  </div>
                  <div className="flex justify-between py-1 text-nv-positive">
                    <span>Support 2 (S2)</span>
                    <span className="num font-bold">₹{activeStockTech.s2}</span>
                  </div>
                </div>

                <div className="space-y-2 md:border-l md:border-nv-border md:pl-4">
                  <div className="font-semibold text-nv-ink">Oscillator &amp; Trend State</div>
                  <div className="flex justify-between py-1 border-b border-nv-border/50">
                    <span className="text-nv-ink-muted">RSI (14)</span>
                    <span className="num font-mono font-bold text-nv-ink">{activeStockTech.rsi14}</span>
                  </div>
                  <div className="flex justify-between py-1 border-b border-nv-border/50">
                    <span className="text-nv-ink-muted">Relative Volume</span>
                    <span className="num font-mono font-bold text-nv-positive">
                      {activeStockTech.rvol.toFixed(2)}×
                    </span>
                  </div>
                  <div className="flex justify-between py-1 border-b border-nv-border/50">
                    <span className="text-nv-ink-muted">MA Structure</span>
                    <span className="font-mono font-semibold text-nv-ink">{activeStockTech.maAlignment}</span>
                  </div>
                  <div className="flex justify-between py-1">
                    <span className="text-nv-ink-muted">Stage · RS</span>
                    <span className="font-mono font-semibold text-nv-ink">
                      {activeStockTech.stageShortBadge} · RS {activeStockTech.rsRating}
                    </span>
                  </div>
                </div>

                <div className="space-y-2 md:border-l md:border-nv-border md:pl-4">
                  <div className="font-semibold text-nv-ink">Desk Technical Summary</div>
                  <div className="font-mono font-bold text-nv-accent">{activeStockTech.momentumSignal}</div>
                  <p className="text-[11px] text-nv-ink-muted leading-relaxed">
                    {activeStockTech.ticker} trades at ₹{activeStockTech.cmp.toLocaleString('en-IN')} against classic pivot ₹{activeStockTech.pivot} with {activeStockTech.rvol.toFixed(2)}× relative volume and RSI-14 at {activeStockTech.rsi14}.
                  </p>
                </div>
              </div>
            </section>
          )}
        </>
      )}
    </div>
  );
};
