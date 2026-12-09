import type {
  Grade,
  NlScreenerFilterField,
  NlScreenerOperator,
  NlScreenerPill,
  NlScreenerPillCategory,
  NlScreenerPreset,
  StockRecord,
} from '../types/market';
import { getStockIntradayRvol, getStockSwingRvol } from '../../server/engines/vgmEngine';
import { getDisplaySector, getStockPiotroskiScore } from './stockDisplay';

export const CLIENT_FIELD_META: Record<
  NlScreenerFilterField,
  { shortLabel: string; unit: string; category: NlScreenerPillCategory; numeric?: boolean }
> = {
  vgmGrade: { shortLabel: 'VGM Grade', unit: '', category: 'VGM' },
  sector: { shortLabel: 'Sector', unit: '', category: 'Sector' },
  rocePct: { shortLabel: 'ROCE', unit: '%', category: 'Quality', numeric: true },
  roePct: { shortLabel: 'ROE', unit: '%', category: 'Quality', numeric: true },
  fwdPe: { shortLabel: 'Fwd P/E', unit: 'x', category: 'Valuation', numeric: true },
  pbRatio: { shortLabel: 'P/B', unit: 'x', category: 'Valuation', numeric: true },
  evEbitda: { shortLabel: 'EV/EBITDA', unit: 'x', category: 'Valuation', numeric: true },
  deliveryPct: { shortLabel: 'Delivery', unit: '%', category: 'Technical', numeric: true },
  above200Dma: { shortLabel: 'Price vs 200-DMA', unit: '', category: 'Technical' },
  above50Dma: { shortLabel: 'Price vs 50-DMA', unit: '', category: 'Technical' },
  beneishZone: { shortLabel: 'Beneish M-Score', unit: '', category: 'Forensics' },
  piotroskiScore: { shortLabel: 'Piotroski F-Score', unit: '/9', category: 'Forensics', numeric: true },
  altmanZone: { shortLabel: 'Altman Z-Score', unit: '', category: 'Forensics' },
  promoterPledgePct: { shortLabel: 'Promoter Pledge', unit: '%', category: 'Forensics', numeric: true },
  dividendYieldPct: { shortLabel: 'Div Yield', unit: '%', category: 'Valuation', numeric: true },
  marketCapCr: { shortLabel: 'Mkt Cap', unit: ' Cr', category: 'Valuation', numeric: true },
  patCagr3yPct: { shortLabel: '3Y PAT CAGR', unit: '%', category: 'Quality', numeric: true },
  epsGrowthPct: { shortLabel: 'EPS Growth', unit: '%', category: 'Quality', numeric: true },
  change1mPct: { shortLabel: '1M Return', unit: '%', category: 'Technical', numeric: true },
  change5dPct: { shortLabel: '5D Return', unit: '%', category: 'Technical', numeric: true },
  mLongTermScore: { shortLabel: 'LT Momentum', unit: '', category: 'VGM', numeric: true },
  mMediumTermScore: { shortLabel: 'MT Momentum', unit: '', category: 'VGM', numeric: true },
  mSwingScore: { shortLabel: 'Swing Momentum', unit: '', category: 'VGM', numeric: true },
  mIntradayScore: { shortLabel: 'Intraday Momentum', unit: '', category: 'VGM', numeric: true },
  momentumAlignment: { shortLabel: 'Momentum Align', unit: '', category: 'VGM' },
  swingRvol: { shortLabel: 'Swing RVol', unit: 'x', category: 'Technical', numeric: true },
  intradayRvol: { shortLabel: 'Intraday RVol', unit: 'x', category: 'Technical', numeric: true },
  beta: { shortLabel: 'Beta', unit: 'x', category: 'Technical', numeric: true },
};

const CLIENT_ALIGNMENT_LABELS: Record<string, string> = {
  ALL_HORIZON_LEADER: 'All-Horizon Leader',
  PULLBACK_IN_UPTREND: 'Pullback in Uptrend',
  EARLY_TURNAROUND: 'Early Turnaround',
  OVEREXTENDED_CLIMAX: 'Overextended / Spike',
  DOWNTREND_WEAKNESS: 'Downtrend Weakness',
  MIXED_DRIFT: 'Mixed / Consolidation',
};

