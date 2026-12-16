import fs from 'node:fs';
import path from 'node:path';
import type { ChartOhlcvBar } from '../../src/types/market.ts';
import {
  computeAltronBtstSnapshot,
  computeAltronOverlay,
  type AltronMtfBundle,
} from '../engines/altronEngine.ts';
import type { AltronCombinedScanRow, BrokerHeaderMeta } from './altronService.ts';
import { getAltronMtfBundleWithBars } from './altronService.ts';
import { getChartOhlcvDataset } from './chartDataService.ts';

const IST_OFFSET_MS = 330 * 60_000;
const LEDGER_PATH = path.resolve(
  process.cwd(),
  'server',
  '.cache',
  'altron_btst_alerts_ledger.json'
);

export interface StoredBtstAlert {
  dateKey: string; // YYYY-MM-DD (IST)
  ticker: string;
  sector: string;
  side: 'BTST' | 'STBT';
  score: number;
  stage: 'PROVISIONAL' | 'FINAL' | 'LIVE';
  verdict: 'CANDIDATE' | 'BLOCKED' | 'BELOW_MIN' | 'INVALIDATED';
  alertPrice: number;
  invalidationPrice: number | null;
  clvPct: number;
  failedStars: string[];
  recordedAtIso: string;
}

export type BtstOutcomeStatus = 'WIN' | 'GAP_FADED' | 'STOPPED_OUT' | 'LOSS' | 'PENDING';

export interface BtstAlertReviewRow extends StoredBtstAlert {
  outcomeDate: string | null;
  nextOpenPrice: number | null;
  chk0930Price: number | null;
  exit0945Price: number | null;
  latestPrice: number | null;
  openGapPct: number | null;
  chk0930Pct: number | null;
  exit0945NetPct: number | null;
  latestNetPct: number | null;
  mfePct: number | null;
  maePct: number | null;
  invalidationHit: boolean;
  outcomeStatus: BtstOutcomeStatus;
}

export interface BtstReviewTierStats {
  bucket: string;
  count: number;
  wins: number;
  winRatePct: number;
  avgNetPct: number;
}

export interface BtstReviewSummary {
  totalAlerts: number;
  evaluatedCount: number;
  winCount: number;
  winRatePct: number;
  openGapWinRatePct: number;
  avgOpenGapPct: number;
  avg0930Pct: number;
  avg0945NetPct: number;
  avgLatestNetPct: number;
  avgMfePct: number;
  avgMaePct: number;
  profitFactor: number | null;
  bestTrade: { ticker: string; side: 'BTST' | 'STBT'; netPct: number } | null;
  worstTrade: { ticker: string; side: 'BTST' | 'STBT'; netPct: number } | null;
  byStarTier: BtstReviewTierStats[];
  bySide: BtstReviewTierStats[];
}

function getIstDateAndHhmm(barTimeSec: number): { dateKey: string; hhmm: number } {
  const ist = new Date(barTimeSec * 1000 + IST_OFFSET_MS);
  const yyyy = ist.getUTCFullYear();
  const mm = String(ist.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(ist.getUTCDate()).padStart(2, '0');
  const hhmm = ist.getUTCHours() * 100 + ist.getUTCMinutes();
  return { dateKey: `${yyyy}-${mm}-${dd}`, hhmm };
}

export function getIstDateKeyNow(nowMs = Date.now()): string {
  const ist = new Date(nowMs + IST_OFFSET_MS);
  return `${ist.getUTCFullYear()}-${String(ist.getUTCMonth() + 1).padStart(2, '0')}-${String(
    ist.getUTCDate()
  ).padStart(2, '0')}`;
}

function readLedger(): Record<string, StoredBtstAlert[]> {
  try {
    if (fs.existsSync(LEDGER_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(LEDGER_PATH, 'utf-8'));
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, StoredBtstAlert[]>;
      }
    }
  } catch {
    // ignore corrupt ledger
  }
  return {};
}

function writeLedger(ledger: Record<string, StoredBtstAlert[]>): void {
  try {
    const keys = Object.keys(ledger).sort().slice(-30);
    const trimmed: Record<string, StoredBtstAlert[]> = {};
    for (const k of keys) trimmed[k] = ledger[k];
    fs.mkdirSync(path.dirname(LEDGER_PATH), { recursive: true });
    fs.writeFileSync(LEDGER_PATH, JSON.stringify(trimmed), 'utf-8');
  } catch {
    // non-fatal
  }
}

