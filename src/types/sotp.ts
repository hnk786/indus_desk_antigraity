export type ConglomerateArchetype = 'MULTI_SEGMENT' | 'HOLDCO';

export type SotpValuationMethod =
  | 'EV_EBITDA'
  | 'PE'
  | 'PB'
  | 'EV_SALES'
  | 'LISTED_STAKE'
  | 'NAV_BOOK';

export type SotpExtractionMode =
  | 'STRUCTURAL_ONLY'
  | 'GEMINI_FILINGS'
  | 'PDF_UPLOAD'
  | 'ANALYST_CUSTOM';

export interface SotpSourceCitation {
  title: string;
  url: string;
  publisher?: string;
}

export interface SotpSegmentTemplate {
  id: string;
  name: string;
  businessType: string;
  valuationMethod: SotpValuationMethod;
  listedTicker?: string;
  purePlayPeers: string[];
  description: string;
}

export interface ConglomerateProfile {
  ticker: string;
  archetype: ConglomerateArchetype;
  shortTag: 'SOTP' | 'HoldCo';
  headline: string;
  applesToOrangesNote: string;
  defaultHoldcoDiscountPct: number;
  segments: SotpSegmentTemplate[];
}

export interface SotpSegmentInput {
  id: string;
  name: string;
  businessType?: string;
  valuationMethod: SotpValuationMethod;
  listedTicker?: string | null;
  purePlayPeers: string[];
  stakePct: number | null;
  revenueCr: number | null;
  ebitdaCr: number | null;
  patCr: number | null;
  bookValueCr: number | null;
  customMultiple: number | null;
  holdcoDiscountOverridePct?: number | null;
  notes?: string;
}

export interface SotpModelRecord {
  ticker: string;
  companyName?: string;
  archetype: ConglomerateArchetype;
  fiscalPeriod: string | null;
  asOfNote: string;
  holdcoDiscountPct: number;
  consolidatedNetDebtCr: number | null;
  minorityInterestCr: number | null;
  unallocatedCorporateCr: number | null;
  segments: SotpSegmentInput[];
  sources: SotpSourceCitation[];
  extractionMode: SotpExtractionMode;
  modelUsed?: string;
  updatedAtIso: string;
  visibility?: 'public_desk' | 'private';
}

export interface SotpPeerSnapshot {
  ticker: string;
  name: string;
  sector: string | null;
  industry: string | null;
  cmp: number;
  marketCapCr: number;
  fwdPe: number | null;
  evEbitda: number | null;
  pbRatio: number | null;
  opmPct: number | null;
  roePct: number | null;
}

export interface SotpSegmentPeerBenchmark {
  peersFound: number;
  peers: SotpPeerSnapshot[];
  medianEvEbitda: number | null;
  medianFwdPe: number | null;
  medianPb: number | null;
  medianOpmPct: number | null;
  medianRoePct: number | null;
}

export interface SotpComputedSegment {
  id: string;
  name: string;
  businessType: string;
  valuationMethod: SotpValuationMethod;
  listedTicker: string | null;
  listedSubName: string | null;
  listedSubCmp: number | null;
  listedSubMarketCapCr: number | null;
  stakePct: number | null;
  revenueCr: number | null;
  ebitdaCr: number | null;
  patCr: number | null;
  bookValueCr: number | null;
  peerBenchmark: SotpSegmentPeerBenchmark;
  appliedMultiple: number | null;
  multipleSource: 'CUSTOM' | 'LIVE_PEER_MEDIAN' | 'LISTED_MTM' | 'BOOK_1X' | 'MISSING';
  appliedDiscountPct: number;
  grossValueCr: number | null;
  netValueCr: number | null;
  valuePerShare: number | null;
  pctOfGrossValue: number | null;
  metricUsedLabel: string;
  notes?: string;
}

export interface SotpSensitivityCell {
  holdcoDiscountPct: number;
  multipleShiftPct: number;
  fairValuePerShare: number;
  upsidePct: number;
}

export interface SotpComputedResult {
  ticker: string;
  cmp: number;
  marketCapCr: number;
  dilutedSharesCr: number;
  holdcoDiscountPct: number;
  segments: SotpComputedSegment[];
  valuedSegmentsCount: number;
  totalSegmentsCount: number;
  hasListedStakes: boolean;
  hasAnyValuedSegment: boolean;
  hasCompleteSegmentData: boolean;
  totalOperatingEvCr: number;
  grossListedStakesCr: number;
  netListedStakesCr: number;
  grossEnterpriseAndStakesCr: number;
  consolidatedNetDebtCr: number;
  minorityInterestCr: number;
  unallocatedCorporateCr: number;
  impliedEquityValueCr: number | null;
  sotpFairValuePerShare: number | null;
  upsidePct: number | null;
  impliedCoreStubCr: number | null;
  impliedCoreStubPerShare: number | null;
  impliedCoreStubPctOfMcap: number | null;
  blendedPeerEvEbitda: number | null;
  blendedPeerPe: number | null;
  actualEvEbitda: number | null;
  actualFwdPe: number | null;
  conglomerateDiscountPct: number | null;
  sensitivityDiscounts: number[];
  sensitivityShifts: number[];
  sensitivityGrid: SotpSensitivityCell[][];
}
