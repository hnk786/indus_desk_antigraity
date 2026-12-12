import type {
  DcfAssumptions,
  DcfBaseFundamentals,
  DcfScenarioOutput,
  DcfSensitivityMatrix,
  FcfProjectionYear,
  ReverseDcfResult,
  ReverseDcfVerdict,
  SectorName,
  ValuationWorkbenchResult,
} from "../../src/types/market.ts";

export interface StockDcfSeedInput {
  ticker: string;
  sector: string | null;
  cmp: number;
  marketCapCr: number;
  trailingPe: number;
  fwdPe: number;
  evEbitda: number;
  opmPct: number;
  revenueCagr3yPct: number;
  revenueCagr5yPct: number;
  patCagr3yPct: number;
  roePct: number;
  vgmScore: number;
  statementFundamentals?: {
    ttmRevenueCr?: number | null;
    ttmEbitdaCr?: number | null;
    ttmFcfCr?: number | null;
    netDebtCr?: number | null;
  };
}

export interface DcfSeedOverrides {
  historical5yFcfCagrPct?: number;
  netDebtToMcapRatio?: number;
  fcfToEbitdaConversionPct?: number;
  waccPct?: number;
  terminalGrowthPct?: number;
  revenueCagr5yPct?: number;
  targetEbitdaMarginPct?: number;
  exitEvEbitdaMultiple?: number;
}

function round1(val: number): number {
  return Math.round(val * 10) / 10;
}

function round2(val: number): number {
  return Math.round(val * 100) / 100;
}

function clamp(val: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, val));
}

const FORECAST_FY_LABELS = ['FY26E', 'FY27E', 'FY28E', 'FY29E', 'FY30E'] as const;

/**
 * Derives realistic institutional DCF base fundamentals (Revenue, EBITDA margin,
 * normalized FCF, Net Debt, Share Count, and default DCF assumptions) from each
 * Nifty 500 stock's financial multiples and sector economics.
 */
export function deriveBaseDcfFundamentals(
  stock: StockDcfSeedInput,
  overrides?: DcfSeedOverrides
): DcfBaseFundamentals {
  const sharesCr = Math.max(0.5, round2(stock.marketCapCr / Math.max(1, stock.cmp)));

  const defaultNetDebtRatio =
    overrides?.netDebtToMcapRatio ??
    (stock.sector === 'IT'
      ? -0.07
      : stock.sector === 'FMCG'
      ? -0.04
      : stock.sector === 'Pharma'
      ? -0.03
      : stock.sector === 'Metals'
      ? 0.24
      : stock.sector === 'Auto'
      ? 0.06
      : 0.08);

  const sf = stock.statementFundamentals;
  const hasAuditedStatements = Boolean(
    sf &&
      typeof sf.ttmRevenueCr === 'number' &&
      sf.ttmRevenueCr > 0 &&
      typeof sf.netDebtCr === 'number'
  );

  const netDebtCr =
    hasAuditedStatements && typeof sf?.netDebtCr === 'number'
      ? Math.round(sf.netDebtCr)
      : Math.round(stock.marketCapCr * defaultNetDebtRatio);
  const enterpriseValueCr = Math.max(stock.marketCapCr * 0.7, stock.marketCapCr + netDebtCr);
  const safeEvEbitda = Math.max(4.5, stock.evEbitda);
  const baseEbitdaCr =
    hasAuditedStatements && typeof sf?.ttmEbitdaCr === 'number' && sf.ttmEbitdaCr > 0
      ? sf.ttmEbitdaCr
      : enterpriseValueCr / safeEvEbitda;
  const baseEbitdaMarginPct = round1(clamp(stock.opmPct, 8, 60));
  const baseRevenueCr =
    hasAuditedStatements && typeof sf?.ttmRevenueCr === 'number' && sf.ttmRevenueCr > 0
      ? Math.round(sf.ttmRevenueCr)
      : Math.round(baseEbitdaCr / (baseEbitdaMarginPct / 100));

  const derivedConversion =
    hasAuditedStatements &&
    typeof sf?.ttmFcfCr === 'number' &&
    sf.ttmFcfCr > 0 &&
    baseEbitdaCr > 0
      ? round1(clamp((sf.ttmFcfCr / baseEbitdaCr) * 100, 15, 95))
      : null;

  const fcfToEbitdaConversionPct = round1(
    overrides?.fcfToEbitdaConversionPct ??
      derivedConversion ??
      (stock.sector === 'IT'
        ? 68
        : stock.sector === 'FMCG'
        ? 68
        : stock.sector === 'Pharma'
        ? 54
        : stock.sector === 'BFSI'
        ? 46
        : stock.sector === 'Auto'
        ? 38
        : 33)
  );

  const baseFcfCr =
    hasAuditedStatements && typeof sf?.ttmFcfCr === 'number'
      ? Math.round(sf.ttmFcfCr)
      : Math.max(50, Math.round(baseEbitdaCr * (fcfToEbitdaConversionPct / 100)));

  const historical5yFcfCagrPct = round1(
    overrides?.historical5yFcfCagrPct ??
      clamp(stock.patCagr3yPct * 0.78 + stock.revenueCagr5yPct * 0.22, 4.5, 29.0)
  );

  const waccPct = round1(
    overrides?.waccPct ??
      (stock.sector === 'IT'
        ? 10.6
        : stock.sector === 'FMCG'
        ? 10.4
        : stock.sector === 'Pharma'
        ? 11.0
        : stock.sector === 'BFSI'
        ? 11.4
        : stock.sector === 'Auto'
        ? 11.6
        : 11.8)
  );

  const terminalGrowthPct = round1(
    overrides?.terminalGrowthPct ??
      (stock.sector === 'Metals' ? 4.5 : stock.sector === 'FMCG' ? 5.5 : 5.2)
  );

  const revenueCagr5yPct = round1(
    overrides?.revenueCagr5yPct ??
      clamp(stock.revenueCagr3yPct * 0.6 + stock.revenueCagr5yPct * 0.4, 5.5, 26.0)
  );

  const targetEbitdaMarginPct = round1(
    overrides?.targetEbitdaMarginPct ??
      clamp(
        baseEbitdaMarginPct + (stock.vgmScore >= 65 ? 1.2 : stock.vgmScore <= 42 ? -0.8 : 0.4),
        8.0,
        58.0
      )
  );

  const exitEvEbitdaMultiple = round1(
    overrides?.exitEvEbitdaMultiple ?? clamp(stock.evEbitda * 0.94, 5.5, 36.0)
  );

  return {
    baseRevenueCr,
    baseEbitdaMarginPct,
    baseFcfCr,
    netDebtCr,
    sharesCr,
    historical5yFcfCagrPct,
    fcfToEbitdaConversionPct,
    dataBasis: hasAuditedStatements ? 'AUDITED_STATEMENTS' : 'SECTOR_HEURISTIC',
    defaultAssumptions: {
      revenueCagr5yPct,
      targetEbitdaMarginPct,
      waccPct,
      terminalGrowthPct,
      exitEvEbitdaMultiple,
    },
  };
}

