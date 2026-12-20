import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

interface SqliteStatement {
  run: (...params: unknown[]) => unknown;
  get: (...params: unknown[]) => Record<string, unknown> | undefined;
  all: (...params: unknown[]) => Array<Record<string, unknown>>;
}

interface SqliteDatabase {
  exec: (sql: string) => void;
  prepare: (sql: string) => SqliteStatement;
  close: () => void;
}

const require = createRequire(import.meta.url);
const DEFAULT_DB_PATH = path.resolve(
  process.cwd(),
  'server',
  '.cache',
  'altron_option_stats.db'
);

export interface ExpirySeriesRow {
  seriesId: string;
  expiryDateIst: string;
  prevExpiryDateIst: string;
  firstTradingDayIst: string;
  createdAtIso: string;
}

export interface DailyOptionSignalInput {
  seriesId: string;
  tradeDateIst: string;
  ticker: string;
  sector?: string | null;
  orbSide: 'LONG' | 'SHORT';
  orbStars: number;
  orbSignalState: string;
  orH?: number | null;
  orL?: number | null;
  secondCloseTimeIst: string;
  secondCloseTsMs?: number | null;
  secondCloseSpot: number;
  optionType: 'CE' | 'PE';
  strike: number;
  expiryDateIst: string;
  tradingSymbol?: string | null;
  lotSize?: number | null;
  entryOptionPrice?: number | null;
  maxSameDayHighAfter?: number | null;
  maxSameDayGainPct?: number | null;
  hit10: boolean;
  hit20: boolean;
  hit30: boolean;
  dayClosePrice?: number | null;
  dayCloseTimeIst?: string | null;
  dayCloseGainPct?: number | null;
  dataSource?: string | null;
  status: 'EVALUATED' | 'NO_OPTION_DATA';
}

export interface DailyOptionSignalRow extends DailyOptionSignalInput {
  id: number;
  recordedAtIso: string;
}

export interface DailyStatsSummaryRow {
  seriesId: string;
  tradeDateIst: string;
  totalFnoSetups: number;
  evaluatedSetups: number;
  ceCount: number;
  peCount: number;
  hit10Count: number;
  hit20Count: number;
  hit30Count: number;
  hit10Pct: number;
  hit20Pct: number;
  hit30Pct: number;
  ceHit10Pct: number;
  ceHit20Pct: number;
  ceHit30Pct: number;
  peHit10Pct: number;
  peHit20Pct: number;
  peHit30Pct: number;
  avgMaxGainPct: number;
  avgDayClosePct: number;
  dayCloseWins: number;
  dayCloseWinRatePct: number;
  updatedAtIso: string;
}

export interface SeriesCumulativeStats {
  seriesId: string;
  tradingDays: number;
  totalFnoSetups: number;
  evaluatedSetups: number;
  ceCount: number;
  peCount: number;
  hit1Count: number;
  hit2Count: number;
  hit3Count: number;
  hit1Pct: number;
  hit2Pct: number;
  hit3Pct: number;
  ceHit1Pct: number;
  ceHit2Pct: number;
  ceHit3Pct: number;
  peHit1Pct: number;
  peHit2Pct: number;
  peHit3Pct: number;
  avgMaxGainPct: number;
  avgDayClosePct: number;
  dayCloseWins: number;
  dayCloseWinRatePct: number;
  thresholds: [number, number, number];
}

export interface BackfillJobRow {
  seriesId: string;
  tradeDateIst: string;
  status: 'PENDING' | 'RUNNING' | 'DONE' | 'FAILED';
  tickersTotal: number;
  tickersDone: number;
  signalsFound: number;
  errorText: string | null;
  updatedAtIso: string;
}

function round1(n: number): number {
  return Number(n.toFixed(1));
}

function round2(n: number): number {
  return Number(n.toFixed(2));
}

