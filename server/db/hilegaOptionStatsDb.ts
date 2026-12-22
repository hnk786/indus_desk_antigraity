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
  sector?: string | null;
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
  // Mirrored VGM + RRG intel snapshot at entry
  vgmScoreAtEntry?: number | null;
  vgmGradeAtEntry?: string | null;
  rrgQuadrantAtEntry?: string | null;
  intelAlignmentAtEntry?: string | null;
  intelScoreAtEntry?: number | null;
}

export interface HmOptionStatsSummary {
  totalSetups: number;
  evaluatedCount: number;
  tradingDaysCount: number;
  thresholds: [number, number, number];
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
  ceHit30RatePct: number;
  peHit30RatePct: number;
  avgMaxSameDayGainPct: number;
  dayCloseWins: number;
  dayCloseWinRatePct: number;
  dayCloseLosses: number;
  dayCloseLossRatePct: number;
  avgDayCloseGainPct: number;
  avgWinPct: number;
  avgLossPct: number;
  winLossRatio: number | null;
  profitFactor: number | null;
  worstLossPct: number;
  bestWinPct: number;
  neverPositiveCount: number;
  neverPositivePct: number;
  roundTripLossCount: number;
  roundTripLossPct: number;
  lossLe10Count: number;
  lossLe20Count: number;
  lossLe30Count: number;
}

export interface HmDailyOptionSummaryRow {
  tradingDateIst: string;
  total: number;
  evaluatedCount: number;
  ceCount: number;
  peCount: number;
  hit10Count: number;
  hit20Count: number;
  hit30Count: number;
  hit10RatePct: number;
  hit20RatePct: number;
  hit30RatePct: number;
  avgMaxGainPct: number;
  avgDayCloseGainPct: number;
  dayCloseWinRatePct: number;
  dayCloseLossCount: number;
  neverPositiveCount: number;
  roundTripLossCount: number;
}

export interface HmOptionAttributionRow {
  key: string;
  label: string;
  total: number;
  evaluatedCount: number;
  ceCount: number;
  peCount: number;
  hit10Count: number;
  hit20Count: number;
  hit30Count: number;
  hit10RatePct: number;
  hit20RatePct: number;
  hit30RatePct: number;
  avgMaxGainPct: number;
  avgDayCloseGainPct: number;
  dayCloseWinRatePct: number;
  avgLossPct: number;
  worstLossPct: number;
  neverPositiveCount: number;
  roundTripLossCount: number;
}

export interface HmOptionSignalFilter {
  style?: string;
  minStars?: number;
  side?: 'ALL' | 'LONG' | 'SHORT';
  signal?: string;
  family?: string;
  sector?: string;
  intelAlignment?: string;
  tradingDateIst?: string;
}

export interface HmBackfillJobRow {
  seriesId: string;
  tradeDateIst: string;
  status: 'PENDING' | 'RUNNING' | 'DONE' | 'FAILED';
  tickersTotal: number;
  tickersDone: number;
  signalsFound: number;
  errorText: string | null;
  updatedAtIso: string;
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

export function classifyHmOptionSignalFamily(signal: string): string {
  const s = (signal || '').toUpperCase();
  if (s.includes('DIV')) return 'DIV_EARLY';
  if (s.includes('ADD_') || s.includes('PULLBACK')) return 'ADD_20SMA';
  if (s.includes('BREAK')) return 'BREAKOUT';
  if (s.includes('REVERSAL') || s.includes('TURN') || s.includes('HOOK') || s === 'BUY_ENTRY') {
    return 'REVERSAL';
  }
  if (s.includes('EXIT') || s.includes('TRIM')) return 'EXIT';
  return 'OTHER';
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
      sector TEXT,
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
      vgm_score_at_entry INTEGER,
      vgm_grade_at_entry TEXT,
      rrg_quadrant_at_entry TEXT,
      intel_alignment_at_entry TEXT,
      intel_score_at_entry INTEGER,
      PRIMARY KEY (series_id, trading_date_ist, ticker, style, signal, side)
    );

    CREATE INDEX IF NOT EXISTS idx_hm_opt_sig_series_date
      ON hm_daily_option_signals(series_id, trading_date_ist);

