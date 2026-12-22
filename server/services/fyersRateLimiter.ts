import type {
  ExpiryRule,
  FyersRateLimitSnapshot,
  LegInstrument,
} from '../../src/types/strategy.ts';

export interface FyersBrokerCredentials {
  brokerId?: string;
  apiKey?: string;
  accessToken?: string;
  clientId?: string;
}

export interface FyersContractQuote {
  brokerSymbol: string;
  strike: number;
  optionType: 'CE' | 'PE';
  ltp: number;
  oi: number;
  oich: number;
  volume: number;
  iv?: number;
  delta?: number;
  gamma?: number;
  theta?: number;
  vega?: number;
}

export interface FyersChainLookupResult {
  fyersUnderlying: string;
  spotPrice: number;
  expiryDate: string;
  availableExpiries: Array<{ dateIso: string; epoch: string; flag: string }>;
  contracts: Map<string, FyersContractQuote>; // key: `${CE|PE}:${strike}`
  rows: Array<{
    strike: number;
    ceLtp: number;
    peLtp: number;
    ceOi: number;
    peOi: number;
    ceChgOi: number;
    peChgOi: number;
    ceVol: number;
    peVol: number;
    ceSymbol?: string;
    peSymbol?: string;
  }>;
  fetchedAtMs: number;
  fromCache: boolean;
  error?: string;
  rateLimited?: boolean;
}

export interface FyersQuoteSample {
  symbol: string;
  ltp: number;
  open?: number;
  high?: number;
  low?: number;
  prevClose?: number;
  atp?: number;
  chp?: number;
  volume?: number;
  timestampSec?: number;
}

export const FYERS_INDEX_SYMBOL_MAP: Record<string, string> = {
  NIFTY: 'NSE:NIFTY50-INDEX',
  'NIFTY 50': 'NSE:NIFTY50-INDEX',
  BANKNIFTY: 'NSE:NIFTYBANK-INDEX',
  'BANK NIFTY': 'NSE:NIFTYBANK-INDEX',
  FINNIFTY: 'NSE:FINNIFTY-INDEX',
  'NIFTY FIN SERVICE': 'NSE:FINNIFTY-INDEX',
  MIDCPNIFTY: 'NSE:MIDCPNIFTY-INDEX',
  'NIFTY MIDCAP 100': 'NSE:MIDCPNIFTY-INDEX',
  SENSEX: 'BSE:SENSEX-INDEX',
  'BSE SENSEX': 'BSE:SENSEX-INDEX',
};

export function toFyersUnderlyingSymbol(querySymbol: string): string {
  const clean = querySymbol.trim().toUpperCase();
  if (FYERS_INDEX_SYMBOL_MAP[clean]) return FYERS_INDEX_SYMBOL_MAP[clean];
  return `NSE:${clean}-EQ`;
}

export function buildFyersFuturesSymbol(symbol: string, expiryDateIso?: string): string {
  const clean = symbol
    .trim()
    .toUpperCase()
    .replace(/\s+/g, '')
    .replace('NIFTY50', 'NIFTY')
    .replace('BSESENSEX', 'SENSEX');
  const base =
    clean === 'NIFTYFIN' || clean === 'NIFTYFINSERVICE'
      ? 'FINNIFTY'
      : clean === 'NIFTYMIDCAP100'
      ? 'MIDCPNIFTY'
      : clean;

  const exch = base === 'SENSEX' ? 'BSE' : 'NSE';
  const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
  const dt = expiryDateIso ? new Date(`${expiryDateIso}T00:00:00Z`) : new Date();
  const yy = String(dt.getUTCFullYear()).slice(-2);
  const mmm = MONTHS[dt.getUTCMonth()] ?? 'DEC';
  return `${exch}:${base}${yy}${mmm}FUT`;
}

