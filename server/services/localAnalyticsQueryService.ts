import { getSetupAnalyticsDb } from '../db/setupAnalyticsDb.ts';

export type AnalyticsGroupBy =
  | 'engine'
  | 'timeframe'
  | 'signal_name'
  | 'signal_family'
  | 'side'
  | 'stars'
  | 'sector'
  | 'vgm_grade'
  | 'rrg_quadrant'
  | 'intel_alignment';

export interface LocalAnalyticsQueryInput {
  engine?: 'ALL' | 'ALTRON' | 'HILEGA';
  timeframe?: string;
  side?: 'ALL' | 'LONG' | 'SHORT';
  minStars?: number;
  fnoOnly?: boolean;
  fromDate?: string;
  toDate?: string;
  groupBy?: AnalyticsGroupBy;
  customPath?: string;
}

export interface LocalAnalyticsBucket {
  bucket: string;
  signals: number;
  evaluated: number;
  wins: number;
  winRatePct: number;
  avgFwd5bPct: number;
  avgFwd10bPct: number;
  avgMfePct: number;
  avgMaePct: number;
  avgR: number;
  hit1rPct: number;
  hit2rPct: number;
}

const ALLOWED_GROUP_BY = new Set<AnalyticsGroupBy>([
  'engine',
  'timeframe',
  'signal_name',
  'signal_family',
  'side',
  'stars',
  'sector',
  'vgm_grade',
  'rrg_quadrant',
  'intel_alignment',
]);

function r1(n: number): number {
  return Number(n.toFixed(1));
}
function r2(n: number): number {
  return Number(n.toFixed(2));
}

export function queryLocalSetupAnalytics(input: LocalAnalyticsQueryInput): {
  ok: true;
  elapsedMs: number;
  groupBy: AnalyticsGroupBy;
  buckets: LocalAnalyticsBucket[];
} {
  const t0 = Date.now();
  const db = getSetupAnalyticsDb(input.customPath);
  const groupBy: AnalyticsGroupBy =
    input.groupBy && ALLOWED_GROUP_BY.has(input.groupBy) ? input.groupBy : 'timeframe';

  const where: string[] = [];
  const params: Array<string | number> = [];

  if (input.engine && input.engine !== 'ALL') {
    where.push('engine = ?');
    params.push(input.engine);
  }
  if (input.timeframe && input.timeframe !== 'ALL') {
    where.push('timeframe = ?');
    params.push(input.timeframe);
  }
  if (input.side && input.side !== 'ALL') {
    where.push('side = ?');
    params.push(input.side);
  }
  if (input.minStars != null && input.minStars > 0) {
    where.push('stars >= ?');
    params.push(input.minStars);
  }
  if (input.fnoOnly) {
    where.push('is_fno = 1');
  }
  if (input.fromDate) {
    where.push('trade_date_ist >= ?');
    params.push(input.fromDate);
  }
  if (input.toDate) {
    where.push('trade_date_ist <= ?');
    params.push(input.toDate);
  }

  const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
  const colExpr = `COALESCE(CAST(${groupBy} AS TEXT), 'UNKNOWN')`;

  const rows = db
    .prepare(
      `SELECT
         ${colExpr} AS bucket,
         COUNT(*) AS signals,
         SUM(CASE WHEN is_win IS NOT NULL THEN 1 ELSE 0 END) AS evaluated,
         SUM(CASE WHEN is_win = 1 THEN 1 ELSE 0 END) AS wins,
         AVG(fwd_5b_pct) AS avg_fwd5,
         AVG(fwd_10b_pct) AS avg_fwd10,
         AVG(mfe_pct) AS avg_mfe,
         AVG(mae_pct) AS avg_mae,
         AVG(r_multiple) AS avg_r,
         SUM(hit_1r) AS h1r,
         SUM(hit_2r) AS h2r
       FROM setup_signals
       ${whereSql}
       GROUP BY bucket
       ORDER BY signals DESC`
    )
    .all(...params) as Array<Record<string, unknown>>;

  const buckets: LocalAnalyticsBucket[] = rows.map((row) => {
    const signals = Number(row.signals ?? 0);
    const evaluated = Number(row.evaluated ?? 0);
    const wins = Number(row.wins ?? 0);
    const h1r = Number(row.h1r ?? 0);
    const h2r = Number(row.h2r ?? 0);
    return {
      bucket: String(row.bucket),
      signals,
      evaluated,
      wins,
      winRatePct: evaluated > 0 ? r1((wins / evaluated) * 100) : 0,
      avgFwd5bPct: r2(Number(row.avg_fwd5 ?? 0)),
      avgFwd10bPct: r2(Number(row.avg_fwd10 ?? 0)),
      avgMfePct: r2(Number(row.avg_mfe ?? 0)),
      avgMaePct: r2(Number(row.avg_mae ?? 0)),
      avgR: r2(Number(row.avg_r ?? 0)),
      hit1rPct: signals > 0 ? r1((h1r / signals) * 100) : 0,
      hit2rPct: signals > 0 ? r1((h2r / signals) * 100) : 0,
    };
  });

  return { ok: true, elapsedMs: Date.now() - t0, groupBy, buckets };
}

