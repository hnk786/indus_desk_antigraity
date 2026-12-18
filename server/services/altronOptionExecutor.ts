import type { MarketDataset } from '../../src/types/market.ts';
import {
  makeOptionContractSymbol,
  parseVirtualFnoSymbol,
} from '../../src/utils/liveTickBarUpdater.ts';
import { NSE_FNO_LOT_SIZES } from '../engines/strategy/strikeExpiryResolver.ts';
import { getRuntimeBrokerSession } from './algoRiskGuard.ts';
import {
  fetchLiveOptionChainAndExpiries,
  type ServerBrokerConfig,
} from './fnoBrokerService.ts';
import {
  isAnyFnoEligibleSymbol,
  resolveUpstoxFoContractMeta,
} from './fnoInstrumentResolver.ts';
import type { ManagedTrade } from './tradeManagementService.ts';

export type AltronSignalSide = 'LONG' | 'SHORT' | 'BTST' | 'STBT';

export interface ResolvedAtmOptionTrade {
  optionSymbol: string;
  underlying: string;
  signalSide: AltronSignalSide;
  optionType: 'CE' | 'PE';
  strike: number;
  expiry: string;
  lotSize: number;
  lotSizeSource: 'EXCHANGE_MASTER' | 'BROKER_CHAIN';
  qty: number;
  entryPrice: number;
  initialSl: number;
  tp1: { price: number; label: string; score: number };
  tp2: { price: number; label: string; score: number };
  tp3: { price: number; label: string; score: number };
  brokerSymbol?: string;
  sourceMode: 'BROKER_LIVE' | 'NSE_PUBLIC';
}

export type AtmOptionResolution =
  | { status: 'NON_FNO' }
  | { status: 'LIVE_UNAVAILABLE'; reason: string }
  | { status: 'RESOLVED'; trade: ResolvedAtmOptionTrade };

const LIVE_OPTION_LTP_TTL_MS = 5 * 60_000;
const REFRESH_MIN_AGE_MS = 15_000;
const liveOptionLtpCache = new Map<string, { ltp: number; fetchedAt: number }>();

export function setCachedLiveOptionLtp(optionSymbol: string, ltp: number): void {
  if (Number.isFinite(ltp) && ltp > 0) {
    liveOptionLtpCache.set(optionSymbol.trim().toUpperCase(), {
      ltp: Number(ltp.toFixed(2)),
      fetchedAt: Date.now(),
    });
  }
}

export function clearLiveOptionLtpCacheForTests(): void {
  liveOptionLtpCache.clear();
}

export function signalSideToOptionType(signalSide: AltronSignalSide): 'CE' | 'PE' {
  return signalSide === 'SHORT' || signalSide === 'STBT' ? 'PE' : 'CE';
}

async function fetchUpstoxOptionLtpsByKey(
  instrumentKeys: string[],
  accessToken: string
): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  if (instrumentKeys.length === 0 || !accessToken.trim()) return out;
  try {
    const query = instrumentKeys.map((k) => encodeURIComponent(k)).join(',');
    const res = await fetch(
      `https://api.upstox.com/v2/market-quote/ltp?instrument_key=${query}`,
      {
        headers: {
          Authorization: `Bearer ${accessToken.trim()}`,
          Accept: 'application/json',
        },
        signal: AbortSignal.timeout(8000),
      }
    );
    if (!res.ok) return out;
    const json = (await res.json()) as {
      data?: Record<string, { last_price?: number; instrument_token?: string }>;
    };
    for (const [k, v] of Object.entries(json.data ?? {})) {
      const px = Number(v?.last_price ?? 0);
      if (Number.isFinite(px) && px > 0) {
        if (v?.instrument_token) out.set(v.instrument_token, px);
        out.set(k, px);
      }
    }
  } catch {
    // Non-fatal
  }
  return out;
}

