import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import type {
  ChartDerivativeMeta,
  ChartInterval,
  ChartOhlcvBar,
  ChartOhlcvResponse,
  MarketDataset,
} from '../../src/types/market.ts';
import { NIFTY_FNO_SET, NIFTY_FNO_TICKERS } from '../../src/data/nseUniverses.ts';
import { brokerTrafficController, type ConfiguredBrokerCredential, type TrafficBrokerId, type TrafficPriority } from './brokerTrafficController.ts';
import { getEligibleBrokersForJob } from './brokerSessionPool.ts';
import { getResampleFetchSpec, resampleOhlcvBars } from '../../src/components/Charts/chartPhase2Helpers.ts';
import {
  aggregateDailyBarsToPeriod,
  buildFyersHistoryPlan,
} from '../../src/utils/fyersHistoryHelper.ts';
import {
  extractUnderlyingFromAnySymbol,
  isFnoContractSymbol,
  makeNearFuturesSymbol,
  makeNextFuturesSymbol,
  makeOptionContractSymbol,
  makeStraddleSymbol,
  normalizeBrokerTickSymbol,
  parseVirtualFnoSymbol,
} from '../../src/utils/liveTickBarUpdater.ts';
import {
  inferStrikeStep,
  NSE_FNO_LOT_SIZES,
  resolveExpiryDate,
  resolveLotSize,
} from '../engines/strategy/strikeExpiryResolver.ts';
import {
  buildFyersAuthHeader,
  buildFyersFuturesSymbol,
  fetchFyersOptionChainDetailed,
  fyersRateLimiter,
} from './fyersRateLimiter.ts';
import { getIstClockNow } from './nseMarketClock.ts';
import {
  fetchFivePaisaHistoricalBars,
  getFivePaisaScripMaster,
  matchFivePaisaScrip,
} from './fivePaisaService.ts';

const CACHE_DIR = path.resolve(process.cwd(), '.cache');
const UPSTOX_FO_CACHE_FILE = path.join(CACHE_DIR, 'upstox-nse-fo-v2.json');
const UPSTOX_EQ_CACHE_FILE = path.join(CACHE_DIR, 'upstox-nse-eq-v1.json');
const DHAN_FO_CACHE_FILE = path.join(CACHE_DIR, 'dhan-fno-master-v1.json');
const MASTER_TTL_MS = 12 * 60 * 60 * 1000; // 12h instrument master TTL

export interface FnoBrokerMeta {
  brokerId?: string;
  apiKey?: string;
  accessToken?: string;
  clientId?: string;
  dataBrokerId?: string;
  dataApiKey?: string;
  dataAccessToken?: string;
  dataClientId?: string;
  extraBrokers?: ConfiguredBrokerCredential[];
  preferredBrokerId?: TrafficBrokerId;
  priority?: TrafficPriority;
}

export const FNO_ELIGIBLE_INDICES = new Set([
  'NIFTY 50',
  'NIFTY',
  'NIFTY50',
  'BANK NIFTY',
  'BANKNIFTY',
  'NIFTY BANK',
  'NIFTY FIN SERVICE',
  'FINNIFTY',
  'NIFTY MIDCAP 100',
  'MIDCPNIFTY',
  'NIFTYFPI',
  'NIFTY FPI 150',
  'SENSEX',
  'BSE SENSEX',
]);

export function isAnyFnoEligibleSymbol(symbolOrTicker: string): boolean {
  if (!symbolOrTicker) return false;
  if (isFnoContractSymbol(symbolOrTicker)) return true;
  const underlying = extractUnderlyingFromAnySymbol(symbolOrTicker);
  if (FNO_ELIGIBLE_INDICES.has(underlying)) return true;
  const compact = underlying.replace(/\s+/g, '');
  if (FNO_ELIGIBLE_INDICES.has(compact)) return true;
  return NIFTY_FNO_SET.has(underlying) || NIFTY_FNO_SET.has(compact);
}

export function toNseUnderlyingCode(symbolOrTicker: string): string {
  const clean = normalizeBrokerTickSymbol(symbolOrTicker);
  if (clean === 'NIFTY 50' || clean === 'NIFTY50') return 'NIFTY';
  if (clean === 'BANK NIFTY' || clean === 'NIFTY BANK') return 'BANKNIFTY';
  if (clean === 'NIFTY FIN SERVICE' || clean === 'FINNIFTY') return 'FINNIFTY';
  if (clean === 'NIFTY MIDCAP 100' || clean === 'MIDCPNIFTY') return 'MIDCPNIFTY';
  if (clean === 'SENSEX' || clean === 'BSE SENSEX') return 'SENSEX';
  return clean.replace(/\s+/g, '');
}

export interface ParsedFnoRequest {
  isFnoContract: boolean;
  kind: 'SPOT' | 'FUT' | 'OPT' | 'STRADDLE';
  underlying: string;
  nseCode: string;
  expiryDate?: string;
  expirySelector?: string; // 'NEAR' | 'NEXT' | 'YYYY-MM-DD'
  strike?: number;
  optionType?: 'CE' | 'PE' | 'STRADDLE';
  rawContractSymbol?: string;
}

export function parseFnoRequestSymbol(rawSymbol: string, nowIso = new Date().toISOString()): ParsedFnoRequest {
  const virtual = parseVirtualFnoSymbol(rawSymbol);
  if (virtual) {
    const nseCode = toNseUnderlyingCode(virtual.underlying);
    let expiryDate: string | undefined;
    if (virtual.kind === 'FUT') {
      if (virtual.expirySelector === 'NEAR') {
        expiryDate = resolveExpiryDate(nowIso, 'CURRENT_MONTH', nseCode);
      } else if (virtual.expirySelector === 'NEXT') {
        expiryDate = resolveExpiryDate(nowIso, 'NEXT_MONTH', nseCode);
      } else if (/^\d{4}-\d{2}-\d{2}$/.test(virtual.expirySelector)) {
        expiryDate = virtual.expirySelector;
      } else {
        expiryDate = resolveExpiryDate(nowIso, 'CURRENT_MONTH', nseCode);
      }
    } else if (/^\d{4}-\d{2}-\d{2}$/.test(virtual.expirySelector)) {
      expiryDate = virtual.expirySelector;
    } else {
      expiryDate = resolveExpiryDate(nowIso, 'CURRENT_WEEK', nseCode);
    }

    return {
      isFnoContract: true,
      kind: virtual.kind,
      underlying: virtual.underlying,
      nseCode,
      expiryDate,
      expirySelector: virtual.expirySelector,
      strike: virtual.strike,
      optionType: virtual.kind === 'STRADDLE' ? 'STRADDLE' : virtual.optionType,
    };
  }

  const trimmed = rawSymbol.trim().toUpperCase();
  if (isFnoContractSymbol(trimmed)) {
    const underlying = extractUnderlyingFromAnySymbol(trimmed);
    const nseCode = toNseUnderlyingCode(underlying);
    const bare = trimmed.replace(/^(NSE|NFO|BSE|BFO):/, '');
    if (bare.endsWith('FUT')) {
      return {
        isFnoContract: true,
        kind: 'FUT',
        underlying,
        nseCode,
        expiryDate: resolveExpiryDate(nowIso, 'CURRENT_MONTH', nseCode),
        rawContractSymbol: trimmed.includes(':') ? trimmed : `${nseCode === 'SENSEX' ? 'BSE' : 'NSE'}:${bare}`,
      };
    }
    const optMatch = bare.match(/(CE|PE)$/);
    const strikeMatch = bare.match(/(\d+(?:\.\d+)?)(CE|PE)$/);
    return {
      isFnoContract: true,
      kind: 'OPT',
      underlying,
      nseCode,
      strike: strikeMatch ? Number(strikeMatch[1]) : undefined,
      optionType: optMatch ? (optMatch[1] as 'CE' | 'PE') : undefined,
      rawContractSymbol: trimmed.includes(':') ? trimmed : `${nseCode === 'SENSEX' ? 'BSE' : 'NSE'}:${bare}`,
    };
  }

  const underlying = normalizeBrokerTickSymbol(rawSymbol);
  return {
    isFnoContract: false,
    kind: 'SPOT',
    underlying,
    nseCode: toNseUnderlyingCode(underlying),
  };
}

function buildFyersOptionFallbackSymbol(
  nseCode: string,
  expiryIso: string,
  strike: number,
  optionType: 'CE' | 'PE'
): string {
  const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
  const dt = new Date(`${expiryIso}T00:00:00Z`);
  const yy = Number.isNaN(dt.getTime()) ? '26' : String(dt.getUTCFullYear()).slice(-2);
  const mmm = Number.isNaN(dt.getTime()) ? 'DEC' : MONTHS[dt.getUTCMonth()] ?? 'DEC';
  const k = Number.isInteger(strike) ? String(strike) : String(Number(strike.toFixed(2)));
  const exch = nseCode === 'SENSEX' ? 'BSE' : 'NSE';
  return `${exch}:${nseCode}${yy}${mmm}${k}${optionType}`;
}

// =============================================================================
// UPSTOX NSE_FO INSTRUMENT MASTER + HISTORICAL CANDLES
// =============================================================================

interface UpstoxFoInstrument {
  instrument_key: string;
  trading_symbol: string;
  name: string;
  asset_symbol?: string;
  underlying_symbol?: string;
  instrument_type: 'FUT' | 'CE' | 'PE' | string;
  expiry: number; // ms epoch
  strike_price?: number;
  lot_size?: number;
  segment: string;
}

let upstoxFoCache: { fetchedAt: number; items: UpstoxFoInstrument[] } | null = null;
let upstoxFoInFlight: Promise<UpstoxFoInstrument[]> | null = null;

async function getUpstoxFoMaster(): Promise<UpstoxFoInstrument[]> {
  if (upstoxFoCache && Date.now() - upstoxFoCache.fetchedAt < MASTER_TTL_MS && upstoxFoCache.items.length > 0) {
    return upstoxFoCache.items;
  }
  try {
    if (fs.existsSync(UPSTOX_FO_CACHE_FILE)) {
      const stat = fs.statSync(UPSTOX_FO_CACHE_FILE);
      if (Date.now() - stat.mtimeMs < MASTER_TTL_MS) {
        const parsed = JSON.parse(fs.readFileSync(UPSTOX_FO_CACHE_FILE, 'utf8')) as UpstoxFoInstrument[];
        if (Array.isArray(parsed) && parsed.length > 0) {
          upstoxFoCache = { fetchedAt: stat.mtimeMs, items: parsed };
          return parsed;
        }
      }
    }
  } catch {}

  if (upstoxFoInFlight) return upstoxFoInFlight;
  upstoxFoInFlight = (async () => {
    try {
      const resp = await fetch('https://assets.upstox.com/market-quote/instruments/exchange/NSE.json.gz', {
        signal: AbortSignal.timeout(15000),
      });
      if (!resp.ok) return upstoxFoCache?.items ?? [];
      const buf = Buffer.from(await resp.arrayBuffer());
      const rawJson = zlib.gunzipSync(buf).toString('utf8');
      const all = JSON.parse(rawJson) as Array<Record<string, any>>;
      const fo: UpstoxFoInstrument[] = [];
      for (const r of all) {
        if (r?.segment !== 'NSE_FO' && r?.segment !== 'BSE_FO') continue;
        if (!r?.instrument_key) continue;
        fo.push({
          instrument_key: String(r.instrument_key),
          trading_symbol: String(r.trading_symbol || '').toUpperCase(),
          name: String(r.name || '').toUpperCase(),
          asset_symbol: r.asset_symbol ? String(r.asset_symbol).toUpperCase() : undefined,
          underlying_symbol: r.underlying_symbol ? String(r.underlying_symbol).toUpperCase() : undefined,
          instrument_type: String(r.instrument_type || '').toUpperCase(),
          expiry: Number(r.expiry || 0),
          strike_price: r.strike_price !== undefined ? Number(r.strike_price) : undefined,
          lot_size: r.lot_size !== undefined && Number(r.lot_size) > 0 ? Number(r.lot_size) : undefined,
          segment: String(r.segment),
        });
      }
      if (fo.length > 0) {
        upstoxFoCache = { fetchedAt: Date.now(), items: fo };
        try {
          fs.mkdirSync(CACHE_DIR, { recursive: true });
          fs.writeFileSync(UPSTOX_FO_CACHE_FILE, JSON.stringify(fo), 'utf8');
        } catch {}
      }
      return fo;
    } catch {
      return upstoxFoCache?.items ?? [];
    } finally {
      upstoxFoInFlight = null;
    }
  })();

  return upstoxFoInFlight;
}

