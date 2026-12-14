export type LiveTradeSide = 'LONG' | 'SHORT';
export type LiveTradeStatus = 'OPEN' | 'T1_HIT' | 'T2_HIT' | 'T3_HIT' | 'SL_HIT' | 'CLOSED';

export interface LiveTrackedTrade {
  id: string;
  ticker: string;
  companyName?: string;
  side: LiveTradeSide;
  qty: number;
  entryPrice: number;
  stopLoss: number;
  target1?: number | null;
  target2?: number | null;
  target3?: number | null;
  setupTag: string;
  status: LiveTradeStatus;
  openedAt: string;
  closedAt?: string;
  exitPrice?: number;
  notes?: string;
}

export interface LiveTradeMetrics {
  currentPrice: number;
  unrealizedInr: number;
  unrealizedPct: number;
  rMultiple: number;
  suggestedStatus: LiveTradeStatus;
}

export interface JournalSummaryStats {
  totalTrades: number;
  openCount: number;
  closedCount: number;
  winRatePct: number;
  profitFactor: number;
  totalPnlInr: number;
  avgRMultiple: number;
}

const JOURNAL_STORAGE_KEY = 'indus_live_trade_journal_v1';

export function loadLiveTrackedTrades(): LiveTrackedTrade[] {
  try {
    const raw = localStorage.getItem(JOURNAL_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as LiveTrackedTrade[]) : [];
  } catch {
    return [];
  }
}

export function saveLiveTrackedTrades(trades: LiveTrackedTrade[]): void {
  try {
    localStorage.setItem(JOURNAL_STORAGE_KEY, JSON.stringify(trades));
  } catch {
    // Ignore storage quota errors
  }
}

export function addLiveTrackedTrade(
  input: Omit<LiveTrackedTrade, 'id' | 'status' | 'openedAt'>
): LiveTrackedTrade[] {
  const existing = loadLiveTrackedTrades();
  const next: LiveTrackedTrade = {
    ...input,
    ticker: input.ticker.toUpperCase(),
    id: `tr_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    status: 'OPEN',
    openedAt: new Date().toISOString(),
  };
  const updated = [next, ...existing].slice(0, 200);
  saveLiveTrackedTrades(updated);
  return updated;
}

export function closeLiveTrackedTrade(id: string, exitPrice: number): LiveTrackedTrade[] {
  const existing = loadLiveTrackedTrades();
  const updated = existing.map((tr) =>
    tr.id === id
      ? {
          ...tr,
          status: 'CLOSED' as LiveTradeStatus,
          exitPrice,
          closedAt: new Date().toISOString(),
        }
      : tr
  );
  saveLiveTrackedTrades(updated);
  return updated;
}

export function deleteLiveTrackedTrade(id: string): LiveTrackedTrade[] {
  const existing = loadLiveTrackedTrades();
  const updated = existing.filter((tr) => tr.id !== id);
  saveLiveTrackedTrades(updated);
  return updated;
}

export function evaluateLiveTradeMetrics(
  trade: LiveTrackedTrade,
  livePrice: number
): LiveTradeMetrics {
  const refPrice = trade.status === 'CLOSED' && trade.exitPrice ? trade.exitPrice : livePrice;
  const dir = trade.side === 'LONG' ? 1 : -1;
  const diff = (refPrice - trade.entryPrice) * dir;
  const riskPerShare = Math.max(0.05, Math.abs(trade.entryPrice - trade.stopLoss));
  const unrealizedInr = diff * trade.qty;
  const unrealizedPct = trade.entryPrice > 0 ? (diff / trade.entryPrice) * 100 : 0;
  const rMultiple = diff / riskPerShare;

  let suggestedStatus: LiveTradeStatus = trade.status;
  if (trade.status !== 'CLOSED') {
    if (
      (trade.side === 'LONG' && refPrice <= trade.stopLoss) ||
      (trade.side === 'SHORT' && refPrice >= trade.stopLoss)
    ) {
      suggestedStatus = 'SL_HIT';
    } else if (
      typeof trade.target3 === 'number' &&
      ((trade.side === 'LONG' && refPrice >= trade.target3) ||
        (trade.side === 'SHORT' && refPrice <= trade.target3))
    ) {
      suggestedStatus = 'T3_HIT';
    } else if (
      typeof trade.target2 === 'number' &&
      ((trade.side === 'LONG' && refPrice >= trade.target2) ||
        (trade.side === 'SHORT' && refPrice <= trade.target2))
    ) {
      suggestedStatus = 'T2_HIT';
    } else if (
      typeof trade.target1 === 'number' &&
      ((trade.side === 'LONG' && refPrice >= trade.target1) ||
        (trade.side === 'SHORT' && refPrice <= trade.target1))
    ) {
      suggestedStatus = 'T1_HIT';
    } else {
      suggestedStatus = 'OPEN';
    }
  }

  return {
    currentPrice: refPrice,
    unrealizedInr,
    unrealizedPct,
    rMultiple,
    suggestedStatus,
  };
}

export function computeJournalSummary(
  trades: LiveTrackedTrade[],
  priceLookup: (ticker: string) => number | undefined
): JournalSummaryStats {
  let openCount = 0;
  let closedCount = 0;
  let wins = 0;
  let grossProfit = 0;
  let grossLoss = 0;
  let totalPnlInr = 0;
  let rSum = 0;

  for (const tr of trades) {
    const ltp = priceLookup(tr.ticker) ?? tr.exitPrice ?? tr.entryPrice;
    const m = evaluateLiveTradeMetrics(tr, ltp);
    totalPnlInr += m.unrealizedInr;
    rSum += m.rMultiple;
    if (tr.status === 'CLOSED' || m.suggestedStatus === 'SL_HIT') {
      closedCount += 1;
    } else {
      openCount += 1;
    }
    if (m.unrealizedInr > 0) {
      wins += 1;
      grossProfit += m.unrealizedInr;
    } else if (m.unrealizedInr < 0) {
      grossLoss += Math.abs(m.unrealizedInr);
    }
  }

  const totalTrades = trades.length;
  return {
    totalTrades,
    openCount,
    closedCount,
    winRatePct: totalTrades > 0 ? Math.round((wins / totalTrades) * 100) : 0,
    profitFactor:
      grossLoss > 0 ? Number((grossProfit / grossLoss).toFixed(2)) : grossProfit > 0 ? 99 : 0,
    totalPnlInr,
    avgRMultiple: totalTrades > 0 ? Number((rSum / totalTrades).toFixed(2)) : 0,
  };
}
