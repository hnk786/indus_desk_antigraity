/**
 * Broker Real IV Snapshot Recorder (VectorEdge)
 *
 * Captures real broker-reported ATM IV & Greeks (Upstox option_greeks.iv) into
 * altron_option_stats.db -> broker_iv_snapshots:
 * 1) Passively (0 extra API calls) whenever a user fetches any live Upstox option chain.
 * 2) Rate-limited EOD batch (15:32-15:50 IST) or on-demand for open F&O trades & top Theta candidates.
 */
import {
  getAltronOptionStatsDb,
  type BrokerIvSnapshotInput,
  type BrokerIvSnapshotRow,
} from '../db/altronOptionStatsDb.ts';
import { listHmLifecycleTrades } from '../db/hilegaLifecycleDb.ts';
import {
  isUpstoxCooldownActive,
  resolveUpstoxFoContractMeta,
} from './fnoInstrumentResolver.ts';
import { tryFetchBrokerOptionChain, type ServerBrokerConfig } from './fnoBrokerService.ts';
import { scanIvAndVrp } from './ivScannerService.ts';
import { getIstClockNow } from './nseMarketClock.ts';

export interface OptionChainRowForIv {
  strike: number;
  ceLtp?: number;
  peLtp?: number;
  ceOi?: number;
  peOi?: number;
  ceIv?: number | null;
  peIv?: number | null;
  ceDelta?: number | null;
  peDelta?: number | null;
  ceTheta?: number | null;
  peTheta?: number | null;
  ceVega?: number | null;
  peVega?: number | null;
}

function normalizeBrokerIvPct(raw: unknown): number | null {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return null;
  // Normalize decimal IV (e.g. 0.245) to percentage (24.5); Upstox normally returns % already.
  const pct = n < 1.5 ? n * 100 : n;
  // Reject extreme illiquid/stale outlier quotes (e.g. 450% weekend strike prints)
  return pct > 1 && pct <= 150 ? Number(pct.toFixed(2)) : null;
}

function finiteOrNull(raw: unknown): number | null {
  const n = Number(raw);
  return Number.isFinite(n) ? Number(n.toFixed(4)) : null;
}

/**
 * Pure helper: selects ATM strike closest to spotPrice and extracts broker IV, Greeks & PCR.
 */
export function extractAtmBrokerIvSnapshot(params: {
  ticker: string;
  tradeDateIst: string;
  expiryDateIst: string;
  spotPrice: number;
  rows: OptionChainRowForIv[];
  sourceLabel: string;
}): BrokerIvSnapshotInput | null {
  if (!Number.isFinite(params.spotPrice) || params.spotPrice <= 0 || params.rows.length === 0) {
    return null;
  }
  const validRows = params.rows.filter((r) => Number.isFinite(r.strike) && r.strike > 0);
  if (validRows.length === 0) return null;

  let atm = validRows[0];
  let bestDiff = Math.abs(atm.strike - params.spotPrice);
  let totalCeOi = 0;
  let totalPeOi = 0;

  for (const r of validRows) {
    const diff = Math.abs(r.strike - params.spotPrice);
    if (diff < bestDiff) {
      bestDiff = diff;
      atm = r;
    }
    if (Number.isFinite(r.ceOi) && (r.ceOi ?? 0) > 0) totalCeOi += Number(r.ceOi);
    if (Number.isFinite(r.peOi) && (r.peOi ?? 0) > 0) totalPeOi += Number(r.peOi);
  }

  const atmCeIv = normalizeBrokerIvPct(atm.ceIv);
  const atmPeIv = normalizeBrokerIvPct(atm.peIv);
  if (atmCeIv === null && atmPeIv === null) return null;

  const atmAvgIv =
    atmCeIv !== null && atmPeIv !== null
      ? Number(((atmCeIv + atmPeIv) / 2).toFixed(2))
      : atmCeIv ?? atmPeIv;

  return {
    ticker: params.ticker.trim().toUpperCase(),
    tradeDateIst: params.tradeDateIst,
    expiryDateIst: params.expiryDateIst.slice(0, 10),
    spotPrice: Number(params.spotPrice.toFixed(2)),
    atmStrike: Number(atm.strike),
    atmCeIv,
    atmPeIv,
    atmAvgIv,
    atmCeLtp: finiteOrNull(atm.ceLtp),
    atmPeLtp: finiteOrNull(atm.peLtp),
    atmCeDelta: finiteOrNull(atm.ceDelta),
    atmPeDelta: finiteOrNull(atm.peDelta),
    atmCeTheta: finiteOrNull(atm.ceTheta),
    atmPeTheta: finiteOrNull(atm.peTheta),
    atmCeVega: finiteOrNull(atm.ceVega),
    atmPeVega: finiteOrNull(atm.peVega),
    totalCeOi: totalCeOi > 0 ? Math.round(totalCeOi) : null,
    totalPeOi: totalPeOi > 0 ? Math.round(totalPeOi) : null,
    pcrOi: totalCeOi > 0 ? Number((totalPeOi / totalCeOi).toFixed(3)) : null,
    sourceLabel: params.sourceLabel,
  };
}