export function formatFyersContractLabel(params: {
  symbol: string;
  instrument: LegInstrument;
  strike?: number;
  expiryDate?: string;
}): string {
  const sym = params.symbol.trim().toUpperCase();
  const expShort = params.expiryDate
    ? (() => {
        const dt = new Date(`${params.expiryDate}T00:00:00Z`);
        if (Number.isNaN(dt.getTime())) return params.expiryDate;
        const dd = String(dt.getUTCDate()).padStart(2, '0');
        const mmm = dt.toLocaleString('en-US', { month: 'short', timeZone: 'UTC' }).toUpperCase();
        return `${dd}${mmm}`;
      })()
    : '';
  if (params.instrument === 'CE' || params.instrument === 'PE') {
    const k = params.strike !== undefined ? Math.round(params.strike) : '';
    return `${sym} ${expShort} ${k} ${params.instrument}`.replace(/\s+/g, ' ').trim();
  }
  if (params.instrument === 'FUT') {
    return `${sym} ${expShort} FUT`.replace(/\s+/g, ' ').trim();
  }
  return `${sym} EQ`;
}

export function buildFyersAuthHeader(cfg: FyersBrokerCredentials): {
  header?: string;
  error?: string;
} {
  const rawToken = (cfg.accessToken || '').replace(/^Bearer\s+/i, '').trim();
  if (!rawToken) {
    return {
      error: 'Fyers API v3 requires a daily Access Token alongside your App ID (API Key).',
    };
  }

  if (rawToken.includes(':')) {
    const colonIdx = rawToken.indexOf(':');
    const embeddedAppId = rawToken.slice(0, colonIdx).trim();
    const jwt = rawToken
      .slice(colonIdx + 1)
      .replace(/^Bearer\s+/i, '')
      .trim();
    if (!embeddedAppId || !jwt) {
      return {
        error:
          'Invalid Fyers Access Token format. Paste the raw token or <App_ID>:<Access_Token>.',
      };
    }
    return { header: `${embeddedAppId}:${jwt}` };
  }

  const cleanApiKey = (cfg.apiKey || '').trim();
  const cleanClientId = (cfg.clientId || '').trim();
  const appId = cleanApiKey.includes('-')
    ? cleanApiKey
    : cleanClientId.includes('-')
    ? cleanClientId
    : cleanApiKey || cleanClientId;

  if (!appId) {
    return {
      error:
        'Fyers API v3 requires your App ID (e.g. XXXXXXXXXX-100) in the API Key field alongside the Access Token.',
    };
  }

  return { header: `${appId}:${rawToken}` };
}

// =============================================================================
// FYERS STANDARD PLAN RATE LIMITER (5 req/s, 50 req/min, 5000 req/day)
// Safe ceilings: ~1.67 req/s (600ms spacing), 20 req/min (normal) / 28 req/min (high),
// 4,000 req/day (normal) / 4,700 req/day (high), plus 90s HTTP-429 circuit breaker.
// =============================================================================

const FYERS_HARD_PER_SEC = 5;
const FYERS_SAFE_SPACING_MS = 600; // ~1.67 req/sec
const FYERS_NORMAL_PER_MIN = 20;
const FYERS_HIGH_PER_MIN = 28;
const FYERS_HARD_PER_MIN = 50;
const FYERS_NORMAL_DAILY_CAP = 4000;
const FYERS_HIGH_DAILY_CAP = 4700;
const FYERS_HARD_DAILY_LIMIT = 5000;
const FYERS_429_COOLDOWN_MS = 90_000;

function currentIstDateKey(): string {
  const ist = new Date(Date.now() + 330 * 60_000);
  return ist.toISOString().slice(0, 10);
}

class FyersRateLimiter {
  private requestTimestampsMs: number[] = [];
  private lastRequestStartMs = 0;
  private dailyDateKey = currentIstDateKey();
  private dailyCount = 0;
  private cooldownUntilMs = 0;
  private lastError: string | undefined;
  private mutex: Promise<void> = Promise.resolve();

  private pruneAndRollDay(): void {
    const now = Date.now();
    this.requestTimestampsMs = this.requestTimestampsMs.filter((t) => now - t < 60_000);
    const today = currentIstDateKey();
    if (today !== this.dailyDateKey) {
      this.dailyDateKey = today;
      this.dailyCount = 0;
      this.lastError = undefined;
    }
  }

