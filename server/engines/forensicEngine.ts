import type {
  AltmanZScoreResult,
  BeneishMScoreResult,
  BeneishRiskZone,
  BeneishVariableItem,
  BfsiBankingMetrics,
  BfsiPeerComparisonRow,
  BfsiSubType,
  BfsiValuationResult,
  CashGovernanceChecks,
  DeskAlert,
  PiotroskiFScoreResult,
  PiotroskiSignalItem,
  Shareholding4QSummary,
  ShareholdingQuarterRecord,
  StockForensicProfile,
  StockForensicRedFlag,
  StockRecord,
  ValuationBandPoint,
  ValuationBandRegime,
  ValuationBandStats,
} from "../../src/types/market.ts";

export interface BeneishInputs {
  dsri: number;
  gmi: number;
  aqi: number;
  sgi: number;
  depi: number;
  sgai: number;
  tata: number;
  lvgi: number;
}

export interface PiotroskiInputs {
  roaPct: number;
  cfoCr: number;
  priorRoaPct: number;
  patCr: number;
  leverageCurrent: number;
  leveragePrior: number;
  currentRatioCurrent: number;
  currentRatioPrior: number;
  sharesIssuedYoY: boolean;
  grossMarginCurrentPct: number;
  grossMarginPriorPct: number;
  assetTurnoverCurrent: number;
  assetTurnoverPrior: number;
}

export interface AltmanInputs {
  x1WorkingCapitalToAssets: number;
  x2RetainedEarningsToAssets: number;
  x3EbitToAssets: number;
  x4MarketCapToLiabilities: number;
  x5SalesToAssets: number;
}

export interface BfsiValuationOverrides {
  sustainableRoePct?: number;
  costOfEquityPct?: number;
  terminalGrowthPct?: number;
}

function round(val: number, digits = 2): number {
  const m = Math.pow(10, digits);
  return Math.round(val * m) / m;
}

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

