import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { getIstClockNow, IST_OFFSET_MS, NSE_TRADING_HOLIDAYS } from '../services/nseMarketClock.ts';

export type FuturesInterval = '15m' | '1h' | '1d';
export type FuturesSeriesRank = 'NEAR' | 'NEXT' | 'FAR';
export type FuturesBuildupTag =
  | 'LONG_BUILDUP'
  | 'SHORT_BUILDUP'
  | 'SHORT_COVERING'
  | 'LONG_UNWINDING'
  | 'NEUTRAL';
export type FuturesEngineScope = 'ORB_STRIKE' | 'MOMENTUM_FLOW' | 'EDGE_APEX';

export interface FuturesContractRow {
  contractKey: string; // UNDERLYING|YYYY-MM-DD
  underlying: string;
  expiryDateIst: string;
  seriesRank: FuturesSeriesRank;
  tradingSymbol: string;
  upstoxInstrumentKey: string | null;
  fyersSymbol: string | null;
  lotSize: number;
  tickSize: number;
  estMarginPct: number;
  isIndex: boolean;
  active: boolean;
  updatedAtIso: string;
}

export interface FuturesBarRow {
  contractKey: string;
  interval: FuturesInterval;
  tsMs: number;
  tradeDateIst: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  oi: number | null;
  spotClose: number | null;
  basisInr: number | null;
  basisPct: number | null;
  annualizedBasisPct: number | null;
  oiChangePct: number | null;
  buildupTag: FuturesBuildupTag;
  source: string;
}

export interface FuturesContinuousMetaRow {
  underlying: string;
  interval: FuturesInterval;
  activeExpiry: string;
  earliestTsMs: number;
  latestTsMs: number;
  lastSyncMs: number;
  barCount: number;
  source: string;
}

export interface FuturesDeltaPlan {
  mode: 'FULL' | 'DELTA' | 'SKIP';
  fromDate: string;
  toDate: string;
  reason: string;
}

export interface FuturesWarehouseStats {
  dbPath: string;
  dbSizeBytes: number;
  totalContracts: number;
  activeNearContracts: number;
  activeNextContracts: number;
  totalBars: number;
  byInterval: Record<FuturesInterval, { contractCount: number; barCount: number; latestDateIst: string | null }>;
  totalSignals: number;
  signalsByEngine: Record<string, { total: number; live: number; awaiting: number }>;
  oiCoveragePct: number;
  basisCoveragePct: number;
  updatedAtIso: string;
}

export function buildFuturesContractKey(underlying: string, expiryDateIst: string): string {
  return `${String(underlying).trim().toUpperCase()}|${String(expiryDateIst).trim()}`;
}

export const FUT_MAX_ABS_BASIS_PCT = 25;
export const FUT_MAX_STOCK_LOT_NOTIONAL_INR = 3_500_000;
export const FUT_MAX_PRICE_JUMP_RATIO = 1.8;

/**
 * Detects unadjusted pre-split / corporate-action outlier bars (e.g. BOSCHLTD 20:1 split
 * at ₹56,450 with post-split lot_size=500 -> ₹2.82 Cr notional, or TECHM 2:1 at +100% basis).
 * Notional check catches cases where BOTH spot and futures were unadjusted so basis looked flat.
 */
export function isCorruptedSplitBar(params: {
  close: number;
  basisPct?: number | null;
  lotSize?: number | null;
  isIndex?: boolean;
  latestValidClose?: number | null;
}): boolean {
  const { close, basisPct, lotSize, isIndex, latestValidClose } = params;
  if (!(typeof close === 'number' && Number.isFinite(close) && close > 0)) return true;
  if (typeof basisPct === 'number' && Number.isFinite(basisPct) && Math.abs(basisPct) > FUT_MAX_ABS_BASIS_PCT) {
    return true;
  }
  if (
    !isIndex &&
    typeof lotSize === 'number' &&
    Number.isFinite(lotSize) &&
    lotSize > 0 &&
    close * lotSize > FUT_MAX_STOCK_LOT_NOTIONAL_INR
  ) {
    return true;
  }
  if (typeof latestValidClose === 'number' && Number.isFinite(latestValidClose) && latestValidClose > 0) {
    const ratio = close > latestValidClose ? close / latestValidClose : latestValidClose / close;
    if (ratio > FUT_MAX_PRICE_JUMP_RATIO) return true;
  }
  return false;
}

export function classifyOiBuildup(
  priceChangePct: number | null | undefined,
  oiChangePct: number | null | undefined
): FuturesBuildupTag {
  if (
    typeof priceChangePct !== 'number' ||
    !Number.isFinite(priceChangePct) ||
    typeof oiChangePct !== 'number' ||
    !Number.isFinite(oiChangePct)
  ) {
    return 'NEUTRAL';
  }
  if (Math.abs(priceChangePct) < 0.01 && Math.abs(oiChangePct) < 0.01) return 'NEUTRAL';
  if (priceChangePct >= 0 && oiChangePct > 0) return 'LONG_BUILDUP';
  if (priceChangePct < 0 && oiChangePct > 0) return 'SHORT_BUILDUP';
  if (priceChangePct >= 0 && oiChangePct < 0) return 'SHORT_COVERING';
  if (priceChangePct < 0 && oiChangePct < 0) return 'LONG_UNWINDING';
  return 'NEUTRAL';
}

export function computeFuturesBasisMetrics(params: {
  futuresClose: number;
  spotClose: number | null | undefined;
  tradeDateIst: string;
  expiryDateIst: string;
}): {
  basisInr: number | null;
  basisPct: number | null;
  annualizedBasisPct: number | null;
} {
  const { futuresClose, spotClose, tradeDateIst, expiryDateIst } = params;
  if (
    !Number.isFinite(futuresClose) ||
    futuresClose <= 0 ||
    typeof spotClose !== 'number' ||
    !Number.isFinite(spotClose) ||
    spotClose <= 0
  ) {
    return { basisInr: null, basisPct: null, annualizedBasisPct: null };
  }
  const basisInr = Number((futuresClose - spotClose).toFixed(2));
  const basisPct = Number((((futuresClose - spotClose) / spotClose) * 100).toFixed(3));
  const d0 = Date.parse(`${tradeDateIst}T00:00:00Z`);
  const d1 = Date.parse(`${expiryDateIst}T00:00:00Z`);
  const dte = Number.isFinite(d0) && Number.isFinite(d1) ? Math.max(1, Math.round((d1 - d0) / 86_400_000)) : null;
  const annualizedBasisPct = dte !== null ? Number(((basisPct * 365) / dte).toFixed(2)) : null;
  return { basisInr, basisPct, annualizedBasisPct };
}

