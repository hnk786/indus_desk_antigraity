export type ShockComplex =
  | 'BASE_METALS'
  | 'PRECIOUS'
  | 'ENERGY'
  | 'FX_RATES'
  | 'ASIA_MINERS'
  | 'US_PROXY';

export type ShockDirection = 'UP' | 'DOWN' | 'FLAT';

export type ShockSource = 'TV_LIVE' | 'YAHOO_POLL' | 'FX_LIVE';

export interface ShockAssetDef {
  id: string;
  symbol: string;
  tvAliases: string[];
  label: string;
  complex: ShockComplex;
  shockThreshold30mPct: number;
  unit: string;
  role: string;
}

export interface ShockAssetTick {
  assetId: string;
  tsMs: number;
  price: number;
  volume: number | null;
  volRatio: number | null;
  source: ShockSource;
  feedLagSec: number | null;
}

export interface ShockAssetSnapshot {
  id: string;
  symbol: string;
  label: string;
  complex: ShockComplex;
  unit: string;
  role: string;
  price: number | null;
  prevPrice30m: number | null;
  chg15mPct: number | null;
  chg30mPct: number | null;
  chg60mPct: number | null;
  chgSessionPct: number | null;
  zScore30m: number | null;
  volRatio: number | null;
  source: ShockSource;
  feedLagSec: number | null;
  asOfIso: string | null;
  direction: ShockDirection;
  isPriceShock: boolean;
  isVolumeSpike: boolean;
  isActiveShock: boolean;
  shockReason: string | null;
  sparkline: number[];
}

export interface SympathyBucket {
  beneficiaries: string[];
  headwinds: string[];
  mcxContracts: string[];
  rationale: string;
}

export interface ClusterIgnition {
  clusterId: string;
  title: string;
  complex: 'BASE_METALS' | 'PRECIOUS' | 'METALS_BROAD' | 'ENERGY' | 'MACRO_RISK_OFF';
  direction: ShockDirection;
  severity: 'HIGH_CONVICTION' | 'ELEVATED';
  triggeredAssets: string[];
  assetMoves: Array<{ id: string; label: string; chg30mPct: number | null; volRatio: number | null; source: ShockSource }>;
  asiaConfirmation: 'CONFIRMED' | 'MIXED' | 'UNCONFIRMED' | 'NOT_APPLICABLE';
  asiaNote: string;
  detectedAtIso: string;
}

export interface SympathyPlaybook {
  beneficiaries: Array<{ ticker: string; score: number; drivers: string[] }>;
  headwinds: Array<{ ticker: string; score: number; drivers: string[] }>;
  mcxContracts: Array<{ symbol: string; direction: 'LONG_BIAS' | 'SHORT_BIAS'; reason: string }>;
  gameplanBullets: string[];
}

export interface PremarketShockSnapshot {
  asOfIso: string;
  windowLabel: 'PRE_MARKET_ALERT_WINDOW' | 'MCX_US_ALERT_WINDOW' | 'LIVE_MONITOR';
  alertsActive: boolean;
  assets: ShockAssetSnapshot[];
  activeShocks: ShockAssetSnapshot[];
  clusters: ClusterIgnition[];
  asiaConfirmation: 'CONFIRMED' | 'MIXED' | 'UNCONFIRMED';
  asiaConfirmationNote: string;
  playbook: SympathyPlaybook;
}