/**
 * Sanitizes slider / user inputs so WACC always stays strictly above Terminal Growth
 * by at least 1.5 percentage points and all parameters remain within institutional bounds.
 */
export function sanitizeDcfAssumptions(raw: DcfAssumptions): DcfAssumptions {
  const revenueCagr5yPct = round1(clamp(Number(raw.revenueCagr5yPct) || 10, -5, 40));
  const targetEbitdaMarginPct = round1(clamp(Number(raw.targetEbitdaMarginPct) || 20, 4, 65));
  const waccPct = round1(clamp(Number(raw.waccPct) || 11.2, 7.5, 18.0));
  const maxSafeTgr = round1(Math.min(8.5, waccPct - 1.5));
  const terminalGrowthPct = round1(clamp(Number(raw.terminalGrowthPct) || 5.0, 2.0, maxSafeTgr));
  const exitEvEbitdaMultiple = round1(clamp(Number(raw.exitEvEbitdaMultiple) || 14.0, 4.0, 45.0));

  return {
    revenueCagr5yPct,
    targetEbitdaMarginPct,
    waccPct,
    terminalGrowthPct,
    exitEvEbitdaMultiple,
  };
}

interface SingleValuationDetail {
  projections5y: FcfProjectionYear[];
  explicitFcfPvCr: number;
  gordonTerminalValueCr: number;
  exitTerminalValueCr: number;
  blendedTerminalValueCr: number;
  gordonTerminalPvCr: number;
  exitMultipleTerminalPvCr: number;
  blendedTerminalPvCr: number;
  gordonFairValue: number;
  exitMultipleFairValue: number;
  blendedFairValue: number;
  enterpriseValueCr: number;
  equityValueCr: number;
}

/**
 * Computes 5-year explicit Revenue -> EBITDA -> Unlevered FCF projection and both
 * Gordon Growth & Exit EV/EBITDA terminal valuation anchors (blended 50/50).
 */
