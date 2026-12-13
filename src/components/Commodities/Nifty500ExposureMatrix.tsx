import React, { useMemo, useState } from 'react';
import { Search } from 'lucide-react';
import {
  getStockCommodityFxExposure,
  type CommodityGroup,
  type FxDirection,
} from '../../data/commodityFxExposureMap';
import { isNiftyFnoTicker } from '../../data/nseUniverses';
import type { StockRecord } from '../../types/market';

interface Nifty500ExposureMatrixProps {
  stocks: StockRecord[];
  onInspectStock: (ticker: string) => void;
}

const COMM_GROUPS: Array<{ id: 'ALL' | CommodityGroup; label: string }> = [
  { id: 'ALL', label: 'All Commodities' },
  { id: 'BRENT_CRUDE', label: 'Brent Crude' },
  { id: 'NATURAL_GAS', label: 'Natural Gas' },
  { id: 'STEEL_IRON_ORE', label: 'Steel / Iron Ore' },
  { id: 'METALS_LME', label: 'LME Metals' },
  { id: 'GOLD_PRECIOUS', label: 'Gold / Precious' },
  { id: 'AGRI_PALM_OIL', label: 'Agri / Palm Oil' },
  { id: 'CHEMICALS_API', label: 'Chem / API' },
  { id: 'COAL_POWER', label: 'Coal / Power' },
  { id: 'RATES_DOMESTIC', label: 'Rates / Low Comm.' },
];

