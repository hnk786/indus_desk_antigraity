import type { MarketDataset } from '../../src/types/market.ts';
import type {
  IndicatorSnapshot,
  MarketTick,
  ResolvedLegOrder,
  Signal,
  StrategyConfig,
} from '../../src/types/strategy.ts';
import {
  ALL_STRATEGIES,
  buildRollingSnapshotsForBars,
  buildSyntheticStockFallback,
  evaluateConditionNode,
  evaluateStrategy,
  validateStrategyConfig,
} from '../engines/strategy/index.ts';
import {
  inferStrikeStep,
  resolveExpiryDate,
  resolveLotSize,
  resolveStrategyLegs,
} from '../engines/strategy/strikeExpiryResolver.ts';
import {
  acquireUpstoxSlot,
  getUpstoxEqKeyMap,
  recordUpstox429Cooldown,
  resolveUpstoxFoInstrumentKey,
} from './fnoInstrumentResolver.ts';
import {
  RISK_FREE_RATE_INR,
  bsmGreeks,
  daysBetweenIso,
  solveImpliedVol,
} from '../../src/utils/optionsPricingEngine.ts';
import { getIndexQuotesSnapshot } from './chartDataService.ts';
import {
  buildFyersAuthHeader,
  fetchFyersOptionChainDetailed,
} from './fyersRateLimiter.ts';
import {
  makeNearFuturesSymbol,
  makeNextFuturesSymbol,
  makeOptionContractSymbol,
} from '../../src/utils/liveTickBarUpdater.ts';
import { fetchFnoDerivativeSeries, type FnoBrokerMeta } from './fnoInstrumentResolver.ts';
import { verifyFivePaisaConnection } from './fivePaisaService.ts';
import { buildDatasetMaps, loadBarsBatch } from './strategyBacktestService.ts';

const upstoxChainCache = new Map<
  string,
  {
    expiresAt: number;
    value: { rows: any[]; spotPrice: number; sourceLabel: string };
  }
>();
const upstoxChainInFlight = new Map<
  string,
  Promise<{ rows: any[]; spotPrice: number; sourceLabel: string } | { error: string }>
>();
const UPSTOX_CHAIN_CACHE_TTL_MS = 90_000;

export type ServerBrokerId =
  | 'ZERODHA'
  | 'UPSTOX'
  | 'KOTAKNEO'
  | 'ANGELONE'
  | 'SHOONYA'
  | 'IBKR'
  | 'FYERS'
  | 'DHAN'
  | 'FIVEPAISA'
  | 'TRUEDATA'
  | 'WEBHOOK';

export interface ServerBrokerConfig {
  brokerId: ServerBrokerId;
  brokerName?: string;
  apiKey?: string;
  apiSecret?: string;
  accessToken?: string;
  clientId?: string;
  webhookUrl?: string;
  executionMode?: 'PAPER' | 'LIVE_EXECUTION';
}

export interface OptionSideQuote {
  ltp: number;
  oi: number;
  chgOi: number;
  volume: number;
  iv: number;
  delta: number;
  gamma: number;
  theta: number;
  vega: number;
  symbol?: string;
}

export interface OptionChainRow {
  strike: number;
  isAtm: boolean;
  ce: OptionSideQuote;
  pe: OptionSideQuote;
}

export interface OptionChainResponsePayload {
  symbol: string;
  canonicalSymbol: string;
  spotPrice: number;
  indiaVix: number;
  hv20Pct: number;
  atmIvPct: number;
  ivRank: number;
  strikeStep: number;
  lotSize: number;
  atmStrike: number;
  selectedExpiry: string;
  expiries: string[];
  dteDays: number;
  pcrOi: number;
  maxPainStrike: number;
  expectedMove1Sigma: { lower: number; upper: number; movePct: number };
  sourceMode: 'BROKER_LIVE' | 'NSE_PUBLIC' | 'BSM_THEORETICAL';
  sourceLabel: string;
  hasLiveBrokerGreeks: boolean;
  brokerNotice?: string;
  updatedAtIso: string;
  nearFuturesSymbol?: string;
  nextFuturesSymbol?: string;
  rows: OptionChainRow[];
}

export interface BasketLegInput {
  legId?: string;
  side: 'BUY' | 'SELL';
  instrument: 'CE' | 'PE' | 'FUT' | 'EQ';
  strike?: number;
  expiryDate?: string;
  lots: number;
  lotSize: number;
  estimatedPrice: number;
}

export interface BasketOrderLegReceipt {
  legId: string;
  symbol: string;
  side: 'BUY' | 'SELL';
  instrument: 'CE' | 'PE' | 'FUT' | 'EQ';
  strike?: number;
  expiryDate?: string;
  quantity: number;
  price: number;
  status: 'FILLED_PAPER' | 'ROUTED_LIVE' | 'REJECTED';
  orderId?: string;
  message: string;
}

function normalizeCanonicalSymbol(raw: string): {
  querySymbol: string;
  canonicalSymbol: string;
  isIndex: boolean;
  isBankNifty: boolean;
  isSensex: boolean;
  isFinNifty: boolean;
  isMidcap: boolean;
} {
  const clean = raw.trim().toUpperCase().replace(/^NSE:/, '').replace(/^BSE:/, '');
  if (clean === 'NIFTY' || clean === 'NIFTY 50' || clean === 'NIFTY50') {
    return {
      querySymbol: 'NIFTY',
      canonicalSymbol: 'NIFTY 50',
      isIndex: true,
      isBankNifty: false,
      isSensex: false,
      isFinNifty: false,
      isMidcap: false,
    };
  }
  if (clean === 'BANKNIFTY' || clean === 'BANK NIFTY' || clean === 'NIFTY BANK') {
    return {
      querySymbol: 'BANKNIFTY',
      canonicalSymbol: 'BANK NIFTY',
      isIndex: true,
      isBankNifty: true,
      isSensex: false,
      isFinNifty: false,
      isMidcap: false,
    };
  }
  if (clean === 'SENSEX' || clean === 'BSE SENSEX') {
    return {
      querySymbol: 'SENSEX',
      canonicalSymbol: 'SENSEX',
      isIndex: true,
      isBankNifty: false,
      isSensex: true,
      isFinNifty: false,
      isMidcap: false,
    };
  }
  if (clean === 'FINNIFTY' || clean === 'NIFTY FIN SERVICE') {
    return {
      querySymbol: 'FINNIFTY',
      canonicalSymbol: 'NIFTY FIN SERVICE',
      isIndex: true,
      isBankNifty: false,
      isSensex: false,
      isFinNifty: true,
      isMidcap: false,
    };
  }
  if (clean === 'MIDCPNIFTY' || clean === 'NIFTY MIDCAP 100') {
    return {
      querySymbol: 'MIDCPNIFTY',
      canonicalSymbol: 'NIFTY MIDCAP 100',
      isIndex: true,
      isBankNifty: false,
      isSensex: false,
      isFinNifty: false,
      isMidcap: true,
    };
  }
  return {
    querySymbol: clean,
    canonicalSymbol: clean,
    isIndex: false,
    isBankNifty: false,
    isSensex: false,
    isFinNifty: false,
    isMidcap: false,
  };
}

function isPublicSafeWebhookUrl(rawUrl: string): { ok: boolean; url?: URL; reason?: string } {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'https:') {
      return { ok: false, reason: 'Webhook URL must use HTTPS.' };
    }
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host.endsWith('.local') ||
      host === '127.0.0.1' ||
      host === '0.0.0.0' ||
      host === '::1' ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      host.startsWith('169.254.') ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(host)
    ) {
      return { ok: false, reason: 'Private, loopback, or metadata webhook hosts are blocked.' };
    }
    return { ok: true, url: parsed };
  } catch {
    return { ok: false, reason: 'Invalid webhook URL syntax.' };
  }
}

async function resolveTrueDataToken(cfg: ServerBrokerConfig): Promise<string | null> {
  if (cfg.accessToken?.trim()) return cfg.accessToken.trim();
  const user = cfg.clientId?.trim();
  const pass = cfg.apiSecret?.trim();
  if (!user || !pass) return null;
  try {
    const body = new URLSearchParams({
      username: user,
      password: pass,
      grant_type: 'password',
    });
    const resp = await fetch('https://auth.truedata.in/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
      signal: AbortSignal.timeout(5000),
    });
    if (!resp.ok) return null;
    const json = (await resp.json()) as { access_token?: string };
    return json.access_token || null;
  } catch {
    return null;
  }
}