// Keep active Upstox token strictly in memory only (never written to disk or logs)
let lastSeenUpstoxToken = '';
let snapshotInFlight = false;
let lastBatchAtIso: string | null = null;
let lastBatchSummary: {
  attempted: number;
  saved: number;
  skipped: number;
  cooldownHit: boolean;
  lastError?: string | null;
} | null = null;
let lastEodRunDateIst: string | null = null;
let eodTimer: ReturnType<typeof setInterval> | null = null;

export function setLastSeenUpstoxToken(token: string): void {
  const clean = String(token ?? '').replace(/^Bearer\s+/i, '').trim();
  if (clean) lastSeenUpstoxToken = clean;
}

export function clearLastSeenUpstoxToken(): void {
  lastSeenUpstoxToken = '';
}

export function recordPassiveBrokerIvSnapshot(params: {
  ticker: string;
  expiryDateIst: string;
  spotPrice: number;
  rows: OptionChainRowForIv[];
  sourceLabel: string;
}): boolean {
  if (process.env.NODE_TEST_CONTEXT) return false;
  try {
    const todayIst = getIstClockNow().dateKey;
    const snap = extractAtmBrokerIvSnapshot({
      ticker: params.ticker,
      tradeDateIst: todayIst,
      expiryDateIst: params.expiryDateIst,
      spotPrice: params.spotPrice,
      rows: params.rows,
      sourceLabel: params.sourceLabel,
    });
    if (!snap) return false;
    getAltronOptionStatsDb().upsertBrokerIvSnapshot(snap);
    return true;
  } catch {
    return false;
  }
}

export function getBrokerIvStatus() {
  const counts = getAltronOptionStatsDb().countBrokerIvSnapshots();
  return {
    ...counts,
    tokenReady: lastSeenUpstoxToken.length > 0,
    inFlight: snapshotInFlight,
    cooldownActive: isUpstoxCooldownActive(),
    lastBatchAtIso,
    lastBatchSummary,
    lastEodRunDateIst,
  };
}

export const BROKER_IVP_MIN_DAYS = 10;

export interface BrokerIvComputedStats {
  ticker: string;
  latestDateIst: string;
  ageDays: number;
  isFresh: boolean; // <= 1 calendar day (or weekend tolerance handled via <= 3 on Mon/Sun)
  sourceBadge: 'UPX' | 'DHN' | 'FYR' | 'BRK';
  sourceLabel: string;
  atmAvgIv: number;
  atmCeIv: number | null;
  atmPeIv: number | null;
  skewPct: number | null; // PE IV - CE IV
  pcrOi: number | null;
  atmDeltaCe: number | null;
  atmDeltaPe: number | null;
  atmThetaCe: number | null;
  atmThetaPe: number | null;
  atmVegaCe: number | null;
  atmVegaPe: number | null;
  obsDays: number;
  ivpReady: boolean;
  ivpPct: number | null; // null when obsDays < BROKER_IVP_MIN_DAYS
  ivRankPct: number | null;
  ivLowPct: number;
  ivHighPct: number;
  ivSeries: number[];
}