export interface UpstoxFuturesContractSpec {
  underlying: string;
  expiryDateIst: string;
  seriesRank: 'NEAR' | 'NEXT';
  tradingSymbol: string;
  instrumentKey: string;
  fyersSymbol: string | null;
  lotSize: number;
  isIndex: boolean;
}

const FUTURES_INDEX_SET = new Set(['NIFTY', 'BANKNIFTY', 'FINNIFTY', 'MIDCPNIFTY', 'NIFTYNXT50', 'NIFTYFPI']);

/**
 * Enumerates active NSE_FO near-month and next-month FUT contracts from Upstox's
 * cached F&O master (0 per-symbol REST calls). Used to seed futures_warehouse.db
 * and live Zero-429 WS recording.
 */
export async function listUpstoxFuturesContracts(
  todayIst = toIstDateFromMs(Date.now())
): Promise<UpstoxFuturesContractSpec[]> {
  const master = await getUpstoxFoMaster();
  const byUnderlying = new Map<string, UpstoxFoInstrument[]>();

  for (const item of master) {
    if (item.segment !== 'NSE_FO' || item.instrument_type !== 'FUT') continue;
    const expiryDate = toIstDateFromMs(item.expiry);
    if (!expiryDate || expiryDate < todayIst) continue;
    const underlying = String(item.underlying_symbol || item.asset_symbol || item.name || '')
      .trim()
      .toUpperCase();
    if (!underlying) continue;
    const list = byUnderlying.get(underlying) ?? [];
    list.push(item);
    byUnderlying.set(underlying, list);
  }

  const out: UpstoxFuturesContractSpec[] = [];
  for (const [underlying, list] of byUnderlying.entries()) {
    const sorted = list.sort((a, b) => a.expiry - b.expiry).slice(0, 2);
    sorted.forEach((c, idx) => {
      const expiryDateIst = toIstDateFromMs(c.expiry);
      let fyersSym: string | null = null;
      try {
        fyersSym = buildFyersFuturesSymbol(underlying, expiryDateIst);
      } catch {
        fyersSym = null;
      }
      out.push({
        underlying,
        expiryDateIst,
        seriesRank: idx === 0 ? 'NEAR' : 'NEXT',
        tradingSymbol: c.trading_symbol || `${underlying} ${expiryDateIst} FUT`,
        instrumentKey: c.instrument_key,
        fyersSymbol: fyersSym,
        lotSize: Math.max(1, Math.round(Number(c.lot_size ?? 1))),
        isIndex: FUTURES_INDEX_SET.has(underlying),
      });
    });
  }

  return out.sort((a, b) => {
    if (a.isIndex !== b.isIndex) return a.isIndex ? -1 : 1;
    if (a.underlying !== b.underlying) return a.underlying.localeCompare(b.underlying);
    return a.expiryDateIst.localeCompare(b.expiryDateIst);
  });
}

function toIstDateFromMs(ms: number): string {
  return new Date(ms + 330 * 60_000).toISOString().slice(0, 10);
}

function mapIntervalToUpstox(interval: ChartInterval): {
  baseInterval: ChartInterval;
  upstoxUnit: string;
  isIntraday: boolean;
  bucketMinutes?: number;
  aggregateTo?: 'week' | 'month';
} {
  switch (interval) {
    case '1m':
      return { baseInterval: '1m', upstoxUnit: '1minute', isIntraday: true };
    case '3m':
      return { baseInterval: '1m', upstoxUnit: '1minute', isIntraday: true, bucketMinutes: 3 };
    case '5m':
      return { baseInterval: '5m', upstoxUnit: '1minute', isIntraday: true, bucketMinutes: 5 };
    case '15m':
      return { baseInterval: '15m', upstoxUnit: '1minute', isIntraday: true, bucketMinutes: 15 };
    case '30m':
      return { baseInterval: '30m', upstoxUnit: '30minute', isIntraday: true };
    case '75m':
      return { baseInterval: '15m', upstoxUnit: '1minute', isIntraday: true, bucketMinutes: 75 };
    case '1h':
      return { baseInterval: '1h', upstoxUnit: '30minute', isIntraday: true, bucketMinutes: 60 };
    case '2h':
      return { baseInterval: '2h', upstoxUnit: '30minute', isIntraday: true, bucketMinutes: 120 };
    case '4h':
      return { baseInterval: '4h', upstoxUnit: '30minute', isIntraday: true, bucketMinutes: 240 };
    case '1w':
      return { baseInterval: '1d', upstoxUnit: 'day', isIntraday: false, aggregateTo: 'week' };
    case '1M':
      return { baseInterval: '1d', upstoxUnit: 'day', isIntraday: false, aggregateTo: 'month' };
    case '1d':
    default:
      return { baseInterval: '1d', upstoxUnit: 'day', isIntraday: false };
  }
}

export function splitDateRangeChunks(
  fromIso: string,
  toIso: string,
  maxInclusiveDays = 27
): Array<{ fromDate: string; toDate: string }> {
  if (!fromIso || !toIso || fromIso > toIso) return [];
  const chunks: Array<{ fromDate: string; toDate: string }> = [];
  let cursor = Date.parse(`${fromIso}T00:00:00Z`);
  const end = Date.parse(`${toIso}T00:00:00Z`);
  if (!Number.isFinite(cursor) || !Number.isFinite(end)) return [];
  const stepMs = Math.max(1, maxInclusiveDays) * 86_400_000;
  while (cursor <= end) {
    const chunkEnd = Math.min(end, cursor + stepMs - 86_400_000);
    chunks.push({
      fromDate: toIstDateFromMs(cursor),
      toDate: toIstDateFromMs(chunkEnd),
    });
    cursor = chunkEnd + 86_400_000;
  }
  return chunks;
}

export interface UpstoxRateBudgetSnapshot {
  used1m: number;
  cap1m: number;
  used30m: number;
  cap30m: number;
  remaining30m: number;
  resetInSec: number;
  cooldownRemainingSec: number;
  isCooldownActive: boolean;
}

const UPSTOX_CAP_1M = 120;
const UPSTOX_CAP_30M = 1400;
const UPSTOX_MIN_SPACING_MS = 180; // ~5.5 req/sec safe spacing
const UPSTOX_429_COOLDOWN_MS = 120_000;
const upstoxRequestTimestamps: number[] = [];
let upstoxCooldownUntilMs = 0;
let upstoxLastRequestStartMs = 0;
let upstoxQueueTail: Promise<void> = Promise.resolve();

function pruneUpstoxBudget(nowMs = Date.now()): void {
  const cutoff = nowMs - 30 * 60_000;
  let drop = 0;
  while (drop < upstoxRequestTimestamps.length && upstoxRequestTimestamps[drop] < cutoff) {
    drop++;
  }
  if (drop > 0) upstoxRequestTimestamps.splice(0, drop);
}

export function recordUpstoxHttpRequest(nowMs = Date.now()): void {
  upstoxRequestTimestamps.push(nowMs);
  pruneUpstoxBudget(nowMs);
}

export function recordUpstox429Cooldown(durationMs = UPSTOX_429_COOLDOWN_MS): void {
  const until = Date.now() + durationMs;
  if (until > upstoxCooldownUntilMs) {
    upstoxCooldownUntilMs = until;
  }
  brokerTrafficController.record429('UPSTOX', `Upstox HTTP 429 — paused ${Math.round(durationMs / 1000)}s.`);
}

export function isUpstoxCooldownActive(nowMs = Date.now()): boolean {
  return upstoxCooldownUntilMs > nowMs;
}

export async function acquireUpstoxSlot(): Promise<{ allowed: boolean; reason?: string }> {
  let release!: () => void;
  const prev = upstoxQueueTail;
  upstoxQueueTail = new Promise<void>((resolve) => {
    release = resolve;
  });
  await prev;
  try {
    const now = Date.now();
    if (upstoxCooldownUntilMs > now) {
      const remSec = Math.ceil((upstoxCooldownUntilMs - now) / 1000);
      return { allowed: false, reason: `Upstox HTTP 429 cooldown active (${remSec}s remaining)` };
    }
    pruneUpstoxBudget(now);
    if (upstoxRequestTimestamps.length >= UPSTOX_CAP_30M) {
      return { allowed: false, reason: 'Upstox 30-min rate budget reached' };
    }
    const cutoff1m = now - 60_000;
    let used1m = 0;
    for (let i = upstoxRequestTimestamps.length - 1; i >= 0; i--) {
      if (upstoxRequestTimestamps[i] >= cutoff1m) used1m++;
      else break;
    }
    if (used1m >= UPSTOX_CAP_1M) {
      const oldestIn1m = upstoxRequestTimestamps[upstoxRequestTimestamps.length - used1m];
      const waitMs = Math.max(200, Math.min(5000, oldestIn1m + 60_000 - now));
      await new Promise((r) => setTimeout(r, waitMs));
      if (upstoxCooldownUntilMs > Date.now()) {
        const remSec = Math.ceil((upstoxCooldownUntilMs - Date.now()) / 1000);
        return { allowed: false, reason: `Upstox HTTP 429 cooldown active (${remSec}s remaining)` };
      }
    }
    const elapsed = Date.now() - upstoxLastRequestStartMs;
    if (elapsed < UPSTOX_MIN_SPACING_MS) {
      await new Promise((r) => setTimeout(r, UPSTOX_MIN_SPACING_MS - elapsed));
    }
    const stamp = Date.now();
    upstoxLastRequestStartMs = stamp;
    recordUpstoxHttpRequest(stamp);
    return { allowed: true };
  } finally {
    release();
  }
}

export function getUpstoxRateBudgetSnapshot(nowMs = Date.now()): UpstoxRateBudgetSnapshot {
  pruneUpstoxBudget(nowMs);
  const cutoff1m = nowMs - 60_000;
  let used1m = 0;
  for (let i = upstoxRequestTimestamps.length - 1; i >= 0; i--) {
    if (upstoxRequestTimestamps[i] >= cutoff1m) used1m++;
    else break;
  }
  const used30m = upstoxRequestTimestamps.length;
  const remaining30m = Math.max(0, UPSTOX_CAP_30M - used30m);
  const resetInSec =
    used30m > 0
      ? Math.max(0, Math.ceil((upstoxRequestTimestamps[0] + 30 * 60_000 - nowMs) / 1000))
      : 0;
  const cooldownRemainingSec =
    upstoxCooldownUntilMs > nowMs
      ? Math.ceil((upstoxCooldownUntilMs - nowMs) / 1000)
      : 0;
  return {
    used1m,
    cap1m: UPSTOX_CAP_1M,
    used30m,
    cap30m: UPSTOX_CAP_30M,
    remaining30m,
    resetInSec,
    cooldownRemainingSec,
    isCooldownActive: cooldownRemainingSec > 0,
  };
}

export interface FnoFetchDiagnostic {
  httpStatus?: number;
  error?: string;
  isAuthError?: boolean;
  isRateLimit?: boolean;
  isEmpty?: boolean;
}

