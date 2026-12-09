import { Type, type GoogleGenAI } from '@google/genai';
import type {
  Grade,
  NlScreenerFilterField,
  NlScreenerOperator,
  NlScreenerParseResult,
  NlScreenerPill,
  NlScreenerPillCategory,
  NlScreenerPreset,
  SectorName,
  StockRecord,
} from "../../src/types/market.ts";
import { getStockIntradayRvol, getStockSwingRvol } from '../engines/vgmEngine.ts';

export const NL_SCREENER_MODEL = 'gemini-3.5-flash-lite';
export const NL_SCREENER_TIMEOUT_MS = 4000;

const VALID_GRADES: Grade[] = ['A', 'B', 'C', 'D', 'F'];
const VALID_SECTORS: SectorName[] = ['IT', 'Metals', 'BFSI', 'Auto', 'Pharma', 'FMCG'];

export const FIELD_METADATA: Record<
  NlScreenerFilterField,
  { shortLabel: string; unit: string; category: NlScreenerPillCategory }
> = {
  vgmGrade: { shortLabel: 'VGM Grade', unit: '', category: 'VGM' },
  sector: { shortLabel: 'Sector', unit: '', category: 'Sector' },
  rocePct: { shortLabel: 'ROCE', unit: '%', category: 'Quality' },
  roePct: { shortLabel: 'ROE', unit: '%', category: 'Quality' },
  fwdPe: { shortLabel: 'Fwd P/E', unit: 'x', category: 'Valuation' },
  pbRatio: { shortLabel: 'P/B', unit: 'x', category: 'Valuation' },
  evEbitda: { shortLabel: 'EV/EBITDA', unit: 'x', category: 'Valuation' },
  deliveryPct: { shortLabel: 'Delivery', unit: '%', category: 'Technical' },
  above200Dma: { shortLabel: 'Price vs 200-DMA', unit: '', category: 'Technical' },
  above50Dma: { shortLabel: 'Price vs 50-DMA', unit: '', category: 'Technical' },
  beneishZone: { shortLabel: 'Beneish M-Score', unit: '', category: 'Forensics' },
  piotroskiScore: { shortLabel: 'Piotroski F-Score', unit: '/9', category: 'Forensics' },
  altmanZone: { shortLabel: 'Altman Z-Score', unit: '', category: 'Forensics' },
  promoterPledgePct: { shortLabel: 'Promoter Pledge', unit: '%', category: 'Forensics' },
  dividendYieldPct: { shortLabel: 'Div Yield', unit: '%', category: 'Valuation' },
  marketCapCr: { shortLabel: 'Mkt Cap', unit: ' Cr', category: 'Valuation' },
  patCagr3yPct: { shortLabel: '3Y PAT CAGR', unit: '%', category: 'Quality' },
  epsGrowthPct: { shortLabel: 'EPS Growth', unit: '%', category: 'Quality' },
  change1mPct: { shortLabel: '1M Return', unit: '%', category: 'Technical' },
  change5dPct: { shortLabel: '5D Return', unit: '%', category: 'Technical' },
  mLongTermScore: { shortLabel: 'LT Momentum', unit: '', category: 'VGM' },
  mMediumTermScore: { shortLabel: 'MT Momentum', unit: '', category: 'VGM' },
  mSwingScore: { shortLabel: 'Swing Momentum', unit: '', category: 'VGM' },
  mIntradayScore: { shortLabel: 'Intraday Momentum', unit: '', category: 'VGM' },
  momentumAlignment: { shortLabel: 'Momentum Align', unit: '', category: 'VGM' },
  swingRvol: { shortLabel: 'Swing RVol', unit: 'x', category: 'Technical' },
  intradayRvol: { shortLabel: 'Intraday RVol', unit: 'x', category: 'Technical' },
  beta: { shortLabel: 'Beta', unit: 'x', category: 'Technical' },
};

const ALIGNMENT_LABELS: Record<string, string> = {
  ALL_HORIZON_LEADER: 'All-Horizon Leader',
  PULLBACK_IN_UPTREND: 'Pullback in Uptrend',
  EARLY_TURNAROUND: 'Early Turnaround',
  OVEREXTENDED_CLIMAX: 'Overextended / Spike',
  DOWNTREND_WEAKNESS: 'Downtrend Weakness',
  MIXED_DRIFT: 'Mixed / Consolidation',
};

