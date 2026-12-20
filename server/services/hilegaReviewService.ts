import fs from 'node:fs';
import path from 'node:path';
import type { ChartInterval, ChartOhlcvBar } from '../../src/types/market.ts';
import type { HilegaSensitivityMode } from '../engines/hilegaMilegaEngine.ts';
import type { HmGateMode, HmTradingStyle } from '../engines/hilegaStarEngine.ts';
import type { HilegaMilegaScanRow } from './hilegaMilegaService.ts';
import { getChartOhlcvDataset } from './chartDataService.ts';
import type { FnoBrokerMeta } from './fnoInstrumentResolver.ts';
import { IST_OFFSET_MS } from './nseMarketClock.ts';

export type HmReviewOutcomeStatus =
  | 'PENDING'
  | 'OPEN_WIN'
  | 'OPEN_LOSS'
  | 'STOP_HIT'
  | 'TARGET_HIT'
  | 'HORIZON_WIN'
  | 'HORIZON_LOSS';

export interface HmAlertRecord {
  id: string;
  ticker: string;
  sector: string;
  style: HmTradingStyle;
  mode: HilegaSensitivityMode;
  gateMode: HmGateMode;
  timeframe: string;
  signal: string;
  side: 'LONG' | 'SHORT';
  stars: number;
  maxStars: number;
  entryPrice: number;
  stopLoss: number;
  targetPrice: number;
  alertDateIst: string;
  alertTimeIst: string;
  alertTimestampMs: number;
  source: 'LIVE_SCAN' | 'AUTO_PAPER' | 'MANUAL';
  universe?: string;
  recordedAtIso: string;
  // Outcome fields (populated during review)
  outcomeStatus: HmReviewOutcomeStatus;
  barsElapsed: number;
  horizonBars: number;
  latestPrice: number | null;
  latestNetPct: number | null;
  mfePct: number | null;
  maePct: number | null;
  netPctAfterCosts: number | null;
  reviewedAtIso: string | null;
}

export interface HmReviewBucketRow {
  key: string;
  total: number;
  evaluated: number;
  winRatePct: number;
  avgNetPct: number;
  avgMfePct: number;
  avgMaePct: number;
}

export interface HmReviewSummary {
  totalAlerts: number;
  evaluatedCount: number;
  pendingCount: number;
  wins: number;
  losses: number;
  stopsHit: number;
  targetsHit: number;
  winRatePct: number;
  avgNetPct: number;
  avgMfePct: number;
  avgMaePct: number;
  bySignalType: HmReviewBucketRow[];
  byStarSide: HmReviewBucketRow[];
}

export interface HmReviewReport {
  generatedAtIso: string;
  styleFilter: string;
  minStarsFilter: number;
  summary: HmReviewSummary;
  alerts: HmAlertRecord[];
}

const LEDGER_PATH = path.resolve(process.cwd(), 'server', '.cache', 'hm_alerts_ledger.json');
const MAX_LEDGER_RECORDS = 5000;
const ROUND_TRIP_COST_PCT = 0.2;

const SHORT_SIGNALS = new Set([
  'TOP_REVERSAL_SHORT',
  'ADD_SHORT_20SMA',
  'LOW_BREAKDOWN_SHORT',
  'EARLY_BEAR_DIV',
  'EARLY_SHORT',
  'ADV_LOW_BREAK',
]);

function round2(n: number): number {
  return Number(n.toFixed(2));
}

function round1(n: number): number {
  return Number(n.toFixed(1));
}

export function toIstDateAndTimeMs(epochRaw: number): {
  epochMs: number;
  dateIst: string;
  timeIst: string;
} {
  const epochMs = epochRaw > 1e12 ? epochRaw : epochRaw * 1000;
  const ist = new Date(epochMs + IST_OFFSET_MS);
  const dateIst = `${ist.getUTCFullYear()}-${String(ist.getUTCMonth() + 1).padStart(
    2,
    '0'
  )}-${String(ist.getUTCDate()).padStart(2, '0')}`;
  const timeIst = `${String(ist.getUTCHours()).padStart(2, '0')}:${String(
    ist.getUTCMinutes()
  ).padStart(2, '0')}`;
  return { epochMs, dateIst, timeIst };
}

