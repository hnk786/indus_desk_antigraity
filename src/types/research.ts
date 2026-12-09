import type {
  ConsensusEstimatesSummary,
  ForwardCatalystItem,
  Grade,
  ManagementGuidanceRow,
  RrgQuadrant,
  SectorName,
} from "./market.ts";
import type { SotpComputedResult, SotpModelRecord } from "./sotp.ts";

export type Sentiment = 'POSITIVE' | 'NEUTRAL' | 'NEGATIVE';
export type ReportType = 'stock' | 'sector';
export type ReportStyle = 'standard' | 'deep_dive';

export type InstitutionalRecommendation =
  | 'BUY / OUTPERFORM'
  | 'ACCUMULATE / OUTPERFORM'
  | 'BUY (CATALYST-BACKED)'
  | 'MARKET PERFORM / HOLD'
  | 'UNDERPERFORM / REDUCE';

export type SectorStance = 'OVERWEIGHT' | 'CONSTRUCTIVE' | 'NEUTRAL' | 'CAUTIOUS' | 'UNDERWEIGHT';

export type ConcallTone = 'POSITIVE' | 'NEUTRAL' | 'CAUTIOUS';

export type PdfDocCategory = 'Concall Transcript' | 'Annual Report' | 'Credit Rating Note';

export interface UploadedPdfAttachment {
  name: string;
  category: PdfDocCategory;
  sizeBytes: number;
  base64Data: string;
}

export interface PdfAttachmentMeta {
  name: string;
  category: PdfDocCategory;
  sizeBytes: number;
}

export interface EarningsRevisionFactor {
  factor: 'Agreement' | 'Magnitude' | 'Upside' | 'Surprise';
  score: number; // 0-100
  grade: Grade;
  metricLabel: string;
  commentary: string;
}

export interface RelativePricePoint {
  month: string;
  stock: number;
  nifty500: number;
}

export interface QuarterlySurprisePoint {
  quarter: string;
  estEps: number;
  actEps: number;
  surprisePct: number;
  revenueCr: number;
  opmPct: number;
}

export interface AnnualFinancialRow {
  fy: string;
  isProjected: boolean;
  revenueCr: number;
  ebitdaCr: number;
  ebitdaMarginPct: number;
  patCr: number;
  dilutedEps: number;
  roePct: number;
  rocePct: number;
  cfoCr: number;
  fcfCr: number;
  netDebtCr: number;
  bvps: number;
}

export interface MultiYearTrackRecordRow {
  horizon: '1Y' | '3Y' | '5Y' | '10Y';
  salesCagrPct: number | null;
  patCagrPct: number | null;
  avgRoePct: number | null;
  avgRocePct: number | null;
  cfoToPatPct: number | null;
}

export interface ValuationFootballMethod {
  method: string;
  low: number;
  mid: number;
  high: number;
  note: string;
}

export interface FcffProjectionPoint {
  fy: string;
  fcffCr: number;
  pvFcffCr: number;
  discountFactor: number;
}

export interface ReverseDcfPoint {
  impliedCagrPct: number;
  impliedValue: number;
}

export interface BollingerSessionPoint {
  session: string;
  close: number;
  upper: number;
  middle: number;
  lower: number;
}

export interface ConcallQuarterRow {
  quarter: string;
  tone: ConcallTone;
  revenueGuidance: string;
  marginCommentary: string;
  capexAndDemand: string;
  sourceNote: string;
}

export interface CreditForensicsProfile {
  agency: 'CRISIL' | 'ICRA' | 'CARE' | 'India Ratings';
  rating: string;
  outlook: 'Stable' | 'Positive' | 'Negative' | 'Watch Developing';
  netDebtToEbitda: number;
  interestCoverage: number;
  promoterPledgePct: number;
  liquiditySummary: string;
  covenantWatch: string;
}

export interface DcfModelSummary {
  waccPct: number;
  costOfEquityPct: number;
  terminalGrowthPct: number;
  explicitPvCr: number;
  terminalPvCr: number;
  enterpriseValueCr: number;
  netDebtCr: number;
  equityValueCr: number;
  impliedFairValue: number;
  waccSteps: number[];
  tgrSteps: number[];
  sensitivityGrid: number[][]; // rows = waccSteps, cols = tgrSteps
}

