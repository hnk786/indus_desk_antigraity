export type QuantJournalMode = 'ORB' | 'BTST';
export type QuantJournalSide = 'LONG' | 'SHORT' | 'BTST' | 'STBT';

export interface QuantJournalTrade {
  id: string;
  dateIst: string; // YYYY-MM-DD
  mode: QuantJournalMode;
  ticker: string;
  sector: string;
  side: QuantJournalSide;
  stars: number;
  maxStars: 7 | 9;
  stage?: 'PROVISIONAL' | 'FINAL' | 'LIVE';
  missingChecks: string[];
  entryTimeIst: string; // e.g. "09:45" or "15:15"
  slot15mIst: string; // e.g. "09:45"
  entryPrice: number;
  exitPrice: number | null;
  exitTimeIst: string | null;
  exitReason: string;
  netPct: number;
  rMultiple: number | null;
  mfePct: number | null;
  maePct: number | null;
  isWin: boolean;
}

export interface ModeQuantSummary {
  mode: 'ORB' | 'BTST' | 'COMBINED';
  totalTrades: number;
  tradingDays: number;
  winCount: number;
  lossCount: number;
  winRatePct: number;
  avgNetPct: number;
  totalCompoundedPct: number;
  avgWinPct: number;
  avgLossPct: number;
  payoffRatio: number | null;
  profitFactor: number | null;
  expectancyPct: number;
  expectancyR: number | null;
  sharpeRatio: number | null;
  sortinoRatio: number | null;
  calmarRatio: number | null;
  maxDrawdownPct: number;
  maxWinStreak: number;
  maxLossStreak: number;
  avgRecoveryDays: number | null;
}

export interface TimeOfDayBucket {
  slot15mIst: string;
  trades: number;
  orbTrades: number;
  btstTrades: number;
  wins: number;
  winRatePct: number;
  avgNetPct: number;
  totalNetPct: number;
  avgR: number | null;
  failedBoCount: number;
  failedBoRatePct: number;
  tag: 'GOLDEN_HOUR' | 'CHOP_ZONE' | 'NORMAL';
}

export interface DailyJournalRecord {
  dateIst: string;
  orbCount: number;
  orbWins: number;
  orbWinRatePct: number;
  orbNetPct: number;
  btstCount: number;
  btstWins: number;
  btstWinRatePct: number;
  btstNetPct: number;
  combinedCount: number;
  combinedWinRatePct: number;
  combinedNetPct: number;
  cumulativeEquityPct: number;
  drawdownPct: number;
  trades: QuantJournalTrade[];
}

export interface EdgeBucketRow {
  bucket: string;
  trades: number;
  winRatePct: number;
  avgNetPct: number;
  avgR: number | null;
}

export interface EdgeDiagnosticsReport {
  mfeAvgPct: number;
  maeAvgPct: number;
  captureEfficiencyPct: number | null;
  orbByStars: EdgeBucketRow[];
  btstByStars: EdgeBucketRow[];
  missingCheckImpact: EdgeBucketRow[];
  provisionalVsFinalBtst: EdgeBucketRow[];
}

