import type { StockForensics } from "../lib/stockNormalizer.ts";

export type SectorName = 'IT' | 'Metals' | 'BFSI' | 'Auto' | 'Pharma' | 'FMCG';

export type { StockForensics };

export type Grade = 'A' | 'B' | 'C' | 'D' | 'F';

export type RrgQuadrant = 'LEADING' | 'WEAKENING' | 'LAGGING' | 'IMPROVING';

export type NavSectionId =
  | 'briefing'
  | 'gift-nifty'
  | 'premarket-shocks'
  | 'charts'
  | 'screener'
  | 'sectors'
  | 'compare'
  | 'studio'
  | 'mutual-funds'
  | 'flows'
  | 'calendars'
  | 'news-ai'
  | 'commodities'
  | 'portfolio'
  | 'data-explorer'
  | 'doc-vault'
  | 'reg30-disclosures'
  | 'social-studio'
  | 'archive-vault'
  | 'subscriptions'
  | 'options-opstra'
  | 'edge-desk'
  | 'theta-desk'
  | 'no-code-lab'
  | 'autopilot'
  | 'technicals'
  | 'tutorials';

export type CommodityCategory =
  | 'Energy'
  | 'Base Metals'
  | 'Precious Metals'
  | 'Agri'
  | 'FX';

export type CommodityTrendSignal =
  | 'BULLISH BREAKOUT'
  | 'RANGEBOUND'
  | 'COST RELIEF';

export type CommodityTimeframe = '1M' | '3M' | '6M' | '1Y';

export interface CommodityPricePoint {
  date: string;
  close: number;
}

export interface CommodityStockSensitivity {
  ticker: string;
  direction: 'TAILWIND' | 'HEADWIND';
  ebitdaBpsPer5PctMove: number;
  transmissionChannel: string;
}

export interface StockCommodityExposureSummary {
  commodityId: string;
  commodityName: string;
  symbol: string;
  category: CommodityCategory;
  spotValue: number;
  spotDisplay: string;
  unit: string;
  change1dPct: number;
  change1mPct: number;
  trendSignal: CommodityTrendSignal;
  direction: 'TAILWIND' | 'HEADWIND';
  ebitdaBpsPer5PctMove: number;
  transmissionChannel: string;
}

export interface TapeInstrument {
  id: string;
  symbol: string;
  label: string;
  category?: CommodityCategory;
  secondaryQuote?: string;
  lastValue: number;
  change1dPct: number;
  change1wPct?: number;
  change1mPct: number;
  changeYtdPct?: number;
  high52w?: number;
  low52w?: number;
  trendSignal?: CommodityTrendSignal;
  unit: string;
  format: 'index' | 'fx' | 'commodity' | 'vol';
  sparkline: number[];
  history90d?: CommodityPricePoint[];
  history1y?: CommodityPricePoint[];
  impactSectors: string[];
  beneficiaries: string[];
  headwinds: string[];
  marginSensitivities?: CommodityStockSensitivity[];
  macroNote?: string;
}

export type HierarchyLevel = 'macroSector' | 'sector' | 'industry' | 'basicIndustry';

export type MomentumHorizonId =
  | 'canonical'
  | 'longTerm'
  | 'mediumTerm'
  | 'swing'
  | 'intraday';

export type MomentumAlignmentTag =
  | 'ALL_HORIZON_LEADER'
  | 'PULLBACK_IN_UPTREND'
  | 'EARLY_TURNAROUND'
  | 'OVEREXTENDED_CLIMAX'
  | 'MIXED_DRIFT'
  | 'DOWNTREND_WEAKNESS';

export type MomentumHorizonFeedSource =
  | 'UNIVERSE'
  | 'DAILY_BARS'
  | 'YAHOO_REALTIME'
  | 'BROKER_FYERS'
  | 'UNAVAILABLE';

export interface MomentumHorizonReading {
  horizon: Exclude<MomentumHorizonId, 'canonical'>;
  label: string;
  timeframeLabel: string;
  score: number | null;
  grade: Grade | null;
  source: MomentumHorizonFeedSource;
  asOfIso?: string;
  metrics: VgmMetricPercentile[];
}

export interface MomentumHorizonsBreakdown {
  longTerm: MomentumHorizonReading;
  mediumTerm: MomentumHorizonReading;
  swing: MomentumHorizonReading;
  intraday: MomentumHorizonReading;
  alignmentTag: MomentumAlignmentTag;
  alignmentLabel: string;
  alignmentSummary: string;
  dataQualityNote?: string;
}

export interface VgmMetricPercentile {
  key: string;
  label: string;
  rawValue: number;
  unit: string;
  sectorMedian: number;
  percentile: number;
  direction: 'lower_better' | 'higher_better';
  weightPct?: number;
}

export interface VgmBreakdown {
  valuePercentile: number;
  growthPercentile: number;
  momentumPercentile: number;
  rawWeightedScore: number;
  compositeScore: number;
  vGrade: Grade;
  gGrade: Grade;
  mGrade: Grade;
  vgmGrade: Grade;
  sectorPeerCount: number;
  valueMetrics: VgmMetricPercentile[];
  growthMetrics: VgmMetricPercentile[];
  momentumMetrics: VgmMetricPercentile[];
  momentumHorizons?: MomentumHorizonsBreakdown;
}

export interface VgmWeights {
  value: number;
  growth: number;
  momentum: number;
}

export interface VgmFactorScores {
  vScore: number | null;
  gScore: number | null;
  mScore: number | null;
  compositeVgm: number | null;
  vGrade: Grade | null;
  gGrade: Grade | null;
  mGrade: Grade | null;
  vgmGrade: Grade | null;
  validVCount: number;
  validGCount: number;
  validMCount: number;
}

export interface VgmRangeFilter {
  min: number | null;
  max: number | null;
}

export interface VgmFactorFilterState {
  weights: VgmWeights;
  momentumHorizon?: MomentumHorizonId;
  compositeGrade: Grade | 'ALL';
  compositeRange: VgmRangeFilter;
  weightedRange: VgmRangeFilter;
  vRange: VgmRangeFilter;
  gRange: VgmRangeFilter;
  mRange: VgmRangeFilter;
}

export interface StatementFundamentalsSummary {
  ttmRevenueCr: number | null;
  ttmEbitdaCr: number | null;
  ttmPatCr: number | null;
  ttmFcfCr: number | null;
  netDebtCr: number | null;
  cashCr: number | null;
  capexCr: number | null;
  quarterlyRevYoYPct: number | null;
  quarterlyPatYoYPct: number | null;
  quarterlyOpmLatestPct: number | null;
  receivableDaysCurrent: number | null;
  receivableDaysPrior: number | null;
  annualPeriodsCount: number;
  quarterlyPeriodsCount: number;
}

export interface StockRecord {
  ticker: string;
  docId: string;
  name: string;
  macroSector: string;
  sector: string | null;
  group?: string | null;
  industry: string;
  basicIndustry: string;
  cmp: number;
  change1dPct: number;
  change5dPct?: number | null;
  change10dPct?: number | null;
  change1mPct: number;
  change3mPct: number;
  change6mPct: number;
  change1yPct?: number | null;
  high52w: number;
  low52w: number;
  marketCapCr: number;
  trailingPe: number;
  fwdPe: number;
  pbRatio: number;
  evEbitda: number;
  earningsYieldPct: number;
  opmPct: number;
  roePct: number;
  rocePct: number;
  epsGrowthPct: number;
  revGrowthPct: number;
  revenueCagr3yPct: number;
  revenueCagr5yPct: number;
  patCagr3yPct: number;
  epsRevisionTrendPct: number;
  deliveryPct: number;
  dma50: number;
  dma200: number;
  above50Dma: boolean;
  above200Dma: boolean;
  swingEma20?: number | null;
  swingRsi14?: number | null;
  weeklyRsi14?: number | null;
  monthlyRsi14?: number | null;
  swingAdx14?: number | null;
  swingVolRatio20d?: number | null;
  swingBbSqueezePct?: number | null;
  intradayOpen?: number | null;
  intradayHigh?: number | null;
  intradayLow?: number | null;
  intradayPrevClose?: number | null;
  intradayVolume?: number | null;
  avgVolume10d?: number | null;
  intradayVwap?: number | null;
  intradayQuoteTimeIso?: string | null;
  intradayDelayMinutes?: number | null;
  intradayFeedSource?: MomentumHorizonFeedSource;
  vGrade: Grade;
  gGrade: Grade;
  mGrade: Grade;
  vgmGrade: Grade;
  vgmScore: number;
  vgmBreakdown: VgmBreakdown;
  promoterHoldingPct: number;
  promoterPledgePct: number;
  fiiHoldingPct: number;
  diiHoldingPct: number;
  mfHoldingPct: number;
  beta: number;
  dividendYieldPct: number;
  forensicFlags: string[];
  thesisSummary: string;
  priceHistory: { date: string; close: number }[];
  priceHistory12m: { month: string; close: number }[];
  piotroskiFScore?: number | null;
  beneishMScore?: number | null;
  beneishRiskFlag?: 'CLEAN' | 'WATCH' | 'HIGH RISK' | null;
  forensics: StockForensics;
  updatedAtIso?: string | null;
  forwardIntelligence?: StockForwardIntelligence;
  forensicProfile?: StockForensicProfile;
  statementFundamentals?: StatementFundamentalsSummary;
}

export type BeneishRiskZone = 'HIGH RISK' | 'GREY ZONE' | 'CLEAN';

export type BeneishVariableCode =
  | 'DSRI'
  | 'GMI'
  | 'AQI'
  | 'SGI'
  | 'DEPI'
  | 'SGAI'
  | 'TATA'
  | 'LVGI';

