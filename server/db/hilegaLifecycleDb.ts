import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  computeScaledExitMetrics,
  type HmLifecycleTrade,
  type LifecycleOptionRoll,
  type LifecyclePyramidAdd,
  type LifecycleSide,
  type LifecycleStatus,
  type LifecycleTimeframe,
  type OptionPriceStatus,
  type LifecycleExitReason,
} from '../engines/hilegaLifecycleEngine.ts';

const DEFAULT_DB_PATH = path.resolve(
  process.cwd(),
  'server',
  '.cache',
  'hm_signal_lifecycle.db'
);

let dbInstance: DatabaseSync | null = null;
let dbInstancePath: string | null = null;

export function getHmLifecycleDb(customPath?: string): DatabaseSync {
  const target = customPath || process.env.HM_LIFECYCLE_DB_PATH || DEFAULT_DB_PATH;
  if (dbInstance && dbInstancePath === target) {
    return dbInstance;
  }
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const db = new DatabaseSync(target);
  db.exec(`
    CREATE TABLE IF NOT EXISTS hm_lifecycle_trades (
      id TEXT PRIMARY KEY,
      ticker TEXT NOT NULL,
      sector TEXT NOT NULL,
      universe TEXT NOT NULL,
      timeframe TEXT NOT NULL,
      style TEXT NOT NULL,
      mode TEXT NOT NULL,
      gate_mode TEXT NOT NULL,
      side TEXT NOT NULL,
      status TEXT NOT NULL,
      entry_signal TEXT NOT NULL,
      entry_stars INTEGER NOT NULL DEFAULT 0,
      entry_date_ist TEXT NOT NULL,
      entry_time_ist TEXT NOT NULL,
      entry_timestamp_ms INTEGER NOT NULL,
      entry_spot_price REAL NOT NULL,
      current_spot_price REAL NOT NULL,
      spot_mfe_pct REAL NOT NULL DEFAULT 0,
      spot_mae_pct REAL NOT NULL DEFAULT 0,
      bars_held INTEGER NOT NULL DEFAULT 0,
      last_bar_timestamp_ms INTEGER NOT NULL,
      add_count INTEGER NOT NULL DEFAULT 0,
      pyramid_adds_json TEXT NOT NULL DEFAULT '[]',
      exit_signal TEXT,
      exit_reason TEXT,
      exit_date_ist TEXT,
      exit_time_ist TEXT,
      exit_timestamp_ms INTEGER,
      exit_spot_price REAL,
      spot_exit_pct REAL,
      flipped_to_trade_id TEXT,
      flipped_from_trade_id TEXT,
      is_fno INTEGER NOT NULL DEFAULT 0,
      option_type TEXT,
      strike REAL,
      expiry TEXT,
      trading_symbol TEXT,
      entry_option_price REAL,
      current_option_price REAL,
      exit_option_price REAL,
      option_price_status TEXT NOT NULL DEFAULT 'N_A',
      option_quote_reason TEXT,
      option_data_source TEXT,
      target_1_pct REAL NOT NULL,
      target_2_pct REAL NOT NULL,
      target_3_pct REAL NOT NULL,
      t1_hit INTEGER NOT NULL DEFAULT 0,
      t2_hit INTEGER NOT NULL DEFAULT 0,
      t3_hit INTEGER NOT NULL DEFAULT 0,
      t1_hit_at_iso TEXT,
      t2_hit_at_iso TEXT,
      t3_hit_at_iso TEXT,
      t1_hit_date_ist TEXT,
      t1_hit_time_ist TEXT,
      t2_hit_date_ist TEXT,
      t2_hit_time_ist TEXT,
      t3_hit_date_ist TEXT,
      t3_hit_time_ist TEXT,
      peak_option_price REAL,
      peak_option_gain_pct REAL,
      peak_option_at_date_ist TEXT,
      peak_option_at_time_ist TEXT,
      peak_option_at_timestamp_ms INTEGER,
      option_current_gain_pct REAL,
      option_exit_gain_pct REAL,
      scaled_exits_count INTEGER NOT NULL DEFAULT 0,
      realized_scale_out_pct REAL,
      scaled_option_pnl_pct REAL,
      peak_before_exit_gain_pct REAL,
      roll_count INTEGER NOT NULL DEFAULT 0,
      realized_roll_pnl_pct REAL NOT NULL DEFAULT 0,
      roll_history_json TEXT NOT NULL DEFAULT '[]',
      vgm_score_at_entry INTEGER,
      vgm_grade_at_entry TEXT,
      rrg_quadrant_at_entry TEXT,
      intel_alignment_at_entry TEXT,
      intel_score_at_entry INTEGER,
      conviction_tier TEXT,
      oi_buildup_at_entry TEXT,
      oi_change_pct_at_entry REAL,
      pcr_at_entry REAL,
      altron_confluence INTEGER,
      intel_source TEXT,
      updated_at_iso TEXT NOT NULL
    );

    CREATE UNIQUE INDEX IF NOT EXISTS idx_hm_lifecycle_open_unique
      ON hm_lifecycle_trades(ticker, timeframe)
      WHERE status = 'OPEN';

    CREATE INDEX IF NOT EXISTS idx_hm_lifecycle_tf_status
      ON hm_lifecycle_trades(timeframe, status, entry_timestamp_ms DESC);
  `);

  // Idempotent column migrations for existing databases
  const existingCols = new Set(
    (
      db.prepare('PRAGMA table_info(hm_lifecycle_trades)').all() as Array<{
        name: string;
      }>
    ).map((c) => c.name)
  );
  const migrations: Array<[string, string]> = [
    ['option_quote_reason', 'TEXT'],
    ['t1_hit_date_ist', 'TEXT'],
    ['t1_hit_time_ist', 'TEXT'],
    ['t2_hit_date_ist', 'TEXT'],
    ['t2_hit_time_ist', 'TEXT'],
    ['t3_hit_date_ist', 'TEXT'],
    ['t3_hit_time_ist', 'TEXT'],
    ['peak_option_at_date_ist', 'TEXT'],
    ['peak_option_at_time_ist', 'TEXT'],
    ['peak_option_at_timestamp_ms', 'INTEGER'],
    ['scaled_exits_count', 'INTEGER NOT NULL DEFAULT 0'],
    ['realized_scale_out_pct', 'REAL'],
    ['scaled_option_pnl_pct', 'REAL'],
    ['peak_before_exit_gain_pct', 'REAL'],
    ['vgm_score_at_entry', 'INTEGER'],
    ['vgm_grade_at_entry', 'TEXT'],
    ['rrg_quadrant_at_entry', 'TEXT'],
    ['intel_alignment_at_entry', 'TEXT'],
    ['intel_score_at_entry', 'INTEGER'],
    ['conviction_tier', 'TEXT'],
    ['oi_buildup_at_entry', 'TEXT'],
    ['oi_change_pct_at_entry', 'REAL'],
    ['pcr_at_entry', 'REAL'],
    ['altron_confluence', 'INTEGER'],
    ['intel_source', 'TEXT'],
  ];
  for (const [col, def] of migrations) {
    if (!existingCols.has(col)) {
      db.exec(`ALTER TABLE hm_lifecycle_trades ADD COLUMN ${col} ${def}`);
    }
  }

  dbInstance = db;
  dbInstancePath = target;
  return db;
}