export function listRecordedBtstDates(): string[] {
  return Object.keys(readLedger()).sort((a, b) => b.localeCompare(a));
}

export function recordBtstAlertsFromScan(
  rows: AltronCombinedScanRow[],
  dateKey = getIstDateKeyNow()
): number {
  const candidates = rows.filter(
    (r) => r.btst && r.btst.best.score >= 6 && r.btst.best.verdict !== 'BLOCKED'
  );
  if (candidates.length === 0) return 0;

  const ledger = readLedger();
  const existing = new Map<string, StoredBtstAlert>();
  for (const item of ledger[dateKey] ?? []) {
    existing.set(`${item.ticker}::${item.side}`, item);
  }

  for (const r of candidates) {
    const bt = r.btst!;
    const best = bt.best;
    const alert: StoredBtstAlert = {
      dateKey,
      ticker: r.ticker.trim().toUpperCase(),
      sector: r.sector || '',
      side: best.side,
      score: best.score,
      stage: best.stage,
      verdict: best.verdict,
      alertPrice: r.cmp,
      invalidationPrice: null,
      clvPct: bt.clvPct,
      failedStars: best.stars.filter((s) => !s.passed).map((s) => s.key),
      recordedAtIso: new Date().toISOString(),
    };
    existing.set(`${alert.ticker}::${alert.side}`, alert);
  }

  ledger[dateKey] = Array.from(existing.values()).sort((a, b) => b.score - a.score);
  writeLedger(ledger);
  return ledger[dateKey].length;
}

/**
 * Evaluates a single BTST/STBT alert against the next trading day's 15m bars.
 */
export function evaluateBtstAlertOutcome(params: {
  alert: StoredBtstAlert;
  nextDayBars15m: ChartOhlcvBar[];
  outcomeDate: string | null;
  costPct?: number;
}): BtstAlertReviewRow {
  const { alert, nextDayBars15m, outcomeDate, costPct = 0.1 } = params;
  if (!nextDayBars15m || nextDayBars15m.length === 0 || alert.alertPrice <= 0) {
    return {
      ...alert,
      outcomeDate,
      nextOpenPrice: null,
      chk0930Price: null,
      exit0945Price: null,
      latestPrice: null,
      openGapPct: null,
      chk0930Pct: null,
      exit0945NetPct: null,
      latestNetPct: null,
      mfePct: null,
      maePct: null,
      invalidationHit: false,
      outcomeStatus: 'PENDING',
    };
  }

  const sorted = [...nextDayBars15m].sort((a, b) => a.timestamp - b.timestamp);
  const openBar = sorted[0];
  const latestBar = sorted[sorted.length - 1];

  const bar0930 =
    sorted.find((b) => getIstDateAndHhmm(b.timestamp).hhmm >= 930) ?? latestBar;
  const bar0945 =
    sorted.find((b) => getIstDateAndHhmm(b.timestamp).hhmm >= 945) ?? latestBar;

  const nextOpenPrice = Number(openBar.open.toFixed(2));
  const chk0930Price = Number(bar0930.open.toFixed(2));
  const exit0945Price = Number(bar0945.open.toFixed(2));
  const latestPrice = Number(latestBar.close.toFixed(2));

  let dayTHigh = -Infinity;
  let dayTLow = Infinity;
  for (const b of sorted) {
    if (b.high > dayTHigh) dayTHigh = b.high;
    if (b.low < dayTLow) dayTLow = b.low;
  }

  const dir = alert.side === 'STBT' ? -1 : 1;
  const base = alert.alertPrice;
  const pct = (px: number) => Number((((px - base) / base) * 100 * dir).toFixed(2));

  const openGapPct = pct(nextOpenPrice);
  const chk0930Pct = pct(chk0930Price);
  const exit0945NetPct = Number((pct(exit0945Price) - costPct).toFixed(2));
  const latestNetPct = Number((pct(latestPrice) - costPct).toFixed(2));

  const mfePct = Number(
    (
      ((alert.side === 'BTST' ? dayTHigh - base : base - dayTLow) / base) *
      100
    ).toFixed(2)
  );
  const maePct = Number(
    (
      ((alert.side === 'BTST' ? dayTLow - base : base - dayTHigh) / base) *
      100
    ).toFixed(2)
  );

  const invalidationHit =
    alert.invalidationPrice !== null && alert.invalidationPrice > 0
      ? alert.side === 'BTST'
        ? dayTLow <= alert.invalidationPrice
        : dayTHigh >= alert.invalidationPrice
      : false;

  let outcomeStatus: BtstOutcomeStatus = 'LOSS';
  if (invalidationHit && exit0945NetPct < 0) {
    outcomeStatus = 'STOPPED_OUT';
  } else if (exit0945NetPct > 0) {
    outcomeStatus = 'WIN';
  } else if (openGapPct > 0 && exit0945NetPct <= 0) {
    outcomeStatus = 'GAP_FADED';
  }

  return {
    ...alert,
    outcomeDate,
    nextOpenPrice,
    chk0930Price,
    exit0945Price,
    latestPrice,
    openGapPct,
    chk0930Pct,
    exit0945NetPct,
    latestNetPct,
    mfePct,
    maePct,
    invalidationHit,
    outcomeStatus,
  };
}

