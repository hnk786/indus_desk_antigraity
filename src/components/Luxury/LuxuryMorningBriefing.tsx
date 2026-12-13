import React, { useEffect, useMemo, useState } from 'react';
import { ArrowUpRight, CandlestickChart, Printer } from 'lucide-react';
import { Line, LineChart, ResponsiveContainer } from 'recharts';
import {
  computeDerivativesPositioningPulse,
  computeMarketBreadthInternals,
  type NseOptionChainPulse,
} from '../../../server/engines/breadthAndDerivativesEngine';
import { extractStockVgmFactors } from '../../../server/engines/vgmEngine';
import type { MarketDataset, NavSectionId, StockRecord } from '../../types/market';
import { computeFlowSummary, computeSectorRankings, formatInr, formatInrCr } from '../../utils/analytics';
import { computeFnoScannerUniverse } from '../../utils/fnoScannerEngine';
import { computeUniverseStageAnalyses } from '../../utils/stageAnalysisEngine';
import { getDisplaySector } from '../../utils/stockDisplay';
import { getStockCommodityFxExposure } from '../../data/commodityFxExposureMap';
import { openPrintableTearsheet } from '../../utils/tearsheetExport';

interface LuxuryMorningBriefingProps {
  dataset: MarketDataset;
  onInspectStock: (ticker: string) => void;
  onOpenChart?: (ticker: string) => void;
  onNavigate: (section: NavSectionId) => void;
  onSelectSector: (sector: string) => void;
}

const VgmRadialRing: React.FC<{ score: number; grade: string }> = ({ score, grade }) => {
  const clamped = Math.max(0, Math.min(100, Number.isFinite(score) ? score : 0));
  const r = 20;
  const circ = 2 * Math.PI * r;
  const dashOffset = circ * (1 - clamped / 100);
  const strokeColor =
    grade === 'A' ? 'var(--nv-positive)' : grade === 'F' ? 'var(--nv-negative)' : 'var(--nv-primary)';

  return (
    <div className="relative w-12 h-12 shrink-0 flex items-center justify-center">
      <svg viewBox="0 0 48 48" className="w-12 h-12 -rotate-90" aria-hidden="true">
        <circle cx="24" cy="24" r={r} fill="none" stroke="var(--nv-border)" strokeWidth="2.5" />
        <circle
          cx="24"
          cy="24"
          r={r}
          fill="none"
          stroke={strokeColor}
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeDasharray={circ}
          strokeDashoffset={dashOffset}
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center leading-none">
        <span className="num text-[12px] font-bold text-nv-ink">{Math.round(clamped)}</span>
        <span className="text-[8.5px] font-mono font-bold text-nv-ink-subtle mt-0.5">{grade}</span>
      </div>
    </div>
  );
};

