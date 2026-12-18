import type { ManagedTrade } from '../services/tradeManagementService.ts';
import { toIstDateKey } from '../services/nseMarketClock.ts';

export interface PaperTradeAnalyticsSummary {
  totalTrades: number;
  openCount: number;
  partialCount: number;
  closedCount: number;
  tradingDays: number;
  winCount: number;
  lossCount: number;
  breakevenCount: number;
  winRatePct: number;
  realizedPnlInr: number;
  unrealizedPnlInr: number;
  netPnlInr: number;
  avgNetPct: number;
  avgWinInr: number;
  avgLossInr: number;
  payoffRatio: number | null;
  profitFactor: number | null;
  expectancyInr: number;
  expectancyR: number | null;
  sharpeRatio: number | null;
  sortinoRatio: number | null;
  maxDrawdownInr: number;
  maxWinStreak: number;
  maxLossStreak: number;
  avgHoldMinutes: number | null;
  avgMfePct: number | null;
  avgMaePct: number | null;
  bestTrade: { ticker: string; netPnlInr: number; dateIst: string } | null;
  worstTrade: { ticker: string; netPnlInr: number; dateIst: string } | null;
}

export interface PaperDailyRollupRow {
  dateIst: string;
  trades: number;
  wins: number;
  losses: number;
  winRatePct: number;
  orbCount: number;
  orbWins: number;
  orbWinRatePct: number;
  orbPnlInr: number;
  btstCount: number;
  btstWins: number;
  btstWinRatePct: number;
  btstPnlInr: number;
  netPnlInr: number;
  cumulativePnlInr: number;
  drawdownInr: number;
}

export interface PaperBreakdownRow {
  bucket: string;
  trades: number;
  wins: number;
  winRatePct: number;
  netPnlInr: number;
  avgNetPct: number;
  avgR: number | null;
  tag?: 'GOLDEN_HOUR' | 'CHOP_ZONE' | 'NORMAL';
}

export interface PaperTradeLogRow {
  id: string;
  dateIst: string;
  entryTimeIst: string;
  slot15mIst: string;
  exitTimeIst: string | null;
  strategyMode: string;
  instrumentType: string;
  ticker: string;
  underlyingTicker: string;
  sector: string;
  signalSide: string;
  optionType: string | null;
  strike: number | null;
  expiry: string | null;
  lotSize: number | null;
  qty: number;
  entryPrice: number;
  lastPrice: number;
  exitPrice: number | null;
  initialSl: number;
  activeSl: number;
  tp1: number | null;
  tp2: number | null;
  tp3: number | null;
  realizedPnlInr: number;
  unrealizedPnlInr: number;
  netPnlInr: number;
  netPnlPct: number;
  rMultiple: number;
  mfePct: number | null;
  maePct: number | null;
  stars: number | null;
  priceSource: string;
  lotSizeSource: string;
  status: string;
  exitReason: string | null;
}

export interface PaperTradeAnalyticsPayload {
  summary: PaperTradeAnalyticsSummary;
  dailyRollups: PaperDailyRollupRow[];
  byStrategy: PaperBreakdownRow[];
  byDirection: PaperBreakdownRow[];
  byStarTier: PaperBreakdownRow[];
  byTimeOfDay: PaperBreakdownRow[];
  byExitReason: PaperBreakdownRow[];
  bySector: PaperBreakdownRow[];
  byTicker: PaperBreakdownRow[];
  trades: PaperTradeLogRow[];
}

function round2(n: number): number {
  return Number(n.toFixed(2));
}

function getTradeNetPnlInr(t: ManagedTrade): number {
  return Number(((t.realizedPnlInr ?? 0) + (t.unrealizedPnlInr ?? 0)).toFixed(2));
}

function getTradeNetPct(t: ManagedTrade): number {
  const notional = Math.max(1, t.entryPrice * Math.max(1, t.initialQty));
  return round2((getTradeNetPnlInr(t) / notional) * 100);
}

