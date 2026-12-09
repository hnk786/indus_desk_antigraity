import React, { useMemo } from 'react';
import { Coins, Zap } from 'lucide-react';
import type {
  CalendarEvent,
  PortfolioHolding,
  Reg30Disclosure,
  StockRecord,
} from '../../types/market';
import {
  computePortfolioDividendIncome,
  computePostEarningsReactions,
} from '../../utils/phase5Engines';

interface PortfolioDividendIncomePanelProps {
  holdings: PortfolioHolding[];
  stocks: StockRecord[];
  events: CalendarEvent[];
  onInspectStock: (ticker: string) => void;
}

export const PortfolioDividendIncomePanel: React.FC<PortfolioDividendIncomePanelProps> = ({
  holdings,
  stocks,
  events,
  onInspectStock,
}) => {
  const summary = useMemo(
    () => computePortfolioDividendIncome(holdings, stocks, events),
    [holdings, stocks, events]
  );

  if (summary.rows.length === 0) return null;

  return (
    <div
      className="bg-nv-surface border border-nv-border rounded-lg p-3.5 space-y-3"
      data-testid="portfolio-dividend-income-panel"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <Coins className="w-4 h-4 text-nv-positive" />
          <h3 className="text-xs font-semibold text-nv-ink">
            My Portfolio Annual Dividend Cashflow Tracker
          </h3>
        </div>
        <span className="text-[11px] font-mono text-nv-ink-muted">
          {summary.dividendPayersCount} dividend payers · {summary.upcomingHoldingExDatesCount}{' '}
          upcoming ex-dates in holdings
        </span>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
        <div className="bg-nv-canvas border border-nv-border rounded px-3 py-2">
          <div className="text-[10.5px] uppercase tracking-wider text-nv-ink-muted">
            Est. Annual Dividend
          </div>
          <div className="mt-0.5 font-mono text-base font-bold text-nv-positive">
            ₹{summary.totalAnnualDividendInr.toLocaleString('en-IN')}
          </div>
        </div>
        <div className="bg-nv-canvas border border-nv-border rounded px-3 py-2">
          <div className="text-[10.5px] uppercase tracking-wider text-nv-ink-muted">
            Monthly Avg Passive
          </div>
          <div className="mt-0.5 font-mono text-base font-bold text-nv-ink">
            ₹{summary.avgMonthlyDividendInr.toLocaleString('en-IN')} / mo
          </div>
        </div>
        <div className="bg-nv-canvas border border-nv-border rounded px-3 py-2">
          <div className="text-[10.5px] uppercase tracking-wider text-nv-ink-muted">
            Portfolio Div. Yield
          </div>
          <div className="mt-0.5 font-mono text-base font-bold text-nv-info">
            {summary.weightedYieldPct.toFixed(2)}%
          </div>
        </div>
        <div className="bg-nv-canvas border border-nv-border rounded px-3 py-2">
          <div className="text-[10.5px] uppercase tracking-wider text-nv-ink-muted">
            Yield on Cost (YOC)
          </div>
          <div className="mt-0.5 font-mono text-base font-bold text-nv-accent">
            {summary.weightedYieldOnCostPct.toFixed(2)}%
          </div>
        </div>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-left border-collapse text-xs">
          <thead>
            <tr className="border-b border-nv-border bg-nv-canvas/60 text-[10.5px] uppercase text-nv-ink-muted font-mono">
              <th className="py-1.5 px-2.5">Holding</th>
              <th className="py-1.5 px-2 text-right">Qty</th>
              <th className="py-1.5 px-2 text-right">CMP</th>
              <th className="py-1.5 px-2 text-right">Yield %</th>
              <th className="py-1.5 px-2 text-right">YOC %</th>
              <th className="py-1.5 px-2 text-right">Est. Annual ₹</th>
              <th className="py-1.5 px-2.5">Upcoming Ex-Date</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-nv-border font-mono">
            {summary.rows.slice(0, 10).map((r) => (
              <tr key={r.ticker} className="hover:bg-nv-surface-hover/50">
                <td className="py-1.5 px-2.5">
                  <button
                    type="button"
                    onClick={() => onInspectStock(r.ticker)}
                    className="font-bold text-nv-ink hover:text-nv-info cursor-pointer"
                  >
                    {r.ticker}
                  </button>
                  <span className="ml-1.5 text-[10.5px] font-sans text-nv-ink-subtle">
                    {r.sector}
                  </span>
                </td>
                <td className="py-1.5 px-2 text-right text-nv-ink">{r.quantity}</td>
                <td className="py-1.5 px-2 text-right text-nv-ink">
                  ₹{r.cmp.toLocaleString('en-IN')}
                </td>
                <td className="py-1.5 px-2 text-right text-nv-info">
                  {r.dividendYieldPct.toFixed(2)}%
                </td>
                <td className="py-1.5 px-2 text-right text-nv-accent">
                  {r.yieldOnCostPct.toFixed(2)}%
                </td>
                <td className="py-1.5 px-2 text-right font-semibold text-nv-positive">
                  ₹{r.estAnnualDividendIncomeInr.toLocaleString('en-IN')}
                </td>
                <td className="py-1.5 px-2.5 font-sans text-[11px] text-nv-ink-muted">
                  {r.upcomingExDate ? (
                    <span className="text-nv-positive font-mono">{r.upcomingExDate}</span>
                  ) : (
                    '—'
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};

interface PostEarningsReactionPanelProps {
  events: CalendarEvent[];
  stocks: StockRecord[];
  disclosures?: Reg30Disclosure[];
  portfolioTickers?: string[];
  onInspectStock: (ticker: string) => void;
}

export const PostEarningsReactionPanel: React.FC<PostEarningsReactionPanelProps> = ({
  events,
  stocks,
  disclosures = [],
  portfolioTickers = [],
  onInspectStock,
}) => {
  const [mineOnly, setMineOnly] = React.useState(false);
  const myBookSet = useMemo(
    () => new Set(portfolioTickers.map((t) => t.toUpperCase())),
    [portfolioTickers]
  );

  const allRows = useMemo(
    () => computePostEarningsReactions(events, stocks, disclosures),
    [events, stocks, disclosures]
  );

  const rows = useMemo(
    () => (mineOnly ? allRows.filter((r) => myBookSet.has(r.ticker.toUpperCase())) : allRows),
    [allRows, mineOnly, myBookSet]
  );

  if (allRows.length === 0) return null;

  return (
    <div
      className="bg-nv-surface border border-nv-border rounded-lg p-3.5 space-y-2.5"
      data-testid="post-earnings-reaction-panel"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <Zap className="w-4 h-4 text-nv-accent" />
          <h3 className="text-xs font-semibold text-nv-ink">
            4-Quarter Post-Earnings Reaction Intelligence &amp; F&amp;O IV Crush Radar
          </h3>
        </div>
        <div className="flex items-center gap-2.5">
          {myBookSet.size > 0 && (
            <label className="inline-flex items-center gap-1.5 text-[11px] text-nv-ink-2 cursor-pointer">
              <input
                type="checkbox"
                checked={mineOnly}
                onChange={(e) => setMineOnly(e.target.checked)}
                className="accent-nv-accent"
              />
              <span>My Holdings &amp; Watchlist Only</span>
            </label>
          )}
          <span className="text-[11px] font-mono text-nv-ink-muted">
            ±1D dispersion, 4Q Beat/Miss &amp; event risk ({rows.length} scheduled)
          </span>
        </div>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-left border-collapse text-xs">
          <thead>
            <tr className="border-b border-nv-border bg-nv-canvas/60 text-[10.5px] uppercase text-nv-ink-muted font-mono">
              <th className="py-1.5 px-2.5">Date</th>
              <th className="py-1.5 px-2.5">Company</th>
              <th className="py-1.5 px-2 text-right">Typical Move</th>
              <th className="py-1.5 px-2 text-right">Avg 5D Drift</th>
              <th className="py-1.5 px-2.5">Past 4 Quarters (1D)</th>
              <th className="py-1.5 px-2.5">Behavioral Tag</th>
              <th className="py-1.5 px-2.5">Options Risk</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-nv-border">
            {rows.slice(0, 14).map((r) => {
              const isYours = myBookSet.has(r.ticker.toUpperCase());
              return (
              <tr key={r.eventId} className="hover:bg-nv-surface-hover/50">
                <td className="py-1.5 px-2.5 font-mono text-[11px] text-nv-ink-muted whitespace-nowrap">
                  {r.date}
                </td>
                <td className="py-1.5 px-2.5">
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => onInspectStock(r.ticker)}
                      className="font-mono font-bold text-nv-ink hover:text-nv-info cursor-pointer"
                    >
                      {r.ticker}
                    </button>
                    {isYours && (
                      <span className="px-1 py-0 text-[9.5px] font-mono font-semibold rounded bg-nv-accent/15 text-nv-accent border border-nv-accent/35">
                        Yours
                      </span>
                    )}
                    {r.isFno && (
                      <span className="text-[9.5px] font-mono text-nv-info">F&amp;O</span>
                    )}
                  </div>
                  <div className="text-[10.5px] text-nv-ink-subtle truncate max-w-[160px]">
                    {r.sector}
                  </div>
                </td>
                <td className="py-1.5 px-2 text-right font-mono font-semibold text-nv-accent">
                  ±{r.avgPost1dAbsMovePct.toFixed(1)}%
                </td>
                <td
                  className={`py-1.5 px-2 text-right font-mono ${
                    r.avgPost5dReturnPct >= 0 ? 'text-nv-positive' : 'text-nv-negative'
                  }`}
                >
                  {r.avgPost5dReturnPct >= 0 ? '+' : ''}
                  {r.avgPost5dReturnPct.toFixed(1)}%
                </td>
                <td className="py-1.5 px-2.5">
                  <div className="flex items-center gap-1 font-mono text-[10px]">
                    {r.quartersHistory.map((q) => (
                      <span
                        key={q.quarter}
                        title={`${q.quarter}: ${q.status} (1D ${q.move1dPct >= 0 ? '+' : ''}${q.move1dPct}%, 5D ${q.move5dPct >= 0 ? '+' : ''}${q.move5dPct}%)`}
                        className={`px-1.5 py-0.5 rounded border ${
                          q.status === 'BEAT'
                            ? 'bg-nv-positive/12 text-nv-positive border-nv-positive/30'
                            : q.status === 'MISS'
                            ? 'bg-nv-negative/12 text-nv-negative border-nv-negative/30'
                            : 'bg-nv-canvas text-nv-ink-muted border-nv-border'
                        }`}
                      >
                        {q.quarter} {q.move1dPct >= 0 ? '+' : ''}{q.move1dPct}%
                      </span>
                    ))}
                  </div>
                </td>
                <td className="py-1.5 px-2.5 text-[11px] text-nv-ink-2">
                  <div>{r.behavioralTag}</div>
                  <div className="text-[10px] text-nv-ink-subtle">{r.recentBeatStreakLabel}</div>
                </td>
                <td className="py-1.5 px-2.5 font-mono text-[11px]">
                  <span
                    className={
                      r.ivExpansionRisk === 'HIGH_IV_CRUSH'
                        ? 'text-nv-negative font-semibold'
                        : r.ivExpansionRisk === 'MODERATE_EVENT_VOL'
                        ? 'text-nv-accent'
                        : 'text-nv-ink-subtle'
                    }
                  >
                    {r.ivExpansionRisk === 'HIGH_IV_CRUSH'
                      ? 'High IV Crush'
                      : r.ivExpansionRisk === 'MODERATE_EVENT_VOL'
                      ? 'Moderate F&O'
                      : 'Cash Only'}
                  </span>
                </td>
              </tr>
            )})}
          </tbody>
        </table>
      </div>
    </div>
  );
};