function summarizeGroup(
  bucket: string,
  items: BtstAlertReviewRow[]
): BtstReviewTierStats {
  const evaluated = items.filter((r) => r.exit0945NetPct !== null);
  const wins = evaluated.filter((r) => (r.exit0945NetPct ?? 0) > 0).length;
  const sum = evaluated.reduce((acc, r) => acc + (r.exit0945NetPct ?? 0), 0);
  return {
    bucket,
    count: evaluated.length,
    wins,
    winRatePct:
      evaluated.length > 0 ? Math.round((wins / evaluated.length) * 100) : 0,
    avgNetPct:
      evaluated.length > 0 ? Number((sum / evaluated.length).toFixed(2)) : 0,
  };
}

export function summarizeBtstReviewOutcomes(
  rows: BtstAlertReviewRow[]
): BtstReviewSummary {
  const evaluated = rows.filter((r) => r.exit0945NetPct !== null);
  const n = evaluated.length;
  const winCount = evaluated.filter((r) => (r.exit0945NetPct ?? 0) > 0).length;
  const openGapWins = evaluated.filter((r) => (r.openGapPct ?? 0) > 0).length;

  let grossWin = 0;
  let grossLoss = 0;
  let sumGap = 0;
  let sum0930 = 0;
  let sum0945 = 0;
  let sumLatest = 0;
  let sumMfe = 0;
  let sumMae = 0;

  let best: BtstReviewSummary['bestTrade'] = null;
  let worst: BtstReviewSummary['worstTrade'] = null;

  for (const r of evaluated) {
    const net = r.exit0945NetPct ?? 0;
    if (net > 0) grossWin += net;
    else if (net < 0) grossLoss += Math.abs(net);
    sumGap += r.openGapPct ?? 0;
    sum0930 += r.chk0930Pct ?? 0;
    sum0945 += net;
    sumLatest += r.latestNetPct ?? 0;
    sumMfe += r.mfePct ?? 0;
    sumMae += r.maePct ?? 0;

    if (!best || net > best.netPct) {
      best = { ticker: r.ticker, side: r.side, netPct: net };
    }
    if (!worst || net < worst.netPct) {
      worst = { ticker: r.ticker, side: r.side, netPct: net };
    }
  }

  const byStarTier = [
    summarizeGroup('8–9★', evaluated.filter((r) => r.score >= 8)),
    summarizeGroup('7★', evaluated.filter((r) => r.score === 7)),
    summarizeGroup('6★', evaluated.filter((r) => r.score <= 6)),
  ].filter((g) => g.count > 0);

  const bySide = [
    summarizeGroup('BTST', evaluated.filter((r) => r.side === 'BTST')),
    summarizeGroup('STBT', evaluated.filter((r) => r.side === 'STBT')),
  ].filter((g) => g.count > 0);

  return {
    totalAlerts: rows.length,
    evaluatedCount: n,
    winCount,
    winRatePct: n > 0 ? Math.round((winCount / n) * 100) : 0,
    openGapWinRatePct: n > 0 ? Math.round((openGapWins / n) * 100) : 0,
    avgOpenGapPct: n > 0 ? Number((sumGap / n).toFixed(2)) : 0,
    avg0930Pct: n > 0 ? Number((sum0930 / n).toFixed(2)) : 0,
    avg0945NetPct: n > 0 ? Number((sum0945 / n).toFixed(2)) : 0,
    avgLatestNetPct: n > 0 ? Number((sumLatest / n).toFixed(2)) : 0,
    avgMfePct: n > 0 ? Number((sumMfe / n).toFixed(2)) : 0,
    avgMaePct: n > 0 ? Number((sumMae / n).toFixed(2)) : 0,
    profitFactor:
      grossLoss > 0
        ? Number((grossWin / grossLoss).toFixed(2))
        : grossWin > 0
          ? 99
          : null,
    bestTrade: best,
    worstTrade: worst,
    byStarTier,
    bySide,
  };
}