/**
 * Resolves an Altron directional signal (LONG/BTST -> ATM CE, SHORT/STBT -> ATM PE)
 * using ONLY authentic live option LTPs and authentic exchange/broker lot sizes.
 * Never fabricates BSM premiums or guesses lot sizes via notional formulas.
 */
export async function resolveAltronAtmOptionTrade(params: {
  underlying: string;
  signalSide: AltronSignalSide;
  spotPrice: number;
  underlyingSl: number;
  dataset: MarketDataset;
  brokerConfig?: ServerBrokerConfig | null;
  maxCapitalPerTradeInr: number;
  maxRiskPerTradeInr: number;
}): Promise<AtmOptionResolution> {
  const underlying = params.underlying.trim().toUpperCase();
  if (!underlying || !isAnyFnoEligibleSymbol(underlying)) {
    return { status: 'NON_FNO' };
  }

  const runtime = getRuntimeBrokerSession();
  const effectiveBroker: ServerBrokerConfig | null =
    params.brokerConfig?.accessToken && params.brokerConfig.accessToken.trim().length > 0
      ? params.brokerConfig
      : runtime
      ? {
          brokerId: runtime.brokerId,
          apiKey: runtime.apiKey,
          accessToken: runtime.accessToken,
        }
      : null;

  const optionType = signalSideToOptionType(params.signalSide);
  const chain = await fetchLiveOptionChainAndExpiries({
    dataset: params.dataset,
    symbol: underlying,
    brokerConfig: effectiveBroker,
  });

  if (!chain || !Array.isArray(chain.rows) || chain.rows.length === 0) {
    return {
      status: 'LIVE_UNAVAILABLE',
      reason: `No option chain rows available for ${underlying} ${optionType}`,
    };
  }

  const refSpot = chain.spotPrice > 0 ? chain.spotPrice : params.spotPrice;
  const atmRow =
    chain.rows.find((r) => r.isAtm) ??
    [...chain.rows].sort(
      (a, b) => Math.abs(a.strike - refSpot) - Math.abs(b.strike - refSpot)
    )[0];

  if (!atmRow) {
    return {
      status: 'LIVE_UNAVAILABLE',
      reason: `No ATM strike found for ${underlying} ${optionType}`,
    };
  }

  const leg = optionType === 'CE' ? atmRow.ce : atmRow.pe;
  let entryPrice =
    chain.sourceMode === 'BROKER_LIVE' || chain.sourceMode === 'NSE_PUBLIC'
      ? Number(leg?.ltp ?? 0)
      : 0;
  let sourceMode: 'BROKER_LIVE' | 'NSE_PUBLIC' =
    chain.sourceMode === 'NSE_PUBLIC' ? 'NSE_PUBLIC' : 'BROKER_LIVE';

  const masterMeta = await resolveUpstoxFoContractMeta({
    underlying,
    instrument: optionType,
    strike: atmRow.strike,
    expiryDate: chain.selectedExpiry,
  }).catch(() => null);

  // Fallback to direct Upstox /v2/market-quote/ltp for the exact ATM option contract
  if (
    (!Number.isFinite(entryPrice) || entryPrice <= 0) &&
    effectiveBroker?.brokerId === 'UPSTOX' &&
    effectiveBroker.accessToken &&
    masterMeta?.instrumentKey
  ) {
    const ltpMap = await fetchUpstoxOptionLtpsByKey(
      [masterMeta.instrumentKey],
      effectiveBroker.accessToken
    );
    const livePx = ltpMap.get(masterMeta.instrumentKey) ?? 0;
    if (livePx > 0) {
      entryPrice = livePx;
      sourceMode = 'BROKER_LIVE';
    }
  }

  if (!Number.isFinite(entryPrice) || entryPrice <= 0) {
    return {
      status: 'LIVE_UNAVAILABLE',
      reason: `Live option LTP unavailable for ${underlying} ${atmRow.strike} ${optionType} (connect Upstox/Fyers to trade real option premiums)`,
    };
  }

  // Authentic lot size ONLY — never guess via 650_000 / spotPrice
  let lotSize: number | null = null;
  let lotSizeSource: 'EXCHANGE_MASTER' | 'BROKER_CHAIN' = 'EXCHANGE_MASTER';
  if (masterMeta?.lotSize && masterMeta.lotSize > 0) {
    lotSize = masterMeta.lotSize;
    lotSizeSource = 'EXCHANGE_MASTER';
  } else if (NSE_FNO_LOT_SIZES[underlying] && NSE_FNO_LOT_SIZES[underlying] > 0) {
    lotSize = NSE_FNO_LOT_SIZES[underlying];
    lotSizeSource = 'BROKER_CHAIN';
  }

  if (!lotSize || lotSize <= 0) {
    return {
      status: 'LIVE_UNAVAILABLE',
      reason: `Authentic exchange lot size unavailable for ${underlying} ${atmRow.strike} ${optionType} (no guessed lot sizes allowed)`,
    };
  }

  const capitalLots = Math.max(
    1,
    Math.floor(params.maxCapitalPerTradeInr / Math.max(1, entryPrice * lotSize))
  );

  // Protective option premium SL: scaled from underlying SL distance (18% - 35% of premium)
  const underlyingRiskPct =
    refSpot > 0 ? Math.abs(refSpot - params.underlyingSl) / refSpot : 0.015;
  const slPct = Math.min(0.35, Math.max(0.18, underlyingRiskPct * 1.8));
  const initialSl = Math.max(
    0.5,
    Number((entryPrice * (1 - slPct)).toFixed(2))
  );

  const riskPerUnit = Math.max(0.5, entryPrice - initialSl);
  const riskLots =
    params.maxRiskPerTradeInr > 0
      ? Math.max(
          1,
          Math.floor(params.maxRiskPerTradeInr / (riskPerUnit * lotSize))
        )
      : capitalLots;
  const lots = Math.max(1, Math.min(capitalLots, riskLots));
  const qty = lots * lotSize;

  const optionSymbol = makeOptionContractSymbol(
    underlying,
    masterMeta?.expiryDate || chain.selectedExpiry,
    atmRow.strike,
    optionType
  );
  setCachedLiveOptionLtp(optionSymbol, entryPrice);

  return {
    status: 'RESOLVED',
    trade: {
      optionSymbol,
      underlying,
      signalSide: params.signalSide,
      optionType,
      strike: atmRow.strike,
      expiry: masterMeta?.expiryDate || chain.selectedExpiry,
      lotSize,
      lotSizeSource,
      qty,
      entryPrice: Number(entryPrice.toFixed(2)),
      initialSl,
      tp1: {
        price: Number((entryPrice * 1.1).toFixed(2)),
        label: `ATM ${optionType} +10% T1`,
        score: 2,
      },
      tp2: {
        price: Number((entryPrice * 1.2).toFixed(2)),
        label: `ATM ${optionType} +20% T2`,
        score: 3,
      },
      tp3: {
        price: Number((entryPrice * 1.3).toFixed(2)),
        label: `ATM ${optionType} +30% T3`,
        score: 3,
      },
      brokerSymbol: masterMeta?.tradingSymbol || leg?.symbol,
      sourceMode,
    },
  };
}