function tickerHash(ticker: string): number {
  let h = 2166136261;
  for (let i = 0; i < ticker.length; i += 1) {
    h ^= ticker.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

/**
 * Polymorphic BFSI sector detector (Banks, NBFCs, Housing Finance, Insurance).
 */
export function isBfsiStock(
  stock: Pick<StockRecord, 'sector' | 'industry' | 'basicIndustry'>
): boolean {
  if (stock.sector === 'BFSI') return true;
  const combined = `${stock.industry ?? ''} ${stock.basicIndustry ?? ''}`.toLowerCase();
  return /bank|nbfc|housing finance|insurance|financial services/.test(combined);
}

/**
 * Deterministic 8-Variable Beneish M-Score Earnings Manipulation Screen.
 * M = -4.84 + 0.920*DSRI + 0.528*GMI + 0.404*AQI + 0.892*SGI + 0.115*DEPI - 0.172*SGAI + 4.679*TATA - 0.327*LVGI
 * Flags: > -1.78 HIGH RISK (crimson), -2.22 to -1.78 GREY ZONE (amber), <= -2.22 CLEAN (emerald).
 */
export function computeBeneishMScore(inputs: BeneishInputs): BeneishMScoreResult {
  const variables: BeneishVariableItem[] = [
    {
      code: 'DSRI',
      label: 'Days Sales in Receivables Index',
      value: round(inputs.dsri, 3),
      weight: 0.92,
      contribution: round(0.92 * inputs.dsri, 3),
      benchmark: 'Clean ≤ 1.03',
      flagged: inputs.dsri > 1.18,
    },
    {
      code: 'GMI',
      label: 'Gross Margin Index',
      value: round(inputs.gmi, 3),
      weight: 0.528,
      contribution: round(0.528 * inputs.gmi, 3),
      benchmark: 'Clean ≤ 1.04',
      flagged: inputs.gmi > 1.12,
    },
    {
      code: 'AQI',
      label: 'Asset Quality Index',
      value: round(inputs.aqi, 3),
      weight: 0.404,
      contribution: round(0.404 * inputs.aqi, 3),
      benchmark: 'Clean ≤ 1.04',
      flagged: inputs.aqi > 1.15,
    },
    {
      code: 'SGI',
      label: 'Sales Growth Index',
      value: round(inputs.sgi, 3),
      weight: 0.892,
      contribution: round(0.892 * inputs.sgi, 3),
      benchmark: 'Normal ≤ 1.18',
      flagged: inputs.sgi > 1.35,
    },
    {
      code: 'DEPI',
      label: 'Depreciation Index',
      value: round(inputs.depi, 3),
      weight: 0.115,
      contribution: round(0.115 * inputs.depi, 3),
      benchmark: 'Clean ≤ 1.04',
      flagged: inputs.depi > 1.12,
    },
    {
      code: 'SGAI',
      label: 'SG&A Expense Index',
      value: round(inputs.sgai, 3),
      weight: -0.172,
      contribution: round(-0.172 * inputs.sgai, 3),
      benchmark: 'Stable ≤ 1.04',
      flagged: inputs.sgai > 1.12,
    },
    {
      code: 'TATA',
      label: 'Total Accruals to Total Assets',
      value: round(inputs.tata, 3),
      weight: 4.679,
      contribution: round(4.679 * inputs.tata, 3),
      benchmark: 'Cash-backed ≤ 0.02',
      flagged: inputs.tata > 0.045,
    },
    {
      code: 'LVGI',
      label: 'Leverage Index',
      value: round(inputs.lvgi, 3),
      weight: -0.327,
      contribution: round(-0.327 * inputs.lvgi, 3),
      benchmark: 'Stable ≤ 1.05',
      flagged: inputs.lvgi > 1.15,
    },
  ];

  const rawScore =
    -4.84 +
    0.92 * inputs.dsri +
    0.528 * inputs.gmi +
    0.404 * inputs.aqi +
    0.892 * inputs.sgi +
    0.115 * inputs.depi -
    0.172 * inputs.sgai +
    4.679 * inputs.tata -
    0.327 * inputs.lvgi;

  const score = round(rawScore, 2);
  let zone: BeneishRiskZone = 'CLEAN';
  if (score > -1.78) {
    zone = 'HIGH RISK';
  } else if (score > -2.22) {
    zone = 'GREY ZONE';
  }

  return {
    score,
    zone,
    thresholdHighRisk: -1.78,
    thresholdClean: -2.22,
    flaggedCount: variables.filter((v) => v.flagged).length,
    variables,
  };
}

/**
 * Deterministic 9-Signal Piotroski F-Score (0–9 Fundamental Strength Screen).
 */
export function computePiotroskiFScore(inputs: PiotroskiInputs): PiotroskiFScoreResult {
  const signals: PiotroskiSignalItem[] = [
    {
      id: 'roa_positive',
      group: 'Profitability',
      label: 'Positive Return on Assets (ROA > 0)',
      passed: inputs.roaPct > 0,
      metricDetail: `ROA ${inputs.roaPct.toFixed(1)}%`,
    },
    {
      id: 'cfo_positive',
      group: 'Profitability',
      label: 'Positive Operating Cash Flow (CFO > 0)',
      passed: inputs.cfoCr > 0,
      metricDetail: `CFO ₹${Math.round(inputs.cfoCr).toLocaleString('en-IN')} Cr`,
    },
    {
      id: 'roa_expanding',
      group: 'Profitability',
      label: 'Expanding ROA YoY (ΔROA > 0)',
      passed: inputs.roaPct > inputs.priorRoaPct,
      metricDetail: `${inputs.priorRoaPct.toFixed(1)}% → ${inputs.roaPct.toFixed(1)}%`,
    },
    {
      id: 'accrual_quality',
      group: 'Profitability',
      label: 'Cash-Backed Earnings (CFO > Net Income)',
      passed: inputs.cfoCr > inputs.patCr,
      metricDetail: `CFO/PAT ${inputs.patCr > 0 ? (inputs.cfoCr / inputs.patCr).toFixed(2) : '0.00'}x`,
    },
    {
      id: 'leverage_falling',
      group: 'Leverage & Liquidity',
      label: 'Deleveraging Balance Sheet (ΔLong-Term Debt/Assets ≤ 0)',
      passed: inputs.leverageCurrent <= inputs.leveragePrior,
      metricDetail: `${(inputs.leveragePrior * 100).toFixed(1)}% → ${(inputs.leverageCurrent * 100).toFixed(1)}%`,
    },
    {
      id: 'liquidity_rising',
      group: 'Leverage & Liquidity',
      label: 'Improving Liquidity (ΔCurrent Ratio > 0)',
      passed: inputs.currentRatioCurrent > inputs.currentRatioPrior,
      metricDetail: `${inputs.currentRatioPrior.toFixed(2)}x → ${inputs.currentRatioCurrent.toFixed(2)}x`,
    },
    {
      id: 'no_dilution',
      group: 'Leverage & Liquidity',
      label: 'No Equity Dilution (No New Shares Issued YoY)',
      passed: !inputs.sharesIssuedYoY,
      metricDetail: inputs.sharesIssuedYoY ? 'Equity Diluted YoY' : 'Zero Dilution',
    },
    {
      id: 'gross_margin_up',
      group: 'Operating Efficiency',
      label: 'Expanding Gross Margin YoY (ΔGM > 0)',
      passed: inputs.grossMarginCurrentPct > inputs.grossMarginPriorPct,
      metricDetail: `${inputs.grossMarginPriorPct.toFixed(1)}% → ${inputs.grossMarginCurrentPct.toFixed(1)}%`,
    },
    {
      id: 'asset_turnover_up',
      group: 'Operating Efficiency',
      label: 'Improving Asset Turnover YoY (ΔTurnover > 0)',
      passed: inputs.assetTurnoverCurrent > inputs.assetTurnoverPrior,
      metricDetail: `${inputs.assetTurnoverPrior.toFixed(2)}x → ${inputs.assetTurnoverCurrent.toFixed(2)}x`,
    },
  ];

  const score = signals.filter((s) => s.passed).length;
  const strengthLabel: PiotroskiFScoreResult['strengthLabel'] =
    score >= 7 ? 'Strong (7–9)' : score >= 4 ? 'Moderate (4–6)' : 'Weak (0–3)';

  return {
    score,
    maxScore: 9,
    strengthLabel,
    signals,
  };
}

/**
 * Deterministic Altman Z-Score Distress Gauge.
 * Z = 1.2*X1 + 1.4*X2 + 3.3*X3 + 0.6*X4 + 1.0*X5
 */
export function computeAltmanZScore(inputs: AltmanInputs): AltmanZScoreResult {
  const z =
    1.2 * inputs.x1WorkingCapitalToAssets +
    1.4 * inputs.x2RetainedEarningsToAssets +
    3.3 * inputs.x3EbitToAssets +
    0.6 * inputs.x4MarketCapToLiabilities +
    1.0 * inputs.x5SalesToAssets;

  const score = round(z, 2);
  let zone: AltmanZScoreResult['zone'] = 'Safe';
  let label: AltmanZScoreResult['label'] = 'Safe > 2.99';
  if (score < 1.81) {
    zone = 'Distress';
    label = 'Distress < 1.81';
  } else if (score <= 2.99) {
    zone = 'Grey';
    label = 'Grey 1.81–2.99';
  }

  return {
    score,
    zone,
    label,
    components: {
      x1WorkingCapitalToAssets: round(inputs.x1WorkingCapitalToAssets, 2),
      x2RetainedEarningsToAssets: round(inputs.x2RetainedEarningsToAssets, 2),
      x3EbitToAssets: round(inputs.x3EbitToAssets, 2),
      x4MarketCapToLiabilities: round(inputs.x4MarketCapToLiabilities, 2),
      x5SalesToAssets: round(inputs.x5SalesToAssets, 2),
    },
  };
}

/**
 * Cash Conversion & Corporate Governance Red-Flag Checker.
 */
export function computeCashGovernanceChecks(inputs: {
  cfoToEbitda3yPct: number;
  receivableDaysCurrent: number;
  receivableDaysPrior: number;
  contingentLiabilitiesPctNetWorth: number;
  promoterPledgePct: number;
}): CashGovernanceChecks {
  const receivableDaysDelta = round(inputs.receivableDaysCurrent - inputs.receivableDaysPrior, 1);
  return {
    cfoToEbitda3yPct: round(inputs.cfoToEbitda3yPct, 1),
    cfoFlagged: inputs.cfoToEbitda3yPct < 70,
    receivableDaysCurrent: round(inputs.receivableDaysCurrent, 1),
    receivableDaysPrior: round(inputs.receivableDaysPrior, 1),
    receivableDaysDelta,
    receivableFlagged: receivableDaysDelta > 15,
    contingentLiabilitiesPctNetWorth: round(inputs.contingentLiabilitiesPctNetWorth, 1),
    contingentFlagged: inputs.contingentLiabilitiesPctNetWorth > 20,
    promoterPledgePct: round(inputs.promoterPledgePct, 1),
    pledgeFlagged: inputs.promoterPledgePct > 15,
  };
}

/**
 * Banking-native Seed Profiles for the 4 seeded BFSI institutions.
 */
interface RawBfsiSeed {
  subType: BfsiSubType;
  nimPct: number;
  casaRatioPct: number | null;
  gnpaPct: number;
  nnpaPct: number;
  pcrPct: number;
  carPct: number;
  costToIncomePct: number;
  creditCostPct: number;
  roaPct: number;
  costOfEquityPct: number;
  sustainableRoePct: number;
  terminalGrowthPct: number;
  abvHaircutPct: number;
}

const BFSI_SEED_PROFILES: Record<string, RawBfsiSeed> = {
  ICICIBANK: {
    subType: 'Private Bank',
    nimPct: 4.32,
    casaRatioPct: 40.6,
    gnpaPct: 1.97,
    nnpaPct: 0.42,
    pcrPct: 78.5,
    carPct: 16.4,
    costToIncomePct: 38.6,
    creditCostPct: 0.42,
    roaPct: 2.36,
    costOfEquityPct: 12.2,
    sustainableRoePct: 18.6,
    terminalGrowthPct: 6.5,
    abvHaircutPct: 3.6,
  },
  HDFCBANK: {
    subType: 'Private Bank',
    nimPct: 3.48,
    casaRatioPct: 35.8,
    gnpaPct: 1.36,
    nnpaPct: 0.41,
    pcrPct: 70.2,
    carPct: 19.3,
    costToIncomePct: 40.4,
    creditCostPct: 0.46,
    roaPct: 1.92,
    costOfEquityPct: 11.8,
    sustainableRoePct: 16.8,
    terminalGrowthPct: 6.2,
    abvHaircutPct: 3.1,
  },
  SBIN: {
    subType: 'PSU Bank',
    nimPct: 3.28,
    casaRatioPct: 40.1,
    gnpaPct: 2.13,
    nnpaPct: 0.53,
    pcrPct: 75.6,
    carPct: 14.1,
    costToIncomePct: 48.2,
    creditCostPct: 0.38,
    roaPct: 1.12,
    costOfEquityPct: 12.6,
    sustainableRoePct: 16.4,
    terminalGrowthPct: 5.5,
    abvHaircutPct: 5.4,
  },
  BAJFINANCE: {
    subType: 'NBFC',
    nimPct: 9.84,
    casaRatioPct: null,
    gnpaPct: 1.06,
    nnpaPct: 0.46,
    pcrPct: 57.2,
    carPct: 21.7,
    costToIncomePct: 33.2,
    creditCostPct: 2.04,
    roaPct: 4.58,
    costOfEquityPct: 13.0,
    sustainableRoePct: 22.8,
    terminalGrowthPct: 7.5,
    abvHaircutPct: 4.2,
  },
};

function buildBfsiMetricsForStock(stock: StockRecord): BfsiBankingMetrics {
  const seed = BFSI_SEED_PROFILES[stock.ticker] ?? {
    subType: 'Private Bank' as BfsiSubType,
    nimPct: 3.85,
    casaRatioPct: 38.5,
    gnpaPct: 1.8,
    nnpaPct: 0.45,
    pcrPct: 74.0,
    carPct: 16.8,
    costToIncomePct: 41.2,
    creditCostPct: 0.52,
    roaPct: 1.85,
    costOfEquityPct: 12.2,
    sustainableRoePct: stock.roePct,
    terminalGrowthPct: 6.0,
    abvHaircutPct: 4.0,
  };

  const bvps = round(stock.cmp / Math.max(0.4, stock.pbRatio), 1);
  const abvps = round(bvps * (1 - seed.abvHaircutPct / 100), 1);
  const pAbv = round(stock.cmp / Math.max(1, abvps), 2);

  return {
    subType: seed.subType,
    nimPct: seed.nimPct,
    casaRatioPct: seed.casaRatioPct,
    gnpaPct: seed.gnpaPct,
    nnpaPct: seed.nnpaPct,
    pcrPct: seed.pcrPct,
    carPct: seed.carPct,
    costToIncomePct: seed.costToIncomePct,
    creditCostPct: seed.creditCostPct,
    roaPct: seed.roaPct,
    bookValuePerShare: bvps,
    adjustedBookValuePerShare: abvps,
    pAbv,
    peerMedianPAbv: pAbv, // finalized when peer set is available
    costOfEquityPct: seed.costOfEquityPct,
    sustainableRoePct: seed.sustainableRoePct,
    terminalGrowthPct: seed.terminalGrowthPct,
  };
}

function medianOf(nums: number[]): number {
  if (nums.length === 0) return 0;
  const sorted = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

/**
 * Polymorphic BFSI Valuation Anchor:
 * 1) P/B vs. RoE OLS Regression Fair Value blended with Justified Gordon P/B = (RoE - g)/(Ke - g)
 * 2) 5-Year Excess Return / Residual Income Intrinsic Value Model
 * 3) Peer P/ABV (Price to Adjusted Book Value) Comparison Matrix
 */
export function computeBfsiValuation(
  stock: StockRecord,
  metrics: BfsiBankingMetrics,
  allStocks: StockRecord[],
  overrides?: BfsiValuationOverrides
): BfsiValuationResult {
  const bfsiPeers = allStocks.filter((s) => isBfsiStock(s));
  const peerList = bfsiPeers.length > 0 ? bfsiPeers : [stock];

  const peerComparison: BfsiPeerComparisonRow[] = peerList
    .map((p) => {
      const pm = p.ticker === stock.ticker ? metrics : buildBfsiMetricsForStock(p);
      return {
        ticker: p.ticker,
        name: p.name,
        subType: pm.subType,
        cmp: p.cmp,
        pb: round(p.pbRatio, 2),
        pAbv: pm.pAbv,
        roePct: round(p.roePct, 1),
        roaPct: pm.roaPct,
        nimPct: pm.nimPct,
        gnpaPct: pm.gnpaPct,
        isSubject: p.ticker === stock.ticker,
      };
    })
    .sort((a, b) => b.pAbv - a.pAbv);

  const peerMedianPAbv = round(medianOf(peerComparison.map((r) => r.pAbv)), 2);

  // Ordinary Least Squares regression across BFSI peers: P/B = a + b * (RoE %)
  const n = peerComparison.length;
  const meanRoe = peerComparison.reduce((acc, p) => acc + p.roePct, 0) / Math.max(1, n);
  const meanPb = peerComparison.reduce((acc, p) => acc + p.pb, 0) / Math.max(1, n);
  let num = 0;
  let den = 0;
  for (const p of peerComparison) {
    num += (p.roePct - meanRoe) * (p.pb - meanPb);
    den += (p.roePct - meanRoe) * (p.roePct - meanRoe);
  }
  const regressionSlope = den > 0.01 ? clamp(num / den, 0.08, 0.65) : 0.22;
  const regressionIntercept = meanPb - regressionSlope * meanRoe;

  const sustainableRoePct = clamp(
    overrides?.sustainableRoePct ?? metrics.sustainableRoePct,
    8,
    32
  );
  const costOfEquityPct = clamp(overrides?.costOfEquityPct ?? metrics.costOfEquityPct, 9, 18);
  const terminalGrowthPct = clamp(
    overrides?.terminalGrowthPct ?? metrics.terminalGrowthPct,
    3,
    Math.min(9.5, costOfEquityPct - 1.5)
  );

  const roe = sustainableRoePct / 100;
  const ke = costOfEquityPct / 100;
  const g = terminalGrowthPct / 100;

  // Justified Gordon P/B = (RoE - g) / (Ke - g)
  const justifiedPb = round(clamp((roe - g) / Math.max(0.015, ke - g), 0.7, 8.5), 2);
  const rawRegressionPb = clamp(regressionIntercept + regressionSlope * sustainableRoePct, 0.8, 8.5);
  // Blend peer P/B-RoE regression (55%) with fundamental justified P/B (45%) for institutional stability
  const pbRoeRegressionFairPb = round(rawRegressionPb * 0.55 + justifiedPb * 0.45, 2);
  const pbRoeRegressionFairValue = round(pbRoeRegressionFairPb * metrics.bookValuePerShare, 0);
  const pbRoeUpsidePct = round(((pbRoeRegressionFairValue - stock.cmp) / stock.cmp) * 100, 1);

  // 5-Year Excess Return (Residual Income) Model
  // Equity book value compounds via retention ratio (~78% for Indian banks/NBFCs)
  const retentionRatio = metrics.subType === 'NBFC' ? 0.86 : 0.78;
  let bv = metrics.bookValuePerShare;
  let pvExplicit = 0;
  for (let yr = 1; yr <= 5; yr += 1) {
    const yrRoe = roe + (stock.roePct / 100 - roe) * Math.max(0, (5 - yr) / 5);
    const excessReturn = (yrRoe - ke) * bv;
    pvExplicit += excessReturn / Math.pow(1 + ke, yr);
    bv = bv * (1 + yrRoe * retentionRatio);
  }
  const terminalExcessReturn = (roe - ke) * bv * (1 + g);
  const terminalPv =
    (terminalExcessReturn / Math.max(0.015, ke - g)) / Math.pow(1 + ke, 5);

  const excessReturnFairValue = round(
    Math.max(metrics.adjustedBookValuePerShare * 0.65, metrics.bookValuePerShare + pvExplicit + terminalPv),
    0
  );
  const excessReturnUpsidePct = round(((excessReturnFairValue - stock.cmp) / stock.cmp) * 100, 1);
  const pAbvPremiumDiscountPct = round(
    ((metrics.pAbv - peerMedianPAbv) / Math.max(0.1, peerMedianPAbv)) * 100,
    1
  );

  return {
    regressionSlope: round(regressionSlope, 3),
    regressionIntercept: round(regressionIntercept, 2),
    pbRoeRegressionFairPb,
    pbRoeRegressionFairValue,
    pbRoeUpsidePct,
    justifiedPb,
    excessReturnFairValue,
    excessReturnUpsidePct,
    pvExplicitExcessReturnPerShare: round(pvExplicit, 1),
    pvTerminalExcessReturnPerShare: round(terminalPv, 1),
    currentPb: round(stock.pbRatio, 2),
    currentPAbv: metrics.pAbv,
    peerMedianPAbv,
    pAbvPremiumDiscountPct,
    costOfEquityPct: round(costOfEquityPct, 1),
    sustainableRoePct: round(sustainableRoePct, 1),
    terminalGrowthPct: round(terminalGrowthPct, 1),
    peerComparison,
  };
}

/**
 * Generates deterministic 60-month (5-Year) historical Forward P/E and Price-to-Book series
 * ending at the stock's current live fwdPe and pbRatio.
 */
export function generateValuationBands60m(
  stock: Pick<StockRecord, 'ticker' | 'sector' | 'fwdPe' | 'pbRatio' | 'change6mPct' | 'vGrade'>
): ValuationBandPoint[] {
  const hash = tickerHash(stock.ticker);
  const months: ValuationBandPoint[] = [];

  // Calibrate historical anchor bias so V-grade A/B stocks sit below median and F/D sit near/above +1SD
  const peBias =
    stock.vGrade === 'A'
      ? 1.15
      : stock.vGrade === 'B'
      ? 1.07
      : stock.vGrade === 'C'
      ? 1.0
      : stock.vGrade === 'D'
      ? 0.92
      : 0.85;
  const pbBias =
    stock.vGrade === 'A'
      ? 1.13
      : stock.vGrade === 'B'
      ? 1.06
      : stock.vGrade === 'C'
      ? 1.0
      : stock.vGrade === 'D'
      ? 0.93
      : 0.87;

  const basePe = Math.max(5, stock.fwdPe * peBias);
  const basePb = Math.max(0.7, stock.pbRatio * pbBias);
  const peVol = stock.sector === 'Metals' ? 0.16 : stock.sector === 'IT' ? 0.12 : 0.11;
  const pbVol = stock.sector === 'BFSI' ? 0.13 : 0.12;
  const phase = (hash % 360) * (Math.PI / 180);

  const monthNames = [
    'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
    'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
  ];

  // End at Nov 2026 -> 60 months from Dec 2021 to Nov 2026
  const endYear = 2026;
  const endMonthIdx = 10; // Nov (0-indexed)

  for (let i = 0; i < 60; i += 1) {
    const monthsBack = 59 - i;
    const totalMonths = endYear * 12 + endMonthIdx - monthsBack;
    const yr = Math.floor(totalMonths / 12);
    const moIdx = ((totalMonths % 12) + 12) % 12;
    const label = `${monthNames[moIdx]} ${String(yr).slice(2)}`;
    const dateIso = `${yr}-${String(moIdx + 1).padStart(2, '0')}-25`;

    if (i === 59) {
      months.push({
        month: label,
        dateIso,
        pe: round(stock.fwdPe, 2),
        pb: round(stock.pbRatio, 2),
      });
      continue;
    }

    const wave1 = Math.sin((i / 60) * Math.PI * 3.4 + phase);
    const wave2 = Math.cos((i / 60) * Math.PI * 7.2 + phase * 0.7) * 0.45;
    const cycle = (wave1 + wave2) / 1.45;
    // Smoothly converge final 6 months toward live spot multiple
    const convergeWeight = i >= 53 ? (i - 52) / 7 : 0;

    const rawPe = basePe * (1 + cycle * peVol);
    const rawPb = basePb * (1 + cycle * pbVol * 0.92);

    const pe = round(
      Math.max(4, rawPe * (1 - convergeWeight) + stock.fwdPe * convergeWeight),
      2
    );
    const pb = round(
      Math.max(0.5, rawPb * (1 - convergeWeight) + stock.pbRatio * convergeWeight),
      2
    );

    months.push({ month: label, dateIso, pe, pb });
  }

  return months;
}

/**
 * Computes exact 5-Year Median, Mean, Standard Deviation, ±1σ, ±2σ, Z-Score & Current Regime.
 */
export function computeValuationBandStats(
  points: ValuationBandPoint[],
  metric: 'PE' | 'PB'
): ValuationBandStats {
  const vals = points.map((p) => (metric === 'PE' ? p.pe : p.pb)).filter((v) => Number.isFinite(v));
  if (vals.length === 0) {
    return {
      metric,
      current: 0,
      median: 0,
      mean: 0,
      sd: 0,
      plus1Sd: 0,
      plus2Sd: 0,
      minus1Sd: 0,
      minus2Sd: 0,
      zScore: 0,
      regime: 'Fair Zone',
    };
  }

  const current = vals[vals.length - 1];
  const median = medianOf(vals);
  const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
  const variance = vals.reduce((acc, v) => acc + (v - mean) * (v - mean), 0) / vals.length;
  const sd = Math.max(0.05, Math.sqrt(variance));

  const plus1Sd = round(median + sd, 2);
  const plus2Sd = round(median + 2 * sd, 2);
  const minus1Sd = round(Math.max(0.3, median - sd), 2);
  const minus2Sd = round(Math.max(0.2, median - 2 * sd), 2);
  const zScore = round((current - median) / sd, 2);

  let regime: ValuationBandRegime = 'Fair Zone';
  if (current < median - sd) {
    regime = 'Deep Discount < -1σ';
  } else if (current > median + sd) {
    regime = 'Expensive > +1σ';
  }

  return {
    metric,
    current: round(current, 2),
    median: round(median, 2),
    mean: round(mean, 2),
    sd: round(sd, 2),
    plus1Sd,
    plus2Sd,
    minus1Sd,
    minus2Sd,
    zScore,
    regime,
  };
}

/**
 * Generates realistic 4-Quarter Shareholding Pattern & Institutional Ownership Shift.
 */
export function buildShareholding4Q(stock: StockRecord): Shareholding4QSummary {
  const h = tickerHash(stock.ticker);
  const curProm = round(stock.promoterHoldingPct, 2);
  const curPledge = round(stock.promoterPledgePct, 2);
  const curFii = round(stock.fiiHoldingPct, 2);
  const curDii = round(stock.diiHoldingPct, 2);
  const curMf = round(Math.min(curDii, stock.mfHoldingPct), 2);

  // Calibrate realistic institutional flows per ticker archetype
  const isDilutingPromoter = stock.ticker === 'HINDZINC' || stock.ticker === 'VEDL';
  const isFiiSelling =
    stock.ticker === 'TATAMOTORS' ||
    stock.ticker === 'HINDUNILVR' ||
    stock.ticker === 'WIPRO' ||
    stock.ticker === 'BAJFINANCE';
  const isStrongInstAccum =
    stock.ticker === 'ICICIBANK' ||
    stock.ticker === 'HINDALCO' ||
    stock.ticker === 'NATIONALUM' ||
    stock.ticker === 'PERSISTENT' ||
    stock.ticker === 'HCLTECH' ||
    stock.ticker === 'M&M';

  const promStep = isDilutingPromoter ? -0.85 : curProm === 0 ? 0 : ((h % 3) - 1) * 0.05;
  const pledgeStep =
    stock.ticker === 'HINDZINC' ? -1.4 : stock.ticker === 'VEDL' ? 0.0 : curPledge > 0 ? -0.3 : 0;
  const fiiStep = isFiiSelling ? -0.65 : isStrongInstAccum ? 0.42 : ((h % 5) - 2) * 0.14;
  const diiStep = isStrongInstAccum ? 0.54 : isFiiSelling ? 0.48 : 0.24;

  const quarterLabels = ['Q3 FY26', 'Q4 FY26', 'Q1 FY27', 'Q2 FY27'];
  const quartersList: ShareholdingQuarterRecord[] = [];

  for (let idx = 0; idx < 4; idx += 1) {
    const stepsBack = 3 - idx;
    const promoterPct = round(clamp(curProm - promStep * stepsBack, 0, 75), 2);
    const promoterPledgePct = round(clamp(curPledge - pledgeStep * stepsBack, 0, 100), 2);
    const fiiPct = round(clamp(curFii - fiiStep * stepsBack, 2, 60), 2);
    const diiPct = round(clamp(curDii - diiStep * stepsBack, 3, 55), 2);
    const mfShareOfDii = curDii > 0 ? curMf / curDii : 0.6;
    const mfPct = round(diiPct * mfShareOfDii, 2);
    const insuranceOtherDiiPct = round(Math.max(0, diiPct - mfPct), 2);
    const publicPct = round(Math.max(1.5, 100 - promoterPct - fiiPct - diiPct), 2);

    quartersList.push({
      quarter: quarterLabels[idx],
      promoterPct,
      promoterPledgePct,
      fiiPct,
      diiPct,
      mfPct,
      insuranceOtherDiiPct,
      publicPct,
    });
  }

  const quarters = quartersList as [
    ShareholdingQuarterRecord,
    ShareholdingQuarterRecord,
    ShareholdingQuarterRecord,
    ShareholdingQuarterRecord,
  ];
  const prevQ = quarters[2];
  const latestQ = quarters[3];

  const promoterQoqDelta = round(latestQ.promoterPct - prevQ.promoterPct, 2);
  const pledgeQoqDelta = round(latestQ.promoterPledgePct - prevQ.promoterPledgePct, 2);
  const fiiQoqDelta = round(latestQ.fiiPct - prevQ.fiiPct, 2);
  const diiQoqDelta = round(latestQ.diiPct - prevQ.diiPct, 2);
  const publicQoqDelta = round(latestQ.publicPct - prevQ.publicPct, 2);

  let signal: Shareholding4QSummary['signal'] = 'STABLE OWNERSHIP';
  let signalNote = 'Balanced promoter, FII, and domestic institutional register across the past 4 quarters.';

  if (promoterQoqDelta <= -0.4) {
    signal = 'PROMOTER DILUTION';
    signalNote = `Promoter stake trimmed ${Math.abs(promoterQoqDelta).toFixed(2)}% QoQ (${(latestQ.promoterPct - quarters[0].promoterPct).toFixed(2)}% over 4Q); watch OFS supply overhang.`;
  } else if (fiiQoqDelta + diiQoqDelta >= 0.6) {
    signal = 'INSTITUTIONAL ACCUMULATION';
    signalNote = `Combined FII + DII ownership expanded +${(fiiQoqDelta + diiQoqDelta).toFixed(2)}% QoQ as mutual funds and global desks absorbed retail float.`;
  } else if (fiiQoqDelta <= -0.45) {
    signal = 'FII DISTRIBUTION';
    signalNote = `FII stake eased ${Math.abs(fiiQoqDelta).toFixed(2)}% QoQ while domestic DIIs stepped in (+${diiQoqDelta.toFixed(2)}% QoQ) to cushion supply.`;
  }

  return {
    quarters,
    promoterQoqDelta,
    pledgeQoqDelta,
    fiiQoqDelta,
    diiQoqDelta,
    publicQoqDelta,
    signal,
    signalNote,
  };
}

/**
 * Ticker-calibrated non-BFSI forensic profiles so every seeded company has realistic,
 * institutionally grounded Beneish / Piotroski / Altman / Cash Conversion & Governance numbers.
 */
interface NonBfsiForensicOverride {
  beneish: BeneishInputs;
  piotroski: PiotroskiInputs;
  altman: AltmanInputs;
  cfoToEbitda3yPct: number;
  receivableDaysCurrent: number;
  receivableDaysPrior: number;
  contingentLiabilitiesPctNetWorth: number;
}

const NON_BFSI_FORENSIC_OVERRIDES: Record<string, Partial<NonBfsiForensicOverride>> = {
  // High-risk forensic watchlist stock: Beneish HIGH RISK (> -1.78), Altman Grey/Distress, Pledge 99.9%
  VEDL: {
    beneish: {
      dsri: 1.38,
      gmi: 1.18,
      aqi: 1.24,
      sgi: 1.14,
      depi: 1.09,
      sgai: 0.96,
      tata: 0.088,
      lvgi: 1.22,
    },
    altman: {
      x1WorkingCapitalToAssets: -0.04,
      x2RetainedEarningsToAssets: 0.14,
      x3EbitToAssets: 0.11,
      x4MarketCapToLiabilities: 1.45,
      x5SalesToAssets: 0.68,
    },
    cfoToEbitda3yPct: 68.4,
    receivableDaysCurrent: 46,
    receivableDaysPrior: 32,
    contingentLiabilitiesPctNetWorth: 28.4,
  },
  // Grey Zone Beneish + Receivable Days Jump + Low CFO/EBITDA conversion watch
  TATAMOTORS: {
    beneish: {
      dsri: 1.26,
      gmi: 1.09,
      aqi: 1.12,
      sgi: 1.15,
      depi: 1.06,
      sgai: 1.02,
      tata: 0.042,
      lvgi: 0.94,
    },
    altman: {
      x1WorkingCapitalToAssets: 0.06,
      x2RetainedEarningsToAssets: 0.21,
      x3EbitToAssets: 0.12,
      x4MarketCapToLiabilities: 1.85,
      x5SalesToAssets: 1.18,
    },
    cfoToEbitda3yPct: 67.2,
    receivableDaysCurrent: 48,
    receivableDaysPrior: 30,
    contingentLiabilitiesPctNetWorth: 18.6,
  },
  // High Promoter Pledge (> 15%), otherwise strong cash conversion & clean accruals
  HINDZINC: {
    beneish: {
      dsri: 0.98,
      gmi: 0.96,
      aqi: 1.01,
      sgi: 1.09,
      depi: 0.99,
      sgai: 0.98,
      tata: -0.018,
      lvgi: 1.04,
    },
    cfoToEbitda3yPct: 91.2,
    receivableDaysCurrent: 12,
    receivableDaysPrior: 11,
    contingentLiabilitiesPctNetWorth: 22.8,
  },
  // Grey Zone IT turnaround watch: receivable days expansion & margin pressure
  TECHM: {
    beneish: {
      dsri: 1.24,
      gmi: 1.13,
      aqi: 1.08,
      sgi: 1.04,
      depi: 1.04,
      sgai: 1.06,
      tata: 0.036,
      lvgi: 1.02,
    },
    cfoToEbitda3yPct: 76.5,
    receivableDaysCurrent: 89,
    receivableDaysPrior: 72,
    contingentLiabilitiesPctNetWorth: 11.4,
  },
  // Clean blue-chip benchmarks
  TCS: {
    beneish: {
      dsri: 0.97,
      gmi: 0.98,
      aqi: 0.99,
      sgi: 1.08,
      depi: 1.0,
      sgai: 0.97,
      tata: -0.028,
      lvgi: 0.98,
    },
    cfoToEbitda3yPct: 96.4,
    receivableDaysCurrent: 64,
    receivableDaysPrior: 66,
    contingentLiabilitiesPctNetWorth: 4.8,
  },
  INFY: {
    beneish: {
      dsri: 0.99,
      gmi: 0.99,
      aqi: 0.98,
      sgi: 1.07,
      depi: 1.01,
      sgai: 0.98,
      tata: -0.022,
      lvgi: 0.96,
    },
    cfoToEbitda3yPct: 94.8,
    receivableDaysCurrent: 67,
    receivableDaysPrior: 68,
    contingentLiabilitiesPctNetWorth: 5.2,
  },
  WIPRO: {
    beneish: {
      dsri: 1.08,
      gmi: 1.05,
      aqi: 1.04,
      sgi: 1.01,
      depi: 1.02,
      sgai: 1.04,
      tata: 0.008,
      lvgi: 1.01,
    },
    cfoToEbitda3yPct: 88.2,
    receivableDaysCurrent: 76,
    receivableDaysPrior: 69,
    contingentLiabilitiesPctNetWorth: 7.4,
  },
};

function buildDefaultNonBfsiInputs(stock: StockRecord): NonBfsiForensicOverride {
  const h = tickerHash(stock.ticker);
  const override = NON_BFSI_FORENSIC_OVERRIDES[stock.ticker];
  const isStrong = stock.vgmGrade === 'A' || stock.vgmGrade === 'B';
  const isWeak = stock.vgmGrade === 'D' || stock.vgmGrade === 'F';

  const baseBeneish: BeneishInputs = override?.beneish ?? {
    dsri: round(isWeak ? 1.06 : 0.96 + (h % 8) * 0.01, 3),
    gmi: round(isWeak ? 1.04 : 0.97 + (h % 6) * 0.01, 3),
    aqi: round(0.98 + (h % 7) * 0.01, 3),
    sgi: round(1 + Math.max(0.02, stock.revGrowthPct / 100), 3),
    depi: round(0.98 + (h % 5) * 0.01, 3),
    sgai: round(0.97 + (h % 6) * 0.01, 3),
    tata: round(isStrong ? -0.024 + (h % 4) * 0.004 : -0.006 + (h % 5) * 0.004, 3),
    lvgi: round(isStrong ? 0.95 : 1.01, 3),
  };

  const estPatCr = Math.max(400, stock.marketCapCr / Math.max(8, stock.trailingPe));
  const cfoToEbitda3yPct =
    override?.cfoToEbitda3yPct ??
    round(
      stock.sector === 'IT' || stock.sector === 'FMCG'
        ? 89 + (h % 9)
        : stock.sector === 'Pharma'
        ? 82 + (h % 10)
        : 76 + (h % 14),
      1
    );
  const estCfoCr = estPatCr * (cfoToEbitda3yPct >= 80 ? 1.18 : cfoToEbitda3yPct >= 70 ? 1.04 : 0.86);
  const roaPct = round(clamp(stock.rocePct * 0.54, 4.5, 34), 1);
  const priorRoaPct = round(roaPct - (isStrong ? 0.8 : isWeak ? -0.6 : 0.2), 1);

  const basePiotroski: PiotroskiInputs = override?.piotroski ?? {
    roaPct,
    cfoCr: estCfoCr,
    priorRoaPct,
    patCr: estPatCr,
    leverageCurrent: isWeak ? 0.24 : 0.09,
    leveragePrior: isWeak ? 0.21 : 0.12,
    currentRatioCurrent: isStrong ? 2.18 : 1.54,
    currentRatioPrior: isStrong ? 1.98 : 1.62,
    sharesIssuedYoY: stock.ticker === 'VEDL' || stock.ticker === 'TATAMOTORS',
    grossMarginCurrentPct: round(stock.opmPct + 14.5, 1),
    grossMarginPriorPct: round(stock.opmPct + (isStrong ? 13.4 : 15.1), 1),
    assetTurnoverCurrent: round(stock.sector === 'FMCG' ? 1.48 : stock.sector === 'IT' ? 1.32 : 0.96, 2),
    assetTurnoverPrior: round(
      (stock.sector === 'FMCG' ? 1.48 : stock.sector === 'IT' ? 1.32 : 0.96) -
        (isStrong ? 0.06 : -0.04),
      2
    ),
  };

  const baseAltman: AltmanInputs = override?.altman ?? {
    x1WorkingCapitalToAssets: stock.sector === 'IT' ? 0.34 : stock.sector === 'FMCG' ? 0.22 : 0.16,
    x2RetainedEarningsToAssets: isStrong ? 0.44 : 0.28,
    x3EbitToAssets: round(clamp(stock.rocePct / 100 * 0.65, 0.08, 0.42), 2),
    x4MarketCapToLiabilities:
      stock.sector === 'IT' || stock.sector === 'FMCG'
        ? 7.2
        : stock.sector === 'Metals'
        ? 2.6
        : 4.1,
    x5SalesToAssets: stock.sector === 'FMCG' ? 1.45 : stock.sector === 'Auto' ? 1.24 : 0.95,
  };

  const receivableDaysPrior =
    override?.receivableDaysPrior ??
    (stock.sector === 'IT' ? 66 : stock.sector === 'Pharma' ? 74 : stock.sector === 'FMCG' ? 22 : 34);
  const receivableDaysCurrent =
    override?.receivableDaysCurrent ??
    receivableDaysPrior + (isWeak ? 6 : -2);

  const contingentLiabilitiesPctNetWorth =
    override?.contingentLiabilitiesPctNetWorth ??
    round(stock.sector === 'Metals' ? 12.4 + (h % 6) : 4.2 + (h % 7), 1);

  return {
    beneish: baseBeneish,
    piotroski: basePiotroski,
    altman: baseAltman,
    cfoToEbitda3yPct,
    receivableDaysCurrent,
    receivableDaysPrior,
    contingentLiabilitiesPctNetWorth,
  };
}

/**
 * Builds the complete deterministic institutional forensic, BFSI polymorphic,
 * 5Y valuation band, and 4Q shareholding profile for any stock.
 */
export function buildStockForensicProfile(
  stock: StockRecord,
  allStocks: StockRecord[]
): StockForensicProfile {
  const bfsi = isBfsiStock(stock);
  const valuationBands60m = generateValuationBands60m(stock);
  const peBandStats = computeValuationBandStats(valuationBands60m, 'PE');
  const pbBandStats = computeValuationBandStats(valuationBands60m, 'PB');
  const shareholding4q = buildShareholding4Q(stock);
  const activeRedFlags: StockForensicRedFlag[] = [];

  if (bfsi) {
    const bfsiMetrics = buildBfsiMetricsForStock(stock);
    const bfsiValuation = computeBfsiValuation(stock, bfsiMetrics, allStocks);
    bfsiMetrics.peerMedianPAbv = bfsiValuation.peerMedianPAbv;

    const cashGovernance = computeCashGovernanceChecks({
      cfoToEbitda3yPct: 100, // N/A for banks; never triggers non-BFSI CFO/EBITDA flag
      receivableDaysCurrent: 0,
      receivableDaysPrior: 0,
      contingentLiabilitiesPctNetWorth: 8.5,
      promoterPledgePct: stock.promoterPledgePct,
    });

    if (bfsiMetrics.creditCostPct >= 1.8) {
      activeRedFlags.push({
        code: 'BFSI_CREDIT_COST_WATCH',
        label: `Credit Cost ${bfsiMetrics.creditCostPct.toFixed(2)}%`,
        severity: 'WARNING',
        metricValue: `${bfsiMetrics.creditCostPct.toFixed(2)}%`,
        detail: `Annualized credit cost (${bfsiMetrics.creditCostPct.toFixed(2)}%) tracking upper bound of NBFC guidance with PCR at ${bfsiMetrics.pcrPct.toFixed(1)}%.`,
      });
    }
    if (cashGovernance.pledgeFlagged) {
      activeRedFlags.push({
        code: 'HIGH_PROMOTER_PLEDGE',
        label: `Pledge ${cashGovernance.promoterPledgePct.toFixed(1)}%`,
        severity: 'CRITICAL',
        metricValue: `${cashGovernance.promoterPledgePct.toFixed(1)}%`,
        detail: `Promoter pledge (${cashGovernance.promoterPledgePct.toFixed(1)}%) breaches institutional 15% governance threshold.`,
      });
    }

    return {
      isBfsi: true,
      beneish: null,
      piotroski: null,
      altman: null,
      cashGovernance,
      bfsiMetrics,
      bfsiValuation,
      valuationBands60m,
      peBandStats,
      pbBandStats,
      shareholding4q,
      activeRedFlags,
      isEstimatedFallback: true,
    };
  }

  const inputs = buildDefaultNonBfsiInputs(stock);
  const beneish = computeBeneishMScore(inputs.beneish);
  const piotroski = computePiotroskiFScore(inputs.piotroski);
  const altman = computeAltmanZScore(inputs.altman);
  const cashGovernance = computeCashGovernanceChecks({
    cfoToEbitda3yPct: inputs.cfoToEbitda3yPct,
    receivableDaysCurrent: inputs.receivableDaysCurrent,
    receivableDaysPrior: inputs.receivableDaysPrior,
    contingentLiabilitiesPctNetWorth: inputs.contingentLiabilitiesPctNetWorth,
    promoterPledgePct: stock.promoterPledgePct,
  });

  if (beneish.zone === 'HIGH RISK') {
    activeRedFlags.push({
      code: 'BENEISH_HIGH_RISK',
      label: `M-Score ${beneish.score.toFixed(2)} (HIGH RISK)`,
      severity: 'CRITICAL',
      metricValue: beneish.score.toFixed(2),
      detail: `Beneish M-Score (${beneish.score.toFixed(2)}) breaches -1.78 manipulation threshold with ${beneish.flaggedCount} elevated accrual/receivable variables.`,
    });
  } else if (beneish.zone === 'GREY ZONE') {
    activeRedFlags.push({
      code: 'BENEISH_GREY_ZONE',
      label: `M-Score ${beneish.score.toFixed(2)} (GREY)`,
      severity: 'WARNING',
      metricValue: beneish.score.toFixed(2),
      detail: `Beneish M-Score (${beneish.score.toFixed(2)}) sits in -2.22 to -1.78 Grey Zone; monitor receivables and accrual conversion.`,
    });
  }

  if (altman.zone === 'Distress') {
    activeRedFlags.push({
      code: 'ALTMAN_DISTRESS',
      label: `Altman Z ${altman.score.toFixed(2)} (DISTRESS)`,
      severity: 'CRITICAL',
      metricValue: altman.score.toFixed(2),
      detail: `Altman Z-Score (${altman.score.toFixed(2)}) below 1.81 distress threshold; monitor refinancing & leverage cushion.`,
    });
  }

  if (cashGovernance.cfoFlagged) {
    activeRedFlags.push({
      code: 'LOW_CFO_CONVERSION',
      label: `CFO/EBITDA ${cashGovernance.cfoToEbitda3yPct.toFixed(1)}%`,
      severity: 'CRITICAL',
      metricValue: `${cashGovernance.cfoToEbitda3yPct.toFixed(1)}%`,
      detail: `3Y Cumulative CFO/EBITDA conversion (${cashGovernance.cfoToEbitda3yPct.toFixed(1)}%) below 70% institutional quality floor.`,
    });
  }

  if (cashGovernance.receivableFlagged) {
    activeRedFlags.push({
      code: 'RECEIVABLE_DAYS_JUMP',
      label: `Receivables +${cashGovernance.receivableDaysDelta.toFixed(0)}d YoY`,
      severity: 'WARNING',
      metricValue: `+${cashGovernance.receivableDaysDelta.toFixed(0)}d`,
      detail: `Receivable days jumped from ${cashGovernance.receivableDaysPrior}d to ${cashGovernance.receivableDaysCurrent}d (+${cashGovernance.receivableDaysDelta.toFixed(0)}d YoY > +15d watch limit).`,
    });
  }

  if (cashGovernance.contingentFlagged) {
    activeRedFlags.push({
      code: 'HIGH_CONTINGENT_LIAB',
      label: `Contingent Liab ${cashGovernance.contingentLiabilitiesPctNetWorth.toFixed(1)}% NW`,
      severity: 'WARNING',
      metricValue: `${cashGovernance.contingentLiabilitiesPctNetWorth.toFixed(1)}%`,
      detail: `Off-balance-sheet contingent liabilities represent ${cashGovernance.contingentLiabilitiesPctNetWorth.toFixed(1)}% of Net Worth (>20% audit watch).`,
    });
  }

  if (cashGovernance.pledgeFlagged) {
    activeRedFlags.push({
      code: 'HIGH_PROMOTER_PLEDGE',
      label: `Pledge ${cashGovernance.promoterPledgePct.toFixed(1)}%`,
      severity: 'CRITICAL',
      metricValue: `${cashGovernance.promoterPledgePct.toFixed(1)}%`,
      detail: `Promoter pledge at ${cashGovernance.promoterPledgePct.toFixed(1)}% exceeds institutional 15% governance cap.`,
    });
  }

  const existingReal = stock.forensicProfile;
  const hasRealStatements = Boolean(
    stock.statementFundamentals && stock.statementFundamentals.annualPeriodsCount >= 2
  );

  return {
    isBfsi: false,
    beneish: hasRealStatements && existingReal?.beneish ? existingReal.beneish : beneish,
    piotroski: hasRealStatements && existingReal?.piotroski ? existingReal.piotroski : piotroski,
    altman: hasRealStatements && existingReal?.altman ? existingReal.altman : altman,
    cashGovernance:
      hasRealStatements && existingReal?.cashGovernance
        ? existingReal.cashGovernance
        : cashGovernance,
    bfsiMetrics: null,
    bfsiValuation: null,
    valuationBands60m,
    peBandStats,
    pbBandStats,
    shareholding4q,
    activeRedFlags,
    isEstimatedFallback: !hasRealStatements,
  };
}

/**
 * Attaches deterministic forensic, BFSI polymorphic, 5Y band, and 4Q shareholding profiles
 * across the full stock universe and syncs stock.forensicFlags labels for legacy callers.
 */
export function attachForensicProfiles(stocks: StockRecord[]): StockRecord[] {
  return stocks.map((stock) => {
    const profile = buildStockForensicProfile(stock, stocks);
    const mergedFlags = Array.from(
      new Set([
        ...profile.activeRedFlags.map((f) => f.label),
        ...stock.forensicFlags,
      ])
    );
    return {
      ...stock,
      forensicFlags: mergedFlags,
      forensicProfile: profile,
    };
  });
}

/**
 * Synthesizes high-signal Forensic Desk Alerts from the deterministic forensic engine
 * so Morning Desk Briefing surfaces Beneish HIGH RISK, CFO/EBITDA < 70%, Receivable jumps & Pledges.
 */
export function buildForensicDeskAlerts(
  stocks: StockRecord[],
  existingAlerts: DeskAlert[]
): DeskAlert[] {
  const existingKeys = new Set(
    existingAlerts.map((a) => `${a.ticker}:${a.category}:${a.trigger.slice(0, 14).toLowerCase()}`)
  );
  const generated: DeskAlert[] = [];

  for (const s of stocks) {
    const profile = s.forensicProfile;
    if (!profile || profile.activeRedFlags.length === 0) continue;

    // Pick highest-severity forensic flag for briefing feed (prioritize Beneish, CFO, Receivables)
    const prioritized = [...profile.activeRedFlags].sort((a, b) => {
      const rank = (code: StockForensicRedFlag['code']): number => {
        if (code === 'BENEISH_HIGH_RISK') return 0;
        if (code === 'LOW_CFO_CONVERSION') return 1;
        if (code === 'RECEIVABLE_DAYS_JUMP') return 2;
        if (code === 'ALTMAN_DISTRESS') return 3;
        if (code === 'HIGH_PROMOTER_PLEDGE') return 4;
        return 5;
      };
      return rank(a.code) - rank(b.code);
    });

    const topFlag = prioritized[0];
    if (!topFlag) continue;
    // Skip duplicate promoter pledge alerts if already explicitly present for VEDL/HINDZINC
    const alreadyHasForensicForTicker = existingAlerts.some(
      (a) => a.ticker === s.ticker && a.category === 'FORENSIC' && topFlag.code === 'HIGH_PROMOTER_PLEDGE'
    );
    if (alreadyHasForensicForTicker) continue;

    const key = `${s.ticker}:FORENSIC:${topFlag.label.slice(0, 14).toLowerCase()}`;
    if (existingKeys.has(key)) continue;
    existingKeys.add(key);

    if (
      topFlag.code === 'BENEISH_HIGH_RISK' ||
      topFlag.code === 'LOW_CFO_CONVERSION' ||
      topFlag.code === 'RECEIVABLE_DAYS_JUMP'
    ) {
      generated.push({
        id: `alert_forensic_${s.ticker.toLowerCase()}_${topFlag.code.toLowerCase()}`,
        ticker: s.ticker,
        companyName: s.name,
        sector: s.sector ?? 'Unclassified',
        severity: topFlag.severity,
        category: 'FORENSIC',
        trigger: topFlag.label,
        detail: topFlag.detail,
        detectedAt: 'Today, 09:20 IST',
      });
    }
  }

  // Place new high-conviction forensic alerts right at top alongside existing desk alerts
  return [...generated, ...existingAlerts].slice(0, 8);
}