export function computeFuturesDeltaPlan(params: {
  latestTsMs: number | null;
  earliestTsMs: number | null;
  requestedFromDate: string;
  requestedToDate: string;
  interval: FuturesInterval;
  lastSyncMs?: number | null;
  nowMs?: number;
}): FuturesDeltaPlan {
  const {
    latestTsMs,
    earliestTsMs,
    requestedFromDate,
    requestedToDate,
    interval,
    lastSyncMs,
    nowMs = Date.now(),
  } = params;

  if (!latestTsMs || latestTsMs <= 0 || !earliestTsMs || earliestTsMs <= 0) {
    return {
      mode: 'FULL',
      fromDate: requestedFromDate,
      toDate: requestedToDate,
      reason: 'No cached futures bars yet',
    };
  }

  const earliestDate = new Date(earliestTsMs + IST_OFFSET_MS).toISOString().slice(0, 10);
  const latestDate = new Date(latestTsMs + IST_OFFSET_MS).toISOString().slice(0, 10);

  // If caller wants older history than we have cached, fetch from requestedFromDate
  if (requestedFromDate < earliestDate) {
    return {
      mode: 'FULL',
      fromDate: requestedFromDate,
      toDate: requestedToDate,
      reason: `Backfilling older range (${requestedFromDate} < ${earliestDate})`,
    };
  }

  const isTradingDay = (dateIso: string): boolean => {
    const dt = new Date(`${dateIso}T00:00:00Z`);
    const dow = dt.getUTCDay();
    if (dow === 0 || dow === 6) return false;
    return !NSE_TRADING_HOLIDAYS.has(dateIso);
  };
  let lastExpectedTradingDay = requestedToDate;
  for (let i = 0; i < 10 && !isTradingDay(lastExpectedTradingDay); i++) {
    const prevMs = Date.parse(`${lastExpectedTradingDay}T00:00:00Z`) - 86_400_000;
    lastExpectedTradingDay = new Date(prevMs).toISOString().slice(0, 10);
  }

  const freshWindowMs = interval === '1d' ? 6 * 3_600_000 : 12 * 60_000;
  if (
    (latestDate >= requestedToDate ||
      (!isTradingDay(requestedToDate) && latestDate >= lastExpectedTradingDay)) &&
    lastSyncMs &&
    nowMs - lastSyncMs < (!isTradingDay(requestedToDate) ? 24 * 3_600_000 : freshWindowMs)
  ) {
    return {
      mode: 'SKIP',
      fromDate: latestDate,
      toDate: requestedToDate,
      reason: !isTradingDay(requestedToDate)
        ? `Holiday/weekend — already synced through ${lastExpectedTradingDay}`
        : 'Already synced recently',
    };
  }

  // Overlap by 1 trading day so basis/OI change & closing bar stay seamless
  const overlapMs = Math.max(Date.parse(`${requestedFromDate}T00:00:00Z`), Date.parse(`${latestDate}T00:00:00Z`) - 86_400_000);
  const deltaFrom = new Date(overlapMs).toISOString().slice(0, 10);
  return {
    mode: 'DELTA',
    fromDate: deltaFrom <= requestedToDate ? deltaFrom : requestedToDate,
    toDate: requestedToDate,
    reason: `Delta update from ${deltaFrom}`,
  };
}

const DEFAULT_FUTURES_DB_PATH = path.resolve(
  process.cwd(),
  'server',
  '.cache',
  'futures_warehouse.db'
);

let singleton: FuturesWarehouseDb | null = null;
let singletonPath: string | null = null;

export interface FuturesTradeSignalRow {
  id: string;
  engine: FuturesEngineScope;
  ticker: string;
  timeframe: string;
  side: 'LONG' | 'SHORT';
  contractKey: string | null;
  lotSize: number | null;
  entryDateIst: string;
  entryTimeIst: string;
  entryTsMs: number;
  entryFutPx: number | null;
  entrySpotPx: number | null;
  entryBasisPct: number | null;
  entryOi: number | null;
  entryOiChgPct: number | null;
  entryBuildupTag: FuturesBuildupTag | null;
  stopLossFut: number | null;
  exitDateIst: string | null;
  exitTimeIst: string | null;
  exitFutPx: number | null;
  exitReason: string | null;
  rawRetPct: number | null;
  marginRetPct: number | null;
  rupeePnlPerLot: number | null;
  chargesSlippageInr: number | null;
  netPnlPerLotInr: number | null;
  netMarginRetPct: number | null;
  mfePct: number | null;
  maePct: number | null;
  mfeInrPerLot: number | null;
  maeInrPerLot: number | null;
  rMultiple: number | null;
  hit1r: boolean;
  hit2r: boolean;
  hit3r: boolean;
  dteAtEntry: number | null;
  rolloverCount: number;
  qualityGrade: string | null;
  priceStatus: 'LIVE' | 'AWAITING_FUT_BARS' | 'OPEN_PENDING';
  quoteReason: string | null;
  updatedAtIso: string;
}

export class FuturesWarehouseDb {
  public readonly dbPath: string;
  private readonly db: DatabaseSync;

  constructor(customPath?: string) {
    this.dbPath = customPath || process.env.FUTURES_WAREHOUSE_DB_PATH || DEFAULT_FUTURES_DB_PATH;
    if (this.dbPath !== ':memory:') {
      fs.mkdirSync(path.dirname(this.dbPath), { recursive: true });
    }
    this.db = new DatabaseSync(this.dbPath);
    this.initSchema();
  }

