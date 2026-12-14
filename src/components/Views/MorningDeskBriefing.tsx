import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  ArrowUpRight,
  CalendarDays,
  CandlestickChart,
  CheckCircle2,
  Eye,
  FileText,
  Sparkles,
  TrendingDown,
  TrendingUp,
  X,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Scatter,
  ScatterChart,
  Tooltip,
  XAxis,
  YAxis,
  ZAxis,
} from 'recharts';
import { extractStockVgmFactors } from '../../../server/engines/vgmEngine';
import type {
  MarketDataset,
  NavSectionId,
  StockRecord,
  TapeInstrument,
} from '../../types/market';
import { hasBrokerCredentials, type BrokerConfig } from '../Modals/BrokerIntegrationModal';
import {
  computeFlowSummary,
  computeMarketBreadth,
  computeSectorRankings,
  countAlertsByCategory,
  formatInr,
  formatInrCr,
  formatSignedPct,
  getInstitutionalMovers,
  type MoverTab,
} from '../../utils/analytics';
import {
  GradeBadge,
  QuadrantBadge,
  SectorBadge,
  SentimentBadge,
  SideBadge,
} from '../ui/Badges';
import { SectorIntradayHeatmap } from '../Sectors/SectorIntradayHeatmap';
import { MarketRegimeAndValuationStrip } from '../Briefing/MarketRegimeAndValuationStrip';
import {
  computeMarketStageStructure,
  computeNiftyValuationSnapshot,
  computeUniverseStageAnalyses,
} from '../../utils/stageAnalysisEngine';
import {
  computeFnoScannerUniverse,
  type FnoScannerRow,
} from '../../utils/fnoScannerEngine';

type ExtendedMoverTab =
  | MoverTab
  | 'long_buildup'
  | 'short_buildup'
  | 's2_long'
  | 's4_short';

const isBuildupTab = (tab: ExtendedMoverTab): boolean =>
  tab === 'long_buildup' || tab === 'short_buildup' || tab === 's2_long' || tab === 's4_short';

interface MorningDeskBriefingProps {
  dataset: MarketDataset;
  brokerConfig?: BrokerConfig;
  onStocksUpdated?: (nextStocks: StockRecord[]) => void;
  onInspectStock: (ticker: string) => void;
  onOpenReport: (ticker: string) => void;
  onOpenChart?: (ticker: string) => void;
  onNavigate: (section: NavSectionId) => void;
  onSelectSector: (sector: string) => void;
  onOpenStageScanner?: () => void;
}

function formatTapeValue(inst: TapeInstrument): string {
  if (inst.format === 'fx' || inst.format === 'vol') {
    return inst.lastValue.toFixed(2);
  }
  if (inst.symbol === 'BRENT CRUDE') {
    return `$${inst.lastValue.toFixed(2)}`;
  }
  if (inst.symbol === 'MCX GOLD') {
    return `₹${inst.lastValue.toLocaleString('en-IN')}`;
  }
  return inst.lastValue.toLocaleString('en-IN', {
    minimumFractionDigits: 1,
    maximumFractionDigits: 2,
  });
}

const MOVER_TABS: { id: ExtendedMoverTab; label: string }[] = [
  { id: 'vgm', label: 'Top VGM' },
  { id: 'gainers', label: 'Gainers' },
  { id: 'losers', label: 'Losers' },
  { id: 'delivery', label: 'Delivery' },
  { id: 'long_buildup', label: 'Long Buildup' },
  { id: 'short_buildup', label: 'Short Buildup' },
  { id: 's2_long', label: 'S2 + Long' },
  { id: 's4_short', label: 'S4 + Short' },
];