function getDistinctTradingDates(bars15m: ChartOhlcvBar[]): string[] {
  const set = new Set<string>();
  for (const b of bars15m) {
    set.add(getIstDateAndHhmm(b.timestamp).dateKey);
  }
  return Array.from(set).sort();
}

function sliceBundleToDate(
  bundle: AltronMtfBundle,
  bars15m: ChartOhlcvBar[],
  alertDate: string
): { bars15mCut: ChartOhlcvBar[]; bundleCut: AltronMtfBundle } {
  const cut15m = bars15m.filter(
    (b) => getIstDateAndHhmm(b.timestamp).dateKey <= alertDate
  );
  const cutDaily = (bundle.dailyBars ?? []).filter(
    (b) => getIstDateAndHhmm(b.timestamp).dateKey <= alertDate
  );
  const cutIdx15 = (bundle.indexBars15m ?? []).filter(
    (b) => getIstDateAndHhmm(b.timestamp).dateKey <= alertDate
  );
  const cutIdx1d = (bundle.indexBars1d ?? []).filter(
    (b) => getIstDateAndHhmm(b.timestamp).dateKey <= alertDate
  );
  const cutSec15 = (bundle.sectorBars15m ?? []).filter(
    (b) => getIstDateAndHhmm(b.timestamp).dateKey <= alertDate
  );

  return {
    bars15mCut: cut15m,
    bundleCut: {
      ...bundle,
      dailyBars: cutDaily,
      indexBars15m: cutIdx15,
      indexBars1d: cutIdx1d,
      sectorBars15m: cutSec15,
    },
  };
}