export interface BeneishVariableItem {
  code: BeneishVariableCode;
  label: string;
  value: number;
  weight: number;
  contribution: number;
  benchmark: string;
  flagged: boolean;
}

export interface BeneishMScoreResult {
  score: number;
  zone: BeneishRiskZone;
  thresholdHighRisk: number;
  thresholdClean: number;
  flaggedCount: number;
  variables: BeneishVariableItem[];
}

export interface PiotroskiSignalItem {
  id: string;
  group: 'Profitability' | 'Leverage & Liquidity' | 'Operating Efficiency';
  label: string;
  passed: boolean;
  metricDetail: string;
}

export interface PiotroskiFScoreResult {
  score: number;
  maxScore: 9;
  strengthLabel: 'Strong (7–9)' | 'Moderate (4–6)' | 'Weak (0–3)';
  signals: PiotroskiSignalItem[];
}

export type AltmanZone = 'Safe' | 'Grey' | 'Distress';

export interface AltmanZScoreResult {
  score: number;
  zone: AltmanZone;
  label: 'Safe > 2.99' | 'Grey 1.81–2.99' | 'Distress < 1.81';
  components: {
    x1WorkingCapitalToAssets: number;
    x2RetainedEarningsToAssets: number;
    x3EbitToAssets: number;
    x4MarketCapToLiabilities: number;
    x5SalesToAssets: number;
  };
}

export interface CashGovernanceChecks {
  cfoToEbitda3yPct: number;
  cfoFlagged: boolean;
  receivableDaysCurrent: number;
  receivableDaysPrior: number;
  receivableDaysDelta: number;
  receivableFlagged: boolean;
  contingentLiabilitiesPctNetWorth: number;
  contingentFlagged: boolean;
  promoterPledgePct: number;
  pledgeFlagged: boolean;
}

export type BfsiSubType =
  | 'Private Bank'
  | 'PSU Bank'
  | 'NBFC'
  | 'Housing Finance'
  | 'Insurance';

export interface BfsiBankingMetrics {
  subType: BfsiSubType;
  nimPct: number;
  casaRatioPct: number | null;
  gnpaPct: number;
  nnpaPct: number;
  pcrPct: number;
  carPct: number;
  costToIncomePct: number;
  creditCostPct: number;
  roaPct: number;
  bookValuePerShare: number;
  adjustedBookValuePerShare: number;
  pAbv: number;
  peerMedianPAbv: number;
  costOfEquityPct: number;
  sustainableRoePct: number;
  terminalGrowthPct: number;
}

export interface BfsiPeerComparisonRow {
  ticker: string;
  name: string;
  subType: BfsiSubType;
  cmp: number;
  pb: number;
  pAbv: number;
  roePct: number;
  roaPct: number;
  nimPct: number;
  gnpaPct: number;
  isSubject: boolean;
}

export interface BfsiValuationResult {
  regressionSlope: number;
  regressionIntercept: number;
  pbRoeRegressionFairPb: number;
  pbRoeRegressionFairValue: number;
  pbRoeUpsidePct: number;
  justifiedPb: number;
  excessReturnFairValue: number;
  excessReturnUpsidePct: number;
  pvExplicitExcessReturnPerShare: number;
  pvTerminalExcessReturnPerShare: number;
  currentPb: number;
  currentPAbv: number;
  peerMedianPAbv: number;
  pAbvPremiumDiscountPct: number;
  costOfEquityPct: number;
  sustainableRoePct: number;
  terminalGrowthPct: number;
  peerComparison: BfsiPeerComparisonRow[];
}

export interface ValuationBandPoint {
  month: string;
  dateIso: string;
  pe: number;
  pb: number;
}

export type ValuationBandRegime =
  | 'Deep Discount < -1σ'
  | 'Fair Zone'
  | 'Expensive > +1σ';

export interface ValuationBandStats {
  metric: 'PE' | 'PB';
  current: number;
  median: number;
  mean: number;
  sd: number;
  plus1Sd: number;
  plus2Sd: number;
  minus1Sd: number;
  minus2Sd: number;
  zScore: number;
  regime: ValuationBandRegime;
}

export interface ShareholdingQuarterRecord {
  quarter: string;
  promoterPct: number;
  promoterPledgePct: number;
  fiiPct: number;
  diiPct: number;
  mfPct: number;
  insuranceOtherDiiPct: number;
  publicPct: number;
}

export interface Shareholding4QSummary {
  quarters: [
    ShareholdingQuarterRecord,
    ShareholdingQuarterRecord,
    ShareholdingQuarterRecord,
    ShareholdingQuarterRecord,
  ];
  promoterQoqDelta: number;
  pledgeQoqDelta: number;
  fiiQoqDelta: number;
  diiQoqDelta: number;
  publicQoqDelta: number;
  signal:
    | 'INSTITUTIONAL ACCUMULATION'
    | 'PROMOTER DILUTION'
    | 'FII DISTRIBUTION'
    | 'STABLE OWNERSHIP';
  signalNote: string;
}

export interface StockForensicRedFlag {
  code:
    | 'BENEISH_HIGH_RISK'
    | 'BENEISH_GREY_ZONE'
    | 'ALTMAN_DISTRESS'
    | 'LOW_CFO_CONVERSION'
    | 'RECEIVABLE_DAYS_JUMP'
    | 'HIGH_CONTINGENT_LIAB'
    | 'HIGH_PROMOTER_PLEDGE'
    | 'BFSI_CREDIT_COST_WATCH';
  label: string;
  severity: 'CRITICAL' | 'WARNING';
  metricValue: string;
  detail: string;
}

export interface StockForensicProfile {
  isBfsi: boolean;
  beneish: BeneishMScoreResult | null;
  piotroski: PiotroskiFScoreResult | null;
  altman: AltmanZScoreResult | null;
  cashGovernance: CashGovernanceChecks;
  bfsiMetrics: BfsiBankingMetrics | null;
  bfsiValuation: BfsiValuationResult | null;
  valuationBands60m: ValuationBandPoint[];
  peBandStats: ValuationBandStats;
  pbBandStats: ValuationBandStats;
  shareholding4q: Shareholding4QSummary;
  activeRedFlags: StockForensicRedFlag[];
  isEstimatedFallback?: boolean;
}

export interface DcfAssumptions {
  revenueCagr5yPct: number;
  targetEbitdaMarginPct: number;
  waccPct: number;
  terminalGrowthPct: number;
  exitEvEbitdaMultiple: number;
}

export interface DcfBaseFundamentals {
  baseRevenueCr: number;
  baseEbitdaMarginPct: number;
  baseFcfCr: number;
  netDebtCr: number;
  sharesCr: number;
  historical5yFcfCagrPct: number;
  fcfToEbitdaConversionPct: number;
  dataBasis?: 'AUDITED_STATEMENTS' | 'SECTOR_HEURISTIC';
  defaultAssumptions: DcfAssumptions;
}

export interface FcfProjectionYear {
  fy: string;
  yearIndex: number;
  revenueCr: number;
  ebitdaMarginPct: number;
  ebitdaCr: number;
  fcfCr: number;
  discountFactor: number;
  pvFcfCr: number;
}

export interface DcfScenarioOutput {
  scenario: 'Bear' | 'Base' | 'Bull';
  fairValuePerShare: number;
  upsidePct: number;
  gordonFairValue: number;
  exitMultipleFairValue: number;
  enterpriseValueCr: number;
  equityValueCr: number;
  terminalValueCr: number;
  revenueCagr5yPct: number;
  targetEbitdaMarginPct: number;
  waccPct: number;
  exitEvEbitdaMultiple: number;
}

export type ReverseDcfVerdict =
  | 'Underpricing Growth'
  | 'Fairly Priced'
  | 'Priced for Perfection';

export interface ReverseDcfResult {
  implied5yFcfCagrPct: number;
  historical5yFcfCagrPct: number;
  spreadPct: number;
  verdict: ReverseDcfVerdict;
  marketImpliedEvCr: number;
  currentFcfCr: number;
  waccPct: number;
  terminalGrowthPct: number;
}

export interface DcfSensitivityMatrix {
  waccSteps: number[];
  tgrSteps: number[];
  grid: number[][];
  baseRowIdx: number;
  baseColIdx: number;
}

export interface ValuationWorkbenchResult {
  assumptions: DcfAssumptions;
  projections5y: FcfProjectionYear[];
  scenarios: DcfScenarioOutput[];
  sensitivity: DcfSensitivityMatrix;
  reverseDcf: ReverseDcfResult;
  gordonBaseFairValue: number;
  exitMultipleBaseFairValue: number;
  blendedBaseFairValue: number;
  blendedBaseUpsidePct: number;
  dataBasis?: 'AUDITED_STATEMENTS' | 'SECTOR_HEURISTIC';
}

export type GuidanceDeliveryStatus = 'BEAT' | 'ON TRACK' | 'DELAYED / MISSED';

export type GuidanceCategory =
  | 'Revenue Growth'
  | 'EBITDA Margin'
  | 'Capex Outlay'
  | 'Order Book / Capacity';

export interface ManagementGuidanceRow {
  id: string;
  metric: string;
  category: GuidanceCategory;
  currentGuidance: string;
  targetTimeline: string;
  priorQuarterPromise: string;
  deliveryStatus: GuidanceDeliveryStatus;
  evidenceNote: string;
  sourceLabel?: string;
}

export type CatalystCategory =
  | 'Capex Commissioning'
  | 'PLI / Regulatory'
  | 'M&A / Demerger NCLT'
  | 'Anchor Lock-In'
  | 'Credit Rating Review';

export interface ForwardCatalystItem {
  id: string;
  title: string;
  category: CatalystCategory;
  expectedWindow: string;
  impactMagnitude: 'HIGH' | 'MED' | 'LOW';
  direction: 'BULL' | 'BEAR' | 'BINARY';
  detail: string;
}