function getMfeMaePct(t: ManagedTrade): { mfePct: number | null; maePct: number | null } {
  if (t.entryPrice <= 0) return { mfePct: null, maePct: null };
  const dir = t.side === 'SHORT' ? -1 : 1;
  const mfePct =
    typeof t.mfePrice === 'number' && t.mfePrice > 0
      ? round2((((t.mfePrice - t.entryPrice) * dir) / t.entryPrice) * 100)
      : null;
  const maePct =
    typeof t.maePrice === 'number' && t.maePrice > 0
      ? round2((((t.maePrice - t.entryPrice) * dir) / t.entryPrice) * 100)
      : null;
  return { mfePct, maePct };
}

function computeSharpeSortino(dailyReturns: number[]): {
  sharpeRatio: number | null;
  sortinoRatio: number | null;
} {
  if (dailyReturns.length < 2) return { sharpeRatio: null, sortinoRatio: null };
  const mean = dailyReturns.reduce((a, b) => a + b, 0) / dailyReturns.length;
  const variance =
    dailyReturns.reduce((a, b) => a + (b - mean) ** 2, 0) / (dailyReturns.length - 1);
  const std = Math.sqrt(variance);
  const sharpeRatio = std > 1e-6 ? round2((mean / std) * Math.sqrt(252)) : null;

  const downside = dailyReturns.filter((r) => r < 0);
  if (downside.length === 0) return { sharpeRatio, sortinoRatio: null };
  const downVar =
    downside.reduce((a, b) => a + b * b, 0) / dailyReturns.length;
  const downStd = Math.sqrt(downVar);
  const sortinoRatio = downStd > 1e-6 ? round2((mean / downStd) * Math.sqrt(252)) : null;
  return { sharpeRatio, sortinoRatio };
}

function buildBreakdown(
  rows: PaperTradeLogRow[],
  keyFn: (r: PaperTradeLogRow) => string,
  tagTimeOfDay = false
): PaperBreakdownRow[] {
  const map = new Map<string, PaperTradeLogRow[]>();
  for (const r of rows) {
    const k = keyFn(r) || 'UNKNOWN';
    const list = map.get(k) ?? [];
    list.push(r);
    map.set(k, list);
  }
  const out: PaperBreakdownRow[] = [];
  for (const [bucket, list] of map.entries()) {
    const wins = list.filter((x) => x.netPnlInr > 0).length;
    const winRatePct = list.length > 0 ? round2((wins / list.length) * 100) : 0;
    const netPnlInr = round2(list.reduce((a, x) => a + x.netPnlInr, 0));
    const avgNetPct =
      list.length > 0
        ? round2(list.reduce((a, x) => a + x.netPnlPct, 0) / list.length)
        : 0;
    const avgR =
      list.length > 0
        ? round2(list.reduce((a, x) => a + x.rMultiple, 0) / list.length)
        : null;
    const row: PaperBreakdownRow = {
      bucket,
      trades: list.length,
      wins,
      winRatePct,
      netPnlInr,
      avgNetPct,
      avgR,
    };
    if (tagTimeOfDay) {
      row.tag =
        list.length >= 2 && winRatePct >= 60 && netPnlInr > 0
          ? 'GOLDEN_HOUR'
          : list.length >= 2 && (winRatePct < 40 || netPnlInr < 0)
          ? 'CHOP_ZONE'
          : 'NORMAL';
    }
    out.push(row);
  }
  return tagTimeOfDay
    ? out.sort((a, b) => a.bucket.localeCompare(b.bucket))
    : out.sort((a, b) => b.netPnlInr - a.netPnlInr);
}

