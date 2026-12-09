import React, { useMemo, useState } from 'react';
import { Flame, Info, ShieldCheck } from 'lucide-react';
import type { InsiderTradeAction, KmpInsiderTrade, KmpRole } from '../../types/market';
import {
  computeInsiderSentimentRatio,
  detectKmpClusterBuys,
} from '../../utils/filingsUtils';
import { formatInr } from '../../utils/analytics';

interface KmpInsiderLedgerTableProps {
  trades: KmpInsiderTrade[];
  onInspectStock?: (ticker: string) => void;
  compact?: boolean;
  hideTickerColumn?: boolean;
}

type RoleFilter = 'ALL' | 'KMP_ONLY' | 'PROMOTERS_ONLY';
type ActionFilter = 'ALL' | 'OPEN_MARKET_BUY' | 'OPEN_MARKET_SELL' | 'ESOP_TRANSFER';

function roleBadgeClass(role: KmpRole): string {
  switch (role) {
    case 'MD & CEO':
      return 'bg-nv-accent/15 text-nv-accent border-nv-accent/35';
    case 'CFO':
      return 'bg-sky-500/15 text-nv-info border-sky-500/35';
    case 'Whole-Time Director':
      return 'bg-teal-500/15 text-teal-700 dark:text-teal-400 border-teal-500/35';
    case 'Promoter Group':
      return 'bg-violet-500/15 text-violet-700 dark:text-violet-300 border-violet-500/35';
    case 'Independent Director':
      return 'bg-nv-positive/15 text-nv-positive border-nv-positive/35';
    default:
      return 'bg-nv-surface-2 text-nv-ink-2 border-nv-border-strong/40';
  }
}

function actionBadgeClass(action: InsiderTradeAction): string {
  switch (action) {
    case 'OPEN MARKET BUY':
      return 'bg-nv-positive/15 text-nv-positive border-nv-positive/35';
    case 'OPEN MARKET SELL':
      return 'bg-nv-negative/15 text-nv-negative border-nv-negative/35';
    case 'INTER-SE TRANSFER':
      return 'bg-nv-accent/15 text-nv-accent border-nv-accent/35';
    default:
      return 'bg-nv-surface-2 text-nv-ink-2 border-nv-border-strong/50';
  }
}

