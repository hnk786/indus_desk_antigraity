import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  BarChart3,
  CandlestickChart,
  CheckCircle2,
  GitCompare,
  Layers,
  Loader2,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Scale,
  Sliders,
  Trash2,
  TrendingUp,
} from 'lucide-react';
import {
  Area,
  AreaChart,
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
import {
  adjustVgmWeight,
  computeWeightedVgmScore,
  DEFAULT_VGM_WEIGHTS,
  extractStockVgmFactors,
  isDefaultVgmWeights,
  percentileToGrade,
} from '../../../server/engines/vgmEngine';
import {
  deleteUserVgmBasket,
  loadUserVgmBaskets,
  saveUserVgmBasket,
} from '../../lib/firestoreRepo';
import type {
  Grade,
  StockRecord,
  VgmBasketCompareResponse,
  VgmBasketConstituent,
  VgmBasketCostMode,
  VgmBasketGradeRule,
  VgmBasketHorizon,
  VgmBasketPerformanceResponse,
  VgmBasketRebalanceMode,
  VgmBasketRecord,
  VgmBasketWeightMode,
  VgmWeights,
} from '../../types/market';
import { formatInr, formatSignedPct } from '../../utils/analytics';
import { getDisplaySector } from '../../utils/stockDisplay';
import { GradeBadge, SectorBadge } from '../ui/Badges';

interface VgmBasketsPanelProps {
  stocks: StockRecord[];
  nifty50Level: number;
  userEmail: string | null;
  onInspectStock: (ticker: string) => void;
  onOpenChart?: (ticker: string) => void;
}

type AnalyticsTab = 'HISTORICAL' | 'FORWARD' | 'COMPARE';
type HistoricalChartMode = 'EQUITY' | 'ALPHA' | 'RS';

interface BasketPreset {
  id: string;
  name: string;
  shortLabel: string;
  description: string;
  gradeRule: VgmBasketGradeRule;
  topN: number;
  weightMode: VgmBasketWeightMode;
  sectorCapPct: number | null;
  cleanForensicsOnly: boolean;
  above200DmaOnly: boolean;
  sortByMcap?: boolean;
  vgmWeights: VgmWeights;
}

const LOCAL_STORAGE_KEY = 'nv_vgm_baskets_v1';

const BASKET_PRESETS: BasketPreset[] = [
  {
    id: 'top15_grade_a_eq',
    name: 'Top 15 Grade A (Equal Weight)',
    shortLabel: 'Top 15 Grade A · 1/N',
    description: 'Uniform 33.3% VGM leaders (Grade A), equal-weighted across top 15 scores.',
    gradeRule: 'A',
    topN: 15,
    weightMode: 'EQUAL',
    sectorCapPct: null,
    cleanForensicsOnly: false,
    above200DmaOnly: false,
    vgmWeights: { ...DEFAULT_VGM_WEIGHTS },
  },
  {
    id: 'sector_capped_grade_a',
    name: 'Sector-Capped Grade A (Max 25%)',
    shortLabel: 'Sector-Capped A (25%)',
    description: 'Uniform 33.3% Grade A leaders with a strict 25% max single-sector cap.',
    gradeRule: 'A',
    topN: 15,
    weightMode: 'EQUAL',
    sectorCapPct: 25,
    cleanForensicsOnly: false,
    above200DmaOnly: false,
    vgmWeights: { ...DEFAULT_VGM_WEIGHTS },
  },
  {
    id: 'core_ab_vgm_wtd',
    name: 'Core Quality A+B (VGM-Weighted)',
    shortLabel: 'Top 20 A+B · VGM Wtd',
    description: 'Top 20 Grade A & B compounders tilted proportionally by composite VGM score.',
    gradeRule: 'AB',
    topN: 20,
    weightMode: 'VGM_SCORE',
    sectorCapPct: 30,
    cleanForensicsOnly: false,
    above200DmaOnly: false,
    vgmWeights: { ...DEFAULT_VGM_WEIGHTS },
  },
  {
    id: 'clean_forensics_200dma',
    name: 'Clean Forensics + >200-DMA (Grade A)',
    shortLabel: 'Clean Grade A >200DMA',
    description: 'Grade A stocks with zero critical forensic flags trading above their 200-DMA.',
    gradeRule: 'A',
    topN: 15,
    weightMode: 'EQUAL',
    sectorCapPct: null,
    cleanForensicsOnly: true,
    above200DmaOnly: true,
    vgmWeights: { ...DEFAULT_VGM_WEIGHTS },
  },
  {
    id: 'largecap_mcap_wtd',
    name: 'Large-Cap Grade A (Mkt-Cap Wtd)',
    shortLabel: 'Large-Cap A · MCap Wtd',
    description: 'Top 12 largest Grade A leaders weighted by market cap (15% single-stock cap).',
    gradeRule: 'A',
    topN: 12,
    weightMode: 'MARKET_CAP',
    sectorCapPct: null,
    cleanForensicsOnly: false,
    above200DmaOnly: false,
    sortByMcap: true,
    vgmWeights: { ...DEFAULT_VGM_WEIGHTS },
  },
  {
    id: 'value_tilted_custom',
    name: 'Value-Tilted VGM (60/25/15 Custom)',
    shortLabel: 'Value Tilt (60/25/15)',
    description: 'Custom VGM factor tilt (60% Value / 25% Growth / 15% Momentum), equal weight.',
    gradeRule: 'A',
    topN: 15,
    weightMode: 'EQUAL',
    sectorCapPct: null,
    cleanForensicsOnly: false,
    above200DmaOnly: false,
    vgmWeights: { value: 60, growth: 25, momentum: 15 },
  },
];

const HORIZONS: VgmBasketHorizon[] = ['1M', '3M', '6M', '1Y', '3Y'];

function round2(val: number): number {
  return Math.round(val * 100) / 100;
}

function isStockCleanForensics(stock: StockRecord): boolean {
  const redFlags = stock.forensicProfile?.activeRedFlags ?? [];
  const criticalCount = redFlags.filter((f) => f.severity === 'CRITICAL').length;
  const beneishBad = stock.forensicProfile?.beneish?.zone === 'HIGH RISK';
  return criticalCount === 0 && !beneishBad;
}

/**
 * Evaluates effective VGM composite score & quintile grade for every stock under
 * either the uniform 33.3% standard or user-customized VGM weights.
 */
function buildEffectiveVgmLookup(
  stocks: StockRecord[],
  weights: VgmWeights
): Map<string, { score: number; grade: Grade; composite: number }> {
  const custom = !isDefaultVgmWeights(weights);
  if (!custom) {
    const map = new Map<string, { score: number; grade: Grade; composite: number }>();
    for (const s of stocks) {
      const f = extractStockVgmFactors(s);
      map.set(s.ticker, {
        score: s.vgmScore,
        grade: s.vgmGrade,
        composite: f.compositeVgm ?? s.vgmScore,
      });
    }
    return map;
  }

  const scored = stocks.map((s) => {
    const f = extractStockVgmFactors(s);
    const wScore = computeWeightedVgmScore(f, weights) ?? s.vgmScore;
    return { ticker: s.ticker, wScore };
  });

  const sorted = [...scored].sort((a, b) => a.wScore - b.wScore);
  const total = Math.max(1, sorted.length);
  const map = new Map<string, { score: number; grade: Grade; composite: number }>();
  sorted.forEach((item, idx) => {
    const pct = total === 1 ? 100 : (idx / (total - 1)) * 100;
    map.set(item.ticker, {
      score: Math.round(item.wScore),
      grade: percentileToGrade(pct),
      composite: Number(item.wScore.toFixed(1)),
    });
  });
  return map;
}

function matchesGradeRule(grade: Grade, rule: VgmBasketGradeRule): boolean {
  if (rule === 'ALL') return true;
  if (rule === 'AB') return grade === 'A' || grade === 'B';
  return grade === rule;
}

function computeConstituentWeights(
  selected: StockRecord[],
  mode: VgmBasketWeightMode,
  vgmLookup: Map<string, { score: number; grade: Grade; composite: number }>
): number[] {
  const n = selected.length;
  if (n === 0) return [];
  if (mode === 'EQUAL' || mode === 'CUSTOM') {
    const base = round2(100 / n);
    const weights = Array(n).fill(base);
    const diff = round2(100 - weights.reduce((a, b) => a + b, 0));
    weights[0] = round2(weights[0] + diff);
    return weights;
  }

  if (mode === 'VGM_SCORE') {
    const raw = selected.map((s) => Math.max(10, vgmLookup.get(s.ticker)?.composite ?? s.vgmScore));
    const total = raw.reduce((a, b) => a + b, 0);
    const weights = raw.map((r) => round2((r / total) * 100));
    const diff = round2(100 - weights.reduce((a, b) => a + b, 0));
    weights[0] = round2(weights[0] + diff);
    return weights;
  }

  // MARKET_CAP with 15% single-stock cap iteratively redistributed (if n >= 7)
  const raw = selected.map((s) => Math.max(500, s.marketCapCr || 1000));
  const totalRaw = raw.reduce((a, b) => a + b, 0);
  let w = raw.map((r) => (r / totalRaw) * 100);
  const cap = n >= 7 ? 15 : 100;
  for (let iter = 0; iter < 6; iter++) {
    let excess = 0;
    let uncappedSum = 0;
    for (let i = 0; i < w.length; i++) {
      if (w[i] > cap) {
        excess += w[i] - cap;
        w[i] = cap;
      } else {
        uncappedSum += w[i];
      }
    }
    if (excess <= 0.001 || uncappedSum <= 0) break;
    for (let i = 0; i < w.length; i++) {
      if (w[i] < cap) {
        w[i] += excess * (w[i] / uncappedSum);
      }
    }
  }
  const rounded = w.map(round2);
  const diff = round2(100 - rounded.reduce((a, b) => a + b, 0));
  rounded[0] = round2(rounded[0] + diff);
  return rounded;
}

function buildConstituentsFromRule(params: {
  stocks: StockRecord[];
  gradeRule: VgmBasketGradeRule;
  topN: number;
  sectorFilter: string;
  sectorCapPct: number | null;
  cleanForensicsOnly: boolean;
  above200DmaOnly: boolean;
  weightMode: VgmBasketWeightMode;
  vgmWeights: VgmWeights;
  sortByMcap?: boolean;
}): VgmBasketConstituent[] {
  const {
    stocks,
    gradeRule,
    topN,
    sectorFilter,
    sectorCapPct,
    cleanForensicsOnly,
    above200DmaOnly,
    weightMode,
    vgmWeights,
    sortByMcap,
  } = params;

  const vgmLookup = buildEffectiveVgmLookup(stocks, vgmWeights);
  const targetCount = Math.max(1, Math.min(30, topN));

  let eligible = stocks.filter((s) => {
    const eff = vgmLookup.get(s.ticker);
    if (!eff || !matchesGradeRule(eff.grade, gradeRule)) return false;
    if (sectorFilter !== 'ALL' && getDisplaySector(s) !== sectorFilter) return false;
    if (cleanForensicsOnly && !isStockCleanForensics(s)) return false;
    if (above200DmaOnly && !s.above200Dma) return false;
    if (!Number.isFinite(s.cmp) || s.cmp <= 0) return false;
    return true;
  });

  eligible.sort((a, b) => {
    if (sortByMcap) {
      return b.marketCapCr - a.marketCapCr;
    }
    const ea = vgmLookup.get(a.ticker)?.composite ?? 0;
    const eb = vgmLookup.get(b.ticker)?.composite ?? 0;
    if (eb !== ea) return eb - ea;
    return b.marketCapCr - a.marketCapCr;
  });

  // Apply sector count cap when sectorCapPct is configured
  let selected: StockRecord[] = [];
  if (sectorCapPct && sectorCapPct < 100) {
    const maxPerSector = Math.max(1, Math.floor((targetCount * sectorCapPct) / 100));
    const sectorCounts = new Map<string, number>();
    for (const s of eligible) {
      if (selected.length >= targetCount) break;
      const sec = getDisplaySector(s);
      const count = sectorCounts.get(sec) ?? 0;
      if (count < maxPerSector) {
        selected.push(s);
        sectorCounts.set(sec, count + 1);
      }
    }
  } else {
    selected = eligible.slice(0, targetCount);
  }

  const weights = computeConstituentWeights(selected, weightMode, vgmLookup);
  return selected.map((s, idx) => {
    const eff = vgmLookup.get(s.ticker);
    return {
      ticker: s.ticker,
      companyName: s.name,
      sector: getDisplaySector(s),
      weightPct: weights[idx] ?? round2(100 / selected.length),
      entryPrice: s.cmp,
      entryVgmGrade: eff?.grade ?? s.vgmGrade,
      entryVgmScore: eff?.score ?? s.vgmScore,
      entryCompositeVgm: eff?.composite ?? s.vgmScore,
    };
  });
}

function loadLocalBaskets(): VgmBasketRecord[] {
  try {
    const raw = localStorage.getItem(LOCAL_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveLocalBaskets(baskets: VgmBasketRecord[]) {
  try {
    localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(baskets.slice(0, 25)));
  } catch {
    // ignore quota errors
  }
}

function computeForwardSnapshot(
  basket: VgmBasketRecord,
  stockMap: Map<string, StockRecord>,
  liveNifty50: number
) {
  let grossReturnPct = 0;
  let totalWeight = 0;
  let driftedCount = 0;

  const rows = basket.constituents.map((c) => {
    const live = stockMap.get(c.ticker);
    const livePrice = live?.cmp && live.cmp > 0 ? live.cmp : c.entryPrice;
    const stockRetPct = c.entryPrice > 0 ? ((livePrice - c.entryPrice) / c.entryPrice) * 100 : 0;
    const liveGrade = live?.vgmGrade ?? c.entryVgmGrade;
    const isDrifted = liveGrade !== c.entryVgmGrade;
    if (isDrifted) driftedCount += 1;

    totalWeight += c.weightPct;
    return {
      ...c,
      livePrice,
      stockRetPct: round2(stockRetPct),
      liveVgmGrade: liveGrade,
      liveVgmScore: live?.vgmScore ?? c.entryVgmScore,
      isDrifted,
      contributionPct: 0,
    };
  });

  const denom = totalWeight > 0 ? totalWeight : 100;
  for (const r of rows) {
    const normW = r.weightPct / denom;
    r.contributionPct = round2(normW * r.stockRetPct);
    grossReturnPct += normW * r.stockRetPct;
  }

  const niftyRetPct =
    basket.entryNifty50 > 0 ? ((liveNifty50 - basket.entryNifty50) / basket.entryNifty50) * 100 : 0;

  const costDragPct =
    basket.costMode === 'NET_NSE_25BPS'
      ? round2((basket.cumulativeRealizedCostPct || 0) + 0.25)
      : 0;
  const effectiveBasketReturnPct = round2(grossReturnPct - costDragPct);
  const activeAlphaPct = round2(effectiveBasketReturnPct - niftyRetPct);

  const createdMs = Date.parse(basket.createdAtIso);
  const daysTracked = Number.isFinite(createdMs)
    ? Math.max(0, Math.floor((Date.now() - createdMs) / 86400000))
    : 0;

  return {
    rows,
    grossReturnPct: round2(grossReturnPct),
    costDragPct,
    effectiveBasketReturnPct,
    niftyReturnPct: round2(niftyRetPct),
    activeAlphaPct,
    driftedCount,
    daysTracked,
  };
}

export const VgmBasketsPanel: React.FC<VgmBasketsPanelProps> = ({
  stocks,
  nifty50Level,
  userEmail,
  onInspectStock,
  onOpenChart,
}) => {
  const stockMap = useMemo(() => new Map(stocks.map((s) => [s.ticker, s])), [stocks]);
  const allSectors = useMemo(
    () => Array.from(new Set(stocks.map((s) => getDisplaySector(s)))).sort(),
    [stocks]
  );

  // Saved baskets (Firestore + localStorage)
  const [savedBaskets, setSavedBaskets] = useState<VgmBasketRecord[]>(() => loadLocalBaskets());
  const [activeSavedId, setActiveSavedId] = useState<string | null>(null);
  const [isSavingBasket, setIsSavingBasket] = useState(false);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);

  // Active workspace builder state
  const [activePresetId, setActivePresetId] = useState<string>('top15_grade_a_eq');
  const [basketName, setBasketName] = useState<string>(BASKET_PRESETS[0].name);
  const [basketDesc, setBasketDesc] = useState<string>(BASKET_PRESETS[0].description);
  const [gradeRule, setGradeRule] = useState<VgmBasketGradeRule>('A');
  const [topN, setTopN] = useState<number>(15);
  const [sectorFilter, setSectorFilter] = useState<string>('ALL');
  const [sectorCapPct, setSectorCapPct] = useState<number | null>(null);
  const [cleanForensicsOnly, setCleanForensicsOnly] = useState<boolean>(false);
  const [above200DmaOnly, setAbove200DmaOnly] = useState<boolean>(false);
  const [weightMode, setWeightMode] = useState<VgmBasketWeightMode>('EQUAL');
  const [rebalanceMode, setRebalanceMode] = useState<VgmBasketRebalanceMode>('BUY_AND_HOLD');
  const [costMode, setCostMode] = useState<VgmBasketCostMode>('GROSS');
  const [vgmWeights, setVgmWeights] = useState<VgmWeights>({ ...DEFAULT_VGM_WEIGHTS });
  const [showCustomVgmControls, setShowCustomVgmControls] = useState<boolean>(false);
  const [constituents, setConstituents] = useState<VgmBasketConstituent[]>([]);

  // Manual constituent editor controls
  const [tickerSearch, setTickerSearch] = useState<string>('');
  const [selectedAddTicker, setSelectedAddTicker] = useState<string>('');

  // Analytics view state
  const [analyticsTab, setAnalyticsTab] = useState<AnalyticsTab>('HISTORICAL');
  const [horizon, setHorizon] = useState<VgmBasketHorizon>('1Y');
  const [chartMode, setChartMode] = useState<HistoricalChartMode>('EQUITY');
  const [perfData, setPerfData] = useState<VgmBasketPerformanceResponse | null>(null);
  const [perfLoading, setPerfLoading] = useState<boolean>(false);
  const [perfError, setPerfError] = useState<string | null>(null);

  // Compare state
  const [compareData, setCompareData] = useState<VgmBasketCompareResponse | null>(null);
  const [compareLoading, setCompareLoading] = useState<boolean>(false);
  const [compareError, setCompareError] = useState<string | null>(null);
  const [compareMode, setCompareMode] = useState<'QUINTILE_PROOF' | 'SAVED_BASKETS'>(
    'QUINTILE_PROOF'
  );

  const initializedRef = useRef(false);

  // Initialize default preset once stocks arrive
  useEffect(() => {
    if (stocks.length === 0 || initializedRef.current) return;
    initializedRef.current = true;
    const preset = BASKET_PRESETS[0];
    setConstituents(
      buildConstituentsFromRule({
        stocks,
        gradeRule: preset.gradeRule,
        topN: preset.topN,
        sectorFilter: 'ALL',
        sectorCapPct: preset.sectorCapPct,
        cleanForensicsOnly: preset.cleanForensicsOnly,
        above200DmaOnly: preset.above200DmaOnly,
        weightMode: preset.weightMode,
        vgmWeights: preset.vgmWeights,
      })
    );
  }, [stocks]);

  // Load saved baskets from Firestore when signed in
  useEffect(() => {
    let cancelled = false;
    if (!userEmail) return;
    void loadUserVgmBaskets()
      .then((remote) => {
        if (cancelled) return;
        if (remote.length > 0) {
          setSavedBaskets((prev) => {
            const byId = new Map<string, VgmBasketRecord>();
            for (const item of prev) byId.set(item.id, item);
            for (const item of remote) byId.set(item.id, item);
            const merged = Array.from(byId.values()).sort((a, b) =>
              b.updatedAtIso.localeCompare(a.updatedAtIso)
            );
            saveLocalBaskets(merged);
            return merged;
          });
        }
      })
      .catch(() => {
        // Fallback to localStorage silently
      });
    return () => {
      cancelled = true;
    };
  }, [userEmail]);

  const isCustomVgm = !isDefaultVgmWeights(vgmWeights);
  const vgmLookup = useMemo(
    () => buildEffectiveVgmLookup(stocks, vgmWeights),
    [stocks, vgmWeights]
  );

  const activeSavedBasket = useMemo(
    () => savedBaskets.find((b) => b.id === activeSavedId) ?? null,
    [savedBaskets, activeSavedId]
  );

  const totalWeightPct = useMemo(
    () => round2(constituents.reduce((sum, c) => sum + c.weightPct, 0)),
    [constituents]
  );

  // Fetch real historical performance vs Nifty 50 whenever constituents/options change
  const constituentsKey = useMemo(
    () =>
      constituents
        .map((c) => `${c.ticker}:${c.weightPct.toFixed(2)}`)
        .join(','),
    [constituents]
  );

  useEffect(() => {
    if (constituents.length === 0) {
      setPerfData(null);
      return;
    }

    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setPerfLoading(true);
      setPerfError(null);
      try {
        const resp = await fetch('/api/baskets/performance', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            constituents: constituents.map((c) => ({
              ticker: c.ticker,
              weightPct: c.weightPct,
            })),
            horizon,
            costMode,
            rebalanceMode,
          }),
        });
        const data = await resp.json();
        if (!resp.ok) {
          throw new Error(data?.error || 'Failed to compute live basket performance.');
        }
        setPerfData(data as VgmBasketPerformanceResponse);
      } catch (err) {
        if ((err as Error).name !== 'AbortError') {
          setPerfError(
            err instanceof Error ? err.message : 'Unable to fetch historical prices vs. Nifty 50.'
          );
        }
      } finally {
        setPerfLoading(false);
      }
    }, 180);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [constituentsKey, horizon, costMode, rebalanceMode]);

  // Preset selection handler
  const handleSelectPreset = useCallback(
    (preset: BasketPreset) => {
      setActiveSavedId(null);
      setActivePresetId(preset.id);
      setBasketName(preset.name);
      setBasketDesc(preset.description);
      setGradeRule(preset.gradeRule);
      setTopN(preset.topN);
      setSectorFilter('ALL');
      setSectorCapPct(preset.sectorCapPct);
      setCleanForensicsOnly(preset.cleanForensicsOnly);
      setAbove200DmaOnly(preset.above200DmaOnly);
      setWeightMode(preset.weightMode);
      setVgmWeights({ ...preset.vgmWeights });
      setShowCustomVgmControls(!isDefaultVgmWeights(preset.vgmWeights));

      const next = buildConstituentsFromRule({
        stocks,
        gradeRule: preset.gradeRule,
        topN: preset.topN,
        sectorFilter: 'ALL',
        sectorCapPct: preset.sectorCapPct,
        cleanForensicsOnly: preset.cleanForensicsOnly,
        above200DmaOnly: preset.above200DmaOnly,
        weightMode: preset.weightMode,
        vgmWeights: preset.vgmWeights,
        sortByMcap: preset.sortByMcap,
      });
      setConstituents(next);
      setStatusNotice(`Loaded preset "${preset.name}" (${next.length} stocks).`);
    },
    [stocks]
  );

  // Re-run current rule against Nifty 500
  const handleApplyRule = () => {
    const next = buildConstituentsFromRule({
      stocks,
      gradeRule,
      topN,
      sectorFilter,
      sectorCapPct,
      cleanForensicsOnly,
      above200DmaOnly,
      weightMode: weightMode === 'CUSTOM' ? 'EQUAL' : weightMode,
      vgmWeights,
    });
    if (next.length === 0) {
      setStatusNotice('No stocks matched the current filter rule. Try relaxing sector or 200-DMA filters.');
      return;
    }
    setActivePresetId('custom');
    setConstituents(next);
    setStatusNotice(`Applied VGM rule: ${next.length} stocks selected from Nifty 500.`);
  };

  // Switch weighting scheme on existing constituents
  const handleChangeWeightMode = (nextMode: VgmBasketWeightMode) => {
    setWeightMode(nextMode);
    if (nextMode === 'CUSTOM' || constituents.length === 0) return;
    const matchedStocks = constituents
      .map((c) => stockMap.get(c.ticker))
      .filter((s): s is StockRecord => Boolean(s));
    if (matchedStocks.length !== constituents.length) {
      const eq = round2(100 / constituents.length);
      setConstituents((prev) => prev.map((c) => ({ ...c, weightPct: eq })));
      return;
    }
    const weights = computeConstituentWeights(matchedStocks, nextMode, vgmLookup);
    setConstituents((prev) =>
      prev.map((c, idx) => ({ ...c, weightPct: weights[idx] ?? c.weightPct }))
    );
  };

  const handleEditWeight = (ticker: string, rawVal: string) => {
    const parsed = parseFloat(rawVal);
    setWeightMode('CUSTOM');
    setConstituents((prev) =>
      prev.map((c) =>
        c.ticker === ticker
          ? { ...c, weightPct: Number.isFinite(parsed) && parsed >= 0 ? parsed : 0 }
          : c
      )
    );
  };

  const handleNormalizeWeights = () => {
    const sum = constituents.reduce((acc, c) => acc + Math.max(0, c.weightPct), 0);
    if (sum <= 0 || constituents.length === 0) return;
    const normalized = constituents.map((c) => ({
      ...c,
      weightPct: round2((Math.max(0, c.weightPct) / sum) * 100),
    }));
    const diff = round2(100 - normalized.reduce((acc, c) => acc + c.weightPct, 0));
    normalized[0].weightPct = round2(normalized[0].weightPct + diff);
    setConstituents(normalized);
  };

  const handleAddTicker = () => {
    const ticker = selectedAddTicker.trim().toUpperCase();
    if (!ticker) return;
    if (constituents.length >= 30) {
      setStatusNotice('Maximum 30 constituents per VGM basket.');
      return;
    }
    if (constituents.some((c) => c.ticker === ticker)) return;
    const s = stockMap.get(ticker);
    if (!s) return;

    const eff = vgmLookup.get(s.ticker);
    const nextList: VgmBasketConstituent[] = [
      ...constituents,
      {
        ticker: s.ticker,
        companyName: s.name,
        sector: getDisplaySector(s),
        weightPct: round2(100 / (constituents.length + 1)),
        entryPrice: s.cmp,
        entryVgmGrade: eff?.grade ?? s.vgmGrade,
        entryVgmScore: eff?.score ?? s.vgmScore,
        entryCompositeVgm: eff?.composite ?? s.vgmScore,
      },
    ];

    if (weightMode !== 'CUSTOM') {
      const matched = nextList
        .map((c) => stockMap.get(c.ticker))
        .filter((x): x is StockRecord => Boolean(x));
      const weights = computeConstituentWeights(matched, weightMode, vgmLookup);
      setConstituents(nextList.map((c, i) => ({ ...c, weightPct: weights[i] ?? c.weightPct })));
    } else {
      setConstituents(nextList);
    }
    setSelectedAddTicker('');
    setTickerSearch('');
  };

  const handleRemoveTicker = (ticker: string) => {
    if (constituents.length <= 1) {
      setStatusNotice('Basket must keep at least 1 constituent.');
      return;
    }
    const nextList = constituents.filter((c) => c.ticker !== ticker);
    if (weightMode !== 'CUSTOM') {
      const matched = nextList
        .map((c) => stockMap.get(c.ticker))
        .filter((x): x is StockRecord => Boolean(x));
      const weights = computeConstituentWeights(matched, weightMode, vgmLookup);
      setConstituents(nextList.map((c, i) => ({ ...c, weightPct: weights[i] ?? c.weightPct })));
    } else {
      setConstituents(nextList);
    }
  };

  // Save or Update Basket Snapshot (for Live Forward Tracking)
  const handleSaveBasket = async () => {
    if (constituents.length === 0) return;
    setIsSavingBasket(true);
    setStatusNotice(null);

    // Ensure weights sum to 100 before persisting
    const sum = constituents.reduce((acc, c) => acc + Math.max(0, c.weightPct), 0);
    const cleanConstituents =
      sum > 0 && Math.abs(sum - 100) > 0.05
        ? constituents.map((c) => ({
            ...c,
            weightPct: round2((Math.max(0, c.weightPct) / sum) * 100),
          }))
        : constituents;

    const nowIso = new Date().toISOString();
    const existing = activeSavedBasket;
    const id = existing
      ? existing.id
      : `vgm_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;

    // Lock live entry CMP for newly created baskets; preserve inception CMP for retained holdings
    const existingConstituentMap = new Map(
      (existing?.constituents ?? []).map((c) => [c.ticker, c])
    );

    const snapshotConstituents: VgmBasketConstituent[] = cleanConstituents.map((c) => {
      const prev = existingConstituentMap.get(c.ticker);
      const live = stockMap.get(c.ticker);
      const eff = vgmLookup.get(c.ticker);
      if (prev) {
        return { ...prev, weightPct: c.weightPct };
      }
      return {
        ticker: c.ticker,
        companyName: live?.name ?? c.companyName,
        sector: live ? getDisplaySector(live) : c.sector,
        weightPct: c.weightPct,
        entryPrice: live?.cmp && live.cmp > 0 ? live.cmp : c.entryPrice,
        entryVgmGrade: eff?.grade ?? live?.vgmGrade ?? c.entryVgmGrade,
        entryVgmScore: eff?.score ?? live?.vgmScore ?? c.entryVgmScore,
        entryCompositeVgm: eff?.composite ?? live?.vgmScore ?? c.entryCompositeVgm,
      };
    });

    const record: VgmBasketRecord = {
      id,
      name: basketName.trim() || 'Custom VGM Basket',
      description: basketDesc.trim(),
      presetId: activePresetId !== 'custom' ? activePresetId : undefined,
      gradeRule,
      weightMode,
      costMode,
      rebalanceMode,
      sectorCapPct,
      vgmWeights: { ...vgmWeights },
      isCustomVgmWeights: isCustomVgm,
      benchmark: 'NIFTY 50',
      createdAtIso: existing ? existing.createdAtIso : nowIso,
      updatedAtIso: nowIso,
      entryNifty50: existing ? existing.entryNifty50 : nifty50Level > 0 ? nifty50Level : 24500,
      cumulativeRealizedCostPct: existing ? existing.cumulativeRealizedCostPct : 0,
      constituents: snapshotConstituents,
      rebalanceLog: existing ? existing.rebalanceLog : [],
    };

    try {
      const res = await saveUserVgmBasket(record);
      setSavedBaskets((prev) => {
        const next = [record, ...prev.filter((b) => b.id !== record.id)];
        saveLocalBaskets(next);
        return next;
      });
      setActiveSavedId(record.id);
      setConstituents(snapshotConstituents);
      setStatusNotice(
        res.persisted
          ? `Saved "${record.name}" to Firestore · Forward Tracking active from Nifty 50 @ ${record.entryNifty50.toLocaleString('en-IN')}.`
          : `${res.reason ?? 'Saved locally.'} Forward Tracking active.`
      );
    } catch (err) {
      // Still persist locally so user never loses work
      setSavedBaskets((prev) => {
        const next = [record, ...prev.filter((b) => b.id !== record.id)];
        saveLocalBaskets(next);
        return next;
      });
      setActiveSavedId(record.id);
      setStatusNotice(
        `Saved locally (cloud sync note: ${err instanceof Error ? err.message : 'offline'}).`
      );
    } finally {
      setIsSavingBasket(false);
    }
  };

  const handleLoadSavedBasket = (basket: VgmBasketRecord) => {
    setActiveSavedId(basket.id);
    setActivePresetId(basket.presetId ?? 'custom');
    setBasketName(basket.name);
    setBasketDesc(basket.description);
    setGradeRule(basket.gradeRule);
    setTopN(basket.constituents.length);
    setSectorFilter('ALL');
    setSectorCapPct(basket.sectorCapPct);
    setWeightMode(basket.weightMode);
    setCostMode(basket.costMode);
    setRebalanceMode(basket.rebalanceMode);
    setVgmWeights({ ...basket.vgmWeights });
    setShowCustomVgmControls(basket.isCustomVgmWeights);
    setConstituents(basket.constituents);
    setStatusNotice(`Loaded saved basket "${basket.name}" (created ${basket.createdAtIso.slice(0, 10)}).`);
  };

  const handleDeleteSavedBasket = async (basketId: string) => {
    setSavedBaskets((prev) => {
      const next = prev.filter((b) => b.id !== basketId);
      saveLocalBaskets(next);
      return next;
    });
    if (activeSavedId === basketId) {
      setActiveSavedId(null);
    }
    try {
      await deleteUserVgmBasket(basketId);
    } catch {
      // already removed locally
    }
  };

  // Forward Tracking 1-Click Rebalance to Current VGM Rule
  const handleForwardRebalance = async () => {
    if (!activeSavedBasket) return;
    setIsSavingBasket(true);
    try {
      const freshConstituents = buildConstituentsFromRule({
        stocks,
        gradeRule: activeSavedBasket.gradeRule,
        topN: activeSavedBasket.constituents.length,
        sectorFilter: 'ALL',
        sectorCapPct: activeSavedBasket.sectorCapPct,
        cleanForensicsOnly,
        above200DmaOnly,
        weightMode:
          activeSavedBasket.weightMode === 'CUSTOM' ? 'EQUAL' : activeSavedBasket.weightMode,
        vgmWeights: activeSavedBasket.vgmWeights,
      });

      const oldMap = new Map(activeSavedBasket.constituents.map((c) => [c.ticker, c.weightPct]));
      const newMap = new Map(freshConstituents.map((c) => [c.ticker, c.weightPct]));
      const allTickers = new Set([...oldMap.keys(), ...newMap.keys()]);

      let absDeltaSum = 0;
      const addedTickers: string[] = [];
      const removedTickers: string[] = [];
      for (const t of allTickers) {
        const oldW = oldMap.get(t) ?? 0;
        const newW = newMap.get(t) ?? 0;
        absDeltaSum += Math.abs(newW - oldW);
        if (oldW === 0 && newW > 0) addedTickers.push(t);
        if (oldW > 0 && newW === 0) removedTickers.push(t);
      }

      const turnoverPct = round2(absDeltaSum / 2);
      const costAppliedBps =
        activeSavedBasket.costMode === 'NET_NSE_25BPS' ? round2((turnoverPct / 100) * 25) : 0;
      const nowIso = new Date().toISOString();

      const updated: VgmBasketRecord = {
        ...activeSavedBasket,
        updatedAtIso: nowIso,
        cumulativeRealizedCostPct: round2(
          (activeSavedBasket.cumulativeRealizedCostPct || 0) + costAppliedBps / 100
        ),
        constituents: freshConstituents,
        rebalanceLog: [
          {
            dateIso: nowIso,
            nifty50Level: nifty50Level > 0 ? nifty50Level : activeSavedBasket.entryNifty50,
            turnoverPct,
            costAppliedBps,
            addedTickers,
            removedTickers,
            note: `Rebalanced to Grade ${activeSavedBasket.gradeRule} (${activeSavedBasket.weightMode}) · ${addedTickers.length} added / ${removedTickers.length} removed`,
          },
          ...(activeSavedBasket.rebalanceLog ?? []),
        ].slice(0, 50),
      };

      await saveUserVgmBasket(updated).catch(() => undefined);
      setSavedBaskets((prev) => {
        const next = [updated, ...prev.filter((b) => b.id !== updated.id)];
        saveLocalBaskets(next);
        return next;
      });
      setConstituents(freshConstituents);
      setStatusNotice(
        `Rebalanced "${updated.name}" · Turnover ${turnoverPct.toFixed(1)}% · ${
          costAppliedBps > 0 ? `NSE cost ${costAppliedBps.toFixed(1)} bps logged.` : 'Gross mode (0 bps).'
        }`
      );
    } finally {
      setIsSavingBasket(false);
    }
  };

  // Multi-Basket Compare Runner
  const handleRunCompare = useCallback(
    async (mode: 'QUINTILE_PROOF' | 'SAVED_BASKETS') => {
      setCompareMode(mode);
      setCompareLoading(true);
      setCompareError(null);
      try {
        let basketsPayload: Array<{
          id: string;
          name: string;
          constituents: Array<{ ticker: string; weightPct: number }>;
        }> = [];

        if (mode === 'QUINTILE_PROOF') {
          const gradeA = buildConstituentsFromRule({
            stocks,
            gradeRule: 'A',
            topN: 15,
            sectorFilter: 'ALL',
            sectorCapPct: null,
            cleanForensicsOnly: false,
            above200DmaOnly: false,
            weightMode: 'EQUAL',
            vgmWeights: DEFAULT_VGM_WEIGHTS,
          });
          const gradeC = buildConstituentsFromRule({
            stocks,
            gradeRule: 'C',
            topN: 15,
            sectorFilter: 'ALL',
            sectorCapPct: null,
            cleanForensicsOnly: false,
            above200DmaOnly: false,
            weightMode: 'EQUAL',
            vgmWeights: DEFAULT_VGM_WEIGHTS,
          });
          const gradeF = buildConstituentsFromRule({
            stocks,
            gradeRule: 'F',
            topN: 15,
            sectorFilter: 'ALL',
            sectorCapPct: null,
            cleanForensicsOnly: false,
            above200DmaOnly: false,
            weightMode: 'EQUAL',
            vgmWeights: DEFAULT_VGM_WEIGHTS,
          });
          basketsPayload = [
            {
              id: 'grade_a',
              name: 'Grade A Leaders (Top 15 · Eq)',
              constituents: gradeA.map((c) => ({ ticker: c.ticker, weightPct: c.weightPct })),
            },
            {
              id: 'grade_c',
              name: 'Grade C Median (Top 15 · Eq)',
              constituents: gradeC.map((c) => ({ ticker: c.ticker, weightPct: c.weightPct })),
            },
            {
              id: 'grade_f',
              name: 'Grade F Laggards (Top 15 · Eq)',
              constituents: gradeF.map((c) => ({ ticker: c.ticker, weightPct: c.weightPct })),
            },
          ];
        } else {
          const list = savedBaskets.slice(0, 4);
          if (list.length > 0) {
            basketsPayload = list.map((b) => ({
              id: b.id,
              name: b.name,
              constituents: b.constituents.map((c) => ({
                ticker: c.ticker,
                weightPct: c.weightPct,
              })),
            }));
          } else {
            basketsPayload = [
              {
                id: 'active_draft',
                name: basketName || 'Active Basket',
                constituents: constituents.map((c) => ({
                  ticker: c.ticker,
                  weightPct: c.weightPct,
                })),
              },
            ];
          }
        }

        const resp = await fetch('/api/baskets/compare', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            baskets: basketsPayload,
            horizon,
            costMode,
            rebalanceMode,
          }),
        });
        const data = await resp.json();
        if (!resp.ok) {
          throw new Error(data?.error || 'Comparison failed.');
        }
        setCompareData(data as VgmBasketCompareResponse);
      } catch (err) {
        setCompareError(err instanceof Error ? err.message : 'Unable to compare baskets.');
      } finally {
        setCompareLoading(false);
      }
    },
    [stocks, savedBaskets, basketName, constituents, horizon, costMode, rebalanceMode]
  );

  // Auto-run comparison when switching to COMPARE tab or changing horizon/cost/rebalance
  useEffect(() => {
    if (analyticsTab === 'COMPARE' && stocks.length > 0) {
      void handleRunCompare(compareMode);
    }
  }, [analyticsTab, horizon, costMode, rebalanceMode, compareMode, handleRunCompare, stocks.length]);

  const addableStocks = useMemo(() => {
    const held = new Set(constituents.map((c) => c.ticker));
    const q = tickerSearch.trim().toLowerCase();
    return stocks
      .filter((s) => {
        if (held.has(s.ticker)) return false;
        if (!q) return true;
        return (
          s.ticker.toLowerCase().includes(q) ||
          s.name.toLowerCase().includes(q) ||
          getDisplaySector(s).toLowerCase().includes(q)
        );
      })
      .slice(0, 60);
  }, [stocks, constituents, tickerSearch]);

  const forwardSnapshot = useMemo(
    () =>
      activeSavedBasket
        ? computeForwardSnapshot(activeSavedBasket, stockMap, nifty50Level)
        : null,
    [activeSavedBasket, stockMap, nifty50Level]
  );

  const metrics = perfData?.metrics;

  return (
    <div className="space-y-3.5" data-testid="vgm-baskets-panel">
      {/* Row 1: Presets & Saved Baskets Bar */}
      <div className="bg-nv-surface border border-nv-border rounded-lg p-3.5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-nv-ink flex items-center gap-2">
              <Layers className="w-4 h-4 text-nv-accent" />
              VGM Stock Baskets &amp; Nifty 50 Relative Performance
            </h2>
            <p className="text-[11px] text-nv-ink-muted mt-0.5">
              Build equal-weight, factor-weighted, or custom Nifty 500 baskets · Compare real Yahoo Finance NSE history &amp; live forward alpha vs. Nifty 50 (^NSEI)
            </p>
          </div>
          <div className="flex items-center gap-2 text-[11px] text-nv-ink-muted num">
            <span>
              Nifty 50 Live:{' '}
              <strong className="text-nv-ink">
                {nifty50Level > 0 ? nifty50Level.toLocaleString('en-IN', { maximumFractionDigits: 1 }) : '—'}
              </strong>
            </span>
            <span>·</span>
            <span>
              Saved: <strong className="text-nv-ink">{savedBaskets.length}</strong>
            </span>
          </div>
        </div>

        {/* Preset Buttons */}
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] uppercase tracking-wider text-nv-ink-subtle font-medium mr-1">
            Presets:
          </span>
          {BASKET_PRESETS.map((preset) => {
            const isSelected = activeSavedId === null && activePresetId === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => handleSelectPreset(preset)}
                className={`px-2.5 py-1 text-[11px] font-medium rounded border transition-colors cursor-pointer whitespace-nowrap ${
                  isSelected
                    ? 'bg-nv-accent/15 text-nv-accent border-nv-accent/40'
                    : 'bg-nv-canvas text-nv-ink-muted hover:text-nv-ink border-nv-border'
                }`}
              >
                {preset.shortLabel}
              </button>
            );
          })}
        </div>

        {/* Saved Baskets Strip */}
        {savedBaskets.length > 0 && (
          <div className="pt-2 border-t border-nv-border/70 flex flex-wrap items-center gap-2">
            <span className="text-[11px] uppercase tracking-wider text-nv-ink-subtle font-medium">
              Saved Baskets:
            </span>
            {savedBaskets.map((b) => {
              const fwd = computeForwardSnapshot(b, stockMap, nifty50Level);
              const isSelected = activeSavedId === b.id;
              return (
                <div
                  key={b.id}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded border text-[11px] transition-colors ${
                    isSelected
                      ? 'bg-nv-accent/15 border-nv-accent/40 text-nv-ink'
                      : 'bg-nv-canvas border-nv-border text-nv-ink-muted hover:text-nv-ink'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => handleLoadSavedBasket(b)}
                    className="inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                  >
                    <span className="font-medium text-nv-ink">{b.name}</span>
                    <span className="num text-[11px] text-nv-ink-subtle">
                      ({b.constituents.length})
                    </span>
                    <span
                      className={`num text-[11px] font-semibold ${
                        fwd.activeAlphaPct >= 0 ? 'text-nv-positive' : 'text-nv-negative'
                      }`}
                    >
                      α {formatSignedPct(fwd.activeAlphaPct, 1)}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDeleteSavedBasket(b.id)}
                    aria-label={`Delete ${b.name}`}
                    className="p-0.5 text-nv-ink-subtle hover:text-nv-negative cursor-pointer"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Custom VGM Weights Disclaimer Banner */}
      {isCustomVgm && (
        <div className="bg-amber-500/10 border border-amber-500/35 rounded-lg px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2 text-nv-warn">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>
              <strong>Custom VGM Weights Active ({vgmWeights.value.toFixed(0)}% V / {vgmWeights.growth.toFixed(0)}% G / {vgmWeights.momentum.toFixed(0)}% M):</strong>{' '}
              This basket overrides the uniform 33.3% institutional VGM standard used across the Desk Briefing and Nifty 500 Screener.
            </span>
          </div>
          <button
            type="button"
            onClick={() => {
              setVgmWeights({ ...DEFAULT_VGM_WEIGHTS });
              setStatusNotice('Reset VGM factor weights to uniform 33.3% institutional default.');
            }}
            className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-amber-200 bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/40 rounded cursor-pointer whitespace-nowrap"
          >
            <RotateCcw className="w-3 h-3" />
            Reset 33.3% Uniform
          </button>
        </div>
      )}

      {/* Row 2: Basket Builder & Customization Controls */}
      <div className="bg-nv-surface border border-nv-border rounded-lg p-3.5 space-y-3">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-2.5 items-end">
          <div className="lg:col-span-4">
            <label className="block text-[11px] text-nv-ink-muted mb-1">Basket Name</label>
            <input
              type="text"
              value={basketName}
              onChange={(e) => setBasketName(e.target.value)}
              maxLength={100}
              placeholder="e.g., Q4 Grade A Compounders"
              className="w-full h-8 px-2.5 bg-nv-canvas border border-nv-border rounded text-xs text-nv-ink focus:outline-none focus:border-nv-accent"
            />
          </div>
          <div className="lg:col-span-5">
            <label className="block text-[11px] text-nv-ink-muted mb-1">Thesis / Notes</label>
            <input
              type="text"
              value={basketDesc}
              onChange={(e) => setBasketDesc(e.target.value)}
              maxLength={240}
              placeholder="Selection logic or investment mandate..."
              className="w-full h-8 px-2.5 bg-nv-canvas border border-nv-border rounded text-xs text-nv-ink focus:outline-none focus:border-nv-accent"
            />
          </div>
          <div className="lg:col-span-3 flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowCustomVgmControls((prev) => !prev)}
              className={`inline-flex items-center gap-1.5 h-8 px-2.5 text-xs font-medium rounded border transition-colors cursor-pointer whitespace-nowrap ${
                showCustomVgmControls || isCustomVgm
                  ? 'bg-amber-500/15 text-nv-warn border-amber-500/40'
                  : 'bg-nv-canvas text-nv-ink-muted hover:text-nv-ink border-nv-border'
              }`}
            >
              <Sliders className="w-3.5 h-3.5" />
              VGM Tilt
            </button>
            <button
              type="button"
              onClick={handleSaveBasket}
              disabled={isSavingBasket || constituents.length === 0}
              className="inline-flex items-center gap-1.5 h-8 px-3 text-xs font-medium text-white bg-nv-accent hover:bg-nv-accent-hover disabled:opacity-50 rounded cursor-pointer whitespace-nowrap"
            >
              {isSavingBasket ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Save className="w-3.5 h-3.5" />
              )}
              {activeSavedBasket ? 'Update Basket' : 'Save & Track Live'}
            </button>
          </div>
        </div>

        {/* Rule Controls Row */}
        <div className="flex flex-wrap items-end gap-2.5 pt-2 border-t border-nv-border/60">
          <div>
            <label className="block text-[11px] text-nv-ink-subtle mb-1">VGM Grade</label>
            <select
              value={gradeRule}
              onChange={(e) => setGradeRule(e.target.value as VgmBasketGradeRule)}
              className="h-8 px-2 bg-nv-canvas border border-nv-border rounded text-xs text-nv-ink"
            >
              <option value="A">Grade A (Top 20%)</option>
              <option value="AB">Grade A + B (Top 40%)</option>
              <option value="B">Grade B Only</option>
              <option value="C">Grade C (Median)</option>
              <option value="D">Grade D</option>
              <option value="F">Grade F (Bottom 20%)</option>
              <option value="ALL">All Nifty 500</option>
            </select>
          </div>

          <div>
            <label className="block text-[11px] text-nv-ink-subtle mb-1">Top N</label>
            <select
              value={topN}
              onChange={(e) => setTopN(Number(e.target.value))}
              className="h-8 px-2 bg-nv-canvas border border-nv-border rounded text-xs text-nv-ink num"
            >
              {[5, 10, 12, 15, 20, 25, 30].map((n) => (
                <option key={n} value={n}>
                  Top {n}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[11px] text-nv-ink-subtle mb-1">Sector</label>
            <select
              value={sectorFilter}
              onChange={(e) => setSectorFilter(e.target.value)}
              className="h-8 px-2 bg-nv-canvas border border-nv-border rounded text-xs text-nv-ink max-w-[170px]"
            >
              <option value="ALL">All Sectors</option>
              {allSectors.map((sec) => (
                <option key={sec} value={sec}>
                  {sec}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[11px] text-nv-ink-subtle mb-1">Sector Cap</label>
            <select
              value={sectorCapPct === null ? 'NONE' : String(sectorCapPct)}
              onChange={(e) =>
                setSectorCapPct(e.target.value === 'NONE' ? null : Number(e.target.value))
              }
              className="h-8 px-2 bg-nv-canvas border border-nv-border rounded text-xs text-nv-ink"
            >
              <option value="NONE">No Cap</option>
              <option value="25">Max 25% / Sector</option>
              <option value="33">Max 33% / Sector</option>
            </select>
          </div>

          <label className="inline-flex items-center gap-1.5 h-8 px-2.5 bg-nv-canvas border border-nv-border rounded text-[11px] text-nv-ink cursor-pointer">
            <input
              type="checkbox"
              checked={cleanForensicsOnly}
              onChange={(e) => setCleanForensicsOnly(e.target.checked)}
              className="accent-nv-accent"
            />
            Clean Forensics
          </label>

          <label className="inline-flex items-center gap-1.5 h-8 px-2.5 bg-nv-canvas border border-nv-border rounded text-[11px] text-nv-ink cursor-pointer">
            <input
              type="checkbox"
              checked={above200DmaOnly}
              onChange={(e) => setAbove200DmaOnly(e.target.checked)}
              className="accent-nv-accent"
            />
            Above 200-DMA
          </label>

          <button
            type="button"
            onClick={handleApplyRule}
            className="inline-flex items-center gap-1.5 h-8 px-3 text-xs font-medium text-nv-ink bg-nv-surface-2 hover:bg-nv-surface-hover border border-nv-border-strong rounded cursor-pointer whitespace-nowrap"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Apply Rule
          </button>
        </div>

        {/* Collapsible Custom VGM Sliders */}
        {showCustomVgmControls && (
          <div className="pt-2.5 border-t border-nv-border/60 grid grid-cols-1 md:grid-cols-3 gap-3">
            {(['value', 'growth', 'momentum'] as const).map((factor) => (
              <div key={factor} className="space-y-1">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="capitalize text-nv-ink-muted">{factor} Weight</span>
                  <span className="num font-semibold text-nv-ink">
                    {vgmWeights[factor].toFixed(1)}%
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={100}
                  step={5}
                  value={Math.round(vgmWeights[factor])}
                  onChange={(e) =>
                    setVgmWeights((prev) => adjustVgmWeight(prev, factor, Number(e.target.value)))
                  }
                  className="w-full accent-amber-400 cursor-pointer"
                />
              </div>
            ))}
          </div>
        )}

        {/* Weighting, Rebalancing & NSE Cost Realism Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2.5 pt-2 border-t border-nv-border/60">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] text-nv-ink-subtle mr-1">Weights:</span>
            {(
              [
                { id: 'EQUAL', label: 'Equal (1/N)' },
                { id: 'VGM_SCORE', label: 'VGM-Score' },
                { id: 'MARKET_CAP', label: 'Mkt-Cap (15% Cap)' },
                { id: 'CUSTOM', label: 'Custom Manual' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => handleChangeWeightMode(opt.id)}
                className={`px-2.5 py-1 text-[11px] font-medium rounded border transition-colors cursor-pointer whitespace-nowrap ${
                  weightMode === opt.id
                    ? 'bg-nv-accent/15 text-nv-accent border-nv-accent/40'
                    : 'bg-nv-canvas text-nv-ink-muted hover:text-nv-ink border-nv-border'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center rounded border border-nv-border overflow-hidden">
              <button
                type="button"
                onClick={() => setRebalanceMode('BUY_AND_HOLD')}
                className={`px-2.5 py-1 text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  rebalanceMode === 'BUY_AND_HOLD'
                    ? 'bg-nv-accent/15 text-nv-accent'
                    : 'bg-nv-canvas text-nv-ink-muted hover:text-nv-ink'
                }`}
              >
                Buy &amp; Hold (Drift)
              </button>
              <button
                type="button"
                onClick={() => setRebalanceMode('MONTHLY_REBALANCE')}
                className={`px-2.5 py-1 text-[11px] font-medium border-l border-nv-border transition-colors cursor-pointer whitespace-nowrap ${
                  rebalanceMode === 'MONTHLY_REBALANCE'
                    ? 'bg-nv-accent/15 text-nv-accent'
                    : 'bg-nv-canvas text-nv-ink-muted hover:text-nv-ink'
                }`}
              >
                Monthly Rebalance
              </button>
            </div>

            <div className="inline-flex items-center rounded border border-nv-border overflow-hidden">
              <button
                type="button"
                onClick={() => setCostMode('GROSS')}
                className={`px-2.5 py-1 text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  costMode === 'GROSS'
                    ? 'bg-nv-accent/15 text-nv-accent'
                    : 'bg-nv-canvas text-nv-ink-muted hover:text-nv-ink'
                }`}
              >
                Gross (0 bps)
              </button>
              <button
                type="button"
                onClick={() => setCostMode('NET_NSE_25BPS')}
                className={`px-2.5 py-1 text-[11px] font-medium border-l border-nv-border transition-colors cursor-pointer whitespace-nowrap ${
                  costMode === 'NET_NSE_25BPS'
                    ? 'bg-nv-accent/15 text-nv-accent'
                    : 'bg-nv-canvas text-nv-ink-muted hover:text-nv-ink'
                }`}
              >
                Net NSE (25 bps STT)
              </button>
            </div>
          </div>
        </div>

        {statusNotice && (
          <div className="text-[11px] text-nv-accent flex items-center gap-1.5">
            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
            <span>{statusNotice}</span>
          </div>
        )}
      </div>

      {/* Row 3: Analytics Sub-Mode Switcher + Horizon Controls */}
      <div className="bg-nv-surface border border-nv-border rounded-lg p-3 flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setAnalyticsTab('HISTORICAL')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded border transition-colors cursor-pointer whitespace-nowrap ${
              analyticsTab === 'HISTORICAL'
                ? 'bg-nv-accent/15 text-nv-accent border-nv-accent/40'
                : 'bg-nv-canvas text-nv-ink-muted hover:text-nv-ink border-nv-border'
            }`}
          >
            <TrendingUp className="w-3.5 h-3.5" />
            Historical vs. Nifty 50
          </button>
          <button
            type="button"
            onClick={() => setAnalyticsTab('FORWARD')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded border transition-colors cursor-pointer whitespace-nowrap ${
              analyticsTab === 'FORWARD'
                ? 'bg-nv-accent/15 text-nv-accent border-nv-accent/40'
                : 'bg-nv-canvas text-nv-ink-muted hover:text-nv-ink border-nv-border'
            }`}
          >
            <Scale className="w-3.5 h-3.5" />
            Live Forward Tracking (Since Creation)
          </button>
          <button
            type="button"
            onClick={() => setAnalyticsTab('COMPARE')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded border transition-colors cursor-pointer whitespace-nowrap ${
              analyticsTab === 'COMPARE'
                ? 'bg-nv-accent/15 text-nv-accent border-nv-accent/40'
                : 'bg-nv-canvas text-nv-ink-muted hover:text-nv-ink border-nv-border'
            }`}
          >
            <GitCompare className="w-3.5 h-3.5" />
            Compare Baskets vs. Nifty 50
          </button>
        </div>

        {analyticsTab !== 'FORWARD' && (
          <div className="flex items-center gap-1">
            <span className="text-[11px] text-nv-ink-subtle mr-1">Horizon:</span>
            {HORIZONS.map((h) => (
              <button
                key={h}
                type="button"
                onClick={() => setHorizon(h)}
                className={`px-2.5 py-1 text-[11px] font-medium rounded border transition-colors cursor-pointer num ${
                  horizon === h
                    ? 'bg-nv-accent/15 text-nv-accent border-nv-accent/40'
                    : 'bg-nv-canvas text-nv-ink-muted hover:text-nv-ink border-nv-border'
                }`}
              >
                {h}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* MODE 1: HISTORICAL PERFORMANCE VS NIFTY 50 */}
      {analyticsTab === 'HISTORICAL' && (
        <div className="space-y-3.5">
          {perfError && (
            <div className="bg-nv-negative/10 border border-nv-negative/30 rounded-lg p-3 text-xs text-nv-negative">
              {perfError}
            </div>
          )}

          {/* 6 KPI Cards */}
          <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
            <div className="bg-nv-surface border border-nv-border rounded-lg p-3">
              <div className="text-[11px] text-nv-ink-muted">
                Basket Return ({horizon})
              </div>
              <div
                className={`num text-base font-bold mt-1 ${
                  (metrics?.basketReturnPct ?? 0) >= 0 ? 'text-nv-positive' : 'text-nv-negative'
                }`}
              >
                {perfLoading && !metrics
                  ? '—'
                  : formatSignedPct(metrics?.basketReturnPct ?? 0, 2)}
              </div>
              <div className="num text-[11px] text-nv-ink-subtle mt-0.5">
                CAGR {formatSignedPct(metrics?.basketCagrPct ?? 0, 1)} · {costMode === 'NET_NSE_25BPS' ? 'Net 25bps' : 'Gross'}
              </div>
            </div>

            <div className="bg-nv-surface border border-nv-border rounded-lg p-3">
              <div className="text-[11px] text-nv-ink-muted">Nifty 50 (^NSEI)</div>
              <div
                className={`num text-base font-bold mt-1 ${
                  (metrics?.niftyReturnPct ?? 0) >= 0 ? 'text-nv-ink' : 'text-nv-negative'
                }`}
              >
                {perfLoading && !metrics
                  ? '—'
                  : formatSignedPct(metrics?.niftyReturnPct ?? 0, 2)}
              </div>
              <div className="num text-[11px] text-nv-ink-subtle mt-0.5">
                CAGR {formatSignedPct(metrics?.niftyCagrPct ?? 0, 1)}
              </div>
            </div>

            <div className="bg-nv-surface border border-nv-border rounded-lg p-3">
              <div className="text-[11px] text-nv-ink-muted">Active Alpha vs. Nifty 50</div>
              <div
                className={`num text-base font-bold mt-1 ${
                  (metrics?.activeAlphaPct ?? 0) >= 0 ? 'text-nv-positive' : 'text-nv-negative'
                }`}
              >
                {perfLoading && !metrics
                  ? '—'
                  : formatSignedPct(metrics?.activeAlphaPct ?? 0, 2)}
              </div>
              <div className="num text-[11px] text-nv-ink-subtle mt-0.5">
                Info Ratio {metrics ? metrics.informationRatio.toFixed(2) : '—'}
              </div>
            </div>

            <div className="bg-nv-surface border border-nv-border rounded-lg p-3">
              <div className="text-[11px] text-nv-ink-muted">Max Drawdown</div>
              <div className="num text-base font-bold text-nv-negative mt-1">
                {metrics ? `${metrics.maxDrawdownPct.toFixed(1)}%` : '—'}
              </div>
              <div className="num text-[11px] text-nv-ink-subtle mt-0.5">
                Nifty 50: {metrics ? `${metrics.niftyMaxDrawdownPct.toFixed(1)}%` : '—'}
              </div>
            </div>

            <div className="bg-nv-surface border border-nv-border rounded-lg p-3">
              <div className="text-[11px] text-nv-ink-muted">Sharpe &amp; Volatility</div>
              <div className="num text-base font-bold text-nv-ink mt-1">
                {metrics ? metrics.sharpeRatio.toFixed(2) : '—'}
              </div>
              <div className="num text-[11px] text-nv-ink-subtle mt-0.5">
                Vol {metrics ? `${metrics.annualizedVolPct.toFixed(1)}%` : '—'} vs.{' '}
                {metrics ? `${metrics.niftyVolPct.toFixed(1)}%` : '—'}
              </div>
            </div>

            <div className="bg-nv-surface border border-nv-border rounded-lg p-3">
              <div className="text-[11px] text-nv-ink-muted">Beta &amp; Win Rate</div>
              <div className="num text-base font-bold text-nv-ink mt-1">
                {metrics ? `${metrics.beta.toFixed(2)}x` : '—'}
              </div>
              <div className="num text-[11px] text-nv-ink-subtle mt-0.5">
                Beat Nifty {metrics ? `${metrics.winRateVsNiftyPct.toFixed(0)}%` : '—'} periods
              </div>
            </div>
          </div>

          {/* Chart Card */}
          <div className="bg-nv-surface border border-nv-border rounded-lg p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-xs font-semibold text-nv-ink">
                  {chartMode === 'EQUITY'
                    ? 'Rebased Growth of ₹100: VGM Basket vs. Nifty 50 (^NSEI)'
                    : chartMode === 'ALPHA'
                    ? 'Cumulative Active Alpha (Basket Return − Nifty 50 Return, %)'
                    : 'Relative Strength Ratio (Basket / Nifty 50 × 100 · Rising = Outperforming)'}
                </h3>
                <p className="text-[11px] text-nv-ink-subtle mt-0.5">
                  Constituent Historical Performance (current VGM selection) · Real Yahoo Finance NSE prices
                  {metrics ? ` · ${metrics.startDate} to ${metrics.endDate}` : ''}
                  {metrics && metrics.rebalanceCount > 0 ? ` · ${metrics.rebalanceCount} monthly rebalances` : ''}
                  {metrics && metrics.estimatedCostDragPct > 0
                    ? ` · Cost drag -${metrics.estimatedCostDragPct.toFixed(2)}%`
                    : ''}
                </p>
              </div>
              <div className="inline-flex items-center rounded border border-nv-border overflow-hidden">
                {(
                  [
                    { id: 'EQUITY', label: 'Base 100 Curve' },
                    { id: 'ALPHA', label: 'Active Alpha %' },
                    { id: 'RS', label: 'Relative Strength' },
                  ] as const
                ).map((m, idx) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setChartMode(m.id)}
                    className={`px-2.5 py-1 text-[11px] font-medium cursor-pointer whitespace-nowrap ${
                      idx > 0 ? 'border-l border-nv-border' : ''
                    } ${
                      chartMode === m.id
                        ? 'bg-nv-accent/15 text-nv-accent'
                        : 'bg-nv-canvas text-nv-ink-muted hover:text-nv-ink'
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="h-[300px] w-full">
              {perfLoading && !perfData ? (
                <div className="h-full flex items-center justify-center gap-2 text-xs text-nv-ink-muted">
                  <Loader2 className="w-4 h-4 animate-spin text-nv-accent" />
                  Fetching real NSE closing prices &amp; Nifty 50 (^NSEI)...
                </div>
              ) : perfData && perfData.series.length > 1 ? (
                <ResponsiveContainer width="100%" height="100%">
                  {chartMode === 'EQUITY' ? (
                    <LineChart data={perfData.series} margin={{ top: 8, right: 16, left: 0, bottom: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.12)" />
                      <XAxis
                        dataKey="label"
                        tick={{ fontSize: 10, fill: '#94A3B8' }}
                        minTickGap={28}
                      />
                      <YAxis
                        tick={{ fontSize: 10, fill: '#94A3B8' }}
                        domain={['auto', 'auto']}
                        width={48}
                      />
                      <Tooltip
                        contentStyle={{
                          backgroundColor: '#0F172A',
                          borderColor: '#334155',
                          borderRadius: '8px',
                          fontSize: '11px',
                        }}
                        formatter={(value, name) => [
                          `${Number(value ?? 0).toFixed(2)}`,
                          String(name ?? ''),
                        ]}
                      />
                      <Legend wrapperStyle={{ fontSize: '11px' }} />
                      <ReferenceLine y={100} stroke="#475569" strokeDasharray="3 3" />
                      <Line
                        type="monotone"
                        dataKey="basketValue"
                        name={basketName || 'VGM Basket'}
                        stroke="#10B981"
                        strokeWidth={2.2}
                        dot={false}
                      />
                      <Line
                        type="monotone"
                        dataKey="niftyValue"
                        name="Nifty 50 (^NSEI)"
                        stroke="#94A3B8"
                        strokeWidth={1.75}
                        strokeDasharray="4 3"
                        dot={false}
                      />
                    </LineChart>
                  ) : chartMode === 'ALPHA' ? (
                    <AreaChart data={perfData.series} margin={{ top: 8, right: 16, left: 0, bottom: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.12)" />
                      <XAxis dataKey="label" tick={{ fontSize: 10, fill: '#94A3B8' }} minTickGap={28} />
                      <YAxis
                        tick={{ fontSize: 10, fill: '#94A3B8' }}
                        tickFormatter={(v) => `${v}%`}
                        width={48}
                      />
                      <Tooltip
                        contentStyle={{
                          backgroundColor: '#0F172A',
                          borderColor: '#334155',
                          borderRadius: '8px',
                          fontSize: '11px',
                        }}
                        formatter={(value) => [`${Number(value ?? 0).toFixed(2)}%`, 'Active Alpha']}
                      />
                      <ReferenceLine y={0} stroke="#64748B" strokeDasharray="3 3" />
                      <Area
                        type="monotone"
                        dataKey="excessReturnPct"
                        name="Active Alpha vs. Nifty 50 (%)"
                        stroke="#10B981"
                        fill="rgba(16,185,129,0.16)"
                        strokeWidth={2}
                      />
                    </AreaChart>
                  ) : (
                    <LineChart data={perfData.series} margin={{ top: 8, right: 16, left: 0, bottom: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.12)" />
                      <XAxis dataKey="label" tick={{ fontSize: 10, fill: '#94A3B8' }} minTickGap={28} />
                      <YAxis
                        tick={{ fontSize: 10, fill: '#94A3B8' }}
                        domain={['auto', 'auto']}
                        width={48}
                      />
                      <Tooltip
                        contentStyle={{
                          backgroundColor: '#0F172A',
                          borderColor: '#334155',
                          borderRadius: '8px',
                          fontSize: '11px',
                        }}
                        formatter={(value) => [Number(value ?? 0).toFixed(2), 'RS Ratio']}
                      />
                      <ReferenceLine y={100} stroke="#64748B" strokeDasharray="3 3" />
                      <Line
                        type="monotone"
                        dataKey="relativeStrength"
                        name="Relative Strength (Basket / Nifty × 100)"
                        stroke="#38BDF8"
                        strokeWidth={2}
                        dot={false}
                      />
                    </LineChart>
                  )}
                </ResponsiveContainer>
              ) : (
                <div className="h-full flex items-center justify-center text-xs text-nv-ink-subtle">
                  Select constituents to render Nifty 50 relative performance.
                </div>
              )}
            </div>

            {/* Institutional Capture & Risk Footer */}
            {metrics && (
              <div className="pt-2.5 border-t border-nv-border/60 flex flex-wrap items-center gap-x-5 gap-y-1.5 text-[11px] text-nv-ink-muted num">
                <span>
                  Up-Capture: <strong className="text-nv-ink">{metrics.upCapturePct.toFixed(0)}%</strong>
                </span>
                <span>
                  Down-Capture: <strong className="text-nv-ink">{metrics.downCapturePct.toFixed(0)}%</strong>
                </span>
                <span>
                  Periods: <strong className="text-nv-ink">{metrics.tradingPeriods}</strong>
                </span>
                <span>
                  Rebalances: <strong className="text-nv-ink">{metrics.rebalanceCount}</strong>
                </span>
                <span>
                  Est. Cost Drag:{' '}
                  <strong className="text-nv-ink">-{metrics.estimatedCostDragPct.toFixed(2)}%</strong>
                </span>
                {perfData.missingTickers.length > 0 && (
                  <span className="text-nv-warn">
                    Skipped (no Yahoo history): {perfData.missingTickers.join(', ')}
                  </span>
                )}
              </div>
            )}
          </div>

          {/* Constituents Customization & Per-Stock Attribution Table */}
          <div className="bg-nv-surface border border-nv-border rounded-lg overflow-hidden">
            <div className="px-4 py-3 border-b border-nv-border flex flex-wrap items-center justify-between gap-2.5">
              <div>
                <h3 className="text-xs font-semibold text-nv-ink">
                  Basket Constituents &amp; Stock-Level Attribution ({constituents.length} Stocks · Total Weight {totalWeightPct.toFixed(1)}%)
                </h3>
                <p className="text-[11px] text-nv-ink-subtle">
                  Customize weights manually, remove names, or add any Nifty 500 ticker below
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {Math.abs(totalWeightPct - 100) > 0.1 && (
                  <button
                    type="button"
                    onClick={handleNormalizeWeights}
                    className="px-2.5 py-1 text-[11px] font-medium text-nv-warn bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/40 rounded cursor-pointer whitespace-nowrap"
                  >
                    Normalize to 100%
                  </button>
                )}
                <input
                  type="text"
                  value={tickerSearch}
                  onChange={(e) => setTickerSearch(e.target.value)}
                  placeholder="Filter Nifty 500..."
                  className="h-7 w-32 px-2 bg-nv-canvas border border-nv-border rounded text-[11px] text-nv-ink"
                />
                <select
                  value={selectedAddTicker}
                  onChange={(e) => setSelectedAddTicker(e.target.value)}
                  aria-label="Add stock to basket"
                  className="h-7 px-2 bg-nv-canvas border border-nv-border rounded text-[11px] text-nv-ink max-w-[200px]"
                >
                  <option value="">Add Nifty 500 stock...</option>
                  {addableStocks.map((s) => (
                    <option key={s.ticker} value={s.ticker}>
                      {s.ticker} · VGM {s.vgmGrade} · {getDisplaySector(s)}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={handleAddTicker}
                  disabled={!selectedAddTicker}
                  className="inline-flex items-center gap-1 h-7 px-2.5 text-[11px] font-medium text-nv-ink bg-nv-surface-2 hover:bg-nv-surface-hover disabled:opacity-40 border border-nv-border-strong rounded cursor-pointer whitespace-nowrap"
                >
                  <Plus className="w-3 h-3" />
                  Add
                </button>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-nv-border text-[11px] text-nv-ink-subtle bg-nv-canvas/50">
                    <th className="py-2 px-3 font-medium">Ticker</th>
                    <th className="py-2 px-3 font-medium">Sector</th>
                    <th className="py-2 px-3 font-medium text-center">VGM</th>
                    <th className="py-2 px-3 font-medium text-right">Weight %</th>
                    <th className="py-2 px-3 font-medium text-right">Start → End</th>
                    <th className="py-2 px-3 font-medium text-right">Stock Return</th>
                    <th className="py-2 px-3 font-medium text-right">Contribution</th>
                    <th className="py-2 px-3 font-medium text-right">vs. Nifty 50</th>
                    <th className="py-2 px-2 font-medium text-right"></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-nv-border/60">
                  {constituents.map((c) => {
                    const attr = perfData?.attribution.find((a) => a.ticker === c.ticker);
                    const eff = vgmLookup.get(c.ticker);
                    const liveStock = stockMap.get(c.ticker);
                    return (
                      <tr key={c.ticker} className="hover:bg-nv-surface-hover/60">
                        <td className="py-2 px-3">
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => onInspectStock(c.ticker)}
                              className="inline-flex items-center gap-1 font-semibold text-nv-ink hover:text-nv-accent cursor-pointer num"
                            >
                              {c.ticker}
                              <ArrowUpRight className="w-3 h-3 text-nv-ink-subtle" />
                            </button>
                            {onOpenChart && (
                              <button
                                type="button"
                                onClick={() => onOpenChart(c.ticker)}
                                title={`Open ${c.ticker} in Charts Terminal`}
                                aria-label={`Chart ${c.ticker}`}
                                className="p-0.5 rounded text-nv-ink-subtle hover:text-nv-accent hover:bg-nv-surface-hover cursor-pointer"
                              >
                                <CandlestickChart className="w-3 h-3" />
                              </button>
                            )}
                          </div>
                          <div className="text-[11px] text-nv-ink-subtle truncate max-w-[170px]">
                            {liveStock?.name ?? c.companyName}
                          </div>
                        </td>
                        <td className="py-2 px-3">
                          <SectorBadge sector={c.sector} />
                        </td>
                        <td className="py-2 px-3 text-center">
                          <div className="inline-flex items-center gap-1">
                            <GradeBadge grade={eff?.grade ?? c.entryVgmGrade} />
                            <span className="num text-[11px] text-nv-ink-muted">
                              {(eff?.composite ?? c.entryCompositeVgm).toFixed(0)}
                            </span>
                          </div>
                        </td>
                        <td className="py-2 px-3 text-right">
                          <input
                            type="number"
                            min={0}
                            max={100}
                            step={0.5}
                            value={c.weightPct}
                            onChange={(e) => handleEditWeight(c.ticker, e.target.value)}
                            aria-label={`Weight for ${c.ticker}`}
                            className="w-16 h-6 px-1.5 text-right num text-xs bg-nv-canvas border border-nv-border rounded text-nv-ink"
                          />
                        </td>
                        <td className="py-2 px-3 text-right num text-[11px] text-nv-ink-muted">
                          {attr
                            ? `${formatInr(attr.startPrice, 0)} → ${formatInr(attr.endPrice, 0)}`
                            : liveStock
                            ? formatInr(liveStock.cmp, 1)
                            : '—'}
                        </td>
                        <td
                          className={`py-2 px-3 text-right num font-medium ${
                            (attr?.stockReturnPct ?? 0) >= 0 ? 'text-nv-positive' : 'text-nv-negative'
                          }`}
                        >
                          {attr ? formatSignedPct(attr.stockReturnPct, 1) : '—'}
                        </td>
                        <td
                          className={`py-2 px-3 text-right num ${
                            (attr?.contributionPct ?? 0) >= 0 ? 'text-nv-positive' : 'text-nv-negative'
                          }`}
                        >
                          {attr ? formatSignedPct(attr.contributionPct, 2) : '—'}
                        </td>
                        <td
                          className={`py-2 px-3 text-right num font-semibold ${
                            (attr?.alphaVsNiftyPct ?? 0) >= 0 ? 'text-nv-positive' : 'text-nv-negative'
                          }`}
                        >
                          {attr ? formatSignedPct(attr.alphaVsNiftyPct, 1) : '—'}
                        </td>
                        <td className="py-2 px-2 text-right">
                          <button
                            type="button"
                            onClick={() => handleRemoveTicker(c.ticker)}
                            aria-label={`Remove ${c.ticker}`}
                            className="p-1 text-nv-ink-subtle hover:text-nv-negative cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* MODE 2: LIVE FORWARD TRACKING (ZERO LOOKAHEAD BIAS) */}
      {analyticsTab === 'FORWARD' && (
        <div className="space-y-3.5">
          {!activeSavedBasket || !forwardSnapshot ? (
            <div className="bg-nv-surface border border-nv-border rounded-lg p-6 text-center space-y-3">
              <div className="text-sm font-semibold text-nv-ink">
                Start Zero-Lookahead Live Forward Tracking
              </div>
              <p className="text-xs text-nv-ink-muted max-w-lg mx-auto">
                Save your current VGM basket to lock in today&apos;s live NSE prices, VGM grades, and Nifty 50 level ({nifty50Level > 0 ? nifty50Level.toLocaleString('en-IN') : 'Live'}). From that moment forward, every session tracks real out-of-sample alpha and VGM grade drift with 1-click rebalancing.
              </p>
              <button
                type="button"
                onClick={handleSaveBasket}
                disabled={isSavingBasket || constituents.length === 0}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-nv-accent hover:bg-nv-accent-hover rounded cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" />
                Save &amp; Snapshot Basket Now
              </button>
            </div>
          ) : (
            <>
              {/* Forward KPI Cards */}
              <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
                <div className="bg-nv-surface border border-nv-border rounded-lg p-3">
                  <div className="text-[11px] text-nv-ink-muted">Forward Basket Return</div>
                  <div
                    className={`num text-base font-bold mt-1 ${
                      forwardSnapshot.effectiveBasketReturnPct >= 0
                        ? 'text-nv-positive'
                        : 'text-nv-negative'
                    }`}
                  >
                    {formatSignedPct(forwardSnapshot.effectiveBasketReturnPct, 2)}
                  </div>
                  <div className="num text-[11px] text-nv-ink-subtle mt-0.5">
                    Gross {formatSignedPct(forwardSnapshot.grossReturnPct, 2)}
                    {forwardSnapshot.costDragPct > 0
                      ? ` · Cost -${forwardSnapshot.costDragPct.toFixed(2)}%`
                      : ''}
                  </div>
                </div>

                <div className="bg-nv-surface border border-nv-border rounded-lg p-3">
                  <div className="text-[11px] text-nv-ink-muted">Nifty 50 Since Creation</div>
                  <div
                    className={`num text-base font-bold mt-1 ${
                      forwardSnapshot.niftyReturnPct >= 0 ? 'text-nv-ink' : 'text-nv-negative'
                    }`}
                  >
                    {formatSignedPct(forwardSnapshot.niftyReturnPct, 2)}
                  </div>
                  <div className="num text-[11px] text-nv-ink-subtle mt-0.5">
                    Entry {activeSavedBasket.entryNifty50.toLocaleString('en-IN')} → Live{' '}
                    {nifty50Level.toLocaleString('en-IN')}
                  </div>
                </div>

                <div className="bg-nv-surface border border-nv-border rounded-lg p-3">
                  <div className="text-[11px] text-nv-ink-muted">Out-of-Sample Alpha</div>
                  <div
                    className={`num text-base font-bold mt-1 ${
                      forwardSnapshot.activeAlphaPct >= 0 ? 'text-nv-positive' : 'text-nv-negative'
                    }`}
                  >
                    {formatSignedPct(forwardSnapshot.activeAlphaPct, 2)}
                  </div>
                  <div className="num text-[11px] text-nv-ink-subtle mt-0.5">
                    Since {activeSavedBasket.createdAtIso.slice(0, 10)} ({forwardSnapshot.daysTracked}d)
                  </div>
                </div>

                <div className="bg-nv-surface border border-nv-border rounded-lg p-3">
                  <div className="text-[11px] text-nv-ink-muted">VGM Grade Drift</div>
                  <div
                    className={`num text-base font-bold mt-1 ${
                      forwardSnapshot.driftedCount > 0 ? 'text-nv-warn' : 'text-nv-positive'
                    }`}
                  >
                    {forwardSnapshot.driftedCount} / {activeSavedBasket.constituents.length}
                  </div>
                  <div className="text-[11px] text-nv-ink-subtle mt-0.5">
                    {forwardSnapshot.driftedCount > 0
                      ? 'Grades shifted since entry'
                      : 'All holdings on-grade'}
                  </div>
                </div>

                <div className="bg-nv-surface border border-nv-border rounded-lg p-3 flex flex-col justify-between">
                  <div className="text-[11px] text-nv-ink-muted">Rebalance Ledger</div>
                  <button
                    type="button"
                    onClick={handleForwardRebalance}
                    disabled={isSavingBasket}
                    className="mt-1 inline-flex items-center justify-center gap-1.5 h-8 px-2.5 text-xs font-medium text-white bg-nv-accent hover:bg-nv-accent-hover disabled:opacity-50 rounded cursor-pointer whitespace-nowrap"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    Rebalance Now
                  </button>
                </div>
              </div>

              {/* Forward Holdings & VGM Drift Table */}
              <div className="bg-nv-surface border border-nv-border rounded-lg overflow-hidden">
                <div className="px-4 py-3 border-b border-nv-border flex items-center justify-between">
                  <div>
                    <h3 className="text-xs font-semibold text-nv-ink">
                      Forward Tracking Ledger — {activeSavedBasket.name}
                    </h3>
                    <p className="text-[11px] text-nv-ink-subtle">
                      Inception {activeSavedBasket.createdAtIso.slice(0, 10)} · Rule: Grade {activeSavedBasket.gradeRule} · {activeSavedBasket.weightMode} · {activeSavedBasket.costMode === 'NET_NSE_25BPS' ? 'Net 25 bps NSE' : 'Gross'}
                    </p>
                  </div>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-nv-border text-[11px] text-nv-ink-subtle bg-nv-canvas/50">
                        <th className="py-2 px-3 font-medium">Ticker</th>
                        <th className="py-2 px-3 font-medium">Sector</th>
                        <th className="py-2 px-3 font-medium text-right">Weight %</th>
                        <th className="py-2 px-3 font-medium text-right">Entry CMP</th>
                        <th className="py-2 px-3 font-medium text-right">Live CMP</th>
                        <th className="py-2 px-3 font-medium text-right">Live Return</th>
                        <th className="py-2 px-3 font-medium text-right">Contribution</th>
                        <th className="py-2 px-3 font-medium text-center">Entry → Live VGM</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-nv-border/60">
                      {forwardSnapshot.rows.map((row) => (
                        <tr key={row.ticker} className="hover:bg-nv-surface-hover/60">
                          <td className="py-2 px-3">
                            <button
                              type="button"
                              onClick={() => onInspectStock(row.ticker)}
                              className="font-semibold text-nv-ink hover:text-nv-accent cursor-pointer num"
                            >
                              {row.ticker}
                            </button>
                          </td>
                          <td className="py-2 px-3">
                            <SectorBadge sector={row.sector} />
                          </td>
                          <td className="py-2 px-3 text-right num">{row.weightPct.toFixed(1)}%</td>
                          <td className="py-2 px-3 text-right num text-nv-ink-muted">
                            {formatInr(row.entryPrice, 1)}
                          </td>
                          <td className="py-2 px-3 text-right num text-nv-ink">
                            {formatInr(row.livePrice, 1)}
                          </td>
                          <td
                            className={`py-2 px-3 text-right num font-medium ${
                              row.stockRetPct >= 0 ? 'text-nv-positive' : 'text-nv-negative'
                            }`}
                          >
                            {formatSignedPct(row.stockRetPct, 2)}
                          </td>
                          <td
                            className={`py-2 px-3 text-right num ${
                              row.contributionPct >= 0 ? 'text-nv-positive' : 'text-nv-negative'
                            }`}
                          >
                            {formatSignedPct(row.contributionPct, 2)}
                          </td>
                          <td className="py-2 px-3 text-center">
                            <div className="inline-flex items-center gap-1.5">
                              <GradeBadge grade={row.entryVgmGrade} />
                              <span className="text-nv-ink-subtle">→</span>
                              <GradeBadge grade={row.liveVgmGrade} />
                              {row.isDrifted && (
                                <span className="text-[11px] text-nv-warn font-medium">
                                  Drifted
                                </span>
                              )}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Rebalance Log */}
              <div className="bg-nv-surface border border-nv-border rounded-lg overflow-hidden">
                <div className="px-4 py-2.5 border-b border-nv-border">
                  <h4 className="text-xs font-semibold text-nv-ink">
                    Rebalance History Log ({activeSavedBasket.rebalanceLog.length})
                  </h4>
                </div>
                {activeSavedBasket.rebalanceLog.length === 0 ? (
                  <div className="px-4 py-4 text-xs text-nv-ink-subtle">
                    No rebalances executed yet. Click &ldquo;Rebalance Now&rdquo; whenever VGM grades drift to record turnover and NSE delivery costs.
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-nv-border text-[11px] text-nv-ink-subtle bg-nv-canvas/50">
                          <th className="py-2 px-3 font-medium">Date</th>
                          <th className="py-2 px-3 font-medium text-right">Nifty 50</th>
                          <th className="py-2 px-3 font-medium text-right">Turnover</th>
                          <th className="py-2 px-3 font-medium text-right">Cost (bps)</th>
                          <th className="py-2 px-3 font-medium">Changes</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-nv-border/60">
                        {activeSavedBasket.rebalanceLog.map((ev, i) => (
                          <tr key={`${ev.dateIso}-${i}`}>
                            <td className="py-2 px-3 num text-nv-ink-muted">
                              {ev.dateIso.slice(0, 10)}
                            </td>
                            <td className="py-2 px-3 text-right num">
                              {ev.nifty50Level.toLocaleString('en-IN')}
                            </td>
                            <td className="py-2 px-3 text-right num">{ev.turnoverPct.toFixed(1)}%</td>
                            <td className="py-2 px-3 text-right num">
                              {ev.costAppliedBps.toFixed(1)} bps
                            </td>
                            <td className="py-2 px-3 text-[11px] text-nv-ink-muted">{ev.note}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      )}

      {/* MODE 3: MULTI-BASKET COMPARE VS NIFTY 50 */}
      {analyticsTab === 'COMPARE' && (
        <div className="space-y-3.5">
          <div className="bg-nv-surface border border-nv-border rounded-lg p-3.5 flex flex-wrap items-center justify-between gap-2.5">
            <div>
              <h3 className="text-xs font-semibold text-nv-ink flex items-center gap-1.5">
                <BarChart3 className="w-3.5 h-3.5 text-nv-accent" />
                Multi-Basket Relative Performance Overlay vs. Nifty 50 (^NSEI)
              </h3>
              <p className="text-[11px] text-nv-ink-subtle mt-0.5">
                Verify whether Grade A VGM leaders outperform Grade C, Grade F, and Nifty 50 over real historical NSE closes
              </p>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => handleRunCompare('QUINTILE_PROOF')}
                className={`px-3 py-1.5 text-[11px] font-medium rounded border cursor-pointer whitespace-nowrap ${
                  compareMode === 'QUINTILE_PROOF'
                    ? 'bg-nv-accent/15 text-nv-accent border-nv-accent/40'
                    : 'bg-nv-canvas text-nv-ink-muted hover:text-nv-ink border-nv-border'
                }`}
              >
                VGM Quintiles (A vs. C vs. F)
              </button>
              <button
                type="button"
                onClick={() => handleRunCompare('SAVED_BASKETS')}
                className={`px-3 py-1.5 text-[11px] font-medium rounded border cursor-pointer whitespace-nowrap ${
                  compareMode === 'SAVED_BASKETS'
                    ? 'bg-nv-accent/15 text-nv-accent border-nv-accent/40'
                    : 'bg-nv-canvas text-nv-ink-muted hover:text-nv-ink border-nv-border'
                }`}
              >
                My Saved Baskets ({Math.min(4, savedBaskets.length)})
              </button>
            </div>
          </div>

          {compareError && (
            <div className="bg-nv-negative/10 border border-nv-negative/30 rounded-lg p-3 text-xs text-nv-negative">
              {compareError}
            </div>
          )}

          <div className="bg-nv-surface border border-nv-border rounded-lg p-4">
            <div className="h-[310px] w-full">
              {compareLoading ? (
                <div className="h-full flex items-center justify-center gap-2 text-xs text-nv-ink-muted">
                  <Loader2 className="w-4 h-4 animate-spin text-nv-accent" />
                  Fetching multi-basket NSE history vs. Nifty 50...
                </div>
              ) : compareData && compareData.series.length > 1 ? (
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={compareData.series} margin={{ top: 8, right: 16, left: 0, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.12)" />
                    <XAxis dataKey="label" tick={{ fontSize: 10, fill: '#94A3B8' }} minTickGap={28} />
                    <YAxis tick={{ fontSize: 10, fill: '#94A3B8' }} domain={['auto', 'auto']} width={48} />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#0F172A',
                        borderColor: '#334155',
                        borderRadius: '8px',
                        fontSize: '11px',
                      }}
                    />
                    <Legend wrapperStyle={{ fontSize: '11px' }} />
                    <ReferenceLine y={100} stroke="#475569" strokeDasharray="3 3" />
                    <Line
                      type="monotone"
                      dataKey="nifty50"
                      name="Nifty 50 (^NSEI)"
                      stroke="#94A3B8"
                      strokeWidth={1.8}
                      strokeDasharray="4 3"
                      dot={false}
                    />
                    {compareData.baskets.map((b) => (
                      <Line
                        key={b.id}
                        type="monotone"
                        dataKey={b.id}
                        name={b.name}
                        stroke={b.color}
                        strokeWidth={2.2}
                        dot={false}
                      />
                    ))}
                  </LineChart>
                </ResponsiveContainer>
              ) : (
                <div className="h-full flex items-center justify-center text-xs text-nv-ink-subtle">
                  Select a comparison preset above to overlay baskets against Nifty 50.
                </div>
              )}
            </div>
          </div>

          {compareData && (
            <div className="bg-nv-surface border border-nv-border rounded-lg overflow-hidden">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-nv-border text-[11px] text-nv-ink-subtle bg-nv-canvas/50">
                    <th className="py-2 px-3 font-medium">Basket / Benchmark</th>
                    <th className="py-2 px-3 font-medium text-right">Stocks</th>
                    <th className="py-2 px-3 font-medium text-right">Return ({compareData.horizon})</th>
                    <th className="py-2 px-3 font-medium text-right">Alpha vs. Nifty 50</th>
                    <th className="py-2 px-3 font-medium text-right">Max Drawdown</th>
                    <th className="py-2 px-3 font-medium text-right">Sharpe</th>
                    <th className="py-2 px-3 font-medium text-right">Beta</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-nv-border/60">
                  {compareData.baskets.map((b) => (
                    <tr key={b.id} className="hover:bg-nv-surface-hover/60">
                      <td className="py-2 px-3 font-medium text-nv-ink flex items-center gap-2">
                        <span
                          className="inline-block w-2.5 h-2.5 rounded-sm shrink-0"
                          style={{ backgroundColor: b.color }}
                        />
                        {b.name}
                      </td>
                      <td className="py-2 px-3 text-right num">{b.constituentCount}</td>
                      <td
                        className={`py-2 px-3 text-right num font-semibold ${
                          b.returnPct >= 0 ? 'text-nv-positive' : 'text-nv-negative'
                        }`}
                      >
                        {formatSignedPct(b.returnPct, 2)}
                      </td>
                      <td
                        className={`py-2 px-3 text-right num font-semibold ${
                          b.alphaVsNiftyPct >= 0 ? 'text-nv-positive' : 'text-nv-negative'
                        }`}
                      >
                        {formatSignedPct(b.alphaVsNiftyPct, 2)}
                      </td>
                      <td className="py-2 px-3 text-right num text-nv-negative">
                        {b.maxDrawdownPct.toFixed(1)}%
                      </td>
                      <td className="py-2 px-3 text-right num">{b.sharpeRatio.toFixed(2)}</td>
                      <td className="py-2 px-3 text-right num">{b.beta.toFixed(2)}x</td>
                    </tr>
                  ))}
                  <tr className="bg-nv-canvas/40">
                    <td className="py-2 px-3 font-medium text-nv-ink-muted">
                      Nifty 50 (^NSEI Benchmark)
                    </td>
                    <td className="py-2 px-3 text-right num text-nv-ink-subtle">50</td>
                    <td className="py-2 px-3 text-right num font-semibold text-nv-ink">
                      {formatSignedPct(compareData.niftyReturnPct, 2)}
                    </td>
                    <td className="py-2 px-3 text-right num text-nv-ink-subtle">0.00%</td>
                    <td className="py-2 px-3 text-right num text-nv-negative">
                      {compareData.niftyMaxDrawdownPct.toFixed(1)}%
                    </td>
                    <td className="py-2 px-3 text-right num text-nv-ink-subtle">—</td>
                    <td className="py-2 px-3 text-right num text-nv-ink-subtle">1.00x</td>
                  </tr>
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