export function formatPillLabel(
  field: NlScreenerFilterField,
  operator: NlScreenerOperator,
  value: number | string | boolean | string[]
): string {
  const meta = FIELD_METADATA[field];
  if (field === 'above200Dma') {
    return value ? 'Above 200-DMA' : 'Below 200-DMA';
  }
  if (field === 'above50Dma') {
    return value ? 'Above 50-DMA' : 'Below 50-DMA';
  }
  if (field === 'beneishZone') {
    return `Beneish: ${String(value)}`;
  }
  if (field === 'altmanZone') {
    return `Altman Z: ${String(value)}`;
  }
  if (field === 'momentumAlignment') {
    const key = String(value).toUpperCase();
    return `Align: ${ALIGNMENT_LABELS[key] ?? key}`;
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

export function createScreenerPill(
  field: NlScreenerFilterField,
  operator: NlScreenerOperator,
  value: number | string | boolean | string[]
): NlScreenerPill {
  return {
    id: `${field}_${operator}_${Array.isArray(value) ? value.join('_') : String(value)}`,
    field,
    operator,
    value,
    label: formatPillLabel(field, operator, value),
    category: FIELD_METADATA[field].category,
  };
}

export const NL_SCREENER_PRESETS: NlScreenerPreset[] = [
  {
    id: 'preset_quality_compounders',
    name: 'Quality Compounders (LT)',
    description: 'VGM A/B · LT Momentum ≥ 60 · ROCE ≥ 20% · Fwd P/E ≤ 30x · Clean Beneish · >200D',
    query:
      'VGM Grade A or B stocks with long term momentum >= 60, ROCE > 20%, Fwd P/E < 30, Clean Beneish M-Score, and price above 200 DMA',
    momentumHorizon: 'longTerm',
    pills: [
      createScreenerPill('vgmGrade', 'in', ['A', 'B']),
      createScreenerPill('mLongTermScore', 'gte', 60),
      createScreenerPill('rocePct', 'gte', 20),
      createScreenerPill('fwdPe', 'lte', 30),
      createScreenerPill('beneishZone', 'eq', 'CLEAN'),
      createScreenerPill('above200Dma', 'eq', true),
    ],
  },
  {
    id: 'preset_deep_value_piotroski',
    name: 'Deep Value + High Piotroski',
    description: 'Fwd P/E ≤ 22x · Piotroski F-Score ≥ 7 · Clean Beneish M-Score',
    query: 'Deep value stocks with Fwd P/E < 22, Piotroski F-Score >= 7, and clean Beneish M-Score',
    momentumHorizon: 'canonical',
    pills: [
      createScreenerPill('fwdPe', 'lte', 22),
      createScreenerPill('piotroskiScore', 'gte', 7),
      createScreenerPill('beneishZone', 'eq', 'CLEAN'),
    ],
  },
  {
    id: 'preset_high_delivery_momentum',
    name: 'High Delivery Momentum (MT)',
    description: 'MT Momentum ≥ 60 · Delivery ≥ 55% · Above 200-DMA · 1M Return ≥ 2%',
    query:
      'High delivery > 55% stocks with medium term momentum >= 60, above 200 DMA, and 1M return > 2%',
    momentumHorizon: 'mediumTerm',
    pills: [
      createScreenerPill('mMediumTermScore', 'gte', 60),
      createScreenerPill('deliveryPct', 'gte', 55),
      createScreenerPill('above200Dma', 'eq', true),
      createScreenerPill('change1mPct', 'gte', 2),
    ],
  },
  {
    id: 'preset_low_leverage_roe',
    name: 'Low-Leverage ROE Leaders',
    description: 'ROE ≥ 20% · Safe Altman Z-Score · Promoter Pledge ≤ 5%',
    query: 'Low-leverage ROE leaders with ROE > 20%, Safe Altman Z-Score, and promoter pledge < 5%',
    momentumHorizon: 'longTerm',
    pills: [
      createScreenerPill('roePct', 'gte', 20),
      createScreenerPill('altmanZone', 'eq', 'Safe'),
      createScreenerPill('promoterPledgePct', 'lte', 5),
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
      createScreenerPill('mLongTermScore', 'gte', 65),
      createScreenerPill('mMediumTermScore', 'gte', 60),
      createScreenerPill('momentumAlignment', 'eq', 'PULLBACK_IN_UPTREND'),
    ],
  },
  {
    id: 'preset_swing_rvol_movers',
    name: 'Swing High-RVol Movers',
    description: 'Swing Momentum ≥ 65 · Swing RVol ≥ 1.5x · 5D Return ≥ 2% · Above 50-DMA',
    query: 'Swing movers with swing momentum >= 65, swing rvol >= 1.5, 5d return >= 2%, above 50 dma',
    momentumHorizon: 'swing',
    defaultSortBy: 'swingRvol',
    pills: [
      createScreenerPill('mSwingScore', 'gte', 65),
      createScreenerPill('swingRvol', 'gte', 1.5),
      createScreenerPill('change5dPct', 'gte', 2),
      createScreenerPill('above50Dma', 'eq', true),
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
      createScreenerPill('mIntradayScore', 'gte', 60),
      createScreenerPill('intradayRvol', 'gte', 1.5),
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
      createScreenerPill('mSwingScore', 'lte', 35),
      createScreenerPill('swingRvol', 'gte', 1.5),
      createScreenerPill('change5dPct', 'lte', -2),
      createScreenerPill('above50Dma', 'eq', false),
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
      createScreenerPill('mLongTermScore', 'lte', 35),
      createScreenerPill('above200Dma', 'eq', false),
      createScreenerPill('above50Dma', 'eq', false),
      createScreenerPill('change1mPct', 'lte', -3),
    ],
  },
];

function extractNumericThreshold(
  text: string,
  patterns: RegExp[]
): { operator: 'gte' | 'lte'; value: number } | null {
  for (const rx of patterns) {
    const m = rx.exec(text);
    if (!m) continue;
    const rawOp = (m[1] ?? '').toLowerCase();
    const numStr = (m[2] ?? '').replace(/,/g, '');
    const val = Number(numStr);
    if (!Number.isFinite(val)) continue;
    const isLte = /<|<=|below|under|less|max|at most/i.test(rawOp);
    return { operator: isLte ? 'lte' : 'gte', value: val };
  }
  return null;
}

/**
 * Pure deterministic regex/keyword parser fallback for natural-language Indian equity queries.
 * Executes in <2ms and guarantees reliable filter pills even if Gemini times out or is unavailable.
 */
export function parseNaturalLanguageQueryDeterministic(rawQuery: string): NlScreenerPill[] {
  const query = rawQuery.trim();
  if (!query) return [];
  const lower = query.toLowerCase();
  const pills: NlScreenerPill[] = [];
  const seenFields = new Set<NlScreenerFilterField>();

  const pushUnique = (pill: NlScreenerPill) => {
    if (!seenFields.has(pill.field)) {
      seenFields.add(pill.field);
      pills.push(pill);
    }
  };

  // 1. VGM Grades (e.g., "VGM Grade A or B", "VGM A/B", "VGM A")
  const vgmMatch = /vgm(?:\s+grade)?\s*(?:is|in|=|:)?\s*([abcfd](?:\s*(?:or|\/|,|&|and)\s*[abcfd])*)/i.exec(
    query
  );
  if (vgmMatch) {
    const letters = Array.from(
      new Set(
        vgmMatch[1]
          .toUpperCase()
          .split(/[^A-F]+/)
          .filter((c): c is Grade => VALID_GRADES.includes(c as Grade))
      )
    );
    if (letters.length > 0) {
      pushUnique(createScreenerPill('vgmGrade', 'in', letters));
    }
  } else if (/\btop\s+vgm\b|\bgrade\s+a\s+or\s+b\b/i.test(lower)) {
    pushUnique(createScreenerPill('vgmGrade', 'in', ['A', 'B']));
  }

  // 2. Sectors
  const matchedSectors: SectorName[] = [];
  if (/\bit\b|\btech(?:nology)?\b|\bsoftware\b/i.test(lower)) matchedSectors.push('IT');
  if (/\bmetal(?:s)?\b|\baluminium\b|\bzinc\b|\bmining\b/i.test(lower)) matchedSectors.push('Metals');
  if (/\bbfsi\b|\bbank(?:s|ing)?\b|\bnbfc(?:s)?\b|\bfinancial(?:s)?\b/i.test(lower))
    matchedSectors.push('BFSI');
  if (/\bauto(?:mobile|s)?\b|\boem\b/i.test(lower)) matchedSectors.push('Auto');
  if (/\bpharma(?:ceutical)?\b|\bhealthcare\b/i.test(lower)) matchedSectors.push('Pharma');
  if (/\bfmcg\b|\bconsumer\b/i.test(lower)) matchedSectors.push('FMCG');
  if (matchedSectors.length > 0) {
    pushUnique(createScreenerPill('sector', 'in', Array.from(new Set(matchedSectors))));
  }

  // 3. ROCE
  const roce = extractNumericThreshold(query, [
    /roce\s*(>=|<=|>|<|=|above|over|below|under|greater than|less than|at least|at most)\s*(\d+(?:\.\d+)?)\s*%?/i,
  ]);
  if (roce) {
    pushUnique(createScreenerPill('rocePct', roce.operator, roce.value));
  }

  // 4. ROE
  const roe = extractNumericThreshold(query, [
    /\broe\s*(>=|<=|>|<|=|above|over|below|under|greater than|less than|at least|at most)\s*(\d+(?:\.\d+)?)\s*%?/i,
  ]);
  if (roe) {
    pushUnique(createScreenerPill('roePct', roe.operator, roe.value));
  } else if (/high\s+roe|roe\s+leaders/i.test(lower)) {
    pushUnique(createScreenerPill('roePct', 'gte', 20));
  }

  // 5. Fwd P/E
  const pe = extractNumericThreshold(query, [
    /(?:fwd\s*|forward\s*)?p\/?e\s*(>=|<=|>|<|=|above|over|below|under|greater than|less than|at most|max)\s*(\d+(?:\.\d+)?)x?/i,
  ]);
  if (pe) {
    pushUnique(createScreenerPill('fwdPe', pe.operator, pe.value));
  } else if (/deep\s+value|cheap\s+valuation|low\s+p\/?e/i.test(lower)) {
    pushUnique(createScreenerPill('fwdPe', 'lte', 22));
  }

  // 6. P/B Ratio
  const pb = extractNumericThreshold(query, [
    /\bp\/?b\s*(>=|<=|>|<|=|above|over|below|under|less than|max)\s*(\d+(?:\.\d+)?)x?/i,
  ]);
  if (pb) {
    pushUnique(createScreenerPill('pbRatio', pb.operator, pb.value));
  }

  // 7. EV/EBITDA
  const ev = extractNumericThreshold(query, [
    /ev\s*\/?\s*ebitda\s*(>=|<=|>|<|=|above|over|below|under|less than|max)\s*(\d+(?:\.\d+)?)x?/i,
  ]);
  if (ev) {
    pushUnique(createScreenerPill('evEbitda', ev.operator, ev.value));
  }

  // 8. Delivery %
  const deliv = extractNumericThreshold(query, [
    /delivery(?:\s*%)?\s*(>=|<=|>|<|=|above|over|below|under|at least)\s*(\d+(?:\.\d+)?)\s*%?/i,
  ]);
  if (deliv) {
    pushUnique(createScreenerPill('deliveryPct', deliv.operator, deliv.value));
  } else if (/high\s+delivery/i.test(lower)) {
    pushUnique(createScreenerPill('deliveryPct', 'gte', 65));
  }

  // 9. Moving Averages (200-DMA / 50-DMA)
  if (/above\s+(?:the\s+)?200[\s-]?dma|>\s*200[\s-]?dma/i.test(lower)) {
    pushUnique(createScreenerPill('above200Dma', 'eq', true));
  } else if (/below\s+(?:the\s+)?200[\s-]?dma|<\s*200[\s-]?dma/i.test(lower)) {
    pushUnique(createScreenerPill('above200Dma', 'eq', false));
  }
  if (/above\s+(?:the\s+)?50[\s-]?dma|>\s*50[\s-]?dma/i.test(lower)) {
    pushUnique(createScreenerPill('above50Dma', 'eq', true));
  }

  // 10. Beneish M-Score
  if (/clean\s+(?:beneish|m[\s-]?score)|beneish\s+(?:is\s+)?clean|no\s+forensic\s+flags/i.test(lower)) {
    pushUnique(createScreenerPill('beneishZone', 'eq', 'CLEAN'));
  } else if (/beneish\s+high\s+risk|manipulation\s+risk/i.test(lower)) {
    pushUnique(createScreenerPill('beneishZone', 'eq', 'HIGH RISK'));
  }

  // 11. Piotroski F-Score
  const fScore = extractNumericThreshold(query, [
    /(?:piotroski(?:\s+f[\s-]?score)?|f[\s-]?score)\s*(>=|<=|>|<|=|above|over|at least)\s*(\d+)/i,
  ]);
  if (fScore) {
    pushUnique(createScreenerPill('piotroskiScore', fScore.operator, fScore.value));
  } else if (/high\s+piotroski|strong\s+f[\s-]?score/i.test(lower)) {
    pushUnique(createScreenerPill('piotroskiScore', 'gte', 7));
  }

  // 12. Altman Z-Score
  if (/safe\s+altman|altman\s+z?(?:[\s-]?score)?\s*(?:safe|>\s*2\.99)|low[\s-]leverage/i.test(lower)) {
    pushUnique(createScreenerPill('altmanZone', 'eq', 'Safe'));
  }

  // 13. Promoter Pledge %
  const pledge = extractNumericThreshold(query, [
    /(?:promoter\s+)?pledge\s*(>=|<=|>|<|=|below|under|less than|above|over|max)\s*(\d+(?:\.\d+)?)\s*%?/i,
  ]);
  if (pledge) {
    pushUnique(createScreenerPill('promoterPledgePct', pledge.operator, pledge.value));
  } else if (/zero\s+pledge|no\s+pledge|unpledged/i.test(lower)) {
    pushUnique(createScreenerPill('promoterPledgePct', 'lte', 0));
  } else if (/low\s+pledge|low[\s-]leverage/i.test(lower)) {
    pushUnique(createScreenerPill('promoterPledgePct', 'lte', 5));
  }

  // 14. Dividend Yield %
  const divYield = extractNumericThreshold(query, [
    /(?:div(?:idend)?\s+yield)\s*(>=|<=|>|<|=|above|over|at least)\s*(\d+(?:\.\d+)?)\s*%?/i,
  ]);
  if (divYield) {
    pushUnique(createScreenerPill('dividendYieldPct', divYield.operator, divYield.value));
  } else if (/high\s+dividend/i.test(lower)) {
    pushUnique(createScreenerPill('dividendYieldPct', 'gte', 2));
  }

  // 15. 3Y PAT CAGR & EPS Growth
  const pat = extractNumericThreshold(query, [
    /(?:3y\s+)?pat\s*(?:cagr|growth)\s*(>=|<=|>|<|=|above|over|at least)\s*(\d+(?:\.\d+)?)\s*%?/i,
  ]);
  if (pat) {
    pushUnique(createScreenerPill('patCagr3yPct', pat.operator, pat.value));
  }
  const eps = extractNumericThreshold(query, [
    /eps\s+growth\s*(>=|<=|>|<|=|above|over|at least)\s*(\d+(?:\.\d+)?)\s*%?/i,
  ]);
  if (eps) {
    pushUnique(createScreenerPill('epsGrowthPct', eps.operator, eps.value));
  }

  // 16. 1M Return / Momentum
  const ret1m = extractNumericThreshold(query, [
    /1m\s*(?:return|momentum|gain)\s*(>=|<=|>|<|=|above|over|below|under)\s*(-?\d+(?:\.\d+)?)\s*%?/i,
  ]);
  if (ret1m) {
    pushUnique(createScreenerPill('change1mPct', ret1m.operator, ret1m.value));
  } else if (/momentum\s+leaders|strong\s+momentum/i.test(lower)) {
    pushUnique(createScreenerPill('change1mPct', 'gte', 4));
  }

  // 16b. 5D Return & 4-Horizon Momentum Scores / Alignment
  const ret5d = extractNumericThreshold(query, [
    /5d\s*(?:return|momentum|gain)\s*(>=|<=|>|<|=|above|over|below|under)\s*(-?\d+(?:\.\d+)?)\s*%?/i,
  ]);
  if (ret5d) {
    pushUnique(createScreenerPill('change5dPct', ret5d.operator, ret5d.value));
  }

  const ltMom = extractNumericThreshold(query, [
    /(?:long[\s-]*term|lt)\s*(?:momentum|mom)\s*(>=|<=|>|<|=|above|over|below|under|at least|at most)\s*(\d+(?:\.\d+)?)/i,
  ]);
  if (ltMom) {
    pushUnique(createScreenerPill('mLongTermScore', ltMom.operator, ltMom.value));
  }

  const mtMom = extractNumericThreshold(query, [
    /(?:medium[\s-]*term|mt)\s*(?:momentum|mom)\s*(>=|<=|>|<|=|above|over|below|under|at least|at most)\s*(\d+(?:\.\d+)?)/i,
  ]);
  if (mtMom) {
    pushUnique(createScreenerPill('mMediumTermScore', mtMom.operator, mtMom.value));
  }

  const swMom = extractNumericThreshold(query, [
    /(?:swing)\s*(?:momentum|mom)\s*(>=|<=|>|<|=|above|over|below|under|at least|at most)\s*(\d+(?:\.\d+)?)/i,
  ]);
  if (swMom) {
    pushUnique(createScreenerPill('mSwingScore', swMom.operator, swMom.value));
  }

  const idMom = extractNumericThreshold(query, [
    /(?:intraday|session)\s*(?:momentum|mom)\s*(>=|<=|>|<|=|above|over|below|under|at least|at most)\s*(\d+(?:\.\d+)?)/i,
  ]);
  if (idMom) {
    pushUnique(createScreenerPill('mIntradayScore', idMom.operator, idMom.value));
  }

  if (/all[\s-]*horizon\s*leader/i.test(lower)) {
    pushUnique(createScreenerPill('momentumAlignment', 'eq', 'ALL_HORIZON_LEADER'));
  } else if (/pullback\s+in\s+uptrend|swing\s+pullback/i.test(lower)) {
    pushUnique(createScreenerPill('momentumAlignment', 'eq', 'PULLBACK_IN_UPTREND'));
  } else if (/early\s+turnaround/i.test(lower)) {
    pushUnique(createScreenerPill('momentumAlignment', 'eq', 'EARLY_TURNAROUND'));
  } else if (/overextended|climax\s+spike/i.test(lower)) {
    pushUnique(createScreenerPill('momentumAlignment', 'eq', 'OVEREXTENDED_CLIMAX'));
  }

  // 16c. Relative Volume (Swing RVol & Intraday RVol) + Movers
  const explicitIdRvol = extractNumericThreshold(query, [
    /(?:intraday|session)\s*(?:rvol|rel(?:ative)?\s*vol(?:ume)?)\s*(>=|<=|>|<|=|above|over|below|under|at least|at most)\s*(\d+(?:\.\d+)?)x?/i,
  ]);
  if (explicitIdRvol) {
    pushUnique(createScreenerPill('intradayRvol', explicitIdRvol.operator, explicitIdRvol.value));
  }

  const explicitSwRvol = extractNumericThreshold(query, [
    /swing\s*(?:rvol|rel(?:ative)?\s*vol(?:ume)?)\s*(>=|<=|>|<|=|above|over|below|under|at least|at most)\s*(\d+(?:\.\d+)?)x?/i,
  ]);
  if (explicitSwRvol) {
    pushUnique(createScreenerPill('swingRvol', explicitSwRvol.operator, explicitSwRvol.value));
  }

  if (!explicitIdRvol && !explicitSwRvol) {
    const genericRvol = extractNumericThreshold(query, [
      /(?:rvol|rel(?:ative)?\s*vol(?:ume)?)\s*(>=|<=|>|<|=|above|over|below|under|at least|at most)\s*(\d+(?:\.\d+)?)x?/i,
    ]);
    const isIntradayIntent = /\bintraday\b|\bsession\b|\blive\b/i.test(lower);
    if (genericRvol) {
      pushUnique(
        createScreenerPill(
          isIntradayIntent ? 'intradayRvol' : 'swingRvol',
          genericRvol.operator,
          genericRvol.value
        )
      );
    } else if (/high\s+rvol|rvol\s+movers|movers\s+with\s+high\s+rvol/i.test(lower)) {
      pushUnique(createScreenerPill(isIntradayIntent ? 'intradayRvol' : 'swingRvol', 'gte', 1.5));
      if (isIntradayIntent && !idMom) {
        pushUnique(createScreenerPill('mIntradayScore', 'gte', 60));
      } else if (!swMom && /\bswing\b|\bmover/i.test(lower)) {
        pushUnique(createScreenerPill('mSwingScore', 'gte', 60));
      }
    }
  }

  // 17. Beta
  const beta = extractNumericThreshold(query, [
    /\bbeta\s*(>=|<=|>|<|=|below|under|above|over)\s*(\d+(?:\.\d+)?)/i,
  ]);
  if (beta) {
    pushUnique(createScreenerPill('beta', beta.operator, beta.value));
  } else if (/low\s+beta|defensive/i.test(lower)) {
    pushUnique(createScreenerPill('beta', 'lte', 0.9));
  }

  // 18. Market Cap (Cr)
  const mcap = extractNumericThreshold(query, [
    /(?:mkt|market)\s*cap\s*(>=|<=|>|<|=|above|over|below|under)\s*₹?\s*(\d+(?:,\d+)*(?:\.\d+)?)\s*(?:cr)?/i,
  ]);
  if (mcap) {
    pushUnique(createScreenerPill('marketCapCr', mcap.operator, mcap.value));
  }

  return pills;
}

const NL_SCREENER_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    explanation: {
      type: Type.STRING,
      description: 'Concise 1-sentence summary of the applied institutional equity filters.',
    },
    filters: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          field: {
            type: Type.STRING,
            enum: Object.keys(FIELD_METADATA),
          },
          operator: {
            type: Type.STRING,
            enum: ['gte', 'lte', 'eq', 'in'],
          },
          numberValue: { type: Type.NUMBER },
          stringValue: { type: Type.STRING },
          booleanValue: { type: Type.BOOLEAN },
          listValue: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
          },
        },
        required: ['field', 'operator'],
      },
    },
  },
  required: ['explanation', 'filters'],
};

