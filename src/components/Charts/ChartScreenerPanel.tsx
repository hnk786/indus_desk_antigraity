import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  BookmarkPlus,
  Check,
  Filter,
  Loader2,
  Maximize2,
  Minimize2,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Terminal,
  X,
} from 'lucide-react';
import {
  computeWeightedVgmScore,
  createDefaultVgmFilterState,
  extractStockVgmFactors,
  matchesVgmFilters,
} from '../../../server/engines/vgmEngine';
import type {
  InstitutionalDeal,
  Reg30Disclosure,
  RrgQuadrant,
  StockMfOwnership,
  StockRecord,
  TechEmaStack,
  TechIchimokuState,
  TechMacdState,
  TechRating,
  TechnicalScanRecord,
  VgmFactorFilterState,
} from '../../types/market';
import { isNifty50Ticker, isNiftyFnoTicker } from '../../data/nseUniverses';
import {
  computeSectorRankings,
  formatInr,
  formatSignedPct,
} from '../../utils/analytics';
import { getStockPiotroskiScore } from '../../utils/stockDisplay';
import {
  buildPlaybookContext,
  PLAYBOOK_BY_ID,
  STRATEGY_PLAYBOOKS,
} from '../../utils/strategyPlaybooks';
import {
  evaluateVgmNearMiss,
  parseVgmFormula,
  type NearMissDiagnostic,
} from '../../utils/vgmFormulaParser';

type ScreenerUniverse = 'FNO' | 'NIFTY50' | 'ALL500';
type FilterTab = 'VGM' | 'TECH' | 'COMBOS';
type ScreenerSortKey =
  | 'TECH_SCORE'
  | 'VGM'
  | 'V'
  | 'G'
  | 'M'
  | 'CHG_PCT'
  | 'RSI'
  | 'ADX'
  | 'VOL_RATIO'
  | 'DELIVERY'
  | 'ALPHA1M';

interface TechFilterState {
  techRating: 'ALL' | 'STRONG_BUY' | 'BUY_PLUS' | 'SELL_MINUS';
  rsiMin: number | null;
  rsiMax: number | null;
  macdState: 'ALL' | TechMacdState;
  emaStack: 'ALL' | TechEmaStack | 'GOLDEN_CROSS';
  supertrend: 'ALL' | 'BULLISH' | 'BULL_FLIP' | 'BEARISH';
  ichimoku: 'ALL' | TechIchimokuState;
  trendRegime: 'ALL' | TechnicalScanRecord['trendRegime'];
  adxMin: number | null;
  volRatioMin: number | null;
  bbSqueezeMax: number | null;
  atrMin: number | null;
  atrMax: number | null;
  pctFrom52wMax: number | null;
  aboveVwap20: boolean;
  cmfPositive: boolean;
  mfiHealthy: boolean;
  cciBullish: boolean;
  stochBullish: boolean;
  alpha1mPositive: boolean;
  patterns: string[];
}

interface FundFilterState {
  minDeliveryPct: number;
  minRocePct: number | null;
  maxFwdPe: number | null;
  beneishClean: boolean;
  piotroskiMin6: boolean;
  amfiNetBuy: boolean;
  above200Dma: boolean;
  vMinusMMin: number | null;
}

const DEFAULT_TECH_FILTERS: TechFilterState = {
  techRating: 'ALL',
  rsiMin: null,
  rsiMax: null,
  macdState: 'ALL',
  emaStack: 'ALL',
  supertrend: 'ALL',
  ichimoku: 'ALL',
  trendRegime: 'ALL',
  adxMin: null,
  volRatioMin: null,
  bbSqueezeMax: null,
  atrMin: null,
  atrMax: null,
  pctFrom52wMax: null,
  aboveVwap20: false,
  cmfPositive: false,
  mfiHealthy: false,
  cciBullish: false,
  stochBullish: false,
  alpha1mPositive: false,
  patterns: [],
};

const DEFAULT_FUND_FILTERS: FundFilterState = {
  minDeliveryPct: 0,
  minRocePct: null,
  maxFwdPe: null,
  beneishClean: false,
  piotroskiMin6: false,
  amfiNetBuy: false,
  above200Dma: false,
  vMinusMMin: null,
};

const PATTERN_CHIPS: Array<{ id: string; label: string }> = [
  { id: 'VCP', label: 'VCP' },
  { id: 'CUP_HANDLE', label: 'Cup & Handle' },
  { id: 'ROUNDING_BOTTOM', label: 'Rounding Bottom' },
  { id: 'DOUBLE_BOTTOM', label: 'Double Bottom' },
  { id: 'TRIPLE_BOTTOM', label: 'Triple Bottom' },
  { id: 'ASC_TRIANGLE', label: 'Asc. Triangle' },
  { id: 'FALLING_WEDGE', label: 'Falling Wedge' },
  { id: 'BULL_FLAG', label: 'Bull Flag' },
  { id: 'BULL_PENNANT', label: 'Bull Pennant' },
  { id: 'ASC_CHANNEL', label: 'Asc. Channel' },
  { id: 'FLAT_BASE', label: 'Flat Base' },
  { id: 'INV_HEAD_SHOULDERS', label: 'Inv. H&S' },
  { id: 'POCKET_PIVOT', label: 'Pocket Pivot' },
  { id: 'BB_SQUEEZE', label: 'BB Squeeze' },
  { id: 'NR7', label: 'NR7' },
  { id: 'DONCHIAN_20H', label: '20D High' },
  { id: 'VOL_SPIKE', label: 'Vol Spike' },
  { id: 'FRESH_SUPERTREND', label: 'ST Flip' },
  { id: 'MACD_BULL_CROSS', label: 'MACD Cross' },
  { id: 'BULL_ENGULF', label: 'Bull Engulf' },
  { id: 'RSI_BULL_DIV', label: 'RSI Bull Div' },
  { id: 'VOL_DRY_PULLBACK', label: 'Dry Pullback' },
  { id: 'GOLDEN_CROSS', label: 'Golden Cross' },
];

interface TechnoComboDef {
  id: string;
  name: string;
  badge: string;
  rationale: string;
  isRisk?: boolean;
  apply: () => {
    vgm: VgmFactorFilterState;
    fund: FundFilterState;
    tech: TechFilterState;
    universe?: ScreenerUniverse;
  };
}

const TECHNO_FUNDAMENTAL_COMBOS: TechnoComboDef[] = [
  {
    id: 'combo_early_ignition_breakout',
    name: 'Early VGM Ignition + Tech Breakout',
    badge: 'V≥60 · G≥60 · M:60–90 · ST Bull · RSI 50–72',
    rationale: 'Calibrated V≥60 G≥60 M:60–90 thesis confirmed by bullish Supertrend and healthy RSI.',
    apply: () => ({
      vgm: {
        ...createDefaultVgmFilterState(),
        vRange: { min: 60, max: null },
        gRange: { min: 60, max: null },
        mRange: { min: 60, max: 89.9 },
      },
      fund: { ...DEFAULT_FUND_FILTERS, beneishClean: true },
      tech: { ...DEFAULT_TECH_FILTERS, supertrend: 'BULLISH', rsiMin: 50, rsiMax: 72 },
    }),
  },
  {
    id: 'combo_coiled_spring_squeeze',
    name: 'Coiled Spring + Volatility Squeeze',
    badge: 'V≥60 · G≥60 · M:35–60 · BB Squeeze ≤30%',
    rationale: 'Pre-ignition value+growth stocks compressed in tight Bollinger volatility above 200-DMA.',
    apply: () => ({
      vgm: {
        ...createDefaultVgmFilterState(),
        vRange: { min: 60, max: null },
        gRange: { min: 60, max: null },
        mRange: { min: 35, max: 59.9 },
      },
      fund: { ...DEFAULT_FUND_FILTERS, above200Dma: true },
      tech: { ...DEFAULT_TECH_FILTERS, bbSqueezeMax: 30 },
    }),
  },
  {
    id: 'combo_cheap_growth_turn',
    name: 'Cheap Growth + Fresh Trend Turn',
    badge: 'V≥60 · G≥60 · MACD/ST Turn · Clean',
    rationale: 'Undervalued high-growth names triggering fresh bullish MACD crossover or Supertrend turn.',
    apply: () => ({
      vgm: {
        ...createDefaultVgmFilterState(),
        vRange: { min: 60, max: null },
        gRange: { min: 60, max: null },
      },
      fund: { ...DEFAULT_FUND_FILTERS, beneishClean: true },
      tech: { ...DEFAULT_TECH_FILTERS, techRating: 'BUY_PLUS', cmfPositive: true },
    }),
  },
  {
    id: 'combo_stage2_rsi_dip',
    name: 'Stage-2 Quality Dip into RSI Support',
    badge: 'Comp≥65 · >200D · RSI 32–50 · Pullback',
    rationale: 'High-quality VGM leaders pulling back into RSI 32–50 support while structural 200-DMA uptrend holds.',
    apply: () => ({
      vgm: {
        ...createDefaultVgmFilterState(),
        compositeRange: { min: 65, max: null },
      },
      fund: { ...DEFAULT_FUND_FILTERS, above200Dma: true },
      tech: { ...DEFAULT_TECH_FILTERS, rsiMin: 32, rsiMax: 50, trendRegime: 'PULLBACK IN UPTREND' },
    }),
  },
  {
    id: 'combo_fno_pocket_pivot',
    name: 'F&O High-Delivery Pocket Pivot / Surge',
    badge: 'F&O · Del≥48% · Vol≥1.4x · BUY+',
    rationale: 'Liquid F&O stocks showing institutional volume expansion and delivery accumulation.',
    apply: () => ({
      universe: 'FNO',
      vgm: createDefaultVgmFilterState(),
      fund: { ...DEFAULT_FUND_FILTERS, minDeliveryPct: 48, above200Dma: true },
      tech: { ...DEFAULT_TECH_FILTERS, techRating: 'BUY_PLUS', volRatioMin: 1.4, aboveVwap20: true },
    }),
  },
  {
    id: 'combo_crowded_exit',
    name: 'Crowded Overbought Exit Radar',
    badge: 'M≥90 · V≤35 · RSI≥68',
    rationale: 'Stretched valuation + crowded 90+ momentum + elevated RSI — tighten trailing stops.',
    isRisk: true,
    apply: () => ({
      vgm: {
        ...createDefaultVgmFilterState(),
        vRange: { min: null, max: 35 },
        mRange: { min: 90, max: null },
      },
      fund: DEFAULT_FUND_FILTERS,
      tech: { ...DEFAULT_TECH_FILTERS, rsiMin: 68 },
    }),
  },
];