export const KmpInsiderLedgerTable: React.FC<KmpInsiderLedgerTableProps> = ({
  trades,
  onInspectStock,
  compact = false,
  hideTickerColumn = false,
}) => {
  const [roleFilter, setRoleFilter] = useState<RoleFilter>('ALL');
  const [actionFilter, setActionFilter] = useState<ActionFilter>('ALL');
  const [minValueCr, setMinValueCr] = useState<number>(0);

  // Detect 30-day KMP cluster buys on full unfiltered trade set so badges remain accurate
  const clusterMap = useMemo(() => detectKmpClusterBuys(trades, 30), [trades]);
  const clusterList = useMemo(() => Object.values(clusterMap), [clusterMap]);

  const filteredTrades = useMemo(() => {
    return trades.filter((t) => {
      if (roleFilter === 'KMP_ONLY' && !t.isKmpOrDirector) return false;
      if (roleFilter === 'PROMOTERS_ONLY' && t.role !== 'Promoter Group') return false;
      if (actionFilter === 'OPEN_MARKET_BUY' && t.action !== 'OPEN MARKET BUY') return false;
      if (actionFilter === 'OPEN_MARKET_SELL' && t.action !== 'OPEN MARKET SELL') return false;
      if (
        actionFilter === 'ESOP_TRANSFER' &&
        t.action !== 'ESOP ALLOTMENT' &&
        t.action !== 'INTER-SE TRANSFER'
      ) {
        return false;
      }
      if (minValueCr > 0 && t.dealValueCr < minValueCr) return false;
      return true;
    });
  }, [trades, roleFilter, actionFilter, minValueCr]);

  const sentiment = useMemo(() => computeInsiderSentimentRatio(filteredTrades), [filteredTrades]);

  return (
    <div className="space-y-3" data-testid="kmp-insider-ledger">
      {/* Open-Market Sentiment Ratio Strip (ESOP Excluded) + Cluster Buy Banner */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3">
        <div className="lg:col-span-7 bg-nv-surface border border-nv-border rounded-lg p-3 flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-0.5">
            <div className="flex items-center gap-1.5 text-[11px] uppercase tracking-wider text-nv-ink-muted font-semibold">
              <ShieldCheck className="w-3.5 h-3.5 text-nv-positive" />
              Open-Market Insider Sentiment (ESOPs Excluded)
            </div>
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs num">
              <span className="text-nv-positive font-semibold whitespace-nowrap">
                Buys: ₹{sentiment.openMarketBuyValueCr.toFixed(2)} Cr ({sentiment.openMarketBuyCount})
              </span>
              <span className="text-nv-ink-subtle">|</span>
              <span className="text-nv-negative font-semibold whitespace-nowrap">
                Sells: ₹{sentiment.openMarketSellValueCr.toFixed(2)} Cr ({sentiment.openMarketSellCount})
              </span>
              <span className="text-nv-ink-subtle">|</span>
              <span className="text-nv-ink font-semibold whitespace-nowrap">
                Ratio:{' '}
                {sentiment.buyToSellValueRatio === null
                  ? 'BUY-ONLY'
                  : `${sentiment.buyToSellValueRatio.toFixed(2)}x`}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-1.5 text-[11px] font-mono text-nv-ink-muted bg-nv-canvas border border-nv-border rounded px-2 py-1">
            <Info className="w-3 h-3 text-nv-accent shrink-0" />
            <span>
              Excluded: {sentiment.excludedEsopCount} ESOP · {sentiment.excludedTransferCount} Transfer
            </span>
          </div>
        </div>

        <div className="lg:col-span-5 bg-nv-surface border border-nv-positive/35 rounded-lg p-3 flex flex-col justify-center gap-1.5">
          <div className="flex items-center gap-1.5 text-[11px] font-mono font-bold text-nv-positive uppercase tracking-wider">
            <Flame className="w-3.5 h-3.5 text-nv-accent" />
            HIGH-CONVICTION KMP CLUSTER BUYS (30D WINDOW)
          </div>
          {clusterList.length > 0 ? (
            <div className="flex flex-wrap items-center gap-1.5">
              {clusterList.map((cl) => (
                <button
                  key={cl.ticker}
                  type="button"
                  onClick={() => onInspectStock?.(cl.ticker)}
                  className="inline-flex items-center gap-1.5 px-2 py-1 text-[11px] font-mono bg-nv-positive/12 hover:bg-nv-positive/20 text-nv-positive border border-nv-positive/35 rounded cursor-pointer whitespace-nowrap"
                >
                  <strong className="text-nv-ink">{cl.ticker}</strong>
                  <span>
                    {cl.distinctKmpCount} KMPs · ₹{cl.totalValueCr.toFixed(2)} Cr
                  </span>
                </button>
              ))}
            </div>
          ) : (
            <span className="text-[11px] text-nv-ink-muted">
              No multi-KMP open-market buy cluster active in current filter.
            </span>
          )}
        </div>
      </div>

      {/* Filter Controls */}
      <div className="bg-nv-surface border border-nv-border rounded-lg overflow-hidden">
        <div className="px-3.5 py-2.5 bg-nv-chrome border-b border-nv-border flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            {/* Role Filter */}
            <div className="inline-flex items-center gap-0.5 bg-nv-canvas p-0.5 rounded border border-nv-border">
              {(
                [
                  { id: 'ALL', label: 'All Insiders' },
                  { id: 'KMP_ONLY', label: 'KMP & Directors Only' },
                  { id: 'PROMOTERS_ONLY', label: 'Promoters Only' },
                ] as { id: RoleFilter; label: string }[]
              ).map((r) => (
                <button
                  key={r.id}
                  type="button"
                  data-testid={`pit-role-${r.id}`}
                  onClick={() => setRoleFilter(r.id)}
                  className={`px-2 py-1 text-[11px] font-medium rounded cursor-pointer whitespace-nowrap ${
                    roleFilter === r.id
                      ? 'bg-nv-surface-2 text-nv-ink'
                      : 'text-nv-ink-muted hover:text-nv-ink'
                  }`}
                >
                  {r.label}
                </button>
              ))}
            </div>

            {/* Action Filter */}
            <div className="inline-flex items-center gap-0.5 bg-nv-canvas p-0.5 rounded border border-nv-border">
              {(
                [
                  { id: 'ALL', label: 'All Actions' },
                  { id: 'OPEN_MARKET_BUY', label: 'Open Market Buys' },
                  { id: 'OPEN_MARKET_SELL', label: 'Open Market Sells' },
                  { id: 'ESOP_TRANSFER', label: 'ESOP / Transfers' },
                ] as { id: ActionFilter; label: string }[]
              ).map((a) => (
                <button
                  key={a.id}
                  type="button"
                  data-testid={`pit-action-${a.id}`}
                  onClick={() => setActionFilter(a.id)}
                  className={`px-2 py-1 text-[11px] font-medium rounded cursor-pointer whitespace-nowrap ${
                    actionFilter === a.id
                      ? 'bg-nv-surface-2 text-nv-ink'
                      : 'text-nv-ink-muted hover:text-nv-ink'
                  }`}
                >
                  {a.label}
                </button>
              ))}
            </div>
          </div>

          {/* Min Trade Value (INR Cr) */}
          <div className="flex items-center gap-2">
            <label className="text-[11px] text-nv-ink-muted whitespace-nowrap">Min Value:</label>
            <select
              value={minValueCr}
              onChange={(e) => setMinValueCr(Number(e.target.value))}
              aria-label="Minimum insider trade value in INR Cr"
              className="px-2 py-1 text-[11px] font-mono bg-nv-canvas border border-nv-border rounded text-nv-ink focus:outline-none focus:border-nv-accent"
            >
              <option value={0}>All Values</option>
              <option value={1}>≥ ₹1 Cr</option>
              <option value={5}>≥ ₹5 Cr</option>
              <option value={10}>≥ ₹10 Cr</option>
              <option value={50}>≥ ₹50 Cr</option>
            </select>
            <span className="num text-[11px] text-nv-ink-subtle">
              {filteredTrades.length} filing(s)
            </span>
          </div>
        </div>

        {/* SEBI PIT Form C Table */}
        <div className="overflow-x-auto">
          <table className={`w-full border-collapse ${compact ? 'text-[11px]' : 'text-xs'}`}>
            <thead>
              <tr className="bg-nv-chrome border-b border-nv-border text-[11px] uppercase tracking-wider text-nv-ink-muted">
                <th className={`text-left font-medium py-2 whitespace-nowrap ${compact ? 'px-2' : 'px-3'}`}>Date</th>
                {!hideTickerColumn && (
                  <th className="text-left font-medium px-2.5 py-2 whitespace-nowrap">Ticker</th>
                )}
                <th className={`text-left font-medium py-2 whitespace-nowrap ${compact ? 'px-2' : 'px-2.5'}`}>Insider Name</th>
                <th className={`text-left font-medium py-2 whitespace-nowrap ${compact ? 'px-2' : 'px-2.5'}`}>Role</th>
                <th className={`text-left font-medium py-2 whitespace-nowrap ${compact ? 'px-2' : 'px-2.5'}`}>Action</th>
                <th className={`text-right font-medium py-2 whitespace-nowrap ${compact ? 'px-2' : 'px-2.5'}`}>Qty</th>
                <th className={`text-right font-medium py-2 whitespace-nowrap ${compact ? 'px-2' : 'px-2.5'}`}>Avg Price</th>
                <th className={`text-right font-medium py-2 whitespace-nowrap ${compact ? 'px-2' : 'px-2.5'}`}>Value (Cr)</th>
                <th className={`text-right font-medium py-2 whitespace-nowrap ${compact ? 'px-2' : 'px-2.5'}`}>Pre → Post %</th>
                {!compact && (
                  <th className="text-center font-medium px-3 py-2 whitespace-nowrap">Exch</th>
                )}
              </tr>
            </thead>
            <tbody className="divide-y divide-nv-border/60">
              {filteredTrades.length === 0 ? (
                <tr>
                  <td
                    colSpan={hideTickerColumn ? (compact ? 8 : 9) : compact ? 9 : 10}
                    className="px-4 py-6 text-center text-xs text-nv-ink-subtle"
                  >
                    No SEBI PIT Reg. 7(2) Form C disclosures match the active filter criteria.
                  </td>
                </tr>
              ) : (
                filteredTrades.map((t) => {
                  const cluster = clusterMap[t.ticker];
                  const isClusterTrade = Boolean(
                    cluster && t.isKmpOrDirector && t.action === 'OPEN MARKET BUY'
                  );
                  const cellPad = compact ? 'px-2 py-2' : 'px-2.5 py-2';
                  return (
                    <tr
                      key={t.id}
                      className="hover:bg-nv-surface-hover/70 transition-colors"
                    >
                      <td className={`num text-nv-ink-muted whitespace-nowrap ${compact ? 'px-2 py-2' : 'px-3 py-2'}`}>
                        {t.disclosureDate}
                      </td>
                      {!hideTickerColumn && (
                        <td className="px-2.5 py-2 whitespace-nowrap">
                          <div className="flex flex-col gap-0.5">
                            <button
                              type="button"
                              onClick={() => onInspectStock?.(t.ticker)}
                              className="num text-left font-bold text-nv-ink hover:text-nv-accent cursor-pointer"
                            >
                              {t.ticker}
                            </button>
                            {isClusterTrade && !compact && (
                              <span
                                data-testid={`cluster-buy-badge-${t.ticker}`}
                                className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[11px] font-mono font-bold text-nv-positive bg-nv-positive/12 border border-nv-positive/35 rounded w-fit"
                              >
                                HIGH-CONVICTION KMP CLUSTER BUY
                              </span>
                            )}
                          </div>
                        </td>
                      )}
                      <td className={`${cellPad} text-nv-ink font-medium whitespace-nowrap`}>
                        {t.insiderName}
                      </td>
                      <td className={`${cellPad} whitespace-nowrap`}>
                        <span
                          className={`inline-block px-1.5 py-0.5 text-[11px] font-mono font-semibold rounded border ${roleBadgeClass(
                            t.role
                          )}`}
                        >
                          {t.role}
                        </span>
                      </td>
                      <td className={`${cellPad} whitespace-nowrap`}>
                        <span
                          className={`inline-block px-1.5 py-0.5 text-[11px] font-mono font-semibold rounded border ${actionBadgeClass(
                            t.action
                          )}`}
                        >
                          {t.action}
                        </span>
                      </td>
                      <td className={`num text-right ${cellPad} text-nv-ink-2 whitespace-nowrap`}>
                        {t.quantity.toLocaleString('en-IN')}
                      </td>
                      <td className={`num text-right ${cellPad} text-nv-ink-2 whitespace-nowrap`}>
                        {formatInr(t.avgPriceInr, 1)}
                      </td>
                      <td className={`num text-right ${cellPad} font-semibold text-nv-ink whitespace-nowrap`}>
                        ₹{t.dealValueCr.toFixed(2)} Cr
                      </td>
                      <td className={`num text-right ${cellPad} text-nv-ink-muted whitespace-nowrap`}>
                        {t.preHoldingPct.toFixed(3)}% →{' '}
                        <span className="text-nv-ink">{t.postHoldingPct.toFixed(3)}%</span>
                      </td>
                      {!compact && (
                        <td className="num text-center px-3 py-2 text-[11px] font-mono text-nv-ink-muted whitespace-nowrap">
                          {t.exchange}
                        </td>
                      )}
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
