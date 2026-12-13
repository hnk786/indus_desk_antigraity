import React, { useEffect, useMemo, useState } from 'react';
import { CandlestickChart, ExternalLink, Printer } from 'lucide-react';
import {
  computeDerivativesPositioningPulse,
  computeMarketBreadthInternals,
  type NseOptionChainPulse,
} from '../../../server/engines/breadthAndDerivativesEngine';
import { extractStockVgmFactors } from '../../../server/engines/vgmEngine';
import { getStockCommodityFxExposure } from '../../data/commodityFxExposureMap';
import { isNiftyFnoTicker } from '../../data/nseUniverses';
import type { MarketDataset, NavSectionId, StockRecord } from '../../types/market';
import { computeFlowSummary, computeSectorRankings, formatInr, formatInrCr } from '../../utils/analytics';
import { computeFnoScannerUniverse } from '../../utils/fnoScannerEngine';
import { computeUniverseStageAnalyses } from '../../utils/stageAnalysisEngine';
import { getDisplaySector } from '../../utils/stockDisplay';
import { openPrintableTearsheet } from '../../utils/tearsheetExport';

interface TerminalMorningBriefingProps {
  dataset: MarketDataset;
  onInspectStock: (ticker: string) => void;
  onOpenChart?: (ticker: string) => void;
  onNavigate: (section: NavSectionId) => void;
  onSelectSector: (sector: string) => void;
}

type CenterMode = 'VGM' | 'S2_LONG' | 'S4_SHORT' | 'GAINERS' | 'LOSERS';

