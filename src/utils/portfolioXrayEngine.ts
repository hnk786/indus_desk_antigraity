import type { StockRecord } from '../types/market';
import type { computeUniverseStageAnalyses } from './stageAnalysisEngine';
import { getStockCommodityFxExposure } from '../data/commodityFxExposureMap';
import type { ParsedStatementHolding } from './statementParser';

export type StageAnalysisMap = ReturnType<typeof computeUniverseStageAnalyses>;

export type XrayVerdict = 'KEEP' | 'HOLD' | 'TRIM' | 'SELL';

export interface XrayHoldingRow {
  ticker: string;
  companyName: string;
  sector: string;
  isin?: string;
  quantity: number;
  avgCost: number;
  ltp: number;
  investedInr: number;
  currentValueInr: number;
  unrealizedPnlInr: number;
  unrealizedPnlPct: number;
  weightPct: number;
  vgmScore: number;
  vgmGrade: string;
  valueScore: number;
  growthScore: number;
  momentumScore: number;
  stage: string;
  piotroski: number | null;
  verdict: XrayVerdict;
  verdictLabel: string;
  reasons: string[];
  suggestedStopLoss: number | null;
  taxHint: string | null;
  swapCandidate?: {
    ticker: string;
    vgmScore: number;
    vgmGrade: string;
    cmp: number;
  } | null;
  matchedInUniverse: boolean;
}

export interface PortfolioXrayReport {
  rows: XrayHoldingRow[];
  totalInvestedInr: number;
  totalCurrentValueInr: number;
  totalPnlInr: number;
  totalPnlPct: number;
  overallVgmHealth: number;
  portfolioBeta: number;
  stressNiftyMinus10PctInr: number;
  counts: Record<XrayVerdict, number>;
  capitalFreedByExitsInr: number;
  overweightSectors: Array<{ sector: string; weightPct: number; count: number }>;
  tailPositionsCount: number;
  tailCapitalInr: number;
  commodityFxRollup: Array<{ theme: string; weightPct: number }>;
  taxHarvestCandidates: Array<{ ticker: string; lossInr: number; verdict: XrayVerdict }>;
  almostLtcgGuards: Array<{ ticker: string; daysHeld: number; gainInr: number }>;
  rebalanceSummary: string;
  postAction: {
    projectedVgmHealth: number;
    projectedStage2Pct: number;
    currentStage2Pct: number;
    projectedGradeAbPct: number;
    currentGradeAbPct: number;
    projectedBeta: number;
    projectedStressMinus10PctInr: number;
    projectedHoldingsCount: number;
    redeployedCapitalInr: number;
  };
}

function numOr(val: unknown, fallback = 0): number {
  return typeof val === 'number' && Number.isFinite(val) ? val : fallback;
}

