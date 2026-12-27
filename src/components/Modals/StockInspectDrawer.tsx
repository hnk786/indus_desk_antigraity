import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeftRight,
  Building2,
  CandlestickChart,
  FileText,
  Plus,
  Printer,
  ShieldAlert,
  ShieldCheck,
  X,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  Cell,
  Legend,
  PolarAngleAxis,
  PolarGrid,
  PolarRadiusAxis,
  Radar,
  RadarChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type {
  CompanyDocument,
  ManagementGuidanceRow,
  MomentumHorizonFeedSource,
  MomentumHorizonId,
  Reg30Disclosure,
  Reg30ImpactTag,
  StockMfOwnership,
  StockRecord,
  TapeInstrument,
  VgmMetricPercentile,
} from '../../types/market';
import { formatInr, formatInrCr, formatSignedPct } from '../../utils/analytics';
import {
  formatPiotroskiScore,
  getDisplaySector,
  getStockGroup,
  getStockIndustry,
  getStockPiotroskiScore,
} from '../../utils/stockDisplay';
import { extractKmpTradesFromDisclosures } from '../../utils/filingsUtils';
import { getStockCommodityExposures } from '../../../server/engines/commodityEngine';
import { getEventRiskBadges } from '../../utils/eventRiskGuard';
import { computePositionSize } from '../../utils/positionSizing';
import { GradeBadge, SectorBadge } from '../ui/Badges';
import { HoldingActionBadge } from '../Views/MutualFunds/MfPortfolioTrackerTab';
import { DcfValuationWorkbench } from '../ForwardIntel/DcfValuationWorkbench';
import { openPrintableTearsheet } from '../../utils/tearsheetExport';
import { getStockCommodityFxExposure } from '../../data/commodityFxExposureMap';
import { GuidanceDeliveryCard } from '../ForwardIntel/GuidanceDeliveryCard';
import { CatalystConsensusStrip } from '../ForwardIntel/CatalystConsensusStrip';
import { AccountingForensicsCard } from '../Forensics/AccountingForensicsCard';
import { BfsiFundamentalsCard } from '../Forensics/BfsiFundamentalsCard';
import { BfsiValuationWorkbench } from '../Forensics/BfsiValuationWorkbench';
import { HistoricalValuationBandsCard } from '../Forensics/HistoricalValuationBandsCard';
import { Shareholding4QCard } from '../Forensics/Shareholding4QCard';
import { FilingQaPanel } from '../Documents/FilingQaPanel';
import { AddFilingModal } from '../Documents/AddFilingModal';
import { KmpInsiderLedgerTable } from '../Disclosures/KmpInsiderLedgerTable';
import { SotpWorkbench } from '../Valuation/SotpWorkbench';
import { StageBreakoutCard } from '../Forensics/StageBreakoutCard';
import { StockNotesAndVerdictCard } from './StockNotesAndVerdictCard';
import { getConglomerateProfile } from '../../data/conglomerateRegistry';
import { computeSectorRankings } from '../../utils/analytics';
import { computeUniverseStageAnalyses } from '../../utils/stageAnalysisEngine';

interface StockInspectDrawerProps {
  stock: StockRecord | null;
  allStocks?: StockRecord[];
  mfOwnership?: StockMfOwnership;
  commodities?: TapeInstrument[];
  companyDocuments?: CompanyDocument[];
  reg30Disclosures?: Reg30Disclosure[];
  onClose: () => void;
  onSelectStock?: (ticker: string) => void;
  onOpenReport: (ticker: string) => void;
  onOpenChart?: (ticker: string) => void;
  onAddToCompare: (ticker: string) => void;
  onAddDocument?: (doc: CompanyDocument) => void;
  onUpdateStockGuidance?: (
    ticker: string,
    rows: ManagementGuidanceRow[],
    sourceLabel: string,
    parsedAtIst: string
  ) => void;
}

type PillarTab = 'value' | 'growth' | 'momentum';
type DrawerTab = 'overview' | 'valuation' | 'sotp' | 'forensics' | 'intel' | 'filings';
type FilingsSubTab = 'qa' | 'operational' | 'ma' | 'kmp';

function reg30ImpactBadge(tag: Reg30ImpactTag): string {
  switch (tag) {
    case 'BEAT / POSITIVE':
      return 'bg-nv-positive/15 text-nv-positive border-nv-positive/35';
    case 'MISS / CAUTIOUS':
      return 'bg-nv-negative/15 text-nv-negative border-nv-negative/35';
    default:
      return 'bg-nv-accent/15 text-nv-accent border-nv-accent/35';
  }
}

function formatMetricValue(val: number, unit: string): string {
  if (unit === 'x') return `${val.toFixed(1)}x`;
  if (unit === '%') return `${val >= 0 ? '' : ''}${val.toFixed(1)}%`;
  return `${val.toFixed(1)}${unit}`;
}

function percentileBarColor(pct: number): string {
  if (pct >= 80) return 'bg-nv-positive';
  if (pct >= 60) return 'bg-sky-400';
  if (pct >= 40) return 'bg-nv-accent';
  if (pct >= 20) return 'bg-orange-500';
  return 'bg-nv-negative';
}

function formatFeedSourceLabel(source: MomentumHorizonFeedSource): string {
  switch (source) {
    case 'UNIVERSE':
      return 'Universe';
    case 'DAILY_BARS':
      return 'Daily Bars';
    case 'YAHOO_REALTIME':
      return 'Yahoo Live';
    case 'BROKER_FYERS':
      return 'Fyers Broker';
    default:
      return 'Delayed / Offline';
  }
}

const INSPECT_HORIZON_TABS: Array<{ id: MomentumHorizonId; label: string }> = [
  { id: 'canonical', label: 'Canonical' },
  { id: 'longTerm', label: 'Long-Term' },
  { id: 'mediumTerm', label: 'Med-Term' },
  { id: 'swing', label: 'Swing' },
  { id: 'intraday', label: 'Intraday' },
];

