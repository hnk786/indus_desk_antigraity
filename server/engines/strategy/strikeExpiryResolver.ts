import type {
  ExpiryRule,
  IndicatorSnapshot,
  LegConfig,
  LegInstrument,
  MarketTick,
  ResolvedLegOrder,
  StrategyConfig,
  StrikeRule,
} from "../../../src/types/strategy.ts";

export const NSE_FNO_LOT_SIZES: Record<string, number> = {
  'NIFTY 50': 65,
  NIFTY: 65,
  'BANK NIFTY': 30,
  BANKNIFTY: 30,
  SENSEX: 20,
  'BSE SENSEX': 20,
  'NIFTY FIN SERVICE': 60,
  FINNIFTY: 60,
  'NIFTY MIDCAP 100': 120,
  MIDCPNIFTY: 120,
  NIFTYNXT50: 25,
  NIFTYFPI: 1100,
  'NIFTY FPI 150': 1100,
  RELIANCE: 500,
  HDFCBANK: 750,
  ICICIBANK: 700,
  SBIN: 750,
  TCS: 250,
  INFY: 500,
  BHARTIARTL: 475,
  LT: 175,
  AXISBANK: 625,
  KOTAKBANK: 2000,
  BAJFINANCE: 750,
  TMPV: 1750,
  TATASTEEL: 2750,
  HINDALCO: 700,
  SUNPHARMA: 350,
  MARUTI: 50,
  TITAN: 175,
  ADANIENT: 309,
  BEL: 1425,
  HAL: 150,
  TRENT: 225,
  BOSCHLTD: 300,
  // Dec 30, 2026 F&O inclusions + MAHABANK
  CUPID: 1200,
  GROWW: 2200,
  HBLENGINE: 700,
  LENSKART: 725,
  LLOYDSME: 350,
  MAHABANK: 6500,
  TDPOWERSYS: 800,
  WOCKPHARMA: 225,
};

export const NSE_INDEX_STRIKE_STEPS: Record<string, number> = {
  'NIFTY 50': 50,
  NIFTY: 50,
  'BANK NIFTY': 100,
  BANKNIFTY: 100,
  SENSEX: 100,
  'BSE SENSEX': 100,
  'NIFTY FIN SERVICE': 50,
  FINNIFTY: 50,
  'NIFTY MIDCAP 100': 25,
  MIDCPNIFTY: 25,
};

export function inferStrikeStep(symbol: string, spotPrice: number, explicitStep?: number): number {
  if (explicitStep && explicitStep > 0) return explicitStep;
  const upper = symbol.toUpperCase();
  if (NSE_INDEX_STRIKE_STEPS[upper]) return NSE_INDEX_STRIKE_STEPS[upper];
  if (spotPrice >= 10000) return 100;
  if (spotPrice >= 4000) return 50;
  if (spotPrice >= 1500) return 20;
  if (spotPrice >= 500) return 10;
  if (spotPrice >= 200) return 5;
  if (spotPrice >= 50) return 2.5;
  return 1;
}

export function resolveLotSize(symbol: string, spotPrice: number, explicitLotSize?: number): number {
  if (explicitLotSize && explicitLotSize > 0) return Math.round(explicitLotSize);
  const upper = symbol.toUpperCase();
  if (NSE_FNO_LOT_SIZES[upper]) return NSE_FNO_LOT_SIZES[upper];
  // NSE approximate ₹6.5L contract value normalization for remaining F&O stocks
  const approx = Math.round(650_000 / Math.max(50, spotPrice));
  if (approx >= 1000) return Math.round(approx / 100) * 100;
  if (approx >= 250) return Math.round(approx / 50) * 50;
  return Math.max(25, Math.round(approx / 25) * 25);
}

/**
 * Resolves option strike from spot price using NSE strike-step intervals.
 * For Calls (CE): ITM is lower strike, OTM is higher strike.
 * For Puts (PE): ITM is higher strike, OTM is lower strike.
 */
export function resolveOptionStrike(
  spotPrice: number,
  instrument: LegInstrument,
  strikeRule: StrikeRule,
  step: number
): number {
  const atm = Math.round(spotPrice / step) * step;
  const dir = instrument === 'PE' ? -1 : 1; // +step moves CE OTM up, PE OTM down

  switch (strikeRule) {
    case 'ATM':
      return Number(atm.toFixed(2));
    case 'ITM_1':
      return Number((atm - dir * step).toFixed(2));
    case 'OTM_1':
      return Number((atm + dir * step).toFixed(2));
    case 'OTM_2':
      return Number((atm + dir * 2 * step).toFixed(2));
    case 'OTM_3':
      return Number((atm + dir * 3 * step).toFixed(2));
    case 'WING_PLUS_3':
      return Number((atm + 3 * step).toFixed(2));
    case 'WING_MINUS_3':
      return Number((atm - 3 * step).toFixed(2));
  }
}