export function resetHmLifecycleDbForTests(): void {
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

function safeJsonParse<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string' || !raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function rowToTrade(r: Record<string, unknown>): HmLifecycleTrade {
  const trade: HmLifecycleTrade = {
    id: String(r.id),
    ticker: String(r.ticker),
    sector: String(r.sector),
    universe: String(r.universe),
    timeframe: String(r.timeframe) as LifecycleTimeframe,
    style: String(r.style),
    mode: String(r.mode),
    gateMode: String(r.gate_mode),
    side: String(r.side) as LifecycleSide,
    status: String(r.status) as LifecycleStatus,
    entrySignal: String(r.entry_signal),
    entryStars: Number(r.entry_stars ?? 0),
    entryDateIst: String(r.entry_date_ist),
    entryTimeIst: String(r.entry_time_ist),
    entryTimestampMs: Number(r.entry_timestamp_ms),
    entrySpotPrice: Number(r.entry_spot_price),
    currentSpotPrice: Number(r.current_spot_price),
    spotMfePct: Number(r.spot_mfe_pct ?? 0),
    spotMaePct: Number(r.spot_mae_pct ?? 0),
    barsHeld: Number(r.bars_held ?? 0),
    lastBarTimestampMs: Number(r.last_bar_timestamp_ms),
    addCount: Number(r.add_count ?? 0),
    pyramidAdds: safeJsonParse<LifecyclePyramidAdd[]>(r.pyramid_adds_json, []),
    exitSignal: r.exit_signal ? String(r.exit_signal) : null,
    exitReason: r.exit_reason ? (String(r.exit_reason) as LifecycleExitReason) : null,
    exitDateIst: r.exit_date_ist ? String(r.exit_date_ist) : null,
    exitTimeIst: r.exit_time_ist ? String(r.exit_time_ist) : null,
    exitTimestampMs: r.exit_timestamp_ms !== null && r.exit_timestamp_ms !== undefined ? Number(r.exit_timestamp_ms) : null,
    exitSpotPrice: r.exit_spot_price !== null && r.exit_spot_price !== undefined ? Number(r.exit_spot_price) : null,
    spotExitPct: r.spot_exit_pct !== null && r.spot_exit_pct !== undefined ? Number(r.spot_exit_pct) : null,
    flippedToTradeId: r.flipped_to_trade_id ? String(r.flipped_to_trade_id) : null,
    flippedFromTradeId: r.flipped_from_trade_id ? String(r.flipped_from_trade_id) : null,
    isFno: Number(r.is_fno) === 1,
    optionType: r.option_type ? (String(r.option_type) as 'CE' | 'PE') : null,
    strike: r.strike !== null && r.strike !== undefined ? Number(r.strike) : null,
    expiry: r.expiry ? String(r.expiry) : null,
    tradingSymbol: r.trading_symbol ? String(r.trading_symbol) : null,
    entryOptionPrice: r.entry_option_price !== null && r.entry_option_price !== undefined ? Number(r.entry_option_price) : null,
    currentOptionPrice: r.current_option_price !== null && r.current_option_price !== undefined ? Number(r.current_option_price) : null,
    exitOptionPrice: r.exit_option_price !== null && r.exit_option_price !== undefined ? Number(r.exit_option_price) : null,
    optionPriceStatus: String(r.option_price_status ?? 'N_A') as OptionPriceStatus,
    optionQuoteReason: r.option_quote_reason ? String(r.option_quote_reason) : null,
    optionDataSource: r.option_data_source ? String(r.option_data_source) : null,
    target1Pct: Number(r.target_1_pct),
    target2Pct: Number(r.target_2_pct),
    target3Pct: Number(r.target_3_pct),
    t1Hit: Number(r.t1_hit) === 1,
    t2Hit: Number(r.t2_hit) === 1,
    t3Hit: Number(r.t3_hit) === 1,
    t1HitAtIso: r.t1_hit_at_iso ? String(r.t1_hit_at_iso) : null,
    t2HitAtIso: r.t2_hit_at_iso ? String(r.t2_hit_at_iso) : null,
    t3HitAtIso: r.t3_hit_at_iso ? String(r.t3_hit_at_iso) : null,
    t1HitDateIst: r.t1_hit_date_ist ? String(r.t1_hit_date_ist) : null,
    t1HitTimeIst: r.t1_hit_time_ist ? String(r.t1_hit_time_ist) : null,
    t2HitDateIst: r.t2_hit_date_ist ? String(r.t2_hit_date_ist) : null,
    t2HitTimeIst: r.t2_hit_time_ist ? String(r.t2_hit_time_ist) : null,
    t3HitDateIst: r.t3_hit_date_ist ? String(r.t3_hit_date_ist) : null,
    t3HitTimeIst: r.t3_hit_time_ist ? String(r.t3_hit_time_ist) : null,
    peakOptionPrice: r.peak_option_price !== null && r.peak_option_price !== undefined ? Number(r.peak_option_price) : null,
    peakOptionGainPct: r.peak_option_gain_pct !== null && r.peak_option_gain_pct !== undefined ? Number(r.peak_option_gain_pct) : null,
    peakOptionAtDateIst: r.peak_option_at_date_ist ? String(r.peak_option_at_date_ist) : null,
    peakOptionAtTimeIst: r.peak_option_at_time_ist ? String(r.peak_option_at_time_ist) : null,
    peakOptionAtTimestampMs:
      r.peak_option_at_timestamp_ms !== null && r.peak_option_at_timestamp_ms !== undefined
        ? Number(r.peak_option_at_timestamp_ms)
        : null,
    optionCurrentGainPct: r.option_current_gain_pct !== null && r.option_current_gain_pct !== undefined ? Number(r.option_current_gain_pct) : null,
    optionExitGainPct: r.option_exit_gain_pct !== null && r.option_exit_gain_pct !== undefined ? Number(r.option_exit_gain_pct) : null,
    scaledExitsCount: Number(r.scaled_exits_count ?? 0),
    realizedScaleOutPct: r.realized_scale_out_pct !== null && r.realized_scale_out_pct !== undefined ? Number(r.realized_scale_out_pct) : null,
    scaledOptionPnlPct: r.scaled_option_pnl_pct !== null && r.scaled_option_pnl_pct !== undefined ? Number(r.scaled_option_pnl_pct) : null,
    peakBeforeExitGainPct: r.peak_before_exit_gain_pct !== null && r.peak_before_exit_gain_pct !== undefined ? Number(r.peak_before_exit_gain_pct) : null,
    rollCount: Number(r.roll_count ?? 0),
    realizedRollPnlPct: Number(r.realized_roll_pnl_pct ?? 0),
    rollHistory: safeJsonParse<LifecycleOptionRoll[]>(r.roll_history_json, []),
    vgmScoreAtEntry:
      r.vgm_score_at_entry !== null && r.vgm_score_at_entry !== undefined
        ? Number(r.vgm_score_at_entry)
        : null,
    vgmGradeAtEntry: r.vgm_grade_at_entry ? String(r.vgm_grade_at_entry) : null,
    rrgQuadrantAtEntry: r.rrg_quadrant_at_entry ? String(r.rrg_quadrant_at_entry) : null,
    intelAlignmentAtEntry: r.intel_alignment_at_entry ? String(r.intel_alignment_at_entry) : null,
    intelScoreAtEntry:
      r.intel_score_at_entry !== null && r.intel_score_at_entry !== undefined
        ? Number(r.intel_score_at_entry)
        : null,
    convictionTierAtEntry: r.conviction_tier ? String(r.conviction_tier) : null,
    oiBuildupAtEntry: r.oi_buildup_at_entry ? String(r.oi_buildup_at_entry) : null,
    oiChangePctAtEntry:
      r.oi_change_pct_at_entry !== null && r.oi_change_pct_at_entry !== undefined
        ? Number(r.oi_change_pct_at_entry)
        : null,
    pcrAtEntry:
      r.pcr_at_entry !== null && r.pcr_at_entry !== undefined
        ? Number(r.pcr_at_entry)
        : null,
    altronConfluenceAtEntry:
      r.altron_confluence !== null && r.altron_confluence !== undefined
        ? Boolean(r.altron_confluence)
        : null,
    intelSource:
      r.intel_source === 'ENTRY_SNAPSHOT' || r.intel_source === 'BACKFILLED_CURRENT'
        ? r.intel_source
        : null,
    updatedAtIso: String(r.updated_at_iso),
  };
  const scaled = computeScaledExitMetrics(trade);
  return {
    ...trade,
    scaledExitsCount: scaled.scaledExitsCount,
    remainingThirds: scaled.remainingThirds,
    realizedScaleOutPct: scaled.realizedScaleOutPct,
    scaledOptionPnlPct: scaled.scaledOptionPnlPct,
  };
}

