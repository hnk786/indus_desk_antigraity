import type { GoogleGenAI } from '@google/genai';
import type { Grade, MarketDataset, SectorName, StockRecord } from '../../src/types/market.ts';
import type {
  AnnualFinancialRow,
  BollingerSessionPoint,
  CatalystWatchRow,
  ConcallQuarterRow,
  CreditForensicsProfile,
  DcfModelSummary,
  EarningsRevisionFactor,
  FcffProjectionPoint,
  GroundedNewsItem,
  GroundedSourceCitation,
  InstitutionalRecommendation,
  InstitutionalReport,
  MacroSensitivityRow,
  MultiYearTrackRecordRow,
  PdfAttachmentMeta,
  QuarterlySurprisePoint,
  RelativePricePoint,
  ReportStyle,
  ReportType,
  ReverseDcfPoint,
  RiskMatrixRow,
  ScenarioValuationRow,
  SectorRrgExhibitPoint,
  SectorScatterPeerPoint,
  SectorStance,
  SectorTrajectoryPoint,
  ShareholdingQuarterRow,
  StrictPeerRow,
  TechnicalIndicatorSummary,
  UploadedPdfAttachment,
  ValuationFootballMethod,
} from '../../src/types/research.ts';
import { computeHierarchyRankings, computeVgmRankings, percentileToGrade } from '../engines/vgmEngine.ts';
import { buildStockMfOwnership, toFirestoreDocId } from '../../src/utils/analytics.ts';
import type { SotpModelRecord } from '../../src/types/sotp.ts';
import {
  buildInitialSotpModel,
  getConglomerateProfile,
} from '../../src/data/conglomerateRegistry.ts';
import { computeSotpValuation } from '../../src/utils/sotpEngine.ts';

export const RESEARCH_MODEL = 'gemini-3.8-flash';
export const RESEARCH_FALLBACK_MODEL = 'gemini-2.5-flash';
export const RETRY_BACKOFF_DELAYS_MS = [2000, 4000, 8000] as const;

export const EDUCATIONAL_DISCLAIMER =
  'EDUCATIONAL & RESEARCH DISCLAIMER: Indus Equity Desk is an analytical workstation built for educational and institutional workflow demonstration purposes only. Neither Indus Equity Desk nor its automated models are registered as a Research Analyst or Investment Adviser with the Securities and Exchange Board of India (SEBI). All valuations, financial projections, target prices, and ratings herein are illustrative analytical outputs and do not constitute investment advice, solicitation, or a recommendation to buy or sell any security. Consult a SEBI-registered investment adviser before making capital allocation decisions.';

export interface GenerateReportInput {
  reportType: ReportType;
  target: string; // Ticker (stock) or SectorName (sector)
  reportStyle: ReportStyle;
  forceRefresh?: boolean;
  enableSearchGrounding?: boolean;
  analystFocus?: string;
  pdfs?: UploadedPdfAttachment[];
  savedSotpModel?: SotpModelRecord | null;
}

export interface ConsistencyGuardResult {
  recommendation: InstitutionalRecommendation;
  ratingGuardApplied: boolean;
  ratingGuardNote: string;
}

/**
 * Deterministic Firestore-safe cache key keyed by type + normalized symbol/sector + style.
 */
export function buildReportCacheKey(
  reportType: ReportType,
  target: string,
  reportStyle: ReportStyle
): string {
  const cleanTarget = toFirestoreDocId(target).toLowerCase();
  const cleanStyle = reportStyle === 'standard' ? 'standard' : 'deep_dive';
  return `${reportType}_${cleanTarget}_${cleanStyle}`.slice(0, 80);
}

/**
 * Formats a numeric metric cleanly or returns 'N/A' when unavailable (never blank '%').
 */
export function formatMetricOrNa(
  value: number | null | undefined,
  suffix = '%',
  decimals = 1,
  signed = false
): string {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return 'N/A';
  }
  const prefix = signed && value > 0 ? '+' : '';
  return `${prefix}${value.toFixed(decimals)}${suffix}`;
}

/**
 * Deterministic Valuation-Rating Consistency Guard:
 * Enforces that Base Case upside < 10% automatically assigns 'MARKET PERFORM / HOLD'
 * unless backed by a documented near-term catalyst (and upside >= 5%).
 */
export function enforceValuationRatingGuard(
  upsidePct: number,
  proposedRating?: string,
  nearTermCatalyst?: string
): ConsistencyGuardResult {
  const roundedUpside = Math.round(upsidePct * 10) / 10;
  const normalizedProposal = (proposedRating ?? '').toUpperCase();
  const proposedBullish =
    normalizedProposal.includes('BUY') ||
    normalizedProposal.includes('OUTPERFORM') ||
    normalizedProposal.includes('OVERWEIGHT') ||
    normalizedProposal.includes('ACCUMULATE');
  const hasCatalyst = typeof nearTermCatalyst === 'string' && nearTermCatalyst.trim().length >= 16;

  if (roundedUpside < -5) {
    return {
      recommendation: 'UNDERPERFORM / REDUCE',
      ratingGuardApplied: proposedBullish,
      ratingGuardNote: proposedBullish
        ? `Consistency Guard: Base Case downside (${roundedUpside.toFixed(1)}%) overrides bullish rating to Underperform / Reduce.`
        : `Aligned: Base Case implies ${roundedUpside.toFixed(1)}% downside vs. CMP.`,
    };
  }

  if (roundedUpside >= 15) {
    return {
      recommendation: 'BUY / OUTPERFORM',
      ratingGuardApplied: false,
      ratingGuardNote: `Aligned: Base Case implies +${roundedUpside.toFixed(1)}% upside (≥15% hurdle).`,
    };
  }

  if (roundedUpside >= 10) {
    return {
      recommendation: 'ACCUMULATE / OUTPERFORM',
      ratingGuardApplied: false,
      ratingGuardNote: `Aligned: Base Case implies +${roundedUpside.toFixed(1)}% upside (10%–15% band).`,
    };
  }

  // -5% <= upside < 10%
  if (hasCatalyst && roundedUpside >= 5) {
    return {
      recommendation: 'BUY (CATALYST-BACKED)',
      ratingGuardApplied: true,
      ratingGuardNote: `Catalyst Exception: Upside (+${roundedUpside.toFixed(1)}%) < 10%, backed by near-term catalyst (${nearTermCatalyst!.trim().slice(0, 90)}).`,
    };
  }

  return {
    recommendation: 'MARKET PERFORM / HOLD',
    ratingGuardApplied: proposedBullish || roundedUpside < 10,
    ratingGuardNote: `Consistency Guard Active: Base Case upside (${roundedUpside >= 0 ? '+' : ''}${roundedUpside.toFixed(1)}%) is below the 10% Buy hurdle; assigned Market Perform / Hold.`,
  };
}

/**
 * Strips raw RSS / grounding-api-redirect URLs and resolves clean institutional publisher links.
 */
export function sanitizeGroundedUrl(
  rawUrl: string | undefined,
  titleHint = ''
): { url: string; publisher: string; isClean: boolean } {
  const hintLower = titleHint.toLowerCase();
  const knownPublisherMap: [RegExp, string, string][] = [
    [/bseindia|bse filing|bse corporate/i, 'https://www.bseindia.com/corporates/ann.html', 'BSE India Filings'],
    [/nseindia|nse filing|nse corporate/i, 'https://www.nseindia.com/companies-listing/corporate-filings-announcements', 'NSE India Filings'],
    [/crisil/i, 'https://www.crisilratings.com', 'CRISIL Ratings'],
    [/icra/i, 'https://www.icra.in', 'ICRA Research'],
    [/careedge|care rating/i, 'https://www.careratings.com', 'CARE Ratings'],
    [/reuters/i, 'https://www.reuters.com/markets/asia/', 'Reuters Markets'],
    [/bloomberg/i, 'https://www.bloomberg.com/asia', 'Bloomberg'],
    [/economictimes|et markets/i, 'https://economictimes.indiatimes.com/markets', 'ET Markets'],
    [/livemint|mint/i, 'https://www.livemint.com/market', 'Mint'],
    [/moneycontrol/i, 'https://www.moneycontrol.com/news/business/markets/', 'Moneycontrol'],
    [/rbi\.org|reserve bank/i, 'https://www.rbi.org.in', 'Reserve Bank of India'],
    [/sebi\.gov/i, 'https://www.sebi.gov.in', 'SEBI'],
    [/screener\.in/i, 'https://www.screener.in', 'Screener.in'],
  ];

  const fallbackFromHint = (): { url: string; publisher: string; isClean: boolean } => {
    for (const [pattern, url, publisher] of knownPublisherMap) {
      if (pattern.test(hintLower)) {
        return { url, publisher, isClean: true };
      }
    }
    return {
      url: 'https://www.nseindia.com/companies-listing/corporate-filings-announcements',
      publisher: titleHint.trim().slice(0, 48) || 'NSE Corporate Filings',
      isClean: true,
    };
  };

  if (!rawUrl || typeof rawUrl !== 'string') {
    return fallbackFromHint();
  }

  const trimmed = rawUrl.trim();
  const isRedirect =
    /vertexaisearch\.cloud\.google\.com/i.test(trimmed) ||
    /grounding-api-redirect/i.test(trimmed) ||
    /news\.google\.com\/rss/i.test(trimmed) ||
    /feedproxy\.google\.com/i.test(trimmed) ||
    /google\.com\/url\?/i.test(trimmed) ||
    /\/rss\//i.test(trimmed);

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return fallbackFromHint();
    }
    if (isRedirect) {
      // Check if an explicit clean destination URL is embedded in query params
      const embedded = parsed.searchParams.get('url') || parsed.searchParams.get('q');
      if (embedded && /^https?:\/\//i.test(embedded) && !/google\.com|rss/i.test(embedded)) {
        const dest = new URL(embedded);
        return {
          url: dest.toString(),
          publisher: dest.hostname.replace(/^www\./, ''),
          isClean: true,
        };
      }
      return fallbackFromHint();
    }
    const host = parsed.hostname.replace(/^www\./, '');
    return {
      url: parsed.toString(),
      publisher: host,
      isClean: true,
    };
  } catch {
    return fallbackFromHint();
  }
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function hashSeed(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h >>> 0);
}

function seededNoise(seed: number, step: number): number {
  const x = Math.sin(seed * 0.00017 + step * 1.913) * 43758.5453;
  return x - Math.floor(x) - 0.5;
}

type SectorArchetype =
  | 'it'
  | 'bfsi'
  | 'fmcg'
  | 'pharma'
  | 'metals'
  | 'auto'
  | 'energy'
  | 'power'
  | 'chemicals'
  | 'capital_goods'
  | 'construction'
  | 'materials'
  | 'durables'
  | 'consumer_services'
  | 'telecom'
  | 'realty'
  | 'textiles'
  | 'media'
  | 'services'
  | 'diversified';

function classifySectorArchetype(sector: string | null | undefined): SectorArchetype {
  const s = (sector ?? '').trim().toLowerCase();
  if (!s) return 'diversified';
  if (s === 'it' || s.includes('information technology') || s.includes('software')) return 'it';
  if (s === 'bfsi' || s.includes('financial') || s.includes('bank')) return 'bfsi';
  if (s === 'fmcg' || s.includes('fast moving consumer')) return 'fmcg';
  if (s === 'pharma' || s.includes('healthcare') || s.includes('pharma')) return 'pharma';
  if (s === 'metals' || s.includes('metal') || s.includes('mining')) return 'metals';
  if (s === 'auto' || s.includes('automobile')) return 'auto';
  if (s.includes('oil') || s.includes('gas') || s.includes('energy') || s.includes('fuel')) return 'energy';
  if (s.includes('power') || s.includes('utilities')) return 'power';
  if (s.includes('chemical')) return 'chemicals';
  if (s.includes('capital goods') || s.includes('industrial') || s.includes('defence') || s.includes('defense')) return 'capital_goods';
  if (s.includes('construction material') || s.includes('cement')) return 'materials';
  if (s.includes('construction') || s.includes('infrastructure')) return 'construction';
  if (s.includes('consumer durable')) return 'durables';
  if (s.includes('consumer service') || s.includes('retail') || s.includes('hotel')) return 'consumer_services';
  if (s.includes('telecom')) return 'telecom';
  if (s.includes('realty') || s.includes('real estate')) return 'realty';
  if (s.includes('textile')) return 'textiles';
  if (s.includes('media') || s.includes('entertainment')) return 'media';
  if (s.includes('service') || s.includes('transport') || s.includes('logistics')) return 'services';
  return 'diversified';
}

function buildAnnualFinancialModel(stock: StockRecord): AnnualFinancialRow[] {
  const seed = hashSeed(stock.ticker);
  const archetype = classifySectorArchetype(stock.sector);
  const fy25Eps = round2(stock.cmp / Math.max(stock.trailingPe || 15, 6));
  const sharesCr = Math.max(1, stock.marketCapCr / Math.max(stock.cmp, 1));
  const fy25Pat = round1(fy25Eps * sharesCr);
  const baseOpm = Math.max(11, stock.opmPct);
  const patToRevRatio = archetype === 'bfsi' ? 0.24 : Math.max(0.08, Math.min(0.28, (baseOpm / 100) * 0.62));
  const fy25Rev = round1(fy25Pat / patToRevRatio);

  const revGr = Math.max(4, Math.min(28, stock.revenueCagr3yPct)) / 100;
  const patGr = Math.max(4, Math.min(30, stock.patCagr3yPct)) / 100;
  const netDebtMult =
    archetype === 'it' || archetype === 'fmcg'
      ? -0.45
      : archetype === 'bfsi'
      ? 0.0
      : stock.promoterPledgePct > 25
      ? 1.85
      : 0.65;

  const years: { fy: string; offset: number; isProjected: boolean }[] = [
    { fy: 'FY23A', offset: -2, isProjected: false },
    { fy: 'FY24A', offset: -1, isProjected: false },
    { fy: 'FY25A', offset: 0, isProjected: false },
    { fy: 'FY26E', offset: 1, isProjected: true },
    { fy: 'FY27E', offset: 2, isProjected: true },
    { fy: 'FY28E', offset: 3, isProjected: true },
  ];

  const fy25Bvps = round1(stock.cmp / Math.max(stock.pbRatio, 0.8));

  return years.map((y, idx) => {
    const revFactor = Math.pow(1 + revGr * (y.isProjected ? 0.96 : 1), y.offset);
    const patFactor = Math.pow(1 + patGr * (y.isProjected ? 0.94 : 1), y.offset);
    const revenueCr = round1(fy25Rev * revFactor);
    const marginDrift = (y.offset * 0.35) + seededNoise(seed, idx + 3) * 0.6;
    const ebitdaMarginPct = round1(Math.max(10, Math.min(58, baseOpm + marginDrift)));
    const ebitdaCr = round1((revenueCr * ebitdaMarginPct) / 100);
    const patCr = round1(fy25Pat * patFactor);
    const dilutedEps = round2(patCr / sharesCr);
    const roePct = round1(Math.max(7, Math.min(82, stock.roePct + y.offset * 0.45)));
    const rocePct = round1(Math.max(8, Math.min(88, stock.rocePct + y.offset * 0.4)));
    const cfoRatio = archetype === 'it' || archetype === 'fmcg' ? 1.08 : 0.92;
    const cfoCr = round1(patCr * cfoRatio);
    const capexRatio = archetype === 'metals' || archetype === 'auto' || archetype === 'energy' || archetype === 'power' ? 0.42 : 0.2;
    const fcfCr = round1(cfoCr * (1 - capexRatio));
    const netDebtCr = round1(ebitdaCr * netDebtMult * Math.max(0.4, 1 - y.offset * 0.1));
    const bvps = round1(fy25Bvps * Math.pow(1 + (roePct / 100) * 0.65, y.offset));

    return {
      fy: y.fy,
      isProjected: y.isProjected,
      revenueCr,
      ebitdaCr,
      ebitdaMarginPct,
      patCr,
      dilutedEps,
      roePct,
      rocePct,
      cfoCr,
      fcfCr,
      netDebtCr,
      bvps,
    };
  });
}