function initSchema(db: SqliteDatabase): void {
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;

    CREATE TABLE IF NOT EXISTS expiry_series (
      series_id TEXT PRIMARY KEY,
      expiry_date_ist TEXT NOT NULL,
      prev_expiry_date_ist TEXT NOT NULL,
      first_trading_day_ist TEXT NOT NULL,
      created_at_iso TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS daily_option_signals (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      series_id TEXT NOT NULL,
      trade_date_ist TEXT NOT NULL,
      ticker TEXT NOT NULL,
      sector TEXT,
      orb_side TEXT NOT NULL,
      orb_stars INTEGER NOT NULL,
      orb_signal_state TEXT NOT NULL,
      or_h REAL,
      or_l REAL,
      second_close_time_ist TEXT NOT NULL,
      second_close_ts_ms INTEGER,
      second_close_spot REAL NOT NULL,
      option_type TEXT NOT NULL,
      strike REAL NOT NULL,
      expiry_date_ist TEXT NOT NULL,
      trading_symbol TEXT,
      lot_size INTEGER,
      entry_option_price REAL,
      max_same_day_high_after REAL,
      max_same_day_gain_pct REAL,
      hit_10 INTEGER NOT NULL DEFAULT 0,
      hit_20 INTEGER NOT NULL DEFAULT 0,
      hit_30 INTEGER NOT NULL DEFAULT 0,
      day_close_price REAL,
      day_close_time_ist TEXT,
      day_close_gain_pct REAL,
      data_source TEXT,
      status TEXT NOT NULL,
      recorded_at_iso TEXT NOT NULL,
      UNIQUE(trade_date_ist, ticker, orb_side, second_close_time_ist)
    );
    CREATE INDEX IF NOT EXISTS idx_dos_series_date ON daily_option_signals(series_id, trade_date_ist);
    CREATE INDEX IF NOT EXISTS idx_dos_ticker ON daily_option_signals(ticker, trade_date_ist);

    CREATE TABLE IF NOT EXISTS daily_stats_summary (
      series_id TEXT NOT NULL,
      trade_date_ist TEXT NOT NULL,
      total_fno_setups INTEGER NOT NULL,
      evaluated_setups INTEGER NOT NULL,
      ce_count INTEGER NOT NULL,
      pe_count INTEGER NOT NULL,
      hit_10_count INTEGER NOT NULL,
      hit_20_count INTEGER NOT NULL,
      hit_30_count INTEGER NOT NULL,
      hit_10_pct REAL NOT NULL,
      hit_20_pct REAL NOT NULL,
      hit_30_pct REAL NOT NULL,
      ce_hit_10_pct REAL NOT NULL,
      ce_hit_20_pct REAL NOT NULL,
      ce_hit_30_pct REAL NOT NULL,
      pe_hit_10_pct REAL NOT NULL,
      pe_hit_20_pct REAL NOT NULL,
      pe_hit_30_pct REAL NOT NULL,
      avg_max_gain_pct REAL NOT NULL,
      avg_day_close_pct REAL NOT NULL,
      day_close_wins INTEGER NOT NULL,
      day_close_win_rate_pct REAL NOT NULL,
      updated_at_iso TEXT NOT NULL,
      PRIMARY KEY(series_id, trade_date_ist)
    );

    CREATE TABLE IF NOT EXISTS backfill_jobs (
      series_id TEXT NOT NULL,
      trade_date_ist TEXT NOT NULL,
      status TEXT NOT NULL,
      tickers_total INTEGER NOT NULL DEFAULT 0,
      tickers_done INTEGER NOT NULL DEFAULT 0,
      signals_found INTEGER NOT NULL DEFAULT 0,
      error_text TEXT,
      updated_at_iso TEXT NOT NULL,
      PRIMARY KEY(series_id, trade_date_ist)
    );
  `);
}

function mapSignalRow(r: Record<string, unknown>): DailyOptionSignalRow {
  return {
    id: Number(r.id),
    seriesId: String(r.series_id),
    tradeDateIst: String(r.trade_date_ist),
    ticker: String(r.ticker),
    sector: r.sector !== null && r.sector !== undefined ? String(r.sector) : null,
    orbSide: r.orb_side === 'SHORT' ? 'SHORT' : 'LONG',
    orbStars: Number(r.orb_stars ?? 0),
    orbSignalState: String(r.orb_signal_state ?? '2ND_CLOSE'),
    orH: r.or_h !== null && r.or_h !== undefined ? Number(r.or_h) : null,
    orL: r.or_l !== null && r.or_l !== undefined ? Number(r.or_l) : null,
    secondCloseTimeIst: String(r.second_close_time_ist),
    secondCloseTsMs: r.second_close_ts_ms !== null && r.second_close_ts_ms !== undefined ? Number(r.second_close_ts_ms) : null,
    secondCloseSpot: Number(r.second_close_spot ?? 0),
    optionType: r.option_type === 'PE' ? 'PE' : 'CE',
    strike: Number(r.strike ?? 0),
    expiryDateIst: String(r.expiry_date_ist),
    tradingSymbol: r.trading_symbol !== null && r.trading_symbol !== undefined ? String(r.trading_symbol) : null,
    lotSize: r.lot_size !== null && r.lot_size !== undefined ? Number(r.lot_size) : null,
    entryOptionPrice: r.entry_option_price !== null && r.entry_option_price !== undefined ? Number(r.entry_option_price) : null,
    maxSameDayHighAfter: r.max_same_day_high_after !== null && r.max_same_day_high_after !== undefined ? Number(r.max_same_day_high_after) : null,
    maxSameDayGainPct: r.max_same_day_gain_pct !== null && r.max_same_day_gain_pct !== undefined ? Number(r.max_same_day_gain_pct) : null,
    hit10: Number(r.hit_10) === 1,
    hit20: Number(r.hit_20) === 1,
    hit30: Number(r.hit_30) === 1,
    dayClosePrice: r.day_close_price !== null && r.day_close_price !== undefined ? Number(r.day_close_price) : null,
    dayCloseTimeIst: r.day_close_time_ist !== null && r.day_close_time_ist !== undefined ? String(r.day_close_time_ist) : null,
    dayCloseGainPct: r.day_close_gain_pct !== null && r.day_close_gain_pct !== undefined ? Number(r.day_close_gain_pct) : null,
    dataSource: r.data_source !== null && r.data_source !== undefined ? String(r.data_source) : null,
    status: r.status === 'EVALUATED' ? 'EVALUATED' : 'NO_OPTION_DATA',
    recordedAtIso: String(r.recorded_at_iso),
  };
}

function summarizeSignalSlice(
  rows: DailyOptionSignalRow[],
  thresholds: [number, number, number]
) {
  const evaluated = rows.filter(
    (r) => r.status === 'EVALUATED' && (r.entryOptionPrice ?? 0) > 0
  );
  const ce = evaluated.filter((r) => r.optionType === 'CE');
  const pe = evaluated.filter((r) => r.optionType === 'PE');
  const [t1, t2, t3] = thresholds;

  const pct = (arr: DailyOptionSignalRow[], thr: number) =>
    arr.length > 0
      ? round1((arr.filter((r) => (r.maxSameDayGainPct ?? -Infinity) >= thr).length / arr.length) * 100)
      : 0;

  const hit1Count = evaluated.filter((r) => (r.maxSameDayGainPct ?? -Infinity) >= t1).length;
  const hit2Count = evaluated.filter((r) => (r.maxSameDayGainPct ?? -Infinity) >= t2).length;
  const hit3Count = evaluated.filter((r) => (r.maxSameDayGainPct ?? -Infinity) >= t3).length;

  const maxGains = evaluated
    .map((r) => r.maxSameDayGainPct)
    .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
  const avgMaxGainPct =
    maxGains.length > 0 ? round1(maxGains.reduce((a, b) => a + b, 0) / maxGains.length) : 0;

  const closeGains = evaluated
    .map((r) => r.dayCloseGainPct)
    .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
  const avgDayClosePct =
    closeGains.length > 0 ? round1(closeGains.reduce((a, b) => a + b, 0) / closeGains.length) : 0;
  const dayCloseWins = closeGains.filter((g) => g > 0).length;
  const dayCloseWinRatePct =
    closeGains.length > 0 ? round1((dayCloseWins / closeGains.length) * 100) : 0;

  return {
    totalFnoSetups: rows.length,
    evaluatedSetups: evaluated.length,
    ceCount: ce.length,
    peCount: pe.length,
    hit1Count,
    hit2Count,
    hit3Count,
    hit1Pct: evaluated.length > 0 ? round1((hit1Count / evaluated.length) * 100) : 0,
    hit2Pct: evaluated.length > 0 ? round1((hit2Count / evaluated.length) * 100) : 0,
    hit3Pct: evaluated.length > 0 ? round1((hit3Count / evaluated.length) * 100) : 0,
    ceHit1Pct: pct(ce, t1),
    ceHit2Pct: pct(ce, t2),
    ceHit3Pct: pct(ce, t3),
    peHit1Pct: pct(pe, t1),
    peHit2Pct: pct(pe, t2),
    peHit3Pct: pct(pe, t3),
    avgMaxGainPct,
    avgDayClosePct,
    dayCloseWins,
    dayCloseWinRatePct,
  };
}

export class AltronOptionStatsDb {
  private readonly db: SqliteDatabase;

  constructor(dbPath = DEFAULT_DB_PATH) {
    if (dbPath !== ':memory:') {
      fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    }
    const { DatabaseSync } = require('node:sqlite') as {
      DatabaseSync: new (filename: string) => SqliteDatabase;
    };
    this.db = new DatabaseSync(dbPath);
    initSchema(this.db);
  }

  close(): void {
    this.db.close();
  }

  upsertExpirySeries(s: Omit<ExpirySeriesRow, 'createdAtIso'>): void {
    const stmt = this.db.prepare(`
      INSERT INTO expiry_series (series_id, expiry_date_ist, prev_expiry_date_ist, first_trading_day_ist, created_at_iso)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(series_id) DO UPDATE SET
        expiry_date_ist = excluded.expiry_date_ist,
        prev_expiry_date_ist = excluded.prev_expiry_date_ist,
        first_trading_day_ist = excluded.first_trading_day_ist
    `);
    stmt.run(
      s.seriesId,
      s.expiryDateIst,
      s.prevExpiryDateIst,
      s.firstTradingDayIst,
      new Date().toISOString()
    );
  }

  listExpirySeries(): ExpirySeriesRow[] {
    const rows = this.db
      .prepare('SELECT * FROM expiry_series ORDER BY expiry_date_ist DESC')
      .all();
    return rows.map((r) => ({
      seriesId: String(r.series_id),
      expiryDateIst: String(r.expiry_date_ist),
      prevExpiryDateIst: String(r.prev_expiry_date_ist),
      firstTradingDayIst: String(r.first_trading_day_ist),
      createdAtIso: String(r.created_at_iso),
    }));
  }

  upsertDailyOptionSignals(rows: DailyOptionSignalInput[]): number {
    if (rows.length === 0) return 0;
    const nowIso = new Date().toISOString();
    const stmt = this.db.prepare(`
      INSERT INTO daily_option_signals (
        series_id, trade_date_ist, ticker, sector, orb_side, orb_stars, orb_signal_state,
        or_h, or_l, second_close_time_ist, second_close_ts_ms, second_close_spot,
        option_type, strike, expiry_date_ist, trading_symbol, lot_size,
        entry_option_price, max_same_day_high_after, max_same_day_gain_pct,
        hit_10, hit_20, hit_30,
        day_close_price, day_close_time_ist, day_close_gain_pct,
        data_source, status, recorded_at_iso
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(trade_date_ist, ticker, orb_side, second_close_time_ist) DO UPDATE SET
        series_id = excluded.series_id,
        sector = COALESCE(excluded.sector, daily_option_signals.sector),
        orb_stars = CASE WHEN excluded.orb_stars > 0 THEN excluded.orb_stars ELSE daily_option_signals.orb_stars END,
        orb_signal_state = CASE WHEN excluded.orb_stars > 0 THEN excluded.orb_signal_state ELSE daily_option_signals.orb_signal_state END,
        or_h = COALESCE(excluded.or_h, daily_option_signals.or_h),
        or_l = COALESCE(excluded.or_l, daily_option_signals.or_l),
        second_close_ts_ms = COALESCE(excluded.second_close_ts_ms, daily_option_signals.second_close_ts_ms),
        second_close_spot = excluded.second_close_spot,
        option_type = excluded.option_type,
        strike = excluded.strike,
        expiry_date_ist = excluded.expiry_date_ist,
        trading_symbol = COALESCE(excluded.trading_symbol, daily_option_signals.trading_symbol),
        lot_size = COALESCE(excluded.lot_size, daily_option_signals.lot_size),
        entry_option_price = CASE WHEN excluded.status = 'EVALUATED' OR daily_option_signals.status != 'EVALUATED' THEN excluded.entry_option_price ELSE daily_option_signals.entry_option_price END,
        max_same_day_high_after = CASE WHEN excluded.status = 'EVALUATED' OR daily_option_signals.status != 'EVALUATED' THEN excluded.max_same_day_high_after ELSE daily_option_signals.max_same_day_high_after END,
        max_same_day_gain_pct = CASE WHEN excluded.status = 'EVALUATED' OR daily_option_signals.status != 'EVALUATED' THEN excluded.max_same_day_gain_pct ELSE daily_option_signals.max_same_day_gain_pct END,
        hit_10 = CASE WHEN excluded.status = 'EVALUATED' OR daily_option_signals.status != 'EVALUATED' THEN excluded.hit_10 ELSE daily_option_signals.hit_10 END,
        hit_20 = CASE WHEN excluded.status = 'EVALUATED' OR daily_option_signals.status != 'EVALUATED' THEN excluded.hit_20 ELSE daily_option_signals.hit_20 END,
        hit_30 = CASE WHEN excluded.status = 'EVALUATED' OR daily_option_signals.status != 'EVALUATED' THEN excluded.hit_30 ELSE daily_option_signals.hit_30 END,
        day_close_price = CASE WHEN excluded.status = 'EVALUATED' OR daily_option_signals.status != 'EVALUATED' THEN excluded.day_close_price ELSE daily_option_signals.day_close_price END,
        day_close_time_ist = CASE WHEN excluded.status = 'EVALUATED' OR daily_option_signals.status != 'EVALUATED' THEN excluded.day_close_time_ist ELSE daily_option_signals.day_close_time_ist END,
        day_close_gain_pct = CASE WHEN excluded.status = 'EVALUATED' OR daily_option_signals.status != 'EVALUATED' THEN excluded.day_close_gain_pct ELSE daily_option_signals.day_close_gain_pct END,
        data_source = CASE WHEN excluded.status = 'EVALUATED' OR daily_option_signals.status != 'EVALUATED' THEN excluded.data_source ELSE daily_option_signals.data_source END,
        status = CASE WHEN excluded.status = 'EVALUATED' OR daily_option_signals.status != 'EVALUATED' THEN excluded.status ELSE daily_option_signals.status END,
        recorded_at_iso = CASE WHEN excluded.status = 'EVALUATED' OR daily_option_signals.status != 'EVALUATED' THEN excluded.recorded_at_iso ELSE daily_option_signals.recorded_at_iso END
    `);

    const touchedDates = new Set<string>();
    this.db.exec('BEGIN');
    try {
      for (const r of rows) {
        stmt.run(
          r.seriesId,
          r.tradeDateIst,
          r.ticker.toUpperCase(),
          r.sector ?? null,
          r.orbSide,
          Math.round(r.orbStars),
          r.orbSignalState,
          r.orH ?? null,
          r.orL ?? null,
          r.secondCloseTimeIst,
          r.secondCloseTsMs ?? null,
          round2(r.secondCloseSpot),
          r.optionType,
          r.strike,
          r.expiryDateIst,
          r.tradingSymbol ?? null,
          r.lotSize ?? null,
          r.entryOptionPrice ?? null,
          r.maxSameDayHighAfter ?? null,
          r.maxSameDayGainPct ?? null,
          r.hit10 ? 1 : 0,
          r.hit20 ? 1 : 0,
          r.hit30 ? 1 : 0,
          r.dayClosePrice ?? null,
          r.dayCloseTimeIst ?? null,
          r.dayCloseGainPct ?? null,
          r.dataSource ?? null,
          r.status,
          nowIso
        );
        touchedDates.add(`${r.seriesId}::${r.tradeDateIst}`);
      }
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }

    for (const pair of touchedDates) {
      const [sid, dt] = pair.split('::');
      this.recomputeDailySummaryForDate(sid, dt);
    }
    return rows.length;
  }

  recomputeDailySummaryForDate(seriesId: string, tradeDateIst: string): DailyStatsSummaryRow {
    const raw = this.db
      .prepare('SELECT * FROM daily_option_signals WHERE series_id = ? AND trade_date_ist = ?')
      .all(seriesId, tradeDateIst)
      .map(mapSignalRow);
    const s = summarizeSignalSlice(raw, [10, 20, 30]);
    const nowIso = new Date().toISOString();
    this.db
      .prepare(`
        INSERT INTO daily_stats_summary (
          series_id, trade_date_ist, total_fno_setups, evaluated_setups,
          ce_count, pe_count, hit_10_count, hit_20_count, hit_30_count,
          hit_10_pct, hit_20_pct, hit_30_pct,
          ce_hit_10_pct, ce_hit_20_pct, ce_hit_30_pct,
          pe_hit_10_pct, pe_hit_20_pct, pe_hit_30_pct,
          avg_max_gain_pct, avg_day_close_pct, day_close_wins, day_close_win_rate_pct,
          updated_at_iso
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(series_id, trade_date_ist) DO UPDATE SET
          total_fno_setups = excluded.total_fno_setups,
          evaluated_setups = excluded.evaluated_setups,
          ce_count = excluded.ce_count,
          pe_count = excluded.pe_count,
          hit_10_count = excluded.hit_10_count,
          hit_20_count = excluded.hit_20_count,
          hit_30_count = excluded.hit_30_count,
          hit_10_pct = excluded.hit_10_pct,
          hit_20_pct = excluded.hit_20_pct,
          hit_30_pct = excluded.hit_30_pct,
          ce_hit_10_pct = excluded.ce_hit_10_pct,
          ce_hit_20_pct = excluded.ce_hit_20_pct,
          ce_hit_30_pct = excluded.ce_hit_30_pct,
          pe_hit_10_pct = excluded.pe_hit_10_pct,
          pe_hit_20_pct = excluded.pe_hit_20_pct,
          pe_hit_30_pct = excluded.pe_hit_30_pct,
          avg_max_gain_pct = excluded.avg_max_gain_pct,
          avg_day_close_pct = excluded.avg_day_close_pct,
          day_close_wins = excluded.day_close_wins,
          day_close_win_rate_pct = excluded.day_close_win_rate_pct,
          updated_at_iso = excluded.updated_at_iso
      `)
      .run(
        seriesId,
        tradeDateIst,
        s.totalFnoSetups,
        s.evaluatedSetups,
        s.ceCount,
        s.peCount,
        s.hit1Count,
        s.hit2Count,
        s.hit3Count,
        s.hit1Pct,
        s.hit2Pct,
        s.hit3Pct,
        s.ceHit1Pct,
        s.ceHit2Pct,
        s.ceHit3Pct,
        s.peHit1Pct,
        s.peHit2Pct,
        s.peHit3Pct,
        s.avgMaxGainPct,
        s.avgDayClosePct,
        s.dayCloseWins,
        s.dayCloseWinRatePct,
        nowIso
      );

    return {
      seriesId,
      tradeDateIst,
      totalFnoSetups: s.totalFnoSetups,
      evaluatedSetups: s.evaluatedSetups,
      ceCount: s.ceCount,
      peCount: s.peCount,
      hit10Count: s.hit1Count,
      hit20Count: s.hit2Count,
      hit30Count: s.hit3Count,
      hit10Pct: s.hit1Pct,
      hit20Pct: s.hit2Pct,
      hit30Pct: s.hit3Pct,
      ceHit10Pct: s.ceHit1Pct,
      ceHit20Pct: s.ceHit2Pct,
      ceHit30Pct: s.ceHit3Pct,
      peHit10Pct: s.peHit1Pct,
      peHit20Pct: s.peHit2Pct,
      peHit30Pct: s.peHit3Pct,
      avgMaxGainPct: s.avgMaxGainPct,
      avgDayClosePct: s.avgDayClosePct,
      dayCloseWins: s.dayCloseWins,
      dayCloseWinRatePct: s.dayCloseWinRatePct,
      updatedAtIso: nowIso,
    };
  }

  hasEvaluatedSignal(
    tradeDateIst: string,
    ticker: string,
    orbSide: 'LONG' | 'SHORT',
    secondCloseTimeIst: string
  ): boolean {
    const row = this.db
      .prepare(
        `SELECT status FROM daily_option_signals
         WHERE trade_date_ist = ? AND ticker = ? AND orb_side = ? AND second_close_time_ist = ?`
      )
      .get(tradeDateIst, ticker.toUpperCase(), orbSide, secondCloseTimeIst);
    return row?.status === 'EVALUATED';
  }

  queryDailySignals(params: {
    seriesId: string;
    dateIst?: string;
    ticker?: string;
    minStars?: number;
    side?: 'ALL' | 'LONG' | 'SHORT';
    sector?: string;
    limit?: number;
  }): DailyOptionSignalRow[] {
    const clauses = ['series_id = ?'];
    const args: unknown[] = [params.seriesId];

    if (params.dateIst) {
      clauses.push('trade_date_ist = ?');
      args.push(params.dateIst);
    }
    if (params.ticker) {
      clauses.push('ticker = ?');
      args.push(params.ticker.toUpperCase());
    }
    if (typeof params.minStars === 'number' && params.minStars > 0) {
      clauses.push('orb_stars >= ?');
      args.push(Math.round(params.minStars));
    }
    if (params.side === 'LONG' || params.side === 'SHORT') {
      clauses.push('orb_side = ?');
      args.push(params.side);
    }
    if (params.sector && params.sector !== 'ALL') {
      clauses.push('sector = ?');
      args.push(params.sector);
    }
    const lim = Math.min(50000, Math.max(1, params.limit ?? 500));
    args.push(lim);

    const sql = `SELECT * FROM daily_option_signals WHERE ${clauses.join(' AND ')} ORDER BY trade_date_ist DESC, orb_stars DESC, ticker ASC LIMIT ?`;
    return this.db.prepare(sql).all(...args).map(mapSignalRow);
  }

  queryDynamicDailySummaries(params: {
    seriesId: string;
    minStars?: number;
    side?: 'ALL' | 'LONG' | 'SHORT';
    sector?: string;
    thresholds?: [number, number, number];
  }): {
    cumulative: SeriesCumulativeStats;
    daily: DailyStatsSummaryRow[];
    sectors: string[];
  } {
    const thresholds: [number, number, number] = params.thresholds ?? [10, 20, 30];
    const allForSeries = this.queryDailySignals({
      seriesId: params.seriesId,
      minStars: params.minStars,
      side: params.side,
      sector: params.sector,
      limit: 50000,
    });
    const sectorRows = this.db
      .prepare(
        'SELECT DISTINCT sector FROM daily_option_signals WHERE series_id = ? AND sector IS NOT NULL ORDER BY sector ASC'
      )
      .all(params.seriesId);
    const sectors = sectorRows.map((r) => String(r.sector));

    const byDate = new Map<string, DailyOptionSignalRow[]>();
    for (const r of allForSeries) {
      const list = byDate.get(r.tradeDateIst) ?? [];
      list.push(r);
      byDate.set(r.tradeDateIst, list);
    }

    const sortedDates = Array.from(byDate.keys()).sort((a, b) => b.localeCompare(a));
    const daily: DailyStatsSummaryRow[] = sortedDates.map((dateIst) => {
      const s = summarizeSignalSlice(byDate.get(dateIst)!, thresholds);
      return {
        seriesId: params.seriesId,
        tradeDateIst: dateIst,
        totalFnoSetups: s.totalFnoSetups,
        evaluatedSetups: s.evaluatedSetups,
        ceCount: s.ceCount,
        peCount: s.peCount,
        hit10Count: s.hit1Count,
        hit20Count: s.hit2Count,
        hit30Count: s.hit3Count,
        hit10Pct: s.hit1Pct,
        hit20Pct: s.hit2Pct,
        hit30Pct: s.hit3Pct,
        ceHit10Pct: s.ceHit1Pct,
        ceHit20Pct: s.ceHit2Pct,
        ceHit30Pct: s.ceHit3Pct,
        peHit10Pct: s.peHit1Pct,
        peHit20Pct: s.peHit2Pct,
        peHit30Pct: s.peHit3Pct,
        avgMaxGainPct: s.avgMaxGainPct,
        avgDayClosePct: s.avgDayClosePct,
        dayCloseWins: s.dayCloseWins,
        dayCloseWinRatePct: s.dayCloseWinRatePct,
        updatedAtIso: byDate.get(dateIst)?.[0]?.recordedAtIso ?? new Date().toISOString(),
      };
    });

    const cum = summarizeSignalSlice(allForSeries, thresholds);
    return {
      cumulative: {
        seriesId: params.seriesId,
        tradingDays: sortedDates.length,
        thresholds,
        ...cum,
      },
      daily,
      sectors,
    };
  }

  upsertBackfillJob(j: Omit<BackfillJobRow, 'updatedAtIso'>): void {
    this.db
      .prepare(`
        INSERT INTO backfill_jobs (series_id, trade_date_ist, status, tickers_total, tickers_done, signals_found, error_text, updated_at_iso)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(series_id, trade_date_ist) DO UPDATE SET
          status = excluded.status,
          tickers_total = excluded.tickers_total,
          tickers_done = excluded.tickers_done,
          signals_found = excluded.signals_found,
          error_text = excluded.error_text,
          updated_at_iso = excluded.updated_at_iso
      `)
      .run(
        j.seriesId,
        j.tradeDateIst,
        j.status,
        j.tickersTotal,
        j.tickersDone,
        j.signalsFound,
        j.errorText ?? null,
        new Date().toISOString()
      );
  }

  getBackfillJobs(seriesId: string): BackfillJobRow[] {
    return this.db
      .prepare('SELECT * FROM backfill_jobs WHERE series_id = ? ORDER BY trade_date_ist ASC')
      .all(seriesId)
      .map((r) => ({
        seriesId: String(r.series_id),
        tradeDateIst: String(r.trade_date_ist),
        status: String(r.status) as BackfillJobRow['status'],
        tickersTotal: Number(r.tickers_total ?? 0),
        tickersDone: Number(r.tickers_done ?? 0),
        signalsFound: Number(r.signals_found ?? 0),
        errorText: r.error_text !== null && r.error_text !== undefined ? String(r.error_text) : null,
        updatedAtIso: String(r.updated_at_iso),
      }));
  }

  exportSeriesSignalsToCsv(seriesId: string): string {
    const rows = this.queryDailySignals({ seriesId, limit: 50000 });
    const headers = [
      'Series ID',
      'Trade Date IST',
      'Ticker',
      'Sector',
      'Side',
      'Option',
      'Strike',
      'Expiry',
      'Stars',
      'Signal State',
      '2nd Close Time IST',
      '2nd Close Spot',
      'CE/PE @ 2nd Close',
      'Max High After',
      'Max Gain %',
      'Hit 10%',
      'Hit 20%',
      'Hit 30%',
      'Day Close CE/PE',
      'Day Close Time IST',
      'Day Close Gain %',
      'Lot Size',
      'Data Source',
      'Status',
    ];
    const esc = (v: unknown) => {
      const s = v === null || v === undefined ? '' : String(v);
      return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const lines = [headers.map(esc).join(',')];
    for (const r of rows) {
      lines.push(
        [
          r.seriesId,
          r.tradeDateIst,
          r.ticker,
          r.sector ?? '',
          r.orbSide,
          r.optionType,
          r.strike,
          r.expiryDateIst,
          r.orbStars,
          r.orbSignalState,
          r.secondCloseTimeIst,
          r.secondCloseSpot,
          r.entryOptionPrice ?? '',
          r.maxSameDayHighAfter ?? '',
          r.maxSameDayGainPct ?? '',
          r.hit10 ? 'YES' : '',
          r.hit20 ? 'YES' : '',
          r.hit30 ? 'YES' : '',
          r.dayClosePrice ?? '',
          r.dayCloseTimeIst ?? '',
          r.dayCloseGainPct ?? '',
          r.lotSize ?? '',
          r.dataSource ?? '',
          r.status,
        ]
          .map(esc)
          .join(',')
      );
    }
    return lines.join('\n');
  }
}

let singletonDb: AltronOptionStatsDb | null = null;
export function getAltronOptionStatsDb(): AltronOptionStatsDb {
  if (!singletonDb) {
    singletonDb = new AltronOptionStatsDb();
  }
  return singletonDb;
}