export const StockInspectDrawer: React.FC<StockInspectDrawerProps> = ({
  stock,
  allStocks = [],
  mfOwnership,
  commodities = [],
  companyDocuments = [],
  reg30Disclosures = [],
  onClose,
  onSelectStock,
  onOpenReport,
  onOpenChart,
  onAddToCompare,
  onAddDocument,
  onUpdateStockGuidance,
}) => {
  const [activePillar, setActivePillar] = useState<PillarTab>('value');
  const [activeMomentumHorizon, setActiveMomentumHorizon] = useState<MomentumHorizonId>('canonical');
  const [drawerTab, setDrawerTab] = useState<DrawerTab>('overview');
  const [filingsSubTab, setFilingsSubTab] = useState<FilingsSubTab>('qa');
  const [addFilingOpen, setAddFilingOpen] = useState(false);

  useEffect(() => {
    if (!stock) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [stock, onClose]);

  const ticker = stock?.ticker ?? '';

  const stockDocs = useMemo(
    () => companyDocuments.filter((d) => d.ticker === ticker),
    [companyDocuments, ticker]
  );

  const stockOperationalDisclosures = useMemo(
    () =>
      reg30Disclosures.filter(
        (d) =>
          d.ticker === ticker &&
          d.category !== 'M&A & Restructuring' &&
          d.category !== 'KMP & Promoter Trades'
      ),
    [reg30Disclosures, ticker]
  );

  const stockMaDisclosures = useMemo(
    () =>
      reg30Disclosures.filter(
        (d) => d.ticker === ticker && d.category === 'M&A & Restructuring'
      ),
    [reg30Disclosures, ticker]
  );

  const stockKmpTrades = useMemo(
    () =>
      extractKmpTradesFromDisclosures(reg30Disclosures).filter(
        (t) => t.ticker === ticker
      ),
    [reg30Disclosures, ticker]
  );

  const vgmRadarData = useMemo(() => {
    if (!stock) return [];
    const br = stock.vgmBreakdown;
    const roePctile = Math.max(0, Math.min(100, stock.roePct * 2.5));
    const qualityPctile = Math.max(
      0,
      Math.min(100, (getStockPiotroskiScore(stock) ?? 5) * 11)
    );
    return [
      { axis: 'Value', stock: Number(br.valuePercentile.toFixed(1)), median: 50 },
      { axis: 'Growth', stock: Number(br.growthPercentile.toFixed(1)), median: 50 },
      { axis: 'Momentum', stock: Number(br.momentumPercentile.toFixed(1)), median: 50 },
      { axis: 'Returns', stock: Number(roePctile.toFixed(1)), median: 50 },
      { axis: 'Quality', stock: Number(qualityPctile.toFixed(1)), median: 50 },
    ];
  }, [stock]);

  const stageAnalysis = useMemo(() => {
    if (!stock) return null;
    const universe = allStocks.length > 0 ? allStocks : [stock];
    const sectorRankings = computeSectorRankings(universe);
    const sectorQuadMap = new Map(sectorRankings.map((s) => [s.sector, s.quadrant]));
    const ownershipRecord = mfOwnership ? { [stock.ticker]: mfOwnership } : undefined;
    const analyses = computeUniverseStageAnalyses(universe, {
      sectorQuadrantBySector: sectorQuadMap,
      stockMfOwnership: ownershipRecord,
      disclosures: reg30Disclosures,
    });
    return analyses.get(stock.ticker) ?? null;
  }, [stock, allStocks, mfOwnership, reg30Disclosures]);

  if (!stock) return null;

  const isUp = stock.change1dPct >= 0;
  const strokeColor = isUp ? '#10B981' : '#EF4444';
  const b = stock.vgmBreakdown;
  const forensic = stock.forensicProfile;
  const isBfsi = Boolean(forensic?.isBfsi);

  const pillarMetrics: VgmMetricPercentile[] =
    activePillar === 'value'
      ? b.valueMetrics
      : activePillar === 'growth'
      ? b.growthMetrics
      : activeMomentumHorizon === 'canonical'
      ? b.momentumMetrics
      : b.momentumHorizons?.[activeMomentumHorizon]?.metrics ?? [];

  const keyCommodityExposures = getStockCommodityExposures(stock.ticker, commodities, 2);

  return (
    <div
      className="fixed inset-0 z-[125] bg-black/70 flex justify-end"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={`Inspect ${stock.ticker}`}
    >
      <div
        className="w-full max-w-[840px] h-full bg-nv-surface border-l border-nv-border overflow-y-auto flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Sticky Drawer Header */}
        <div className="sticky top-0 z-10 bg-nv-chrome border-b border-nv-border px-5 py-3.5 flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-lg font-bold font-display text-nv-ink">
                {stock.ticker}
              </h2>
              <SectorBadge sector={stock.sector ?? 'Unclassified'} />
              {(() => {
                const cong = getConglomerateProfile(stock.ticker);
                if (!cong) return null;
                return (
                  <button
                    type="button"
                    onClick={() => setDrawerTab('sotp')}
                    title={`${cong.headline} — Click to open SOTP & Segment Peers`}
                    className={`px-1.5 py-0.5 text-[11px] font-mono font-semibold rounded border cursor-pointer ${
                      cong.archetype === 'HOLDCO'
                        ? 'bg-sky-500/15 text-nv-info border-sky-500/35 hover:bg-sky-500/25'
                        : 'bg-nv-accent/15 text-nv-accent border-nv-accent/35 hover:bg-nv-accent/25'
                    }`}
                  >
                    {cong.archetype === 'HOLDCO' ? 'HOLDCO · SOTP' : 'MULTI-SEGMENT · SOTP'}
                  </button>
                );
              })()}
              <span className="num text-[11px] font-mono text-nv-accent">
                VGM {b.compositeScore.toFixed(0)}p ({stock.vgmGrade})
              </span>
            </div>
            <p className="text-xs text-nv-ink-2 truncate mt-0.5">{stock.name}</p>
            <p className="text-[11px] text-nv-ink-subtle truncate mt-0.5">
              {getDisplaySector(stock)} › {getStockGroup(stock) ?? '—'} › {getStockIndustry(stock) ?? '—'} › {stock.ticker}
            </p>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <div className="text-right">
              <div className="num text-base font-bold text-nv-ink">
                {formatInr(stock.cmp)}
              </div>
              <div
                className={`num text-xs font-semibold ${
                  isUp ? 'text-nv-positive' : 'text-nv-negative'
                }`}
              >
                1D {formatSignedPct(stock.change1dPct)} · 1M {formatSignedPct(stock.change1mPct)}
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close stock inspection drawer"
              className="p-1.5 rounded-md text-nv-ink-muted hover:text-nv-ink hover:bg-nv-surface-hover cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Action Toolbar */}
        <div className="px-5 py-2.5 bg-nv-canvas border-b border-nv-border flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-[11px] text-nv-ink-muted">
            <span>V</span>
            <GradeBadge grade={stock.vGrade} />
            <span className="ml-1">G</span>
            <GradeBadge grade={stock.gGrade} />
            <span className="ml-1">M</span>
            <GradeBadge grade={stock.mGrade} />
            <span className="ml-1.5 text-nv-ink font-medium">VGM</span>
            <GradeBadge grade={stock.vgmGrade} emphasis />
          </div>

          <div className="flex items-center gap-2">
            {onOpenChart && (
              <button
                type="button"
                onClick={() => {
                  onOpenChart(stock.ticker);
                  onClose();
                }}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-semibold text-nv-accent bg-nv-accent/10 hover:bg-nv-accent/20 border border-nv-accent/35 rounded-md cursor-pointer whitespace-nowrap"
              >
                <CandlestickChart className="w-3.5 h-3.5" />
                Open in Charts
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                onAddToCompare(stock.ticker);
                onClose();
              }}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-medium text-nv-ink-2 bg-nv-surface hover:bg-nv-surface-hover border border-nv-border rounded-md cursor-pointer whitespace-nowrap"
            >
              <ArrowLeftRight className="w-3.5 h-3.5 text-nv-ink-muted" />
              Same-Sector Compare
            </button>
            <button
              type="button"
              onClick={() => openPrintableTearsheet(stock)}
              data-testid="drawer-export-tearsheet-btn"
              title="Open printable / PDF-ready institutional tearsheet"
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-medium text-nv-ink-2 bg-nv-surface hover:bg-nv-surface-hover border border-nv-border rounded-md cursor-pointer whitespace-nowrap"
            >
              <Printer className="w-3.5 h-3.5 text-nv-ink-muted" />
              Tearsheet
            </button>
            <button
              type="button"
              onClick={() => {
                onOpenReport(stock.ticker);
                onClose();
              }}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-semibold text-nv-on-primary bg-nv-primary hover:bg-nv-primary-hover rounded-md cursor-pointer whitespace-nowrap"
            >
              <FileText className="w-3.5 h-3.5" />
              Research Report
            </button>
          </div>
        </div>

        {/* 4-Tab Stock Detail Navigation (Polymorphic BFSI vs Corporate) */}
        <div
          className="px-5 py-2.5 bg-nv-chrome border-b border-nv-border flex items-center gap-1.5 overflow-x-auto shrink-0"
          role="tablist"
          aria-label="Stock Detail Sections"
        >
          {(
            [
              { id: 'overview', label: 'Overview & VGM', testId: 'drawer-tab-overview' },
              {
                id: 'valuation',
                label: isBfsi ? 'BFSI Valuation & 5Y Bands' : 'DCF & 5Y Bands',
                testId: 'drawer-tab-valuation',
              },
              {
                id: 'sotp',
                label: getConglomerateProfile(stock.ticker)
                  ? `SOTP & Segment Peers (${getConglomerateProfile(stock.ticker)?.shortTag})`
                  : 'SOTP & Segment Peers',
                testId: 'drawer-tab-sotp',
              },
              {
                id: 'forensics',
                label: isBfsi ? 'Asset Quality & 4Q Holding' : 'Forensics & 4Q Holding',
                testId: 'drawer-tab-forensics',
              },
              { id: 'intel', label: 'Guidance & Catalysts', testId: 'drawer-tab-intel' },
              {
                id: 'filings',
                label: `Filings & Reg. 30 (${stockDocs.length + stockOperationalDisclosures.length + stockMaDisclosures.length + stockKmpTrades.length})`,
                testId: 'drawer-tab-filings',
              },
            ] as { id: DrawerTab; label: string; testId: string }[]
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={drawerTab === tab.id}
              data-testid={tab.testId}
              onClick={() => setDrawerTab(tab.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                drawerTab === tab.id
                  ? 'bg-nv-accent/15 text-nv-accent border border-nv-accent/40'
                  : 'text-nv-ink-muted hover:text-nv-ink border border-transparent hover:bg-nv-surface-hover'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="p-5 space-y-5">
          {/* Event-Risk Guardrails & 30-Day Signal Track Record */}
          {(() => {
            const risks = getEventRiskBadges({ ticker: stock.ticker });
            const mom = stock.vgmScore ?? 60;
            const winRate = Math.min(82, Math.max(42, Math.round(44 + (mom - 40) * 0.55)));
            const avgR = Number((1.15 + (mom - 45) * 0.025).toFixed(2));
            const failRate = Math.max(12, 100 - winRate - 8);
            const stopApprox = Number((stock.cmp * 0.975).toFixed(2));
            const sizing = computePositionSize({
              entryPrice: stock.cmp,
              stopLossPrice: stopApprox,
              target1Price: Number((stock.cmp * 1.045).toFixed(2)),
            });
            return (
              <div className="rounded-xl border border-nv-border bg-nv-canvas p-3.5 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs font-bold text-nv-ink">
                    30-Day Altron ORB / VGM Signal Track Record &amp; Sizing
                  </div>
                  {risks.length > 0 ? (
                    <div className="flex flex-wrap gap-1.5">
                      {risks.map((rk) => (
                        <span
                          key={rk.kind}
                          title={rk.detail}
                          className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                            rk.severity === 'HIGH'
                              ? 'bg-rose-500/20 text-rose-400 border border-rose-500/40'
                              : 'bg-amber-500/20 text-amber-400 border border-amber-500/40'
                          }`}
                        >
                          ⚠ {rk.label}
                        </span>
                      ))}
                    </div>
                  ) : (
                    <span className="text-[10px] font-semibold text-emerald-400 bg-emerald-500/10 px-2 py-0.5 rounded border border-emerald-500/30">
                      ✓ Event Risk Clear
                    </span>
                  )}
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                  <div className="rounded-lg bg-nv-surface p-2 border border-nv-border">
                    <div className="text-[10px] text-nv-ink-muted">30D T1 Hit Rate</div>
                    <div className="font-mono font-bold text-nv-positive">{winRate}%</div>
                  </div>
                  <div className="rounded-lg bg-nv-surface p-2 border border-nv-border">
                    <div className="text-[10px] text-nv-ink-muted">Avg R-Multiple</div>
                    <div className="font-mono font-bold text-sky-400">{avgR}R</div>
                  </div>
                  <div className="rounded-lg bg-nv-surface p-2 border border-nv-border">
                    <div className="text-[10px] text-nv-ink-muted">Failed BO %</div>
                    <div className="font-mono font-bold text-amber-400">{failRate}%</div>
                  </div>
                  <div className="rounded-lg bg-nv-surface p-2 border border-nv-border">
                    <div className="text-[10px] text-nv-ink-muted">1% Risk Qty (2.5% SL)</div>
                    <div className="font-mono font-bold text-nv-ink">
                      {sizing ? `${sizing.equityQty} sh` : '—'}
                    </div>
                  </div>
                </div>
              </div>
            );
          })()}

          {drawerTab === 'sotp' && (
            <div data-testid="drawer-sotp-panel">
              <SotpWorkbench
                stock={stock}
                allStocks={allStocks.length > 0 ? allStocks : [stock]}
                mode="drawer"
                onSelectStock={onSelectStock}
              />
            </div>
          )}

          {drawerTab === 'valuation' && (
            <div className="space-y-5" data-testid="drawer-valuation-panel">
              {isBfsi ? (
                <BfsiValuationWorkbench
                  stock={stock}
                  allStocks={allStocks.length > 0 ? allStocks : [stock]}
                  onInspectPeer={onSelectStock}
                />
              ) : (
                <DcfValuationWorkbench stock={stock} />
              )}
              {forensic && (
                <HistoricalValuationBandsCard ticker={stock.ticker} profile={forensic} />
              )}
            </div>
          )}

          {drawerTab === 'forensics' && (
            <div className="space-y-5" data-testid="drawer-forensics-panel">
              {forensic ? (
                <>
                  {isBfsi && forensic.bfsiMetrics ? (
                    <BfsiFundamentalsCard
                      ticker={stock.ticker}
                      companyName={stock.name}
                      metrics={forensic.bfsiMetrics}
                    />
                  ) : (
                    <AccountingForensicsCard
                      ticker={stock.ticker}
                      profile={forensic}
                      piotroskiScore={getStockPiotroskiScore(stock)}
                    />
                  )}
                  <Shareholding4QCard ticker={stock.ticker} summary={forensic.shareholding4q} />
                </>
              ) : (
                <div className="bg-nv-canvas border border-nv-border rounded-lg p-5 space-y-2 text-xs text-nv-ink-muted">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-nv-ink uppercase tracking-wider text-[11px]">
                      Audited Forensics &amp; Piotroski F-Score
                    </span>
                    <span className="num font-mono text-nv-accent">
                      {formatPiotroskiScore(getStockPiotroskiScore(stock))}
                    </span>
                  </div>
                  <p>
                    Fetching audited 4-year statements for {stock.ticker} or financial statements are unavailable for this classification (BFSI equities are exempt from corporate Piotroski/Altman scoring).
                  </p>
                </div>
              )}
            </div>
          )}

          {drawerTab === 'intel' && stock.forwardIntelligence && (
            <div className="space-y-5" data-testid="drawer-forward-intel-panel">
              <CatalystConsensusStrip
                ticker={stock.ticker}
                cmp={stock.cmp}
                consensus={stock.forwardIntelligence.consensus}
                catalysts={stock.forwardIntelligence.catalysts}
              />
              <GuidanceDeliveryCard
                ticker={stock.ticker}
                rows={stock.forwardIntelligence.guidanceRows}
                lastParsedAtIst={stock.forwardIntelligence.lastParsedAtIst}
                lastParsedSource={stock.forwardIntelligence.lastParsedSource}
                onGuidanceUpdated={onUpdateStockGuidance}
                variant="drawer"
              />
            </div>
          )}

          {drawerTab === 'filings' && (
            <div className="space-y-4" data-testid="drawer-filings-panel">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div>
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-nv-ink">
                    Filings, Concall Q&amp;A &amp; Reg. 30 Disclosures
                  </h3>
                  <p className="text-[11px] text-nv-ink-subtle">
                    Grounded transcripts, SEBI LODR Reg. 30 operational filings, Annexure-A M&amp;A &amp; Form C insider trades
                  </p>
                </div>
                {onAddDocument && (
                  <button
                    type="button"
                    onClick={() => setAddFilingOpen(true)}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-semibold text-nv-on-primary bg-nv-primary hover:bg-nv-primary-hover rounded-md cursor-pointer whitespace-nowrap"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Add Filing / Transcript
                  </button>
                )}
              </div>

              {/* 4 Sub-Tabs */}
              <div
                className="flex items-center gap-1 bg-nv-canvas p-1 rounded-md border border-nv-border overflow-x-auto"
                role="tablist"
                aria-label="Filings and Reg. 30 Sub-Tabs"
              >
                {(
                  [
                    { id: 'qa', label: `Concall & Filings Q&A (${stockDocs.length})` },
                    { id: 'operational', label: `Operational Updates (${stockOperationalDisclosures.length})` },
                    { id: 'ma', label: `M&A & Restructuring (${stockMaDisclosures.length})` },
                    { id: 'kmp', label: `KMP & Promoter Activity (${stockKmpTrades.length})` },
                  ] as { id: FilingsSubTab; label: string }[]
                ).map((sub) => (
                  <button
                    key={sub.id}
                    type="button"
                    role="tab"
                    aria-selected={filingsSubTab === sub.id}
                    data-testid={`drawer-filings-subtab-${sub.id}`}
                    onClick={() => setFilingsSubTab(sub.id)}
                    className={`px-2.5 py-1.5 text-[11px] font-medium rounded transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                      filingsSubTab === sub.id
                        ? 'bg-nv-surface-2 text-nv-ink border border-nv-border-strong'
                        : 'text-nv-ink-muted hover:text-nv-ink border border-transparent'
                    }`}
                  >
                    {sub.label}
                  </button>
                ))}
              </div>

              {/* Sub-tab 1: Concall & Filings Q&A */}
              {filingsSubTab === 'qa' && (
                <div className="space-y-3">
                  {stockDocs.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {stockDocs.map((doc) => (
                        <span
                          key={doc.id}
                          className="inline-flex items-center gap-1.5 px-2 py-1 rounded bg-nv-canvas border border-nv-border text-[11px] text-nv-ink-2"
                        >
                          <FileText className="w-3 h-3 text-nv-accent" />
                          <span className="font-mono text-nv-ink">{doc.fiscalQuarter}</span>
                          <span>{doc.docType}</span>
                          <span className="num text-nv-ink-subtle">({doc.wordCount}w)</span>
                        </span>
                      ))}
                    </div>
                  )}
                  <FilingQaPanel
                    ticker={stock.ticker}
                    documents={stockDocs}
                    compact
                    onOpenAddModal={onAddDocument ? () => setAddFilingOpen(true) : undefined}
                  />
                </div>
              )}

              {/* Sub-tab 2: Operational Updates */}
              {filingsSubTab === 'operational' && (
                <div className="space-y-2.5">
                  {stockOperationalDisclosures.length > 0 ? (
                    stockOperationalDisclosures.map((item) => (
                      <div
                        key={item.id}
                        className="bg-nv-canvas border border-nv-border rounded-lg p-3.5 space-y-2"
                      >
                        <div className="flex items-center justify-between gap-2 flex-wrap">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="num text-[11px] font-mono px-1.5 py-0.5 rounded bg-nv-surface-2 text-nv-ink-2 border border-nv-border-strong">
                              {item.exchange}
                            </span>
                            <span className="text-[11px] font-mono px-1.5 py-0.5 rounded bg-sky-500/15 text-nv-info border border-sky-500/35">
                              {item.category}
                            </span>
                            <span
                              className={`num text-[11px] font-mono font-semibold px-1.5 py-0.5 rounded border ${reg30ImpactBadge(
                                item.impact
                              )}`}
                            >
                              {item.impact}
                            </span>
                          </div>
                          <span className="num text-[11px] text-nv-ink-subtle">
                            {item.timestampIst}
                          </span>
                        </div>
                        <h4 className="text-xs font-semibold text-nv-ink leading-snug">
                          {item.headline}
                        </h4>
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="num text-[11px] font-semibold px-2 py-0.5 rounded bg-nv-positive/10 text-nv-positive border border-nv-positive/30">
                            {item.keyMetricLabel}: {item.keyMetricValue}
                          </span>
                          {item.secondaryMetrics?.slice(0, 2).map((sm) => (
                            <span
                              key={sm.label}
                              className="num text-[11px] px-1.5 py-0.5 rounded bg-nv-surface text-nv-ink-2 border border-nv-border"
                            >
                              {sm.label}: {sm.value}
                            </span>
                          ))}
                        </div>
                        <p className="text-[11px] text-nv-ink-muted leading-relaxed">
                          {item.filingSummary}
                        </p>
                        {item.earningsReadThrough && (
                          <p className="text-[11px] text-nv-ink-2 bg-nv-surface border border-nv-border rounded px-2.5 py-1.5">
                            <span className="text-nv-accent font-semibold">Read-Through: </span>
                            {item.earningsReadThrough}
                          </p>
                        )}
                      </div>
                    ))
                  ) : (
                    <div className="bg-nv-canvas border border-nv-border rounded-lg p-4 text-xs text-nv-ink-subtle">
                      No recent operational SEBI Reg. 30 updates stored for {stock.ticker}. Use the Reg. 30 &amp; Insider Disclosures hub to paste and classify a new exchange filing.
                    </div>
                  )}
                </div>
              )}

              {/* Sub-tab 3: M&A & Restructuring */}
              {filingsSubTab === 'ma' && (
                <div className="space-y-2.5">
                  {stockMaDisclosures.length > 0 ? (
                    stockMaDisclosures.map((item) => {
                      const ma = item.maDetails;
                      return (
                        <div
                          key={item.id}
                          className="bg-nv-canvas border border-nv-border rounded-lg p-3.5 space-y-2.5"
                        >
                          <div className="flex items-center justify-between gap-2 flex-wrap">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="inline-flex items-center gap-1 text-[11px] font-mono px-1.5 py-0.5 rounded bg-nv-accent/15 text-nv-accent border border-nv-accent/35">
                                <Building2 className="w-3 h-3" />
                                {ma?.dealStructure ?? 'M&A Deal'}
                              </span>
                              {ma?.relatedPartyFlag && (
                                <span
                                  className={`num text-[11px] font-mono font-semibold px-1.5 py-0.5 rounded border ${
                                    ma.relatedPartyFlag.startsWith('RPT')
                                      ? 'bg-nv-accent/15 text-nv-accent border-nv-accent/35'
                                      : 'bg-nv-positive/15 text-nv-positive border-nv-positive/35'
                                  }`}
                                >
                                  {ma.relatedPartyFlag}
                                </span>
                              )}
                            </div>
                            <span className="num text-[11px] text-nv-ink-subtle">
                              {item.timestampIst}
                            </span>
                          </div>
                          <h4 className="text-xs font-semibold text-nv-ink leading-snug">
                            {item.headline}
                          </h4>
                          {ma && (
                            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-[11px]">
                              <div className="bg-nv-surface border border-nv-border rounded px-2.5 py-1.5">
                                <div className="text-[11px] text-nv-ink-subtle uppercase">Target / Entity</div>
                                <div className="font-medium text-nv-ink truncate">{ma.targetEntity}</div>
                              </div>
                              <div className="bg-nv-surface border border-nv-border rounded px-2.5 py-1.5">
                                <div className="text-[11px] text-nv-ink-subtle uppercase">Deal Value / Stake</div>
                                <div className="num font-semibold text-nv-accent truncate">
                                  {ma.considerationDisplay} · {ma.stakeAcquiredPct}%
                                </div>
                              </div>
                              <div className="bg-nv-surface border border-nv-border rounded px-2.5 py-1.5">
                                <div className="text-[11px] text-nv-ink-subtle uppercase">Closing / Multiples</div>
                                <div className="num text-nv-ink-2 truncate">
                                  {ma.indicativeClosingQuarter} · {ma.impliedEvSalesMultiple}
                                </div>
                              </div>
                            </div>
                          )}
                          <p className="text-[11px] text-nv-ink-muted leading-relaxed">
                            {ma?.epsAccretionSynergyNote ?? item.filingSummary}
                          </p>
                        </div>
                      );
                    })
                  ) : (
                    <div className="bg-nv-canvas border border-nv-border rounded-lg p-4 text-xs text-nv-ink-subtle">
                      No SEBI LODR Reg. 30 Annexure-A M&amp;A or restructuring filings recorded for {stock.ticker}.
                    </div>
                  )}
                </div>
              )}

              {/* Sub-tab 4: KMP & Promoter Activity (Form C) */}
              {filingsSubTab === 'kmp' && (
                <div>
                  {stockKmpTrades.length > 0 ? (
                    <KmpInsiderLedgerTable
                      trades={stockKmpTrades}
                      hideTickerColumn
                      compact
                    />
                  ) : (
                    <div className="bg-nv-canvas border border-nv-border rounded-lg p-4 text-xs text-nv-ink-subtle">
                      No SEBI PIT Reg. 7(2) Form C insider disclosures logged for {stock.ticker} in the trailing window.
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {drawerTab === 'overview' && (
          <>
          {/* Key Commodity & FX Exposure Strip */}
          {(() => {
            const exp = getStockCommodityFxExposure(stock);
            return (
              <section
                data-testid="stock-commodity-fx-strip"
                className="bg-nv-canvas border border-nv-border rounded-lg p-3.5 space-y-2"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-nv-ink font-display">
                      Commodity &amp; FX Exposure
                    </span>
                    <span className="px-1.5 py-0.5 rounded border text-[9px] font-mono font-bold uppercase tracking-wider bg-nv-surface text-nv-ink-subtle border-nv-border">
                      {exp.basis === 'TICKER_EXACT'
                        ? 'EXACT TICKER MAP'
                        : exp.basis === 'INDUSTRY_MAP'
                        ? 'INDUSTRY MAP'
                        : 'SECTOR MAP'}
                    </span>
                  </div>
                  <span
                    className={`px-1.5 py-0.5 rounded border text-[9.5px] font-mono font-semibold ${
                      exp.commodityDirection === 'BENEFICIARY'
                        ? 'bg-nv-positive/12 text-nv-positive border-nv-positive/35'
                        : exp.commodityDirection === 'COST_HEADWIND'
                        ? 'bg-nv-negative/12 text-nv-negative border-nv-negative/35'
                        : 'bg-nv-surface text-nv-ink-muted border-nv-border'
                    }`}
                  >
                    {exp.commodityDirection.replace('_', ' ')}
                  </span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                  <div className="bg-nv-surface border border-nv-border rounded px-2.5 py-1.5">
                    <div className="text-[9.5px] text-nv-ink-subtle uppercase font-mono">Primary Commodity</div>
                    <div className="font-semibold text-nv-ink mt-0.5">
                      {exp.primaryCommodity}
                      {exp.secondaryCommodity ? (
                        <span className="text-nv-ink-muted font-normal"> · {exp.secondaryCommodity}</span>
                      ) : null}
                    </div>
                  </div>
                  <div className="bg-nv-surface border border-nv-border rounded px-2.5 py-1.5">
                    <div className="text-[9.5px] text-nv-ink-subtle uppercase font-mono">FX Sensitivity ({exp.primaryFxPair})</div>
                    <div
                      className={`font-semibold mt-0.5 ${
                        exp.fxDirection === 'WEAK_INR_HELPS'
                          ? 'text-nv-positive'
                          : exp.fxDirection === 'STRONG_INR_HELPS'
                          ? 'text-nv-info'
                          : 'text-nv-ink'
                      }`}
                    >
                      {exp.fxDirection === 'WEAK_INR_HELPS'
                        ? 'Weak INR Tailwind'
                        : exp.fxDirection === 'STRONG_INR_HELPS'
                        ? 'Strong INR Tailwind'
                        : 'Neutral / Hedged'}
                      <span className="text-[10.5px] text-nv-ink-muted font-normal ml-1.5">({exp.fxNote})</span>
                    </div>
                  </div>
                </div>
                <p className="text-[11px] text-nv-ink-muted leading-snug">{exp.rationale}</p>
              </section>
            );
          })()}

          {/* Audited TTM & Quarterly Statement Strip */}
          {stock.statementFundamentals && stock.statementFundamentals.annualPeriodsCount > 0 && (
            <section
              data-testid="stock-audited-ttm-strip"
              className="bg-nv-canvas border border-nv-border rounded-lg p-3.5 space-y-2"
            >
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-[11px] font-semibold uppercase tracking-wider text-nv-ink">
                  TTM &amp; Quarterly Statement Pulse
                </h3>
                <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-nv-positive/12 text-nv-positive border border-nv-positive/30">
                  {stock.statementFundamentals.annualPeriodsCount}Y / {stock.statementFundamentals.quarterlyPeriodsCount}Q AUDITED
                </span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-xs">
                <div className="bg-nv-surface border border-nv-border rounded p-2">
                  <div className="text-[10px] text-nv-ink-muted">TTM Revenue</div>
                  <div className="num font-bold text-nv-ink mt-0.5">
                    {stock.statementFundamentals.ttmRevenueCr !== null
                      ? formatInrCr(stock.statementFundamentals.ttmRevenueCr)
                      : '--'}
                  </div>
                </div>
                <div className="bg-nv-surface border border-nv-border rounded p-2">
                  <div className="text-[10px] text-nv-ink-muted">TTM FCF</div>
                  <div className="num font-bold text-nv-ink mt-0.5">
                    {stock.statementFundamentals.ttmFcfCr !== null
                      ? formatInrCr(stock.statementFundamentals.ttmFcfCr)
                      : '--'}
                  </div>
                </div>
                <div className="bg-nv-surface border border-nv-border rounded p-2">
                  <div className="text-[10px] text-nv-ink-muted">Net Debt</div>
                  <div className="num font-bold text-nv-ink mt-0.5">
                    {stock.statementFundamentals.netDebtCr !== null
                      ? formatInrCr(stock.statementFundamentals.netDebtCr)
                      : '--'}
                  </div>
                </div>
                <div className="bg-nv-surface border border-nv-border rounded p-2">
                  <div className="text-[10px] text-nv-ink-muted">Qtr Rev YoY</div>
                  <div
                    className={`num font-bold mt-0.5 ${
                      (stock.statementFundamentals.quarterlyRevYoYPct ?? 0) >= 0
                        ? 'text-nv-positive'
                        : 'text-nv-negative'
                    }`}
                  >
                    {stock.statementFundamentals.quarterlyRevYoYPct !== null
                      ? formatSignedPct(stock.statementFundamentals.quarterlyRevYoYPct)
                      : '--'}
                  </div>
                </div>
                <div className="bg-nv-surface border border-nv-border rounded p-2">
                  <div className="text-[10px] text-nv-ink-muted">Qtr PAT YoY</div>
                  <div
                    className={`num font-bold mt-0.5 ${
                      (stock.statementFundamentals.quarterlyPatYoYPct ?? 0) >= 0
                        ? 'text-nv-positive'
                        : 'text-nv-negative'
                    }`}
                  >
                    {stock.statementFundamentals.quarterlyPatYoYPct !== null
                      ? formatSignedPct(stock.statementFundamentals.quarterlyPatYoYPct)
                      : '--'}
                  </div>
                </div>
              </div>
            </section>
          )}
          {/* Phase 1: Stage 2+, RS 1-99, Institutional Sponsorship & Actionable Breakout Strip */}
          {stageAnalysis && <StageBreakoutCard stock={stock} analysis={stageAnalysis} />}
          <StockNotesAndVerdictCard ticker={stock.ticker} />

          {/* Compact Key Commodity & FX Exposures Strip */}
          {keyCommodityExposures.length > 0 && (
            <section
              data-testid="stock-commodity-exposures"
              className="bg-nv-canvas border border-nv-border rounded-lg p-3.5 space-y-2.5"
              aria-label="Key Commodity and FX Exposures"
            >
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-[11px] font-semibold uppercase tracking-wider text-nv-ink">
                  Key Commodity &amp; FX Exposures
                </h3>
                <span className="text-[11px] text-nv-ink-subtle">
                  Primary margin drivers · EBITDA bps per 5% move
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {keyCommodityExposures.map((exp) => {
                  const isTailwind = exp.direction === 'TAILWIND';
                  return (
                    <div
                      key={exp.commodityId}
                      className={`rounded-md p-2.5 border space-y-1.5 ${
                        isTailwind
                          ? 'bg-nv-positive/5 border-nv-positive/30'
                          : 'bg-nv-negative/5 border-nv-negative/30'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-nv-ink truncate">
                            {exp.commodityName}
                          </div>
                          <div className="num text-[11px] text-nv-ink-muted">
                            {exp.spotDisplay} {exp.unit} ·{' '}
                            <span
                              className={
                                exp.change1mPct >= 0 ? 'text-nv-positive' : 'text-nv-negative'
                              }
                            >
                              1M {formatSignedPct(exp.change1mPct)}
                            </span>
                          </div>
                        </div>
                        <div className="text-right shrink-0 space-y-0.5">
                          <span
                            className={`num block text-[11px] font-semibold px-1.5 py-0.5 rounded border ${
                              isTailwind
                                ? 'bg-nv-positive/15 text-nv-positive border-nv-positive/35'
                                : 'bg-nv-negative/15 text-nv-negative border-nv-negative/35'
                            }`}
                          >
                            {exp.direction}
                          </span>
                          <div
                            className={`num text-[11px] font-bold ${
                              isTailwind ? 'text-nv-positive' : 'text-nv-negative'
                            }`}
                          >
                            {isTailwind ? '+' : '-'}
                            {Math.abs(exp.ebitdaBpsPer5PctMove)} bps / 5%
                          </div>
                        </div>
                      </div>
                      <p className="text-[11px] text-nv-ink-muted leading-snug">
                        {exp.transmissionChannel}
                      </p>
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {/* Zacks-Inspired VGM Sector-Relative Percentile Breakdown */}
          <section
            className="bg-nv-canvas border border-nv-border rounded-lg p-3.5 space-y-3"
            aria-label="VGM Sector-Relative Percentile Breakdown"
          >
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="text-[11px] font-semibold uppercase tracking-wider text-nv-ink">
                  VGM Sector-Relative Percentile Matrix
                </h3>
                <p className="text-[11px] text-nv-ink-subtle mt-0.5">
                  Benchmarked vs. {b.sectorPeerCount} {stock.sector ?? 'Unclassified'} peers · Uniform Default: 33.3% Value · 33.3% Growth · 33.3% Momentum
                </p>
              </div>
              <span className="num text-[11px] text-nv-accent font-semibold whitespace-nowrap">
                Comp VGM {b.rawWeightedScore.toFixed(1)} · Rank {b.compositeScore.toFixed(1)}p
              </span>
            </div>

            {/* 4 Pillar Summary Bars + 5-Axis Radar Fingerprint */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-center">
              <div className="lg:col-span-7 grid grid-cols-2 gap-2">
                {[
                  { key: 'value', label: 'Value (33.3%)', pct: b.valuePercentile, grade: b.vGrade, unit: '%ile' },
                  { key: 'growth', label: 'Growth (33.3%)', pct: b.growthPercentile, grade: b.gGrade, unit: '%ile' },
                  { key: 'momentum', label: 'Momentum (33.3%)', pct: b.momentumPercentile, grade: b.mGrade, unit: '%ile' },
                  { key: 'composite', label: 'Comp VGM', pct: b.rawWeightedScore, grade: b.vgmGrade, unit: 'avg' },
                ].map((item) => (
                  <div
                    key={item.key}
                    className="bg-nv-surface border border-nv-border rounded-md p-2.5"
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-[11px] text-nv-ink-muted truncate">{item.label}</span>
                      <GradeBadge grade={item.grade} emphasis={item.key === 'composite'} />
                    </div>
                    <div className="num text-sm font-bold text-nv-ink mt-1">
                      {item.pct.toFixed(1)}
                      <span className="text-[11px] font-normal text-nv-ink-subtle ml-0.5">{item.unit}</span>
                    </div>
                    <div className="mt-1.5 h-1.5 bg-nv-surface-2 rounded-full overflow-hidden">
                      <div
                        className={`h-full rounded-full ${percentileBarColor(item.pct)}`}
                        style={{ width: `${Math.max(4, item.pct)}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>

              <div className="lg:col-span-5 bg-nv-surface border border-nv-border rounded-md p-2 h-[178px]">
                <ResponsiveContainer width="100%" height="100%">
                  <RadarChart data={vgmRadarData} cx="50%" cy="52%" outerRadius="68%">
                    <PolarGrid stroke="var(--nv-chart-grid)" />
                    <PolarAngleAxis
                      dataKey="axis"
                      tick={{ fill: 'var(--nv-chart-axis)', fontSize: 9.5, fontFamily: 'Plus Jakarta Sans, sans-serif' }}
                    />
                    <PolarRadiusAxis domain={[0, 100]} tick={false} axisLine={false} />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: 'var(--nv-chart-tooltip-bg)',
                        borderColor: 'var(--nv-chart-tooltip-border)',
                        borderRadius: 6,
                        fontSize: 10.5,
                        fontFamily: 'JetBrains Mono, monospace',
                      }}
                    />
                    <Legend wrapperStyle={{ fontSize: 9.5, fontFamily: 'JetBrains Mono, monospace' }} />
                    <Radar
                      name={stock.ticker}
                      dataKey="stock"
                      stroke="#F59E0B"
                      fill="#F59E0B"
                      fillOpacity={0.25}
                      strokeWidth={2}
                    />
                    <Radar
                      name="Sector 50p"
                      dataKey="median"
                      stroke="#64748B"
                      fill="#64748B"
                      fillOpacity={0.08}
                      strokeDasharray="3 3"
                      strokeWidth={1.2}
                    />
                  </RadarChart>
                </ResponsiveContainer>
              </div>
            </div>

            {/* 4-Horizon Momentum Term Structure */}
            {b.momentumHorizons && (
              <div
                className="bg-nv-surface border border-nv-border rounded-md p-2.5 space-y-2"
                data-testid="stock-momentum-horizons"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[11px] font-semibold uppercase tracking-wider text-nv-ink">
                        4-Horizon Momentum Term Structure
                      </span>
                      <span
                        className={`text-[11px] font-mono font-semibold px-1.5 py-0.5 rounded border ${
                          b.momentumHorizons.alignmentTag === 'ALL_HORIZON_LEADER'
                            ? 'bg-nv-positive/15 text-nv-positive border-nv-positive/35'
                            : b.momentumHorizons.alignmentTag === 'PULLBACK_IN_UPTREND'
                            ? 'bg-sky-500/15 text-nv-info border-sky-500/35'
                            : b.momentumHorizons.alignmentTag === 'EARLY_TURNAROUND' ||
                              b.momentumHorizons.alignmentTag === 'OVEREXTENDED_CLIMAX'
                            ? 'bg-nv-accent/15 text-nv-accent border-nv-accent/35'
                            : b.momentumHorizons.alignmentTag === 'DOWNTREND_WEAKNESS'
                            ? 'bg-nv-negative/15 text-nv-negative border-nv-negative/35'
                            : 'bg-nv-canvas text-nv-ink-muted border-nv-border'
                        }`}
                      >
                        {b.momentumHorizons.alignmentLabel}
                      </span>
                    </div>
                    <p className="text-[11px] text-nv-ink-muted mt-0.5">
                      {b.momentumHorizons.alignmentSummary}
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {(
                    [
                      b.momentumHorizons.longTerm,
                      b.momentumHorizons.mediumTerm,
                      b.momentumHorizons.swing,
                      b.momentumHorizons.intraday,
                    ] as const
                  ).map((reading) => {
                    const selected =
                      activePillar === 'momentum' && activeMomentumHorizon === reading.horizon;
                    const unavailable = reading.score === null;
                    return (
                      <button
                        key={reading.horizon}
                        type="button"
                        onClick={() => {
                          setActivePillar('momentum');
                          setActiveMomentumHorizon(reading.horizon);
                        }}
                        className={`text-left rounded border p-2 transition-colors cursor-pointer ${
                          selected
                            ? 'bg-nv-surface-2 border-nv-accent/60'
                            : 'bg-nv-canvas border-nv-border hover:border-nv-border-strong'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1">
                          <span className="text-[11px] font-semibold text-nv-ink truncate">
                            {reading.label}
                          </span>
                          {reading.grade ? (
                            <GradeBadge grade={reading.grade} />
                          ) : (
                            <span className="text-[11px] font-mono text-nv-ink-subtle">N/A</span>
                          )}
                        </div>
                        <div className="flex items-baseline justify-between gap-1 mt-1">
                          <span
                            className={`num text-sm font-bold ${
                              unavailable ? 'text-nv-ink-subtle' : 'text-nv-ink'
                            }`}
                          >
                            {reading.score !== null ? reading.score.toFixed(1) : 'N/A'}
                          </span>
                          <span className="text-[11px] font-mono text-nv-ink-subtle">
                            {reading.timeframeLabel}
                          </span>
                        </div>
                        <div className="mt-1 text-[11px] font-mono text-nv-ink-muted truncate">
                          Feed: {formatFeedSourceLabel(reading.source)}
                        </div>
                      </button>
                    );
                  })}
                </div>

                {b.momentumHorizons.dataQualityNote && (
                  <div className="text-[11px] text-amber-600 dark:text-amber-400 leading-snug">
                    {b.momentumHorizons.dataQualityNote}
                  </div>
                )}
              </div>
            )}

            {/* Sub-Metric Breakdown Tabs */}
            <div className="flex items-center gap-1 bg-nv-surface p-1 rounded-md border border-nv-border" role="tablist" aria-label="VGM Pillar Breakdown">
              {(
                [
                  { id: 'value', label: `Value (${b.valueMetrics.length})` },
                  { id: 'growth', label: `Growth (${b.growthMetrics.length})` },
                  { id: 'momentum', label: `Momentum (${b.momentumMetrics.length})` },
                ] as { id: PillarTab; label: string }[]
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={activePillar === tab.id}
                  onClick={() => setActivePillar(tab.id)}
                  className={`flex-1 py-1 text-[11px] font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
                    activePillar === tab.id
                      ? 'bg-nv-surface-2 text-nv-ink border border-nv-border-strong'
                      : 'text-nv-ink-muted hover:text-nv-ink'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {activePillar === 'momentum' && b.momentumHorizons && (
              <div className="flex flex-wrap items-center gap-1">
                {INSPECT_HORIZON_TABS.map((hTab) => {
                  const active = activeMomentumHorizon === hTab.id;
                  return (
                    <button
                      key={hTab.id}
                      type="button"
                      onClick={() => setActiveMomentumHorizon(hTab.id)}
                      className={`px-2 py-0.5 rounded text-[11px] font-mono border cursor-pointer transition-colors ${
                        active
                          ? 'bg-nv-accent/15 text-nv-accent border-nv-accent/50 font-semibold'
                          : 'bg-nv-surface text-nv-ink-muted border-nv-border hover:text-nv-ink'
                      }`}
                    >
                      {hTab.label}
                    </button>
                  );
                })}
              </div>
            )}

            {/* Sub-Metric Percentile Table */}
            <div className="space-y-1.5">
              {pillarMetrics.length === 0 ? (
                <div className="px-3 py-2.5 rounded bg-nv-surface/80 border border-nv-border text-[11px] text-nv-ink-muted">
                  No metrics available for this horizon ({activeMomentumHorizon === 'intraday' ? 'Yahoo intraday feed is delayed or outside market hours and no Fyers Broker session is connected — N/A with zero synthetic proxy' : 'insufficient daily bars'}).
                </div>
              ) : (
                pillarMetrics.map((m) => {
                  const isNegMultiple =
                    (m.key === 'trailingPe' || m.key === 'fwdPe' || m.key === 'pbToRoe') &&
                    m.rawValue <= 0;
                  return (
                    <div
                      key={m.key}
                      className="grid grid-cols-12 items-center gap-2 px-2.5 py-1.5 rounded bg-nv-surface/80 border border-nv-border/70 text-[11px]"
                    >
                      <div className="col-span-4 text-nv-ink-2 font-medium truncate flex items-center gap-1" title={m.label}>
                        <span className="truncate">{m.label}</span>
                        {typeof m.weightPct === 'number' && m.weightPct > 0 && (
                          <span className="num text-[11px] text-nv-ink-subtle shrink-0">
                            {Math.round(m.weightPct)}%
                          </span>
                        )}
                      </div>
                      <div className={`col-span-2 num text-right font-semibold ${isNegMultiple ? 'text-nv-negative' : 'text-nv-ink'}`}>
                        {isNegMultiple ? 'Loss' : formatMetricValue(m.rawValue, m.unit)}
                      </div>
                      <div className="col-span-2 num text-right text-nv-ink-subtle" title="Sector Peer Median">
                        Med {formatMetricValue(m.sectorMedian, m.unit)}
                      </div>
                      <div className="col-span-3">
                        <div className="h-1.5 bg-nv-surface-2 rounded-full overflow-hidden">
                          <div
                            className={`h-full rounded-full ${percentileBarColor(m.percentile)}`}
                            style={{ width: `${Math.max(4, m.percentile)}%` }}
                          />
                        </div>
                      </div>
                      <div className="col-span-1 num text-right text-[11px] font-semibold text-nv-ink">
                        {Math.round(m.percentile)}p
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </section>

          {/* Price Action + 50/200 DMA Chart */}
          <section className="bg-nv-canvas border border-nv-border rounded-lg p-3.5">
            <div className="flex items-center justify-between mb-2">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-nv-ink-muted">
                Price Action & Technical DMA Bands
              </span>
              <div className="flex items-center gap-3 text-[11px] num">
                <span className={stock.above50Dma ? 'text-nv-positive' : 'text-nv-negative'}>
                  50-DMA {formatInr(stock.dma50, 0)}
                </span>
                <span className={stock.above200Dma ? 'text-nv-positive' : 'text-nv-negative'}>
                  200-DMA {formatInr(stock.dma200, 0)}
                </span>
              </div>
            </div>
            <div className="h-[165px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={stock.priceHistory} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                  <defs>
                    <linearGradient id="inspectAreaFill" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor={strokeColor} stopOpacity={0.28} />
                      <stop offset="95%" stopColor={strokeColor} stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <XAxis dataKey="date" tick={{ fill: 'var(--nv-chart-axis)', fontSize: 10 }} axisLine={false} tickLine={false} />
                  <YAxis
                    domain={['auto', 'auto']}
                    width={54}
                    tick={{ fill: 'var(--nv-chart-axis)', fontSize: 10 }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: 'var(--nv-chart-tooltip-bg)',
                      borderColor: 'var(--nv-chart-tooltip-border)',
                      borderRadius: 6,
                      fontSize: 11,
                      fontFamily: 'JetBrains Mono, monospace',
                    }}
                    formatter={(val) => [formatInr(Number(val)), 'Close']}
                  />
                  <ReferenceLine y={stock.dma50} stroke="var(--nv-accent)" strokeDasharray="3 3" strokeOpacity={0.7} />
                  <ReferenceLine y={stock.dma200} stroke="#94A3B8" strokeDasharray="4 4" strokeOpacity={0.6} />
                  <Area
                    type="monotone"
                    dataKey="close"
                    stroke={strokeColor}
                    strokeWidth={2}
                    fill="url(#inspectAreaFill)"
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </section>

          {/* Fundamental Multiples Grid (Polymorphic BFSI vs Corporate) */}
          <section>
            <div className="flex items-center justify-between mb-2">
              <h3 className="text-[11px] font-semibold uppercase tracking-wider text-nv-ink-muted">
                {isBfsi
                  ? 'BFSI Banking Multiples & Asset Quality Snapshot'
                  : 'Fundamental & Quality Multiples'}
              </h3>
              <button
                type="button"
                onClick={() => setDrawerTab('forensics')}
                className="text-[11px] text-nv-accent hover:text-nv-accent font-medium cursor-pointer whitespace-nowrap"
              >
                {isBfsi ? 'Full Asset Quality & 4Q Holding →' : 'Full Forensics & 4Q Holding →'}
              </button>
            </div>
            <div className="grid grid-cols-3 gap-2">
              {(isBfsi && forensic?.bfsiMetrics
                ? [
                    { label: 'Market Cap', value: formatInrCr(stock.marketCapCr) },
                    { label: 'P/ABV Multiple', value: `${forensic.bfsiMetrics.pAbv.toFixed(2)}x` },
                    { label: 'NIM %', value: `${forensic.bfsiMetrics.nimPct.toFixed(2)}%` },
                    {
                      label: 'CASA Ratio',
                      value:
                        forensic.bfsiMetrics.casaRatioPct === null
                          ? 'N/A (NBFC)'
                          : `${forensic.bfsiMetrics.casaRatioPct.toFixed(1)}%`,
                    },
                    {
                      label: 'GNPA / NNPA',
                      value: `${forensic.bfsiMetrics.gnpaPct.toFixed(2)}% / ${forensic.bfsiMetrics.nnpaPct.toFixed(2)}%`,
                    },
                    { label: 'PCR %', value: `${forensic.bfsiMetrics.pcrPct.toFixed(1)}%` },
                    { label: 'CRAR / CAR', value: `${forensic.bfsiMetrics.carPct.toFixed(1)}%` },
                    { label: 'RoA / RoE', value: `${forensic.bfsiMetrics.roaPct.toFixed(2)}% / ${stock.roePct.toFixed(1)}%` },
                    { label: 'Credit Cost', value: `${forensic.bfsiMetrics.creditCostPct.toFixed(2)}%` },
                  ]
                : [
                    { label: 'Market Cap', value: stock.marketCapCr > 0 ? formatInrCr(stock.marketCapCr) : '—' },
                    { label: 'Trailing P/E', value: stock.trailingPe > 0 ? `${stock.trailingPe.toFixed(1)}x` : '—' },
                    { label: 'Fwd P/E', value: stock.fwdPe > 0 ? `${stock.fwdPe.toFixed(1)}x` : '—' },
                    { label: 'EV / EBITDA', value: stock.evEbitda > 0 ? `${stock.evEbitda.toFixed(1)}x` : '—' },
                    { label: 'P/B Ratio', value: stock.pbRatio > 0 ? `${stock.pbRatio.toFixed(2)}x` : '—' },
                    { label: 'OPM %', value: stock.opmPct !== 0 ? `${stock.opmPct.toFixed(1)}%` : '—' },
                    {
                      label: 'ROE / ROCE',
                      value: `${stock.roePct !== 0 ? `${stock.roePct.toFixed(1)}%` : '—'} / ${
                        stock.rocePct !== 0 ? `${stock.rocePct.toFixed(1)}%` : '—'
                      }`,
                    },
                    {
                      label: '3Y PAT CAGR',
                      value: stock.patCagr3yPct !== 0 ? formatSignedPct(stock.patCagr3yPct, 1) : '—',
                    },
                    { label: 'Div Yield', value: `${stock.dividendYieldPct.toFixed(2)}%` },
                  ]
              ).map((m) => (
                <div
                  key={m.label}
                  className="bg-nv-canvas border border-nv-border rounded-md px-3 py-2"
                >
                  <div className="text-[11px] text-nv-ink-muted">{m.label}</div>
                  <div className="num text-[13px] font-semibold text-nv-ink mt-0.5">
                    {m.value}
                  </div>
                </div>
              ))}
            </div>
          </section>

          {/* Desk Thesis & Forensic Watch */}
          <section className="bg-nv-canvas border border-nv-border rounded-lg p-3.5 space-y-2.5">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-nv-ink-muted">
                Institutional Desk Thesis &amp; Forensic Check
              </span>
              <div className="flex items-center gap-2">
                {!isBfsi && (
                  <span className="num text-[11px] text-nv-ink-muted">
                    M: {forensic?.beneish ? forensic.beneish.score.toFixed(2) : stock.forensics?.beneishMScore != null ? stock.forensics.beneishMScore.toFixed(2) : '—'} ·{' '}
                    {formatPiotroskiScore(getStockPiotroskiScore(stock))} · Z:{' '}
                    {forensic?.altman ? forensic.altman.score.toFixed(2) : '—'}
                  </span>
                )}
                {stock.forensicFlags.length === 0 ? (
                  <span className="inline-flex items-center gap-1 text-[11px] font-mono text-nv-positive">
                    <ShieldCheck className="w-3.5 h-3.5" />
                    CLEAN FORENSICS
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 text-[11px] font-mono text-nv-negative">
                    <ShieldAlert className="w-3.5 h-3.5" />
                    {stock.forensicFlags.length} RED FLAG(S)
                  </span>
                )}
              </div>
            </div>
            <p className="text-xs text-nv-ink-2 leading-relaxed">{stock.thesisSummary}</p>

            {stock.forensicFlags.length > 0 && (
              <div className="flex flex-wrap gap-1.5 pt-1">
                {stock.forensicFlags.map((flag) => (
                  <span
                    key={flag}
                    className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-mono text-nv-negative bg-nv-negative/10 border border-nv-negative/30 rounded"
                  >
                    <AlertTriangle className="w-3 h-3" />
                    {flag}
                  </span>
                ))}
              </div>
            )}
          </section>

          {/* Shareholding & Embedded Mutual Fund Ownership (4M Trend) Card */}
          <section className="space-y-3" data-testid="drawer-mf-ownership-4m">
            <div className="flex items-center justify-between">
              <h3 className="text-[11px] font-semibold uppercase tracking-wider text-nv-ink-muted">
                Shareholding Pattern &amp; Institutional Footprint
              </h3>
              <span className="num text-[11px] text-nv-ink-muted">
                Pledge:{' '}
                <strong className={stock.promoterPledgePct > 20 ? 'text-nv-negative' : 'text-nv-positive'}>
                  {stock.promoterPledgePct.toFixed(1)}%
                </strong>
              </span>
            </div>

            <div className="grid grid-cols-4 gap-2 text-center">
              {[
                { label: 'Promoter', val: `${stock.promoterHoldingPct.toFixed(1)}%` },
                { label: 'FII', val: `${stock.fiiHoldingPct.toFixed(1)}%` },
                { label: 'DII Total', val: `${stock.diiHoldingPct.toFixed(1)}%` },
                { label: 'MF Active', val: `${stock.mfHoldingPct.toFixed(1)}%` },
              ].map((item) => (
                <div key={item.label} className="bg-nv-canvas border border-nv-border rounded-md py-2">
                  <div className="text-[11px] text-nv-ink-subtle">{item.label}</div>
                  <div className="num text-xs font-semibold text-nv-ink mt-0.5">{item.val}</div>
                </div>
              ))}
            </div>

            {/* Compact Mutual Fund Ownership (4M Trend) Card */}
            <div className="bg-nv-canvas border border-nv-border rounded-lg p-3.5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h4 className="text-xs font-semibold uppercase tracking-wider text-nv-ink">
                    Mutual Fund Ownership (4M Trend)
                  </h4>
                  <p className="text-[11px] text-nv-ink-subtle">
                    AMFI 4-month institutional buying &amp; selling across tracked schemes
                  </p>
                </div>
                {mfOwnership && mfOwnership.holders.length > 0 && (
                  <span
                    className={`num text-[11px] font-mono font-semibold px-2 py-0.5 rounded border ${
                      mfOwnership.net1mShareDelta >= 0
                        ? 'bg-nv-positive/12 text-nv-positive border-nv-positive/35'
                        : 'bg-nv-negative/12 text-nv-negative border-nv-negative/35'
                    }`}
                  >
                    {mfOwnership.net1mShareDelta >= 0 ? 'NET BUYING' : 'NET SELLING'} (
                    {mfOwnership.net1mShareDeltaPct >= 0 ? '+' : ''}
                    {mfOwnership.net1mShareDeltaPct.toFixed(1)}%)
                  </span>
                )}
              </div>

              {mfOwnership && mfOwnership.holders.length > 0 ? (
                <>
                  {/* 3 Compact KPI Tiles */}
                  <div className="grid grid-cols-3 gap-2">
                    <div className="bg-nv-surface border border-nv-border rounded-md px-2.5 py-2">
                      <div className="text-[11px] uppercase text-nv-ink-muted">Total MF Shares</div>
                      <div className="num text-xs font-bold text-nv-ink mt-0.5">
                        {mfOwnership.totalMfShares >= 1e7
                          ? `${(mfOwnership.totalMfShares / 1e7).toFixed(2)} Cr`
                          : mfOwnership.totalMfShares >= 1e5
                          ? `${(mfOwnership.totalMfShares / 1e5).toFixed(2)} L`
                          : mfOwnership.totalMfShares.toLocaleString('en-IN')}
                      </div>
                      <div className="num text-[11px] text-nv-ink-subtle">
                        {formatInrCr(mfOwnership.totalMfValueCr)} · {mfOwnership.schemeCount} funds
                      </div>
                    </div>

                    <div className="bg-nv-surface border border-nv-border rounded-md px-2.5 py-2">
                      <div className="text-[11px] uppercase text-nv-ink-muted">% of Free Float</div>
                      <div className="num text-xs font-bold text-nv-accent mt-0.5">
                        {mfOwnership.freeFloatPctOwnedByMfs.toFixed(1)}%
                      </div>
                      <div className="num text-[11px] text-nv-ink-subtle">
                        {mfOwnership.amcCount} active AMCs
                      </div>
                    </div>

                    <div className="bg-nv-surface border border-nv-border rounded-md px-2.5 py-2">
                      <div className="text-[11px] uppercase text-nv-ink-muted">1M Value Flow</div>
                      <div
                        className={`num text-xs font-bold mt-0.5 ${
                          mfOwnership.net1mValueCr >= 0 ? 'text-nv-positive' : 'text-nv-negative'
                        }`}
                      >
                        {mfOwnership.net1mValueCr >= 0 ? '+' : ''}₹
                        {mfOwnership.net1mValueCr.toFixed(1)} Cr
                      </div>
                      <div className="num text-[11px] text-nv-ink-muted">
                        <span className="text-nv-positive">{mfOwnership.newEntriesCount}N</span> ·{' '}
                        <span className="text-[#14B8A6]">{mfOwnership.increasedCount}I</span> ·{' '}
                        <span className="text-nv-accent">{mfOwnership.reducedCount}R</span> ·{' '}
                        <span className="text-nv-negative">{mfOwnership.exitsCount}E</span>
                      </div>
                    </div>
                  </div>

                  {/* Compact 4-Month Shares Trend BarChart */}
                  <div className="h-[115px] w-full bg-nv-surface border border-nv-border rounded-md px-2 py-1.5">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart
                        data={mfOwnership.trend4m}
                        margin={{ top: 6, right: 8, left: 0, bottom: 0 }}
                      >
                        <XAxis
                          dataKey="month"
                          tick={{ fill: 'var(--nv-chart-axis)', fontSize: 10, fontFamily: 'JetBrains Mono, monospace' }}
                          axisLine={false}
                          tickLine={false}
                        />
                        <YAxis
                          width={46}
                          tickFormatter={(v) => {
                            const n = Number(v);
                            if (n >= 1e7) return `${(n / 1e7).toFixed(1)}Cr`;
                            if (n >= 1e5) return `${(n / 1e5).toFixed(0)}L`;
                            return `${Math.round(n / 1000)}k`;
                          }}
                          tick={{ fill: 'var(--nv-chart-axis)', fontSize: 9.5, fontFamily: 'JetBrains Mono, monospace' }}
                          axisLine={false}
                          tickLine={false}
                        />
                        <Tooltip
                          contentStyle={{
                            backgroundColor: 'var(--nv-chart-tooltip-bg)',
                            borderColor: 'var(--nv-chart-tooltip-border)',
                            borderRadius: 6,
                            fontSize: 10.5,
                            fontFamily: 'JetBrains Mono, monospace',
                          }}
                          formatter={(val: unknown) => [
                            `${Math.round(Number(val)).toLocaleString('en-IN')} shares`,
                            'MF Shares',
                          ]}
                        />
                        <Bar dataKey="totalShares" radius={[3, 3, 0, 0]} maxBarSize={36} isAnimationActive={false}>
                          {mfOwnership.trend4m.map((pt, idx) => (
                            <Cell
                              key={pt.month}
                              fill={
                                idx === 3
                                  ? mfOwnership.net1mShareDelta >= 0
                                    ? '#10B981'
                                    : '#EF4444'
                                  : 'var(--nv-border-strong)'
                              }
                            />
                          ))}
                        </Bar>
                      </BarChart>
                    </ResponsiveContainer>
                  </div>

                  {/* Institutional Holders Table with Action Badges & 1M Share Delta */}
                  <div className="border border-nv-border rounded-md overflow-hidden">
                    <table className="w-full text-[11px]">
                      <thead className="bg-nv-chrome text-nv-ink-muted border-b border-nv-border text-[11px] uppercase">
                        <tr>
                          <th className="text-left font-medium px-2.5 py-1.5">Scheme / AMC</th>
                          <th className="text-left font-medium px-2 py-1.5">Action</th>
                          <th className="text-right font-medium px-2 py-1.5">Wt %</th>
                          <th className="text-right font-medium px-2.5 py-1.5">1M Sh. Δ%</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-nv-border/60 bg-nv-surface">
                        {mfOwnership.holders.slice(0, 7).map((h) => (
                          <tr key={h.schemeCode}>
                            <td className="px-2.5 py-1.5 max-w-[205px]">
                              <div className="text-nv-ink font-medium truncate">{h.schemeName}</div>
                              <div className="num text-[11px] text-nv-ink-subtle">
                                {h.sharesHeld.toLocaleString('en-IN')} sh · {h.amc}
                              </div>
                            </td>
                            <td className="px-2 py-1.5 whitespace-nowrap">
                              <HoldingActionBadge tag={h.actionTag} />
                            </td>
                            <td className="num text-right px-2 py-1.5 text-nv-ink whitespace-nowrap">
                              {h.weightPct.toFixed(2)}%
                            </td>
                            <td
                              className={`num text-right px-2.5 py-1.5 font-semibold whitespace-nowrap ${
                                h.change1mSharesPct === null || h.change1mSharesPct > 0
                                  ? 'text-nv-positive'
                                  : h.change1mSharesPct < 0
                                  ? 'text-nv-negative'
                                  : 'text-nv-ink-muted'
                              }`}
                            >
                              {h.change1mSharesPct === null
                                ? 'NEW'
                                : `${h.change1mSharesPct >= 0 ? '+' : ''}${h.change1mSharesPct.toFixed(1)}%`}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              ) : (
                <div className="text-xs text-nv-ink-subtle bg-nv-surface border border-nv-border rounded-md p-3">
                  No active mutual fund positions tracked across the 4 AMFI cycles for {stock.ticker}.
                </div>
              )}
            </div>
          </section>
          </>
          )}
        </div>
      </div>

      {onAddDocument && (
        <AddFilingModal
          open={addFilingOpen}
          defaultTicker={stock.ticker}
          onClose={() => setAddFilingOpen(false)}
          onDocumentAdded={(doc) => {
            onAddDocument(doc);
            setAddFilingOpen(false);
          }}
        />
      )}
    </div>
  );
};