export const TerminalMorningBriefing: React.FC<TerminalMorningBriefingProps> = ({
  dataset,
  onInspectStock,
  onOpenChart,
  onNavigate,
  onSelectSector,
}) => {
  const [centerMode, setCenterMode] = useState<CenterMode>('VGM');
  const [fnoOnly, setFnoOnly] = useState(false);
  const [selectedTicker, setSelectedTicker] = useState<string>(
    () => dataset.stocks[0]?.ticker ?? 'RELIANCE'
  );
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
  const sectors = useMemo(() => computeSectorRankings(dataset.stocks), [dataset.stocks]);

  const stageAnalyses = useMemo(() => {
    const sectorQuadMap = new Map(sectors.map((s) => [s.sector, s.quadrant]));
    return computeUniverseStageAnalyses(dataset.stocks, {
      sectorQuadrantBySector: sectorQuadMap,
      disclosures: dataset.reg30Disclosures,
    });
  }, [dataset.stocks, sectors, dataset.reg30Disclosures]);

  const fnoScanner = useMemo(
    () => computeFnoScannerUniverse(dataset.stocks, stageAnalyses, dataset.tape),
    [dataset.stocks, stageAnalyses, dataset.tape]
  );

  const stockMap = useMemo(
    () => new Map(dataset.stocks.map((s) => [s.ticker.toUpperCase(), s])),
    [dataset.stocks]
  );

  const centerRows: StockRecord[] = useMemo(() => {
    const filterFn = (s: StockRecord) => !fnoOnly || isNiftyFnoTicker(s.ticker);
    if (centerMode === 'S2_LONG') {
      return fnoScanner.rows
        .filter((r) => r.buildup === 'LONG_BUILDUP' && r.stage.startsWith('STAGE_2'))
        .map((r) => stockMap.get(r.ticker.toUpperCase()))
        .filter((s): s is StockRecord => Boolean(s))
        .slice(0, 28);
    }
    if (centerMode === 'S4_SHORT') {
      return fnoScanner.rows
        .filter((r) => r.buildup === 'SHORT_BUILDUP' && r.stage.startsWith('STAGE_4'))
        .map((r) => stockMap.get(r.ticker.toUpperCase()))
        .filter((s): s is StockRecord => Boolean(s))
        .slice(0, 28);
    }
    const pool = dataset.stocks.filter(filterFn);
    if (centerMode === 'GAINERS') {
      return [...pool].sort((a, b) => b.change1dPct - a.change1dPct).slice(0, 28);
    }
    if (centerMode === 'LOSERS') {
      return [...pool].sort((a, b) => a.change1dPct - b.change1dPct).slice(0, 28);
    }
    return [...pool].sort((a, b) => (b.vgmScore ?? 0) - (a.vgmScore ?? 0)).slice(0, 28);
  }, [dataset.stocks, centerMode, fnoOnly, fnoScanner.rows, stockMap]);

  const inspectedStock =
    stockMap.get(selectedTicker.toUpperCase()) ?? centerRows[0] ?? dataset.stocks[0] ?? null;

  return (
    <div
      data-testid="terminal-morning-briefing"
      className="grid grid-cols-1 xl:grid-cols-12 gap-2 items-start"
    >
      {/* LEFT PANE (3 cols): Macro Tape, Breadth Telemetry & Sector Ledger */}
      <div className="xl:col-span-3 space-y-2 min-w-0">
        {/* Index Quote Grid */}
        <div className="bg-nv-surface border border-nv-border">
          <div className="px-2.5 py-1.5 border-b border-nv-border bg-nv-chrome flex items-center justify-between">
            <span className="font-mono text-[10px] font-bold uppercase tracking-wider text-nv-primary">
              MACRO &amp; INDICES
            </span>
            <span className="font-mono text-[9.5px] text-nv-ink-subtle">{dataset.asOfDate}</span>
          </div>
          <div className="divide-y divide-nv-border/70">
            {dataset.tape.map((t) => {
              const pos = t.change1dPct >= 0;
              return (
                <div
                  key={t.id}
                  className="px-2.5 py-1 flex items-center justify-between text-[11px] font-mono"
                >
                  <span className="text-nv-ink-2 truncate">{t.symbol}</span>
                  <div className="flex items-center gap-2.5 shrink-0 num">
                    <span className="text-nv-ink font-semibold">
                      {t.lastValue.toLocaleString('en-IN', { maximumFractionDigits: 1 })}
                    </span>
                    <span className={`w-14 text-right ${pos ? 'text-nv-positive' : 'text-nv-negative'}`}>
                      {pos ? '+' : ''}{t.change1dPct.toFixed(2)}%
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Breadth & Derivatives Matrix */}
        <div className="bg-nv-surface border border-nv-border">
          <div className="px-2.5 py-1.5 border-b border-nv-border bg-nv-chrome">
            <span className="font-mono text-[10px] font-bold uppercase tracking-wider text-nv-primary">
              BREADTH &amp; FLOWS
            </span>
          </div>
          <div className="grid grid-cols-2 divide-x divide-y divide-nv-border/70 text-[11px] font-mono">
            <div className="p-2">
              <div className="text-[9px] text-nv-ink-subtle">REGIME</div>
              <div className="font-bold text-nv-ink mt-0.5">{breadth.regime}</div>
            </div>
            <div className="p-2">
              <div className="text-[9px] text-nv-ink-subtle">&gt;50D / &gt;200D</div>
              <div className="font-bold text-nv-ink mt-0.5 num">
                {breadth.above50DmaPct}% / {breadth.above200DmaPct}%
              </div>
            </div>
            <div className="p-2">
              <div className="text-[9px] text-nv-ink-subtle">FII CASH</div>
              <div className={`font-bold mt-0.5 num ${flowSummary.latestFiiCr >= 0 ? 'text-nv-positive' : 'text-nv-negative'}`}>
                {formatInrCr(flowSummary.latestFiiCr)}
              </div>
            </div>
            <div className="p-2">
              <div className="text-[9px] text-nv-ink-subtle">DII CASH</div>
              <div className={`font-bold mt-0.5 num ${flowSummary.latestDiiCr >= 0 ? 'text-nv-positive' : 'text-nv-negative'}`}>
                {formatInrCr(flowSummary.latestDiiCr)}
              </div>
            </div>
            <div className="p-2">
              <div className="text-[9px] text-nv-ink-subtle">NIFTY PCR / MP</div>
              <div className="font-bold text-nv-ink mt-0.5 num">
                {optionChain.nifty?.pcrOi != null ? optionChain.nifty.pcrOi.toFixed(2) : '—'}
                {optionChain.nifty?.maxPainStrike != null ? ` / ${optionChain.nifty.maxPainStrike}` : ''}
              </div>
            </div>
            <div className="p-2">
              <div className="text-[9px] text-nv-ink-subtle">FII DERIV</div>
              <div className="font-bold text-nv-ink mt-0.5 truncate">
                {derivPulse ? derivPulse.stance : '—'}
              </div>
            </div>
          </div>
        </div>

        {/* Sector Rotation Table */}
        <div className="bg-nv-surface border border-nv-border">
          <div className="px-2.5 py-1.5 border-b border-nv-border bg-nv-chrome flex items-center justify-between">
            <span className="font-mono text-[10px] font-bold uppercase tracking-wider text-nv-primary">
              SECTORS (1M%)
            </span>
            <button
              type="button"
              onClick={() => onNavigate('sectors')}
              className="font-mono text-[9.5px] text-nv-ink-muted hover:text-nv-primary cursor-pointer"
            >
              RRG →
            </button>
          </div>
          <div className="divide-y divide-nv-border/60 max-h-[260px] overflow-y-auto">
            {sectors.map((sec) => {
              const pos = sec.change1mPct >= 0;
              return (
                <button
                  key={sec.sector}
                  type="button"
                  onClick={() => onSelectSector(sec.sector)}
                  className="w-full px-2.5 py-1 flex items-center justify-between gap-2 text-[11px] font-mono hover:bg-nv-surface-hover cursor-pointer text-left"
                >
                  <span className="text-nv-ink truncate">{sec.sector}</span>
                  <span className={`num shrink-0 ${pos ? 'text-nv-positive' : 'text-nv-negative'}`}>
                    {pos ? '+' : ''}{sec.change1mPct.toFixed(2)}%
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* CENTER PANE (6 cols): Dense Equity Monitor (VGM / S2+Long / S4+Short) */}
      <div className="xl:col-span-6 bg-nv-surface border border-nv-border min-w-0">
        <div className="px-2.5 py-1.5 border-b border-nv-border bg-nv-chrome flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1">
            {([
              ['VGM', 'VGM TOP'],
              ['S2_LONG', 'S2+LONG'],
              ['S4_SHORT', 'S4+SHORT'],
              ['GAINERS', 'GAINERS'],
              ['LOSERS', 'LOSERS'],
            ] as const).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setCenterMode(id)}
                className={`px-2 py-0.5 font-mono text-[10px] border cursor-pointer ${
                  centerMode === id
                    ? 'bg-nv-primary text-nv-on-primary border-nv-primary font-bold'
                    : 'bg-nv-surface text-nv-ink-muted border-nv-border hover:text-nv-ink'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          <label className="inline-flex items-center gap-1 font-mono text-[10px] text-nv-ink-muted cursor-pointer select-none">
            <input
              type="checkbox"
              checked={fnoOnly}
              onChange={(e) => setFnoOnly(e.target.checked)}
              className="accent-nv-primary cursor-pointer"
            />
            <span>F&amp;O ONLY</span>
          </label>
        </div>

        <div className="overflow-x-auto max-h-[650px]">
          <table className="w-full text-[11px] font-mono border-collapse">
            <thead className="sticky top-0 bg-nv-chrome border-b border-nv-border text-[9.5px] text-nv-ink-subtle uppercase">
              <tr>
                <th className="text-left px-2.5 py-1.5">Ticker</th>
                <th className="text-right px-2 py-1.5">CMP</th>
                <th className="text-right px-2 py-1.5">1D%</th>
                <th className="text-right px-2 py-1.5">VGM</th>
                <th className="text-right px-2 py-1.5">V/G/M</th>
                <th className="text-center px-2 py-1.5">Stg</th>
                <th className="text-left px-2.5 py-1.5">Commodity / FX</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-nv-border/60">
              {centerRows.map((s) => {
                const pos = s.change1dPct >= 0;
                const active = inspectedStock?.ticker === s.ticker;
                const f = extractStockVgmFactors(s);
                const stg = stageAnalyses.get(s.ticker)?.stageShortBadge ?? '—';
                const exp = getStockCommodityFxExposure(s);
                return (
                  <tr
                    key={s.ticker}
                    onClick={() => setSelectedTicker(s.ticker)}
                    className={`cursor-pointer transition-colors ${
                      active ? 'bg-nv-primary/15' : 'hover:bg-nv-surface-hover'
                    }`}
                  >
                    <td className="px-2.5 py-1.5 font-bold text-nv-ink whitespace-nowrap">
                      {s.ticker}
                    </td>
                    <td className="px-2 py-1.5 text-right num text-nv-ink whitespace-nowrap">
                      {s.cmp.toFixed(1)}
                    </td>
                    <td
                      className={`px-2 py-1.5 text-right num font-semibold whitespace-nowrap ${
                        pos ? 'text-nv-positive' : 'text-nv-negative'
                      }`}
                    >
                      {pos ? '+' : ''}{s.change1dPct.toFixed(2)}%
                    </td>
                    <td className="px-2 py-1.5 text-right num whitespace-nowrap">
                      <span className="font-bold text-nv-primary">{Math.round(s.vgmScore)}p</span>
                      <span className="ml-1 text-nv-ink-subtle">{s.vgmGrade}</span>
                    </td>
                    <td className="px-2 py-1.5 text-right num text-nv-ink-muted whitespace-nowrap">
                      {Math.round(f.vScore ?? 0)}/{Math.round(f.gScore ?? 0)}/{Math.round(f.mScore ?? 0)}
                    </td>
                    <td className="px-2 py-1.5 text-center text-nv-ink-2 whitespace-nowrap">{stg}</td>
                    <td className="px-2.5 py-1.5 text-[10px] text-nv-ink-muted truncate max-w-[160px]">
                      {exp.primaryCommodity.split('/')[0].trim()}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* RIGHT PANE (3 cols): Live Inline Ticker Quick-Inspector */}
      <div className="xl:col-span-3 bg-nv-surface border border-nv-border min-w-0">
        <div className="px-2.5 py-1.5 border-b border-nv-border bg-nv-chrome flex items-center justify-between">
          <span className="font-mono text-[10px] font-bold uppercase tracking-wider text-nv-primary">
            QUICK INSPECTOR
          </span>
          {inspectedStock && (
            <button
              type="button"
              onClick={() => onInspectStock(inspectedStock.ticker)}
              className="inline-flex items-center gap-1 font-mono text-[10px] text-nv-ink-muted hover:text-nv-primary cursor-pointer"
            >
              <span>DOSSIER</span>
              <ExternalLink className="w-2.5 h-2.5" />
            </button>
          )}
        </div>

        {inspectedStock ? (() => {
          const f = extractStockVgmFactors(inspectedStock);
          const exp = getStockCommodityFxExposure(inspectedStock);
          const sf = inspectedStock.statementFundamentals;
          const pos = inspectedStock.change1dPct >= 0;
          return (
            <div className="p-3 space-y-3 font-mono text-[11px]">
              <div className="flex items-start justify-between gap-2 pb-2 border-b border-nv-border">
                <div className="min-w-0">
                  <div className="text-base font-bold text-nv-ink">{inspectedStock.ticker}</div>
                  <div className="text-[10px] text-nv-ink-subtle truncate">
                    {inspectedStock.name} · {getDisplaySector(inspectedStock)}
                  </div>
                </div>
                <div className="text-right shrink-0 num">
                  <div className="text-sm font-bold text-nv-ink">{formatInr(inspectedStock.cmp)}</div>
                  <div className={pos ? 'text-nv-positive font-semibold' : 'text-nv-negative font-semibold'}>
                    {pos ? '+' : ''}{inspectedStock.change1dPct.toFixed(2)}%
                  </div>
                </div>
              </div>

              {/* VGM Score Strip */}
              <div className="grid grid-cols-4 gap-1 text-center bg-nv-canvas border border-nv-border p-1.5">
                <div>
                  <div className="text-[9px] text-nv-ink-subtle">RANK</div>
                  <div className="font-bold text-nv-primary">{Math.round(inspectedStock.vgmScore)}p ({inspectedStock.vgmGrade})</div>
                </div>
                <div>
                  <div className="text-[9px] text-nv-ink-subtle">VAL</div>
                  <div className="font-bold text-nv-ink">{Math.round(f.vScore ?? 0)}</div>
                </div>
                <div>
                  <div className="text-[9px] text-nv-ink-subtle">GRW</div>
                  <div className="font-bold text-nv-ink">{Math.round(f.gScore ?? 0)}</div>
                </div>
                <div>
                  <div className="text-[9px] text-nv-ink-subtle">MOM</div>
                  <div className="font-bold text-nv-ink">{Math.round(f.mScore ?? 0)}</div>
                </div>
              </div>

              {/* Key Multiples */}
              <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-[10.5px]">
                <div className="flex justify-between">
                  <span className="text-nv-ink-subtle">FWD P/E</span>
                  <span className="text-nv-ink">{inspectedStock.fwdPe.toFixed(1)}x</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-nv-ink-subtle">ROE</span>
                  <span className="text-nv-ink">{inspectedStock.roePct.toFixed(1)}%</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-nv-ink-subtle">ROCE</span>
                  <span className="text-nv-ink">{inspectedStock.rocePct.toFixed(1)}%</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-nv-ink-subtle">DELIV</span>
                  <span className="text-nv-ink">{inspectedStock.deliveryPct.toFixed(1)}%</span>
                </div>
              </div>

              {/* Audited TTM Pulse if present */}
              {sf && sf.annualPeriodsCount > 0 && (
                <div className="pt-2 border-t border-nv-border space-y-1">
                  <div className="text-[9.5px] font-bold text-nv-positive">
                    AUDITED ({sf.annualPeriodsCount}Y / {sf.quarterlyPeriodsCount}Q)
                  </div>
                  <div className="grid grid-cols-2 gap-1 text-[10px]">
                    <div className="flex justify-between">
                      <span className="text-nv-ink-subtle">TTM REV</span>
                      <span className="text-nv-ink">{sf.ttmRevenueCr != null ? formatInrCr(sf.ttmRevenueCr) : '—'}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-nv-ink-subtle">TTM FCF</span>
                      <span className="text-nv-ink">{sf.ttmFcfCr != null ? formatInrCr(sf.ttmFcfCr) : '—'}</span>
                    </div>
                  </div>
                </div>
              )}

              {/* Commodity & FX Exposure */}
              <div className="pt-2 border-t border-nv-border space-y-1">
                <div className="text-[9.5px] font-bold text-nv-primary">COMMODITY &amp; FX</div>
                <div className="text-[10.5px] text-nv-ink">
                  {exp.primaryCommodity} · {exp.primaryFxPair} (
                  {exp.fxDirection === 'WEAK_INR_HELPS'
                    ? 'Weak INR +'
                    : exp.fxDirection === 'STRONG_INR_HELPS'
                    ? 'Strong INR +'
                    : 'Neutral'}
                  )
                </div>
                <div className="text-[10px] text-nv-ink-muted leading-snug">{exp.rationale}</div>
              </div>

              {/* Direct Actions */}
              <div className="pt-2 border-t border-nv-border grid grid-cols-3 gap-1">
                <button
                  type="button"
                  onClick={() => onInspectStock(inspectedStock.ticker)}
                  className="py-1.5 bg-nv-primary text-nv-on-primary font-bold text-[10px] cursor-pointer"
                >
                  DOSSIER
                </button>
                {onOpenChart && (
                  <button
                    type="button"
                    onClick={() => onOpenChart(inspectedStock.ticker)}
                    className="py-1.5 bg-nv-surface-2 border border-nv-border text-nv-ink text-[10px] inline-flex items-center justify-center gap-1 cursor-pointer hover:border-nv-primary"
                  >
                    <CandlestickChart className="w-3 h-3" />
                    CHART
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => openPrintableTearsheet(inspectedStock)}
                  className="py-1.5 bg-nv-surface-2 border border-nv-border text-nv-ink text-[10px] inline-flex items-center justify-center gap-1 cursor-pointer hover:border-nv-primary"
                >
                  <Printer className="w-3 h-3" />
                  PDF
                </button>
              </div>
            </div>
          );
        })() : (
          <div className="p-4 text-xs text-nv-ink-subtle font-mono">Select any stock row.</div>
        )}
      </div>
    </div>
  );
};