const NSE_MARKET_HOLIDAYS = new Set<string>([
  // 2025
  '2025-01-26', '2025-02-26', '2025-03-14', '2025-03-31', '2025-04-10', '2025-04-18', '2025-05-01', '2025-08-15', '2025-08-27', '2025-10-02', '2025-10-21', '2025-11-05', '2025-12-25',
  // 2026
  '2026-01-26', '2026-02-16', '2026-03-03', '2026-03-31', '2026-04-03', '2026-04-14', '2026-05-01', '2026-05-28', '2026-06-26', '2026-08-15', '2026-10-02', '2026-10-20', '2026-11-10', '2026-11-25', '2026-12-25',
  // 2027
  '2027-01-26', '2027-03-26', '2027-04-02', '2027-04-14', '2027-05-01', '2027-08-15', '2027-10-02', '2027-12-25'
]);

export function adjustForHolidayAndWeekend(dateStr: string): string {
  let d = new Date(`${dateStr}T00:00:00.000Z`);
  while (true) {
    const iso = d.toISOString().slice(0, 10);
    const dow = d.getUTCDay();
    const isWeekend = dow === 0 || dow === 6;
    const isHoliday = NSE_MARKET_HOLIDAYS.has(iso);
    if (!isWeekend && !isHoliday) {
      return iso;
    }
    // If holiday or weekend falls on expiry day, expiry is 1 day prior to it
    d = new Date(d.getTime() - 86_400_000);
  }
}

function getLastWeekdayOfMonth(year: number, monthIdx: number, targetDow: number): Date {
  const lastDay = new Date(Date.UTC(year, monthIdx + 1, 0));
  const diff = (lastDay.getUTCDay() - targetDow + 7) % 7;
  return new Date(Date.UTC(year, monthIdx + 1, 0 - diff));
}

/**
 * Resolves weekly/monthly expiry date (ISO YYYY-MM-DD) relative to the tick timestamp.
 * Rules:
 * - Nifty: Tuesday expiry
 * - Bank Nifty: Monthly expiry
 * - Sensex: Thursday expiry
 * - Stock options: Last Tuesday of the month
 * - Holidays/Weekends: If holiday/weekend falls on expiry day, expiry is 1 day prior.
 */
export function resolveExpiryDate(timestampIso: string, expiryRule: ExpiryRule, symbol = 'NIFTY'): string {
  const baseMs = Date.parse(timestampIso) || Date.now();
  const base = new Date(baseMs);
  const year = base.getUTCFullYear();
  const month = base.getUTCMonth();
  const dateOnly = new Date(Date.UTC(year, month, base.getUTCDate()));

  const upper = symbol.toUpperCase();
  const isBankNifty = upper.includes('BANK');
  const isNifty = upper.includes('NIFTY') && !isBankNifty;
  const isSensex = upper.includes('SENSEX');
  const isIndex = isNifty || isBankNifty || isSensex;

  let targetDow = 4; // default Thursday (Sensex)
  if (isNifty) {
    targetDow = 2; // Tuesday for Nifty
  } else if (isBankNifty) {
    targetDow = 4; // Bank Nifty monthly (Thursday)
  } else if (isSensex) {
    targetDow = 4; // Sensex Thursday
  } else {
    // Stock options expire on the last Tuesday of the month
    targetDow = 2;
  }

  // Bank Nifty and Stock options are monthly expiry
  if (expiryRule !== 'NEXT_MONTH' && (isBankNifty || !isIndex)) {
    let candidate = getLastWeekdayOfMonth(year, month, targetDow);
    if (candidate.getTime() < dateOnly.getTime()) {
      candidate = getLastWeekdayOfMonth(year, month + 1, targetDow);
    }
    return adjustForHolidayAndWeekend(candidate.toISOString().slice(0, 10));
  }

  // Nifty & Sensex (weekly and monthly)
  if (expiryRule === 'CURRENT_WEEK') {
    const dow = dateOnly.getUTCDay();
    const daysToTarget = (targetDow - dow + 7) % 7;
    const offset = daysToTarget === 0 && dateOnly.getUTCHours() >= 15 ? 7 : daysToTarget;
    const expiry = new Date(dateOnly.getTime() + offset * 86_400_000);
    return adjustForHolidayAndWeekend(expiry.toISOString().slice(0, 10));
  }

  if (expiryRule === 'CURRENT_MONTH') {
    let candidate = getLastWeekdayOfMonth(year, month, targetDow);
    if (candidate.getTime() < dateOnly.getTime()) {
      candidate = getLastWeekdayOfMonth(year, month + 1, targetDow);
    }
    return adjustForHolidayAndWeekend(candidate.toISOString().slice(0, 10));
  }

  // NEXT_MONTH
  let curMonthExpiry = getLastWeekdayOfMonth(year, month, targetDow);
  const nextMonthOffset = curMonthExpiry.getTime() < dateOnly.getTime() ? 2 : 1;
  const nextExpiry = getLastWeekdayOfMonth(year, month + nextMonthOffset, targetDow);
  return adjustForHolidayAndWeekend(nextExpiry.toISOString().slice(0, 10));
}

