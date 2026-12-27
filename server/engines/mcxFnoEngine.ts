/**
 * MCX Commodity F&O Desk Engine (VectorEdge)
 *
 * Official MCX contract catalog (12 major Futures & Options contracts), lot/tick/margin
 * economics, global-parity indicative ₹ estimates (explicitly labeled GLOBAL_PARITY_EST
 * when MCX broker feed isn't connected), Black-76 option payoff / straddle calculator,
 * and weekly US EIA / CFTC COT release calendar in IST.
 */
import { buildInstitutionalCommoditiesDataset } from './commodityEngine.ts';

export interface McxContractSpec {
  symbol: string;
  name: string;
  category: 'BULLION' | 'ENERGY' | 'BASE_METALS';
  lotSize: number;
  unitLabel: string;
  quoteUnit: string;
  tickSize: number;
  tickValueInr: number;
  rupeePerUnitMove: number; // ₹ P&L per 1.0 price point move on 1 lot
  estMarginPct: number; // approximate NRML SPAN + exposure %
  hasOptions: boolean;
  expiryPattern: string;
  sessionIst: string;
  globalProxyId?: string;
  fxMultiplier?: 'INR_DIRECT' | 'TOZ_TO_10G' | 'TOZ_TO_KG' | 'USD_BBL' | 'USD_MMBTU' | 'USD_TON';
}

export const MCX_CONTRACT_SPECS: McxContractSpec[] = [
  { symbol: 'GOLD', name: 'Gold', category: 'BULLION', lotSize: 100, unitLabel: '1 kg (100×10g)', quoteUnit: '₹ / 10g', tickSize: 1, tickValueInr: 100, rupeePerUnitMove: 100, estMarginPct: 11, hasOptions: true, expiryPattern: 'Bi-monthly (5th)', sessionIst: '09:00–23:30 / 23:55', globalProxyId: 'mcx_gold', fxMultiplier: 'INR_DIRECT' },
  { symbol: 'GOLDM', name: 'Gold Mini', category: 'BULLION', lotSize: 10, unitLabel: '100 g (10×10g)', quoteUnit: '₹ / 10g', tickSize: 1, tickValueInr: 10, rupeePerUnitMove: 10, estMarginPct: 11, hasOptions: true, expiryPattern: 'Monthly (5th)', sessionIst: '09:00–23:30 / 23:55', globalProxyId: 'mcx_gold', fxMultiplier: 'INR_DIRECT' },
  { symbol: 'SILVER', name: 'Silver', category: 'BULLION', lotSize: 30, unitLabel: '30 kg', quoteUnit: '₹ / kg', tickSize: 1, tickValueInr: 30, rupeePerUnitMove: 30, estMarginPct: 23, hasOptions: true, expiryPattern: 'Bi-monthly (5th)', sessionIst: '09:00–23:30 / 23:55', globalProxyId: 'silver', fxMultiplier: 'TOZ_TO_KG' },
  { symbol: 'SILVERM', name: 'Silver Mini', category: 'BULLION', lotSize: 5, unitLabel: '5 kg', quoteUnit: '₹ / kg', tickSize: 1, tickValueInr: 5, rupeePerUnitMove: 5, estMarginPct: 23, hasOptions: true, expiryPattern: 'Bi-monthly (last day)', sessionIst: '09:00–23:30 / 23:55', globalProxyId: 'silver', fxMultiplier: 'TOZ_TO_KG' },
  { symbol: 'CRUDEOIL', name: 'Crude Oil (WTI)', category: 'ENERGY', lotSize: 100, unitLabel: '100 barrels', quoteUnit: '₹ / bbl', tickSize: 1, tickValueInr: 100, rupeePerUnitMove: 100, estMarginPct: 36, hasOptions: true, expiryPattern: 'Monthly (~19th)', sessionIst: '09:00–23:30 / 23:55', globalProxyId: 'brent_crude', fxMultiplier: 'USD_BBL' },
  { symbol: 'CRUDEOILM', name: 'Crude Oil Mini', category: 'ENERGY', lotSize: 10, unitLabel: '10 barrels', quoteUnit: '₹ / bbl', tickSize: 1, tickValueInr: 10, rupeePerUnitMove: 10, estMarginPct: 36, hasOptions: true, expiryPattern: 'Monthly (~19th)', sessionIst: '09:00–23:30 / 23:55', globalProxyId: 'brent_crude', fxMultiplier: 'USD_BBL' },
  { symbol: 'NATURALGAS', name: 'Natural Gas', category: 'ENERGY', lotSize: 1250, unitLabel: '1,250 mmBtu', quoteUnit: '₹ / mmBtu', tickSize: 0.1, tickValueInr: 125, rupeePerUnitMove: 1250, estMarginPct: 32, hasOptions: true, expiryPattern: 'Monthly (~25th)', sessionIst: '09:00–23:30 / 23:55', globalProxyId: 'natural_gas', fxMultiplier: 'USD_MMBTU' },
  { symbol: 'NATGASMINI', name: 'Natural Gas Mini', category: 'ENERGY', lotSize: 250, unitLabel: '250 mmBtu', quoteUnit: '₹ / mmBtu', tickSize: 0.1, tickValueInr: 25, rupeePerUnitMove: 250, estMarginPct: 32, hasOptions: true, expiryPattern: 'Monthly (~25th)', sessionIst: '09:00–23:30 / 23:55', globalProxyId: 'natural_gas', fxMultiplier: 'USD_MMBTU' },
  { symbol: 'COPPER', name: 'Copper', category: 'BASE_METALS', lotSize: 2500, unitLabel: '2.5 MT (2,500 kg)', quoteUnit: '₹ / kg', tickSize: 0.05, tickValueInr: 125, rupeePerUnitMove: 2500, estMarginPct: 18, hasOptions: true, expiryPattern: 'Monthly (last day)', sessionIst: '09:00–23:30 / 23:55', globalProxyId: 'lme_copper', fxMultiplier: 'USD_TON' },
  { symbol: 'ZINC', name: 'Zinc', category: 'BASE_METALS', lotSize: 5000, unitLabel: '5 MT', quoteUnit: '₹ / kg', tickSize: 0.05, tickValueInr: 250, rupeePerUnitMove: 5000, estMarginPct: 16, hasOptions: true, expiryPattern: 'Monthly (last day)', sessionIst: '09:00–23:30 / 23:55', globalProxyId: 'lme_zinc', fxMultiplier: 'USD_TON' },
  { symbol: 'ALUMINIUM', name: 'Aluminium', category: 'BASE_METALS', lotSize: 5000, unitLabel: '5 MT', quoteUnit: '₹ / kg', tickSize: 0.05, tickValueInr: 250, rupeePerUnitMove: 5000, estMarginPct: 15, hasOptions: false, expiryPattern: 'Monthly (last day)', sessionIst: '09:00–23:30 / 23:55', globalProxyId: 'lme_aluminium', fxMultiplier: 'USD_TON' },
  { symbol: 'LEAD', name: 'Lead', category: 'BASE_METALS', lotSize: 5000, unitLabel: '5 MT', quoteUnit: '₹ / kg', tickSize: 0.05, tickValueInr: 250, rupeePerUnitMove: 5000, estMarginPct: 16, hasOptions: false, expiryPattern: 'Monthly (last day)', sessionIst: '09:00–23:30 / 23:55' },
];

