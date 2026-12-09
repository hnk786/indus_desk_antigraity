import React from 'react';
import {
  AlertTriangle,
  Building2,
  CalendarClock,
  CheckCircle2,
  ExternalLink,
  FileText,
  Scale,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import type { ManagementGuidanceRow, StockRecord } from '../types/market';
import type { ConcallTone, InstitutionalReport, UploadedPdfAttachment } from '../types/research';
import { formatInr, formatInrCr, formatSignedPct } from '../utils/analytics';
import { GradeBadge, QuadrantBadge, SectorBadge, SentimentBadge, SideBadge } from './ui/Badges';
import { ReportExhibits } from './ReportExhibits';
import { GuidanceDeliveryCard } from './ForwardIntel/GuidanceDeliveryCard';
import { CatalystConsensusStrip } from './ForwardIntel/CatalystConsensusStrip';
import { AccountingForensicsCard } from './Forensics/AccountingForensicsCard';
import { BfsiFundamentalsCard } from './Forensics/BfsiFundamentalsCard';
import { BfsiValuationWorkbench } from './Forensics/BfsiValuationWorkbench';
import { HistoricalValuationBandsCard } from './Forensics/HistoricalValuationBandsCard';
import { Shareholding4QCard } from './Forensics/Shareholding4QCard';
import { SotpWorkbench } from './Valuation/SotpWorkbench';
import { getConglomerateProfile } from '../data/conglomerateRegistry';

interface ReportRendererProps {
  report: InstitutionalReport;
  stock?: StockRecord;
  allStocks?: StockRecord[];
  uploadedPdfs?: UploadedPdfAttachment[];
  onInspectStock?: (ticker: string) => void;
  onUpdateStockGuidance?: (
    ticker: string,
    rows: ManagementGuidanceRow[],
    sourceLabel: string,
    parsedAtIst: string
  ) => void;
}

function formatOrNa(val: number | null | undefined, suffix = '%', decimals = 1, signed = false): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return 'N/A';
  const sign = signed && val > 0 ? '+' : '';
  return `${sign}${val.toFixed(decimals)}${suffix}`;
}

function toneBadgeClass(tone: ConcallTone): string {
  if (tone === 'POSITIVE') return 'bg-nv-positive/15 text-nv-positive border-nv-positive/35 print-positive';
  if (tone === 'CAUTIOUS') return 'bg-nv-negative/15 text-nv-negative border-nv-negative/35 print-negative';
  return 'bg-nv-accent/15 text-nv-accent border-nv-accent/35 print-amber';
}

function recBadgeClass(rec: string): string {
  if (rec.includes('BUY') || rec.includes('OVERWEIGHT') || rec.includes('ACCUMULATE')) {
    return 'bg-nv-positive/15 text-nv-positive border-nv-positive/40 print-positive';
  }
  if (rec.includes('UNDERPERFORM') || rec.includes('REDUCE') || rec.includes('UNDERWEIGHT') || rec.includes('CAUTIOUS')) {
    return 'bg-nv-negative/15 text-nv-negative border-nv-negative/40 print-negative';
  }
  return 'bg-nv-accent/15 text-nv-accent border-nv-accent/40 print-amber';
}

const SectionHeading: React.FC<{ num: number; title: string; subtitle?: string }> = ({
  num,
  title,
  subtitle,
}) => (
  <div className="flex flex-wrap items-baseline justify-between gap-2 pb-2 mb-3 border-b border-nv-border">
    <div className="flex items-center gap-2.5">
      <span className="num text-[11px] font-bold px-2 py-0.5 rounded bg-nv-accent/15 border border-nv-accent/35 text-nv-accent print-amber">
        SECTION {num}
      </span>
      <h2 className="text-sm sm:text-[15px] font-bold font-display text-nv-ink tracking-tight">
        {title}
      </h2>
    </div>
    {subtitle && <span className="text-[11px] text-nv-ink-subtle print-muted">{subtitle}</span>}
  </div>
);