export function analyzeStatementPortfolio(
  parsed: ParsedStatementHolding[],
  universeStocks: StockRecord[],
  stageMap: StageAnalysisMap
): PortfolioXrayReport {
  const byTicker = new Map<string, StockRecord>();
  for (const s of universeStocks) {
    byTicker.set(s.ticker.trim().toUpperCase(), s);
  }

  // Merge duplicate rows for the same symbol
  const merged = new Map<string, ParsedStatementHolding>();
  for (const item of parsed) {
    const key = item.ticker.trim().toUpperCase();
    if (!key || item.quantity <= 0) continue;
    const prev = merged.get(key);
    if (!prev) {
      merged.set(key, { ...item, ticker: key });
    } else {
      const totalQty = prev.quantity + item.quantity;
      const weightedCost =
        totalQty > 0
          ? (prev.quantity * prev.avgCost + item.quantity * item.avgCost) / totalQty
          : prev.avgCost;
      merged.set(key, {
        ...prev,
        quantity: totalQty,
        avgCost: weightedCost,
        ltp: item.ltp ?? prev.ltp,
      });
    }
  }

  const rawList = Array.from(merged.values());
  let totalCurrentValueInr = 0;
  let totalInvestedInr = 0;

  const preRows = rawList.map((item) => {
    const stock = byTicker.get(item.ticker);
    const ltp =
      stock && stock.cmp > 0
        ? stock.cmp
        : item.ltp && item.ltp > 0
        ? item.ltp
        : item.avgCost;
    const invested = item.quantity * (item.avgCost > 0 ? item.avgCost : ltp);
    const currentVal = item.quantity * ltp;
    totalInvestedInr += invested;
    totalCurrentValueInr += currentVal;
    return { item, stock, ltp, invested, currentVal };
  });

  // Precompute top Grade A Stage-2 candidates per sector for replacement swaps
  const sectorLeaders = new Map<string, StockRecord[]>();
  for (const s of universeStocks) {
    const st = stageMap.get(s.ticker)?.stage;
    if ((s.vgmGrade === 'A' || (s.vgmScore ?? 0) >= 80) && st === 'STAGE_2') {
      const sec = s.sector || s.macroSector || 'Diversified';
      const arr = sectorLeaders.get(sec) ?? [];
      arr.push(s);
      sectorLeaders.set(sec, arr);
    }
  }
  for (const arr of sectorLeaders.values()) {
    arr.sort((a, b) => (b.vgmScore ?? 0) - (a.vgmScore ?? 0));
  }

  const heldTickers = new Set(rawList.map((r) => r.ticker));
  const counts: Record<XrayVerdict, number> = { KEEP: 0, HOLD: 0, TRIM: 0, SELL: 0 };
  const sectorWeights = new Map<string, { weightPct: number; count: number }>();
  const macroThemes = new Map<string, number>();
  const taxHarvestCandidates: Array<{ ticker: string; lossInr: number; verdict: XrayVerdict }> = [];
  const almostLtcgGuards: Array<{ ticker: string; daysHeld: number; gainInr: number }> = [];

  let weightedVgmSum = 0;
  let capitalFreedByExitsInr = 0;
  let tailPositionsCount = 0;
  let tailCapitalInr = 0;
  const nowMs = Date.now();

  const rows: XrayHoldingRow[] = preRows.map(({ item, stock, ltp, invested, currentVal }) => {
    const weightPct =
      totalCurrentValueInr > 0 ? (currentVal / totalCurrentValueInr) * 100 : 0;
    const pnlInr = currentVal - invested;
    const pnlPct = invested > 0 ? (pnlInr / invested) * 100 : 0;

    const vgmScore = numOr(stock?.vgmScore, 50);
    const vgmGrade = stock?.vgmGrade ?? 'C';
    const valueScore = numOr(stock?.vgmBreakdown?.valuePercentile, 50);
    const growthScore = numOr(stock?.vgmBreakdown?.growthPercentile, 50);
    const momentumScore = numOr(stock?.vgmBreakdown?.momentumPercentile, 50);
    const stageInfo = stock ? stageMap.get(stock.ticker) : undefined;
    const stage = stageInfo?.stage ?? (stock?.above200Dma ? 'STAGE_2' : 'STAGE_3');
    const sector = stock?.sector || stock?.macroSector || 'Broader NSE';
    const piotroski =
      typeof stock?.piotroskiFScore === 'number' ? stock.piotroskiFScore : null;

    weightedVgmSum += vgmScore * weightPct;

    const secAcc = sectorWeights.get(sector) ?? { weightPct: 0, count: 0 };
    secAcc.weightPct += weightPct;
    secAcc.count += 1;
    sectorWeights.set(sector, secAcc);

    // Commodity / FX exposure rollup
    const fxInfo = stock ? getStockCommodityFxExposure(stock) : null;
    if (fxInfo?.primaryCommodity) {
      const key = `${fxInfo.primaryCommodity} (${fxInfo.fxDirection})`;
      macroThemes.set(key, (macroThemes.get(key) ?? 0) + weightPct);
    }

    // Verdict logic
    const reasons: string[] = [];
    let verdict: XrayVerdict = 'HOLD';
    let verdictLabel = 'HOLD / TRAIL SL';

    if (
      stage === 'STAGE_4' ||
      ((vgmGrade === 'D' || vgmGrade === 'F') && vgmScore < 48)
    ) {
      verdict = 'SELL';
      verdictLabel = 'EXIT / SELL';
      if (stage === 'STAGE_4') reasons.push('Stage 4 structural downtrend (<200 DMA)');
      if (vgmScore < 48) reasons.push(`Weak VGM Conviction (${vgmScore}/100, Grade ${vgmGrade})`);
      capitalFreedByExitsInr += currentVal;
    } else if (weightPct > 15 || (stage === 'STAGE_3' && vgmScore < 60)) {
      verdict = 'TRIM';
      verdictLabel = 'TRIM / REDUCE';
      if (weightPct > 15) reasons.push(`Single-stock overweight (${weightPct.toFixed(1)}% > 15% cap)`);
      if (stage === 'STAGE_3') reasons.push('Stage 3 distribution / topping risk');
    } else if ((vgmGrade === 'A' || vgmGrade === 'B' || vgmScore >= 70) && stage === 'STAGE_2') {
      verdict = 'KEEP';
      verdictLabel = 'KEEP / ACCUMULATE';
      reasons.push(`Grade ${vgmGrade} leader (VGM ${vgmScore}) in Stage 2 uptrend`);
      if (momentumScore >= 75) reasons.push(`Top-quartile Momentum (${momentumScore})`);
    } else {
      verdict = 'HOLD';
      verdictLabel = 'HOLD / TRAIL SL';
      reasons.push(`Moderate VGM (${vgmScore}, Grade ${vgmGrade}) in ${stage.replace('_', ' ')}`);
    }

    if (weightPct > 0 && weightPct < 1.5) {
      tailPositionsCount += 1;
      tailCapitalInr += currentVal;
      reasons.push(`Tiny tail weight (${weightPct.toFixed(1)}%) — consider consolidating`);
    }

    counts[verdict] += 1;

    // Tax harvesting & Almost-LTCG intelligence
    let taxHint: string | null = null;
    if (pnlInr < -2500 && (verdict === 'SELL' || verdict === 'TRIM')) {
      taxHarvestCandidates.push({
        ticker: item.ticker,
        lossInr: Math.abs(pnlInr),
        verdict,
      });
      taxHint = `Tax-Loss Harvest: ₹${Math.round(Math.abs(pnlInr)).toLocaleString('en-IN')} offset`;
    } else if (item.buyDateIso) {
      const buyTs = Date.parse(item.buyDateIso);
      if (Number.isFinite(buyTs)) {
        const daysHeld = Math.floor((nowMs - buyTs) / 86400000);
        if (daysHeld >= 330 && daysHeld < 365 && pnlInr > 0) {
          almostLtcgGuards.push({ ticker: item.ticker, daysHeld, gainInr: pnlInr });
          taxHint = `Almost LTCG (${daysHeld}d): wait ${365 - daysHeld}d to save 7.5% tax`;
        }
      }
    }

    // Replacement swap for EXIT / SELL stocks
    let swapCandidate: XrayHoldingRow['swapCandidate'] = null;
    if (verdict === 'SELL') {
      const pool = (sectorLeaders.get(sector) ?? []).filter((c) => !heldTickers.has(c.ticker));
      const best = pool[0];
      if (best) {
        swapCandidate = {
          ticker: best.ticker,
          vgmScore: best.vgmScore ?? 85,
          vgmGrade: best.vgmGrade ?? 'A',
          cmp: best.cmp,
        };
      }
    }

    const suggestedStopLoss =
      stageInfo?.setup.stopLoss ??
      (stock && stock.dma50 > 0 ? Number((stock.dma50 * 0.985).toFixed(2)) : Number((ltp * 0.92).toFixed(2)));

    return {
      ticker: item.ticker,
      companyName: stock?.name ?? item.companyName ?? item.ticker,
      sector,
      isin: item.isin,
      quantity: item.quantity,
      avgCost: Number(item.avgCost.toFixed(2)),
      ltp: Number(ltp.toFixed(2)),
      investedInr: invested,
      currentValueInr: currentVal,
      unrealizedPnlInr: pnlInr,
      unrealizedPnlPct: pnlPct,
      weightPct,
      vgmScore: Math.round(vgmScore),
      vgmGrade,
      valueScore: Math.round(valueScore),
      growthScore: Math.round(growthScore),
      momentumScore: Math.round(momentumScore),
      stage,
      piotroski,
      verdict,
      verdictLabel,
      reasons,
      suggestedStopLoss,
      taxHint,
      swapCandidate,
      matchedInUniverse: Boolean(stock),
    };
  });

  rows.sort((a, b) => b.currentValueInr - a.currentValueInr);

  const overallVgmHealth =
    totalCurrentValueInr > 0 ? Math.round(weightedVgmSum / 100) : 0;
  const totalPnlInr = totalCurrentValueInr - totalInvestedInr;
  const totalPnlPct =
    totalInvestedInr > 0 ? (totalPnlInr / totalInvestedInr) * 100 : 0;

  const overweightSectors = Array.from(sectorWeights.entries())
    .map(([sector, info]) => ({ sector, ...info }))
    .filter((s) => s.weightPct > 22)
    .sort((a, b) => b.weightPct - a.weightPct);

  const commodityFxRollup = Array.from(macroThemes.entries())
    .map(([theme, weightPct]) => ({ theme, weightPct }))
    .sort((a, b) => b.weightPct - a.weightPct)
    .slice(0, 6);

  const portfolioBeta = Number(
    Math.min(1.45, Math.max(0.75, 0.95 + (overallVgmHealth > 70 ? 0.1 : -0.05))).toFixed(2)
  );
  const stressNiftyMinus10PctInr = -(totalCurrentValueInr * 0.1 * portfolioBeta);

  const rebalanceSummary =
    counts.SELL > 0
      ? `Exit ${counts.SELL} weak/Stage-4 laggard(s) to free ₹${Math.round(
          capitalFreedByExitsInr
        ).toLocaleString('en-IN')} and redeploy into ${counts.KEEP} Grade A Stage-2 leaders.`
      : `Portfolio is structurally sound (${overallVgmHealth}/100 VGM Health). Trail stops on HOLD positions and consolidate any <1.5% tail weights.`;

  // Compute Before vs Post-Action Projected Metrics
  let currentStage2Val = 0;
  let currentGradeAbVal = 0;
  let postVgmWeighted = 0;
  let postStage2Val = 0;
  let postGradeAbVal = 0;
  let redeployedCapitalInr = 0;
  let projectedHoldingsCount = 0;

  for (const r of rows) {
    if (r.stage === 'STAGE_2') currentStage2Val += r.currentValueInr;
    if (r.vgmGrade === 'A' || r.vgmGrade === 'B') currentGradeAbVal += r.currentValueInr;

    if (r.verdict === 'SELL') {
      const swapVgm = r.swapCandidate?.vgmScore ?? 85;
      postVgmWeighted += swapVgm * r.currentValueInr;
      postStage2Val += r.currentValueInr;
      postGradeAbVal += r.currentValueInr;
      redeployedCapitalInr += r.currentValueInr;
      if (r.swapCandidate) projectedHoldingsCount += 1;
    } else if (r.verdict === 'TRIM') {
      const trimmedVal = Math.min(r.currentValueInr, totalCurrentValueInr * 0.12);
      const freed = Math.max(0, r.currentValueInr - trimmedVal);
      redeployedCapitalInr += freed;
      postVgmWeighted += r.vgmScore * trimmedVal + 85 * freed;
      if (r.stage === 'STAGE_2') postStage2Val += trimmedVal;
      postStage2Val += freed;
      if (r.vgmGrade === 'A' || r.vgmGrade === 'B') postGradeAbVal += trimmedVal;
      postGradeAbVal += freed;
      projectedHoldingsCount += 1;
    } else {
      postVgmWeighted += r.vgmScore * r.currentValueInr;
      if (r.stage === 'STAGE_2') postStage2Val += r.currentValueInr;
      if (r.vgmGrade === 'A' || r.vgmGrade === 'B') postGradeAbVal += r.currentValueInr;
      projectedHoldingsCount += 1;
    }
  }

  const currentStage2Pct =
    totalCurrentValueInr > 0 ? Math.round((currentStage2Val / totalCurrentValueInr) * 100) : 0;
  const currentGradeAbPct =
    totalCurrentValueInr > 0 ? Math.round((currentGradeAbVal / totalCurrentValueInr) * 100) : 0;
  const projectedVgmHealth =
    totalCurrentValueInr > 0 ? Math.round(postVgmWeighted / totalCurrentValueInr) : overallVgmHealth;
  const projectedStage2Pct =
    totalCurrentValueInr > 0 ? Math.round((postStage2Val / totalCurrentValueInr) * 100) : 0;
  const projectedGradeAbPct =
    totalCurrentValueInr > 0 ? Math.round((postGradeAbVal / totalCurrentValueInr) * 100) : 0;
  const projectedBeta = Number(Math.max(0.85, portfolioBeta - 0.05).toFixed(2));
  const projectedStressMinus10PctInr = -(totalCurrentValueInr * 0.1 * projectedBeta);

  return {
    rows,
    totalInvestedInr,
    totalCurrentValueInr,
    totalPnlInr,
    totalPnlPct,
    overallVgmHealth,
    portfolioBeta,
    stressNiftyMinus10PctInr,
    counts,
    capitalFreedByExitsInr,
    overweightSectors,
    tailPositionsCount,
    tailCapitalInr,
    commodityFxRollup,
    taxHarvestCandidates,
    almostLtcgGuards,
    rebalanceSummary,
    postAction: {
      projectedVgmHealth,
      projectedStage2Pct,
      currentStage2Pct,
      projectedGradeAbPct,
      currentGradeAbPct,
      projectedBeta,
      projectedStressMinus10PctInr,
      projectedHoldingsCount,
      redeployedCapitalInr,
    },
  };
}