    CREATE TABLE IF NOT EXISTS hm_backfill_jobs (
      series_id TEXT NOT NULL,
      trade_date_ist TEXT NOT NULL,
      status TEXT NOT NULL,
      tickers_total INTEGER NOT NULL DEFAULT 0,
      tickers_done INTEGER NOT NULL DEFAULT 0,
      signals_found INTEGER NOT NULL DEFAULT 0,
      error_text TEXT,
      updated_at_iso TEXT NOT NULL,
      PRIMARY KEY (series_id, trade_date_ist)
    );

    CREATE TABLE IF NOT EXISTS hm_option_contract_bars_cache (
      cache_key TEXT PRIMARY KEY,
      expiry_date_ist TEXT NOT NULL,
      trade_date_ist TEXT NOT NULL,
      ticker TEXT NOT NULL,
      strike REAL NOT NULL,
      option_type TEXT NOT NULL,
      bars_json TEXT NOT NULL,
      data_source TEXT NOT NULL,
      updated_at_iso TEXT NOT NULL
    );
  `);

  // Safe migrations for pre-existing databases
  const extraCols: Array<[string, string]> = [
    ['sector', 'TEXT'],
    ['vgm_score_at_entry', 'INTEGER'],
    ['vgm_grade_at_entry', 'TEXT'],
    ['rrg_quadrant_at_entry', 'TEXT'],
    ['intel_alignment_at_entry', 'TEXT'],
    ['intel_score_at_entry', 'INTEGER'],
  ];
  const existing = db
    .prepare(`PRAGMA table_info(hm_daily_option_signals)`)
    .all() as Array<Record<string, unknown>>;
  const existingNames = new Set(existing.map((c) => String(c.name)));
  for (const [col, def] of extraCols) {
    if (!existingNames.has(col)) {
      db.exec(`ALTER TABLE hm_daily_option_signals ADD COLUMN ${col} ${def}`);
    }
  }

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
      series_id, trading_date_ist, ticker, sector, style, signal, side, option_type, stars,
      strike, expiry, trading_symbol, entry_time_ist, entry_spot_price,
      entry_option_price, max_same_day_high_after, max_same_day_gain_pct,
      hit_10, hit_20, hit_30, day_close_price, day_close_gain_pct,
      data_source, recorded_at_iso,
      vgm_score_at_entry, vgm_grade_at_entry, rrg_quadrant_at_entry,
      intel_alignment_at_entry, intel_score_at_entry
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(series_id, trading_date_ist, ticker, style, signal, side) DO UPDATE SET
      sector = COALESCE(excluded.sector, sector),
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
      recorded_at_iso = excluded.recorded_at_iso,
      vgm_score_at_entry = COALESCE(vgm_score_at_entry, excluded.vgm_score_at_entry),
      vgm_grade_at_entry = COALESCE(vgm_grade_at_entry, excluded.vgm_grade_at_entry),
      rrg_quadrant_at_entry = COALESCE(rrg_quadrant_at_entry, excluded.rrg_quadrant_at_entry),
      intel_alignment_at_entry = COALESCE(intel_alignment_at_entry, excluded.intel_alignment_at_entry),
      intel_score_at_entry = COALESCE(intel_score_at_entry, excluded.intel_score_at_entry)
  `);

  db.exec('BEGIN');
  try {
    for (const r of rows) {
      stmt.run(
        r.seriesId,
        r.tradingDateIst,
        r.ticker.toUpperCase(),
        r.sector ?? null,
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
        r.recordedAtIso,
        r.vgmScoreAtEntry ?? null,
        r.vgmGradeAtEntry ?? null,
        r.rrgQuadrantAtEntry ?? null,
        r.intelAlignmentAtEntry ?? null,
        r.intelScoreAtEntry ?? null
      );
    }
    db.exec('COMMIT');
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // ignore
    }
    throw err;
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
    sector: r.sector ? String(r.sector) : null,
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
    vgmScoreAtEntry: r.vgm_score_at_entry == null ? null : Number(r.vgm_score_at_entry),
    vgmGradeAtEntry: r.vgm_grade_at_entry ? String(r.vgm_grade_at_entry) : null,
    rrgQuadrantAtEntry: r.rrg_quadrant_at_entry ? String(r.rrg_quadrant_at_entry) : null,
    intelAlignmentAtEntry: r.intel_alignment_at_entry ? String(r.intel_alignment_at_entry) : null,
    intelScoreAtEntry: r.intel_score_at_entry == null ? null : Number(r.intel_score_at_entry),
  }));
}

