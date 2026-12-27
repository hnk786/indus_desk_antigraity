/**
 * Pure-TS Rule-Based Ethical / Shariah Compliance Screener (AAOIFI-inspired)
 * Zero hallucination: clearly marks stocks 'REVIEW' when sector/debt fields are missing.
 */

export type EthicalStatus = 'COMPLIANT' | 'NON_COMPLIANT' | 'REVIEW';

export interface EthicalCheckInput {
  ticker: string;
  name?: string;
  sector?: string;
  industry?: string;
  basicIndustry?: string;
  debtToEquity?: number | null;
  totalDebtCr?: number | null;
  marketCapCr?: number | null;
}

export interface EthicalCheckResult {
  status: EthicalStatus;
  badge: string;
  reasons: string[];
  debtRatioPct: number | null;
}

const EXCLUDED_KEYWORDS: Array<{ term: string; reason: string }> = [
  { term: 'bank', reason: 'Conventional banking (interest-based)' },
  { term: 'nbfc', reason: 'Non-banking financial lending (interest-based)' },
  { term: 'housing finance', reason: 'Interest-based housing finance' },
  { term: 'microfinance', reason: 'Interest-based microfinance' },
  { term: 'consumer finance', reason: 'Interest-based lending' },
  { term: 'insurance', reason: 'Conventional insurance' },
  { term: 'liquor', reason: 'Alcohol production/distribution' },
  { term: 'brewer', reason: 'Alcohol / breweries' },
  { term: 'distiller', reason: 'Alcohol / distilleries' },
  { term: 'winer', reason: 'Alcohol / wine' },
  { term: 'alcohol', reason: 'Alcohol business' },
  { term: 'tobacco', reason: 'Tobacco products' },
  { term: 'cigarette', reason: 'Tobacco / cigarettes' },
  { term: 'casino', reason: 'Gambling / casino' },
  { term: 'gambling', reason: 'Gambling' },
  { term: 'lottery', reason: 'Lottery / wagering' },
  { term: 'meat', reason: 'Non-halal / meat processing review' },
  { term: 'pork', reason: 'Pork-related business' },
  { term: 'defence', reason: 'Weapons / defense manufacturing' },
  { term: 'defense', reason: 'Weapons / defense manufacturing' },
  { term: 'ammunition', reason: 'Weapons / ammunition' },
];

/**
 * Ambiguous tickers/industries often hit false positives (e.g. "Power Bank"),
 * and financial exchanges/AMCs/brokers warrant manual screening ('REVIEW').
 */
const REVIEW_KEYWORDS: Array<{ term: string; reason: string }> = [
  { term: 'financial services', reason: 'Financial services — verify fee vs interest mix' },
  { term: 'capital market', reason: 'Broking/AMC/Exchange — verify Shariah fee ratio' },
  { term: 'hotel', reason: 'Hospitality — verify alcohol/non-halal revenue %' },
  { term: 'hospitality', reason: 'Hospitality — verify alcohol/non-halal revenue %' },
  { term: 'entertainment', reason: 'Media/Entertainment — verify content & ad mix' },
  { term: 'broadcasting', reason: 'Media/Broadcasting — verify content compliance' },
  { term: 'airlines', reason: 'Aviation — verify debt & ancillary alcohol mix' },
];

/** Known major Indian conventional lenders/alcohol/tobacco/insurance symbols (fast belt-and-suspenders check) */
const KNOWN_EXCLUDED_TICKERS = new Set([
  'HDFCBANK', 'ICICIBANK', 'SBIN', 'KOTAKBANK', 'AXISBANK', 'INDUSINDBK',
  'BANKBARODA', 'PNB', 'CANBK', 'UNIONBANK', 'IDFCFIRSTB', 'FEDERALBNK',
  'BANDHANBNK', 'AUBANK', 'YESBANK', 'RBLBANK', 'IDBI', 'INDIANB', 'BANKINDIA',
  'IOB', 'MAHABANK', 'CENTRALBK', 'UCOBANK', 'PSB', 'KARURVYSYA', 'CUB',
  'BAJFINANCE', 'BAJAJFINSV', 'JIOFIN', 'CHOLAFIN', 'SHRIRAMFIN', 'MUTHOOTFIN',
  'MANAPPURAM', 'LICHSGFIN', 'PNBHOUSING', 'CANFINHOME', 'RECLTD', 'PFC', 'IRFC',
  'HUDCO', 'POONAWALLA', 'LTF', 'M&MFIN', 'ABCAPITAL', 'SBICARD', 'HDFCLIFE',
  'SBILIFE', 'ICICIPRULI', 'ICICIGI', 'STARHEALTH', 'LICI', 'GICRE', 'NIACL',
  'ITC', 'GODFRYPHLP', 'VSTIND', 'UNITDSPR', 'UBL', 'RADICO', 'SULA', 'TIL',
  'HAL', 'BEL', 'BDL', 'MAZDOCK', 'COCHINSHIP', 'GRSE', 'PARAS', 'DATAPATTNS',
  'DELTACORP', 'NAZARA',
]);