function sanitizeGeminiFilters(rawFilters: unknown): NlScreenerPill[] {
  if (!Array.isArray(rawFilters)) return [];
  const pills: NlScreenerPill[] = [];
  const seen = new Set<NlScreenerFilterField>();

  for (const raw of rawFilters) {
    if (!raw || typeof raw !== 'object') continue;
    const obj = raw as Record<string, unknown>;
    const field = String(obj.field ?? '') as NlScreenerFilterField;
    if (!(field in FIELD_METADATA) || seen.has(field)) continue;

    const rawOp = String(obj.operator ?? 'gte');
    const operator: NlScreenerOperator =
      rawOp === 'lte' || rawOp === 'eq' || rawOp === 'in' ? rawOp : 'gte';

    if (field === 'vgmGrade') {
      const candidates = Array.isArray(obj.listValue)
        ? obj.listValue
        : typeof obj.stringValue === 'string'
        ? obj.stringValue.split(/[\s,/]+/)
        : [];
      const grades = Array.from(
        new Set(
          candidates
            .map((v) => String(v ?? '').trim().toUpperCase())
            .filter((g): g is Grade => VALID_GRADES.includes(g as Grade))
        )
      );
      if (grades.length > 0) {
        seen.add(field);
        pills.push(createScreenerPill('vgmGrade', 'in', grades));
      }
      continue;
    }

    if (field === 'sector') {
      const candidates = Array.isArray(obj.listValue)
        ? obj.listValue
        : typeof obj.stringValue === 'string'
        ? obj.stringValue.split(/[\s,/]+/)
        : [];
      const sectors = Array.from(
        new Set(
          candidates
            .map((v) => String(v ?? '').trim())
            .map((s) => VALID_SECTORS.find((v) => v.toLowerCase() === s.toLowerCase()))
            .filter((s): s is SectorName => Boolean(s))
        )
      );
      if (sectors.length > 0) {
        seen.add(field);
        pills.push(createScreenerPill('sector', 'in', sectors));
      }
      continue;
    }

    if (field === 'above200Dma' || field === 'above50Dma') {
      const boolVal =
        typeof obj.booleanValue === 'boolean'
          ? obj.booleanValue
          : String(obj.stringValue ?? 'true').toLowerCase() !== 'false';
      seen.add(field);
      pills.push(createScreenerPill(field, 'eq', boolVal));
      continue;
    }

    if (field === 'beneishZone') {
      const rawZ = String(obj.stringValue ?? 'CLEAN').toUpperCase();
      const zone =
        rawZ.includes('HIGH') ? 'HIGH RISK' : rawZ.includes('GREY') ? 'GREY ZONE' : 'CLEAN';
      seen.add(field);
      pills.push(createScreenerPill('beneishZone', 'eq', zone));
      continue;
    }

    if (field === 'altmanZone') {
      const rawZ = String(obj.stringValue ?? 'Safe').toLowerCase();
      const zone = rawZ.includes('distress') ? 'Distress' : rawZ.includes('grey') ? 'Grey' : 'Safe';
      seen.add(field);
      pills.push(createScreenerPill('altmanZone', 'eq', zone));
      continue;
    }

    if (field === 'momentumAlignment') {
      const rawA = String(obj.stringValue ?? '').toUpperCase().replace(/[^A-Z_]/g, '');
      const valid = Object.keys(ALIGNMENT_LABELS).includes(rawA) ? rawA : 'ALL_HORIZON_LEADER';
      seen.add(field);
      pills.push(createScreenerPill('momentumAlignment', 'eq', valid));
      continue;
    }

    const numVal = Number(obj.numberValue ?? obj.stringValue);
    if (Number.isFinite(numVal)) {
      seen.add(field);
      pills.push(createScreenerPill(field, operator === 'lte' ? 'lte' : 'gte', numVal));
    }
  }

  return pills;
}