async function fetchUpstoxFoCandles(
  req: ParsedFnoRequest,
  interval: ChartInterval,
  range: string,
  accessToken: string,
  explicitDates?: { fromDate?: string; toDate?: string; skipIntraday?: boolean }
): Promise<{ bars: ChartOhlcvBar[]; brokerSymbol: string; diagnostic?: FnoFetchDiagnostic } | null> {
  const master = await getUpstoxFoMaster();
  if (master.length === 0) return null;

  const targetCode = req.nseCode;
  const candidates = master.filter((m) => {
    const u = m.underlying_symbol || m.asset_symbol || m.name;
    return u === targetCode || m.name === targetCode;
  });
  if (candidates.length === 0) return null;

  let chosen: UpstoxFoInstrument | undefined;
  if (req.kind === 'FUT') {
    const futs = candidates
      .filter((c) => c.instrument_type === 'FUT')
      .sort((a, b) => a.expiry - b.expiry);
    if (futs.length > 0) {
      if (req.expirySelector === 'NEXT' && futs.length > 1) {
        chosen = futs[1];
      } else if (req.expiryDate) {
        chosen =
          futs.find((f) => toIstDateFromMs(f.expiry) === req.expiryDate) ||
          futs.find((f) => toIstDateFromMs(f.expiry).slice(0, 7) === req.expiryDate!.slice(0, 7)) ||
          futs[0];
      } else {
        chosen = futs[0];
      }
    }
  } else if (req.kind === 'OPT' && req.strike && req.optionType) {
    const opts = candidates
      .filter(
        (c) =>
          c.instrument_type === req.optionType &&
          c.strike_price !== undefined &&
          Math.abs(c.strike_price - req.strike!) < 0.05
      )
      .sort((a, b) => a.expiry - b.expiry);
    if (opts.length > 0) {
      chosen = req.expiryDate
        ? opts.find((o) => toIstDateFromMs(o.expiry) === req.expiryDate) || opts[0]
        : opts[0];
    }
  }

  if (!chosen) {
    return { bars: [], brokerSymbol: req.nseCode, diagnostic: { error: `No Dhan contract match for ${req.nseCode} ${req.strike ?? ''} ${req.optionType ?? ''}` } };
  }

  return fetchUpstoxCandlesByKey(
    chosen.instrument_key,
    chosen.trading_symbol || chosen.instrument_key,
    interval,
    range,
    accessToken,
    explicitDates
  );
}

async function fetchUpstoxCandlesByKey(
  instrumentKey: string,
  brokerSymbol: string,
  interval: ChartInterval,
  range: string,
  accessToken: string,
  explicitDates?: { fromDate?: string; toDate?: string; skipIntraday?: boolean }
): Promise<{ bars: ChartOhlcvBar[]; brokerSymbol: string; diagnostic?: FnoFetchDiagnostic }> {
  const spec = mapIntervalToUpstox(interval);
  const daysBack = spec.isIntraday
    ? range === '1d'
      ? 3
      : range === '5d'
      ? 7
      : range === '59d'
      ? 59
      : 28
    : range === '3mo'
    ? 95
    : range === '6mo'
    ? 190
    : 365;
  const toDate =
    explicitDates?.toDate && /^\d{4}-\d{2}-\d{2}$/.test(explicitDates.toDate)
      ? explicitDates.toDate
      : toIstDateFromMs(Date.now());
  const fromDate =
    explicitDates?.fromDate && /^\d{4}-\d{2}-\d{2}$/.test(explicitDates.fromDate)
      ? explicitDates.fromDate
      : toIstDateFromMs(Date.now() - daysBack * 86_400_000);

  const encKey = encodeURIComponent(instrumentKey);
  const headers = {
    Authorization: `Bearer ${accessToken.replace(/^Bearer\s+/i, '').trim()}`,
    Accept: 'application/json',
  };

  // Use Upstox V3 native 15-minute endpoint when interval is 15m (15x smaller than 1minute)
  const useV3Native15m = interval === '15m';
  const chunks = spec.isIntraday
    ? splitDateRangeChunks(fromDate, toDate, 27)
    : [{ fromDate, toDate }];

  const rawCandles: Array<any> = [];
  let lastHttpStatus: number | undefined;
  let lastError: string | undefined;
  let isAuthError = false;
  let isRateLimit = false;
  let v3Unsupported = false;

  const fetchWithOneRetry = async (url: string, timeoutMs: number): Promise<Response | null> => {
    for (let attempt = 0; attempt < 2; attempt++) {
      const gate = await acquireUpstoxSlot();
      if (!gate.allowed) {
        isRateLimit = true;
        lastError = gate.reason ?? 'Upstox rate limit cooldown active';
        lastHttpStatus = 429;
        return null;
      }
      try {
        const resp = await fetch(url, { headers, signal: AbortSignal.timeout(timeoutMs) });
        if (resp.status === 429) {
          isRateLimit = true;
          lastHttpStatus = 429;
          lastError = 'Upstox HTTP 429 (cooldown activated)';
          recordUpstox429Cooldown();
          return resp;
        }
        return resp;
      } catch (err) {
        if (attempt === 0) {
          await new Promise((r) => setTimeout(r, 350));
          continue;
        }
        lastError = err instanceof Error ? err.message : 'Network/timeout error';
        return null;
      }
    }
    return null;
  };

  try {
    for (const chunk of chunks) {
      let histResp: Response | null = null;
      if (useV3Native15m && !v3Unsupported) {
        const v3Url = `https://api.upstox.com/v3/historical-candle/${encKey}/minutes/15/${chunk.toDate}/${chunk.fromDate}`;
        histResp = await fetchWithOneRetry(v3Url, 9000);
        if (histResp && (histResp.status === 404 || histResp.status === 405)) {
          v3Unsupported = true;
          histResp = null;
        }
      }
      if (!histResp && (!useV3Native15m || v3Unsupported)) {
        const v2Unit = useV3Native15m ? '1minute' : spec.upstoxUnit;
        const v2Url = `https://api.upstox.com/v2/historical-candle/${encKey}/${v2Unit}/${chunk.toDate}/${chunk.fromDate}`;
        histResp = await fetchWithOneRetry(v2Url, 9000);
      }

      if (histResp) {
        if (histResp.ok) {
          const json = (await histResp.json().catch(() => null)) as {
            data?: { candles?: Array<any> };
          } | null;
          if (Array.isArray(json?.data?.candles)) {
            rawCandles.push(...json!.data!.candles);
          }
        } else {
          lastHttpStatus = histResp.status;
          const bodyTxt = await histResp.text().catch(() => '');
          let msg = `HTTP ${histResp.status}`;
          try {
            const j = JSON.parse(bodyTxt);
            const firstErr = Array.isArray(j?.errors) ? j.errors[0] : null;
            if (firstErr?.message) msg = `HTTP ${histResp.status}: ${firstErr.message}`;
            else if (j?.message) msg = `HTTP ${histResp.status}: ${j.message}`;
          } catch {
            if (bodyTxt) msg = `HTTP ${histResp.status}: ${bodyTxt.slice(0, 120)}`;
          }
          lastError = msg;
          if (histResp.status === 401 || histResp.status === 403) {
            isAuthError = true;
            break;
          }
          if (histResp.status === 429) {
            isRateLimit = true;
          }
        }
      }
    }

    const istNow = getIstClockNow();
    const shouldFetchIntraday =
      !explicitDates?.skipIntraday &&
      istNow.isWeekday &&
      !istNow.isHoliday &&
      toDate >= istNow.dateKey;

    if (!isAuthError && spec.isIntraday && shouldFetchIntraday) {
      const intraUrl =
        useV3Native15m && !v3Unsupported
          ? `https://api.upstox.com/v3/historical-candle/intraday/${encKey}/minutes/15`
          : `https://api.upstox.com/v2/historical-candle/intraday/${encKey}/${spec.upstoxUnit}`;
      const intraResp = await fetchWithOneRetry(intraUrl, 5500);
      if (intraResp?.ok) {
        const json = (await intraResp.json().catch(() => null)) as {
          data?: { candles?: Array<any> };
        } | null;
        if (Array.isArray(json?.data?.candles)) rawCandles.push(...json!.data!.candles);
      } else if (intraResp && !lastHttpStatus) {
        lastHttpStatus = intraResp.status;
        if (intraResp.status === 401 || intraResp.status === 403) isAuthError = true;
        if (intraResp.status === 429) isRateLimit = true;
      }
    } else if (!isAuthError && !isRateLimit && !spec.isIntraday && shouldFetchIntraday) {
      // Upstox /historical-candle/.../day excludes today's live/forming candle until late-night EOD batch.
      // Fetch today's intraday candles and aggregate into today's 1d bar if not already present.
      const intraDayResp = await fetchWithOneRetry(
        `https://api.upstox.com/v2/historical-candle/intraday/${encKey}/30minute`,
        5500
      );
      if (intraDayResp?.ok) {
        const json = (await intraDayResp.json()) as { data?: { candles?: Array<any> } };
        const intraList = Array.isArray(json?.data?.candles) ? json.data!.candles : [];
        if (intraList.length > 0) {
          const parsedToday = intraList
            .filter((c) => Array.isArray(c) && c.length >= 5)
            .map((c) => ({
              ts: typeof c[0] === 'number' ? (c[0] > 1e12 ? c[0] : c[0] * 1000) : Date.parse(String(c[0])),
              o: Number(c[1]),
              h: Number(c[2]),
              l: Number(c[3]),
              c: Number(c[4]),
              v: Number(c[5] ?? 0),
            }))
            .filter((x) => Number.isFinite(x.ts) && Number.isFinite(x.c) && x.c > 0)
            .sort((a, b) => a.ts - b.ts);
          if (parsedToday.length > 0) {
            const todayIst = toIstDateFromMs(parsedToday[0].ts);
            const hasTodayHist = rawCandles.some((c) => {
              const t = typeof c[0] === 'number' ? (c[0] > 1e12 ? c[0] : c[0] * 1000) : Date.parse(String(c[0]));
              return Number.isFinite(t) && toIstDateFromMs(t) === todayIst;
            });
            if (!hasTodayHist) {
              const aggO = parsedToday[0].o > 0 ? parsedToday[0].o : parsedToday[0].c;
              const aggH = Math.max(...parsedToday.map((x) => (x.h > 0 ? x.h : x.c)));
              const aggL = Math.min(...parsedToday.map((x) => (x.l > 0 ? x.l : x.c)));
              const aggC = parsedToday[parsedToday.length - 1].c;
              const aggV = parsedToday.reduce((s, x) => s + (Number.isFinite(x.v) && x.v > 0 ? x.v : 0), 0);
              rawCandles.push([`${todayIst}T00:00:00+05:30`, aggO, aggH, aggL, aggC, aggV]);
            }
          }
        }
      }
    }
  } catch (err) {
    return {
      bars: [],
      brokerSymbol,
      diagnostic: {
        httpStatus: lastHttpStatus,
        error: lastError || (err instanceof Error ? err.message : 'Upstox candle fetch failed'),
        isAuthError,
        isRateLimit,
      },
    };
  }

  const dedup = new Map<number, ChartOhlcvBar>();
  for (const c of rawCandles) {
    if (!Array.isArray(c) || c.length < 5) continue;
    const ts = typeof c[0] === 'number' ? (c[0] > 1e12 ? c[0] : c[0] * 1000) : Date.parse(String(c[0]));
    const close = Number(c[4]);
    if (!Number.isFinite(ts) || !Number.isFinite(close) || close <= 0) continue;
    const open = Number(c[1]) > 0 ? Number(c[1]) : close;
    const high = Number(c[2]) > 0 ? Number(c[2]) : Math.max(open, close);
    const low = Number(c[3]) > 0 ? Number(c[3]) : Math.min(open, close);
    const volume = Number(c[5] ?? 0);
    const oi = Number(c[6]);
    dedup.set(ts, {
      timestamp: ts,
      open: Math.round(open * 100) / 100,
      high: Math.round(Math.max(high, open, close) * 100) / 100,
      low: Math.round(Math.min(low, open, close) * 100) / 100,
      close: Math.round(close * 100) / 100,
      volume: Number.isFinite(volume) && volume >= 0 ? Math.round(volume) : 0,
      ...(Number.isFinite(oi) && oi >= 0 ? { oi: Math.round(oi) } : {}),
    });
  }

  let bars = Array.from(dedup.values()).sort((a, b) => a.timestamp - b.timestamp);
  if (bars.length === 0) {
    return {
      bars: [],
      brokerSymbol,
      diagnostic: {
        httpStatus: lastHttpStatus,
        error: lastError,
        isAuthError,
        isRateLimit,
        isEmpty: !lastError && !lastHttpStatus,
      },
    };
  }
  // Only resample when we actually fetched 1m/30m fallback instead of native V3 15m
  if (spec.bucketMinutes && !(useV3Native15m && !v3Unsupported)) {
    bars = resampleOhlcvBars(bars, spec.bucketMinutes);
  }
  if (spec.aggregateTo) bars = aggregateDailyBarsToPeriod(bars, spec.aggregateTo);
  return { bars, brokerSymbol };
}

