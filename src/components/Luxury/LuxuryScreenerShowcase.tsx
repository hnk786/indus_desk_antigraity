import React, { useMemo, useState } from 'react';
import { CandlestickChart, LayoutGrid, List, Printer, SlidersHorizontal } from 'lucide-react';
import { extractStockVgmFactors } from '../../../server/engines/vgmEngine';
import { isNiftyFnoTicker } from '../../data/nseUniverses';
import type { Grade, StockRecord } from '../../types/market';
import { formatInr } from '../../utils/analytics';
import { getDisplaySector } from '../../utils/stockDisplay';
import { getStockCommodityFxExposure } from '../../data/commodityFxExposureMap';
import { openPrintableTearsheet } from '../../utils/tearsheetExport';

interface LuxuryScreenerShowcaseProps {
  stocks: StockRecord[];
  onInspectStock: (ticker: string) => void;
  onOpenChart?: (ticker: string) => void;
  onToggleFullWorkbench: () => void;
  fullWorkbenchOpen: boolean;
}

export const LuxuryScreenerShowcase: React.FC<LuxuryScreenerShowcaseProps> = ({
  stocks,
  onInspectStock,
  onOpenChart,
  onToggleFullWorkbench,
  fullWorkbenchOpen,
}) => {
  const [viewMode, setViewMode] = useState<'GALLERY' | 'LEDGER'>('GALLERY');
  const [gradeFilter, setGradeFilter] = useState<'ALL' | Grade>('ALL');
  const [fnoOnly, setFnoOnly] = useState(false);

  const counts = useMemo(() => {
    const map: Record<'ALL' | Grade, number> = { ALL: 0, A: 0, B: 0, C: 0, D: 0, F: 0 };
    const pool = fnoOnly ? stocks.filter((s) => isNiftyFnoTicker(s.ticker)) : stocks;
    map.ALL = pool.length;
    for (const s of pool) {
      if (s.vgmGrade in map) map[s.vgmGrade] += 1;
    }
    return map;
  }, [stocks, fnoOnly]);

  const rows = useMemo(() => {
    const pool = stocks.filter((s) => {
      if (fnoOnly && !isNiftyFnoTicker(s.ticker)) return false;
      if (gradeFilter !== 'ALL' && s.vgmGrade !== gradeFilter) return false;
      return true;
    });
    return [...pool]
      .sort((a, b) => (b.vgmScore ?? 0) - (a.vgmScore ?? 0))
      .slice(0, 24)
      .map((stock) => {
        const f = extractStockVgmFactors(stock);
        return {
          stock,
          v: Math.round(f.vScore ?? 0),
          g: Math.round(f.gScore ?? 0),
          m: Math.round(f.mScore ?? 0),
        };
      });
  }, [stocks, fnoOnly, gradeFilter]);

  const total = Math.max(1, counts.ALL);

  return (
    <section
      data-testid="luxury-screener-showcase"
      className="space-y-6 pb-8 mb-8 border-b border-nv-border"
    >
      {/* Editorial Title + Controls */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div>
          <div className="lux-micro-label text-nv-primary">VGM Conviction Index</div>
          <h1 className="font-display text-3xl font-light tracking-[-0.03em] text-nv-ink mt-1">
            Ranked Equities
            <span className="ml-3 text-[14px] font-mono text-nv-ink-subtle font-normal">
              {counts[gradeFilter]} matches
            </span>
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label
            className={`inline-flex items-center gap-1.5 h-8 px-3 rounded-full border text-[11px] font-medium cursor-pointer select-none transition-colors ${
              fnoOnly
                ? 'bg-nv-primary/15 border-nv-primary/50 text-nv-primary'
                : 'bg-nv-surface border-nv-border text-nv-ink-muted hover:text-nv-ink'
            }`}
          >
            <input
              type="checkbox"
              data-testid="luxury-screener-fno-only"
              checked={fnoOnly}
              onChange={(e) => setFnoOnly(e.target.checked)}
              className="accent-nv-primary cursor-pointer"
            />
            <span>F&amp;O Only</span>
          </label>

          <div className="inline-flex items-center p-0.5 rounded-full bg-nv-surface border border-nv-border">
            <button
              type="button"
              onClick={() => setViewMode('GALLERY')}
              className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-medium cursor-pointer transition-colors ${
                viewMode === 'GALLERY'
                  ? 'bg-nv-primary text-nv-on-primary'
                  : 'text-nv-ink-muted hover:text-nv-ink'
              }`}
            >
              <LayoutGrid className="w-3 h-3" />
              <span>Gallery</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('LEDGER')}
              className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-medium cursor-pointer transition-colors ${
                viewMode === 'LEDGER'
                  ? 'bg-nv-primary text-nv-on-primary'
                  : 'text-nv-ink-muted hover:text-nv-ink'
              }`}
            >
              <List className="w-3 h-3" />
              <span>Ledger</span>
            </button>
          </div>

          <button
            type="button"
            onClick={onToggleFullWorkbench}
            className="inline-flex items-center gap-1.5 h-8 px-3.5 rounded-full border border-nv-border bg-nv-surface text-[11px] font-medium text-nv-ink hover:border-nv-border-strong cursor-pointer"
          >
            <SlidersHorizontal className="w-3 h-3" />
            <span>{fullWorkbenchOpen ? 'Hide Full Workbench' : 'Full Filters & AI'}</span>
          </button>
        </div>
      </div>

      {/* Sculptural Grade A–F Pills + Proportional Bar */}
      <div className="space-y-2.5">
        <div className="flex flex-wrap items-center gap-1.5">
          {(['ALL', 'A', 'B', 'C', 'D', 'F'] as const).map((g) => (
            <button
              key={g}
              type="button"
              onClick={() => setGradeFilter(g)}
              className={`px-3 py-1 rounded-full border text-[11px] font-mono cursor-pointer transition-colors ${
                gradeFilter === g
                  ? 'bg-nv-primary text-nv-on-primary border-nv-primary font-semibold'
                  : 'bg-nv-surface border-nv-border text-nv-ink-muted hover:text-nv-ink'
              }`}
            >
              {g === 'ALL' ? 'All Grades' : `Grade ${g}`} · {counts[g]}
            </button>
          ))}
        </div>
        <div className="h-[3px] w-full rounded-full overflow-hidden flex bg-nv-border/60">
          <div className="h-full bg-nv-positive" style={{ width: `${(counts.A / total) * 100}%` }} />
          <div className="h-full bg-nv-primary/80" style={{ width: `${(counts.B / total) * 100}%` }} />
          <div className="h-full bg-nv-ink-subtle/50" style={{ width: `${(counts.C / total) * 100}%` }} />
          <div className="h-full bg-nv-warn/80" style={{ width: `${(counts.D / total) * 100}%` }} />
          <div className="h-full bg-nv-negative" style={{ width: `${(counts.F / total) * 100}%` }} />
        </div>
      </div>

      {/* Gallery Cards vs Editorial Ledger */}
      {viewMode === 'GALLERY' ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {rows.map(({ stock, v, g, m }) => (
            <div
              key={stock.ticker}
              className="group bg-nv-surface border border-nv-border hover:border-nv-border-strong rounded-xl p-5 space-y-4 transition-all"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <button
                    type="button"
                    onClick={() => onInspectStock(stock.ticker)}
                    className="font-display text-lg font-semibold tracking-tight text-nv-ink hover:text-nv-primary cursor-pointer truncate block"
                  >
                    {stock.ticker}
                  </button>
                  <div className="text-[11px] text-nv-ink-subtle truncate">
                    {stock.name} · {getDisplaySector(stock)}
                  </div>
                  {(() => {
                    const exp = getStockCommodityFxExposure(stock);
                    return (
                      <div className="text-[9.5px] font-mono text-nv-ink-subtle/90 truncate mt-0.5">
                        {exp.primaryCommodity.split('/')[0].trim()} ·{' '}
                        {exp.fxDirection === 'WEAK_INR_HELPS'
                          ? 'Weak INR +'
                          : exp.fxDirection === 'STRONG_INR_HELPS'
                          ? 'Strong INR +'
                          : 'FX Neutral'}
                      </div>
                    );
                  })()}
                </div>
                <div className="text-right shrink-0" title="Universe VGM Percentile Rank (0–100) across all Nifty 500 stocks">
                  <div className="num text-xl font-bold text-nv-ink leading-none">
                    {Math.round(stock.vgmScore)}
                    <span className="text-[10px] font-normal text-nv-ink-subtle ml-0.5">p</span>
                  </div>
                  <div className="text-[9.5px] font-mono uppercase tracking-widest text-nv-primary mt-1">
                    Grade {stock.vgmGrade} · Rank
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3 pt-1">
                {([
                  ['Value', v],
                  ['Growth', g],
                  ['Mom.', m],
                ] as const).map(([lbl, val]) => (
                  <div key={lbl} className="space-y-1">
                    <div className="flex justify-between text-[10px] font-mono text-nv-ink-subtle">
                      <span>{lbl}</span>
                      <span className="text-nv-ink-2">{val}</span>
                    </div>
                    <div className="h-[2px] bg-nv-border rounded-full overflow-hidden">
                      <div
                        className="h-full bg-nv-primary rounded-full"
                        style={{ width: `${Math.max(4, Math.min(100, val))}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>

              <div className="pt-3 border-t border-nv-border/70 flex items-center justify-between text-[12px]">
                <div className="flex items-baseline gap-2.5">
                  <span className="num font-semibold text-nv-ink">{formatInr(stock.cmp)}</span>
                  <span
                    className={`num text-[11px] font-medium ${
                      stock.change1dPct >= 0 ? 'text-nv-positive' : 'text-nv-negative'
                    }`}
                  >
                    {stock.change1dPct >= 0 ? '+' : ''}{stock.change1dPct.toFixed(2)}%
                  </span>
                </div>
                <div className="flex items-center gap-1">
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
                    title="Export Tearsheet"
                    className="p-1.5 rounded-full hover:bg-nv-surface-2 text-nv-ink-muted hover:text-nv-ink cursor-pointer"
                  >
                    <Printer className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-nv-border text-[10px] font-mono uppercase tracking-[0.12em] text-nv-ink-subtle">
                <th className="py-3 pr-4">Ticker</th>
                <th className="py-3 px-3">Sector</th>
                <th className="py-3 px-3">Macro</th>
                <th className="py-3 px-3 text-right">VGM</th>
                <th className="py-3 px-3 text-right">V / G / M</th>
                <th className="py-3 px-3 text-right">Price</th>
                <th className="py-3 px-3 text-right">1D %</th>
                <th className="py-3 pl-3 text-right">P/E</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-nv-border/60">
              {rows.map(({ stock, v, g, m }) => (
                <tr
                  key={stock.ticker}
                  onClick={() => onInspectStock(stock.ticker)}
                  className="lux-hairline-row hover:bg-nv-surface/60 transition-colors cursor-pointer"
                >
                  <td className="py-3.5 pr-4">
                    <div className="font-display text-[14px] font-semibold text-nv-ink">
                      {stock.ticker}
                    </div>
                  </td>
                  <td className="py-3.5 px-3 text-[12px] text-nv-ink-muted">
                    {getDisplaySector(stock)}
                  </td>
                  <td className="py-3.5 px-3 text-[10.5px] font-mono text-nv-ink-subtle whitespace-nowrap">
                    {getStockCommodityFxExposure(stock).primaryCommodity.split('/')[0].trim()}
                  </td>
                  <td className="py-3.5 px-3 text-right num">
                    <span className="font-bold text-nv-ink">{Math.round(stock.vgmScore)}</span>
                    <span className="ml-1.5 text-[10px] font-mono text-nv-primary">
                      {stock.vgmGrade}
                    </span>
                  </td>
                  <td className="py-3.5 px-3 text-right num text-[12px] text-nv-ink-muted">
                    {v} · {g} · {m}
                  </td>
                  <td className="py-3.5 px-3 text-right num text-[13px] font-medium text-nv-ink">
                    {formatInr(stock.cmp)}
                  </td>
                  <td
                    className={`py-3.5 px-3 text-right num text-[12px] font-semibold ${
                      stock.change1dPct >= 0 ? 'text-nv-positive' : 'text-nv-negative'
                    }`}
                  >
                    {stock.change1dPct >= 0 ? '+' : ''}{stock.change1dPct.toFixed(2)}%
                  </td>
                  <td className="py-3.5 pl-3 text-right num text-[12px] text-nv-ink-muted">
                    {stock.trailingPe > 0 ? `${stock.trailingPe.toFixed(1)}x` : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
};