  public getSnapshot(): FyersRateLimitSnapshot {
    this.pruneAndRollDay();
    const now = Date.now();
    const usedLastSecond = this.requestTimestampsMs.filter((t) => now - t < 1000).length;
    const usedLastMinute = this.requestTimestampsMs.length;
    const cooldownRemainingSec = Math.max(
      0,
      Math.ceil((this.cooldownUntilMs - now) / 1000)
    );
    return {
      usedLastSecond,
      limitPerSecond: FYERS_HARD_PER_SEC,
      usedLastMinute,
      limitPerMinute: FYERS_NORMAL_PER_MIN,
      remainingMinuteBudget: Math.max(0, FYERS_NORMAL_PER_MIN - usedLastMinute),
      usedToday: this.dailyCount,
      dailySoftCap: FYERS_NORMAL_DAILY_CAP,
      dailyHardLimit: FYERS_HARD_DAILY_LIMIT,
      cooldownRemainingSec,
      isCooldownActive: cooldownRemainingSec > 0,
      lastError: this.lastError,
    };
  }

  public record429Cooldown(detail?: string): void {
    this.cooldownUntilMs = Date.now() + FYERS_429_COOLDOWN_MS;
    this.lastError =
      detail ||
      'Fyers Standard Plan rate limit (HTTP 429) hit — auto-paused for 90s to protect your account.';
  }

  public clearErrorIfOk(): void {
    if (Date.now() >= this.cooldownUntilMs) {
      this.lastError = undefined;
    }
  }

  public async acquireSlot(priority: 'HIGH' | 'NORMAL' = 'NORMAL'): Promise<{
    ok: boolean;
    reason?: string;
    rateLimited?: boolean;
  }> {
    let release!: () => void;
    const prev = this.mutex;
    this.mutex = new Promise<void>((resolve) => {
      release = resolve;
    });
    await prev;

    try {
      this.pruneAndRollDay();
      const now = Date.now();

      if (now < this.cooldownUntilMs) {
        const secs = Math.ceil((this.cooldownUntilMs - now) / 1000);
        return {
          ok: false,
          rateLimited: true,
          reason: `Fyers API cooldown active (${secs}s remaining) to prevent Standard Plan ban.`,
        };
      }

      const dailyLimit =
        priority === 'HIGH' ? FYERS_HIGH_DAILY_CAP : FYERS_NORMAL_DAILY_CAP;
      if (this.dailyCount >= dailyLimit) {
        return {
          ok: false,
          rateLimited: true,
          reason: `Fyers daily safety ceiling reached (${this.dailyCount}/${FYERS_HARD_DAILY_LIMIT} requests today).`,
        };
      }

      const minuteCap = priority === 'HIGH' ? FYERS_HIGH_PER_MIN : FYERS_NORMAL_PER_MIN;
      if (this.requestTimestampsMs.length >= minuteCap) {
        const oldest = this.requestTimestampsMs[0];
        const waitSec = Math.max(1, Math.ceil((60_000 - (now - oldest)) / 1000));
        return {
          ok: false,
          rateLimited: true,
          reason: `Fyers minute budget (${this.requestTimestampsMs.length}/${FYERS_HARD_PER_MIN} rpm) reached — auto-resuming in ~${waitSec}s.`,
        };
      }

      const elapsedSinceLast = now - this.lastRequestStartMs;
      if (elapsedSinceLast < FYERS_SAFE_SPACING_MS) {
        await new Promise((r) => setTimeout(r, FYERS_SAFE_SPACING_MS - elapsedSinceLast));
      }

      const stamp = Date.now();
      this.lastRequestStartMs = stamp;
      this.requestTimestampsMs.push(stamp);
      this.dailyCount += 1;
      return { ok: true };
    } finally {
      release();
    }
  }
}

export const fyersRateLimiter = new FyersRateLimiter();

// =============================================================================
// BATCH QUOTES (/data/quotes — up to 50 symbols per HTTP call!)
// =============================================================================

const QUOTE_CACHE_TTL_MS = 45_000;
const quoteCache = new Map<string, { fetchedAtMs: number; quote: FyersQuoteSample }>();