export interface ConsensusEstimatesSummary {
  fy1Label: string;
  fy2Label: string;
  fy1Eps: number;
  fy2Eps: number;
  fy1EpsGrowthPct: number;
  fy2EpsGrowthPct: number;
  consensusTargetPrice: number;
  impliedUpsidePct: number;
  analystCount: number;
  upgrades30d: number;
  downgrades30d: number;
  upgrades90d: number;
  downgrades90d: number;
  filingContextSummary: string;
}

export interface StockForwardIntelligence {
  fundamentals: DcfBaseFundamentals;
  projections5y: FcfProjectionYear[];
  reverseDcf: ReverseDcfResult;
  guidanceRows: ManagementGuidanceRow[];
  catalysts: ForwardCatalystItem[];
  consensus: ConsensusEstimatesSummary;
  lastParsedAtIst?: string;
  lastParsedSource?: string;
}

export interface SectorRotationItem {
  sector: string;
  change1dPct: number;
  change1mPct: number;
  change3mPct: number;
  relativeReturn1mPct: number;
  rsRatio: number;
  rsMomentum: number;
  rankScore: number;
  quadrant: RrgQuadrant;
  stockCount: number;
  advancers: number;
  decliners: number;
  breadthPct: number;
  avgPe: number;
  avgEpsGrowthPct: number;
  leaderTicker: string;
  avgVgmScore: number;
}

export type HeatmapBaselineMode = 'PREV_CLOSE' | 'TODAY_OPEN';

export interface SectorIndexIntradayTile {
  symbol: string;
  name: string;
  mappedSector: string;
  feedSource: MomentumHorizonFeedSource;
  last: number | null;
  open: number | null;
  high: number | null;
  low: number | null;
  prevClose: number | null;
  prevCloseReturnPct: number | null;
  openReturnPct: number | null;
  overnightGapPct: number | null;
  dayRangePosPct: number | null;
  quoteTimeIso: string | null;
  delayMinutes: number | null;
  sessionDateIso: string | null;
}

export interface SectorIndexIntradayResponse {
  ok: boolean;
  sessionDateIso: string | null;
  syncedAtIst: string;
  indices: SectorIndexIntradayTile[];
  stats: {
    totalIndices: number;
    yahooRealtimeCount: number;
    brokerFallbackCount: number;
    unavailableCount: number;
    fyersCallsUsed: number;
  };
  fyersError?: string;
  rateLimited?: boolean;
}

export interface HierarchyBucketRanking {
  id: string;
  level: HierarchyLevel;
  name: string;
  parentLabel: string;
  rank: number;
  compositeScore: number;
  relativeStrengthScore: number;
  breadthScore: number;
  earningsGrowthScore: number;
  change1dPct: number;
  change1mPct: number;
  change3mPct: number;
  relativeReturn1mPct: number;
  breadth50Pct: number;
  breadth200Pct: number;
  breadthPct: number;
  avgPe: number;
  avgEpsGrowthPct: number;
  rsRatio: number;
  rsMomentum: number;
  quadrant: RrgQuadrant;
  stockCount: number;
  leaderTicker: string;
  constituentTickers: string[];
  vgm: VgmFactorScores;
}

export interface HierarchyRankingsResult {
  benchmark1mPct: number;
  benchmark3mPct: number;
  macroSector: HierarchyBucketRanking[];
  sector: HierarchyBucketRanking[];
  industry: HierarchyBucketRanking[];
  basicIndustry: HierarchyBucketRanking[];
}

export type RrgPlaybackTimeframe =
  | 'INTRA_5M'
  | 'INTRA_15M'
  | 'INTRA_1H'
  | '1M'
  | '1Q'
  | '1Y';
export type RrgSamplingInterval =
  | '5m'
  | '15m'
  | '1h'
  | 'daily'
  | 'weekly'
  | 'monthly';
export type RrgSnapshotSource =
  | 'SCHEDULED_CLOSE'
  | 'MANUAL_CAPTURE'
  | 'HISTORICAL_YAHOO_NSE'
  | 'INTRADAY_YAHOO_NSE';

export interface RrgTrailCoordinate {
  date: string;
  rsRatio: number;
  rsMomentum: number;
}

export interface RrgSnapshotSectorPoint {
  id: string;
  name: string;
  parentLabel: string;
  rank: number;
  compositeScore: number;
  relativeStrengthScore: number;
  breadthScore: number;
  earningsGrowthScore: number;
  change1dPct: number;
  change1mPct: number;
  change3mPct: number;
  relativeReturn1mPct: number;
  breadth50Pct: number;
  breadth200Pct: number;
  breadthPct: number;
  avgPe: number;
  avgEpsGrowthPct: number;
  rsRatio: number;
  rsMomentum: number;
  quadrant: RrgQuadrant;
  stockCount: number;
  leaderTicker: string;
  trail: RrgTrailCoordinate[];
}

export interface RrgDailySnapshot {
  date: string; // YYYY-MM-DD (IST trading date)
  capturedAtIso: string;
  source: RrgSnapshotSource;
  benchmark: string;
  sectorCount: number;
  sectors: RrgSnapshotSectorPoint[];
}

export interface RrgSchedulerStatus {
  active: boolean;
  scheduleLabel: string;
  lastCapturedDate: string | null;
  lastCapturedAtIso: string | null;
  nextScheduledIst: string;
}

export interface RrgPlaybackResponse {
  timeframe: RrgPlaybackTimeframe;
  samplingInterval: RrgSamplingInterval;
  totalDailySnapshotsStored: number;
  earliestDate: string | null;
  latestDate: string | null;
  schedulerStatus: RrgSchedulerStatus;
  frames: RrgDailySnapshot[];
}

export interface RebasedPricePoint {
  month: string;
  [ticker: string]: string | number;
}

export interface PeerCompareResponse {
  primary: StockRecord;
  peers: StockRecord[];
  eligiblePeers: {
    ticker: string;
    name: string;
    sector: string;
    industry: string;
    basicIndustry: string;
    vgmGrade: Grade;
    cmp: number;
  }[];
  sector: string;
  industry: string;
  sameIndustryOnly: boolean;
  rebasedSeries12m: RebasedPricePoint[];
}

export interface FiiDiiSession {
  date: string;
  label: string;
  fiiNetCr: number;
  diiNetCr: number;
  totalNetCr: number;
  niftyClose: number;
  niftyChangePct?: number;
  fiiGrossBuyCr?: number;
  fiiGrossSellCr?: number;
  diiGrossBuyCr?: number;
  diiGrossSellCr?: number;
  fiiIndexFutCr?: number;
  fiiIndexOptCr?: number;
  fiiStockFutCr?: number;
  fiiStockOptCr?: number;
  source?: string;
}

export interface InstitutionalDeal {
  id: string;
  date: string;
  ticker: string;
  companyName: string;
  dealType: 'BULK' | 'BLOCK' | 'INSIDER';
  side: 'BUY' | 'SELL';
  entity: string;
  dealSizeCr: number;
  avgPrice: number;
  pctEquity: number;
  quantity?: number;
  exchange?: 'NSE' | 'BSE';
}

export interface DeskAlert {
  id: string;
  ticker: string;
  companyName: string;
  sector: string;
  severity: 'CRITICAL' | 'WARNING';
  category: 'THESIS_BREAK' | 'FORENSIC' | 'EARNINGS';
  trigger: string;
  detail: string;
  detectedAt: string;
}

export type MacroCountryCode = 'IN' | 'US' | 'CN' | 'EU';

export type MacroEventCategory =
  | 'Rates & Policy'
  | 'Inflation'
  | 'Growth & Output'
  | 'Labor & Trade';

export type MacroSurpriseDirection = 'BEAT' | 'MISS' | 'INLINE' | 'UPCOMING';

export interface MacroMarketTransmission {
  nifty50Impact: string;
  bankNiftyImpact: string;
  india10yGsecImpact: string;
  usdInrImpact: string;
  beneficiarySectors: SectorName[];
  vulnerableSectors: SectorName[];
  beneficiaryTickers: string[];
  vulnerableTickers: string[];
  transmissionMechanism: string;
  deskPlaybook: string;
}

export type CorporateActionType =
  | 'DIVIDEND'
  | 'BONUS'
  | 'SPLIT'
  | 'RIGHTS'
  | 'BUYBACK';

export interface CalendarEvent {
  id: string;
  date: string;
  timeIst: string;
  category: 'EARNINGS' | 'MACRO' | 'CORP_ACTION';
  title: string;
  ticker?: string;
  region: 'INDIA' | 'US' | 'GLOBAL';
  impact: 'HIGH' | 'MEDIUM' | 'LOW';
  consensus: string;
  prior: string;
  isToday: boolean;
  countryCode?: MacroCountryCode;
  macroCategory?: MacroEventCategory;
  actual?: string | null;
  surpriseDelta?: string | null;
  surpriseDirection?: MacroSurpriseDirection;
  releaseStatus?: 'RELEASED' | 'UPCOMING';
  sourceAgency?: string;
  transmission?: MacroMarketTransmission;
  // Corporate Actions metadata (for category === 'CORP_ACTION')
  corporateActionType?: CorporateActionType;
  companyName?: string;
  sector?: string;
  exDate?: string;
  exDateIso?: string;
  recordDate?: string;
  termsOrRatio?: string;
  dividendYieldPct?: number;
  dividendSubtype?: 'Interim' | 'Final' | 'Special';
  daysToEx?: number;
}

export type NewsImpactHorizon = 'Tactical (1–5D)' | 'Structural (1–4Q)';

export type NewsPlLineItem = 'Revenue' | 'EBITDA Margin' | 'Order Book' | 'Cost of Funds';

