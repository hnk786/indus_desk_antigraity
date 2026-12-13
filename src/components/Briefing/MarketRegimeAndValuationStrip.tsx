import React, { useEffect, useMemo, useState } from 'react';
import { ArrowUpRight, ChevronDown, ChevronUp } from 'lucide-react';
import {
  CartesianGrid,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type {
  MarketStageStructureSummary,
  NiftyValuationSnapshot,
} from '../../utils/stageAnalysisEngine';
import type { FiiDiiSession, StockRecord } from '../../types/market';
import {
  computeDerivativesPositioningPulse,
  computeMarketBreadthInternals,
  type NseOptionChainPulse,
} from '../../../server/engines/breadthAndDerivativesEngine';

const HISTORICAL_NIFTY_PE_25Y_SERIES = [
  { year: '2000', pe: 28.5, note: 'Dot-com peak' },
  { year: '2002', pe: 14.2, note: 'Post-tech trough' },
  { year: '2004', pe: 15.8, note: 'Early bull run' },
  { year: '2006', pe: 20.4, note: 'Mid-cycle expansion' },
  { year: '2008', pe: 28.3, note: 'GFC peak (Jan 08)' },
  { year: '2009', pe: 11.4, note: 'GFC bottom (Mar 09)' },
  { year: '2011', pe: 18.6, note: 'Euro/Rate tightening' },
  { year: '2013', pe: 16.9, note: 'Taper tantrum low' },
  { year: '2015', pe: 22.8, note: 'Oil collapse rally' },
  { year: '2018', pe: 28.7, note: 'IL&FS peak' },
  { year: '2020', pe: 17.8, note: 'COVID crash (Mar 20)' },
  { year: '2021', pe: 41.8, note: 'Consolidated switch' },
  { year: '2023', pe: 22.1, note: 'Earnings catch-up' },
  { year: '2025', pe: 21.9, note: 'Consolidation zone' },
];

const HISTORICAL_NIFTY_PE_UNDER_16_STUDY = [
  { date: '18 May 2004', peAtCross: 12.1, niftyLevel: 1422, fwd1yPct: '+41%', fwd3yPct: '+186%', note: '2004 election bottom' },
  { date: '27 Oct 2008', peAtCross: 10.68, niftyLevel: 2524, fwd1yPct: '+91%', fwd3yPct: '+109%', note: '25Y all-time low PE (GFC)' },
  { date: '28 Aug 2013', peAtCross: 15.6, niftyLevel: 5285, fwd1yPct: '+50%', fwd3yPct: '+63%', note: 'Taper tantrum INR low' },
  { date: '23 Mar 2020', peAtCross: 17.15, niftyLevel: 7610, fwd1yPct: '+94%', fwd3yPct: '+125%', note: 'COVID pandemic crash low' },
];

interface MarketRegimeAndValuationStripProps {
  structure: MarketStageStructureSummary;
  valuation: NiftyValuationSnapshot;
  stocks?: StockRecord[];
  fiiDiiFlows?: FiiDiiSession[];
  onOpenStageScanner: () => void;
}

const POSTURE_TEXT_STYLE: Record<MarketStageStructureSummary['exposurePosture'], string> = {
  AGGRESSIVE: 'text-nv-positive',
  SELECTIVE: 'text-nv-accent',
  DEFENSIVE: 'text-orange-600 dark:text-orange-400',
  'RISK-OFF': 'text-nv-negative',
};

const ZONE_TEXT_STYLE: Record<NiftyValuationSnapshot['zone'], string> = {
  CHEAP: 'text-nv-positive',
  FAIR: 'text-nv-info',
  STRETCHED: 'text-nv-accent',
  EXPENSIVE: 'text-nv-negative',
};

export const MarketRegimeAndValuationStrip: React.FC<MarketRegimeAndValuationStripProps> = ({
  structure,
  valuation,
  stocks = [],
  fiiDiiFlows = [],
  onOpenStageScanner,
}) => {
  const breadthInternals = useMemo(
    () => (stocks.length > 0 ? computeMarketBreadthInternals(stocks) : null),
    [stocks]
  );
  const derivPulse = useMemo(
    () => (fiiDiiFlows.length > 0 ? computeDerivativesPositioningPulse(fiiDiiFlows) : null),
    [fiiDiiFlows]
  );
  const [showPeStudy, setShowPeStudy] = useState(false);
  const [peStudyMode, setPeStudyMode] = useState<'OVER28' | 'UNDER16'>('OVER28');
  const [optionChain, setOptionChain] = useState<{
    nifty: NseOptionChainPulse | null;
    bankNifty: NseOptionChainPulse | null;
  }>({ nifty: null, bankNifty: null });

  useEffect(() => {
    const ctrl = new AbortController();
    void fetch('/api/market-breadth', { signal: ctrl.signal })
      .then(async (r) =>
        r.ok
          ? ((await r.json()) as {
              optionChain?: {
                nifty?: NseOptionChainPulse | null;
                bankNifty?: NseOptionChainPulse | null;
              };
            })
          : null
      )
      .then((json) => {
        if (json?.optionChain) {
          setOptionChain({
            nifty: json.optionChain.nifty ?? null,
            bankNifty: json.optionChain.bankNifty ?? null,
          });
        }
      })
      .catch(() => {});
    return () => ctrl.abort();
  }, []);

  // Position of current PE along 10.68x -> 42.00x historical track
  const peMarkerPct = Math.max(
    2,
    Math.min(
      98,
      ((valuation.liveNiftyPe - valuation.min25yPe) /
        Math.max(1, valuation.max25yPe - valuation.min25yPe)) *
        100
    )
  );
  const median25yMarkerPct =
    ((valuation.median25yPe - valuation.min25yPe) /
      Math.max(1, valuation.max25yPe - valuation.min25yPe)) *
    100;
  const consolidatedMarkerPct =
    ((valuation.post2021ConsolidatedMedianPe - valuation.min25yPe) /
      Math.max(1, valuation.max25yPe - valuation.min25yPe)) *
    100;

  return (
    <section
      aria-label="Market Stage Structure and Nifty Valuation"
      className="grid grid-cols-1 xl:grid-cols-12 gap-3.5"
      data-testid="market-regime-valuation-strip"
    >
      {/* LEFT 6 COLS: Market Stage 1-4 Structure & Regime Compass */}
      <div className="xl:col-span-6 bg-nv-surface border border-nv-border rounded-lg p-4 flex flex-col justify-between gap-3">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-[13px] font-semibold text-nv-ink font-display">
              Market Stage Structure &amp; Regime Compass
            </h2>
            <p className="text-[11px] text-nv-ink-muted mt-0.5">
              Weinstein Stage 1–4 across {structure.total} NSE equities · Exposure:{' '}
              <span className={`font-mono font-semibold ${POSTURE_TEXT_STYLE[structure.exposurePosture]}`}>
                {structure.exposurePosture}
              </span>
            </p>
          </div>
          <button
            type="button"
            onClick={onOpenStageScanner}
            data-testid="briefing-open-stage-scanner-btn"
            className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-nv-accent hover:bg-nv-accent/10 border border-nv-border hover:border-nv-accent/40 rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <span>Stage 2+ Scanner</span>
            <ArrowUpRight className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Stacked Proportional Stage Bar */}
        <div className="space-y-1.5">
          <div
            className="h-2.5 w-full rounded-sm overflow-hidden flex bg-nv-surface-2"
            role="img"
            aria-label={`Stage 2 ${structure.stage2Pct}%, Stage 1B ${structure.stage1bPct}%, Stage 1 ${structure.stage1Pct}%, Stage 3 ${structure.stage3Pct}%, Stage 4 ${structure.stage4Pct}%`}
          >
            <div
              className="h-full bg-nv-positive"
              style={{ width: `${structure.stage2Pct}%` }}
              title={`Stage 2 Advancing: ${structure.stage2Count} (${structure.stage2Pct}%)`}
            />
            <div
              className="h-full bg-sky-500"
              style={{ width: `${structure.stage1bPct}%` }}
              title={`Stage 1B Coiling: ${structure.stage1bCount} (${structure.stage1bPct}%)`}
            />
            <div
              className="h-full bg-slate-400/70"
              style={{ width: `${structure.stage1Pct}%` }}
              title={`Stage 1 Basing: ${structure.stage1Count} (${structure.stage1Pct}%)`}
            />
            <div
              className="h-full bg-nv-accent"
              style={{ width: `${structure.stage3Pct}%` }}
              title={`Stage 3 Topping: ${structure.stage3Count} (${structure.stage3Pct}%)`}
            />
            <div
              className="h-full bg-nv-negative"
              style={{ width: `${structure.stage4Pct}%` }}
              title={`Stage 4 Declining: ${structure.stage4Count} (${structure.stage4Pct}%)`}
            />
          </div>

          <div className="grid grid-cols-5 gap-2 pt-1 text-[11px]">
            <div>
              <div className="text-nv-ink-muted truncate">S2 Advancing</div>
              <div className="num font-mono font-bold text-nv-positive">
                {structure.stage2Count}{' '}
                <span className="font-normal text-nv-ink-subtle">({structure.stage2Pct}%)</span>
              </div>
            </div>
            <div>
              <div className="text-nv-ink-muted truncate">S1B Coiling</div>
              <div className="num font-mono font-bold text-nv-info">
                {structure.stage1bCount}{' '}
                <span className="font-normal text-nv-ink-subtle">({structure.stage1bPct}%)</span>
              </div>
            </div>
            <div>
              <div className="text-nv-ink-muted truncate">S1 Basing</div>
              <div className="num font-mono font-bold text-nv-ink-2">
                {structure.stage1Count}{' '}
                <span className="font-normal text-nv-ink-subtle">({structure.stage1Pct}%)</span>
              </div>
            </div>
            <div>
              <div className="text-nv-ink-muted truncate">S3 Topping</div>
              <div className="num font-mono font-bold text-nv-accent">
                {structure.stage3Count}{' '}
                <span className="font-normal text-nv-ink-subtle">({structure.stage3Pct}%)</span>
              </div>
            </div>
            <div>
              <div className="text-nv-ink-muted truncate">S4 Declining</div>
              <div className="num font-mono font-bold text-nv-negative">
                {structure.stage4Count}{' '}
                <span className="font-normal text-nv-ink-subtle">({structure.stage4Pct}%)</span>
              </div>
            </div>
          </div>
        </div>

        {/* Clean Unboxed Telemetry Row */}
        {breadthInternals && (
          <div className="pt-2 border-t border-nv-border/80 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[11px]">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-nv-ink-muted">
              <span>
                Regime: <strong className="text-nv-ink font-mono">{breadthInternals.regime}</strong>
              </span>
              <span className="num">
                &gt;50DMA: <strong className="text-nv-ink">{breadthInternals.above50DmaPct}%</strong>
              </span>
              <span className="num">
                &gt;200DMA: <strong className="text-nv-ink">{breadthInternals.above200DmaPct}%</strong>
              </span>
              <span className="num">
                52W H/L: <strong className="text-nv-positive">{breadthInternals.near52wHighCount}</strong> /{' '}
                <strong className="text-nv-negative">{breadthInternals.near52wLowCount}</strong>
              </span>
              <span className="num">
                A/D: <strong className="text-nv-ink">{breadthInternals.adRatio}</strong>
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {optionChain.nifty && optionChain.nifty.pcrOi !== null && (
                <span
                  data-testid="nifty-pcr-pill"
                  className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-nv-surface-2 border border-nv-border text-nv-ink-2 num"
                  title="Live NSE Nifty Option Chain PCR (OI) & Max Pain"
                >
                  NIFTY PCR: {optionChain.nifty.pcrOi.toFixed(2)}
                  {optionChain.nifty.maxPainStrike !== null
                    ? ` · MP ${optionChain.nifty.maxPainStrike}`
                    : ''}
                </span>
              )}
              {optionChain.bankNifty && optionChain.bankNifty.pcrOi !== null && (
                <span
                  data-testid="banknifty-pcr-pill"
                  className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-nv-surface-2 border border-nv-border text-nv-ink-2 num"
                  title="Live NSE Bank Nifty Option Chain PCR (OI) & Max Pain"
                >
                  BNF PCR: {optionChain.bankNifty.pcrOi.toFixed(2)}
                  {optionChain.bankNifty.maxPainStrike !== null
                    ? ` · MP ${optionChain.bankNifty.maxPainStrike}`
                    : ''}
                </span>
              )}
              {derivPulse && (
                <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-nv-surface-2 border border-nv-border text-nv-ink-2">
                  FII Deriv: {derivPulse.stance} ({derivPulse.fiiIndexFutCr >= 0 ? '+' : ''}{derivPulse.fiiIndexFutCr} Cr)
                </span>
              )}
            </div>
          </div>
        )}
        <div className="pt-2.5 border-t border-nv-border/80 flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 text-[11px]">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-nv-ink-muted">
            <span>
              Maturity:{' '}
              <strong className="num font-mono text-nv-ink">
                ES2 {structure.es2Count}
              </strong>{' '}
              · MS2 {structure.ms2Count} · LS2 {structure.ls2Count}
            </span>
            <span aria-hidden="true">·</span>
            <span>
              Inst. Clean S2:{' '}
              <strong className="num font-mono text-nv-positive">
                {structure.institutionalCleanStage2Count}
              </strong>
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-nv-ink-muted">
            <span>
              55D Breakouts:{' '}
              <strong className="num font-mono text-nv-positive">
                {structure.confirmedBreakoutCount} Conf
              </strong>{' '}
              / <strong className="num font-mono text-nv-info">{structure.pendingBreakoutCount} Pend</strong>
            </span>
            <span aria-hidden="true">·</span>
            <span>
              52W H/L:{' '}
              <strong className="num font-mono text-nv-ink">
                {structure.near52wHighCount}/{structure.near52wLowCount}
              </strong>
            </span>
          </div>
        </div>

        <p className="text-[11px] text-nv-ink-subtle leading-snug">
          {structure.exposureGuidance}
        </p>
      </div>

      {/* RIGHT 6 COLS: Nifty 50 Valuation Thermometer & Broad Market Froth */}
      <div className="xl:col-span-6 bg-nv-surface border border-nv-border rounded-lg p-4 flex flex-col justify-between gap-3">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-[13px] font-semibold text-nv-ink font-display">
              Nifty 50 Valuation &amp; Broad Market Froth Thermometer
            </h2>
            <p className="text-[11px] text-nv-ink-muted mt-0.5">
              Live constituent-weighted PE vs. 25Y ({valuation.min25yPe}x–{valuation.max25yPe}x) ·{' '}
              <span className={`font-mono font-semibold ${ZONE_TEXT_STYLE[valuation.zone]}`}>
                {valuation.zone} ZONE
              </span>
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowPeStudy((v) => !v)}
            data-testid="toggle-pe-study-btn"
            aria-expanded={showPeStudy}
            className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-nv-ink-2 hover:text-nv-ink border border-nv-border rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <span>PE &gt; 28 Study</span>
            {showPeStudy ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
          </button>
        </div>

        {/* Core PE Readout & Thermometer Track */}
        <div className="space-y-2">
          <div className="flex flex-wrap items-baseline justify-between gap-3">
            <div className="flex items-baseline gap-2.5">
              <span className="num font-mono text-xl font-bold text-nv-ink">
                {valuation.liveNiftyPe.toFixed(2)}x
              </span>
              <span className="text-[11px] text-nv-ink-muted">
                Higher than <strong className="num font-mono text-nv-ink">{valuation.historicalPercentile}%</strong> of days since 2000
              </span>
            </div>
            <div className="num font-mono text-[11px] text-nv-ink-muted">
              25Y Med {valuation.median25yPe}x · Post-2021 Consol. {valuation.post2021ConsolidatedMedianPe}x
            </div>
          </div>

          <div className="relative pt-2 pb-1">
            <div className="h-2.5 w-full rounded-sm overflow-hidden flex">
              <div className="h-full bg-nv-positive/75" style={{ width: '25%' }} title="Cheap (<18.5x)" />
              <div className="h-full bg-sky-500/65" style={{ width: '16%' }} title="Fair (18.5x–23.5x)" />
              <div className="h-full bg-nv-accent/75" style={{ width: '12%' }} title="Stretched (23.5x–27x)" />
              <div className="h-full bg-nv-negative/75" style={{ width: '47%' }} title="Expensive (>27x)" />
            </div>
            {/* 25Y Median Tick */}
            <div
              className="absolute top-1.5 bottom-0.5 w-px bg-nv-ink/60"
              style={{ left: `${median25yMarkerPct}%` }}
              title={`25Y Median: ${valuation.median25yPe}x`}
            />
            {/* Post-2021 Consolidated Median Tick */}
            <div
              className="absolute top-1.5 bottom-0.5 w-px bg-nv-info"
              style={{ left: `${consolidatedMarkerPct}%` }}
              title={`Post-2021 Consolidated Median: ${valuation.post2021ConsolidatedMedianPe}x`}
            />
            {/* Live PE Marker */}
            <div
              className="absolute top-0.5 w-2.5 h-4 -ml-1.25 rounded-xs bg-nv-ink border border-nv-surface shadow-xs"
              style={{ left: `${peMarkerPct}%` }}
              title={`Live Nifty 50 PE: ${valuation.liveNiftyPe.toFixed(2)}x`}
            />
          </div>
          <div className="flex items-center justify-between text-[10px] font-mono text-nv-ink-subtle">
            <span>10.7x Deep Value</span>
            <span>20.9x 25Y Med</span>
            <span>28x Caution</span>
            <span>42.0x Peak</span>
          </div>
        </div>

        {/* Broad Market Froth & Equity-vs-Bond BEER Ratio */}
        <div className="pt-2.5 border-t border-nv-border/80 grid grid-cols-2 sm:grid-cols-4 gap-3 text-[11px]">
          <div>
            <div className="text-nv-ink-subtle">Midcap Med PE</div>
            <div className="num font-mono font-bold text-nv-ink whitespace-nowrap">
              {valuation.midcapMedianPe.toFixed(1)}x{' '}
              <span className={valuation.frothSpreadPct > 25 ? 'text-nv-negative font-normal' : 'text-nv-ink-muted font-normal'}>
                ({valuation.frothSpreadPct >= 0 ? '+' : ''}{valuation.frothSpreadPct}%)
              </span>
            </div>
          </div>
          <div>
            <div className="text-nv-ink-subtle">Smallcap Med PE</div>
            <div className="num font-mono font-bold text-nv-ink whitespace-nowrap">
              {valuation.smallcapMedianPe.toFixed(1)}x
            </div>
          </div>
          <div>
            <div className="text-nv-ink-subtle">Earnings Yield</div>
            <div className="num font-mono font-bold text-nv-ink whitespace-nowrap">
              {valuation.earningsYieldPct.toFixed(2)}%
              <span className="ml-1 font-normal text-[10px] text-nv-ink-subtle">vs {valuation.gsec10yYieldPct}%</span>
            </div>
          </div>
          <div>
            <div className="text-nv-ink-subtle">BEER Ratio</div>
            <div
              className={`num font-mono font-bold whitespace-nowrap ${
                valuation.beerRatio > 1.5
                  ? 'text-nv-accent'
                  : valuation.beerRatio < 1.2
                  ? 'text-nv-positive'
                  : 'text-nv-ink'
              }`}
            >
              {valuation.beerRatio.toFixed(2)}x{' '}
              <span className="font-normal text-[10px] text-nv-ink-subtle">
                {valuation.beerRatio > 1.5 ? 'Bonds Richer' : 'Balanced'}
              </span>
            </div>
          </div>
        </div>

        {/* Expandable Historical Nifty PE 25-Year Explorer */}
        {showPeStudy && (
          <div className="pt-2.5 border-t border-nv-border space-y-2.5" data-testid="nifty-pe-over-28-study">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-[11px] font-semibold text-nv-ink">
                25-Year Nifty 50 PE Trajectory &amp; Extreme Regime Playbook (2000–Present)
              </div>
              <div className="inline-flex items-center gap-1 bg-nv-canvas border border-nv-border rounded p-0.5">
                <button
                  type="button"
                  onClick={() => setPeStudyMode('OVER28')}
                  className={`px-2 py-0.5 text-[10.5px] font-mono rounded cursor-pointer ${
                    peStudyMode === 'OVER28'
                      ? 'bg-nv-negative/15 text-nv-negative font-semibold'
                      : 'text-nv-ink-muted hover:text-nv-ink'
                  }`}
                >
                  PE &gt; 28x (Caution)
                </button>
                <button
                  type="button"
                  onClick={() => setPeStudyMode('UNDER16')}
                  className={`px-2 py-0.5 text-[10.5px] font-mono rounded cursor-pointer ${
                    peStudyMode === 'UNDER16'
                      ? 'bg-nv-positive/15 text-nv-positive font-semibold'
                      : 'text-nv-ink-muted hover:text-nv-ink'
                  }`}
                >
                  PE &lt; 17x (Deep Value)
                </button>
              </div>
            </div>

            <div className="h-[135px] w-full bg-nv-canvas border border-nv-border rounded p-2">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart
                  data={[
                    ...HISTORICAL_NIFTY_PE_25Y_SERIES,
                    { year: 'Live', pe: Number(valuation.liveNiftyPe.toFixed(1)), note: 'Live constituent PE' },
                  ]}
                  margin={{ top: 6, right: 10, left: -18, bottom: 0 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.12)" />
                  <XAxis dataKey="year" tick={{ fontSize: 9.5, fill: '#94a3b8' }} />
                  <YAxis domain={[10, 44]} tick={{ fontSize: 9.5, fill: '#94a3b8' }} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: 'var(--nv-surface, #0f172a)',
                      border: '1px solid var(--nv-border, #334155)',
                      fontSize: '10.5px',
                    }}
                    formatter={(val) => [`${val ?? 0}x`, 'Nifty PE']}
                  />
                  <ReferenceLine y={28} stroke="#ef4444" strokeDasharray="3 3" />
                  <ReferenceLine y={20.92} stroke="#38bdf8" strokeDasharray="3 3" />
                  <ReferenceLine y={15} stroke="#10b981" strokeDasharray="3 3" />
                  <Line type="monotone" dataKey="pe" stroke="#f59e0b" strokeWidth={2} dot={{ r: 2.5 }} />
                </LineChart>
              </ResponsiveContainer>
            </div>

            {peStudyMode === 'OVER28' ? (
              <div className="overflow-x-auto">
                <table className="w-full text-[11px] border-collapse">
                  <thead>
                    <tr className="border-b border-nv-border text-nv-ink-subtle text-[10px] uppercase">
                      <th className="text-left py-1 pr-2 font-medium">Cross Date</th>
                      <th className="text-right py-1 px-2 font-medium">PE</th>
                      <th className="text-right py-1 px-2 font-medium">Nifty</th>
                      <th className="text-right py-1 px-2 font-medium">Max Fall</th>
                      <th className="text-right py-1 pl-2 font-medium">Recovered</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-nv-border/50">
                    {valuation.historicalOver28Study.map((row) => (
                      <tr key={row.date}>
                        <td className="num font-mono py-1 pr-2 text-nv-ink-2 whitespace-nowrap">{row.date}</td>
                        <td className="num font-mono text-right py-1 px-2 text-nv-ink">{row.peAtCross.toFixed(2)}x</td>
                        <td className="num font-mono text-right py-1 px-2 text-nv-ink-2">
                          {row.niftyLevel.toLocaleString('en-IN')}
                        </td>
                        <td className="num font-mono text-right py-1 px-2 font-semibold text-nv-negative">
                          {row.maxFallPct}%
                        </td>
                        <td className="num font-mono text-right py-1 pl-2 text-nv-ink-2 whitespace-nowrap">
                          {row.recoveredDate}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-[11px] border-collapse">
                  <thead>
                    <tr className="border-b border-nv-border text-nv-ink-subtle text-[10px] uppercase">
                      <th className="text-left py-1 pr-2 font-medium">Trough Date</th>
                      <th className="text-right py-1 px-2 font-medium">PE</th>
                      <th className="text-right py-1 px-2 font-medium">Nifty</th>
                      <th className="text-right py-1 px-2 font-medium">1Y Fwd</th>
                      <th className="text-right py-1 pl-2 font-medium">3Y Fwd</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-nv-border/50">
                    {HISTORICAL_NIFTY_PE_UNDER_16_STUDY.map((row) => (
                      <tr key={row.date}>
                        <td className="num font-mono py-1 pr-2 text-nv-ink-2 whitespace-nowrap">{row.date}</td>
                        <td className="num font-mono text-right py-1 px-2 text-nv-positive font-semibold">
                          {row.peAtCross.toFixed(2)}x
                        </td>
                        <td className="num font-mono text-right py-1 px-2 text-nv-ink-2">
                          {row.niftyLevel.toLocaleString('en-IN')}
                        </td>
                        <td className="num font-mono text-right py-1 px-2 font-semibold text-nv-positive">
                          {row.fwd1yPct}
                        </td>
                        <td className="num font-mono text-right py-1 pl-2 font-bold text-nv-positive">
                          {row.fwd3yPct}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
};