export const SHOCK_ASSET_WATCHLIST: ShockAssetDef[] = [
  // Base Metals
  { id: 'COPPER', symbol: 'HG=F', tvAliases: ['COPPER', 'HG1!', 'HG=F', 'XCUUSD'], label: 'Copper', complex: 'BASE_METALS', shockThreshold30mPct: 1.0, unit: '$/lb', role: 'Dr. Copper · global industrial/metals lead' },
  { id: 'ALUMINIUM', symbol: 'ALI=F', tvAliases: ['ALUMINIUM', 'ALUMINUM', 'ALI1!', 'ALI=F', 'XALUSD'], label: 'Aluminium', complex: 'BASE_METALS', shockThreshold30mPct: 1.0, unit: '$/t', role: 'LME/COMEX Aluminium proxy' },
  { id: 'ZINC', symbol: 'ZNC=F', tvAliases: ['ZINC', 'ZNC1!', 'ZNC=F', 'XZNUSD'], label: 'Zinc', complex: 'BASE_METALS', shockThreshold30mPct: 1.1, unit: '$/t', role: 'HINDZINC & VEDL direct lead (TV feed)' },
  // Precious Metals
  { id: 'GOLD', symbol: 'GC=F', tvAliases: ['GOLD', 'XAUUSD', 'GC1!', 'GC=F'], label: 'Gold', complex: 'PRECIOUS', shockThreshold30mPct: 0.6, unit: '$/oz', role: 'Safe-haven & bullion jewellery/lending lead' },
  { id: 'SILVER', symbol: 'SI=F', tvAliases: ['SILVER', 'XAGUSD', 'SI1!', 'SI=F'], label: 'Silver', complex: 'PRECIOUS', shockThreshold30mPct: 1.0, unit: '$/oz', role: 'High-beta precious/industrial metal' },
  { id: 'PLATINUM', symbol: 'PL=F', tvAliases: ['PLATINUM', 'XPTUSD', 'PL1!', 'PL=F'], label: 'Platinum', complex: 'PRECIOUS', shockThreshold30mPct: 1.2, unit: '$/oz', role: 'Precious & autocatalyst confirm' },
  // Energy
  { id: 'BRENT', symbol: 'BZ=F', tvAliases: ['UKOIL', 'BRENT', 'BZ1!', 'BZ=F'], label: 'Brent Crude', complex: 'ENERGY', shockThreshold30mPct: 1.5, unit: '$/bbl', role: 'India macro inflation, OMCs, Paints, Aviation' },
  { id: 'WTI', symbol: 'CL=F', tvAliases: ['USOIL', 'WTI', 'CL1!', 'CL=F'], label: 'WTI Crude', complex: 'ENERGY', shockThreshold30mPct: 1.5, unit: '$/bbl', role: 'US crude confirmation & MCX CRUDEOIL lead' },
  { id: 'NATGAS', symbol: 'NG=F', tvAliases: ['NATGAS', 'NGAS', 'NG1!', 'NG=F', 'XNGUSD'], label: 'Natural Gas', complex: 'ENERGY', shockThreshold30mPct: 2.0, unit: '$/mmBtu', role: 'CGD (IGL/MGL) & MCX NATURALGAS lead' },
  // FX / Rates / Carry
  { id: 'DXY', symbol: 'DX-Y.NYB', tvAliases: ['DXY', 'DX1!', 'DX-Y.NYB'], label: 'DXY Dollar', complex: 'FX_RATES', shockThreshold30mPct: 0.3, unit: 'idx', role: 'Inverse EM metals & FII liquidity driver' },
  { id: 'USDJPY', symbol: 'USDJPY=X', tvAliases: ['USDJPY', 'USDJPY=X'], label: 'USD/JPY', complex: 'FX_RATES', shockThreshold30mPct: 0.45, unit: '¥', role: 'Sharp drop = Yen carry-trade unwind warning' },
  { id: 'USDCNY', symbol: 'CNY=X', tvAliases: ['USDCNY', 'USDCNH', 'CNY=X'], label: 'USD/CNY', complex: 'FX_RATES', shockThreshold30mPct: 0.25, unit: '¥', role: 'Sharp spike = Yuan drag on China metals demand' },
  { id: 'USDINR', symbol: 'USDINR=X', tvAliases: ['USDINR', 'USDINR=X'], label: 'USD/INR', complex: 'FX_RATES', shockThreshold30mPct: 0.25, unit: '₹', role: 'INR export/import margin transmission' },
  // Asia / ASX Live Confirmation (open during Indian pre-market!)
  { id: 'BHP_AX', symbol: 'BHP.AX', tvAliases: ['BHP.AX'], label: 'BHP Group (ASX)', complex: 'ASIA_MINERS', shockThreshold30mPct: 1.2, unit: 'A$', role: 'Live Asia copper/iron-ore bellwether' },
  { id: 'RIO_AX', symbol: 'RIO.AX', tvAliases: ['RIO.AX'], label: 'Rio Tinto (ASX)', complex: 'ASIA_MINERS', shockThreshold30mPct: 1.2, unit: 'A$', role: 'Live Asia iron-ore/aluminium bellwether' },
  { id: 'MIN_AX', symbol: 'MIN.AX', tvAliases: ['MIN.AX'], label: 'Mineral Resources', complex: 'ASIA_MINERS', shockThreshold30mPct: 1.6, unit: 'A$', role: 'High-beta Asia mining confirm' },
  { id: 'SSE', symbol: '000001.SS', tvAliases: ['000001.SS', 'SHCOMP'], label: 'Shanghai Composite', complex: 'ASIA_MINERS', shockThreshold30mPct: 0.8, unit: 'pts', role: 'China stimulus / industrial demand pulse' },
  { id: 'HSI', symbol: '^HSI', tvAliases: ['^HSI', 'HSI'], label: 'Hang Seng', complex: 'ASIA_MINERS', shockThreshold30mPct: 0.9, unit: 'pts', role: 'China/Asia risk appetite' },
  // Overnight US Metal/Miner ETFs
  { id: 'COPX', symbol: 'COPX', tvAliases: ['COPX'], label: 'Copper Miners ETF', complex: 'US_PROXY', shockThreshold30mPct: 1.5, unit: '$', role: 'Global copper miners overnight trend' },
  { id: 'DBB', symbol: 'DBB', tvAliases: ['DBB'], label: 'Base Metals ETF', complex: 'US_PROXY', shockThreshold30mPct: 1.2, unit: '$', role: 'Copper + Aluminium + Zinc basket' },
  { id: 'GLD', symbol: 'GLD', tvAliases: ['GLD'], label: 'Gold Trust ETF', complex: 'US_PROXY', shockThreshold30mPct: 0.8, unit: '$', role: 'US bullion flow confirmation' },
  { id: 'SLV', symbol: 'SLV', tvAliases: ['SLV'], label: 'Silver Trust ETF', complex: 'US_PROXY', shockThreshold30mPct: 1.2, unit: '$', role: 'US silver flow confirmation' },
];