export type NewsSourceCategory =
  | 'EXCHANGE_REG'
  | 'INDIA_MEDIA'
  | 'GLOBAL_MACRO'
  | 'AI_SCORED';

export interface NewsImpactItem {
  id: string;
  headline: string;
  source: string;
  sourceCategory?: NewsSourceCategory;
  url?: string;
  publishedAt: string;
  sentiment: 'POSITIVE' | 'NEUTRAL' | 'NEGATIVE';
  confidencePct: number;
  impactHorizon: NewsImpactHorizon;
  plLineItem: NewsPlLineItem;
  plTransmissionNote: string;
  impactSummary: string;
  affectedSectors: string[];
  affectedTickers: string[];
  modelUsed?: string;
  isCustomAnalyzed?: boolean;
}

export interface MutualFundHoldingItem {
  ticker: string;
  weightPct: number;
  momDeltaBps: number;
}

export type MutualFundAssetClass = 'Equity' | 'Debt' | 'Hybrid' | 'ETF';

export type MutualFundCategory =
  | 'Large Cap'
  | 'Large & Mid Cap'
  | 'Flexi Cap'
  | 'Multi Cap'
  | 'Mid Cap'
  | 'Small Cap'
  | 'Focused'
  | 'Value / Contra'
  | 'Sectoral / Thematic'
  | 'ELSS'
  | 'Corporate Bond'
  | 'Debt - Duration'
  | 'Gilt'
  | 'Liquid'
  | 'Index/ETF'
  | 'Hybrid'
  | 'Long - Short (SIF)'
  | 'FoF / Commodity';

export interface NavHistoryPoint {
  month: string;
  dateIso: string;
  nav: number;
  benchmarkNav: number;
}

export type HoldingActionTag =
  | 'NEW_ENTRY'
  | 'INCREASED'
  | 'REDUCED'
  | 'COMPLETE_EXIT'
  | 'UNCHANGED';

export interface MfMonthlyHoldingPoint {
  month: string;
  weightPct: number;
  shares: number;
}

export interface MfHolding4MRecord {
  ticker: string;
  companyName: string;
  sector: SectorName;
  months: [
    MfMonthlyHoldingPoint,
    MfMonthlyHoldingPoint,
    MfMonthlyHoldingPoint,
    MfMonthlyHoldingPoint,
  ];
  change1mSharesPct: number | null;
  change3mSharesPct: number | null;
  change1mShares: number;
  change3mShares: number;
  actionTag: HoldingActionTag;
}

export interface MfNonEquityHoldingRow {
  fincode: number;
  instrument: string;
  bucket: 'DEBT' | 'MISC' | 'CASH';
  months: [number, number, number, number]; // % of AUM across [M-3, M-2, M-1, Latest]
}

export interface MfDebtHoldingAggregateRow {
  fincode: number;
  instrument: string;
  bucket: 'DEBT' | 'MISC' | 'CASH';
  schemeCount: number;
  totalValueCr: number;
  prevValueCr: number;
  delta1mCr: number;
  avgWeightPct: number;
  topHolders: Array<{ schemeCode: string; schemeName: string; weightPct: number; valueCr: number }>;
}

export interface MfDebtHoldingsPayload {
  disclosureMonth: string;
  schemeCountScanned: number;
  debtItems: MfDebtHoldingAggregateRow[];
  miscItems: MfDebtHoldingAggregateRow[];
  cashItems: MfDebtHoldingAggregateRow[];
  totalDebtCr: number;
  totalMiscCr: number;
  totalCashCr: number;
  lastSyncedIso: string;
}

export interface MfMonthlyCashAllocation {
  month: string;
  equityPct: number;
  cashDebtPct: number;
  debtPct?: number;
  miscPct?: number;
  cashPct?: number;
  sectorWeights: Partial<Record<SectorName, number>>;
}

export interface MutualFundScheme {
  schemeCode: string;
  schemeName: string;
  amc: string;
  assetClass: MutualFundAssetClass;
  category: MutualFundCategory;
  plan: 'Direct Growth' | 'Regular Growth';
  aumCr: number;
  trackRecordYears: number;
  latestNav: number;
  change1dPct: number;
  // Point-to-Point Returns (%)
  return1mPct: number;
  return3mPct: number;
  return6mPct: number;
  return1yPct: number;
  return3yPct: number;
  return5yPct: number;
  return10yPct: number | null;
  // Portfolio Attributes
  portfolioPe: number | null;
  portfolioPb: number | null;
  largeCapPct: number;
  midCapPct: number;
  smallCapPct: number;
  turnoverPct: number;
  ytmPct: number | null;
  modifiedDurationYrs: number | null;
  // Risk Ratios
  expenseRatio: number;
  alpha: number;
  beta: number;
  sharpe: number;
  sortino: number;
  stdDevPct: number;
  infoRatio: number;
  // Deterministic 1-5 Star Rating Engine / Official RupeeVest Rating Outputs
  starRating: 1 | 2 | 3 | 4 | 5 | null;
  ratingStatus: 'RATED' | 'UNRATED';
  unratedReason?: string;
  categoryPercentile: number | null;
  rupeeVestScore: number;
  topHoldings: MutualFundHoldingItem[];
  navHistory60m: NavHistoryPoint[];
  // 4-Month AMFI Disclosure Portfolio Tracker
  disclosureMonths: [string, string, string, string];
  holdings4m: MfHolding4MRecord[];
  monthlyAllocations: [
    MfMonthlyCashAllocation,
    MfMonthlyCashAllocation,
    MfMonthlyCashAllocation,
    MfMonthlyCashAllocation,
  ];
  // Live RupeeVest Institutional Metadata
  rupeeVestClassification?: string;
  isSif?: boolean;
  fundType?: 'Open Ended' | 'Closed Ended' | 'Interval' | string;
  return2yPct?: number | null;
  ytdReturnPct?: number | null;
  avgMarketCapCr?: number | null;
  avgMaturityYrs?: number | null;
  consistencyScore?: string | number | null;
  riskGrade?: string | number | null;
  costFactor?: string | number | null;
  fundManager?: string;
  benchmarkIndex?: string;
  exitLoad?: string;
  noOfStocks?: number;
  highestSector?: string;
  minInvestment?: number;
  nav52wHigh?: number;
  nav52wLow?: number;
  inceptionDate?: string;
  debtHoldings4m?: MfNonEquityHoldingRow[];
  miscHoldings4m?: MfNonEquityHoldingRow[];
  cashHoldings4m?: MfNonEquityHoldingRow[];
  monthwiseAumCr?: [number | null, number | null, number | null, number | null];
  dataSource?: 'rupeevest' | 'amfi' | 'seed';
}

export interface CategoryReturnAverage {
  category: MutualFundCategory;
  count: number;
  return1mPct: number;
  return3mPct: number;
  return6mPct: number;
  return1yPct: number;
  return3yPct: number;
  return5yPct: number;
  return10yPct: number | null;
}

export interface RollingReturnSeriesPoint {
  month: string;
  benchmark: number;
  [schemeCode: string]: string | number;
}

export interface RollingReturnSummaryRow {
  schemeCode: string;
  schemeName: string;
  isBenchmark?: boolean;
  minPct: number;
  maxPct: number;
  avgPct: number;
  pctAbove12: number;
  pctAbove15: number;
  observations: number;
}

export interface RollingReturnsResult {
  windowYears: 1 | 3 | 5;
  benchmarkLabel: string;
  series: RollingReturnSeriesPoint[];
  summaries: RollingReturnSummaryRow[];
}

export interface SipTimelinePoint {
  month: string;
  invested: number;
  corpus: number;
}

export interface SipXirrResult {
  schemeCode: string;
  schemeName: string;
  monthlySipInr: number;
  tenureYears: number;
  annualStepUpPct: number;
  totalInvested: number;
  currentCorpus: number;
  absoluteGain: number;
  absoluteReturnPct: number;
  xirrPct: number;
  totalUnits: number;
  finalNav: number;
  timeline: SipTimelinePoint[];
}

export interface StockMfHolderDetail {
  schemeCode: string;
  schemeName: string;
  amc: string;
  category: MutualFundCategory;
  weightPct: number;
  momDeltaBps: number;
  sharesHeld: number;
  prevSharesHeld: number;
  shares3mAgo: number;
  change1mShares: number;
  change1mSharesPct: number | null;
  change3mSharesPct: number | null;
  actionTag: HoldingActionTag;
  holdingValueCr: number;
  months4m: [
    MfMonthlyHoldingPoint,
    MfMonthlyHoldingPoint,
    MfMonthlyHoldingPoint,
    MfMonthlyHoldingPoint,
  ];
}

export interface StockMfTrendPoint {
  month: string;
  totalShares: number;
  totalValueCr: number;
  schemeCount: number;
  avgWeightPct: number;
}

export interface StockMfOwnership {
  ticker: string;
  companyName: string;
  sector: string;
  totalMfHoldingPct: number;
  freeFloatPctOwnedByMfs: number;
  totalMfShares: number;
  totalMfValueCr: number;
  net1mShareDelta: number;
  net1mShareDeltaPct: number;
  net1mValueCr: number;
  momChangeBps: number;
  amcCount: number;
  schemeCount: number;
  newEntriesCount: number;
  increasedCount: number;
  reducedCount: number;
  exitsCount: number;
  trend4m: StockMfTrendPoint[];
  holders: StockMfHolderDetail[];
}

export interface PortfolioTrackerSectorShift {
  sector: SectorName;
  month0Pct: number;
  currentPct: number;
  delta3mPct: number;
}