export function computePaperTradeAnalytics(
  allTrades: ManagedTrade[],
  options?: { mode?: 'PAPER' | 'LIVE_BROKER' | 'ALL' }
): PaperTradeAnalyticsPayload {
  const filterMode = options?.mode ?? 'PAPER';
  const filtered = allTrades.filter((t) =>
    filterMode === 'ALL' ? true : t.mode === filterMode
  );

  const logRows: PaperTradeLogRow[] = filtered.map((t) => {
    const dateIst = t.entryDateIst ?? toIstDateKey(t.openedAtIso);
    const { mfePct, maePct } = getMfeMaePct(t);
    const netPnlInr = getTradeNetPnlInr(t);
    const netPnlPct = getTradeNetPct(t);
    const strategyMode = t.strategyMode ?? 'ORB_15M';
    const stars =
      strategyMode === 'BTST_STBT' ? t.btstScore ?? null : t.orbStars ?? null;
    return {
      id: t.id,
      dateIst,
      entryTimeIst: t.entryTimeIst ?? t.events?.[0]?.timeIst ?? '—',
      slot15mIst: t.slot15mIst ?? '—',
      exitTimeIst: t.exitTimeIst ?? null,
      strategyMode,
      instrumentType: t.instrumentType ?? (t.ticker.startsWith('OPT:') ? 'OPTION' : 'EQUITY'),
      ticker: t.ticker,
      underlyingTicker: t.underlyingTicker ?? t.ticker,
      sector: t.sector ?? 'Unclassified',
      signalSide: t.signalSide ?? t.side,
      optionType: t.optionType ?? (t.ticker.endsWith(':PE') ? 'PE' : t.ticker.endsWith(':CE') ? 'CE' : null),
      strike: t.strike ?? null,
      expiry: t.expiry ?? null,
      lotSize: t.lotSize ?? null,
      qty: t.initialQty,
      entryPrice: t.entryPrice,
      lastPrice: t.lastPrice,
      exitPrice: t.exitPrice ?? (t.status === 'CLOSED' ? t.lastPrice : null),
      initialSl: t.initialSl,
      activeSl: t.activeSl,
      tp1: t.tp1?.price ?? null,
      tp2: t.tp2?.price ?? null,
      tp3: t.tp3?.price ?? null,
      realizedPnlInr: round2(t.realizedPnlInr ?? 0),
      unrealizedPnlInr: round2(t.unrealizedPnlInr ?? 0),
      netPnlInr,
      netPnlPct,
      rMultiple: round2(t.rMultiple ?? 0),
      mfePct,
      maePct,
      stars,
      priceSource: t.priceSource ?? (t.ticker.startsWith('OPT:') ? 'BROKER_LIVE' : 'EQ_LIVE'),
      lotSizeSource: t.lotSizeSource ?? 'N_A',
      status: t.status,
      exitReason: t.exitReason ?? null,
    };
  });

  // Sort chronologically for streaks & equity curve
  const chrono = [...filtered].sort(
    (a, b) => Date.parse(a.openedAtIso) - Date.parse(b.openedAtIso)
  );

  let winCount = 0;
  let lossCount = 0;
  let breakevenCount = 0;
  let grossWin = 0;
  let grossLoss = 0;
  let curWinStreak = 0;
  let curLossStreak = 0;
  let maxWinStreak = 0;
  let maxLossStreak = 0;

  for (const t of chrono) {
    if (t.status === 'OPEN') continue;
    const pnl = getTradeNetPnlInr(t);
    if (pnl > 0) {
      winCount++;
      grossWin += pnl;
      curWinStreak++;
      curLossStreak = 0;
      if (curWinStreak > maxWinStreak) maxWinStreak = curWinStreak;
    } else if (pnl < 0) {
      lossCount++;
      grossLoss += Math.abs(pnl);
      curLossStreak++;
      curWinStreak = 0;
      if (curLossStreak > maxLossStreak) maxLossStreak = curLossStreak;
    } else {
      breakevenCount++;
      curWinStreak = 0;
      curLossStreak = 0;
    }
  }

  const evaluatedCount = winCount + lossCount + breakevenCount;
  const winRatePct = evaluatedCount > 0 ? round2((winCount / evaluatedCount) * 100) : 0;
  const realizedPnlInr = round2(logRows.reduce((a, r) => a + r.realizedPnlInr, 0));
  const unrealizedPnlInr = round2(logRows.reduce((a, r) => a + r.unrealizedPnlInr, 0));
  const netPnlInr = round2(realizedPnlInr + unrealizedPnlInr);
  const avgNetPct =
    logRows.length > 0
      ? round2(logRows.reduce((a, r) => a + r.netPnlPct, 0) / logRows.length)
      : 0;
  const avgWinInr = winCount > 0 ? round2(grossWin / winCount) : 0;
  const avgLossInr = lossCount > 0 ? round2(grossLoss / lossCount) : 0;
  const payoffRatio = avgLossInr > 0 ? round2(avgWinInr / avgLossInr) : null;
  const profitFactor = grossLoss > 0 ? round2(grossWin / grossLoss) : null;
  const expectancyInr =
    evaluatedCount > 0 ? round2((grossWin - grossLoss) / evaluatedCount) : 0;
  const evaluatedRows = logRows.filter((r) => r.status !== 'OPEN');
  const expectancyR =
    evaluatedRows.length > 0
      ? round2(evaluatedRows.reduce((a, r) => a + r.rMultiple, 0) / evaluatedRows.length)
      : null;

  // Hold durations & MFE/MAE averages
  const holdMins: number[] = [];
  for (const t of filtered) {
    if (t.status === 'CLOSED' && t.closedAtIso) {
      const diff = (Date.parse(t.closedAtIso) - Date.parse(t.openedAtIso)) / 60_000;
      if (Number.isFinite(diff) && diff >= 0) holdMins.push(diff);
    }
  }
  const avgHoldMinutes =
    holdMins.length > 0
      ? round2(holdMins.reduce((a, b) => a + b, 0) / holdMins.length)
      : null;
  const mfeVals = logRows.map((r) => r.mfePct).filter((v): v is number => v !== null);
  const maeVals = logRows.map((r) => r.maePct).filter((v): v is number => v !== null);
  const avgMfePct =
    mfeVals.length > 0 ? round2(mfeVals.reduce((a, b) => a + b, 0) / mfeVals.length) : null;
  const avgMaePct =
    maeVals.length > 0 ? round2(maeVals.reduce((a, b) => a + b, 0) / maeVals.length) : null;

  // Daily rollups + cumulative equity curve + drawdown + Sharpe/Sortino
  const byDay = new Map<string, PaperTradeLogRow[]>();
  for (const r of logRows) {
    const list = byDay.get(r.dateIst) ?? [];
    list.push(r);
    byDay.set(r.dateIst, list);
  }
  const sortedDates = Array.from(byDay.keys()).sort((a, b) => a.localeCompare(b));
  let cumulative = 0;
  let peak = 0;
  let maxDrawdownInr = 0;
  const dailyRollups: PaperDailyRollupRow[] = [];
  const dailyPnls: number[] = [];

  for (const dateIst of sortedDates) {
    const list = byDay.get(dateIst)!;
    const wins = list.filter((r) => r.netPnlInr > 0).length;
    const losses = list.filter((r) => r.netPnlInr < 0).length;
    const orbList = list.filter((r) => r.strategyMode === 'ORB_15M');
    const btstList = list.filter((r) => r.strategyMode === 'BTST_STBT');
    const orbWins = orbList.filter((r) => r.netPnlInr > 0).length;
    const btstWins = btstList.filter((r) => r.netPnlInr > 0).length;
    const dayPnl = round2(list.reduce((a, r) => a + r.netPnlInr, 0));
    dailyPnls.push(dayPnl);
    cumulative = round2(cumulative + dayPnl);
    if (cumulative > peak) peak = cumulative;
    const dd = round2(Math.max(0, peak - cumulative));
    if (dd > maxDrawdownInr) maxDrawdownInr = dd;

    dailyRollups.push({
      dateIst,
      trades: list.length,
      wins,
      losses,
      winRatePct: list.length > 0 ? round2((wins / list.length) * 100) : 0,
      orbCount: orbList.length,
      orbWins,
      orbWinRatePct: orbList.length > 0 ? round2((orbWins / orbList.length) * 100) : 0,
      orbPnlInr: round2(orbList.reduce((a, r) => a + r.netPnlInr, 0)),
      btstCount: btstList.length,
      btstWins,
      btstWinRatePct: btstList.length > 0 ? round2((btstWins / btstList.length) * 100) : 0,
      btstPnlInr: round2(btstList.reduce((a, r) => a + r.netPnlInr, 0)),
      netPnlInr: dayPnl,
      cumulativePnlInr: cumulative,
      drawdownInr: dd,
    });
  }

  const { sharpeRatio, sortinoRatio } = computeSharpeSortino(dailyPnls);

  const bestRow =
    logRows.length > 0
      ? [...logRows].sort((a, b) => b.netPnlInr - a.netPnlInr)[0]
      : null;
  const worstRow =
    logRows.length > 0
      ? [...logRows].sort((a, b) => a.netPnlInr - b.netPnlInr)[0]
      : null;

  return {
    summary: {
      totalTrades: logRows.length,
      openCount: logRows.filter((r) => r.status === 'OPEN').length,
      partialCount: logRows.filter((r) => r.status === 'PARTIAL').length,
      closedCount: logRows.filter((r) => r.status === 'CLOSED').length,
      tradingDays: sortedDates.length,
      winCount,
      lossCount,
      breakevenCount,
      winRatePct,
      realizedPnlInr,
      unrealizedPnlInr,
      netPnlInr,
      avgNetPct,
      avgWinInr,
      avgLossInr,
      payoffRatio,
      profitFactor,
      expectancyInr,
      expectancyR,
      sharpeRatio,
      sortinoRatio,
      maxDrawdownInr,
      maxWinStreak,
      maxLossStreak,
      avgHoldMinutes,
      avgMfePct,
      avgMaePct,
      bestTrade: bestRow
        ? { ticker: bestRow.ticker, netPnlInr: bestRow.netPnlInr, dateIst: bestRow.dateIst }
        : null,
      worstTrade: worstRow
        ? { ticker: worstRow.ticker, netPnlInr: worstRow.netPnlInr, dateIst: worstRow.dateIst }
        : null,
    },
    dailyRollups: dailyRollups.reverse(), // newest date first
    byStrategy: buildBreakdown(logRows, (r) => r.strategyMode),
    byDirection: buildBreakdown(
      logRows,
      (r) => `${r.signalSide}${r.optionType ? ` · ATM ${r.optionType}` : ' · EQ'}`
    ),
    byStarTier: buildBreakdown(logRows, (r) =>
      r.stars !== null ? `${r.strategyMode === 'BTST_STBT' ? 'BTST ' : 'ORB '}${r.stars}★` : 'Unrated'
    ),
    byTimeOfDay: buildBreakdown(logRows, (r) => r.slot15mIst, true),
    byExitReason: buildBreakdown(logRows, (r) => r.exitReason ?? r.status),
    bySector: buildBreakdown(logRows, (r) => r.sector),
    byTicker: buildBreakdown(logRows, (r) => r.underlyingTicker).slice(0, 20),
    trades: logRows,
  };
}