/** Max permissible debt threshold: 33% (AAOIFI Debt / Market Cap) or D/E <= 0.33 proxy */
export const ETHICAL_MAX_DEBT_RATIO_PCT = 33;

export function evaluateStockEthicalCompliance(input: EthicalCheckInput): EthicalCheckResult {
  const ticker = (input.ticker || '').trim().toUpperCase();
  const textBlob = [input.sector, input.industry, input.basicIndustry, input.name]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();

  if (KNOWN_EXCLUDED_TICKERS.has(ticker)) {
    return {
      status: 'NON_COMPLIANT',
      badge: 'Excluded',
      reasons: ['Excluded sector (conventional finance, alcohol, tobacco, defense, or gaming)'],
      debtRatioPct: computeDebtRatioPct(input),
    };
  }

  for (const rule of EXCLUDED_KEYWORDS) {
    if (textBlob.includes(rule.term)) {
      return {
        status: 'NON_COMPLIANT',
        badge: 'Excluded',
        reasons: [rule.reason],
        debtRatioPct: computeDebtRatioPct(input),
      };
    }
  }

  const debtRatioPct = computeDebtRatioPct(input);
  if (debtRatioPct !== null && debtRatioPct > ETHICAL_MAX_DEBT_RATIO_PCT) {
    return {
      status: 'NON_COMPLIANT',
      badge: 'High Debt',
      reasons: [`Debt ratio ${debtRatioPct.toFixed(1)}% exceeds ${ETHICAL_MAX_DEBT_RATIO_PCT}% AAOIFI threshold`],
      debtRatioPct,
    };
  }

  const reviewReasons: string[] = [];
  for (const rule of REVIEW_KEYWORDS) {
    if (textBlob.includes(rule.term)) reviewReasons.push(rule.reason);
  }
  if (!textBlob) {
    reviewReasons.push('Sector metadata unavailable — verify business activity');
  }
  if (debtRatioPct === null) {
    reviewReasons.push('Debt ratio unavailable — verify Debt/Mkt Cap < 33%');
  }

  if (reviewReasons.length > 0) {
    return {
      status: 'REVIEW',
      badge: 'Review',
      reasons: reviewReasons,
      debtRatioPct,
    };
  }

  return {
    status: 'COMPLIANT',
    badge: 'Ethical ✓',
    reasons: [`Permissible sector & debt ratio ${debtRatioPct!.toFixed(1)}% ≤ ${ETHICAL_MAX_DEBT_RATIO_PCT}%`],
    debtRatioPct,
  };
}

function computeDebtRatioPct(input: EthicalCheckInput): number | null {
  if (
    typeof input.totalDebtCr === 'number' &&
    Number.isFinite(input.totalDebtCr) &&
    input.totalDebtCr >= 0 &&
    typeof input.marketCapCr === 'number' &&
    Number.isFinite(input.marketCapCr) &&
    input.marketCapCr > 0
  ) {
    return (input.totalDebtCr / input.marketCapCr) * 100;
  }
  if (
    typeof input.debtToEquity === 'number' &&
    Number.isFinite(input.debtToEquity) &&
    input.debtToEquity >= 0
  ) {
    // Convert D/E ratio (e.g. 0.25 -> 25%, or if already > 5 treat as percent)
    return input.debtToEquity <= 5 ? input.debtToEquity * 100 : input.debtToEquity;
  }
  return null;
}