export interface PortfolioTracker4MResult {
  schemeCode: string;
  schemeName: string;
  amc: string;
  category: MutualFundCategory;
  assetClass: MutualFundAssetClass;
  aumCr: number;
  disclosureMonths: [string, string, string, string];
  holdings: MfHolding4MRecord[];
  actionCounts: {
    all: number;
    NEW_ENTRY: number;
    INCREASED: number;
    REDUCED: number;
    COMPLETE_EXIT: number;
    UNCHANGED: number;
  };
  sectorShifts: PortfolioTrackerSectorShift[];
  monthlyAllocations: [
    MfMonthlyCashAllocation,
    MfMonthlyCashAllocation,
    MfMonthlyCashAllocation,
    MfMonthlyCashAllocation,
  ];
  debtHoldings4m?: MfNonEquityHoldingRow[];
  miscHoldings4m?: MfNonEquityHoldingRow[];
  cashHoldings4m?: MfNonEquityHoldingRow[];
  monthwiseAumCr?: [number | null, number | null, number | null, number | null];
}

export interface MfManagerFlowItem {
  fincode: number;
  ticker: string | null;
  companyName: string;
  sector: string;
  capClass: 'Large-Cap' | 'Mid-Cap' | 'Small-Cap' | 'Other';
  disclosureDate: string;
  monthLabel: string;
  netQtyChange: number;
  approxValueCr: number;
}

export interface MfManagerSectorSummary {
  sector: string;
  buyValueCr: number;
  sellValueCr: number;
  netValueCr: number;
  buyCount: number;
  sellCount: number;
}

export interface MfManagerFlowsPayload {
  monthLabel: string;
  disclosureDate: string;
  attracting: MfManagerFlowItem[];
  sellingPressure: MfManagerFlowItem[];
  sectorNetSummary: MfManagerSectorSummary[];
  lastSyncedIso: string;
  usedFallbackCache?: boolean;
  liveError?: string;
}

export interface PairwiseOverlapCell {
  rowCode: string;
  colCode: string;
  overlapPct: number;
  sharedStockCount: number;
}

export interface OverlappingStockRow {
  ticker: string;
  companyName: string;
  sector: SectorName;
  heldByCount: number;
  totalFunds: number;
  weights: Record<string, number>;
  minSharedWeight: number;
  avgWeight: number;
}

export interface FundOverlapComparisonResult {
  schemes: MutualFundScheme[];
  matrix: PairwiseOverlapCell[];
  sectorComparison: Array<{
    sector: SectorName;
    [schemeCode: string]: string | number;
  }>;
  overlappingStocks: OverlappingStockRow[];
}

export interface ResearchReportRecord {
  id: string;
  ticker: string;
  title: string;
  rating: 'OVERWEIGHT' | 'NEUTRAL' | 'UNDERWEIGHT';
  targetPrice: number;
  cmpAtNote: number;
  thesisSummary: string;
  keyRisks: string;
  visibility: 'public_desk' | 'private';
  authorName: string;
  authorId: string;
  updatedAtIso: string;
}

export type NlScreenerFilterField =
  | 'vgmGrade'
  | 'sector'
  | 'rocePct'
  | 'roePct'
  | 'fwdPe'
  | 'pbRatio'
  | 'evEbitda'
  | 'deliveryPct'
  | 'above200Dma'
  | 'above50Dma'
  | 'beneishZone'
  | 'piotroskiScore'
  | 'altmanZone'
  | 'promoterPledgePct'
  | 'dividendYieldPct'
  | 'marketCapCr'
  | 'patCagr3yPct'
  | 'epsGrowthPct'
  | 'change1mPct'
  | 'change5dPct'
  | 'mLongTermScore'
  | 'mMediumTermScore'
  | 'mSwingScore'
  | 'mIntradayScore'
  | 'momentumAlignment'
  | 'swingRvol'
  | 'intradayRvol'
  | 'beta';

export type NlScreenerOperator = 'gte' | 'lte' | 'eq' | 'in';

export type NlScreenerPillCategory =
  | 'VGM'
  | 'Valuation'
  | 'Quality'
  | 'Forensics'
  | 'Technical'
  | 'Sector';

export interface NlScreenerPill {
  id: string;
  field: NlScreenerFilterField;
  operator: NlScreenerOperator;
  value: number | string | boolean | string[];
  label: string;
  category: NlScreenerPillCategory;
}

export interface NlScreenerPreset {
  id: string;
  name: string;
  description: string;
  query: string;
  pills: NlScreenerPill[];
  momentumHorizon?: MomentumHorizonId;
  defaultSortBy?: string;
}

export interface SavedCustomScreen {
  id: string;
  name: string;
  query: string;
  pills: NlScreenerPill[];
  vgmFilterState?: VgmFactorFilterState;
  universeFilter?: 'ALL' | 'NIFTY50' | 'FNO';
  vMinusMMin?: number | null;
  createdAtIso: string;
}

export interface NlScreenerParseResult {
  query: string;
  pills: NlScreenerPill[];
  explanation: string;
  parserSource: 'GEMINI_FLASH_LITE' | 'DETERMINISTIC_FALLBACK';
  modelUsed: string;
  latencyMs: number;
}

export type BacktestRankingFactor =
  | 'COMPOSITE_VGM'
  | 'VALUE'
  | 'GROWTH'
  | 'MOMENTUM'
  | 'PIOTROSKI_7';

export type BacktestRebalanceFreq = 'MONTHLY' | 'QUARTERLY';

export type BacktestHorizon = '1Y' | '3Y' | '5Y';

export interface BacktestConfig {
  universe: 'NIFTY_500';
  rebalance: BacktestRebalanceFreq;
  topN: number;
  rankingFactor: BacktestRankingFactor;
  above200DmaFilter: boolean;
  horizon: BacktestHorizon;
}

export interface BacktestPoint {
  date: string;
  dateIso: string;
  strategyNav: number;
  benchmarkNav: number;
  strategyDrawdownPct: number;
  benchmarkDrawdownPct: number;
  activeReturnPct: number;
  holdingCount: number;
  inCashRegime: boolean;
}

export interface BacktestMetrics {
  strategyCagrPct: number;
  benchmarkCagrPct: number;
  alphaPct: number;
  maxDrawdownPct: number;
  benchmarkMaxDrawdownPct: number;
  sharpeRatio: number;
  benchmarkSharpeRatio: number;
  winRatePct: number;
  annualizedVolPct: number;
  calmarRatio: number;
  finalValue10L: number;
  benchmarkFinalValue10L: number;
  rebalanceCount: number;
  avgTurnoverPct: number;
}

export interface BacktestSelectedStock {
  ticker: string;
  name: string;
  sector: string | null;
  vgmGrade: Grade;
  vgmScore: number;
  factorScore: number;
  weightPct: number;
  piotroskiScore: number | null;
  above200Dma: boolean;
  cmp: number;
  change1mPct: number;
}

export interface BacktestFactorSummaryRow {
  factor: BacktestRankingFactor;
  label: string;
  cagrPct: number;
  alphaPct: number;
  maxDrawdownPct: number;
  sharpeRatio: number;
}

export interface BacktestResult {
  config: BacktestConfig;
  series: BacktestPoint[];
  metrics: BacktestMetrics;
  currentConstituents: BacktestSelectedStock[];
  factorComparison: BacktestFactorSummaryRow[];
}

export interface PortfolioHolding {
  ticker: string;
  quantity: number;
  weightPct: number;
  avgCost: number;
  buyDateIso?: string;
}

export interface PortfolioModel {
  id: string;
  name: string;
  benchmark: string;
  holdings: PortfolioHolding[];
  watchlist: string[];
  savedScreens?: SavedCustomScreen[];
  updatedAtIso: string;
}

export interface FeedTimestamp {
  feed: string;
  source: string;
  lastSyncedIst: string;
  status: 'SYNCED' | 'DELAYED';
  recordCount: number;
}

export type CompanyDocType =
  | 'Concall Transcript'
  | 'Investor Presentation'
  | 'Annual Report'
  | 'Credit Rating'
  | 'Exchange Filing';

export interface CompanyDocument {
  id: string;
  ticker: string;
  companyName: string;
  docType: CompanyDocType;
  fiscalQuarter: string;
  filingDate: string;
  title: string;
  sourceExchange?: 'NSE' | 'BSE' | 'CRISIL / ICRA' | 'IR Portal';
  extractedText: string;
  wordCount: number;
  ingestionMode: 'SEED' | 'PDF_UPLOAD' | 'DIRECT_PASTE';
  fileName?: string;
  visibility: 'public_desk' | 'private';
  updatedAtIso: string;
}

export type QaAuditPresetId =
  | 'ANALYST_QA_BREAKDOWN'
  | 'CAPEX_GUIDANCE'
  | 'RISKS_HEADWINDS'
  | 'QOQ_TONE_SHIFT';

export interface AnalystQaItem {
  analyst: string;
  brokerage: string;
  question: string;
  managementResponse: string;
  clarity: 'DIRECT ANSWER' | 'PARTIAL / DEFLECTED';
  citation: string;
}

export interface FilingToneShift {
  currentQuarter: string;
  priorQuarter: string;
  shiftVerdict: 'MORE CONSTRUCTIVE' | 'CONSISTENT' | 'MORE CAUTIOUS';
  highlights: string[];
}

export interface FilingQaResponse {
  ticker: string;
  question: string;
  presetId?: QaAuditPresetId;
  answer: string;
  citations: string[];
  qaBreakdown?: AnalystQaItem[];
  keyPoints?: string[];
  toneComparison?: FilingToneShift;
  modelUsed: string;
  sourceMode: 'GEMINI_FILINGS' | 'DETERMINISTIC_EXCERPT';
  latencyMs: number;
  documentsSearched: number;
}

export type Reg30StreamCategory =
  | 'Monthly Auto Sales'
  | 'Store Additions & Retail'
  | 'Pre-Quarter Business Updates'
  | 'Order Wins & Capex'
  | 'USFDA & Regulatory'
  | 'M&A & Restructuring'
  | 'KMP & Promoter Trades';