export function deriveBrokerSourceBadge(sourceLabel?: string | null): 'UPX' | 'DHN' | 'FYR' | 'BRK' {
  const s = String(sourceLabel || '').toUpperCase();
  if (s.includes('UPSTOX')) return 'UPX';
  if (s.includes('DHAN')) return 'DHN';
  if (s.includes('FYERS')) return 'FYR';
  return 'BRK';
}

export function computeBrokerIvAgeDays(tradeDateIst: string, todayIst: string): number {
  const t1 = Date.parse(`${tradeDateIst.slice(0, 10)}T00:00:00Z`);
  const t2 = Date.parse(`${todayIst.slice(0, 10)}T00:00:00Z`);
  if (!Number.isFinite(t1) || !Number.isFinite(t2)) return 999;
  return Math.max(0, Math.round((t2 - t1) / 86_400_000));
}

/**
 * Pure helper: computes true Broker IVP, IV Rank, Skew & freshness strictly from
 * real broker_iv_snapshots rows (never mixes synthetic BS IV).
 */
export function computeBrokerIvStatsFromRows(
  rows: BrokerIvSnapshotRow[],
  todayIst: string,
  minDaysForIvp = BROKER_IVP_MIN_DAYS
): BrokerIvComputedStats | null {
  const valid = rows
    .filter(
      (r) =>
        typeof r.atmAvgIv === 'number' &&
        Number.isFinite(r.atmAvgIv) &&
        r.atmAvgIv > 0 &&
        r.atmAvgIv <= 150
    )
    .sort((a, b) => a.tradeDateIst.localeCompare(b.tradeDateIst));
  if (valid.length === 0) return null;

  // Deduplicate by tradeDateIst (keep latest row per day)
  const byDay = new Map<string, BrokerIvSnapshotRow>();
  for (const r of valid) byDay.set(r.tradeDateIst.slice(0, 10), r);
  const daily = Array.from(byDay.values()).sort((a, b) => a.tradeDateIst.localeCompare(b.tradeDateIst));
  const latest = daily[daily.length - 1];
  const ivVals = daily.map((d) => Number(d.atmAvgIv));
  const currIv = Number(latest.atmAvgIv);
  const low = Math.min(...ivVals);
  const high = Math.max(...ivVals);
  const obsDays = daily.length;
  const ivpReady = obsDays >= minDaysForIvp;
  const ivpPct = ivpReady
    ? Number(((ivVals.filter((v) => v < currIv).length / obsDays) * 100).toFixed(1))
    : null;
  const ivRankPct = ivpReady && high > low
    ? Number((((currIv - low) / (high - low)) * 100).toFixed(1))
    : ivpReady
    ? 50
    : null;

  const ageDays = computeBrokerIvAgeDays(latest.tradeDateIst, todayIst);
  // Weekend tolerance: up to 3 calendar days (Fri -> Mon) counts as fresh
  const isFresh = ageDays <= 3;
  const ceIv = latest.atmCeIv ?? null;
  const peIv = latest.atmPeIv ?? null;
  const skewPct = ceIv !== null && peIv !== null ? Number((peIv - ceIv).toFixed(2)) : null;

  return {
    ticker: latest.ticker.toUpperCase(),
    latestDateIst: latest.tradeDateIst.slice(0, 10),
    ageDays,
    isFresh,
    sourceBadge: deriveBrokerSourceBadge(latest.sourceLabel),
    sourceLabel: latest.sourceLabel || 'Broker IV',
    atmAvgIv: Number(currIv.toFixed(1)),
    atmCeIv: ceIv !== null ? Number(ceIv.toFixed(1)) : null,
    atmPeIv: peIv !== null ? Number(peIv.toFixed(1)) : null,
    skewPct,
    pcrOi: latest.pcrOi ?? null,
    atmDeltaCe: latest.atmCeDelta ?? null,
    atmDeltaPe: latest.atmPeDelta ?? null,
    atmThetaCe: latest.atmCeTheta ?? null,
    atmThetaPe: latest.atmPeTheta ?? null,
    atmVegaCe: latest.atmCeVega ?? null,
    atmVegaPe: latest.atmPeVega ?? null,
    obsDays,
    ivpReady,
    ivpPct,
    ivRankPct,
    ivLowPct: Number(low.toFixed(1)),
    ivHighPct: Number(high.toFixed(1)),
    ivSeries: ivVals.slice(-20).map((v) => Number(v.toFixed(1))),
  };
}