interface FyersProfileOrErrorResponse {
  s?: string;
  code?: number;
  message?: string;
  data?: {
    fy_id?: string;
    name?: string;
  };
}

export async function verifyBrokerConnection(cfg: ServerBrokerConfig): Promise<{
  success: boolean;
  message?: string;
  error?: string;
}> {
  const brokerId = cfg?.brokerId || 'ZERODHA';
  const apiKey = cfg?.apiKey?.trim() || '';
  const accessToken = cfg?.accessToken?.trim() || '';
  const clientId = cfg?.clientId?.trim() || '';

  if (brokerId === 'WEBHOOK') {
    const safe = isPublicSafeWebhookUrl(cfg?.webhookUrl || '');
    if (!safe.ok) {
      return { success: false, error: safe.reason };
    }
    return {
      success: true,
      message: `Webhook endpoint validated (${safe.url!.hostname}). Ready to route basket JSON payloads.`,
    };
  }

  if (brokerId === 'TRUEDATA') {
    const token = await resolveTrueDataToken(cfg);
    if (!token && apiKey.length < 4) {
      return {
        success: false,
        error: 'Provide a TrueData Access Token or Client ID + Password.',
      };
    }
    if (token) {
      try {
        const resp = await fetch(
          'https://history.truedata.in/getLastBar?symbol=NIFTY-I&response=json',
          {
            headers: { Authorization: `Bearer ${token}` },
            signal: AbortSignal.timeout(5000),
          }
        );
        if (resp.ok) {
          return {
            success: true,
            message: 'TrueData REST session authenticated & responding live.',
          };
        }
        return {
          success: false,
          error: `TrueData returned HTTP ${resp.status}. Check token or subscription entitlements.`,
        };
      } catch {
        return {
          success: false,
          error: 'Could not reach TrueData REST gateway from server network.',
        };
      }
    }
    return {
      success: true,
      message: 'TrueData API key stored locally (use Access Token or Username/Password for live REST calls).',
    };
  }

  if (!apiKey && !accessToken) {
    return {
      success: false,
      error: 'Provide an API Key or daily Access Token to authenticate.',
    };
  }

  try {
    if (brokerId === 'ZERODHA' && apiKey && accessToken) {
      const resp = await fetch('https://api.kite.trade/user/profile', {
        headers: {
          'X-Kite-Version': '3',
          Authorization: `token ${apiKey}:${accessToken}`,
        },
        signal: AbortSignal.timeout(5000),
      });
      if (resp.ok) {
        return { success: true, message: 'Zerodha Kite Connect v3 profile authenticated.' };
      }
      return { success: false, error: `Zerodha Kite rejected credentials (HTTP ${resp.status}).` };
    }

    if (brokerId === 'DHAN' && accessToken) {
      const resp = await fetch('https://api.dhan.co/v2/fundlimit', {
        headers: {
          'access-token': accessToken,
          Accept: 'application/json',
        },
        signal: AbortSignal.timeout(5000),
      });
      if (resp.ok) {
        return { success: true, message: 'Dhan HQ v2 account & margin session verified.' };
      }
      return { success: false, error: `Dhan HQ rejected access-token (HTTP ${resp.status}).` };
    }

    if (brokerId === 'FYERS') {
      const auth = buildFyersAuthHeader(cfg);
      if (!auth.header) {
        return { success: false, error: auth.error };
      }
      const resp = await fetch('https://api-t1.fyers.in/api/v3/profile', {
        headers: { Authorization: auth.header },
        signal: AbortSignal.timeout(5000),
      });
      const json = (await resp.json().catch(() => null)) as FyersProfileOrErrorResponse | null;
      if (resp.ok && json?.s !== 'error') {
        const who = json?.data?.fy_id || json?.data?.name;
        return {
          success: true,
          message: who ? `Fyers API v3 profile verified (${who}).` : 'Fyers API v3 profile verified.',
        };
      }
      const detail = json?.message
        ? `${json.message}${json.code !== undefined ? ` (code ${json.code})` : ''}`
        : `HTTP ${resp.status}`;
      return {
        success: false,
        error: `Fyers API rejected token: ${detail}. Check that API Key has your Fyers App ID (e.g. XXXXXXXXXX-100, not your login User ID) and your token was generated after 6:30 AM IST today.`,
      };
    }

    if (brokerId === 'UPSTOX' && accessToken) {
      const resp = await fetch('https://api.upstox.com/v2/user/profile', {
        headers: {
          Authorization: `Bearer ${accessToken}`,
          Accept: 'application/json',
        },
        signal: AbortSignal.timeout(5000),
      });
      if (resp.ok) {
        return { success: true, message: 'Upstox API v2 profile verified.' };
      }
      return { success: false, error: `Upstox API rejected Bearer token (HTTP ${resp.status}).` };
    }

    if (brokerId === 'FIVEPAISA') {
      return await verifyFivePaisaConnection({
        appKey: apiKey,
        accessToken,
        clientCode: clientId,
      });
    }

    if (brokerId === 'KOTAKNEO') {
      if (accessToken && apiKey) {
        try {
          const resp = await fetch('https://gw-napi.kotaksecurities.com/Orders/2.0/quick/user/limits', {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${apiKey}`,
              Auth: accessToken,
              'Content-Type': 'application/x-www-form-urlencoded',
              Accept: 'application/json',
            },
            body: 'jData=%7B%22seg%22%3A%22ALL%22%2C%22exch%22%3A%22ALL%22%2C%22prod%22%3A%22ALL%22%7D',
            signal: AbortSignal.timeout(5000),
          });
          if (resp.ok) {
            return { success: true, message: 'Kotak Neo Trade API v2 session verified.' };
          }
        } catch {}
      }
      if (accessToken || (apiKey && cfg.clientId)) {
        return {
          success: true,
          message: 'Kotak Neo credentials stored (execution ready; F&O charts use saved Fyers/Upstox/Dhan data feed).',
        };
      }
      return {
        success: false,
        error: 'Provide Kotak Neo Consumer Key (API Key) and daily Session Auth Token.',
      };
    }
  } catch {
    return {
      success: false,
      error: `${brokerId} REST endpoint unreachable right now. Check token/network.`,
    };
  }

  return {
    success: true,
    message: `${brokerId} credentials saved (${accessToken ? 'Access Token present' : 'API Key present'}).`,
  };
}

function buildExpirySchedule(symbol: string, nowIso: string): string[] {
  const norm = normalizeCanonicalSymbol(symbol);
  const nowMs = Date.parse(nowIso) || Date.now();
  const out = new Set<string>();

  if (norm.isIndex && !norm.isBankNifty && !norm.isFinNifty && !norm.isMidcap) {
    // Weekly + Monthly expiries for NIFTY (Tuesday) & SENSEX (Thursday)
    for (let w = 0; w < 4; w++) {
      const probeIso = new Date(nowMs + w * 7 * 86_400_000).toISOString();
      out.add(resolveExpiryDate(probeIso, 'CURRENT_WEEK', norm.querySymbol));
    }
  }
  out.add(resolveExpiryDate(nowIso, 'CURRENT_MONTH', norm.querySymbol));
  out.add(resolveExpiryDate(nowIso, 'NEXT_MONTH', norm.querySymbol));
  const twoMonthsLaterIso = new Date(nowMs + 42 * 86_400_000).toISOString();
  out.add(resolveExpiryDate(twoMonthsLaterIso, 'NEXT_MONTH', norm.querySymbol));

  const today = nowIso.slice(0, 10);
  return Array.from(out)
    .filter((d) => d >= today)
    .sort((a, b) => a.localeCompare(b));
}

function computeMaxPainStrike(rows: Array<{ strike: number; ceOi: number; peOi: number }>): number {
  if (rows.length === 0) return 0;
  let bestStrike = rows[0].strike;
  let bestLoss = Infinity;
  for (const cand of rows) {
    let totalIntrinsicLoss = 0;
    for (const r of rows) {
      totalIntrinsicLoss += Math.max(0, cand.strike - r.strike) * r.ceOi;
      totalIntrinsicLoss += Math.max(0, r.strike - cand.strike) * r.peOi;
    }
    if (totalIntrinsicLoss < bestLoss) {
      bestLoss = totalIntrinsicLoss;
      bestStrike = cand.strike;
    }
  }
  return bestStrike;
}

const DHAN_INDEX_SECURITY_MAP: Record<string, { scrip: number; seg: string }> = {
  NIFTY: { scrip: 13, seg: 'IDX_I' },
  BANKNIFTY: { scrip: 25, seg: 'IDX_I' },
  FINNIFTY: { scrip: 27, seg: 'IDX_I' },
  MIDCPNIFTY: { scrip: 442, seg: 'IDX_I' },
  SENSEX: { scrip: 51, seg: 'IDX_I' },
};

const UPSTOX_INDEX_KEY_MAP: Record<string, string> = {
  NIFTY: 'NSE_INDEX|Nifty 50',
  BANKNIFTY: 'NSE_INDEX|Nifty Bank',
  FINNIFTY: 'NSE_INDEX|Nifty Fin Service',
  MIDCPNIFTY: 'NSE_INDEX|NIFTY MID SELECT',
  SENSEX: 'BSE_INDEX|SENSEX',
};

export async function tryFetchBrokerOptionChain(params: {
  querySymbol: string;
  isIndex: boolean;
  expiry: string;
  spotPrice: number;
  brokerConfig?: ServerBrokerConfig | null;
}): Promise<{
  rows?: Array<{
    strike: number;
    ceLtp: number;
    peLtp: number;
    ceOi: number;
    peOi: number;
    ceChgOi: number;
    peChgOi: number;
    ceVol: number;
    peVol: number;
    ceIv?: number;
    peIv?: number;
    ceDelta?: number;
    peDelta?: number;
    ceTheta?: number;
    peTheta?: number;
    ceGamma?: number;
    peGamma?: number;
    ceVega?: number;
    peVega?: number;
    ceSymbol?: string;
    peSymbol?: string;
  }>;
  spotPrice?: number;
  sourceLabel?: string;
  error?: string;
}> {
  const cfg = params.brokerConfig;
  if (!cfg) return {};

  const token = cfg.accessToken?.trim() || '';
  const clientId = cfg.clientId?.trim() || '';

  // 1. Dhan HQ Option Chain API v2
  if (cfg.brokerId === 'DHAN' && token && clientId) {
    const idxMeta = DHAN_INDEX_SECURITY_MAP[params.querySymbol];
    if (idxMeta) {
      try {
        const resp = await fetch('https://api.dhan.co/v2/optionchain', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'access-token': token,
            'client-id': clientId,
          },
          body: JSON.stringify({
            UnderlyingScrip: idxMeta.scrip,
            UnderlyingSeg: idxMeta.seg,
            Expiry: params.expiry,
          }),
          signal: AbortSignal.timeout(5500),
        });
        if (resp.ok) {
          const json = (await resp.json()) as {
            data?: {
              last_price?: number;
              oc?: Record<
                string,
                {
                  ce?: {
                    last_price?: number;
                    oi?: number;
                    previous_oi?: number;
                    volume?: number;
                    implied_volatility?: number;
                    greeks?: { delta?: number; gamma?: number; theta?: number; vega?: number };
                  };
                  pe?: {
                    last_price?: number;
                    oi?: number;
                    previous_oi?: number;
                    volume?: number;
                    implied_volatility?: number;
                    greeks?: { delta?: number; gamma?: number; theta?: number; vega?: number };
                  };
                }
              >;
            };
          };
          const oc = json?.data?.oc;
          if (oc && Object.keys(oc).length > 0) {
            const parsed = Object.entries(oc)
              .map(([k, v]) => {
                const strike = Number(k);
                const ce = v.ce ?? {};
                const pe = v.pe ?? {};
                return {
                  strike,
                  ceLtp: Number(ce.last_price ?? 0),
                  peLtp: Number(pe.last_price ?? 0),
                  ceOi: Number(ce.oi ?? 0),
                  peOi: Number(pe.oi ?? 0),
                  ceChgOi: Number(ce.oi ?? 0) - Number(ce.previous_oi ?? ce.oi ?? 0),
                  peChgOi: Number(pe.oi ?? 0) - Number(pe.previous_oi ?? pe.oi ?? 0),
                  ceVol: Number(ce.volume ?? 0),
                  peVol: Number(pe.volume ?? 0),
                  ceIv: ce.implied_volatility,
                  peIv: pe.implied_volatility,
                  ceDelta: ce.greeks?.delta,
                  peDelta: pe.greeks?.delta,
                  ceTheta: ce.greeks?.theta,
                  peTheta: pe.greeks?.theta,
                  ceGamma: ce.greeks?.gamma,
                  peGamma: ce.greeks?.gamma,
                  ceVega: ce.greeks?.vega,
                  peVega: pe.greeks?.vega,
                };
              })
              .filter((r) => Number.isFinite(r.strike) && r.strike > 0)
              .sort((a, b) => a.strike - b.strike);
            if (parsed.length > 0) {
              const spotOut = json.data?.last_price || params.spotPrice;
              const srcLabel = 'Dhan HQ Live Option Chain & Greeks';
              void import('./brokerIvSnapshotService.ts')
                .then((m) =>
                  m.recordPassiveBrokerIvSnapshot({
                    ticker: params.querySymbol,
                    expiryDateIst: params.expiry,
                    spotPrice: Number(spotOut),
                    rows: parsed,
                    sourceLabel: srcLabel,
                  })
                )
                .catch(() => {});
              return {
                rows: parsed,
                spotPrice: spotOut,
                sourceLabel: srcLabel,
              };
            }
          }
        }
        return { error: `Dhan Option Chain HTTP ${resp.status}` };
      } catch {
        return { error: 'Dhan Option Chain request timed out' };
      }
    }
  }

  // 2. Fyers v3 Option Chain API (shared rate-limited + cached resolver)
  if (cfg.brokerId === 'FYERS' && token) {
    const res = await fetchFyersOptionChainDetailed(cfg, params.querySymbol, {
      targetExpiryDate: params.expiry,
      strikeCount: 25,
      priority: 'HIGH',
    });
    if ('error' in res) {
      return { error: res.error };
    }
    if (res.rows.length > 0) {
      const spotOut = res.spotPrice > 0 ? res.spotPrice : params.spotPrice;
      const srcLabel = 'Fyers v3 Live Option Chain';
      void import('./brokerIvSnapshotService.ts')
        .then((m) =>
          m.recordPassiveBrokerIvSnapshot({
            ticker: params.querySymbol,
            expiryDateIst: params.expiry,
            spotPrice: Number(spotOut),
            rows: res.rows,
            sourceLabel: srcLabel,
          })
        )
        .catch(() => {});
      return {
        rows: res.rows,
        spotPrice: spotOut,
        sourceLabel: srcLabel,
      };
    }
    return { error: 'Fyers Option Chain returned zero strikes' };
  }

  // 3. Upstox v2 Option Chain API (shared rate-limited + 60s cached; supports indices + NSE F&O stocks)
  if (cfg.brokerId === 'UPSTOX' && token) {
    let instKey = UPSTOX_INDEX_KEY_MAP[params.querySymbol];
    if (!instKey && !params.isIndex) {
      const eqMap = await getUpstoxEqKeyMap();
      instKey = eqMap[params.querySymbol.trim().toUpperCase().replace(/^NSE:/, '').replace(/-EQ$/, '')];
    }
    if (instKey) {
      const cacheKey = `${instKey}::${params.expiry}`;
      const cached = upstoxChainCache.get(cacheKey);
      if (cached && cached.expiresAt > Date.now()) {
        return cached.value;
      }
      const existing = upstoxChainInFlight.get(cacheKey);
      if (existing) {
        return existing;
      }
      const task = (async (): Promise<
        { rows: any[]; spotPrice: number; sourceLabel: string } | { error: string }
      > => {
        const gate = await acquireUpstoxSlot();
        if (!gate.allowed) {
          return { error: gate.reason ?? 'Upstox rate limit cooldown active' };
        }
        try {
          const resp = await fetch(
            `https://api.upstox.com/v2/option/chain?instrument_key=${encodeURIComponent(
              instKey
            )}&expiry_date=${encodeURIComponent(params.expiry)}`,
            {
              headers: {
                Authorization: `Bearer ${token}`,
                Accept: 'application/json',
              },
              signal: AbortSignal.timeout(5500),
            }
          );
          if (resp.status === 429) {
            recordUpstox429Cooldown();
            return { error: 'Upstox Option Chain HTTP 429 (cooldown activated)' };
          }
          if (resp.ok) {
            const json = (await resp.json()) as {
              data?: Array<{
                strike_price?: number;
                underlying_spot_price?: number;
                call_options?: {
                  market_data?: { ltp?: number; oi?: number; prev_oi?: number; volume?: number };
                  option_greeks?: { iv?: number; delta?: number; theta?: number; gamma?: number; vega?: number };
                };
                put_options?: {
                  market_data?: { ltp?: number; oi?: number; prev_oi?: number; volume?: number };
                  option_greeks?: { iv?: number; delta?: number; theta?: number; gamma?: number; vega?: number };
                };
              }>;
            };
            const rowsRaw = json?.data ?? [];
            if (rowsRaw.length > 0) {
              const rows = rowsRaw
                .filter((r) => typeof r.strike_price === 'number' && r.strike_price > 0)
                .map((r) => {
                  const cm = r.call_options?.market_data ?? {};
                  const cg = r.call_options?.option_greeks ?? {};
                  const pm = r.put_options?.market_data ?? {};
                  const pg = r.put_options?.option_greeks ?? {};
                  return {
                    strike: Number(r.strike_price),
                    ceLtp: Number(cm.ltp ?? 0),
                    peLtp: Number(pm.ltp ?? 0),
                    ceOi: Number(cm.oi ?? 0),
                    peOi: Number(pm.oi ?? 0),
                    ceChgOi: Number(cm.oi ?? 0) - Number(cm.prev_oi ?? cm.oi ?? 0),
                    peChgOi: Number(pm.oi ?? 0) - Number(pm.prev_oi ?? pm.oi ?? 0),
                    ceVol: Number(cm.volume ?? 0),
                    peVol: Number(pm.volume ?? 0),
                    ceIv: cg.iv,
                    peIv: pg.iv,
                    ceDelta: cg.delta,
                    peDelta: pg.delta,
                    ceTheta: cg.theta,
                    peTheta: pg.theta,
                    ceGamma: cg.gamma,
                    peGamma: pg.gamma,
                    ceVega: cg.vega,
                    peVega: pg.vega,
                  };
                })
                .sort((a, b) => a.strike - b.strike);
              if (rows.length > 0) {
                const result = {
                  rows,
                  spotPrice: rowsRaw[0]?.underlying_spot_price || params.spotPrice,
                  sourceLabel: 'Upstox v2 Live Option Chain & Greeks',
                };
                upstoxChainCache.set(cacheKey, {
                  expiresAt: Date.now() + UPSTOX_CHAIN_CACHE_TTL_MS,
                  value: result,
                });
                // Passive capture (0 extra API calls): record real broker ATM IV & Greeks into SQLite
                void import('./brokerIvSnapshotService.ts')
                  .then((m) =>
                    m.recordPassiveBrokerIvSnapshot({
                      ticker: params.querySymbol,
                      expiryDateIst: params.expiry,
                      spotPrice: Number(result.spotPrice || params.spotPrice),
                      rows,
                      sourceLabel: result.sourceLabel,
                    })
                  )
                  .catch(() => {});
                return result;
              }
            }
          }
          return { error: `Upstox Option Chain HTTP ${resp.status}` };
        } catch {
          return { error: 'Upstox Option Chain request timed out' };
        }
      })();
      upstoxChainInFlight.set(cacheKey, task);
      try {
        return await task;
      } finally {
        upstoxChainInFlight.delete(cacheKey);
      }
    }
  }

  // 4. TrueData REST Option Chain
  if (cfg.brokerId === 'TRUEDATA') {
    const tdToken = await resolveTrueDataToken(cfg);
    if (tdToken) {
      try {
        const expFmt = params.expiry.split('-').reverse().join('-'); // DD-MM-YYYY
        const resp = await fetch(
          `https://api.truedata.in/getOptionChain?symbol=${encodeURIComponent(
            params.querySymbol
          )}&expiry=${encodeURIComponent(expFmt)}&response=json`,
          {
            headers: { Authorization: `Bearer ${tdToken}` },
            signal: AbortSignal.timeout(5500),
          }
        );
        if (resp.ok) {
          const json = (await resp.json()) as {
            Records?: Array<Record<string, any>>;
            data?: Array<Record<string, any>>;
          };
          const recs = json.Records ?? json.data ?? [];
          if (Array.isArray(recs) && recs.length > 0) {
            const byStrike = new Map<number, any>();
            for (const rec of recs) {
              const strike = Number(rec.strike ?? rec.Strike ?? rec.strikePrice ?? 0);
              if (!Number.isFinite(strike) || strike <= 0) continue;
              const optType = String(rec.type ?? rec.optionType ?? rec.series ?? '').toUpperCase();
              const entry = byStrike.get(strike) ?? {
                strike,
                ceLtp: 0,
                peLtp: 0,
                ceOi: 0,
                peOi: 0,
                ceChgOi: 0,
                peChgOi: 0,
                ceVol: 0,
                peVol: 0,
              };
              if (optType === 'CE' || optType === 'CALL') {
                entry.ceLtp = Number(rec.ltp ?? rec.LTP ?? rec.close ?? 0);
                entry.ceOi = Number(rec.oi ?? rec.OI ?? 0);
                entry.ceChgOi = Number(rec.oiChange ?? rec.changeInOI ?? 0);
                entry.ceVol = Number(rec.volume ?? rec.Volume ?? 0);
                entry.ceIv = typeof rec.iv === 'number' ? rec.iv : undefined;
              } else if (optType === 'PE' || optType === 'PUT') {
                entry.peLtp = Number(rec.ltp ?? rec.LTP ?? rec.close ?? 0);
                entry.peOi = Number(rec.oi ?? rec.OI ?? 0);
                entry.peChgOi = Number(rec.oiChange ?? rec.changeInOI ?? 0);
                entry.peVol = Number(rec.volume ?? rec.Volume ?? 0);
                entry.peIv = typeof rec.iv === 'number' ? rec.iv : undefined;
              }
              byStrike.set(strike, entry);
            }
            const rows = Array.from(byStrike.values()).sort((a, b) => a.strike - b.strike);
            if (rows.length > 0) {
              return {
                rows,
                sourceLabel: 'TrueData Live Option Chain',
              };
            }
          }
        }
        return { error: `TrueData Option Chain HTTP ${resp.status}` };
      } catch {
        return { error: 'TrueData Option Chain endpoint unreachable' };
      }
    }
  }

  return {};
}

export async function fetchLiveOptionChainAndExpiries(params: {
  dataset: MarketDataset;
  symbol: string;
  requestedExpiry?: string;
  brokerConfig?: ServerBrokerConfig | null;
}): Promise<OptionChainResponsePayload> {
  const norm = normalizeCanonicalSymbol(params.symbol);
  const { stockMap, indiaVix: datasetVix } = buildDatasetMaps(params.dataset);

  // Resolve spot from live dataset + index quotes
  let spotPrice = 0;
  let indiaVix = datasetVix;
  let hv20Pct = indiaVix;
  let ivRank = 42;

  const stock = stockMap.get(norm.querySymbol) ?? stockMap.get(norm.canonicalSymbol);
  if (stock && stock.cmp > 0) {
    spotPrice = stock.cmp;
    hv20Pct = Math.max(10, Number((indiaVix * Math.max(0.85, stock.beta || 1)).toFixed(2)));
  }

  const tapeMatch = params.dataset.tape.find((t) => {
    const u = t.symbol.toUpperCase();
    const l = t.label.toUpperCase();
    return (
      u === norm.canonicalSymbol ||
      u === norm.querySymbol ||
      l.includes(norm.canonicalSymbol)
    );
  });
  if (spotPrice <= 0 && tapeMatch && tapeMatch.lastValue > 0) {
    spotPrice = tapeMatch.lastValue;
  }

  if (norm.isIndex || spotPrice <= 0) {
    try {
      const idxQuotes = await getIndexQuotesSnapshot();
      const vixQuote = idxQuotes.find((q) => q.symbol.toUpperCase().includes('INDIA VIX'));
      if (vixQuote && vixQuote.last > 5) {
        indiaVix = vixQuote.last;
      }
      const matchIdx = idxQuotes.find((q) => {
        const qs = q.symbol.toUpperCase();
        return (
          qs === norm.canonicalSymbol ||
          qs === norm.querySymbol ||
          qs.replace(/\s+/g, '') === norm.querySymbol
        );
      });
      if (matchIdx && matchIdx.last > 0) {
        spotPrice = matchIdx.last;
      }
    } catch {
      // ignore fallback quote failures
    }
  }

  // Fallback daily bars for non-index or missing spot + real HV20 calculation
  try {
    const { barsMap } = await loadBarsBatch([norm.canonicalSymbol, norm.querySymbol], 5 * 60 * 1000);
    const bars = barsMap.get(norm.canonicalSymbol) ?? barsMap.get(norm.querySymbol);
    if (bars && bars.length >= 22) {
      if (spotPrice <= 0) {
        spotPrice = bars[bars.length - 1].close;
      }
      const rets: number[] = [];
      for (let i = Math.max(1, bars.length - 20); i < bars.length; i++) {
        if (bars[i - 1].close > 0 && bars[i].close > 0) {
          rets.push(Math.log(bars[i].close / bars[i - 1].close));
        }
      }
      if (rets.length >= 10) {
        const mean = rets.reduce((a, b) => a + b, 0) / rets.length;
        const variance =
          rets.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(1, rets.length - 1);
        hv20Pct = Number((Math.sqrt(variance * 252) * 100).toFixed(2));
      }
    }
  } catch {
    // non-fatal
  }

  if (spotPrice <= 0) {
    spotPrice = norm.isSensex ? 78500 : norm.isBankNifty ? 51200 : norm.isIndex ? 24200 : 1000;
  }

  const nowIso = new Date().toISOString();
  const expiries = buildExpirySchedule(norm.querySymbol, nowIso);
  const selectedExpiry =
    params.requestedExpiry && /^\d{4}-\d{2}-\d{2}$/.test(params.requestedExpiry)
      ? params.requestedExpiry
      : expiries[0];

  const strikeStep = inferStrikeStep(norm.querySymbol, spotPrice);
  const lotSize = resolveLotSize(norm.querySymbol, spotPrice);
  const atmStrike = Number((Math.round(spotPrice / strikeStep) * strikeStep).toFixed(2));
  const todayIso = nowIso.slice(0, 10);
  const dteDays = Math.max(1, Math.round(daysBetweenIso(todayIso, selectedExpiry)));
  const tYears = Math.max(1 / 365, dteDays / 365);

  const atmIvPct = norm.isIndex
    ? Number(Math.max(9.5, indiaVix).toFixed(2))
    : Number(Math.max(14, hv20Pct * 1.08, indiaVix * 1.25).toFixed(2));
  ivRank = Number(
    Math.max(5, Math.min(95, ((atmIvPct - 10) / Math.max(10, 32 - 10)) * 100)).toFixed(0)
  );

  // Try live broker option chain first if credentials provided
  let brokerNotice: string | undefined;
  const liveAttempt = await tryFetchBrokerOptionChain({
    querySymbol: norm.querySymbol,
    isIndex: norm.isIndex,
    expiry: selectedExpiry,
    spotPrice,
    brokerConfig: params.brokerConfig,
  });

  if (liveAttempt.error && params.brokerConfig?.accessToken) {
    brokerNotice = `Live ${params.brokerConfig.brokerId} chain fallback (${liveAttempt.error}); showing BSM model anchored to live Spot & VIX.`;
  }

  if (liveAttempt.rows && liveAttempt.rows.length > 0) {
    if (liveAttempt.spotPrice && liveAttempt.spotPrice > 0) {
      spotPrice = liveAttempt.spotPrice;
    }
    const centerAtm = Number((Math.round(spotPrice / strikeStep) * strikeStep).toFixed(2));
    // Trim around ATM +/- 12 strikes
    const atmIdx = liveAttempt.rows.reduce(
      (best, r, idx) =>
        Math.abs(r.strike - centerAtm) < Math.abs(liveAttempt.rows![best].strike - centerAtm)
          ? idx
          : best,
      0
    );
    const sliced = liveAttempt.rows.slice(Math.max(0, atmIdx - 10), atmIdx + 11);

    let totalCeOi = 0;
    let totalPeOi = 0;

    const rows: OptionChainRow[] = sliced.map((r) => {
      totalCeOi += r.ceOi;
      totalPeOi += r.peOi;
      const ceSigma =
        r.ceIv && r.ceIv > 1
          ? r.ceIv / 100
          : r.ceLtp > 0
          ? solveImpliedVol(r.ceLtp, spotPrice, r.strike, tYears, RISK_FREE_RATE_INR, 'CE')
          : atmIvPct / 100;
      const peSigma =
        r.peIv && r.peIv > 1
          ? r.peIv / 100
          : r.peLtp > 0
          ? solveImpliedVol(r.peLtp, spotPrice, r.strike, tYears, RISK_FREE_RATE_INR, 'PE')
          : atmIvPct / 100;

      const ceG = bsmGreeks(spotPrice, r.strike, tYears, RISK_FREE_RATE_INR, ceSigma, 'CE');
      const peG = bsmGreeks(spotPrice, r.strike, tYears, RISK_FREE_RATE_INR, peSigma, 'PE');

      return {
        strike: r.strike,
        isAtm: Math.abs(r.strike - centerAtm) < strikeStep * 0.5,
        ce: {
          ltp: r.ceLtp > 0 ? Number(r.ceLtp.toFixed(2)) : 0,
          oi: Math.round(r.ceOi),
          chgOi: Math.round(r.ceChgOi),
          volume: Math.round(r.ceVol),
          iv: Number(((r.ceIv && r.ceIv > 1 ? r.ceIv : ceSigma * 100)).toFixed(2)),
          delta: Number((r.ceDelta ?? ceG.delta).toFixed(3)),
          gamma: Number((r.ceGamma ?? ceG.gamma).toFixed(4)),
          theta: Number((r.ceTheta ?? ceG.thetaPerDay).toFixed(2)),
          vega: Number((r.ceVega ?? ceG.vegaPerPct).toFixed(2)),
          symbol: r.ceSymbol || makeOptionContractSymbol(norm.canonicalSymbol, selectedExpiry, r.strike, 'CE'),
        },
        pe: {
          ltp: r.peLtp > 0 ? Number(r.peLtp.toFixed(2)) : 0,
          oi: Math.round(r.peOi),
          chgOi: Math.round(r.peChgOi),
          volume: Math.round(r.peVol),
          iv: Number(((r.peIv && r.peIv > 1 ? r.peIv : peSigma * 100)).toFixed(2)),
          delta: Number((r.peDelta ?? peG.delta).toFixed(3)),
          gamma: Number((r.peGamma ?? peG.gamma).toFixed(4)),
          theta: Number((r.peTheta ?? peG.thetaPerDay).toFixed(2)),
          vega: Number((r.peVega ?? peG.vegaPerPct).toFixed(2)),
          symbol: r.peSymbol || makeOptionContractSymbol(norm.canonicalSymbol, selectedExpiry, r.strike, 'PE'),
        },
      };
    });

    const pcrOi = totalCeOi > 0 ? Number((totalPeOi / totalCeOi).toFixed(2)) : 1.0;
    const maxPainStrike = computeMaxPainStrike(
      rows.map((r) => ({ strike: r.strike, ceOi: r.ce.oi, peOi: r.pe.oi }))
    );
    const move1 = (atmIvPct / 100) * Math.sqrt(tYears);

    return {
      symbol: norm.querySymbol,
      canonicalSymbol: norm.canonicalSymbol,
      spotPrice: Number(spotPrice.toFixed(2)),
      indiaVix: Number(indiaVix.toFixed(2)),
      hv20Pct,
      atmIvPct,
      ivRank,
      strikeStep,
      lotSize,
      atmStrike: centerAtm,
      selectedExpiry,
      expiries,
      dteDays,
      pcrOi,
      maxPainStrike,
      expectedMove1Sigma: {
        lower: Number((spotPrice * Math.exp(-move1)).toFixed(2)),
        upper: Number((spotPrice * Math.exp(move1)).toFixed(2)),
        movePct: Number((move1 * 100).toFixed(2)),
      },
      sourceMode: 'BROKER_LIVE',
      sourceLabel: liveAttempt.sourceLabel ?? 'Live Broker Option Chain',
      hasLiveBrokerGreeks: true,
      updatedAtIso: nowIso,
      nearFuturesSymbol: makeNearFuturesSymbol(norm.canonicalSymbol),
      nextFuturesSymbol: makeNextFuturesSymbol(norm.canonicalSymbol),
      rows,
    };
  }

  // Deterministic BSM-modeled chain anchored to Live Spot + Live India VIX / HV20
  const rows: OptionChainRow[] = [];
  for (let offset = -10; offset <= 10; offset++) {
    const strike = Number((atmStrike + offset * strikeStep).toFixed(2));
    if (strike <= 0) continue;
    // Skewed vol surface (OTM puts slightly higher IV than equidistant OTM calls)
    const moneyness = (strike - spotPrice) / Math.max(1, spotPrice);
    const skewAdj = (moneyness < 0 ? -moneyness * 18 : moneyness * 9) + Math.abs(moneyness) * 5;
    const ceIv = Number(Math.max(8, atmIvPct + skewAdj * 0.85).toFixed(2));
    const peIv = Number(Math.max(8, atmIvPct + skewAdj * 1.15).toFixed(2));

    const ceG = bsmGreeks(spotPrice, strike, tYears, RISK_FREE_RATE_INR, ceIv / 100, 'CE');
    const peG = bsmGreeks(spotPrice, strike, tYears, RISK_FREE_RATE_INR, peIv / 100, 'PE');

    // Modeled liquidity envelope for strike distance visualization (explicitly marked BSM_THEORETICAL)
    const distAbs = Math.abs(offset);
    const oiFactor = Math.exp(-0.18 * distAbs);
    const isRoundWall = offset !== 0 && offset % 5 === 0 ? 1.55 : 1.0;
    const baseOiScale = norm.isIndex ? 420_000 : 85_000;
    const ceOi = Math.round(baseOiScale * oiFactor * (offset >= 0 ? 1.25 : 0.65) * isRoundWall);
    const peOi = Math.round(baseOiScale * oiFactor * (offset <= 0 ? 1.25 : 0.65) * isRoundWall);

    rows.push({
      strike,
      isAtm: offset === 0,
      ce: {
        ltp: Number(Math.max(0.5, ceG.price).toFixed(2)),
        oi: ceOi,
        chgOi: Math.round(ceOi * 0.08 * (offset >= 0 ? 1 : -0.4)),
        volume: Math.round(ceOi * 1.4),
        iv: ceIv,
        delta: Number(ceG.delta.toFixed(3)),
        gamma: Number(ceG.gamma.toFixed(4)),
        theta: Number(ceG.thetaPerDay.toFixed(2)),
        vega: Number(ceG.vegaPerPct.toFixed(2)),
        symbol: makeOptionContractSymbol(norm.canonicalSymbol, selectedExpiry, strike, 'CE'),
      },
      pe: {
        ltp: Number(Math.max(0.5, peG.price).toFixed(2)),
        oi: peOi,
        chgOi: Math.round(peOi * 0.08 * (offset <= 0 ? 1 : -0.4)),
        volume: Math.round(peOi * 1.4),
        iv: peIv,
        delta: Number(peG.delta.toFixed(3)),
        gamma: Number(peG.gamma.toFixed(4)),
        theta: Number(peG.thetaPerDay.toFixed(2)),
        vega: Number(peG.vegaPerPct.toFixed(2)),
        symbol: makeOptionContractSymbol(norm.canonicalSymbol, selectedExpiry, strike, 'PE'),
      },
    });
  }

  const totalCeOi = rows.reduce((a, r) => a + r.ce.oi, 0);
  const totalPeOi = rows.reduce((a, r) => a + r.pe.oi, 0);
  const pcrOi = totalCeOi > 0 ? Number((totalPeOi / totalCeOi).toFixed(2)) : 1.0;
  const maxPainStrike = computeMaxPainStrike(
    rows.map((r) => ({ strike: r.strike, ceOi: r.ce.oi, peOi: r.pe.oi }))
  );
  const move1 = (atmIvPct / 100) * Math.sqrt(tYears);

  return {
    symbol: norm.querySymbol,
    canonicalSymbol: norm.canonicalSymbol,
    spotPrice: Number(spotPrice.toFixed(2)),
    indiaVix: Number(indiaVix.toFixed(2)),
    hv20Pct,
    atmIvPct,
    ivRank,
    strikeStep,
    lotSize,
    atmStrike,
    selectedExpiry,
    expiries,
    dteDays,
    pcrOi,
    maxPainStrike,
    expectedMove1Sigma: {
      lower: Number((spotPrice * Math.exp(-move1)).toFixed(2)),
      upper: Number((spotPrice * Math.exp(move1)).toFixed(2)),
      movePct: Number((move1 * 100).toFixed(2)),
    },
    sourceMode: 'BSM_THEORETICAL',
    sourceLabel: `BSM Model (Live Spot ₹${spotPrice.toLocaleString('en-IN')} · VIX ${indiaVix.toFixed(1)}%)`,
    hasLiveBrokerGreeks: false,
    brokerNotice,
    updatedAtIso: nowIso,
    nearFuturesSymbol: makeNearFuturesSymbol(norm.canonicalSymbol),
    nextFuturesSymbol: makeNextFuturesSymbol(norm.canonicalSymbol),
    rows,
  };
}

export async function executeFnoBasketOrder(params: {
  symbol: string;
  strategyName: string;
  legs: BasketLegInput[];
  brokerConfig?: ServerBrokerConfig | null;
}): Promise<{
  success: boolean;
  mode: 'PAPER' | 'LIVE_EXECUTION';
  brokerId: string;
  receipts: BasketOrderLegReceipt[];
  message: string;
}> {
  const symbol = params.symbol.trim().toUpperCase();
  const cfg = params.brokerConfig ?? { brokerId: 'ZERODHA', executionMode: 'PAPER' };
  const mode = cfg.executionMode === 'LIVE_EXECUTION' ? 'LIVE_EXECUTION' : 'PAPER';

  if (!Array.isArray(params.legs) || params.legs.length === 0) {
    return {
      success: false,
      mode,
      brokerId: cfg.brokerId,
      receipts: [],
      message: 'No strategy legs provided for basket execution.',
    };
  }

  // Hedge-first sequencing: BUY protective legs before SELL legs
  const orderedLegs = [...params.legs].sort((a, b) => {
    if (a.side === b.side) return 0;
    return a.side === 'BUY' ? -1 : 1;
  });

  if (mode === 'PAPER') {
    const receipts: BasketOrderLegReceipt[] = orderedLegs.map((leg, i) => {
      const qty = Math.max(1, Math.round(leg.lots * leg.lotSize));
      return {
        legId: leg.legId ?? `leg_${i + 1}`,
        symbol,
        side: leg.side,
        instrument: leg.instrument,
        strike: leg.strike,
        expiryDate: leg.expiryDate,
        quantity: qty,
        price: Number(leg.estimatedPrice.toFixed(2)),
        status: 'FILLED_PAPER',
        orderId: `PAPER_${Date.now().toString(36).toUpperCase()}_${i + 1}`,
        message: `Paper fill simulated (${leg.side} ${qty} ${leg.instrument}${leg.strike ? ` ${leg.strike}` : ''})`,
      };
    });
    return {
      success: true,
      mode: 'PAPER',
      brokerId: cfg.brokerId,
      receipts,
      message: `Executed ${receipts.length}-leg paper basket (BUY hedges prioritized).`,
    };
  }

  // LIVE EXECUTION checks
  if (cfg.brokerId === 'TRUEDATA' || cfg.brokerId === 'FIVEPAISA') {
    return {
      success: false,
      mode: 'LIVE_EXECUTION',
      brokerId: cfg.brokerId,
      receipts: [],
      message:
        cfg.brokerId === 'FIVEPAISA'
          ? '5paisa is configured as a read-only Market Data API only. Select Zerodha, Dhan, Fyers, Upstox, or Webhook to route live orders.'
          : 'TrueData is a market-data feed only. Select Zerodha, Dhan, Fyers, Upstox, or Webhook to route live orders.',
    };
  }

  if (cfg.brokerId === 'WEBHOOK') {
    const safe = isPublicSafeWebhookUrl(cfg.webhookUrl || '');
    if (!safe.ok) {
      return {
        success: false,
        mode: 'LIVE_EXECUTION',
        brokerId: cfg.brokerId,
        receipts: [],
        message: safe.reason || 'Invalid webhook URL.',
      };
    }
    try {
      const resp = await fetch(safe.url!.toString(), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          source: 'indus-equity-desk',
          symbol,
          strategyName: params.strategyName,
          orderedAtIso: new Date().toISOString(),
          legs: orderedLegs.map((l) => ({
            ...l,
            quantity: Math.max(1, Math.round(l.lots * l.lotSize)),
          })),
        }),
        signal: AbortSignal.timeout(7000),
      });
      const ok = resp.ok;
      const receipts: BasketOrderLegReceipt[] = orderedLegs.map((leg, i) => ({
        legId: leg.legId ?? `leg_${i + 1}`,
        symbol,
        side: leg.side,
        instrument: leg.instrument,
        strike: leg.strike,
        expiryDate: leg.expiryDate,
        quantity: Math.max(1, Math.round(leg.lots * leg.lotSize)),
        price: leg.estimatedPrice,
        status: ok ? 'ROUTED_LIVE' : 'REJECTED',
        message: ok
          ? `Delivered to webhook (${safe.url!.hostname})`
          : `Webhook HTTP ${resp.status}`,
      }));
      return {
        success: ok,
        mode: 'LIVE_EXECUTION',
        brokerId: 'WEBHOOK',
        receipts,
        message: ok
          ? `Dispatched ${receipts.length}-leg basket to ${safe.url!.hostname}.`
          : `Webhook rejected basket with HTTP ${resp.status}.`,
      };
    } catch {
      return {
        success: false,
        mode: 'LIVE_EXECUTION',
        brokerId: 'WEBHOOK',
        receipts: [],
        message: 'Unable to reach webhook URL during live basket dispatch.',
      };
    }
  }

  // Standard Broker Order API requires valid accessToken
  const token = cfg.accessToken?.trim();
  if (!token) {
    return {
      success: false,
      mode: 'LIVE_EXECUTION',
      brokerId: cfg.brokerId,
      receipts: [],
      message: `Live ${cfg.brokerId} access token is missing. Configure credentials in Broker Gateway.`,
    };
  }

  if (cfg.brokerId === 'UPSTOX') {
    const cleanToken = token.replace(/^Bearer\s+/i, '').trim();
    const receipts: BasketOrderLegReceipt[] = [];
    for (let i = 0; i < orderedLegs.length; i++) {
      const leg = orderedLegs[i];
      const qty = Math.max(1, Math.round(leg.lots * leg.lotSize));
      const instrumentToken = await resolveUpstoxFoInstrumentKey({
        underlying: symbol,
        instrument: leg.instrument,
        strike: leg.strike,
        expiryDate: leg.expiryDate,
      });
      if (!instrumentToken) {
        receipts.push({
          legId: leg.legId ?? `leg_${i + 1}`,
          symbol,
          side: leg.side,
          instrument: leg.instrument,
          strike: leg.strike,
          expiryDate: leg.expiryDate,
          quantity: qty,
          price: leg.estimatedPrice,
          status: 'REJECTED',
          message: `Upstox instrument_token not found for ${symbol} ${leg.instrument} ${leg.strike ?? ''}`.trim(),
        });
        continue;
      }

      try {
        const resp = await fetch('https://api.upstox.com/v2/order/place', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${cleanToken}`,
            'Content-Type': 'application/json',
            Accept: 'application/json',
            'Api-Version': '2.0',
          },
          body: JSON.stringify({
            quantity: qty,
            product: 'D',
            validity: 'DAY',
            price: 0,
            tag: 'indus-desk',
            instrument_token: instrumentToken,
            order_type: 'MARKET',
            transaction_type: leg.side,
            disclosed_quantity: 0,
            trigger_price: 0,
            is_amo: false,
          }),
          signal: AbortSignal.timeout(7000),
        });
        const json = (await resp.json().catch(() => null)) as {
          status?: string;
          data?: { order_id?: string };
          errors?: Array<{ message?: string }>;
        } | null;
        const ok = resp.ok && json?.status === 'success';
        receipts.push({
          legId: leg.legId ?? `leg_${i + 1}`,
          symbol,
          side: leg.side,
          instrument: leg.instrument,
          strike: leg.strike,
          expiryDate: leg.expiryDate,
          quantity: qty,
          price: leg.estimatedPrice,
          status: ok ? 'ROUTED_LIVE' : 'REJECTED',
          message: ok
            ? `Upstox Order ${json?.data?.order_id ?? 'placed'}`
            : json?.errors?.[0]?.message || `Upstox HTTP ${resp.status}`,
        });
      } catch (err) {
        receipts.push({
          legId: leg.legId ?? `leg_${i + 1}`,
          symbol,
          side: leg.side,
          instrument: leg.instrument,
          strike: leg.strike,
          expiryDate: leg.expiryDate,
          quantity: qty,
          price: leg.estimatedPrice,
          status: 'REJECTED',
          message: err instanceof Error ? err.message : 'Upstox order request failed',
        });
      }
    }
    const allOk = receipts.length > 0 && receipts.every((r) => r.status === 'ROUTED_LIVE');
    const anyOk = receipts.some((r) => r.status === 'ROUTED_LIVE');
    return {
      success: anyOk,
      mode: 'LIVE_EXECUTION',
      brokerId: 'UPSTOX',
      receipts,
      message: allOk
        ? `Routed ${receipts.length}-leg basket live via Upstox API v2.`
        : anyOk
        ? 'Partially routed via Upstox API v2 — check rejected leg receipts.'
        : receipts[0]?.message || 'Upstox rejected live basket order.',
    };
  }

  return {
    success: false,
    mode: 'LIVE_EXECUTION',
    brokerId: cfg.brokerId,
    receipts: [],
    message: `Direct live exchange order routing for ${cfg.brokerId} requires exchange instrument_token mapping (or configure a Webhook OMS relay / use Paper mode).`,
  };
}