/**
 * Translates plain-English equity screening queries into structured, editable filter pills
 * using Gemini 3.5 Flash-Lite (thinkingBudget: 0, 4s timeout) with deterministic fallback.
 */
export async function parseNaturalLanguageScreen(
  ai: GoogleGenAI | null,
  rawQuery: string,
  options?: { timeoutMs?: number }
): Promise<NlScreenerParseResult> {
  const started = Date.now();
  const query = rawQuery.trim().slice(0, 320);
  const timeoutMs = options?.timeoutMs ?? NL_SCREENER_TIMEOUT_MS;

  const fallback = (): NlScreenerParseResult => {
    const pills = parseNaturalLanguageQueryDeterministic(query);
    return {
      query,
      pills,
      explanation:
        pills.length > 0
          ? `Translated ${pills.length} institutional screening rule${pills.length === 1 ? '' : 's'} via deterministic parser.`
          : 'No numeric or factor criteria detected. Try specifying VGM Grade, ROCE, Fwd P/E, Beneish, Piotroski, or 200-DMA.',
      parserSource: 'DETERMINISTIC_FALLBACK',
      modelUsed: 'deterministic-regex-v2',
      latencyMs: Math.max(1, Date.now() - started),
    };
  };

  if (!query || !ai) {
    return fallback();
  }

  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const geminiPromise = ai.models.generateContent({
      model: NL_SCREENER_MODEL,
      contents: `Translate this Indian Nifty 500 equity screening query into structured filter rules:\n"${query}"`,
      config: {
        systemInstruction:
          'You are a Mumbai institutional quant screener compiler. Extract ONLY explicit quantitative, VGM grade, sector, technical, or forensic filters from the user query into the JSON schema. For Beneish clean use beneishZone="CLEAN". For above 200 DMA use above200Dma=true. For VGM Grade A or B use field="vgmGrade", operator="in", listValue=["A","B"]. Keep explanation to 1 crisp sentence.',
        responseMimeType: 'application/json',
        responseSchema: NL_SCREENER_SCHEMA,
        thinkingConfig: { thinkingBudget: 0 },
      },
    });

    const timeoutPromise = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => reject(new Error('NL screener Gemini 4s timeout exceeded.')), timeoutMs);
    });

    const response = await Promise.race([geminiPromise, timeoutPromise]);
    if (timer) clearTimeout(timer);

    const cleaned = (response.text ?? '')
      .trim()
      .replace(/^```json\s*/i, '')
      .replace(/^```\s*/i, '')
      .replace(/\s*```$/i, '')
      .trim();

    if (!cleaned) return fallback();
    const parsed = JSON.parse(cleaned) as { explanation?: string; filters?: unknown };
    const geminiPills = sanitizeGeminiFilters(parsed.filters);

    if (geminiPills.length === 0) {
      return fallback();
    }

    return {
      query,
      pills: geminiPills,
      explanation:
        String(parsed.explanation ?? '').trim().slice(0, 200) ||
        `Applied ${geminiPills.length} institutional filter rules via Gemini Flash-Lite.`,
      parserSource: 'GEMINI_FLASH_LITE',
      modelUsed: NL_SCREENER_MODEL,
      latencyMs: Math.max(1, Date.now() - started),
    };
  } catch {
    if (timer) clearTimeout(timer);
    return fallback();
  }
}

/**
 * Pure filter evaluator shared between server and frontend ScreenerView.
 */
export function applyNlScreenerPills(
  stocks: StockRecord[],
  pills: NlScreenerPill[]
): StockRecord[] {
  if (pills.length === 0) return stocks;

  return stocks.filter((s) => {
    for (const pill of pills) {
      const fp = s.forensicProfile;

      switch (pill.field) {
        case 'vgmGrade': {
          const allowed = Array.isArray(pill.value)
            ? pill.value.map((v) => String(v).toUpperCase())
            : [String(pill.value).toUpperCase()];
          if (!allowed.includes(s.vgmGrade)) return false;
          break;
        }
        case 'sector': {
          const allowed = Array.isArray(pill.value)
            ? pill.value.map((v) => String(v).toLowerCase())
            : [String(pill.value).toLowerCase()];
          const sectorLabel = (s.sector && s.sector.trim() ? s.sector.trim() : 'Unclassified').toLowerCase();
          if (!allowed.includes(sectorLabel)) return false;
          break;
        }
        case 'above200Dma': {
          if (s.above200Dma !== Boolean(pill.value)) return false;
          break;
        }
        case 'above50Dma': {
          if (s.above50Dma !== Boolean(pill.value)) return false;
          break;
        }
        case 'beneishZone': {
          const target = String(pill.value).toUpperCase();
          if (fp?.isBfsi) {
            // BFSI banks/NBFCs are exempt from Beneish M-Score; count as CLEAN if no active forensic red flags
            if (target === 'CLEAN') {
              if (fp.activeRedFlags.length > 0) return false;
            } else {
              return false;
            }
          } else {
            const actualZone = fp?.beneish?.zone ?? 'CLEAN';
            if (actualZone !== target) return false;
          }
          break;
        }
        case 'piotroskiScore': {
          const threshold = Number(pill.value);
          const fScore =
            s.forensics && 'piotroskiScore' in s.forensics
              ? s.forensics.piotroskiScore
              : fp?.piotroski?.score ?? null;
          if (fScore === null) return false;
          if (pill.operator === 'lte' ? fScore > threshold : fScore < threshold) return false;
          break;
        }
        case 'altmanZone': {
          const target = String(pill.value);
          if (fp?.isBfsi) {
            const carOk = (fp.bfsiMetrics?.carPct ?? 0) >= 14 && fp.activeRedFlags.length === 0;
            if (target === 'Safe' && !carOk) return false;
            if (target !== 'Safe') return false;
          } else {
            const zone = fp?.altman?.zone ?? 'Safe';
            if (zone !== target) return false;
          }
          break;
        }
        case 'mLongTermScore':
        case 'mMediumTermScore':
        case 'mSwingScore':
        case 'mIntradayScore': {
          const horizons = s.vgmBreakdown?.momentumHorizons;
          const score =
            pill.field === 'mLongTermScore'
              ? horizons?.longTerm.score ?? null
              : pill.field === 'mMediumTermScore'
              ? horizons?.mediumTerm.score ?? null
              : pill.field === 'mSwingScore'
              ? horizons?.swing.score ?? null
              : horizons?.intraday.score ?? null;
          if (score === null) return false;
          const threshold = Number(pill.value);
          if (!Number.isFinite(threshold)) continue;
          if (pill.operator === 'gte' && score < threshold) return false;
          if (pill.operator === 'lte' && score > threshold) return false;
          if (pill.operator === 'eq' && Math.abs(score - threshold) > 0.5) return false;
          break;
        }
        case 'momentumAlignment': {
          const actual = s.vgmBreakdown?.momentumHorizons?.alignmentTag;
          if (actual !== String(pill.value)) return false;
          break;
        }
        case 'swingRvol': {
          const rvol = getStockSwingRvol(s);
          if (rvol === null) return false;
          const threshold = Number(pill.value);
          if (!Number.isFinite(threshold)) continue;
          if (pill.operator === 'gte' && rvol < threshold) return false;
          if (pill.operator === 'lte' && rvol > threshold) return false;
          if (pill.operator === 'eq' && Math.abs(rvol - threshold) > 0.05) return false;
          break;
        }
        case 'intradayRvol': {
          const rvol = getStockIntradayRvol(s);
          if (rvol === null) return false;
          const threshold = Number(pill.value);
          if (!Number.isFinite(threshold)) continue;
          if (pill.operator === 'gte' && rvol < threshold) return false;
          if (pill.operator === 'lte' && rvol > threshold) return false;
          if (pill.operator === 'eq' && Math.abs(rvol - threshold) > 0.05) return false;
          break;
        }
        default: {
          const metricVal = s[pill.field as keyof StockRecord];
          if (typeof metricVal !== 'number') {
            if (pill.field === 'change5dPct') return false;
            continue;
          }
          const threshold = Number(pill.value);
          if (!Number.isFinite(threshold)) continue;
          if (pill.operator === 'gte' && metricVal < threshold) return false;
          if (pill.operator === 'lte' && metricVal > threshold) return false;
          if (pill.operator === 'eq' && Math.abs(metricVal - threshold) > 0.01) return false;
          break;
        }
      }
    }
    return true;
  });
}
