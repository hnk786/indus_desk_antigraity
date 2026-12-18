import type { MarketDataset } from '../../src/types/market.ts';
import {
  makeOptionContractSymbol,
  parseVirtualFnoSymbol,
} from '../../src/utils/liveTickBarUpdater.ts';
import {
  RISK_FREE_RATE_INR,
  bsmGreeks,
  daysBetweenIso,
} from '../../src/utils/optionsPricingEngine.ts';
import { resolveLotSize } from '../engines/strategy/strikeExpiryResolver.ts';
import {
  fetchLiveOptionChainAndExpiries,
  type ServerBrokerConfig,
} from './fnoBrokerService.ts';
import { isAnyFnoEligibleSymbol } from './fnoInstrumentResolver.ts';

export interface ResolvedAtmOptionTrade {
  optionSymbol: string;
  underlying: string;
  signalSide: 'LONG' | 'SHORT';
  optionType: 'CE' | 'PE';
  strike: number;
  expiry: string;
  lotSize: number;
  qty: number;
  entryPrice: number;
  initialSl: number;
  tp1: { price: number; label: string; score: number };
  tp2: { price: number; label: string; score: number };
  tp3: { price: number; label: string; score: number };
  brokerSymbol?: string;
  sourceMode: 'BROKER_LIVE' | 'BSM_THEORETICAL' | 'NSE_PUBLIC';
}

function getDatasetVix(dataset: MarketDataset): number {
  const vix = dataset.tape?.find((t) =>
    t.symbol.toUpperCase().includes('VIX')
  )?.lastValue;
  return vix && vix > 5 ? vix : 16;
}

/**
 * Resolves an Altron intraday directional signal (LONG -> ATM CE, SHORT -> ATM PE)
 * into a concrete ATM option buy order with lot-aligned quantity and premium SL/TP levels.
 * Returns null when the underlying is not F&O eligible.
 */
export async function resolveAltronAtmOptionTrade(params: {
  underlying: string;
  signalSide: 'LONG' | 'SHORT';
  spotPrice: number;
  underlyingSl: number;
  dataset: MarketDataset;
  brokerConfig?: ServerBrokerConfig | null;
  maxCapitalPerTradeInr: number;
  maxRiskPerTradeInr: number;
}): Promise<ResolvedAtmOptionTrade | null> {
  const underlying = params.underlying.trim().toUpperCase();
  if (!underlying || !isAnyFnoEligibleSymbol(underlying)) {
    return null;
  }

  const optionType: 'CE' | 'PE' = params.signalSide === 'LONG' ? 'CE' : 'PE';
  const chain = await fetchLiveOptionChainAndExpiries({
    dataset: params.dataset,
    symbol: underlying,
    brokerConfig: params.brokerConfig,
  });

  if (!chain || !Array.isArray(chain.rows) || chain.rows.length === 0) {
    return null;
  }

  const refSpot = chain.spotPrice > 0 ? chain.spotPrice : params.spotPrice;
  const atmRow =
    chain.rows.find((r) => r.isAtm) ??
    [...chain.rows].sort(
      (a, b) => Math.abs(a.strike - refSpot) - Math.abs(b.strike - refSpot)
    )[0];

  if (!atmRow) return null;

  const leg = optionType === 'CE' ? atmRow.ce : atmRow.pe;
  let entryPrice = Number(leg?.ltp ?? 0);
  if (!Number.isFinite(entryPrice) || entryPrice <= 0) {
    const tYears = Math.max(
      1 / 365,
      daysBetweenIso(new Date().toISOString().slice(0, 10), chain.selectedExpiry) / 365
    );
    const greeks = bsmGreeks(
      refSpot,
      atmRow.strike,
      tYears,
      RISK_FREE_RATE_INR,
      (chain.indiaVix || getDatasetVix(params.dataset)) / 100,
      optionType
    );
    entryPrice = Math.max(1, Number(greeks.price.toFixed(2)));
  }

  const lotSize = Math.max(
    1,
    chain.lotSize || resolveLotSize(underlying, refSpot)
  );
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
    chain.selectedExpiry,
    atmRow.strike,
    optionType
  );

  return {
    optionSymbol,
    underlying,
    signalSide: params.signalSide,
    optionType,
    strike: atmRow.strike,
    expiry: chain.selectedExpiry,
    lotSize,
    qty,
    entryPrice: Number(entryPrice.toFixed(2)),
    initialSl,
    tp1: {
      price: Number((entryPrice * 1.25).toFixed(2)),
      label: `ATM ${optionType} +25% T1`,
      score: 2,
    },
    tp2: {
      price: Number((entryPrice * 1.5).toFixed(2)),
      label: `ATM ${optionType} +50% T2`,
      score: 3,
    },
    tp3: {
      price: Number((entryPrice * 1.85).toFixed(2)),
      label: `ATM ${optionType} +85% T3`,
      score: 3,
    },
    brokerSymbol: leg?.symbol,
    sourceMode: chain.sourceMode,
  };
}

/**
 * Resolves live mark-to-market price for both equity tickers and virtual `OPT:...` contracts.
 */
export function resolveManagedTradePrice(
  ticker: string,
  dataset: MarketDataset,
  stockCmpByTicker: Map<string, number>
): number | null {
  const upper = ticker.trim().toUpperCase();
  const parsed = parseVirtualFnoSymbol(upper);
  if (!parsed || parsed.kind !== 'OPT' || !parsed.strike || !parsed.optionType) {
    return stockCmpByTicker.get(upper) ?? null;
  }

  const spot = stockCmpByTicker.get(parsed.underlying.toUpperCase());
  if (!spot || spot <= 0) return null;

  const todayIso = new Date().toISOString().slice(0, 10);
  const days = parsed.expirySelector
    ? Math.max(1, daysBetweenIso(todayIso, parsed.expirySelector))
    : 7;
  const greeks = bsmGreeks(
    spot,
    parsed.strike,
    days / 365,
    RISK_FREE_RATE_INR,
    getDatasetVix(dataset) / 100,
    parsed.optionType
  );
  return Math.max(0.05, Number(greeks.price.toFixed(2)));
}
