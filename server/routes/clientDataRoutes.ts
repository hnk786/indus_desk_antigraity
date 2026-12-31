import express from 'express';
import {
  CLIENT_DATA_QUOTAS,
  createClientApiKey,
  deleteClientSavedScan,
  deleteClientWatchlist,
  getApiUsageToday,
  listClientApiKeys,
  listClientSavedScans,
  listClientWatchlists,
  recordApiUsage,
  revokeClientApiKey,
  upsertClientSavedScan,
  upsertClientWatchlist,
} from '../db/clientDataDb.ts';
import {
  getDataFreshnessRegistry,
  getIstDateStr,
  runIntegrityCheckAll,
  runRollingBackups,
  runWalCheckpointAll,
} from '../db/maintenanceService.ts';
import { runReadOnlyQuery } from '../db/readPool.ts';
import { requireApiKeyOrTier, type ClientDataRequest } from '../middleware/requireApiKeyOrTier.ts';
import { requireAuthenticatedUser } from '../middleware/requireAuth.ts';
import { isSuperAdminEmail, requireOwner } from '../middleware/requireOwner.ts';
import { requireTier, type EntitledRequest } from '../middleware/requireTier.ts';
import { resolveUserEntitlement } from '../services/subscriptionService.ts';

function toCsv(rows: Array<Record<string, unknown>>, tenantTag: string): string {
  if (rows.length === 0) {
    return `# VectorEdge Licensed Export | tenant=${tenantTag} | ts=${new Date().toISOString()} | Non-redistributable\n`;
  }
  const cols = Object.keys(rows[0]);
  const esc = (v: unknown) => {
    const s = v === null || v === undefined ? '' : String(v);
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const body = [cols.join(','), ...rows.map((r) => cols.map((c) => esc(r[c])).join(','))].join('\n');
  return `${body}\n# VectorEdge Licensed Export | tenant=${tenantTag} | ts=${new Date().toISOString()} | Non-redistributable\n`;
}

function dateDaysAgoIst(days: number): string {
  const clamped = Math.max(1, Math.min(36500, days));
  return getIstDateStr(Date.now() - clamped * 86_400_000);
}

/**
 * Parses safe natural-language warehouse queries deterministically (0 LLM cost, 0 SQL injection).
 */
export function parseNaturalLanguageWarehouseQuery(rawText: string): {
  viewName: 'v_client_setup_signals' | 'v_client_futures_daily' | 'v_client_ohlcv_summary' | 'v_client_gift_snapshots';
  filters: Record<string, string | number | boolean>;
  explanation: string;
} {
  const q = String(rawText || '').trim();
  const upper = q.toUpperCase();
  const filters: Record<string, string | number | boolean> = {};

  if (/\bGIFT\b|ADR\b|PRE-?MARKET|GAP/.test(upper)) {
    return {
      viewName: 'v_client_gift_snapshots',
      filters: { limit: 60 },
      explanation: 'Matched GIFT Nifty pre-market & gap-fill journal snapshots.',
    };
  }

  if (/\bFUTURES?\b|\bOI\b|BUILDUP|BASIS|LONG BUILD|SHORT BUILD/.test(upper)) {
    if (/LONG BUILD/.test(upper)) filters.buildupTag = 'LONG_BUILDUP';
    else if (/SHORT BUILD/.test(upper)) filters.buildupTag = 'SHORT_BUILDUP';
    else if (/SHORT COVER/.test(upper)) filters.buildupTag = 'SHORT_COVERING';
    else if (/LONG UNWIND/.test(upper)) filters.buildupTag = 'LONG_UNWINDING';
    const tf = upper.match(/\b(15M|1H|1D)\b/);
    if (tf) filters.interval = tf[1].toLowerCase();
    const sym = upper.match(/\b(NIFTY|BANKNIFTY|FINNIFTY|HDFCBANK|ICICIBANK|RELIANCE|INFY|TCS|WIPRO|LT|SBIN|AXISBANK)\b/);
    if (sym) filters.underlying = sym[1];
    return {
      viewName: 'v_client_futures_daily',
      filters,
      explanation: 'Matched Futures Warehouse OI/basis view with extracted filters.',
    };
  }

  if (/\bOHLCV\b|\bCANDLE|\bBARS\b|\bCLOSE\b|\bPRICE HISTORY/.test(upper)) {
    const sym = upper.match(/\b([A-Z]{2,15})\b/);
    const skip = new Set(['OHLCV', 'CANDLE', 'CANDLES', 'BARS', 'CLOSE', 'PRICE', 'HISTORY', 'DAILY', 'HOURLY', 'SHOW', 'GET', 'ALL', 'FOR']);
    if (sym && !skip.has(sym[1])) filters.symbol = sym[1];
    if (/\b1D|DAILY\b/.test(upper)) filters.interval = '1d';
    else if (/\b1H|HOURLY\b/.test(upper)) filters.interval = '1h';
    else if (/\b15M\b/.test(upper)) filters.interval = '15m';
    else if (/\b5M\b/.test(upper)) filters.interval = '5m';
    return {
      viewName: 'v_client_ohlcv_summary',
      filters,
      explanation: 'Matched Equity OHLCV Warehouse time-series view.',
    };
  }

  // Default: Setup Analytics materialized signals
  if (/ALTRON|ORB/.test(upper)) filters.engine = 'ALTRON';
  else if (/HILEGA|MOMENTUM/.test(upper)) filters.engine = 'HILEGA';
  if (/\bLONG\b|\bBULL\b|\bBUY\b/.test(upper)) filters.side = 'LONG';
  else if (/\bSHORT\b|\bBEAR\b|\bSELL\b/.test(upper)) filters.side = 'SHORT';
  const tf = upper.match(/\b(15M|1H|4H|1D|1W)\b/);
  if (tf) filters.timeframe = tf[1].toLowerCase();
  const stars = upper.match(/(\d)\s*(?:STAR|★|\*)/);
  if (stars) filters.minStars = Math.max(0, Math.min(6, Number(stars[1])));
  if (/F&O|FNO/.test(upper)) filters.isFno = true;
  const knownSym = upper.match(/\b(RELIANCE|HDFCBANK|ICICIBANK|INFY|TCS|WIPRO|SBIN|LT|ITC|BHARTIARTL|BAJFINANCE|AXISBANK|KOTAKBANK|SUNPHARMA|DRREDDY|TATAMOTORS|TMPV|TATASTEEL)\b/);
  if (knownSym) filters.symbol = knownSym[1];

  return {
    viewName: 'v_client_setup_signals',
    filters,
    explanation: 'Matched Setup Analytics (ALTRON + HILEGA) forward-outcome signals.',
  };
}

export function createClientDataRouter(): express.Router {
  const router = express.Router();

  // 1. Live Database Freshness & SLA Strip (redacts filesystem paths for non-owners)
  router.get('/status', (_req, res) => {
    const raw = getDataFreshnessRegistry();
    res.setHeader('Cache-Control', 'public, max-age=60');
    res.status(200).json({
      ok: true,
      checkedAtIso: raw.checkedAtIso,
      totalDiskMb: raw.totalDiskMb,
      totalWalMb: raw.totalWalMb,
      entries: raw.entries,
      databases: raw.databases.map((d) => ({
        dbKey: d.dbKey,
        exists: d.exists,
        sizeMb: d.sizeMb,
        walMb: d.walMb,
      })),
    });
  });

  // 2. Owner-only DBMS Maintenance Operations
  router.post('/admin/checkpoint', requireOwner, (_req, res) => {
    const results = runWalCheckpointAll('TRUNCATE');
    res.status(200).json({ ok: true, results });
  });

  router.post('/admin/backup', requireOwner, (req, res) => {
    const maxDaily = Number.isFinite(Number(req.body?.maxDaily)) ? Number(req.body.maxDaily) : 7;
    const backup = runRollingBackups({ maxDaily });
    res.status(200).json({ ok: true, backup });
  });

  router.get('/admin/integrity', requireOwner, (_req, res) => {
    const checks = runIntegrityCheckAll();
    res.status(200).json({ ok: checks.every((c) => c.ok), checks });
  });

  // 3. Authenticated Subscriber Data Console Profile (tier, quotas, usage, keys, watchlists, scans)
  router.get('/me', requireAuthenticatedUser, (req: EntitledRequest, res) => {
    const ent = resolveUserEntitlement({
      uid: req.ownerIdentity?.uid,
      email: req.ownerIdentity?.email,
    });
    const isOwner = ent.isOwner || isSuperAdminEmail(ent.email);
    const tier = isOwner ? 'ELITE' : ent.tier;
    const quota = CLIENT_DATA_QUOTAS[tier];
    res.status(200).json({
      ok: true,
      uid: ent.uid,
      email: ent.email,
      isOwner,
      tier,
      quota,
      usageToday: getApiUsageToday(ent.uid),
      apiKeys: listClientApiKeys(ent.uid),
      watchlists: listClientWatchlists(ent.uid),
      savedScans: listClientSavedScans(ent.uid),
    });
  });

  // 4. Programmatic API Keys (PRO / ELITE only; SHA-256 hashed at rest)
  router.post('/keys', requireTier('PRO'), (req: EntitledRequest, res) => {
    try {
      const ent = req.entitlement!;
      const effectiveTier = ent.isOwner || isSuperAdminEmail(ent.email) ? 'ELITE' : ent.tier;
      const created = createClientApiKey({
        uid: ent.uid,
        label: String(req.body?.label ?? 'Python / Research Key'),
        tier: effectiveTier,
      });
      res.status(201).json({
        ok: true,
        key: created.row,
        plainKey: created.plainKey,
        warning: 'Store this key securely now — it is hashed (SHA-256) and will never be shown again.',
      });
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'Failed to create API key.' });
    }
  });

  router.delete('/keys/:id', requireAuthenticatedUser, (req: EntitledRequest, res) => {
    const ent = resolveUserEntitlement({ uid: req.ownerIdentity?.uid, email: req.ownerIdentity?.email });
    const removed = revokeClientApiKey(String(req.params.id), ent.uid);
    if (!removed) {
      res.status(404).json({ ok: false, error: 'Key not found or already revoked.' });
      return;
    }
    res.status(200).json({ ok: true });
  });

  // 5. Multi-Tenant Private Watchlists & Saved Scans (strictly scoped by uid)
  router.post('/watchlists', requireAuthenticatedUser, (req: EntitledRequest, res) => {
    try {
      const ent = resolveUserEntitlement({ uid: req.ownerIdentity?.uid, email: req.ownerIdentity?.email });
      const tier = ent.isOwner || isSuperAdminEmail(ent.email) ? 'ELITE' : ent.tier;
      const tickers = Array.isArray(req.body?.tickers) ? req.body.tickers.map(String) : [];
      const row = upsertClientWatchlist({
        uid: ent.uid,
        id: typeof req.body?.id === 'string' ? req.body.id : undefined,
        name: String(req.body?.name ?? 'My Watchlist'),
        tickers,
        tier,
      });
      res.status(200).json({ ok: true, watchlist: row });
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'Watchlist error.' });
    }
  });

  router.delete('/watchlists/:id', requireAuthenticatedUser, (req: EntitledRequest, res) => {
    const ent = resolveUserEntitlement({ uid: req.ownerIdentity?.uid, email: req.ownerIdentity?.email });
    const ok = deleteClientWatchlist(String(req.params.id), ent.uid);
    res.status(ok ? 200 : 404).json({ ok });
  });

  router.post('/saved-scans', requireAuthenticatedUser, (req: EntitledRequest, res) => {
    try {
      const ent = resolveUserEntitlement({ uid: req.ownerIdentity?.uid, email: req.ownerIdentity?.email });
      const tier = ent.isOwner || isSuperAdminEmail(ent.email) ? 'ELITE' : ent.tier;
      const row = upsertClientSavedScan({
        uid: ent.uid,
        id: typeof req.body?.id === 'string' ? req.body.id : undefined,
        name: String(req.body?.name ?? 'Saved Scan'),
        dataset: String(req.body?.dataset ?? 'v_client_setup_signals'),
        filters: req.body?.filters && typeof req.body.filters === 'object' ? req.body.filters : {},
        tier,
      });
      res.status(200).json({ ok: true, scan: row });
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'Saved scan error.' });
    }
  });

  router.delete('/saved-scans/:id', requireAuthenticatedUser, (req: EntitledRequest, res) => {
    const ent = resolveUserEntitlement({ uid: req.ownerIdentity?.uid, email: req.ownerIdentity?.email });
    const ok = deleteClientSavedScan(String(req.params.id), ent.uid);
    res.status(ok ? 200 : 404).json({ ok });
  });

  // 6. Whitelisted Read-Only Client Data Views (Worker Thread Pool, ZERO raw SQL!)
  async function executeWhitelistedView(
    viewName: string,
    q: Record<string, unknown>,
    req: ClientDataRequest,
  ): Promise<{ rows: Array<Record<string, unknown>>; appliedFilters: Record<string, unknown>; csvAllowed: boolean }> {
    const quota = req.dataQuota ?? CLIENT_DATA_QUOTAS.FREE;
    const isOwner = Boolean(req.entitlement?.isOwner || isSuperAdminEmail(req.entitlement?.email ?? ''));
    const maxLimit = isOwner ? 1000 : Math.min(500, quota.dailyRowLimit);
    const limit = Math.max(1, Math.min(maxLimit, Number(q.limit ?? 50) || 50));

    if (viewName === 'v_client_setup_signals') {
      const minDate = dateDaysAgoIst(quota.setupLookbackDays);
      const fromDate = typeof q.fromDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(q.fromDate) && q.fromDate > minDate ? q.fromDate : minDate;
      const conds = ['trade_date_ist >= ?'];
      const vals: Array<string | number | null> = [fromDate];
      if (q.engine === 'ALTRON' || q.engine === 'HILEGA') {
        conds.push('engine = ?');
        vals.push(String(q.engine));
      }
      if (typeof q.timeframe === 'string' && ['15m', '1h', '4h', '1d', '1w'].includes(q.timeframe)) {
        conds.push('timeframe = ?');
        vals.push(q.timeframe);
      }
      if (q.side === 'LONG' || q.side === 'SHORT') {
        conds.push('side = ?');
        vals.push(String(q.side));
      }
      if (typeof q.symbol === 'string' && /^[A-Z0-9&-]{1,20}$/i.test(q.symbol.trim())) {
        conds.push('symbol = ?');
        vals.push(q.symbol.trim().toUpperCase());
      }
      if (q.minStars !== undefined && Number.isFinite(Number(q.minStars))) {
        conds.push('stars >= ?');
        vals.push(Math.max(0, Math.min(6, Number(q.minStars))));
      }
      if (q.isFno === 'true' || q.isFno === true || q.isFno === '1') {
        conds.push('is_fno = 1');
      }
      vals.push(limit);
      const rows = await runReadOnlyQuery({
        dbKey: 'setup_analytics',
        sql: `SELECT engine, symbol, timeframe, trade_date_ist, entry_time_ist, side, signal_name, stars,
                     entry_price, stop_loss, target_price, sector, is_fno, vgm_grade, rrg_quadrant,
                     fwd_1b_pct, fwd_5b_pct, fwd_20b_pct, r_multiple, hit_1r, hit_2r, hit_3r, is_win
              FROM setup_signals
              WHERE ${conds.join(' AND ')}
              ORDER BY trade_date_ist DESC, bar_ts_ms DESC
              LIMIT ?`,
        values: vals,
      });
      return { rows, appliedFilters: { fromDate, limit, engine: q.engine ?? 'ALL', timeframe: q.timeframe ?? 'ALL' }, csvAllowed: quota.maxCsvExportsPerDay > 0 || isOwner };
    }

    if (viewName === 'v_client_futures_daily') {
      const minDate = dateDaysAgoIst(quota.ohlcvLookbackDays);
      const fromDate = typeof q.fromDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(q.fromDate) && q.fromDate > minDate ? q.fromDate : minDate;
      const conds = ['trade_date_ist >= ?'];
      const vals: Array<string | number | null> = [fromDate];
      if (typeof q.interval === 'string' && ['15m', '1h', '1d'].includes(q.interval)) {
        conds.push('interval = ?');
        vals.push(q.interval);
      }
      if (typeof q.buildupTag === 'string' && ['LONG_BUILDUP', 'SHORT_BUILDUP', 'SHORT_COVERING', 'LONG_UNWINDING'].includes(q.buildupTag)) {
        conds.push('buildup_tag = ?');
        vals.push(q.buildupTag);
      }
      if (typeof q.underlying === 'string' && /^[A-Z0-9&-]{1,20}$/i.test(q.underlying.trim())) {
        conds.push('contract_key LIKE ?');
        vals.push(`${q.underlying.trim().toUpperCase()}|%`);
      }
      vals.push(limit);
      const rows = await runReadOnlyQuery({
        dbKey: 'futures_warehouse',
        sql: `SELECT contract_key, interval, trade_date_ist, open, high, low, close, volume, oi,
                     spot_close, basis_inr, basis_pct, oi_change_pct, buildup_tag
              FROM futures_bars
              WHERE ${conds.join(' AND ')}
              ORDER BY ts_ms DESC
              LIMIT ?`,
        values: vals,
      });
      return { rows, appliedFilters: { fromDate, limit, interval: q.interval ?? 'ALL' }, csvAllowed: quota.maxCsvExportsPerDay > 0 || isOwner };
    }

    if (viewName === 'v_client_ohlcv_summary') {
      const minTs = Date.now() - quota.ohlcvLookbackDays * 86_400_000;
      const conds = ['ts_ms >= ?'];
      const vals: Array<string | number | null> = [minTs];
      const symbol = typeof q.symbol === 'string' && q.symbol.trim() ? q.symbol.trim().toUpperCase() : 'RELIANCE';
      const interval = typeof q.interval === 'string' && ['1m', '5m', '15m', '1h', '1d', '1w'].includes(q.interval) ? q.interval : '1d';
      conds.push('symbol = ?', 'interval = ?');
      vals.push(symbol, interval, limit);
      const rows = await runReadOnlyQuery({
        dbKey: 'ohlcv_warehouse',
        sql: `SELECT symbol, interval, ts_ms, open, high, low, close, volume, source
              FROM ohlcv_bars
              WHERE ${conds.join(' AND ')}
              ORDER BY ts_ms DESC
              LIMIT ?`,
        values: vals,
      });
      return { rows, appliedFilters: { symbol, interval, limit }, csvAllowed: quota.maxCsvExportsPerDay > 0 || isOwner };
    }

    if (viewName === 'v_client_gift_snapshots') {
      const rows = await runReadOnlyQuery({
        dbKey: 'gift_nifty',
        sql: `SELECT trade_date_ist, slot, source, gift_price, nifty_prev_close, near_basis_pts,
                     raw_gap_pts, true_gap_pts, divergence_pts, divergence_label, gap_class,
                     global_risk_score, smin_minus_inda_pct, nifty_open, nifty_close
              FROM gift_nifty_snapshots
              ORDER BY trade_date_ist DESC, slot DESC
              LIMIT ?`,
        values: [limit],
      });
      return { rows, appliedFilters: { limit }, csvAllowed: quota.maxCsvExportsPerDay > 0 || isOwner };
    }

    throw new Error(`Unknown view: ${viewName}. Allowed: v_client_setup_signals, v_client_futures_daily, v_client_ohlcv_summary, v_client_gift_snapshots.`);
  }

  router.get('/views/:viewName', requireApiKeyOrTier('FREE'), async (req: ClientDataRequest, res) => {
    try {
      const viewName = String(req.params.viewName);
      const wantsCsv = String(req.query.format ?? '').toLowerCase() === 'csv';
      const result = await executeWhitelistedView(viewName, req.query as Record<string, unknown>, req);
      const ent = req.entitlement!;
      const isOwner = Boolean(ent.isOwner || isSuperAdminEmail(ent.email));

      if (wantsCsv && !result.csvAllowed) {
        res.status(402).json({
          ok: false,
          code: 'CSV_PLAN_REQUIRED',
          error: 'CSV export requires STARTER plan or higher.',
        });
        return;
      }

      const usage = recordApiUsage({
        uid: ent.uid,
        rows: result.rows.length,
        csvExport: wantsCsv,
      });

      if (wantsCsv) {
        const tenantTag = `${ent.uid.slice(0, 12)}${req.apiKeyPrefix ? `|key=${req.apiKeyPrefix}` : ''}`;
        const csv = toCsv(result.rows, tenantTag);
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="${viewName}-${getIstDateStr()}.csv"`);
        res.status(200).send(csv);
        return;
      }

      res.status(200).json({
        ok: true,
        viewName,
        appliedFilters: result.appliedFilters,
        rowCount: result.rows.length,
        usageToday: usage,
        quotaRemainingRows: isOwner ? -1 : Math.max(0, (req.dataQuota?.dailyRowLimit ?? 250) - usage.rowsReturned),
        rows: result.rows,
      });
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'Query failed.' });
    }
  });

  // 7. Natural-Language Safe Warehouse Query (0 LLM cost, strictly parameterized views!)
  router.post('/nl-query', requireApiKeyOrTier('STARTER'), async (req: ClientDataRequest, res) => {
    try {
      const prompt = String(req.body?.query ?? '').trim();
      if (!prompt) {
        res.status(400).json({ ok: false, error: 'Provide a plain-English query.' });
        return;
      }
      const parsed = parseNaturalLanguageWarehouseQuery(prompt);
      const merged = { ...parsed.filters, limit: Number(req.body?.limit ?? parsed.filters.limit ?? 50) };
      const result = await executeWhitelistedView(parsed.viewName, merged, req);
      const usage = recordApiUsage({ uid: req.entitlement!.uid, rows: result.rows.length });
      res.status(200).json({
        ok: true,
        query: prompt,
        viewName: parsed.viewName,
        explanation: parsed.explanation,
        appliedFilters: result.appliedFilters,
        rowCount: result.rows.length,
        usageToday: usage,
        rows: result.rows,
      });
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'NL query failed.' });
    }
  });

  return router;
}