export function evaluateSingleDcf(
  fundamentals: DcfBaseFundamentals,
  assumptionsInput: DcfAssumptions
): SingleValuationDetail {
  const a = sanitizeDcfAssumptions(assumptionsInput);
  const gRev = a.revenueCagr5yPct / 100;
  const wacc = a.waccPct / 100;
  const tgr = a.terminalGrowthPct / 100;
  const fcfConversion = clamp(fundamentals.fcfToEbitdaConversionPct / 100, 0.25, 0.92);

  const projections5y: FcfProjectionYear[] = [];
  let rev = fundamentals.baseRevenueCr;
  let explicitFcfPvCr = 0;
  let yr5EbitdaCr = 0;
  let yr5FcfCr = 0;

  for (let i = 0; i < 5; i += 1) {
    const yearIndex = i + 1;
    rev = rev * (1 + gRev);
    const marginProgress = yearIndex / 5;
    const ebitdaMarginPct =
      fundamentals.baseEbitdaMarginPct +
      (a.targetEbitdaMarginPct - fundamentals.baseEbitdaMarginPct) * marginProgress;
    const ebitdaCr = rev * (ebitdaMarginPct / 100);
    const fcfCr = ebitdaCr * fcfConversion;
    const discountFactor = 1 / Math.pow(1 + wacc, yearIndex);
    const pvFcfCr = fcfCr * discountFactor;

    explicitFcfPvCr += pvFcfCr;
    if (yearIndex === 5) {
      yr5EbitdaCr = ebitdaCr;
      yr5FcfCr = fcfCr;
    }

    projections5y.push({
      fy: FORECAST_FY_LABELS[i],
      yearIndex,
      revenueCr: Math.round(rev),
      ebitdaMarginPct: round1(ebitdaMarginPct),
      ebitdaCr: Math.round(ebitdaCr),
      fcfCr: Math.round(fcfCr),
      discountFactor: round2(discountFactor),
      pvFcfCr: Math.round(pvFcfCr),
    });
  }

  const discountY5 = Math.pow(1 + wacc, 5);
  const gordonSpread = Math.max(0.015, wacc - tgr);
  const gordonTerminalValueCr = (Math.max(1, yr5FcfCr) * (1 + tgr)) / gordonSpread;
  const gordonTerminalPvCr = gordonTerminalValueCr / discountY5;

  const exitTerminalValueCr = Math.max(1, yr5EbitdaCr) * a.exitEvEbitdaMultiple;
  const exitMultipleTerminalPvCr = exitTerminalValueCr / discountY5;

  const blendedTerminalValueCr = (gordonTerminalValueCr + exitTerminalValueCr) / 2;
  const blendedTerminalPvCr = (gordonTerminalPvCr + exitMultipleTerminalPvCr) / 2;

  const gordonEv = explicitFcfPvCr + gordonTerminalPvCr;
  const exitEv = explicitFcfPvCr + exitMultipleTerminalPvCr;
  const enterpriseValueCr = explicitFcfPvCr + blendedTerminalPvCr;

  const gordonEq = Math.max(1, gordonEv - fundamentals.netDebtCr);
  const exitEq = Math.max(1, exitEv - fundamentals.netDebtCr);
  const equityValueCr = Math.max(1, enterpriseValueCr - fundamentals.netDebtCr);

  const shares = Math.max(0.1, fundamentals.sharesCr);
  const gordonFairValue = Math.round(gordonEq / shares);
  const exitMultipleFairValue = Math.round(exitEq / shares);
  const blendedFairValue = Math.round(equityValueCr / shares);

  return {
    projections5y,
    explicitFcfPvCr: Math.round(explicitFcfPvCr),
    gordonTerminalValueCr: Math.round(gordonTerminalValueCr),
    exitTerminalValueCr: Math.round(exitTerminalValueCr),
    blendedTerminalValueCr: Math.round(blendedTerminalValueCr),
    gordonTerminalPvCr: Math.round(gordonTerminalPvCr),
    exitMultipleTerminalPvCr: Math.round(exitMultipleTerminalPvCr),
    blendedTerminalPvCr: Math.round(blendedTerminalPvCr),
    gordonFairValue,
    exitMultipleFairValue,
    blendedFairValue,
    enterpriseValueCr: Math.round(enterpriseValueCr),
    equityValueCr: Math.round(equityValueCr),
  };
}

/**
 * Computes Bear, Base, and Bull intrinsic fair values per share and implied upside/downside %
 * from the active DCF workbench assumptions.
 */