export function filterHmOptionSignals(
  rows: HmDailyOptionSignalRow[],
  filter?: HmOptionSignalFilter
): HmDailyOptionSignalRow[] {
  if (!filter) return rows;
  return rows.filter((r) => {
    if (filter.style && filter.style !== 'ALL' && r.style !== filter.style) return false;
    if (filter.minStars != null && filter.minStars > 0 && r.stars < filter.minStars) return false;
    if (filter.side && filter.side !== 'ALL' && r.side !== filter.side) return false;
    if (filter.signal && filter.signal !== 'ALL' && r.signal !== filter.signal) return false;
    if (
      filter.family &&
      filter.family !== 'ALL' &&
      classifyHmOptionSignalFamily(r.signal) !== filter.family
    ) {
      return false;
    }
    if (
      filter.sector &&
      filter.sector !== 'ALL' &&
      (r.sector || 'Unknown').toUpperCase() !== filter.sector.toUpperCase()
    ) {
      return false;
    }
    if (
      filter.intelAlignment &&
      filter.intelAlignment !== 'ALL' &&
      (r.intelAlignmentAtEntry || 'UNRATED').toUpperCase() !== filter.intelAlignment.toUpperCase()
    ) {
      return false;
    }
    if (filter.tradingDateIst && r.tradingDateIst !== filter.tradingDateIst) return false;
    return true;
  });
}

function didHitThreshold(r: HmDailyOptionSignalRow, threshold: number): boolean {
  if (r.maxSameDayGainPct != null && Number.isFinite(r.maxSameDayGainPct)) {
    return r.maxSameDayGainPct >= threshold;
  }
  if (threshold <= 10) return r.hit10;
  if (threshold <= 20) return r.hit20;
  if (threshold <= 30) return r.hit30;
  return false;
}

function isEvaluated(r: HmDailyOptionSignalRow): boolean {
  return r.maxSameDayGainPct !== null || r.hit10 || r.hit20 || r.hit30;
}

function buildAttributionRow(
  key: string,
  label: string,
  list: HmDailyOptionSignalRow[],
  thresholds: [number, number, number]
): HmOptionAttributionRow {
  const [t1, t2, t3] = thresholds;
  const ev = list.filter(isEvaluated);
  const cl = list.filter((r) => r.dayCloseGainPct !== null);
  const losses = cl.filter((r) => (r.dayCloseGainPct ?? 0) < 0);
  const wins = cl.filter((r) => (r.dayCloseGainPct ?? 0) > 0);
  const pct = (num: number, den: number) => (den > 0 ? round1((num / den) * 100) : 0);

  const h1 = ev.filter((r) => didHitThreshold(r, t1)).length;
  const h2 = ev.filter((r) => didHitThreshold(r, t2)).length;
  const h3 = ev.filter((r) => didHitThreshold(r, t3)).length;
  const neverPos = ev.filter((r) => (r.maxSameDayGainPct ?? 0) <= 0).length;
  const roundTrip = ev.filter(
    (r) =>
      (r.maxSameDayGainPct ?? 0) >= t1 &&
      r.dayCloseGainPct !== null &&
      r.dayCloseGainPct < 0
  ).length;

  return {
    key,
    label,
    total: list.length,
    evaluatedCount: ev.length,
    ceCount: list.filter((r) => r.optionType === 'CE').length,
    peCount: list.filter((r) => r.optionType === 'PE').length,
    hit10Count: h1,
    hit20Count: h2,
    hit30Count: h3,
    hit10RatePct: pct(h1, ev.length),
    hit20RatePct: pct(h2, ev.length),
    hit30RatePct: pct(h3, ev.length),
    avgMaxGainPct:
      ev.length > 0
        ? round2(ev.reduce((a, r) => a + (r.maxSameDayGainPct ?? 0), 0) / ev.length)
        : 0,
    avgDayCloseGainPct:
      cl.length > 0
        ? round2(cl.reduce((a, r) => a + (r.dayCloseGainPct ?? 0), 0) / cl.length)
        : 0,
    dayCloseWinRatePct: pct(wins.length, cl.length),
    avgLossPct:
      losses.length > 0
        ? round2(losses.reduce((a, r) => a + (r.dayCloseGainPct ?? 0), 0) / losses.length)
        : 0,
    worstLossPct:
      losses.length > 0
        ? round2(Math.min(...losses.map((r) => r.dayCloseGainPct ?? 0)))
        : 0,
    neverPositiveCount: neverPos,
    roundTripLossCount: roundTrip,
  };
}

