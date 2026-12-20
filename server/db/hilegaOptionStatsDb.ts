import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export interface HmExpirySeriesRecord {
  seriesId: string;
  expiryDateIst: string;
  prevExpiryDateIst: string;
  firstTradingDayIst: string;
  endDateIst: string;
  tradingDaysCount: number;
  updatedAtIso: string;
}

export interface HmDailyOptionSignalRow {
  seriesId: string;
  tradingDateIst: string;
  ticker: string;
  style: string;
  signal: string;
  side: 'LONG' | 'SHORT';
  optionType: 'CE' | 'PE';
  stars: number;
  strike: number;
  expiry: string;
  tradingSymbol: string | null;
  entryTimeIst: string;
  entrySpotPrice: number;
  entryOptionPrice: number | null;
  maxSameDayHighAfter: number | null;
  maxSameDayGainPct: number | null;
  hit10: boolean;
  hit20: boolean;
  hit30: boolean;
  dayClosePrice: number | null;
  dayCloseGainPct: number | null;
  dataSource: string;
  recordedAtIso: string;
}

export interface HmOptionStatsSummary {
  totalSetups: number;
  evaluatedCount: number;
  tradingDaysCount: number;
  hit10Count: number;
  hit20Count: number;
  hit30Count: number;
  hit10RatePct: number;
  hit20RatePct: number;
  hit30RatePct: number;
  ceHit10RatePct: number;
  peHit10RatePct: number;
  ceHit20RatePct: number;
  peHit20RatePct: number;
  avgMaxSameDayGainPct: number;
  dayCloseWinRatePct: number;
  avgDayCloseGainPct: number;
}

export interface HmDailyOptionSummaryRow {
  tradingDateIst: string;
  total: number;
  ceCount: number;
  peCount: number;
  hit10Count: number;
  hit20Count: number;
  hit30Count: number;
  hit10RatePct: number;
  hit20RatePct: number;
  avgMaxGainPct: number;
  avgDayCloseGainPct: number;
}

const DEFAULT_DB_PATH = path.resolve(process.cwd(), 'server', '.cache', 'hm_option_stats.db');

let dbInstance: DatabaseSync | null = null;
let dbInstancePath: string | null = null;

function round1(n: number): number {
  return Number(n.toFixed(1));
}

function round2(n: number): number {
  return Number(n.toFixed(2));
}

export function getHmOptionStatsDb(customPath?: string): DatabaseSync {
  const target = customPath || process.env.HM_OPTION_STATS_DB_PATH || DEFAULT_DB_PATH;
  if (dbInstance && dbInstancePath === target) {
    return dbInstance;
  }
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const db = new DatabaseSync(target);
  db.exec(`
    CREATE TABLE IF NOT EXISTS hm_expiry_series (
      series_id TEXT PRIMARY KEY,
      expiry_date_ist TEXT NOT NULL,
      prev_expiry_date_ist TEXT NOT NULL,
      first_trading_day_ist TEXT NOT NULL,
      end_date_ist TEXT NOT NULL,
      trading_days_count INTEGER NOT NULL DEFAULT 0,
      updated_at_iso TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS hm_daily_option_signals (
      series_id TEXT NOT NULL,
      trading_date_ist TEXT NOT NULL,
      ticker TEXT NOT NULL,
      style TEXT NOT NULL,
      signal TEXT NOT NULL,
      side TEXT NOT NULL,
      option_type TEXT NOT NULL,
      stars INTEGER NOT NULL DEFAULT 0,
      strike REAL NOT NULL,
      expiry TEXT NOT NULL,
      trading_symbol TEXT,
      entry_time_ist TEXT NOT NULL,
      entry_spot_price REAL NOT NULL,
      entry_option_price REAL,
      max_same_day_high_after REAL,
      max_same_day_gain_pct REAL,
      hit_10 INTEGER NOT NULL DEFAULT 0,
      hit_20 INTEGER NOT NULL DEFAULT 0,
      hit_30 INTEGER NOT NULL DEFAULT 0,
      day_close_price REAL,
      day_close_gain_pct REAL,
      data_source TEXT NOT NULL,
      recorded_at_iso TEXT NOT NULL,
      PRIMARY KEY (series_id, trading_date_ist, ticker, style, signal, side)
    );
  `);
  dbInstance = db;
  dbInstancePath = target;
  return db;
}

export function resetHmOptionStatsDbForTests(): void {
  if (dbInstance) {
    try {
      dbInstance.close();
    } catch {
      // ignore
    }
    dbInstance = null;
    dbInstancePath = null;
  }
}