export interface ScenarioValuationRow {
  scenario: 'Bear' | 'Base' | 'Bull';
  probabilityPct: number;
  fy28eEps: number;
  exitMultiple: number;
  targetPrice: number;
  impliedReturnPct: number;
  keyDriver: string;
}

export interface StrictPeerRow {
  ticker: string;
  name: string;
  industry: string;
  isSubject: boolean;
  cmp: number;
  marketCapCr: number;
  vgmGrade: Grade;
  fwdPe: number;
  pb: number;
  evEbitda: number;
  opmPct: number;
  roePct: number;
  patCagr3yPct: number;
}

export interface ShareholdingQuarterRow {
  quarter: string;
  promoterPct: number;
  fiiPct: number;
  diiPct: number;
  mfPct: number;
  publicPct: number;
}

export interface MacroSensitivityRow {
  driver: string;
  moveUnit: string;
  ebitdaImpactBps: number;
  direction: 'TAILWIND' | 'HEADWIND' | 'NEUTRAL';
  mechanism: string;
}

export interface TechnicalIndicatorSummary {
  dma50: number;
  dma200: number;
  rsi14: number;
  macd: number;
  macdSignal: number;
  adx14: number;
  pivot: number;
  s1: number;
  s2: number;
  r1: number;
  r2: number;
  trendVerdict: 'BULLISH MOMENTUM' | 'CONSTRUCTIVE BASE' | 'RANGEBOUND' | 'BEARISH PRESSURE';
}

export interface GroundedNewsItem {
  date: string;
  source: string;
  headline: string;
  sentiment: Sentiment;
  signalTier: 'BSE/NSE Filing' | 'Tier-1 Wire' | 'Desk Intelligence';
  impactNote: string;
  url?: string;
}

export interface RiskMatrixRow {
  factor: string;
  side: 'BUY THESIS' | 'KEY RISK';
  impact: 'HIGH' | 'MEDIUM' | 'LOW';
  likelihood: 'HIGH' | 'MEDIUM' | 'LOW';
  mitigantOrTrigger: string;
}

export interface CatalystWatchRow {
  window: string;
  catalyst: string;
  expectedImpact: 'POSITIVE' | 'BINARY' | 'MONITOR';
  detail: string;
}

export interface GroundedSourceCitation {
  title: string;
  publisher: string;
  url: string;
  category: 'Exchange Filing' | 'Web Grounded' | 'Uploaded PDF' | 'Desk Dataset';
}

export interface SectorTrajectoryPoint {
  fy: string;
  isProjected: boolean;
  revenueIndex: number;
  epsIndex: number;
  opmPct: number;
}

export interface SectorScatterPeerPoint {
  ticker: string;
  name: string;
  fwdPe: number;
  fwdEpsGrowthPct: number;
  marketCapCr: number;
  vgmGrade: Grade;
}

export interface SectorRrgExhibitPoint {
  sector: string;
  rsRatio: number;
  rsMomentum: number;
  quadrant: RrgQuadrant;
  compositeScore: number;
  isSubject: boolean;
}

export interface InstitutionalReport {
  cacheKey: string;
  reportId: string;
  reportType: ReportType;
  reportStyle: ReportStyle;
  subjectKey: string; // Ticker or Sector name
  subjectName: string;
  sector: string;
  hierarchyBreadcrumb: string;
  publishedDate: string;
  generatedAtIso: string;
  coverageHorizon: string;
  sourceMode: 'GEMINI_GROUNDED' | 'DESK_MODEL';
  modelUsed: string;
  uploadedDocuments: PdfAttachmentMeta[];

  // Masthead & Headline
  headlineThesis: string;