export const SYMPATHY_PLAYBOOK_MAP: Record<string, SympathyBucket> = {
  COPPER: {
    beneficiaries: ['HINDCOPPER', 'HINDALCO', 'VEDL', 'TATASTEEL'],
    headwinds: ['HAVELLS', 'POLYCAB', 'KEI'],
    mcxContracts: ['COPPER'],
    rationale: 'Higher copper boosts miners directly; cables/W&C watch input cost lag.',
  },
  ALUMINIUM: {
    beneficiaries: ['NATIONALUM', 'HINDALCO', 'VEDL'],
    headwinds: ['ASHOKLEY'],
    mcxContracts: ['ALUMINIUM'],
    rationale: 'Higher LME aluminium expands smelting EBITDA for integrated producers.',
  },
  ZINC: {
    beneficiaries: ['HINDZINC', 'VEDL'],
    headwinds: ['TATASTEEL'],
    mcxContracts: ['ZINC'],
    rationale: 'Direct realization boost for zinc-lead producers.',
  },
  GOLD: {
    beneficiaries: ['MUTHOOTFIN', 'MANAPPURAM', 'TITAN', 'KALYANKJIL'],
    headwinds: [],
    mcxContracts: ['GOLD', 'GOLDM'],
    rationale: 'Lifts gold-loan collateral AUM & jewellery inventory value.',
  },
  SILVER: {
    beneficiaries: ['HINDZINC', 'VEDL', 'TITAN'],
    headwinds: [],
    mcxContracts: ['SILVER', 'SILVERM'],
    rationale: 'High-beta silver spike boosts HINDZINC byproduct realization.',
  },
  PLATINUM: {
    beneficiaries: ['HINDZINC'],
    headwinds: [],
    mcxContracts: ['GOLD', 'SILVER'],
    rationale: 'Confirms broad precious-metals buying appetite.',
  },
  BRENT: {
    beneficiaries: ['ONGC', 'OIL'],
    headwinds: ['ASIANPAINT', 'BERGEPAINT', 'PIDILITIND', 'INDIGO', 'BPCL', 'HPCL', 'IOC'],
    mcxContracts: ['CRUDEOIL', 'CRUDEOILM'],
    rationale: 'Upstream benefits; paints, aviation & OMCs face margin pressure.',
  },
  WTI: {
    beneficiaries: ['ONGC', 'OIL'],
    headwinds: ['ASIANPAINT', 'INDIGO', 'BPCL', 'HPCL', 'IOC'],
    mcxContracts: ['CRUDEOIL', 'CRUDEOILM'],
    rationale: 'Confirms crude energy impulse.',
  },
  NATGAS: {
    beneficiaries: ['ONGC', 'OIL'],
    headwinds: ['IGL', 'MGL', 'GUJGASLTD'],
    mcxContracts: ['NATURALGAS', 'NATGASMINI'],
    rationale: 'Higher gas raises CGD input cost while helping upstream producers.',
  },
  DXY: {
    beneficiaries: ['INFY', 'TCS', 'SUNPHARMA'],
    headwinds: ['HINDALCO', 'VEDL', 'TATASTEEL', 'JSWSTEEL', 'HDFCBANK'],
    mcxContracts: ['GOLD'],
    rationale: 'DXY spike pressures EM metals & FII bank flows; aids exporters.',
  },
  USDJPY: {
    beneficiaries: ['SUNPHARMA', 'DRREDDY', 'ITC'],
    headwinds: ['BAJFINANCE', 'INDUSINDBK', 'HINDALCO', 'TATASTEEL'],
    mcxContracts: ['GOLD'],
    rationale: 'Sharp Yen carry unwind triggers global risk-off; defensives outperform.',
  },
  USDCNY: {
    beneficiaries: ['SUNPHARMA', 'INFY'],
    headwinds: ['TATASTEEL', 'JSWSTEEL', 'JINDALSTEL', 'HINDALCO', 'NMDC'],
    mcxContracts: ['COPPER'],
    rationale: 'Weaker Yuan flags China demand drag on industrial metals.',
  },
  BHP_AX: {
    beneficiaries: ['TATASTEEL', 'JSWSTEEL', 'JINDALSTEL', 'NMDC', 'HINDCOPPER'],
    headwinds: [],
    mcxContracts: ['COPPER'],
    rationale: 'Live ASX mining strength confirms physical metal demand.',
  },
  RIO_AX: {
    beneficiaries: ['NATIONALUM', 'HINDALCO', 'TATASTEEL', 'NMDC'],
    headwinds: [],
    mcxContracts: ['ALUMINIUM'],
    rationale: 'Live ASX iron-ore/aluminium surge confirms Asian metals bid.',
  },
  MIN_AX: {
    beneficiaries: ['TATASTEEL', 'JSWSTEEL', 'NMDC'],
    headwinds: [],
    mcxContracts: [],
    rationale: 'High-beta Asia mining momentum.',
  },
  SSE: {
    beneficiaries: ['TATASTEEL', 'JSWSTEEL', 'HINDALCO', 'VEDL', 'NMDC'],
    headwinds: [],
    mcxContracts: ['COPPER', 'ALUMINIUM'],
    rationale: 'China equity bid supports global industrial metals complex.',
  },
};

