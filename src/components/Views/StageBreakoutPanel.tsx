import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  BarChart2,
  Bookmark,
  BookmarkCheck,
  Calculator,
  CandlestickChart,
  Check,
  CheckCircle2,
  Copy,
  Eye,
  Send,
  ShieldCheck,
} from 'lucide-react';
import type { StockRecord } from '../../types/market';
import { formatInr, formatSignedPct } from '../../utils/analytics';
import { getDisplaySector } from '../../utils/stockDisplay';
import {
  computeStage2TimeMachine,
  computeSwingPullbackSetups,
  GURU_TEMPLATES,
  matchesGuruTemplate,
  type BreakoutStatus,
  type GuruTemplateId,
  type MarketStageStructureSummary,
  type StageQualityGrade,
  type StockStageAnalysis,
} from '../../utils/stageAnalysisEngine';
import { GradeBadge, SectorBadge } from '../ui/Badges';
import { MethodologyPopover } from '../ui/MethodologyPopover';

interface StageBreakoutPanelProps {
  stocks: StockRecord[];
  analyses: Map<string, StockStageAnalysis>;
  structure: MarketStageStructureSummary;
  watchlistSet?: Set<string>;
  onToggleWatchlist?: (ticker: string) => void;
  onInspectStock: (ticker: string) => void;
  onOpenChart?: (ticker: string) => void;
  onQuickChart?: (ticker: string) => void;
  onOpenPositionSizer?: (ticker: string, stopPrice?: number) => void;
  onSendToChartsWatchlist?: (name: string, tickers: string[]) => void;
}

type StageSubView =
  | 'STAGE2_LEADERS'
  | 'FRESH_COILING'
  | 'SWING_PULLBACK'
  | 'PIVOT_BREAKOUTS'
  | 'CANDLE_TRIGGERS'
  | 'TIME_MACHINE'
  | 'BREAKDOWNS';

const STAGE_BADGE_CLASS: Record<string, string> = {
  STAGE_2: 'text-nv-positive',
  STAGE_1B: 'text-nv-info',
  STAGE_1: 'text-nv-ink-muted',
  STAGE_3: 'text-nv-accent',
  STAGE_4: 'text-nv-negative',
};

const BREAKOUT_STATUS_STYLE: Record<BreakoutStatus, { label: string; cls: string }> = {
  CONFIRMED: { label: 'Confirmed 55D', cls: 'text-nv-positive font-semibold' },
  PENDING: { label: 'Pending ≤3%', cls: 'text-nv-info font-semibold' },
  COILING: { label: 'VCP Coiling', cls: 'text-nv-accent font-semibold' },
  WEAK_RS: { label: 'Weak RS', cls: 'text-nv-ink-muted' },
  NONE: { label: 'Inside Base', cls: 'text-nv-ink-subtle' },
};

