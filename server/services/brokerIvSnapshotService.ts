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
  return pct > 1 && pct < 500 ? Number(pct.toFixed(2)) : null;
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
    const scan = scanIvAndVrp({ minObs: 5 });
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

  const maxTickers = Math.max(1, Math.min(40, Math.round(params?.maxTickers ?? 30)));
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
 * Starts a low-overhead EOD scheduler that captures up to 30 real broker IV snapshots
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
    void runBrokerIvSnapshotBatch({ maxTickers: 30 });
  }, 60_000);
  if (typeof eodTimer.unref === 'function') eodTimer.unref();
}