export function resolveAssetIdFromTradingViewSymbol(rawSymbol: string): ShockAssetDef | null {
  const clean = String(rawSymbol || '').trim().toUpperCase();
  const bare = clean.includes(':') ? clean.split(':').slice(1).join(':') : clean;
  for (const def of SHOCK_ASSET_WATCHLIST) {
    if (
      def.id === bare ||
      def.symbol.toUpperCase() === bare ||
      def.tvAliases.some((a) => bare === a.toUpperCase() || bare.startsWith(a.toUpperCase()))
    ) {
      return def;
    }
  }
  return null;
}

const r2 = (n: number) => Math.round(n * 100) / 100;

export function classifyShockWindow(nowMs: number): {
  label: PremarketShockSnapshot['windowLabel'];
  alertsActive: boolean;
} {
  const ist = new Date(nowMs + 330 * 60_000);
  const dow = ist.getUTCDay();
  const hhmm = ist.getUTCHours() * 100 + ist.getUTCMinutes();
  if (dow === 0 || dow === 6) return { label: 'LIVE_MONITOR', alertsActive: false };
  if (hhmm >= 600 && hhmm < 915) return { label: 'PRE_MARKET_ALERT_WINDOW', alertsActive: true };
  if (hhmm >= 1700 && hhmm <= 2330) return { label: 'MCX_US_ALERT_WINDOW', alertsActive: true };
  return { label: 'LIVE_MONITOR', alertsActive: false };
}