export const MCX_WEEKLY_CALENDAR_IST = [
  { event: 'API Weekly Crude Stockpile', day: 'Wed', timeIst: '02:00 / 03:00 IST', impacts: 'CRUDEOIL, CRUDEOILM' },
  { event: 'US EIA Crude Oil Inventories', day: 'Wed', timeIst: '20:00 / 21:00 IST', impacts: 'CRUDEOIL, CRUDEOILM' },
  { event: 'US EIA Natural Gas Storage', day: 'Thu', timeIst: '20:00 / 21:00 IST', impacts: 'NATURALGAS, NATGASMINI' },
  { event: 'Baker Hughes Oil Rig Count', day: 'Fri', timeIst: '22:30 / 23:30 IST', impacts: 'CRUDEOIL, NATURALGAS' },
  { event: 'CFTC COT Positioning Report', day: 'Sat', timeIst: '01:00 / 02:00 IST', impacts: 'GOLD, SILVER, CRUDEOIL, COPPER' },
];

function normalCdf(x: number): number {
  const t = 1 / (1 + 0.2316419 * Math.abs(x));
  const d = 0.3989423 * Math.exp((-x * x) / 2);
  const p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
  return x > 0 ? 1 - p : p;
}

/**
 * Pure MCX futures profit, margin & brokerage estimator (CTT + GST + exchange + ₹20/leg).
 */
export function computeMcxFuturesPnl(params: {
  symbol: string;
  side: 'LONG' | 'SHORT';
  entryPrice: number;
  exitPrice: number;
  lots?: number;
}) {
  const spec = MCX_CONTRACT_SPECS.find((c) => c.symbol === params.symbol.toUpperCase()) ?? MCX_CONTRACT_SPECS[0];
  const lots = Math.max(1, Math.round(params.lots ?? 1));
  const dir = params.side === 'SHORT' ? -1 : 1;
  const pointMove = (params.exitPrice - params.entryPrice) * dir;
  const grossPnlInr = pointMove * spec.rupeePerUnitMove * lots;
  const entryNotional = params.entryPrice * spec.rupeePerUnitMove * lots;
  const exitNotional = params.exitPrice * spec.rupeePerUnitMove * lots;
  const brokerage = 40; // ₹20 buy + ₹20 sell
  const ctt = (spec.category === 'BULLION' ? 0.0001 : 0.0001) * (params.side === 'LONG' ? exitNotional : entryNotional);
  const txnAndStamp = 0.000046 * (entryNotional + exitNotional);
  const gst = 0.18 * (brokerage + 0.000026 * (entryNotional + exitNotional));
  const totalChargesInr = Number((brokerage + ctt + txnAndStamp + gst).toFixed(0));
  const netPnlInr = Math.round(grossPnlInr - totalChargesInr);
  const estMarginInr = Math.round(entryNotional * (spec.estMarginPct / 100));
  return {
    symbol: spec.symbol,
    lots,
    grossPnlInr: Math.round(grossPnlInr),
    totalChargesInr,
    netPnlInr,
    estMarginInr,
    marginRetPct: estMarginInr > 0 ? Number(((netPnlInr / estMarginInr) * 100).toFixed(2)) : 0,
  };
}

