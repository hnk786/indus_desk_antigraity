import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { GiftDataSource, GiftSnapshotOutcomeRow } from '../engines/giftNiftyEngine.ts';

export interface GiftTickRow {
  tsMs: number;
  tradeDateIst: string;
  source: GiftDataSource;
  symbol: string;
  price: number;
  open: number | null;
  high: number | null;
  low: number | null;
  volume: number | null;
  interval: string | null;
  isDelayed: boolean;
  lagSec: number | null;
}

export interface GiftSnapshotRecord extends GiftSnapshotOutcomeRow {
  capturedAtIso: string;
  rawGapPts: number;
  divergencePts: number;
  divergenceLabel: string;
  gapClass: string;
  globalRiskScore: number;
  sminMinusIndaPct: number | null;
  session2Close: number | null;
}

const DEFAULT_DB_DIR = path.join(process.cwd(), 'server', '.cache');
const DEFAULT_DB_PATH = path.join(DEFAULT_DB_DIR, 'gift_nifty.db');
const SEVEN_DAYS_MS = 7 * 86_400_000;

export class GiftNiftyDb {
  private db: DatabaseSync;
  public readonly dbPath: string;

  constructor(customPath?: string) {
    this.dbPath = customPath ?? DEFAULT_DB_PATH;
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

      CREATE TABLE IF NOT EXISTS gift_nifty_ticks (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        ts_ms INTEGER NOT NULL,
        trade_date_ist TEXT NOT NULL,
        source TEXT NOT NULL,
        symbol TEXT NOT NULL,
        price REAL NOT NULL,
        open REAL,
        high REAL,
        low REAL,
        volume REAL,
        interval TEXT,
        is_delayed INTEGER NOT NULL DEFAULT 0,
        lag_sec INTEGER
      );

      CREATE INDEX IF NOT EXISTS idx_gift_ticks_ts ON gift_nifty_ticks(ts_ms DESC);
      CREATE INDEX IF NOT EXISTS idx_gift_ticks_date ON gift_nifty_ticks(trade_date_ist);

      CREATE TABLE IF NOT EXISTS gift_nifty_snapshots (
        trade_date_ist TEXT NOT NULL,
        slot TEXT NOT NULL,
        captured_at_iso TEXT NOT NULL,
        source TEXT NOT NULL,
        gift_price REAL NOT NULL,
        nifty_prev_close REAL NOT NULL,
        near_basis_pts REAL NOT NULL,
        raw_gap_pts REAL NOT NULL,
        true_gap_pts REAL NOT NULL,
        divergence_pts REAL NOT NULL,
        divergence_label TEXT NOT NULL,
        gap_class TEXT NOT NULL,
        global_risk_score REAL NOT NULL,
        smin_minus_inda_pct REAL,
        session2_close REAL,
        nifty_open REAL,
        nifty_0930_close REAL,
        nifty_day_high REAL,
        nifty_day_low REAL,
        nifty_close REAL,
        PRIMARY KEY (trade_date_ist, slot)
      );
    `);
  }

  public insertTick(tick: GiftTickRow): void {
    this.db
      .prepare(
        `INSERT INTO gift_nifty_ticks
          (ts_ms, trade_date_ist, source, symbol, price, open, high, low, volume, interval, is_delayed, lag_sec)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        tick.tsMs,
        tick.tradeDateIst,
        tick.source,
        tick.symbol,
        tick.price,
        tick.open,
        tick.high,
        tick.low,
        tick.volume,
        tick.interval,
        tick.isDelayed ? 1 : 0,
        tick.lagSec,
      );
  }

  public pruneOldTicks(nowMs = Date.now()): void {
    this.db.prepare(`DELETE FROM gift_nifty_ticks WHERE ts_ms < ?`).run(nowMs - SEVEN_DAYS_MS);
  }

  public getLatestTick(options?: { excludeManual?: boolean }): GiftTickRow | null {
    const sql = options?.excludeManual
      ? `SELECT * FROM gift_nifty_ticks WHERE source != 'MANUAL' ORDER BY ts_ms DESC, id DESC LIMIT 1`
      : `SELECT * FROM gift_nifty_ticks ORDER BY ts_ms DESC, id DESC LIMIT 1`;
    const row = this.db.prepare(sql).get() as Record<string, unknown> | undefined;
    if (!row) return null;
    return {
      tsMs: Number(row.ts_ms),
      tradeDateIst: String(row.trade_date_ist),
      source: String(row.source) as GiftDataSource,
      symbol: String(row.symbol),
      price: Number(row.price),
      open: row.open === null ? null : Number(row.open),
      high: row.high === null ? null : Number(row.high),
      low: row.low === null ? null : Number(row.low),
      volume: row.volume === null ? null : Number(row.volume),
      interval: row.interval === null ? null : String(row.interval),
      isDelayed: Number(row.is_delayed) === 1,
      lagSec: row.lag_sec === null ? null : Number(row.lag_sec),
    };
  }

  public upsertSnapshot(rec: GiftSnapshotRecord): void {
    this.db
      .prepare(
        `INSERT INTO gift_nifty_snapshots (
          trade_date_ist, slot, captured_at_iso, source, gift_price, nifty_prev_close,
          near_basis_pts, raw_gap_pts, true_gap_pts, divergence_pts, divergence_label,
          gap_class, global_risk_score, smin_minus_inda_pct, session2_close,
          nifty_open, nifty_0930_close, nifty_day_high, nifty_day_low, nifty_close
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(trade_date_ist, slot) DO UPDATE SET
          captured_at_iso = excluded.captured_at_iso,
          source = excluded.source,
          gift_price = excluded.gift_price,
          nifty_prev_close = excluded.nifty_prev_close,
          near_basis_pts = excluded.near_basis_pts,
          raw_gap_pts = excluded.raw_gap_pts,
          true_gap_pts = excluded.true_gap_pts,
          divergence_pts = excluded.divergence_pts,
          divergence_label = excluded.divergence_label,
          gap_class = excluded.gap_class,
          global_risk_score = excluded.global_risk_score,
          smin_minus_inda_pct = excluded.smin_minus_inda_pct,
          session2_close = COALESCE(excluded.session2_close, gift_nifty_snapshots.session2_close),
          nifty_open = COALESCE(excluded.nifty_open, gift_nifty_snapshots.nifty_open),
          nifty_0930_close = COALESCE(excluded.nifty_0930_close, gift_nifty_snapshots.nifty_0930_close),
          nifty_day_high = COALESCE(excluded.nifty_day_high, gift_nifty_snapshots.nifty_day_high),
          nifty_day_low = COALESCE(excluded.nifty_day_low, gift_nifty_snapshots.nifty_day_low),
          nifty_close = COALESCE(excluded.nifty_close, gift_nifty_snapshots.nifty_close)`
      )
      .run(
        rec.tradeDateIst,
        rec.slot,
        rec.capturedAtIso,
        rec.source,
        rec.giftPrice,
        rec.niftyPrevClose,
        rec.nearBasisPts,
        rec.rawGapPts,
        rec.trueGapPts,
        rec.divergencePts,
        rec.divergenceLabel,
        rec.gapClass,
        rec.globalRiskScore,
        rec.sminMinusIndaPct,
        rec.session2Close,
        rec.niftyOpen,
        rec.nifty0930Close,
        rec.niftyDayHigh,
        rec.niftyDayLow,
        rec.niftyClose,
      );
  }

  public updateRealizedOutcome(params: {
    tradeDateIst: string;
    niftyOpen?: number | null;
    nifty0930Close?: number | null;
    niftyDayHigh?: number | null;
    niftyDayLow?: number | null;
    niftyClose?: number | null;
  }): number {
    const info = this.db
      .prepare(
        `UPDATE gift_nifty_snapshots
         SET
           nifty_open = COALESCE(?, nifty_open),
           nifty_0930_close = COALESCE(?, nifty_0930_close),
           nifty_day_high = COALESCE(?, nifty_day_high),
           nifty_day_low = COALESCE(?, nifty_day_low),
           nifty_close = COALESCE(?, nifty_close)
         WHERE trade_date_ist = ?`
      )
      .run(
        params.niftyOpen ?? null,
        params.nifty0930Close ?? null,
        params.niftyDayHigh ?? null,
        params.niftyDayLow ?? null,
        params.niftyClose ?? null,
        params.tradeDateIst,
      );
    return Number(info.changes ?? 0);
  }

  public listSnapshots(limit = 60): GiftSnapshotRecord[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM gift_nifty_snapshots
         ORDER BY trade_date_ist DESC, slot DESC
         LIMIT ?`
      )
      .all(Math.max(1, Math.min(250, limit))) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      tradeDateIst: String(r.trade_date_ist),
      slot: String(r.slot),
      capturedAtIso: String(r.captured_at_iso),
      source: String(r.source) as GiftDataSource,
      giftPrice: Number(r.gift_price),
      niftyPrevClose: Number(r.nifty_prev_close),
      nearBasisPts: Number(r.near_basis_pts),
      rawGapPts: Number(r.raw_gap_pts),
      trueGapPts: Number(r.true_gap_pts),
      divergencePts: Number(r.divergence_pts),
      divergenceLabel: String(r.divergence_label),
      gapClass: String(r.gap_class),
      globalRiskScore: Number(r.global_risk_score),
      sminMinusIndaPct: r.smin_minus_inda_pct === null ? null : Number(r.smin_minus_inda_pct),
      session2Close: r.session2_close === null ? null : Number(r.session2_close),
      niftyOpen: r.nifty_open === null ? null : Number(r.nifty_open),
      nifty0930Close: r.nifty_0930_close === null ? null : Number(r.nifty_0930_close),
      niftyDayHigh: r.nifty_day_high === null ? null : Number(r.nifty_day_high),
      niftyDayLow: r.nifty_day_low === null ? null : Number(r.nifty_day_low),
      niftyClose: r.nifty_close === null ? null : Number(r.nifty_close),
    }));
  }

  public close(): void {
    this.db.close();
  }
}

let singleton: GiftNiftyDb | null = null;

export function getGiftNiftyDb(): GiftNiftyDb {
  if (!singleton) {
    singleton = new GiftNiftyDb();
  }
  return singleton;
}