export function computeScenarioDcf(
  fundamentals: DcfBaseFundamentals,
  cmp: number,
  assumptionsInput: DcfAssumptions
): {
  baseDetail: SingleValuationDetail;
  scenarios: DcfScenarioOutput[];
} {
  const baseAssumptions = sanitizeDcfAssumptions(assumptionsInput);
  const bearAssumptions = sanitizeDcfAssumptions({
    revenueCagr5yPct: baseAssumptions.revenueCagr5yPct - 3.0,
    targetEbitdaMarginPct: Math.max(5, baseAssumptions.targetEbitdaMarginPct - 1.5),
    waccPct: baseAssumptions.waccPct + 0.75,
    terminalGrowthPct: Math.max(2.0, baseAssumptions.terminalGrowthPct - 0.5),
    exitEvEbitdaMultiple: Math.max(4.5, baseAssumptions.exitEvEbitdaMultiple - 1.5),
  });
  const bullAssumptions = sanitizeDcfAssumptions({
    revenueCagr5yPct: baseAssumptions.revenueCagr5yPct + 3.0,
    targetEbitdaMarginPct: Math.min(62, baseAssumptions.targetEbitdaMarginPct + 1.5),
    waccPct: Math.max(7.5, baseAssumptions.waccPct - 0.5),
    terminalGrowthPct: Math.min(baseAssumptions.waccPct - 2.0, baseAssumptions.terminalGrowthPct + 0.5),
    exitEvEbitdaMultiple: Math.min(44, baseAssumptions.exitEvEbitdaMultiple + 1.5),
  });

  const bear = evaluateSingleDcf(fundamentals, bearAssumptions);
  const base = evaluateSingleDcf(fundamentals, baseAssumptions);
  const bull = evaluateSingleDcf(fundamentals, bullAssumptions);

  const safeCmp = Math.max(1, cmp);

  const buildRow = (
    scenario: 'Bear' | 'Base' | 'Bull',
    detail: SingleValuationDetail,
    a: DcfAssumptions
  ): DcfScenarioOutput => ({
    scenario,
    fairValuePerShare: detail.blendedFairValue,
    upsidePct: round1(((detail.blendedFairValue - safeCmp) / safeCmp) * 100),
    gordonFairValue: detail.gordonFairValue,
    exitMultipleFairValue: detail.exitMultipleFairValue,
    enterpriseValueCr: detail.enterpriseValueCr,
    equityValueCr: detail.equityValueCr,
    terminalValueCr: detail.blendedTerminalValueCr,
    revenueCagr5yPct: a.revenueCagr5yPct,
    targetEbitdaMarginPct: a.targetEbitdaMarginPct,
    waccPct: a.waccPct,
    exitEvEbitdaMultiple: a.exitEvEbitdaMultiple,
  });

  return {
    baseDetail: base,
    scenarios: [
      buildRow('Bear', bear, bearAssumptions),
      buildRow('Base', base, baseAssumptions),
      buildRow('Bull', bull, bullAssumptions),
    ],
  };
}

/**
 * Generates an exact 5×5 WACC (rows) vs. Terminal Growth Rate (columns) fair-value sensitivity grid
 * centered on the active slider values (index 2, 2).
 */
export function computeWaccTgrSensitivityGrid(
  fundamentals: DcfBaseFundamentals,
  assumptionsInput: DcfAssumptions
): DcfSensitivityMatrix {
  const base = sanitizeDcfAssumptions(assumptionsInput);
  const offsets = [-1.0, -0.5, 0, 0.5, 1.0];

  const waccSteps = offsets.map((d) => round1(clamp(base.waccPct + d, 7.0, 19.0)));
  const tgrSteps = offsets.map((d) => round1(clamp(base.terminalGrowthPct + d, 1.5, 8.5)));

  const grid = waccSteps.map((wacc) =>
    tgrSteps.map((tgr) => {
      const safeTgr = Math.min(tgr, round1(wacc - 1.5));
      const detail = evaluateSingleDcf(fundamentals, {
        ...base,
        waccPct: wacc,
        terminalGrowthPct: safeTgr,
      });
      return detail.blendedFairValue;
    })
  );

  return {
    waccSteps,
    tgrSteps,
    grid,
    baseRowIdx: 2,
    baseColIdx: 2,
  };
}

/**
 * Pure helper: computes implied Enterprise Value for a given 5-year FCF CAGR
 * using explicit 5Y compounding + Gordon Growth terminal value.
 */
export function computeFcfDcfEnterpriseValue(
  currentFcfCr: number,
  fcfCagrPct: number,
  waccPct: number,
  terminalGrowthPct: number
): number {
  const g = fcfCagrPct / 100;
  const wacc = waccPct / 100;
  const tgr = Math.min(terminalGrowthPct / 100, wacc - 0.015);
  let fcf = Math.max(1, currentFcfCr);
  let pvExplicit = 0;

  for (let yr = 1; yr <= 5; yr += 1) {
    fcf = fcf * (1 + g);
    pvExplicit += fcf / Math.pow(1 + wacc, yr);
  }

  const spread = Math.max(0.015, wacc - tgr);
  const terminalVal = (fcf * (1 + tgr)) / spread;
  const pvTerminal = terminalVal / Math.pow(1 + wacc, 5);
  return pvExplicit + pvTerminal;
}

