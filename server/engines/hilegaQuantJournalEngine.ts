import type { HmBacktestTradeRecord, HmStarAttributionRow } from './hilegaBacktester.ts';
import type { HilegaSensitivityMode } from './hilegaMilegaEngine.ts';
import type { HmTradingStyle } from './hilegaStarEngine.ts';

export interface HmJournalBucketRow {
  bucket: string;
  trades: number;
  wins: number;
  winRatePct: number;
  avgNetPct: number;
  netPnlInr: number;
  profitFactor: number;
  avgRMultiple: number;
  tag: 'PRIME' | 'NORM' | 'CHOP';
}

export interface HmJournalInsight {
  tone: 'positive' | 'warning' | 'neutral';
  title: string;
  detail: string;
}

export interface HmJournalDailyRow {
  dateIst: string;
  trades: number;
  winRatePct: number;
  dayPnlInr: number;
  cumulativePnlInr: number;
  drawdownPct: number;
}

export interface HmQuantJournalReport {
  generatedAtIso: string;
  style: HmTradingStyle;
  mode: HilegaSensitivityMode;
  minStars: number;
  symbolsEvaluated: number;
  summary: {
    trades: number;
    wins: number;
    losses: number;
    winRatePct: number;
    profitFactor: number;
    payoffRatio: number;
    expectancyPct: number;
    avgRMultiple: number;
    maxDrawdownPct: number;
    sharpeRatio: number;
    avgMfePct: number;
    avgMaePct: number;
    mfeCapturePct: number;
  };
  timingBuckets: HmJournalBucketRow[];
  timingAxisLabel: '15m Entry Slot (IST)' | 'Day of Week';
  signalMatrix: Array<{
    signal: string;
    side: 'LONG' | 'SHORT';
    trades: number;
    winRatePct: number;
    avgNetPct: number;
    profitFactor: number;
    netPnlInr: number;
  }>;
  starBuckets: HmJournalBucketRow[];
  missingStarImpact: HmStarAttributionRow[];
  dailyCurve: HmJournalDailyRow[];
  insights: HmJournalInsight[];
}

const DOW_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function round2(n: number): number {
  return Number(n.toFixed(2));
}

function round1(n: number): number {
  return Number(n.toFixed(1));
}

function toBucketRow(bucket: string, list: HmBacktestTradeRecord[]): HmJournalBucketRow {
  const wins = list.filter((t) => t.isWin);
  const grossWin = wins.reduce((a, t) => a + t.netPnlInr, 0);
  const grossLossAbs = Math.abs(
    list.filter((t) => !t.isWin).reduce((a, t) => a + t.netPnlInr, 0)
  );
  const netPnl = list.reduce((a, t) => a + t.netPnlInr, 0);
  const avgPct = list.length > 0 ? list.reduce((a, t) => a + t.netPnlPct, 0) / list.length : 0;
  const avgR = list.length > 0 ? list.reduce((a, t) => a + t.rMultiple, 0) / list.length : 0;
  const wr = list.length > 0 ? (wins.length / list.length) * 100 : 0;
  const pf = grossLossAbs > 0 ? grossWin / grossLossAbs : grossWin > 0 ? 99.9 : 0;

  let tag: 'PRIME' | 'NORM' | 'CHOP' = 'NORM';
  if (list.length >= 3 && avgPct >= 0.35 && wr >= 48) tag = 'PRIME';
  else if (list.length >= 3 && (avgPct <= -0.35 || wr < 35)) tag = 'CHOP';

  return {
    bucket,
    trades: list.length,
    wins: wins.length,
    winRatePct: round1(wr),
    avgNetPct: round2(avgPct),
    netPnlInr: Math.round(netPnl),
    profitFactor: round2(pf),
    avgRMultiple: round2(avgR),
    tag,
  };
}

function slot15m(timeIst: string): string {
  const [hStr, mStr] = timeIst.split(':');
  const h = Number(hStr) || 9;
  const m = Number(mStr) || 15;
  const floored = Math.floor(m / 15) * 15;
  return `${String(h).padStart(2, '0')}:${String(floored).padStart(2, '0')}`;
}

function dayOfWeek(dateIst: string): string {
  const [y, m, d] = dateIst.split('-').map(Number);
  const dt = new Date(Date.UTC(y, (m || 1) - 1, d || 1));
  return DOW_LABELS[dt.getUTCDay()] ?? 'Mon';
}