export function getBrokerIvStatsForTicker(ticker: string): BrokerIvComputedStats | null {
  const clean = String(ticker ?? '').trim().toUpperCase();
  if (!clean) return null;
  const rows = getAltronOptionStatsDb().listBrokerIvHistory(clean, 252);
  return computeBrokerIvStatsFromRows(rows, getIstClockNow().dateKey);
}

export function getBrokerIvHistory(ticker: string, limit = 90): BrokerIvSnapshotRow[] {
  const clean = String(ticker ?? '').trim().toUpperCase();
  if (!clean) return [];
  return getAltronOptionStatsDb().listBrokerIvHistory(clean, limit);
}

function selectTargetTickers(maxTickers: number, explicit?: string[]): string[] {
  if (explicit && explicit.length > 0) {
    return Array.from(new Set(explicit.map((t) => t.trim().toUpperCase()).filter(Boolean))).slice(0, maxTickers);
  }
  const seen = new Set<string>();
  const out: string[] = [];
  const push = (t: string) => {
    const u = String(t ?? '').trim().toUpperCase();
    if (!u || seen.has(u) || out.length >= maxTickers) return;
    seen.add(u);
    out.push(u);
  };
  try {
    const openHm = listHmLifecycleTrades({ status: 'OPEN', fnoOnly: true, limit: 100 });
    for (const t of openHm) push(t.ticker);
  } catch {
    // Non-fatal
  }
  try {
    const scan = scanIvAndVrp({ minObs: 1 });
    for (const r of scan.rows) push(r.ticker);
  } catch {
    // Non-fatal
  }
  return out;
}