export function defaultHorizonBarsForStyle(style: HmTradingStyle): number {
  switch (style) {
    case 'INTRADAY':
      return 12;
    case 'SWING':
      return 10;
    case 'POSITIONAL':
      return 8;
    case 'INVESTMENT':
      return 6;
    default:
      return 10;
  }
}

export function inferSideFromSignal(signal: string): 'LONG' | 'SHORT' {
  return SHORT_SIGNALS.has(signal) ? 'SHORT' : 'LONG';
}

function inferStyleFromTimeframe(tf: string): HmTradingStyle {
  if (tf === '5m' || tf === '15m' || tf === '1h') return 'INTRADAY';
  if (tf === '1w') return 'POSITIONAL';
  if (tf === '1M') return 'INVESTMENT';
  return 'SWING';
}

export function readHmAlertLedger(customPath?: string): HmAlertRecord[] {
  const target = customPath || process.env.HM_ALERTS_LEDGER_PATH || LEDGER_PATH;
  try {
    if (!fs.existsSync(target)) return [];
    const raw = fs.readFileSync(target, 'utf8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as HmAlertRecord[]) : [];
  } catch {
    return [];
  }
}

export function writeHmAlertLedger(records: HmAlertRecord[], customPath?: string): void {
  const target = customPath || process.env.HM_ALERTS_LEDGER_PATH || LEDGER_PATH;
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const trimmed = [...records]
    .sort((a, b) => b.alertTimestampMs - a.alertTimestampMs)
    .slice(0, MAX_LEDGER_RECORDS);
  fs.writeFileSync(target, JSON.stringify(trimmed, null, 2), 'utf8');
}

export function recordHilegaAlertsFromScan(params: {
  rows: HilegaMilegaScanRow[];
  style?: HmTradingStyle;
  mode: HilegaSensitivityMode;
  gateMode?: HmGateMode;
  minStars?: number;
  source?: 'LIVE_SCAN' | 'AUTO_PAPER' | 'MANUAL';
  universe?: string;
  customPath?: string;
}): { recorded: number; total: number } {
  const minStars = params.minStars ?? 4;
  const source = params.source ?? 'LIVE_SCAN';
  const existing = readHmAlertLedger(params.customPath);
  const byId = new Map(existing.map((r) => [r.id, r]));
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  let recorded = 0;

  for (const row of params.rows) {
    if (!row.signal || row.signal === 'NEUTRAL' || row.signal === 'SQUEEZE_SKIP') continue;
    const isExit = row.signal === 'EXIT_LONG' || row.signal === 'EXIT_SHORT' || row.signal === 'EARLY_FULL_EXIT' || row.signal === 'FULL_EXIT';
    if (isExit) continue;

    const stars = row.sevenStar?.finalStars ?? Math.min(7, Math.max(0, Math.round(row.score / 14)));
    if (stars < minStars) continue;

    const style: HmTradingStyle = params.style ?? inferStyleFromTimeframe(row.timeframe);
    const side = inferSideFromSignal(row.signal);
    const barTs =
      typeof row.lastBarTimestamp === 'number' && row.lastBarTimestamp > 0
        ? row.lastBarTimestamp > 1e12
          ? row.lastBarTimestamp
          : row.lastBarTimestamp * 1000
        : nowMs;
    const ist = toIstDateAndTimeMs(barTs);
    const id = `${row.ticker.toUpperCase()}|${style}|${row.signal}|${side}|${ist.dateIst}`;

    if (byId.has(id)) continue;

    const entryPrice = Number.isFinite(row.entryPrice) && row.entryPrice > 0 ? row.entryPrice : row.cmp;
    if (!Number.isFinite(entryPrice) || entryPrice <= 0) continue;

    const rawStop =
      Number.isFinite(row.stopLoss) && row.stopLoss > 0
        ? row.stopLoss
        : side === 'LONG'
          ? entryPrice * 0.97
          : entryPrice * 1.03;
    const riskPerShare = Math.max(entryPrice * 0.008, Math.abs(entryPrice - rawStop));
    const stopLoss =
      side === 'LONG' ? round2(entryPrice - riskPerShare) : round2(entryPrice + riskPerShare);
    const targetPrice =
      side === 'LONG'
        ? round2(entryPrice + riskPerShare * 2)
        : round2(entryPrice - riskPerShare * 2);

    const record: HmAlertRecord = {
      id,
      ticker: row.ticker.toUpperCase(),
      sector: row.sector || 'Diversified',
      style,
      mode: params.mode,
      gateMode: params.gateMode ?? 'STRICT_50',
      timeframe: row.timeframe,
      signal: row.signal,
      side,
      stars,
      maxStars: row.sevenStar?.activeStarsDenominator || 7,
      entryPrice: round2(entryPrice),
      stopLoss,
      targetPrice,
      alertDateIst: ist.dateIst,
      alertTimeIst: ist.timeIst,
      alertTimestampMs: ist.epochMs,
      source,
      universe: params.universe,
      recordedAtIso: nowIso,
      outcomeStatus: 'PENDING',
      barsElapsed: 0,
      horizonBars: defaultHorizonBarsForStyle(style),
      latestPrice: null,
      latestNetPct: null,
      mfePct: null,
      maePct: null,
      netPctAfterCosts: null,
      reviewedAtIso: null,
    };

    byId.set(id, record);
    recorded++;
  }

  const next = Array.from(byId.values());
  if (recorded > 0) {
    writeHmAlertLedger(next, params.customPath);
  }
  return { recorded, total: next.length };
}

export function evaluateHmAlertOutcome(
  record: HmAlertRecord,
  bars: ChartOhlcvBar[],
  horizonOverride?: number
): HmAlertRecord {
  const horizonBars = horizonOverride ?? record.horizonBars ?? defaultHorizonBarsForStyle(record.style);
  const reviewedAtIso = new Date().toISOString();

  if (!Array.isArray(bars) || bars.length === 0) {
    return {
      ...record,
      horizonBars,
      outcomeStatus: 'PENDING',
      barsElapsed: 0,
      latestPrice: null,
      latestNetPct: null,
      mfePct: null,
      maePct: null,
      netPctAfterCosts: null,
      reviewedAtIso,
    };
  }

  // Locate the alert bar strictly by IST date (and closest timestamp for intraday)
  let entryIdx = -1;
  for (let i = bars.length - 1; i >= 0; i--) {
    const bIst = toIstDateAndTimeMs(bars[i].timestamp);
    if (record.style === 'INTRADAY') {
      if (bIst.dateIst === record.alertDateIst && bIst.epochMs <= record.alertTimestampMs + 60_000) {
        entryIdx = i;
        break;
      }
    } else if (bIst.dateIst <= record.alertDateIst) {
      entryIdx = i;
      break;
    }
  }

  if (entryIdx < 0 || entryIdx >= bars.length - 1) {
    return {
      ...record,
      horizonBars,
      outcomeStatus: 'PENDING',
      barsElapsed: 0,
      latestPrice: null,
      latestNetPct: null,
      mfePct: null,
      maePct: null,
      netPctAfterCosts: null,
      reviewedAtIso,
    };
  }

  const forwardBars = bars.slice(entryIdx + 1, entryIdx + 1 + horizonBars);
  if (forwardBars.length === 0) {
    return {
      ...record,
      horizonBars,
      outcomeStatus: 'PENDING',
      barsElapsed: 0,
      latestPrice: null,
      latestNetPct: null,
      mfePct: null,
      maePct: null,
      netPctAfterCosts: null,
      reviewedAtIso,
    };
  }

  const entry = record.entryPrice;
  const side = record.side;
  let mfePct = 0;
  let maePct = 0;
  let status: HmReviewOutcomeStatus = 'PENDING';
  let exitPrice = forwardBars[forwardBars.length - 1].close;
  let barsElapsed = forwardBars.length;

  for (let j = 0; j < forwardBars.length; j++) {
    const b = forwardBars[j];
    const fav =
      side === 'LONG' ? ((b.high - entry) / entry) * 100 : ((entry - b.low) / entry) * 100;
    const adv =
      side === 'LONG' ? ((b.low - entry) / entry) * 100 : ((entry - b.high) / entry) * 100;
    if (fav > mfePct) mfePct = fav;
    if (adv < maePct) maePct = adv;

    const hitStop = side === 'LONG' ? b.low <= record.stopLoss : b.high >= record.stopLoss;
    const hitTarget = side === 'LONG' ? b.high >= record.targetPrice : b.low <= record.targetPrice;

    if (hitStop) {
      status = 'STOP_HIT';
      exitPrice = record.stopLoss;
      barsElapsed = j + 1;
      break;
    }
    if (hitTarget) {
      status = 'TARGET_HIT';
      exitPrice = record.targetPrice;
      barsElapsed = j + 1;
      break;
    }
  }

  const rawRetPct =
    side === 'LONG' ? ((exitPrice - entry) / entry) * 100 : ((entry - exitPrice) / entry) * 100;
  const netPctAfterCosts = rawRetPct - ROUND_TRIP_COST_PCT;

  if (status === 'PENDING') {
    if (forwardBars.length >= horizonBars) {
      status = netPctAfterCosts > 0 ? 'HORIZON_WIN' : 'HORIZON_LOSS';
    } else {
      status = netPctAfterCosts > 0 ? 'OPEN_WIN' : 'OPEN_LOSS';
    }
  }

  return {
    ...record,
    horizonBars,
    outcomeStatus: status,
    barsElapsed,
    latestPrice: round2(exitPrice),
    latestNetPct: round2(rawRetPct),
    mfePct: round2(mfePct),
    maePct: round2(maePct),
    netPctAfterCosts: round2(netPctAfterCosts),
    reviewedAtIso,
  };
}

function summarizeByBucket(
  records: HmAlertRecord[],
  keyFn: (r: HmAlertRecord) => string
): HmReviewBucketRow[] {
  const map = new Map<string, HmAlertRecord[]>();
  for (const r of records) {
    const k = keyFn(r);
    const arr = map.get(k) ?? [];
    arr.push(r);
    map.set(k, arr);
  }

  return Array.from(map.entries())
    .map(([key, list]) => {
      const evaluated = list.filter(
        (r) => r.outcomeStatus !== 'PENDING' && r.latestNetPct !== null
      );
      const wins = evaluated.filter(
        (r) =>
          r.outcomeStatus === 'TARGET_HIT' ||
          r.outcomeStatus === 'HORIZON_WIN' ||
          r.outcomeStatus === 'OPEN_WIN'
      ).length;
      const denom = evaluated.length;
      return {
        key,
        total: list.length,
        evaluated: denom,
        winRatePct: denom > 0 ? round1((wins / denom) * 100) : 0,
        avgNetPct:
          denom > 0
            ? round2(evaluated.reduce((a, r) => a + (r.latestNetPct ?? 0), 0) / denom)
            : 0,
        avgMfePct:
          denom > 0 ? round2(evaluated.reduce((a, r) => a + (r.mfePct ?? 0), 0) / denom) : 0,
        avgMaePct:
          denom > 0 ? round2(evaluated.reduce((a, r) => a + (r.maePct ?? 0), 0) / denom) : 0,
      };
    })
    .sort((a, b) => b.total - a.total || b.avgNetPct - a.avgNetPct);
}

export function computeHmReviewSummary(records: HmAlertRecord[]): HmReviewSummary {
  const evaluated = records.filter(
    (r) => r.outcomeStatus !== 'PENDING' && r.latestNetPct !== null
  );
  const pendingCount = records.length - evaluated.length;
  const wins = evaluated.filter(
    (r) =>
      r.outcomeStatus === 'TARGET_HIT' ||
      r.outcomeStatus === 'HORIZON_WIN' ||
      r.outcomeStatus === 'OPEN_WIN'
  ).length;
  const losses = evaluated.filter(
    (r) =>
      r.outcomeStatus === 'STOP_HIT' ||
      r.outcomeStatus === 'HORIZON_LOSS' ||
      r.outcomeStatus === 'OPEN_LOSS'
  ).length;
  const stopsHit = evaluated.filter((r) => r.outcomeStatus === 'STOP_HIT').length;
  const targetsHit = evaluated.filter((r) => r.outcomeStatus === 'TARGET_HIT').length;
  const denom = evaluated.length;

  return {
    totalAlerts: records.length,
    evaluatedCount: denom,
    pendingCount,
    wins,
    losses,
    stopsHit,
    targetsHit,
    winRatePct: denom > 0 ? round1((wins / denom) * 100) : 0,
    avgNetPct:
      denom > 0
        ? round2(evaluated.reduce((a, r) => a + (r.latestNetPct ?? 0), 0) / denom)
        : 0,
    avgMfePct:
      denom > 0 ? round2(evaluated.reduce((a, r) => a + (r.mfePct ?? 0), 0) / denom) : 0,
    avgMaePct:
      denom > 0 ? round2(evaluated.reduce((a, r) => a + (r.maePct ?? 0), 0) / denom) : 0,
    bySignalType: summarizeByBucket(records, (r) => r.signal),
    byStarSide: summarizeByBucket(records, (r) => `${r.stars}★ ${r.side}`),
  };
}

export async function buildHilegaReviewReport(params: {
  style?: HmTradingStyle | 'ALL';
  minStars?: number;
  brokerMeta?: FnoBrokerMeta;
  forceRefresh?: boolean;
  customPath?: string;
}): Promise<HmReviewReport> {
  const styleFilter = params.style ?? 'ALL';
  const minStarsFilter = params.minStars ?? 0;
  const all = readHmAlertLedger(params.customPath);
  const filtered = all.filter((r) => {
    if (styleFilter !== 'ALL' && r.style !== styleFilter) return false;
    if (r.stars < minStarsFilter) return false;
    return true;
  });

  // Group by ticker + timeframe so we fetch each chart series once
  const seriesCache = new Map<string, ChartOhlcvBar[]>();
  const keysToFetch = Array.from(
    new Set(filtered.slice(0, 120).map((r) => `${r.ticker}|${r.timeframe}`))
  );

  const BATCH = 6;
  for (let i = 0; i < keysToFetch.length; i += BATCH) {
    const chunk = keysToFetch.slice(i, i + BATCH);
    await Promise.all(
      chunk.map(async (k) => {
        const [ticker, tf] = k.split('|');
        try {
          const ds = await getChartOhlcvDataset({
            symbol: ticker,
            interval: (tf || '1d') as ChartInterval,
            brokerMeta: params.brokerMeta,
          });
          seriesCache.set(k, ds.bars ?? []);
        } catch {
          seriesCache.set(k, []);
        }
      })
    );
  }

  const reviewed: HmAlertRecord[] = filtered.slice(0, 200).map((r) => {
    const bars = seriesCache.get(`${r.ticker}|${r.timeframe}`) ?? [];
    if (bars.length === 0) return r;
    return evaluateHmAlertOutcome(r, bars);
  });

  // Persist updated outcomes back to ledger
  if (reviewed.length > 0) {
    const byId = new Map(all.map((r) => [r.id, r]));
    for (const rev of reviewed) byId.set(rev.id, rev);
    writeHmAlertLedger(Array.from(byId.values()), params.customPath);
  }

  const summary = computeHmReviewSummary(reviewed);

  return {
    generatedAtIso: new Date().toISOString(),
    styleFilter,
    minStarsFilter,
    summary,
    alerts: reviewed.sort((a, b) => b.alertTimestampMs - a.alertTimestampMs),
  };
}