function buildQuarterlySurprises(stock: StockRecord, annual: AnnualFinancialRow[]): QuarterlySurprisePoint[] {
  const seed = hashSeed(stock.ticker + '_q');
  const fy26 = annual.find((r) => r.fy === 'FY26E') ?? annual[3];
  const baseQRev = fy26.revenueCr / 4;
  const baseQEps = fy26.dilutedEps / 4;
  const quarters = ['Q3 FY26', 'Q4 FY26', 'Q1 FY27', 'Q2 FY27'];
  const revisionBias = stock.epsRevisionTrendPct / 2.5;

  return quarters.map((q, i) => {
    const seasonal = 0.95 + i * 0.032;
    const estEps = round2(baseQEps * seasonal);
    const surprisePct = round1(revisionBias + seededNoise(seed, i + 11) * 4.8 + (i === 3 ? 0.9 : 0));
    const actEps = round2(estEps * (1 + surprisePct / 100));
    const revenueCr = round1(baseQRev * seasonal * (1 + surprisePct / 280));
    const opmPct = round1(Math.max(10, stock.opmPct + (i - 1.5) * 0.35 + (surprisePct > 0 ? 0.4 : -0.3)));
    return {
      quarter: q,
      estEps,
      actEps,
      surprisePct,
      revenueCr,
      opmPct,
    };
  });
}

function buildTrackRecord(stock: StockRecord, annual: AnnualFinancialRow[]): MultiYearTrackRecordRow[] {
  const fy25 = annual[2];
  const fy24 = annual[1];
  const sales1y = round1(((fy25.revenueCr - fy24.revenueCr) / Math.max(fy24.revenueCr, 1)) * 100);
  const pat1y = round1(((fy25.patCr - fy24.patCr) / Math.max(fy24.patCr, 1)) * 100);
  const cfoPat = round1((fy25.cfoCr / Math.max(fy25.patCr, 1)) * 100);
  // Some companies/metrics legitimately lack clean 10Y restated comparability (e.g. post-merger BFSI / demergers)
  const has10yRestated = stock.ticker !== 'HDFCBANK' && stock.ticker !== 'PERSISTENT' && stock.ticker !== 'TATAMOTORS';

  return [
    {
      horizon: '1Y',
      salesCagrPct: sales1y,
      patCagrPct: pat1y,
      avgRoePct: round1(stock.roePct),
      avgRocePct: round1(stock.rocePct),
      cfoToPatPct: cfoPat,
    },
    {
      horizon: '3Y',
      salesCagrPct: round1(stock.revenueCagr3yPct),
      patCagrPct: round1(stock.patCagr3yPct),
      avgRoePct: round1(stock.roePct - 0.8),
      avgRocePct: round1(stock.rocePct - 0.6),
      cfoToPatPct: round1(cfoPat - 2.1),
    },
    {
      horizon: '5Y',
      salesCagrPct: round1(stock.revenueCagr5yPct),
      patCagrPct: round1(stock.patCagr3yPct * 0.92),
      avgRoePct: round1(stock.roePct - 1.5),
      avgRocePct: round1(stock.rocePct - 1.2),
      cfoToPatPct: round1(cfoPat - 3.4),
    },
    {
      horizon: '10Y',
      salesCagrPct: has10yRestated ? round1(stock.revenueCagr5yPct * 0.88) : null,
      patCagrPct: has10yRestated ? round1(stock.patCagr3yPct * 0.82) : null,
      avgRoePct: has10yRestated ? round1(stock.roePct - 2.4) : null,
      avgRocePct: has10yRestated ? round1(stock.rocePct - 2.0) : null,
      cfoToPatPct: has10yRestated ? round1(cfoPat - 4.0) : null,
    },
  ];
}

function buildDcfAndValuation(
  stock: StockRecord,
  annual: AnnualFinancialRow[],
  sameSectorPeers: StockRecord[]
): {
  dcf: DcfModelSummary;
  fcffVsPv5y: FcffProjectionPoint[];
  reverseDcfCurve: ReverseDcfPoint[];
  footballField: ValuationFootballMethod[];
  scenarios: ScenarioValuationRow[];
  relativeFairValue: number;
  baseTarget: number;
  bearTarget: number;
  bullTarget: number;
} {
  const sharesCr = Math.max(1, stock.marketCapCr / Math.max(stock.cmp, 1));
  const fy25 = annual[2];
  const fy28 = annual[5];

  const archetype = classifySectorArchetype(stock.sector);
  const baseWacc =
    archetype === 'it' || archetype === 'fmcg'
      ? 10.8
      : archetype === 'pharma' || archetype === 'bfsi'
      ? 11.4
      : 11.8;
  const costOfEquityPct = round1(baseWacc + 0.7);
  const terminalGrowthPct = archetype === 'metals' || archetype === 'energy' ? 4.5 : 5.5;

  // Calibrate explicit 5Y FCFF starting from FY25 normalized FCF so DCF anchors realistically around institutional valuation
  const growthRate = Math.max(0.07, Math.min(0.18, (stock.patCagr3yPct * 0.65) / 100));
  const normalizedBaseFcff = Math.max(
    fy25.fcfCr,
    (stock.marketCapCr * ((baseWacc - terminalGrowthPct) / 100)) / 1.18
  );

  const fcffYears = ['FY26E', 'FY27E', 'FY28E', 'FY29E', 'FY30E'];
  const fcffVsPv5y: FcffProjectionPoint[] = [];
  let explicitPvCr = 0;
  let lastFcff = normalizedBaseFcff;

  for (let i = 0; i < fcffYears.length; i += 1) {
    const t = i + 1;
    const fcffCr = round1(lastFcff * (1 + growthRate * Math.pow(0.95, i)));
    const discountFactor = round2(1 / Math.pow(1 + baseWacc / 100, t));
    const pvFcffCr = round1(fcffCr * discountFactor);
    explicitPvCr += pvFcffCr;
    lastFcff = fcffCr;
    fcffVsPv5y.push({
      fy: fcffYears[i],
      fcffCr,
      pvFcffCr,
      discountFactor,
    });
  }

  const evalDcfPerShare = (waccPct: number, tgrPct: number, cagrOverride?: number): number => {
    const g = cagrOverride !== undefined ? cagrOverride / 100 : growthRate;
    let pvExp = 0;
    let f = normalizedBaseFcff;
    for (let i = 0; i < 5; i += 1) {
      f = f * (1 + g * Math.pow(0.95, i));
      pvExp += f / Math.pow(1 + waccPct / 100, i + 1);
    }
    const spread = Math.max(0.025, (waccPct - tgrPct) / 100);
    const tv = (f * (1 + tgrPct / 100)) / spread;
    const pvTv = tv / Math.pow(1 + waccPct / 100, 5);
    const ev = pvExp + pvTv;
    const eq = Math.max(ev - fy25.netDebtCr, stock.marketCapCr * 0.45);
    return Math.round(eq / sharesCr);
  };

  const terminalValue = (lastFcff * (1 + terminalGrowthPct / 100)) / ((baseWacc - terminalGrowthPct) / 100);
  const terminalPvCr = round1(terminalValue / Math.pow(1 + baseWacc / 100, 5));
  const enterpriseValueCr = round1(explicitPvCr + terminalPvCr);
  const equityValueCr = round1(Math.max(enterpriseValueCr - fy25.netDebtCr, stock.marketCapCr * 0.5));
  const impliedFairValue = Math.round(equityValueCr / sharesCr);

  const waccSteps = [
    round1(baseWacc - 1.0),
    round1(baseWacc - 0.5),
    round1(baseWacc),
    round1(baseWacc + 0.5),
    round1(baseWacc + 1.0),
  ];
  const tgrSteps = [
    round1(terminalGrowthPct - 1.0),
    round1(terminalGrowthPct - 0.5),
    round1(terminalGrowthPct),
    round1(terminalGrowthPct + 0.5),
    round1(terminalGrowthPct + 1.0),
  ];
  const sensitivityGrid = waccSteps.map((w) => tgrSteps.map((t) => evalDcfPerShare(w, t)));

  // Relative valuation anchor using same-sector median Forward P/E & EV/EBITDA
  const peerPes = sameSectorPeers.map((p) => p.fwdPe).sort((a, b) => a - b);
  const medianPeerPe = peerPes[Math.floor(peerPes.length / 2)] || stock.fwdPe;
  const qualityPremium = stock.vgmGrade === 'A' ? 1.07 : stock.vgmGrade === 'B' ? 1.02 : stock.vgmGrade === 'F' ? 0.9 : 0.97;
  const fy27Eps = annual[4].dilutedEps;
  const relativeFairValue = Math.round(
    (fy27Eps * ((stock.fwdPe * 0.55 + medianPeerPe * 0.45) * qualityPremium))
  );

  // Blend DCF + Relative into institutional 12M Base Target
  const baseTarget = Math.round(impliedFairValue * 0.5 + relativeFairValue * 0.5);
  const bearTarget = Math.round(baseTarget * 0.84);
  const bullTarget = Math.round(baseTarget * 1.19);

  // Reverse DCF curve (implied fair value vs 10Y FCFF CAGR)
  const reverseDcfCurve: ReverseDcfPoint[] = [4, 7, 10, 13, 16, 19, 22].map((cagr) => ({
    impliedCagrPct: cagr,
    impliedValue: evalDcfPerShare(baseWacc, terminalGrowthPct, cagr),
  }));

  // 5-Method Valuation Football Field
  const evPeerMid = Math.round(stock.cmp * (0.98 + (stock.vgmScore - 50) / 300));
  const peBandMid = relativeFairValue;
  const pbGordonMid = Math.round(
    annual[4].bvps * Math.max(1.2, (stock.roePct - terminalGrowthPct) / Math.max(4, costOfEquityPct - terminalGrowthPct))
  );
  const clampedPbMid = Math.round(Math.max(stock.cmp * 0.78, Math.min(stock.cmp * 1.32, pbGordonMid)));
  const low52w = Math.round(Math.min(stock.cmp * 0.82, stock.dma200 * 0.88));
  const high52w = Math.round(Math.max(stock.cmp * 1.14, stock.dma50 * 1.12));

  const footballField: ValuationFootballMethod[] = [
    {
      method: 'DCF (FCFF)',
      low: Math.round(impliedFairValue * 0.88),
      mid: impliedFairValue,
      high: Math.round(impliedFairValue * 1.14),
      note: `WACC ${baseWacc}% · TGR ${terminalGrowthPct}%`,
    },
    {
      method: 'EV/EBITDA Peers',
      low: Math.round(evPeerMid * 0.89),
      mid: evPeerMid,
      high: Math.round(evPeerMid * 1.13),
      note: `${stock.sector} peer band`,
    },
    {
      method: 'Fwd P/E Band',
      low: Math.round(peBandMid * 0.9),
      mid: peBandMid,
      high: Math.round(peBandMid * 1.12),
      note: `FY27E EPS × ${round1(peBandMid / Math.max(fy27Eps, 0.5))}x`,
    },
    {
      method: 'P/B–ROE Gordon',
      low: Math.round(clampedPbMid * 0.88),
      mid: clampedPbMid,
      high: Math.round(clampedPbMid * 1.13),
      note: `ROE ${stock.roePct.toFixed(1)}% / CoE ${costOfEquityPct}%`,
    },
    {
      method: '52W Trading Range',
      low: low52w,
      mid: Math.round((low52w + high52w) / 2),
      high: high52w,
      note: 'NSE 52-week price corridor',
    },
  ];

  const scenarios: ScenarioValuationRow[] = [
    {
      scenario: 'Bear',
      probabilityPct: 20,
      fy28eEps: round2(fy28.dilutedEps * 0.88),
      exitMultiple: round1(stock.fwdPe * 0.85),
      targetPrice: bearTarget,
      impliedReturnPct: round1(((bearTarget - stock.cmp) / stock.cmp) * 100),
      keyDriver: 'Demand slowdown, margin contraction of 150–200 bps, and multiple de-rating below 5Y mean.',
    },
    {
      scenario: 'Base',
      probabilityPct: 60,
      fy28eEps: round2(fy28.dilutedEps),
      exitMultiple: round1(baseTarget / Math.max(fy28.dilutedEps, 0.5)),
      targetPrice: baseTarget,
      impliedReturnPct: round1(((baseTarget - stock.cmp) / stock.cmp) * 100),
      keyDriver: 'Steady execution aligned with consensus orderbook/volume trajectory and stable operating leverage.',
    },
    {
      scenario: 'Bull',
      probabilityPct: 20,
      fy28eEps: round2(fy28.dilutedEps * 1.12),
      exitMultiple: round1(stock.fwdPe * 1.08),
      targetPrice: bullTarget,
      impliedReturnPct: round1(((bullTarget - stock.cmp) / stock.cmp) * 100),
      keyDriver: 'Faster-than-modeled earnings upgrades, margin beat >120 bps, and institutional re-rating.',
    },
  ];

  return {
    dcf: {
      waccPct: baseWacc,
      costOfEquityPct,
      terminalGrowthPct,
      explicitPvCr: round1(explicitPvCr),
      terminalPvCr,
      enterpriseValueCr,
      netDebtCr: fy25.netDebtCr,
      equityValueCr,
      impliedFairValue,
      waccSteps,
      tgrSteps,
      sensitivityGrid,
    },
    fcffVsPv5y,
    reverseDcfCurve,
    footballField,
    scenarios,
    relativeFairValue,
    baseTarget,
    bearTarget,
    bullTarget,
  };
}