export interface ConfluenceRow {
  symbol: string;
  timeframe: string;
  tradeDateIst: string;
  side: 'LONG' | 'SHORT';
  altronSignal: string;
  altronStars: number;
  hilegaSignal: string;
  hilegaStars: number;
  fwd5bPct: number | null;
  mfePct: number | null;
  isWin: boolean | null;
}

/**
 * Finds symbols where BOTH Altron and Hilega Milega fired the same directional
 * signal on the same timeframe & trading date. Runs 100% locally via SQL join.
 */
export function queryAltronHilegaConfluence(params?: {
  timeframe?: string;
  side?: 'ALL' | 'LONG' | 'SHORT';
  limit?: number;
  customPath?: string;
}): { ok: true; elapsedMs: number; rows: ConfluenceRow[] } {
  const t0 = Date.now();
  const db = getSetupAnalyticsDb(params?.customPath);
  const where: string[] = [];
  const sqlParams: Array<string | number> = [];

  if (params?.timeframe && params.timeframe !== 'ALL') {
    where.push('a.timeframe = ?');
    sqlParams.push(params.timeframe);
  }
  if (params?.side && params.side !== 'ALL') {
    where.push('a.side = ?');
    sqlParams.push(params.side);
  }
  const extraWhere = where.length > 0 ? `AND ${where.join(' AND ')}` : '';
  const limit = Math.max(1, Math.min(500, params?.limit ?? 100));
  sqlParams.push(limit);

  const rows = db
    .prepare(
      `SELECT
         a.symbol,
         a.timeframe,
         a.trade_date_ist,
         a.side,
         a.signal_name AS altron_signal,
         a.stars AS altron_stars,
         h.signal_name AS hilega_signal,
         h.stars AS hilega_stars,
         a.fwd_5b_pct,
         a.mfe_pct,
         a.is_win
       FROM setup_signals a
       INNER JOIN setup_signals h
         ON a.symbol = h.symbol
        AND a.timeframe = h.timeframe
        AND a.trade_date_ist = h.trade_date_ist
        AND a.side = h.side
       WHERE a.engine = 'ALTRON'
         AND h.engine = 'HILEGA'
         ${extraWhere}
       ORDER BY a.trade_date_ist DESC, a.symbol ASC
       LIMIT ?`
    )
    .all(...sqlParams) as Array<Record<string, unknown>>;

  return {
    ok: true,
    elapsedMs: Date.now() - t0,
    rows: rows.map((r) => ({
      symbol: String(r.symbol),
      timeframe: String(r.timeframe),
      tradeDateIst: String(r.trade_date_ist),
      side: r.side === 'SHORT' ? 'SHORT' : 'LONG',
      altronSignal: String(r.altron_signal),
      altronStars: Number(r.altron_stars ?? 0),
      hilegaSignal: String(r.hilega_signal),
      hilegaStars: Number(r.hilega_stars ?? 0),
      fwd5bPct: r.fwd_5b_pct == null ? null : Number(r.fwd_5b_pct),
      mfePct: r.mfe_pct == null ? null : Number(r.mfe_pct),
      isWin: r.is_win == null ? null : Boolean(r.is_win),
    })),
  };
}