export const LuxuryMorningBriefing: React.FC<LuxuryMorningBriefingProps> = ({
  dataset,
  onInspectStock,
  onOpenChart,
  onNavigate,
  onSelectSector,
}) => {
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

  const breadth = useMemo(() => computeMarketBreadthInternals(dataset.stocks), [dataset.stocks]);
  const derivPulse = useMemo(
    () => (dataset.fiiDiiFlows.length > 0 ? computeDerivativesPositioningPulse(dataset.fiiDiiFlows) : null),
    [dataset.fiiDiiFlows]
  );
  const flowSummary = useMemo(() => computeFlowSummary(dataset.fiiDiiFlows), [dataset.fiiDiiFlows]);
  const sectorRankings = useMemo(() => computeSectorRankings(dataset.stocks), [dataset.stocks]);
  const [buildupTab, setBuildupTab] = useState<'S2_LONG' | 'S4_SHORT' | 'LONG' | 'SHORT'>('S2_LONG');
  const stageAnalyses = useMemo(() => {
    const sectorQuadMap = new Map(sectorRankings.map((s) => [s.sector, s.quadrant]));
    return computeUniverseStageAnalyses(dataset.stocks, {
      sectorQuadrantBySector: sectorQuadMap,
      disclosures: dataset.reg30Disclosures,
    });
  }, [dataset.stocks, sectorRankings, dataset.reg30Disclosures]);
  const fnoScanner = useMemo(
    () => computeFnoScannerUniverse(dataset.stocks, stageAnalyses, dataset.tape),
    [dataset.stocks, stageAnalyses, dataset.tape]
  );
  const buildupRows = useMemo(() => {
    const rows =
      buildupTab === 'S2_LONG'
        ? fnoScanner.rows.filter((r) => r.buildup === 'LONG_BUILDUP' && r.stage.startsWith('STAGE_2'))
        : buildupTab === 'S4_SHORT'
        ? fnoScanner.rows.filter((r) => r.buildup === 'SHORT_BUILDUP' && r.stage.startsWith('STAGE_4'))
        : buildupTab === 'LONG'
        ? fnoScanner.rows.filter((r) => r.buildup === 'LONG_BUILDUP')
        : fnoScanner.rows.filter((r) => r.buildup === 'SHORT_BUILDUP');
    return [...rows].sort((a, b) => b.oiChangePct - a.oiChangePct).slice(0, 6);
  }, [fnoScanner.rows, buildupTab]);

  const topVgmStocks: Array<{ stock: StockRecord; v: number; g: number; m: number }> = useMemo(() => {
    return [...dataset.stocks]
      .sort((a, b) => (b.vgmScore ?? 0) - (a.vgmScore ?? 0))
      .slice(0, 5)
      .map((stock) => {
        const f = extractStockVgmFactors(stock);
        return {
          stock,
          v: Math.round(f.vScore ?? 0),
          g: Math.round(f.gScore ?? 0),
          m: Math.round(f.mScore ?? 0),
        };
      });
  }, [dataset.stocks]);

  const maxSectorAbs = Math.max(
    1,
    ...sectorRankings.slice(0, 8).map((s) => Math.abs(s.change1mPct ?? 0))
  );

  const postureLabel =
    breadth.regime === 'STRONG_BULL'
      ? 'Strong Bull'
      : breadth.regime === 'CONSTRUCTIVE'
      ? 'Selective Bull'
      : breadth.regime === 'NEUTRAL'
      ? 'Neutral Range'
      : breadth.regime === 'DISTRIBUTION'
      ? 'Defensive'
      : 'Risk-Off';

  return (
    <div className="space-y-12" data-testid="luxury-morning-briefing">
      {/* 1. MONUMENTAL EDITORIAL POSTURE HEADER */}
      <section className="pt-2 pb-8 border-b border-nv-border">
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-8">
          <div className="space-y-3">
            <div className="lux-micro-label text-nv-ink-subtle">
              Market Briefing · {dataset.asOfDate}
            </div>
            <h1 className="lux-editorial-serif font-display text-4xl sm:text-5xl font-light tracking-[-0.04em] text-nv-ink leading-none">
              {postureLabel}
              <span className="text-nv-primary font-normal ml-3 num text-2xl sm:text-3xl tracking-tight">
                {breadth.above50DmaPct}% &gt;50D
              </span>
            </h1>
            <p className="text-[13px] text-nv-ink-muted max-w-xl leading-relaxed">
              {breadth.near52wHighCount} stocks near 52-week highs versus {breadth.near52wLowCount} near lows
              {derivPulse ? ` · FII derivatives positioned ${derivPulse.stance.toLowerCase()} (${derivPulse.fiiIndexFutCr >= 0 ? '+' : ''}${derivPulse.fiiIndexFutCr} Cr).` : '.'}
            </p>
          </div>

          {/* Open-Air Key Telemetry Columns */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-6 lg:gap-8 shrink-0">
            <div>
              <div className="lux-micro-label text-nv-ink-subtle">FII Cash Net</div>
              <div
                className={`lux-kpi-display mt-1 ${
                  flowSummary.latestFiiCr >= 0 ? 'text-nv-positive' : 'text-nv-negative'
                }`}
              >
                {formatInrCr(flowSummary.latestFiiCr)}
              </div>
            </div>
            <div>
              <div className="lux-micro-label text-nv-ink-subtle">DII Cash Net</div>
              <div
                className={`lux-kpi-display mt-1 ${
                  flowSummary.latestDiiCr >= 0 ? 'text-nv-positive' : 'text-nv-negative'
                }`}
              >
                {formatInrCr(flowSummary.latestDiiCr)}
              </div>
            </div>
            <div>
              <div className="lux-micro-label text-nv-ink-subtle">NIFTY PCR</div>
              <div className="lux-kpi-display text-nv-ink mt-1">
                {optionChain.nifty?.pcrOi != null ? optionChain.nifty.pcrOi.toFixed(2) : '—'}
              </div>
              {optionChain.nifty?.maxPainStrike != null && (
                <div className="text-[10px] font-mono text-nv-ink-subtle mt-0.5">
                  MP {optionChain.nifty.maxPainStrike}
                </div>
              )}
            </div>
            <div>
              <div className="lux-micro-label text-nv-ink-subtle">A/D Breadth</div>
              <div className="lux-kpi-display text-nv-ink mt-1">{breadth.adRatio}</div>
              <div className="text-[10px] font-mono text-nv-ink-subtle mt-0.5">
                {breadth.above200DmaPct}% &gt;200D
              </div>
            </div>
          </div>
        </div>

        {/* Hairline Breadth Equilibrium Bar */}
        <div className="mt-8 h-[2px] w-full bg-nv-border rounded-full overflow-hidden">
          <div
            className="h-full bg-nv-primary transition-all duration-700"
            style={{ width: `${Math.max(4, Math.min(100, breadth.above50DmaPct))}%` }}
          />
        </div>
      </section>

      {/* 2. FRAMELESS INDEX TAPE RIBBON */}
      <section aria-label="Index and macro ribbon">
        <div className="flex items-stretch overflow-x-auto no-scrollbar divide-x divide-nv-border">
          {dataset.tape.map((item) => {
            const isPos = item.change1dPct >= 0;
            const sparkData = item.sparkline.map((v, i) => ({ i, v }));
            const color =
              item.symbol === 'INDIA VIX'
                ? isPos
                  ? 'var(--nv-negative)'
                  : 'var(--nv-positive)'
                : isPos
                ? 'var(--nv-positive)'
                : 'var(--nv-negative)';
            return (
              <div
                key={item.id}
                className="flex-1 min-w-[160px] px-5 first:pl-0 last:pr-0 py-1 flex flex-col justify-between gap-2"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="lux-micro-label text-nv-ink-subtle truncate">{item.symbol}</span>
                  <span
                    className="num text-[11px] font-semibold"
                    style={{ color }}
                  >
                    {isPos ? '+' : ''}{item.change1dPct.toFixed(2)}%
                  </span>
                </div>
                <div className="flex items-end justify-between gap-3">
                  <span className="num text-[18px] font-semibold tracking-tight text-nv-ink">
                    {item.lastValue.toLocaleString('en-IN', { maximumFractionDigits: 1 })}
                  </span>
                  <div className="w-14 h-6 shrink-0">
                    <ResponsiveContainer width="100%" height="100%">
                      <LineChart data={sparkData}>
                        <Line
                          type="monotone"
                          dataKey="v"
                          stroke={color}
                          strokeWidth={1.5}
                          dot={false}
                          isAnimationActive={false}
                        />
                      </LineChart>
                    </ResponsiveContainer>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* 3. HERO FEATURE: TOP 5 VGM CONVICTION SHOWCASE */}
      <section aria-label="Top VGM Conviction Leaders" className="space-y-5">
        <div className="flex items-end justify-between gap-4">
          <div>
            <div className="lux-micro-label text-nv-primary">Hero Intelligence</div>
            <h2 className="font-display text-xl font-medium tracking-[-0.02em] text-nv-ink mt-1">
              Top VGM Conviction Leaders
            </h2>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('screener')}
            className="inline-flex items-center gap-1 text-[12px] font-medium text-nv-ink-muted hover:text-nv-primary transition-colors cursor-pointer"
          >
            <span>Explore Full VGM Screener</span>
            <ArrowUpRight className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
          {topVgmStocks.map(({ stock, v, g, m }) => (
            <div
              key={stock.ticker}
              data-testid={`luxury-vgm-card-${stock.ticker}`}
              className="group bg-nv-surface border border-nv-border hover:border-nv-border-strong rounded-xl p-5 flex flex-col justify-between gap-5 transition-all"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <button
                    type="button"
                    onClick={() => onInspectStock(stock.ticker)}
                    className="font-display text-[17px] font-semibold tracking-tight text-nv-ink hover:text-nv-primary transition-colors cursor-pointer text-left truncate block"
                  >
                    {stock.ticker}
                  </button>
                  <div className="text-[10.5px] text-nv-ink-subtle truncate mt-0.5">
                    {getDisplaySector(stock)}
                  </div>
                  {(() => {
                    const exp = getStockCommodityFxExposure(stock);
                    const fxShort =
                      exp.fxDirection === 'WEAK_INR_HELPS'
                        ? 'INR- +'
                        : exp.fxDirection === 'STRONG_INR_HELPS'
                        ? 'INR+ +'
                        : 'FX ~';
                    return (
                      <div className="text-[9px] font-mono text-nv-ink-subtle/90 truncate mt-1">
                        {exp.primaryCommodity.split('/')[0].trim()} · {fxShort}
                      </div>
                    );
                  })()}
                </div>
                <VgmRadialRing score={stock.vgmScore} grade={stock.vgmGrade} />
              </div>

              {/* Minimal V / G / M Micro-Bars */}
              <div className="space-y-2">
                {([
                  ['V', v],
                  ['G', g],
                  ['M', m],
                ] as const).map(([label, val]) => (
                  <div key={label} className="flex items-center gap-2.5 text-[10px] font-mono">
                    <span className="text-nv-ink-subtle w-3">{label}</span>
                    <div className="flex-1 h-[2px] bg-nv-border rounded-full overflow-hidden">
                      <div
                        className="h-full bg-nv-primary/85 rounded-full"
                        style={{ width: `${Math.max(4, Math.min(100, val))}%` }}
                      />
                    </div>
                    <span className="num text-nv-ink-2 w-5 text-right">{val}</span>
                  </div>
                ))}
              </div>

              <div className="pt-3 border-t border-nv-border/70 flex items-center justify-between gap-2">
                <div>
                  <div className="num text-[14px] font-semibold text-nv-ink">
                    {formatInr(stock.cmp)}
                  </div>
                  <div
                    className={`num text-[10.5px] font-medium ${
                      stock.change1dPct >= 0 ? 'text-nv-positive' : 'text-nv-negative'
                    }`}
                  >
                    {stock.change1dPct >= 0 ? '+' : ''}{stock.change1dPct.toFixed(2)}%
                  </div>
                </div>
                <div className="flex items-center gap-1 opacity-75 group-hover:opacity-100 transition-opacity">
                  {onOpenChart && (
                    <button
                      type="button"
                      onClick={() => onOpenChart(stock.ticker)}
                      title="Open in Supercharts"
                      className="p-1.5 rounded-full hover:bg-nv-surface-2 text-nv-ink-muted hover:text-nv-ink cursor-pointer"
                    >
                      <CandlestickChart className="w-3.5 h-3.5" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => openPrintableTearsheet(stock)}
                    title="Export Printable Tearsheet"
                    className="p-1.5 rounded-full hover:bg-nv-surface-2 text-nv-ink-muted hover:text-nv-ink cursor-pointer"
                  >
                    <Printer className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* 4. TWO-COLUMN EDITORIAL SPLIT: SECTOR SPECTRUM & INSTITUTIONAL TIMELINE */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-10 pt-2">
        {/* Sector Leadership Spectrum */}
        <div className="lg:col-span-6 space-y-4">
          <div className="flex items-end justify-between border-b border-nv-border pb-3">
            <div>
              <div className="lux-micro-label text-nv-ink-subtle">Rotation</div>
              <h2 className="font-display text-lg font-medium text-nv-ink mt-0.5">
                Sector Momentum Spectrum
              </h2>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('sectors')}
              className="text-[11px] text-nv-ink-muted hover:text-nv-primary cursor-pointer"
            >
              RRG View →
            </button>
          </div>
          <div className="divide-y divide-nv-border/60">
            {sectorRankings.slice(0, 8).map((sec) => {
              const pct = sec.change1mPct ?? 0;
              const widthPct = Math.max(4, Math.round((Math.abs(pct) / maxSectorAbs) * 100));
              const isPos = pct >= 0;
              return (
                <button
                  key={sec.sector}
                  type="button"
                  onClick={() => onSelectSector(sec.sector)}
                  className="w-full py-3 flex items-center justify-between gap-4 hover:bg-nv-surface/60 px-2 -mx-2 rounded transition-colors cursor-pointer text-left"
                >
                  <div className="min-w-0 w-44">
                    <div className="text-[13px] font-medium text-nv-ink truncate">{sec.sector}</div>
                    <div className="text-[10px] font-mono text-nv-ink-subtle">{sec.quadrant}</div>
                  </div>
                  <div className="flex-1 h-[3px] bg-nv-border/70 rounded-full overflow-hidden">
                    <div
                      className={`h-full rounded-full ${isPos ? 'bg-nv-positive' : 'bg-nv-negative'}`}
                      style={{ width: `${widthPct}%` }}
                    />
                  </div>
                  <span
                    className={`num text-[12px] font-semibold w-16 text-right ${
                      isPos ? 'text-nv-positive' : 'text-nv-negative'
                    }`}
                  >
                    {isPos ? '+' : ''}{pct.toFixed(2)}%
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Two-Side F&O Buildup Trade Ideas (Replaces Key Corporate Disclosures) */}
        <div className="lg:col-span-6 space-y-4">
          <div className="flex flex-wrap items-end justify-between gap-2 border-b border-nv-border pb-3">
            <div>
              <div className="lux-micro-label text-nv-ink-subtle">Two-Side F&amp;O Setups · OI Pending Broker Feed</div>
              <h2 className="font-display text-lg font-medium text-nv-ink mt-0.5">
                Buildup &amp; Confluence Ideas
              </h2>
            </div>
            <div className="inline-flex items-center gap-1 p-0.5 rounded-full bg-nv-surface border border-nv-border">
              {([
                ['S2_LONG', 'S2+Long'],
                ['S4_SHORT', 'S4+Short'],
                ['LONG', 'Long'],
                ['SHORT', 'Short'],
              ] as const).map(([id, lbl]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setBuildupTab(id)}
                  className={`px-2.5 py-0.5 rounded-full text-[10.5px] font-medium cursor-pointer transition-colors ${
                    buildupTab === id
                      ? 'bg-nv-primary text-nv-on-primary'
                      : 'text-nv-ink-muted hover:text-nv-ink'
                  }`}
                >
                  {lbl}
                </button>
              ))}
            </div>
          </div>
          <div className="divide-y divide-nv-border/60">
            {buildupRows.map((r) => {
              const isLong = r.buildup === 'LONG_BUILDUP';
              return (
                <button
                  key={r.ticker}
                  type="button"
                  onClick={() => onInspectStock(r.ticker)}
                  className="w-full py-3 flex items-center justify-between gap-4 hover:bg-nv-surface/60 px-2 -mx-2 rounded transition-colors cursor-pointer text-left"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-[13px] font-semibold text-nv-ink">{r.ticker}</span>
                      <span className="text-[10px] font-mono text-nv-ink-subtle">{r.stageShortBadge}</span>
                    </div>
                    <div className="text-[11px] text-nv-ink-muted truncate">{r.sector}</div>
                  </div>
                  <div className="flex items-center gap-4 shrink-0 num">
                    <span className="text-[10.5px] font-mono text-nv-ink-subtle">
                      OI: Broker req.
                    </span>
                    <span className={`text-[12px] font-semibold w-14 text-right ${isLong ? 'text-nv-positive' : 'text-nv-negative'}`}>
                      {r.change1dPct >= 0 ? '+' : ''}{r.change1dPct.toFixed(2)}%
                    </span>
                  </div>
                </button>
              );
            })}
            {buildupRows.length === 0 && (
              <div className="py-4 text-[12px] text-nv-ink-subtle">
                No F&amp;O stocks currently match this buildup filter.
              </div>
            )}
          </div>
        </div>
      </section>
    </div>
  );
};