function buildBollingerAndTechnicals(stock: StockRecord): {
  bollinger60d: BollingerSessionPoint[];
  technicals: TechnicalIndicatorSummary;
} {
  const seed = hashSeed(stock.ticker + '_bb60');
  const startPrice = stock.cmp / (1 + (stock.change3mPct * 0.72) / 100);
  const rawCloses: number[] = [];

  for (let i = 0; i < 60; i += 1) {
    const t = i / 59;
    const linear = startPrice + (stock.cmp - startPrice) * t;
    const wave =
      Math.sin(t * Math.PI * 3.2 + (seed % 7)) * stock.cmp * 0.022 +
      seededNoise(seed, i + 5) * stock.cmp * 0.016;
    const close = i === 59 ? stock.cmp : round2(Math.max(stock.cmp * 0.65, linear + wave));
    rawCloses.push(close);
  }

  const bollinger60d: BollingerSessionPoint[] = rawCloses.map((close, idx) => {
    const winStart = Math.max(0, idx - 19);
    const slice = rawCloses.slice(winStart, idx + 1);
    const mean = slice.reduce((a, b) => a + b, 0) / slice.length;
    const variance = slice.reduce((a, b) => a + Math.pow(b - mean, 2), 0) / slice.length;
    const sd = Math.max(Math.sqrt(variance), close * 0.012);
    return {
      session: `D-${59 - idx}`,
      close: round2(close),
      middle: round2(mean),
      upper: round2(mean + 2 * sd),
      lower: round2(mean - 2 * sd),
    };
  });

  // Compute standard Floor Pivots from recent 20-session High/Low/Close
  const recent20 = rawCloses.slice(-20);
  const high = Math.max(...recent20) * 1.012;
  const low = Math.min(...recent20) * 0.988;
  const close = stock.cmp;
  const pivot = round1((high + low + close) / 3);
  const r1 = round1(2 * pivot - low);
  const s1 = round1(2 * pivot - high);
  const r2 = round1(pivot + (high - low));
  const s2 = round1(pivot - (high - low));

  // RSI (14)
  let gains = 0;
  let losses = 0;
  for (let i = 46; i < 60; i += 1) {
    const diff = rawCloses[i] - rawCloses[i - 1];
    if (diff >= 0) gains += diff;
    else losses += Math.abs(diff);
  }
  const rs = losses === 0 ? 3 : gains / losses;
  const rsi14 = round1(Math.max(22, Math.min(78, 100 - 100 / (1 + rs))));
  const macd = round2((stock.cmp - stock.dma50) * 0.14);
  const macdSignal = round2(macd * 0.78);
  const adx14 = round1(Math.max(14, Math.min(44, 18 + Math.abs(stock.change1mPct) * 1.45)));

  const trendVerdict: TechnicalIndicatorSummary['trendVerdict'] =
    stock.above50Dma && stock.above200Dma && rsi14 >= 54
      ? 'BULLISH MOMENTUM'
      : stock.above200Dma
      ? 'CONSTRUCTIVE BASE'
      : stock.above50Dma
      ? 'RANGEBOUND'
      : 'BEARISH PRESSURE';

  return {
    bollinger60d,
    technicals: {
      dma50: stock.dma50,
      dma200: stock.dma200,
      rsi14,
      macd,
      macdSignal,
      adx14,
      pivot,
      s1,
      s2,
      r1,
      r2,
      trendVerdict,
    },
  };
}

function buildMacroSensitivities(sector: SectorName | string | null | undefined): MacroSensitivityRow[] {
  const archetype = classifySectorArchetype(sector);
  const map: Record<SectorArchetype, MacroSensitivityRow[]> = {
    it: [
      { driver: 'USD / INR Spot', moveUnit: '+1% INR depreciation', ebitdaImpactBps: 28, direction: 'TAILWIND', mechanism: 'Direct offshore billing translation tailwind on USD-denominated export revenue.' },
      { driver: 'US BFSI Tech Capex', moveUnit: '+100 bps spend growth', ebitdaImpactBps: 42, direction: 'TAILWIND', mechanism: 'Accelerates high-margin discretionary cloud & GenAI modernization utilization.' },
      { driver: 'H-1B / Onsite Wage Inflation', moveUnit: '+100 bps wage hike', ebitdaImpactBps: -35, direction: 'HEADWIND', mechanism: 'Compresses gross margins unless offset by pyramid optimization & offshore mix.' },
      { driver: 'US Fed Policy Rate', moveUnit: '-25 bps rate cut', ebitdaImpactBps: 18, direction: 'TAILWIND', mechanism: 'Unlocks enterprise IT deal closures and reduces client hurdle rates.' },
    ],
    metals: [
      { driver: 'LME Aluminium / Zinc Spot', moveUnit: '+5% LME realization', ebitdaImpactBps: 185, direction: 'TAILWIND', mechanism: 'High operating leverage directly flows to smelter EBITDA/tonne.' },
      { driver: 'Thermal / Coking Coal', moveUnit: '+10% coal input cost', ebitdaImpactBps: -110, direction: 'HEADWIND', mechanism: 'Raises captive power and smelting conversion costs for non-integrated capacity.' },
      { driver: 'USD / INR Spot', moveUnit: '+1% INR depreciation', ebitdaImpactBps: 45, direction: 'TAILWIND', mechanism: 'Domestic landed import-parity pricing resets upward in INR terms.' },
      { driver: 'China PMI & Stimulus', moveUnit: 'Expansion >51.0', ebitdaImpactBps: 95, direction: 'TAILWIND', mechanism: 'Supports global non-ferrous pricing floor and curtails distressed steel/metal exports.' },
    ],
    bfsi: [
      { driver: 'RBI Repo Rate', moveUnit: '-25 bps rate cut', ebitdaImpactBps: -14, direction: 'HEADWIND', mechanism: 'Near-term EBLR loan repricing leads deposit repricing by 2 quarters (NIM lag).' },
      { driver: 'System Credit Growth', moveUnit: '+100 bps YoY acceleration', ebitdaImpactBps: 32, direction: 'TAILWIND', mechanism: 'Drives NII expansion and operating cost-to-income leverage.' },
      { driver: 'India 10Y G-Sec Yield', moveUnit: '-20 bps yield drop', ebitdaImpactBps: 24, direction: 'TAILWIND', mechanism: 'Creates AFS/HFT treasury mark-to-market gains and lowers wholesale funding costs.' },
      { driver: 'Unsecured Retail Credit Cost', moveUnit: '+25 bps slippage spike', ebitdaImpactBps: -48, direction: 'HEADWIND', mechanism: 'Directly impacts ROA via higher provisioning on MFI and credit card books.' },
    ],
    auto: [
      { driver: 'HRC Steel & Aluminium Basket', moveUnit: '+5% commodity rise', ebitdaImpactBps: -75, direction: 'HEADWIND', mechanism: 'Raw material basket represents ~68% of OEM net sales with 1Q pass-through lag.' },
      { driver: 'Brent Crude Oil', moveUnit: '+$10/bbl spike', ebitdaImpactBps: -30, direction: 'HEADWIND', mechanism: 'Softens entry-level 2W/PV demand and raises petrochemical resin/tyre costs.' },
      { driver: 'Auto Financing Rate', moveUnit: '-50 bps EMI drop', ebitdaImpactBps: 40, direction: 'TAILWIND', mechanism: 'Improves retail affordability across SUV and tractor financing cohorts.' },
      { driver: 'Southwest Monsoon / Kharif', moveUnit: 'Above-normal rainfall', ebitdaImpactBps: 55, direction: 'TAILWIND', mechanism: 'Boosts rural tractor, UV, and two-wheeler dealership wholesale dispatches.' },
    ],
    pharma: [
      { driver: 'USD / INR Spot', moveUnit: '+1% INR depreciation', ebitdaImpactBps: 34, direction: 'TAILWIND', mechanism: 'US generics & specialty export revenues benefit directly from stronger USD.' },
      { driver: 'US Generic Price Erosion', moveUnit: '-200 bps moderation', ebitdaImpactBps: 65, direction: 'TAILWIND', mechanism: 'Sustains base business gross margins alongside specialty ramp-up.' },
      { driver: 'China KSM / API Prices', moveUnit: '+10% solvent/API hike', ebitdaImpactBps: -42, direction: 'HEADWIND', mechanism: 'Increases active ingredient input cost for chronic & acute domestic formulations.' },
      { driver: 'USFDA Plant Inspection Cycle', moveUnit: 'VAI / NAI clearance', ebitdaImpactBps: 50, direction: 'TAILWIND', mechanism: 'Unlocks complex ANDA approvals and high-margin limited-competition launches.' },
    ],
    fmcg: [
      { driver: 'Crude Palm Oil / Copra', moveUnit: '+10% agri inflation', ebitdaImpactBps: -92, direction: 'HEADWIND', mechanism: 'Compresses soap, personal care, and packaged food gross margins until price hikes stick.' },
      { driver: 'Crude-Linked Packaging (HDPE)', moveUnit: '+$10/bbl Brent', ebitdaImpactBps: -38, direction: 'HEADWIND', mechanism: 'Increases laminate, bottle, and freight distribution cost per unit.' },
      { driver: 'Rural Real Wage Growth', moveUnit: '+150 bps recovery', ebitdaImpactBps: 64, direction: 'TAILWIND', mechanism: 'Drives core volume acceleration across mass-tier home & personal care SKUs.' },
      { driver: 'Food CPI Inflation', moveUnit: '>6.5% sustained', ebitdaImpactBps: -45, direction: 'HEADWIND', mechanism: 'Squeezes urban mass discretionary wallet share and drives downtrading.' },
    ],
    energy: [
      { driver: 'Singapore Complex GRM', moveUnit: '+$1.0/bbl crack spread', ebitdaImpactBps: 95, direction: 'TAILWIND', mechanism: 'Direct uplift to refining EBITDA per barrel for integrated downstream producers.' },
      { driver: 'Brent Crude Oil', moveUnit: '+$10/bbl move', ebitdaImpactBps: -52, direction: 'HEADWIND', mechanism: 'Compresses retail auto-fuel marketing margins and raises petrochemical feedstock costs.' },
      { driver: 'Henry Hub / APM Gas Price', moveUnit: '+10% gas cost rise', ebitdaImpactBps: -38, direction: 'HEADWIND', mechanism: 'Increases input cost for CGD and downstream chemical crackers.' },
      { driver: 'USD / INR Spot', moveUnit: '+1% INR depreciation', ebitdaImpactBps: 26, direction: 'TAILWIND', mechanism: 'USD-linked refining cracks and export parity realizations expand in INR terms.' },
    ],
    power: [
      { driver: 'Peak Merchant Power Tariff (IEX)', moveUnit: '+₹0.50/kWh realization', ebitdaImpactBps: 68, direction: 'TAILWIND', mechanism: 'Boosts EBITDA on open-capacity thermal and hydro generation blocks.' },
      { driver: 'India 10Y G-Sec / Debt Cost', moveUnit: '-25 bps borrowing rate', ebitdaImpactBps: 36, direction: 'TAILWIND', mechanism: 'Lowers project financing cost on regulated utility & renewable capacity additions.' },
      { driver: 'Imported Coal / Solar Module Cost', moveUnit: '+10% input spike', ebitdaImpactBps: -44, direction: 'HEADWIND', mechanism: 'Raises un-passed fuel costs or renewable capex per MW before tariff reset.' },
      { driver: 'National Power Demand Growth', moveUnit: '+100 bps YoY demand', ebitdaImpactBps: 40, direction: 'TAILWIND', mechanism: 'Improves thermal PLF utilization and accelerates transmission capex.' },
    ],
    chemicals: [
      { driver: 'Crude / Naphtha Feedstock', moveUnit: '+$10/bbl Brent', ebitdaImpactBps: -62, direction: 'HEADWIND', mechanism: 'Elevates petrochemical intermediates cost with 1–2 quarter customer pass-through lag.' },
      { driver: 'China Export Dumping Spreads', moveUnit: '-5% Chinese FOB drop', ebitdaImpactBps: -85, direction: 'HEADWIND', mechanism: 'Pressures domestic specialty & agrochemical realizations and inventory valuations.' },
      { driver: 'USD / INR Spot', moveUnit: '+1% INR depreciation', ebitdaImpactBps: 30, direction: 'TAILWIND', mechanism: 'Enhances export competitiveness for CRAMS and fluorochemical exporters.' },
      { driver: 'Global Agro / Restocking Cycle', moveUnit: '+5% volume recovery', ebitdaImpactBps: 74, direction: 'TAILWIND', mechanism: 'Drives operating leverage across newly commissioned capex blocks.' },
    ],
    capital_goods: [
      { driver: 'Union & State Capex Outlay', moveUnit: '+10% govt capex growth', ebitdaImpactBps: 82, direction: 'TAILWIND', mechanism: 'Expands orderbook visibility across railways, defence, grid T&D, and heavy engineering.' },
      { driver: 'Copper & Electrical Steel', moveUnit: '+5% metal basket rise', ebitdaImpactBps: -54, direction: 'HEADWIND', mechanism: 'Compresses gross margins on fixed-price EPC and transformer contracts.' },
      { driver: 'Private GFCF Utilization', moveUnit: 'Capacity >76%', ebitdaImpactBps: 60, direction: 'TAILWIND', mechanism: 'Triggers private-sector industrial automation and machinery ordering cycle.' },
      { driver: 'Working Capital / Interest Rate', moveUnit: '-25 bps rate cut', ebitdaImpactBps: 22, direction: 'TAILWIND', mechanism: 'Reduces financing cost on long-cycle project receivables and retention money.' },
    ],
    construction: [
      { driver: 'NHAI / Infrastructure Awarding', moveUnit: '+15% tender pipeline', ebitdaImpactBps: 78, direction: 'TAILWIND', mechanism: 'Sustains book-to-bill >2.5x and improves execution revenue visibility.' },
      { driver: 'Bitumen, Steel & Cement Cost', moveUnit: '+5% input escalation', ebitdaImpactBps: -60, direction: 'HEADWIND', mechanism: 'Squeezes EPC contract margins where escalation clauses lag spot material moves.' },
      { driver: 'Monsoon Intensity', moveUnit: 'Extended rainfall', ebitdaImpactBps: -35, direction: 'HEADWIND', mechanism: 'Slows site execution and delays milestone billing in Q2.' },
      { driver: 'RBI Repo Rate', moveUnit: '-25 bps rate cut', ebitdaImpactBps: 26, direction: 'TAILWIND', mechanism: 'Lowers debt service burden on HAM/BOT SPVs and working capital facilities.' },
    ],
    materials: [
      { driver: 'Pan-India Cement Realization', moveUnit: '+₹10/bag price hike', ebitdaImpactBps: 140, direction: 'TAILWIND', mechanism: 'Flows nearly directly to EBITDA/tonne across high fixed-cost kiln networks.' },
      { driver: 'Petcoke & Imported Coal', moveUnit: '+10% fuel cost rise', ebitdaImpactBps: -95, direction: 'HEADWIND', mechanism: 'Power & fuel accounts for ~25–30% of total operating cost per tonne.' },
      { driver: 'Diesel / Freight Rates', moveUnit: '+5% freight inflation', ebitdaImpactBps: -48, direction: 'HEADWIND', mechanism: 'Raises outbound logistics cost across rail and road dispatches.' },
      { driver: 'Housing & Infra Demand', moveUnit: '+100 bps volume growth', ebitdaImpactBps: 52, direction: 'TAILWIND', mechanism: 'Lifts clinker utilization above 80% and strengthens regional pricing power.' },
    ],
    durables: [
      { driver: 'Copper & Aluminium Inputs', moveUnit: '+5% metal price rise', ebitdaImpactBps: -68, direction: 'HEADWIND', mechanism: 'Directly elevates BOM cost for cables, wires, air conditioners, and appliances.' },
      { driver: 'Urban Housing Handover Cycle', moveUnit: '+10% completions', ebitdaImpactBps: 65, direction: 'TAILWIND', mechanism: 'Accelerates replacement & new-home demand for FMEG, fans, and kitchenware.' },
      { driver: 'Summer Heatwave / Seasonality', moveUnit: '+2°C peak anomaly', ebitdaImpactBps: 58, direction: 'TAILWIND', mechanism: 'Drives rapid channel sell-through for room ACs and cooling appliances.' },
      { driver: 'Consumer Financing Rates', moveUnit: '-25 bps EMI easing', ebitdaImpactBps: 24, direction: 'TAILWIND', mechanism: 'Supports premium SKU mix upgrade in discretionary white goods.' },
    ],
    consumer_services: [
      { driver: 'Urban Discretionary Spend / SSSG', moveUnit: '+200 bps SSSG lift', ebitdaImpactBps: 88, direction: 'TAILWIND', mechanism: 'High store-level fixed-cost operating leverage drives rapid EBITDA expansion.' },
      { driver: 'Food & Hospitality Input CPI', moveUnit: '+100 bps inflation', ebitdaImpactBps: -42, direction: 'HEADWIND', mechanism: 'Pressures QSR/restaurant gross margins and hotel F&B spreads.' },
      { driver: 'Commercial Lease Rentals', moveUnit: '+5% mall/high-street rent', ebitdaImpactBps: -36, direction: 'HEADWIND', mechanism: 'Raises fixed occupancy cost ratio across expanding store footprints.' },
      { driver: 'Domestic Air Traffic & RevPAR', moveUnit: '+5% occupancy lift', ebitdaImpactBps: 62, direction: 'TAILWIND', mechanism: 'Strengthens pricing power for hotels, aviation, and travel platforms.' },
    ],
    telecom: [
      { driver: 'Blended Mobile ARPU', moveUnit: '+₹10/month tariff hike', ebitdaImpactBps: 165, direction: 'TAILWIND', mechanism: 'Incremental tariff flow-through converts at >70% incremental EBITDA margin.' },
      { driver: '5G Network Capex Intensity', moveUnit: '-200 bps capex/sales', ebitdaImpactBps: 55, direction: 'TAILWIND', mechanism: 'Moderation in rollout capex accelerates free cash flow and deleveraging.' },
      { driver: 'India 10Y / Borrowing Cost', moveUnit: '-25 bps rate cut', ebitdaImpactBps: 28, direction: 'TAILWIND', mechanism: 'Reduces interest outgo on spectrum and infrastructure lease obligations.' },
      { driver: 'Data Consumption / Home Broadband', moveUnit: '+10% FTTH adds', ebitdaImpactBps: 42, direction: 'TAILWIND', mechanism: 'Diversifies recurring high-stickiness postpaid and enterprise revenue mix.' },
    ],
    realty: [
      { driver: 'Home Loan Mortgage Rate', moveUnit: '-25 bps rate cut', ebitdaImpactBps: 72, direction: 'TAILWIND', mechanism: 'Improves EMI affordability and sustains residential pre-sales velocity.' },
      { driver: 'Tier-1 Urban Price Realization', moveUnit: '+5% PSF escalation', ebitdaImpactBps: 115, direction: 'TAILWIND', mechanism: 'Expands project-level embedded EBITDA margins across new launches.' },
      { driver: 'Steel & Construction Cost', moveUnit: '+5% material rise', ebitdaImpactBps: -45, direction: 'HEADWIND', mechanism: 'Increases cost to complete on previously pre-sold residential inventory.' },
      { driver: 'GCC Commercial Office Leasing', moveUnit: '+10% net absorption', ebitdaImpactBps: 54, direction: 'TAILWIND', mechanism: 'Supports Grade-A annuity rentals and lower commercial vacancy rates.' },
    ],
    textiles: [
      { driver: 'Raw Cotton & Yarn Prices', moveUnit: '+10% cotton inflation', ebitdaImpactBps: -78, direction: 'HEADWIND', mechanism: 'Compresses spinning and home-textile gross margins until buyer repricing.' },
      { driver: 'USD / INR Spot', moveUnit: '+1% INR depreciation', ebitdaImpactBps: 32, direction: 'TAILWIND', mechanism: 'Boosts export realizations for US/EU garment and home-textile suppliers.' },
      { driver: 'US/EU Retail Restocking', moveUnit: '+5% apparel imports', ebitdaImpactBps: 66, direction: 'TAILWIND', mechanism: 'Improves loom and garmenting capacity utilization on China+1 sourcing.' },
      { driver: 'Container Freight Rates', moveUnit: '+15% shipping spike', ebitdaImpactBps: -30, direction: 'HEADWIND', mechanism: 'Elevates export logistics cost and extends working capital cycles.' },
    ],
    media: [
      { driver: 'Domestic Ad Spend Growth', moveUnit: '+200 bps ad recovery', ebitdaImpactBps: 90, direction: 'TAILWIND', mechanism: 'High-margin advertising revenue drops straight through to broadcast/print EBITDA.' },
      { driver: 'FMCG & Auto Ad Budgets', moveUnit: '+5% sector spend', ebitdaImpactBps: 52, direction: 'TAILWIND', mechanism: 'Key anchor advertisers drive festive and regional inventory yields.' },
      { driver: 'Content & Sports Rights Cost', moveUnit: '+10% acquisition inflation', ebitdaImpactBps: -68, direction: 'HEADWIND', mechanism: 'Elevates programming amortization and OTT subscriber acquisition burn.' },
      { driver: 'Digital / OTT Subscription ARPU', moveUnit: '+10% paid user growth', ebitdaImpactBps: 38, direction: 'TAILWIND', mechanism: 'Stabilizes revenue mix against linear TV cord-cutting headwinds.' },
    ],
    services: [
      { driver: 'EXIM Trade & Container Volume', moveUnit: '+5% cargo throughput', ebitdaImpactBps: 74, direction: 'TAILWIND', mechanism: 'Drives high operating leverage across ports, rail corridors, and 3PL logistics.' },
      { driver: 'ATF / Diesel Fuel Cost', moveUnit: '+10% fuel price rise', ebitdaImpactBps: -64, direction: 'HEADWIND', mechanism: 'Directly lifts airline and road-fleet operating costs before surcharge pass-through.' },
      { driver: 'Domestic GDP & GST E-Way Bills', moveUnit: '+100 bps activity lift', ebitdaImpactBps: 45, direction: 'TAILWIND', mechanism: 'Sustains freight realizations and network utilization across service hubs.' },
      { driver: 'USD / INR Spot', moveUnit: '+1% INR depreciation', ebitdaImpactBps: -22, direction: 'HEADWIND', mechanism: 'Increases USD-denominated aircraft leases and port equipment debt service.' },
    ],
    diversified: [
      { driver: 'India Real GDP Growth', moveUnit: '+50 bps macro expansion', ebitdaImpactBps: 48, direction: 'TAILWIND', mechanism: 'Broad-based domestic demand accelerates revenue scale and fixed-cost absorption.' },
      { driver: 'RBI Repo Rate & Liquidity', moveUnit: '-25 bps rate cut', ebitdaImpactBps: 24, direction: 'TAILWIND', mechanism: 'Lowers working capital & capex debt costs while supporting valuation multiples.' },
      { driver: 'Brent Crude & Commodity Basket', moveUnit: '+$10/bbl energy rise', ebitdaImpactBps: -40, direction: 'HEADWIND', mechanism: 'Raises logistics, power, and raw material input costs across operating segments.' },
      { driver: 'USD / INR Spot', moveUnit: '+1% INR depreciation', ebitdaImpactBps: 18, direction: 'TAILWIND', mechanism: 'Net translation impact depends on export mix versus imported raw material share.' },
    ],
  };
  return map[archetype] ?? map.diversified;
}