function estimateLegPrice(
  tick: MarketTick,
  leg: LegConfig,
  strike: number | undefined,
  expiryDate: string | undefined
): number {
  if (leg.instrument === 'EQ' || leg.instrument === 'FUT') {
    return Number(tick.close.toFixed(2));
  }

  // Check if live/mock optionChain includes exact strike quote
  if (strike !== undefined && Array.isArray(tick.optionChain)) {
    const match = tick.optionChain.find(
      (q) => q.strike === strike && (!expiryDate || q.expiryDate === expiryDate)
    );
    if (match) {
      const ltp = leg.instrument === 'CE' ? match.ceLtp : match.peLtp;
      if (typeof ltp === 'number' && ltp > 0) return Number(ltp.toFixed(2));
    }
  }

  // Fallback intrinsic + time-value approximation when option chain quote isn't attached
  const k = strike ?? tick.close;
  const intrinsic =
    leg.instrument === 'CE'
      ? Math.max(0, tick.close - k)
      : Math.max(0, k - tick.close);
  const vixFactor = Math.max(0.008, ((tick.indiaVix ?? 14.5) / 100) * 0.14);
  const distPct = Math.abs(tick.close - k) / Math.max(1, tick.close);
  const timeVal = Math.max(2, tick.close * vixFactor * Math.exp(-distPct * 18));
  return Number((intrinsic + timeVal).toFixed(2));
}

export function resolveStrategyLegs(
  strategy: StrategyConfig,
  tick: MarketTick,
  snapshot: IndicatorSnapshot,
  accountEquityInr = 1_000_000
): ResolvedLegOrder[] {
  const spot = tick.close;
  const step = inferStrikeStep(tick.symbol, spot, tick.strikeStep);
  const fnoLotSize = resolveLotSize(tick.symbol, spot, tick.lotSize);

  return strategy.legs.map((leg) => {
    const isEquity = leg.instrument === 'EQ';
    const isOpt = leg.instrument === 'CE' || leg.instrument === 'PE';

    const targetSymbol =
      isEquity && leg.peerRole === 'WEAKEST_SECTOR_PEER' && snapshot.pairWeakestPeer
        ? snapshot.pairWeakestPeer
        : tick.symbol.toUpperCase();

    const strike =
      isOpt && leg.strikeRule
        ? resolveOptionStrike(spot, leg.instrument, leg.strikeRule, step)
        : undefined;

    const expiryDate =
      !isEquity && leg.expiryRule
        ? resolveExpiryDate(tick.timestampIso, leg.expiryRule, targetSymbol)
        : undefined;

    let lotSize = fnoLotSize;
    let quantity = Math.round(leg.lots * fnoLotSize);

    if (isEquity) {
      lotSize = 1;
      // Risk-budgeted equity share sizing anchored to capitalRiskPct & ATR/stopLossPct
      const capitalSlice = accountEquityInr * (strategy.riskRules.capitalRiskPct / 100);
      const allocPerSide =
        strategy.instrumentType === 'PAIR' ? capitalSlice * 0.5 : capitalSlice;
      quantity = Math.max(1, Math.floor((allocPerSide * leg.lots) / Math.max(1, spot)));
    }

    const estimatedPrice = estimateLegPrice(tick, leg, strike, expiryDate);

    return {
      legId: leg.legId,
      symbol: targetSymbol,
      side: leg.side,
      instrument: leg.instrument,
      lots: leg.lots,
      lotSize,
      quantity,
      ...(strike !== undefined ? { strike } : {}),
      ...(expiryDate !== undefined ? { expiryDate } : {}),
      estimatedPrice,
    };
  });
}