interface UpstoxEqInstrument {
  instrument_key: string;
  trading_symbol: string;
  name?: string;
  segment?: string;
}

export const UPSTOX_SPOT_INDEX_KEYS: Record<string, string> = {
  'NIFTY 50': 'NSE_INDEX|Nifty 50',
  NIFTY: 'NSE_INDEX|Nifty 50',
  'BANK NIFTY': 'NSE_INDEX|Nifty Bank',
  BANKNIFTY: 'NSE_INDEX|Nifty Bank',
  'NIFTY FIN SERVICE': 'NSE_INDEX|Nifty Fin Service',
  FINNIFTY: 'NSE_INDEX|Nifty Fin Service',
  'NIFTY MIDCAP 100': 'NSE_INDEX|NIFTY MIDCAP 100',
  MIDCPNIFTY: 'NSE_INDEX|NIFTY MID SELECT',
  'INDIA VIX': 'NSE_INDEX|India VIX',
  INDIAVIX: 'NSE_INDEX|India VIX',
};

let upstoxEqCache: { fetchedAt: number; map: Record<string, string> } | null = null;
let upstoxEqInFlight: Promise<Record<string, string>> | null = null;

export async function getUpstoxEqKeyMap(): Promise<Record<string, string>> {
  if (upstoxEqCache && Date.now() - upstoxEqCache.fetchedAt < MASTER_TTL_MS) {
    return upstoxEqCache.map;
  }
  try {
    if (fs.existsSync(UPSTOX_EQ_CACHE_FILE)) {
      const stat = fs.statSync(UPSTOX_EQ_CACHE_FILE);
      if (Date.now() - stat.mtimeMs < MASTER_TTL_MS) {
        const parsed = JSON.parse(fs.readFileSync(UPSTOX_EQ_CACHE_FILE, 'utf8')) as Record<string, string>;
        if (parsed && typeof parsed === 'object') {
          upstoxEqCache = { fetchedAt: stat.mtimeMs, map: parsed };
          return parsed;
        }
      }
    }
  } catch {}

  if (upstoxEqInFlight) return upstoxEqInFlight;
  upstoxEqInFlight = (async () => {
    try {
      const resp = await fetch('https://assets.upstox.com/market-quote/instruments/exchange/NSE.json.gz', {
        signal: AbortSignal.timeout(15000),
      });
      if (!resp.ok) return upstoxEqCache?.map ?? {};
      const gzBuf = Buffer.from(await resp.arrayBuffer());
      const rawJson = zlib.gunzipSync(gzBuf).toString('utf8');
      const all = JSON.parse(rawJson) as UpstoxEqInstrument[];
      const map: Record<string, string> = {};
      for (const item of all) {
        if (item.segment === 'NSE_EQ' && item.trading_symbol && item.instrument_key) {
          map[item.trading_symbol.toUpperCase()] = item.instrument_key;
        }
      }
      upstoxEqCache = { fetchedAt: Date.now(), map };
      try {
        fs.mkdirSync(CACHE_DIR, { recursive: true });
        fs.writeFileSync(UPSTOX_EQ_CACHE_FILE, JSON.stringify(map), 'utf8');
      } catch {}
      return map;
    } catch {
      return upstoxEqCache?.map ?? {};
    } finally {
      upstoxEqInFlight = null;
    }
  })();
  return upstoxEqInFlight;
}

export async function fetchUpstoxSpotCandles(
  symbol: string,
  interval: ChartInterval,
  range: string,
  accessToken: string,
  explicitDates?: { fromDate?: string; toDate?: string }
): Promise<ChartOhlcvBar[] | null> {
  const clean = symbol.trim().toUpperCase().replace(/^NSE:/, '').replace(/-EQ$/, '');
  let key = UPSTOX_SPOT_INDEX_KEYS[clean];
  if (!key) {
    const map = await getUpstoxEqKeyMap();
    key = map[clean];
  }
  if (!key) return null;
  const res = await fetchUpstoxCandlesByKey(key, clean, interval, range, accessToken, explicitDates);
  return res.bars.length > 0 ? res.bars : null;
}

export async function probeUpstoxCandleAuth(
  accessToken: string,
  fromDate: string,
  toDate: string
): Promise<{ ok: boolean; barsCount: number; diagnostic?: FnoFetchDiagnostic }> {
  const key = UPSTOX_SPOT_INDEX_KEYS['NIFTY 50'] || 'NSE_INDEX|Nifty 50';
  const res = await fetchUpstoxCandlesByKey(key, 'NIFTY 50', '15m', '5d', accessToken, {
    fromDate,
    toDate,
    skipIntraday: true,
  });
  return {
    ok: res.bars.length > 0,
    barsCount: res.bars.length,
    diagnostic: res.diagnostic,
  };
}

export async function resolveUpstoxFoInstrumentKey(params: {
  underlying: string;
  instrument: 'EQ' | 'FUT' | 'CE' | 'PE';
  strike?: number;
  expiryDate?: string;
}): Promise<string | null> {
  const uCode = params.underlying.trim().toUpperCase().replace(/^NSE:/, '').replace(/-EQ$/, '');
  if (params.instrument === 'EQ') {
    const eqMap = await getUpstoxEqKeyMap();
    return eqMap[uCode] ?? null;
  }
  const master = await getUpstoxFoMaster();
  if (master.length === 0) return null;
  const candidates = master.filter((m) => (m.underlying_symbol || m.asset_symbol || m.name) === uCode);
  if (candidates.length === 0) return null;

  if (params.instrument === 'FUT') {
    const futs = candidates.filter((c) => c.instrument_type === 'FUT').sort((a, b) => a.expiry - b.expiry);
    if (futs.length === 0) return null;
    if (params.expiryDate) {
      return (
        futs.find((f) => toIstDateFromMs(f.expiry) === params.expiryDate)?.instrument_key ??
        futs[0].instrument_key
      );
    }
    return futs[0].instrument_key;
  }

  const opts = candidates
    .filter(
      (c) =>
        c.instrument_type === params.instrument &&
        c.strike_price !== undefined &&
        (params.strike === undefined || Math.abs(c.strike_price - params.strike) < 0.05)
    )
    .sort((a, b) => a.expiry - b.expiry);
  if (opts.length === 0) return null;
  if (params.expiryDate) {
    return (
      opts.find((o) => toIstDateFromMs(o.expiry) === params.expiryDate)?.instrument_key ??
      opts[0].instrument_key
    );
  }
  return opts[0].instrument_key;
}

export interface UpstoxFoContractMeta {
  instrumentKey: string;
  tradingSymbol: string;
  expiryDate: string;
  strike?: number;
  lotSize: number | null;
}

export async function resolveUpstoxFoContractMeta(params: {
  underlying: string;
  instrument: 'FUT' | 'CE' | 'PE';
  strike?: number;
  expiryDate?: string;
}): Promise<UpstoxFoContractMeta | null> {
  const uCode = params.underlying.trim().toUpperCase().replace(/^NSE:/, '').replace(/-EQ$/, '');
  const master = await getUpstoxFoMaster();
  if (master.length === 0) return null;
  const candidates = master.filter((m) => (m.underlying_symbol || m.asset_symbol || m.name) === uCode);
  if (candidates.length === 0) return null;

  const filtered =
    params.instrument === 'FUT'
      ? candidates.filter((c) => c.instrument_type === 'FUT')
      : candidates.filter(
          (c) =>
            c.instrument_type === params.instrument &&
            c.strike_price !== undefined &&
            (params.strike === undefined || Math.abs(c.strike_price - params.strike) < 0.05)
        );
  const todayIstStartMs = (() => {
    const ist = new Date(Date.now() + 330 * 60_000);
    return Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate(), 0, 0, 0, 0) - 330 * 60_000;
  })();

  const sorted = filtered
    .filter((o) => !o.expiry || o.expiry >= todayIstStartMs)
    .sort((a, b) => a.expiry - b.expiry);
  const pool = sorted.length > 0 ? sorted : filtered.sort((a, b) => a.expiry - b.expiry);
  if (pool.length === 0) return null;

  const picked = params.expiryDate
    ? pool.find((o) => toIstDateFromMs(o.expiry) === params.expiryDate) ?? pool[0]
    : pool[0];
  return {
    instrumentKey: picked.instrument_key,
    tradingSymbol: picked.trading_symbol,
    expiryDate: toIstDateFromMs(picked.expiry),
    strike: picked.strike_price,
    lotSize: picked.lot_size && picked.lot_size > 0 ? Math.round(picked.lot_size) : null,
  };
}

/**
 * Resolves the exact listed exchange ATM option contract (nearest active expiry >= today IST,
 * strike minimizing |strike_price - spotPrice|) directly from the Upstox F&O master.
 * Never guesses strike steps or expiry dates.
 */
export async function resolveNearestAtmUpstoxFoContract(params: {
  underlying: string;
  instrument: 'CE' | 'PE';
  spotPrice: number;
  expiryDate?: string;
  minDteDays?: number;
  minExpiryDate?: string;
}): Promise<UpstoxFoContractMeta | null> {
  if (!Number.isFinite(params.spotPrice) || params.spotPrice <= 0) return null;
  const uCode = params.underlying.trim().toUpperCase().replace(/^NSE:/, '').replace(/-EQ$/, '');
  const master = await getUpstoxFoMaster();
  if (master.length === 0) return null;

  const ist = new Date(Date.now() + 330 * 60_000);
  const todayIstStartMs =
    Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate(), 0, 0, 0, 0) - 330 * 60_000;
  const minMsFromDte =
    typeof params.minDteDays === 'number' && params.minDteDays > 0
      ? todayIstStartMs + params.minDteDays * 86_400_000
      : todayIstStartMs;

  const matching = master.filter(
    (m) =>
      (m.underlying_symbol || m.asset_symbol || m.name) === uCode &&
      m.instrument_type === params.instrument &&
      typeof m.strike_price === 'number' &&
      m.strike_price > 0 &&
      m.expiry >= todayIstStartMs
  );
  if (matching.length === 0) return null;

  // Pick nearest active expiry (respecting optional minExpiryDate / minDteDays for rollovers)
  const uniqueExpiries = Array.from(new Set(matching.map((m) => m.expiry))).sort((a, b) => a - b);
  let targetExpiryMs = uniqueExpiries[0];
  if (params.expiryDate) {
    const reqMatch = uniqueExpiries.find((ms) => toIstDateFromMs(ms) === params.expiryDate);
    if (reqMatch) targetExpiryMs = reqMatch;
  } else if (params.minExpiryDate) {
    const afterMin = uniqueExpiries.find((ms) => toIstDateFromMs(ms) > params.minExpiryDate!);
    targetExpiryMs = afterMin ?? uniqueExpiries[uniqueExpiries.length - 1];
  } else if (typeof params.minDteDays === 'number' && params.minDteDays > 0) {
    const dteMatch = uniqueExpiries.find((ms) => ms >= minMsFromDte);
    targetExpiryMs = dteMatch ?? uniqueExpiries[uniqueExpiries.length - 1];
  }

  const expiryContracts = matching.filter((m) => m.expiry === targetExpiryMs);
  expiryContracts.sort((a, b) => {
    const da = Math.abs((a.strike_price ?? 0) - params.spotPrice);
    const db = Math.abs((b.strike_price ?? 0) - params.spotPrice);
    if (Math.abs(da - db) > 1e-6) return da - db;
    return (a.strike_price ?? 0) - (b.strike_price ?? 0);
  });

  const best = expiryContracts[0];
  if (!best) return null;
  return {
    instrumentKey: best.instrument_key,
    tradingSymbol: best.trading_symbol,
    expiryDate: toIstDateFromMs(best.expiry),
    strike: best.strike_price,
    lotSize: best.lot_size && best.lot_size > 0 ? Math.round(best.lot_size) : null,
  };
}

// =============================================================================
// DHAN NSE_FNO SCRIP MASTER + HISTORICAL / INTRADAY CANDLES
// =============================================================================