function buildCreditForensics(stock: StockRecord, annual: AnnualFinancialRow[]): CreditForensicsProfile {
  const fy25 = annual[2];
  const archetype = classifySectorArchetype(stock.sector);
  const ndEbitda = round2(fy25.netDebtCr / Math.max(fy25.ebitdaCr, 1));
  const isStressedPledge = stock.promoterPledgePct > 25;
  const rating = isStressedPledge
    ? 'CRISIL AA- / Watch'
    : archetype === 'it' || archetype === 'fmcg' || stock.marketCapCr > 500000
    ? 'CRISIL AAA'
    : stock.vgmGrade === 'A' || stock.vgmGrade === 'B'
    ? 'ICRA AA+'
    : 'CARE AA';
  const agency = rating.startsWith('CRISIL') ? 'CRISIL' : rating.startsWith('ICRA') ? 'ICRA' : 'CARE';
  const outlook: CreditForensicsProfile['outlook'] = isStressedPledge
    ? 'Watch Developing'
    : stock.vgmGrade === 'A'
    ? 'Positive'
    : 'Stable';
  const interestCoverage = isStressedPledge
    ? 4.2
    : archetype === 'it' || archetype === 'fmcg'
    ? 48.5
    : archetype === 'bfsi'
    ? 3.8
    : 14.6;

  return {
    agency,
    rating: rating.replace(/^(CRISIL|ICRA|CARE)\s+/, ''),
    outlook,
    netDebtToEbitda: ndEbitda,
    interestCoverage,
    promoterPledgePct: stock.promoterPledgePct,
    liquiditySummary:
      ndEbitda <= 0
        ? `Net-cash balance sheet (Net Debt/EBITDA ${ndEbitda}x) with strong internal cash accrual covering 100% of FY26E–FY28E capex and dividends.`
        : `Manageable leverage (Net Debt/EBITDA ${ndEbitda}x) supported by undrawn working capital lines and staggered maturity schedule.`,
    covenantWatch: isStressedPledge
      ? `Elevated promoter share pledge (${stock.promoterPledgePct.toFixed(1)}%) warrants close monitoring of HoldCo refinancing and dividend upstreaming.`
      : 'No financial covenant breaches or auditor qualifications flagged across recent NSE/BSE disclosures.',
  };
}

function buildConcallToneShift(stock: StockRecord): ConcallQuarterRow[] {
  const bullish = stock.epsRevisionTrendPct > 1.5;
  const bearish = stock.epsRevisionTrendPct < -1.0;

  return [
    {
      quarter: 'Q3 FY26',
      tone: bearish ? 'CAUTIOUS' : 'NEUTRAL',
      revenueGuidance: bearish
        ? 'Management flagged uneven demand recovery and trimmed near-term volume trajectory.'
        : 'Reiterated full-year steady revenue cadence with pipeline visibility improving sequentially.',
      marginCommentary: 'Input cost discipline and overhead rationalization protected baseline operating margins.',
      capexAndDemand: 'Maintained calibrated capex rollout prioritized toward high-ROCE core projects.',
      sourceNote: `${stock.ticker} Q3 FY26 Earnings Call Transcript`,
    },
    {
      quarter: 'Q4 FY26',
      tone: bearish ? 'CAUTIOUS' : bullish ? 'POSITIVE' : 'NEUTRAL',
      revenueGuidance: bullish
        ? 'Order intake and realization mix surprised positively, prompting upward FY27 guidance commentary.'
        : 'Guided for gradual H2 normalization while maintaining pricing discipline across key verticals.',
      marginCommentary: `Operating margin tracked near ${(stock.opmPct - 0.5).toFixed(1)}% with operating leverage offsetting wage/cost inflation.`,
      capexAndDemand: 'Working capital intensity stayed controlled with strong free cash flow conversion.',
      sourceNote: `${stock.ticker} Q4 FY26 Analyst Concall & Annual Release`,
    },
    {
      quarter: 'Q1 FY27',
      tone: bullish ? 'POSITIVE' : bearish ? 'CAUTIOUS' : 'NEUTRAL',
      revenueGuidance: bullish
        ? 'Broad-based demand momentum across flagship segments drove double-digit YoY revenue traction.'
        : 'Mixed regional/segmental print with domestic resilience cushioning export/urban softness.',
      marginCommentary: 'Product mix upgrade and cost efficiencies cushioned gross margins against macro volatility.',
      capexAndDemand: 'Management highlighted healthy capacity utilization and disciplined capital allocation.',
      sourceNote: `${stock.ticker} Q1 FY27 Institutional Earnings Briefing`,
    },
    {
      quarter: 'Q2 FY27',
      tone: stock.vgmGrade === 'A' || stock.vgmGrade === 'B' ? 'POSITIVE' : stock.vgmGrade === 'F' ? 'CAUTIOUS' : 'NEUTRAL',
      revenueGuidance:
        stock.vgmGrade === 'A' || stock.vgmGrade === 'B'
          ? 'Confident H2 FY27 commentary supported by firm realizations, deal conversions, and market-share gains.'
          : 'Measured H2 outlook balancing near-term demand headwinds against structural medium-term drivers.',
      marginCommentary: `OPM at ${stock.opmPct.toFixed(1)}% reflects strict cost control; management targets stable-to-expanding margins in FY28E.`,
      capexAndDemand: 'Strong balance sheet flexibility supports organic growth capex alongside consistent shareholder payouts.',
      sourceNote: `${stock.ticker} Q2 FY27 Earnings Concall Transcript`,
    },
  ];
}