export function paperTradesToCsv(rows: PaperTradeLogRow[]): string {
  const headers = [
    'Date IST',
    'Entry Time IST',
    'Slot 15m',
    'Exit Time IST',
    'Strategy',
    'Instrument',
    'Contract',
    'Underlying',
    'Sector',
    'Signal',
    'Option',
    'Strike',
    'Expiry',
    'Lot Size',
    'Qty',
    'Entry Price',
    'Exit/Last Price',
    'Initial SL',
    'Active SL',
    'TP1',
    'TP2',
    'TP3',
    'Realized PnL INR',
    'Unrealized PnL INR',
    'Net PnL INR',
    'Net PnL %',
    'R Multiple',
    'MFE %',
    'MAE %',
    'Stars',
    'Price Source',
    'Lot Source',
    'Status',
    'Exit Reason',
  ];
  const esc = (v: unknown) => {
    const s = v === null || v === undefined ? '' : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [headers.map(esc).join(',')];
  for (const r of rows) {
    lines.push(
      [
        r.dateIst,
        r.entryTimeIst,
        r.slot15mIst,
        r.exitTimeIst ?? '',
        r.strategyMode,
        r.instrumentType,
        r.ticker,
        r.underlyingTicker,
        r.sector,
        r.signalSide,
        r.optionType ?? '',
        r.strike ?? '',
        r.expiry ?? '',
        r.lotSize ?? '',
        r.qty,
        r.entryPrice,
        r.exitPrice ?? r.lastPrice,
        r.initialSl,
        r.activeSl,
        r.tp1 ?? '',
        r.tp2 ?? '',
        r.tp3 ?? '',
        r.realizedPnlInr,
        r.unrealizedPnlInr,
        r.netPnlInr,
        r.netPnlPct,
        r.rMultiple,
        r.mfePct ?? '',
        r.maePct ?? '',
        r.stars ?? '',
        r.priceSource,
        r.lotSizeSource,
        r.status,
        r.exitReason ?? '',
      ]
        .map(esc)
        .join(',')
    );
  }
  return lines.join('\n');
}