export const StageBreakoutPanel: React.FC<StageBreakoutPanelProps> = ({
  stocks,
  analyses,
  structure,
  watchlistSet,
  onToggleWatchlist,
  onInspectStock,
  onOpenChart,
  onQuickChart,
  onOpenPositionSizer,
  onSendToChartsWatchlist,
}) => {
  const [subView, setSubView] = useState<StageSubView>('STAGE2_LEADERS');
  const [guruTemplate, setGuruTemplate] = useState<GuruTemplateId>('ALL');
  const [institutionalCleanOnly, setInstitutionalCleanOnly] = useState(false);
  const [minRs, setMinRs] = useState<number>(0);
  const [techGradeFilter, setTechGradeFilter] = useState<'ALL' | StageQualityGrade>('ALL');
  const [pivotFilter, setPivotFilter] = useState<'ALL' | 'CONFIRMED' | 'PENDING' | 'COILING'>('ALL');
  const [maturityFilter, setMaturityFilter] = useState<'ALL' | 'ES2' | 'MS2' | 'LS2'>('ALL');
  const [sectorFilter, setSectorFilter] = useState<string>('ALL');
  const [excludeExtendedRisk, setExcludeExtendedRisk] = useState(false);
  const [pushedLabel, setPushedLabel] = useState<string | null>(null);
  const [copiedTicker, setCopiedTicker] = useState<string | null>(null);

  const handleCopyTicker = (e: React.MouseEvent, ticker: string) => {
    e.stopPropagation();
    navigator.clipboard?.writeText(ticker).catch(() => {});
    setCopiedTicker(ticker);
    window.setTimeout(() => setCopiedTicker((cur) => (cur === ticker ? null : cur)), 1600);
  };

  const swingPullbackMap = useMemo(() => {
    const list = computeSwingPullbackSetups(stocks, analyses);
    return new Map(list.map((r) => [r.stock.ticker, r]));
  }, [stocks, analyses]);

  const timeMachineMap = useMemo(() => {
    const list = computeStage2TimeMachine(stocks, analyses);
    return new Map(list.map((r) => [r.stock.ticker, r]));
  }, [stocks, analyses]);

  const sectorOptions = useMemo(() => {
    const set = new Set<string>();
    for (const s of stocks) {
      const sec = getDisplaySector(s);
      if (sec && sec !== 'Unclassified') set.add(sec);
    }
    return ['ALL', ...Array.from(set).sort()];
  }, [stocks]);

  const rows = useMemo(() => {
    const combined = stocks
      .map((stock) => {
        const analysis = analyses.get(stock.ticker);
        return analysis ? { stock, analysis } : null;
      })
      .filter((item): item is { stock: StockRecord; analysis: StockStageAnalysis } => item !== null);

    const filtered = combined.filter(({ stock, analysis }) => {
      if (sectorFilter !== 'ALL' && getDisplaySector(stock) !== sectorFilter) return false;
      if (institutionalCleanOnly && !analysis.institutional.isInstitutionalClean) return false;
      if (minRs > 0 && analysis.rsRating < minRs) return false;
      if (techGradeFilter !== 'ALL' && analysis.techGrade !== techGradeFilter) return false;
      if (!matchesGuruTemplate(stock, analysis, guruTemplate)) return false;

      if (subView === 'STAGE2_LEADERS') {
        if (analysis.stage !== 'STAGE_2') return false;
        if (maturityFilter !== 'ALL' && analysis.stage2Maturity !== maturityFilter) return false;
        return true;
      }
      if (subView === 'FRESH_COILING') {
        return (
          (analysis.stage === 'STAGE_2' && analysis.stage2Maturity === 'ES2') ||
          analysis.stage === 'STAGE_1B' ||
          analysis.rsBlueDot
        );
      }
      if (subView === 'SWING_PULLBACK') {
        return swingPullbackMap.has(stock.ticker);
      }
      if (subView === 'TIME_MACHINE') {
        if (!timeMachineMap.has(stock.ticker)) return false;
        if (maturityFilter !== 'ALL' && analysis.stage2Maturity !== maturityFilter) return false;
        return true;
      }
      if (subView === 'BREAKDOWNS') {
        return analysis.stage === 'STAGE_4';
      }
      if (subView === 'PIVOT_BREAKOUTS') {
        if (pivotFilter !== 'ALL') return analysis.breakoutStatus === pivotFilter;
        return (
          analysis.breakoutStatus === 'CONFIRMED' ||
          analysis.breakoutStatus === 'PENDING' ||
          analysis.breakoutStatus === 'COILING'
        );
      }
      // CANDLE_TRIGGERS
      if (!analysis.setup.pattern) return false;
      if (excludeExtendedRisk && analysis.setup.isExtendedRisk) return false;
      return true;
    });

    return filtered.sort((a, b) => {
      if (subView === 'SWING_PULLBACK') {
        const pa = swingPullbackMap.get(a.stock.ticker);
        const pb = swingPullbackMap.get(b.stock.ticker);
        return Math.abs(pa?.distFrom20EmaPct ?? 99) - Math.abs(pb?.distFrom20EmaPct ?? 99);
      }
      if (subView === 'TIME_MACHINE') {
        const ta = timeMachineMap.get(a.stock.ticker);
        const tb = timeMachineMap.get(b.stock.ticker);
        return (ta?.daysSinceEntry ?? 999) - (tb?.daysSinceEntry ?? 999);
      }
      if (subView === 'BREAKDOWNS') {
        return a.analysis.rsRating - b.analysis.rsRating || a.stock.change1mPct - b.stock.change1mPct;
      }
      if (subView === 'PIVOT_BREAKOUTS') {
        const rank = { CONFIRMED: 3, PENDING: 2, COILING: 1, WEAK_RS: 0, NONE: 0 };
        const diff = rank[b.analysis.breakoutStatus] - rank[a.analysis.breakoutStatus];
        if (diff !== 0) return diff;
        return b.analysis.breakoutQualityScore - a.analysis.breakoutQualityScore;
      }
      if (subView === 'FRESH_COILING') {
        const scoreA =
          (a.analysis.stage2Maturity === 'ES2' ? 30 : 15) +
          (a.analysis.rsBlueDot ? 20 : 0) +
          a.analysis.vcpTightnessScore * 0.5 +
          a.analysis.institutional.score * 8;
        const scoreB =
          (b.analysis.stage2Maturity === 'ES2' ? 30 : 15) +
          (b.analysis.rsBlueDot ? 20 : 0) +
          b.analysis.vcpTightnessScore * 0.5 +
          b.analysis.institutional.score * 8;
        return scoreB - scoreA;
      }
      if (subView === 'CANDLE_TRIGGERS') {
        return b.analysis.breakoutQualityScore - a.analysis.breakoutQualityScore;
      }
      // STAGE2_LEADERS: prioritize RS Rating, then Institutional Sponsorship, then Checklist
      if (b.analysis.rsRating !== a.analysis.rsRating) {
        return b.analysis.rsRating - a.analysis.rsRating;
      }
      if (b.analysis.institutional.score !== a.analysis.institutional.score) {
        return b.analysis.institutional.score - a.analysis.institutional.score;
      }
      return b.analysis.checklistPassed - a.analysis.checklistPassed;
    });
  }, [
    stocks,
    analyses,
    subView,
    guruTemplate,
    institutionalCleanOnly,
    minRs,
    techGradeFilter,
    pivotFilter,
    maturityFilter,
    sectorFilter,
    excludeExtendedRisk,
    swingPullbackMap,
    timeMachineMap,
  ]);

  const handleSendToCharts = () => {
    if (!onSendToChartsWatchlist || rows.length === 0) return;
    const tickers = rows.slice(0, 25).map((r) => r.stock.ticker);
    const labelMap: Record<StageSubView, string> = {
      STAGE2_LEADERS: 'Stage 2+ Leaders',
      FRESH_COILING: 'Fresh ES2 & Coiling',
      SWING_PULLBACK: '20-EMA Pullbacks',
      PIVOT_BREAKOUTS: '55D Pivot Breakouts',
      CANDLE_TRIGGERS: 'Stage 2 Candle Triggers',
      TIME_MACHINE: 'Stage 2 Time Machine',
      BREAKDOWNS: 'Stage 4 Breakdowns',
    };
    const name = `${labelMap[subView]}${institutionalCleanOnly ? ' (Inst.)' : ''}`;
    onSendToChartsWatchlist(name, tickers);
    setPushedLabel(`Sent ${tickers.length} tickers to Charts Watchlist`);
    window.setTimeout(() => setPushedLabel(null), 3500);
  };

  return (
    <div className="space-y-3" data-testid="stage-breakout-panel">
      {/* Top Regime Summary & Sub-View Switcher */}
      <div className="bg-nv-surface border border-nv-border rounded-lg p-3.5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div>
            <h2 className="text-sm font-semibold text-nv-ink font-display">
              Institutional Stage 2+, RS (1–99) &amp; Smart Breakout Scanner
            </h2>
            <p className="text-[11px] text-nv-ink-muted mt-0.5">
              Weinstein/Minervini 8-point stage analysis fused with VGM grades, MF/KMP sponsorship, forensic shields &amp; RRG sector tailwinds.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-nv-ink-muted">
            <span>
              Stage 2:{' '}
              <strong className="num font-mono text-nv-positive">
                {structure.stage2Count} ({structure.stage2Pct}%)
              </strong>
            </span>
            <span aria-hidden="true">·</span>
            <span>
              Inst. Clean S2:{' '}
              <strong className="num font-mono text-nv-ink">
                {structure.institutionalCleanStage2Count}
              </strong>
            </span>
            <span aria-hidden="true">·</span>
            <span>
              55D Conf / Pend:{' '}
              <strong className="num font-mono text-nv-info">
                {structure.confirmedBreakoutCount} / {structure.pendingBreakoutCount}
              </strong>
            </span>
            <span aria-hidden="true">·</span>
            <span>
              RS Blue Dots:{' '}
              <strong className="num font-mono text-sky-500">{structure.rsBlueDotCount}</strong>
            </span>
            <MethodologyPopover
              title="Stage 2+, ES2/MS2/LS2 & Quality Grading"
              summary="Classifies NSE stocks across Stan Weinstein's 4 stages and grades Stage 2 setups A/B/C by technical & institutional sponsorship."
              rules={[
                'ES2 (Early ≤30d), MS2 (Mid 31–100d), LS2 (Late >100d) indicate trend maturity.',
                'Tech Grade A/B/C scores 5 criteria: RS ≥80, Volume ≥1.4x or Deliv ≥50%, ≤20% above 150-DMA, rising 150-DMA slope, MCap ≥₹2,500 Cr.',
                '20-EMA Pullbacks surface Stage 2/1B leaders resting within ±3% of their 20-day EMA with defined Swing-Low stops.',
                'Stage 2 Time Machine tracks return, best high, and lowest pullback since Stage 2 entry.',
              ]}
              regimeHint={`Current market posture is ${structure.exposurePosture} (${structure.stage2Pct}% Stage 2). Focus on Clean ES2 & 20-EMA pullbacks when Selective.`}
            />
          </div>
        </div>

        {/* 4 Segmented Sub-View Tabs + Push to Charts */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-nv-border/80">
          <div
            className="inline-flex flex-wrap items-center gap-1 bg-nv-canvas border border-nv-border rounded-md p-0.5"
            role="tablist"
            aria-label="Stage and Breakout Scanner Modes"
          >
            {(
              [
                { id: 'STAGE2_LEADERS', label: `Stage 2+ (${structure.stage2Count})` },
                { id: 'FRESH_COILING', label: `Fresh ES2 (${structure.es2Count + structure.stage1bCount})` },
                { id: 'SWING_PULLBACK', label: `20-EMA Pullbacks (${swingPullbackMap.size})` },
                {
                  id: 'PIVOT_BREAKOUTS',
                  label: `55D Pivot (${structure.confirmedBreakoutCount + structure.pendingBreakoutCount})`,
                },
                { id: 'CANDLE_TRIGGERS', label: 'Candle Trigger & SL' },
                { id: 'TIME_MACHINE', label: 'Time Machine' },
                { id: 'BREAKDOWNS', label: `Stage 4 Breakdowns (${structure.stage4Count})` },
              ] as { id: StageSubView; label: string }[]
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={subView === tab.id}
                data-testid={`stage-tab-${tab.id.toLowerCase()}`}
                onClick={() => setSubView(tab.id)}
                className={`px-2.5 py-1 text-xs font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
                  subView === tab.id
                    ? 'bg-nv-primary text-nv-on-primary font-semibold'
                    : 'text-nv-ink-muted hover:text-nv-ink'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2">
            {pushedLabel && (
              <span className="text-[11px] font-medium text-nv-positive">{pushedLabel}</span>
            )}
            {onSendToChartsWatchlist && (
              <button
                type="button"
                onClick={handleSendToCharts}
                disabled={rows.length === 0}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-semibold text-nv-ink-2 hover:text-nv-ink bg-nv-canvas hover:bg-nv-surface-hover border border-nv-border rounded-md cursor-pointer disabled:opacity-40 whitespace-nowrap"
              >
                <Send className="w-3 h-3 text-nv-accent" />
                <span>Send Top {Math.min(25, rows.length)} to Charts</span>
              </button>
            )}
          </div>
        </div>

        {/* Filter & Guru Template Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-nv-border/60">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] text-nv-ink-subtle mr-0.5">Guru Presets:</span>
            <button
              type="button"
              onClick={() => setGuruTemplate('ALL')}
              className={`px-2 py-1 text-[11px] rounded border cursor-pointer whitespace-nowrap transition-colors ${
                guruTemplate === 'ALL'
                  ? 'bg-nv-surface-2 text-nv-ink border-nv-border-strong font-semibold'
                  : 'bg-nv-canvas text-nv-ink-muted border-nv-border hover:text-nv-ink'
              }`}
            >
              All Matches
            </button>
            {GURU_TEMPLATES.map((tpl) => (
              <button
                key={tpl.id}
                type="button"
                title={tpl.criteriaSummary}
                data-testid={`guru-template-${tpl.id.toLowerCase()}`}
                onClick={() => setGuruTemplate(tpl.id)}
                className={`px-2 py-1 text-[11px] rounded border cursor-pointer whitespace-nowrap transition-colors ${
                  guruTemplate === tpl.id
                    ? 'bg-nv-accent/15 text-nv-accent border-nv-accent/45 font-semibold'
                    : 'bg-nv-canvas text-nv-ink-muted border-nv-border hover:text-nv-ink'
                }`}
              >
                {tpl.shortLabel}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Institutional Clean Toggle (Indus Edge) */}
            <button
              type="button"
              data-testid="toggle-institutional-clean-btn"
              onClick={() => setInstitutionalCleanOnly((v) => !v)}
              aria-pressed={institutionalCleanOnly}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-semibold rounded border cursor-pointer whitespace-nowrap transition-colors ${
                institutionalCleanOnly
                  ? 'bg-nv-positive/15 text-nv-positive border-nv-positive/40'
                  : 'bg-nv-canvas text-nv-ink-muted border-nv-border hover:text-nv-ink'
              }`}
              title="Filter strictly to Stage 2/1B stocks with >= 3/4 Institutional Sponsorship (VGM A/B, MF/KMP Buying, Clean Forensics, Leading/Improving Sector)"
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>Clean Inst. Only (≥3/4)</span>
            </button>

            {(subView === 'STAGE2_LEADERS' || subView === 'TIME_MACHINE') && (
              <select
                value={maturityFilter}
                onChange={(e) => setMaturityFilter(e.target.value as 'ALL' | 'ES2' | 'MS2' | 'LS2')}
                aria-label="Filter Stage 2 maturity"
                className="text-[11px] bg-nv-canvas border border-nv-border rounded px-2 py-1 text-nv-ink font-mono"
              >
                <option value="ALL">All S2 Ages</option>
                <option value="ES2">ES2 · Early (≤30d)</option>
                <option value="MS2">MS2 · Mid (31–100d)</option>
                <option value="LS2">LS2 · Late (&gt;100d)</option>
              </select>
            )}

            <select
              value={techGradeFilter}
              onChange={(e) => setTechGradeFilter(e.target.value as 'ALL' | StageQualityGrade)}
              aria-label="Filter Stage Quality Grade"
              className="text-[11px] bg-nv-canvas border border-nv-border rounded px-2 py-1 text-nv-ink font-mono"
            >
              <option value="ALL">Grade: Any</option>
              <option value="A">Tech Grade A</option>
              <option value="B">Tech Grade B</option>
              <option value="C">Tech Grade C</option>
            </select>

            {subView === 'PIVOT_BREAKOUTS' && (
              <select
                value={pivotFilter}
                onChange={(e) =>
                  setPivotFilter(e.target.value as 'ALL' | 'CONFIRMED' | 'PENDING' | 'COILING')
                }
                aria-label="Filter 55D pivot status"
                className="text-[11px] bg-nv-canvas border border-nv-border rounded px-2 py-1 text-nv-ink font-mono"
              >
                <option value="ALL">All Pivot Setups</option>
                <option value="CONFIRMED">Confirmed 55D</option>
                <option value="PENDING">Pending (≤3%)</option>
                <option value="COILING">VCP Coiling</option>
              </select>
            )}

            {subView === 'CANDLE_TRIGGERS' && (
              <button
                type="button"
                onClick={() => setExcludeExtendedRisk((v) => !v)}
                aria-pressed={excludeExtendedRisk}
                className={`px-2 py-1 text-[11px] rounded border cursor-pointer whitespace-nowrap ${
                  excludeExtendedRisk
                    ? 'bg-nv-info/15 text-nv-info border-nv-info/40 font-semibold'
                    : 'bg-nv-canvas text-nv-ink-muted border-nv-border hover:text-nv-ink'
                }`}
              >
                Tight Stops Only (≤7.5%)
              </button>
            )}

            <select
              value={minRs}
              onChange={(e) => setMinRs(Number(e.target.value))}
              aria-label="Minimum RS Rating"
              className="text-[11px] bg-nv-canvas border border-nv-border rounded px-2 py-1 text-nv-ink font-mono"
            >
              <option value={0}>RS: Any</option>
              <option value={70}>RS ≥ 70</option>
              <option value={80}>RS ≥ 80</option>
              <option value={90}>RS ≥ 90</option>
            </select>

            <select
              value={sectorFilter}
              onChange={(e) => setSectorFilter(e.target.value)}
              aria-label="Filter sector"
              className="text-[11px] bg-nv-canvas border border-nv-border rounded px-2 py-1 text-nv-ink"
            >
              {sectorOptions.map((sec) => (
                <option key={sec} value={sec}>
                  {sec === 'ALL' ? 'All Sectors' : sec}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {/* Results Table */}
      <div className="bg-nv-surface border border-nv-border rounded-lg overflow-hidden">
        <div className="px-3.5 py-2 border-b border-nv-border bg-nv-chrome flex items-center justify-between text-[11px] text-nv-ink-muted">
          <span>
            Showing <strong className="num font-mono text-nv-ink">{rows.length}</strong> qualifying equities
            {guruTemplate !== 'ALL'
              ? ` · Preset: ${GURU_TEMPLATES.find((g) => g.id === guruTemplate)?.name}`
              : ''}
          </span>
          <span className="hidden sm:inline text-nv-ink-subtle">
            Click any ticker for full 8-point checklist &amp; institutional sponsorship audit
          </span>
        </div>

        <div className="overflow-x-auto max-h-[620px] overflow-y-auto">
          <table className="w-full text-[11.5px] border-collapse" data-testid="stage-breakout-table">
            <thead className="sticky top-0 z-10 bg-nv-chrome border-b border-nv-border text-[10px] uppercase tracking-wider text-nv-ink-muted">
              <tr>
                <th className="text-left px-2.5 py-2 font-medium">Ticker</th>
                <th className="text-left px-1.5 py-2 font-medium">Sector</th>
                <th className="text-right px-1.5 py-2 font-medium">CMP / 1D</th>
                <th className="text-left px-1.5 py-2 font-medium">Stage</th>
                <th className="text-right px-1.5 py-2 font-medium">RS</th>
                <th className="text-left px-1.5 py-2 font-medium">Inst. Backing</th>
                {subView === 'CANDLE_TRIGGERS' ? (
                  <>
                    <th className="text-left px-1.5 py-2 font-medium">Pattern</th>
                    <th className="text-right px-1.5 py-2 font-medium">Trigger</th>
                    <th className="text-right px-1.5 py-2 font-medium">Stop / Risk</th>
                    <th className="text-right px-1.5 py-2 font-medium">2R Target</th>
                    <th className="text-right px-1.5 py-2 font-medium">Deliv</th>
                  </>
                ) : subView === 'SWING_PULLBACK' ? (
                  <>
                    <th className="text-right px-1.5 py-2 font-medium">20 EMA</th>
                    <th className="text-right px-1.5 py-2 font-medium">vs 20 EMA</th>
                    <th className="text-right px-1.5 py-2 font-medium">vs 50 DMA</th>
                    <th className="text-right px-1.5 py-2 font-medium">Swing Stop / Risk</th>
                    <th className="text-right px-1.5 py-2 font-medium">2R Target</th>
                  </>
                ) : subView === 'TIME_MACHINE' ? (
                  <>
                    <th className="text-right px-1.5 py-2 font-medium">Entry Date</th>
                    <th className="text-right px-1.5 py-2 font-medium">Entry Est.</th>
                    <th className="text-right px-1.5 py-2 font-medium">Best Since</th>
                    <th className="text-right px-1.5 py-2 font-medium">Low Since</th>
                    <th className="text-right px-1.5 py-2 font-medium">Gain Since</th>
                  </>
                ) : subView === 'PIVOT_BREAKOUTS' ? (
                  <>
                    <th className="text-left px-1.5 py-2 font-medium">55D Pivot</th>
                    <th className="text-right px-1.5 py-2 font-medium">Level / Dist</th>
                    <th className="text-right px-1.5 py-2 font-medium">VCP</th>
                    <th className="text-right px-1.5 py-2 font-medium">B/O</th>
                    <th className="text-right px-1.5 py-2 font-medium">Vol / Deliv</th>
                  </>
                ) : (
                  <>
                    <th className="text-right px-1.5 py-2 font-medium">8-Pt</th>
                    <th className="text-right px-1.5 py-2 font-medium">vs 150D</th>
                    <th className="text-right px-1.5 py-2 font-medium">vs 52W H</th>
                    <th className="text-right px-1.5 py-2 font-medium">VCP / B/O</th>
                    <th className="text-right px-1.5 py-2 font-medium">Est. Entry</th>
                  </>
                )}
                <th className="text-right px-2.5 py-2 font-medium">Act</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-nv-border/60">
              {rows.length === 0 ? (
                <tr>
                  <td colSpan={12} className="px-4 py-10 text-center text-xs text-nv-ink-muted">
                    No equities match the active Stage 2+ &amp; Breakout filters. Try relaxing Minimum RS or switching Guru Presets.
                  </td>
                </tr>
              ) : (
                rows.slice(0, 80).map(({ stock, analysis }) => {
                  const compactPattern =
                    analysis.setup.pattern === 'Wide-Range Breakout'
                      ? 'Wide-Range B/O'
                      : analysis.setup.pattern === 'Bullish Engulfing'
                      ? 'Bull Engulfing'
                      : analysis.setup.pattern === 'Hammer Reversal'
                      ? 'Hammer Rev.'
                      : analysis.setup.pattern === 'Pocket Pivot / NR7'
                      ? 'Pocket Pivot'
                      : '—';

                  const compactEntry = analysis.estimatedEntryDate
                    ? new Date(`${analysis.estimatedEntryDate}T00:00:00Z`).toLocaleDateString('en-IN', {
                        day: '2-digit',
                        month: 'short',
                        year: '2-digit',
                        timeZone: 'UTC',
                      })
                    : '—';

                  return (
                    <tr
                      key={stock.ticker}
                      onClick={() => onInspectStock(stock.ticker)}
                      className="hover:bg-nv-surface-hover/65 transition-colors cursor-pointer"
                    >
                      <td className="px-2.5 py-2 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onInspectStock(stock.ticker);
                          }}
                          className="text-left cursor-pointer group"
                        >
                          <div className="flex items-center gap-1">
                            <span className="font-mono font-bold text-nv-ink group-hover:text-nv-accent transition-colors">
                              {stock.ticker}
                            </span>
                            <GradeBadge grade={stock.vgmGrade} />
                            {analysis.rsBlueDot && (
                              <span
                                className="text-[10px] font-mono font-semibold text-sky-500"
                                title="RS Blue Dot: Relative Strength hitting leadership ahead of price breakout"
                              >
                                RS●
                              </span>
                            )}
                            {analysis.exhaustionWarning && (
                              <span
                                title="Stage 2 Exhaustion Warning: Extended >25% above 150-DMA or churning"
                                className="text-nv-accent"
                              >
                                <AlertTriangle className="w-3 h-3" />
                              </span>
                            )}
                          </div>
                          <div className="text-[10px] text-nv-ink-subtle truncate max-w-[132px]">
                            {stock.name}
                          </div>
                        </button>
                      </td>

                      <td className="px-1.5 py-2 max-w-[116px]">
                        <div className="truncate">
                          <SectorBadge sector={getDisplaySector(stock)} />
                        </div>
                      </td>

                      <td className="px-1.5 py-2 text-right num font-mono whitespace-nowrap">
                        <div className="font-semibold text-nv-ink">{formatInr(stock.cmp)}</div>
                        <div
                          className={`text-[10px] ${
                            stock.change1dPct >= 0 ? 'text-nv-positive' : 'text-nv-negative'
                          }`}
                        >
                          {formatSignedPct(stock.change1dPct)}
                        </div>
                      </td>

                      <td className="px-1.5 py-2 whitespace-nowrap">
                        <div className={`font-mono font-bold ${STAGE_BADGE_CLASS[analysis.stage]}`}>
                          {analysis.stageShortBadge}
                        </div>
                        <div className="text-[10px] text-nv-ink-subtle">{analysis.stageLabel}</div>
                      </td>

                      <td className="px-1.5 py-2 text-right num font-mono whitespace-nowrap">
                        <div
                          className={`font-bold ${
                            analysis.rsRating >= 85
                              ? 'text-nv-positive'
                              : analysis.rsRating >= 70
                              ? 'text-nv-info'
                              : 'text-nv-ink-2'
                          }`}
                        >
                          {analysis.rsRating}
                        </div>
                        <div className="text-[10px] text-nv-ink-subtle">
                          MRS {analysis.mansfieldRs >= 0 ? '+' : ''}
                          {analysis.mansfieldRs}
                        </div>
                      </td>

                      <td className="px-1.5 py-2 whitespace-nowrap">
                        <div className="flex items-center gap-1 font-mono text-[11px]">
                          {analysis.institutional.isInstitutionalClean ? (
                            <CheckCircle2 className="w-3 h-3 text-nv-positive shrink-0" />
                          ) : !analysis.institutional.cleanForensics ? (
                            <AlertTriangle className="w-3 h-3 text-nv-negative shrink-0" />
                          ) : null}
                          <span
                            className={
                              analysis.institutional.isInstitutionalClean
                                ? 'font-semibold text-nv-positive'
                                : !analysis.institutional.cleanForensics
                                ? 'font-semibold text-nv-negative'
                                : 'text-nv-ink-2'
                            }
                          >
                            {analysis.institutional.score}/4 · {analysis.institutional.summaryTag}
                          </span>
                        </div>
                        <div className="text-[10px] text-nv-ink-subtle">
                          {analysis.institutional.vgmApproved ? 'VGM✓' : 'VGM–'} ·{' '}
                          {analysis.institutional.smartMoneyBuy ? 'MF✓' : 'MF–'} ·{' '}
                          {analysis.institutional.sectorTailwind ? 'RRG✓' : 'RRG–'}
                        </div>
                      </td>

                      {subView === 'CANDLE_TRIGGERS' ? (
                        <>
                          <td className="px-1.5 py-2 whitespace-nowrap font-medium text-nv-ink">
                            {compactPattern}
                          </td>
                          <td className="px-1.5 py-2 text-right num font-mono font-semibold text-nv-ink whitespace-nowrap">
                            {formatInr(analysis.setup.triggerPrice)}
                          </td>
                          <td className="px-1.5 py-2 text-right num font-mono whitespace-nowrap">
                            <div className="text-nv-negative font-semibold">
                              {formatInr(analysis.setup.stopLoss)}
                            </div>
                            <div
                              className={`text-[10px] ${
                                analysis.setup.isExtendedRisk
                                  ? 'text-nv-negative font-semibold'
                                  : 'text-nv-ink-subtle'
                              }`}
                            >
                              {analysis.setup.riskPct}%{analysis.setup.isExtendedRisk ? ' Wide' : ' Risk'}
                            </div>
                          </td>
                          <td className="px-1.5 py-2 text-right num font-mono font-semibold text-nv-positive whitespace-nowrap">
                            {formatInr(analysis.setup.target2R)}
                          </td>
                          <td className="px-1.5 py-2 text-right num font-mono text-nv-ink-2 whitespace-nowrap">
                            {stock.deliveryPct.toFixed(0)}%
                          </td>
                        </>
                      ) : subView === 'SWING_PULLBACK' ? (
                        (() => {
                          const sp = swingPullbackMap.get(stock.ticker);
                          return (
                            <>
                              <td className="px-1.5 py-2 text-right num font-mono text-nv-ink whitespace-nowrap">
                                {sp ? formatInr(sp.ema20) : '—'}
                              </td>
                              <td className="px-1.5 py-2 text-right num font-mono font-semibold text-nv-info whitespace-nowrap">
                                {sp ? `${sp.distFrom20EmaPct >= 0 ? '+' : ''}${sp.distFrom20EmaPct}%` : '—'}
                              </td>
                              <td className="px-1.5 py-2 text-right num font-mono text-nv-positive whitespace-nowrap">
                                {sp ? `+${sp.distFrom50DmaPct}%` : '—'}
                              </td>
                              <td className="px-1.5 py-2 text-right num font-mono whitespace-nowrap">
                                <div className="text-nv-negative font-semibold">
                                  {sp ? formatInr(sp.swingStopPrice) : '—'}
                                </div>
                                <div className="text-[10px] text-nv-ink-subtle">
                                  {sp ? `${sp.riskPct}% Risk` : ''}
                                </div>
                              </td>
                              <td className="px-1.5 py-2 text-right num font-mono font-semibold text-nv-positive whitespace-nowrap">
                                {sp ? formatInr(sp.target2R) : '—'}
                              </td>
                            </>
                          );
                        })()
                      ) : subView === 'TIME_MACHINE' ? (
                        (() => {
                          const tm = timeMachineMap.get(stock.ticker);
                          return (
                            <>
                              <td className="px-1.5 py-2 text-right num font-mono text-nv-ink-2 whitespace-nowrap">
                                <div>{compactEntry}</div>
                                <div className="text-[10px] text-nv-ink-subtle">
                                  {tm ? `${tm.daysSinceEntry}d ago` : ''}
                                </div>
                              </td>
                              <td className="px-1.5 py-2 text-right num font-mono text-nv-ink whitespace-nowrap">
                                {tm ? formatInr(tm.entryPriceEst) : '—'}
                              </td>
                              <td className="px-1.5 py-2 text-right num font-mono text-nv-positive whitespace-nowrap">
                                <div>{tm ? formatInr(tm.bestPriceSinceEntry) : '—'}</div>
                                <div className="text-[10px] text-nv-ink-subtle">
                                  {tm ? `Peak +${tm.peakReturnPct}%` : ''}
                                </div>
                              </td>
                              <td className="px-1.5 py-2 text-right num font-mono text-nv-ink-muted whitespace-nowrap">
                                {tm ? formatInr(tm.lowestPriceSinceEntry) : '—'}
                              </td>
                              <td
                                className={`px-1.5 py-2 text-right num font-mono font-bold whitespace-nowrap ${
                                  (tm?.returnSinceEntryPct ?? 0) >= 0 ? 'text-nv-positive' : 'text-nv-negative'
                                }`}
                              >
                                {tm ? formatSignedPct(tm.returnSinceEntryPct) : '—'}
                              </td>
                            </>
                          );
                        })()
                      ) : subView === 'PIVOT_BREAKOUTS' ? (
                        <>
                          <td className="px-1.5 py-2 whitespace-nowrap">
                            <span className={`font-mono text-[11px] ${BREAKOUT_STATUS_STYLE[analysis.breakoutStatus].cls}`}>
                              {BREAKOUT_STATUS_STYLE[analysis.breakoutStatus].label}
                            </span>
                          </td>
                          <td className="px-1.5 py-2 text-right num font-mono whitespace-nowrap">
                            <div className="text-nv-ink">{formatInr(analysis.pivot55d)}</div>
                            <div
                              className={`text-[10px] ${
                                analysis.distFromPivot55dPct >= 0 ? 'text-nv-positive' : 'text-nv-info'
                              }`}
                            >
                              {analysis.distFromPivot55dPct >= 0 ? '+' : ''}
                              {analysis.distFromPivot55dPct}%
                            </div>
                          </td>
                          <td className="px-1.5 py-2 text-right num font-mono font-semibold text-nv-ink whitespace-nowrap">
                            {analysis.vcpTightnessScore}
                          </td>
                          <td className="px-1.5 py-2 text-right num font-mono font-bold text-nv-accent whitespace-nowrap">
                            {analysis.breakoutQualityScore}
                          </td>
                          <td className="px-1.5 py-2 text-right num font-mono text-nv-ink-2 whitespace-nowrap">
                            <div>{analysis.volRatio.toFixed(1)}×</div>
                            <div className="text-[10px] text-nv-ink-subtle">
                              {stock.deliveryPct.toFixed(0)}% del
                            </div>
                          </td>
                        </>
                      ) : (
                        <>
                          <td className="px-1.5 py-2 text-right num font-mono font-bold text-nv-ink whitespace-nowrap">
                            {analysis.checklistPassed}/{analysis.checklistTotal}
                          </td>
                          <td className="px-1.5 py-2 text-right num font-mono whitespace-nowrap">
                            <span
                              className={
                                analysis.distFrom150DmaPct > 25
                                  ? 'text-nv-accent font-semibold'
                                  : analysis.distFrom150DmaPct >= 0
                                  ? 'text-nv-positive'
                                  : 'text-nv-negative'
                              }
                            >
                              {analysis.distFrom150DmaPct >= 0 ? '+' : ''}
                              {analysis.distFrom150DmaPct}%
                            </span>
                          </td>
                          <td className="px-1.5 py-2 text-right num font-mono text-nv-ink-2 whitespace-nowrap">
                            {analysis.distFrom52wHighPct}%
                          </td>
                          <td className="px-1.5 py-2 text-right num font-mono whitespace-nowrap">
                            <div className="text-nv-ink font-semibold">B/O {analysis.breakoutQualityScore}</div>
                            <div className="text-[10px] text-nv-ink-subtle">
                              VCP {analysis.vcpTightnessScore}
                            </div>
                          </td>
                          <td className="px-1.5 py-2 text-right num font-mono text-nv-ink-muted whitespace-nowrap">
                            {compactEntry}
                          </td>
                        </>
                      )}

                      <td className="px-2.5 py-2 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-0.5">
                          {onToggleWatchlist && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onToggleWatchlist(stock.ticker);
                              }}
                              aria-label={`Toggle ${stock.ticker} watchlist`}
                              title={watchlistSet?.has(stock.ticker) ? 'Remove from Watchlist' : 'Add to Watchlist'}
                              className={`p-1 rounded hover:bg-nv-canvas cursor-pointer ${
                                watchlistSet?.has(stock.ticker) ? 'text-nv-positive' : 'text-nv-ink-muted hover:text-nv-ink'
                              }`}
                            >
                              {watchlistSet?.has(stock.ticker) ? (
                                <BookmarkCheck className="w-3.5 h-3.5" />
                              ) : (
                                <Bookmark className="w-3.5 h-3.5" />
                              )}
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={(e) => handleCopyTicker(e, stock.ticker)}
                            aria-label={`Copy ${stock.ticker}`}
                            title="Copy NSE ticker"
                            className="p-1 rounded text-nv-ink-muted hover:text-nv-ink hover:bg-nv-canvas cursor-pointer"
                          >
                            {copiedTicker === stock.ticker ? (
                              <Check className="w-3.5 h-3.5 text-nv-positive" />
                            ) : (
                              <Copy className="w-3.5 h-3.5" />
                            )}
                          </button>
                          {onOpenPositionSizer && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                const sp = swingPullbackMap.get(stock.ticker)?.swingStopPrice;
                                onOpenPositionSizer(
                                  stock.ticker,
                                  subView === 'SWING_PULLBACK' ? sp : analysis.setup.stopLoss
                                );
                              }}
                              aria-label={`Size position for ${stock.ticker}`}
                              title="Calculate Position Size & Risk"
                              className="p-1 rounded text-nv-ink-muted hover:text-nv-accent hover:bg-nv-canvas cursor-pointer"
                            >
                              <Calculator className="w-3.5 h-3.5" />
                            </button>
                          )}
                          {onQuickChart && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onQuickChart(stock.ticker);
                              }}
                              aria-label={`Quick chart ${stock.ticker}`}
                              title="Slide-Over Quick Chart"
                              className="p-1 rounded text-nv-ink-muted hover:text-nv-info hover:bg-nv-canvas cursor-pointer"
                            >
                              <BarChart2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                          {onOpenChart && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onOpenChart(stock.ticker);
                              }}
                              aria-label={`Open ${stock.ticker} chart`}
                              title="Open in Supercharts Terminal"
                              className="p-1 rounded text-nv-ink-muted hover:text-nv-accent hover:bg-nv-canvas cursor-pointer"
                            >
                              <CandlestickChart className="w-3.5 h-3.5" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onInspectStock(stock.ticker);
                            }}
                            aria-label={`Inspect ${stock.ticker}`}
                            title="Inspect full stock dossier"
                            className="p-1 rounded text-nv-ink-muted hover:text-nv-ink hover:bg-nv-canvas cursor-pointer"
                          >
                            <Eye className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