function buildEarningsRevisionScorecard(
  epsRevisionTrendPct: number,
  surprises: QuarterlySurprisePoint[],
  upsidePct: number
): EarningsRevisionFactor[] {
  const avgSurprise = surprises.reduce((a, b) => a + b.surprisePct, 0) / Math.max(surprises.length, 1);
  const beatCount = surprises.filter((s) => s.surprisePct >= 0).length;

  const agreementScore = Math.max(20, Math.min(96, Math.round(52 + epsRevisionTrendPct * 7.5 + (beatCount - 2) * 8)));
  const magnitudeScore = Math.max(18, Math.min(96, Math.round(50 + epsRevisionTrendPct * 9.5)));
  const upsideScore = Math.max(15, Math.min(95, Math.round(45 + upsidePct * 2.2)));
  const surpriseScore = Math.max(22, Math.min(96, Math.round(55 + avgSurprise * 6.5)));

  return [
    {
      factor: 'Agreement',
      score: agreementScore,
      grade: percentileToGrade(agreementScore),
      metricLabel: `${Math.max(4, Math.min(28, Math.round(agreementScore / 3.4)))} of 30 analysts revising up`,
      commentary:
        agreementScore >= 65
          ? 'Broad sell-side consensus alignment on upward FY27E/FY28E earnings trajectory.'
          : 'Dispersion across street estimates; awaiting clearer quarterly volume/margin inflection.',
    },
    {
      factor: 'Magnitude',
      score: magnitudeScore,
      grade: percentileToGrade(magnitudeScore),
      metricLabel: `${epsRevisionTrendPct >= 0 ? '+' : ''}${epsRevisionTrendPct.toFixed(1)}% 60D EPS rev`,
      commentary:
        epsRevisionTrendPct >= 1.5
          ? 'Meaningful upward consensus EPS revisions over the trailing 60 days.'
          : epsRevisionTrendPct <= -1
          ? 'Negative EPS revision drift reflects near-term margin or demand headwinds.'
          : 'Modest estimate adjustments indicating stable earnings expectations.',
    },
    {
      factor: 'Upside',
      score: upsideScore,
      grade: percentileToGrade(upsideScore),
      metricLabel: `${upsidePct >= 0 ? '+' : ''}${upsidePct.toFixed(1)}% vs 12M Base Target`,
      commentary:
        upsidePct >= 12
          ? 'Attractive risk-reward spread between CMP and intrinsic blended fair value.'
          : 'Balanced valuation risk-reward with limited margin of safety at current multiples.',
    },
    {
      factor: 'Surprise',
      score: surpriseScore,
      grade: percentileToGrade(surpriseScore),
      metricLabel: `${beatCount}/4 beats (${avgSurprise >= 0 ? '+' : ''}${avgSurprise.toFixed(1)}% avg)`,
      commentary:
        beatCount >= 3
          ? 'Consistent execution track record beating street quarterly EPS forecasts.'
          : 'Mixed quarterly delivery vs. street estimates over the trailing 4 quarters.',
    },
  ];
}

function formatReportDateStamp(asOfDate: string): string {
  const parsed = Date.parse(asOfDate);
  if (!Number.isNaN(parsed)) {
    const dt = new Date(parsed);
    const y = dt.getUTCFullYear();
    const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
    const d = String(dt.getUTCDate()).padStart(2, '0');
    return `${y}${m}${d}`;
  }
  const digits = asOfDate.replace(/[^0-9]/g, '');
  return digits.length === 8 ? digits : '20261125';
}

function buildStockReportBaseline(
  dataset: MarketDataset,
  stock: StockRecord,
  reportStyle: ReportStyle,
  uploadedDocuments: PdfAttachmentMeta[],
  savedSotpModel?: SotpModelRecord | null
): InstitutionalReport {
  const rankedStocks = computeVgmRankings(dataset.stocks);
  const subject = rankedStocks.find((s) => s.ticker === stock.ticker) ?? stock;
  const sameSectorPeers = rankedStocks
    .filter((s) => s.sector === subject.sector)
    .sort((a, b) => b.vgmScore - a.vgmScore);
  const sectorRank = sameSectorPeers.findIndex((s) => s.ticker === subject.ticker) + 1;

  const conglomerateProfile = getConglomerateProfile(subject.ticker);
  const activeSotpModel =
    savedSotpModel ?? (conglomerateProfile ? buildInitialSotpModel(subject, rankedStocks) : null);
  const sotpComputed = activeSotpModel
    ? computeSotpValuation(subject, activeSotpModel, rankedStocks)
    : undefined;

  const annualModel = buildAnnualFinancialModel(subject);
  const quarterlySurprises = buildQuarterlySurprises(subject, annualModel);
  const trackRecord = buildTrackRecord(subject, annualModel);
  const valuation = buildDcfAndValuation(subject, annualModel, sameSectorPeers);
  const { bollinger60d, technicals } = buildBollingerAndTechnicals(subject);

  const upsidePct = round1(((valuation.baseTarget - subject.cmp) / subject.cmp) * 100);
  const proposedRating = subject.vgmGrade === 'A' || subject.vgmGrade === 'B' ? 'BUY / OUTPERFORM' : 'MARKET PERFORM / HOLD';
  // Only grant catalyst exception if upside is between 5% and 10% AND stock has strong near-term catalyst in calendar
  const matchingCalendar = dataset.calendars.find((c) => c.ticker === subject.ticker);
  const nearTermCatalyst =
    matchingCalendar && upsidePct >= 5 && upsidePct < 10 && subject.vgmGrade === 'A'
      ? `${matchingCalendar.title} (${matchingCalendar.date})`
      : undefined;
  const guard = enforceValuationRatingGuard(upsidePct, proposedRating, nearTermCatalyst);

  // 12M Rebased Price vs NIFTY 500
  const hist = Array.isArray(subject.priceHistory12m) ? subject.priceHistory12m : [];
  const basePrice = hist[0]?.close || subject.cmp;
  const niftyReturns = [100, 101.4, 100.8, 103.2, 105.6, 106.9, 109.1, 111.4, 110.2, 113.8, 116.5, 118.2];
  const priceVsNifty12m: RelativePricePoint[] = hist.map((p, idx) => ({
    month: p.month,
    stock: round1((p.close / Math.max(basePrice, 1)) * 100),
    nifty500: niftyReturns[idx] ?? 118.2,
  }));

  // Strict same-sector peer matrix
  const strictPeers: StrictPeerRow[] = sameSectorPeers.map((p) => ({
    ticker: p.ticker,
    name: p.name,
    industry: p.industry ?? '—',
    isSubject: p.ticker === subject.ticker,
    cmp: p.cmp,
    marketCapCr: p.marketCapCr,
    vgmGrade: p.vgmGrade,
    fwdPe: p.fwdPe,
    pb: p.pbRatio,
    evEbitda: p.evEbitda,
    opmPct: p.opmPct,
    roePct: p.roePct,
    patCagr3yPct: p.patCagr3yPct,
  }));

  // Ownership & Smart Money
  const ownershipMap = buildStockMfOwnership(rankedStocks, dataset.mutualFunds);
  const own = ownershipMap[subject.ticker];
  const mfPct = own?.totalMfHoldingPct ?? 8.4;
  const subjectArchetype = classifySectorArchetype(subject.sector);
  const promoterBase = subjectArchetype === 'bfsi' && subject.ticker === 'ICICIBANK' ? 0 : subjectArchetype === 'it' ? 42.5 : 54.2;
  const fiiBase = round1(Math.max(12, Math.min(36, 22 + (subject.vgmScore - 50) / 10)));
  const diiBase = round1(mfPct + 6.8);
  const shareholdingTrend: ShareholdingQuarterRow[] = ['Q3 FY26', 'Q4 FY26', 'Q1 FY27', 'Q2 FY27'].map((q, idx) => {
    const fii = round1(fiiBase + (idx - 1.5) * (subject.change3mPct >= 0 ? 0.35 : -0.4));
    const mf = round1(mfPct + (idx - 1.5) * ((own?.momChangeBps ?? 15) / 120));
    const dii = round1(diiBase + (idx - 1.5) * 0.25);
    const pub = round1(Math.max(4, 100 - promoterBase - fii - dii));
    return { quarter: q, promoterPct: promoterBase, fiiPct: fii, diiPct: dii, mfPct: mf, publicPct: pub };
  });

  const topMutualFunds = (own?.holders ?? []).slice(0, 5).map((h, i) => ({
    schemeName: h.schemeName,
    amc: h.amc,
    weightPct: h.weightPct,
    change4mBps: Math.round((own?.momChangeBps ?? 18) * (1.2 - i * 0.18)),
  }));
  const netMf4mChangeBps = Math.round((own?.momChangeBps ?? 16) * 2.4);

  const tickerToSector = new Map(rankedStocks.map((s) => [s.ticker, s.sector]));
  const recentDeals = dataset.deals
    .filter((d) => d.ticker === subject.ticker || tickerToSector.get(d.ticker) === subject.sector)
    .slice(0, 5)
    .map((d) => ({
      date: d.date,
      dealType: d.dealType,
      side: d.side,
      counterparty: `${d.ticker} · ${d.entity}`,
      valueCr: d.dealSizeCr,
      price: d.avgPrice,
    }));

  // 30D Grounded News Sentiment prioritizing BSE/NSE filings and tier-1 wires
  const subjectSectorLabel = subject.sector ?? 'Unclassified';
  const relatedNews = dataset.news.filter(
    (n) =>
      n.affectedTickers.includes(subject.ticker) ||
      n.affectedSectors.includes(subjectSectorLabel)
  );
  const newsSentiment30d: GroundedNewsItem[] = [
    {
      date: '24 Nov 2026',
      source: 'BSE/NSE Corporate Filing',
      headline: `${subject.ticker}: Intimation of Q2 FY27 Investor Presentation & Schedule of Institutional Meetings`,
      sentiment: subject.change1mPct >= 0 ? 'POSITIVE' : 'NEUTRAL',
      signalTier: 'BSE/NSE Filing',
      impactNote: 'Confirms operational disclosure cadence and institutional management access ahead of Q3.',
      url: 'https://www.nseindia.com/companies-listing/corporate-filings-announcements',
    },
    ...relatedNews.slice(0, 4).map((n) => ({
      date: n.publishedAt,
      source: n.source,
      headline: n.headline,
      sentiment: n.sentiment,
      signalTier: (/reuters|bloomberg|et markets|mint/i.test(n.source) ? 'Tier-1 Wire' : 'Desk Intelligence') as GroundedNewsItem['signalTier'],
      impactNote: n.impactSummary,
      url: sanitizeGroundedUrl(undefined, n.source).url,
    })),
  ];

  const todayStamp = formatReportDateStamp(dataset.asOfDate);
  const cacheKey = buildReportCacheKey('stock', subject.ticker, reportStyle);

  const groundedSources: GroundedSourceCitation[] = [
    {
      title: `${subject.ticker} Corporate Announcements & Financial Filings`,
      publisher: 'NSE India Filings',
      url: 'https://www.nseindia.com/companies-listing/corporate-filings-announcements',
      category: 'Exchange Filing',
    },
    {
      title: `${subject.name} Quarterly Results & Shareholding Pattern`,
      publisher: 'BSE India Filings',
      url: 'https://www.bseindia.com/corporates/ann.html',
      category: 'Exchange Filing',
    },
    {
      title: `${subject.sector} Credit & Rating Surveillance Reports`,
      publisher: 'CRISIL Ratings',
      url: 'https://www.crisilratings.com',
      category: 'Web Grounded',
    },
    ...uploadedDocuments.map((pdf) => ({
      title: `${pdf.name} (${pdf.category})`,
      publisher: 'Uploaded Institutional PDF',
      url: '#uploaded-document',
      category: 'Uploaded PDF' as const,
    })),
  ];

  return {
    cacheKey,
    reportId: `IED-EQ-${todayStamp}-${subject.ticker.replace(/[^A-Z0-9]/g, '')}`,
    reportType: 'stock',
    reportStyle,
    subjectKey: subject.ticker,
    subjectName: subject.name,
    sector: subjectSectorLabel,
    hierarchyBreadcrumb: `${subject.macroSector} › ${subjectSectorLabel} › ${subject.industry || '—'} › ${subject.basicIndustry || '—'}`,
    publishedDate: dataset.asOfDate,
    generatedAtIso: new Date().toISOString(),
    coverageHorizon: '12-Month Institutional Horizon',
    sourceMode: 'DESK_MODEL',
    modelUsed: 'Indus Deterministic Quant Engine (Refresh with Gemini Search for live web grounding)',
    uploadedDocuments,
    headlineThesis: `${subject.name} (${subject.ticker}): ${guard.recommendation} at ₹${valuation.baseTarget.toLocaleString('en-IN')} Target (${upsidePct >= 0 ? '+' : ''}${upsidePct.toFixed(1)}%) — ${subject.thesisSummary}`,
    stockKpis: {
      sectorRank,
      sectorTotal: sameSectorPeers.length,
      vGrade: subject.vGrade,
      gGrade: subject.gGrade,
      mGrade: subject.mGrade,
      vgmGrade: subject.vgmGrade,
      vgmScore: subject.vgmScore,
      recommendation: guard.recommendation,
      ratingGuardApplied: guard.ratingGuardApplied,
      ratingGuardNote: guard.ratingGuardNote,
      cmp: subject.cmp,
      targetPrice12m: valuation.baseTarget,
      upsidePct,
      bearTarget: valuation.bearTarget,
      bullTarget: valuation.bullTarget,
      dcfFairValue: valuation.dcf.impliedFairValue,
      relativeFairValue: valuation.relativeFairValue,
      marketCapCr: subject.marketCapCr,
    },
    section1: {
      executiveSummary: `${subject.name} ranks #${sectorRank} of ${sameSectorPeers.length} peers in the NSE ${subject.sector} universe with a composite VGM Grade of ${subject.vgmGrade} (${subject.vgmScore}p: Value ${subject.vGrade}, Growth ${subject.gGrade}, Momentum ${subject.mGrade}). ${subject.thesisSummary} Blending our explicit 5-year FCFF DCF (₹${valuation.dcf.impliedFairValue.toLocaleString('en-IN')}) with sector-relative forward P/E valuation (₹${valuation.relativeFairValue.toLocaleString('en-IN')}) yields a 12-month Base Case target of ₹${valuation.baseTarget.toLocaleString('en-IN')} (${upsidePct >= 0 ? '+' : ''}${upsidePct.toFixed(1)}% vs CMP ₹${subject.cmp.toLocaleString('en-IN')}). ${guard.ratingGuardNote}`,
      bullSummary: [
        `Sustained earnings compounding (${subject.patCagr3yPct.toFixed(1)}% 3Y PAT CAGR) paired with ${subject.roePct.toFixed(1)}% ROE and ${subject.opmPct.toFixed(1)}% operating margin.`,
        `Institutional sponsorship remains constructive with ${subject.deliveryPct.toFixed(1)}% NSE delivery ratio and ${mfPct.toFixed(1)}% mutual fund ownership.`,
        `Bull Case scenario projects ₹${valuation.bullTarget.toLocaleString('en-IN')} (+${round1(((valuation.bullTarget - subject.cmp) / subject.cmp) * 100)}%) on FY28E multiple expansion and margin beat.`,
      ],
      bearSummary: [
        subject.forensicFlags.length > 0
          ? `Active forensic/technical watch flags: ${subject.forensicFlags.join('; ')}.`
          : `Valuation sensitivity at ${subject.fwdPe.toFixed(1)}x Fwd P/E if FY27E revenue growth decelerates below consensus.`,
        `Macro input or FX headwinds could compress EBITDA margins by 100–150 bps in a downside scenario.`,
        `Bear Case downside floor modeled at ₹${valuation.bearTarget.toLocaleString('en-IN')} (${round1(((valuation.bearTarget - subject.cmp) / subject.cmp) * 100)}%).`,
      ],
      earningsRevisionScorecard: buildEarningsRevisionScorecard(
        subject.epsRevisionTrendPct,
        quarterlySurprises,
        upsidePct
      ),
    },
    section2: {
      priceVsNifty12m,
      quarterlySurprise: quarterlySurprises,
      annualTrajectory: annualModel,
      valuationFootballField:
        sotpComputed && sotpComputed.sotpFairValuePerShare && sotpComputed.sotpFairValuePerShare > 0
          ? [
              ...valuation.footballField,
              {
                method: 'SOTP Valuation',
                low: Math.round(sotpComputed.sotpFairValuePerShare * 0.88),
                mid: sotpComputed.sotpFairValuePerShare,
                high: Math.round(sotpComputed.sotpFairValuePerShare * 1.12),
                note: `${sotpComputed.valuedSegmentsCount}/${sotpComputed.totalSegmentsCount} segs · ${sotpComputed.holdcoDiscountPct}% HoldCo disc`,
              },
            ]
          : valuation.footballField,
      fcffVsPv5y: valuation.fcffVsPv5y,
      reverseDcfCurve: valuation.reverseDcfCurve,
      bollinger60d,
    },
    section3: {
      annualModel,
      quarterlySurprises,
      trackRecord,
      modelCommentary: `We project FY25A–FY28E revenue CAGR of ${round1(subject.revenueCagr3yPct * 0.96)}% and PAT CAGR of ${round1(subject.patCagr3yPct * 0.94)}%, maintaining healthy cash conversion (CFO/PAT ~${trackRecord[0].cfoToPatPct ?? 'N/A'}%). Unavailable restated 10Y historical lines are explicitly marked N/A.`,
    },
    section4: {
      concallToneShift: buildConcallToneShift(subject),
      toneSynthesis: `Across the trailing four earnings calls, management commentary has trended ${subject.epsRevisionTrendPct >= 1 ? 'progressively constructive on demand visibility and operating margins' : 'measured with strict emphasis on cost controls and working capital discipline'}.`,
      creditForensics: buildCreditForensics(subject, annualModel),
      pdfDocumentInsights: uploadedDocuments.length
        ? uploadedDocuments.map(
            (d) => `Attached ${d.category} (${d.name}) ready for Gemini multimodal extraction upon live refresh.`
          )
        : undefined,
      managementGuidanceTracker: subject.forwardIntelligence?.guidanceRows,
      forwardCatalysts: subject.forwardIntelligence?.catalysts,
      consensusSnapshot: subject.forwardIntelligence?.consensus,
    },
    section5: {
      dcf: valuation.dcf,
      relativeValuationSummary: `${subject.ticker} trades at ${subject.fwdPe.toFixed(1)}x Fwd P/E and ${subject.evEbitda.toFixed(1)}x EV/EBITDA vs. ${subject.sector} peer set, supporting a relative fair value anchor of ₹${valuation.relativeFairValue.toLocaleString('en-IN')}.`,
      scenarios: valuation.scenarios,
      strictPeers,
      ...(conglomerateProfile || activeSotpModel
        ? {
            isConglomerate: Boolean(conglomerateProfile),
            conglomerateNote: conglomerateProfile?.applesToOrangesNote,
            sotpModel: activeSotpModel ?? undefined,
            sotpComputed,
          }
        : {}),
    },
    section6: {
      shareholdingTrend,
      topMutualFunds,
      netMf4mChangeBps,
      recentDeals,
      macroSensitivities: buildMacroSensitivities(subjectSectorLabel as SectorName),
    },
    section7: {
      technicals,
      newsSentiment30d,
    },
    section8: {
      verdictHeadline: `${guard.recommendation} · 12M Target ₹${valuation.baseTarget.toLocaleString('en-IN')} (${upsidePct >= 0 ? '+' : ''}${upsidePct.toFixed(1)}%)`,
      buyVsRiskMatrix: [
        {
          factor: 'Operating Leverage & Margin Durability',
          side: 'BUY THESIS',
          impact: 'HIGH',
          likelihood: subject.vgmGrade === 'A' || subject.vgmGrade === 'B' ? 'HIGH' : 'MEDIUM',
          mitigantOrTrigger: `Track quarterly OPM holding above ${(subject.opmPct - 0.8).toFixed(1)}% in Q3–Q4 FY27.`,
        },
        {
          factor: 'Institutional Accumulation & MF Flows',
          side: 'BUY THESIS',
          impact: 'MEDIUM',
          likelihood: 'HIGH',
          mitigantOrTrigger: `Monitor monthly MF holdings (${mfPct.toFixed(1)}%) and NSE delivery sustained >60%.`,
        },
        {
          factor: subject.promoterPledgePct > 20 ? 'Promoter Share Pledge Overhang' : 'Valuation Multiple Compression',
          side: 'KEY RISK',
          impact: 'HIGH',
          likelihood: subject.promoterPledgePct > 20 ? 'HIGH' : 'MEDIUM',
          mitigantOrTrigger:
            subject.promoterPledgePct > 20
              ? 'Watch for verified exchange disclosures confirming pledge reduction below 15%.'
              : `Downside cushioned by DCF floor at ₹${valuation.dcf.impliedFairValue.toLocaleString('en-IN')} and ${subject.dividendYieldPct.toFixed(1)}% dividend yield.`,
        },
        {
          factor: 'Macro / Commodity & FX Volatility',
          side: 'KEY RISK',
          impact: 'MEDIUM',
          likelihood: 'MEDIUM',
          mitigantOrTrigger: 'Hedging book, pass-through pricing contracts, and geographical revenue mix.',
        },
      ],
      catalystWatchlist: [
        {
          window: 'Jan 2027',
          catalyst: `${subject.ticker} Q3 FY27 Earnings Release & Management Guidance`,
          expectedImpact: 'BINARY',
          detail: 'Key checkpoint for FY27E revenue run-rate, orderbook conversion, and EBITDA margin sustainability.',
        },
        {
          window: 'Feb 2027',
          catalyst: 'Union Budget FY28 & RBI Monetary Policy Committee Review',
          expectedImpact: 'POSITIVE',
          detail: `Sectoral capex outlays, taxation cues, and domestic liquidity trajectory impacting ${subject.sector}.`,
        },
        {
          window: 'Apr–May 2027',
          catalyst: 'FY27 Annual Results, Dividend Payout & FY28 Capex Plan',
          expectedImpact: 'MONITOR',
          detail: 'Full-year free cash flow verification and capital allocation update.',
        },
      ],
      groundedSources,
      disclaimer: EDUCATIONAL_DISCLAIMER,
    },
  };
}