interface DhanFoScrip {
  securityId: string;
  exchangeSegment: string;
  instrument: string; // FUTIDX | FUTSTK | OPTIDX | OPTSTK
  symbolName: string;
  tradingSymbol: string;
  expiryDate: string; // YYYY-MM-DD
  strikePrice: number;
  optionType: string; // CE | PE | XX
}

let dhanFoCache: { fetchedAt: number; items: DhanFoScrip[] } | null = null;
let dhanFoInFlight: Promise<DhanFoScrip[]> | null = null;

async function getDhanFoMaster(): Promise<DhanFoScrip[]> {
  if (dhanFoCache && Date.now() - dhanFoCache.fetchedAt < MASTER_TTL_MS && dhanFoCache.items.length > 0) {
    return dhanFoCache.items;
  }
  try {
    if (fs.existsSync(DHAN_FO_CACHE_FILE)) {
      const stat = fs.statSync(DHAN_FO_CACHE_FILE);
      if (Date.now() - stat.mtimeMs < MASTER_TTL_MS) {
        const parsed = JSON.parse(fs.readFileSync(DHAN_FO_CACHE_FILE, 'utf8')) as DhanFoScrip[];
        if (Array.isArray(parsed) && parsed.length > 0) {
          dhanFoCache = { fetchedAt: stat.mtimeMs, items: parsed };
          return parsed;
        }
      }
    }
  } catch {}

  if (dhanFoInFlight) return dhanFoInFlight;
  dhanFoInFlight = (async () => {
    try {
      const resp = await fetch('https://images.dhan.co/api-data/api-scrip-master.csv', {
        signal: AbortSignal.timeout(15000),
      });
      if (!resp.ok) return dhanFoCache?.items ?? [];
      const csv = await resp.text();
      const lines = csv.split(/\r?\n/);
      if (lines.length < 2) return [];
      const header = lines[0].split(',').map((h) => h.trim().toUpperCase());
      const idxExch = header.indexOf('SEM_EXM_EXCH_ID');
      const idxSeg = header.indexOf('SEM_SEGMENT');
      const idxSecId = header.indexOf('SEM_SMST_SECURITY_ID');
      const idxInst = header.indexOf('SEM_INSTRUMENT_NAME');
      const idxSym = header.indexOf('SEM_TRADING_SYMBOL');
      const idxCustomSym = header.indexOf('SEM_CUSTOM_SYMBOL');
      const idxExp = header.indexOf('SEM_EXPIRY_DATE');
      const idxStrike = header.indexOf('SEM_STRIKE_PRICE');
      const idxOpt = header.indexOf('SEM_OPTION_TYPE');
      const idxRoot = header.indexOf('SM_SYMBOL_NAME');

      const out: DhanFoScrip[] = [];
      for (let i = 1; i < lines.length; i++) {
        const line = lines[i];
        if (!line) continue;
        const cols = line.split(',');
        const seg = (cols[idxSeg] || '').trim().toUpperCase();
        const exch = (cols[idxExch] || '').trim().toUpperCase();
        if (seg !== 'D' || (exch !== 'NSE' && exch !== 'BSE')) continue;
        const instrument = (cols[idxInst] || '').trim().toUpperCase();
        if (!instrument.startsWith('FUT') && !instrument.startsWith('OPT')) continue;

        const tradingSymbol = (cols[idxSym] || '').trim().toUpperCase();
        const rootName = (cols[idxRoot] || cols[idxCustomSym] || tradingSymbol.split('-')[0] || '')
          .trim()
          .toUpperCase();
        const expiryRaw = (cols[idxExp] || '').trim().slice(0, 10);
        out.push({
          securityId: (cols[idxSecId] || '').trim(),
          exchangeSegment: exch === 'BSE' ? 'BSE_FNO' : 'NSE_FNO',
          instrument,
          symbolName: rootName,
          tradingSymbol,
          expiryDate: expiryRaw,
          strikePrice: Number(cols[idxStrike] || 0),
          optionType: (cols[idxOpt] || '').trim().toUpperCase(),
        });
      }
      if (out.length > 0) {
        dhanFoCache = { fetchedAt: Date.now(), items: out };
        try {
          fs.mkdirSync(CACHE_DIR, { recursive: true });
          fs.writeFileSync(DHAN_FO_CACHE_FILE, JSON.stringify(out), 'utf8');
        } catch {}
      }
      return out;
    } catch {
      return dhanFoCache?.items ?? [];
    } finally {
      dhanFoInFlight = null;
    }
  })();

  return dhanFoInFlight;
}

