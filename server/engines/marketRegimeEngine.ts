export type MarketRegimeId =
  | 'STRONG_BULL_TREND'
  | 'GRINDING_UP'
  | 'SIDEWAYS_CHOP'
  | 'HIGH_VOL_CORRECTION'
  | 'CAPITULATION';

export interface MarketRegimeInput {
  pctAbove50Dma: number;
  pctAbove200Dma: number;
  indiaVix: number | null;
  advancesPct?: number | null;
  leadingSectorsCount?: number;
  totalSectorsCount?: number;
}

export interface MarketRegimeResult {
  regime: MarketRegimeId;
  label: string;
  score: number; // 0..100 bullishness
  sizingMultiplier: number; // 0.5..1.25
  vixZone: 'CALM' | 'NORMAL' | 'ELEVATED' | 'FEAR';
  headline: string;
  deskAdvice: {
    edgeDesk: string;
    thetaDesk: string;
    noCodeLab: string;
  };
  drivers: string[];
}

export function classifyMarketRegime(input: MarketRegimeInput): MarketRegimeResult {
  const dma50 = Math.max(0, Math.min(100, input.pctAbove50Dma));
  const dma200 = Math.max(0, Math.min(100, input.pctAbove200Dma));
  const vix = input.indiaVix !== null && Number.isFinite(input.indiaVix) ? input.indiaVix : 14;
  const adv = input.advancesPct !== null && input.advancesPct !== undefined ? input.advancesPct : 50;
  const leadingShare =
    input.leadingSectorsCount !== undefined && input.totalSectorsCount && input.totalSectorsCount > 0
      ? (input.leadingSectorsCount / input.totalSectorsCount) * 100
      : 35;

  const vixZone: MarketRegimeResult['vixZone'] =
    vix >= 22 ? 'FEAR' : vix >= 17 ? 'ELEVATED' : vix >= 12.5 ? 'NORMAL' : 'CALM';

  // Breadth (55%) + Trend (25%) + Vol (20%)
  const vixScore = vix <= 12 ? 90 : vix <= 16 ? 70 : vix <= 21 ? 40 : 15;
  const score = Math.round(dma50 * 0.35 + dma200 * 0.25 + adv * 0.15 + leadingShare * 0.1 + vixScore * 0.15);

  const drivers: string[] = [
    `${dma50.toFixed(0)}% above 50 DMA`,
    `${dma200.toFixed(0)}% above 200 DMA`,
    `India VIX ${vix.toFixed(1)} (${vixZone})`,
  ];

  if (dma50 >= 68 && dma200 >= 62 && vix < 18) {
    return {
      regime: 'STRONG_BULL_TREND',
      label: 'Strong Bull Trend',
      score,
      sizingMultiplier: 1.25,
      vixZone,
      headline: 'Broad risk-on participation with controlled volatility.',
      deskAdvice: {
        edgeDesk: 'Favor A++ breakout longs & trailing WHOLE_LOT_TRAIL targets.',
        thetaDesk: 'Prefer directional put credit spreads over short calls.',
        noCodeLab: 'Run Bullish GFS Pullback & Momentum Breakout presets.',
      },
      drivers,
    };
  }

  if (dma50 >= 50 && dma200 >= 48 && vix < 20) {
    return {
      regime: 'GRINDING_UP',
      label: 'Grinding Uptrend',
      score,
      sizingMultiplier: 1.0,
      vixZone,
      headline: 'Healthy upward drift; selectivity in leading sectors pays.',
      deskAdvice: {
        edgeDesk: 'Standard sizing on ORB ✓ & Leading RRG setups.',
        thetaDesk: 'Balanced defined-risk credit spreads where Broker VRP > 0.',
        noCodeLab: 'Focus on pullbacks to 20 EMA & RSI 40–60 consolidations.',
      },
      drivers,
    };
  }

  if (dma50 <= 22 && (vix >= 22 || dma200 <= 28)) {
    return {
      regime: 'CAPITULATION',
      label: 'Capitulation / High Fear',
      score,
      sizingMultiplier: 0.5,
      vixZone,
      headline: 'Extreme washed-out breadth — protect capital & stalk reversals.',
      deskAdvice: {
        edgeDesk: 'Cut sizing 50%; avoid chasing late breakdowns.',
        thetaDesk: 'High IV — strictly defined-risk wide wings only.',
        noCodeLab: 'Watch Oversold Mean-Reversion & Bearish-to-Bullish flips.',
      },
      drivers,
    };
  }

  if (dma50 < 40 || vix >= 18) {
    return {
      regime: 'HIGH_VOL_CORRECTION',
      label: 'High-Vol Correction',
      score,
      sizingMultiplier: 0.75,
      vixZone,
      headline: 'Distribution pressure & elevated intraday swings.',
      deskAdvice: {
        edgeDesk: 'Prioritize Bearish setups or strict hard-SL A++ shorts.',
        thetaDesk: 'Keep position risk tight; verify Broker IV & events.',
        noCodeLab: 'Use Bearish GFS & Breakdown presets with tight volume filter.',
      },
      drivers,
    };
  }

  return {
    regime: 'SIDEWAYS_CHOP',
    label: 'Sideways / Range Chop',
    score,
    sizingMultiplier: 0.75,
    vixZone,
    headline: 'Mixed breadth — breakouts fail faster, patience wins.',
    deskAdvice: {
      edgeDesk: 'Demand A++ confluence; book faster T1 targets.',
      thetaDesk: 'Prime zone for Calm Zone defined-risk range spreads (if VRP > 0).',
      noCodeLab: 'Use RSI Sideways (40–60) & MACD Flat (-20 to +20) scanners.',
    },
    drivers,
  };
}