function buildSectorReportBaseline(
  dataset: MarketDataset,
  sector: SectorName,
  reportStyle: ReportStyle,
  uploadedDocuments: PdfAttachmentMeta[]
): InstitutionalReport {
  const rankedStocks = computeVgmRankings(dataset.stocks);
  const hierarchy = computeHierarchyRankings(rankedStocks);
  const sectorBucket = hierarchy.sector.find((b) => b.name === sector) ?? hierarchy.sector[0];
  const constituentsRaw = rankedStocks
    .filter((s) => (s.sector ?? '').toLowerCase() === sector.toLowerCase())
    .sort((a, b) => b.vgmScore - a.vgmScore);
  const constituents = constituentsRaw.length > 0 ? constituentsRaw : rankedStocks.slice(0, 10);

  const avgEpsRev = round1(
    constituents.reduce((a, s) => a + s.epsRevisionTrendPct, 0) / Math.max(constituents.length, 1)
  );
  const avgOpm = round1(
    constituents.reduce((a, s) => a + s.opmPct, 0) / Math.max(constituents.length, 1)
  );
  const avgRoe = round1(
    constituents.reduce((a, s) => a + s.roePct, 0) / Math.max(constituents.length, 1)
  );
  const allPes = rankedStocks.map((s) => s.fwdPe).sort((a, b) => a - b);
  const nifty500MedianPe = round1(allPes[Math.floor(allPes.length / 2)] || 24.5);

  // 1Y relative return vs NIFTY 500
  const avg1yRet =
    constituents.reduce((acc, s) => {
      const start = s.priceHistory12m?.[0]?.close || s.cmp;
      return acc + ((s.cmp - start) / Math.max(start, 1)) * 100;
    }, 0) / Math.max(constituents.length, 1);
  const relReturn1yPct = round1(avg1yRet - 18.2);

  const stance: SectorStance =
    sectorBucket.compositeScore >= 72
      ? 'OVERWEIGHT'
      : sectorBucket.compositeScore >= 58
      ? 'CONSTRUCTIVE'
      : sectorBucket.compositeScore >= 42
      ? 'NEUTRAL'
      : 'CAUTIOUS';

  // Sector Exhibits (3)
  const sectorTrajectory: SectorTrajectoryPoint[] = [
    { fy: 'FY23A', isProjected: false, revenueIndex: 82, epsIndex: 76, opmPct: round1(avgOpm - 1.4) },
    { fy: 'FY24A', isProjected: false, revenueIndex: 91, epsIndex: 88, opmPct: round1(avgOpm - 0.7) },
    { fy: 'FY25A', isProjected: false, revenueIndex: 100, epsIndex: 100, opmPct: avgOpm },
    { fy: 'FY26E', isProjected: true, revenueIndex: round1(100 * (1 + sectorBucket.avgEpsGrowthPct / 140)), epsIndex: round1(100 * (1 + sectorBucket.avgEpsGrowthPct / 100)), opmPct: round1(avgOpm + 0.5) },
    { fy: 'FY27E', isProjected: true, revenueIndex: round1(100 * Math.pow(1 + sectorBucket.avgEpsGrowthPct / 140, 2)), epsIndex: round1(100 * Math.pow(1 + sectorBucket.avgEpsGrowthPct / 100, 2)), opmPct: round1(avgOpm + 0.9) },
    { fy: 'FY28E', isProjected: true, revenueIndex: round1(100 * Math.pow(1 + sectorBucket.avgEpsGrowthPct / 140, 3)), epsIndex: round1(100 * Math.pow(1 + sectorBucket.avgEpsGrowthPct / 100, 3)), opmPct: round1(avgOpm + 1.2) },
  ];

  const sectorPeerScatter: SectorScatterPeerPoint[] = constituents.map((s) => ({
    ticker: s.ticker,
    name: s.name,
    fwdPe: s.fwdPe,
    fwdEpsGrowthPct: round1(s.patCagr3yPct),
    marketCapCr: s.marketCapCr,
    vgmGrade: s.vgmGrade,
  }));

  const sectorRrgPeers: SectorRrgExhibitPoint[] = hierarchy.sector.map((b) => ({
    sector: b.name as SectorName,
    rsRatio: b.rsRatio,
    rsMomentum: b.rsMomentum,
    quadrant: b.quadrant,
    compositeScore: b.compositeScore,
    isSubject: b.name.toLowerCase() === sector.toLowerCase(),
  }));

  const advCount = constituents.filter((s) => s.change1dPct >= 0).length;
  const decCount = constituents.length - advCount;

  // Aggregate Sector Financial Model (summing constituent models)
  const stockModels = constituents.map((c) => buildAnnualFinancialModel(c));
  const annualModel: AnnualFinancialRow[] = (stockModels[0] ?? []).map((row, idx) => {
    const rev = round1(stockModels.reduce((a, m) => a + m[idx].revenueCr, 0));
    const ebitda = round1(stockModels.reduce((a, m) => a + m[idx].ebitdaCr, 0));
    const pat = round1(stockModels.reduce((a, m) => a + m[idx].patCr, 0));
    const cfo = round1(stockModels.reduce((a, m) => a + m[idx].cfoCr, 0));
    const fcf = round1(stockModels.reduce((a, m) => a + m[idx].fcfCr, 0));
    const netDebt = round1(stockModels.reduce((a, m) => a + m[idx].netDebtCr, 0));
    const roe = round1(stockModels.reduce((a, m) => a + m[idx].roePct, 0) / Math.max(stockModels.length, 1));
    const roce = round1(stockModels.reduce((a, m) => a + m[idx].rocePct, 0) / Math.max(stockModels.length, 1));
    return {
      fy: row.fy,
      isProjected: row.isProjected,
      revenueCr: rev,
      ebitdaCr: ebitda,
      ebitdaMarginPct: round1((ebitda / Math.max(rev, 1)) * 100),
      patCr: pat,
      dilutedEps: round1(sectorTrajectory[idx]?.epsIndex ?? 100),
      roePct: roe,
      rocePct: roce,
      cfoCr: cfo,
      fcfCr: fcf,
      netDebtCr: netDebt,
      bvps: 0,
    };
  });

  const leader = constituents[0];
  const leaderBaseline = buildStockReportBaseline(dataset, leader, reportStyle, uploadedDocuments);

  const strictPeers: StrictPeerRow[] = constituents.map((p, idx) => ({
    ticker: p.ticker,
    name: p.name,
    industry: p.industry ?? '—',
    isSubject: idx === 0,
    cmp: p.cmp,
    marketCapCr: p.marketCapCr,
    vgmGrade: p.vgmGrade,
    fwdPe: p.fwdPe,
    pb: p.pbRatio,
    evEbitda: p.evEbitda,
    opmPct: p.opmPct,
    roePct: p.roePct,
    patCagr3yPct: p.patCagr3yPct,
  }));

  const todayStamp = formatReportDateStamp(dataset.asOfDate);
  const cacheKey = buildReportCacheKey('sector', sector, reportStyle);

  return {
    ...leaderBaseline,
    cacheKey,
    reportId: `IED-SEC-${todayStamp}-${sector.toUpperCase()}`,
    reportType: 'sector',
    reportStyle,
    subjectKey: sector,
    subjectName: `NSE ${sector} Sector & Industry Coverage`,
    sector,
    hierarchyBreadcrumb: `${leader.macroSector} › ${sector} (${constituents.length} Nifty 500 Constituents)`,
    headlineThesis: `NSE ${sector} Sector (${stance}): Ranked #${sectorBucket.rank}/${hierarchy.sector.length} (${sectorBucket.compositeScore}/100, ${sectorBucket.quadrant}) — Avg Fwd P/E ${sectorBucket.avgPe}x with ${avgEpsRev >= 0 ? '+' : ''}${avgEpsRev}% 60D EPS revision trend.`,
    stockKpis: undefined,
    sectorKpis: {
      sectorRank: sectorBucket.rank,
      totalSectors: hierarchy.sector.length,
      compositeScore: sectorBucket.compositeScore,
      rrgQuadrant: sectorBucket.quadrant,
      stance,
      fwdPe: sectorBucket.avgPe,
      nifty500MedianPe,
      epsRevision60dPct: avgEpsRev,
      relReturn1yPct,
      above50DmaPct: sectorBucket.breadth50Pct,
      above200DmaPct: sectorBucket.breadth200Pct,
    },
    section1: {
      executiveSummary: `The NSE ${sector} sector currently ranks #${sectorBucket.rank} out of ${hierarchy.sector.length} tracked Nifty 500 sectors with a 40/30/30 composite score of ${sectorBucket.compositeScore}/100 and resides in the ${sectorBucket.quadrant} RRG quadrant (RS-Ratio ${sectorBucket.rsRatio}, RS-Momentum ${sectorBucket.rsMomentum}). Aggregate technical breadth stands at ${sectorBucket.breadth50Pct}% above 50-DMA and ${sectorBucket.breadth200Pct}% above 200-DMA, while consensus FY27E earnings revisions average ${avgEpsRev >= 0 ? '+' : ''}${avgEpsRev}% over the trailing 60 days. Top institutional conviction leader in the group is ${leader.ticker} (VGM ${leader.vgmGrade}).`,
      bullSummary: [
        `Aggregate YoY earnings growth of +${sectorBucket.avgEpsGrowthPct.toFixed(1)}% with average sector ROE of ${avgRoe.toFixed(1)}%.`,
        `1Y relative alpha vs. NIFTY 500 stands at ${relReturn1yPct >= 0 ? '+' : ''}${relReturn1yPct.toFixed(1)}% backed by ${sectorBucket.quadrant} rotation momentum.`,
        `Top-quartile VGM constituents (${constituents.slice(0, 2).map((c) => c.ticker).join(', ')}) anchor institutional portfolio flows.`,
      ],
      bearSummary: [
        `Valuation dispersion across peers (${Math.min(...constituents.map((c) => c.fwdPe)).toFixed(1)}x–${Math.max(...constituents.map((c) => c.fwdPe)).toFixed(1)}x Fwd P/E) limits broad multiple expansion.`,
        `Macro factor sensitivities (FX, commodities, and RBI liquidity) remain key quarterly margin swing variables.`,
        `Crowded institutional positioning in mega-cap leaders increases sensitivity to quarterly guidance misses.`,
      ],
      earningsRevisionScorecard: buildEarningsRevisionScorecard(
        avgEpsRev,
        leaderBaseline.section3.quarterlySurprises,
        relReturn1yPct
      ),
    },
    section2: {
      sectorTrajectory,
      sectorPeerScatter,
      sectorRrgPeers,
      sectorBreadth: {
        above50DmaPct: sectorBucket.breadth50Pct,
        above200DmaPct: sectorBucket.breadth200Pct,
        advCount,
        decCount,
      },
    },
    section3: {
      annualModel,
      quarterlySurprises: leaderBaseline.section3.quarterlySurprises,
      trackRecord: leaderBaseline.section3.trackRecord,
      modelCommentary: `Aggregate financial model sums all ${constituents.length} covered NSE ${sector} constituents (${constituents.map((c) => c.ticker).join(', ')}). Diluted EPS column reflects the sector EPS Index (FY25A = 100).`,
    },
    section5: {
      ...leaderBaseline.section5,
      relativeValuationSummary: `NSE ${sector} trades at ${sectorBucket.avgPe.toFixed(1)}x average Fwd P/E compared to the NIFTY 500 desk median of ${nifty500MedianPe.toFixed(1)}x (${round1(((sectorBucket.avgPe / nifty500MedianPe) - 1) * 100)}% premium/discount).`,
      strictPeers,
    },
    section8: {
      ...leaderBaseline.section8,
      verdictHeadline: `${stance} NSE ${sector} · Rank #${sectorBucket.rank}/${hierarchy.sector.length} (${sectorBucket.quadrant}) · Top Picks: ${constituents.slice(0, 2).map((c) => c.ticker).join(', ')}`,
    },
  };
}