export function formatClientPillLabel(
  field: NlScreenerFilterField,
  operator: NlScreenerOperator,
  value: number | string | boolean | string[]
): string {
  const meta = CLIENT_FIELD_META[field];
  if (field === 'above200Dma') return value ? 'Above 200-DMA' : 'Below 200-DMA';
  if (field === 'above50Dma') return value ? 'Above 50-DMA' : 'Below 50-DMA';
  if (field === 'beneishZone') return `Beneish: ${String(value)}`;
  if (field === 'altmanZone') return `Altman Z: ${String(value)}`;
  if (field === 'momentumAlignment') {
    const key = String(value).toUpperCase();
    return `Align: ${CLIENT_ALIGNMENT_LABELS[key] ?? key}`;
  }
  if (field === 'vgmGrade') {
    const arr = Array.isArray(value) ? value : [String(value)];
    return `VGM ${arr.join(' / ')}`;
  }
  if (field === 'sector') {
    const arr = Array.isArray(value) ? value : [String(value)];
    return `Sector: ${arr.join(', ')}`;
  }
  const opSym = operator === 'gte' ? '≥' : operator === 'lte' ? '≤' : '=';
  if (field === 'marketCapCr' && typeof value === 'number') {
    return `Mkt Cap ${opSym} ₹${value.toLocaleString('en-IN')} Cr`;
  }
  return `${meta.shortLabel} ${opSym} ${value}${meta.unit}`;
}

export function buildClientPill(
  field: NlScreenerFilterField,
  operator: NlScreenerOperator,
  value: number | string | boolean | string[]
): NlScreenerPill {
  return {
    id: `${field}_${operator}_${Array.isArray(value) ? value.join('_') : String(value)}`,
    field,
    operator,
    value,
    label: formatClientPillLabel(field, operator, value),
    category: CLIENT_FIELD_META[field].category,
  };
}