function priceAtOrBefore(ticks: ShockAssetTick[], cutoffMs: number): number | null {
  for (let i = ticks.length - 1; i >= 0; i -= 1) {
    if (ticks[i].tsMs <= cutoffMs && ticks[i].price > 0) return ticks[i].price;
  }
  return null;
}

function pctMove(curr: number | null, prev: number | null): number | null {
  if (curr === null || prev === null || prev <= 0) return null;
  return r2(((curr - prev) / prev) * 100);
}

/**
 * Computes true 15m/30m/60m velocity, z-score surge, and volume-spike flag
 * purely from our SQLite tick ring-buffer (no dependence on Yahoo's empty 5m futures bars).
 */
export function computeAssetVelocity(params: {
  def: ShockAssetDef;
  ticks: ShockAssetTick[];
  nowMs?: number;
}): ShockAssetSnapshot {
  const nowMs = params.nowMs ?? Date.now();
  const sorted = [...params.ticks].filter((t) => Number.isFinite(t.price) && t.price > 0).sort((a, b) => a.tsMs - b.tsMs);
  const latest = sorted.length > 0 ? sorted[sorted.length - 1] : null;
  if (!latest) {
    return {
      id: params.def.id,
      symbol: params.def.symbol,
      label: params.def.label,
      complex: params.def.complex,
      unit: params.def.unit,
      role: params.def.role,
      price: null,
      prevPrice30m: null,
      chg15mPct: null,
      chg30mPct: null,
      chg60mPct: null,
      chgSessionPct: null,
      zScore30m: null,
      volRatio: null,
      source: 'YAHOO_POLL',
      feedLagSec: null,
      asOfIso: null,
      direction: 'FLAT',
      isPriceShock: false,
      isVolumeSpike: false,
      isActiveShock: false,
      shockReason: null,
      sparkline: [],
    };
  }

  const p15 = priceAtOrBefore(sorted, latest.tsMs - 15 * 60_000) ?? (sorted.length >= 2 ? sorted[0].price : null);
  const p30 = priceAtOrBefore(sorted, latest.tsMs - 30 * 60_000) ?? (sorted.length >= 2 ? sorted[0].price : null);
  const p60 = priceAtOrBefore(sorted, latest.tsMs - 60 * 60_000) ?? sorted[0].price;

  // Session anchor: first tick at/after 06:00 IST today (or earliest available within 18h)
  const istNow = new Date(nowMs + 330 * 60_000);
  const istDayStartMs = Date.parse(`${istNow.toISOString().slice(0, 10)}T06:00:00+05:30`);
  const sessionTick = sorted.find((t) => t.tsMs >= istDayStartMs) ?? sorted[0];

  const chg15mPct = pctMove(latest.price, p15);
  const chg30mPct = pctMove(latest.price, p30);
  const chg60mPct = pctMove(latest.price, p60);
  const chgSessionPct = pctMove(latest.price, sessionTick?.price ?? null);

  // Trailing tick-to-tick stdev z-score on latest move
  let zScore30m: number | null = null;
  if (sorted.length >= 6 && chg30mPct !== null) {
    const returns: number[] = [];
    for (let i = Math.max(1, sorted.length - 25); i < sorted.length - 1; i += 1) {
      const r = pctMove(sorted[i].price, sorted[i - 1].price);
      if (r !== null) returns.push(r);
    }
    if (returns.length >= 4) {
      const mean = returns.reduce((s, n) => s + n, 0) / returns.length;
      const variance = returns.reduce((s, n) => s + (n - mean) ** 2, 0) / returns.length;
      const std = Math.sqrt(variance);
      if (std > 0.02) zScore30m = r2((chg30mPct - mean) / std);
    }
  }

  const volRatio = latest.volRatio !== null && Number.isFinite(latest.volRatio) ? r2(latest.volRatio) : null;
  const isPriceShock =
    chg30mPct !== null && Math.abs(chg30mPct) >= params.def.shockThreshold30mPct;
  const isVolumeSpike = volRatio !== null && volRatio >= 2.5;
  const isActiveShock = isPriceShock || isVolumeSpike;

  // Direction follows 30m move (or 15m/session fallback)
  const dirRef = chg30mPct ?? chg15mPct ?? chgSessionPct ?? 0;
  const direction: ShockDirection = dirRef > 0.05 ? 'UP' : dirRef < -0.05 ? 'DOWN' : 'FLAT';

  const reasons: string[] = [];
  if (isPriceShock && chg30mPct !== null) {
    reasons.push(`${chg30mPct >= 0 ? '+' : ''}${chg30mPct.toFixed(2)}% in 30m (≥${params.def.shockThreshold30mPct}%)`);
  }
  if (isVolumeSpike && volRatio !== null) {
    reasons.push(`Vol ${volRatio.toFixed(1)}× avg`);
  }

  return {
    id: params.def.id,
    symbol: params.def.symbol,
    label: params.def.label,
    complex: params.def.complex,
    unit: params.def.unit,
    role: params.def.role,
    price: r2(latest.price),
    prevPrice30m: p30 !== null ? r2(p30) : null,
    chg15mPct,
    chg30mPct,
    chg60mPct,
    chgSessionPct,
    zScore30m,
    volRatio,
    source: latest.source,
    feedLagSec: latest.feedLagSec,
    asOfIso: new Date(latest.tsMs).toISOString(),
    direction,
    isPriceShock,
    isVolumeSpike,
    isActiveShock,
    shockReason: reasons.length > 0 ? reasons.join(' · ') : null,
    sparkline: sorted.slice(-18).map((t) => r2(t.price)),
  };
}