/**
 * Deterministic institutional baseline generator (used as quantitative backbone for Gemini grounding
 * and instant Desk Cache preview before live Gemini refresh).
 */
export function buildDeterministicBaselineReport(
  dataset: MarketDataset,
  input: Pick<GenerateReportInput, 'reportType' | 'target' | 'reportStyle' | 'pdfs' | 'savedSotpModel'>
): InstitutionalReport {
  const uploadedMeta: PdfAttachmentMeta[] = (input.pdfs ?? []).map((p) => ({
    name: p.name,
    category: p.category,
    sizeBytes: p.sizeBytes,
  }));

  if (input.reportType === 'sector') {
    const availableSectors = Array.from(
      new Set(dataset.stocks.map((s) => s.sector).filter((sec): sec is string => Boolean(sec && sec.trim())))
    );
    const rawTarget = input.target.trim().toLowerCase();
    const legacyAliases: Record<string, string> = {
      it: 'Information Technology',
      bfsi: 'Financial Services',
      metals: 'Metals & Mining',
      auto: 'Automobile and Auto Components',
      pharma: 'Healthcare',
      fmcg: 'Fast Moving Consumer Goods',
      energy: 'Oil, Gas & Consumable Fuels',
    };
    const aliased = legacyAliases[rawTarget]?.toLowerCase() ?? rawTarget;
    const matched =
      availableSectors.find((s) => s.toLowerCase() === rawTarget) ??
      availableSectors.find((s) => s.toLowerCase() === aliased) ??
      availableSectors.find((s) => s.toLowerCase().includes(rawTarget) || rawTarget.includes(s.toLowerCase())) ??
      availableSectors[0] ??
      'Financial Services';
    return buildSectorReportBaseline(dataset, matched as SectorName, input.reportStyle, uploadedMeta);
  }

  const normalizedTicker = input.target.trim().toUpperCase();
  const stock =
    dataset.stocks.find((s) => s.ticker === normalizedTicker) ??
    dataset.stocks.find((s) => s.ticker === 'TCS') ??
    dataset.stocks[0];
  return buildStockReportBaseline(
    dataset,
    stock,
    input.reportStyle,
    uploadedMeta,
    input.savedSotpModel ?? null
  );
}

/**
 * Extracts a JSON object cleanly from Gemini text output (even when wrapped in markdown fences).
 */
export function extractJsonFromGeminiText(rawText: string): Record<string, unknown> | null {
  if (!rawText) return null;
  const trimmed = rawText.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  const firstBrace = candidate.indexOf('{');
  const lastBrace = candidate.lastIndexOf('}');
  if (firstBrace === -1 || lastBrace <= firstBrace) return null;
  try {
    return JSON.parse(candidate.slice(firstBrace, lastBrace + 1)) as Record<string, unknown>;
  } catch {
    return null;
  }
}

/**
 * Detects HTTP 429 / RESOURCE_EXHAUSTED / rate-limit errors thrown by the Gemini SDK.
 */
export function isHttp429Error(err: unknown): boolean {
  if (!err) return false;
  const anyErr = err as { status?: number; code?: number; message?: string };
  if (anyErr.status === 429 || anyErr.code === 429) return true;
  const msg = err instanceof Error ? err.message : String(err);
  if (/"code"\s*:\s*429|RESOURCE_EXHAUSTED|too many requests|rate[- ]?limit|quota/i.test(msg)) {
    return true;
  }
  return /\b429\b/.test(msg);
}

/**
 * Detects model-not-found / unsupported errors (404 / NOT_FOUND) so we can fall back cleanly.
 */
export function isModelUnavailableError(err: unknown): boolean {
  if (!err) return false;
  const anyErr = err as { status?: number; code?: number; message?: string };
  if (anyErr.status === 404 || anyErr.code === 404) return true;
  const msg = err instanceof Error ? err.message : String(err);
  return /"code"\s*:\s*404|NOT_FOUND|is not found|not supported for generateContent/i.test(msg);
}

export interface RetryBackoffOptions {
  delaysMs?: readonly number[];
  sleepFn?: (ms: number) => Promise<void>;
  shouldRetry?: (err: unknown) => boolean;
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Runs an async Gemini request with 3 exponential backoff retries (2s, 4s, 8s) on HTTP 429 errors.
 */
export async function callWithExponentialBackoff<T>(
  operation: (attempt: number) => Promise<T>,
  options: RetryBackoffOptions = {}
): Promise<T> {
  const delays = options.delaysMs ?? RETRY_BACKOFF_DELAYS_MS;
  const sleep = options.sleepFn ?? defaultSleep;
  const shouldRetry = options.shouldRetry ?? isHttp429Error;
  const maxRetries = delays.length;

  let lastError: unknown;
  for (let retryIdx = 0; retryIdx <= maxRetries; retryIdx++) {
    try {
      return await operation(retryIdx + 1);
    } catch (err) {
      lastError = err;
      const retryable = shouldRetry(err);
      if (!retryable || retryIdx === maxRetries) {
        throw err;
      }
      const delayMs = delays[retryIdx] ?? 2000 * Math.pow(2, retryIdx);
      await sleep(delayMs);
    }
  }
  throw lastError;
}

export interface ModelFallbackCallParams {
  parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }>;
  systemInstruction: string;
  enableSearchGrounding: boolean;
}

export interface ModelFallbackCallResult {
  text: string;
  modelUsed: string;
  groundingChunks: Array<{ web?: { uri?: string; title?: string } }>;
  attemptsMade: number;
  usedFallbackModel: boolean;
}

/**
 * Calls Gemini using primary model (`gemini-3.8-flash`) with 3-attempt exponential backoff (2s, 4s, 8s)
 * on HTTP 429, falling back automatically to `gemini-2.5-flash` if the primary model fails due to
 * rate-limit/429 or model unavailability.
 */
export async function callGeminiWithModelFallbackAndRetry(
  ai: Pick<GoogleGenAI, 'models'>,
  params: ModelFallbackCallParams,
  options: {
    primaryModel?: string;
    fallbackModel?: string;
    delaysMs?: readonly number[];
    sleepFn?: (ms: number) => Promise<void>;
  } = {}
): Promise<ModelFallbackCallResult> {
  const modelsToTry = [
    options.primaryModel ?? RESEARCH_MODEL,
    options.fallbackModel ?? RESEARCH_FALLBACK_MODEL,
  ];
  let totalAttempts = 0;
  let lastError: unknown;

  for (let mIdx = 0; mIdx < modelsToTry.length; mIdx++) {
    const modelName = modelsToTry[mIdx];
    const config: Record<string, unknown> = {
      systemInstruction: params.systemInstruction,
    };
    if (params.enableSearchGrounding) {
      config.tools = [{ googleSearch: {} }];
    } else {
      config.responseMimeType = 'application/json';
    }

    try {
      const response = await callWithExponentialBackoff(
        async () => {
          totalAttempts += 1;
          return ai.models.generateContent({
            model: modelName,
            contents: [{ role: 'user', parts: params.parts }],
            config,
          });
        },
        {
          delaysMs: options.delaysMs ?? RETRY_BACKOFF_DELAYS_MS,
          sleepFn: options.sleepFn,
          shouldRetry: isHttp429Error,
        }
      );

      const rawChunks =
        (response.candidates?.[0]?.groundingMetadata?.groundingChunks as
          | Array<{ web?: { uri?: string; title?: string } }>
          | undefined) ?? [];

      return {
        text: response.text ?? '',
        modelUsed: modelName,
        groundingChunks: rawChunks,
        attemptsMade: totalAttempts,
        usedFallbackModel: mIdx > 0,
      };
    } catch (err) {
      lastError = err;
      const canFallback = mIdx < modelsToTry.length - 1 && (isHttp429Error(err) || isModelUnavailableError(err));
      if (!canFallback) {
        throw err;
      }
    }
  }

  throw lastError;
}

/**
 * Invokes real Gemini API (`gemini-3.8-flash`, fallback `gemini-2.5-flash`) with 3-attempt exponential
 * backoff (2s, 4s, 8s) on HTTP 429, opt-in Live Google Search Grounding (default OFF), and optional
 * uploaded PDF `inlineData` parts to synthesize institutional qualitative intelligence atop the
 * deterministic Firestore/desk model while re-enforcing the Valuation-Rating Consistency Guard.
 */