export async function evaluateSingleStrategyOnSymbol(
  dataset: MarketDataset,
  params: {
    symbol: string;
    strategyId?: string;
    strategyConfig?: StrategyConfig;
  }
): Promise<{
  symbol: string;
  strategyId: string;
  strategyName: string;
  matched: boolean;
  signal: Signal | null;
  failedFilters: string[];
  failedTriggers: string[];
  resolvedLegs: ResolvedLegOrder[];
  snapshot: IndicatorSnapshot | null;
}> {
  const norm = normalizeCanonicalSymbol(params.symbol);
  const strategy =
    params.strategyConfig ??
    ALL_STRATEGIES.find((s) => s.id === params.strategyId) ??
    ALL_STRATEGIES[0];

  const check = validateStrategyConfig(strategy);
  if (!check.valid) {
    throw new Error(check.errors.map((e) => `${e.field}: ${e.message}`).join('; '));
  }

  const symCandidates = Array.from(new Set([norm.canonicalSymbol, norm.querySymbol]));
  const { barsMap } = await loadBarsBatch(symCandidates, 5 * 60 * 1000);
  const bars = barsMap.get(norm.canonicalSymbol) ?? barsMap.get(norm.querySymbol);
  const { stockMap, ownershipMap, sectorQuadrantMap, indiaVix } = buildDatasetMaps(dataset);

  const stock =
    stockMap.get(norm.querySymbol) ??
    stockMap.get(norm.canonicalSymbol) ??
    buildSyntheticStockFallback(norm.querySymbol, bars?.[bars.length - 1]?.close ?? 20000);

  if (!bars || bars.length < 25) {
    return {
      symbol: norm.querySymbol,
      strategyId: strategy.id,
      strategyName: strategy.name,
      matched: false,
      signal: null,
      failedFilters: ['Insufficient historical OHLCV bars (<25 sessions) to evaluate indicators.'],
      failedTriggers: [],
      resolvedLegs: [],
      snapshot: null,
    };
  }

  const { frames } = buildRollingSnapshotsForBars({
    symbol: norm.querySymbol,
    bars,
    stock,
    mfOwnership: ownershipMap[norm.querySymbol] ?? null,
    deals: dataset.deals,
    disclosures: dataset.reg30Disclosures,
    calendars: dataset.calendars,
    sectorQuadrantMap,
    indiaVix,
    startBarOffset: bars.length - 1,
  });

  const latest = frames[frames.length - 1];
  if (!latest) {
    return {
      symbol: norm.querySymbol,
      strategyId: strategy.id,
      strategyName: strategy.name,
      matched: false,
      signal: null,
      failedFilters: ['Unable to compute latest rolling snapshot.'],
      failedTriggers: [],
      resolvedLegs: [],
      snapshot: null,
    };
  }

  const tick: MarketTick = {
    ...latest.tick,
    symbol: norm.querySymbol,
  };
  const evalResult = evaluateStrategy(strategy, tick, latest.snapshot, 1_000_000);
  const filterEval = evaluateConditionNode(strategy.marketFilters, latest.snapshot);
  const triggerEval = evaluateConditionNode(strategy.entryTriggers, latest.snapshot);

  const failedFilters: string[] = [];
  if (!evalResult.matched && evalResult.skipReason && !evalResult.skipReason.includes('trigger')) {
    failedFilters.push(evalResult.skipReason);
  }
  if (!filterEval.passed && filterEval.missingFields.length > 0) {
    failedFilters.push(`Missing/unmet filter metrics: ${Array.from(new Set(filterEval.missingFields)).join(', ')}`);
  }

  const failedTriggers: string[] = [];
  if (!triggerEval.passed) {
    if (triggerEval.missingFields.length > 0) {
      failedTriggers.push(`Missing trigger metrics: ${Array.from(new Set(triggerEval.missingFields)).join(', ')}`);
    } else {
      failedTriggers.push(evalResult.skipReason || 'Entry trigger condition not met on current bar.');
    }
  }

  const resolvedLegs = evalResult.signal
    ? evalResult.signal.legs
    : resolveStrategyLegs(strategy, tick, latest.snapshot, 1_000_000);

  return {
    symbol: norm.querySymbol,
    strategyId: strategy.id,
    strategyName: strategy.name,
    matched: evalResult.matched,
    signal: evalResult.signal,
    failedFilters,
    failedTriggers,
    resolvedLegs,
    snapshot: latest.snapshot,
  };
}

