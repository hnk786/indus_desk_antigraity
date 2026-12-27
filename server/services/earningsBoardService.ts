import type { CalendarEvent, MarketDataset, StockRecord } from '../../src/types/market.ts';
import { getCalmZoneSnapshot } from '../engines/calmZoneEngine.ts';
import { getResultAndSeasonalityAnalysis } from '../engines/resultAnalysisEngine.ts';
import { IST_OFFSET_MS } from './nseMarketClock.ts';
import { escapeTgHtml } from './telegramIntelligenceService.ts';

export type EarningsExpiryTiming = 'BEFORE_EXPIRY' | 'AFTER_EXPIRY' | 'CASH_ONLY';

export interface EarningsBoardRow {
  eventId: string;
  ticker: string;
  companyName: string;
  sector: string;
  dateLabel: string;
  dateIso: string;
  timeIst: string;
  daysUntil: number | null;
  impact: CalendarEvent['impact'];
  consensus: string;
  prior: string;
  cmp: number | null;
  vgmGrade: string | null;
  fwdPe: number | null;
  stage: string | null;
  isFno: boolean;
  expiryTiming: EarningsExpiryTiming;
  calmScore: number | null;
  ivToRvRatio: number | null;
  rv60Pct: number | null;
  janAvgRetPct: number | null;
  janWinRatePct: number | null;
  janAvgRvPct: number | null;
}

export interface EarningsBoardPayload {
  ok: true;
  asOfDateIst: string;
  activeExpiryIst: string | null;
  total: number;
  next7Days: number;
  next14Days: number;
  fnoBeforeExpiry: number;
  rows: EarningsBoardRow[];
}

