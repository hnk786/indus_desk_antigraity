import React, { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  XCircle,
} from 'lucide-react';
import type { StockRecord } from '../../types/market';
import { formatInr } from '../../utils/analytics';
import type { StockStageAnalysis } from '../../utils/stageAnalysisEngine';

interface StageBreakoutCardProps {
  stock: StockRecord;
  analysis: StockStageAnalysis;
}

export const StageBreakoutCard: React.FC<StageBreakoutCardProps> = ({ stock, analysis }) => {
  const [showChecklist, setShowChecklist] = useState(false);

  const stageColor =
    analysis.stage === 'STAGE_2'
      ? 'text-nv-positive'
      : analysis.stage === 'STAGE_1B'
      ? 'text-nv-info'
      : analysis.stage === 'STAGE_3'
      ? 'text-nv-accent'
      : analysis.stage === 'STAGE_4'
      ? 'text-nv-negative'
      : 'text-nv-ink-muted';

  return (
    <section
      className="bg-nv-canvas border border-nv-border rounded-lg p-3.5 space-y-3"
      data-testid="drawer-stage-breakout-card"
    >
      {/* Header Row */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
          <span className="font-semibold text-nv-ink font-display">
            Stage 2+ &amp; Breakout Confluence
          </span>
          <span aria-hidden="true" className="text-nv-ink-subtle">·</span>
          <span className={`font-mono font-bold ${stageColor}`}>
            {analysis.stageShortBadge} ({analysis.stageLabel})
          </span>
          {analysis.rsBlueDot && (
            <>
              <span aria-hidden="true" className="text-nv-ink-subtle">·</span>
              <span className="font-mono font-semibold text-sky-500">
                RS● Leadership Ahead of Price
              </span>
            </>
          )}
          {analysis.exhaustionWarning && (
            <>
              <span aria-hidden="true" className="text-nv-ink-subtle">·</span>
              <span className="inline-flex items-center gap-1 font-mono font-semibold text-nv-accent">
                <AlertTriangle className="w-3 h-3" />
                S2 Exhaustion Watch
              </span>
            </>
          )}
        </div>

        <button
          type="button"
          onClick={() => setShowChecklist((v) => !v)}
          aria-expanded={showChecklist}
          data-testid="drawer-toggle-stage-checklist"
          className="inline-flex items-center gap-1 text-[11px] font-mono text-nv-ink-muted hover:text-nv-ink cursor-pointer whitespace-nowrap"
        >
          <span>
            8-Pt Test: <strong className="text-nv-ink">{analysis.checklistPassed}/8</strong>
          </span>
          {showChecklist ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
        </button>
      </div>

      {/* 4 Core Quant Metrics Grid */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2 border-t border-nv-border/70 text-[11px]">
        <div>
          <div className="text-nv-ink-subtle">RS Rating / Mansfield</div>
          <div className="num font-mono text-sm font-bold text-nv-ink mt-0.5">
            {analysis.rsRating}
            <span className="text-[11px] font-normal text-nv-ink-muted">
              /99 · MRS {analysis.mansfieldRs >= 0 ? '+' : ''}
              {analysis.mansfieldRs}
            </span>
          </div>
        </div>

        <div>
          <div className="text-nv-ink-subtle">Inst. Sponsorship</div>
          <div
            className={`num font-mono text-sm font-bold mt-0.5 ${
              analysis.institutional.isInstitutionalClean
                ? 'text-nv-positive'
                : !analysis.institutional.cleanForensics
                ? 'text-nv-negative'
                : 'text-nv-ink'
            }`}
          >
            {analysis.institutional.score}/4{' '}
            <span className="text-[11px] font-normal text-nv-ink-muted">
              {analysis.institutional.summaryTag}
            </span>
          </div>
        </div>

        <div>
          <div className="text-nv-ink-subtle">55D Pivot / VCP Tight</div>
          <div className="num font-mono text-sm font-bold text-nv-ink mt-0.5">
            {formatInr(analysis.pivot55d)}{' '}
            <span
              className={`text-[11px] font-semibold ${
                analysis.breakoutStatus === 'CONFIRMED'
                  ? 'text-nv-positive'
                  : analysis.breakoutStatus === 'PENDING'
                  ? 'text-nv-info'
                  : 'text-nv-ink-muted'
              }`}
            >
              ({analysis.distFromPivot55dPct >= 0 ? '+' : ''}
              {analysis.distFromPivot55dPct}%)
            </span>
          </div>
        </div>

        <div>
          <div className="text-nv-ink-subtle">B/O Quality · 150-DMA</div>
          <div className="num font-mono text-sm font-bold text-nv-ink mt-0.5">
            {analysis.breakoutQualityScore}
            <span className="text-[11px] font-normal text-nv-ink-muted">
              /100 · {analysis.distFrom150DmaPct >= 0 ? '+' : ''}
              {analysis.distFrom150DmaPct}%
            </span>
          </div>
        </div>
      </div>

      {/* Institutional Sponsorship 4-Point Strip + Actionable Setup Levels */}
      <div className="pt-2 border-t border-nv-border/70 flex flex-wrap items-center justify-between gap-2 text-[11px]">
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-nv-ink-muted">
          <span className={analysis.institutional.vgmApproved ? 'text-nv-positive' : 'text-nv-ink-subtle'}>
            {analysis.institutional.vgmApproved ? '✓' : '✕'} VGM {stock.vgmGrade}
          </span>
          <span aria-hidden="true">·</span>
          <span className={analysis.institutional.smartMoneyBuy ? 'text-nv-positive' : 'text-nv-ink-subtle'}>
            {analysis.institutional.smartMoneyBuy ? '✓' : '✕'} MF/KMP Buying
          </span>
          <span aria-hidden="true">·</span>
          <span
            className={
              analysis.institutional.cleanForensics ? 'text-nv-positive' : 'text-nv-negative font-semibold'
            }
          >
            {analysis.institutional.cleanForensics ? '✓' : '✕'} Forensics Clean
          </span>
          <span aria-hidden="true">·</span>
          <span className={analysis.institutional.sectorTailwind ? 'text-nv-positive' : 'text-nv-ink-subtle'}>
            {analysis.institutional.sectorTailwind ? '✓' : '✕'} Sector RRG
          </span>
        </div>

        <div className="num font-mono text-[11px] text-nv-ink-2">
          Trigger <strong className="text-nv-ink">{formatInr(analysis.setup.triggerPrice)}</strong> · SL{' '}
          <strong className="text-nv-negative">{formatInr(analysis.setup.stopLoss)}</strong> (
          {analysis.setup.riskPct}%) · 2R{' '}
          <strong className="text-nv-positive">{formatInr(analysis.setup.target2R)}</strong>
          {analysis.setup.pattern ? ` · ${analysis.setup.pattern}` : ''}
        </div>
      </div>

      {/* Expandable 8-Point Weinstein / Minervini Checklist */}
      {showChecklist && (
        <div className="pt-2.5 border-t border-nv-border grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-[11px]">
          {analysis.checklist.map((item) => (
            <div key={item.id} className="flex items-center justify-between gap-2 py-0.5">
              <span className="inline-flex items-center gap-1.5 text-nv-ink-2 min-w-0 truncate">
                {item.passed ? (
                  <CheckCircle2 className="w-3.5 h-3.5 text-nv-positive shrink-0" />
                ) : (
                  <XCircle className="w-3.5 h-3.5 text-nv-negative shrink-0" />
                )}
                <span className="truncate">{item.label}</span>
              </span>
              <span className="num font-mono text-[10.5px] text-nv-ink-subtle shrink-0">
                {item.detail}
              </span>
            </div>
          ))}
        </div>
      )}
    </section>
  );
};