export function upsertHmExpirySeries(series: HmExpirySeriesRecord, customPath?: string): void {
  const db = getHmOptionStatsDb(customPath);
  const stmt = db.prepare(`
    INSERT INTO hm_expiry_series (
      series_id, expiry_date_ist, prev_expiry_date_ist, first_trading_day_ist,
      end_date_ist, trading_days_count, updated_at_iso
    ) VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(series_id) DO UPDATE SET
      end_date_ist = excluded.end_date_ist,
      trading_days_count = excluded.trading_days_count,
      updated_at_iso = excluded.updated_at_iso
  `);
  stmt.run(
    series.seriesId,
    series.expiryDateIst,
    series.prevExpiryDateIst,
    series.firstTradingDayIst,
    series.endDateIst,
    series.tradingDaysCount,
    series.updatedAtIso
  );
}

export function listHmExpirySeries(customPath?: string): HmExpirySeriesRecord[] {
  const db = getHmOptionStatsDb(customPath);
  const rows = db
    .prepare(
      `SELECT series_id, expiry_date_ist, prev_expiry_date_ist, first_trading_day_ist,
              end_date_ist, trading_days_count, updated_at_iso
       FROM hm_expiry_series
       ORDER BY expiry_date_ist DESC`
    )
    .all() as Array<Record<string, unknown>>;

  return rows.map((r) => ({
    seriesId: String(r.series_id),
    expiryDateIst: String(r.expiry_date_ist),
    prevExpiryDateIst: String(r.prev_expiry_date_ist),
    firstTradingDayIst: String(r.first_trading_day_ist),
    endDateIst: String(r.end_date_ist),
    tradingDaysCount: Number(r.trading_days_count ?? 0),
    updatedAtIso: String(r.updated_at_iso),
  }));
}

export function upsertHmOptionSignals(rows: HmDailyOptionSignalRow[], customPath?: string): number {
  if (rows.length === 0) return 0;
  const db = getHmOptionStatsDb(customPath);
  const stmt = db.prepare(`
    INSERT INTO hm_daily_option_signals (
      series_id, trading_date_ist, ticker, style, signal, side, option_type, stars,
      strike, expiry, trading_symbol, entry_time_ist, entry_spot_price,
      entry_option_price, max_same_day_high_after, max_same_day_gain_pct,
      hit_10, hit_20, hit_30, day_close_price, day_close_gain_pct,
      data_source, recorded_at_iso
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(series_id, trading_date_ist, ticker, style, signal, side) DO UPDATE SET
      option_type = excluded.option_type,
      stars = excluded.stars,
      strike = excluded.strike,
      expiry = excluded.expiry,
      trading_symbol = excluded.trading_symbol,
      entry_option_price = COALESCE(excluded.entry_option_price, entry_option_price),
      max_same_day_high_after = COALESCE(excluded.max_same_day_high_after, max_same_day_high_after),
      max_same_day_gain_pct = COALESCE(excluded.max_same_day_gain_pct, max_same_day_gain_pct),
      hit_10 = MAX(hit_10, excluded.hit_10),
      hit_20 = MAX(hit_20, excluded.hit_20),
      hit_30 = MAX(hit_30, excluded.hit_30),
      day_close_price = COALESCE(excluded.day_close_price, day_close_price),
      day_close_gain_pct = COALESCE(excluded.day_close_gain_pct, day_close_gain_pct),
      data_source = excluded.data_source,
      recorded_at_iso = excluded.recorded_at_iso
  `);

  for (const r of rows) {
    stmt.run(
      r.seriesId,
      r.tradingDateIst,
      r.ticker.toUpperCase(),
      r.style,
      r.signal,
      r.side,
      r.optionType,
      r.stars,
      r.strike,
      r.expiry,
      r.tradingSymbol,
      r.entryTimeIst,
      r.entrySpotPrice,
      r.entryOptionPrice,
      r.maxSameDayHighAfter,
      r.maxSameDayGainPct,
      r.hit10 ? 1 : 0,
      r.hit20 ? 1 : 0,
      r.hit30 ? 1 : 0,
      r.dayClosePrice,
      r.dayCloseGainPct,
      r.dataSource,
      r.recordedAtIso
    );
  }
  return rows.length;
}

export function listHmOptionSignalsForSeries(
  seriesId: string,
  customPath?: string
): HmDailyOptionSignalRow[] {
  const db = getHmOptionStatsDb(customPath);
  const rows = db
    .prepare(
      `SELECT * FROM hm_daily_option_signals
       WHERE series_id = ?
       ORDER BY trading_date_ist DESC, recorded_at_iso DESC`
    )
    .all(seriesId) as Array<Record<string, unknown>>;

  return rows.map((r) => ({
    seriesId: String(r.series_id),
    tradingDateIst: String(r.trading_date_ist),
    ticker: String(r.ticker),
    style: String(r.style),
    signal: String(r.signal),
    side: r.side === 'SHORT' ? 'SHORT' : 'LONG',
    optionType: r.option_type === 'PE' ? 'PE' : 'CE',
    stars: Number(r.stars ?? 0),
    strike: Number(r.strike ?? 0),
    expiry: String(r.expiry),
    tradingSymbol: r.trading_symbol ? String(r.trading_symbol) : null,
    entryTimeIst: String(r.entry_time_ist),
    entrySpotPrice: Number(r.entry_spot_price ?? 0),
    entryOptionPrice: r.entry_option_price == null ? null : Number(r.entry_option_price),
    maxSameDayHighAfter:
      r.max_same_day_high_after == null ? null : Number(r.max_same_day_high_after),
    maxSameDayGainPct:
      r.max_same_day_gain_pct == null ? null : Number(r.max_same_day_gain_pct),
    hit10: Boolean(r.hit_10),
    hit20: Boolean(r.hit_20),
    hit30: Boolean(r.hit_30),
    dayClosePrice: r.day_close_price == null ? null : Number(r.day_close_price),
    dayCloseGainPct: r.day_close_gain_pct == null ? null : Number(r.day_close_gain_pct),
    dataSource: String(r.data_source),
    recordedAtIso: String(r.recorded_at_iso),
  }));
}