export const ReportRenderer: React.FC<ReportRendererProps> = ({
  report,
  stock,
  allStocks = [],
  uploadedPdfs,
  onInspectStock,
  onUpdateStockGuidance,
}) => {
  const isDeepDive = report.reportStyle === 'deep_dive';
  const isStock = report.reportType === 'stock';
  const sk = report.stockKpis;
  const seck = report.sectorKpis;
  const forensic = stock?.forensicProfile;
  const isBfsi = Boolean(forensic?.isBfsi);

  return (
    <article className="report-sheet space-y-4" data-testid="institutional-report">
      {/* ====================================================================
          INSTITUTIONAL MASTHEAD & 4-CARD KPI BANNER
         ==================================================================== */}
      <section className="report-card bg-nv-surface border border-nv-border rounded-lg overflow-hidden">
        {/* Top Masthead Ribbon */}
        <div className="px-4 py-2.5 bg-nv-chrome border-b border-nv-border flex flex-wrap items-center justify-between gap-2 text-[11px]">
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="font-mono font-bold tracking-widest text-nv-accent print-amber uppercase">
              INDUS EQUITY DESK · INSTITUTIONAL RESEARCH
            </span>
            <span className="text-nv-border-strong">|</span>
            <span className="num text-nv-ink-2 font-medium">{report.reportId}</span>
            <span className="px-2 py-0.5 rounded text-[11px] font-mono font-semibold bg-nv-surface-2 border border-nv-border-strong text-nv-ink">
              {isDeepDive ? 'DEEP DIVE · 9-PAGE NOTE' : 'STANDARD · 2-PAGE TEAR SHEET'}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-3 text-nv-ink-muted print-muted">
            <span className="num">Date: {report.publishedDate}</span>
            <span>·</span>
            <span>{report.coverageHorizon}</span>
            <span>·</span>
            <span
              className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[11px] font-mono font-semibold ${
                report.sourceMode === 'GEMINI_GROUNDED'
                  ? 'bg-nv-positive/15 border-nv-positive/35 text-nv-positive print-positive'
                  : 'bg-sky-500/10 border-sky-500/30 text-nv-info'
              }`}
            >
              <Sparkles className="w-3 h-3" />
              {report.sourceMode === 'GEMINI_GROUNDED'
                ? report.modelUsed.includes('Google Search')
                  ? 'GEMINI + LIVE SEARCH'
                  : 'GEMINI FLASH SYNTHESIS'
                : 'DESK QUANT BASELINE'}
            </span>
          </div>
        </div>

        {/* Subject Title & Headline Thesis */}
        <div className="p-4 sm:p-5 space-y-4">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-xl sm:text-2xl font-bold font-display text-nv-ink tracking-tight">
                {report.subjectKey} — {report.subjectName}
              </h1>
              <SectorBadge sector={report.sector} />
            </div>
            <p className="text-[11px] text-nv-ink-subtle print-muted">{report.hierarchyBreadcrumb}</p>
            <p className="text-sm font-medium text-nv-ink leading-relaxed pt-1 border-l-2 border-nv-accent pl-3">
              {report.headlineThesis}
            </p>
            {(report.uploadedDocuments ?? []).length > 0 && (
              <div className="flex flex-wrap items-center gap-2 pt-1">
                {(report.uploadedDocuments ?? []).map((doc) => (
                  <span
                    key={doc.name}
                    className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded bg-nv-canvas border border-nv-border text-[11px] text-nv-ink-2"
                  >
                    <FileText className="w-3 h-3 text-nv-accent" />
                    <span>{doc.category}:</span>
                    <strong className="font-mono">{doc.name}</strong>
                  </span>
                ))}
              </div>
            )}
          </div>

          {/* 4-Card Institutional KPI Strip */}
          {isStock && sk ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
              {/* KPI 1: Sector Rank + V/G/M/VGM */}
              <div className="report-subcard bg-nv-canvas border border-nv-border rounded-lg p-3.5 flex flex-col justify-between">
                <div className="text-[11px] uppercase tracking-wider text-nv-ink-muted print-muted font-semibold">
                  Sector Rank & VGM Matrix
                </div>
                <div className="mt-1.5 flex items-baseline justify-between">
                  <div className="num text-lg font-bold text-nv-ink">
                    #{sk.sectorRank} <span className="text-xs font-normal text-nv-ink-subtle">of {sk.sectorTotal} in {report.sector}</span>
                  </div>
                  <span className="num text-xs font-semibold text-nv-accent print-amber">{sk.vgmScore}p</span>
                </div>
                <div className="mt-2 flex items-center gap-1.5 text-[11px] text-nv-ink-muted">
                  <span>V</span><GradeBadge grade={sk.vGrade} />
                  <span className="ml-0.5">G</span><GradeBadge grade={sk.gGrade} />
                  <span className="ml-0.5">M</span><GradeBadge grade={sk.mGrade} />
                  <span className="ml-1 font-semibold text-nv-ink">VGM</span><GradeBadge grade={sk.vgmGrade} emphasis />
                </div>
              </div>

              {/* KPI 2: Recommendation + Consistency Guard */}
              <div className="report-subcard bg-nv-canvas border border-nv-border rounded-lg p-3.5 flex flex-col justify-between">
                <div className="flex items-center justify-between gap-1">
                  <span className="text-[11px] uppercase tracking-wider text-nv-ink-muted print-muted font-semibold">
                    Desk Recommendation
                  </span>
                  {sk.ratingGuardApplied && (
                    <span className="inline-flex items-center gap-1 text-[11px] font-mono text-nv-accent print-amber">
                      <Scale className="w-3 h-3" />
                      GUARD
                    </span>
                  )}
                </div>
                <div className="mt-1.5">
                  <span className={`inline-block px-2 py-1 rounded border text-xs font-mono font-bold ${recBadgeClass(sk.recommendation)}`}>
                    {sk.recommendation}
                  </span>
                </div>
                <p className="text-[11px] text-nv-ink-muted print-muted mt-2 leading-snug">
                  {sk.ratingGuardNote}
                </p>
              </div>

              {/* KPI 3: CMP -> 12M Target & Upside */}
              <div className="report-subcard bg-nv-canvas border border-nv-border rounded-lg p-3.5 flex flex-col justify-between">
                <div className="text-[11px] uppercase tracking-wider text-nv-ink-muted print-muted font-semibold">
                  CMP → 12M Base Target
                </div>
                <div className="mt-1.5 flex items-baseline gap-2 flex-wrap">
                  <span className="num text-sm text-nv-ink-muted">{formatInr(sk.cmp)}</span>
                  <span className="text-nv-ink-subtle">→</span>
                  <span className="num text-lg font-bold text-nv-ink">{formatInr(sk.targetPrice12m, 0)}</span>
                </div>
                <div className="mt-1.5 flex items-center justify-between text-xs">
                  <span className={`num font-bold ${sk.upsidePct >= 0 ? 'text-nv-positive print-positive' : 'text-nv-negative print-negative'}`}>
                    {formatSignedPct(sk.upsidePct, 1)} Upside
                  </span>
                  <span className="num text-[11px] text-nv-ink-subtle print-muted">
                    Range {formatInr(sk.bearTarget, 0)}–{formatInr(sk.bullTarget, 0)}
                  </span>
                </div>
              </div>

              {/* KPI 4: Fair Value Anchors */}
              <div className="report-subcard bg-nv-canvas border border-nv-border rounded-lg p-3.5 flex flex-col justify-between">
                <div className="text-[11px] uppercase tracking-wider text-nv-ink-muted print-muted font-semibold">
                  Fair Value Anchors
                </div>
                <div className="mt-1.5 space-y-1 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="text-nv-ink-muted print-muted">DCF Intrinsic</span>
                    <span className="num font-semibold text-nv-ink">{formatInr(sk.dcfFairValue, 0)}</span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-nv-ink-muted print-muted">Relative Multiple</span>
                    <span className="num font-semibold text-nv-ink">{formatInr(sk.relativeFairValue, 0)}</span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-nv-ink-muted print-muted">Market Cap</span>
                    <span className="num font-semibold text-nv-accent print-amber">{formatInrCr(sk.marketCapCr)}</span>
                  </div>
                </div>
              </div>
            </div>
          ) : seck ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
              <div className="report-subcard bg-nv-canvas border border-nv-border rounded-lg p-3.5 flex flex-col justify-between">
                <div className="text-[11px] uppercase tracking-wider text-nv-ink-muted print-muted font-semibold">
                  Sector Rank & Composite
                </div>
                <div className="mt-1.5 flex items-baseline justify-between">
                  <span className="num text-xl font-bold text-nv-ink">
                    #{seck.sectorRank} <span className="text-xs font-normal text-nv-ink-subtle">/ {seck.totalSectors}</span>
                  </span>
                  <span className="num text-base font-bold text-nv-accent print-amber">{seck.compositeScore}/100</span>
                </div>
                <div className="mt-2 flex items-center justify-between">
                  <QuadrantBadge quadrant={seck.rrgQuadrant} />
                  <span className="num text-[11px] text-nv-ink-subtle">40% RS · 30% Br · 30% EPS</span>
                </div>
              </div>

              <div className="report-subcard bg-nv-canvas border border-nv-border rounded-lg p-3.5 flex flex-col justify-between">
                <div className="text-[11px] uppercase tracking-wider text-nv-ink-muted print-muted font-semibold">
                  Sector Stance & Fwd P/E
                </div>
                <div className="mt-1.5 flex items-center justify-between">
                  <span className={`px-2 py-0.5 rounded border text-xs font-mono font-bold ${recBadgeClass(seck.stance)}`}>
                    {seck.stance}
                  </span>
                  <span className="num text-lg font-bold text-nv-ink">{seck.fwdPe.toFixed(1)}x</span>
                </div>
                <div className="text-[11px] text-nv-ink-muted print-muted mt-2 num">
                  NIFTY 500 Desk Median: {seck.nifty500MedianPe.toFixed(1)}x Fwd P/E
                </div>
              </div>

              <div className="report-subcard bg-nv-canvas border border-nv-border rounded-lg p-3.5 flex flex-col justify-between">
                <div className="text-[11px] uppercase tracking-wider text-nv-ink-muted print-muted font-semibold">
                  60D EPS Revision Trend
                </div>
                <div className={`num text-xl font-bold mt-1.5 ${seck.epsRevision60dPct >= 0 ? 'text-nv-positive print-positive' : 'text-nv-negative print-negative'}`}>
                  {formatSignedPct(seck.epsRevision60dPct, 1)}
                </div>
                <div className="text-[11px] text-nv-ink-muted print-muted mt-2">
                  Consensus FY27E/FY28E street revision drift
                </div>
              </div>

              <div className="report-subcard bg-nv-canvas border border-nv-border rounded-lg p-3.5 flex flex-col justify-between">
                <div className="text-[11px] uppercase tracking-wider text-nv-ink-muted print-muted font-semibold">
                  1Y Relative Return vs NIFTY 500
                </div>
                <div className={`num text-xl font-bold mt-1.5 ${seck.relReturn1yPct >= 0 ? 'text-nv-positive print-positive' : 'text-nv-negative print-negative'}`}>
                  {formatSignedPct(seck.relReturn1yPct, 1)}
                </div>
                <div className="text-[11px] text-nv-ink-muted print-muted mt-2 num">
                  Breadth: {seck.above50DmaPct}% &gt; 50D · {seck.above200DmaPct}% &gt; 200D
                </div>
              </div>
            </div>
          ) : null}
        </div>
      </section>

      {/* ====================================================================
          SECTION 1: EXECUTIVE SUMMARY & 4-FACTOR EARNINGS REVISION SCORECARD
         ==================================================================== */}
      <section className="report-card print-section bg-nv-surface border border-nv-border rounded-lg p-4 sm:p-5">
        <SectionHeading
          num={1}
          title="Executive Summary & 4-Factor Earnings Revision Scorecard"
          subtitle="Core thesis, bull/bear balance & consensus revision telemetry"
        />
        <p className="text-xs sm:text-[13px] text-nv-ink-2 leading-relaxed mb-4">
          {report.section1.executiveSummary}
        </p>

        {/* Bull vs Bear Summary */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 mb-4">
          <div className="report-subcard bg-nv-canvas border border-nv-positive/30 rounded-lg p-3.5">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-nv-positive print-positive mb-2">
              <TrendingUp className="w-3.5 h-3.5" />
              <span>Bull Case Pillars</span>
            </div>
            <ul className="space-y-1.5 text-xs text-nv-ink-2">
              {(report.section1?.bullSummary ?? []).map((item, idx) => (
                <li key={idx} className="flex items-start gap-2">
                  <span className="text-nv-positive font-mono mt-0.5">+</span>
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </div>

          <div className="report-subcard bg-nv-canvas border border-nv-negative/30 rounded-lg p-3.5">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-nv-negative print-negative mb-2">
              <TrendingDown className="w-3.5 h-3.5" />
              <span>Bear Case & Downside Risks</span>
            </div>
            <ul className="space-y-1.5 text-xs text-nv-ink-2">
              {(report.section1?.bearSummary ?? []).map((item, idx) => (
                <li key={idx} className="flex items-start gap-2">
                  <span className="text-nv-negative font-mono mt-0.5">−</span>
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>

        {/* 4-Factor Earnings Revision Scorecard */}
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
          {(report.section1?.earningsRevisionScorecard ?? []).map((f) => (
            <div key={f.factor} className="report-subcard bg-nv-canvas border border-nv-border rounded-lg p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-nv-ink-muted print-muted">
                  {f.factor}
                </span>
                <div className="flex items-center gap-1.5">
                  <span className="num text-xs font-bold text-nv-ink">{f.score}/100</span>
                  <GradeBadge grade={f.grade} />
                </div>
              </div>
              <div className="mt-1.5 h-1.5 bg-nv-surface-2 rounded-full overflow-hidden">
                <div
                  className={`h-full rounded-full ${
                    f.score >= 70 ? 'bg-nv-positive' : f.score >= 45 ? 'bg-nv-accent' : 'bg-nv-negative'
                  }`}
                  style={{ width: `${f.score}%` }}
                />
              </div>
              <div className="num text-[11px] font-medium text-nv-accent print-amber mt-2">{f.metricLabel}</div>
              <p className="text-[11px] text-nv-ink-muted print-muted mt-1 leading-snug">{f.commentary}</p>
            </div>
          ))}
        </div>
      </section>

      {/* ====================================================================
          SECTION 2: VISUAL EXHIBITS
         ==================================================================== */}
      <section className="report-card print-section bg-nv-surface border border-nv-border rounded-lg p-4 sm:p-5">
        <SectionHeading
          num={2}
          title={isStock ? 'Institutional Visual Exhibits (9 Charts)' : 'Sector Visual Exhibits (3 Charts)'}
          subtitle="Dynamic Y-axis scaling · High-contrast SVG graphics"
        />
        <ReportExhibits report={report} />
      </section>

      {/* ====================================================================
          SECTION 3: FINANCIAL MODEL & TRACK RECORD
         ==================================================================== */}
      <section className="report-card print-section bg-nv-surface border border-nv-border rounded-lg p-4 sm:p-5 space-y-4">
        <SectionHeading
          num={3}
          title="Financial Model, Quarterly Surprises & Multi-Year Track Record"
          subtitle="Historical Actuals (FY23A–FY25A) & Institutional Projections (FY26E–FY28E)"
        />
        <p className="text-xs text-nv-ink-muted print-muted">{report.section3.modelCommentary}</p>

        {/* Annual P&L / BS / CF Summary */}
        <div className="overflow-x-auto border border-nv-border rounded-lg">
          <table className="w-full text-xs border-collapse">
            <thead>
              <tr className="bg-nv-canvas border-b border-nv-border text-[11px] uppercase tracking-wider text-nv-ink-muted">
                <th className="text-left px-3 py-2 font-medium">Financial Line (INR Cr)</th>
                {(report.section3?.annualModel ?? []).map((row) => (
                  <th
                    key={row.fy}
                    className={`text-right px-2.5 py-2 font-mono font-semibold whitespace-nowrap ${
                      row.isProjected ? 'text-nv-accent print-amber' : 'text-nv-ink-2'
                    }`}
                  >
                    {row.fy}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-nv-border/60">
              {[
                { label: 'Net Revenue', fn: (r: typeof report.section3.annualModel[0]) => r.revenueCr.toLocaleString('en-IN', { maximumFractionDigits: 0 }) },
                { label: 'EBITDA', fn: (r: typeof report.section3.annualModel[0]) => r.ebitdaCr.toLocaleString('en-IN', { maximumFractionDigits: 0 }) },
                { label: 'EBITDA Margin (%)', fn: (r: typeof report.section3.annualModel[0]) => `${r.ebitdaMarginPct.toFixed(1)}%` },
                { label: 'Adjusted PAT', fn: (r: typeof report.section3.annualModel[0]) => r.patCr.toLocaleString('en-IN', { maximumFractionDigits: 0 }) },
                { label: isStock ? 'Diluted EPS (INR)' : 'Sector EPS Index', fn: (r: typeof report.section3.annualModel[0]) => r.dilutedEps.toFixed(1) },
                { label: 'ROE (%)', fn: (r: typeof report.section3.annualModel[0]) => `${r.roePct.toFixed(1)}%` },
                { label: 'ROCE (%)', fn: (r: typeof report.section3.annualModel[0]) => `${r.rocePct.toFixed(1)}%` },
                { label: 'Operating Cash Flow (CFO)', fn: (r: typeof report.section3.annualModel[0]) => r.cfoCr.toLocaleString('en-IN', { maximumFractionDigits: 0 }) },
                { label: 'Free Cash Flow (FCF)', fn: (r: typeof report.section3.annualModel[0]) => r.fcfCr.toLocaleString('en-IN', { maximumFractionDigits: 0 }) },
                { label: 'Net Debt / (Cash)', fn: (r: typeof report.section3.annualModel[0]) => r.netDebtCr.toLocaleString('en-IN', { maximumFractionDigits: 0 }) },
              ].map((line) => (
                <tr key={line.label} className="hover:bg-nv-surface-hover/70">
                  <td className="px-3 py-1.5 text-nv-ink-2 font-medium whitespace-nowrap">{line.label}</td>
                  {(report.section3?.annualModel ?? []).map((row) => (
                    <td key={row.fy} className="num text-right px-2.5 py-1.5 text-nv-ink whitespace-nowrap">
                      {line.fn(row)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Quarterly Surprise + Multi-Year Track Record Split */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
          {/* Quarterly Surprise Table */}
          <div className="report-subcard bg-nv-canvas border border-nv-border rounded-lg overflow-hidden">
            <div className="px-3 py-2 border-b border-nv-border text-[11px] font-semibold uppercase tracking-wider text-nv-ink-muted print-muted">
              Trailing 4-Quarter EPS Surprise Table
            </div>
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr className="border-b border-nv-border text-[11px] uppercase text-nv-ink-subtle">
                  <th className="text-left px-3 py-1.5">Quarter</th>
                  <th className="text-right px-2 py-1.5">Est EPS</th>
                  <th className="text-right px-2 py-1.5">Act EPS</th>
                  <th className="text-right px-2 py-1.5">Surprise</th>
                  <th className="text-right px-3 py-1.5">OPM %</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-nv-border/60">
                {(report.section3?.quarterlySurprises ?? []).map((q) => (
                  <tr key={q.quarter}>
                    <td className="num px-3 py-1.5 text-nv-ink-2 font-medium">{q.quarter}</td>
                    <td className="num text-right px-2 py-1.5 text-nv-ink-muted">₹{q.estEps.toFixed(1)}</td>
                    <td className="num text-right px-2 py-1.5 font-semibold text-nv-ink">₹{q.actEps.toFixed(1)}</td>
                    <td className={`num text-right px-2 py-1.5 font-semibold ${q.surprisePct >= 0 ? 'text-nv-positive print-positive' : 'text-nv-negative print-negative'}`}>
                      {formatSignedPct(q.surprisePct, 1)}
                    </td>
                    <td className="num text-right px-3 py-1.5 text-nv-ink-2">{q.opmPct.toFixed(1)}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Multi-Year Track Record (Strict N/A Rendering) */}
          <div className="report-subcard bg-nv-canvas border border-nv-border rounded-lg overflow-hidden">
            <div className="px-3 py-2 border-b border-nv-border text-[11px] font-semibold uppercase tracking-wider text-nv-ink-muted print-muted">
              Multi-Year Compounding Track Record
            </div>
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr className="border-b border-nv-border text-[11px] uppercase text-nv-ink-subtle">
                  <th className="text-left px-3 py-1.5">Horizon</th>
                  <th className="text-right px-2 py-1.5">Sales CAGR</th>
                  <th className="text-right px-2 py-1.5">PAT CAGR</th>
                  <th className="text-right px-2 py-1.5">Avg ROE</th>
                  <th className="text-right px-2 py-1.5">Avg ROCE</th>
                  <th className="text-right px-3 py-1.5">CFO/PAT</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-nv-border/60">
                {(report.section3?.trackRecord ?? []).map((row) => (
                  <tr key={row.horizon}>
                    <td className="num px-3 py-1.5 font-semibold text-nv-accent print-amber">{row.horizon}</td>
                    <td className="num text-right px-2 py-1.5 text-nv-ink">{formatOrNa(row.salesCagrPct, '%')}</td>
                    <td className="num text-right px-2 py-1.5 text-nv-ink">{formatOrNa(row.patCagrPct, '%')}</td>
                    <td className="num text-right px-2 py-1.5 text-nv-ink-2">{formatOrNa(row.avgRoePct, '%')}</td>
                    <td className="num text-right px-2 py-1.5 text-nv-ink-2">{formatOrNa(row.avgRocePct, '%')}</td>
                    <td className="num text-right px-3 py-1.5 text-nv-ink-2">{formatOrNa(row.cfoToPatPct, '%')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      {/* ====================================================================
          DEEP DIVE SECTIONS 4 – 7
         ==================================================================== */}
      {isDeepDive && (
        <>
          {/* SECTION 4: 4Q CONCALL TONE SHIFT & CREDIT FORENSICS */}
          <section className="report-card print-section print-break-before bg-nv-surface border border-nv-border rounded-lg p-4 sm:p-5 space-y-4">
            <SectionHeading
              num={4}
              title="4Q Concall Tone Shift & Credit Forensics"
              subtitle="Management guidance evolution + CRISIL/ICRA/CARE balance-sheet audit"
            />
            <p className="text-xs text-nv-ink-2 leading-relaxed">{report.section4.toneSynthesis}</p>

            {/* Uploaded PDF Insights Banner if present */}
            {(report.section4?.pdfDocumentInsights ?? []).length > 0 && (
              <div className="report-subcard bg-nv-accent/10 border border-nv-accent/35 rounded-lg p-3.5 space-y-1.5">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-nv-accent print-amber">
                  <FileText className="w-3.5 h-3.5" />
                  <span>Extracted Insights from Uploaded PDF Documents</span>
                </div>
                <ul className="space-y-1 text-xs text-nv-ink">
                  {(report.section4?.pdfDocumentInsights ?? []).map((ins, i) => (
                    <li key={i}>• {ins}</li>
                  ))}
                </ul>
              </div>
            )}

            {/* 4Q Concall Evolution Grid */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {(report.section4?.concallToneShift ?? []).map((q) => (
                <div key={q.quarter} className="report-subcard bg-nv-canvas border border-nv-border rounded-lg p-3.5 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="num text-xs font-bold text-nv-ink">{q.quarter}</span>
                    <span className={`px-2 py-0.5 rounded border text-[11px] font-mono font-semibold ${toneBadgeClass(q.tone)}`}>
                      {q.tone}
                    </span>
                  </div>
                  <div className="space-y-1 text-xs text-nv-ink-2">
                    <p><strong className="text-nv-ink-muted">Guidance:</strong> {q.revenueGuidance}</p>
                    <p><strong className="text-nv-ink-muted">Margins:</strong> {q.marginCommentary}</p>
                    <p><strong className="text-nv-ink-muted">Capex/Demand:</strong> {q.capexAndDemand}</p>
                  </div>
                  <div className="text-[11px] text-nv-ink-subtle print-muted pt-1 border-t border-nv-border/60">
                    Source: {q.sourceNote}
                  </div>
                </div>
              ))}
            </div>

            {/* Structured AI Management Guidance & Capex Delivery Tracker (Stock Deep Dive) */}
            {report.reportType === 'stock' &&
              report.section4.managementGuidanceTracker &&
              report.section4.managementGuidanceTracker.length > 0 && (
                <GuidanceDeliveryCard
                  ticker={report.subjectKey}
                  rows={report.section4.managementGuidanceTracker}
                  preAttachedPdf={
                    uploadedPdfs && uploadedPdfs.length > 0
                      ? { name: uploadedPdfs[0].name, base64Data: uploadedPdfs[0].base64Data }
                      : undefined
                  }
                  onGuidanceUpdated={onUpdateStockGuidance}
                  variant="report"
                />
              )}

            {/* Consensus Estimates & Forward Catalyst Radar (Stock Deep Dive) */}
            {report.reportType === 'stock' &&
              report.section4.consensusSnapshot &&
              report.section4.forwardCatalysts &&
              report.section4.forwardCatalysts.length > 0 && (
                <CatalystConsensusStrip
                  ticker={report.subjectKey}
                  cmp={report.stockKpis?.cmp ?? 0}
                  consensus={report.section4.consensusSnapshot}
                  catalysts={report.section4.forwardCatalysts}
                />
              )}

            {/* Credit Rating Forensics Card */}
            <div className="report-subcard bg-nv-canvas border border-nv-border rounded-lg p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  {report.section4.creditForensics.promoterPledgePct > 20 ? (
                    <ShieldAlert className="w-4 h-4 text-nv-negative" />
                  ) : (
                    <ShieldCheck className="w-4 h-4 text-nv-positive" />
                  )}
                  <h3 className="text-xs font-bold uppercase tracking-wider text-nv-ink">
                    Credit Rating & Debt Forensics ({report.section4.creditForensics.agency})
                  </h3>
                </div>
                <span className="num px-2.5 py-0.5 rounded bg-nv-surface-2 border border-nv-border-strong text-xs font-bold text-nv-accent print-amber">
                  {report.section4.creditForensics.agency} {report.section4.creditForensics.rating} · {report.section4.creditForensics.outlook}
                </span>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <div className="bg-nv-surface border border-nv-border rounded p-2.5 report-subcard">
                  <div className="text-[11px] text-nv-ink-muted print-muted uppercase">Net Debt / EBITDA</div>
                  <div className="num text-sm font-bold text-nv-ink mt-0.5">
                    {report.section4.creditForensics.netDebtToEbitda.toFixed(2)}x
                  </div>
                </div>
                <div className="bg-nv-surface border border-nv-border rounded p-2.5 report-subcard">
                  <div className="text-[11px] text-nv-ink-muted print-muted uppercase">Interest Coverage</div>
                  <div className="num text-sm font-bold text-nv-positive print-positive mt-0.5">
                    {report.section4.creditForensics.interestCoverage.toFixed(1)}x
                  </div>
                </div>
                <div className="bg-nv-surface border border-nv-border rounded p-2.5 report-subcard">
                  <div className="text-[11px] text-nv-ink-muted print-muted uppercase">Promoter Pledge</div>
                  <div className={`num text-sm font-bold mt-0.5 ${report.section4.creditForensics.promoterPledgePct > 20 ? 'text-nv-negative print-negative' : 'text-nv-positive print-positive'}`}>
                    {report.section4.creditForensics.promoterPledgePct.toFixed(1)}%
                  </div>
                </div>
                <div className="bg-nv-surface border border-nv-border rounded p-2.5 report-subcard">
                  <div className="text-[11px] text-nv-ink-muted print-muted uppercase">Rating Outlook</div>
                  <div className="num text-sm font-bold text-nv-ink mt-0.5">
                    {report.section4.creditForensics.outlook}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs text-nv-ink-2">
                <p><strong className="text-nv-ink-muted">Liquidity Profile:</strong> {report.section4.creditForensics.liquiditySummary}</p>
                <p><strong className="text-nv-ink-muted">Governance / Covenant Watch:</strong> {report.section4.creditForensics.covenantWatch}</p>
              </div>
            </div>

            {/* Polymorphic Accounting Forensics OR BFSI Asset Quality Module */}
            {isStock && stock && forensic && (
              isBfsi && forensic.bfsiMetrics ? (
                <BfsiFundamentalsCard
                  ticker={stock.ticker}
                  companyName={stock.name}
                  metrics={forensic.bfsiMetrics}
                />
              ) : (
                <AccountingForensicsCard ticker={stock.ticker} profile={forensic} />
              )
            )}
          </section>

          {/* SECTION 5: VALUATION FRAMEWORK & STRICT PEER MATRIX */}
          <section className="report-card print-section bg-nv-surface border border-nv-border rounded-lg p-4 sm:p-5 space-y-4">
            <SectionHeading
              num={5}
              title={
                isBfsi
                  ? 'BFSI Valuation Anchor (P/B–RoE & Excess Return), 5Y Bands & Strict Peer Matrix'
                  : 'Valuation Framework, DCF Sensitivity, 5Y Bands & Strict Same-Sector Peer Matrix'
              }
              subtitle={
                isBfsi
                  ? `Polymorphic Banking Valuation · P/ABV & Residual Income · Strict NSE ${report.sector} Peers`
                  : `WACC ${report.section5.dcf.waccPct}% · Terminal Growth ${report.section5.dcf.terminalGrowthPct}% · Strict NSE ${report.sector} Peers`
              }
            />

            {/* Polymorphic BFSI Valuation Anchor (replaces FCFF DCF for BFSI stocks) */}
            {isStock && stock && isBfsi ? (
              <BfsiValuationWorkbench
                stock={stock}
                allStocks={allStocks.length > 0 ? allStocks : [stock]}
                onInspectPeer={onInspectStock}
              />
            ) : null}

            {/* 5-Year Historical Valuation Bands (±1σ / ±2σ Cone Chart) */}
            {isStock && stock && forensic && (
              <HistoricalValuationBandsCard ticker={stock.ticker} profile={forensic} />
            )}

            {/* DCF Output + WACC vs TGR Sensitivity Grid (non-BFSI only) */}
            {!isBfsi && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-3.5">
              <div className="lg:col-span-5 report-subcard bg-nv-canvas border border-nv-border rounded-lg p-3.5 space-y-2">
                <h3 className="text-[11px] font-semibold uppercase tracking-wider text-nv-ink-muted print-muted">
                  DCF Valuation Bridge (FCFF Model)
                </h3>
                <div className="divide-y divide-nv-border/60 text-xs">
                  {[
                    ['WACC / Cost of Equity', `${report.section5.dcf.waccPct.toFixed(1)}% / ${report.section5.dcf.costOfEquityPct.toFixed(1)}%`],
                    ['Terminal Growth Rate (g)', `${report.section5.dcf.terminalGrowthPct.toFixed(1)}%`],
                    ['PV of 5Y Explicit FCFF', formatInrCr(report.section5.dcf.explicitPvCr)],
                    ['PV of Terminal Value', formatInrCr(report.section5.dcf.terminalPvCr)],
                    ['Implied Enterprise Value', formatInrCr(report.section5.dcf.enterpriseValueCr)],
                    ['Less: Net Debt / (Add Cash)', formatInrCr(report.section5.dcf.netDebtCr)],
                    ['Implied Equity Value', formatInrCr(report.section5.dcf.equityValueCr)],
                    ['DCF Fair Value / Share', formatInr(report.section5.dcf.impliedFairValue, 0)],
                  ].map(([k, v], i) => (
                    <div key={k} className={`flex justify-between py-1.5 ${i === 7 ? 'font-bold text-nv-accent print-amber' : ''}`}>
                      <span className="text-nv-ink-muted print-muted">{k}</span>
                      <span className="num text-nv-ink">{v}</span>
                    </div>
                  ))}
                </div>
              </div>

              <div className="lg:col-span-7 report-subcard bg-nv-canvas border border-nv-border rounded-lg p-3.5 space-y-2 overflow-x-auto">
                <div className="flex items-center justify-between">
                  <h3 className="text-[11px] font-semibold uppercase tracking-wider text-nv-ink-muted print-muted">
                    WACC vs. Terminal Growth Sensitivity Matrix (INR / Share)
                  </h3>
                  <span className="num text-[11px] text-nv-ink-subtle">Base cell highlighted</span>
                </div>
                <table className="w-full text-xs border-collapse">
                  <thead>
                    <tr className="border-b border-nv-border text-[11px] text-nv-ink-muted">
                      <th className="text-left px-2 py-1.5 font-mono">WACC \ TGR</th>
                      {(report.section5?.dcf?.tgrSteps ?? []).map((t) => (
                        <th key={t} className="text-right px-2 py-1.5 font-mono">{t.toFixed(1)}%</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-nv-border/60">
                    {(report.section5?.dcf?.waccSteps ?? []).map((w, rIdx) => (
                      <tr key={w}>
                        <td className="num px-2 py-1.5 font-semibold text-nv-ink-muted">{w.toFixed(1)}%</td>
                        {(report.section5?.dcf?.sensitivityGrid?.[rIdx] ?? []).map((val, cIdx) => {
                          const isCenter = rIdx === 2 && cIdx === 2;
                          const cmpRef = sk?.cmp ?? val;
                          const isUp = val >= cmpRef;
                          return (
                            <td
                              key={`${rIdx}-${cIdx}`}
                              className={`num text-right px-2 py-1.5 ${
                                isCenter
                                  ? 'bg-nv-accent/20 text-nv-accent font-bold rounded print-amber'
                                  : isUp
                                  ? 'text-nv-positive print-positive'
                                  : 'text-nv-ink-2'
                              }`}
                            >
                              {formatInr(val, 0)}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
                <p className="text-[11px] text-nv-ink-muted print-muted pt-1">
                  {report.section5.relativeValuationSummary}
                </p>
              </div>
            </div>
            )}

            {/* Bear / Base / Bull Scenario Table */}
            <div className="overflow-x-auto border border-nv-border rounded-lg">
              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr className="bg-nv-canvas border-b border-nv-border text-[11px] uppercase text-nv-ink-muted">
                    <th className="text-left px-3 py-2">Scenario</th>
                    <th className="text-right px-2.5 py-2">Prob %</th>
                    <th className="text-right px-2.5 py-2">FY28E EPS</th>
                    <th className="text-right px-2.5 py-2">Exit Multiple</th>
                    <th className="text-right px-2.5 py-2">Target Price</th>
                    <th className="text-right px-2.5 py-2">Implied Return</th>
                    <th className="text-left px-3 py-2">Key Assumption Driver</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-nv-border/60">
                  {(report.section5?.scenarios ?? []).map((sc) => (
                    <tr key={sc.scenario} className={sc.scenario === 'Base' ? 'bg-nv-accent/5' : ''}>
                      <td className="px-3 py-2 font-semibold text-nv-ink">{sc.scenario}</td>
                      <td className="num text-right px-2.5 py-2 text-nv-ink-2">{sc.probabilityPct}%</td>
                      <td className="num text-right px-2.5 py-2 text-nv-ink-2">₹{sc.fy28eEps.toFixed(1)}</td>
                      <td className="num text-right px-2.5 py-2 text-nv-ink-2">{sc.exitMultiple.toFixed(1)}x</td>
                      <td className="num text-right px-2.5 py-2 font-bold text-nv-ink">{formatInr(sc.targetPrice, 0)}</td>
                      <td className={`num text-right px-2.5 py-2 font-semibold ${sc.impliedReturnPct >= 0 ? 'text-nv-positive print-positive' : 'text-nv-negative print-negative'}`}>
                        {formatSignedPct(sc.impliedReturnPct, 1)}
                      </td>
                      <td className="px-3 py-2 text-nv-ink-muted print-muted">{sc.keyDriver}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Sum-of-the-Parts (SOTP) Valuation & Segment Pure-Play Peers for Diversified / HoldCo Equities */}
            {isStock && stock && (report.section5?.isConglomerate || report.section5?.sotpModel || getConglomerateProfile(stock.ticker)) && (
              <div className="pt-1" data-testid="report-sotp-section">
                <SotpWorkbench
                  stock={stock}
                  allStocks={allStocks.length > 0 ? allStocks : [stock]}
                  initialModel={report.section5?.sotpModel ?? null}
                  mode="report"
                  onSelectStock={onInspectStock}
                />
              </div>
            )}

            {/* Strict Same-Sector Peer Comparison Table */}
            <div className="overflow-x-auto border border-nv-border rounded-lg">
              <div className="px-3 py-2 bg-nv-canvas border-b border-nv-border flex flex-wrap items-center justify-between gap-2 text-[11px]">
                <span className="font-semibold uppercase tracking-wider text-nv-ink-muted print-muted">
                  Strict Same-Sector Peer Comparison — NSE {report.sector}
                </span>
                <span className="num text-nv-positive print-positive">
                  {isStock && stock && (report.section5?.isConglomerate || getConglomerateProfile(stock.ticker))
                    ? 'Primary Sector Reference (Use Segment Pure-Play Peers Above for SOTP)'
                    : '100% Same-Sector Guarded'}
                </span>
              </div>
              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr className="bg-nv-chrome border-b border-nv-border text-[11px] uppercase text-nv-ink-muted">
                    <th className="text-left px-3 py-2">Ticker / Company</th>
                    <th className="text-right px-2 py-2">CMP</th>
                    <th className="text-right px-2 py-2">Mkt Cap</th>
                    <th className="text-center px-2 py-2">VGM</th>
                    <th className="text-right px-2 py-2">Fwd P/E</th>
                    <th className="text-right px-2 py-2">P/B</th>
                    <th className="text-right px-2 py-2">EV/EBITDA</th>
                    <th className="text-right px-2 py-2">OPM %</th>
                    <th className="text-right px-2 py-2">ROE %</th>
                    <th className="text-right px-3 py-2">3Y PAT</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-nv-border/60">
                  {(report.section5?.strictPeers ?? []).map((p) => (
                    <tr key={p.ticker} className={p.isSubject ? 'bg-nv-accent/10' : 'hover:bg-nv-surface-hover/60'}>
                      <td className="px-3 py-1.5">
                        <button
                          type="button"
                          onClick={() => onInspectStock?.(p.ticker)}
                          className="text-left font-mono font-semibold text-nv-ink hover:text-nv-accent cursor-pointer"
                        >
                          {p.ticker} {p.isSubject && <span className="text-[11px] text-nv-accent">★</span>}
                        </button>
                        <div className="text-[11px] text-nv-ink-subtle truncate max-w-[160px]">{p.industry}</div>
                      </td>
                      <td className="num text-right px-2 py-1.5 text-nv-ink">{formatInr(p.cmp)}</td>
                      <td className="num text-right px-2 py-1.5 text-nv-ink-2">{formatInrCr(p.marketCapCr)}</td>
                      <td className="text-center px-2 py-1.5"><GradeBadge grade={p.vgmGrade} emphasis={p.isSubject} /></td>
                      <td className="num text-right px-2 py-1.5 text-nv-ink-2">{p.fwdPe.toFixed(1)}x</td>
                      <td className="num text-right px-2 py-1.5 text-nv-ink-2">{p.pb.toFixed(2)}x</td>
                      <td className="num text-right px-2 py-1.5 text-nv-ink-2">{p.evEbitda.toFixed(1)}x</td>
                      <td className="num text-right px-2 py-1.5 text-nv-ink-2">{p.opmPct.toFixed(1)}%</td>
                      <td className="num text-right px-2 py-1.5 text-nv-ink-2">{p.roePct.toFixed(1)}%</td>
                      <td className="num text-right px-3 py-1.5 text-nv-positive print-positive">{formatSignedPct(p.patCagr3yPct, 1)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {/* SECTION 6: SMART MONEY & MACRO SENSITIVITY */}
          <section className="report-card print-section bg-nv-surface border border-nv-border rounded-lg p-4 sm:p-5 space-y-4">
            <SectionHeading
              num={6}
              title="Smart Money Positioning, 4Q Shareholding & Macro Sensitivity"
              subtitle={`FII/DII trend · 4M Net MF Change: ${report.section6.netMf4mChangeBps >= 0 ? '+' : ''}${report.section6.netMf4mChangeBps} bps`}
            />

            {isStock && stock && forensic && (
              <Shareholding4QCard ticker={stock.ticker} summary={forensic.shareholding4q} />
            )}

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
              {/* 4Q Shareholding Pattern */}
              <div className="report-subcard bg-nv-canvas border border-nv-border rounded-lg overflow-hidden">
                <div className="px-3 py-2 border-b border-nv-border text-[11px] font-semibold uppercase tracking-wider text-nv-ink-muted print-muted">
                  Quarterly Institutional Shareholding Trend (%)
                </div>
                <table className="w-full text-xs border-collapse">
                  <thead>
                    <tr className="border-b border-nv-border text-[11px] uppercase text-nv-ink-subtle">
                      <th className="text-left px-3 py-1.5">Quarter</th>
                      <th className="text-right px-2 py-1.5">Promoter</th>
                      <th className="text-right px-2 py-1.5">FII</th>
                      <th className="text-right px-2 py-1.5">DII</th>
                      <th className="text-right px-2 py-1.5">MF</th>
                      <th className="text-right px-3 py-1.5">Public</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-nv-border/60">
                    {(report.section6?.shareholdingTrend ?? []).map((row) => (
                      <tr key={row.quarter}>
                        <td className="num px-3 py-1.5 font-medium text-nv-ink-2">{row.quarter}</td>
                        <td className="num text-right px-2 py-1.5 text-nv-ink-2">{row.promoterPct.toFixed(1)}%</td>
                        <td className="num text-right px-2 py-1.5 text-nv-info">{row.fiiPct.toFixed(1)}%</td>
                        <td className="num text-right px-2 py-1.5 text-nv-positive print-positive">{row.diiPct.toFixed(1)}%</td>
                        <td className="num text-right px-2 py-1.5 text-nv-accent print-amber">{row.mfPct.toFixed(1)}%</td>
                        <td className="num text-right px-3 py-1.5 text-nv-ink-muted">{row.publicPct.toFixed(1)}%</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Top Mutual Funds Holding */}
              <div className="report-subcard bg-nv-canvas border border-nv-border rounded-lg overflow-hidden">
                <div className="px-3 py-2 border-b border-nv-border flex items-center justify-between text-[11px]">
                  <span className="font-semibold uppercase tracking-wider text-nv-ink-muted print-muted">
                    Top Indian Mutual Fund Holders
                  </span>
                  <span className={`num font-semibold ${report.section6.netMf4mChangeBps >= 0 ? 'text-nv-positive print-positive' : 'text-nv-negative print-negative'}`}>
                    4M Net: {report.section6.netMf4mChangeBps >= 0 ? '+' : ''}{report.section6.netMf4mChangeBps} bps
                  </span>
                </div>
                <table className="w-full text-xs border-collapse">
                  <thead>
                    <tr className="border-b border-nv-border text-[11px] uppercase text-nv-ink-subtle">
                      <th className="text-left px-3 py-1.5">Scheme / AMC</th>
                      <th className="text-right px-2 py-1.5">Weight %</th>
                      <th className="text-right px-3 py-1.5">4M Δ (bps)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-nv-border/60">
                    {(report.section6?.topMutualFunds ?? []).length === 0 ? (
                      <tr>
                        <td colSpan={3} className="px-3 py-4 text-center text-nv-ink-subtle">
                          No top-10 MF concentration disclosures above 0.5% threshold.
                        </td>
                      </tr>
                    ) : (
                      (report.section6?.topMutualFunds ?? []).map((mf) => (
                        <tr key={mf.schemeName}>
                          <td className="px-3 py-1.5">
                            <div className="text-nv-ink font-medium truncate max-w-[260px]">{mf.schemeName}</div>
                            <div className="text-[11px] text-nv-ink-subtle">{mf.amc}</div>
                          </td>
                          <td className="num text-right px-2 py-1.5 text-nv-ink">{mf.weightPct.toFixed(2)}%</td>
                          <td className={`num text-right px-3 py-1.5 font-semibold ${mf.change4mBps >= 0 ? 'text-nv-positive print-positive' : 'text-nv-negative print-negative'}`}>
                            {mf.change4mBps >= 0 ? '+' : ''}{mf.change4mBps}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Bulk/Block/Insider Deals + Macro Sensitivity */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-3.5">
              <div className="lg:col-span-5 report-subcard bg-nv-canvas border border-nv-border rounded-lg overflow-hidden">
                <div className="px-3 py-2 border-b border-nv-border text-[11px] font-semibold uppercase tracking-wider text-nv-ink-muted print-muted">
                  Recent Bulk, Block & Insider Activity
                </div>
                <div className="divide-y divide-nv-border/60">
                  {(report.section6?.recentDeals ?? []).length === 0 ? (
                    <div className="px-3 py-4 text-xs text-nv-ink-subtle text-center">No recent block/bulk prints recorded.</div>
                  ) : (
                    (report.section6?.recentDeals ?? []).map((d, idx) => (
                      <div key={idx} className="px-3 py-2 flex items-center justify-between gap-2 text-xs">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <SideBadge side={d.side} />
                            <span className="num text-[11px] text-nv-ink-muted">{d.dealType}</span>
                            <span className="num text-[11px] text-nv-ink-subtle">{d.date}</span>
                          </div>
                          <div className="text-nv-ink-2 truncate mt-0.5">{d.counterparty}</div>
                        </div>
                        <div className="text-right shrink-0">
                          <div className="num font-semibold text-nv-ink">{formatInrCr(d.valueCr)}</div>
                          <div className="num text-[11px] text-nv-ink-subtle">@{formatInr(d.price)}</div>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>

              <div className="lg:col-span-7 report-subcard bg-nv-canvas border border-nv-border rounded-lg overflow-hidden">
                <div className="px-3 py-2 border-b border-nv-border text-[11px] font-semibold uppercase tracking-wider text-nv-ink-muted print-muted">
                  Commodity, FX & Macro Margin Sensitivity ({report.sector})
                </div>
                <table className="w-full text-xs border-collapse">
                  <thead>
                    <tr className="border-b border-nv-border text-[11px] uppercase text-nv-ink-subtle">
                      <th className="text-left px-3 py-1.5">Macro Factor</th>
                      <th className="text-left px-2 py-1.5">Shock</th>
                      <th className="text-right px-2 py-1.5">EBITDA Impact</th>
                      <th className="text-left px-3 py-1.5">Transmission Mechanism</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-nv-border/60">
                    {(report.section6?.macroSensitivities ?? []).length === 0 ? (
                      <tr>
                        <td colSpan={4} className="px-3 py-4 text-center text-nv-ink-subtle">
                          Macro sensitivity matrix unavailable for this cached report. Click Force Refresh to regenerate.
                        </td>
                      </tr>
                    ) : (
                      (report.section6?.macroSensitivities ?? []).map((m) => (
                        <tr key={m.driver}>
                          <td className="px-3 py-1.5 font-medium text-nv-ink whitespace-nowrap">{m.driver}</td>
                          <td className="num px-2 py-1.5 text-nv-ink-muted whitespace-nowrap">{m.moveUnit}</td>
                          <td className={`num text-right px-2 py-1.5 font-semibold whitespace-nowrap ${m.ebitdaImpactBps >= 0 ? 'text-nv-positive print-positive' : 'text-nv-negative print-negative'}`}>
                            {m.ebitdaImpactBps >= 0 ? '+' : ''}{m.ebitdaImpactBps} bps
                          </td>
                          <td className="px-3 py-1.5 text-nv-ink-muted print-muted">{m.mechanism}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </section>

          {/* SECTION 7: TECHNICALS & 30D GROUNDED NEWS SENTIMENT */}
          <section className="report-card print-section bg-nv-surface border border-nv-border rounded-lg p-4 sm:p-5 space-y-4">
            <SectionHeading
              num={7}
              title="Technical Structure & 30D Grounded News Sentiment"
              subtitle="50/200 DMA, RSI, MACD, ADX, Floor Pivots & BSE/NSE High-Signal Wire"
            />

            {/* Technical Matrix */}
            <div className="grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-6 gap-2.5">
              {[
                ['50-DMA', formatInr(report.section7.technicals.dma50, 0)],
                ['200-DMA', formatInr(report.section7.technicals.dma200, 0)],
                ['RSI (14)', report.section7.technicals.rsi14.toFixed(1)],
                ['MACD / Sig', `${report.section7.technicals.macd.toFixed(1)} / ${report.section7.technicals.macdSignal.toFixed(1)}`],
                ['ADX (14)', report.section7.technicals.adx14.toFixed(1)],
                ['Trend Signal', report.section7.technicals.trendVerdict],
              ].map(([k, v]) => (
                <div key={k} className="report-subcard bg-nv-canvas border border-nv-border rounded-md p-2.5">
                  <div className="text-[11px] uppercase tracking-wider text-nv-ink-muted print-muted">{k}</div>
                  <div className="num text-xs sm:text-sm font-bold text-nv-ink mt-0.5 truncate">{v}</div>
                </div>
              ))}
            </div>

            {/* Floor Pivots Strip */}
            <div className="report-subcard bg-nv-canvas border border-nv-border rounded-lg px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-nv-ink-muted print-muted">
                Classic Floor Pivots
              </span>
              <div className="flex flex-wrap items-center gap-4 num">
                <span className="text-nv-positive print-positive">S2: {formatInr(report.section7.technicals.s2, 0)}</span>
                <span className="text-nv-positive print-positive">S1: {formatInr(report.section7.technicals.s1, 0)}</span>
                <span className="font-bold text-nv-accent print-amber">Pivot: {formatInr(report.section7.technicals.pivot, 0)}</span>
                <span className="text-nv-negative print-negative">R1: {formatInr(report.section7.technicals.r1, 0)}</span>
                <span className="text-nv-negative print-negative">R2: {formatInr(report.section7.technicals.r2, 0)}</span>
              </div>
            </div>

            {/* 30D High-Signal News Sentiment */}
            <div className="space-y-2">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-nv-ink-muted print-muted">
                30-Day High-Signal Filings & Tier-1 News Sentiment
              </div>
              <div className="divide-y divide-nv-border/70 border border-nv-border rounded-lg bg-nv-canvas report-subcard">
                {(report.section7?.newsSentiment30d ?? []).map((n, idx) => (
                  <div key={idx} className="p-3 space-y-1">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <SentimentBadge sentiment={n.sentiment} />
                        <span className="px-1.5 py-0.5 rounded bg-nv-surface-2 border border-nv-border-strong text-[11px] font-mono text-nv-ink-2">
                          {n.signalTier}
                        </span>
                        <span className="text-[11px] font-medium text-nv-ink-muted">{n.source}</span>
                      </div>
                      <span className="num text-[11px] text-nv-ink-subtle">{n.date}</span>
                    </div>
                    <div className="text-xs font-semibold text-nv-ink">{n.headline}</div>
                    <p className="text-xs text-nv-ink-muted print-muted">{n.impactNote}</p>
                  </div>
                ))}
              </div>
            </div>
          </section>
        </>
      )}

      {/* ====================================================================
          SECTION 8: INVESTMENT VERDICT & GROUNDED SOURCES (Standard + Deep Dive)
         ==================================================================== */}
      <section className="report-card print-section bg-nv-surface border border-nv-border rounded-lg p-4 sm:p-5 space-y-4">
        <SectionHeading
          num={8}
          title="Investment Verdict, Risk Matrix, Catalyst Watchlist & Grounded Sources"
          subtitle={report.section8.verdictHeadline}
        />

        {/* Buy vs Risk Matrix */}
        <div className="overflow-x-auto border border-nv-border rounded-lg">
          <table className="w-full text-xs border-collapse">
            <thead>
              <tr className="bg-nv-canvas border-b border-nv-border text-[11px] uppercase text-nv-ink-muted">
                <th className="text-left px-3 py-2">Side</th>
                <th className="text-left px-3 py-2">Thesis / Risk Factor</th>
                <th className="text-center px-2 py-2">Impact</th>
                <th className="text-center px-2 py-2">Likelihood</th>
                <th className="text-left px-3 py-2">Mitigant / Trigger</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-nv-border/60">
              {(report.section8?.buyVsRiskMatrix ?? []).map((row, idx) => (
                <tr key={idx}>
                  <td className="px-3 py-2 whitespace-nowrap">
                    <span
                      className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[11px] font-mono font-semibold ${
                        row.side === 'BUY THESIS'
                          ? 'bg-nv-positive/15 text-nv-positive border-nv-positive/35 print-positive'
                          : 'bg-nv-negative/15 text-nv-negative border-nv-negative/35 print-negative'
                      }`}
                    >
                      {row.side === 'BUY THESIS' ? <CheckCircle2 className="w-3 h-3" /> : <AlertTriangle className="w-3 h-3" />}
                      {row.side}
                    </span>
                  </td>
                  <td className="px-3 py-2 font-medium text-nv-ink">{row.factor}</td>
                  <td className="num text-center px-2 py-2 text-nv-ink-2">{row.impact}</td>
                  <td className="num text-center px-2 py-2 text-nv-ink-2">{row.likelihood}</td>
                  <td className="px-3 py-2 text-nv-ink-muted print-muted">{row.mitigantOrTrigger}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Timed Catalyst Watchlist */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          {(report.section8?.catalystWatchlist ?? []).map((c, idx) => (
            <div key={idx} className="report-subcard bg-nv-canvas border border-nv-border rounded-lg p-3 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1 num text-[11px] font-bold text-nv-accent print-amber">
                  <CalendarClock className="w-3.5 h-3.5" />
                  {c.window}
                </span>
                <span className="text-[11px] font-mono px-1.5 py-0.5 rounded bg-nv-surface-2 border border-nv-border-strong text-nv-ink-2">
                  {c.expectedImpact}
                </span>
              </div>
              <div className="text-xs font-semibold text-nv-ink">{c.catalyst}</div>
              <p className="text-[11px] text-nv-ink-muted print-muted leading-snug">{c.detail}</p>
            </div>
          ))}
        </div>

        {/* Clean Hyperlinked Grounded Sources */}
        <div className="report-subcard bg-nv-canvas border border-nv-border rounded-lg p-3.5 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-[11px] font-semibold uppercase tracking-wider text-nv-ink-muted print-muted">
              Grounded Sources & Institutional Filings
            </h3>
            <span className="text-[11px] font-mono text-nv-ink-subtle">{report.modelUsed}</span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
            {(report.section8?.groundedSources ?? []).map((src, idx) => (
              <div key={idx} className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded bg-nv-surface border border-nv-border/80 text-xs report-subcard">
                <div className="min-w-0">
                  <div className="text-nv-ink font-medium truncate">{src.title}</div>
                  <div className="text-[11px] text-nv-ink-subtle print-muted">
                    {src.category} · {src.publisher}
                  </div>
                </div>
                {src.url.startsWith('http') ? (
                  <a
                    href={src.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-[11px] font-mono text-nv-info hover:text-nv-info shrink-0"
                  >
                    <span>Source</span>
                    <ExternalLink className="w-3 h-3" />
                  </a>
                ) : (
                  <span className="inline-flex items-center gap-1 text-[11px] font-mono text-nv-accent shrink-0">
                    <Building2 className="w-3 h-3" />
                    Attached
                  </span>
                )}
              </div>
            ))}
          </div>
        </div>

        {/* Educational Non-SEBI-Registered Disclaimer Footer */}
        <footer className="pt-2 border-t border-nv-border text-[11px] text-nv-ink-subtle print-muted leading-relaxed">
          {report.section8.disclaimer}
        </footer>
      </section>
    </article>
  );
};