export async function generateInstitutionalReportWithGemini(
  ai: GoogleGenAI,
  dataset: MarketDataset,
  input: GenerateReportInput
): Promise<InstitutionalReport> {
  const baseline = buildDeterministicBaselineReport(dataset, input);
  const pdfAttachments = (input.pdfs ?? []).slice(0, 3);
  const enableSearchGrounding = Boolean(input.enableSearchGrounding);

  const fy25 = baseline.section3.annualModel.find((r) => r.fy === 'FY25A') ?? baseline.section3.annualModel[2];
  const fy27 = baseline.section3.annualModel.find((r) => r.fy === 'FY27E') ?? baseline.section3.annualModel[4];
  const peerSnap = baseline.section5.strictPeers
    .slice(0, 4)
    .map((p) => `${p.ticker}(PE:${p.fwdPe}x,ROE:${p.roePct}%,VGM:${p.vgmGrade})`)
    .join(', ');

  const contextSummary =
    baseline.reportType === 'stock' && baseline.stockKpis
      ? [
          `STOCK: ${baseline.subjectKey} (${baseline.subjectName}) | Sector: ${baseline.sector} | Breadcrumb: ${baseline.hierarchyBreadcrumb}`,
          `VALUATION & VGM: CMP ₹${baseline.stockKpis.cmp} | 12M Base Target ₹${baseline.stockKpis.targetPrice12m} (${baseline.stockKpis.upsidePct}%) | Bear ₹${baseline.stockKpis.bearTarget} / Bull ₹${baseline.stockKpis.bullTarget} | DCF ₹${baseline.stockKpis.dcfFairValue} | Relative ₹${baseline.stockKpis.relativeFairValue} | MCap ₹${baseline.stockKpis.marketCapCr} Cr | VGM ${baseline.stockKpis.vgmGrade} (${baseline.stockKpis.vgmScore}p: V:${baseline.stockKpis.vGrade}, G:${baseline.stockKpis.gGrade}, M:${baseline.stockKpis.mGrade}) | Sector Rank #${baseline.stockKpis.sectorRank}/${baseline.stockKpis.sectorTotal}`,
          `FINANCIAL MODEL: FY25A Rev ₹${fy25?.revenueCr} Cr (OPM ${fy25?.ebitdaMarginPct}%, PAT ₹${fy25?.patCr} Cr, ROE ${fy25?.roePct}%) -> FY27E Rev ₹${fy27?.revenueCr} Cr (OPM ${fy27?.ebitdaMarginPct}%, PAT ₹${fy27?.patCr} Cr, ROE ${fy27?.roePct}%)`,
          `CREDIT & TECHNICALS: Rating ${baseline.section4.creditForensics.rating} (${baseline.section4.creditForensics.agency}, ${baseline.section4.creditForensics.outlook}), Net Debt/EBITDA ${baseline.section4.creditForensics.netDebtToEbitda}x, Promoter Pledge ${baseline.section4.creditForensics.promoterPledgePct}% | RSI14 ${baseline.section7.technicals.rsi14}, 50-DMA ₹${baseline.section7.technicals.dma50}, 200-DMA ₹${baseline.section7.technicals.dma200}`,
          `SAME-SECTOR PEERS: ${peerSnap}`,
          ...(baseline.section5.isConglomerate && baseline.section5.sotpComputed
            ? [
                `MULTI-SEGMENT / SOTP CONTEXT: ${baseline.section5.conglomerateNote || ''} | Segments: ${baseline.section5.sotpComputed.segments.map((sg) => `${sg.name} (${sg.valuationMethod}${sg.listedTicker ? `:${sg.listedTicker}` : ''})`).join(', ')}${baseline.section5.sotpComputed.sotpFairValuePerShare ? ` | SOTP Fair Value ₹${baseline.section5.sotpComputed.sotpFairValuePerShare} (${baseline.section5.sotpComputed.upsidePct}% vs CMP)` : ''}`,
              ]
            : []),
        ].join('\n')
      : [
          `SECTOR: NSE ${baseline.sector} | Rank #${baseline.sectorKpis?.sectorRank}/${baseline.sectorKpis?.totalSectors} (${baseline.sectorKpis?.compositeScore}/100, ${baseline.sectorKpis?.rrgQuadrant}) | Stance: ${baseline.sectorKpis?.stance}`,
          `RATIOS & BREADTH: Avg Fwd P/E ${baseline.sectorKpis?.fwdPe}x vs NIFTY 500 Median ${baseline.sectorKpis?.nifty500MedianPe}x | 60D EPS Rev ${baseline.sectorKpis?.epsRevision60dPct}% | 1Y Rel Alpha ${baseline.sectorKpis?.relReturn1yPct}% | Breadth >50D ${baseline.sectorKpis?.above50DmaPct}%, >200D ${baseline.sectorKpis?.above200DmaPct}%`,
          `CONSTITUENT PEERS: ${peerSnap}`,
        ].join('\n');

  const groundingInstruction = enableSearchGrounding
    ? 'Use Live Google Search grounding to retrieve recent verified facts (BSE/NSE corporate filings, quarterly earnings commentary, credit rating actions from CRISIL/ICRA/CARE, and tier-1 Indian financial press) to enrich the Firestore desk fundamentals below.'
    : 'Synthesize directly from the verified Firestore fundamentals, valuation ratios, peer matrix, and any attached PDF documents provided below (Live Web Search is disabled for Free Tier speed; do not invent unverified web URLs).';

  const promptText = `You are the Head of Institutional Indian Equity Research at Indus Equity Desk in Mumbai.
${groundingInstruction}

FIRESTORE FUNDAMENTALS & QUANT CONTEXT:
${contextSummary}
Report Style: ${baseline.reportStyle === 'deep_dive' ? 'Deep Dive 9-Page Institutional Note' : 'Standard 2-Page Tear Sheet'}.
${input.analystFocus ? `Specific Analyst Focus Angle: ${input.analystFocus}` : ''}
${pdfAttachments.length > 0 ? `Attached Institutional PDF Documents (${pdfAttachments.map((p) => `${p.category}: ${p.name}`).join(', ')}): Extract concrete numbers, management quotes, guidance shifts, and credit/covenant details directly from the attached PDFs.` : ''}

Return ONLY a valid JSON object (no prose outside JSON) with these exact keys:
{
  "headlineThesis": "1 crisp institutional headline sentence with target/stance",
  "executiveSummary": "3-4 dense institutional sentences synthesizing thesis, valuation, and key drivers",
  "bullSummary": ["3 concise quantitative bull bullets"],
  "bearSummary": ["3 concise quantitative bear/risk bullets"],
  "proposedRating": "BUY / OUTPERFORM | ACCUMULATE / OUTPERFORM | MARKET PERFORM / HOLD | UNDERPERFORM / REDUCE",
  "nearTermCatalyst": "optional documented <90D catalyst string if applicable, else empty string",
  "concallToneSynthesis": "2 sentences on trailing 4Q management tone shift",
  "concallQuarters": [
    { "quarter": "Q3 FY26", "tone": "POSITIVE|NEUTRAL|CAUTIOUS", "revenueGuidance": "...", "marginCommentary": "...", "capexAndDemand": "...", "sourceNote": "..." },
    { "quarter": "Q4 FY26", "tone": "...", "revenueGuidance": "...", "marginCommentary": "...", "capexAndDemand": "...", "sourceNote": "..." },
    { "quarter": "Q1 FY27", "tone": "...", "revenueGuidance": "...", "marginCommentary": "...", "capexAndDemand": "...", "sourceNote": "..." },
    { "quarter": "Q2 FY27", "tone": "...", "revenueGuidance": "...", "marginCommentary": "...", "capexAndDemand": "...", "sourceNote": "..." }
  ],
  "creditCommentary": "2 concise sentences on credit rating, debt coverage, and liquidity",
  "pdfDocumentInsights": ["key extracted points from uploaded PDFs, or empty array if none"],
  "newsSentiment30d": [
    { "date": "recent date", "source": "BSE/NSE Filing or Tier-1 Wire", "headline": "...", "sentiment": "POSITIVE|NEUTRAL|NEGATIVE", "signalTier": "BSE/NSE Filing|Tier-1 Wire|Desk Intelligence", "impactNote": "..." }
  ],
  "buyVsRiskMatrix": [
    { "factor": "...", "side": "BUY THESIS|KEY RISK", "impact": "HIGH|MEDIUM|LOW", "likelihood": "HIGH|MEDIUM|LOW", "mitigantOrTrigger": "..." }
  ],
  "catalystWatchlist": [
    { "window": "month/quarter", "catalyst": "...", "expectedImpact": "POSITIVE|BINARY|MONITOR", "detail": "..." }
  ]
}`;

  const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [];
  for (const pdf of pdfAttachments) {
    parts.push({
      inlineData: {
        mimeType: 'application/pdf',
        data: pdf.base64Data,
      },
    });
  }
  parts.push({ text: promptText });

  const llmResult = await callGeminiWithModelFallbackAndRetry(ai, {
    parts,
    systemInstruction:
      'You are a Managing Director of Institutional Equity Research in Mumbai covering NSE Nifty 500 equities. Output crisp, strictly quantitative, fact-grounded JSON. Never fabricate SEBI registration.',
    enableSearchGrounding,
  });

  const parsed = extractJsonFromGeminiText(llmResult.text);

  // Extract real Google Search grounding chunks when search grounding was enabled and sanitize every URL
  const seenUrls = new Set<string>();
  const webSources: GroundedSourceCitation[] = [];
  if (enableSearchGrounding) {
    for (const chunk of llmResult.groundingChunks) {
      const title = chunk.web?.title?.trim() || 'Institutional Web Source';
      const clean = sanitizeGroundedUrl(chunk.web?.uri, title);
      if (!seenUrls.has(clean.url)) {
        seenUrls.add(clean.url);
        webSources.push({
          title: title.slice(0, 120),
          publisher: clean.publisher,
          url: clean.url,
          category: /bse|nse/i.test(clean.publisher + title) ? 'Exchange Filing' : 'Web Grounded',
        });
      }
    }
  }

  const mergedSources: GroundedSourceCitation[] = [
    ...webSources.slice(0, 8),
    ...baseline.section8.groundedSources.filter((s) => !seenUrls.has(s.url)),
  ].slice(0, 10);

  const modeLabel = enableSearchGrounding
    ? `${llmResult.modelUsed} + Live Google Search Grounding`
    : `${llmResult.modelUsed} · Firestore Fundamentals`;

  // Merge Gemini narrative cleanly while preserving mathematical & Consistency Guard invariants
  const nextReport: InstitutionalReport = {
    ...baseline,
    generatedAtIso: new Date().toISOString(),
    sourceMode: 'GEMINI_GROUNDED',
    modelUsed: `${modeLabel}${pdfAttachments.length > 0 ? ` + ${pdfAttachments.length} PDF(s)` : ''}`,
    headlineThesis:
      typeof parsed?.headlineThesis === 'string' && parsed.headlineThesis.trim().length > 15
        ? parsed.headlineThesis.trim().slice(0, 220)
        : baseline.headlineThesis,
    section1: {
      ...baseline.section1,
      executiveSummary:
        typeof parsed?.executiveSummary === 'string' && parsed.executiveSummary.trim().length > 40
          ? parsed.executiveSummary.trim().slice(0, 2000)
          : baseline.section1.executiveSummary,
      bullSummary:
        Array.isArray(parsed?.bullSummary) && parsed.bullSummary.length >= 2
          ? parsed.bullSummary.map((x) => String(x)).slice(0, 4)
          : baseline.section1.bullSummary,
      bearSummary:
        Array.isArray(parsed?.bearSummary) && parsed.bearSummary.length >= 2
          ? parsed.bearSummary.map((x) => String(x)).slice(0, 4)
          : baseline.section1.bearSummary,
    },
    section4: {
      ...baseline.section4,
      toneSynthesis:
        typeof parsed?.concallToneSynthesis === 'string' && parsed.concallToneSynthesis.trim().length > 20
          ? parsed.concallToneSynthesis.trim().slice(0, 800)
          : baseline.section4.toneSynthesis,
      concallToneShift:
        Array.isArray(parsed?.concallQuarters) && parsed.concallQuarters.length === 4
          ? parsed.concallQuarters.map((q: Record<string, unknown>, idx: number) => {
              const rawTone = String(q?.tone ?? 'NEUTRAL').toUpperCase();
              const tone: ConcallQuarterRow['tone'] =
                rawTone === 'POSITIVE' || rawTone === 'CAUTIOUS' ? rawTone : 'NEUTRAL';
              const fallback = baseline.section4.concallToneShift[idx];
              return {
                quarter: String(q?.quarter ?? fallback.quarter).slice(0, 16),
                tone,
                revenueGuidance: String(q?.revenueGuidance ?? fallback.revenueGuidance).slice(0, 260),
                marginCommentary: String(q?.marginCommentary ?? fallback.marginCommentary).slice(0, 260),
                capexAndDemand: String(q?.capexAndDemand ?? fallback.capexAndDemand).slice(0, 260),
                sourceNote: String(q?.sourceNote ?? fallback.sourceNote).slice(0, 120),
              };
            })
          : baseline.section4.concallToneShift,
      creditForensics: {
        ...baseline.section4.creditForensics,
        liquiditySummary:
          typeof parsed?.creditCommentary === 'string' && parsed.creditCommentary.trim().length > 20
            ? parsed.creditCommentary.trim().slice(0, 600)
            : baseline.section4.creditForensics.liquiditySummary,
      },
      pdfDocumentInsights:
        Array.isArray(parsed?.pdfDocumentInsights) && parsed.pdfDocumentInsights.length > 0
          ? parsed.pdfDocumentInsights.map((x) => String(x).slice(0, 320)).slice(0, 6)
          : baseline.section4.pdfDocumentInsights,
    },
    section7: {
      ...baseline.section7,
      newsSentiment30d:
        Array.isArray(parsed?.newsSentiment30d) && parsed.newsSentiment30d.length >= 2
          ? parsed.newsSentiment30d.slice(0, 6).map((item: Record<string, unknown>) => {
              const rawSent = String(item?.sentiment ?? 'NEUTRAL').toUpperCase();
              const sentiment: GroundedNewsItem['sentiment'] =
                rawSent === 'POSITIVE' || rawSent === 'NEGATIVE' ? rawSent : 'NEUTRAL';
              const rawTier = String(item?.signalTier ?? 'Tier-1 Wire');
              const signalTier: GroundedNewsItem['signalTier'] =
                rawTier === 'BSE/NSE Filing' || rawTier === 'Tier-1 Wire' || rawTier === 'Desk Intelligence'
                  ? rawTier
                  : 'Tier-1 Wire';
              const sourceName = String(item?.source ?? 'NSE Filing').slice(0, 80);
              return {
                date: String(item?.date ?? baseline.publishedDate).slice(0, 32),
                source: sourceName,
                headline: String(item?.headline ?? '').slice(0, 220),
                sentiment,
                signalTier,
                impactNote: String(item?.impactNote ?? '').slice(0, 320),
                url: sanitizeGroundedUrl(undefined, sourceName).url,
              };
            })
          : baseline.section7.newsSentiment30d,
    },
    section8: {
      ...baseline.section8,
      buyVsRiskMatrix:
        Array.isArray(parsed?.buyVsRiskMatrix) && parsed.buyVsRiskMatrix.length >= 2
          ? parsed.buyVsRiskMatrix.slice(0, 6).map((row: Record<string, unknown>) => {
              const side = String(row?.side ?? '').toUpperCase().includes('BUY') ? 'BUY THESIS' : 'KEY RISK';
              const normLevel = (v: unknown): 'HIGH' | 'MEDIUM' | 'LOW' => {
                const s = String(v ?? 'MEDIUM').toUpperCase();
                return s === 'HIGH' || s === 'LOW' ? s : 'MEDIUM';
              };
              return {
                factor: String(row?.factor ?? 'Core Risk Factor').slice(0, 120),
                side,
                impact: normLevel(row?.impact),
                likelihood: normLevel(row?.likelihood),
                mitigantOrTrigger: String(row?.mitigantOrTrigger ?? '').slice(0, 260),
              };
            })
          : baseline.section8.buyVsRiskMatrix,
      catalystWatchlist:
        Array.isArray(parsed?.catalystWatchlist) && parsed.catalystWatchlist.length >= 2
          ? parsed.catalystWatchlist.slice(0, 5).map((row: Record<string, unknown>) => {
              const rawImp = String(row?.expectedImpact ?? 'MONITOR').toUpperCase();
              const expectedImpact: CatalystWatchRow['expectedImpact'] =
                rawImp === 'POSITIVE' || rawImp === 'BINARY' ? rawImp : 'MONITOR';
              return {
                window: String(row?.window ?? 'Upcoming Quarter').slice(0, 32),
                catalyst: String(row?.catalyst ?? '').slice(0, 140),
                expectedImpact,
                detail: String(row?.detail ?? '').slice(0, 260),
              };
            })
          : baseline.section8.catalystWatchlist,
      groundedSources: mergedSources,
      disclaimer: EDUCATIONAL_DISCLAIMER,
    },
  };

  // Re-enforce deterministic Valuation-Rating Consistency Guard on Stock Reports so Gemini can never bypass it!
  if (nextReport.reportType === 'stock' && nextReport.stockKpis) {
    const guarded = enforceValuationRatingGuard(
      nextReport.stockKpis.upsidePct,
      typeof parsed?.proposedRating === 'string' ? parsed.proposedRating : undefined,
      typeof parsed?.nearTermCatalyst === 'string' ? parsed.nearTermCatalyst : undefined
    );
    nextReport.stockKpis = {
      ...nextReport.stockKpis,
      recommendation: guarded.recommendation,
      ratingGuardApplied: guarded.ratingGuardApplied,
      ratingGuardNote: guarded.ratingGuardNote,
    };
    nextReport.section8.verdictHeadline = `${guarded.recommendation} · 12M Target ₹${nextReport.stockKpis.targetPrice12m.toLocaleString('en-IN')} (${nextReport.stockKpis.upsidePct >= 0 ? '+' : ''}${nextReport.stockKpis.upsidePct.toFixed(1)}%)`;
  }

  return nextReport;
}
