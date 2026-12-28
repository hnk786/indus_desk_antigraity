import type { Suite5Config } from './types.ts';

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

export interface IstSessionStatus {
  inNSE: boolean;
  inMCX: boolean;
  inCDS: boolean;
  nseWindowOk: boolean;
  isEodSquareOff: boolean;
  sessionAllowed: boolean;
  sessionLabel: string;
}

/**
 * Evaluates Indian market session windows (NSE/MCX/CDS in Asia/Kolkata IST),
 * including opening noise skip, pre-close entry cutoff, and optional MIS square-off.
 */
export function evaluateIstSession(
  timestampMs: number,
  isIntraday: boolean,
  cfg: Suite5Config,
): IstSessionStatus {
  const d = new Date(timestampMs + IST_OFFSET_MS);
  const istMin = d.getUTCHours() * 60 + d.getUTCMinutes();

  const inNSE = istMin >= 555 && istMin <= 930; // 09:15–15:30 IST
  const inMCX = istMin >= 540 && istMin <= 1410; // 09:00–23:30 IST
  const inCDS = istMin >= 540 && istMin <= 1020; // 09:00–17:00 IST

  const nseWindowOk =
    !isIntraday || (istMin >= 555 + cfg.skipOpen && istMin < 930 - cfg.noEntryEnd);
  const isEodSquareOff =
    cfg.eodExit && isIntraday && inNSE && istMin >= 930 - cfg.eodMin && istMin < 930;

  const parts: string[] = [];
  if (inNSE) parts.push('NSE');
  if (inMCX) parts.push('MCX');
  if (inCDS) parts.push('CDS');

  const sessionAllowed =
    !cfg.sessFilter ||
    (cfg.sessNSE && inNSE && nseWindowOk) ||
    (cfg.sessMCX && inMCX) ||
    (cfg.sessCDS && inCDS);

  return {
    inNSE,
    inMCX,
    inCDS,
    nseWindowOk,
    isEodSquareOff,
    sessionAllowed,
    sessionLabel: parts.length > 0 ? parts.join(' ') : 'CLOSED',
  };
}

/**
 * INR position sizing with exact F&O lot-size rounding down (`floor`).
 */
export function computeInrPositionSize(params: {
  acctSize: number;
  riskPct: number;
  stopDistance: number;
  pointValue: number;
  lotSize: number;
}): { riskAmtInr: number; rawUnits: number; units: number; lots: number } {
  const riskAmtInr = Number(((params.acctSize * params.riskPct) / 100).toFixed(0));
  const denom = Math.max(0.0001, params.stopDistance * Math.max(0.0001, params.pointValue));
  const rawUnits = riskAmtInr / denom;
  const lot = Math.max(1, Math.round(params.lotSize));
  const lots = lot > 1 ? Math.floor(rawUnits / lot) : Math.floor(rawUnits);
  const units = lot > 1 ? lots * lot : Math.floor(rawUnits);
  return { riskAmtInr, rawUnits, units, lots };
}

export function computeRiskReward(
  entry: number | null,
  target: number | null,
  sl: number | null,
  direction: 'BULL' | 'BEAR' | '',
): number | null {
  if (entry === null || target === null || sl === null || !direction) return null;
  const reward = direction === 'BULL' ? target - entry : entry - target;
  const risk = direction === 'BULL' ? entry - sl : sl - entry;
  if (risk <= 0) return null;
  return Number((reward / risk).toFixed(1));
}