export function evaluateAsiaMinerConfirmation(assets: ShockAssetSnapshot[]): {
  status: 'CONFIRMED' | 'MIXED' | 'UNCONFIRMED';
  note: string;
} {
  const miners = assets.filter((a) => ['BHP_AX', 'RIO_AX', 'MIN_AX', 'SSE'].includes(a.id) && a.price !== null);
  if (miners.length === 0) {
    return { status: 'UNCONFIRMED', note: 'Waiting for live ASX/China equity quotes.' };
  }
  const green = miners.filter((m) => (m.chg30mPct ?? m.chgSessionPct ?? 0) > 0.2).length;
  const red = miners.filter((m) => (m.chg30mPct ?? m.chgSessionPct ?? 0) < -0.2).length;
  if (green >= 2 && green > red) {
    return {
      status: 'CONFIRMED',
      note: `${green}/${miners.length} live Asia miners / China indices moving higher — physical demand confirmation.`,
    };
  }
  if (red >= 2 && red > green) {
    return {
      status: 'UNCONFIRMED',
      note: `${red}/${miners.length} Asia miners/China trading soft — watch for isolated paper squeeze / fade risk.`,
    };
  }
  return {
    status: 'MIXED',
    note: `Mixed Asia confirmation (${green} up / ${red} down across ASX miners & Shanghai).`,
  };
}

/**
 * Detects coordinated Cluster Ignitions (e.g., Copper + Gold + Silver + Aluminium surging together).
 */