export const DEFAULT_NL_PRESETS: NlScreenerPreset[] = [
  {
    id: 'preset_quality_compounders',
    name: 'Quality Compounders (LT)',
    description: 'VGM A/B · LT Momentum ≥ 60 · ROCE ≥ 20% · Fwd P/E ≤ 30x · Clean Beneish · >200D',
    query:
      'VGM Grade A or B stocks with long term momentum >= 60, ROCE > 20%, Fwd P/E < 30, Clean Beneish M-Score, and price above 200 DMA',
    momentumHorizon: 'longTerm',
    pills: [
      buildClientPill('vgmGrade', 'in', ['A', 'B']),
      buildClientPill('mLongTermScore', 'gte', 60),
      buildClientPill('rocePct', 'gte', 20),
      buildClientPill('fwdPe', 'lte', 30),
      buildClientPill('beneishZone', 'eq', 'CLEAN'),
      buildClientPill('above200Dma', 'eq', true),
    ],
  },
  {
    id: 'preset_deep_value_piotroski',
    name: 'Deep Value + High Piotroski',
    description: 'Fwd P/E ≤ 22x · Piotroski F-Score ≥ 7 · Clean Beneish M-Score',
    query:
      'Deep value stocks with Fwd P/E < 22, Piotroski F-Score >= 7, and clean Beneish M-Score',
    momentumHorizon: 'canonical',
    pills: [
      buildClientPill('fwdPe', 'lte', 22),
      buildClientPill('piotroskiScore', 'gte', 7),
      buildClientPill('beneishZone', 'eq', 'CLEAN'),
    ],
  },
  {
    id: 'preset_high_delivery_momentum',
    name: 'High Delivery Momentum (MT)',
    description: 'MT Momentum ≥ 60 · Delivery ≥ 55% · Above 200-DMA · 1M Return ≥ 2% · VGM A/B',
    query:
      'High delivery momentum stocks with medium term momentum >= 60, delivery > 55%, above 200 DMA, 1M return > 2%, VGM Grade A or B',
    momentumHorizon: 'mediumTerm',
    pills: [
      buildClientPill('mMediumTermScore', 'gte', 60),
      buildClientPill('deliveryPct', 'gte', 55),
      buildClientPill('above200Dma', 'eq', true),
      buildClientPill('change1mPct', 'gte', 2),
      buildClientPill('vgmGrade', 'in', ['A', 'B']),
    ],
  },
  {
    id: 'preset_low_leverage_roe',
    name: 'Low-Leverage ROE Leaders',
    description: 'ROE ≥ 18% · Altman Safe · Promoter Pledge ≤ 2% · Clean Beneish',
    query:
      'Low leverage ROE leaders with ROE > 18%, safe Altman Z-Score, zero pledge, clean Beneish M-Score',
    momentumHorizon: 'longTerm',
    pills: [
      buildClientPill('roePct', 'gte', 18),
      buildClientPill('altmanZone', 'eq', 'SAFE'),
      buildClientPill('promoterPledgePct', 'lte', 2),
      buildClientPill('beneishZone', 'eq', 'CLEAN'),
    ],
  },
  {
    id: 'preset_swing_pullback_leaders',
    name: 'Pullback in Uptrend (Swing)',
    description: 'LT Momentum ≥ 65 · MT Momentum ≥ 60 · Pullback in Uptrend Alignment',
    query:
      'Pullback in uptrend stocks with long term momentum >= 65 and medium term momentum >= 60',
    momentumHorizon: 'swing',
    pills: [
      buildClientPill('mLongTermScore', 'gte', 65),
      buildClientPill('mMediumTermScore', 'gte', 60),
      buildClientPill('momentumAlignment', 'eq', 'PULLBACK_IN_UPTREND'),
    ],
  },
  {
    id: 'preset_swing_rvol_movers',
    name: 'Swing High-RVol Movers',
    description: 'Swing Momentum ≥ 65 · Swing RVol ≥ 1.5x · 5D Return ≥ 2% · Above 50-DMA',
    query:
      'Swing movers with swing momentum >= 65, swing rvol >= 1.5, 5d return >= 2%, above 50 dma',
    momentumHorizon: 'swing',
    defaultSortBy: 'swingRvol',
    pills: [
      buildClientPill('mSwingScore', 'gte', 65),
      buildClientPill('swingRvol', 'gte', 1.5),
      buildClientPill('change5dPct', 'gte', 2),
      buildClientPill('above50Dma', 'eq', true),
    ],
  },
  {
    id: 'preset_intraday_rvol_movers',
    name: 'Intraday High-RVol Movers',
    description: 'Intraday Momentum ≥ 60 · Live Session RVol ≥ 1.5x (Yahoo RT / Fyers Only)',
    query: 'Intraday movers with intraday momentum >= 60 and intraday rvol >= 1.5',
    momentumHorizon: 'intraday',
    defaultSortBy: 'intradayRvol',
    pills: [
      buildClientPill('mIntradayScore', 'gte', 60),
      buildClientPill('intradayRvol', 'gte', 1.5),
    ],
  },
  {
    id: 'preset_bear_swing_rvol_breakdowns',
    name: '↓ Swing High-RVol Breakdowns (Short)',
    description: 'Swing Momentum ≤ 35 · Swing RVol ≥ 1.5x · 5D Return ≤ −2% · Below 50-DMA',
    query:
      'Bearish swing breakdowns with swing momentum <= 35, swing rvol >= 1.5, 5d return <= -2%, below 50 dma',
    momentumHorizon: 'swing',
    defaultSortBy: 'swingRvol',
    pills: [
      buildClientPill('mSwingScore', 'lte', 35),
      buildClientPill('swingRvol', 'gte', 1.5),
      buildClientPill('change5dPct', 'lte', -2),
      buildClientPill('above50Dma', 'eq', false),
    ],
  },
  {
    id: 'preset_bear_stage4_short',
    name: '↓ Stage-4 Structural Breakdown (LT Short)',
    description: 'LT Momentum ≤ 35 · Below 200-DMA & 50-DMA · 1M Return ≤ −3%',
    query:
      'Stage 4 bearish breakdown stocks with long term momentum <= 35, below 200 dma, below 50 dma, 1m return <= -3%',
    momentumHorizon: 'longTerm',
    pills: [
      buildClientPill('mLongTermScore', 'lte', 35),
      buildClientPill('above200Dma', 'eq', false),
      buildClientPill('above50Dma', 'eq', false),
      buildClientPill('change1mPct', 'lte', -3),
    ],
  },
];