export function computeHmOptionSummary(
  rows: HmDailyOptionSignalRow[],
  thresholdsInput?: [number, number, number]
): {
  cumulative: HmOptionStatsSummary;
  dailySummaries: HmDailyOptionSummaryRow[];
  byStarTier: HmOptionAttributionRow[];
  bySignalFamily: HmOptionAttributionRow[];
  bySignal: HmOptionAttributionRow[];
  byStyle: HmOptionAttributionRow[];
  byIntelAlignment: HmOptionAttributionRow[];
  byRrgQuadrant: HmOptionAttributionRow[];
  byVgmGrade: HmOptionAttributionRow[];
  sectors: string[];
  signals: string[];
} {
  const thresholds: [number, number, number] = thresholdsInput
    ? [thresholdsInput[0], thresholdsInput[1], thresholdsInput[2]]
    : [10, 20, 30];
  const [t1, t2, t3] = thresholds;

  const evalRows = rows.filter(isEvaluated);
  const ceRows = evalRows.filter((r) => r.optionType === 'CE');
  const peRows = evalRows.filter((r) => r.optionType === 'PE');
  const closeRows = rows.filter((r) => r.dayCloseGainPct !== null);
  const winRows = closeRows.filter((r) => (r.dayCloseGainPct ?? 0) > 0);
  const lossRows = closeRows.filter((r) => (r.dayCloseGainPct ?? 0) < 0);
  const days = new Set(rows.map((r) => r.tradingDateIst));

  const pct = (num: number, den: number) => (den > 0 ? round1((num / den) * 100) : 0);

  const hit10Count = evalRows.filter((r) => didHitThreshold(r, t1)).length;
  const hit20Count = evalRows.filter((r) => didHitThreshold(r, t2)).length;
  const hit30Count = evalRows.filter((r) => didHitThreshold(r, t3)).length;

  const grossWin = winRows.reduce((a, r) => a + (r.dayCloseGainPct ?? 0), 0);
  const grossLossAbs = Math.abs(lossRows.reduce((a, r) => a + (r.dayCloseGainPct ?? 0), 0));
  const avgWinPct = winRows.length > 0 ? round2(grossWin / winRows.length) : 0;
  const avgLossPct =
    lossRows.length > 0
      ? round2(lossRows.reduce((a, r) => a + (r.dayCloseGainPct ?? 0), 0) / lossRows.length)
      : 0;
  const winLossRatio =
    avgLossPct < 0 && avgWinPct > 0 ? round2(avgWinPct / Math.abs(avgLossPct)) : null;
  const profitFactor =
    grossLossAbs > 0 ? round2(grossWin / grossLossAbs) : grossWin > 0 ? 99.9 : null;
  const worstLossPct =
    closeRows.length > 0
      ? round2(Math.min(...closeRows.map((r) => r.dayCloseGainPct ?? 0)))
      : 0;
  const bestWinPct =
    closeRows.length > 0
      ? round2(Math.max(...closeRows.map((r) => r.dayCloseGainPct ?? 0)))
      : 0;

  const neverPositiveCount = evalRows.filter((r) => (r.maxSameDayGainPct ?? 0) <= 0).length;
  const roundTripLossCount = evalRows.filter(
    (r) =>
      (r.maxSameDayGainPct ?? 0) >= t1 &&
      r.dayCloseGainPct !== null &&
      r.dayCloseGainPct < 0
  ).length;
  const lossLe10Count = closeRows.filter((r) => (r.dayCloseGainPct ?? 0) <= -10).length;
  const lossLe20Count = closeRows.filter((r) => (r.dayCloseGainPct ?? 0) <= -20).length;
  const lossLe30Count = closeRows.filter((r) => (r.dayCloseGainPct ?? 0) <= -30).length;

  const cumulative: HmOptionStatsSummary = {
    totalSetups: rows.length,
    evaluatedCount: evalRows.length,
    tradingDaysCount: days.size,
    thresholds,
    hit10Count,
    hit20Count,
    hit30Count,
    hit10RatePct: pct(hit10Count, evalRows.length),
    hit20RatePct: pct(hit20Count, evalRows.length),
    hit30RatePct: pct(hit30Count, evalRows.length),
    ceHit10RatePct: pct(ceRows.filter((r) => didHitThreshold(r, t1)).length, ceRows.length),
    peHit10RatePct: pct(peRows.filter((r) => didHitThreshold(r, t1)).length, peRows.length),
    ceHit20RatePct: pct(ceRows.filter((r) => didHitThreshold(r, t2)).length, ceRows.length),
    peHit20RatePct: pct(peRows.filter((r) => didHitThreshold(r, t2)).length, peRows.length),
    ceHit30RatePct: pct(ceRows.filter((r) => didHitThreshold(r, t3)).length, ceRows.length),
    peHit30RatePct: pct(peRows.filter((r) => didHitThreshold(r, t3)).length, peRows.length),
    avgMaxSameDayGainPct:
      evalRows.length > 0
        ? round2(evalRows.reduce((a, r) => a + (r.maxSameDayGainPct ?? 0), 0) / evalRows.length)
        : 0,
    dayCloseWins: winRows.length,
    dayCloseWinRatePct: pct(winRows.length, closeRows.length),
    dayCloseLosses: lossRows.length,
    dayCloseLossRatePct: pct(lossRows.length, closeRows.length),
    avgDayCloseGainPct:
      closeRows.length > 0
        ? round2(closeRows.reduce((a, r) => a + (r.dayCloseGainPct ?? 0), 0) / closeRows.length)
        : 0,
    avgWinPct,
    avgLossPct,
    winLossRatio,
    profitFactor,
    worstLossPct,
    bestWinPct,
    neverPositiveCount,
    neverPositivePct: pct(neverPositiveCount, evalRows.length),
    roundTripLossCount,
    roundTripLossPct: pct(roundTripLossCount, evalRows.length),
    lossLe10Count,
    lossLe20Count,
    lossLe30Count,
  };

  // Daily summaries
  const byDay = new Map<string, HmDailyOptionSignalRow[]>();
  for (const r of rows) {
    const arr = byDay.get(r.tradingDateIst) ?? [];
    arr.push(r);
    byDay.set(r.tradingDateIst, arr);
  }
  const dailySummaries: HmDailyOptionSummaryRow[] = Array.from(byDay.entries())
    .sort((a, b) => b[0].localeCompare(a[0]))
    .map(([tradingDateIst, list]) => {
      const a = buildAttributionRow(tradingDateIst, tradingDateIst, list, thresholds);
      const dayCloseLosses = list.filter(
        (r) => r.dayCloseGainPct !== null && r.dayCloseGainPct < 0
      ).length;
      return {
        tradingDateIst,
        total: a.total,
        evaluatedCount: a.evaluatedCount,
        ceCount: a.ceCount,
        peCount: a.peCount,
        hit10Count: a.hit10Count,
        hit20Count: a.hit20Count,
        hit30Count: a.hit30Count,
        hit10RatePct: a.hit10RatePct,
        hit20RatePct: a.hit20RatePct,
        hit30RatePct: a.hit30RatePct,
        avgMaxGainPct: a.avgMaxGainPct,
        avgDayCloseGainPct: a.avgDayCloseGainPct,
        dayCloseWinRatePct: a.dayCloseWinRatePct,
        dayCloseLossCount: dayCloseLosses,
        neverPositiveCount: a.neverPositiveCount,
        roundTripLossCount: a.roundTripLossCount,
      };
    });

  // Star-tier matrix
  const starDefs: Array<{ key: string; label: string; pred: (r: HmDailyOptionSignalRow) => boolean }> = [
    { key: 'ALL', label: 'All Stars', pred: () => true },
    { key: '4+', label: '4★+', pred: (r) => r.stars >= 4 },
    { key: '5+', label: '5★+', pred: (r) => r.stars >= 5 },
    { key: '6+', label: '6★+', pred: (r) => r.stars >= 6 },
    { key: '7', label: '7★ Exact', pred: (r) => r.stars === 7 },
    { key: '6', label: '6★ Exact', pred: (r) => r.stars === 6 },
    { key: '5', label: '5★ Exact', pred: (r) => r.stars === 5 },
    { key: '4', label: '4★ Exact', pred: (r) => r.stars === 4 },
  ];
  const byStarTier = starDefs
    .map((d) => buildAttributionRow(d.key, d.label, rows.filter(d.pred), thresholds))
    .filter((r) => r.key === 'ALL' || r.total > 0);

  const groupAndBuild = (
    keyFn: (r: HmDailyOptionSignalRow) => string,
    sortBy: 'total' | 'hit10' = 'hit10'
  ): HmOptionAttributionRow[] => {
    const map = new Map<string, HmDailyOptionSignalRow[]>();
    for (const r of rows) {
      const k = keyFn(r);
      const arr = map.get(k) ?? [];
      arr.push(r);
      map.set(k, arr);
    }
    const built = Array.from(map.entries()).map(([k, list]) =>
      buildAttributionRow(k, k, list, thresholds)
    );
    return built.sort((a, b) =>
      sortBy === 'total' ? b.total - a.total : b.hit10RatePct - a.hit10RatePct || b.total - a.total
    );
  };

  const bySignalFamily = groupAndBuild((r) => classifyHmOptionSignalFamily(r.signal));
  const bySignal = groupAndBuild((r) => r.signal);
  const byStyle = groupAndBuild((r) => r.style);
  const byIntelAlignment = groupAndBuild(
    (r) => (r.intelAlignmentAtEntry || 'UNRATED').toUpperCase()
  );
  const byRrgQuadrant = groupAndBuild(
    (r) => (r.rrgQuadrantAtEntry || 'UNKNOWN').toUpperCase()
  );
  const byVgmGrade = groupAndBuild((r) => (r.vgmGradeAtEntry || 'N/A').toUpperCase());

  const sectors = Array.from(
    new Set(rows.map((r) => (r.sector && r.sector.trim() ? r.sector.trim() : '')).filter(Boolean))
  ).sort();
  const signals = Array.from(new Set(rows.map((r) => r.signal))).sort();

  return {
    cumulative,
    dailySummaries,
    byStarTier,
    bySignalFamily,
    bySignal,
    byStyle,
    byIntelAlignment,
    byRrgQuadrant,
    byVgmGrade,
    sectors,
    signals,
  };
}