async function fetchDhanFoCandles(
  req: ParsedFnoRequest,
  interval: ChartInterval,
  range: string,
  accessToken: string
): Promise<{ bars: ChartOhlcvBar[]; brokerSymbol: string; diagnostic?: FnoFetchDiagnostic }> {
  const master = await getDhanFoMaster();
  if (master.length === 0) {
    return { bars: [], brokerSymbol: req.nseCode, diagnostic: { error: 'Dhan F&O master unavailable' } };
  }

  const targetCode = req.nseCode;
  const matches = master.filter(
    (m) => m.symbolName === targetCode || m.tradingSymbol.startsWith(`${targetCode}-`)
  );
  if (matches.length === 0) {
    return { bars: [], brokerSymbol: req.nseCode, diagnostic: { error: `No Dhan F&O symbol for ${targetCode}` } };
  }

  let chosen: DhanFoScrip | undefined;
  if (req.kind === 'FUT') {
    const futs = matches
      .filter((m) => m.instrument === 'FUTSTK' || m.instrument === 'FUTIDX')
      .sort((a, b) => a.expiryDate.localeCompare(b.expiryDate));
    if (futs.length > 0) {
      if (req.expirySelector === 'NEXT' && futs.length > 1) chosen = futs[1];
      else if (req.expiryDate) {
        chosen =
          futs.find((f) => f.expiryDate === req.expiryDate) ||
          futs.find((f) => f.expiryDate.slice(0, 7) === req.expiryDate!.slice(0, 7)) ||
          futs[0];
      } else chosen = futs[0];
    }
  } else if (req.kind === 'OPT' && req.strike && req.optionType) {
    const opts = matches
      .filter(
        (m) =>
          (m.instrument === 'OPTSTK' || m.instrument === 'OPTIDX') &&
          m.optionType === req.optionType &&
          Math.abs(m.strikePrice - req.strike!) < 0.05
      )
      .sort((a, b) => a.expiryDate.localeCompare(b.expiryDate));
    if (opts.length > 0) {
      chosen = req.expiryDate
        ? opts.find((o) => o.expiryDate === req.expiryDate) || opts[0]
        : opts[0];
    }
  }

  if (!chosen) {
    return { bars: [], brokerSymbol: req.nseCode, diagnostic: { error: `No Dhan contract match for ${req.nseCode} ${req.strike ?? ''} ${req.optionType ?? ''}` } };
  }

  const resampleSpec = getResampleFetchSpec(interval);
  const baseInterval = resampleSpec ? resampleSpec.baseInterval : interval;
  const isIntraday = ['1m', '3m', '5m', '15m', '30m', '75m', '1h', '2h', '4h'].includes(interval);
  const dhanInterval =
    baseInterval === '1m'
      ? '1'
      : baseInterval === '5m'
      ? '5'
      : baseInterval === '15m'
      ? '15'
      : baseInterval === '30m'
      ? '25'
      : '60';

  const toDate = toIstDateFromMs(Date.now());
  const daysBack = isIntraday
    ? range === '1d'
      ? 3
      : range === '5d'
      ? 7
      : range === '59d'
      ? 59
      : 28
    : range === '3mo'
    ? 95
    : 365;
  const fromDate = toIstDateFromMs(Date.now() - daysBack * 86_400_000);

  try {
    const url = isIntraday
      ? 'https://api.dhan.co/v2/charts/intraday'
      : 'https://api.dhan.co/v2/charts/historical';
    const body = isIntraday
      ? {
          securityId: chosen.securityId,
          exchangeSegment: chosen.exchangeSegment,
          instrument: chosen.instrument,
          interval: dhanInterval,
          oi: true,
          fromDate: `${fromDate} 09:15:00`,
          toDate: `${toDate} 15:30:00`,
        }
      : {
          securityId: chosen.securityId,
          exchangeSegment: chosen.exchangeSegment,
          instrument: chosen.instrument,
          expiryCode: req.expirySelector === 'NEXT' ? 2 : 0,
          oi: true,
          fromDate,
          toDate,
        };

    const resp = await fetch(url, {
      method: 'POST',
      headers: {
        'access-token': accessToken.trim(),
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(8000),
    });
    if (!resp.ok) {
      return {
        bars: [],
        brokerSymbol: chosen.tradingSymbol,
        diagnostic: {
          httpStatus: resp.status,
          error: `Dhan HTTP ${resp.status}`,
          isAuthError: resp.status === 401 || resp.status === 403,
          isRateLimit: resp.status === 429,
        },
      };
    }
    const json = (await resp.json()) as {
      open?: number[];
      high?: number[];
      low?: number[];
      close?: number[];
      volume?: number[];
      timestamp?: number[];
      open_interest?: number[];
    };
    const tsArr = json.timestamp ?? [];
    if (!Array.isArray(tsArr) || tsArr.length === 0) {
      return { bars: [], brokerSymbol: chosen.tradingSymbol, diagnostic: { isEmpty: true } };
    }

    let bars: ChartOhlcvBar[] = [];
    for (let i = 0; i < tsArr.length; i++) {
      const rawTs = Number(tsArr[i]);
      const close = Number(json.close?.[i]);
      if (!Number.isFinite(rawTs) || !Number.isFinite(close) || close <= 0) continue;
      const ts = rawTs > 1e12 ? rawTs : rawTs * 1000;
      const open = Number(json.open?.[i]) > 0 ? Number(json.open![i]) : close;
      const high = Number(json.high?.[i]) > 0 ? Number(json.high![i]) : Math.max(open, close);
      const low = Number(json.low?.[i]) > 0 ? Number(json.low![i]) : Math.min(open, close);
      const volume = Number(json.volume?.[i] ?? 0);
      const oi = Number(json.open_interest?.[i]);
      bars.push({
        timestamp: ts,
        open: Math.round(open * 100) / 100,
        high: Math.round(Math.max(high, open, close) * 100) / 100,
        low: Math.round(Math.min(low, open, close) * 100) / 100,
        close: Math.round(close * 100) / 100,
        volume: Number.isFinite(volume) && volume >= 0 ? Math.round(volume) : 0,
        ...(Number.isFinite(oi) && oi >= 0 ? { oi: Math.round(oi) } : {}),
      });
    }
    bars.sort((a, b) => a.timestamp - b.timestamp);
    if (bars.length === 0) {
      return { bars: [], brokerSymbol: chosen.tradingSymbol, diagnostic: { isEmpty: true } };
    }
    if (resampleSpec) bars = resampleOhlcvBars(bars, resampleSpec.bucketMinutes);
    if (interval === '1w') bars = aggregateDailyBarsToPeriod(bars, 'week');
    if (interval === '1M') bars = aggregateDailyBarsToPeriod(bars, 'month');
    return { bars, brokerSymbol: chosen.tradingSymbol };
  } catch (err) {
    return {
      bars: [],
      brokerSymbol: chosen.tradingSymbol,
      diagnostic: { error: err instanceof Error ? err.message : 'Dhan candle fetch error' },
    };
  }
}

// =============================================================================
// FYERS FUTURES & OPTIONS CANDLE FETCHER (WITH OI + CONTINUOUS FUTURES)
// =============================================================================

async function fetchFyersFoCandles(
  req: ParsedFnoRequest,
  interval: ChartInterval,
  range: string,
  broker: { apiKey?: string; accessToken?: string; clientId?: string }
): Promise<{
  bars: ChartOhlcvBar[];
  brokerSymbol: string;
  spotPrice?: number;
  diagnostic?: FnoFetchDiagnostic;
}> {
  const auth = buildFyersAuthHeader(broker);
  if (!auth.header) {
    return {
      bars: [],
      brokerSymbol: req.nseCode,
      diagnostic: { isAuthError: true, error: 'Missing Fyers auth header' },
    };
  }

  let resolvedFyersSym = req.rawContractSymbol || '';
  let spotPrice: number | undefined;
  const contFlag = req.kind === 'FUT' && req.expirySelector !== 'NEXT' ? '1' : '0';

  if (!resolvedFyersSym) {
    if (req.kind === 'FUT') {
      resolvedFyersSym = buildFyersFuturesSymbol(req.nseCode, req.expiryDate);
    } else if (req.kind === 'OPT' && req.strike && req.optionType) {
      // Query live option chain to obtain exact weekly/monthly Fyers broker symbol
      const chainRes = await fetchFyersOptionChainDetailed(
        { brokerId: 'FYERS', ...broker },
        req.nseCode,
        {
          targetExpiryDate: req.expiryDate,
          strikeCount: 30,
          priority: 'HIGH',
        }
      );
      if (!('error' in chainRes)) {
        spotPrice = chainRes.spotPrice > 0 ? chainRes.spotPrice : undefined;
        const exact = chainRes.contracts.get(`${req.optionType}:${req.strike}`);
        if (exact?.brokerSymbol) {
          resolvedFyersSym = exact.brokerSymbol;
        } else {
          const nearStrike = chainRes.rows.reduce<typeof chainRes.rows[number] | null>(
            (best, r) =>
              !best || Math.abs(r.strike - req.strike!) < Math.abs(best.strike - req.strike!)
                ? r
                : best,
            null
          );
          const candidateSym =
            req.optionType === 'CE' ? nearStrike?.ceSymbol : nearStrike?.peSymbol;
          if (candidateSym && Math.abs((nearStrike?.strike ?? 0) - req.strike) < 0.05) {
            resolvedFyersSym = candidateSym;
          }
        }
      }
      if (
        !resolvedFyersSym &&
        req.expiryDate &&
        (req.optionType === 'CE' || req.optionType === 'PE')
      ) {
        resolvedFyersSym = buildFyersOptionFallbackSymbol(
          req.nseCode,
          req.expiryDate,
          req.strike,
          req.optionType
        );
      }
    }
  }

  if (!resolvedFyersSym) {
    return {
      bars: [],
      brokerSymbol: req.nseCode,
      diagnostic: { error: `Could not resolve Fyers symbol for ${req.nseCode} ${req.strike ?? ''} ${req.optionType ?? ''}` },
    };
  }

  const plan = buildFyersHistoryPlan(resolvedFyersSym, interval, range);
  if (!plan) {
    return {
      bars: [],
      brokerSymbol: resolvedFyersSym,
      diagnostic: { error: `No Fyers history plan for ${resolvedFyersSym}` },
    };
  }

  const dedup = new Map<number, ChartOhlcvBar>();
  let lastDiagnostic: FnoFetchDiagnostic | undefined;
  let verifiedEmptyOk = false;
  for (const chunk of plan.chunks) {
    const slot = await fyersRateLimiter.acquireSlot('HIGH');
    if (!slot.ok) {
      lastDiagnostic = {
        httpStatus: 429,
        isRateLimit: true,
        error: 'Fyers rate limiter cooldown active',
      };
      break;
    }

    const qs = new URLSearchParams({
      symbol: resolvedFyersSym,
      resolution: plan.fyersResolution,
      date_format: '1',
      range_from: chunk.rangeFrom,
      range_to: chunk.rangeTo,
      cont_flag: contFlag,
      oi_flag: '1',
    });

    let resp: Response;
    try {
      resp = await fetch(`https://api-t1.fyers.in/data/history?${qs.toString()}`, {
        headers: { Authorization: auth.header },
        signal: AbortSignal.timeout(8000),
      });
    } catch (err) {
      lastDiagnostic = {
        error: err instanceof Error ? err.message : 'Fyers /data/history network error',
      };
      continue;
    }
    if (resp.status === 429) {
      fyersRateLimiter.record429Cooldown('Fyers F&O /data/history rate limited (429).');
      lastDiagnostic = {
        httpStatus: 429,
        isRateLimit: true,
        error: 'Fyers F&O /data/history HTTP 429',
      };
      break;
    }
    if (resp.status === 401 || resp.status === 403) {
      lastDiagnostic = {
        httpStatus: resp.status,
        isAuthError: true,
        error: `Fyers /data/history HTTP ${resp.status}`,
      };
      break;
    }
    const json = (await resp.json().catch(() => null)) as {
      s?: string;
      message?: string;
      candles?: Array<[number, number, number, number, number, number?, number?]>;
    } | null;

    if (!resp.ok) {
      lastDiagnostic = {
        httpStatus: resp.status,
        error: json?.message ? `Fyers HTTP ${resp.status}: ${json.message}` : `Fyers HTTP ${resp.status}`,
      };
      continue;
    }
    if (json?.s === 'no_data') {
      verifiedEmptyOk = true;
      continue;
    }
    if (json?.s === 'error' || !Array.isArray(json?.candles)) {
      lastDiagnostic = {
        error: json?.message ? `Fyers error: ${json.message}` : 'Fyers returned invalid history payload',
      };
      continue;
    }
    if (json.candles.length === 0) {
      verifiedEmptyOk = true;
      continue;
    }
    for (const c of json.candles) {
      if (!Array.isArray(c) || c.length < 5) continue;
      const rawTs = Number(c[0]);
      const close = Number(c[4]);
      if (!Number.isFinite(rawTs) || !Number.isFinite(close) || close <= 0) continue;
      const tsMs = rawTs > 1e12 ? rawTs : rawTs * 1000;
      const open = Number(c[1]) > 0 ? Number(c[1]) : close;
      const high = Number(c[2]) > 0 ? Number(c[2]) : Math.max(open, close);
      const low = Number(c[3]) > 0 ? Number(c[3]) : Math.min(open, close);
      const vol = Number(c[5] ?? 0);
      const oi = Number(c[6]);
      dedup.set(tsMs, {
        timestamp: tsMs,
        open: Math.round(open * 100) / 100,
        high: Math.round(Math.max(high, open, close) * 100) / 100,
        low: Math.round(Math.min(low, open, close) * 100) / 100,
        close: Math.round(close * 100) / 100,
        volume: Number.isFinite(vol) && vol >= 0 ? Math.round(vol) : 0,
        ...(Number.isFinite(oi) && oi >= 0 ? { oi: Math.round(oi) } : {}),
      });
    }
  }

  let finalBars = Array.from(dedup.values()).sort((a, b) => a.timestamp - b.timestamp);
  if (finalBars.length === 0) {
    return {
      bars: [],
      brokerSymbol: resolvedFyersSym,
      spotPrice,
      diagnostic: lastDiagnostic ?? (verifiedEmptyOk ? { isEmpty: true } : { error: 'Fyers returned no bars' }),
    };
  }
  if (plan.bucketMinutes) finalBars = resampleOhlcvBars(finalBars, plan.bucketMinutes);
  if (plan.aggregateTo) finalBars = aggregateDailyBarsToPeriod(finalBars, plan.aggregateTo);

  return { bars: finalBars, brokerSymbol: resolvedFyersSym, spotPrice };
}

// =============================================================================
// UNIFIED MULTI-BROKER F&O BAR RESOLVER + COMBINED STRADDLE ENGINE
// =============================================================================

type SingleLegFnoResult = {
  bars: ChartOhlcvBar[];
  dataSource: ChartOhlcvResponse['dataSource'];
  brokerSymbol: string;
  spotPrice?: number;
  diagnostic?: FnoFetchDiagnostic;
} | null;

const FNO_SERIES_LIVE_TTL_MS = 2 * 60_000;
const FNO_SERIES_SETTLED_TTL_MS = 15 * 60_000;
const FNO_SERIES_EMPTY_TTL_MS = 5 * 60_000;
const FNO_SERIES_MAX_CACHE = 400;
const fnoSeriesCache = new Map<string, { expiresAt: number; value: SingleLegFnoResult }>();
const fnoSeriesInFlight = new Map<string, Promise<SingleLegFnoResult>>();

function setFnoSeriesCache(key: string, value: SingleLegFnoResult, ttlMs: number): void {
  if (fnoSeriesCache.size >= FNO_SERIES_MAX_CACHE) {
    const oldestKey = fnoSeriesCache.keys().next().value;
    if (oldestKey) fnoSeriesCache.delete(oldestKey);
  }
  fnoSeriesCache.set(key, { expiresAt: Date.now() + ttlMs, value });
}

async function resolveSingleLegFnoBars(
  req: ParsedFnoRequest,
  interval: ChartInterval,
  range: string,
  brokerMeta?: FnoBrokerMeta,
  explicitDates?: { fromDate?: string; toDate?: string; skipIntraday?: boolean }
): Promise<SingleLegFnoResult> {
  const extra: ConfiguredBrokerCredential[] = [];
  if (brokerMeta?.brokerId && (brokerMeta.accessToken || brokerMeta.apiKey || brokerMeta.clientId)) {
    extra.push({
      brokerId: brokerMeta.brokerId.toUpperCase() as ConfiguredBrokerCredential['brokerId'],
      apiKey: brokerMeta.apiKey,
      accessToken: brokerMeta.accessToken,
      clientId: brokerMeta.clientId,
      isPrimary: true,
    });
  }
  if (
    brokerMeta?.dataBrokerId &&
    brokerMeta.dataBrokerId !== brokerMeta.brokerId &&
    (brokerMeta.dataAccessToken || brokerMeta.dataApiKey || brokerMeta.dataClientId)
  ) {
    extra.push({
      brokerId: brokerMeta.dataBrokerId.toUpperCase() as ConfiguredBrokerCredential['brokerId'],
      apiKey: brokerMeta.dataApiKey,
      accessToken: brokerMeta.dataAccessToken,
      clientId: brokerMeta.dataClientId,
      isPrimary: false,
    });
  }
  for (const e of brokerMeta?.extraBrokers ?? []) {
    extra.push(e);
  }

  const todayIst = toIstDateFromMs(Date.now());
  const isExpiredContract = Boolean(req.expiryDate && req.expiryDate < todayIst);
  const pooledEligible = getEligibleBrokersForJob({
    isExpired: isExpiredContract,
    extra,
    preferredBrokerId: brokerMeta?.preferredBrokerId,
  });

  // Preserve Dhan explicitly ONLY if user passed it directly for an active contract (outside free pool)
  const candidates: Array<{
    brokerId: string;
    apiKey?: string;
    accessToken?: string;
    clientId?: string;
  }> = [...pooledEligible];
  if (!isExpiredContract) {
    for (const e of extra) {
      if (e.brokerId === 'DHAN' && !candidates.some((c) => c.brokerId === 'DHAN')) {
        candidates.push(e);
      }
    }
  }

  if (candidates.length === 0) return null;

  const lanePriority: TrafficPriority = brokerMeta?.priority ?? 'INTERACTIVE';

  const cacheKey = [
    req.nseCode,
    req.kind,
    req.expiryDate ?? req.expirySelector ?? '',
    req.strike ?? '',
    req.optionType ?? '',
    interval,
    range,
    explicitDates?.fromDate ?? '',
    explicitDates?.toDate ?? '',
    explicitDates?.skipIntraday ? '1' : '0',
    candidates.map((c) => c.brokerId).join(','),
  ].join('|');

  const cached = fnoSeriesCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.value;
  }

  const inflight = fnoSeriesInFlight.get(cacheKey);
  if (inflight) return inflight;

  const task = (async (): Promise<SingleLegFnoResult> => {
    let lastDiagnostic: FnoFetchDiagnostic | undefined;
    for (let ci = 0; ci < candidates.length; ci++) {
      const cand = candidates[ci];
      const trafficId = cand.brokerId as TrafficBrokerId;
      const attemptFetch = async (): Promise<SingleLegFnoResult> => {
        if (cand.brokerId === 'FYERS') {
          const res = await fetchFyersFoCandles(req, interval, range, cand);
          if (res.bars.length > 0) {
            return { bars: res.bars, brokerSymbol: res.brokerSymbol, spotPrice: res.spotPrice, dataSource: 'FYERS_LIVE' };
          }
          return { bars: [], brokerSymbol: res.brokerSymbol, dataSource: undefined, diagnostic: res.diagnostic ?? { error: 'FYERS returned no option bars' } };
        }
        if (cand.brokerId === 'UPSTOX' && cand.accessToken) {
          const res = await fetchUpstoxFoCandles(req, interval, range, cand.accessToken, explicitDates);
          if (res && res.bars.length > 0) {
            return { bars: res.bars, brokerSymbol: res.brokerSymbol, dataSource: 'UPSTOX_LIVE' };
          }
          return { bars: [], brokerSymbol: res?.brokerSymbol ?? req.nseCode, dataSource: undefined, diagnostic: res?.diagnostic ?? { error: 'Upstox option contract not found in master' } };
        }
        if (cand.brokerId === 'DHAN' && cand.accessToken) {
          const res = await fetchDhanFoCandles(req, interval, range, cand.accessToken);
          if (res.bars.length > 0) {
            return { bars: res.bars, brokerSymbol: res.brokerSymbol, dataSource: 'DHAN_LIVE' };
          }
          return { bars: [], brokerSymbol: res.brokerSymbol, dataSource: undefined, diagnostic: res.diagnostic ?? { error: 'DHAN returned no option bars' } };
        }
        if (cand.brokerId === 'FIVEPAISA' && cand.accessToken) {
          const master = await getFivePaisaScripMaster();
          const scrip =
            req.kind === 'FUT'
              ? matchFivePaisaScrip(master, {
                  exchType: 'D',
                  underlying: req.nseCode,
                  kind: 'FUT',
                  expiryDate: req.expiryDate,
                  expirySelector: req.expirySelector,
                })
              : req.kind === 'OPT' &&
                req.strike &&
                (req.optionType === 'CE' || req.optionType === 'PE')
              ? matchFivePaisaScrip(master, {
                  exchType: 'D',
                  underlying: req.nseCode,
                  kind: 'OPT',
                  strike: req.strike,
                  optionType: req.optionType,
                  expiryDate: req.expiryDate,
                })
              : null;
          if (!scrip) {
            return {
              bars: [],
              brokerSymbol: req.nseCode,
              dataSource: undefined,
              diagnostic: { error: `No 5paisa F&O contract match for ${req.nseCode} ${req.strike ?? ''} ${req.optionType ?? ''}`.trim() },
            };
          }
          const res = await fetchFivePaisaHistoricalBars({
            exch: scrip.exch as 'N' | 'B' | 'M',
            exchType: 'D',
            scripCode: scrip.scripCode,
            brokerSymbol: scrip.name || req.nseCode,
            interval,
            range,
            accessToken: cand.accessToken,
            fromDate: explicitDates?.fromDate,
            toDate: explicitDates?.toDate,
          });
          if (res.bars.length > 0) {
            return { bars: res.bars, brokerSymbol: res.brokerSymbol, dataSource: 'FIVEPAISA_LIVE' };
          }
          return { bars: [], brokerSymbol: res.brokerSymbol, dataSource: undefined, diagnostic: res.diagnostic ?? { error: '5paisa returned no option bars' } };
        }
        return null;
      };

      const laneRes = await brokerTrafficController.runWithLane(trafficId, lanePriority, attemptFetch);
      if (!laneRes.ok) {
        lastDiagnostic = { error: laneRes.reason, isRateLimit: laneRes.rateLimited };
        if (ci + 1 < candidates.length) brokerTrafficController.recordFailover(trafficId);
        continue;
      }
      const res = laneRes.value;
      if (res && res.bars.length > 0) {
        brokerTrafficController.recordSuccess(trafficId);
        setFnoSeriesCache(cacheKey, res, explicitDates?.skipIntraday ? FNO_SERIES_SETTLED_TTL_MS : FNO_SERIES_LIVE_TTL_MS);
        return res;
      }
      lastDiagnostic = res?.diagnostic;
      if (lastDiagnostic?.isRateLimit) {
        brokerTrafficController.record429(trafficId, lastDiagnostic.error);
      }
      if (lastDiagnostic?.isEmpty && ci + 1 === candidates.length) break;
      if (ci + 1 < candidates.length) brokerTrafficController.recordFailover(trafficId);
    }

    const emptyOut: SingleLegFnoResult = lastDiagnostic
      ? { bars: [], dataSource: undefined, brokerSymbol: req.nseCode, diagnostic: lastDiagnostic }
      : null;
    if (lastDiagnostic?.isEmpty) {
      setFnoSeriesCache(cacheKey, emptyOut, FNO_SERIES_EMPTY_TTL_MS);
    }
    return emptyOut;
  })();

  fnoSeriesInFlight.set(cacheKey, task);
  try {
    return await task;
  } finally {
    fnoSeriesInFlight.delete(cacheKey);
  }
}