export interface TermStructureExpiryNode {
  expiry: string;
  dteDays: number;
  atmIvPct: number;
  pcrOi: number;
  maxPainStrike: number;
  atmStraddleLtp: number;
  expectedMovePct: number;
  totalCeOi: number;
  totalPeOi: number;
  sourceMode: 'BROKER_LIVE' | 'NSE_PUBLIC' | 'BSM_THEORETICAL';
}

export interface FuturesBasisSnapshot {
  nearSymbol: string;
  nextSymbol: string;
  spotPrice: number;
  nearFutPrice: number;
  nextFutPrice: number;
  nearFutOi: number;
  nextFutOi: number;
  basisPoints: number;
  basisPct: number;
  annualizedCarryPct: number;
  rolloverPct: number;
  rollCostPct: number;
  isEstimatedBasis: boolean;
}

export interface TermStructureResponsePayload {
  symbol: string;
  canonicalSymbol: string;
  spotPrice: number;
  indiaVix: number;
  hv20Pct: number;
  regime: 'CONTANGO' | 'BACKWARDATION' | 'FLAT';
  calendarSpreadIvDiff: number;
  expiries: TermStructureExpiryNode[];
  futuresBasis: FuturesBasisSnapshot;
  updatedAtIso: string;
}

const termStructureCache = new Map<
  string,
  { expiresAt: number; payload: TermStructureResponsePayload }