export async function fetchFyersQuotesBatch(
  cfg: FyersBrokerCredentials,
  rawSymbols: string[],
  priority: 'HIGH' | 'NORMAL' = 'NORMAL'
): Promise<{
  quotes: Map<string, FyersQuoteSample>;
  error?: string;
  rateLimited?: boolean;
}> {
  const quotes = new Map<string, FyersQuoteSample>();
  const auth = buildFyersAuthHeader(cfg);
  if (!auth.header) {
    return { quotes, error: auth.error };
  }

  const now = Date.now();
  const uniqueMissing: string[] = [];
  const seen = new Set<string>();
  for (const s of rawSymbols) {
    const clean = s.trim();
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    const cached = quoteCache.get(clean);
    if (cached && now - cached.fetchedAtMs < QUOTE_CACHE_TTL_MS && cached.quote.ltp > 0) {
      quotes.set(clean, cached.quote);
    } else {
      uniqueMissing.push(clean);
    }
  }

  if (uniqueMissing.length === 0) {
    return { quotes };
  }

  // Fyers Standard Plan: max 50 symbols per /data/quotes request
  for (let i = 0; i < uniqueMissing.length; i += 50) {
    const chunk = uniqueMissing.slice(i, i + 50);
    const slot = await fyersRateLimiter.acquireSlot(priority);
    if (!slot.ok) {
      return { quotes, error: slot.reason, rateLimited: slot.rateLimited };
    }

    try {
      const resp = await fetch(
        `https://api-t1.fyers.in/data/quotes?symbols=${encodeURIComponent(chunk.join(','))}`,
        {
          headers: { Authorization: auth.header },
          signal: AbortSignal.timeout(6000),
        }
      );

      if (resp.status === 429) {
        fyersRateLimiter.record429Cooldown('Fyers /data/quotes returned HTTP 429 (rate limited).');
        return {
          quotes,
          error: 'Fyers API rate limit (HTTP 429) — auto-paused 90s.',
          rateLimited: true,
        };
      }

      const json = (await resp.json().catch(() => null)) as {
        s?: string;
        code?: number;
        message?: string;
        d?: Array<{
          n?: string;
          s?: string;
          v?: {
            symbol?: string;
            lp?: number;
            open_price?: number;
            high_price?: number;
            low_price?: number;
            prev_close_price?: number;
            atp?: number;
            chp?: number;
            volume?: number;
            tt?: number;
          };
        }>;
      } | null;

      if (!resp.ok || json?.s === 'error') {
        return {
          quotes,
          error: json?.message || `Fyers quotes HTTP ${resp.status}`,
        };
      }

      fyersRateLimiter.clearErrorIfOk();
      const stamp = Date.now();
      for (const item of json?.d ?? []) {
        const symKey = item.v?.symbol || item.n;
        const ltp = Number(item.v?.lp ?? 0);
        if (!symKey || !Number.isFinite(ltp) || ltp <= 0) continue;
        const sample: FyersQuoteSample = {
          symbol: symKey,
          ltp,
          open: item.v?.open_price,
          high: item.v?.high_price,
          low: item.v?.low_price,
          prevClose: item.v?.prev_close_price,
          atp: item.v?.atp,
          chp: item.v?.chp,
          volume: item.v?.volume,
          timestampSec: item.v?.tt,
        };
        quotes.set(symKey, sample);
        if (item.n) quotes.set(item.n, sample);
        quoteCache.set(symKey, { fetchedAtMs: stamp, quote: sample });
        if (item.n) quoteCache.set(item.n, { fetchedAtMs: stamp, quote: sample });
      }
    } catch {
      return { quotes, error: 'Fyers /data/quotes request timed out' };
    }
  }

  return { quotes };
}

// =============================================================================
// OPTION CHAIN CACHE + EXPIRY RESOLUTION (/data/options-chain-v3)
// =============================================================================

const CHAIN_CACHE_TTL_MS = 90_000;
const EXPIRY_LIST_TTL_MS = 60 * 60_000;
const chainCache = new Map<string, FyersChainLookupResult>();
const optionChainInFlight = new Map<
  string,
  Promise<FyersChainLookupResult | { error: string; rateLimited?: boolean }>
>();
const expiryDirectoryCache = new Map<
  string,
  { fetchedAtMs: number; expiries: Array<{ dateIso: string; epoch: string; flag: string }> }
>();