export function buildHilegaQuantJournal(params: {
  trades: HmBacktestTradeRecord[];
  starAttribution: HmStarAttributionRow[];
  style: HmTradingStyle;
  mode: HilegaSensitivityMode;
  minStars: number;
  symbolsEvaluated: number;
}): HmQuantJournalReport {
  const trades = [...params.trades].sort((a, b) => a.exitTimestampMs - b.exitTimestampMs);
  const wins = trades.filter((t) => t.isWin);
  const losses = trades.filter((t) => !t.isWin);
  const grossWin = wins.reduce((a, t) => a + t.netPnlInr, 0);
  const grossLossAbs = Math.abs(losses.reduce((a, t) => a + t.netPnlInr, 0));
  const avgWinPct = wins.length > 0 ? wins.reduce((a, t) => a + t.netPnlPct, 0) / wins.length : 0;
  const avgLossAbsPct =
    losses.length > 0
      ? Math.abs(losses.reduce((a, t) => a + t.netPnlPct, 0) / losses.length)
      : 0;
  const avgMfePct = trades.length > 0 ? trades.reduce((a, t) => a + t.mfePct, 0) / trades.length : 0;
  const avgMaePct = trades.length > 0 ? trades.reduce((a, t) => a + t.maePct, 0) / trades.length : 0;
  const expectancyPct =
    trades.length > 0 ? trades.reduce((a, t) => a + t.netPnlPct, 0) / trades.length : 0;
  const avgR =
    trades.length > 0 ? trades.reduce((a, t) => a + t.rMultiple, 0) / trades.length : 0;

  // Daily curve
  const byDate = new Map<string, HmBacktestTradeRecord[]>();
  for (const t of trades) {
    const arr = byDate.get(t.exitDateIst) ?? [];
    arr.push(t);
    byDate.set(t.exitDateIst, arr);
  }
  const baseEq = 500_000;
  let cumPnl = 0;
  let peakEq = baseEq;
  let maxDdPct = 0;
  const dailyRets: number[] = [];
  const dailyCurve: HmJournalDailyRow[] = [];

  for (const [dateIst, list] of Array.from(byDate.entries()).sort((a, b) => a[0].localeCompare(b[0]))) {
    const dayPnl = list.reduce((a, t) => a + t.netPnlInr, 0);
    const dayWins = list.filter((t) => t.isWin).length;
    cumPnl += dayPnl;
    const eq = baseEq + cumPnl;
    if (eq > peakEq) peakEq = eq;
    const ddPct = peakEq > 0 ? ((peakEq - eq) / peakEq) * 100 : 0;
    if (ddPct > maxDdPct) maxDdPct = ddPct;
    dailyRets.push(dayPnl / baseEq);
    dailyCurve.push({
      dateIst,
      trades: list.length,
      winRatePct: round1((dayWins / list.length) * 100),
      dayPnlInr: Math.round(dayPnl),
      cumulativePnlInr: Math.round(cumPnl),
      drawdownPct: round2(ddPct),
    });
  }

  let sharpeRatio = 0;
  if (dailyRets.length >= 2) {
    const mean = dailyRets.reduce((a, b) => a + b, 0) / dailyRets.length;
    const variance =
      dailyRets.reduce((a, b) => a + (b - mean) ** 2, 0) / (dailyRets.length - 1);
    const std = Math.sqrt(variance);
    if (std > 1e-9) sharpeRatio = round2((mean / std) * Math.sqrt(252));
  }

  // Timing buckets
  const isIntraday = params.style === 'INTRADAY';
  const timingMap = new Map<string, HmBacktestTradeRecord[]>();
  for (const t of trades) {
    const key = isIntraday ? slot15m(t.entryTimeIst) : dayOfWeek(t.entryDateIst);
    const arr = timingMap.get(key) ?? [];
    arr.push(t);
    timingMap.set(key, arr);
  }
  const dowOrder = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  const timingBuckets = Array.from(timingMap.entries())
    .sort((a, b) =>
      isIntraday ? a[0].localeCompare(b[0]) : dowOrder.indexOf(a[0]) - dowOrder.indexOf(b[0])
    )
    .map(([bucket, list]) => toBucketRow(bucket, list));

  // Signal matrix
  const sigMap = new Map<string, HmBacktestTradeRecord[]>();
  for (const t of trades) {
    const key = `${t.entrySignal}::${t.side}`;
    const arr = sigMap.get(key) ?? [];
    arr.push(t);
    sigMap.set(key, arr);
  }
  const signalMatrix = Array.from(sigMap.values())
    .map((list) => {
      const f = list[0];
      const b = toBucketRow(f.entrySignal, list);
      return {
        signal: f.entrySignal,
        side: f.side,
        trades: b.trades,
        winRatePct: b.winRatePct,
        avgNetPct: b.avgNetPct,
        profitFactor: b.profitFactor,
        netPnlInr: b.netPnlInr,
      };
    })
    .sort((a, b) => b.avgNetPct - a.avgNetPct);

  // Star buckets
  const starMap = new Map<string, HmBacktestTradeRecord[]>();
  for (const t of trades) {
    const k = `${t.stars}★`;
    const arr = starMap.get(k) ?? [];
    arr.push(t);
    starMap.set(k, arr);
  }
  const starBuckets = Array.from(starMap.entries())
    .sort((a, b) => b[0].localeCompare(a[0]))
    .map(([bucket, list]) => toBucketRow(bucket, list));

  // Automated edge insights
  const insights: HmJournalInsight[] = [];
  if (signalMatrix.length > 0) {
    const best = signalMatrix[0];
    insights.push({
      tone: best.avgNetPct > 0 ? 'positive' : 'neutral',
      title: `Strongest Setup: ${best.signal} (${best.side})`,
      detail: `${best.winRatePct}% win rate across ${best.trades} trades (avg ${best.avgNetPct >= 0 ? '+' : ''}${best.avgNetPct}%, PF ${best.profitFactor}).`,
    });
    const worst = signalMatrix[signalMatrix.length - 1];
    if (worst !== best && worst.avgNetPct < 0) {
      insights.push({
        tone: 'warning',
        title: `Lagging Setup: ${worst.signal} (${worst.side})`,
        detail: `Drag of ${worst.avgNetPct}% avg per trade (${worst.winRatePct}% WR over ${worst.trades} trades). Consider throttling or tightening stars.`,
      });
    }
  }
  const worstMissing = [...params.starAttribution]
    .filter((s) => s.tradesWithout >= 3)
    .sort((a, b) => a.avgNetPctWithout - b.avgNetPctWithout)[0];
  if (worstMissing) {
    insights.push({
      tone: worstMissing.avgNetPctWithout < 0 ? 'warning' : 'neutral',
      title: `Costly Missing Star: ${worstMissing.label}`,
      detail: `Trades missing this check averaged ${worstMissing.avgNetPctWithout >= 0 ? '+' : ''}${worstMissing.avgNetPctWithout}% (${worstMissing.winRateWithoutPct}% WR over ${worstMissing.tradesWithout} setups).`,
    });
  }

  return {
    generatedAtIso: new Date().toISOString(),
    style: params.style,
    mode: params.mode,
    minStars: params.minStars,
    symbolsEvaluated: params.symbolsEvaluated,
    summary: {
      trades: trades.length,
      wins: wins.length,
      losses: losses.length,
      winRatePct: trades.length > 0 ? round1((wins.length / trades.length) * 100) : 0,
      profitFactor: round2(grossLossAbs > 0 ? grossWin / grossLossAbs : grossWin > 0 ? 99.9 : 0),
      payoffRatio: round2(avgLossAbsPct > 0 ? avgWinPct / avgLossAbsPct : avgWinPct > 0 ? 99.9 : 0),
      expectancyPct: round2(expectancyPct),
      avgRMultiple: round2(avgR),
      maxDrawdownPct: round2(maxDdPct),
      sharpeRatio,
      avgMfePct: round2(avgMfePct),
      avgMaePct: round2(avgMaePct),
      mfeCapturePct: avgMfePct > 0.05 ? round1(Math.max(0, (expectancyPct / avgMfePct) * 100)) : 0,
    },
    timingBuckets,
    timingAxisLabel: isIntraday ? '15m Entry Slot (IST)' : 'Day of Week',
    signalMatrix,
    starBuckets,
    missingStarImpact: [...params.starAttribution].sort(
      (a, b) => a.avgNetPctWithout - b.avgNetPctWithout
    ),
    dailyCurve,
    insights,
  };
}