>();

export async function fetchMultiExpiryTermStructure(params: {
  dataset: MarketDataset;
  symbol: string;
  brokerConfig?: ServerBrokerConfig | null;
}): Promise<TermStructureResponsePayload> {
  const norm = normalizeCanonicalSymbol(params.symbol);
  const brokerKey = params.brokerConfig?.brokerId ?? 'NONE';
  const cacheKey = `${norm.canonicalSymbol}::${brokerKey}`;
  const cached = termStructureCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.payload;
  }

  const primary = await fetchLiveOptionChainAndExpiries({
    dataset: params.dataset,
    symbol: params.symbol,
    brokerConfig: params.brokerConfig,
  });

  const targetExpiries = primary.expiries.slice(0, 4);
  const otherChains = await Promise.all(
    targetExpiries.slice(1).map((exp) =>
      fetchLiveOptionChainAndExpiries({
        dataset: params.dataset,
        symbol: params.symbol,
        requestedExpiry: exp,
        brokerConfig: params.brokerConfig,
      }).catch(() => null)
    )
  );

  const allChains = [primary, ...otherChains.filter((c): c is OptionChainResponsePayload => c !== null)];
  const expiries: TermStructureExpiryNode[] = allChains
    .map((c) => {
      const atmRow = c.rows.find((r) => r.strike === c.atmStrike) ?? c.rows.find((r) => r.isAtm) ?? c.rows[Math.floor(c.rows.length / 2)];
      const atmStraddleLtp = atmRow ? Number((atmRow.ce.ltp + atmRow.pe.ltp).toFixed(2)) : 0;
      const totalCeOi = c.rows.reduce((a, r) => a + r.ce.oi, 0);
      const totalPeOi = c.rows.reduce((a, r) => a + r.pe.oi, 0);
      return {
        expiry: c.selectedExpiry,
        dteDays: c.dteDays,
        atmIvPct: c.atmIvPct,
        pcrOi: c.pcrOi,
        maxPainStrike: c.maxPainStrike,
        atmStraddleLtp,
        expectedMovePct: c.expectedMove1Sigma.movePct,
        totalCeOi,
        totalPeOi,
        sourceMode: c.sourceMode,
      };
    })
    .sort((a, b) => a.dteDays - b.dteDays);

  const frontIv = expiries[0]?.atmIvPct ?? primary.atmIvPct;
  const backIv = expiries[expiries.length - 1]?.atmIvPct ?? frontIv;
  const calendarSpreadIvDiff = Number((backIv - frontIv).toFixed(2));
  const regime: 'CONTANGO' | 'BACKWARDATION' | 'FLAT' =
    calendarSpreadIvDiff >= 0.75 ? 'CONTANGO' : calendarSpreadIvDiff <= -0.75 ? 'BACKWARDATION' : 'FLAT';

  // Fetch near & next futures quotes where available
  const nearSym = primary.nearFuturesSymbol ?? makeNearFuturesSymbol(norm.canonicalSymbol);
  const nextSym = primary.nextFuturesSymbol ?? makeNextFuturesSymbol(norm.canonicalSymbol);
  const brokerMeta: FnoBrokerMeta | undefined =
    params.brokerConfig && params.brokerConfig.brokerId !== 'WEBHOOK'
      ? {
          brokerId: params.brokerConfig.brokerId,
          apiKey: params.brokerConfig.apiKey,
          accessToken: params.brokerConfig.accessToken,
          clientId: params.brokerConfig.clientId,
        }
      : undefined;

  const [nearRes, nextRes] = await Promise.all([
    fetchFnoDerivativeSeries({
      symbol: nearSym,
      interval: '1d',
      range: '1m',
      brokerMeta,
    }).catch(() => null),
    fetchFnoDerivativeSeries({
      symbol: nextSym,
      interval: '1d',
      range: '1m',
      brokerMeta,
    }).catch(() => null),
  ]);

  const spot = primary.spotPrice;
  const nearBar = nearRes?.bars[nearRes.bars.length - 1];
  const nextBar = nextRes?.bars[nextRes.bars.length - 1];
  const hasRealFut = Boolean(nearBar && nearBar.close > 0);

  const nearDte = Math.max(1, expiries[0]?.dteDays ?? 14);
  const fairNear = Number((spot * Math.exp(RISK_FREE_RATE_INR * (nearDte / 365))).toFixed(2));
  const fairNext = Number((spot * Math.exp(RISK_FREE_RATE_INR * ((nearDte + 30) / 365))).toFixed(2));

  const nearFutPrice = nearBar && nearBar.close > 0 ? Number(nearBar.close.toFixed(2)) : fairNear;
  const nextFutPrice = nextBar && nextBar.close > 0 ? Number(nextBar.close.toFixed(2)) : fairNext;
  const nearFutOi = Math.round(nearBar?.oi ?? 0);
  const nextFutOi = Math.round(nextBar?.oi ?? 0);
  const totalFutOi = nearFutOi + nextFutOi;

  const basisPoints = Number((nearFutPrice - spot).toFixed(2));
  const basisPct = spot > 0 ? Number(((basisPoints / spot) * 100).toFixed(3)) : 0;
  const annualizedCarryPct = Number(((basisPct * 365) / Math.max(1, nearDte)).toFixed(2));
  const rolloverPct = totalFutOi > 0 ? Number(((nextFutOi / totalFutOi) * 100).toFixed(1)) : 0;
  const rollCostPct =
    nearFutPrice > 0 ? Number((((nextFutPrice - nearFutPrice) / nearFutPrice) * 100).toFixed(3)) : 0;

  const payload: TermStructureResponsePayload = {
    symbol: primary.symbol,
    canonicalSymbol: primary.canonicalSymbol,
    spotPrice: spot,
    indiaVix: primary.indiaVix,
    hv20Pct: primary.hv20Pct,
    regime,
    calendarSpreadIvDiff,
    expiries,
    futuresBasis: {
      nearSymbol: nearSym,
      nextSymbol: nextSym,
      spotPrice: spot,
      nearFutPrice,
      nextFutPrice,
      nearFutOi,
      nextFutOi,
      basisPoints,
      basisPct,
      annualizedCarryPct,
      rolloverPct,
      rollCostPct,
      isEstimatedBasis: !hasRealFut,
    },
    updatedAtIso: new Date().toISOString(),
  };

  termStructureCache.set(cacheKey, {
    expiresAt: Date.now() + 45_000,
    payload,
  });

  return payload;
}