export type Reg30ImpactTag = 'BEAT / POSITIVE' | 'IN-LINE' | 'MISS / CAUTIOUS';

export type MaDealStructure =
  | '100% Buyout'
  | 'Strategic Stake'
  | 'Demerger / Scheme'
  | 'Slump Sale'
  | 'Joint Venture';

export interface MaAnnexureADetails {
  dealStructure: MaDealStructure;
  acquirerTicker: string;
  acquirerName: string;
  targetEntity: string;
  targetSector: string;
  considerationCr: number | null;
  considerationDisplay: string;
  paymentMode: 'All-Cash' | 'Share Swap' | 'Cash + Equity' | 'Demerger Entitlement';
  swapRatio?: string;
  stakeAcquiredPct: number;
  postDealHoldingPct: number;
  targetTrailingRevenueCr: number | null;
  impliedEvSalesMultiple: string;
  relatedPartyFlag: "Arm's Length Non-RPT" | 'RPT (Audit Committee Approved)';
  requiredApprovals: ('CCI' | 'NCLT' | 'RBI' | 'IRDAI' | 'SEBI' | 'USFDA' | 'Shareholders')[];
  indicativeClosingQuarter: string;
  epsAccretionSynergyNote: string;
}

export type KmpRole =
  | 'MD & CEO'
  | 'CFO'
  | 'Whole-Time Director'
  | 'Promoter Group'
  | 'Independent Director'
  | 'Company Secretary';

export type InsiderTradeAction =
  | 'OPEN MARKET BUY'
  | 'OPEN MARKET SELL'
  | 'ESOP ALLOTMENT'
  | 'INTER-SE TRANSFER';

export interface KmpInsiderTrade {
  id: string;
  disclosureDate: string;
  disclosureDateIso: string;
  ticker: string;
  companyName: string;
  insiderName: string;
  role: KmpRole;
  isKmpOrDirector: boolean;
  action: InsiderTradeAction;
  quantity: number;
  avgPriceInr: number;
  dealValueCr: number;
  preHoldingPct: number;
  postHoldingPct: number;
  exchange: 'NSE' | 'BSE';
  formRef: string;
}

export interface Reg30Disclosure {
  id: string;
  timestampIst: string;
  dateIso: string;
  exchange: 'NSE' | 'BSE';
  ticker: string;
  companyName: string;
  category: Reg30StreamCategory;
  headline: string;
  keyMetricLabel: string;
  keyMetricValue: string;
  secondaryMetrics?: { label: string; value: string }[];
  impact: Reg30ImpactTag;
  filingSummary: string;
  earningsReadThrough: string;
  filingRef?: string;
  isCustomParsed?: boolean;
  parserSource?: 'GEMINI_FLASH_LITE' | 'DETERMINISTIC_FALLBACK' | 'SEED';
  maDetails?: MaAnnexureADetails;
  insiderTrade?: KmpInsiderTrade;
}

export interface AnnouncementParseResult {
  disclosure: Reg30Disclosure;
  parserSource: 'GEMINI_FLASH_LITE' | 'DETERMINISTIC_FALLBACK';
  modelUsed: string;
  latencyMs: number;
}

export type SocialPostStyleId =
  | 'institutional_research_note'
  | 'contrarian_myth_buster'
  | 'business_model_moat'
  | 'high_density_data_brief'
  | 'carousel_companion'
  | 'bull_vs_bear_poll'
  | 'alex_hormozi'
  | 'vaibhav_sisinty';

export interface SocialStyleDefinition {
  id: SocialPostStyleId;
  number: number;
  label: string;
  shortLabel: string;
  badge: string;
  description: string;
  structureHint: string;
  includesPoll: boolean;
}

export interface BrandColors {
  primary: string;
  secondary: string;
  accent: string;
  text: string;
}

export interface BrandPreset {
  id: string;
  brandName: string;
  tagline: string;
  channelType: 'INSTITUTIONAL_RESEARCH' | 'EDUCATIONAL_SERIES';
  authorName: string;
  authorCredentials: string;
  handle: string;
  monogram: string;
  logoDataUrl?: string;
  colors: BrandColors;
  sebiDisclaimerFooter: string;
  updatedAtIso: string;
}

export interface LinkedInHookVariant {
  id: string;
  label: string;
  angle: string;
  text: string;
  charCount: number;
  fitsMobileFold: boolean;
}

export interface LinkedInPollPrompt {
  question: string;
  options: [string, string, string, string];
  durationSuggestion: '1 day' | '3 days' | '1 week';
}

export interface LinkedInArticleDraft {
  seoHeadline: string;
  seoHeadlineChars: number;
  markdownBody: string;
  wordCount: number;
  readingTimeMin: number;
  keyTakeaways: string[];
}

export interface GeneratedSocialPost {
  id: string;
  brandPresetId: string;
  brandName: string;
  styleId: SocialPostStyleId;
  styleLabel: string;
  topic: string;
  ticker?: string;
  hookVariants: LinkedInHookVariant[];
  selectedHookIndex: number;
  feedPostBody: string;
  feedPostCharCount: number;
  hashtags: string[];
  pollPrompt?: LinkedInPollPrompt;
  article: LinkedInArticleDraft;
  sebiDisclaimerApplied: boolean;
  modelUsed: string;
  sourceMode: 'GEMINI_38_FLASH' | 'GEMINI_35_FLASH_LITE' | 'DETERMINISTIC_FALLBACK' | 'SEED';
  createdAtIso: string;
  updatedAtIso: string;
}

export interface SocialGenerateRequest {
  brandPresetId: string;
  styleId: SocialPostStyleId;
  topic: string;
  ticker?: string;
  customAngle?: string;
  brandPreset?: BrandPreset;
}

export interface SocialGenerateResponse {
  post: GeneratedSocialPost;
  latencyMs: number;
  fallbackUsed: boolean;
}

export type PublishingDay =
  | 'Monday'
  | 'Tuesday'
  | 'Wednesday'
  | 'Thursday'
  | 'Friday'
  | 'Saturday';

export type TemplateBadge = 'HH' | 'BBB' | 'IX' | 'SD' | 'WT' | 'UT' | string;

export type PdfFontFamily = 'Helvetica' | 'Courier' | 'Times';

export type DeskMetricKey =
  | 'cmp'
  | 'bullTarget'
  | 'baseTarget'
  | 'bearTarget'
  | 'vgmGrade'
  | 'vgmScore'
  | 'fwdPe'
  | 'pbRatio'
  | 'rocePct'
  | 'roePct'
  | 'opmPct'
  | 'deliveryPct'
  | 'fiiNet'
  | 'diiNet'
  | 'combinedFlow'
  | 'nifty50'
  | 'bankNifty'
  | 'usdInr'
  | 'brentCrude'
  | 'mcxGold'
  | 'sectorCagr'
  | 'topSector'
  | 'asOfDate'
  | 'companyName'
  | 'ticker'
  | 'sector'
  | 'marketCapCr'
  | 'peerA'
  | 'peerB';

export type PdfSlotBindingType = 'METRIC' | 'AI_NARRATIVE' | 'STATIC';

export interface PdfTemplateSlot {
  id: string;
  pageIndex: number;
  rawToken: string;
  label: string;
  x: number;
  y: number;
  width: number;
  height: number;
  fontSize: number;
  fontFamily: PdfFontFamily;
  bold: boolean;
  align: 'left' | 'center' | 'right';
  maskBgHex: string;
  textColorHex: string;
  bindingType: PdfSlotBindingType;
  metricKey?: DeskMetricKey;
  maxChars: number;
  staticValue?: string;
  customOverlay?: boolean;
}

export interface PdfTemplatePageData {
  pageIndex: number;
  width: number;
  height: number;
  pagePdfBase64: string;
  bgHintHex?: string;
  slideTitle?: string;
  slots: PdfTemplateSlot[];
}

export interface CustomPdfTemplate {
  id: string;
  name: string;
  fileName: string;
  badge: TemplateBadge;
  dayOfWeek: PublishingDay;
  seriesTitle: string;
  brandPresetId: string;
  pageCount: number;
  pageWidth: number;
  pageHeight: number;
  totalSlots: number;
  pages: PdfTemplatePageData[];
  isSeedTemplate?: boolean;
  createdAtIso: string;
  updatedAtIso: string;
}

export interface AutopilotQueueOverride {
  dayOfWeek: PublishingDay;
  ticker?: string;
  topic: string;
  customAngle?: string;
  styleId: SocialPostStyleId;
  brandPresetId: string;
}

export interface ScheduledCarouselDeck {
  id: string;
  dayOfWeek: PublishingDay;
  scheduledDateLabel: string;
  badge: TemplateBadge;
  seriesTitle: string;
  templateId: string;
  templateName: string;
  brandPresetId: string;
  ticker?: string;
  topic: string;
  styleId: SocialPostStyleId;
  status: 'SCHEDULED' | 'READY' | 'EXPORTED';
  filledSlots: Record<string, string>;
  companionPost: GeneratedSocialPost;
  generatedAtIso: string;
  updatedAtIso: string;
  modelUsed: string;
}

export type VoiceoverVoiceName = 'Kore' | 'Puck' | 'Charon' | 'Aoede';

export interface ReelSlideCue {
  slideIndex: number;
  slideTitle: string;
  narration: string;
  captionHeadline: string;
  keyMetricCallout?: string;
  durationSec: number;
  kenBurnsMotion: 'zoom-in' | 'zoom-out' | 'pan-left' | 'pan-right';
}

export interface ReelScriptPackage {
  deckId: string;
  badge: TemplateBadge;
  dayOfWeek: PublishingDay;
  brandWatermark: string;
  suppressSwipePrompt: boolean;
  topic: string;
  ticker?: string;
  totalDurationSec: number;
  wordCount: number;
  fullTranscript: string;
  cues: ReelSlideCue[];
  modelUsed: string;
  fallbackUsed: boolean;
  generatedAtIso: string;
}