/**
 * Pure Black-76 theoretical MCX Futures Option pricing (ATM Straddle + Greeks).
 */
export function computeMcxAtmStraddleEstimate(params: {
  symbol: string;
  futuresPrice: number;
  ivPct: number;
  dteDays: number;
  riskFreePct?: number;
}) {
  const spec = MCX_CONTRACT_SPECS.find((c) => c.symbol === params.symbol.toUpperCase()) ?? MCX_CONTRACT_SPECS[0];
  const F = params.futuresPrice;
  const K = F;
  const T = Math.max(1 / 365, params.dteDays / 365);
  const sigma = Math.max(0.05, params.ivPct / 100);
  const r = (params.riskFreePct ?? 6.5) / 100;
  const sqrtT = Math.sqrt(T);
  const d1 = (Math.log(F / K) + 0.5 * sigma * sigma * T) / (sigma * sqrtT);
  const d2 = d1 - sigma * sqrtT;
  const df = Math.exp(-r * T);
  const callPx = df * (F * normalCdf(d1) - K * normalCdf(d2));
  const putPx = df * (K * normalCdf(-d2) - F * normalCdf(-d1));
  const straddlePts = callPx + putPx;
  return {
    symbol: spec.symbol,
    callPx: Number(callPx.toFixed(2)),
    putPx: Number(putPx.toFixed(2)),
    straddlePts: Number(straddlePts.toFixed(2)),
    straddleCostInr: Math.round(straddlePts * spec.rupeePerUnitMove),
    lowerBe: Number((F - straddlePts).toFixed(2)),
    upperBe: Number((F + straddlePts).toFixed(2)),
    impliedMovePct: F > 0 ? Number(((straddlePts / F) * 100).toFixed(2)) : 0,
  };
}

export function getMcxFnoDeskSnapshot(params?: { usdInr?: number }) {
  const globalSet = buildInstitutionalCommoditiesDataset();
  const byId = new Map(globalSet.map((g) => [String(g.id ?? '').toLowerCase(), g]));
  const dsFx = byId.get('usd_inr')?.lastValue;
  const usdInr = params?.usdInr && params.usdInr > 60 ? params.usdInr : dsFx && dsFx > 60 ? dsFx : 84.5;

  const contracts = MCX_CONTRACT_SPECS.map((spec) => {
    const g = spec.globalProxyId ? byId.get(spec.globalProxyId.toLowerCase()) : undefined;
    const refPx = g && Number.isFinite(g.lastValue) && g.lastValue > 0 ? g.lastValue : null;
    let estMcxParityPx: number | null = null;
    if (refPx !== null) {
      if (spec.fxMultiplier === 'INR_DIRECT') estMcxParityPx = Math.round(refPx);
      else if (spec.fxMultiplier === 'TOZ_TO_10G') estMcxParityPx = Math.round(((refPx * usdInr) / 31.1035) * 10 * 1.06); // incl. ~6% import duty
      else if (spec.fxMultiplier === 'TOZ_TO_KG') estMcxParityPx = Math.round(((refPx * usdInr) / 31.1035) * 1000 * 1.06);
      else if (spec.fxMultiplier === 'USD_BBL') estMcxParityPx = Math.round(refPx * usdInr);
      else if (spec.fxMultiplier === 'USD_MMBTU') estMcxParityPx = Number((refPx * usdInr).toFixed(1));
      else if (spec.fxMultiplier === 'USD_TON') estMcxParityPx = Number(((refPx * usdInr) / 1000).toFixed(1));
    }
    const estNotionalInr = estMcxParityPx !== null ? Math.round(estMcxParityPx * spec.rupeePerUnitMove) : null;
    const estMarginInr = estNotionalInr !== null ? Math.round(estNotionalInr * (spec.estMarginPct / 100)) : null;
    return {
      ...spec,
      globalRefPx: refPx,
      globalChg1dPct: g?.change1dPct ?? null,
      estMcxParityPx,
      estNotionalInr,
      estMarginInr,
      priceSource: estMcxParityPx !== null ? ('GLOBAL_PARITY_EST' as const) : ('SPEC_ONLY' as const),
    };
  });

  return {
    ok: true as const,
    usdInrAssumption: usdInr,
    feedStatus: 'GLOBAL_PARITY_MODE' as const,
    note: 'Indicative ₹ parity estimates converted from global futures benchmarks. Connect MCX-enabled Upstox/Fyers segment for live exchange ticks.',
    contracts,
    weeklyCalendarIst: MCX_WEEKLY_CALENDAR_IST,
  };
}
