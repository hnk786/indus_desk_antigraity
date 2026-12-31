import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { ShockAssetTick, ShockSource } from '../engines/premarketShockEngine.ts';
import { resolveManagedDbPath } from './maintenanceService.ts';

export interface ShockEventRecord {
  id: string;
  tsMs: number;
  tradeDateIst: string;
  eventKind: 'CLUSTER_IGNITION' | 'ASSET_SHOCK';
  eventKey: string;
  title: string;
  severity: string;
  direction: string;
  assetsJson: string;
  beneficiariesJson: string;
  headwindsJson: string;
  asiaConfirmation: string;
  realizedLeaderOpenGapPct: number | null;
  realizedLeaderClosePct: number | null;
}

const SEVEN_DAYS_MS = 7 * 86_400_000;

export class PremarketShockDb {
  private db: DatabaseSync;
  public readonly dbPath: string;

  constructor(customPath?: string) {
    // Share gift_nifty.db so all pre-market macro intel stays consolidated!
    this.dbPath = customPath ?? resolveManagedDbPath('gift_nifty');
    if (this.dbPath !== ':memory:') {
      fs.mkdirSync(path.dirname(this.dbPath), { recursive: true });
    }
    this.db = new DatabaseSync(this.dbPath);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA busy_timeout = 5000;

      CREATE TABLE IF NOT EXISTS premarket_asset_ticks (
        asset_id TEXT NOT NULL,
        ts_ms INTEGER NOT NULL,
        price REAL NOT NULL,
        volume REAL,
        vol_ratio REAL,
        source TEXT NOT NULL,
        feed_lag_sec INTEGER,
        PRIMARY KEY (asset_id, ts_ms)
      );
      CREATE INDEX IF NOT EXISTS idx_pm_ticks_asset_ts ON premarket_asset_ticks(asset_id, ts_ms DESC);

      CREATE TABLE IF NOT EXISTS premarket_shock_events (
        id TEXT PRIMARY KEY,
        ts_ms INTEGER NOT NULL,
        trade_date_ist TEXT NOT NULL,
        event_kind TEXT NOT NULL,
        event_key TEXT NOT NULL,
        title TEXT NOT NULL,
        severity TEXT NOT NULL,
        direction TEXT NOT NULL,
        assets_json TEXT NOT NULL,
        beneficiaries_json TEXT NOT NULL,
        headwinds_json TEXT NOT NULL,
        asia_confirmation TEXT NOT NULL,
        realized_leader_open_gap_pct REAL,
        realized_leader_close_pct REAL
      );
      CREATE INDEX IF NOT EXISTS idx_pm_events_ts ON premarket_shock_events(ts_ms DESC);
    `);
  }

  public insertTicks(ticks: ShockAssetTick[]): void {
    if (ticks.length === 0) return;
    const stmt = this.db.prepare(
      `INSERT OR REPLACE INTO premarket_asset_ticks
        (asset_id, ts_ms, price, volume, vol_ratio, source, feed_lag_sec)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    );
    this.db.exec('BEGIN IMMEDIATE;');
    try {
      for (const t of ticks) {
        stmt.run(t.assetId, t.tsMs, t.price, t.volume, t.volRatio, t.source, t.feedLagSec);
      }
      this.db.exec('COMMIT;');
    } catch (err) {
      this.db.exec('ROLLBACK;');
      throw err;
    }
  }

  public getRecentTicks(assetId: string, sinceMs: number): ShockAssetTick[] {
    const rows = this.db
      .prepare(
        `SELECT asset_id, ts_ms, price, volume, vol_ratio, source, feed_lag_sec
         FROM premarket_asset_ticks
         WHERE asset_id = ? AND ts_ms >= ?
         ORDER BY ts_ms ASC`,
      )
      .all(assetId, sinceMs) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      assetId: String(r.asset_id),
      tsMs: Number(r.ts_ms),
      price: Number(r.price),
      volume: r.volume === null ? null : Number(r.volume),
      volRatio: r.vol_ratio === null ? null : Number(r.vol_ratio),
      source: String(r.source) as ShockSource,
      feedLagSec: r.feed_lag_sec === null ? null : Number(r.feed_lag_sec),
    }));
  }

  public pruneOldTicks(nowMs = Date.now()): void {
    this.db.prepare(`DELETE FROM premarket_asset_ticks WHERE ts_ms < ?`).run(nowMs - SEVEN_DAYS_MS);
  }

  public insertEvent(ev: ShockEventRecord): void {
    this.db
      .prepare(
        `INSERT OR REPLACE INTO premarket_shock_events
          (id, ts_ms, trade_date_ist, event_kind, event_key, title, severity, direction,
           assets_json, beneficiaries_json, headwinds_json, asia_confirmation,
           realized_leader_open_gap_pct, realized_leader_close_pct)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        ev.id,
        ev.tsMs,
        ev.tradeDateIst,
        ev.eventKind,
        ev.eventKey,
        ev.title,
        ev.severity,
        ev.direction,
        ev.assetsJson,
        ev.beneficiariesJson,
        ev.headwindsJson,
        ev.asiaConfirmation,
        ev.realizedLeaderOpenGapPct,
        ev.realizedLeaderClosePct,
      );
  }

  public listEvents(limit = 50): ShockEventRecord[] {
    const rows = this.db
      .prepare(`SELECT * FROM premarket_shock_events ORDER BY ts_ms DESC LIMIT ?`)
      .all(Math.max(1, Math.min(200, limit))) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      tsMs: Number(r.ts_ms),
      tradeDateIst: String(r.trade_date_ist),
      eventKind: String(r.event_kind) as 'CLUSTER_IGNITION' | 'ASSET_SHOCK',
      eventKey: String(r.event_key),
      title: String(r.title),
      severity: String(r.severity),
      direction: String(r.direction),
      assetsJson: String(r.assets_json),
      beneficiariesJson: String(r.beneficiaries_json),
      headwindsJson: String(r.headwinds_json),
      asiaConfirmation: String(r.asia_confirmation),
      realizedLeaderOpenGapPct: r.realized_leader_open_gap_pct === null ? null : Number(r.realized_leader_open_gap_pct),
      realizedLeaderClosePct: r.realized_leader_close_pct === null ? null : Number(r.realized_leader_close_pct),
    }));
  }

  public close(): void {
    this.db.close();
  }
}

let singleton: PremarketShockDb | null = null;
export function getPremarketShockDb(): PremarketShockDb {
  if (!singleton) singleton = new PremarketShockDb();
  return singleton;
}