/**
 * Classifies Implied 5Y FCF CAGR vs. Historical 5Y FCF CAGR into an institutional verdict:
 * - Implied <= Historical - 1.5% => 'Underpricing Growth'
 * - Implied >= Historical + 1.5% => 'Priced for Perfection'
 * - Otherwise => 'Fairly Priced'
 */
export function classifyReverseDcfVerdict(
  implied5yFcfCagrPct: number,
  historical5yFcfCagrPct: number
): ReverseDcfVerdict {
  const spread = implied5yFcfCagrPct - historical5yFcfCagrPct;
  if (spread <= -1.5) return 'Underpricing Growth';
  if (spread >= 1.5) return 'Priced for Perfection';
  return 'Fairly Priced';
}

/**
 * Deterministic Reverse DCF ("What's Priced In?"):
 * Uses 64-step bisection to solve backward from the current market price (CMP)
 * for the exact 5-year Free Cash Flow CAGR currently priced into the stock.
 */
export function solveReverseDcf(
  fundamentals: DcfBaseFundamentals,
  cmp: number,
  waccPct: number,
  terminalGrowthPct: number
): ReverseDcfResult {
  const safeWacc = round1(clamp(waccPct, 7.5, 18.0));
  const safeTgr = round1(clamp(terminalGrowthPct, 2.0, safeWacc - 1.5));
  const marketCapCr = Math.max(1, cmp * fundamentals.sharesCr);
  const marketImpliedEvCr = Math.max(10, marketCapCr + fundamentals.netDebtCr);
  const baseFcf = Math.max(1, fundamentals.baseFcfCr);

  let low = -20.0;
  let high = 55.0;

  for (let iter = 0; iter < 64; iter += 1) {
    const mid = (low + high) / 2;
    const evAtMid = computeFcfDcfEnterpriseValue(baseFcf, mid, safeWacc, safeTgr);
    if (evAtMid < marketImpliedEvCr) {
      low = mid;
    } else {
      high = mid;
    }
  }

  const implied5yFcfCagrPct = round1((low + high) / 2);
  const spreadPct = round1(implied5yFcfCagrPct - fundamentals.historical5yFcfCagrPct);
  const verdict = classifyReverseDcfVerdict(
    implied5yFcfCagrPct,
    fundamentals.historical5yFcfCagrPct
  );

  return {
    implied5yFcfCagrPct,
    historical5yFcfCagrPct: round1(fundamentals.historical5yFcfCagrPct),
    spreadPct,
    verdict,
    marketImpliedEvCr: Math.round(marketImpliedEvCr),
    currentFcfCr: Math.round(baseFcf),
    waccPct: safeWacc,
    terminalGrowthPct: safeTgr,
  };
}

/**
 * Full real-time Valuation Workbench calculation combining:
 * - 5Y FCF projections
 * - Bear / Base / Bull scenarios
 * - 5×5 WACC vs. TGR sensitivity matrix
 * - Reverse DCF ("What's Priced In?")
 */
export function runValuationWorkbench(
  fundamentals: DcfBaseFundamentals,
  cmp: number,
  assumptionsInput: DcfAssumptions
): ValuationWorkbenchResult {
  const assumptions = sanitizeDcfAssumptions(assumptionsInput);
  const { baseDetail, scenarios } = computeScenarioDcf(fundamentals, cmp, assumptions);
  const sensitivity = computeWaccTgrSensitivityGrid(fundamentals, assumptions);
  const reverseDcf = solveReverseDcf(
    fundamentals,
    cmp,
    assumptions.waccPct,
    assumptions.terminalGrowthPct
  );

  const safeCmp = Math.max(1, cmp);

  return {
    assumptions,
    projections5y: baseDetail.projections5y,
    scenarios,
    sensitivity,
    reverseDcf,
    gordonBaseFairValue: baseDetail.gordonFairValue,
    exitMultipleBaseFairValue: baseDetail.exitMultipleFairValue,
    blendedBaseFairValue: baseDetail.blendedFairValue,
    blendedBaseUpsidePct: round1(((baseDetail.blendedFairValue - safeCmp) / safeCmp) * 100),
    dataBasis: fundamentals.dataBasis ?? 'SECTOR_HEURISTIC',
  };
}