function parseFyersDdmmyyyyToIso(dateStr?: string): string | null {
  if (!dateStr) return null;
  const parts = dateStr.trim().split('-');
  if (parts.length !== 3) return null;
  const [dd, mm, yyyy] = parts;
  if (yyyy.length !== 4) return null;
  return `${yyyy}-${mm.padStart(2, '0')}-${dd.padStart(2, '0')}`;
}

function pickFyersExpiryEntry(
  expiries: Array<{ dateIso: string; epoch: string; flag: string }>,
  options?: { targetExpiryDate?: string; expiryRule?: ExpiryRule }
): { dateIso: string; epoch: string; flag: string } | null {
  if (expiries.length === 0) return null;
  if (options?.targetExpiryDate) {
    const exact = expiries.find((e) => e.dateIso === options.targetExpiryDate);
    if (exact) return exact;
  }
  const rule = options?.expiryRule;
  if (rule === 'CURRENT_MONTH') {
    const now = new Date(Date.now() + 330 * 60_000);
    const curYm = now.toISOString().slice(0, 7);
    const monthly =
      expiries.find((e) => e.flag === 'M' && e.dateIso.startsWith(curYm)) ??
      expiries.find((e) => e.flag === 'M');
    if (monthly) return monthly;
  }
  if (rule === 'NEXT_MONTH') {
    const monthlies = expiries.filter((e) => e.flag === 'M');
    if (monthlies.length >= 2) return monthlies[1];
    if (monthlies.length === 1) return monthlies[0];
  }
  return expiries[0];
}