export function detectClusterIgnitions(assets: ShockAssetSnapshot[], nowMs = Date.now()): ClusterIgnition[] {
  const shocks = assets.filter((a) => a.isActiveShock);
  const asia = evaluateAsiaMinerConfirmation(assets);
  const clusters: ClusterIgnition[] = [];
  const asOfIso = new Date(nowMs).toISOString();

  const byComplex = (c: ShockComplex, dir?: ShockDirection) =>
    shocks.filter((a) => a.complex === c && (!dir || a.direction === dir));

  const mapMoves = (list: ShockAssetSnapshot[]) =>
    list.map((a) => ({
      id: a.id,
      label: a.label,
      chg30mPct: a.chg30mPct,
      volRatio: a.volRatio,
      source: a.source,
    }));

  // 1. Broad Metals Ignition (3+ surging across Base + Precious together — e.g. Copper/Gold/Silver/Aluminium!)
  const metalsUp = [...byComplex('BASE_METALS', 'UP'), ...byComplex('PRECIOUS', 'UP')];
  const metalsDown = [...byComplex('BASE_METALS', 'DOWN'), ...byComplex('PRECIOUS', 'DOWN')];
  if (metalsUp.length >= 3) {
    clusters.push({
      clusterId: 'METALS_BROAD_UP',
      title: `BROAD METALS IGNITION — ${metalsUp.length} metals surging together`,
      complex: 'METALS_BROAD',
      direction: 'UP',
      severity: 'HIGH_CONVICTION',
      triggeredAssets: metalsUp.map((a) => a.id),
      assetMoves: mapMoves(metalsUp),
      asiaConfirmation: asia.status,
      asiaNote: asia.note,
      detectedAtIso: asOfIso,
    });
  } else if (metalsDown.length >= 3) {
    clusters.push({
      clusterId: 'METALS_BROAD_DOWN',
      title: `BROAD METALS SELL-OFF — ${metalsDown.length} metals dropping together`,
      complex: 'METALS_BROAD',
      direction: 'DOWN',
      severity: 'HIGH_CONVICTION',
      triggeredAssets: metalsDown.map((a) => a.id),
      assetMoves: mapMoves(metalsDown),
      asiaConfirmation: asia.status,
      asiaNote: asia.note,
      detectedAtIso: asOfIso,
    });
  }

  // 2. Complex-specific clusters (2+ same complex)
  for (const complex of ['BASE_METALS', 'PRECIOUS', 'ENERGY'] as const) {
    for (const dir of ['UP', 'DOWN'] as const) {
      if (complex !== 'ENERGY' && ((dir === 'UP' && metalsUp.length >= 3) || (dir === 'DOWN' && metalsDown.length >= 3))) {
        continue; // already covered by broader METALS_BROAD alert
      }
      const list = byComplex(complex, dir);
      if (list.length >= 2) {
        clusters.push({
          clusterId: `${complex}_${dir}`,
          title: `${complex.replace('_', ' ')} ${dir === 'UP' ? 'BREAKOUT' : 'BREAKDOWN'} (${list.length} assets)`,
          complex,
          direction: dir,
          severity: list.length >= 3 ? 'HIGH_CONVICTION' : 'ELEVATED',
          triggeredAssets: list.map((a) => a.id),
          assetMoves: mapMoves(list),
          asiaConfirmation: complex === 'ENERGY' ? 'NOT_APPLICABLE' : asia.status,
          asiaNote: complex === 'ENERGY' ? 'Energy complex driven by global crude/gas supply-demand.' : asia.note,
          detectedAtIso: asOfIso,
        });
      }
    }
  }

  // 3. Macro Risk-Off (DXY up or USDCNY up + USDJPY sharp drop)
  const riskOffTriggers = shocks.filter(
    (a) =>
      (a.id === 'DXY' && a.direction === 'UP') ||
      (a.id === 'USDCNY' && a.direction === 'UP') ||
      (a.id === 'USDJPY' && a.direction === 'DOWN'),
  );
  if (riskOffTriggers.length >= 2) {
    clusters.push({
      clusterId: 'MACRO_RISK_OFF',
      title: `MACRO RISK-OFF SHOCK (${riskOffTriggers.map((a) => a.label).join(' + ')})`,
      complex: 'MACRO_RISK_OFF',
      direction: 'DOWN',
      severity: 'HIGH_CONVICTION',
      triggeredAssets: riskOffTriggers.map((a) => a.id),
      assetMoves: mapMoves(riskOffTriggers),
      asiaConfirmation: 'NOT_APPLICABLE',
      asiaNote: 'Strong USD / Yen carry unwind pressures metals, high-beta & FII flows.',
      detectedAtIso: asOfIso,
    });
  }

  return clusters;
}