export async function runBrokerIvSnapshotBatch(params?: {
  tickers?: string[];
  maxTickers?: number;
  brokerConfig?: ServerBrokerConfig | null;
}): Promise<{
  ok: boolean;
  attempted: number;
  saved: number;
  skipped: number;
  cooldownHit: boolean;
  error?: string;
  status: ReturnType<typeof getBrokerIvStatus>;
}> {
  if (snapshotInFlight) {
    return {
      ok: false,
      attempted: 0,
      saved: 0,
      skipped: 0,
      cooldownHit: false,
      error: 'Broker IV snapshot batch already running.',
      status: getBrokerIvStatus(),
    };
  }
  const incomingToken =
    params?.brokerConfig?.brokerId === 'UPSTOX' && params.brokerConfig.accessToken
      ? String(params.brokerConfig.accessToken).replace(/^Bearer\s+/i, '').trim()
      : '';
  const token = incomingToken || lastSeenUpstoxToken;
  if (incomingToken) setLastSeenUpstoxToken(incomingToken);

  if (!token) {
    return {
      ok: false,
      attempted: 0,
      saved: 0,
      skipped: 0,
      cooldownHit: false,
      error: 'Upstox access token required (connect Upstox in Broker Settings first).',
      status: getBrokerIvStatus(),
    };
  }
  if (isUpstoxCooldownActive()) {
    return {
      ok: false,
      attempted: 0,
      saved: 0,
      skipped: 0,
      cooldownHit: true,
      error: 'Upstox HTTP 429 cooldown active — try again shortly.',
      status: getBrokerIvStatus(),
    };
  }

  const maxTickers = Math.max(1, Math.min(250, Math.round(params?.maxTickers ?? 220)));
  const targets = selectTargetTickers(maxTickers, params?.tickers);
  const cfg: ServerBrokerConfig = { brokerId: 'UPSTOX', accessToken: token };
  const todayIst = getIstClockNow().dateKey;

  const spotByTicker = new Map<string, { spot: number; expiry?: string }>();
  try {
    const scan = scanIvAndVrp({ minObs: 1 });
    for (const r of scan.rows) {
      spotByTicker.set(r.ticker.toUpperCase(), {
        spot: r.latestSpot,
        expiry: r.latestExpiry && r.latestExpiry >= todayIst ? r.latestExpiry : undefined,
      });
    }
  } catch {
    // Non-fatal
  }

  snapshotInFlight = true;
  let attempted = 0;
  let saved = 0;
  let skipped = 0;
  let cooldownHit = false;
  let lastError: string | null = null;
  try {
    for (const ticker of targets) {
      if (isUpstoxCooldownActive()) {
        cooldownHit = true;
        break;
      }
      attempted++;
      try {
        const meta = spotByTicker.get(ticker);
        let expiry = meta?.expiry;
        if (!expiry) {
          const resolved = await resolveUpstoxFoContractMeta({ underlying: ticker, instrument: 'FUT' });
          expiry = resolved?.expiryDate;
        }
        if (!expiry || expiry < todayIst) {
          skipped++;
          continue;
        }
        const chain = await tryFetchBrokerOptionChain({
          querySymbol: ticker,
          isIndex: ticker === 'NIFTY' || ticker === 'BANKNIFTY' || ticker === 'FINNIFTY',
          expiry,
          spotPrice: meta?.spot ?? 1000,
          brokerConfig: cfg,
        });
        if (!chain || 'error' in chain || !Array.isArray(chain.rows) || chain.rows.length === 0) {
          if (chain && 'error' in chain && chain.error) {
            lastError = `${ticker}: ${chain.error}`;
            if (String(chain.error).includes('429')) {
              cooldownHit = true;
              break;
            }
          }
          skipped++;
          continue;
        }
        const snap = extractAtmBrokerIvSnapshot({
          ticker,
          tradeDateIst: todayIst,
          expiryDateIst: expiry,
          spotPrice: Number(chain.spotPrice || meta?.spot || 0),
          rows: chain.rows,
          sourceLabel: chain.sourceLabel || 'UPSTOX_CHAIN',
        });
        if (snap) {
          getAltronOptionStatsDb().upsertBrokerIvSnapshot(snap);
          saved++;
        } else {
          skipped++;
        }
      } catch (err) {
        lastError = `${ticker}: ${err instanceof Error ? err.message : 'fetch failed'}`;
        skipped++;
      }
      // Gentle pacing (~2 req/sec max) to avoid triggering HTTP 429
      await new Promise((r) => setTimeout(r, 450));
    }
    lastBatchAtIso = new Date().toISOString();
    lastBatchSummary = { attempted, saved, skipped, cooldownHit, lastError };
  } finally {
    snapshotInFlight = false;
  }
  return {
    ok: true,
    attempted,
    saved,
    skipped,
    cooldownHit,
    ...(lastError && saved === 0 ? { error: lastError } : {}),
    status: getBrokerIvStatus(),
  };
}

/**
 * Starts a low-overhead EOD scheduler that captures all ~200+ F&O tickers' real broker IV
 * once per non-holiday weekday between 15:32-15:50 IST when Upstox is connected.
 */
export function startBrokerIvEodScheduler(): void {
  if (eodTimer || process.env.NODE_TEST_CONTEXT) return;
  eodTimer = setInterval(() => {
    const clock = getIstClockNow();
    if (!clock.isWeekday || clock.isHoliday) return;
    if (clock.hhmm < 1532 || clock.hhmm > 1550) return;
    if (lastEodRunDateIst === clock.dateKey || !lastSeenUpstoxToken || snapshotInFlight) return;
    lastEodRunDateIst = clock.dateKey;
    void runBrokerIvSnapshotBatch({ maxTickers: 220 });
  }, 60_000);
  if (typeof eodTimer.unref === 'function') eodTimer.unref();
}
