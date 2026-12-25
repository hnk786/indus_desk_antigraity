/**
 * Live Execution & Event Safety Guards (VectorEdge)
 *
 * Zero-API pure guards shared by Auto-Pilot, Edge Desk, and Theta Desk:
 *  1. Option Bid-Ask Spread & Liquidity Guard (blocks thin contracts > maxSpreadPct)
 *  2. Earnings / Major Event Blackout Guard (blocks +/- windowDays around earnings)
 *  3. Fixed-Rupee Risk Sizing (caps max rupee loss per trade regardless of SL width)
 */

export interface SpreadLiquidityResult {
  allowed: boolean;
  spreadPct: number | null;
  reason: string;
}

export function evaluateOptionSpreadLiquidity(params: {
  bid?: number | null;
  ask?: number | null;
  ltp?: number | null;
  volume?: number | null;
  maxSpreadPct?: number;
  minVolume?: number;
}): SpreadLiquidityResult {
  const maxSpreadPct = Math.max(0.2, params.maxSpreadPct ?? 1.5);
  const minVolume = Math.max(0, params.minVolume ?? 0);
  const bid = typeof params.bid === 'number' && Number.isFinite(params.bid) ? params.bid : null;
  const ask = typeof params.ask === 'number' && Number.isFinite(params.ask) ? params.ask : null;
  const ltp = typeof params.ltp === 'number' && Number.isFinite(params.ltp) ? params.ltp : null;

  if (bid !== null && ask !== null && bid > 0 && ask > 0 && ask >= bid) {
    const mid = (bid + ask) / 2;
    const spreadPct = Number((((ask - bid) / mid) * 100).toFixed(2));
    if (spreadPct > maxSpreadPct) {
      return {
        allowed: false,
        spreadPct,
        reason: `Wide bid-ask spread (${spreadPct.toFixed(2)}% > ${maxSpreadPct.toFixed(1)}% max).`,
      };
    }
    if (minVolume > 0 && typeof params.volume === 'number' && params.volume < minVolume) {
      return {
        allowed: false,
        spreadPct,
        reason: `Thin option volume (${params.volume} < ${minVolume} min).`,
      };
    }
    return {
      allowed: true,
      spreadPct,
      reason: `Tight spread (${spreadPct.toFixed(2)}%).`,
    };
  }

  if (ltp !== null && ltp > 0) {
    if (minVolume > 0 && typeof params.volume === 'number' && params.volume < minVolume) {
      return {
        allowed: false,
        spreadPct: null,
        reason: `Thin option volume (${params.volume} < ${minVolume} min).`,
      };
    }
    return {
      allowed: true,
      spreadPct: null,
      reason: 'Bid/ask quote unavailable — skipped spread filter.',
    };
  }

  return {
    allowed: false,
    spreadPct: null,
    reason: 'Missing valid option quote.',
  };
}

export interface EarningsBlackoutResult {
  blocked: boolean;
  daysToEvent: number | null;
  reason: string;
}

export function evaluateEarningsBlackout(params: {
  ticker: string;
  dateIst: string; // YYYY-MM-DD
  earningsDatesIst?: string[];
  windowDays?: number;
}): EarningsBlackoutResult {
  const windowDays = Math.max(0, params.windowDays ?? 2);
  const dates = params.earningsDatesIst ?? [];
  if (!dates.length || !/^\d{4}-\d{2}-\d{2}$/.test(params.dateIst)) {
    return { blocked: false, daysToEvent: null, reason: 'No upcoming earnings conflict.' };
  }
  const refMs = Date.parse(`${params.dateIst}T00:00:00Z`);
  let closestSigned: number | null = null;
  for (const d of dates) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) continue;
    const diffDays = Math.round((Date.parse(`${d}T00:00:00Z`) - refMs) / 86_400_000);
    if (closestSigned === null || Math.abs(diffDays) < Math.abs(closestSigned)) {
      closestSigned = diffDays;
    }
    if (Math.abs(diffDays) <= windowDays) {
      return {
        blocked: true,
        daysToEvent: diffDays,
        reason: `Earnings blackout: ${params.ticker.toUpperCase()} result on ${d} (${diffDays === 0 ? 'TODAY' : `${diffDays > 0 ? '+' : ''}${diffDays}d`}).`,
      };
    }
  }
  return {
    blocked: false,
    daysToEvent: closestSigned,
    reason: 'Outside earnings blackout window.',
  };
}

export interface FixedRiskRupeePlan {
  maxRiskInr: number;
  riskPerUnitInr: number;
  suggestedUnits: number;
  maxNotionalInr: number;
  actualRiskInr: number;
  warning: string | null;
}

/**
 * Fixed-rupee risk sizing so a wider SL (-20%/-25%) automatically scales down quantity
 * and keeps worst-case single-trade loss capped at capitalInr * (riskPerTradePct / 100).
 */
export function computeFixedRiskRupeePlan(params: {
  capitalInr: number;
  riskPerTradePct: number;
  entryOptionPrice: number;
  slPct: number;
  lotSize?: number;
}): FixedRiskRupeePlan {
  const capitalInr = Math.max(10_000, Number.isFinite(params.capitalInr) ? params.capitalInr : 500_000);
  const riskPct = Math.max(0.1, Math.min(5, Number.isFinite(params.riskPerTradePct) ? params.riskPerTradePct : 1));
  const entryPx = Math.max(0.05, Number.isFinite(params.entryOptionPrice) ? params.entryOptionPrice : 100);
  const slFrac = Math.max(0.04, Math.min(1, Math.abs(params.slPct) / 100));
  const lotSize = params.lotSize && params.lotSize > 0 ? Math.round(params.lotSize) : 1;

  const maxRiskInr = Number(((capitalInr * riskPct) / 100).toFixed(0));
  const riskPerUnitInr = Number((entryPx * slFrac).toFixed(2));
  const rawUnits = Math.floor(maxRiskInr / riskPerUnitInr);
  const lots = lotSize > 1 ? Math.floor(rawUnits / lotSize) : rawUnits;
  const suggestedUnits = Math.max(0, lots * lotSize);
  const actualRiskInr = Number((suggestedUnits * riskPerUnitInr).toFixed(0));
  const maxNotionalInr = Number((suggestedUnits * entryPx).toFixed(0));
  const warning =
    suggestedUnits === 0
      ? `1 lot risk (₹${(lotSize * riskPerUnitInr).toFixed(0)}) exceeds max risk budget (₹${maxRiskInr}).`
      : null;

  return {
    maxRiskInr,
    riskPerUnitInr,
    suggestedUnits,
    maxNotionalInr,
    actualRiskInr,
    warning,
  };
}