export async function fetchFyersOptionChainDetailed(
  cfg: FyersBrokerCredentials,
  querySymbol: string,
  options?: {
    targetExpiryDate?: string;
    expiryRule?: ExpiryRule;
    strikeCount?: number;
    priority?: 'HIGH' | 'NORMAL';
  }
): Promise<FyersChainLookupResult | { error: string; rateLimited?: boolean }> {
  const auth = buildFyersAuthHeader(cfg);
  if (!auth.header) {
    return { error: auth.error || 'Fyers credentials missing' };
  }

  const fyersSym = toFyersUnderlyingSymbol(querySymbol);
  const strikeCount = Math.min(50, Math.max(12, options?.strikeCount ?? 25));
  const priority = options?.priority ?? 'NORMAL';
  const now = Date.now();

  // Check if we already know expiry epoch from cached expiry directory
  const dirEntry = expiryDirectoryCache.get(fyersSym);
  const knownExpiries =
    dirEntry && now - dirEntry.fetchedAtMs < EXPIRY_LIST_TTL_MS ? dirEntry.expiries : null;
  const chosenKnown = knownExpiries ? pickFyersExpiryEntry(knownExpiries, options) : null;

  const cacheKey = `${fyersSym}::${chosenKnown?.dateIso || options?.targetExpiryDate || options?.expiryRule || 'NEAREST'}::sc${strikeCount}`;
  const cached = chainCache.get(cacheKey);
  if (cached && now - cached.fetchedAtMs < CHAIN_CACHE_TTL_MS) {
    return { ...cached, fromCache: true };
  }

  const existingInFlight = optionChainInFlight.get(cacheKey);
  if (existingInFlight) {
    return existingInFlight;
  }

  const runPromise = (async (): Promise<FyersChainLookupResult | { error: string; rateLimited?: boolean }> => {

  const fetchRawChain = async (epochTimestamp?: string) => {
    const slot = await fyersRateLimiter.acquireSlot(priority);
    if (!slot.ok) {
      return { error: slot.reason || 'Rate limited', rateLimited: slot.rateLimited };
    }
    const qs = new URLSearchParams({
      symbol: fyersSym,
      strikecount: String(strikeCount),
    });
    if (epochTimestamp) {
      qs.set('timestamp', epochTimestamp);
    }
    try {
      const resp = await fetch(
        `https://api-t1.fyers.in/data/options-chain-v3?${qs.toString()}`,
        {
          headers: { Authorization: auth.header! },
          signal: AbortSignal.timeout(6500),
        }
      );
      if (resp.status === 429) {
        fyersRateLimiter.record429Cooldown(
          'Fyers /data/options-chain-v3 returned HTTP 429 (rate limited).'
        );
        return {
          error: 'Fyers API rate limit (HTTP 429) — auto-paused 90s.',
          rateLimited: true,
        };
      }
      const json = (await resp.json().catch(() => null)) as {
        s?: string;
        code?: number;
        message?: string;
        data?: {
          expiryData?: Array<{ date?: string; expiry?: string; expiry_flag?: string }>;
          optionsChain?: Array<{
            symbol?: string;
            strike_price?: number;
            option_type?: string;
            ltp?: number;
            oi?: number;
            oich?: number;
            volume?: number;
            iv?: number;
            delta?: number;
            gamma?: number;
            theta?: number;
            vega?: number;
          }>;
        };
      } | null;

      if (!resp.ok || json?.s === 'error') {
        const detail = json?.message
          ? `${json.message}${json.code !== undefined ? ` (code ${json.code})` : ''}`
          : `HTTP ${resp.status}`;
        return { error: `Fyers Option Chain error: ${detail}` };
      }

      fyersRateLimiter.clearErrorIfOk();
      return { data: json?.data };
    } catch {
      return { error: 'Fyers Option Chain request timed out' };
    }
  };

  let raw = await fetchRawChain(chosenKnown?.epoch);
  if ('error' in raw && raw.error) {
    return { error: raw.error, rateLimited: raw.rateLimited };
  }

  const availableExpiries = (raw.data?.expiryData ?? [])
    .map((e) => ({
      dateIso: parseFyersDdmmyyyyToIso(e.date) || '',
      epoch: String(e.expiry || ''),
      flag: String(e.expiry_flag || 'W'),
    }))
    .filter((e) => Boolean(e.dateIso && e.epoch));

  if (availableExpiries.length > 0) {
    expiryDirectoryCache.set(fyersSym, {
      fetchedAtMs: Date.now(),
      expiries: availableExpiries,
    });
  }

  let resolvedExpiry = chosenKnown ?? pickFyersExpiryEntry(availableExpiries, options);
  // If we didn't have the directory before calling and the desired expiry isn't nearest, fetch that epoch once
  if (
    !chosenKnown &&
    resolvedExpiry &&
    availableExpiries[0] &&
    resolvedExpiry.epoch !== availableExpiries[0].epoch
  ) {
    const specificCacheKey = `${fyersSym}::${resolvedExpiry.dateIso}::sc${strikeCount}`;
    const specificCached = chainCache.get(specificCacheKey);
    if (specificCached && Date.now() - specificCached.fetchedAtMs < CHAIN_CACHE_TTL_MS) {
      return { ...specificCached, fromCache: true };
    }
    const secondRaw = await fetchRawChain(resolvedExpiry.epoch);
    if (!('error' in secondRaw)) {
      raw = secondRaw;
    }
  }

  const items = raw.data?.optionsChain ?? [];
  if (items.length === 0) {
    return { error: `Fyers returned empty option chain for ${fyersSym}.` };
  }

  let spotPrice = 0;
  const contracts = new Map<string, FyersContractQuote>();
  const byStrike = new Map<
    number,
    {
      strike: number;
      ceLtp: number;
      peLtp: number;
      ceOi: number;
      peOi: number;
      ceChgOi: number;
      peChgOi: number;
      ceVol: number;
      peVol: number;
      ceSymbol?: string;
      peSymbol?: string;
    }
  >();

  for (const item of items) {
    if (item.strike_price === -1 && item.ltp && item.ltp > 0) {
      spotPrice = Number(item.ltp);
      continue;
    }
    const k = Number(item.strike_price);
    if (!Number.isFinite(k) || k <= 0) continue;
    const optType = item.option_type === 'CE' ? 'CE' : item.option_type === 'PE' ? 'PE' : null;
    if (!optType) continue;

    const ltp = Number(item.ltp ?? 0);
    const brokerSym = item.symbol || '';
    contracts.set(`${optType}:${k}`, {
      brokerSymbol: brokerSym,
      strike: k,
      optionType: optType,
      ltp,
      oi: Number(item.oi ?? 0),
      oich: Number(item.oich ?? 0),
      volume: Number(item.volume ?? 0),
      iv: item.iv,
      delta: item.delta,
      gamma: item.gamma,
      theta: item.theta,
      vega: item.vega,
    });

    const row = byStrike.get(k) ?? {
      strike: k,
      ceLtp: 0,
      peLtp: 0,
      ceOi: 0,
      peOi: 0,
      ceChgOi: 0,
      peChgOi: 0,
      ceVol: 0,
      peVol: 0,
    };
    if (optType === 'CE') {
      row.ceLtp = ltp;
      row.ceOi = Number(item.oi ?? 0);
      row.ceChgOi = Number(item.oich ?? 0);
      row.ceVol = Number(item.volume ?? 0);
      row.ceSymbol = brokerSym;
    } else {
      row.peLtp = ltp;
      row.peOi = Number(item.oi ?? 0);
      row.peChgOi = Number(item.oich ?? 0);
      row.peVol = Number(item.volume ?? 0);
      row.peSymbol = brokerSym;
    }
    byStrike.set(k, row);
  }

  const rows = Array.from(byStrike.values()).sort((a, b) => a.strike - b.strike);
  const expiryIso =
    resolvedExpiry?.dateIso || options?.targetExpiryDate || currentIstDateKey();

  const result: FyersChainLookupResult = {
    fyersUnderlying: fyersSym,
    spotPrice,
    expiryDate: expiryIso,
    availableExpiries,
    contracts,
    rows,
    fetchedAtMs: Date.now(),
    fromCache: false,
  };

  chainCache.set(cacheKey, result);
  chainCache.set(`${fyersSym}::${expiryIso}::sc${strikeCount}`, result);
  return result;
  })();

  optionChainInFlight.set(cacheKey, runPromise);
  try {
    return await runPromise;
  } finally {
    optionChainInFlight.delete(cacheKey);
  }
}

