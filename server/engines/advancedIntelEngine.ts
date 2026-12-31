export interface ExpectancySliceInput {
  engine: string;
  timeframe: string;
  side: string;
  vgmGrade: string | null;
  rrgQuadrant: string | null;
  totalCount: number;
  evaluatedCount: number;
  winsCount: number;
  avgR: number | null;
  avgMfePct: number | null;
  avgMaePct: number | null;
}

export interface ExpectancySliceRow extends ExpectancySliceInput {
  winRatePct: number | null;
  expectancyLabel: 'STRONG_EDGE' | 'MODERATE_EDGE' | 'NEUTRAL' | 'NEGATIVE_EDGE' | 'LOW_SAMPLE';
}

export interface AlphaDriftInput {
  engine: string;
  timeframe: string;
  side: string;
  baselineCount: number;
  baselineWinRatePct: number;
  baselineAvgR: number | null;
  recentCount: number;
  recentWinRatePct: number;
  recentAvgR: number | null;
}

export interface AlphaDriftRow extends AlphaDriftInput {
  winRateDeltaPts: number;
  rDelta: number | null;
  zScore: number;
  status: 'HOT' | 'STABLE' | 'COOLING' | 'DECAYING' | 'INSUFFICIENT_DATA';
  recommendation: string;
}

export interface FourLayerConvictionInput {
  ticker: string;
  technicalScore: number; // 0..100
  derivativesScore: number; // 0..100
  historicalEdgeScore: number; // 0..100
  macroGlobalScore: number; // 0..100
  notes: {
    technical: string;
    derivatives: string;
    historicalEdge: string;
    macroGlobal: string;
  };
}

export interface FourLayerConvictionResult {
  ticker: string;
  compositeScore: number; // 0..100
  convictionBand: 'HIGH_CONVICTION' | 'CONSTRUCTIVE' | 'MIXED' | 'CAUTIOUS' | 'AVOID';
  alignmentCount: number; // how many of 4 layers >= 60
  layers: {
    technical: { score: number; weight: number; note: string };
    derivatives: { score: number; weight: number; note: string };
    historicalEdge: { score: number; weight: number; note: string };
    macroGlobal: { score: number; weight: number; note: string };
  };
}

const r1 = (n: number) => Math.round(n * 10) / 10;
const r2 = (n: number) => Math.round(n * 100) / 100;
const clamp100 = (n: number) => Math.max(0, Math.min(100, Math.round(n)));

export function classifyExpectancySlices(inputs: ExpectancySliceInput[]): {
  slices: ExpectancySliceRow[];
  topEdges: ExpectancySliceRow[];
  avoidEdges: ExpectancySliceRow[];
} {
  const slices: ExpectancySliceRow[] = inputs.map((row) => {
    const evalN = Math.max(0, Number(row.evaluatedCount || 0));
    const winRatePct = evalN > 0 ? r1((row.winsCount / evalN) * 100) : null;
    const avgR = row.avgR !== null && Number.isFinite(row.avgR) ? r2(row.avgR) : null;
    let expectancyLabel: ExpectancySliceRow['expectancyLabel'] = 'LOW_SAMPLE';
    if (evalN >= 30 && winRatePct !== null) {
      if ((avgR !== null && avgR >= 0.45) || winRatePct >= 58) expectancyLabel = 'STRONG_EDGE';
      else if ((avgR !== null && avgR >= 0.15) || winRatePct >= 50) expectancyLabel = 'MODERATE_EDGE';
      else if ((avgR !== null && avgR <= -0.15) || winRatePct <= 40) expectancyLabel = 'NEGATIVE_EDGE';
      else expectancyLabel = 'NEUTRAL';
    }
    return {
      ...row,
      avgR,
      avgMfePct: row.avgMfePct !== null ? r2(row.avgMfePct) : null,
      avgMaePct: row.avgMaePct !== null ? r2(row.avgMaePct) : null,
      winRatePct,
      expectancyLabel,
    };
  });

  const qualified = slices.filter((s) => s.evaluatedCount >= 30 && s.winRatePct !== null);
  const topEdges = [...qualified]
    .sort((a, b) => (b.avgR ?? (b.winRatePct! - 50) / 25) - (a.avgR ?? (a.winRatePct! - 50) / 25))
    .slice(0, 8);
  const avoidEdges = [...qualified]
    .sort((a, b) => (a.avgR ?? (a.winRatePct! - 50) / 25) - (b.avgR ?? (b.winRatePct! - 50) / 25))
    .slice(0, 5);

  return { slices, topEdges, avoidEdges };
}

/**
 * Computes rolling z-score alpha drift comparing recent window vs full baseline.
 */