export function upsertHmLifecycleTrade(
  t: HmLifecycleTrade,
  customPath?: string,
  opts?: { preserveLiveOption?: boolean }
): void {
  const db = getHmLifecycleDb(customPath);
  const keepLive = opts?.preserveLiveOption === true;
  const optCol = (col: string) =>
    keepLive
      ? `CASE WHEN hm_lifecycle_trades.option_price_status = 'LIVE' AND COALESCE(hm_lifecycle_trades.entry_option_price, 0) > 0 AND excluded.option_price_status != 'LIVE' THEN hm_lifecycle_trades.${col} ELSE excluded.${col} END`
      : `excluded.${col}`;
  const stmt = db.prepare(`
    INSERT INTO hm_lifecycle_trades (
      id, ticker, sector, universe, timeframe, style, mode, gate_mode, side, status,
      entry_signal, entry_stars, entry_date_ist, entry_time_ist, entry_timestamp_ms,
      entry_spot_price, current_spot_price, spot_mfe_pct, spot_mae_pct, bars_held,
      last_bar_timestamp_ms, add_count, pyramid_adds_json,
      exit_signal, exit_reason, exit_date_ist, exit_time_ist, exit_timestamp_ms,
      exit_spot_price, spot_exit_pct, flipped_to_trade_id, flipped_from_trade_id,
      is_fno, option_type, strike, expiry, trading_symbol,
      entry_option_price, current_option_price, exit_option_price,
      option_price_status, option_quote_reason, option_data_source,
      target_1_pct, target_2_pct, target_3_pct,
      t1_hit, t2_hit, t3_hit, t1_hit_at_iso, t2_hit_at_iso, t3_hit_at_iso,
      t1_hit_date_ist, t1_hit_time_ist, t2_hit_date_ist, t2_hit_time_ist, t3_hit_date_ist, t3_hit_time_ist,
      peak_option_price, peak_option_gain_pct,
      peak_option_at_date_ist, peak_option_at_time_ist, peak_option_at_timestamp_ms,
      option_current_gain_pct, option_exit_gain_pct,
      scaled_exits_count, realized_scale_out_pct, scaled_option_pnl_pct, peak_before_exit_gain_pct,
      roll_count, realized_roll_pnl_pct, roll_history_json,
      vgm_score_at_entry, vgm_grade_at_entry, rrg_quadrant_at_entry,
      intel_alignment_at_entry, intel_score_at_entry,
      conviction_tier, oi_buildup_at_entry, oi_change_pct_at_entry,
      pcr_at_entry, altron_confluence, intel_source,
      updated_at_iso
    ) VALUES (
      ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
      ?, ?, ?, ?, ?,
      ?, ?, ?, ?, ?,
      ?, ?, ?,
      ?, ?, ?, ?, ?,
      ?, ?, ?, ?,
      ?, ?, ?, ?, ?,
      ?, ?, ?,
      ?, ?, ?,
      ?, ?, ?,
      ?, ?, ?, ?, ?, ?,
      ?, ?, ?, ?, ?, ?,
      ?, ?, ?, ?, ?,
      ?, ?,
      ?, ?, ?, ?,
      ?, ?, ?,
      ?, ?, ?, ?, ?,
      ?, ?, ?, ?, ?, ?,
      ?
    )
    ON CONFLICT(id) DO UPDATE SET
      status = excluded.status,
      current_spot_price = excluded.current_spot_price,
      spot_mfe_pct = excluded.spot_mfe_pct,
      spot_mae_pct = excluded.spot_mae_pct,
      bars_held = excluded.bars_held,
      last_bar_timestamp_ms = excluded.last_bar_timestamp_ms,
      add_count = excluded.add_count,
      pyramid_adds_json = excluded.pyramid_adds_json,
      exit_signal = excluded.exit_signal,
      exit_reason = excluded.exit_reason,
      exit_date_ist = excluded.exit_date_ist,
      exit_time_ist = excluded.exit_time_ist,
      exit_timestamp_ms = excluded.exit_timestamp_ms,
      exit_spot_price = excluded.exit_spot_price,
      spot_exit_pct = excluded.spot_exit_pct,
      flipped_to_trade_id = excluded.flipped_to_trade_id,
      flipped_from_trade_id = excluded.flipped_from_trade_id,
      strike = ${optCol('strike')},
      expiry = ${optCol('expiry')},
      trading_symbol = ${optCol('trading_symbol')},
      entry_option_price = ${optCol('entry_option_price')},
      current_option_price = ${optCol('current_option_price')},
      exit_option_price = ${optCol('exit_option_price')},
      option_price_status = ${optCol('option_price_status')},
      option_quote_reason = ${optCol('option_quote_reason')},
      option_data_source = ${optCol('option_data_source')},
      t1_hit = ${optCol('t1_hit')},
      t2_hit = ${optCol('t2_hit')},
      t3_hit = ${optCol('t3_hit')},
      t1_hit_at_iso = ${optCol('t1_hit_at_iso')},
      t2_hit_at_iso = ${optCol('t2_hit_at_iso')},
      t3_hit_at_iso = ${optCol('t3_hit_at_iso')},
      t1_hit_date_ist = ${optCol('t1_hit_date_ist')},
      t1_hit_time_ist = ${optCol('t1_hit_time_ist')},
      t2_hit_date_ist = ${optCol('t2_hit_date_ist')},
      t2_hit_time_ist = ${optCol('t2_hit_time_ist')},
      t3_hit_date_ist = ${optCol('t3_hit_date_ist')},
      t3_hit_time_ist = ${optCol('t3_hit_time_ist')},
      peak_option_price = ${optCol('peak_option_price')},
      peak_option_gain_pct = ${optCol('peak_option_gain_pct')},
      peak_option_at_date_ist = ${optCol('peak_option_at_date_ist')},
      peak_option_at_time_ist = ${optCol('peak_option_at_time_ist')},
      peak_option_at_timestamp_ms = ${optCol('peak_option_at_timestamp_ms')},
      option_current_gain_pct = ${optCol('option_current_gain_pct')},
      option_exit_gain_pct = ${optCol('option_exit_gain_pct')},
      scaled_exits_count = ${optCol('scaled_exits_count')},
      realized_scale_out_pct = ${optCol('realized_scale_out_pct')},
      scaled_option_pnl_pct = ${optCol('scaled_option_pnl_pct')},
      peak_before_exit_gain_pct = ${optCol('peak_before_exit_gain_pct')},
      roll_count = ${optCol('roll_count')},
      realized_roll_pnl_pct = ${optCol('realized_roll_pnl_pct')},
      roll_history_json = ${optCol('roll_history_json')},
      vgm_score_at_entry = COALESCE(hm_lifecycle_trades.vgm_score_at_entry, excluded.vgm_score_at_entry),
      vgm_grade_at_entry = COALESCE(hm_lifecycle_trades.vgm_grade_at_entry, excluded.vgm_grade_at_entry),
      rrg_quadrant_at_entry = COALESCE(hm_lifecycle_trades.rrg_quadrant_at_entry, excluded.rrg_quadrant_at_entry),
      intel_alignment_at_entry = COALESCE(hm_lifecycle_trades.intel_alignment_at_entry, excluded.intel_alignment_at_entry),
      intel_score_at_entry = COALESCE(hm_lifecycle_trades.intel_score_at_entry, excluded.intel_score_at_entry),
      conviction_tier = COALESCE(hm_lifecycle_trades.conviction_tier, excluded.conviction_tier),
      oi_buildup_at_entry = COALESCE(hm_lifecycle_trades.oi_buildup_at_entry, excluded.oi_buildup_at_entry),
      oi_change_pct_at_entry = COALESCE(hm_lifecycle_trades.oi_change_pct_at_entry, excluded.oi_change_pct_at_entry),
      pcr_at_entry = COALESCE(hm_lifecycle_trades.pcr_at_entry, excluded.pcr_at_entry),
      altron_confluence = COALESCE(hm_lifecycle_trades.altron_confluence, excluded.altron_confluence),
      intel_source = COALESCE(hm_lifecycle_trades.intel_source, excluded.intel_source),
      updated_at_iso = excluded.updated_at_iso
  `);
  stmt.run(
    t.id,
    t.ticker,
    t.sector,
    t.universe,
    t.timeframe,
    t.style,
    t.mode,
    t.gateMode,
    t.side,
    t.status,
    t.entrySignal,
    t.entryStars,
    t.entryDateIst,
    t.entryTimeIst,
    t.entryTimestampMs,
    t.entrySpotPrice,
    t.currentSpotPrice,
    t.spotMfePct,
    t.spotMaePct,
    t.barsHeld,
    t.lastBarTimestampMs,
    t.addCount,
    JSON.stringify(t.pyramidAdds),
    t.exitSignal,
    t.exitReason,
    t.exitDateIst,
    t.exitTimeIst,
    t.exitTimestampMs,
    t.exitSpotPrice,
    t.spotExitPct,
    t.flippedToTradeId,
    t.flippedFromTradeId,
    t.isFno ? 1 : 0,
    t.optionType,
    t.strike,
    t.expiry,
    t.tradingSymbol,
    t.entryOptionPrice,
    t.currentOptionPrice,
    t.exitOptionPrice,
    t.optionPriceStatus,
    t.optionQuoteReason ?? null,
    t.optionDataSource,
    t.target1Pct,
    t.target2Pct,
    t.target3Pct,
    t.t1Hit ? 1 : 0,
    t.t2Hit ? 1 : 0,
    t.t3Hit ? 1 : 0,
    t.t1HitAtIso,
    t.t2HitAtIso,
    t.t3HitAtIso,
    t.t1HitDateIst ?? null,
    t.t1HitTimeIst ?? null,
    t.t2HitDateIst ?? null,
    t.t2HitTimeIst ?? null,
    t.t3HitDateIst ?? null,
    t.t3HitTimeIst ?? null,
    t.peakOptionPrice,
    t.peakOptionGainPct,
    t.peakOptionAtDateIst ?? null,
    t.peakOptionAtTimeIst ?? null,
    t.peakOptionAtTimestampMs ?? null,
    t.optionCurrentGainPct,
    t.optionExitGainPct,
    t.scaledExitsCount ?? 0,
    t.realizedScaleOutPct ?? null,
    t.scaledOptionPnlPct ?? null,
    t.peakBeforeExitGainPct ?? null,
    t.rollCount,
    t.realizedRollPnlPct,
    JSON.stringify(t.rollHistory),
    t.vgmScoreAtEntry ?? null,
    t.vgmGradeAtEntry ?? null,
    t.rrgQuadrantAtEntry ?? null,
    t.intelAlignmentAtEntry ?? null,
    t.intelScoreAtEntry ?? null,
    t.convictionTierAtEntry ?? null,
    t.oiBuildupAtEntry ?? null,
    t.oiChangePctAtEntry ?? null,
    t.pcrAtEntry ?? null,
    t.altronConfluenceAtEntry == null ? null : t.altronConfluenceAtEntry ? 1 : 0,
    t.intelSource ?? null,
    t.updatedAtIso
  );
}