export function computeHmOptionSummary(rows: HmDailyOptionSignalRow[]): {
  cumulative: HmOptionStatsSummary;
  dailySummaries: HmDailyOptionSummaryRow[];
} {
  const evalRows = rows.filter((r) => r.maxSameDayGainPct !== null || r.hit10 || r.hit20 || r.hit30);
  const ceRows = evalRows.filter((r) => r.optionType === 'CE');
  const peRows = evalRows.filter((r) => r.optionType === 'PE');
  const closeRows = rows.filter((r) => r.dayCloseGainPct !== null);
  const days = new Set(rows.map((r) => r.tradingDateIst));

  const pct = (num: number, den: number) => (den > 0 ? round1((num / den) * 100) : 0);

  const hit10Count = evalRows.filter((r) => r.hit10).length;
  const hit20Count = evalRows.filter((r) => r.hit20).length;
  const hit30Count = evalRows.filter((r) => r.hit30).length;

  const cumulative: HmOptionStatsSummary = {
    totalSetups: rows.length,
    evaluatedCount: evalRows.length,
    tradingDaysCount: days.size,
    hit10Count,
    hit20Count,
    hit30Count,
    hit10RatePct: pct(hit10Count, evalRows.length),
    hit20RatePct: pct(hit20Count, evalRows.length),
    hit30RatePct: pct(hit30Count, evalRows.length),
    ceHit10RatePct: pct(ceRows.filter((r) => r.hit10).length, ceRows.length),
    peHit10RatePct: pct(peRows.filter((r) => r.hit10).length, peRows.length),
    ceHit20RatePct: pct(ceRows.filter((r) => r.hit20).length, ceRows.length),
    peHit20RatePct: pct(peRows.filter((r) => r.hit20).length, peRows.length),
    avgMaxSameDayGainPct:
      evalRows.length > 0
        ? round2(evalRows.reduce((a, r) => a + (r.maxSameDayGainPct ?? 0), 0) / evalRows.length)
        : 0,
    dayCloseWinRatePct: pct(
      closeRows.filter((r) => (r.dayCloseGainPct ?? 0) > 0).length,
      closeRows.length
    ),
    avgDayCloseGainPct:
      closeRows.length > 0
        ? round2(closeRows.reduce((a, r) => a + (r.dayCloseGainPct ?? 0), 0) / closeRows.length)
        : 0,
  };

  const byDay = new Map<string, HmDailyOptionSignalRow[]>();
  for (const r of rows) {
    const arr = byDay.get(r.tradingDateIst) ?? [];
    arr.push(r);
    byDay.set(r.tradingDateIst, arr);
  }

  const dailySummaries: HmDailyOptionSummaryRow[] = Array.from(byDay.entries())
    .sort((a, b) => b[0].localeCompare(a[0]))
    .map(([tradingDateIst, list]) => {
      const ev = list.filter((r) => r.maxSameDayGainPct !== null || r.hit10 || r.hit20 || r.hit30);
      const cl = list.filter((r) => r.dayCloseGainPct !== null);
      const h10 = ev.filter((r) => r.hit10).length;
      const h20 = ev.filter((r) => r.hit20).length;
      const h30 = ev.filter((r) => r.hit30).length;
      return {
        tradingDateIst,
        total: list.length,
        ceCount: list.filter((r) => r.optionType === 'CE').length,
        peCount: list.filter((r) => r.optionType === 'PE').length,
        hit10Count: h10,
        hit20Count: h20,
        hit30Count: h30,
        hit10RatePct: pct(h10, ev.length),
        hit20RatePct: pct(h20, ev.length),
        avgMaxGainPct:
          ev.length > 0
            ? round2(ev.reduce((a, r) => a + (r.maxSameDayGainPct ?? 0), 0) / ev.length)
            : 0,
        avgDayCloseGainPct:
          cl.length > 0
            ? round2(cl.reduce((a, r) => a + (r.dayCloseGainPct ?? 0), 0) / cl.length)
            : 0,
      };
    });

  return { cumulative, dailySummaries };
}