export function combineStraddleBars(
  ceBars: ReadonlyArray<ChartOhlcvBar>,
  peBars: ReadonlyArray<ChartOhlcvBar>
): ChartOhlcvBar[] {
  const peByTs = new Map<number, ChartOhlcvBar>();
  for (const b of peBars) peByTs.set(b.timestamp, b);

  const out: ChartOhlcvBar[] = [];
  for (const ce of ceBars) {
    const pe = peByTs.get(ce.timestamp);
    if (!pe) continue;
    const open = Number((ce.open + pe.open).toFixed(2));
    const close = Number((ce.close + pe.close).toFixed(2));
    const high = Number(Math.max(open, close, ce.high + pe.low, pe.high + ce.low).toFixed(2));
    const low = Number(Math.min(open, close, ce.low + pe.high, pe.low + ce.high).toFixed(2));
    const hasOi = typeof ce.oi === 'number' || typeof pe.oi === 'number';
    out.push({
      timestamp: ce.timestamp,
      open,
      high,
      low,
      close,
      volume: Math.round((ce.volume || 0) + (pe.volume || 0)),
      ...(hasOi ? { oi: Math.round((ce.oi || 0) + (pe.oi || 0)) } : {}),
    });
  }
  return out;
}

export async function fetchFnoDerivativeSeries(params: {
  symbol: string;
  interval: ChartInterval;
  range: string;
  brokerMeta?: FnoBrokerMeta;
  fromDate?: string;
  toDate?: string;
  skipIntraday?: boolean;
}): Promise<{
  bars: ChartOhlcvBar[];
  dataSource: ChartOhlcvResponse['dataSource'];
  derivativeMeta: ChartDerivativeMeta;
  diagnostic?: FnoFetchDiagnostic;
} | null> {
  const req = parseFnoRequestSymbol(params.symbol);
  if (!req.isFnoContract) return null;

  const lotSize = resolveLotSize(req.nseCode, 1000);

  if (req.kind === 'STRADDLE' && req.strike && req.expiryDate) {
    const ceReq: ParsedFnoRequest = {
      ...req,
      kind: 'OPT',
      optionType: 'CE',
    };
    const peReq: ParsedFnoRequest = {
      ...req,
      kind: 'OPT',
      optionType: 'PE',
    };
    const [ceRes, peRes] = await Promise.all([
      resolveSingleLegFnoBars(ceReq, params.interval, params.range, params.brokerMeta),
      resolveSingleLegFnoBars(peReq, params.interval, params.range, params.brokerMeta),
    ]);
    if (!ceRes || !peRes) return null;
    const combined = combineStraddleBars(ceRes.bars, peRes.bars);
    if (combined.length === 0) return null;

    const latest = combined[combined.length - 1];
    const prev = combined.length > 1 ? combined[combined.length - 2] : undefined;
    return {
      bars: combined,
      dataSource: ceRes.dataSource,
      derivativeMeta: {
        isFno: true,
        kind: 'STRADDLE',
        underlying: req.underlying,
        expiryDate: req.expiryDate,
        strike: req.strike,
        optionType: 'STRADDLE',
        lotSize,
        spotPrice: ceRes.spotPrice ?? peRes.spotPrice,
        currentOi: latest.oi,
        prevOi: prev?.oi,
        brokerSymbol: `${ceRes.brokerSymbol} + ${peRes.brokerSymbol}`,
      },
    };
  }

  const res = await resolveSingleLegFnoBars(
    req,
    params.interval,
    params.range,
    params.brokerMeta,
    params.fromDate || params.toDate || params.skipIntraday
      ? { fromDate: params.fromDate, toDate: params.toDate, skipIntraday: params.skipIntraday }
      : undefined
  );
  if (!res) return null;
  if (res.bars.length === 0) {
    return {
      bars: [],
      dataSource: res.dataSource,
      derivativeMeta: {
        isFno: true,
        kind: req.kind,
        underlying: req.underlying,
        expiryDate: req.expiryDate,
        strike: req.strike,
        optionType: req.optionType === 'CE' || req.optionType === 'PE' ? req.optionType : undefined,
        lotSize,
        brokerSymbol: res.brokerSymbol,
      },
      diagnostic: res.diagnostic,
    };
  }

  const latest = res.bars[res.bars.length - 1];
  const prev = res.bars.length > 1 ? res.bars[res.bars.length - 2] : undefined;

  return {
    bars: res.bars,
    dataSource: res.dataSource,
    derivativeMeta: {
      isFno: true,
      kind: req.kind,
      underlying: req.underlying,
      expiryDate: req.expiryDate,
      strike: req.strike,
      optionType: req.optionType === 'CE' || req.optionType === 'PE' ? req.optionType : undefined,
      lotSize,
      spotPrice: res.spotPrice,
      currentOi: latest.oi,
      prevOi: prev?.oi,
      brokerSymbol: res.brokerSymbol,
    },
  };
}

export interface QuickFnoStrikeEntry {
  strike: number;
  isAtm: boolean;
  ceSymbol: string;
  peSymbol: string;
  straddleSymbol: string;
  ceLtp?: number;
  peLtp?: number;
  ceOi?: number;
  peOi?: number;
  ceIv?: number;
  peIv?: number;
}

export interface QuickFnoContractsSummary {
  isFno: boolean;
  underlying: string;
  nseCode: string;
  lotSize: number;
  strikeStep: number;
  spotPrice: number;
  nearExpiry: string;
  nextExpiry: string;
  nearFuturesSymbol: string;
  nextFuturesSymbol: string;
  selectedOptionExpiry: string;
  optionExpiries: string[];
  atmStrike: number;
  straddleAtmSymbol: string;
  quickStrikes: QuickFnoStrikeEntry[];
}

export async function buildQuickFnoContractsSummary(params: {
  dataset: MarketDataset;
  symbol: string;
  requestedExpiry?: string;
  spotOverride?: number;
}): Promise<QuickFnoContractsSummary> {
  const underlying = extractUnderlyingFromAnySymbol(params.symbol);
  const nseCode = toNseUnderlyingCode(underlying);
  const isFno = isAnyFnoEligibleSymbol(underlying);
  const nowIso = new Date().toISOString();

  let spotPrice = params.spotOverride && params.spotOverride > 0 ? params.spotOverride : 0;
  if (spotPrice <= 0) {
    const stock = params.dataset.stocks.find(
      (s) => s.ticker.toUpperCase() === underlying || s.ticker.toUpperCase() === nseCode
    );
    if (stock && stock.cmp > 0) spotPrice = stock.cmp;
  }
  if (spotPrice <= 0) {
    const tapeItem = params.dataset.tape.find((t) => {
      const sym = t.symbol.toUpperCase();
      return sym === underlying || sym === nseCode;
    });
    if (tapeItem && tapeItem.lastValue > 0) spotPrice = tapeItem.lastValue;
  }
  if (spotPrice <= 0) {
    spotPrice = nseCode === 'SENSEX' ? 78500 : nseCode === 'BANKNIFTY' ? 51200 : nseCode === 'NIFTY' ? 24200 : 1000;
  }

  const nearExpiry = resolveExpiryDate(nowIso, 'CURRENT_MONTH', nseCode);
  const nextExpiry = resolveExpiryDate(nowIso, 'NEXT_MONTH', nseCode);
  const lotSize = resolveLotSize(nseCode, spotPrice);
  const strikeStep = inferStrikeStep(nseCode, spotPrice);
  const atmStrike = Number((Math.round(spotPrice / strikeStep) * strikeStep).toFixed(2));

  const expSet = new Set<string>();
  const nowMs = Date.now();
  if (nseCode === 'NIFTY' || nseCode === 'SENSEX') {
    for (let w = 0; w < 4; w++) {
      expSet.add(resolveExpiryDate(new Date(nowMs + w * 7 * 86_400_000).toISOString(), 'CURRENT_WEEK', nseCode));
    }
  }
  expSet.add(nearExpiry);
  expSet.add(nextExpiry);
  const today = nowIso.slice(0, 10);
  const optionExpiries = Array.from(expSet).filter((d) => d >= today).sort();
  const selectedOptionExpiry =
    params.requestedExpiry && optionExpiries.includes(params.requestedExpiry)
      ? params.requestedExpiry
      : optionExpiries[0] ?? nearExpiry;

  const quickStrikes: QuickFnoStrikeEntry[] = [];
  for (let offset = -4; offset <= 4; offset++) {
    const k = Number((atmStrike + offset * strikeStep).toFixed(2));
    if (k <= 0) continue;
    quickStrikes.push({
      strike: k,
      isAtm: offset === 0,
      ceSymbol: makeOptionContractSymbol(underlying, selectedOptionExpiry, k, 'CE'),
      peSymbol: makeOptionContractSymbol(underlying, selectedOptionExpiry, k, 'PE'),
      straddleSymbol: makeStraddleSymbol(underlying, selectedOptionExpiry, k),
    });
  }

  return {
    isFno,
    underlying,
    nseCode,
    lotSize,
    strikeStep,
    spotPrice,
    nearExpiry,
    nextExpiry,
    nearFuturesSymbol: makeNearFuturesSymbol(underlying),
    nextFuturesSymbol: makeNextFuturesSymbol(underlying),
    selectedOptionExpiry,
    optionExpiries,
    atmStrike,
    straddleAtmSymbol: makeStraddleSymbol(underlying, selectedOptionExpiry, atmStrike),
    quickStrikes,
  };
}