export function upsertHmBackfillJob(job: HmBackfillJobRow, customPath?: string): void {
  const db = getHmOptionStatsDb(customPath);
  db.prepare(
    `INSERT INTO hm_backfill_jobs (
      series_id, trade_date_ist, status, tickers_total, tickers_done,
      signals_found, error_text, updated_at_iso
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(series_id, trade_date_ist) DO UPDATE SET
      status = excluded.status,
      tickers_total = excluded.tickers_total,
      tickers_done = excluded.tickers_done,
      signals_found = excluded.signals_found,
      error_text = excluded.error_text,
      updated_at_iso = excluded.updated_at_iso`
  ).run(
    job.seriesId,
    job.tradeDateIst,
    job.status,
    job.tickersTotal,
    job.tickersDone,
    job.signalsFound,
    job.errorText,
    job.updatedAtIso
  );
}

export function listHmBackfillJobs(seriesId: string, customPath?: string): HmBackfillJobRow[] {
  const db = getHmOptionStatsDb(customPath);
  const rows = db
    .prepare(
      `SELECT series_id, trade_date_ist, status, tickers_total, tickers_done,
              signals_found, error_text, updated_at_iso
       FROM hm_backfill_jobs
       WHERE series_id = ?
       ORDER BY trade_date_ist DESC`
    )
    .all(seriesId) as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    seriesId: String(r.series_id),
    tradeDateIst: String(r.trade_date_ist),
    status: (String(r.status) as HmBackfillJobRow['status']) || 'PENDING',
    tickersTotal: Number(r.tickers_total ?? 0),
    tickersDone: Number(r.tickers_done ?? 0),
    signalsFound: Number(r.signals_found ?? 0),
    errorText: r.error_text ? String(r.error_text) : null,
    updatedAtIso: String(r.updated_at_iso),
  }));
}
