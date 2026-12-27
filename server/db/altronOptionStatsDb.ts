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
  isActiveEodSide?: boolean;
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
  dayCloseLosses?: number;
  dayCloseLossRatePct?: number;
  avgWinPct?: number;
  avgLossPct?: number;
  worstLossPct?: number;
  bestWinPct?: number;
  neverPositiveCount?: number;
  neverPositivePct?: number;
  roundTripLossCount?: number;
  roundTripLossPct?: number;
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
  dayCloseLosses: number;
  dayCloseLossRatePct: number;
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
  thresholds: [number, number, number];
}

export interface StarTierStatsRow {
  key: 'ALL' | '5+' | '6+' | '5' | '6' | '7';
  label: string;
  filterMinStars: 0 | 5 | 6 | 7 | null;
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
  peHit1Pct: number;
  avgMaxGainPct: number;
  avgDayClosePct: number;
  dayCloseWins: number;
  dayCloseWinRatePct: number;
  dayCloseLosses: number;
  dayCloseLossRatePct: number;
  avgLossPct: number;
  worstLossPct: number;
  neverPositiveCount: number;
  roundTripLossCount: number;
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

    CREATE TABLE IF NOT EXISTS option_contract_bars_cache (
      contract_key TEXT PRIMARY KEY,
      from_date_ist TEXT NOT NULL,
      to_date_ist TEXT NOT NULL,
      data_source TEXT,
      bars_json TEXT,
      fetched_at_iso TEXT NOT NULL,
      status TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS broker_iv_snapshots (
      ticker TEXT NOT NULL,
      trade_date_ist TEXT NOT NULL,
      expiry_date_ist TEXT NOT NULL,
      spot_price REAL NOT NULL,
      atm_strike REAL NOT NULL,
      atm_ce_iv REAL,
      atm_pe_iv REAL,
      atm_avg_iv REAL,
      atm_ce_ltp REAL,
      atm_pe_ltp REAL,
      atm_ce_delta REAL,
      atm_pe_delta REAL,
      atm_ce_theta REAL,
      atm_pe_theta REAL,
      atm_ce_vega REAL,
      atm_pe_vega REAL,
      total_ce_oi REAL,
      total_pe_oi REAL,
      pcr_oi REAL,
      source_label TEXT NOT NULL,
      captured_at_iso TEXT NOT NULL,
      PRIMARY KEY (ticker, trade_date_ist, expiry_date_ist)
    );
    CREATE INDEX IF NOT EXISTS idx_biv_ticker_date ON broker_iv_snapshots(ticker, trade_date_ist DESC);
  `);
  // Idempotent migration for existing DBs: add is_active_eod_side column
  const cols = db.prepare('PRAGMA table_info(daily_option_signals)').all();
  if (!cols.some((c) => String(c.name) === 'is_active_eod_side')) {
    db.exec('ALTER TABLE daily_option_signals ADD COLUMN is_active_eod_side INTEGER NOT NULL DEFAULT 1;');
  }
}

export function normalizeSecondCloseTimeIst(raw: string): string {
  const s = String(raw || '').trim();
  // Map closing-print 15:30 to NSE's final 15m candle bucket 15:15 so live & backfill merge cleanly
  if (s.startsWith('15:30')) return '15:15';
  const m = s.match(/^(\d{1,2}):(\d{2})/);
  return m ? `${m[1].padStart(2, '0')}:${m[2]}` : s;
}

export interface CachedOptionBarsEntry {
  contractKey: string;
  fromDateIst: string;
  toDateIst: string;
  dataSource: string | null;
  bars: Array<{
    timestamp: number;
    open: number;
    high: number;
    low: number;
    close: number;
    volume: number;
    oi?: number;
  }>;
  fetchedAtIso: string;
  status: 'OK' | 'EMPTY';
}

export interface BrokerIvSnapshotInput {
  ticker: string;
  tradeDateIst: string;
  expiryDateIst: string;
  spotPrice: number;
  atmStrike: number;
  atmCeIv: number | null;
  atmPeIv: number | null;
  atmAvgIv: number | null;
  atmCeLtp: number | null;
  atmPeLtp: number | null;
  atmCeDelta: number | null;
  atmPeDelta: number | null;
  atmCeTheta: number | null;
  atmPeTheta: number | null;
  atmCeVega: number | null;
  atmPeVega: number | null;
  totalCeOi: number | null;
  totalPeOi: number | null;
  pcrOi: number | null;
  sourceLabel: string;
}

export interface BrokerIvSnapshotRow extends BrokerIvSnapshotInput {
  capturedAtIso: string;
}

export interface MissingContractGroup {
  contractKey: string;
  ticker: string;
  optionType: 'CE' | 'PE';
  strike: number;
  expiryDateIst: string;
  tradingSymbol: string | null;
  lotSize: number | null;
  minDateIst: string;
  maxDateIst: string;
  daysCount: number;
  signals: DailyOptionSignalRow[];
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
    isActiveEodSide: Number(r.is_active_eod_side ?? 1) === 1,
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

export type OptionCacheBarInterval = '5m' | '15m' | '1h' | '1d';

const IST_OFFSET_MS_LOCAL = 5.5 * 60 * 60 * 1000;

function normalizeBarTimestampMs(bar: { timestamp?: number; time?: number }): number {
  const raw = Number(bar.timestamp ?? bar.time ?? 0);
  if (!Number.isFinite(raw) || raw <= 0) return 0;
  return raw < 1e12 ? raw * 1000 : raw;
}

export function buildOptionCacheKey(
  ticker: string,
  optionType: string,
  strike: number,
  expiry: string,
  interval: OptionCacheBarInterval = '15m'
): string {
  const base = `${String(ticker).toUpperCase()}|${String(optionType).toUpperCase()}|${strike}|${expiry}`;
  // Preserve 4-segment key strictly for 15m so existing 15m cache rows stay valid;
  // isolate all other resolutions (5m/1h/1d) so they can never overwrite 15m bars.
  return interval === '15m' ? base : `${base}|${interval}`;
}

export function inferOptionBarsInterval(
  bars: ReadonlyArray<{ timestamp?: number; time?: number }>
): OptionCacheBarInterval | null {
  if (bars.length < 2) return null;
  const ts = Array.from(
    new Set(bars.map(normalizeBarTimestampMs).filter((ms) => ms > 0))
  ).sort((a, b) => a - b);
  if (ts.length < 2) return null;
  const intradayDeltas: number[] = [];
  const allDeltas: number[] = [];
  for (let i = 1; i < ts.length; i++) {
    const dMin = (ts[i] - ts[i - 1]) / 60_000;
    if (dMin <= 0) continue;
    allDeltas.push(dMin);
    if (dMin <= 360) intradayDeltas.push(dMin);
  }
  const pool = (intradayDeltas.length > 0 ? intradayDeltas : allDeltas).sort((a, b) => a - b);
  if (pool.length === 0) return null;
  const median = pool[Math.floor(pool.length / 2)];
  if (median >= 4 && median <= 6.5) return '5m';
  if (median >= 12 && median <= 18) return '15m';
  if (median >= 50 && median <= 70) return '1h';
  if (median >= 1080) return '1d';
  return null;
}

export function hasBarOnIstDate(
  bars: ReadonlyArray<{ timestamp?: number; time?: number }>,
  dateIst: string
): boolean {
  for (const b of bars) {
    const ms = normalizeBarTimestampMs(b);
    if (ms > 0 && new Date(ms + IST_OFFSET_MS_LOCAL).toISOString().slice(0, 10) === dateIst) {
      return true;
    }
  }
  return false;
}

export function getOptionBarsDateSpanIst(
  bars: ReadonlyArray<{ timestamp?: number; time?: number }>
): { minDateIst: string; maxDateIst: string } | null {
  let minDate = '';
  let maxDate = '';
  for (const b of bars) {
    const ms = normalizeBarTimestampMs(b);
    if (ms <= 0) continue;
    const d = new Date(ms + IST_OFFSET_MS_LOCAL).toISOString().slice(0, 10);
    if (!minDate || d < minDate) minDate = d;
    if (!maxDate || d > maxDate) maxDate = d;
  }
  return minDate ? { minDateIst: minDate, maxDateIst: maxDate } : null;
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
        data_source, status, is_active_eod_side, recorded_at_iso
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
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
        is_active_eod_side = excluded.is_active_eod_side,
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
          normalizeSecondCloseTimeIst(r.secondCloseTimeIst),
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
          r.isActiveEodSide === false ? 0 : 1,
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
      .get(tradeDateIst, ticker.toUpperCase(), orbSide, normalizeSecondCloseTimeIst(secondCloseTimeIst));
    return row?.status === 'EVALUATED';
  }

  queryDailySignals(params: {
    seriesId: string;
    dateIst?: string;
    ticker?: string;
    minStars?: number;
    side?: 'ALL' | 'LONG' | 'SHORT';
    sector?: string;
    activeSideOnly?: boolean;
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
    if (params.activeSideOnly) {
      clauses.push('is_active_eod_side = 1');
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
    activeSideOnly?: boolean;
    thresholds?: [number, number, number];
  }): {
    cumulative: SeriesCumulativeStats;
    daily: DailyStatsSummaryRow[];
    byStar: StarTierStatsRow[];
    sectors: string[];
  } {
    const thresholds: [number, number, number] = params.thresholds ?? [10, 20, 30];
    const [t1, t2, t3] = thresholds;

    const clauses = ['series_id = ?'];
    const args: unknown[] = [params.seriesId];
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
    if (params.activeSideOnly) {
      clauses.push('is_active_eod_side = 1');
    }
    const whereSql = clauses.join(' AND ');
    const isEvalExpr = `(status = 'EVALUATED' AND COALESCE(entry_option_price, 0) > 0)`;

    const dailySql = `
      SELECT
        trade_date_ist,
        COUNT(*) AS total_fno,
        SUM(CASE WHEN ${isEvalExpr} THEN 1 ELSE 0 END) AS eval_cnt,
        SUM(CASE WHEN ${isEvalExpr} AND option_type = 'CE' THEN 1 ELSE 0 END) AS ce_cnt,
        SUM(CASE WHEN ${isEvalExpr} AND option_type = 'PE' THEN 1 ELSE 0 END) AS pe_cnt,
        SUM(CASE WHEN ${isEvalExpr} AND COALESCE(max_same_day_gain_pct, -999999) >= ? THEN 1 ELSE 0 END) AS h1_cnt,
        SUM(CASE WHEN ${isEvalExpr} AND COALESCE(max_same_day_gain_pct, -999999) >= ? THEN 1 ELSE 0 END) AS h2_cnt,
        SUM(CASE WHEN ${isEvalExpr} AND COALESCE(max_same_day_gain_pct, -999999) >= ? THEN 1 ELSE 0 END) AS h3_cnt,
        SUM(CASE WHEN ${isEvalExpr} AND option_type = 'CE' AND COALESCE(max_same_day_gain_pct, -999999) >= ? THEN 1 ELSE 0 END) AS ce_h1,
        SUM(CASE WHEN ${isEvalExpr} AND option_type = 'CE' AND COALESCE(max_same_day_gain_pct, -999999) >= ? THEN 1 ELSE 0 END) AS ce_h2,
        SUM(CASE WHEN ${isEvalExpr} AND option_type = 'CE' AND COALESCE(max_same_day_gain_pct, -999999) >= ? THEN 1 ELSE 0 END) AS ce_h3,
        SUM(CASE WHEN ${isEvalExpr} AND option_type = 'PE' AND COALESCE(max_same_day_gain_pct, -999999) >= ? THEN 1 ELSE 0 END) AS pe_h1,
        SUM(CASE WHEN ${isEvalExpr} AND option_type = 'PE' AND COALESCE(max_same_day_gain_pct, -999999) >= ? THEN 1 ELSE 0 END) AS pe_h2,
        SUM(CASE WHEN ${isEvalExpr} AND option_type = 'PE' AND COALESCE(max_same_day_gain_pct, -999999) >= ? THEN 1 ELSE 0 END) AS pe_h3,
        SUM(CASE WHEN ${isEvalExpr} AND max_same_day_gain_pct IS NOT NULL THEN max_same_day_gain_pct ELSE 0 END) AS sum_max_gain,
        SUM(CASE WHEN ${isEvalExpr} AND max_same_day_gain_pct IS NOT NULL THEN 1 ELSE 0 END) AS cnt_max_gain,
        SUM(CASE WHEN ${isEvalExpr} AND day_close_gain_pct IS NOT NULL THEN day_close_gain_pct ELSE 0 END) AS sum_close_gain,
        SUM(CASE WHEN ${isEvalExpr} AND day_close_gain_pct IS NOT NULL THEN 1 ELSE 0 END) AS cnt_close_gain,
        SUM(CASE WHEN ${isEvalExpr} AND COALESCE(day_close_gain_pct, 0) > 0 AND day_close_gain_pct IS NOT NULL THEN 1 ELSE 0 END) AS close_wins,
        SUM(CASE WHEN ${isEvalExpr} AND day_close_gain_pct IS NOT NULL AND day_close_gain_pct < 0 THEN 1 ELSE 0 END) AS close_losses,
        SUM(CASE WHEN ${isEvalExpr} AND day_close_gain_pct IS NOT NULL AND day_close_gain_pct > 0 THEN day_close_gain_pct ELSE 0 END) AS sum_win_pct,
        SUM(CASE WHEN ${isEvalExpr} AND day_close_gain_pct IS NOT NULL AND day_close_gain_pct < 0 THEN day_close_gain_pct ELSE 0 END) AS sum_loss_pct,
        MIN(CASE WHEN ${isEvalExpr} THEN day_close_gain_pct ELSE NULL END) AS worst_loss_pct,
        MAX(CASE WHEN ${isEvalExpr} THEN day_close_gain_pct ELSE NULL END) AS best_win_pct,
        SUM(CASE WHEN ${isEvalExpr} AND max_same_day_gain_pct IS NOT NULL AND max_same_day_gain_pct <= 0 THEN 1 ELSE 0 END) AS never_pos_cnt,
        SUM(CASE WHEN ${isEvalExpr} AND COALESCE(max_same_day_gain_pct, -999999) >= ? AND day_close_gain_pct IS NOT NULL AND day_close_gain_pct < 0 THEN 1 ELSE 0 END) AS rt_loss_cnt,
        SUM(CASE WHEN ${isEvalExpr} AND day_close_gain_pct IS NOT NULL AND day_close_gain_pct <= -10 THEN 1 ELSE 0 END) AS loss_le_10,
        SUM(CASE WHEN ${isEvalExpr} AND day_close_gain_pct IS NOT NULL AND day_close_gain_pct <= -20 THEN 1 ELSE 0 END) AS loss_le_20,
        SUM(CASE WHEN ${isEvalExpr} AND day_close_gain_pct IS NOT NULL AND day_close_gain_pct <= -30 THEN 1 ELSE 0 END) AS loss_le_30,
        MAX(recorded_at_iso) AS updated_at_iso
      FROM daily_option_signals
      WHERE ${whereSql}
      GROUP BY trade_date_ist
      ORDER BY trade_date_ist DESC
    `;

    const sqlRows = this.db
      .prepare(dailySql)
      .all(t1, t2, t3, t1, t2, t3, t1, t2, t3, t1, ...args);

    const sectorRows = this.db
      .prepare(
        'SELECT DISTINCT sector FROM daily_option_signals WHERE series_id = ? AND sector IS NOT NULL ORDER BY sector ASC'
      )
      .all(params.seriesId);
    const sectors = sectorRows.map((r) => String(r.sector));

    const pct = (num: number, den: number) => (den > 0 ? round1((num / den) * 100) : 0);

    let cTotal = 0,
      cEval = 0,
      cCe = 0,
      cPe = 0,
      cH1 = 0,
      cH2 = 0,
      cH3 = 0,
      cCeH1 = 0,
      cCeH2 = 0,
      cCeH3 = 0,
      cPeH1 = 0,
      cPeH2 = 0,
      cPeH3 = 0,
      cSumMax = 0,
      cCntMax = 0,
      cSumClose = 0,
      cCntClose = 0,
      cCloseWins = 0,
      cCloseLosses = 0,
      cSumWinPct = 0,
      cSumLossPct = 0,
      cWorstLoss = 0,
      cBestWin = 0,
      cNeverPos = 0,
      cRtLoss = 0,
      cLossLe10 = 0,
      cLossLe20 = 0,
      cLossLe30 = 0;

    const daily: DailyStatsSummaryRow[] = sqlRows.map((r) => {
      const totalFno = Number(r.total_fno ?? 0);
      const evalCnt = Number(r.eval_cnt ?? 0);
      const ceCnt = Number(r.ce_cnt ?? 0);
      const peCnt = Number(r.pe_cnt ?? 0);
      const h1 = Number(r.h1_cnt ?? 0);
      const h2 = Number(r.h2_cnt ?? 0);
      const h3 = Number(r.h3_cnt ?? 0);
      const ceH1 = Number(r.ce_h1 ?? 0);
      const ceH2 = Number(r.ce_h2 ?? 0);
      const ceH3 = Number(r.ce_h3 ?? 0);
      const peH1 = Number(r.pe_h1 ?? 0);
      const peH2 = Number(r.pe_h2 ?? 0);
      const peH3 = Number(r.pe_h3 ?? 0);
      const sumMax = Number(r.sum_max_gain ?? 0);
      const cntMax = Number(r.cnt_max_gain ?? 0);
      const sumClose = Number(r.sum_close_gain ?? 0);
      const cntClose = Number(r.cnt_close_gain ?? 0);
      const wins = Number(r.close_wins ?? 0);
      const losses = Number(r.close_losses ?? 0);
      const sumWinPct = Number(r.sum_win_pct ?? 0);
      const sumLossPct = Number(r.sum_loss_pct ?? 0);
      const worstLoss = r.worst_loss_pct !== null && r.worst_loss_pct !== undefined ? Number(r.worst_loss_pct) : 0;
      const bestWin = r.best_win_pct !== null && r.best_win_pct !== undefined ? Number(r.best_win_pct) : 0;
      const neverPos = Number(r.never_pos_cnt ?? 0);
      const rtLoss = Number(r.rt_loss_cnt ?? 0);
      const l10 = Number(r.loss_le_10 ?? 0);
      const l20 = Number(r.loss_le_20 ?? 0);
      const l30 = Number(r.loss_le_30 ?? 0);

      cTotal += totalFno;
      cEval += evalCnt;
      cCe += ceCnt;
      cPe += peCnt;
      cH1 += h1;
      cH2 += h2;
      cH3 += h3;
      cCeH1 += ceH1;
      cCeH2 += ceH2;
      cCeH3 += ceH3;
      cPeH1 += peH1;
      cPeH2 += peH2;
      cPeH3 += peH3;
      cSumMax += sumMax;
      cCntMax += cntMax;
      cSumClose += sumClose;
      cCntClose += cntClose;
      cCloseWins += wins;
      cCloseLosses += losses;
      cSumWinPct += sumWinPct;
      cSumLossPct += sumLossPct;
      if (evalCnt > 0 && worstLoss < cWorstLoss) cWorstLoss = worstLoss;
      if (evalCnt > 0 && bestWin > cBestWin) cBestWin = bestWin;
      cNeverPos += neverPos;
      cRtLoss += rtLoss;
      cLossLe10 += l10;
      cLossLe20 += l20;
      cLossLe30 += l30;

      return {
        seriesId: params.seriesId,
        tradeDateIst: String(r.trade_date_ist),
        totalFnoSetups: totalFno,
        evaluatedSetups: evalCnt,
        ceCount: ceCnt,
        peCount: peCnt,
        hit10Count: h1,
        hit20Count: h2,
        hit30Count: h3,
        hit10Pct: pct(h1, evalCnt),
        hit20Pct: pct(h2, evalCnt),
        hit30Pct: pct(h3, evalCnt),
        ceHit10Pct: pct(ceH1, ceCnt),
        ceHit20Pct: pct(ceH2, ceCnt),
        ceHit30Pct: pct(ceH3, ceCnt),
        peHit10Pct: pct(peH1, peCnt),
        peHit20Pct: pct(peH2, peCnt),
        peHit30Pct: pct(peH3, peCnt),
        avgMaxGainPct: cntMax > 0 ? round1(sumMax / cntMax) : 0,
        avgDayClosePct: cntClose > 0 ? round1(sumClose / cntClose) : 0,
        dayCloseWins: wins,
        dayCloseWinRatePct: pct(wins, cntClose),
        dayCloseLosses: losses,
        dayCloseLossRatePct: pct(losses, cntClose),
        avgWinPct: wins > 0 ? round1(sumWinPct / wins) : 0,
        avgLossPct: losses > 0 ? round1(sumLossPct / losses) : 0,
        worstLossPct: round1(worstLoss),
        bestWinPct: round1(bestWin),
        neverPositiveCount: neverPos,
        neverPositivePct: pct(neverPos, cntMax),
        roundTripLossCount: rtLoss,
        roundTripLossPct: pct(rtLoss, h1),
        updatedAtIso: String(r.updated_at_iso ?? new Date().toISOString()),
      };
    });

    // Star-tier analytics (ignores minStars so 5★ / 6★ / 7★ / 5★+ / 6★+ always compare side-by-side)
    const starClauses = ['series_id = ?'];
    const starArgs: unknown[] = [params.seriesId];
    if (params.side === 'LONG' || params.side === 'SHORT') {
      starClauses.push('orb_side = ?');
      starArgs.push(params.side);
    }
    if (params.sector && params.sector !== 'ALL') {
      starClauses.push('sector = ?');
      starArgs.push(params.sector);
    }
    if (params.activeSideOnly) {
      starClauses.push('is_active_eod_side = 1');
    }
    const starSql = `
      SELECT
        orb_stars,
        COUNT(*) AS total_fno,
        SUM(CASE WHEN ${isEvalExpr} THEN 1 ELSE 0 END) AS eval_cnt,
        SUM(CASE WHEN ${isEvalExpr} AND option_type = 'CE' THEN 1 ELSE 0 END) AS ce_cnt,
        SUM(CASE WHEN ${isEvalExpr} AND option_type = 'PE' THEN 1 ELSE 0 END) AS pe_cnt,
        SUM(CASE WHEN ${isEvalExpr} AND COALESCE(max_same_day_gain_pct, -999999) >= ? THEN 1 ELSE 0 END) AS h1_cnt,
        SUM(CASE WHEN ${isEvalExpr} AND COALESCE(max_same_day_gain_pct, -999999) >= ? THEN 1 ELSE 0 END) AS h2_cnt,
        SUM(CASE WHEN ${isEvalExpr} AND COALESCE(max_same_day_gain_pct, -999999) >= ? THEN 1 ELSE 0 END) AS h3_cnt,
        SUM(CASE WHEN ${isEvalExpr} AND option_type = 'CE' AND COALESCE(max_same_day_gain_pct, -999999) >= ? THEN 1 ELSE 0 END) AS ce_h1,
        SUM(CASE WHEN ${isEvalExpr} AND option_type = 'PE' AND COALESCE(max_same_day_gain_pct, -999999) >= ? THEN 1 ELSE 0 END) AS pe_h1,
        SUM(CASE WHEN ${isEvalExpr} AND max_same_day_gain_pct IS NOT NULL THEN max_same_day_gain_pct ELSE 0 END) AS sum_max_gain,
        SUM(CASE WHEN ${isEvalExpr} AND max_same_day_gain_pct IS NOT NULL THEN 1 ELSE 0 END) AS cnt_max_gain,
        SUM(CASE WHEN ${isEvalExpr} AND day_close_gain_pct IS NOT NULL THEN day_close_gain_pct ELSE 0 END) AS sum_close_gain,
        SUM(CASE WHEN ${isEvalExpr} AND day_close_gain_pct IS NOT NULL THEN 1 ELSE 0 END) AS cnt_close_gain,
        SUM(CASE WHEN ${isEvalExpr} AND COALESCE(day_close_gain_pct, 0) > 0 AND day_close_gain_pct IS NOT NULL THEN 1 ELSE 0 END) AS close_wins,
        SUM(CASE WHEN ${isEvalExpr} AND day_close_gain_pct IS NOT NULL AND day_close_gain_pct < 0 THEN 1 ELSE 0 END) AS close_losses,
        SUM(CASE WHEN ${isEvalExpr} AND day_close_gain_pct IS NOT NULL AND day_close_gain_pct < 0 THEN day_close_gain_pct ELSE 0 END) AS sum_loss_pct,
        MIN(CASE WHEN ${isEvalExpr} THEN day_close_gain_pct ELSE NULL END) AS worst_loss_pct,
        SUM(CASE WHEN ${isEvalExpr} AND max_same_day_gain_pct IS NOT NULL AND max_same_day_gain_pct <= 0 THEN 1 ELSE 0 END) AS never_pos_cnt,
        SUM(CASE WHEN ${isEvalExpr} AND COALESCE(max_same_day_gain_pct, -999999) >= ? AND day_close_gain_pct IS NOT NULL AND day_close_gain_pct < 0 THEN 1 ELSE 0 END) AS rt_loss_cnt
      FROM daily_option_signals
      WHERE ${starClauses.join(' AND ')}
      GROUP BY orb_stars
    `;
    const starBuckets = this.db
      .prepare(starSql)
      .all(t1, t2, t3, t1, t1, t1, ...starArgs)
      .map((r) => ({
        stars: Number(r.orb_stars ?? 0),
        totalFno: Number(r.total_fno ?? 0),
        evalCnt: Number(r.eval_cnt ?? 0),
        ceCnt: Number(r.ce_cnt ?? 0),
        peCnt: Number(r.pe_cnt ?? 0),
        h1: Number(r.h1_cnt ?? 0),
        h2: Number(r.h2_cnt ?? 0),
        h3: Number(r.h3_cnt ?? 0),
        ceH1: Number(r.ce_h1 ?? 0),
        peH1: Number(r.pe_h1 ?? 0),
        sumMax: Number(r.sum_max_gain ?? 0),
        cntMax: Number(r.cnt_max_gain ?? 0),
        sumClose: Number(r.sum_close_gain ?? 0),
        cntClose: Number(r.cnt_close_gain ?? 0),
        wins: Number(r.close_wins ?? 0),
        losses: Number(r.close_losses ?? 0),
        sumLossPct: Number(r.sum_loss_pct ?? 0),
        worstLoss: r.worst_loss_pct !== null && r.worst_loss_pct !== undefined ? Number(r.worst_loss_pct) : 0,
        neverPos: Number(r.never_pos_cnt ?? 0),
        rtLoss: Number(r.rt_loss_cnt ?? 0),
      }));

    const buildTier = (
      key: StarTierStatsRow['key'],
      label: string,
      filterMinStars: StarTierStatsRow['filterMinStars'],
      pred: (stars: number) => boolean
    ): StarTierStatsRow => {
      let totalFno = 0,
        evalCnt = 0,
        ceCnt = 0,
        peCnt = 0,
        h1 = 0,
        h2 = 0,
        h3 = 0,
        ceH1 = 0,
        peH1 = 0,
        sumMax = 0,
        cntMax = 0,
        sumClose = 0,
        cntClose = 0,
        wins = 0,
        losses = 0,
        sumLossPct = 0,
        worstLoss = 0,
        neverPos = 0,
        rtLoss = 0;
      for (const b of starBuckets) {
        if (!pred(b.stars)) continue;
        totalFno += b.totalFno;
        evalCnt += b.evalCnt;
        ceCnt += b.ceCnt;
        peCnt += b.peCnt;
        h1 += b.h1;
        h2 += b.h2;
        h3 += b.h3;
        ceH1 += b.ceH1;
        peH1 += b.peH1;
        sumMax += b.sumMax;
        cntMax += b.cntMax;
        sumClose += b.sumClose;
        cntClose += b.cntClose;
        wins += b.wins;
        losses += b.losses;
        sumLossPct += b.sumLossPct;
        if (b.evalCnt > 0 && b.worstLoss < worstLoss) worstLoss = b.worstLoss;
        neverPos += b.neverPos;
        rtLoss += b.rtLoss;
      }
      return {
        key,
        label,
        filterMinStars,
        totalFnoSetups: totalFno,
        evaluatedSetups: evalCnt,
        ceCount: ceCnt,
        peCount: peCnt,
        hit1Count: h1,
        hit2Count: h2,
        hit3Count: h3,
        hit1Pct: pct(h1, evalCnt),
        hit2Pct: pct(h2, evalCnt),
        hit3Pct: pct(h3, evalCnt),
        ceHit1Pct: pct(ceH1, ceCnt),
        peHit1Pct: pct(peH1, peCnt),
        avgMaxGainPct: cntMax > 0 ? round1(sumMax / cntMax) : 0,
        avgDayClosePct: cntClose > 0 ? round1(sumClose / cntClose) : 0,
        dayCloseWins: wins,
        dayCloseWinRatePct: pct(wins, cntClose),
        dayCloseLosses: losses,
        dayCloseLossRatePct: pct(losses, cntClose),
        avgLossPct: losses > 0 ? round1(sumLossPct / losses) : 0,
        worstLossPct: round1(worstLoss),
        neverPositiveCount: neverPos,
        roundTripLossCount: rtLoss,
      };
    };

    const byStar: StarTierStatsRow[] = [
      buildTier('ALL', 'All Stars', 0, () => true),
      buildTier('5+', '5★+ Combined', 5, (s) => s >= 5),
      buildTier('6+', '6★+ Combined', 6, (s) => s >= 6),
      buildTier('5', '5★ Exact', null, (s) => s === 5),
      buildTier('6', '6★ Exact', null, (s) => s === 6),
      buildTier('7', '7★ Exact', 7, (s) => s === 7),
    ];

    const cAvgWin = cCloseWins > 0 ? round1(cSumWinPct / cCloseWins) : 0;
    const cAvgLoss = cCloseLosses > 0 ? round1(cSumLossPct / cCloseLosses) : 0;
    const cWinLossRatio =
      cAvgLoss < 0 ? Number((cAvgWin / Math.abs(cAvgLoss)).toFixed(2)) : null;
    const cProfitFactor =
      cSumLossPct < 0 ? Number((cSumWinPct / Math.abs(cSumLossPct)).toFixed(2)) : null;

    return {
      cumulative: {
        seriesId: params.seriesId,
        tradingDays: daily.length,
        thresholds,
        totalFnoSetups: cTotal,
        evaluatedSetups: cEval,
        ceCount: cCe,
        peCount: cPe,
        hit1Count: cH1,
        hit2Count: cH2,
        hit3Count: cH3,
        hit1Pct: pct(cH1, cEval),
        hit2Pct: pct(cH2, cEval),
        hit3Pct: pct(cH3, cEval),
        ceHit1Pct: pct(cCeH1, cCe),
        ceHit2Pct: pct(cCeH2, cCe),
        ceHit3Pct: pct(cCeH3, cCe),
        peHit1Pct: pct(cPeH1, cPe),
        peHit2Pct: pct(cPeH2, cPe),
        peHit3Pct: pct(cPeH3, cPe),
        avgMaxGainPct: cCntMax > 0 ? round1(cSumMax / cCntMax) : 0,
        avgDayClosePct: cCntClose > 0 ? round1(cSumClose / cCntClose) : 0,
        dayCloseWins: cCloseWins,
        dayCloseWinRatePct: pct(cCloseWins, cCntClose),
        dayCloseLosses: cCloseLosses,
        dayCloseLossRatePct: pct(cCloseLosses, cCntClose),
        avgWinPct: cAvgWin,
        avgLossPct: cAvgLoss,
        winLossRatio: cWinLossRatio,
        profitFactor: cProfitFactor,
        worstLossPct: round1(cWorstLoss),
        bestWinPct: round1(cBestWin),
        neverPositiveCount: cNeverPos,
        neverPositivePct: pct(cNeverPos, cCntMax),
        roundTripLossCount: cRtLoss,
        roundTripLossPct: pct(cRtLoss, cH1),
        lossLe10Count: cLossLe10,
        lossLe20Count: cLossLe20,
        lossLe30Count: cLossLe30,
      },
      daily,
      byStar,
      sectors,
    };
  }

  getCachedOptionContractBars(contractKey: string): CachedOptionBarsEntry | null {
    const row = this.db
      .prepare('SELECT * FROM option_contract_bars_cache WHERE contract_key = ?')
      .get(contractKey);
    if (!row) return null;
    let bars: CachedOptionBarsEntry['bars'] = [];
    if (typeof row.bars_json === 'string' && row.bars_json.length > 0) {
      try {
        const parsed = JSON.parse(row.bars_json);
        if (Array.isArray(parsed)) bars = parsed;
      } catch {
        return null;
      }
    }
    return {
      contractKey: String(row.contract_key),
      fromDateIst: String(row.from_date_ist),
      toDateIst: String(row.to_date_ist),
      dataSource:
        row.data_source !== null && row.data_source !== undefined ? String(row.data_source) : null,
      bars,
      fetchedAtIso: String(row.fetched_at_iso),
      status: row.status === 'OK' ? 'OK' : 'EMPTY',
    };
  }

  upsertCachedOptionContractBars(entry: Omit<CachedOptionBarsEntry, 'fetchedAtIso'>): void {
    const existing = this.getCachedOptionContractBars(entry.contractKey);
    // Never let an EMPTY probe wipe already-cached valid bars.
    if (entry.status !== 'OK' && existing && existing.status === 'OK' && existing.bars.length > 0) {
      return;
    }

    let finalBars = entry.bars;
    let finalFrom = entry.fromDateIst;
    let finalTo = entry.toDateIst;
    let finalSource = entry.dataSource ?? null;

    if (entry.status === 'OK' && entry.bars.length > 0) {
      const entrySpan = getOptionBarsDateSpanIst(entry.bars);
      if (existing && existing.status === 'OK' && existing.bars.length > 0) {
        const existingInterval = inferOptionBarsInterval(existing.bars);
        const entryInterval = inferOptionBarsInterval(entry.bars);
        const compatible =
          existingInterval === null ||
          entryInterval === null ||
          existingInterval === entryInterval;
        if (compatible) {
          const merged = new Map<number, CachedOptionBarsEntry['bars'][number]>();
          for (const b of existing.bars) {
            const ms = normalizeBarTimestampMs(b);
            if (ms > 0) merged.set(ms, { ...b, timestamp: ms });
          }
          for (const b of entry.bars) {
            const ms = normalizeBarTimestampMs(b);
            if (ms > 0) merged.set(ms, { ...b, timestamp: ms });
          }
          finalBars = Array.from(merged.values()).sort(
            (a, b) => normalizeBarTimestampMs(a) - normalizeBarTimestampMs(b)
          );
          finalFrom = existing.fromDateIst < entry.fromDateIst ? existing.fromDateIst : entry.fromDateIst;
          finalTo = existing.toDateIst > entry.toDateIst ? existing.toDateIst : entry.toDateIst;
          finalSource = entry.dataSource ?? existing.dataSource ?? null;
        }
      }
      if (entrySpan) {
        if (!finalFrom || entrySpan.minDateIst < finalFrom) finalFrom = entrySpan.minDateIst;
        if (!finalTo || entrySpan.maxDateIst > finalTo) finalTo = entrySpan.maxDateIst;
      }
    }

    this.db
      .prepare(`
        INSERT INTO option_contract_bars_cache (
          contract_key, from_date_ist, to_date_ist, data_source, bars_json, fetched_at_iso, status
        ) VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(contract_key) DO UPDATE SET
          from_date_ist = excluded.from_date_ist,
          to_date_ist = excluded.to_date_ist,
          data_source = excluded.data_source,
          bars_json = excluded.bars_json,
          fetched_at_iso = excluded.fetched_at_iso,
          status = excluded.status
      `)
      .run(
        entry.contractKey,
        finalFrom,
        finalTo,
        finalSource,
        finalBars.length > 0 ? JSON.stringify(finalBars) : null,
        new Date().toISOString(),
        entry.status
      );
  }

  listActiveOptionLegsForDate(
    tradeDateIst: string,
    limit = 250
  ): Array<{ ticker: string; optionType: 'CE' | 'PE'; strike: number; expiryDateIst: string }> {
    const rows = this.db
      .prepare(
        `SELECT ticker, option_type, strike, expiry_date_ist
         FROM daily_option_signals
         WHERE trade_date_ist = ? AND expiry_date_ist >= ?
         ORDER BY recorded_at_iso DESC
         LIMIT ?`
      )
      .all(tradeDateIst, tradeDateIst, limit) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      ticker: String(r.ticker ?? ''),
      optionType: String(r.option_type ?? '').toUpperCase() === 'PE' ? 'PE' : 'CE',
      strike: Number(r.strike),
      expiryDateIst: String(r.expiry_date_ist ?? ''),
    }));
  }

  upsertBrokerIvSnapshot(row: BrokerIvSnapshotInput): void {
    this.db
      .prepare(`
        INSERT INTO broker_iv_snapshots (
          ticker, trade_date_ist, expiry_date_ist, spot_price, atm_strike,
          atm_ce_iv, atm_pe_iv, atm_avg_iv, atm_ce_ltp, atm_pe_ltp,
          atm_ce_delta, atm_pe_delta, atm_ce_theta, atm_pe_theta, atm_ce_vega, atm_pe_vega,
          total_ce_oi, total_pe_oi, pcr_oi, source_label, captured_at_iso
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(ticker, trade_date_ist, expiry_date_ist) DO UPDATE SET
          spot_price = excluded.spot_price,
          atm_strike = excluded.atm_strike,
          atm_ce_iv = excluded.atm_ce_iv,
          atm_pe_iv = excluded.atm_pe_iv,
          atm_avg_iv = excluded.atm_avg_iv,
          atm_ce_ltp = excluded.atm_ce_ltp,
          atm_pe_ltp = excluded.atm_pe_ltp,
          atm_ce_delta = excluded.atm_ce_delta,
          atm_pe_delta = excluded.atm_pe_delta,
          atm_ce_theta = excluded.atm_ce_theta,
          atm_pe_theta = excluded.atm_pe_theta,
          atm_ce_vega = excluded.atm_ce_vega,
          atm_pe_vega = excluded.atm_pe_vega,
          total_ce_oi = excluded.total_ce_oi,
          total_pe_oi = excluded.total_pe_oi,
          pcr_oi = excluded.pcr_oi,
          source_label = excluded.source_label,
          captured_at_iso = excluded.captured_at_iso
      `)
      .run(
        row.ticker.trim().toUpperCase(),
        row.tradeDateIst,
        row.expiryDateIst,
        row.spotPrice,
        row.atmStrike,
        row.atmCeIv,
        row.atmPeIv,
        row.atmAvgIv,
        row.atmCeLtp,
        row.atmPeLtp,
        row.atmCeDelta,
        row.atmPeDelta,
        row.atmCeTheta,
        row.atmPeTheta,
        row.atmCeVega,
        row.atmPeVega,
        row.totalCeOi,
        row.totalPeOi,
        row.pcrOi,
        row.sourceLabel,
        new Date().toISOString()
      );
  }

  private mapBrokerIvRow(r: Record<string, unknown>): BrokerIvSnapshotRow {
    const nOrNull = (v: unknown) => (v === null || v === undefined || !Number.isFinite(Number(v)) ? null : Number(v));
    return {
      ticker: String(r.ticker),
      tradeDateIst: String(r.trade_date_ist),
      expiryDateIst: String(r.expiry_date_ist),
      spotPrice: Number(r.spot_price),
      atmStrike: Number(r.atm_strike),
      atmCeIv: nOrNull(r.atm_ce_iv),
      atmPeIv: nOrNull(r.atm_pe_iv),
      atmAvgIv: nOrNull(r.atm_avg_iv),
      atmCeLtp: nOrNull(r.atm_ce_ltp),
      atmPeLtp: nOrNull(r.atm_pe_ltp),
      atmCeDelta: nOrNull(r.atm_ce_delta),
      atmPeDelta: nOrNull(r.atm_pe_delta),
      atmCeTheta: nOrNull(r.atm_ce_theta),
      atmPeTheta: nOrNull(r.atm_pe_theta),
      atmCeVega: nOrNull(r.atm_ce_vega),
      atmPeVega: nOrNull(r.atm_pe_vega),
      totalCeOi: nOrNull(r.total_ce_oi),
      totalPeOi: nOrNull(r.total_pe_oi),
      pcrOi: nOrNull(r.pcr_oi),
      sourceLabel: String(r.source_label ?? 'UPSTOX'),
      capturedAtIso: String(r.captured_at_iso ?? ''),
    };
  }

  listLatestBrokerIvSnapshots(): Array<BrokerIvSnapshotRow & { obsCount: number }> {
    const counts = this.db
      .prepare('SELECT ticker, COUNT(DISTINCT trade_date_ist) AS cnt FROM broker_iv_snapshots GROUP BY ticker')
      .all() as Array<Record<string, unknown>>;
    const countMap = new Map<string, number>();
    for (const c of counts) countMap.set(String(c.ticker), Number(c.cnt ?? 0));

    const rows = this.db
      .prepare(
        `SELECT s.* FROM broker_iv_snapshots s
         INNER JOIN (
           SELECT ticker, MAX(trade_date_ist) AS max_d
           FROM broker_iv_snapshots
           GROUP BY ticker
         ) m ON s.ticker = m.ticker AND s.trade_date_ist = m.max_d
         ORDER BY s.ticker ASC, s.expiry_date_ist ASC`
      )
      .all() as Array<Record<string, unknown>>;

    const seen = new Set<string>();
    const out: Array<BrokerIvSnapshotRow & { obsCount: number }> = [];
    for (const r of rows) {
      const ticker = String(r.ticker);
      if (seen.has(ticker)) continue;
      seen.add(ticker);
      out.push({
        ...this.mapBrokerIvRow(r),
        obsCount: countMap.get(ticker) ?? 1,
      });
    }
    return out;
  }

  listBrokerIvHistory(ticker: string, limit = 90): BrokerIvSnapshotRow[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM broker_iv_snapshots
         WHERE ticker = ?
         ORDER BY trade_date_ist DESC, expiry_date_ist ASC
         LIMIT ?`
      )
      .all(ticker.trim().toUpperCase(), Math.max(1, Math.min(365, limit))) as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapBrokerIvRow(r)).reverse();
  }

  countBrokerIvSnapshots(): { totalRows: number; uniqueTickers: number; latestDateIst: string | null } {
    const row = this.db
      .prepare(
        `SELECT COUNT(*) AS total_rows, COUNT(DISTINCT ticker) AS unique_tickers, MAX(trade_date_ist) AS latest_date
         FROM broker_iv_snapshots`
      )
      .get() as Record<string, unknown> | undefined;
    return {
      totalRows: Number(row?.total_rows ?? 0),
      uniqueTickers: Number(row?.unique_tickers ?? 0),
      latestDateIst: row?.latest_date ? String(row.latest_date) : null,
    };
  }

  getMissingSignalContracts(seriesId: string): MissingContractGroup[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM daily_option_signals
         WHERE series_id = ? AND status != 'EVALUATED'
         ORDER BY trade_date_ist ASC`
      )
      .all(seriesId)
      .map(mapSignalRow);

    const groups = new Map<string, MissingContractGroup>();
    for (const r of rows) {
      const k = `${r.ticker}|${r.optionType}|${r.strike}|${r.expiryDateIst}`;
      const existing = groups.get(k);
      if (!existing) {
        groups.set(k, {
          contractKey: k,
          ticker: r.ticker,
          optionType: r.optionType,
          strike: r.strike,
          expiryDateIst: r.expiryDateIst,
          tradingSymbol: r.tradingSymbol ?? null,
          lotSize: r.lotSize ?? null,
          minDateIst: r.tradeDateIst,
          maxDateIst: r.tradeDateIst,
          daysCount: 1,
          signals: [r],
        });
      } else {
        if (r.tradeDateIst < existing.minDateIst) existing.minDateIst = r.tradeDateIst;
        if (r.tradeDateIst > existing.maxDateIst) existing.maxDateIst = r.tradeDateIst;
        existing.daysCount++;
        existing.signals.push(r);
      }
    }

    return Array.from(groups.values()).sort((a, b) => b.daysCount - a.daysCount);
  }

  getSeriesSignalDates(seriesId: string): Set<string> {
    const rows = this.db
      .prepare('SELECT DISTINCT trade_date_ist FROM daily_option_signals WHERE series_id = ?')
      .all(seriesId);
    return new Set(rows.map((r) => String(r.trade_date_ist)));
  }

  /**
   * Enforces exactly one canonical row per (trade_date_ist, ticker, orb_side) within a series.
   * Preference order: EVALUATED over NO_OPTION_DATA, latest second_close_time_ist, highest orb_stars, newest recorded_at_iso.
   */
  dedupeCanonicalSignals(seriesId: string): number {
    const dupGroups = this.db
      .prepare(
        `SELECT trade_date_ist, ticker, orb_side
         FROM daily_option_signals
         WHERE series_id = ?
         GROUP BY trade_date_ist, ticker, orb_side
         HAVING COUNT(*) > 1`
      )
      .all(seriesId);
    if (dupGroups.length === 0) return 0;

    let removed = 0;
    const touchedDates = new Set<string>();
    this.db.exec('BEGIN');
    try {
      const selStmt = this.db.prepare(
        `SELECT id, status, orb_stars, second_close_time_ist, recorded_at_iso
         FROM daily_option_signals
         WHERE series_id = ? AND trade_date_ist = ? AND ticker = ? AND orb_side = ?`
      );
      const delStmt = this.db.prepare('DELETE FROM daily_option_signals WHERE id = ?');

      for (const g of dupGroups) {
        const dt = String(g.trade_date_ist);
        const tk = String(g.ticker);
        const side = String(g.orb_side);
        const rows = selStmt.all(seriesId, dt, tk, side);
        if (rows.length <= 1) continue;

        rows.sort((a, b) => {
          const aEval = a.status === 'EVALUATED' ? 1 : 0;
          const bEval = b.status === 'EVALUATED' ? 1 : 0;
          if (aEval !== bEval) return bEval - aEval;
          const aStars = Number(a.orb_stars ?? 0);
          const bStars = Number(b.orb_stars ?? 0);
          if (aStars !== bStars) return bStars - aStars;
          const aRec = String(a.recorded_at_iso ?? '');
          const bRec = String(b.recorded_at_iso ?? '');
          if (aRec !== bRec) return bRec.localeCompare(aRec);
          return String(b.second_close_time_ist ?? '').localeCompare(String(a.second_close_time_ist ?? ''));
        });

        for (let i = 1; i < rows.length; i++) {
          delStmt.run(rows[i].id);
          removed++;
        }
        touchedDates.add(dt);
      }
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }

    for (const dt of touchedDates) {
      this.recomputeDailySummaryForDate(seriesId, dt);
    }
    return removed;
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