export async function runAltronBtstPerformanceReview(params: {
  stocks: Array<{ ticker: string; sector?: string }>;
  targetDate?: string;
  minStars?: number;
  costPct?: number;
  brokerMeta?: BrokerHeaderMeta;
}): Promise<{
  ok: true;
  alertDate: string;
  outcomeDate: string | null;
  availableDates: string[];
  source: 'LEDGER' | 'REPLAY';
  summary: BtstReviewSummary;
  rows: BtstAlertReviewRow[];
}> {
  const minStars = params.minStars ?? 6;
  const costPct = params.costPct ?? 0.1;

  // Determine available trading dates from benchmark NIFTY 50 15m bars
  const bench = await getChartOhlcvDataset({
    symbol: 'NIFTY 50',
    interval: '15m',
    range: '59d',
    includeNifty: false,
    brokerMeta: params.brokerMeta,
  });
  const tradingDates = getDistinctTradingDates(bench.bars ?? []);
  const defaultAlertDate =
    tradingDates.length >= 2
      ? tradingDates[tradingDates.length - 2]
      : tradingDates[0] ?? getIstDateKeyNow(Date.now() - 86_400_000);

  const alertDate = params.targetDate || defaultAlertDate;
  const alertIdx = tradingDates.indexOf(alertDate);
  const outcomeDate =
    alertIdx >= 0 && alertIdx + 1 < tradingDates.length
      ? tradingDates[alertIdx + 1]
      : tradingDates[tradingDates.length - 1] > alertDate
        ? tradingDates[tradingDates.length - 1]
        : null;

  const ledger = readLedger();
  const savedAlerts = (ledger[alertDate] ?? []).filter((a) => a.score >= minStars);

  if (savedAlerts.length > 0) {
    const reviewRows: BtstAlertReviewRow[] = [];
    const batchSize = 8;
    for (let i = 0; i < savedAlerts.length; i += batchSize) {
      const chunk = savedAlerts.slice(i, i + batchSize);
      const settled = await Promise.allSettled(
        chunk.map(async (alert) => {
          const ds = await getChartOhlcvDataset({
            symbol: alert.ticker,
            interval: '15m',
            range: '59d',
            includeNifty: false,
            brokerMeta: params.brokerMeta,
          });
          const nextBars = outcomeDate
            ? (ds.bars ?? []).filter(
                (b) => getIstDateAndHhmm(b.timestamp).dateKey === outcomeDate
              )
            : [];
          return evaluateBtstAlertOutcome({
            alert,
            nextDayBars15m: nextBars,
            outcomeDate,
            costPct,
          });
        })
      );
      for (const s of settled) {
        if (s.status === 'fulfilled') reviewRows.push(s.value);
      }
    }
    reviewRows.sort((a, b) => b.score - a.score);
    const availableDates = Array.from(
      new Set([...listRecordedBtstDates(), ...tradingDates.slice(-10, -1)])
    ).sort((a, b) => b.localeCompare(a));

    return {
      ok: true,
      alertDate,
      outcomeDate,
      availableDates,
      source: 'LEDGER',
      summary: summarizeBtstReviewOutcomes(reviewRows),
      rows: reviewRows,
    };
  }

  // Historical Replay Fallback: reconstruct alertDate BTST/STBT candidates from 15m/1D bars
  const pool = params.stocks.slice(0, 80);
  const replayedAlerts: StoredBtstAlert[] = [];
  const reviewRows: BtstAlertReviewRow[] = [];
  const batchSize = 8;

  for (let i = 0; i < pool.length; i += batchSize) {
    const chunk = pool.slice(i, i + batchSize);
    const settled = await Promise.allSettled(
      chunk.map(async (item) => {
        const ticker = item.ticker.trim().toUpperCase();
        const { bundle, bars15m } = await getAltronMtfBundleWithBars({
          symbol: ticker,
          sector: item.sector,
          brokerMeta: params.brokerMeta,
        });
        const { bars15mCut, bundleCut } = sliceBundleToDate(
          bundle,
          bars15m,
          alertDate
        );
        if (bars15mCut.length < 30 || (bundleCut.dailyBars?.length ?? 0) < 25) return null;

        const orbOverlay = computeAltronOverlay(bars15mCut, bundleCut);
        const btst = computeAltronBtstSnapshot({
          bars15m: bars15mCut,
          bars1d: bundleCut.dailyBars ?? [],
          orbOverlay,
          mtfBundle: bundleCut,
          minScore: minStars,
        });
        if (!btst || btst.best.score < minStars || btst.best.verdict === 'BLOCKED') {
          return null;
        }

        const dayBars = bars15mCut.filter(
          (b) => getIstDateAndHhmm(b.timestamp).dateKey === alertDate
        );
        if (dayBars.length === 0) return null;
        const alertClose = dayBars[dayBars.length - 1].close;
        const dayHigh = Math.max(...dayBars.map((b) => b.high));
        const dayLow = Math.min(...dayBars.map((b) => b.low));

        const alert: StoredBtstAlert = {
          dateKey: alertDate,
          ticker,
          sector: item.sector ?? '',
          side: btst.best.side,
          score: btst.best.score,
          stage: btst.best.stage,
          verdict: btst.best.verdict,
          alertPrice: Number(alertClose.toFixed(2)),
          invalidationPrice: Number(
            (btst.best.side === 'BTST' ? dayLow : dayHigh).toFixed(2)
          ),
          clvPct: btst.clvPct,
          failedStars: btst.best.stars.filter((s) => !s.passed).map((s) => s.key),
          recordedAtIso: new Date().toISOString(),
        };
        replayedAlerts.push(alert);

        const nextBars = outcomeDate
          ? bars15m.filter((b) => getIstDateAndHhmm(b.timestamp).dateKey === outcomeDate)
          : [];
        return evaluateBtstAlertOutcome({
          alert,
          nextDayBars15m: nextBars,
          outcomeDate,
          costPct,
        });
      })
    );

    for (const s of settled) {
      if (s.status === 'fulfilled' && s.value) reviewRows.push(s.value);
    }
  }

  if (replayedAlerts.length > 0) {
    const nextLedger = readLedger();
    nextLedger[alertDate] = replayedAlerts.sort((a, b) => b.score - a.score);
    writeLedger(nextLedger);
  }

  reviewRows.sort((a, b) => b.score - a.score);
  const availableDates = Array.from(
    new Set([...listRecordedBtstDates(), ...tradingDates.slice(-10, -1)])
  ).sort((a, b) => b.localeCompare(a));

  return {
    ok: true,
    alertDate,
    outcomeDate,
    availableDates,
    source: 'REPLAY',
    summary: summarizeBtstReviewOutcomes(reviewRows),
    rows: reviewRows,
  };
}