  // 4-Card KPI Banner (Stock vs Sector)
  stockKpis?: {
    sectorRank: number;
    sectorTotal: number;
    vGrade: Grade;
    gGrade: Grade;
    mGrade: Grade;
    vgmGrade: Grade;
    vgmScore: number;
    recommendation: InstitutionalRecommendation;
    ratingGuardApplied: boolean;
    ratingGuardNote: string;
    cmp: number;
    targetPrice12m: number;
    upsidePct: number;
    bearTarget: number;
    bullTarget: number;
    dcfFairValue: number;
    relativeFairValue: number;
    marketCapCr: number;
  };
  sectorKpis?: {
    sectorRank: number;
    totalSectors: number;
    compositeScore: number;
    rrgQuadrant: RrgQuadrant;
    stance: SectorStance;
    fwdPe: number;
    nifty500MedianPe: number;
    epsRevision60dPct: number;
    relReturn1yPct: number;
    above50DmaPct: number;
    above200DmaPct: number;
  };

  // Section 1: Executive Summary & 4-Factor Earnings Revision Scorecard
  section1: {
    executiveSummary: string;
    bullSummary: string[];
    bearSummary: string[];
    earningsRevisionScorecard: EarningsRevisionFactor[];
  };

  // Section 2: Visual Exhibits
  section2: {
    // Stock Exhibits (9)
    priceVsNifty12m?: RelativePricePoint[];
    quarterlySurprise?: QuarterlySurprisePoint[];
    annualTrajectory?: AnnualFinancialRow[];
    valuationFootballField?: ValuationFootballMethod[];
    fcffVsPv5y?: FcffProjectionPoint[];
    reverseDcfCurve?: ReverseDcfPoint[];
    bollinger60d?: BollingerSessionPoint[];
    // Sector Exhibits (3)
    sectorTrajectory?: SectorTrajectoryPoint[];
    sectorPeerScatter?: SectorScatterPeerPoint[];
    sectorRrgPeers?: SectorRrgExhibitPoint[];
    sectorBreadth?: { above50DmaPct: number; above200DmaPct: number; advCount: number; decCount: number };
  };

  // Section 3: Financial Model & Track Record
  section3: {
    annualModel: AnnualFinancialRow[];
    quarterlySurprises: QuarterlySurprisePoint[];
    trackRecord: MultiYearTrackRecordRow[];
    modelCommentary: string;
  };

  // Section 4: 4Q Concall Tone Shift & Credit Forensics
  section4: {
    concallToneShift: ConcallQuarterRow[];
    toneSynthesis: string;
    creditForensics: CreditForensicsProfile;
    pdfDocumentInsights?: string[];
    managementGuidanceTracker?: ManagementGuidanceRow[];
    forwardCatalysts?: ForwardCatalystItem[];
    consensusSnapshot?: ConsensusEstimatesSummary;
  };

  // Section 5: Valuation Framework & Strict Peer Matrix
  section5: {
    dcf: DcfModelSummary;
    relativeValuationSummary: string;
    scenarios: ScenarioValuationRow[];
    strictPeers: StrictPeerRow[];
    isConglomerate?: boolean;
    conglomerateNote?: string;
    sotpModel?: SotpModelRecord;
    sotpComputed?: SotpComputedResult;
  };

  // Section 6: Smart Money & Macro Sensitivity
  section6: {
    shareholdingTrend: ShareholdingQuarterRow[];
    topMutualFunds: {
      schemeName: string;
      amc: string;
      weightPct: number;
      change4mBps: number;
    }[];
    netMf4mChangeBps: number;
    recentDeals: {
      date: string;
      dealType: string;
      side: 'BUY' | 'SELL';
      counterparty: string;
      valueCr: number;
      price: number;
    }[];
    macroSensitivities: MacroSensitivityRow[];
  };

  // Section 7: Technicals & 30D Grounded News Sentiment
  section7: {
    technicals: TechnicalIndicatorSummary;
    newsSentiment30d: GroundedNewsItem[];
  };

  // Section 8: Investment Verdict & Grounded Sources
  section8: {
    verdictHeadline: string;
    buyVsRiskMatrix: RiskMatrixRow[];
    catalystWatchlist: CatalystWatchRow[];
    groundedSources: GroundedSourceCitation[];
    disclaimer: string;
  };
}