function parseOptNum(raw: string, min = -999, max = 999): number | null {
  const t = raw.trim();
  if (!t) return null;
  const n = Number(t);
  if (!Number.isFinite(n)) return null;
  return Math.max(min, Math.min(max, n));
}

function ratingBadgeStyle(rating: TechRating): { short: string; cls: string } {
  switch (rating) {
    case 'STRONG BUY':
      return { short: 'SB', cls: 'bg-nv-positive/20 text-nv-positive border-nv-positive/45' };
    case 'BUY':
      return { short: 'BUY', cls: 'bg-emerald-500/12 text-nv-positive border-emerald-500/35' };
    case 'SELL':
      return { short: 'SELL', cls: 'bg-rose-500/12 text-nv-negative border-rose-500/35' };
    case 'STRONG SELL':
      return { short: 'SS', cls: 'bg-nv-negative/20 text-nv-negative border-nv-negative/45' };
    default:
      return { short: 'NEUT', cls: 'bg-nv-canvas text-nv-ink-muted border-nv-border' };
  }
}

export interface ChartScreenerPanelProps {
  activeSymbol: string;
  stocks: StockRecord[];
  stockMfOwnership: Record<string, StockMfOwnership>;
  deals: InstitutionalDeal[];
  disclosures: Reg30Disclosure[];
  isWide: boolean;
  onToggleWide: () => void;
  onSelectSymbol: (symbol: string) => void;
  onSaveAsWatchlist: (name: string, tickers: string[]) => void;
  onMatchedSymbolsChange?: (symbols: string[]) => void;
}