export function getOpenHmLifecycleTrade(
  ticker: string,
  timeframe: LifecycleTimeframe,
  customPath?: string
): HmLifecycleTrade | null {
  const db = getHmLifecycleDb(customPath);
  const row = db
    .prepare(
      `SELECT * FROM hm_lifecycle_trades
       WHERE ticker = ? AND timeframe = ? AND status = 'OPEN'
       LIMIT 1`
    )
    .get(ticker.toUpperCase(), timeframe) as Record<string, unknown> | undefined;
  return row ? rowToTrade(row) : null;
}

export function listHmLifecycleTrades(
  filters?: {
    timeframe?: string;
    status?: string;
    fnoOnly?: boolean;
    side?: string;
    signal?: string;
    search?: string;
    minStars?: number;
    rrgQuadrant?: string;
    vgmGrade?: string;
    oiBuildup?: string;
    intelAlignment?: string;
    convictionTier?: string;
    altronConfluenceOnly?: boolean;
    limit?: number;
  },
  customPath?: string
): HmLifecycleTrade[] {
  const db = getHmLifecycleDb(customPath);
  const where: string[] = [];
  const args: Array<string | number> = [];
  if (filters?.timeframe && filters.timeframe !== 'ALL') {
    where.push('timeframe = ?');
    args.push(filters.timeframe);
  }
  if (filters?.status && filters.status !== 'ALL') {
    where.push('status = ?');
    args.push(filters.status);
  }
  if (filters?.fnoOnly) {
    where.push('is_fno = 1');
  }
  if (filters?.side && filters.side !== 'ALL') {
    where.push('side = ?');
    args.push(filters.side);
  }
  if (filters?.signal && filters.signal !== 'ALL') {
    where.push('UPPER(entry_signal) = ?');
    args.push(filters.signal.trim().toUpperCase());
  }
  if (filters?.minStars != null && filters.minStars > 0) {
    where.push('entry_stars >= ?');
    args.push(filters.minStars);
  }
  if (filters?.rrgQuadrant && filters.rrgQuadrant !== 'ALL') {
    where.push("UPPER(COALESCE(rrg_quadrant_at_entry, '')) = ?");
    args.push(filters.rrgQuadrant.trim().toUpperCase());
  }
  if (filters?.vgmGrade && filters.vgmGrade !== 'ALL') {
    where.push("UPPER(COALESCE(vgm_grade_at_entry, '')) = ?");
    args.push(filters.vgmGrade.trim().toUpperCase());
  }
  if (filters?.oiBuildup && filters.oiBuildup !== 'ALL') {
    where.push("UPPER(COALESCE(oi_buildup_at_entry, '')) = ?");
    args.push(filters.oiBuildup.trim().toUpperCase());
  }
  if (filters?.intelAlignment && filters.intelAlignment !== 'ALL') {
    if (filters.intelAlignment === 'NO_CONFLICT') {
      where.push("UPPER(COALESCE(intel_alignment_at_entry, '')) != 'CONFLICT'");
    } else {
      where.push("UPPER(COALESCE(intel_alignment_at_entry, '')) = ?");
      args.push(filters.intelAlignment.trim().toUpperCase());
    }
  }
  if (filters?.convictionTier && filters.convictionTier !== 'ALL') {
    if (filters.convictionTier === 'NO_CONFLICT') {
      where.push("UPPER(COALESCE(conviction_tier, '')) != 'CONFLICT'");
    } else {
      where.push("UPPER(COALESCE(conviction_tier, '')) = ?");
      args.push(filters.convictionTier.trim().toUpperCase());
    }
  }
  if (filters?.altronConfluenceOnly) {
    where.push('altron_confluence = 1');
  }
  if (filters?.search && filters.search.trim()) {
    const q = `%${filters.search.trim().toUpperCase()}%`;
    where.push("(UPPER(ticker) LIKE ? OR UPPER(sector) LIKE ? OR UPPER(COALESCE(trading_symbol, '')) LIKE ?)");
    args.push(q, q, q);
  }
  const lim = Math.max(1, Math.min(10000, filters?.limit ?? 500));
  const sql = `SELECT * FROM hm_lifecycle_trades ${
    where.length > 0 ? `WHERE ${where.join(' AND ')}` : ''
  } ORDER BY CASE WHEN status = 'OPEN' THEN 0 ELSE 1 END, entry_timestamp_ms DESC LIMIT ?`;
  args.push(lim);
  const rows = db.prepare(sql).all(...args) as Array<Record<string, unknown>>;
  return rows.map(rowToTrade);
}