export interface TtsAudioResult {
  ok: boolean;
  voiceName: VoiceoverVoiceName;
  mimeType: string;
  audioBase64?: string;
  estimatedDurationSec: number;
  modelUsed: string;
  fallbackToWebSpeech: boolean;
  fallbackReason?: string;
}

export type ArchiveCollectionKey =
  | 'historical_ohlcv'
  | 'market_news'
  | 'filings_and_events'
  | 'generated_posts';

export interface ArchiveCollectionUsage {
  collection: ArchiveCollectionKey;
  label: string;
  totalRecords: number;
  activeRecords: number;
  expiredRecordsOver365d: number;
  estimatedBytes: number;
  oldestRecordDate: string;
  newestRecordDate: string;
}

export interface ArchiveManifestEntry {
  id: string;
  driveFileId: string;
  fileName: string;
  dateRange: string;
  monthBucket: string;
  collectionsSwept: ArchiveCollectionKey[];
  recordCount: number;
  rawByteSize: number;
  byteSize: number;
  checksum: string;
  storageMode: 'GOOGLE_DRIVE' | 'LOCAL_BUNDLE';
  driveWebViewLink?: string;
  createdAtIso: string;
}

export interface RestoredArchiveEntry {
  id: string;
  manifestId: string;
  fileName: string;
  dateRange: string;
  recordCount: number;
  collectionsRestored: ArchiveCollectionKey[];
  restoredAtIso: string;
  expiresAtIso: string;
  checksumVerified: boolean;
  sampleRecords: Array<{
    collection: ArchiveCollectionKey;
    id: string;
    dateIso: string;
    ticker?: string;
    summary: string;
  }>;
}

export interface ArchiveVaultStatus {
  asOfIso: string;
  cutoffDateIso: string;
  retentionDays: number;
  activeFirestoreBytes: number;
  softCeilingBytes: number;
  freeTierLimitBytes: number;
  utilizationOfSoftCeilingPct: number;
  driveServerConfigured: boolean;
  driveFolderIdConfigured: boolean;
  collections: ArchiveCollectionUsage[];
  manifests: ArchiveManifestEntry[];
  restoredArchives: RestoredArchiveEntry[];
}

export type VgmBasketWeightMode =
  | 'EQUAL'
  | 'VGM_SCORE'
  | 'MARKET_CAP'
  | 'CUSTOM';

export type VgmBasketCostMode = 'GROSS' | 'NET_NSE_25BPS';

export type VgmBasketRebalanceMode = 'BUY_AND_HOLD' | 'MONTHLY_REBALANCE';

export type VgmBasketHorizon = '1M' | '3M' | '6M' | '1Y' | '3Y';

export type VgmBasketGradeRule = 'A' | 'AB' | 'B' | 'C' | 'D' | 'F' | 'ALL';

export interface VgmBasketConstituent {
  ticker: string;
  companyName: string;
  sector: string;
  weightPct: number;
  entryPrice: number;
  entryVgmGrade: Grade;
  entryVgmScore: number;
  entryCompositeVgm: number;
}

export interface VgmBasketRebalanceEvent {
  dateIso: string;
  nifty50Level: number;
  turnoverPct: number;
  costAppliedBps: number;
  addedTickers: string[];
  removedTickers: string[];
  note: string;
}

export interface VgmBasketRecord {
  id: string;
  name: string;
  description: string;
  presetId?: string;
  gradeRule: VgmBasketGradeRule;
  weightMode: VgmBasketWeightMode;
  costMode: VgmBasketCostMode;
  rebalanceMode: VgmBasketRebalanceMode;
  sectorCapPct: number | null;
  vgmWeights: VgmWeights;
  isCustomVgmWeights: boolean;
  benchmark: 'NIFTY 50';
  createdAtIso: string;
  updatedAtIso: string;
  entryNifty50: number;
  cumulativeRealizedCostPct: number;
  constituents: VgmBasketConstituent[];
  rebalanceLog: VgmBasketRebalanceEvent[];
}

export interface VgmBasketPerformancePoint {
  date: string;
  label: string;
  basketValue: number;
  niftyValue: number;
  relativeStrength: number;
  excessReturnPct: number;
  basketDrawdownPct: number;
  niftyDrawdownPct: number;
}

export interface VgmBasketMetrics {
  basketReturnPct: number;
  niftyReturnPct: number;
  activeAlphaPct: number;
  basketCagrPct: number;
  niftyCagrPct: number;
  annualizedVolPct: number;
  niftyVolPct: number;
  beta: number;
  sharpeRatio: number;
  informationRatio: number;
  maxDrawdownPct: number;
  niftyMaxDrawdownPct: number;
  upCapturePct: number;
  downCapturePct: number;
  winRateVsNiftyPct: number;
  estimatedCostDragPct: number;
  rebalanceCount: number;
  tradingPeriods: number;
  startDate: string;
  endDate: string;
}

export interface VgmBasketStockAttribution {
  ticker: string;
  companyName: string;
  sector: string;
  weightPct: number;
  startPrice: number;
  endPrice: number;
  stockReturnPct: number;
  contributionPct: number;
  alphaVsNiftyPct: number;
  vgmGrade: Grade;
  compositeVgm: number;
}

export interface VgmBasketPerformanceResponse {
  horizon: VgmBasketHorizon;
  costMode: VgmBasketCostMode;
  rebalanceMode: VgmBasketRebalanceMode;
  benchmark: 'NIFTY 50';
  dataSource: string;
  disclosure: string;
  metrics: VgmBasketMetrics;
  series: VgmBasketPerformancePoint[];
  attribution: VgmBasketStockAttribution[];
  missingTickers: string[];
  fetchedAtIso: string;
}

export interface VgmBasketCompareItem {
  id: string;
  name: string;
  color: string;
  constituentCount: number;
  returnPct: number;
  alphaVsNiftyPct: number;
  maxDrawdownPct: number;
  sharpeRatio: number;
  beta: number;
}

export interface VgmBasketCompareResponse {
  horizon: VgmBasketHorizon;
  costMode: VgmBasketCostMode;
  rebalanceMode: VgmBasketRebalanceMode;
  niftyReturnPct: number;
  niftyMaxDrawdownPct: number;
  baskets: VgmBasketCompareItem[];
  series: Array<Record<string, string | number>>;
  fetchedAtIso: string;
}

export interface MarketDataset {
  asOfDate: string;
  syncedAtIst: string;
  syncedAtIso: string;
  source: 'SEED_API' | 'FIRESTORE_FAT_INDEX' | 'SYNC_INGESTION' | 'LIVE_NSE_YAHOO_AMFI';
  tape: TapeInstrument[];
  commoditiesExtended: TapeInstrument[];
  stocks: StockRecord[];
  fiiDiiFlows: FiiDiiSession[];
  deals: InstitutionalDeal[];
  alerts: DeskAlert[];
  calendars: CalendarEvent[];
  news: NewsImpactItem[];
  mutualFunds: MutualFundScheme[];
  stockMfOwnership: Record<string, StockMfOwnership>;
  reports: ResearchReportRecord[];
  defaultPortfolio: PortfolioModel;
  companyDocuments: CompanyDocument[];
  reg30Disclosures: Reg30Disclosure[];
  brandPresets: BrandPreset[];
  generatedPosts: GeneratedSocialPost[];
  customPdfTemplates: CustomPdfTemplate[];
  scheduledCarousels: ScheduledCarouselDeck[];
  autopilotQueue: AutopilotQueueOverride[];
  feedTimestamps: FeedTimestamp[];
}

export type ChartInterval =
  | '1m'
  | '3m'
  | '5m'
  | '15m'
  | '30m'
  | '75m'
  | '1h'
  | '2h'
  | '4h'
  | '1d'
  | '1w'
  | '1M';

export type ChartStyleType =
  | 'candle_solid'
  | 'candle_stroke'
  | 'heikin_ashi'
  | 'ohlc'
  | 'area'
  | 'line';

export type ChartScaleType = 'normal' | 'log' | 'percentage';

export type ChartLayoutMode =
  | '1x1'
  | '1x2'
  | '2x1'
  | '1x3'
  | '3x1'
  | '1+2'
  | '2+1'
  | '1+2h'
  | '2h+1'
  | '2x2'
  | '1x4'
  | '1+3'
  | '1+3h'
  | '2x3'
  | '3x2'
  | '2x4'
  | '4x2';

export type IndicatorPriceSource = 'close' | 'open' | 'high' | 'low' | 'hl2' | 'hlc3' | 'ohlc4';

export interface IndicatorLevelsConfig {
  showLevels?: boolean;
  overbought?: number;
  midline?: number;
  oversold?: number;
  shadeZones?: boolean;
  highlightBreach?: boolean;
}

export interface IndicatorInstanceConfig {
  id: string;
  name: string;
  category: 'OVERLAY' | 'OSCILLATOR' | 'DESK_INTEL';
  visible: boolean;
  params: Record<string, number | string | boolean>;
  levels?: IndicatorLevelsConfig;
  colors?: string[];
  lineWidth?: number;
  /** Built-in @luxalgo/vela native indicator type (e.g. 'fisher-transform'). */
  velaType?: string;
  /** Pine Script source code when executed via @luxalgo/vela-pinets. */
  pineSource?: string;
  /** Display title for Pine Script indicators. */
  pineTitle?: string;
}

export interface SavedPineScript {
  id: string;
  title: string;
  source: string;
  overlay: boolean;
  updatedAtIso: string;
}

export type WatchlistFlagColor =
  | 'red'
  | 'orange'
  | 'yellow'
  | 'green'
  | 'cyan'
  | 'blue'
  | 'purple';