export function evaluateAlphaDrift(inputs: AlphaDriftInput[]): AlphaDriftRow[] {
  return inputs.map((r) => {
    if (r.recentCount < 15 || r.baselineCount < 30) {
      return {
        ...r,
        winRateDeltaPts: r1(r.recentWinRatePct - r.baselineWinRatePct),
        rDelta: r.recentAvgR !== null && r.baselineAvgR !== null ? r2(r.recentAvgR - r.baselineAvgR) : null,
        zScore: 0,
        status: 'INSUFFICIENT_DATA',
        recommendation: 'Need ≥15 recent and ≥30 baseline evaluated signals.',
      };
    }
    const p0 = Math.max(0.01, Math.min(0.99, r.baselineWinRatePct / 100));
    const se = Math.sqrt((p0 * (1 - p0)) / r.recentCount);
    const zScore = r2((r.recentWinRatePct / 100 - p0) / se);
    const winRateDeltaPts = r1(r.recentWinRatePct - r.baselineWinRatePct);
    const rDelta = r.recentAvgR !== null && r.baselineAvgR !== null ? r2(r.recentAvgR - r.baselineAvgR) : null;

    let status: AlphaDriftRow['status'] = 'STABLE';
    let recommendation = 'Edge tracking within normal variance of historical baseline.';
    if (zScore >= 1.75) {
      status = 'HOT';
      recommendation = 'Recent regime strongly favors this sleeve — maintain disciplined sizing.';
    } else if (zScore <= -2.0) {
      status = 'DECAYING';
      recommendation = 'Statistically significant win-rate drop — cut sizing 50% or pause until regime shifts.';
    } else if (zScore <= -1.1) {
      status = 'COOLING';
      recommendation = 'Mild negative drift — require higher star/confluence filter before entry.';
    }

    return {
      ...r,
      winRateDeltaPts,
      rDelta,
      zScore,
      status,
      recommendation,
    };
  });
}

export function computeFourLayerConviction(input: FourLayerConvictionInput): FourLayerConvictionResult {
  const technical = clamp100(input.technicalScore);
  const derivatives = clamp100(input.derivativesScore);
  const historicalEdge = clamp100(input.historicalEdgeScore);
  const macroGlobal = clamp100(input.macroGlobalScore);

  const wTech = 0.3;
  const wDeriv = 0.25;
  const wHist = 0.25;
  const wMacro = 0.2;

  const compositeScore = clamp100(
    technical * wTech + derivatives * wDeriv + historicalEdge * wHist + macroGlobal * wMacro,
  );
  const alignmentCount = [technical, derivatives, historicalEdge, macroGlobal].filter((s) => s >= 60).length;

  let convictionBand: FourLayerConvictionResult['convictionBand'] = 'MIXED';
  if (compositeScore >= 74 && alignmentCount >= 3) convictionBand = 'HIGH_CONVICTION';
  else if (compositeScore >= 60) convictionBand = 'CONSTRUCTIVE';
  else if (compositeScore < 38) convictionBand = 'AVOID';
  else if (compositeScore < 48) convictionBand = 'CAUTIOUS';

  return {
    ticker: input.ticker.toUpperCase(),
    compositeScore,
    convictionBand,
    alignmentCount,
    layers: {
      technical: { score: technical, weight: wTech, note: input.notes.technical },
      derivatives: { score: derivatives, weight: wDeriv, note: input.notes.derivatives },
      historicalEdge: { score: historicalEdge, weight: wHist, note: input.notes.historicalEdge },
      macroGlobal: { score: macroGlobal, weight: wMacro, note: input.notes.macroGlobal },
    },
  };
}

export interface SmartMoneyInput {
  ticker: string;
  sector: string;
  deliveryPct: number;
  vgmScore: number;
  change1mPct: number;
  above50Dma: boolean;
  insiderBuyCount: number;
  futuresBuildup: string | null;
}

export interface SmartMoneyRow extends SmartMoneyInput {
  score: number;
  badge: 'STRONG_ACCUMULATION' | 'ACCUMULATION' | 'NEUTRAL' | 'DISTRIBUTION';
  reasons: string[];
}

export function scoreSmartMoneyConvergence(inputs: SmartMoneyInput[]): SmartMoneyRow[] {
  return inputs
    .map((s) => {
      let score = 45;
      const reasons: string[] = [];
      if (s.deliveryPct >= 55) {
        score += 14;
        reasons.push(`High delivery ${s.deliveryPct.toFixed(0)}%`);
      } else if (s.deliveryPct >= 45) {
        score += 7;
      }
      if (s.vgmScore >= 70) {
        score += 10;
        reasons.push(`VGM ${Math.round(s.vgmScore)}`);
      }
      if (s.above50Dma) score += 6;
      else score -= 6;
      if (s.change1mPct >= 5) score += 5;
      else if (s.change1mPct <= -7) score -= 7;
      if (s.insiderBuyCount > 0) {
        score += Math.min(18, s.insiderBuyCount * 9);
        reasons.push(`${s.insiderBuyCount} KMP buy(s)`);
      }
      if (s.futuresBuildup === 'LONG_BUILDUP') {
        score += 15;
        reasons.push('Futures Long Buildup');
      } else if (s.futuresBuildup === 'SHORT_COVERING') {
        score += 8;
        reasons.push('Short Covering');
      } else if (s.futuresBuildup === 'SHORT_BUILDUP') {
        score -= 16;
        reasons.push('Futures Short Buildup');
      } else if (s.futuresBuildup === 'LONG_UNWINDING') {
        score -= 8;
      }

      const clamped = clamp100(score);
      const badge: SmartMoneyRow['badge'] =
        clamped >= 76
          ? 'STRONG_ACCUMULATION'
          : clamped >= 60
            ? 'ACCUMULATION'
            : clamped <= 34
              ? 'DISTRIBUTION'
              : 'NEUTRAL';

      return { ...s, score: clamped, badge, reasons };
    })
    .sort((a, b) => b.score - a.score);
}
