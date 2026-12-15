import type { RrgQuadrant, StockMfOwnership, StockRecord } from '../../src/types/market';

export type TechnoFundaPreset = 'BALANCED_QUALITY' | 'STRICT_INSTITUTIONAL' | 'OFF';

export interface TechnoFundaGateResult {
  ticker: string;
  fundamentalPassed: boolean;
  fundamentalScore: number;
  fundamentalReasons: string[];
  fundamentalBlockers: string[];
  rrgQuadrant: RrgQuadrant | null;
  institutionalBacked: boolean;
}

export function evaluateTechnoFundaGateForStock(params: {
  stock: StockRecord;
  preset: TechnoFundaPreset;
  rrgQuadrant?: RrgQuadrant | null;
  mfOwnership?: StockMfOwnership | null;
}): TechnoFundaGateResult {
  const { stock, preset, rrgQuadrant = null, mfOwnership = null } = params;
  const ticker = stock.ticker.trim().toUpperCase();

  const reasons: string[] = [];
  const blockers: string[] = [];

  const vgmScore = Number.isFinite(stock.vgmScore) ? stock.vgmScore : 0;
  const isVgmAb = stock.vgmGrade === 'A' || stock.vgmGrade === 'B';
  const isVgmQualityBalanced = isVgmAb || vgmScore >= 55;

  if (isVgmAb) {
    reasons.push(`VGM ${stock.vgmGrade} (${Math.round(vgmScore)})`);
  } else if (vgmScore >= 55) {
    reasons.push(`VGM ${Math.round(vgmScore)}`);
  }

  const piotroski =
    typeof stock.piotroskiFScore === 'number' && Number.isFinite(stock.piotroskiFScore)
      ? stock.piotroskiFScore
      : null;
  if (piotroski !== null && piotroski >= 6) {
    reasons.push(`F-Score ${piotroski}/9`);
  }

  const criticalFlags = (stock.forensicProfile?.activeRedFlags ?? []).filter(
    (f) => f.severity === 'CRITICAL'
  );
  const beneishHighRisk = stock.beneishRiskFlag === 'HIGH RISK';
  const pledgePct = Number.isFinite(stock.promoterPledgePct) ? stock.promoterPledgePct : 0;

  const mfNetBuying = Boolean(
    mfOwnership &&
      (mfOwnership.net1mValueCr > 0 ||
        mfOwnership.newEntriesCount + mfOwnership.increasedCount >
          mfOwnership.reducedCount + mfOwnership.exitsCount)
  );
  const institutionalBacked =
    mfNetBuying || (stock.deliveryPct ?? 0) >= 50 || (stock.mfHoldingPct ?? 0) >= 8;

  if (mfNetBuying) {
    reasons.push('MF Net Buy');
  } else if ((stock.deliveryPct ?? 0) >= 50) {
    reasons.push(`Del ${Math.round(stock.deliveryPct)}%`);
  }

  if (rrgQuadrant === 'LEADING' || rrgQuadrant === 'IMPROVING') {
    reasons.push(`RRG ${rrgQuadrant}`);
  }

  if (preset === 'BALANCED_QUALITY') {
    if (!isVgmQualityBalanced) {
      blockers.push(`Weak VGM ${stock.vgmGrade} (${Math.round(vgmScore)})`);
    }
    if (piotroski !== null && piotroski < 5) {
      blockers.push(`Low Piotroski (${piotroski}/9)`);
    }
    if (beneishHighRisk) {
      blockers.push('Beneish HIGH RISK');
    }
    if (criticalFlags.length > 0) {
      blockers.push(`${criticalFlags.length} Critical Forensic Flag(s)`);
    }
    if (pledgePct >= 15) {
      blockers.push(`High Pledge (${pledgePct.toFixed(1)}%)`);
    }
    if (rrgQuadrant === 'LAGGING') {
      blockers.push('Sector LAGGING');
    }
  } else if (preset === 'STRICT_INSTITUTIONAL') {
    if (!isVgmAb) {
      blockers.push(`Needs VGM A/B (is ${stock.vgmGrade})`);
    }
    if (piotroski !== null && piotroski < 6) {
      blockers.push(`Piotroski < 6 (${piotroski}/9)`);
    }
    if (beneishHighRisk) {
      blockers.push('Beneish HIGH RISK');
    }
    if (criticalFlags.length > 0) {
      blockers.push(`${criticalFlags.length} Critical Forensic Flag(s)`);
    }
    if (pledgePct >= 10) {
      blockers.push(`Pledge ≥ 10% (${pledgePct.toFixed(1)}%)`);
    }
    if (rrgQuadrant !== null && rrgQuadrant !== 'LEADING' && rrgQuadrant !== 'IMPROVING') {
      blockers.push(`Sector ${rrgQuadrant}`);
    }
    if (!institutionalBacked) {
      blockers.push('No Inst. Backing');
    }
  }

  // Weighted 0-100 Fundamental Quality Score
  const vgmPart = Math.min(45, Math.max(0, (vgmScore / 100) * 45));
  const pioPart = piotroski !== null ? Math.min(20, (piotroski / 9) * 20) : 12;
  const forensicPart =
    beneishHighRisk || criticalFlags.length > 0 ? 0 : pledgePct >= 15 ? 5 : 15;
  const rrgPart =
    rrgQuadrant === 'LEADING'
      ? 12
      : rrgQuadrant === 'IMPROVING'
      ? 10
      : rrgQuadrant === 'WEAKENING'
      ? 4
      : rrgQuadrant === 'LAGGING'
      ? 0
      : 6;
  const instPart = mfNetBuying ? 8 : institutionalBacked ? 6 : 2;

  const fundamentalScore = Math.round(
    Math.min(100, Math.max(0, vgmPart + pioPart + forensicPart + rrgPart + instPart))
  );

  return {
    ticker,
    fundamentalPassed: preset === 'OFF' ? true : blockers.length === 0,
    fundamentalScore,
    fundamentalReasons: reasons,
    fundamentalBlockers: blockers,
    rrgQuadrant,
    institutionalBacked,
  };
}

export function evaluateTechnoFundaUniverse(params: {
  stocks: StockRecord[];
  preset: TechnoFundaPreset;
  sectorRrgMap?: Map<string, RrgQuadrant>;
  ownershipMap?: Record<string, StockMfOwnership>;
}): {
  resultsByTicker: Map<string, TechnoFundaGateResult>;
  passedTickers: string[];
} {
  const resultsByTicker = new Map<string, TechnoFundaGateResult>();
  const passedTickers: string[] = [];

  for (const stock of params.stocks) {
    const ticker = stock.ticker.trim().toUpperCase();
    const rrgQuadrant = stock.sector
      ? params.sectorRrgMap?.get(stock.sector) ?? null
      : null;
    const mfOwnership = params.ownershipMap?.[ticker] ?? null;
    const res = evaluateTechnoFundaGateForStock({
      stock,
      preset: params.preset,
      rrgQuadrant,
      mfOwnership,
    });
    resultsByTicker.set(ticker, res);
    if (res.fundamentalPassed) {
      passedTickers.push(ticker);
    }
  }

  return { resultsByTicker, passedTickers };
}