/**
 * Refreshes real live option LTPs from the active broker (Upstox or Fyers)
 * for all open/partial `OPT:...` trades. Never fabricates BSM prices.
 */
export async function refreshOpenOptionTradePrices(
  trades: ManagedTrade[],
  dataset?: MarketDataset,
  brokerConfig?: ServerBrokerConfig | null
): Promise<void> {
  const runtime = getRuntimeBrokerSession();
  const effectiveBroker: ServerBrokerConfig | null =
    brokerConfig?.accessToken && brokerConfig.accessToken.trim().length > 0
      ? brokerConfig
      : runtime
      ? {
          brokerId: runtime.brokerId,
          apiKey: runtime.apiKey,
          accessToken: runtime.accessToken,
        }
      : null;
  if (!effectiveBroker?.accessToken) return;

  const now = Date.now();
  const staleOptSymbols = Array.from(
    new Set(
      trades
        .filter((t) => {
          if (t.status === 'CLOSED') return false;
          const upper = t.ticker.trim().toUpperCase();
          if (!upper.startsWith('OPT:')) return false;
          const cached = liveOptionLtpCache.get(upper);
          return !cached || now - cached.fetchedAt >= REFRESH_MIN_AGE_MS;
        })
        .map((t) => t.ticker.trim().toUpperCase())
    )
  );

  if (staleOptSymbols.length === 0) return;

  if (effectiveBroker.brokerId === 'UPSTOX') {
    const symbolToKey = new Map<string, string>();
    await Promise.all(
      staleOptSymbols.map(async (sym) => {
        const parsed = parseVirtualFnoSymbol(sym);
        if (!parsed || parsed.kind !== 'OPT' || !parsed.optionType || !parsed.strike) return;
        const meta = await resolveUpstoxFoContractMeta({
          underlying: parsed.underlying,
          instrument: parsed.optionType,
          strike: parsed.strike,
          expiryDate: parsed.expirySelector || undefined,
        }).catch(() => null);
        if (meta?.instrumentKey) symbolToKey.set(sym, meta.instrumentKey);
      })
    );
    const keys = Array.from(new Set(symbolToKey.values()));
    const ltpMap = await fetchUpstoxOptionLtpsByKey(keys, effectiveBroker.accessToken);
    for (const [sym, foKey] of symbolToKey.entries()) {
      const px = ltpMap.get(foKey);
      if (px && px > 0) setCachedLiveOptionLtp(sym, px);
    }
    return;
  }

  // Fyers live option chain refresh grouped by underlying::expiry
  if (effectiveBroker.brokerId === 'FYERS' && dataset) {
    const groups = new Map<string, Array<{ sym: string; strike: number; optionType: 'CE' | 'PE' }>>();
    for (const sym of staleOptSymbols) {
      const parsed = parseVirtualFnoSymbol(sym);
      if (!parsed || parsed.kind !== 'OPT' || !parsed.optionType || !parsed.strike) continue;
      const gKey = `${parsed.underlying}::${parsed.expirySelector || ''}`;
      const list = groups.get(gKey) ?? [];
      list.push({ sym, strike: parsed.strike, optionType: parsed.optionType });
      groups.set(gKey, list);
    }
    await Promise.all(
      Array.from(groups.entries()).map(async ([gKey, legs]) => {
        const [underlying, expiry] = gKey.split('::');
        try {
          const chain = await fetchLiveOptionChainAndExpiries({
            dataset,
            symbol: underlying,
            requestedExpiry: expiry || undefined,
            brokerConfig: effectiveBroker,
          });
          if (chain.sourceMode !== 'BROKER_LIVE') return;
          for (const leg of legs) {
            const row = chain.rows.find((r) => Math.abs(r.strike - leg.strike) < 0.05);
            const px = leg.optionType === 'CE' ? row?.ce.ltp : row?.pe.ltp;
            if (px && px > 0) setCachedLiveOptionLtp(leg.sym, px);
          }
        } catch {
          // Non-fatal
        }
      })
    );
  }
}

/**
 * Resolves live mark-to-market price for equity tickers and cached live `OPT:...` contracts.
 * Never fabricates BSM theoretical option prices.
 */
export function resolveManagedTradePrice(
  ticker: string,
  _dataset: MarketDataset,
  stockCmpByTicker: Map<string, number>
): number | null {
  const upper = ticker.trim().toUpperCase();
  if (!upper.startsWith('OPT:')) {
    return stockCmpByTicker.get(upper) ?? null;
  }
  const cached = liveOptionLtpCache.get(upper);
  if (!cached || Date.now() - cached.fetchedAt > LIVE_OPTION_LTP_TTL_MS) {
    return null;
  }
  return cached.ltp;
}
