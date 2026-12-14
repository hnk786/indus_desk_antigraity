export interface DeskRiskSettings {
  capitalInr: number;
  riskPctPerTrade: number;
  fnoMarginPct: number;
}

export interface PositionSizeResult {
  equityQty: number;
  riskAmountInr: number;
  riskPerShare: number;
  capitalRequiredInr: number;
  fnoLots: number;
  fnoMarginInr: number;
  rewardToRiskT1: number | null;
  r1Target: number;
  r2Target: number;
}

const STORAGE_KEY = 'indus_desk_risk_settings_v1';

export const DEFAULT_DESK_RISK_SETTINGS: DeskRiskSettings = {
  capitalInr: 1000000,
  riskPctPerTrade: 1.0,
  fnoMarginPct: 22,
};

export function loadDeskRiskSettings(): DeskRiskSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_DESK_RISK_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<DeskRiskSettings>;
    return {
      capitalInr:
        typeof parsed.capitalInr === 'number' && parsed.capitalInr > 0
          ? parsed.capitalInr
          : DEFAULT_DESK_RISK_SETTINGS.capitalInr,
      riskPctPerTrade:
        typeof parsed.riskPctPerTrade === 'number' && parsed.riskPctPerTrade > 0
          ? parsed.riskPctPerTrade
          : DEFAULT_DESK_RISK_SETTINGS.riskPctPerTrade,
      fnoMarginPct:
        typeof parsed.fnoMarginPct === 'number' && parsed.fnoMarginPct > 0
          ? parsed.fnoMarginPct
          : DEFAULT_DESK_RISK_SETTINGS.fnoMarginPct,
    };
  } catch {
    return DEFAULT_DESK_RISK_SETTINGS;
  }
}

export function saveDeskRiskSettings(settings: DeskRiskSettings): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage quota errors
  }
}

export function computePositionSize(params: {
  entryPrice: number;
  stopLossPrice: number;
  target1Price?: number | null;
  side?: 'LONG' | 'SHORT';
  lotSize?: number;
  settings?: DeskRiskSettings;
}): PositionSizeResult | null {
  const {
    entryPrice,
    stopLossPrice,
    target1Price = null,
    side = entryPrice >= stopLossPrice ? 'LONG' : 'SHORT',
    lotSize = 250,
    settings = loadDeskRiskSettings(),
  } = params;

  if (!Number.isFinite(entryPrice) || !Number.isFinite(stopLossPrice) || entryPrice <= 0) {
    return null;
  }

  const riskPerShare = Math.abs(entryPrice - stopLossPrice);
  if (riskPerShare <= 0.01) return null;

  const riskAmountInr = (settings.capitalInr * settings.riskPctPerTrade) / 100;
  const equityQty = Math.max(1, Math.floor(riskAmountInr / riskPerShare));
  const capitalRequiredInr = equityQty * entryPrice;
  const fnoLots = lotSize > 0 ? Math.max(1, Math.round(equityQty / lotSize)) : 1;
  const fnoMarginInr = (fnoLots * lotSize * entryPrice * settings.fnoMarginPct) / 100;

  const rewardToRiskT1 =
    typeof target1Price === 'number' && Number.isFinite(target1Price)
      ? Number((Math.abs(target1Price - entryPrice) / riskPerShare).toFixed(2))
      : null;

  const dir = side === 'LONG' ? 1 : -1;
  return {
    equityQty,
    riskAmountInr,
    riskPerShare,
    capitalRequiredInr,
    fnoLots,
    fnoMarginInr,
    rewardToRiskT1,
    r1Target: Number((entryPrice + dir * riskPerShare).toFixed(2)),
    r2Target: Number((entryPrice + dir * riskPerShare * 2).toFixed(2)),
  };
}