export function buildSympathyPlaybook(
  activeShocks: ShockAssetSnapshot[],
  clusters: ClusterIgnition[],
): SympathyPlaybook {
  const benScores = new Map<string, { score: number; drivers: Set<string> }>();
  const headScores = new Map<string, { score: number; drivers: Set<string> }>();
  const mcxMap = new Map<string, { direction: 'LONG_BIAS' | 'SHORT_BIAS'; reason: string }>();

  const bump = (
    map: Map<string, { score: number; drivers: Set<string> }>,
    ticker: string,
    pts: number,
    driver: string,
  ) => {
    const entry = map.get(ticker) ?? { score: 0, drivers: new Set<string>() };
    entry.score += pts;
    entry.drivers.add(driver);
    map.set(ticker, entry);
  };

  const clusterBonus = clusters.some((c) => c.severity === 'HIGH_CONVICTION') ? 15 : 0;

  for (const s of activeShocks) {
    const spec = SYMPATHY_PLAYBOOK_MAP[s.id];
    if (!spec) continue;
    const isUp = s.direction !== 'DOWN';
    const mag = Math.min(40, Math.round(Math.abs(s.chg30mPct ?? 0) * 12) + (s.isVolumeSpike ? 15 : 0) + clusterBonus);
    const label = `${s.label} ${s.chg30mPct !== null ? `${s.chg30mPct >= 0 ? '+' : ''}${s.chg30mPct.toFixed(1)}%` : 'vol spike'}`;

    for (const t of isUp ? spec.beneficiaries : spec.headwinds) {
      bump(benScores, t, Math.max(10, mag), label);
    }
    for (const t of isUp ? spec.headwinds : spec.beneficiaries) {
      bump(headScores, t, Math.max(10, mag), label);
    }
    for (const m of spec.mcxContracts) {
      mcxMap.set(m, {
        direction: isUp ? 'LONG_BIAS' : 'SHORT_BIAS',
        reason: label,
      });
    }
  }

  const beneficiaries = Array.from(benScores.entries())
    .map(([ticker, v]) => ({ ticker, score: Math.min(100, v.score), drivers: Array.from(v.drivers).slice(0, 3) }))
    .sort((a, b) => b.score - a.score)
    .slice(0, 10);

  const headwinds = Array.from(headScores.entries())
    .map(([ticker, v]) => ({ ticker, score: Math.min(100, v.score), drivers: Array.from(v.drivers).slice(0, 3) }))
    .sort((a, b) => b.score - a.score)
    .slice(0, 8);

  const mcxContracts = Array.from(mcxMap.entries()).map(([symbol, v]) => ({ symbol, ...v }));

  const gameplanBullets: string[] = [];
  if (clusters.length > 0) {
    gameplanBullets.push(
      `Primary Signal: ${clusters[0].title}. Check 09:00 IST MCX opening gaps first, then wait for 09:15–09:20 IST NSE cash confirmation.`,
    );
  }
  if (beneficiaries.length > 0) {
    gameplanBullets.push(
      `Gap-Up / Momentum Watch: ${beneficiaries.slice(0, 5).map((b) => b.ticker).join(', ')}. Avoid chasing extreme gap-ups without first 5m ORB hold.`,
    );
  }
  if (headwinds.length > 0) {
    gameplanBullets.push(
      `Headwind / Margin-Lag Watch: ${headwinds.slice(0, 4).map((h) => h.ticker).join(', ')}.`,
    );
  }
  if (gameplanBullets.length === 0) {
    gameplanBullets.push('No active commodity or macro shock exceeding 30m thresholds right now.');
  }

  return { beneficiaries, headwinds, mcxContracts, gameplanBullets };
}
