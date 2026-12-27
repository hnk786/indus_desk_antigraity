export interface FundamentalAlphaInput {
  quarterlyRevYoYPct?: number | null;
  quarterlyPatYoYPct?: number | null;
  revCagr3yPct?: number | null;
  patCagr3yPct?: number | null;
  rocePct?: number | null;
  roePct?: number | null;
  opmPct?: number | null;
  quarterlyOpmLatestPct?: number | null;
  fwdPe?: number | null;
  deliveryPct?: number | null;
  receivableDaysCurrent?: number | null;
  receivableDaysPrior?: number | null;
  promoterPledgePct?: number | null;
  fcfPositive?: boolean | null;
}

export interface FundamentalAlphaResult {
  score: number; // 0..100
  earningsAccelerationTag: 'ACCELERATING' | 'STEADY' | 'DECELERATING' | 'UNKNOWN';
  accountingQualityScore: number; // 0..100
  compounderTag: 'COMPOUNDER' | 'GROWTH' | 'QUALITY' | 'VALUE_TRAP' | 'MIXED';
  highlights: string[];
  redFlags: string[];
}

export function evaluateFundamentalAlpha(input: FundamentalAlphaInput): FundamentalAlphaResult {
  const highlights: string[] = [];
  const redFlags: string[] = [];

  // 1. Earnings Acceleration (2nd derivative: recent YoY vs 3Y CAGR)
  let accelScore = 50;
  let earningsAccelerationTag: FundamentalAlphaResult['earningsAccelerationTag'] = 'UNKNOWN';
  if (typeof input.quarterlyPatYoYPct === 'number' && typeof input.patCagr3yPct === 'number') {
    const diff = input.quarterlyPatYoYPct - input.patCagr3yPct;
    if (diff >= 10 && input.quarterlyPatYoYPct > 10) {
      earningsAccelerationTag = 'ACCELERATING';
      accelScore = 88;
      highlights.push(`PAT accelerating (${input.quarterlyPatYoYPct.toFixed(1)}% YoY vs ${input.patCagr3yPct.toFixed(1)}% 3Y CAGR)`);
    } else if (diff <= -10) {
      earningsAccelerationTag = 'DECELERATING';
      accelScore = 28;
      redFlags.push(`PAT decelerating (${input.quarterlyPatYoYPct.toFixed(1)}% YoY vs ${input.patCagr3yPct.toFixed(1)}% 3Y CAGR)`);
    } else {
      earningsAccelerationTag = 'STEADY';
      accelScore = 62;
    }
  }

  // 2. Margin Inflection
  if (typeof input.quarterlyOpmLatestPct === 'number' && typeof input.opmPct === 'number') {
    const opmDiffBps = (input.quarterlyOpmLatestPct - input.opmPct) * 100;
    if (opmDiffBps >= 150) {
      accelScore = Math.min(100, accelScore + 12);
      highlights.push(`OPM expanding +${Math.round(opmDiffBps)} bps vs baseline`);
    } else if (opmDiffBps <= -200) {
      accelScore = Math.max(0, accelScore - 15);
      redFlags.push(`OPM contracting ${Math.round(opmDiffBps)} bps`);
    }
  }

  // 3. Accounting Quality Composite (0..100)
  let aq = 80;
  if (typeof input.receivableDaysCurrent === 'number' && typeof input.receivableDaysPrior === 'number') {
    const creep = input.receivableDaysCurrent - input.receivableDaysPrior;
    if (creep >= 15) {
      aq -= 25;
      redFlags.push(`Receivable days jumped +${creep.toFixed(0)}d`);
    } else if (creep <= -5) {
      aq += 8;
      highlights.push(`Working capital improving (${creep.toFixed(0)}d)`);
    }
  }
  if (typeof input.promoterPledgePct === 'number') {
    if (input.promoterPledgePct >= 20) {
      aq -= 30;
      redFlags.push(`High promoter pledge (${input.promoterPledgePct.toFixed(1)}%)`);
    } else if (input.promoterPledgePct >= 5) {
      aq -= 12;
      redFlags.push(`Moderate promoter pledge (${input.promoterPledgePct.toFixed(1)}%)`);
    }
  }
  if (input.fcfPositive === true) aq += 10;
  else if (input.fcfPositive === false) {
    aq -= 15;
    redFlags.push('Negative TTM free cash flow');
  }
  const accountingQualityScore = Math.max(0, Math.min(100, Math.round(aq)));

  // 4. Compounder vs Value Trap (ROCE vs growth & valuation)
  const roce = typeof input.rocePct === 'number' ? input.rocePct : null;
  const salesG = typeof input.revCagr3yPct === 'number' ? input.revCagr3yPct : null;
  const pe = typeof input.fwdPe === 'number' ? input.fwdPe : null;

  let compounderTag: FundamentalAlphaResult['compounderTag'] = 'MIXED';
  let qualityScore = 55;
  if (roce !== null && roce >= 18 && salesG !== null && salesG >= 12) {
    compounderTag = 'COMPOUNDER';
    qualityScore = 90;
    highlights.push(`Compounder profile (ROCE ${roce.toFixed(1)}%, 3Y sales +${salesG.toFixed(1)}%)`);
  } else if (roce !== null && roce >= 16) {
    compounderTag = 'QUALITY';
    qualityScore = 76;
  } else if (salesG !== null && salesG >= 15) {
    compounderTag = 'GROWTH';
    qualityScore = 72;
  } else if (pe !== null && pe > 0 && pe < 12 && roce !== null && roce < 9) {
    compounderTag = 'VALUE_TRAP';
    qualityScore = 30;
    redFlags.push(`Low P/E (${pe.toFixed(1)}x) with weak ROCE (${roce.toFixed(1)}%) — potential value trap`);
  }

  const score = Math.round(accelScore * 0.35 + accountingQualityScore * 0.3 + qualityScore * 0.35);
  return {
    score: Math.max(0, Math.min(100, score)),
    earningsAccelerationTag,
    accountingQualityScore,
    compounderTag,
    highlights: highlights.slice(0, 4),
    redFlags: redFlags.slice(0, 4),
  };
}