export const ChartScreenerPanel: React.FC<ChartScreenerPanelProps> = ({
  activeSymbol,
  stocks,
  stockMfOwnership,
  deals,
  disclosures,
  isWide,
  onToggleWide,
  onSelectSymbol,
  onSaveAsWatchlist,
  onMatchedSymbolsChange,
}) => {
  const [universe, setUniverse] = useState<ScreenerUniverse>('FNO');
  const [filterTab, setFilterTab] = useState<FilterTab>('VGM');
  const [filtersCollapsed, setFiltersCollapsed] = useState(false);

  const [vgmState, setVgmState] = useState<VgmFactorFilterState>(() =>
    createDefaultVgmFilterState()
  );
  const [fund, setFund] = useState<FundFilterState>(DEFAULT_FUND_FILTERS);
  const [tech, setTech] = useState<TechFilterState>(DEFAULT_TECH_FILTERS);
  const [activePlaybookId, setActivePlaybookId] = useState<string | null>(null);
  const [intradayPlaybooksOnly, setIntradayPlaybooksOnly] = useState(false);
  const [activeComboId, setActiveComboId] = useState<string | null>(null);
  const [showNearMisses, setShowNearMisses] = useState(false);

  const [formulaInput, setFormulaInput] = useState('');
  const [formulaToast, setFormulaToast] = useState<string | null>(null);
  const [savedToast, setSavedToast] = useState<string | null>(null);

  const [sortBy, setSortBy] = useState<ScreenerSortKey>('VGM');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');

  // Live backend technical scan state
  const [techRecords, setTechRecords] = useState<Record<string, TechnicalScanRecord>>({});
  const [isScanning, setIsScanning] = useState(false);
  const [scanProgress, setScanProgress] = useState<{ done: number; total: number }>({
    done: 0,
    total: 0,
  });
  const [scanError, setScanError] = useState<string | null>(null);
  const scanAbortRef = useRef<AbortController | null>(null);

  // Scoped stocks by Universe (defaults to Nifty F&O)
  const universeStocks = useMemo(() => {
    if (universe === 'NIFTY50') return stocks.filter((s) => isNifty50Ticker(s.ticker));
    if (universe === 'FNO') return stocks.filter((s) => isNiftyFnoTicker(s.ticker));
    return stocks;
  }, [stocks, universe]);

  // Progressive chunked live technical indicator scan for the selected universe
  const runLiveTechScan = useCallback(
    async (forceRefresh = false) => {
      const targetTickers = universeStocks.map((s) => s.ticker.toUpperCase());
      if (targetTickers.length === 0) return;

      // Skip already-scanned tickers unless forceRefresh
      const missing = forceRefresh
        ? targetTickers
        : targetTickers.filter((t) => !techRecords[t]);

      if (missing.length === 0) {
        setScanProgress({ done: targetTickers.length, total: targetTickers.length });
        return;
      }

      if (scanAbortRef.current) scanAbortRef.current.abort();
      const ctrl = new AbortController();
      scanAbortRef.current = ctrl;

      setIsScanning(true);
      setScanError(null);
      const alreadyDone = targetTickers.length - missing.length;
      setScanProgress({ done: alreadyDone, total: targetTickers.length });

      // Chunk size: 90 for F&O/500 so progress updates smoothly & fast
      const chunkSize = universe === 'NIFTY50' ? 60 : 90;
      let completed = alreadyDone;

      try {
        for (let i = 0; i < missing.length; i += chunkSize) {
          if (ctrl.signal.aborted) break;
          const chunk = missing.slice(i, i + chunkSize);
          const resp = await fetch('/api/charts/technical-scan', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ tickers: chunk, forceRefresh }),
            signal: ctrl.signal,
          });
          if (!resp.ok) {
            throw new Error(`Technical scan HTTP ${resp.status}`);
          }
          const data = (await resp.json()) as {
            records?: Record<string, TechnicalScanRecord>;
          };
          if (data.records) {
            setTechRecords((prev) => ({ ...prev, ...data.records }));
          }
          completed = Math.min(targetTickers.length, completed + chunk.length);
          setScanProgress({ done: completed, total: targetTickers.length });
        }
      } catch (err) {
        if ((err as { name?: string })?.name !== 'AbortError') {
          setScanError(err instanceof Error ? err.message : 'Technical scan failed');
        }
      } finally {
        if (!ctrl.signal.aborted) {
          setIsScanning(false);
        }
      }
    },
    [universeStocks, universe, techRecords]
  );

  // Auto-trigger live technical scan whenever universe changes and data isn't loaded yet
  useEffect(() => {
    const missingCount = universeStocks.filter((s) => !techRecords[s.ticker.toUpperCase()]).length;
    if (missingCount > 0 && !isScanning) {
      void runLiveTechScan(false);
    }
    return () => {
      if (scanAbortRef.current) scanAbortRef.current.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [universe, universeStocks.length]);

  const scannedInUniverseCount = useMemo(
    () => universeStocks.filter((s) => Boolean(techRecords[s.ticker.toUpperCase()])).length,
    [universeStocks, techRecords]
  );

  const playbookCtx = useMemo(() => {
    const rankings = computeSectorRankings(stocks);
    const sectorQuadrantMap = new Map<string, RrgQuadrant>(
      rankings.map((r) => [r.sector, r.quadrant])
    );
    return buildPlaybookContext({
      stockMfOwnership,
      sectorQuadrantMap,
      deals,
      disclosures,
    });
  }, [stocks, stockMfOwnership, deals, disclosures]);

  const activePlaybook = activePlaybookId ? PLAYBOOK_BY_ID.get(activePlaybookId) ?? null : null;

  const hasAnyTechFilter = useMemo(() => {
    return (
      tech.techRating !== 'ALL' ||
      tech.rsiMin !== null ||
      tech.rsiMax !== null ||
      tech.macdState !== 'ALL' ||
      tech.emaStack !== 'ALL' ||
      tech.supertrend !== 'ALL' ||
      tech.ichimoku !== 'ALL' ||
      tech.trendRegime !== 'ALL' ||
      tech.adxMin !== null ||
      tech.volRatioMin !== null ||
      tech.bbSqueezeMax !== null ||
      tech.atrMin !== null ||
      tech.atrMax !== null ||
      tech.pctFrom52wMax !== null ||
      tech.aboveVwap20 ||
      tech.cmfPositive ||
      tech.mfiHealthy ||
      tech.cciBullish ||
      tech.stochBullish ||
      tech.alpha1mPositive ||
      tech.patterns.length > 0
    );
  }, [tech]);

  const matchesTechFilters = useCallback(
    (rec: TechnicalScanRecord | undefined): boolean => {
      if (!hasAnyTechFilter) return true;
      if (!rec) return false;
      if (tech.techRating === 'STRONG_BUY' && rec.techRating !== 'STRONG BUY') return false;
      if (
        tech.techRating === 'BUY_PLUS' &&
        rec.techRating !== 'STRONG BUY' &&
        rec.techRating !== 'BUY'
      )
        return false;
      if (
        tech.techRating === 'SELL_MINUS' &&
        rec.techRating !== 'SELL' &&
        rec.techRating !== 'STRONG SELL'
      )
        return false;
      if (tech.rsiMin !== null && (rec.rsi14 === null || rec.rsi14 < tech.rsiMin)) return false;
      if (tech.rsiMax !== null && (rec.rsi14 === null || rec.rsi14 > tech.rsiMax)) return false;
      if (tech.macdState !== 'ALL' && rec.macdState !== tech.macdState) return false;
      if (tech.emaStack === 'GOLDEN_CROSS' && !rec.goldenCross) return false;
      if (
        tech.emaStack !== 'ALL' &&
        tech.emaStack !== 'GOLDEN_CROSS' &&
        rec.emaStack !== tech.emaStack
      )
        return false;
      if (tech.supertrend === 'BULLISH' && rec.supertrendDir !== 'BULLISH') return false;
      if (tech.supertrend === 'BEARISH' && rec.supertrendDir !== 'BEARISH') return false;
      if (tech.supertrend === 'BULL_FLIP' && rec.supertrendFreshFlip !== 'BULL_FLIP') return false;
      if (tech.ichimoku !== 'ALL' && rec.ichimokuCloud !== tech.ichimoku) return false;
      if (tech.trendRegime !== 'ALL' && rec.trendRegime !== tech.trendRegime) return false;
      if (tech.adxMin !== null && (rec.adx14 === null || rec.adx14 < tech.adxMin)) return false;
      if (
        tech.volRatioMin !== null &&
        (rec.volRatio20d === null || rec.volRatio20d < tech.volRatioMin)
      )
        return false;
      if (
        tech.bbSqueezeMax !== null &&
        (rec.bbSqueezePct === null || rec.bbSqueezePct > tech.bbSqueezeMax)
      )
        return false;
      if (tech.atrMin !== null && (rec.atrPct === null || rec.atrPct < tech.atrMin)) return false;
      if (tech.atrMax !== null && (rec.atrPct === null || rec.atrPct > tech.atrMax)) return false;
      if (tech.pctFrom52wMax !== null && rec.pctFrom52wHigh > tech.pctFrom52wMax) return false;
      if (tech.aboveVwap20 && !rec.aboveVwap20) return false;
      if (tech.cmfPositive && (rec.cmf20 === null || rec.cmf20 <= 0)) return false;
      if (tech.mfiHealthy && (rec.mfi14 === null || rec.mfi14 < 40 || rec.mfi14 > 78)) return false;
      if (tech.cciBullish && (rec.cci20 === null || rec.cci20 <= 50)) return false;
      if (
        tech.stochBullish &&
        (rec.stochK === null || rec.stochD === null || rec.stochK <= rec.stochD)
      )
        return false;
      if (
        tech.alpha1mPositive &&
        (rec.alpha1mVsNifty === null || rec.alpha1mVsNifty <= 0)
      )
        return false;
      if (tech.patterns.length > 0) {
        const hasAny = tech.patterns.some((p) => rec.patterns.includes(p));
        if (!hasAny) return false;
      }
      return true;
    },
    [hasAnyTechFilter, tech]
  );

  const matchesFundFilters = useCallback(
    (s: StockRecord): boolean => {
      if (fund.minDeliveryPct > 0 && s.deliveryPct < fund.minDeliveryPct) return false;
      if (fund.minRocePct !== null && s.rocePct < fund.minRocePct) return false;
      if (fund.maxFwdPe !== null && (s.fwdPe <= 0 || s.fwdPe > fund.maxFwdPe)) return false;
      if (fund.above200Dma && !s.above200Dma) return false;
      if (
        fund.beneishClean &&
        (s.forensicProfile?.beneish?.zone ?? s.beneishRiskFlag ?? 'CLEAN').toUpperCase() !== 'CLEAN'
      ) {
        return false;
      }
      if (fund.piotroskiMin6 && (getStockPiotroskiScore(s) ?? 0) < 6) return false;
      if (fund.amfiNetBuy) {
        const mf = stockMfOwnership[s.ticker.toUpperCase()];
        if (mf) {
          const netBuy =
            mf.momChangeBps > 0 ||
            mf.newEntriesCount + mf.increasedCount > mf.reducedCount + mf.exitsCount;
          if (!netBuy) return false;
        } else if (s.mfHoldingPct < 5) {
          return false;
        }
      }
      if (fund.vMinusMMin !== null) {
        const f = extractStockVgmFactors(s);
        if ((f.vScore ?? 0) - (f.mScore ?? 0) < fund.vMinusMMin) return false;
      }
      return true;
    },
    [fund, stockMfOwnership]
  );

  // Filtered exact results
  const exactMatches = useMemo(() => {
    const out: Array<{
      stock: StockRecord;
      techRec?: TechnicalScanRecord;
      v: number;
      g: number;
      m: number;
      comp: number;
    }> = [];

    for (const s of universeStocks) {
      if (activePlaybook && !activePlaybook.match(s, playbookCtx)) continue;
      if (!matchesFundFilters(s)) continue;
      const factors = extractStockVgmFactors(s);
      const weighted = computeWeightedVgmScore(factors, vgmState.weights);
      if (!matchesVgmFilters(factors, weighted, vgmState)) continue;
      const techRec = techRecords[s.ticker.toUpperCase()];
      if (!matchesTechFilters(techRec)) continue;
      out.push({
        stock: s,
        techRec,
        v: Math.round(factors.vScore ?? 0),
        g: Math.round(factors.gScore ?? 0),
        m: Math.round(factors.mScore ?? 0),
        comp: Math.round(factors.compositeVgm ?? s.vgmScore ?? 0),
      });
    }

    out.sort((a, b) => {
      let d = 0;
      if (sortBy === 'TECH_SCORE') d = (a.techRec?.techScore ?? -999) - (b.techRec?.techScore ?? -999);
      else if (sortBy === 'VGM') d = a.comp - b.comp;
      else if (sortBy === 'V') d = a.v - b.v;
      else if (sortBy === 'G') d = a.g - b.g;
      else if (sortBy === 'M') d = a.m - b.m;
      else if (sortBy === 'CHG_PCT') d = a.stock.change1dPct - b.stock.change1dPct;
      else if (sortBy === 'RSI') d = (a.techRec?.rsi14 ?? -1) - (b.techRec?.rsi14 ?? -1);
      else if (sortBy === 'ADX') d = (a.techRec?.adx14 ?? -1) - (b.techRec?.adx14 ?? -1);
      else if (sortBy === 'VOL_RATIO') d = (a.techRec?.volRatio20d ?? -1) - (b.techRec?.volRatio20d ?? -1);
      else if (sortBy === 'DELIVERY') d = a.stock.deliveryPct - b.stock.deliveryPct;
      else if (sortBy === 'ALPHA1M')
        d = (a.techRec?.alpha1mVsNifty ?? -999) - (b.techRec?.alpha1mVsNifty ?? -999);
      return sortDir === 'asc' ? d : -d;
    });

    return out;
  }, [
    universeStocks,
    activePlaybook,
    playbookCtx,
    matchesFundFilters,
    vgmState,
    techRecords,
    matchesTechFilters,
    sortBy,
    sortDir,
  ]);

  // Near-misses (±5 pts on VGM bounds while passing active technical & fundamental rules)
  const nearMisses = useMemo<
    Array<{ stock: StockRecord; techRec?: TechnicalScanRecord; diag: NearMissDiagnostic }>
  >(() => {
    if (!showNearMisses) return [];
    const exactSet = new Set(exactMatches.map((x) => x.stock.ticker));
    const list: Array<{
      stock: StockRecord;
      techRec?: TechnicalScanRecord;
      diag: NearMissDiagnostic;
    }> = [];
    for (const s of universeStocks) {
      if (exactSet.has(s.ticker)) continue;
      if (!matchesFundFilters(s)) continue;
      const techRec = techRecords[s.ticker.toUpperCase()];
      if (!matchesTechFilters(techRec)) continue;
      const diag = evaluateVgmNearMiss(s, vgmState, 5);
      if (diag) list.push({ stock: s, techRec, diag });
    }
    list.sort((a, b) => a.diag.totalGap - b.diag.totalGap || b.stock.vgmScore - a.stock.vgmScore);
    return list.slice(0, 15);
  }, [showNearMisses, exactMatches, universeStocks, matchesFundFilters, techRecords, matchesTechFilters, vgmState]);

  // Report visible screened tickers upstream for Space / ↑ / ↓ chart flipping
  useEffect(() => {
    if (!onMatchedSymbolsChange) return;
    const ordered = [
      ...exactMatches.map((r) => r.stock.ticker.toUpperCase()),
      ...nearMisses.map((n) => n.stock.ticker.toUpperCase()),
    ];
    onMatchedSymbolsChange(ordered);
  }, [exactMatches, nearMisses, onMatchedSymbolsChange]);

  const playbookCounts = useMemo(() => {
    const map: Record<string, number> = {};
    for (const pb of STRATEGY_PLAYBOOKS) {
      let c = 0;
      for (const s of universeStocks) {
        if (pb.match(s, playbookCtx)) c++;
      }
      map[pb.id] = c;
    }
    return map;
  }, [universeStocks, playbookCtx]);

  const handleSort = (col: ScreenerSortKey) => {
    if (sortBy === col) setSortDir((d) => (d === 'desc' ? 'asc' : 'desc'));
    else {
      setSortBy(col);
      setSortDir('desc');
    }
  };

  const handleApplyFormula = (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = parseVgmFormula(formulaInput);
    if (parsed.matchedTokens.length === 0) {
      setFormulaToast('Examples: V>=60 G>=60 M:60-90 · Comp>=65 · RSI:50-68 ADX>20 Vol>=1.5');
      return;
    }
    setActivePlaybookId(null);
    setActiveComboId(null);
    setVgmState((prev) => ({
      ...prev,
      vRange: parsed.vRange,
      gRange: parsed.gRange,
      mRange: parsed.mRange,
      compositeRange: parsed.compositeRange,
      weightedRange: parsed.weightedRange,
    }));
    if (parsed.vMinusMMin !== null) {
      setFund((prev) => ({ ...prev, vMinusMMin: parsed.vMinusMMin }));
    }
    if (
      parsed.rsiMin !== null ||
      parsed.rsiMax !== null ||
      parsed.adxMin !== null ||
      parsed.volMin !== null
    ) {
      setTech((prev) => ({
        ...prev,
        rsiMin: parsed.rsiMin ?? prev.rsiMin,
        rsiMax: parsed.rsiMax ?? prev.rsiMax,
        adxMin: parsed.adxMin ?? prev.adxMin,
        volRatioMin: parsed.volMin ?? prev.volRatioMin,
      }));
    }
    setFormulaToast(`Applied: ${parsed.matchedTokens.join(' · ')}`);
  };

  const handleResetAll = () => {
    setVgmState(createDefaultVgmFilterState());
    setFund(DEFAULT_FUND_FILTERS);
    setTech(DEFAULT_TECH_FILTERS);
    setActivePlaybookId(null);
    setActiveComboId(null);
    setShowNearMisses(false);
    setFormulaInput('');
    setFormulaToast(null);
  };

  const handleApplyCombo = (combo: TechnoComboDef) => {
    const cfg = combo.apply();
    if (cfg.universe) setUniverse(cfg.universe);
    setVgmState(cfg.vgm);
    setFund(cfg.fund);
    setTech(cfg.tech);
    setActivePlaybookId(null);
    setActiveComboId(combo.id);
    setSortBy('TECH_SCORE');
    setSortDir('desc');
  };

  const handleSaveList = () => {
    if (exactMatches.length === 0) return;
    const baseName =
      TECHNO_FUNDAMENTAL_COMBOS.find((c) => c.id === activeComboId)?.name ??
      activePlaybook?.shortName ??
      (formulaInput.trim() || `Chart Screen (${exactMatches.length})`);
    onSaveAsWatchlist(
      baseName,
      exactMatches.slice(0, 60).map((r) => r.stock.ticker)
    );
    setSavedToast(`Saved "${baseName}" (${Math.min(exactMatches.length, 60)})`);
    window.setTimeout(() => setSavedToast(null), 2400);
  };

  // Active Filter Chips summary
  const activeChips = useMemo(() => {
    const chips: Array<{ id: string; label: string; clear: () => void }> = [];
    const addRange = (
      id: string,
      lbl: string,
      r: { min: number | null; max: number | null },
      key: 'vRange' | 'gRange' | 'mRange' | 'compositeRange'
    ) => {
      if (r.min !== null || r.max !== null) {
        chips.push({
          id,
          label: `${lbl}: ${r.min ?? 0}–${r.max ?? 100}`,
          clear: () => setVgmState((p) => ({ ...p, [key]: { min: null, max: null } })),
        });
      }
    };
    addRange('v', 'V', vgmState.vRange, 'vRange');
    addRange('g', 'G', vgmState.gRange, 'gRange');
    addRange('m', 'M', vgmState.mRange, 'mRange');
    addRange('comp', 'Comp', vgmState.compositeRange, 'compositeRange');
    if (fund.vMinusMMin !== null)
      chips.push({
        id: 'vm',
        label: `V-M≥${fund.vMinusMMin}`,
        clear: () => setFund((p) => ({ ...p, vMinusMMin: null })),
      });
    if (fund.minDeliveryPct > 0)
      chips.push({
        id: 'del',
        label: `Del≥${fund.minDeliveryPct}%`,
        clear: () => setFund((p) => ({ ...p, minDeliveryPct: 0 })),
      });
    if (fund.beneishClean)
      chips.push({
        id: 'ben',
        label: 'Beneish Clean',
        clear: () => setFund((p) => ({ ...p, beneishClean: false })),
      });
    if (fund.piotroskiMin6)
      chips.push({
        id: 'pio',
        label: 'Pio≥6',
        clear: () => setFund((p) => ({ ...p, piotroskiMin6: false })),
      });
    if (fund.amfiNetBuy)
      chips.push({
        id: 'mf',
        label: 'AMFI MF+',
        clear: () => setFund((p) => ({ ...p, amfiNetBuy: false })),
      });
    if (fund.above200Dma)
      chips.push({
        id: 'd200',
        label: '>200D',
        clear: () => setFund((p) => ({ ...p, above200Dma: false })),
      });
    if (tech.techRating !== 'ALL')
      chips.push({
        id: 'tr',
        label: `Tech:${tech.techRating.replace('_', ' ')}`,
        clear: () => setTech((p) => ({ ...p, techRating: 'ALL' })),
      });
    if (tech.rsiMin !== null || tech.rsiMax !== null)
      chips.push({
        id: 'rsi',
        label: `RSI:${tech.rsiMin ?? 0}–${tech.rsiMax ?? 100}`,
        clear: () => setTech((p) => ({ ...p, rsiMin: null, rsiMax: null })),
      });
    if (tech.macdState !== 'ALL')
      chips.push({
        id: 'macd',
        label: `MACD:${tech.macdState}`,
        clear: () => setTech((p) => ({ ...p, macdState: 'ALL' })),
      });
    if (tech.emaStack !== 'ALL')
      chips.push({
        id: 'ema',
        label: `EMA:${tech.emaStack}`,
        clear: () => setTech((p) => ({ ...p, emaStack: 'ALL' })),
      });
    if (tech.supertrend !== 'ALL')
      chips.push({
        id: 'st',
        label: `ST:${tech.supertrend}`,
        clear: () => setTech((p) => ({ ...p, supertrend: 'ALL' })),
      });
    if (tech.ichimoku !== 'ALL')
      chips.push({
        id: 'ichi',
        label: `Ichi:${tech.ichimoku}`,
        clear: () => setTech((p) => ({ ...p, ichimoku: 'ALL' })),
      });
    if (tech.trendRegime !== 'ALL')
      chips.push({
        id: 'reg',
        label: tech.trendRegime,
        clear: () => setTech((p) => ({ ...p, trendRegime: 'ALL' })),
      });
    if (tech.adxMin !== null)
      chips.push({
        id: 'adx',
        label: `ADX≥${tech.adxMin}`,
        clear: () => setTech((p) => ({ ...p, adxMin: null })),
      });
    if (tech.volRatioMin !== null)
      chips.push({
        id: 'vol',
        label: `Vol≥${tech.volRatioMin}x`,
        clear: () => setTech((p) => ({ ...p, volRatioMin: null })),
      });
    if (tech.bbSqueezeMax !== null)
      chips.push({
        id: 'bb',
        label: `BB Sqz≤${tech.bbSqueezeMax}%`,
        clear: () => setTech((p) => ({ ...p, bbSqueezeMax: null })),
      });
    if (tech.pctFrom52wMax !== null)
      chips.push({
        id: 'h52',
        label: `≤${tech.pctFrom52wMax}% 52W`,
        clear: () => setTech((p) => ({ ...p, pctFrom52wMax: null })),
      });
    if (tech.aboveVwap20)
      chips.push({
        id: 'vwap',
        label: '>VWAP20',
        clear: () => setTech((p) => ({ ...p, aboveVwap20: false })),
      });
    if (tech.cmfPositive)
      chips.push({
        id: 'cmf',
        label: 'CMF>0',
        clear: () => setTech((p) => ({ ...p, cmfPositive: false })),
      });
    if (tech.alpha1mPositive)
      chips.push({
        id: 'a1m',
        label: 'RS Alpha>0',
        clear: () => setTech((p) => ({ ...p, alpha1mPositive: false })),
      });
    for (const pat of tech.patterns) {
      chips.push({
        id: `pat_${pat}`,
        label: PATTERN_CHIPS.find((c) => c.id === pat)?.label ?? pat,
        clear: () => setTech((p) => ({ ...p, patterns: p.patterns.filter((x) => x !== pat) })),
      });
    }
    if (activePlaybook) {
      chips.push({
        id: 'pb',
        label: activePlaybook.shortName,
        clear: () => setActivePlaybookId(null),
      });
    }
    return chips;
  }, [vgmState, fund, tech, activePlaybook]);

  const sortArrow = (col: ScreenerSortKey) =>
    sortBy === col ? (
      sortDir === 'desc' ? (
        <ArrowDown className="w-2.5 h-2.5 inline ml-0.5 text-nv-accent" />
      ) : (
        <ArrowUp className="w-2.5 h-2.5 inline ml-0.5 text-nv-accent" />
      )
    ) : null;

  return (
    <div className="flex flex-col h-full min-w-0">
      {/* Top Header Strip */}
      <div className="px-2.5 py-2 border-b border-nv-border space-y-1.5 shrink-0">
        <div className="flex items-center justify-between gap-1.5">
          <div className="flex items-center gap-1.5 min-w-0">
            <Filter className="w-3.5 h-3.5 text-nv-accent shrink-0" />
            <span className="text-xs font-semibold text-nv-ink truncate">
              Live Chart Screener
            </span>
            <span className="num text-[10px] px-1.5 py-0.5 rounded bg-nv-canvas border border-nv-border text-nv-accent font-semibold shrink-0">
              {exactMatches.length}
            </span>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => void runLiveTechScan(true)}
              disabled={isScanning}
              title="Refresh Live Technical Indicators"
              className="p-1 rounded bg-nv-canvas border border-nv-border text-nv-ink-muted hover:text-nv-ink disabled:opacity-40 cursor-pointer"
            >
              {isScanning ? (
                <Loader2 className="w-3 h-3 animate-spin text-nv-accent" />
              ) : (
                <RefreshCw className="w-3 h-3" />
              )}
            </button>
            <button
              type="button"
              onClick={handleSaveList}
              disabled={exactMatches.length === 0}
              title="Save Screened Stocks as Custom Watchlist"
              className="p-1 rounded bg-nv-canvas border border-nv-border text-nv-ink-muted hover:text-nv-accent disabled:opacity-40 cursor-pointer"
            >
              {savedToast ? (
                <Check className="w-3 h-3 text-nv-positive" />
              ) : (
                <BookmarkPlus className="w-3 h-3" />
              )}
            </button>
            <button
              type="button"
              onClick={onToggleWide}
              title={isWide ? 'Compact Panel Width' : 'Expand Screener Columns'}
              className="p-1 rounded bg-nv-canvas border border-nv-border text-nv-ink-muted hover:text-nv-ink cursor-pointer"
            >
              {isWide ? <Minimize2 className="w-3 h-3" /> : <Maximize2 className="w-3 h-3" />}
            </button>
          </div>
        </div>

        {/* Universe Switcher + Technical Scan Status */}
        <div className="flex items-center justify-between gap-1.5">
          <div className="inline-flex items-center gap-0.5 bg-nv-canvas border border-nv-border rounded p-0.5">
            {(
              [
                { id: 'FNO', label: 'Nifty F&O' },
                { id: 'NIFTY50', label: 'Nifty 50' },
                { id: 'ALL500', label: 'All 500' },
              ] as const
            ).map((u) => (
              <button
                key={u.id}
                type="button"
                onClick={() => setUniverse(u.id)}
                className={`px-1.5 py-0.5 text-[10px] rounded font-medium cursor-pointer whitespace-nowrap transition-colors ${
                  universe === u.id
                    ? 'bg-nv-accent/18 text-nv-accent font-semibold'
                    : 'text-nv-ink-muted hover:text-nv-ink'
                }`}
              >
                {u.label}
              </button>
            ))}
          </div>

          <label
            className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[10px] font-semibold cursor-pointer whitespace-nowrap select-none ${
              universe === 'FNO'
                ? 'bg-nv-accent/15 border-nv-accent/50 text-nv-accent'
                : 'bg-nv-canvas border-nv-border text-nv-ink-muted hover:text-nv-ink'
            }`}
            title="Screen F&O eligible stocks only"
          >
            <input
              type="checkbox"
              data-testid="chart-screener-fno-only-checkbox"
              checked={universe === 'FNO'}
              onChange={(e) => setUniverse(e.target.checked ? 'FNO' : 'ALL500')}
              className="accent-nv-accent cursor-pointer"
            />
            <span>F&amp;O Only</span>
          </label>

          <span className="num text-[11px] text-nv-ink-subtle truncate">
            {isScanning
              ? `Tech Scan ${scanProgress.done}/${scanProgress.total}…`
              : `Tech ${scannedInUniverseCount}/${universeStocks.length}`}
          </span>
        </div>

        {savedToast && (
          <div className="text-[10px] text-nv-positive bg-nv-positive/10 border border-nv-positive/30 rounded px-2 py-0.5">
            {savedToast}
          </div>
        )}
        {scanError && (
          <div className="text-[10px] text-nv-negative bg-nv-negative/10 border border-nv-negative/30 rounded px-2 py-0.5">
            {scanError}
          </div>
        )}

        {/* Filter Sub-Tabs + Collapse Toggle */}
        <div className="flex items-center justify-between gap-1 pt-0.5">
          <div className="inline-flex items-center gap-0.5 bg-nv-canvas border border-nv-border rounded p-0.5 flex-1">
            {(
              [
                { id: 'VGM', label: 'VGM & Fund' },
                { id: 'TECH', label: 'Technical' },
                { id: 'COMBOS', label: 'Combos & Playbooks' },
              ] as const
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => {
                  setFilterTab(t.id);
                  setFiltersCollapsed(false);
                }}
                className={`flex-1 py-0.5 px-1 text-[10px] rounded font-medium cursor-pointer whitespace-nowrap transition-colors ${
                  filterTab === t.id && !filtersCollapsed
                    ? 'bg-nv-surface-2 text-nv-accent font-semibold'
                    : 'text-nv-ink-muted hover:text-nv-ink'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() => setFiltersCollapsed((v) => !v)}
            className="px-1.5 py-0.5 text-[10px] text-nv-ink-muted hover:text-nv-ink bg-nv-canvas border border-nv-border rounded cursor-pointer whitespace-nowrap"
          >
            {filtersCollapsed ? 'Show Filters' : 'Hide'}
          </button>
        </div>
      </div>

      {/* Collapsible Filter Builder Drawer */}
      {!filtersCollapsed && (
        <div className="px-2.5 py-2 border-b border-nv-border bg-nv-canvas/55 space-y-2 max-h-[42%] overflow-y-auto shrink-0 text-[10.5px]">
          {filterTab === 'VGM' && (
            <div className="space-y-2">
              {/* Shorthand Formula Bar */}
              <form onSubmit={handleApplyFormula} className="flex items-center gap-1">
                <div className="relative flex-1">
                  <Terminal className="w-3 h-3 text-nv-accent absolute left-2 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={formulaInput}
                    onChange={(e) => setFormulaInput(e.target.value)}
                    placeholder="V>=60 G>=60 M:60-90 RSI:50-68 Vol>=1.5"
                    className="w-full h-6.5 pl-6 pr-1.5 bg-nv-surface border border-nv-border focus:border-nv-accent rounded text-[10.5px] font-mono text-nv-ink placeholder:text-nv-ink-subtle focus:outline-none"
                  />
                </div>
                <button
                  type="submit"
                  className="h-6.5 px-2 rounded bg-nv-accent text-black text-[10px] font-semibold cursor-pointer whitespace-nowrap"
                >
                  Run
                </button>
              </form>
              {formulaToast && (
                <div className="text-[11px] font-mono text-nv-accent">{formulaToast}</div>
              )}

              {/* Direct V / G / M / Composite Min-Max Inputs */}
              <div className="grid grid-cols-2 gap-1.5">
                {(
                  [
                    { key: 'vRange', label: 'Valuation (V)', color: 'text-nv-info' },
                    { key: 'gRange', label: 'Growth (G)', color: 'text-nv-positive' },
                    { key: 'mRange', label: 'Momentum (M)', color: 'text-nv-accent' },
                    { key: 'compositeRange', label: 'Composite VGM', color: 'text-nv-ink' },
                  ] as const
                ).map((item) => {
                  const r = vgmState[item.key];
                  return (
                    <div
                      key={item.key}
                      className="p-1.5 rounded bg-nv-surface border border-nv-border space-y-1"
                    >
                      <div className={`text-[10px] font-semibold ${item.color}`}>
                        {item.label}
                      </div>
                      <div className="grid grid-cols-2 gap-1">
                        <input
                          type="number"
                          min={0}
                          max={100}
                          placeholder="Min"
                          value={r.min ?? ''}
                          onChange={(e) =>
                            setVgmState((p) => ({
                              ...p,
                              [item.key]: { ...p[item.key], min: parseOptNum(e.target.value, 0, 100) },
                            }))
                          }
                          className="w-full h-6 px-1.5 rounded bg-nv-canvas border border-nv-border font-mono text-[10.5px] text-nv-ink focus:outline-none focus:border-nv-accent"
                        />
                        <input
                          type="number"
                          min={0}
                          max={100}
                          placeholder="Max"
                          value={r.max ?? ''}
                          onChange={(e) =>
                            setVgmState((p) => ({
                              ...p,
                              [item.key]: { ...p[item.key], max: parseOptNum(e.target.value, 0, 100) },
                            }))
                          }
                          className="w-full h-6 px-1.5 rounded bg-nv-canvas border border-nv-border font-mono text-[10.5px] text-nv-ink focus:outline-none focus:border-nv-accent"
                        />
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Fundamental & Institutional Guards */}
              <div className="grid grid-cols-3 gap-1">
                <label className="space-y-0.5">
                  <span className="text-[11px] text-nv-ink-subtle">Min Del%</span>
                  <select
                    value={fund.minDeliveryPct}
                    onChange={(e) =>
                      setFund((p) => ({ ...p, minDeliveryPct: Number(e.target.value) }))
                    }
                    className="w-full h-6 px-1 bg-nv-surface border border-nv-border rounded text-[10px] text-nv-ink"
                  >
                    <option value={0}>Any</option>
                    <option value={45}>≥45%</option>
                    <option value={50}>≥50%</option>
                    <option value={60}>≥60%</option>
                  </select>
                </label>
                <label className="space-y-0.5">
                  <span className="text-[11px] text-nv-ink-subtle">Min ROCE%</span>
                  <input
                    type="number"
                    placeholder="e.g. 15"
                    value={fund.minRocePct ?? ''}
                    onChange={(e) =>
                      setFund((p) => ({ ...p, minRocePct: parseOptNum(e.target.value, 0, 200) }))
                    }
                    className="w-full h-6 px-1.5 bg-nv-surface border border-nv-border rounded font-mono text-[10px] text-nv-ink"
                  />
                </label>
                <label className="space-y-0.5">
                  <span className="text-[11px] text-nv-ink-subtle">Max Fwd P/E</span>
                  <input
                    type="number"
                    placeholder="e.g. 30"
                    value={fund.maxFwdPe ?? ''}
                    onChange={(e) =>
                      setFund((p) => ({ ...p, maxFwdPe: parseOptNum(e.target.value, 1, 500) }))
                    }
                    className="w-full h-6 px-1.5 bg-nv-surface border border-nv-border rounded font-mono text-[10px] text-nv-ink"
                  />
                </label>
              </div>

              <div className="flex flex-wrap gap-1">
                {(
                  [
                    { key: 'beneishClean', label: 'Beneish Clean' },
                    { key: 'piotroskiMin6', label: 'Piotroski ≥6' },
                    { key: 'amfiNetBuy', label: 'AMFI MF Buying' },
                    { key: 'above200Dma', label: 'Above 200-DMA' },
                  ] as const
                ).map((t) => (
                  <button
                    key={t.key}
                    type="button"
                    onClick={() => setFund((p) => ({ ...p, [t.key]: !p[t.key] }))}
                    className={`px-2 py-0.5 rounded border text-[10px] cursor-pointer transition-colors ${
                      fund[t.key]
                        ? 'bg-nv-accent/18 text-nv-accent border-nv-accent/45 font-medium'
                        : 'bg-nv-surface text-nv-ink-muted border-nv-border hover:text-nv-ink'
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => setShowNearMisses((v) => !v)}
                  className={`px-2 py-0.5 rounded border text-[10px] cursor-pointer transition-colors ${
                    showNearMisses
                      ? 'bg-amber-500/18 text-nv-warn border-amber-500/45 font-medium'
                      : 'bg-nv-surface text-nv-ink-muted border-nv-border hover:text-nv-ink'
                  }`}
                >
                  Near-Misses (±5)
                </button>
              </div>
            </div>
          )}

          {filterTab === 'TECH' && (
            <div className="space-y-2">
              {/* Row 1: Tech Rating + RSI */}
              <div className="grid grid-cols-2 gap-1.5">
                <label className="space-y-0.5">
                  <span className="text-[11px] text-nv-ink-subtle">Tech Rating</span>
                  <select
                    value={tech.techRating}
                    onChange={(e) =>
                      setTech((p) => ({
                        ...p,
                        techRating: e.target.value as TechFilterState['techRating'],
                      }))
                    }
                    className="w-full h-6 px-1.5 bg-nv-surface border border-nv-border rounded text-[10px] text-nv-ink"
                  >
                    <option value="ALL">Any Rating</option>
                    <option value="STRONG_BUY">Strong Buy</option>
                    <option value="BUY_PLUS">Buy or Strong Buy</option>
                    <option value="SELL_MINUS">Sell / Strong Sell</option>
                  </select>
                </label>

                <div className="space-y-0.5">
                  <span className="text-[11px] text-nv-ink-subtle">RSI (14) Range</span>
                  <div className="grid grid-cols-2 gap-1">
                    <input
                      type="number"
                      min={0}
                      max={100}
                      placeholder="Min"
                      value={tech.rsiMin ?? ''}
                      onChange={(e) =>
                        setTech((p) => ({ ...p, rsiMin: parseOptNum(e.target.value, 0, 100) }))
                      }
                      className="w-full h-6 px-1.5 bg-nv-surface border border-nv-border rounded font-mono text-[10px] text-nv-ink"
                    />
                    <input
                      type="number"
                      min={0}
                      max={100}
                      placeholder="Max"
                      value={tech.rsiMax ?? ''}
                      onChange={(e) =>
                        setTech((p) => ({ ...p, rsiMax: parseOptNum(e.target.value, 0, 100) }))
                      }
                      className="w-full h-6 px-1.5 bg-nv-surface border border-nv-border rounded font-mono text-[10px] text-nv-ink"
                    />
                  </div>
                </div>
              </div>

              {/* Row 2: MACD, EMA Stack, Supertrend */}
              <div className="grid grid-cols-3 gap-1">
                <label className="space-y-0.5">
                  <span className="text-[11px] text-nv-ink-subtle">MACD</span>
                  <select
                    value={tech.macdState}
                    onChange={(e) =>
                      setTech((p) => ({
                        ...p,
                        macdState: e.target.value as TechFilterState['macdState'],
                      }))
                    }
                    className="w-full h-6 px-1 bg-nv-surface border border-nv-border rounded text-[10px] text-nv-ink"
                  >
                    <option value="ALL">Any</option>
                    <option value="BULL_CROSS">Bull Cross</option>
                    <option value="ABOVE_ZERO">Above 0</option>
                    <option value="RISING">Hist Rising</option>
                    <option value="BEAR_CROSS">Bear Cross</option>
                  </select>
                </label>

                <label className="space-y-0.5">
                  <span className="text-[11px] text-nv-ink-subtle">EMA Stack</span>
                  <select
                    value={tech.emaStack}
                    onChange={(e) =>
                      setTech((p) => ({
                        ...p,
                        emaStack: e.target.value as TechFilterState['emaStack'],
                      }))
                    }
                    className="w-full h-6 px-1 bg-nv-surface border border-nv-border rounded text-[10px] text-nv-ink"
                  >
                    <option value="ALL">Any</option>
                    <option value="BULL_STACK">20&gt;50&gt;200</option>
                    <option value="RECLAIM_20">Reclaim 20</option>
                    <option value="ABOVE_200">&gt;200 EMA</option>
                    <option value="GOLDEN_CROSS">Golden X</option>
                    <option value="BEAR_STACK">Bear Stack</option>
                  </select>
                </label>

                <label className="space-y-0.5">
                  <span className="text-[11px] text-nv-ink-subtle">Supertrend</span>
                  <select
                    value={tech.supertrend}
                    onChange={(e) =>
                      setTech((p) => ({
                        ...p,
                        supertrend: e.target.value as TechFilterState['supertrend'],
                      }))
                    }
                    className="w-full h-6 px-1 bg-nv-surface border border-nv-border rounded text-[10px] text-nv-ink"
                  >
                    <option value="ALL">Any</option>
                    <option value="BULLISH">Bullish</option>
                    <option value="BULL_FLIP">Fresh Flip</option>
                    <option value="BEARISH">Bearish</option>
                  </select>
                </label>
              </div>

              {/* Row 3: Ichimoku, Regime, ADX */}
              <div className="grid grid-cols-3 gap-1">
                <label className="space-y-0.5">
                  <span className="text-[11px] text-nv-ink-subtle">Ichimoku</span>
                  <select
                    value={tech.ichimoku}
                    onChange={(e) =>
                      setTech((p) => ({
                        ...p,
                        ichimoku: e.target.value as TechFilterState['ichimoku'],
                      }))
                    }
                    className="w-full h-6 px-1 bg-nv-surface border border-nv-border rounded text-[10px] text-nv-ink"
                  >
                    <option value="ALL">Any</option>
                    <option value="ABOVE_CLOUD">Above Cloud</option>
                    <option value="BELOW_CLOUD">Below Cloud</option>
                  </select>
                </label>

                <label className="space-y-0.5">
                  <span className="text-[11px] text-nv-ink-subtle">ADX (14)</span>
                  <select
                    value={tech.adxMin ?? ''}
                    onChange={(e) =>
                      setTech((p) => ({
                        ...p,
                        adxMin: e.target.value ? Number(e.target.value) : null,
                      }))
                    }
                    className="w-full h-6 px-1 bg-nv-surface border border-nv-border rounded text-[10px] text-nv-ink"
                  >
                    <option value="">Any</option>
                    <option value="18">≥18</option>
                    <option value="20">≥20 Trend</option>
                    <option value="25">≥25 Strong</option>
                    <option value="30">≥30 Power</option>
                  </select>
                </label>

                <label className="space-y-0.5">
                  <span className="text-[11px] text-nv-ink-subtle">Vol vs 20D</span>
                  <select
                    value={tech.volRatioMin ?? ''}
                    onChange={(e) =>
                      setTech((p) => ({
                        ...p,
                        volRatioMin: e.target.value ? Number(e.target.value) : null,
                      }))
                    }
                    className="w-full h-6 px-1 bg-nv-surface border border-nv-border rounded text-[10px] text-nv-ink"
                  >
                    <option value="">Any</option>
                    <option value="1.2">≥1.2x</option>
                    <option value="1.5">≥1.5x Surge</option>
                    <option value="2">≥2.0x Spike</option>
                  </select>
                </label>
              </div>

              {/* Row 4: BB Squeeze, 52W High Proximity, Trend Regime */}
              <div className="grid grid-cols-3 gap-1">
                <label className="space-y-0.5">
                  <span className="text-[11px] text-nv-ink-subtle">BB Squeeze</span>
                  <select
                    value={tech.bbSqueezeMax ?? ''}
                    onChange={(e) =>
                      setTech((p) => ({
                        ...p,
                        bbSqueezeMax: e.target.value ? Number(e.target.value) : null,
                      }))
                    }
                    className="w-full h-6 px-1 bg-nv-surface border border-nv-border rounded text-[10px] text-nv-ink"
                  >
                    <option value="">Any</option>
                    <option value="20">≤20% Tight</option>
                    <option value="30">≤30% Coiled</option>
                    <option value="45">≤45% Calm</option>
                  </select>
                </label>

                <label className="space-y-0.5">
                  <span className="text-[11px] text-nv-ink-subtle">From 52W Hi</span>
                  <select
                    value={tech.pctFrom52wMax ?? ''}
                    onChange={(e) =>
                      setTech((p) => ({
                        ...p,
                        pctFrom52wMax: e.target.value ? Number(e.target.value) : null,
                      }))
                    }
                    className="w-full h-6 px-1 bg-nv-surface border border-nv-border rounded text-[10px] text-nv-ink"
                  >
                    <option value="">Any</option>
                    <option value="5">Within 5%</option>
                    <option value="10">Within 10%</option>
                    <option value="15">Within 15%</option>
                  </select>
                </label>

                <label className="space-y-0.5">
                  <span className="text-[11px] text-nv-ink-subtle">Regime</span>
                  <select
                    value={tech.trendRegime}
                    onChange={(e) =>
                      setTech((p) => ({
                        ...p,
                        trendRegime: e.target.value as TechFilterState['trendRegime'],
                      }))
                    }
                    className="w-full h-6 px-1 bg-nv-surface border border-nv-border rounded text-[10px] text-nv-ink"
                  >
                    <option value="ALL">Any</option>
                    <option value="STAGE 2 UPTREND">Stage 2</option>
                    <option value="BREAKOUT WATCH">Breakout</option>
                    <option value="PULLBACK IN UPTREND">Pullback</option>
                    <option value="BASE / SQUEEZE">Base</option>
                  </select>
                </label>
              </div>

              {/* Extra Institutional Oscillator & Flow Toggles */}
              <div className="flex flex-wrap gap-1">
                {(
                  [
                    { key: 'aboveVwap20', label: '>20D VWAP' },
                    { key: 'cmfPositive', label: 'CMF(20) > 0' },
                    { key: 'mfiHealthy', label: 'MFI 40–78' },
                    { key: 'cciBullish', label: 'CCI > 50' },
                    { key: 'stochBullish', label: 'Stoch K>D' },
                    { key: 'alpha1mPositive', label: '1M Alpha > Nifty' },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => setTech((p) => ({ ...p, [item.key]: !p[item.key] }))}
                    className={`px-1.5 py-0.5 rounded border text-[11px] cursor-pointer transition-colors ${
                      tech[item.key]
                        ? 'bg-nv-accent/18 text-nv-accent border-nv-accent/45 font-medium'
                        : 'bg-nv-surface text-nv-ink-muted border-nv-border hover:text-nv-ink'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>

              {/* Live Price-Action & Candlestick Patterns (Compact Dropdown) */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] uppercase tracking-wider text-nv-ink-subtle font-semibold">
                    Live Pattern Triggers
                  </span>
                  {tech.patterns.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setTech((p) => ({ ...p, patterns: [] }))}
                      className="text-[10.5px] text-nv-ink-muted hover:text-nv-ink cursor-pointer"
                    >
                      Clear ({tech.patterns.length})
                    </button>
                  )}
                </div>
                <select
                  value=""
                  onChange={(e) => {
                    const patId = e.target.value;
                    if (!patId) return;
                    setTech((p) => ({
                      ...p,
                      patterns: p.patterns.includes(patId)
                        ? p.patterns.filter((x) => x !== patId)
                        : [...p.patterns, patId],
                    }));
                  }}
                  aria-label="Select pattern trigger"
                  data-testid="chart-screener-pattern-select"
                  className="w-full h-7 px-2 rounded bg-nv-surface border border-nv-border text-[11px] text-nv-ink cursor-pointer"
                >
                  <option value="">
                    {tech.patterns.length === 0
                      ? 'All Patterns (Select to add filter...)'
                      : `Add / toggle pattern (${tech.patterns.length} active)...`}
                  </option>
                  {PATTERN_CHIPS.map((pat) => {
                    const active = tech.patterns.includes(pat.id);
                    return (
                      <option key={pat.id} value={pat.id}>
                        {active ? `✓ ${pat.label}` : pat.label}
                      </option>
                    );
                  })}
                </select>
                {tech.patterns.length > 0 && (
                  <div className="flex flex-wrap gap-1">
                    {tech.patterns.map((patId) => {
                      const label = PATTERN_CHIPS.find((c) => c.id === patId)?.label ?? patId;
                      return (
                        <button
                          key={patId}
                          type="button"
                          onClick={() =>
                            setTech((p) => ({
                              ...p,
                              patterns: p.patterns.filter((x) => x !== patId),
                            }))
                          }
                          className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[10.5px] bg-sky-500/20 text-nv-info border-sky-400/50 font-medium cursor-pointer"
                        >
                          <span>{label}</span>
                          <span aria-hidden="true">×</span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          )}

          {filterTab === 'COMBOS' && (
            <div className="space-y-2">
              <div className="space-y-1">
                <div className="flex items-center gap-1 text-[11px] uppercase tracking-wider text-nv-accent font-semibold">
                  <Sparkles className="w-3 h-3" />
                  Techno-Fundamental Combos
                </div>
                <div className="space-y-1">
                  {TECHNO_FUNDAMENTAL_COMBOS.map((combo) => {
                    const active = activeComboId === combo.id;
                    return (
                      <button
                        key={combo.id}
                        type="button"
                        title={combo.rationale}
                        onClick={() => handleApplyCombo(combo)}
                        className={`w-full text-left px-2 py-1.5 rounded border transition-colors cursor-pointer ${
                          active
                            ? combo.isRisk
                              ? 'bg-nv-negative/15 border-nv-negative/50 text-nv-negative'
                              : 'bg-nv-accent/15 border-nv-accent/50 text-nv-accent'
                            : 'bg-nv-surface border-nv-border text-nv-ink hover:border-nv-border-strong'
                        }`}
                      >
                        <div className="text-[10.5px] font-semibold truncate">{combo.name}</div>
                        <div className="text-[11px] font-mono text-nv-ink-subtle truncate">
                          {combo.badge}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="pt-1 border-t border-nv-border space-y-1.5">
                <div className="flex items-center justify-between gap-1">
                  <div className="text-[11px] uppercase tracking-wider text-nv-positive font-semibold">
                    {intradayPlaybooksOnly ? 'Bullish Intraday' : 'Bullish Desk Playbooks'}
                  </div>
                  <button
                    type="button"
                    onClick={() => setIntradayPlaybooksOnly((v) => !v)}
                    className={`px-1.5 py-0.5 rounded text-[11px] font-semibold border cursor-pointer transition-colors ${
                      intradayPlaybooksOnly
                        ? 'bg-amber-500/15 text-nv-warn border-amber-500/40'
                        : 'bg-nv-canvas text-nv-ink-muted border-nv-border hover:text-nv-ink'
                    }`}
                  >
                    Intraday ({STRATEGY_PLAYBOOKS.filter((p) => p.momentumHorizon === 'intraday').length})
                  </button>
                </div>
                <div className="space-y-0.5">
                  {STRATEGY_PLAYBOOKS.filter(
                    (pb) =>
                      pb.direction === 'BULLISH' &&
                      (!intradayPlaybooksOnly || pb.momentumHorizon === 'intraday')
                  ).map((pb) => {
                    const active = activePlaybookId === pb.id;
                    return (
                      <button
                        key={pb.id}
                        type="button"
                        title={pb.rationale}
                        onClick={() => {
                          setActiveComboId(null);
                          setActivePlaybookId(active ? null : pb.id);
                          setVgmState(createDefaultVgmFilterState());
                          setFund(DEFAULT_FUND_FILTERS);
                          setTech(DEFAULT_TECH_FILTERS);
                        }}
                        className={`w-full text-left px-2 py-1 rounded flex items-center justify-between gap-2 cursor-pointer ${
                          active
                            ? 'bg-nv-accent/15 text-nv-accent font-medium'
                            : 'bg-nv-surface hover:bg-nv-surface-hover text-nv-ink'
                        }`}
                      >
                        <span className="truncate text-[10.5px]">{pb.shortName}</span>
                        <span className="num text-[10px] text-nv-ink-subtle shrink-0">
                          {playbookCounts[pb.id] ?? 0}
                        </span>
                      </button>
                    );
                  })}
                </div>

                <div className="pt-1 border-t border-nv-negative/25 space-y-0.5">
                  <div className="text-[11px] uppercase tracking-wider text-nv-negative font-semibold">
                    {intradayPlaybooksOnly ? 'Bearish Intraday Shorts' : 'Bearish / Short Playbooks'}
                  </div>
                  {STRATEGY_PLAYBOOKS.filter(
                    (pb) =>
                      pb.direction === 'BEARISH' &&
                      (!intradayPlaybooksOnly || pb.momentumHorizon === 'intraday')
                  ).map((pb) => {
                    const active = activePlaybookId === pb.id;
                    return (
                      <button
                        key={pb.id}
                        type="button"
                        title={pb.rationale}
                        onClick={() => {
                          setActiveComboId(null);
                          setActivePlaybookId(active ? null : pb.id);
                          setVgmState(createDefaultVgmFilterState());
                          setFund(DEFAULT_FUND_FILTERS);
                          setTech(DEFAULT_TECH_FILTERS);
                        }}
                        className={`w-full text-left px-2 py-1 rounded flex items-center justify-between gap-2 cursor-pointer ${
                          active
                            ? 'bg-nv-negative/15 text-nv-negative font-medium'
                            : 'bg-nv-surface hover:bg-nv-negative/8 text-nv-ink'
                        }`}
                      >
                        <span className="truncate text-[10.5px]">↓ {pb.shortName}</span>
                        <span className="num text-[10px] text-nv-negative shrink-0">
                          {playbookCounts[pb.id] ?? 0}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Active Filter Chips Strip */}
      {activeChips.length > 0 && (
        <div className="px-2 py-1 border-b border-nv-border bg-nv-canvas/90 flex flex-wrap items-center gap-1 shrink-0">
          {activeChips.map((chip) => (
            <button
              key={chip.id}
              type="button"
              onClick={chip.clear}
              className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-nv-accent/12 border border-nv-accent/35 text-[11px] font-mono text-nv-accent hover:bg-nv-accent/20 cursor-pointer"
            >
              <span>{chip.label}</span>
              <X className="w-2.5 h-2.5" />
            </button>
          ))}
          <button
            type="button"
            onClick={handleResetAll}
            className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-nv-surface border border-nv-border text-[11px] text-nv-ink-muted hover:text-nv-ink cursor-pointer ml-auto"
          >
            <RotateCcw className="w-2.5 h-2.5" />
            Reset
          </button>
        </div>
      )}

      {/* Sortable Results Column Headers */}
      <div className="px-2 py-1 border-b border-nv-border bg-nv-canvas/60 flex items-center text-[11px] text-nv-ink-subtle shrink-0 select-none">
        <span className="flex-1 min-w-0 font-medium">Symbol</span>
        <button
          type="button"
          onClick={() => handleSort('CHG_PCT')}
          className="w-12 text-right font-medium hover:text-nv-ink cursor-pointer whitespace-nowrap"
        >
          Chg%{sortArrow('CHG_PCT')}
        </button>
        <button
          type="button"
          onClick={() => handleSort('TECH_SCORE')}
          className="w-11 text-center font-medium hover:text-nv-ink cursor-pointer whitespace-nowrap"
        >
          Tech{sortArrow('TECH_SCORE')}
        </button>
        <button
          type="button"
          onClick={() => handleSort('VGM')}
          className="w-14 text-right font-medium hover:text-nv-ink cursor-pointer whitespace-nowrap"
        >
          V/G/M{sortArrow('VGM')}
        </button>
        <button
          type="button"
          onClick={() => handleSort('RSI')}
          className="w-9 text-right font-medium hover:text-nv-ink cursor-pointer whitespace-nowrap"
        >
          RSI{sortArrow('RSI')}
        </button>
        {isWide && (
          <>
            <button
              type="button"
              onClick={() => handleSort('ADX')}
              className="w-9 text-right font-medium hover:text-nv-ink cursor-pointer whitespace-nowrap"
            >
              ADX{sortArrow('ADX')}
            </button>
            <button
              type="button"
              onClick={() => handleSort('VOL_RATIO')}
              className="w-10 text-right font-medium hover:text-nv-ink cursor-pointer whitespace-nowrap"
            >
              Vol×{sortArrow('VOL_RATIO')}
            </button>
            <button
              type="button"
              onClick={() => handleSort('DELIVERY')}
              className="w-10 text-right font-medium hover:text-nv-ink cursor-pointer whitespace-nowrap"
            >
              Del%{sortArrow('DELIVERY')}
            </button>
            <button
              type="button"
              onClick={() => handleSort('ALPHA1M')}
              className="w-11 text-right font-medium hover:text-nv-ink cursor-pointer whitespace-nowrap"
            >
              α1M{sortArrow('ALPHA1M')}
            </button>
          </>
        )}
      </div>

      {/* Screened Stocks Scrollable List */}
      <div className="flex-1 overflow-y-auto divide-y divide-nv-border/40">
        {exactMatches.length === 0 && nearMisses.length === 0 ? (
          <div className="p-4 text-center space-y-2 text-[11px] text-nv-ink-subtle">
            <div>
              {isScanning && hasAnyTechFilter
                ? `Scanning live daily indicators (${scanProgress.done}/${scanProgress.total})…`
                : 'No stocks match all active VGM & Technical rules.'}
            </div>
            {!isScanning && (
              <div className="flex items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowNearMisses(true)}
                  className="px-2 py-1 rounded bg-amber-500/15 border border-amber-500/40 text-nv-warn text-[10.5px] cursor-pointer"
                >
                  Show Near-Misses (±5)
                </button>
                <button
                  type="button"
                  onClick={handleResetAll}
                  className="px-2 py-1 rounded bg-nv-canvas border border-nv-border text-nv-ink text-[10.5px] cursor-pointer"
                >
                  Reset Filters
                </button>
              </div>
            )}
          </div>
        ) : (
          <>
            {exactMatches.map(({ stock, techRec, v, g, m }) => {
              const isSelected = activeSymbol.toUpperCase() === stock.ticker.toUpperCase();
              const badge = techRec ? ratingBadgeStyle(techRec.techRating) : null;
              const topPattern = techRec?.patterns[0];
              return (
                <div
                  key={stock.ticker}
                  onClick={() => onSelectSymbol(stock.ticker)}
                  className={`px-2 py-1.5 flex items-center text-[10.5px] cursor-pointer transition-colors ${
                    isSelected
                      ? 'bg-nv-accent/15 text-nv-ink'
                      : 'hover:bg-nv-surface-hover/70 text-nv-ink'
                  }`}
                >
                  <div className="flex-1 min-w-0 pr-1">
                    <div className="flex items-center gap-1">
                      <span className="font-semibold num truncate">{stock.ticker}</span>
                      {universe !== 'FNO' && isNiftyFnoTicker(stock.ticker) && (
                        <span className="text-[11px] font-mono px-1 rounded bg-nv-canvas border border-nv-border text-nv-ink-subtle leading-tight shrink-0">
                          F&amp;O
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-1 text-[11px] text-nv-ink-subtle num truncate">
                      <span>{formatInr(stock.cmp, 1)}</span>
                      {topPattern && (
                        <span className="text-nv-info font-mono truncate">
                          · {PATTERN_CHIPS.find((p) => p.id === topPattern)?.label ?? topPattern}
                        </span>
                      )}
                    </div>
                  </div>

                  <span
                    className={`w-12 text-right num font-medium ${
                      stock.change1dPct >= 0 ? 'text-nv-positive' : 'text-nv-negative'
                    }`}
                  >
                    {formatSignedPct(stock.change1dPct, 1)}
                  </span>

                  <span className="w-11 text-center">
                    {badge ? (
                      <span
                        title={`${techRec!.techRating} (Score ${techRec!.techScore}) · ST ${techRec!.supertrendDir} · MACD ${techRec!.macdState}`}
                        className={`inline-block px-1 py-0.2 rounded border text-[11px] font-mono font-semibold ${badge.cls}`}
                      >
                        {badge.short}
                      </span>
                    ) : (
                      <span className="text-[11px] text-nv-ink-subtle">…</span>
                    )}
                  </span>

                  <span
                    className="w-14 text-right num font-mono text-[11px] whitespace-nowrap"
                    title={`Value ${v} / Growth ${g} / Momentum ${m}`}
                  >
                    <span className="text-nv-info">{v}</span>/
                    <span className="text-nv-positive">{g}</span>/
                    <span className="text-nv-accent">{m}</span>
                  </span>

                  <span
                    className={`w-9 text-right num font-mono text-[10px] ${
                      techRec?.rsi14 !== null && techRec?.rsi14 !== undefined
                        ? techRec.rsi14 >= 70
                          ? 'text-nv-negative'
                          : techRec.rsi14 <= 35
                          ? 'text-nv-positive'
                          : 'text-nv-ink-2'
                        : 'text-nv-ink-subtle'
                    }`}
                  >
                    {techRec?.rsi14 !== null && techRec?.rsi14 !== undefined
                      ? Math.round(techRec.rsi14)
                      : '—'}
                  </span>

                  {isWide && (
                    <>
                      <span className="w-9 text-right num font-mono text-[10px] text-nv-ink-muted">
                        {techRec?.adx14 !== null && techRec?.adx14 !== undefined
                          ? Math.round(techRec.adx14)
                          : '—'}
                      </span>
                      <span
                        className={`w-10 text-right num font-mono text-[10px] ${
                          (techRec?.volRatio20d ?? 0) >= 1.5
                            ? 'text-nv-accent font-semibold'
                            : 'text-nv-ink-muted'
                        }`}
                      >
                        {techRec?.volRatio20d !== null && techRec?.volRatio20d !== undefined
                          ? `${techRec.volRatio20d.toFixed(1)}x`
                          : '—'}
                      </span>
                      <span className="w-10 text-right num font-mono text-[10px] text-nv-ink-muted">
                        {stock.deliveryPct > 0 ? `${Math.round(stock.deliveryPct)}%` : '—'}
                      </span>
                      <span
                        className={`w-11 text-right num font-mono text-[10px] ${
                          (techRec?.alpha1mVsNifty ?? 0) >= 0
                            ? 'text-nv-positive'
                            : 'text-nv-negative'
                        }`}
                      >
                        {techRec?.alpha1mVsNifty !== null && techRec?.alpha1mVsNifty !== undefined
                          ? `${techRec.alpha1mVsNifty >= 0 ? '+' : ''}${techRec.alpha1mVsNifty.toFixed(1)}`
                          : '—'}
                      </span>
                    </>
                  )}
                </div>
              );
            })}

            {/* Optional Near-Misses Section (±5 pts) */}
            {showNearMisses && nearMisses.length > 0 && (
              <>
                <div className="px-2 py-1 bg-amber-500/10 text-[11px] font-semibold uppercase tracking-wider text-nv-warn">
                  Near-Misses (±5 pts · {nearMisses.length})
                </div>
                {nearMisses.map(({ stock, techRec, diag }) => (
                  <div
                    key={`nm_${stock.ticker}`}
                    onClick={() => onSelectSymbol(stock.ticker)}
                    className="px-2 py-1.5 flex items-center justify-between gap-2 text-[10.5px] bg-amber-500/5 hover:bg-amber-500/12 cursor-pointer"
                  >
                    <div className="min-w-0">
                      <div className="font-semibold num text-nv-ink truncate">{stock.ticker}</div>
                      <div className="text-[11px] font-mono text-nv-warn truncate">
                        {diag.missedReasons.join(' · ')}
                      </div>
                    </div>
                    <div className="text-right shrink-0 num text-[10px]">
                      <div
                        className={
                          stock.change1dPct >= 0 ? 'text-nv-positive' : 'text-nv-negative'
                        }
                      >
                        {formatSignedPct(stock.change1dPct, 1)}
                      </div>
                      <div className="text-[11px] text-nv-ink-subtle">
                        RSI {techRec?.rsi14 !== null && techRec?.rsi14 !== undefined ? Math.round(techRec.rsi14) : '—'}
                      </div>
                    </div>
                  </div>
                ))}
              </>
            )}
          </>
        )}
      </div>
    </div>
  );
};