export function getTodayIstDateKey(now = new Date()): string {
  return new Date(now.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
}

export function computeDaysUntilIst(targetDateIso: string | undefined | null, todayIst: string): number | null {
  if (!targetDateIso || !/^\d{4}-\d{2}-\d{2}$/.test(targetDateIso)) return null;
  const tMs = Date.parse(`${targetDateIso}T00:00:00Z`);
  const nMs = Date.parse(`${todayIst}T00:00:00Z`);
  if (!Number.isFinite(tMs) || !Number.isFinite(nMs)) return null;
  return Math.round((tMs - nMs) / 86_400_000);
}

export function classifyEarningsExpiryTiming(params: {
  isFno: boolean;
  dateIso: string | undefined | null;
  activeExpiryIst: string | null;
}): EarningsExpiryTiming {
  if (!params.isFno) return 'CASH_ONLY';
  if (!params.dateIso || !params.activeExpiryIst) return 'AFTER_EXPIRY';
  return params.dateIso <= params.activeExpiryIst ? 'BEFORE_EXPIRY' : 'AFTER_EXPIRY';
}

function parseForwardPe(consensus: string | undefined): number | null {
  if (!consensus) return null;
  const m = consensus.match(/Fwd\s*P\/E\s*([\d.]+)x/i);
  if (!m) return null;
  const v = Number(m[1]);
  return Number.isFinite(v) ? v : null;
}

export function buildEarningsBoardSnapshot(dataset: MarketDataset, now = new Date()): EarningsBoardPayload {
  const todayIst = getTodayIstDateKey(now);
  const earningsEvents = (dataset.calendars ?? []).filter((e) => e.category === 'EARNINGS' && e.ticker);

  const stockByTicker = new Map<string, StockRecord>();
  for (const s of dataset.stocks ?? []) {
    stockByTicker.set(s.ticker.trim().toUpperCase(), s);
  }

  let activeExpiryIst: string | null = null;
  const calmByTicker = new Map<string, { calmScore: number; ivToRvRatio: number | null; rv60Pct: number }>();
  try {
    const calm = getCalmZoneSnapshot();
    activeExpiryIst = calm.activeExpiryIst;
    for (const r of calm.rows ?? []) {
      calmByTicker.set(r.ticker.toUpperCase(), {
        calmScore: r.calmScore,
        ivToRvRatio: r.ivToRvRatio,
        rv60Pct: r.rv60Pct,
      });
    }
  } catch {
    // Non-fatal if warehouse not hydrated
  }

  const rows: EarningsBoardRow[] = earningsEvents.map((e) => {
    const ticker = String(e.ticker ?? '').trim().toUpperCase();
    const st = stockByTicker.get(ticker);
    const calm = calmByTicker.get(ticker);
    const isFno = Boolean(calm);
    const dateIso = e.exDateIso || '';
    const daysUntil = computeDaysUntilIst(dateIso, todayIst);
    const expiryTiming = classifyEarningsExpiryTiming({ isFno, dateIso, activeExpiryIst });

    let janAvgRetPct: number | null = null;
    let janWinRatePct: number | null = null;
    let janAvgRvPct: number | null = null;
    try {
      const ra = getResultAndSeasonalityAnalysis(ticker, []);
      const jan = ra.seasonality.find((m) => m.month === 1 && m.samples > 0);
      if (jan) {
        janAvgRetPct = jan.avgRetPct;
        janWinRatePct = jan.winRatePct;
        janAvgRvPct = jan.avgRvPct;
      }
    } catch {
      // non-fatal
    }

    return {
      eventId: e.id,
      ticker,
      companyName: e.companyName || st?.name || ticker,
      sector: e.sector || st?.sector || 'Others',
      dateLabel: e.date,
      dateIso,
      timeIst: e.timeIst || 'After Market',
      daysUntil,
      impact: e.impact,
      consensus: e.consensus || 'Awaiting consensus',
      prior: e.prior || '',
      cmp: typeof st?.cmp === 'number' ? st.cmp : null,
      vgmGrade: st?.vgmGrade ?? null,
      fwdPe: parseForwardPe(e.consensus),
      stage: null,
      isFno,
      expiryTiming,
      calmScore: calm?.calmScore ?? null,
      ivToRvRatio: calm?.ivToRvRatio ?? null,
      rv60Pct: calm?.rv60Pct ?? null,
      janAvgRetPct,
      janWinRatePct,
      janAvgRvPct,
    };
  });

  rows.sort((a, b) => {
    const da = a.daysUntil ?? 9999;
    const db = b.daysUntil ?? 9999;
    if (da !== db) return da - db;
    return a.ticker.localeCompare(b.ticker);
  });

  return {
    ok: true,
    asOfDateIst: todayIst,
    activeExpiryIst,
    total: rows.length,
    next7Days: rows.filter((r) => r.daysUntil !== null && r.daysUntil >= 0 && r.daysUntil <= 7).length,
    next14Days: rows.filter((r) => r.daysUntil !== null && r.daysUntil >= 0 && r.daysUntil <= 14).length,
    fnoBeforeExpiry: rows.filter((r) => r.expiryTiming === 'BEFORE_EXPIRY' && (r.daysUntil === null || r.daysUntil >= 0)).length,
    rows,
  };
}

export function formatEarningsTelegramDigest(
  payload: EarningsBoardPayload,
  portfolioTickers: string[] = [],
  daysAhead = 14
): string {
  const mine = new Set(portfolioTickers.map((t) => t.trim().toUpperCase()));
  const upcoming = payload.rows
    .filter((r) => r.daysUntil !== null && r.daysUntil >= 0 && r.daysUntil <= daysAhead)
    .slice(0, 20);

  const pool = upcoming.length > 0 ? upcoming : payload.rows.slice(0, 12);
  const label = upcoming.length > 0 ? `Next ${daysAhead} Days` : 'Opening Wave';

  const lines = pool.map((r) => {
    const dayTag =
      r.daysUntil === 0
        ? 'TODAY'
        : r.daysUntil === 1
        ? 'TOMORROW'
        : typeof r.daysUntil === 'number'
        ? `T-${r.daysUntil}d`
        : r.dateLabel;
    const fnoTag =
      r.expiryTiming === 'BEFORE_EXPIRY'
        ? ' ⚠️BEF-EXP'
        : r.isFno
        ? ' F&O'
        : '';
    const yoursTag = mine.has(r.ticker) ? ' ⭐YOURS' : '';
    const rv = typeof r.janAvgRvPct === 'number' ? ` · Jan RV ${r.janAvgRvPct.toFixed(0)}%` : '';
    const vgm = r.vgmGrade ? ` · VGM ${r.vgmGrade}` : '';
    return `• <b>${escapeTgHtml(r.ticker)}</b> (${escapeTgHtml(dayTag)})${fnoTag}${yoursTag}${vgm}${rv}`;
  });

  return [
    `📅 <b>Q3 FY27 Earnings Season Digest — ${escapeTgHtml(label)}</b>`,
    `• Total Scheduled: <b>${payload.total}</b> · Next 7D: <b>${payload.next7Days}</b> · F&amp;O Before Exp: <b>${payload.fnoBeforeExpiry}</b>`,
    ...(payload.activeExpiryIst ? [`• Active F&amp;O Expiry: <b>${escapeTgHtml(payload.activeExpiryIst)}</b>`] : []),
    ``,
    ...(lines.length > 0 ? lines : ['• No earnings scheduled in window.']),
    ``,
    `<i>Use <code>/verdict TICKER</code> or <code>/calm</code> to review event risk before trading.</i>`,
  ].join('\n');
}