const FYERS_FO_CACHE_FILE = path.join(CACHE_DIR, 'fyers-nse-fo-v1.json');
const INDEX_UNDERLYING_EXCLUSIONS = new Set([
  'NIFTY',
  'BANKNIFTY',
  'FINNIFTY',
  'MIDCPNIFTY',
  'NIFTYNXT50',
  'NIFTYFPI',
  'INDIAVIX',
  'SENSEX',
  'BANKEX',
]);

async function getFyersFoUnderlyings(): Promise<string[]> {
  try {
    if (fs.existsSync(FYERS_FO_CACHE_FILE)) {
      const stat = fs.statSync(FYERS_FO_CACHE_FILE);
      if (Date.now() - stat.mtimeMs < MASTER_TTL_MS) {
        const parsed = JSON.parse(fs.readFileSync(FYERS_FO_CACHE_FILE, 'utf8'));
        if (Array.isArray(parsed) && parsed.length > 50) return parsed as string[];
      }
    }
  } catch {}

  try {
    const resp = await fetch('https://public.fyers.in/sym_details/NSE_FO_sym_master.json', {
      signal: AbortSignal.timeout(15000),
    });
    if (!resp.ok) return [];
    const raw = (await resp.json()) as Record<string, { underSym?: string; exInstType?: number }>;
    const set = new Set<string>();
    for (const entry of Object.values(raw || {})) {
      const u = (entry?.underSym || '').trim().toUpperCase();
      if (u && !INDEX_UNDERLYING_EXCLUSIONS.has(u) && /^[A-Z0-9&-]{2,20}$/.test(u)) {
        set.add(u);
      }
    }
    const list = Array.from(set).sort();
    if (list.length > 50) {
      try {
        fs.mkdirSync(CACHE_DIR, { recursive: true });
        fs.writeFileSync(FYERS_FO_CACHE_FILE, JSON.stringify(list), 'utf8');
      } catch {}
    }
    return list;
  } catch {
    return [];
  }
}

export async function getDynamicFnoUnderlyings(brokerMeta?: FnoBrokerMeta): Promise<{
  ok: boolean;
  source: string;
  count: number;
  tickers: string[];
}> {
  const bId = (brokerMeta?.brokerId || '').toUpperCase();

  if (bId === 'FYERS') {
    const fyersList = await getFyersFoUnderlyings();
    if (fyersList.length > 50) {
      return { ok: true, source: 'FYERS_NSE_FO_MASTER', count: fyersList.length, tickers: fyersList };
    }
  }

  if (bId === 'DHAN') {
    const dhanMaster = await getDhanFoMaster();
    const set = new Set<string>();
    for (const item of dhanMaster) {
      if (item.instrument === 'FUTSTK' || item.instrument === 'OPTSTK') {
        const u = (item.symbolName || '').trim().toUpperCase();
        if (u && !INDEX_UNDERLYING_EXCLUSIONS.has(u)) set.add(u);
      }
    }
    const list = Array.from(set).sort();
    if (list.length > 50) {
      return { ok: true, source: 'DHAN_FNO_MASTER', count: list.length, tickers: list };
    }
  }

  if (bId === 'FIVEPAISA') {
    const fpMaster = await getFivePaisaScripMaster();
    const set = new Set<string>();
    for (const item of fpMaster) {
      if (item.exch === 'N' && item.exchType === 'D' && item.root) {
        const u = item.root.trim().toUpperCase();
        if (u && !INDEX_UNDERLYING_EXCLUSIONS.has(u) && /^[A-Z0-9&-]{2,20}$/.test(u)) {
          set.add(u);
        }
      }
    }
    const list = Array.from(set).sort();
    if (list.length > 50) {
      return { ok: true, source: 'FIVEPAISA_SCRIP_MASTER', count: list.length, tickers: list };
    }
  }

  // Upstox NSE_FO master (works dynamically for Upstox and as live public fallback for other brokers)
  const upstoxMaster = await getUpstoxFoMaster();
  if (upstoxMaster.length > 0) {
    const todayIst = toIstDateFromMs(Date.now());
    const set = new Set<string>();
    for (const item of upstoxMaster) {
      if (item.expiry > 0 && toIstDateFromMs(item.expiry) < todayIst) continue;
      const u = (item.underlying_symbol || item.asset_symbol || '').trim().toUpperCase();
      if (u && !INDEX_UNDERLYING_EXCLUSIONS.has(u) && /^[A-Z0-9&-]{2,20}$/.test(u)) {
        set.add(u);
      }
    }
    const list = Array.from(set).sort();
    if (list.length > 50) {
      return {
        ok: true,
        source: bId === 'UPSTOX' ? 'UPSTOX_NSE_FO_MASTER' : 'NSE_FO_LIVE_MASTER',
        count: list.length,
        tickers: list,
      };
    }
  }

  const fallback = Array.from(NIFTY_FNO_SET).sort();
  return { ok: true, source: 'LOCAL_BASELINE', count: fallback.length, tickers: fallback };
}

/**
 * Compares live broker NSE_FO underlyings against the static NIFTY_FNO_TICKERS
 * baseline and surfaces stocks missing a 3rd monthly series (e.g. NBCC exiting).
 */
export async function getFnoUniverseDiff(liveTickers?: string[]): Promise<{
  baselineCount: number;
  liveCount: number;
  added: string[];
  removed: string[];
  sunsetSoon: Array<{ ticker: string; lastExpiry: string }>;
}> {
  const baseline = new Set(NIFTY_FNO_TICKERS.map((t) => t.trim().toUpperCase()));
  const liveList = liveTickers ?? (await getDynamicFnoUnderlyings()).tickers;
  const liveSet = new Set(liveList.map((t) => t.trim().toUpperCase()));
  const added = [...liveSet].filter((t) => !baseline.has(t)).sort();
  const removed = [...baseline].filter((t) => !liveSet.has(t)).sort();

  const sunsetSoon: Array<{ ticker: string; lastExpiry: string }> = [];
  try {
    const todayIst = toIstDateFromMs(Date.now());
    const master = await getUpstoxFoMaster();
    const expBySym = new Map<string, Set<string>>();
    for (const it of master) {
      if (it.segment !== 'NSE_FO' || it.instrument_type !== 'FUT') continue;
      const exp = it.expiry > 0 ? toIstDateFromMs(it.expiry) : '';
      if (!exp || exp < todayIst) continue;
      const u = (it.underlying_symbol || it.asset_symbol || '').trim().toUpperCase();
      if (!u || INDEX_UNDERLYING_EXCLUSIONS.has(u)) continue;
      let s = expBySym.get(u);
      if (!s) {
        s = new Set();
        expBySym.set(u, s);
      }
      s.add(exp);
    }
    const maxExps = Math.max(0, ...Array.from(expBySym.values(), (s) => s.size));
    if (maxExps >= 3) {
      for (const [u, s] of expBySym.entries()) {
        if (s.size < maxExps) {
          const sorted = [...s].sort();
          sunsetSoon.push({ ticker: u, lastExpiry: sorted[sorted.length - 1] });
        }
      }
      sunsetSoon.sort((a, b) => a.lastExpiry.localeCompare(b.lastExpiry) || a.ticker.localeCompare(b.ticker));
    }
  } catch {
    // non-fatal sunset lookup
  }

  return {
    baselineCount: baseline.size,
    liveCount: liveSet.size,
    added,
    removed,
    sunsetSoon,
  };
}

let cachedLotMapByUnderlying: Map<string, { exp: string; lot: number }> | null = null;
let cachedLotMapMtimeMs = 0;

function indexUpstoxFoLots(items: UpstoxFoInstrument[]): Map<string, { exp: string; lot: number }> {
  const todayIst = toIstDateFromMs(Date.now());
  const active = new Map<string, { exp: string; lot: number }>();
  const fallbackAny = new Map<string, { exp: string; lot: number }>();
  for (const it of items) {
    if (it.segment !== 'NSE_FO') continue;
    const u = (it.underlying_symbol || it.asset_symbol || '').trim().toUpperCase();
    const lot = Number(it.lot_size ?? 0);
    if (!u || !(lot > 0)) continue;
    const exp = it.expiry > 0 ? toIstDateFromMs(it.expiry) : '9999-12-31';
    const prevAny = fallbackAny.get(u);
    if (!prevAny || exp > prevAny.exp) {
      fallbackAny.set(u, { exp, lot: Math.round(lot) });
    }
    if (exp >= todayIst) {
      const prev = active.get(u);
      // Prefer nearest unexpired expiry (and FUT lot size matches CE/PE)
      if (!prev || exp < prev.exp || (exp === prev.exp && it.instrument_type === 'FUT')) {
        active.set(u, { exp, lot: Math.round(lot) });
      }
    }
  }
  for (const [u, val] of fallbackAny.entries()) {
    if (!active.has(u)) active.set(u, val);
  }
  return active;
}

/**
 * Synchronous, zero-API NSE F&O lot-size lookup.
 * Priority: live Upstox NSE_FO master (nearest unexpired expiry >= today IST),
 * falling back to hardcoded NSE_FNO_LOT_SIZES only when master cache is absent.
 * Returns null if unknown.
 */
export function resolveCachedFnoLotSize(underlying: string): number | null {
  const sym = String(underlying ?? '').trim().toUpperCase();
  if (!sym) return null;
  try {
    const nowItems = upstoxFoCache?.items;
    if (nowItems && nowItems.length > 0 && (!cachedLotMapByUnderlying || cachedLotMapByUnderlying.size === 0)) {
      cachedLotMapByUnderlying = indexUpstoxFoLots(nowItems);
    } else if (fs.existsSync(UPSTOX_FO_CACHE_FILE)) {
      const stat = fs.statSync(UPSTOX_FO_CACHE_FILE);
      if (!cachedLotMapByUnderlying || stat.mtimeMs !== cachedLotMapMtimeMs) {
        const parsed = JSON.parse(fs.readFileSync(UPSTOX_FO_CACHE_FILE, 'utf8')) as UpstoxFoInstrument[];
        if (Array.isArray(parsed) && parsed.length > 0) {
          cachedLotMapByUnderlying = indexUpstoxFoLots(parsed);
          cachedLotMapMtimeMs = stat.mtimeMs;
        }
      }
    }
  } catch {
    // non-fatal cache miss
  }
  const fromMaster = cachedLotMapByUnderlying?.get(sym)?.lot;
  if (fromMaster && fromMaster > 0) return fromMaster;
  if (NSE_FNO_LOT_SIZES[sym] && NSE_FNO_LOT_SIZES[sym] > 0) {
    return NSE_FNO_LOT_SIZES[sym];
  }
  return null;
}