  private initSchema(): void {
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      PRAGMA cache_size = -64000;
      PRAGMA temp_store = MEMORY;

      CREATE TABLE IF NOT EXISTS futures_contracts (
        contract_key TEXT PRIMARY KEY,
        underlying TEXT NOT NULL,
        expiry_date_ist TEXT NOT NULL,
        series_rank TEXT NOT NULL,
        trading_symbol TEXT NOT NULL,
        upstox_instrument_key TEXT,
        fyers_symbol TEXT,
        lot_size INTEGER NOT NULL DEFAULT 1,
        tick_size REAL NOT NULL DEFAULT 0.05,
        est_margin_pct REAL NOT NULL DEFAULT 20,
        is_index INTEGER NOT NULL DEFAULT 0,
        active INTEGER NOT NULL DEFAULT 1,
        updated_at_iso TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_fut_contracts_underlying
        ON futures_contracts(underlying, active, expiry_date_ist);

      CREATE TABLE IF NOT EXISTS futures_bars (
        contract_key TEXT NOT NULL,
        interval TEXT NOT NULL,
        ts_ms INTEGER NOT NULL,
        trade_date_ist TEXT NOT NULL,
        open REAL NOT NULL,
        high REAL NOT NULL,
        low REAL NOT NULL,
        close REAL NOT NULL,
        volume REAL NOT NULL DEFAULT 0,
        oi INTEGER,
        spot_close REAL,
        basis_inr REAL,
        basis_pct REAL,
        annualized_basis_pct REAL,
        oi_change_pct REAL,
        buildup_tag TEXT NOT NULL DEFAULT 'NEUTRAL',
        source TEXT NOT NULL,
        PRIMARY KEY (contract_key, interval, ts_ms)
      );

      CREATE INDEX IF NOT EXISTS idx_fut_bars_date
        ON futures_bars(interval, trade_date_ist);

      CREATE TABLE IF NOT EXISTS futures_continuous_meta (
        underlying TEXT NOT NULL,
        interval TEXT NOT NULL,
        active_expiry TEXT NOT NULL,
        earliest_ts_ms INTEGER NOT NULL,
        latest_ts_ms INTEGER NOT NULL,
        last_sync_ms INTEGER NOT NULL,
        bar_count INTEGER NOT NULL DEFAULT 0,
        source TEXT NOT NULL,
        PRIMARY KEY (underlying, interval)
      );

      CREATE TABLE IF NOT EXISTS futures_trade_signals (
        id TEXT PRIMARY KEY,
        engine TEXT NOT NULL,
        ticker TEXT NOT NULL,
        timeframe TEXT NOT NULL,
        side TEXT NOT NULL,
        contract_key TEXT,
        lot_size INTEGER,
        entry_date_ist TEXT NOT NULL,
        entry_time_ist TEXT NOT NULL,
        entry_ts_ms INTEGER NOT NULL,
        entry_fut_px REAL,
        entry_spot_px REAL,
        entry_basis_pct REAL,
        entry_oi INTEGER,
        entry_oi_chg_pct REAL,
        entry_buildup_tag TEXT,
        stop_loss_fut REAL,
        exit_date_ist TEXT,
        exit_time_ist TEXT,
        exit_fut_px REAL,
        exit_reason TEXT,
        raw_ret_pct REAL,
        margin_ret_pct REAL,
        rupee_pnl_per_lot REAL,
        charges_slippage_inr REAL,
        net_pnl_per_lot_inr REAL,
        net_margin_ret_pct REAL,
        mfe_pct REAL,
        mae_pct REAL,
        mfe_inr_per_lot REAL,
        mae_inr_per_lot REAL,
        r_multiple REAL,
        hit_1r INTEGER NOT NULL DEFAULT 0,
        hit_2r INTEGER NOT NULL DEFAULT 0,
        hit_3r INTEGER NOT NULL DEFAULT 0,
        dte_at_entry INTEGER,
        rollover_count INTEGER NOT NULL DEFAULT 0,
        quality_grade TEXT,
        price_status TEXT NOT NULL DEFAULT 'AWAITING_FUT_BARS',
        quote_reason TEXT,
        updated_at_iso TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_fut_signals_engine_tf
        ON futures_trade_signals(engine, timeframe, entry_date_ist DESC);

      CREATE TABLE IF NOT EXISTS futures_backfill_jobs (
        contract_key TEXT NOT NULL,
        interval TEXT NOT NULL,
        status TEXT NOT NULL,
        from_date_ist TEXT,
        to_date_ist TEXT,
        bars_written INTEGER NOT NULL DEFAULT 0,
        error_text TEXT,
        updated_at_iso TEXT NOT NULL,
        PRIMARY KEY (contract_key, interval)
      );
    `);
  }

  public close(): void {
    this.db.close();
  }

  public upsertContracts(contracts: FuturesContractRow[]): number {
    if (contracts.length === 0) return 0;
    const stmt = this.db.prepare(`
      INSERT INTO futures_contracts (
        contract_key, underlying, expiry_date_ist, series_rank, trading_symbol,
        upstox_instrument_key, fyers_symbol, lot_size, tick_size, est_margin_pct,
        is_index, active, updated_at_iso
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(contract_key) DO UPDATE SET
        series_rank = excluded.series_rank,
        trading_symbol = excluded.trading_symbol,
        upstox_instrument_key = COALESCE(excluded.upstox_instrument_key, futures_contracts.upstox_instrument_key),
        fyers_symbol = COALESCE(excluded.fyers_symbol, futures_contracts.fyers_symbol),
        lot_size = excluded.lot_size,
        tick_size = excluded.tick_size,
        est_margin_pct = excluded.est_margin_pct,
        is_index = excluded.is_index,
        active = excluded.active,
        updated_at_iso = excluded.updated_at_iso
    `);
    this.db.exec('BEGIN');
    try {
      for (const c of contracts) {
        stmt.run(
          c.contractKey,
          c.underlying.toUpperCase(),
          c.expiryDateIst,
          c.seriesRank,
          c.tradingSymbol,
          c.upstoxInstrumentKey ?? null,
          c.fyersSymbol ?? null,
          Math.max(1, Math.round(c.lotSize || 1)),
          Number.isFinite(c.tickSize) && c.tickSize > 0 ? c.tickSize : 0.05,
          Number.isFinite(c.estMarginPct) && c.estMarginPct > 0 ? c.estMarginPct : c.isIndex ? 12 : 20,
          c.isIndex ? 1 : 0,
          c.active ? 1 : 0,
          c.updatedAtIso
        );
      }
      this.db.exec('COMMIT');
      return contracts.length;
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  public deactivateExpiredContracts(todayIst = getIstClockNow().dateKey): number {
    const info = this.db
      .prepare('UPDATE futures_contracts SET active = 0 WHERE expiry_date_ist < ? AND active = 1')
      .run(todayIst);
    return Number(info.changes ?? 0);
  }

  public listContracts(params?: {
    activeOnly?: boolean;
    seriesRank?: FuturesSeriesRank | 'ALL';
    underlying?: string;
  }): FuturesContractRow[] {
    const clauses: string[] = [];
    const args: Array<string | number> = [];
    if (params?.activeOnly !== false) {
      clauses.push('active = 1');
    }
    if (params?.seriesRank && params.seriesRank !== 'ALL') {
      clauses.push('series_rank = ?');
      args.push(params.seriesRank);
    }
    if (params?.underlying) {
      clauses.push('underlying = ?');
      args.push(params.underlying.trim().toUpperCase());
    }
    const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const rows = this.db
      .prepare(`SELECT * FROM futures_contracts ${where} ORDER BY is_index DESC, underlying ASC, expiry_date_ist ASC`)
      .all(...args) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      contractKey: String(r.contract_key),
      underlying: String(r.underlying),
      expiryDateIst: String(r.expiry_date_ist),
      seriesRank: (String(r.series_rank) as FuturesSeriesRank) || 'NEAR',
      tradingSymbol: String(r.trading_symbol),
      upstoxInstrumentKey: r.upstox_instrument_key ? String(r.upstox_instrument_key) : null,
      fyersSymbol: r.fyers_symbol ? String(r.fyers_symbol) : null,
      lotSize: Number(r.lot_size ?? 1),
      tickSize: Number(r.tick_size ?? 0.05),
      estMarginPct: Number(r.est_margin_pct ?? 20),
      isIndex: Number(r.is_index ?? 0) === 1,
      active: Number(r.active ?? 0) === 1,
      updatedAtIso: String(r.updated_at_iso ?? ''),
    }));
  }

  /**
   * Merge-safe upsert: interval is part of the primary key so 15m/1h/1d never collide,
   * and incoming bars update only matching (contract_key, interval, ts_ms) rows without
   * wiping older historical dates.
   */
  public upsertBars(bars: FuturesBarRow[]): number {
    if (bars.length === 0) return 0;
    const stmt = this.db.prepare(`
      INSERT INTO futures_bars (
        contract_key, interval, ts_ms, trade_date_ist, open, high, low, close,
        volume, oi, spot_close, basis_inr, basis_pct, annualized_basis_pct,
        oi_change_pct, buildup_tag, source
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(contract_key, interval, ts_ms) DO UPDATE SET
        open = excluded.open,
        high = excluded.high,
        low = excluded.low,
        close = excluded.close,
        volume = CASE WHEN excluded.volume > 0 THEN excluded.volume ELSE futures_bars.volume END,
        oi = COALESCE(excluded.oi, futures_bars.oi),
        spot_close = COALESCE(excluded.spot_close, futures_bars.spot_close),
        basis_inr = COALESCE(excluded.basis_inr, futures_bars.basis_inr),
        basis_pct = COALESCE(excluded.basis_pct, futures_bars.basis_pct),
        annualized_basis_pct = COALESCE(excluded.annualized_basis_pct, futures_bars.annualized_basis_pct),
        oi_change_pct = COALESCE(excluded.oi_change_pct, futures_bars.oi_change_pct),
        buildup_tag = CASE WHEN excluded.buildup_tag != 'NEUTRAL' THEN excluded.buildup_tag ELSE futures_bars.buildup_tag END,
        source = excluded.source
    `);
    this.db.exec('BEGIN');
    try {
      for (const b of bars) {
        stmt.run(
          b.contractKey,
          b.interval,
          Math.round(b.tsMs),
          b.tradeDateIst,
          b.open,
          b.high,
          b.low,
          b.close,
          Math.max(0, b.volume || 0),
          b.oi !== null && b.oi !== undefined && Number.isFinite(b.oi) ? Math.round(b.oi) : null,
          b.spotClose ?? null,
          b.basisInr ?? null,
          b.basisPct ?? null,
          b.annualizedBasisPct ?? null,
          b.oiChangePct ?? null,
          b.buildupTag || 'NEUTRAL',
          b.source
        );
      }
      this.db.exec('COMMIT');
      return bars.length;
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  public getBars(params: {
    contractKey: string;
    interval: FuturesInterval;
    fromDateIst?: string;
    toDateIst?: string;
    limit?: number;
  }): FuturesBarRow[] {
    const clauses = ['contract_key = ?', 'interval = ?'];
    const args: Array<string | number> = [params.contractKey, params.interval];
    if (params.fromDateIst) {
      clauses.push('trade_date_ist >= ?');
      args.push(params.fromDateIst);
    }
    if (params.toDateIst) {
      clauses.push('trade_date_ist <= ?');
      args.push(params.toDateIst);
    }
    const lim = params.limit && params.limit > 0 ? `LIMIT ${Math.round(params.limit)}` : '';
    const rows = this.db
      .prepare(`SELECT * FROM futures_bars WHERE ${clauses.join(' AND ')} ORDER BY ts_ms ASC ${lim}`)
      .all(...args) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      contractKey: String(r.contract_key),
      interval: String(r.interval) as FuturesInterval,
      tsMs: Number(r.ts_ms),
      tradeDateIst: String(r.trade_date_ist),
      open: Number(r.open),
      high: Number(r.high),
      low: Number(r.low),
      close: Number(r.close),
      volume: Number(r.volume ?? 0),
      oi: r.oi !== null && r.oi !== undefined ? Number(r.oi) : null,
      spotClose: r.spot_close !== null && r.spot_close !== undefined ? Number(r.spot_close) : null,
      basisInr: r.basis_inr !== null && r.basis_inr !== undefined ? Number(r.basis_inr) : null,
      basisPct: r.basis_pct !== null && r.basis_pct !== undefined ? Number(r.basis_pct) : null,
      annualizedBasisPct:
        r.annualized_basis_pct !== null && r.annualized_basis_pct !== undefined
          ? Number(r.annualized_basis_pct)
          : null,
      oiChangePct:
        r.oi_change_pct !== null && r.oi_change_pct !== undefined ? Number(r.oi_change_pct) : null,
      buildupTag: (String(r.buildup_tag ?? 'NEUTRAL') as FuturesBuildupTag) || 'NEUTRAL',
      source: String(r.source ?? ''),
    }));
  }

  public getContinuousMeta(underlying: string, interval: FuturesInterval): FuturesContinuousMetaRow | null {
    const row = this.db
      .prepare('SELECT * FROM futures_continuous_meta WHERE underlying = ? AND interval = ?')
      .get(underlying.toUpperCase(), interval) as Record<string, unknown> | undefined;
    if (!row) return null;
    return {
      underlying: String(row.underlying),
      interval: String(row.interval) as FuturesInterval,
      activeExpiry: String(row.active_expiry),
      earliestTsMs: Number(row.earliest_ts_ms),
      latestTsMs: Number(row.latest_ts_ms),
      lastSyncMs: Number(row.last_sync_ms),
      barCount: Number(row.bar_count),
      source: String(row.source),
    };
  }

  public refreshContinuousMeta(contractKey: string, interval: FuturesInterval, source: string): void {
    const [underlying, activeExpiry] = contractKey.split('|');
    if (!underlying || !activeExpiry) return;
    const agg = this.db
      .prepare(
        `SELECT MIN(ts_ms) as minTs, MAX(ts_ms) as maxTs, COUNT(*) as cnt
         FROM futures_bars
         WHERE contract_key = ? AND interval = ?`
      )
      .get(contractKey, interval) as { minTs?: number; maxTs?: number; cnt?: number } | undefined;
    if (!agg?.cnt || !agg.minTs || !agg.maxTs) return;
    this.db
      .prepare(`
        INSERT INTO futures_continuous_meta (
          underlying, interval, active_expiry, earliest_ts_ms, latest_ts_ms, last_sync_ms, bar_count, source
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(underlying, interval) DO UPDATE SET
          active_expiry = excluded.active_expiry,
          earliest_ts_ms = excluded.earliest_ts_ms,
          latest_ts_ms = excluded.latest_ts_ms,
          last_sync_ms = excluded.last_sync_ms,
          bar_count = excluded.bar_count,
          source = excluded.source
      `)
      .run(underlying, interval, activeExpiry, agg.minTs, agg.maxTs, Date.now(), agg.cnt, source);
  }

  public upsertBackfillJob(params: {
    contractKey: string;
    interval: FuturesInterval;
    status: 'OK' | 'EMPTY' | 'RATE_LIMITED' | 'ERROR';
    fromDateIst?: string | null;
    toDateIst?: string | null;
    barsWritten?: number;
    errorText?: string | null;
  }): void {
    this.db
      .prepare(`
        INSERT INTO futures_backfill_jobs (
          contract_key, interval, status, from_date_ist, to_date_ist, bars_written, error_text, updated_at_iso
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(contract_key, interval) DO UPDATE SET
          status = excluded.status,
          from_date_ist = excluded.from_date_ist,
          to_date_ist = excluded.to_date_ist,
          bars_written = excluded.bars_written,
          error_text = excluded.error_text,
          updated_at_iso = excluded.updated_at_iso
      `)
      .run(
        params.contractKey,
        params.interval,
        params.status,
        params.fromDateIst ?? null,
        params.toDateIst ?? null,
        params.barsWritten ?? 0,
        params.errorText ?? null,
        new Date().toISOString()
      );
  }

  public upsertTradeSignals(signals: FuturesTradeSignalRow[]): number {
    if (signals.length === 0) return 0;
    const stmt = this.db.prepare(`
      INSERT INTO futures_trade_signals (
        id, engine, ticker, timeframe, side, contract_key, lot_size,
        entry_date_ist, entry_time_ist, entry_ts_ms,
        entry_fut_px, entry_spot_px, entry_basis_pct, entry_oi, entry_oi_chg_pct, entry_buildup_tag,
        stop_loss_fut, exit_date_ist, exit_time_ist, exit_fut_px, exit_reason,
        raw_ret_pct, margin_ret_pct, rupee_pnl_per_lot, charges_slippage_inr, net_pnl_per_lot_inr, net_margin_ret_pct,
        mfe_pct, mae_pct, mfe_inr_per_lot, mae_inr_per_lot, r_multiple,
        hit_1r, hit_2r, hit_3r, dte_at_entry, rollover_count, quality_grade,
        price_status, quote_reason, updated_at_iso
      ) VALUES (
        ?, ?, ?, ?, ?, ?, ?,
        ?, ?, ?,
        ?, ?, ?, ?, ?, ?,
        ?, ?, ?, ?, ?,
        ?, ?, ?, ?, ?, ?,
        ?, ?, ?, ?, ?,
        ?, ?, ?, ?, ?, ?,
        ?, ?, ?
      )
      ON CONFLICT(id) DO UPDATE SET
        contract_key = excluded.contract_key,
        lot_size = excluded.lot_size,
        entry_fut_px = excluded.entry_fut_px,
        entry_spot_px = excluded.entry_spot_px,
        entry_basis_pct = excluded.entry_basis_pct,
        entry_oi = excluded.entry_oi,
        entry_oi_chg_pct = excluded.entry_oi_chg_pct,
        entry_buildup_tag = excluded.entry_buildup_tag,
        stop_loss_fut = excluded.stop_loss_fut,
        exit_date_ist = excluded.exit_date_ist,
        exit_time_ist = excluded.exit_time_ist,
        exit_fut_px = excluded.exit_fut_px,
        exit_reason = excluded.exit_reason,
        raw_ret_pct = excluded.raw_ret_pct,
        margin_ret_pct = excluded.margin_ret_pct,
        rupee_pnl_per_lot = excluded.rupee_pnl_per_lot,
        charges_slippage_inr = excluded.charges_slippage_inr,
        net_pnl_per_lot_inr = excluded.net_pnl_per_lot_inr,
        net_margin_ret_pct = excluded.net_margin_ret_pct,
        mfe_pct = excluded.mfe_pct,
        mae_pct = excluded.mae_pct,
        mfe_inr_per_lot = excluded.mfe_inr_per_lot,
        mae_inr_per_lot = excluded.mae_inr_per_lot,
        r_multiple = excluded.r_multiple,
        hit_1r = excluded.hit_1r,
        hit_2r = excluded.hit_2r,
        hit_3r = excluded.hit_3r,
        dte_at_entry = excluded.dte_at_entry,
        rollover_count = excluded.rollover_count,
        quality_grade = excluded.quality_grade,
        price_status = excluded.price_status,
        quote_reason = excluded.quote_reason,
        updated_at_iso = excluded.updated_at_iso
    `);
    this.db.exec('BEGIN');
    try {
      for (const s of signals) {
        stmt.run(
          s.id,
          s.engine,
          s.ticker,
          s.timeframe,
          s.side,
          s.contractKey,
          s.lotSize,
          s.entryDateIst,
          s.entryTimeIst,
          Math.round(s.entryTsMs),
          s.entryFutPx,
          s.entrySpotPx,
          s.entryBasisPct,
          s.entryOi,
          s.entryOiChgPct,
          s.entryBuildupTag,
          s.stopLossFut,
          s.exitDateIst,
          s.exitTimeIst,
          s.exitFutPx,
          s.exitReason,
          s.rawRetPct,
          s.marginRetPct,
          s.rupeePnlPerLot,
          s.chargesSlippageInr,
          s.netPnlPerLotInr,
          s.netMarginRetPct,
          s.mfePct,
          s.maePct,
          s.mfeInrPerLot,
          s.maeInrPerLot,
          s.rMultiple,
          s.hit1r ? 1 : 0,
          s.hit2r ? 1 : 0,
          s.hit3r ? 1 : 0,
          s.dteAtEntry,
          s.rolloverCount,
          s.qualityGrade,
          s.priceStatus,
          s.quoteReason,
          s.updatedAtIso
        );
      }
      this.db.exec('COMMIT');
      return signals.length;
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  public listTradeSignals(params?: {
    engine?: FuturesEngineScope | 'ALL';
    timeframe?: string;
    status?: 'ALL' | 'LIVE' | 'AWAITING_FUT_BARS' | 'OPEN_PENDING';
    buildup?: string;
    search?: string;
    limit?: number;
  }): FuturesTradeSignalRow[] {
    const clauses: string[] = [];
    const args: Array<string | number> = [];
    if (params?.engine && params.engine !== 'ALL') {
      clauses.push('engine = ?');
      args.push(params.engine);
    }
    if (params?.timeframe && params.timeframe !== 'ALL') {
      clauses.push('timeframe = ?');
      args.push(params.timeframe);
    }
    if (params?.status && params.status !== 'ALL') {
      clauses.push('price_status = ?');
      args.push(params.status);
    }
    if (params?.buildup && params.buildup !== 'ALL') {
      clauses.push('entry_buildup_tag = ?');
      args.push(params.buildup);
    }
    if (params?.search && params.search.trim()) {
      clauses.push('ticker LIKE ?');
      args.push(`%${params.search.trim().toUpperCase()}%`);
    }
    const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const lim = Math.max(1, Math.min(20000, Number(params?.limit) || 1000));
    const rows = this.db
      .prepare(
        `SELECT * FROM futures_trade_signals ${where} ORDER BY CASE WHEN price_status = 'LIVE' THEN 0 WHEN price_status = 'OPEN_PENDING' THEN 1 ELSE 2 END, entry_ts_ms DESC LIMIT ?`
      )
      .all(...args, lim) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      engine: String(r.engine) as FuturesEngineScope,
      ticker: String(r.ticker),
      timeframe: String(r.timeframe),
      side: String(r.side) === 'SHORT' ? 'SHORT' : 'LONG',
      contractKey: r.contract_key ? String(r.contract_key) : null,
      lotSize: r.lot_size !== null && r.lot_size !== undefined ? Number(r.lot_size) : null,
      entryDateIst: String(r.entry_date_ist),
      entryTimeIst: String(r.entry_time_ist),
      entryTsMs: Number(r.entry_ts_ms),
      entryFutPx: r.entry_fut_px !== null && r.entry_fut_px !== undefined ? Number(r.entry_fut_px) : null,
      entrySpotPx: r.entry_spot_px !== null && r.entry_spot_px !== undefined ? Number(r.entry_spot_px) : null,
      entryBasisPct: r.entry_basis_pct !== null && r.entry_basis_pct !== undefined ? Number(r.entry_basis_pct) : null,
      entryOi: r.entry_oi !== null && r.entry_oi !== undefined ? Number(r.entry_oi) : null,
      entryOiChgPct: r.entry_oi_chg_pct !== null && r.entry_oi_chg_pct !== undefined ? Number(r.entry_oi_chg_pct) : null,
      entryBuildupTag: r.entry_buildup_tag ? (String(r.entry_buildup_tag) as FuturesBuildupTag) : null,
      stopLossFut: r.stop_loss_fut !== null && r.stop_loss_fut !== undefined ? Number(r.stop_loss_fut) : null,
      exitDateIst: r.exit_date_ist ? String(r.exit_date_ist) : null,
      exitTimeIst: r.exit_time_ist ? String(r.exit_time_ist) : null,
      exitFutPx: r.exit_fut_px !== null && r.exit_fut_px !== undefined ? Number(r.exit_fut_px) : null,
      exitReason: r.exit_reason ? String(r.exit_reason) : null,
      rawRetPct: r.raw_ret_pct !== null && r.raw_ret_pct !== undefined ? Number(r.raw_ret_pct) : null,
      marginRetPct: r.margin_ret_pct !== null && r.margin_ret_pct !== undefined ? Number(r.margin_ret_pct) : null,
      rupeePnlPerLot: r.rupee_pnl_per_lot !== null && r.rupee_pnl_per_lot !== undefined ? Number(r.rupee_pnl_per_lot) : null,
      chargesSlippageInr:
        r.charges_slippage_inr !== null && r.charges_slippage_inr !== undefined
          ? Number(r.charges_slippage_inr)
          : null,
      netPnlPerLotInr:
        r.net_pnl_per_lot_inr !== null && r.net_pnl_per_lot_inr !== undefined
          ? Number(r.net_pnl_per_lot_inr)
          : null,
      netMarginRetPct:
        r.net_margin_ret_pct !== null && r.net_margin_ret_pct !== undefined
          ? Number(r.net_margin_ret_pct)
          : null,
      mfePct: r.mfe_pct !== null && r.mfe_pct !== undefined ? Number(r.mfe_pct) : null,
      maePct: r.mae_pct !== null && r.mae_pct !== undefined ? Number(r.mae_pct) : null,
      mfeInrPerLot: r.mfe_inr_per_lot !== null && r.mfe_inr_per_lot !== undefined ? Number(r.mfe_inr_per_lot) : null,
      maeInrPerLot: r.mae_inr_per_lot !== null && r.mae_inr_per_lot !== undefined ? Number(r.mae_inr_per_lot) : null,
      rMultiple: r.r_multiple !== null && r.r_multiple !== undefined ? Number(r.r_multiple) : null,
      hit1r: Number(r.hit_1r ?? 0) === 1,
      hit2r: Number(r.hit_2r ?? 0) === 1,
      hit3r: Number(r.hit_3r ?? 0) === 1,
      dteAtEntry: r.dte_at_entry !== null && r.dte_at_entry !== undefined ? Number(r.dte_at_entry) : null,
      rolloverCount: Number(r.rollover_count ?? 0),
      qualityGrade: r.quality_grade ? String(r.quality_grade) : null,
      priceStatus:
        String(r.price_status) === 'LIVE'
          ? 'LIVE'
          : String(r.price_status) === 'OPEN_PENDING'
          ? 'OPEN_PENDING'
          : 'AWAITING_FUT_BARS',
      quoteReason: r.quote_reason ? String(r.quote_reason) : null,
      updatedAtIso: String(r.updated_at_iso ?? ''),
    }));
  }

  public deleteAllTradeSignals(): void {
    this.db.exec('DELETE FROM futures_trade_signals');
  }

  public getEarliestBarDateByInterval(): Record<FuturesInterval, string | null> {
    const out: Record<FuturesInterval, string | null> = { '15m': null, '1h': null, '1d': null };
    const rows = this.db
      .prepare('SELECT interval, MIN(trade_date_ist) AS min_d FROM futures_bars GROUP BY interval')
      .all() as Array<{ interval: string; min_d: string | null }>;
    for (const r of rows) {
      if (r.interval === '15m' || r.interval === '1h' || r.interval === '1d') {
        out[r.interval] = r.min_d ?? null;
      }
    }
    return out;
  }

  /**
   * Purges unadjusted pre-split / corporate-action outlier bars (e.g. BOSCHLTD ₹56k vs ₹2.8k,
   * TECHM ₹1.87k vs ₹887) using basis, lot notional, and latest-price continuity checks.
   * Recomputes earliest/latest metadata for touched contracts.
   */
  public purgeOutlierPreSplitBars(): {
    deletedBars: number;
    byContract: Record<string, number>;
  } {
    const contracts = this.listContracts({ activeOnly: false });
    const metaByKey = new Map<string, FuturesContractRow>();
    for (const c of contracts) metaByKey.set(c.contractKey, c);

    const latestRows = this.db
      .prepare(
        `SELECT contract_key, interval, close
         FROM futures_bars fb
         WHERE ts_ms = (
           SELECT MAX(ts_ms) FROM futures_bars sub
           WHERE sub.contract_key = fb.contract_key AND sub.interval = fb.interval
         )`
      )
      .all() as Array<{ contract_key: string; interval: string; close: number }>;
    const latestCloseMap = new Map<string, number>();
    for (const lr of latestRows) {
      latestCloseMap.set(`${lr.contract_key}|${lr.interval}`, Number(lr.close));
    }

    const candidates = this.db
      .prepare(
        `SELECT contract_key, interval, ts_ms, close, basis_pct
         FROM futures_bars`
      )
      .all() as Array<{ contract_key: string; interval: string; ts_ms: number; close: number; basis_pct: number | null }>;

    const delStmt = this.db.prepare(
      'DELETE FROM futures_bars WHERE contract_key = ? AND interval = ? AND ts_ms = ?'
    );
    const byContract: Record<string, number> = {};
    let deletedBars = 0;

    this.db.exec('BEGIN');
    try {
      for (const r of candidates) {
        const meta = metaByKey.get(r.contract_key);
        const latestValidClose = latestCloseMap.get(`${r.contract_key}|${r.interval}`) ?? null;
        const bad = isCorruptedSplitBar({
          close: Number(r.close),
          basisPct: r.basis_pct !== null && r.basis_pct !== undefined ? Number(r.basis_pct) : null,
          lotSize: meta?.lotSize ?? null,
          isIndex: meta?.isIndex ?? false,
          latestValidClose,
        });
        if (bad) {
          delStmt.run(r.contract_key, r.interval, r.ts_ms);
          deletedBars++;
          byContract[r.contract_key] = (byContract[r.contract_key] ?? 0) + 1;
        }
      }
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }

    // Refresh continuous_meta for affected contracts
    for (const ck of Object.keys(byContract)) {
      const meta = metaByKey.get(ck);
      if (!meta) continue;
      for (const iv of ['15m', '1h', '1d'] as FuturesInterval[]) {
        this.refreshContinuousMeta(ck, iv, 'UPSTOX_LIVE');
      }
    }
    return { deletedBars, byContract };
  }

  /**
   * 0-API-call OI recovery for 1h bars: Upstox 60minute historical candles omit OI,
   * so this stamps the last valid 15m OI inside each [ts_ms, ts_ms + 3_600_000) window
   * and recomputes oi_change_pct + buildup_tag chronologically per contract.
   */
  public backfillHourlyOiFrom15m(): {
    contractsProcessed: number;
    hourlyBarsUpdated: number;
  } {
    const ckRows = this.db
      .prepare("SELECT DISTINCT contract_key FROM futures_bars WHERE interval = '1h'")
      .all() as Array<{ contract_key: string }>;
    const updStmt = this.db.prepare(
      'UPDATE futures_bars SET oi = ?, oi_change_pct = ?, buildup_tag = ? WHERE contract_key = ? AND interval = \'1h\' AND ts_ms = ?'
    );
    let hourlyBarsUpdated = 0;

    for (const { contract_key } of ckRows) {
      const bars15 = this.db
        .prepare(
          "SELECT ts_ms, oi FROM futures_bars WHERE contract_key = ? AND interval = '15m' AND oi IS NOT NULL AND oi > 0 ORDER BY ts_ms ASC"
        )
        .all(contract_key) as Array<{ ts_ms: number; oi: number }>;
      if (bars15.length === 0) continue;

      const bars1h = this.db
        .prepare(
          "SELECT ts_ms, close, oi FROM futures_bars WHERE contract_key = ? AND interval = '1h' ORDER BY ts_ms ASC"
        )
        .all(contract_key) as Array<{ ts_ms: number; close: number; oi: number | null }>;

      let j = 0;
      let prevClose: number | null = null;
      let prevOi: number | null = null;
      const updates: Array<[number, number | null, string, string, number]> = [];

      for (const h of bars1h) {
        const hStart = Number(h.ts_ms);
        const hEnd = hStart + 3_600_000;
        let matchedOi: number | null = h.oi !== null && h.oi !== undefined && Number(h.oi) > 0 ? Number(h.oi) : null;
        while (j < bars15.length && Number(bars15[j].ts_ms) < hStart) {
          j++;
        }
        let scan = j;
        let lastInHour: number | null = null;
        while (scan < bars15.length && Number(bars15[scan].ts_ms) < hEnd) {
          lastInHour = Number(bars15[scan].oi);
          scan++;
        }
        if (matchedOi === null && lastInHour !== null && lastInHour > 0) {
          matchedOi = Math.round(lastInHour);
        }
        const close = Number(h.close);
        const priceChgPct =
          prevClose !== null && prevClose > 0 ? ((close - prevClose) / prevClose) * 100 : null;
        const oiChangePct =
          prevOi !== null && prevOi > 0 && matchedOi !== null
            ? Number((((matchedOi - prevOi) / prevOi) * 100).toFixed(2))
            : null;
        const buildupTag = classifyOiBuildup(priceChgPct, oiChangePct);

        if (matchedOi !== null && (h.oi === null || Number(h.oi) === 0 || oiChangePct !== null)) {
          updates.push([matchedOi, oiChangePct, buildupTag, contract_key, hStart]);
        }

        prevClose = close;
        if (matchedOi !== null && matchedOi > 0) prevOi = matchedOi;
      }

      if (updates.length > 0) {
        this.db.exec('BEGIN');
        try {
          for (const u of updates) {
            updStmt.run(u[0], u[1], u[2], u[3], u[4]);
          }
          this.db.exec('COMMIT');
          hourlyBarsUpdated += updates.length;
        } catch (err) {
          this.db.exec('ROLLBACK');
          throw err;
        }
      }
    }

    return {
      contractsProcessed: ckRows.length,
      hourlyBarsUpdated,
    };
  }

  public getLatestBarForContract(contractKey: string, interval: FuturesInterval): FuturesBarRow | null {
    const row = this.db
      .prepare(
        `SELECT * FROM futures_bars
         WHERE contract_key = ? AND interval = ?
         ORDER BY ts_ms DESC
         LIMIT 1`
      )
      .get(contractKey, interval) as Record<string, unknown> | undefined;
    if (!row) return null;
    return {
      contractKey: String(row.contract_key),
      interval: String(row.interval) as FuturesInterval,
      tsMs: Number(row.ts_ms),
      tradeDateIst: String(row.trade_date_ist),
      open: Number(row.open),
      high: Number(row.high),
      low: Number(row.low),
      close: Number(row.close),
      volume: Number(row.volume ?? 0),
      oi: row.oi !== null && row.oi !== undefined ? Number(row.oi) : null,
      spotClose: row.spot_close !== null && row.spot_close !== undefined ? Number(row.spot_close) : null,
      basisInr: row.basis_inr !== null && row.basis_inr !== undefined ? Number(row.basis_inr) : null,
      basisPct: row.basis_pct !== null && row.basis_pct !== undefined ? Number(row.basis_pct) : null,
      annualizedBasisPct:
        row.annualized_basis_pct !== null && row.annualized_basis_pct !== undefined
          ? Number(row.annualized_basis_pct)
          : null,
      oiChangePct:
        row.oi_change_pct !== null && row.oi_change_pct !== undefined ? Number(row.oi_change_pct) : null,
      buildupTag: (String(row.buildup_tag ?? 'NEUTRAL') as FuturesBuildupTag) || 'NEUTRAL',
      source: String(row.source ?? ''),
    };
  }

  public getStats(): FuturesWarehouseStats {
    const cTot = Number((this.db.prepare('SELECT COUNT(*) as c FROM futures_contracts').get() as { c?: number })?.c ?? 0);
    const cNear = Number((this.db.prepare("SELECT COUNT(*) as c FROM futures_contracts WHERE active = 1 AND series_rank = 'NEAR'").get() as { c?: number })?.c ?? 0);
    const cNext = Number((this.db.prepare("SELECT COUNT(*) as c FROM futures_contracts WHERE active = 1 AND series_rank = 'NEXT'").get() as { c?: number })?.c ?? 0);

    const byInterval: FuturesWarehouseStats['byInterval'] = {
      '15m': { contractCount: 0, barCount: 0, latestDateIst: null },
      '1h': { contractCount: 0, barCount: 0, latestDateIst: null },
      '1d': { contractCount: 0, barCount: 0, latestDateIst: null },
    };
    let totalBars = 0;
    const barRows = this.db
      .prepare(
        `SELECT interval, COUNT(DISTINCT contract_key) as cc, COUNT(*) as bc, MAX(trade_date_ist) as md
         FROM futures_bars
         GROUP BY interval`
      )
      .all() as Array<{ interval: string; cc: number; bc: number; md: string | null }>;
    for (const r of barRows) {
      if (r.interval === '15m' || r.interval === '1h' || r.interval === '1d') {
        byInterval[r.interval] = {
          contractCount: Number(r.cc ?? 0),
          barCount: Number(r.bc ?? 0),
          latestDateIst: r.md ?? null,
        };
      }
      totalBars += Number(r.bc ?? 0);
    }

    const cov = this.db
      .prepare(
        `SELECT COUNT(*) as tot,
                SUM(CASE WHEN oi IS NOT NULL AND oi > 0 THEN 1 ELSE 0 END) as withOi,
                SUM(CASE WHEN basis_pct IS NOT NULL THEN 1 ELSE 0 END) as withBasis
         FROM futures_bars`
      )
      .get() as { tot?: number; withOi?: number; withBasis?: number } | undefined;
    const totCov = Number(cov?.tot ?? 0);
    const oiCoveragePct = totCov > 0 ? Number(((Number(cov?.withOi ?? 0) / totCov) * 100).toFixed(1)) : 0;
    const basisCoveragePct = totCov > 0 ? Number(((Number(cov?.withBasis ?? 0) / totCov) * 100).toFixed(1)) : 0;

    const sigRows = this.db
      .prepare(
        `SELECT engine, COUNT(*) as tot,
                SUM(CASE WHEN price_status = 'LIVE' THEN 1 ELSE 0 END) as live,
                SUM(CASE WHEN price_status != 'LIVE' THEN 1 ELSE 0 END) as awaiting
         FROM futures_trade_signals
         GROUP BY engine`
      )
      .all() as Array<{ engine: string; tot: number; live: number; awaiting: number }>;
    const signalsByEngine: FuturesWarehouseStats['signalsByEngine'] = {};
    let totalSignals = 0;
    for (const r of sigRows) {
      signalsByEngine[String(r.engine)] = {
        total: Number(r.tot ?? 0),
        live: Number(r.live ?? 0),
        awaiting: Number(r.awaiting ?? 0),
      };
      totalSignals += Number(r.tot ?? 0);
    }

    let dbSizeBytes = 0;
    if (this.dbPath !== ':memory:' && fs.existsSync(this.dbPath)) {
      dbSizeBytes = fs.statSync(this.dbPath).size;
    }

    return {
      dbPath: this.dbPath,
      dbSizeBytes,
      totalContracts: cTot,
      activeNearContracts: cNear,
      activeNextContracts: cNext,
      totalBars,
      byInterval,
      totalSignals,
      signalsByEngine,
      oiCoveragePct,
      basisCoveragePct,
      updatedAtIso: new Date().toISOString(),
    };
  }
}

export function getFuturesWarehouseDb(customPath?: string): FuturesWarehouseDb {
  const target = customPath || process.env.FUTURES_WAREHOUSE_DB_PATH || DEFAULT_FUTURES_DB_PATH;
  if (customPath) {
    return new FuturesWarehouseDb(customPath);
  }
  if (!singleton || singletonPath !== target) {
    singleton = new FuturesWarehouseDb(target);
    singletonPath = target;
  }
  return singleton;
}