export const MorningDeskBriefing: React.FC<MorningDeskBriefingProps> = ({
  dataset,
  brokerConfig,
  onStocksUpdated,
  onInspectStock,
  onOpenReport,
  onOpenChart,
  onNavigate,
  onSelectSector,
  onOpenStageScanner,
}) => {
  const [moverTab, setMoverTab] = useState<ExtendedMoverTab>('vgm');
  const [sectorViewMode, setSectorViewMode] = useState<'QUADRANT' | 'BARS'>('QUADRANT');
  const [heatmapBuildupFilter, setHeatmapBuildupFilter] = useState<
    'ALL' | 'LONG_BUILDUP' | 'SHORT_BUILDUP' | 'SHORT_COVERING' | 'LONG_UNWINDING'
  >('ALL');
  const [heatmapSectorFilter, setHeatmapSectorFilter] = useState<string>('ALL');
  const [onboardingDismissed, setOnboardingDismissed] = useState<boolean>(() => {
    try {
      return typeof window !== 'undefined' && window.localStorage.getItem('nv_onboarding_dismissed_v1') === '1';
    } catch {
      return false;
    }
  });

  const dismissOnboarding = () => {
    setOnboardingDismissed(true);
    try {
      window.localStorage.setItem('nv_onboarding_dismissed_v1', '1');
    } catch {}
  };

  const breadth = useMemo(() => computeMarketBreadth(dataset.stocks), [dataset.stocks]);
  const flowSummary = useMemo(() => computeFlowSummary(dataset.fiiDiiFlows), [dataset.fiiDiiFlows]);
  const sectors = useMemo(() => computeSectorRankings(dataset.stocks), [dataset.stocks]);
  const stageAnalyses = useMemo(() => {
    const sectorQuadMap = new Map(sectors.map((s) => [s.sector, s.quadrant]));
    return computeUniverseStageAnalyses(dataset.stocks, {
      sectorQuadrantBySector: sectorQuadMap,
      disclosures: dataset.reg30Disclosures,
    });
  }, [dataset.stocks, sectors, dataset.reg30Disclosures]);
  const stageStructure = useMemo(
    () => computeMarketStageStructure(stageAnalyses),
    [stageAnalyses]
  );
  const hasLiveBroker = hasBrokerCredentials(brokerConfig);
  const fnoScanner = useMemo(
    () => computeFnoScannerUniverse(dataset.stocks, stageAnalyses, dataset.tape),
    [dataset.stocks, stageAnalyses, dataset.tape]
  );
  const fnoByTicker = useMemo(
    () => new Map<string, FnoScannerRow>(fnoScanner.rows.map((r) => [r.ticker.toUpperCase(), r])),
    [fnoScanner.rows]
  );
  const s2LongIdeas = useMemo(
    () =>
      fnoScanner.rows
        .filter((r) => r.buildup === 'LONG_BUILDUP' && r.stage.startsWith('STAGE_2'))
        .sort((a, b) => b.oiChangePct - a.oiChangePct || b.rsRating - a.rsRating),
    [fnoScanner.rows]
  );
  const s4ShortIdeas = useMemo(
    () =>
      fnoScanner.rows
        .filter((r) => r.buildup === 'SHORT_BUILDUP' && r.stage.startsWith('STAGE_4'))
        .sort((a, b) => b.oiChangePct - a.oiChangePct || a.rsRating - b.rsRating),
    [fnoScanner.rows]
  );
  const niftyValuation = useMemo(
    () => computeNiftyValuationSnapshot(dataset.stocks, dataset.tape, dataset.fiiDiiFlows),
    [dataset.stocks, dataset.tape, dataset.fiiDiiFlows]
  );
  const topSector = sectors[0];
  const todayEarningsCount = useMemo(
    () => dataset.calendars.filter((c) => c.category === 'EARNINGS' && c.isToday).length,
    [dataset.calendars]
  );
  const alertCounts = useMemo(
    () => countAlertsByCategory(dataset.alerts, todayEarningsCount),
    [dataset.alerts, todayEarningsCount]
  );
  const stockByTicker = useMemo(
    () => new Map(dataset.stocks.map((s) => [s.ticker.toUpperCase(), s])),
    [dataset.stocks]
  );
  const movers = useMemo(() => {
    if (!isBuildupTab(moverTab)) {
      return getInstitutionalMovers(dataset.stocks, moverTab as MoverTab, 8);
    }
    const list =
      moverTab === 'long_buildup'
        ? [...fnoScanner.rows]
            .filter((r) => r.buildup === 'LONG_BUILDUP')
            .sort((a, b) => b.oiChangePct - a.oiChangePct)
        : moverTab === 'short_buildup'
        ? [...fnoScanner.rows]
            .filter((r) => r.buildup === 'SHORT_BUILDUP')
            .sort((a, b) => b.oiChangePct - a.oiChangePct)
        : moverTab === 's2_long'
        ? s2LongIdeas
        : s4ShortIdeas;
    return list
      .slice(0, 8)
      .map((r) => stockByTicker.get(r.ticker.toUpperCase()))
      .filter((s): s is StockRecord => Boolean(s));
  }, [dataset.stocks, stockByTicker, moverTab, fnoScanner.rows, s2LongIdeas, s4ShortIdeas]);

  const last5Flows = useMemo(
    () =>
      dataset.fiiDiiFlows.slice(-5).map((f) => ({
        label: f.label,
        net: f.fiiNetCr + f.diiNetCr,
      })),
    [dataset.fiiDiiFlows]
  );

  const flowChartSeries = useMemo(() => {
    let runningNet = 0;
    return dataset.fiiDiiFlows.slice(-10).map((f) => {
      runningNet += f.fiiNetCr + f.diiNetCr;
      return {
        ...f,
        cumNetCr: Math.round(runningNet),
      };
    });
  }, [dataset.fiiDiiFlows]);

  const sectorQuadrantPoints = useMemo(
    () =>
      sectors.map((sec) => ({
        ...sec,
        zSize: Math.max(45, Math.min(240, sec.rankScore * 2.2)),
      })),
    [sectors]
  );

  const upcomingCatalysts = useMemo(() => dataset.calendars.slice(0, 3), [dataset.calendars]);
  const topNews = useMemo(() => dataset.news.slice(0, 3), [dataset.news]);
  const coveredTickers = useMemo(
    () => new Set(dataset.stocks.map((s) => s.ticker)),
    [dataset.stocks]
  );

  const topExchangeFilings = useMemo(() => {
    const all = dataset.reg30Disclosures ?? [];
    const prioritized = all.filter((d) => {
      if (d.category === 'KMP & Promoter Trades') {
        return d.insiderTrade?.action === 'OPEN MARKET BUY';
      }
      return d.category === 'M&A & Restructuring' || d.impact === 'BEAT / POSITIVE' || d.impact === 'MISS / CAUTIOUS';
    });
    // Mix operational, M&A, and KMP open-market buys so the top 5 reflects all 3 high-impact streams
    const operational = prioritized.filter(
      (d) => d.category !== 'M&A & Restructuring' && d.category !== 'KMP & Promoter Trades'
    );
    const ma = prioritized.filter((d) => d.category === 'M&A & Restructuring');
    const kmpBuys = prioritized.filter((d) => d.category === 'KMP & Promoter Trades');
    const curated = [
      ...operational.slice(0, 2),
      ...ma.slice(0, 2),
      ...kmpBuys.slice(0, 1),
    ];
    if (curated.length >= 5) return curated.slice(0, 5);
    return (prioritized.length >= 5 ? prioritized : all).slice(0, 5);
  }, [dataset.reg30Disclosures]);

  return (
    <div className="space-y-3.5" data-testid="morning-desk-briefing">
      {/* First-Run 3-Step Desk Onboarding Strip (Dismissible) */}
      {!onboardingDismissed && (
        <section
          aria-label="Desk Quick-Start Checklist"
          className="bg-nv-surface border border-nv-accent/35 rounded-lg px-4 py-3 flex flex-col gap-2.5"
        >
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-nv-accent shrink-0" />
              <span className="text-xs font-bold text-nv-ink tracking-tight">
                Quick-Start Desk Workflow
              </span>
              <span className="hidden sm:inline-block text-[10px] px-1.5 py-0.5 rounded bg-nv-accent/15 text-nv-accent font-semibold">
                3 STEPS TO CONVICTION
              </span>
            </div>
            <button
              type="button"
              onClick={dismissOnboarding}
              title="Dismiss quick-start guide"
              aria-label="Dismiss quick-start guide"
              className="p-1 rounded text-nv-ink-muted hover:text-nv-ink hover:bg-nv-canvas cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
            <button
              type="button"
              onClick={() => onNavigate('screener')}
              className="text-left bg-nv-canvas border border-nv-border hover:border-nv-accent/45 rounded px-3 py-2 transition-colors flex items-center justify-between gap-2 cursor-pointer"
            >
              <div>
                <div className="text-[11px] font-semibold text-nv-ink">
                  1. Screen Nifty 500 Setups
                </div>
                <div className="text-[10px] text-nv-ink-muted mt-0.5">
                  Filter by VGM rank, Stage 1–4 breakout, &amp; institutional accumulation.
                </div>
              </div>
              <ArrowRight className="w-3.5 h-3.5 text-nv-accent shrink-0" />
            </button>
            <button
              type="button"
              onClick={() => onInspectStock(dataset.stocks[0]?.ticker || 'RELIANCE')}
              className="text-left bg-nv-canvas border border-nv-border hover:border-nv-accent/45 rounded px-3 py-2 transition-colors flex items-center justify-between gap-2 cursor-pointer"
            >
              <div>
                <div className="text-[11px] font-semibold text-nv-ink">
                  2. Inspect Audited DCF &amp; Forensics
                </div>
                <div className="text-[10px] text-nv-ink-muted mt-0.5">
                  Verify Annual + Quarterly statements, Beneish M-Score, &amp; fair value.
                </div>
              </div>
              <ArrowRight className="w-3.5 h-3.5 text-nv-accent shrink-0" />
            </button>
            <button
              type="button"
              onClick={() => onNavigate('portfolio')}
              className="text-left bg-nv-canvas border border-nv-border hover:border-nv-accent/45 rounded px-3 py-2 transition-colors flex items-center justify-between gap-2 cursor-pointer"
            >
              <div>
                <div className="text-[11px] font-semibold text-nv-ink">
                  3. Configure Telegram Risk Bot
                </div>
                <div className="text-[10px] text-nv-ink-muted mt-0.5">
                  Set Owner Chat ID, risk-per-trade %, &amp; automated client broadcasts.
                </div>
              </div>
              <ArrowRight className="w-3.5 h-3.5 text-nv-accent shrink-0" />
            </button>
          </div>
        </section>
      )}

      {/* TIER 1: Live Index, FX & Commodity Tape (full-width adaptive grid) */}
      <section aria-label="Live Index, FX and Commodity Tape">
        <div
          className={`grid grid-cols-2 sm:grid-cols-3 gap-2.5 ${
            dataset.tape.length <= 6 ? 'xl:grid-cols-6' : 'xl:grid-cols-7'
          }`}
        >
          {dataset.tape.map((item) => {
            const isPositive = item.change1dPct >= 0;
            // For India VIX, falling volatility is risk-on emerald; otherwise positive return is emerald
            const colorHex =
              item.symbol === 'INDIA VIX'
                ? isPositive
                  ? 'var(--nv-negative)'
                  : 'var(--nv-positive)'
                : isPositive
                ? 'var(--nv-positive)'
                : 'var(--nv-negative)';
            const textCls =
              item.symbol === 'INDIA VIX'
                ? isPositive
                  ? 'text-nv-negative'
                  : 'text-nv-positive'
                : isPositive
                ? 'text-nv-positive'
                : 'text-nv-negative';
            const sparkData = item.sparkline.map((v, i) => ({ i, v }));

            return (
              <div
                key={item.id}
                className="bg-nv-surface border border-nv-border hover:border-nv-border-strong rounded-lg px-3 py-2.5 transition-colors flex flex-col justify-between min-w-0"
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="text-[11px] font-semibold tracking-wide text-nv-ink-muted truncate">
                    {item.symbol}
                  </span>
                  <span className={`num text-[11px] font-semibold shrink-0 whitespace-nowrap ${textCls}`}>
                    {formatSignedPct(item.change1dPct)}
                  </span>
                </div>

                <div className="num text-[17px] font-bold tracking-[-0.02em] text-nv-ink leading-tight mt-1 whitespace-nowrap">
                  {formatTapeValue(item)}
                </div>

                <div className="w-full h-[24px] mt-1.5">
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={sparkData} margin={{ top: 2, right: 0, bottom: 0, left: 0 }}>
                      <defs>
                        <linearGradient id={`spark-${item.id}`} x1="0" y1="0" x2="0" y2="1">
                          <stop offset="5%" stopColor={colorHex} stopOpacity={0.32} />
                          <stop offset="95%" stopColor={colorHex} stopOpacity={0} />
                        </linearGradient>
                      </defs>
                      <Area
                        type="monotone"
                        dataKey="v"
                        stroke={colorHex}
                        strokeWidth={1.5}
                        fill={`url(#spark-${item.id})`}
                        isAnimationActive={false}
                      />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* TIER 2: 4-Card Institutional Pulse Strip */}
      <section aria-label="Institutional Pulse Strip">
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3">
          {/* Card 1: FII / DII Net Cash Flow */}
          <div className="bg-nv-surface border border-nv-border rounded-lg p-3.5 flex flex-col justify-between">
            <div className="space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-nv-ink-muted whitespace-nowrap">
                  FII / DII Net
                </span>
                <span
                  className={`text-[11px] font-medium whitespace-nowrap shrink-0 ${
                    flowSummary.last5NetCr >= 0
                      ? 'text-nv-positive'
                      : 'text-nv-negative'
                  }`}
                >
                  {flowSummary.regime}
                </span>
              </div>
              <div className="type-kpi text-nv-ink whitespace-nowrap">
                {formatInrCr(flowSummary.latestNetCr, true)}
              </div>
            </div>

            <div className="flex items-end justify-between gap-3 mt-2">
              <div className="space-y-0.5 text-[11px] shrink-0">
                <div className="flex items-center gap-2">
                  <span className="text-nv-ink-subtle w-6">FII</span>
                  <span
                    className={`num font-semibold whitespace-nowrap ${
                      flowSummary.latestFiiCr >= 0 ? 'text-nv-positive' : 'text-nv-negative'
                    }`}
                  >
                    {formatInrCr(flowSummary.latestFiiCr, true)}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-nv-ink-subtle w-6">DII</span>
                  <span
                    className={`num font-semibold whitespace-nowrap ${
                      flowSummary.latestDiiCr >= 0 ? 'text-nv-positive' : 'text-nv-negative'
                    }`}
                  >
                    {formatInrCr(flowSummary.latestDiiCr, true)}
                  </span>
                </div>
              </div>

              <div className="w-[116px] h-[42px] shrink-0">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={last5Flows} margin={{ top: 2, right: 0, left: 0, bottom: 2 }}>
                    <ReferenceLine y={0} stroke="var(--nv-chart-grid)" />
                    <Tooltip
                      cursor={{ fill: 'var(--nv-surface-hover)', opacity: 0.55 }}
                      contentStyle={{
                        backgroundColor: 'var(--nv-chart-tooltip-bg)',
                        borderColor: 'var(--nv-chart-tooltip-border)',
                        borderRadius: 6,
                        fontSize: 10,
                        fontFamily: 'JetBrains Mono, monospace',
                      }}
                      formatter={(val) => [formatInrCr(Number(val), true), 'Net']}
                    />
                    <Bar dataKey="net" radius={[2, 2, 2, 2]} isAnimationActive={false}>
                      {last5Flows.map((entry, index) => (
                        <Cell
                          key={`cell-${index}`}
                          fill={entry.net >= 0 ? 'var(--nv-positive)' : 'var(--nv-negative)'}
                        />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>

          {/* Card 2: Market Breadth */}
          <div className="bg-nv-surface border border-nv-border rounded-lg p-3.5 flex flex-col justify-between">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-nv-ink-muted whitespace-nowrap">
                Market Breadth
              </span>
              <span className="num text-[11px] font-semibold whitespace-nowrap shrink-0">
                <span className="text-nv-positive">{breadth.advancers} Adv</span>
                <span className="text-nv-ink-subtle mx-1">/</span>
                <span className="text-nv-negative">{breadth.decliners} Dec</span>
              </span>
            </div>

            <div className="space-y-2 mt-2.5">
              <div>
                <div className="flex items-center justify-between text-[11px] mb-1">
                  <span className="text-nv-ink-2">Above 50-DMA</span>
                  <span className="num font-semibold text-nv-positive whitespace-nowrap">
                    {breadth.above50Pct.toFixed(1)}% ({breadth.above50Count}/{breadth.total})
                  </span>
                </div>
                <div className="h-1.5 bg-nv-surface-2 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-nv-positive rounded-full"
                    style={{ width: `${Math.min(100, breadth.above50Pct)}%` }}
                  />
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between text-[11px] mb-1">
                  <span className="text-nv-ink-2">Above 200-DMA</span>
                  <span className="num font-semibold text-nv-accent whitespace-nowrap">
                    {breadth.above200Pct.toFixed(1)}% ({breadth.above200Count}/{breadth.total})
                  </span>
                </div>
                <div className="h-1.5 bg-nv-surface-2 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-nv-accent rounded-full"
                    style={{ width: `${Math.min(100, breadth.above200Pct)}%` }}
                  />
                </div>
              </div>
            </div>
          </div>

          {/* Card 3: Leading Sector */}
          <div className="bg-nv-surface border border-nv-border rounded-lg p-3.5 flex flex-col justify-between">
            <div className="space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-nv-ink-muted whitespace-nowrap">
                  Leading Sector
                </span>
                {topSector && <QuadrantBadge quadrant={topSector.quadrant} />}
              </div>
              <div className="flex items-baseline justify-between gap-2 min-w-0">
                <span
                  className="text-[16px] font-bold tracking-[-0.02em] text-nv-ink font-display truncate min-w-0"
                  title={topSector?.sector}
                >
                  {topSector?.sector}
                </span>
                <span className="num text-xs font-semibold text-nv-accent shrink-0 whitespace-nowrap">
                  {topSector?.rankScore}/100
                </span>
              </div>
            </div>

            <div className="flex items-center justify-between gap-2 mt-2.5 pt-2 border-t border-nv-border/80 text-[11px]">
              <div className="whitespace-nowrap">
                <span className="text-nv-ink-subtle">1M Rel: </span>
                <span className="num font-semibold text-nv-positive">
                  {formatSignedPct(topSector?.relativeReturn1mPct ?? 0)}
                </span>
              </div>
              <button
                type="button"
                onClick={() => topSector && onSelectSector(topSector.sector)}
                className="inline-flex items-center gap-1 text-nv-accent hover:text-nv-accent font-medium cursor-pointer whitespace-nowrap"
              >
                <span>Leader: {topSector?.leaderTicker}</span>
                <ArrowUpRight className="w-3 h-3" />
              </button>
            </div>
          </div>

          {/* Card 4: Active Desk Alerts Summary */}
          <div className="bg-nv-surface border border-nv-border rounded-lg p-3.5 flex flex-col justify-between">
            <div className="space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-nv-ink-muted whitespace-nowrap">
                  Desk Alerts
                </span>
                <span className="inline-flex items-center gap-1 text-[11px] font-medium text-nv-negative whitespace-nowrap shrink-0">
                  <AlertTriangle className="w-3 h-3" />
                  Action Req
                </span>
              </div>
              <div className="type-kpi text-nv-ink whitespace-nowrap">
                {alertCounts.total} Active Signals
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2 mt-2.5 pt-2 border-t border-nv-border/80 text-center">
              <div>
                <div className="num text-xs font-bold text-nv-negative">
                  {alertCounts.thesisBreaks}
                </div>
                <div className="text-[11px] text-nv-ink-muted whitespace-nowrap">Thesis Breaks</div>
              </div>
              <div className="border-x border-nv-border">
                <div className="num text-xs font-bold text-nv-accent">
                  {alertCounts.forensicFlags}
                </div>
                <div className="text-[11px] text-nv-ink-muted whitespace-nowrap">Forensic Flags</div>
              </div>
              <div>
                <div className="num text-xs font-bold text-nv-info">
                  {alertCounts.todayEarnings}
                </div>
                <div className="text-[11px] text-nv-ink-muted whitespace-nowrap">Today Earnings</div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* TIER 2.25: Market Stage 1-4 Structure & Nifty 50 Valuation Thermometer */}
      <MarketRegimeAndValuationStrip
        structure={stageStructure}
        valuation={niftyValuation}
        stocks={dataset.stocks}
        fiiDiiFlows={dataset.fiiDiiFlows}
        onOpenStageScanner={() =>
          onOpenStageScanner ? onOpenStageScanner() : onNavigate('screener')
        }
      />

      {/* TIER 2.5: Daily Intraday Sector Heatmap (vs Prev Close / vs Today's Open) */}
      <SectorIntradayHeatmap
        stocks={dataset.stocks}
        brokerConfig={brokerConfig}
        onStocksUpdated={onStocksUpdated}
        onInspectStock={onInspectStock}
        onOpenChart={onOpenChart}
        onSelectSector={onSelectSector}
      />

      {/* TIER 3: Main 12-Column Analytical Grid */}
      <section className="grid grid-cols-1 xl:grid-cols-12 gap-3.5 items-start">
        {/* LEFT 8 COLUMNS */}
        <div className="xl:col-span-8 flex flex-col gap-3.5 min-w-0">
          {/* Top Panel: Nifty 500 Institutional Movers */}
          <div className="bg-nv-surface border border-nv-border rounded-lg overflow-hidden">
            <div className="px-3.5 py-2.5 border-b border-nv-border flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <h2 className="type-section text-nv-ink">
                  Nifty 500 Institutional Movers
                </h2>
                <button
                  type="button"
                  onClick={() => onNavigate('screener')}
                  className="text-xs text-nv-accent hover:text-nv-accent font-medium cursor-pointer"
                >
                  Full Screener ({dataset.stocks.length}) →
                </button>
              </div>

              <div
                role="tablist"
                aria-label="Institutional Movers Filter"
                className="flex flex-wrap items-center gap-1 bg-nv-canvas p-0.5 rounded-md border border-nv-border"
              >
                {MOVER_TABS.map((t) => {
                  const active = moverTab === t.id;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => setMoverTab(t.id)}
                      className={`px-2.5 py-1 text-[11px] font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
                        active
                          ? 'bg-nv-surface-2 text-nv-ink border border-nv-border-strong'
                          : 'text-nv-ink-muted hover:text-nv-ink border border-transparent'
                      }`}
                    >
                      {t.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-[13px] border-collapse">
                <thead>
                  <tr className="bg-nv-chrome border-b border-nv-border text-[11px] uppercase tracking-wider text-nv-ink-muted">
                    <th className="text-left font-medium px-3.5 py-2">Ticker / Company</th>
                    <th className="text-left font-medium px-2 py-2">Sector</th>
                    <th className="text-right font-medium px-2.5 py-2">CMP (INR)</th>
                    <th className="text-right font-medium px-2.5 py-2">1D %</th>
                    <th className="text-center font-medium px-2 py-2">V / G / M / VGM</th>
                    <th className="text-right font-medium px-2.5 py-2">Fwd P/E</th>
                    <th className="text-right font-medium px-2.5 py-2">ROE %</th>
                    {moverTab === 'delivery' && (
                      <th className="text-right font-medium px-2.5 py-2">Deliv %</th>
                    )}
                    {isBuildupTab(moverTab) && (
                      <>
                        <th
                          className="text-right font-medium px-2.5 py-2"
                          title="Live futures OI % change activates automatically when a broker feed is connected"
                        >
                          Live OI Δ%
                        </th>
                        <th className="text-right font-medium px-2 py-2">Stage</th>
                      </>
                    )}
                    <th className="text-right font-medium px-3.5 py-2">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-nv-border/60">
                  {movers.map((stock) => {
                    const up = stock.change1dPct >= 0;
                    return (
                      <tr
                        key={stock.ticker}
                        className="hover:bg-nv-surface-hover/80 transition-colors"
                      >
                        <td className="px-3.5 py-2">
                          <button
                            type="button"
                            onClick={() => onInspectStock(stock.ticker)}
                            className="text-left group cursor-pointer"
                          >
                            <div className="font-mono font-semibold text-nv-ink group-hover:text-nv-accent transition-colors">
                              {stock.ticker}
                            </div>
                            <div className="text-[11px] text-nv-ink-muted truncate max-w-[170px]">
                              {stock.name}
                            </div>
                          </button>
                        </td>
                        <td className="px-2 py-2">
                          <SectorBadge sector={stock.sector ?? 'Unclassified'} />
                        </td>
                        <td className="num text-right px-2.5 py-2 font-semibold text-nv-ink">
                          {formatInr(stock.cmp)}
                        </td>
                        <td
                          className={`num text-right px-2.5 py-2 font-semibold ${
                            up ? 'text-nv-positive' : 'text-nv-negative'
                          }`}
                        >
                          {formatSignedPct(stock.change1dPct)}
                        </td>
                        <td
                          className="px-2 py-2"
                          title={(() => {
                            const f = extractStockVgmFactors(stock);
                            return `Uniform Default (33.3% V/G/M) · V ${f.vScore?.toFixed(1) ?? '—'} · G ${f.gScore?.toFixed(1) ?? '—'} · M ${f.mScore?.toFixed(1) ?? '—'} · Comp VGM ${f.compositeVgm?.toFixed(1) ?? '—'} · Rank ${stock.vgmScore}p (${f.vgmGrade ?? stock.vgmGrade})`;
                          })()}
                        >
                          {(() => {
                            const f = extractStockVgmFactors(stock);
                            return (
                              <div className="flex items-center justify-center gap-1">
                                <GradeBadge grade={f.vGrade ?? stock.vGrade} />
                                <GradeBadge grade={f.gGrade ?? stock.gGrade} />
                                <GradeBadge grade={f.mGrade ?? stock.mGrade} />
                                <span className="num text-[11px] font-semibold text-nv-ink-2 ml-0.5">
                                  {f.compositeVgm !== null ? f.compositeVgm.toFixed(1) : '—'}
                                </span>
                                <GradeBadge grade={f.vgmGrade ?? stock.vgmGrade} emphasis />
                              </div>
                            );
                          })()}
                        </td>
                        <td className="num text-right px-2.5 py-2 text-nv-ink-2">
                          {stock.fwdPe.toFixed(1)}x
                        </td>
                        <td className="num text-right px-2.5 py-2 text-nv-ink-2">
                          {stock.roePct.toFixed(1)}%
                        </td>
                        {moverTab === 'delivery' && (
                          <td className="num text-right px-2.5 py-2 font-semibold text-nv-accent">
                            {stock.deliveryPct.toFixed(1)}%
                          </td>
                        )}
                        {isBuildupTab(moverTab) && (() => {
                          const fnoRow = fnoByTicker.get(stock.ticker.toUpperCase());
                          return (
                            <>
                              <td className="num text-right px-2.5 py-2 text-[11px] font-mono text-nv-ink-subtle">
                                {hasLiveBroker ? 'Live feed' : 'Broker req.'}
                              </td>
                              <td className="num text-right px-2 py-2 text-[11px] font-mono text-nv-ink-2">
                                {fnoRow?.stageShortBadge ?? '—'}
                              </td>
                            </>
                          );
                        })()}
                        <td className="px-3.5 py-2 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => onInspectStock(stock.ticker)}
                              aria-label={`Inspect ${stock.ticker}`}
                              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-nv-ink-2 bg-nv-canvas hover:bg-nv-surface-hover border border-nv-border rounded transition-colors cursor-pointer"
                            >
                              <Eye className="w-3 h-3 text-nv-ink-muted" />
                              Inspect
                            </button>
                            {onOpenChart && (
                              <button
                                type="button"
                                onClick={() => onOpenChart(stock.ticker)}
                                aria-label={`Chart ${stock.ticker}`}
                                title={`Open ${stock.ticker} in Charts Terminal`}
                                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-nv-ink-2 bg-nv-canvas hover:bg-nv-surface-hover border border-nv-border rounded transition-colors cursor-pointer"
                              >
                                <CandlestickChart className="w-3 h-3 text-nv-accent" />
                                Chart
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => onOpenReport(stock.ticker)}
                              aria-label={`Report for ${stock.ticker}`}
                              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-nv-accent bg-nv-accent/10 hover:bg-nv-accent/20 border border-nv-accent/30 rounded transition-colors cursor-pointer"
                            >
                              <FileText className="w-3 h-3" />
                              Report
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* Bottom Split: 2 Equal Side-by-Side Cards */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
            {/* (a) Sector Performance & Rotation */}
            <div className="bg-nv-surface border border-nv-border rounded-lg overflow-hidden flex flex-col">
              <div className="px-3.5 py-2.5 border-b border-nv-border flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <h2 className="type-section text-nv-ink truncate">
                    Sector Performance &amp; Rotation
                  </h2>
                  <button
                    type="button"
                    onClick={() => onNavigate('sectors')}
                    className="text-xs text-nv-accent hover:text-nv-accent font-medium cursor-pointer shrink-0"
                  >
                    RRG Map →
                  </button>
                </div>
                <div
                  className="inline-flex items-center gap-0.5 bg-nv-canvas p-0.5 rounded border border-nv-border text-[11px]"
                  role="group"
                  aria-label="Sector visualization mode"
                >
                  <button
                    type="button"
                    onClick={() => setSectorViewMode('QUADRANT')}
                    className={`px-2 py-0.5 rounded cursor-pointer whitespace-nowrap ${
                      sectorViewMode === 'QUADRANT'
                        ? 'bg-nv-accent/15 text-nv-accent font-semibold'
                        : 'text-nv-ink-muted hover:text-nv-ink'
                    }`}
                  >
                    Quadrant
                  </button>
                  <button
                    type="button"
                    onClick={() => setSectorViewMode('BARS')}
                    className={`px-2 py-0.5 rounded cursor-pointer whitespace-nowrap ${
                      sectorViewMode === 'BARS'
                        ? 'bg-nv-accent/15 text-nv-accent font-semibold'
                        : 'text-nv-ink-muted hover:text-nv-ink'
                    }`}
                  >
                    List
                  </button>
                </div>
              </div>

              {sectorViewMode === 'QUADRANT' ? (
                <div className="p-3 flex-1 flex flex-col justify-between gap-2.5">
                  <div className="h-[205px] w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <ScatterChart margin={{ top: 10, right: 14, bottom: 8, left: -12 }}>
                        <CartesianGrid strokeDasharray="3 3" stroke="var(--nv-chart-grid)" />
                        <XAxis
                          type="number"
                          dataKey="rsRatio"
                          name="RS-Ratio"
                          domain={['auto', 'auto']}
                          tick={{ fill: 'var(--nv-chart-axis)', fontSize: 11, fontFamily: 'JetBrains Mono' }}
                          axisLine={{ stroke: 'var(--nv-chart-grid)' }}
                          tickLine={false}
                        />
                        <YAxis
                          type="number"
                          dataKey="rsMomentum"
                          name="RS-Momentum"
                          domain={['auto', 'auto']}
                          tick={{ fill: 'var(--nv-chart-axis)', fontSize: 11, fontFamily: 'JetBrains Mono' }}
                          axisLine={false}
                          tickLine={false}
                        />
                        <ZAxis type="number" dataKey="zSize" range={[45, 220]} />
                        <ReferenceLine x={100} stroke="var(--nv-border-strong)" strokeDasharray="4 4" />
                        <ReferenceLine y={100} stroke="var(--nv-border-strong)" strokeDasharray="4 4" />
                        <Tooltip
                          cursor={{ strokeDasharray: '3 3', stroke: 'var(--nv-border-strong)' }}
                          content={({ active, payload }) => {
                            if (!active || !payload || !payload[0]) return null;
                            const sec = payload[0].payload as (typeof sectorQuadrantPoints)[number] | undefined;
                            if (!sec) return null;
                            return (
                              <div
                                className="px-2.5 py-2 rounded-md border shadow-sm text-[11px] font-mono space-y-0.5"
                                style={{
                                  backgroundColor: 'var(--nv-chart-tooltip-bg)',
                                  borderColor: 'var(--nv-chart-tooltip-border)',
                                  color: 'var(--nv-ink)',
                                }}
                              >
                                <div className="font-sans font-semibold text-nv-ink">
                                  {sec.sector} · {sec.quadrant}
                                </div>
                                <div className="text-nv-ink-2">
                                  RS {sec.rsRatio.toFixed(1)} · Mom {sec.rsMomentum.toFixed(1)}
                                </div>
                                <div className="flex items-center gap-2">
                                  <span className={sec.change1dPct >= 0 ? 'text-nv-positive' : 'text-nv-negative'}>
                                    1D {formatSignedPct(sec.change1dPct)}
                                  </span>
                                  <span className={sec.change1mPct >= 0 ? 'text-nv-positive' : 'text-nv-negative'}>
                                    1M {formatSignedPct(sec.change1mPct)}
                                  </span>
                                </div>
                                <div className="text-[11px] text-nv-ink-muted">
                                  Leader: {sec.leaderTicker} · Click to inspect
                                </div>
                              </div>
                            );
                          }}
                        />
                        <Scatter
                          data={sectorQuadrantPoints}
                          cursor="pointer"
                          onClick={(node: unknown) => {
                            const secName =
                              (node as { sector?: string; payload?: { sector?: string } })?.sector ??
                              (node as { payload?: { sector?: string } })?.payload?.sector;
                            if (secName) onSelectSector(secName);
                          }}
                        >
                          {sectorQuadrantPoints.map((sec) => {
                            const fill =
                              sec.quadrant === 'LEADING'
                                ? 'var(--nv-positive)'
                                : sec.quadrant === 'IMPROVING'
                                ? 'var(--nv-info)'
                                : sec.quadrant === 'WEAKENING'
                                ? 'var(--nv-warn)'
                                : 'var(--nv-negative)';
                            return <Cell key={sec.sector} fill={fill} fillOpacity={0.85} />;
                          })}
                        </Scatter>
                      </ScatterChart>
                    </ResponsiveContainer>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-nv-border/70">
                    {sectors.slice(0, 8).map((sec) => {
                      const dotColor =
                        sec.quadrant === 'LEADING'
                          ? 'bg-nv-positive'
                          : sec.quadrant === 'IMPROVING'
                          ? 'bg-nv-info'
                          : sec.quadrant === 'WEAKENING'
                          ? 'bg-nv-warn'
                          : 'bg-nv-negative';
                      return (
                        <button
                          key={sec.sector}
                          type="button"
                          onClick={() => onSelectSector(sec.sector)}
                          className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded bg-nv-canvas hover:bg-nv-surface-hover border border-nv-border text-[11px] cursor-pointer"
                        >
                          <span className={`w-1.5 h-1.5 rounded-full ${dotColor}`} />
                          <span className="font-medium text-nv-ink">{sec.sector}</span>
                          <span
                            className={`num font-mono text-[11px] ${
                              sec.change1mPct >= 0 ? 'text-nv-positive' : 'text-nv-negative'
                            }`}
                          >
                            {formatSignedPct(sec.change1mPct, 1)}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ) : (
                <div className="p-3 space-y-2 flex-1">
                  {sectors.map((sec) => {
                    const barPct = Math.max(8, Math.min(100, sec.rankScore));
                    const barColor =
                      sec.quadrant === 'LEADING'
                        ? 'bg-nv-positive'
                        : sec.quadrant === 'IMPROVING'
                        ? 'bg-nv-info'
                        : sec.quadrant === 'WEAKENING'
                        ? 'bg-nv-warn'
                        : 'bg-nv-negative';

                    return (
                      <button
                        key={sec.sector}
                        type="button"
                        onClick={() => onSelectSector(sec.sector)}
                        className="w-full text-left p-2 rounded-md bg-nv-canvas hover:bg-nv-surface-hover border border-nv-border transition-colors cursor-pointer"
                      >
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="font-semibold text-nv-ink w-14">
                              {sec.sector}
                            </span>
                            <QuadrantBadge quadrant={sec.quadrant} />
                          </div>
                          <div className="flex items-center gap-3 num text-xs shrink-0">
                            <span
                              className={
                                sec.change1dPct >= 0 ? 'text-nv-positive' : 'text-nv-negative'
                              }
                            >
                              1D {formatSignedPct(sec.change1dPct)}
                            </span>
                            <span
                              className={`font-semibold ${
                                sec.change1mPct >= 0 ? 'text-nv-positive' : 'text-nv-negative'
                              }`}
                            >
                              1M {formatSignedPct(sec.change1mPct)}
                            </span>
                          </div>
                        </div>
                        <div className="mt-1.5 flex items-center gap-2">
                          <div className="flex-1 h-1.5 bg-nv-surface-2 rounded-full overflow-hidden">
                            <div
                              className={`h-full rounded-full ${barColor}`}
                              style={{ width: `${barPct}%` }}
                            />
                          </div>
                          <span className="num text-[11px] text-nv-ink-muted w-[62px] whitespace-nowrap shrink-0 text-right">
                            RS {sec.rsRatio.toFixed(1)}
                          </span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* (b) 10-Session FII vs. DII Net Flows (INR Cr) */}
            <div className="bg-nv-surface border border-nv-border rounded-lg overflow-hidden flex flex-col">
              <div className="px-3.5 py-2.5 border-b border-nv-border flex items-center justify-between gap-2">
                <div>
                  <h2 className="type-section text-nv-ink">
                    10-Session FII vs. DII Net Flows (INR Cr)
                  </h2>
                  <div className="flex items-center gap-3 mt-0.5 text-[11px] num">
                    <span className="text-nv-accent">
                      FII MTD: {formatInrCr(flowSummary.mtdFiiCr, true)}
                    </span>
                    <span className="text-nv-positive">
                      DII MTD: {formatInrCr(flowSummary.mtdDiiCr, true)}
                    </span>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => onNavigate('flows')}
                  className="text-xs text-nv-accent hover:text-nv-accent font-medium cursor-pointer shrink-0"
                >
                  Details →
                </button>
              </div>

              <div className="p-3 flex-1 min-h-[250px] flex flex-col">
                <div className="flex-1 min-h-[215px]">
                  <ResponsiveContainer width="100%" height="100%">
                    <ComposedChart
                      data={flowChartSeries}
                      margin={{ top: 8, right: 6, left: -12, bottom: 0 }}
                    >
                      <CartesianGrid strokeDasharray="3 3" stroke="var(--nv-chart-grid)" vertical={false} />
                      <XAxis
                        dataKey="label"
                        tick={{ fill: 'var(--nv-chart-axis)', fontSize: 10 }}
                        axisLine={{ stroke: 'var(--nv-chart-grid)' }}
                        tickLine={false}
                      />
                      <YAxis
                        tick={{ fill: 'var(--nv-chart-axis)', fontSize: 10, fontFamily: 'JetBrains Mono' }}
                        axisLine={false}
                        tickLine={false}
                      />
                      <ReferenceLine y={0} stroke="var(--nv-border-strong)" />
                      <Tooltip
                        cursor={{ fill: 'var(--nv-surface-hover)', opacity: 0.55 }}
                        contentStyle={{
                          backgroundColor: 'var(--nv-chart-tooltip-bg)',
                          borderColor: 'var(--nv-chart-tooltip-border)',
                          borderRadius: 6,
                          fontSize: 11,
                          fontFamily: 'JetBrains Mono, monospace',
                        }}
                        formatter={(val, name) => [
                          formatInrCr(Number(val), true),
                          name === 'fiiNetCr'
                            ? 'FII Net'
                            : name === 'diiNetCr'
                            ? 'DII Net'
                            : '10D Cumulative Net',
                        ]}
                      />
                      <Bar
                        dataKey="fiiNetCr"
                        name="fiiNetCr"
                        fill="var(--nv-accent)"
                        radius={[2, 2, 0, 0]}
                        maxBarSize={14}
                      />
                      <Bar
                        dataKey="diiNetCr"
                        name="diiNetCr"
                        fill="var(--nv-positive)"
                        radius={[2, 2, 0, 0]}
                        maxBarSize={14}
                      />
                      <Line
                        type="monotone"
                        dataKey="cumNetCr"
                        name="cumNetCr"
                        stroke="#38BDF8"
                        strokeWidth={2}
                        dot={false}
                      />
                    </ComposedChart>
                  </ResponsiveContainer>
                </div>

                <div className="pt-2 mt-1 border-t border-nv-border flex items-center justify-between text-[11px]">
                  <div className="flex items-center gap-3">
                    <span className="inline-flex items-center gap-1.5 text-nv-ink-2">
                      <span className="w-2.5 h-2.5 rounded-xs bg-nv-accent" />
                      FII Cash
                    </span>
                    <span className="inline-flex items-center gap-1.5 text-nv-ink-2">
                      <span className="w-2.5 h-2.5 rounded-xs bg-nv-positive" />
                      DII Cash
                    </span>
                    <span className="inline-flex items-center gap-1.5 text-nv-ink-2">
                      <span className="w-2.5 h-0.5 bg-[#38BDF8]" />
                      Cum Net
                    </span>
                  </div>
                  <span
                    className={`num font-semibold ${
                      flowSummary.mtdNetCr >= 0 ? 'text-nv-positive' : 'text-nv-negative'
                    }`}
                  >
                    Combined ({dataset.fiiDiiFlows.length}D): {formatInrCr(flowSummary.mtdNetCr, true)}
                  </span>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* RIGHT 4 COLUMNS: F&O Buildup & Two-Side Trade Ideas (Replaces Exchange Filings & Alerts) */}
        <div className="xl:col-span-4 flex flex-col gap-3.5 min-w-0">
          <div
            className="bg-nv-surface border border-nv-border rounded-lg overflow-hidden"
            data-testid="briefing-fno-buildup-pulse"
          >
            <div className="px-3.5 py-2.5 border-b border-nv-border flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <h2 className="type-section text-nv-ink truncate">
                  F&amp;O Buildup &amp; Two-Side Setups
                </h2>
                <span
                  className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-nv-canvas border border-nv-border text-nv-ink-subtle shrink-0"
                  title="No estimated OI is displayed. Connect a live broker feed to stream exact futures OI Δ%."
                >
                  {hasLiveBroker ? 'Live Broker' : 'OI: Broker Req.'}
                </span>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('options-opstra')}
                className="text-xs text-nv-accent hover:text-nv-accent font-medium cursor-pointer whitespace-nowrap shrink-0"
              >
                F&amp;O Studio →
              </button>
            </div>

            <div className="p-3.5 space-y-3">
              {/* 4-Quadrant Counts */}
              {(() => {
                const s = fnoScanner.summary;
                const total = Math.max(
                  1,
                  s.longBuildupCount + s.shortBuildupCount + s.shortCoveringCount + s.longUnwindingCount
                );
                return (
                  <div className="space-y-2">
                    <div className="h-1.5 w-full rounded-full overflow-hidden flex bg-nv-canvas">
                      <div className="h-full bg-nv-positive" style={{ width: `${(s.longBuildupCount / total) * 100}%` }} />
                      <div className="h-full bg-nv-info" style={{ width: `${(s.shortCoveringCount / total) * 100}%` }} />
                      <div className="h-full bg-nv-warn" style={{ width: `${(s.longUnwindingCount / total) * 100}%` }} />
                      <div className="h-full bg-nv-negative" style={{ width: `${(s.shortBuildupCount / total) * 100}%` }} />
                    </div>
                    <div className="grid grid-cols-4 gap-1.5 text-center">
                      <button
                        type="button"
                        onClick={() => setMoverTab('long_buildup')}
                        className="bg-nv-canvas border border-nv-border rounded py-1.5 hover:border-nv-positive/50 cursor-pointer"
                      >
                        <div className="num text-xs font-bold text-nv-positive">{s.longBuildupCount}</div>
                        <div className="text-[9.5px] text-nv-ink-subtle">Long</div>
                      </button>
                      <button
                        type="button"
                        onClick={() => setMoverTab('short_buildup')}
                        className="bg-nv-canvas border border-nv-border rounded py-1.5 hover:border-nv-negative/50 cursor-pointer"
                      >
                        <div className="num text-xs font-bold text-nv-negative">{s.shortBuildupCount}</div>
                        <div className="text-[9.5px] text-nv-ink-subtle">Short</div>
                      </button>
                      <div className="bg-nv-canvas border border-nv-border rounded py-1.5">
                        <div className="num text-xs font-bold text-nv-info">{s.shortCoveringCount}</div>
                        <div className="text-[9.5px] text-nv-ink-subtle">Cover</div>
                      </div>
                      <div className="bg-nv-canvas border border-nv-border rounded py-1.5">
                        <div className="num text-xs font-bold text-nv-warn">{s.longUnwindingCount}</div>
                        <div className="text-[9.5px] text-nv-ink-subtle">Unwind</div>
                      </div>
                    </div>
                  </div>
                );
              })()}

              {/* Top S2 + Long Buildup */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-[10.5px] font-bold uppercase tracking-wider text-nv-positive">
                    ▲ S2 + Long Buildup
                  </span>
                  <button
                    type="button"
                    onClick={() => setMoverTab('s2_long')}
                    className="text-[10px] text-nv-ink-muted hover:text-nv-ink cursor-pointer"
                  >
                    View all ({s2LongIdeas.length})
                  </button>
                </div>
                <div className="divide-y divide-nv-border/60">
                  {s2LongIdeas.slice(0, 3).map((r) => (
                    <button
                      key={r.ticker}
                      type="button"
                      onClick={() => onInspectStock(r.ticker)}
                      className="w-full py-1.5 flex items-center justify-between gap-2 text-left hover:bg-nv-surface-hover/50 px-1 -mx-1 rounded cursor-pointer"
                    >
                      <div className="min-w-0">
                        <span className="font-mono text-xs font-bold text-nv-ink">{r.ticker}</span>
                        <span className="ml-1.5 text-[10px] font-mono text-nv-ink-subtle">{r.stageShortBadge}</span>
                      </div>
                      <div className="flex items-center gap-2 num text-[11px] shrink-0">
                        <span className="text-nv-ink-subtle font-mono text-[10px]">
                          {hasLiveBroker ? 'OI Live' : 'OI Pending'}
                        </span>
                        <span className="text-nv-positive font-semibold">{formatSignedPct(r.change1dPct)}</span>
                      </div>
                    </button>
                  ))}
                  {s2LongIdeas.length === 0 && (
                    <div className="text-[11px] text-nv-ink-subtle py-1">No active S2 + Long setups right now.</div>
                  )}
                </div>
              </div>

              {/* Top S4 + Short Buildup */}
              <div className="space-y-1.5 pt-2 border-t border-nv-border/70">
                <div className="flex items-center justify-between">
                  <span className="text-[10.5px] font-bold uppercase tracking-wider text-nv-negative">
                    ▼ S4 + Short Buildup
                  </span>
                  <button
                    type="button"
                    onClick={() => setMoverTab('s4_short')}
                    className="text-[10px] text-nv-ink-muted hover:text-nv-ink cursor-pointer"
                  >
                    View all ({s4ShortIdeas.length})
                  </button>
                </div>
                <div className="divide-y divide-nv-border/60">
                  {s4ShortIdeas.slice(0, 3).map((r) => (
                    <button
                      key={r.ticker}
                      type="button"
                      onClick={() => onInspectStock(r.ticker)}
                      className="w-full py-1.5 flex items-center justify-between gap-2 text-left hover:bg-nv-surface-hover/50 px-1 -mx-1 rounded cursor-pointer"
                    >
                      <div className="min-w-0">
                        <span className="font-mono text-xs font-bold text-nv-ink">{r.ticker}</span>
                        <span className="ml-1.5 text-[10px] font-mono text-nv-ink-subtle">{r.stageShortBadge}</span>
                      </div>
                      <div className="flex items-center gap-2 num text-[11px] shrink-0">
                        <span className="text-nv-ink-subtle font-mono text-[10px]">
                          {hasLiveBroker ? 'OI Live' : 'OI Pending'}
                        </span>
                        <span className="text-nv-negative font-semibold">{formatSignedPct(r.change1dPct)}</span>
                      </div>
                    </button>
                  ))}
                  {s4ShortIdeas.length === 0 && (
                    <div className="text-[11px] text-nv-ink-subtle py-1">No active S4 + Short setups right now.</div>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* TIER 4: F&O OI BUILDUP HEATMAP (DISCOVER) */}
      <section
        data-testid="discover-fno-buildup-heatmap"
        className="bg-nv-surface border border-nv-border rounded-lg overflow-hidden"
      >
        <div className="px-4 py-3 border-b border-nv-border bg-nv-chrome/60 flex flex-wrap items-center justify-between gap-2.5">
          <div>
            <div className="flex items-center gap-2">
              <h2 className="type-section text-nv-ink">F&amp;O OI Buildup Heatmap</h2>
              <span className="num text-[11px] px-2 py-0.5 rounded bg-nv-canvas border border-nv-border text-nv-ink-muted">
                {fnoScanner.rows.length} F&amp;O Stocks
              </span>
              <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-nv-canvas border border-nv-border text-nv-ink-subtle">
                {hasLiveBroker ? 'Live Broker OI' : 'Price/Delivery · OI on Broker Connect'}
              </span>
            </div>
            <p className="text-[11px] text-nv-ink-subtle mt-0.5">
              Visual 4-quadrant futures positioning map — click any tile to inspect fundamentals &amp; chart
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex flex-wrap items-center gap-1 bg-nv-canvas p-0.5 rounded border border-nv-border">
              {(
                [
                  { id: 'ALL', label: 'All', cls: 'text-nv-ink' },
                  { id: 'LONG_BUILDUP', label: 'Long Buildup', cls: 'text-nv-positive' },
                  { id: 'SHORT_BUILDUP', label: 'Short Buildup', cls: 'text-nv-negative' },
                  { id: 'SHORT_COVERING', label: 'Short Covering', cls: 'text-nv-info' },
                  { id: 'LONG_UNWINDING', label: 'Long Unwinding', cls: 'text-nv-warn' },
                ] as const
              ).map((q) => (
                <button
                  key={q.id}
                  type="button"
                  onClick={() => setHeatmapBuildupFilter(q.id)}
                  className={`px-2 py-1 text-[11px] font-medium rounded cursor-pointer transition-colors ${
                    heatmapBuildupFilter === q.id
                      ? `bg-nv-surface-2 font-semibold ${q.cls}`
                      : 'text-nv-ink-muted hover:text-nv-ink'
                  }`}
                >
                  {q.label}
                </button>
              ))}
            </div>

            <select
              aria-label="Filter F&O buildup heatmap by sector"
              value={heatmapSectorFilter}
              onChange={(e) => setHeatmapSectorFilter(e.target.value)}
              className="h-7 px-2 bg-nv-canvas border border-nv-border rounded text-[11px] text-nv-ink cursor-pointer"
            >
              <option value="ALL">All Sectors</option>
              {Array.from(new Set(fnoScanner.rows.map((r) => r.sector)))
                .sort((a, b) => a.localeCompare(b))
                .map((sec) => (
                  <option key={sec} value={sec}>
                    {sec}
                  </option>
                ))}
            </select>
          </div>
        </div>

        <div className="p-3.5">
          {(() => {
            const tiles = fnoScanner.rows
              .filter((r) => {
                if (heatmapBuildupFilter !== 'ALL' && r.buildup !== heatmapBuildupFilter) return false;
                if (heatmapSectorFilter !== 'ALL' && r.sector !== heatmapSectorFilter) return false;
                return true;
              })
              .sort((a, b) => Math.abs(b.change1dPct) - Math.abs(a.change1dPct))
              .slice(0, 60);

            if (tiles.length === 0) {
              return (
                <div className="py-8 text-center text-xs text-nv-ink-subtle">
                  No F&amp;O stocks match the selected buildup quadrant and sector filter.
                </div>
              );
            }

            return (
              <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-6 lg:grid-cols-8 xl:grid-cols-10 gap-1.5">
                {tiles.map((r) => {
                  const absChg = Math.abs(r.change1dPct);
                  const alpha = absChg >= 3 ? 0.28 : absChg >= 1.5 ? 0.2 : absChg >= 0.5 ? 0.13 : 0.07;
                  const rgb =
                    r.buildup === 'LONG_BUILDUP'
                      ? '16, 185, 129'
                      : r.buildup === 'SHORT_BUILDUP'
                      ? '239, 68, 68'
                      : r.buildup === 'SHORT_COVERING'
                      ? '56, 189, 248'
                      : '245, 158, 11';
                  const textTone =
                    r.buildup === 'LONG_BUILDUP'
                      ? 'text-nv-positive'
                      : r.buildup === 'SHORT_BUILDUP'
                      ? 'text-nv-negative'
                      : r.buildup === 'SHORT_COVERING'
                      ? 'text-nv-info'
                      : 'text-nv-warn';
                  const shortQuad =
                    r.buildup === 'LONG_BUILDUP'
                      ? 'LB'
                      : r.buildup === 'SHORT_BUILDUP'
                      ? 'SB'
                      : r.buildup === 'SHORT_COVERING'
                      ? 'SC'
                      : 'LU';

                  return (
                    <button
                      key={r.ticker}
                      type="button"
                      onClick={() => onInspectStock(r.ticker)}
                      style={{
                        backgroundColor: `rgba(${rgb}, ${alpha})`,
                        borderColor: `rgba(${rgb}, ${Math.min(0.65, alpha + 0.2)})`,
                      }}
                      title={`${r.ticker} (${r.sector}) · ${r.buildup.replace('_', ' ')} · 1D: ${formatSignedPct(r.change1dPct)} · Stage: ${r.stageShortBadge}`}
                      className="rounded border px-2 py-1.5 text-left hover:brightness-110 transition-all cursor-pointer flex flex-col justify-between gap-1 min-h-[58px]"
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="font-mono text-[11px] font-bold text-nv-ink truncate">
                          {r.ticker}
                        </span>
                        <span className={`font-mono text-[9.5px] font-bold ${textTone}`}>
                          {shortQuad}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-1 num">
                        <span className={`font-mono text-[11px] font-bold ${textTone}`}>
                          {formatSignedPct(r.change1dPct)}
                        </span>
                        <span className="font-mono text-[9.5px] text-nv-ink-muted">
                          {r.stageShortBadge}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            );
          })()}
        </div>
      </section>
    </div>
  );
};