// =============================================================================
// HISTORICAL CONTRACT CANDLES (/data/history — Unexpired Current Expiry Contracts)
// Counts under normal Fyers Standard Plan limits (5/s, 50/m, 5000/day),
// NOT the 10/day expired-contracts quota.
// =============================================================================

export interface FyersCandle {
  timestampMs: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

const HISTORY_CACHE_TTL_MS = 10 * 60_000;
const contractHistoryCache = new Map<
  string,
  { fetchedAtMs: number; candles: FyersCandle[] }
>();
const contractHistoryInFlight = new Map<
  string,
  Promise<{
    candles: FyersCandle[];
    fromCache: boolean;
    error?: string;
    rateLimited?: boolean;
  }>
>();

export async function fetchFyersContractCandles(
  cfg: FyersBrokerCredentials,
  brokerSymbol: string,
  options: {
    resolution?: '15' | '60' | 'D';
    rangeFromIso: string;
    rangeToIso: string;
    priority?: 'HIGH' | 'NORMAL';
  }
): Promise<{
  candles: FyersCandle[];
  fromCache: boolean;
  error?: string;
  rateLimited?: boolean;
}> {
  const cleanSym = brokerSymbol.trim();
  if (!cleanSym) {
    return { candles: [], fromCache: false, error: 'Missing contract symbol.' };
  }
  const auth = buildFyersAuthHeader(cfg);
  if (!auth.header) {
    return { candles: [], fromCache: false, error: auth.error };
  }

  const resolution = options.resolution ?? '60';
  const rangeFrom = options.rangeFromIso.slice(0, 10);
  const rangeTo = options.rangeToIso.slice(0, 10);
  const priority = options.priority ?? 'NORMAL';
  const cacheKey = `${cleanSym}::${resolution}::${rangeFrom}::${rangeTo}`;

  const now = Date.now();
  const cached = contractHistoryCache.get(cacheKey);
  if (cached && now - cached.fetchedAtMs < HISTORY_CACHE_TTL_MS) {
    return { candles: cached.candles, fromCache: true };
  }

  const inflight = contractHistoryInFlight.get(cacheKey);
  if (inflight) {
    return inflight;
  }

  const authHeader = auth.header;
  const runTask = (async () => {
  const slot = await fyersRateLimiter.acquireSlot(priority);
  if (!slot.ok) {
    return {
      candles: [],
      fromCache: false,
      error: slot.reason || 'Rate limit reached',
      rateLimited: slot.rateLimited,
    };
  }

  try {
    const qs = new URLSearchParams({
      symbol: cleanSym,
      resolution,
      date_format: '1',
      range_from: rangeFrom,
      range_to: rangeTo,
      cont_flag: '0',
      oi_flag: '1',
    });
    const resp = await fetch(`https://api-t1.fyers.in/data/history?${qs.toString()}`, {
      headers: { Authorization: authHeader },
      signal: AbortSignal.timeout(7000),
    });

    if (resp.status === 429) {
      fyersRateLimiter.record429Cooldown(
        'Fyers /data/history returned HTTP 429 (rate limited).'
      );
      return {
        candles: [],
        fromCache: false,
        error: 'Fyers API rate limit (HTTP 429) — auto-paused 90s.',
        rateLimited: true,
      };
    }

    const json = (await resp.json().catch(() => null)) as {
      s?: string;
      code?: number;
      message?: string;
      candles?: Array<[number, number, number, number, number, number?]>;
    } | null;

    if (!resp.ok || json?.s === 'error') {
      const detail = json?.message
        ? `${json.message}${json.code !== undefined ? ` (code ${json.code})` : ''}`
        : `HTTP ${resp.status}`;
      return { candles: [], fromCache: false, error: `Fyers /data/history: ${detail}` };
    }

    fyersRateLimiter.clearErrorIfOk();
    const rawCandles = Array.isArray(json?.candles) ? json!.candles : [];
    const candles: FyersCandle[] = rawCandles
      .filter((c) => Array.isArray(c) && c.length >= 5 && Number(c[4]) > 0)
      .map((c) => {
        const tsRaw = Number(c[0]);
        const tsMs = tsRaw > 1e12 ? tsRaw : tsRaw * 1000;
        return {
          timestampMs: tsMs,
          open: Number(c[1]),
          high: Number(c[2]),
          low: Number(c[3]),
          close: Number(c[4]),
          volume: Number(c[5] ?? 0),
        };
      })
      .sort((a, b) => a.timestampMs - b.timestampMs);

    if (candles.length > 0) {
      contractHistoryCache.set(cacheKey, { fetchedAtMs: Date.now(), candles });
    }
    return { candles, fromCache: false };
  } catch {
    return { candles: [], fromCache: false, error: 'Fyers /data/history request timed out.' };
  }
  })();

  contractHistoryInFlight.set(cacheKey, runTask);
  try {
    return await runTask;
  } finally {
    contractHistoryInFlight.delete(cacheKey);
  }
}

export function isMonthlyOnlyFnoSymbol(symbol: string): boolean {
  const upper = symbol.trim().toUpperCase();
  if (upper.includes('BANK')) return true; // BANKNIFTY -> monthly
  if (upper === 'NIFTY' || upper === 'NIFTY 50' || upper === 'NIFTY50') return false; // weekly
  if (upper === 'SENSEX' || upper === 'BSE SENSEX') return false; // weekly
  return true; // FINNIFTY, MIDCPNIFTY & all Stock Options -> monthly
}

export function computeCurrentActiveExpiryWindow(params: {
  symbol: string;
  expiryRule?: ExpiryRule;
  instrumentType?: string;
  todayIso?: string;
}): {
  cycleKind: 'WEEKLY' | 'MONTHLY';
  windowStartIso: string;
  windowEndIso: string;
} {
  const todayIso = (params.todayIso || currentIstDateKey()).slice(0, 10);
  const todayMs = Date.parse(`${todayIso}T00:00:00Z`) || Date.now();
  const monthlyOnly = isMonthlyOnlyFnoSymbol(params.symbol);
  const forceMonthly =
    monthlyOnly ||
    params.instrumentType === 'FUT' ||
    params.expiryRule === 'CURRENT_MONTH' ||
    params.expiryRule === 'NEXT_MONTH';

  const lookbackWindowDays = forceMonthly ? 32 : 8;
  const startMs = todayMs - lookbackWindowDays * 86_400_000;
  return {
    cycleKind: forceMonthly ? 'MONTHLY' : 'WEEKLY',
    windowStartIso: new Date(startMs).toISOString().slice(0, 10),
    windowEndIso: todayIso,
  };
}