export function normalizeSlot15mIst(timeStr: string | null | undefined, fallback = '15:15'): string {
  if (!timeStr) return fallback;
  const match = timeStr.match(/(\d{2}):(\d{2})/);
  if (!match) return fallback;
  const hh = Number(match[1]);
  const mm = Math.floor(Number(match[2]) / 15) * 15;
  if (!Number.isFinite(hh) || !Number.isFinite(mm)) return fallback;
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

export function computeDailyJournalRecords(
  trades: QuantJournalTrade[]
): DailyJournalRecord[] {
  const byDate = new Map<string, QuantJournalTrade[]>();
  for (const t of trades) {
    const list = byDate.get(t.dateIst) ?? [];
    list.push(t);
    byDate.set(t.dateIst, list);
  }

  const datesAsc = Array.from(byDate.keys()).sort();
  let equityFactor = 1.0;
  let peakEquityFactor = 1.0;
  const records: DailyJournalRecord[] = [];

  for (const dateIst of datesAsc) {
    const dayTrades = (byDate.get(dateIst) ?? []).sort((a, b) =>
      a.entryTimeIst.localeCompare(b.entryTimeIst)
    );
    const orb = dayTrades.filter((t) => t.mode === 'ORB');
    const btst = dayTrades.filter((t) => t.mode === 'BTST');

    const orbWins = orb.filter((t) => t.isWin).length;
    const btstWins = btst.filter((t) => t.isWin).length;
    const combinedWins = dayTrades.filter((t) => t.isWin).length;

    const avgPct = (arr: QuantJournalTrade[]) =>
      arr.length > 0
        ? Number((arr.reduce((s, x) => s + x.netPct, 0) / arr.length).toFixed(2))
        : 0;

    const orbNetPct = avgPct(orb);
    const btstNetPct = avgPct(btst);
    const combinedNetPct = avgPct(dayTrades);

    equityFactor *= 1 + combinedNetPct / 100;
    if (equityFactor > peakEquityFactor) peakEquityFactor = equityFactor;
    const drawdownPct =
      peakEquityFactor > 0
        ? Number((((peakEquityFactor - equityFactor) / peakEquityFactor) * 100).toFixed(2))
        : 0;

    records.push({
      dateIst,
      orbCount: orb.length,
      orbWins,
      orbWinRatePct: orb.length > 0 ? Math.round((orbWins / orb.length) * 100) : 0,
      orbNetPct,
      btstCount: btst.length,
      btstWins,
      btstWinRatePct: btst.length > 0 ? Math.round((btstWins / btst.length) * 100) : 0,
      btstNetPct,
      combinedCount: dayTrades.length,
      combinedWinRatePct:
        dayTrades.length > 0 ? Math.round((combinedWins / dayTrades.length) * 100) : 0,
      combinedNetPct,
      cumulativeEquityPct: Number(((equityFactor - 1) * 100).toFixed(2)),
      drawdownPct,
      trades: dayTrades,
    });
  }

  return records;
}

export function computeModeQuantSummary(
  mode: 'ORB' | 'BTST' | 'COMBINED',
  allTrades: QuantJournalTrade[]
): ModeQuantSummary {
  const trades =
    mode === 'COMBINED'
      ? allTrades
      : allTrades.filter((t) => t.mode === mode);

  const n = trades.length;
  if (n === 0) {
    return {
      mode,
      totalTrades: 0,
      tradingDays: 0,
      winCount: 0,
      lossCount: 0,
      winRatePct: 0,
      avgNetPct: 0,
      totalCompoundedPct: 0,
      avgWinPct: 0,
      avgLossPct: 0,
      payoffRatio: null,
      profitFactor: null,
      expectancyPct: 0,
      expectancyR: null,
      sharpeRatio: null,
      sortinoRatio: null,
      calmarRatio: null,
      maxDrawdownPct: 0,
      maxWinStreak: 0,
      maxLossStreak: 0,
      avgRecoveryDays: null,
    };
  }

  const wins = trades.filter((t) => t.isWin);
  const losses = trades.filter((t) => !t.isWin);
  const grossWin = wins.reduce((s, t) => s + Math.max(0, t.netPct), 0);
  const grossLoss = losses.reduce((s, t) => s + Math.abs(Math.min(0, t.netPct)), 0);
  const sumNet = trades.reduce((s, t) => s + t.netPct, 0);

  const avgWinPct = wins.length > 0 ? Number((grossWin / wins.length).toFixed(2)) : 0;
  const avgLossPct = losses.length > 0 ? Number((grossLoss / losses.length).toFixed(2)) : 0;
  const payoffRatio = avgLossPct > 0 ? Number((avgWinPct / avgLossPct).toFixed(2)) : null;
  const profitFactor =
    grossLoss > 0 ? Number((grossWin / grossLoss).toFixed(2)) : grossWin > 0 ? 99 : null;

  const rList = trades
    .map((t) => t.rMultiple)
    .filter((r): r is number => r !== null && Number.isFinite(r));
  const expectancyR =
    rList.length > 0
      ? Number((rList.reduce((s, r) => s + r, 0) / rList.length).toFixed(2))
      : null;

  // Streaks ordered chronologically
  const ordered = [...trades].sort((a, b) =>
    `${a.dateIst} ${a.entryTimeIst}`.localeCompare(`${b.dateIst} ${b.entryTimeIst}`)
  );
  let maxWinStreak = 0;
  let maxLossStreak = 0;
  let curW = 0;
  let curL = 0;
  for (const t of ordered) {
    if (t.isWin) {
      curW++;
      curL = 0;
      if (curW > maxWinStreak) maxWinStreak = curW;
    } else {
      curL++;
      curW = 0;
      if (curL > maxLossStreak) maxLossStreak = curL;
    }
  }

  // Daily returns for Sharpe, Sortino, Calmar, Max Drawdown & Recovery Days
  const byDate = new Map<string, QuantJournalTrade[]>();
  for (const t of ordered) {
    const arr = byDate.get(t.dateIst) ?? [];
    arr.push(t);
    byDate.set(t.dateIst, arr);
  }
  const datesAsc = Array.from(byDate.keys()).sort();
  const dailyReturns = datesAsc.map((d) => {
    const list = byDate.get(d)!;
    return list.reduce((s, x) => s + x.netPct, 0) / list.length;
  });

  const tradingDays = dailyReturns.length;
  let eq = 1.0;
  let peak = 1.0;
  let maxDd = 0;
  let ddStartIdx: number | null = null;
  const recoveryLens: number[] = [];

  for (let i = 0; i < dailyReturns.length; i++) {
    eq *= 1 + dailyReturns[i] / 100;
    if (eq >= peak) {
      peak = eq;
      if (ddStartIdx !== null) {
        recoveryLens.push(i - ddStartIdx);
        ddStartIdx = null;
      }
    } else {
      if (ddStartIdx === null) ddStartIdx = i;
      const dd = ((peak - eq) / peak) * 100;
      if (dd > maxDd) maxDd = dd;
    }
  }

  const totalCompoundedPct = Number(((eq - 1) * 100).toFixed(2));
  const avgDaily =
    tradingDays > 0 ? dailyReturns.reduce((s, r) => s + r, 0) / tradingDays : 0;

  let sharpeRatio: number | null = null;
  let sortinoRatio: number | null = null;

  if (tradingDays >= 2) {
    const variance =
      dailyReturns.reduce((s, r) => s + (r - avgDaily) ** 2, 0) / (tradingDays - 1);
    const std = Math.sqrt(variance);
    if (std > 1e-6) {
      sharpeRatio = Number(((avgDaily / std) * Math.sqrt(252)).toFixed(2));
    }

    const negs = dailyReturns.filter((r) => r < 0);
    if (negs.length >= 1) {
      const downVar = negs.reduce((s, r) => s + r * r, 0) / tradingDays;
      const downStd = Math.sqrt(downVar);
      if (downStd > 1e-6) {
        sortinoRatio = Number(((avgDaily / downStd) * Math.sqrt(252)).toFixed(2));
      }
    }
  }

  const annualizedPct = tradingDays > 0 ? avgDaily * 252 : 0;
  const calmarRatio =
    maxDd > 0.05 ? Number((annualizedPct / maxDd).toFixed(2)) : null;

  return {
    mode,
    totalTrades: n,
    tradingDays,
    winCount: wins.length,
    lossCount: losses.length,
    winRatePct: Math.round((wins.length / n) * 100),
    avgNetPct: Number((sumNet / n).toFixed(2)),
    totalCompoundedPct,
    avgWinPct,
    avgLossPct,
    payoffRatio,
    profitFactor,
    expectancyPct: Number((sumNet / n).toFixed(2)),
    expectancyR,
    sharpeRatio,
    sortinoRatio,
    calmarRatio,
    maxDrawdownPct: Number(maxDd.toFixed(2)),
    maxWinStreak,
    maxLossStreak,
    avgRecoveryDays:
      recoveryLens.length > 0
        ? Number((recoveryLens.reduce((s, d) => s + d, 0) / recoveryLens.length).toFixed(1))
        : null,
  };
}

export function computeTimeOfDayBuckets(
  trades: QuantJournalTrade[]
): TimeOfDayBucket[] {
  const bySlot = new Map<string, QuantJournalTrade[]>();
  for (const t of trades) {
    const slot = t.slot15mIst || normalizeSlot15mIst(t.entryTimeIst);
    const arr = bySlot.get(slot) ?? [];
    arr.push(t);
    bySlot.set(slot, arr);
  }

  return Array.from(bySlot.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([slot15mIst, list]) => {
      const wins = list.filter((x) => x.isWin).length;
      const winRatePct = Math.round((wins / list.length) * 100);
      const totalNetPct = Number(list.reduce((s, x) => s + x.netPct, 0).toFixed(2));
      const avgNetPct = Number((totalNetPct / list.length).toFixed(2));
      const rVals = list
        .map((x) => x.rMultiple)
        .filter((r): r is number => r !== null && Number.isFinite(r));
      const avgR =
        rVals.length > 0
          ? Number((rVals.reduce((s, r) => s + r, 0) / rVals.length).toFixed(2))
          : null;
      const failedBoCount = list.filter((x) =>
        /FAILED_BREAKOUT|STOPPED_OUT/i.test(x.exitReason)
      ).length;
      const failedBoRatePct = Math.round((failedBoCount / list.length) * 100);

      const tag: TimeOfDayBucket['tag'] =
        list.length >= 3 && winRatePct >= 60 && avgNetPct > 0.2
          ? 'GOLDEN_HOUR'
          : list.length >= 3 && (winRatePct < 40 || avgNetPct < -0.1)
            ? 'CHOP_ZONE'
            : 'NORMAL';

      return {
        slot15mIst,
        trades: list.length,
        orbTrades: list.filter((x) => x.mode === 'ORB').length,
        btstTrades: list.filter((x) => x.mode === 'BTST').length,
        wins,
        winRatePct,
        avgNetPct,
        totalNetPct,
        avgR,
        failedBoCount,
        failedBoRatePct,
        tag,
      };
    });
}

function summarizeEdge(bucket: string, items: QuantJournalTrade[]): EdgeBucketRow {
  const n = items.length;
  const wins = items.filter((t) => t.isWin).length;
  const sum = items.reduce((s, t) => s + t.netPct, 0);
  const rVals = items
    .map((t) => t.rMultiple)
    .filter((r): r is number => r !== null && Number.isFinite(r));
  return {
    bucket,
    trades: n,
    winRatePct: n > 0 ? Math.round((wins / n) * 100) : 0,
    avgNetPct: n > 0 ? Number((sum / n).toFixed(2)) : 0,
    avgR:
      rVals.length > 0
        ? Number((rVals.reduce((s, r) => s + r, 0) / rVals.length).toFixed(2))
        : null,
  };
}

export function computeEdgeDiagnostics(
  trades: QuantJournalTrade[]
): EdgeDiagnosticsReport {
  const mfeList = trades
    .map((t) => t.mfePct)
    .filter((v): v is number => v !== null && Number.isFinite(v));
  const maeList = trades
    .map((t) => t.maePct)
    .filter((v): v is number => v !== null && Number.isFinite(v));

  const mfeAvgPct =
    mfeList.length > 0
      ? Number((mfeList.reduce((s, v) => s + v, 0) / mfeList.length).toFixed(2))
      : 0;
  const maeAvgPct =
    maeList.length > 0
      ? Number((maeList.reduce((s, v) => s + v, 0) / maeList.length).toFixed(2))
      : 0;

  const avgCapturedAll =
    trades.length > 0
      ? trades.reduce((s, t) => s + t.netPct, 0) / trades.length
      : 0;
  const captureEfficiencyPct =
    mfeAvgPct > 0.05 ? Math.round((avgCapturedAll / mfeAvgPct) * 100) : null;

  const orb = trades.filter((t) => t.mode === 'ORB');
  const btst = trades.filter((t) => t.mode === 'BTST');

  const orbByStars = [7, 6, 5]
    .map((st) => summarizeEdge(`${st}/7★`, orb.filter((t) => t.stars === st)))
    .filter((r) => r.trades > 0);

  const btstByStars = [
    summarizeEdge('8–9★', btst.filter((t) => t.stars >= 8)),
    summarizeEdge('7★', btst.filter((t) => t.stars === 7)),
    summarizeEdge('6★', btst.filter((t) => t.stars <= 6)),
  ].filter((r) => r.trades > 0);

  const missingKeys = ['ROOM', 'CTX', 'MOM', 'GAP', 'MTF', 'TRD'];
  const missingCheckImpact = missingKeys
    .map((k) =>
      summarizeEdge(
        `Missing ${k}`,
        trades.filter((t) => t.missingChecks.includes(k))
      )
    )
    .filter((r) => r.trades > 0)
    .sort((a, b) => a.winRatePct - b.winRatePct);

  const provisionalVsFinalBtst = [
    summarizeEdge(
      'FINAL (15:15)',
      btst.filter((t) => t.stage === 'FINAL')
    ),
    summarizeEdge(
      'PROVISIONAL (13:00–15:00)',
      btst.filter((t) => t.stage === 'PROVISIONAL')
    ),
  ].filter((r) => r.trades > 0);

  return {
    mfeAvgPct,
    maeAvgPct,
    captureEfficiencyPct,
    orbByStars,
    btstByStars,
    missingCheckImpact,
    provisionalVsFinalBtst,
  };
}