export function applyClientNlPills(
  stocks: StockRecord[],
  pills: NlScreenerPill[]
): StockRecord[] {
  if (!pills || pills.length === 0) return stocks;

  return stocks.filter((s) =>
    pills.every((pill) => {
      const val = pill.value;
      switch (pill.field) {
        case 'vgmGrade': {
          const grades = Array.isArray(val) ? (val as Grade[]) : [String(val) as Grade];
          return grades.includes(s.vgmGrade);
        }
        case 'sector': {
          const sectors = (Array.isArray(val) ? val : [val]).map((v) => String(v).toLowerCase());
          return sectors.includes(getDisplaySector(s).toLowerCase());
        }
        case 'rocePct':
          return compareNum(s.rocePct, pill.operator, Number(val));
        case 'roePct':
          return compareNum(s.roePct, pill.operator, Number(val));
        case 'fwdPe':
          return compareNum(s.fwdPe, pill.operator, Number(val));
        case 'pbRatio':
          return compareNum(s.pbRatio, pill.operator, Number(val));
        case 'evEbitda':
          return compareNum(s.evEbitda, pill.operator, Number(val));
        case 'deliveryPct':
          return compareNum(s.deliveryPct, pill.operator, Number(val));
        case 'above200Dma':
          return s.above200Dma === Boolean(val);
        case 'above50Dma':
          return s.above50Dma === Boolean(val);
        case 'beneishZone': {
          const fp = s.forensicProfile;
          if (!fp) return true;
          if (fp.isBfsi) {
            return String(val) === 'CLEAN' ? fp.activeRedFlags.length === 0 : false;
          }
          return fp.beneish?.zone === String(val);
        }
        case 'piotroskiScore': {
          const score = getStockPiotroskiScore(s);
          if (score === null) return false;
          return compareNum(score, pill.operator, Number(val));
        }
        case 'altmanZone': {
          const fp = s.forensicProfile;
          if (!fp) return true;
          if (fp.isBfsi) {
            return String(val) === 'SAFE'
              ? (fp.bfsiMetrics?.carPct ?? 0) >= 15 && (fp.bfsiMetrics?.gnpaPct ?? 10) <= 3
              : false;
          }
          return fp.altman?.zone === String(val);
        }
        case 'promoterPledgePct':
          return compareNum(s.promoterPledgePct, pill.operator, Number(val));
        case 'dividendYieldPct':
          return compareNum(s.dividendYieldPct, pill.operator, Number(val));
        case 'marketCapCr':
          return compareNum(s.marketCapCr, pill.operator, Number(val));
        case 'patCagr3yPct':
          return compareNum(s.patCagr3yPct, pill.operator, Number(val));
        case 'epsGrowthPct':
          return compareNum(s.epsGrowthPct, pill.operator, Number(val));
        case 'change1mPct':
          return compareNum(s.change1mPct, pill.operator, Number(val));
        case 'change5dPct':
          return typeof s.change5dPct === 'number'
            ? compareNum(s.change5dPct, pill.operator, Number(val))
            : false;
        case 'mLongTermScore': {
          const score = s.vgmBreakdown?.momentumHorizons?.longTerm.score ?? null;
          return score !== null && compareNum(score, pill.operator, Number(val));
        }
        case 'mMediumTermScore': {
          const score = s.vgmBreakdown?.momentumHorizons?.mediumTerm.score ?? null;
          return score !== null && compareNum(score, pill.operator, Number(val));
        }
        case 'mSwingScore': {
          const score = s.vgmBreakdown?.momentumHorizons?.swing.score ?? null;
          return score !== null && compareNum(score, pill.operator, Number(val));
        }
        case 'mIntradayScore': {
          const score = s.vgmBreakdown?.momentumHorizons?.intraday.score ?? null;
          return score !== null && compareNum(score, pill.operator, Number(val));
        }
        case 'momentumAlignment':
          return s.vgmBreakdown?.momentumHorizons?.alignmentTag === String(val);
        case 'swingRvol': {
          const rvol = getStockSwingRvol(s);
          return rvol !== null && compareNum(rvol, pill.operator, Number(val));
        }
        case 'intradayRvol': {
          const rvol = getStockIntradayRvol(s);
          return rvol !== null && compareNum(rvol, pill.operator, Number(val));
        }
        case 'beta':
          return compareNum(s.beta, pill.operator, Number(val));
        default:
          return true;
      }
    })
  );
}

function compareNum(actual: number, op: NlScreenerOperator, target: number): boolean {
  if (!Number.isFinite(target)) return true;
  if (op === 'gte') return actual >= target;
  if (op === 'lte') return actual <= target;
  return Math.abs(actual - target) < 0.001;
}