export interface ChartOhlcvBar {
  timestamp: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  oi?: number;
  niftyClose?: number;
  compareClose?: number;
}

export interface ChartDerivativeMeta {
  isFno: boolean;
  kind: 'SPOT' | 'FUT' | 'OPT' | 'STRADDLE';
  underlying: string;
  expiryDate?: string;
  strike?: number;
  optionType?: 'CE' | 'PE' | 'STRADDLE';
  lotSize?: number;
  spotPrice?: number;
  basisAbs?: number;
  basisPct?: number;
  currentOi?: number;
  prevOi?: number;
  brokerSymbol?: string;
}

export interface ChartOhlcvResponse {
  symbol: string;
  yahooSymbol: string;
  exchange: string;
  currency: string;
  interval: ChartInterval;
  range: string;
  bars: ChartOhlcvBar[];
  compareSymbol?: string;
  tvLibraryAvailable: boolean;
  fetchedAtIso: string;
  dataSource?:
    | 'FYERS_LIVE'
    | 'DHAN_LIVE'
    | 'UPSTOX_LIVE'
    | 'FIVEPAISA_LIVE'
    | 'KOTAKNEO_LIVE'
    | 'TRUEDATA_LIVE'
    | 'YAHOO_DELAYED';
  derivativeMeta?: ChartDerivativeMeta;
}

export interface ChartWatchlistItem {
  id: string;
  kind: 'SYMBOL' | 'SECTION';
  symbol?: string;
  sectionTitle?: string;
  collapsed?: boolean;
}

export interface ChartWatchlist {
  id: string;
  name: string;
  items: ChartWatchlistItem[];
  updatedAtIso: string;
}

export interface ChartPriceAlert {
  id: string;
  symbol: string;
  condition: 'CROSSING_UP' | 'CROSSING_DOWN';
  targetPrice: number;
  note: string;
  active: boolean;
  createdAtIso: string;
}

export interface ChartDrawingStyle {
  color?: string;
  lineWidth?: number;
  lineStyle?: 'solid' | 'dashed' | 'dotted';
  fillOpacity?: number;
}

export interface SavedChartDrawing {
  id: string;
  name: string;
  paneId: string;
  points: Array<{ timestamp?: number; value?: number }>;
  extendData?: string;
  lock?: boolean;
  visible?: boolean;
  style?: ChartDrawingStyle;
}

export interface ChartIndicatorTemplate {
  id: string;
  name: string;
  description?: string;
  defaultInterval?: ChartInterval;
  defaultRange?: string;
  mainIndicators: string[];
  subIndicators: string[];
  mainConfigs?: IndicatorInstanceConfig[];
  subConfigs?: IndicatorInstanceConfig[];
  createdAtIso: string;
}

export type WatchlistColumnKey =
  | 'last'
  | 'chg'
  | 'chgPct'
  | 'vgm'
  | 'delivery'
  | 'rvol'
  | 'pe'
  | 'dma200'
  | 'rs1m'
  | 'dcfUpside';

export interface ChartWorkspaceState {
  activeWatchlistId: string;
  watchlists: ChartWatchlist[];
  flags: Record<string, WatchlistFlagColor>;
  tickerNotes: Record<string, string>;
  alerts: ChartPriceAlert[];
  templates: ChartIndicatorTemplate[];
  drawingsBySymbol: Record<string, SavedChartDrawing[]>;
  visibleColumns: WatchlistColumnKey[];
  updatedAtIso: string;
}

export type TechRating = 'STRONG BUY' | 'BUY' | 'NEUTRAL' | 'SELL' | 'STRONG SELL';
export type TechMacdState = 'BULL_CROSS' | 'ABOVE_ZERO' | 'RISING' | 'BEAR_CROSS' | 'BELOW_ZERO';
export type TechEmaStack = 'BULL_STACK' | 'RECLAIM_20' | 'ABOVE_200' | 'BEAR_STACK' | 'MIXED';
export type TechIchimokuState = 'ABOVE_CLOUD' | 'IN_CLOUD' | 'BELOW_CLOUD';
export type ScreenerTimeframe = '5m' | '15m' | '1h' | '4h' | '1D' | '1W' | '1M';
export type ScreenerHorizon = 'INTRADAY' | 'SWING' | 'INVESTING';
export type TechCprPosition = 'ABOVE_TC' | 'INSIDE_CPR' | 'BELOW_BC';
export type TechFibZone =
  | 'ABOVE_HIGH'
  | 'SHALLOW_382'
  | 'GOLDEN_POCKET'
  | 'DEEP_786'
  | 'BROKEN_LOW';
export type TechObvTrend = 'BREAKOUT_HIGH' | 'RISING' | 'FALLING';

export interface TechnicalScanRecord {
  ticker: string;
  timeframe?: ScreenerTimeframe;
  lastClose: number;
  techRating: TechRating;
  techScore: number; // -100 to +100
  maScore: number;
  oscScore: number;
  rsi14: number | null;
  prevRsi14?: number | null;
  rsiDivergence: 'BULLISH' | 'BEARISH' | 'NONE';
  macd: number | null;
  macdSignal: number | null;
  macdHist: number | null;
  prevMacd?: number | null;
  prevMacdSignal?: number | null;
  macdState: TechMacdState;
  stochK: number | null;
  stochD: number | null;
  prevStochK?: number | null;
  prevStochD?: number | null;
  cci20: number | null;
  williamsR: number | null;
  mfi14: number | null;
  cmf20: number | null;
  roc12?: number | null;
  obvTrend?: TechObvTrend;
  ema20: number | null;
  ema50: number | null;
  ema200: number | null;
  sma20: number;
  sma50?: number | null;
  sma200?: number | null;
  emaStack: TechEmaStack;
  goldenCross: boolean;
  freshGoldenCross: boolean;
  adx14: number | null;
  plusDi14: number | null;
  minusDi14: number | null;
  diBias?: 'BULL_DI' | 'BEAR_DI';
  supertrendDir: 'BULLISH' | 'BEARISH';
  supertrendFreshFlip: 'BULL_FLIP' | 'BEAR_FLIP' | 'NONE';
  supertrendLevel?: number | null;
  supertrendDistPct?: number | null;
  ichimokuCloud: TechIchimokuState;
  vwap20: number | null;
  aboveVwap20: boolean;
  vwapDistPct?: number | null;
  cprPivot?: number | null;
  cprTc?: number | null;
  cprBc?: number | null;
  cprWidthPct?: number | null;
  cprPosition?: TechCprPosition;
  fibRetracementPct?: number | null;
  fibZone?: TechFibZone;
  fibSwingHigh?: number | null;
  fibSwingLow?: number | null;
  fib382?: number | null;
  fib500?: number | null;
  fib618?: number | null;
  atr14: number | null;
  atrPct: number | null;
  bbWidthPct: number | null;
  bbSqueezePct: number | null;
  bbPercentB?: number | null;
  ttmSqueezeOn?: boolean;
  isNr7?: boolean;
  volRatio20d: number | null;
  pctFrom20dHigh: number;
  pctFrom52wHigh: number;
  donchianPosPct?: number | null;
  donchian20Breakout: 'HIGH_BREAK' | 'LOW_BREAK' | 'NONE';
  trendRegime:
    | 'STAGE 2 UPTREND'
    | 'BREAKOUT WATCH'
    | 'PULLBACK IN UPTREND'
    | 'BASE / SQUEEZE'
    | 'DISTRIBUTION / DOWNTREND';
  alpha1mVsNifty: number | null;
  alpha3mVsNifty: number | null;
  crossovers?: string[];
  patterns: string[];
  structuralPatterns?: import('../utils/chartPatternEngine.ts').StructuralChartPatternSummary[];
  candlestickPatterns?: import('../../server/engines/candlestickEngine.ts').CandlestickPatternHit[];
  updatedAtIso: string;
}

export interface WatchlistSnapshotMember {
  ticker: string;
  cmp: number;
  v: number | null;
  g: number | null;
  m: number | null;
  compVgm: number | null;
  delivPct: number;
  above200: boolean;
}

export interface WatchlistListSnapshot {
  listId: string;
  listName: string;
  kind: 'PLAYBOOK_ALL' | 'PLAYBOOK_FNO' | 'SAVED_SCREEN';
  fnoOnly: boolean;
  members: WatchlistSnapshotMember[];
}

export interface WatchlistDailySnapshot {
  date: string; // YYYY-MM-DD (IST)
  capturedAtIso: string;
  source: 'LIVE_VGM' | 'PRICE_TECH_BACKFILL';
  lists: Record<string, WatchlistListSnapshot>;
}

export type WatchlistDiffEventType = 'NEW_IN' | 'GRADUATED' | 'DROPPED' | 'PROMOTED';

export interface WatchlistDiffEvent {
  id: string;
  date: string;
  prevDate: string;
  source: 'LIVE_VGM' | 'PRICE_TECH_BACKFILL';
  listId: string;
  listName: string;
  kind: 'PLAYBOOK_ALL' | 'PLAYBOOK_FNO' | 'SAVED_SCREEN';
  fnoOnly: boolean;
  ticker: string;
  sector: string;
  eventType: WatchlistDiffEventType;
  fromListId?: string;
  fromListName?: string;
  entryCmp: number;
  currentCmp: number;
  postEventReturnPct: number;
  prevMember?: WatchlistSnapshotMember;
  currMember?: WatchlistSnapshotMember;
  reason: string;
  isReentry?: boolean;
  reentryGapDays?: number;
}

export interface StockStreakInfo {
  ticker: string;
  streakDays: number;
  entryDate: string;
  entryCmp: number;
  returnSinceEntryPct: number;
  isNewToday: boolean;
  isReentry: boolean;
}