export const Nifty500ExposureMatrix: React.FC<Nifty500ExposureMatrixProps> = ({
  stocks,
  onInspectStock,
}) => {
  const [group, setGroup] = useState<'ALL' | CommodityGroup>('ALL');
  const [fx, setFx] = useState<'ALL' | FxDirection>('ALL');
  const [fnoOnly, setFnoOnly] = useState(false);
  const [query, setQuery] = useState('');

  const mapped = useMemo(
    () => stocks.map((stock) => ({ stock, exp: getStockCommodityFxExposure(stock) })),
    [stocks]
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return mapped.filter(({ stock, exp }) => {
      if (group !== 'ALL' && exp.commodityGroup !== group) return false;
      if (fx !== 'ALL' && exp.fxDirection !== fx) return false;
      if (fnoOnly && !isNiftyFnoTicker(stock.ticker)) return false;
      if (
        q &&
        !stock.ticker.toLowerCase().includes(q) &&
        !stock.name.toLowerCase().includes(q) &&
        !exp.primaryCommodity.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [mapped, group, fx, fnoOnly, query]);

  return (
    <section
      data-testid="nifty500-commodity-fx-matrix"
      className="bg-nv-surface border border-nv-border rounded-lg overflow-hidden"
    >
      <div className="p-3.5 border-b border-nv-border space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="type-section text-nv-ink">
              Nifty 500 Commodity &amp; FX Exposure Matrix
            </h2>
            <p className="text-[11px] text-nv-ink-muted">
              Showing {filtered.length} / {stocks.length} stocks mapped to primary commodity &amp; currency sensitivity.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-nv-ink-subtle absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search ticker or commodity..."
                className="h-7 pl-8 pr-2.5 text-xs rounded bg-nv-canvas border border-nv-border text-nv-ink focus:outline-none focus:border-nv-accent"
              />
            </div>
            <label className="inline-flex items-center gap-1.5 h-7 px-2 rounded border border-nv-border bg-nv-canvas text-[11px] font-semibold cursor-pointer select-none">
              <input
                type="checkbox"
                checked={fnoOnly}
                onChange={(e) => setFnoOnly(e.target.checked)}
                className="accent-nv-accent cursor-pointer"
              />
              <span>F&amp;O Only</span>
            </label>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {COMM_GROUPS.map((g) => (
            <button
              key={g.id}
              type="button"
              onClick={() => setGroup(g.id)}
              className={`px-2 py-0.5 rounded border text-[10.5px] font-medium cursor-pointer ${
                group === g.id
                  ? 'bg-nv-primary text-nv-on-primary border-nv-primary'
                  : 'bg-nv-canvas border-nv-border text-nv-ink-muted hover:text-nv-ink'
              }`}
            >
              {g.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-1.5 text-[10.5px]">
          <span className="text-nv-ink-subtle font-mono uppercase">FX:</span>
          {([
            ['ALL', 'All FX'],
            ['WEAK_INR_HELPS', 'Weak INR Helps'],
            ['STRONG_INR_HELPS', 'Strong INR Helps'],
            ['NEUTRAL', 'Neutral'],
          ] as const).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setFx(id)}
              className={`px-2 py-0.5 rounded border cursor-pointer ${
                fx === id
                  ? 'bg-nv-accent/15 border-nv-accent/50 text-nv-accent font-semibold'
                  : 'bg-nv-canvas border-nv-border text-nv-ink-muted hover:text-nv-ink'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="overflow-x-auto max-h-[460px]">
        <table className="w-full text-xs border-collapse">
          <thead className="sticky top-0 bg-nv-chrome border-b border-nv-border text-[10px] uppercase tracking-wider text-nv-ink-muted">
            <tr>
              <th className="text-left px-3 py-2">Ticker</th>
              <th className="text-left px-2 py-2">Primary Commodity</th>
              <th className="text-left px-2 py-2">Impact</th>
              <th className="text-left px-2 py-2">FX Pair &amp; Bias</th>
              <th className="text-left px-2 py-2">Transmission Rationale</th>
              <th className="text-right px-3 py-2">Basis</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-nv-border/60">
            {filtered.slice(0, 150).map(({ stock, exp }) => (
              <tr
                key={stock.ticker}
                onClick={() => onInspectStock(stock.ticker)}
                className="hover:bg-nv-surface-hover/70 cursor-pointer"
              >
                <td className="px-3 py-2 font-mono font-semibold text-nv-ink whitespace-nowrap">
                  {stock.ticker}
                </td>
                <td className="px-2 py-2 text-nv-ink-2 whitespace-nowrap">
                  {exp.primaryCommodity}
                </td>
                <td className="px-2 py-2 whitespace-nowrap">
                  <span
                    className={`px-1.5 py-0.5 rounded border text-[9.5px] font-mono font-semibold ${
                      exp.commodityDirection === 'BENEFICIARY'
                        ? 'bg-nv-positive/12 text-nv-positive border-nv-positive/35'
                        : exp.commodityDirection === 'COST_HEADWIND'
                        ? 'bg-nv-negative/12 text-nv-negative border-nv-negative/35'
                        : 'bg-nv-canvas text-nv-ink-muted border-nv-border'
                    }`}
                  >
                    {exp.commodityDirection.replace('_', ' ')}
                  </span>
                </td>
                <td className="px-2 py-2 whitespace-nowrap">
                  <span className="font-mono text-nv-ink">{exp.primaryFxPair}</span>{' '}
                  <span
                    className={`text-[10px] font-semibold ${
                      exp.fxDirection === 'WEAK_INR_HELPS'
                        ? 'text-nv-positive'
                        : exp.fxDirection === 'STRONG_INR_HELPS'
                        ? 'text-nv-info'
                        : 'text-nv-ink-subtle'
                    }`}
                  >
                    {exp.fxDirection === 'WEAK_INR_HELPS'
                      ? '(Weak INR +)'
                      : exp.fxDirection === 'STRONG_INR_HELPS'
                      ? '(Strong INR +)'
                      : '(Neutral)'}
                  </span>
                </td>
                <td className="px-2 py-2 text-[11px] text-nv-ink-muted max-w-[300px] truncate">
                  {exp.rationale}
                </td>
                <td className="px-3 py-2 text-right font-mono text-[9.5px] text-nv-ink-subtle whitespace-nowrap">
                  {exp.basis === 'TICKER_EXACT' ? 'EXACT' : exp.basis === 'INDUSTRY_MAP' ? 'INDUSTRY' : 'SECTOR'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
};
