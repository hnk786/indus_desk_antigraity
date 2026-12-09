import type { StockRecord } from '../types/market.ts';
import type {
  SotpComputedResult,
  SotpComputedSegment,
  SotpModelRecord,
  SotpPeerSnapshot,
  SotpSegmentPeerBenchmark,
  SotpSensitivityCell,
  SotpValuationMethod,
} from '../types/sotp.ts';

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function computeMedian(values: number[]): number | null {
  const clean = values
    .filter((v) => typeof v === 'number' && Number.isFinite(v) && v > 0)
    .sort((a, b) => a - b);
  if (clean.length === 0) return null;
  const mid = Math.floor(clean.length / 2);
  if (clean.length % 2 === 1) return round2(clean[mid]);
  return round2((clean[mid - 1] + clean[mid]) / 2);
}

function computeSignedMedian(values: number[]): number | null {
  const clean = values
    .filter((v) => typeof v === 'number' && Number.isFinite(v) && v !== 0)
    .sort((a, b) => a - b);
  if (clean.length === 0) return null;
  const mid = Math.floor(clean.length / 2);
  if (clean.length % 2 === 1) return round1(clean[mid]);
  return round1((clean[mid - 1] + clean[mid]) / 2);
}

/**
 * Resolves live pure-play peer multiples directly from the Nifty 500 dataset (0 extra API calls).
 */
export function computeSegmentPeerBenchmarks(
  peerTickers: string[],
  stockMap: Map<string, StockRecord>
): SotpSegmentPeerBenchmark {
  const peers: SotpPeerSnapshot[] = [];
  const seen = new Set<string>();

  for (const raw of peerTickers) {
    const key = raw.trim().toUpperCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    const s = stockMap.get(key);
    if (!s) continue;
    peers.push({
      ticker: s.ticker,
      name: s.name,
      sector: s.sector ?? null,
      industry: s.industry ?? null,
      cmp: s.cmp,
      marketCapCr: s.marketCapCr,
      fwdPe: s.fwdPe > 0 && s.fwdPe < 250 ? round1(s.fwdPe) : null,
      evEbitda: s.evEbitda > 0 && s.evEbitda < 150 ? round1(s.evEbitda) : null,
      pbRatio: s.pbRatio > 0 && s.pbRatio < 100 ? round2(s.pbRatio) : null,
      opmPct: s.opmPct !== 0 ? round1(s.opmPct) : null,
      roePct: s.roePct !== 0 ? round1(s.roePct) : null,
    });
  }

  return {
    peersFound: peers.length,
    peers,
    medianEvEbitda: computeMedian(
      peers.map((p) => p.evEbitda).filter((v): v is number => v !== null)
    ),
    medianFwdPe: computeMedian(
      peers.map((p) => p.fwdPe).filter((v): v is number => v !== null)
    ),
    medianPb: computeMedian(
      peers.map((p) => p.pbRatio).filter((v): v is number => v !== null)
    ),
    medianOpmPct: computeSignedMedian(
      peers.map((p) => p.opmPct).filter((v): v is number => v !== null)
    ),
    medianRoePct: computeSignedMedian(
      peers.map((p) => p.roePct).filter((v): v is number => v !== null)
    ),
  };
}

function resolvePeerMultipleForMethod(
  method: SotpValuationMethod,
  benchmark: SotpSegmentPeerBenchmark
): number | null {
  if (method === 'EV_EBITDA') return benchmark.medianEvEbitda;
  if (method === 'PE') return benchmark.medianFwdPe;
  if (method === 'PB') return benchmark.medianPb;
  if (method === 'NAV_BOOK') return 1;
  return null;
}

function getMetricLabel(method: SotpValuationMethod): string {
  switch (method) {
    case 'EV_EBITDA':
      return 'EBITDA';
    case 'PE':
      return 'PAT';
    case 'PB':
      return 'Book Value';
    case 'EV_SALES':
      return 'Revenue';
    case 'LISTED_STAKE':
      return 'Live Mkt Cap × Stake %';
    case 'NAV_BOOK':
      return 'Invested Capital / NAV';
  }
}

/**
 * Pure deterministic Sum-of-the-Parts (SOTP) Valuation Engine.
 * Uses live Nifty 500 market caps for listed subsidiaries and live peer medians for operating segments.
 * Never fabricates missing segment financials — unpopulated segments stay null until extracted or edited.
 */
export function computeSotpValuation(
  stock: StockRecord,
  model: SotpModelRecord,
  allStocks: StockRecord[],
  holdcoDiscountOverridePct?: number
): SotpComputedResult {
  const stockMap = new Map<string, StockRecord>();
  for (const s of allStocks) {
    stockMap.set(s.ticker.toUpperCase(), s);
  }
  stockMap.set(stock.ticker.toUpperCase(), stock);

  const cmp = stock.cmp > 0 ? stock.cmp : 1;
  const marketCapCr = stock.marketCapCr > 0 ? stock.marketCapCr : 0;
  const dilutedSharesCr = marketCapCr > 0 && cmp > 0 ? marketCapCr / cmp : 0;

  const activeHoldcoDiscount = Math.max(
    0,
    Math.min(60, holdcoDiscountOverridePct ?? model.holdcoDiscountPct ?? 20)
  );

  const computedSegments: SotpComputedSegment[] = [];
  let totalOperatingEvCr = 0;
  let grossListedStakesCr = 0;
  let netListedStakesCr = 0;
  let hasListedStakes = false;
  let valuedSegmentsCount = 0;

  // For blended peer multiple benchmark (weighted by operating EBITDA or PAT)
  let ebitdaWeightSum = 0;
  let weightedEvEbitdaSum = 0;
  let patWeightSum = 0;
  let weightedPeSum = 0;

  for (const seg of model.segments) {
    const benchmark = computeSegmentPeerBenchmarks(seg.purePlayPeers ?? [], stockMap);
    const listedKey = seg.listedTicker ? seg.listedTicker.trim().toUpperCase() : null;
    const listedSub = listedKey ? stockMap.get(listedKey) ?? null : null;

    const segDiscount =
      seg.valuationMethod === 'LISTED_STAKE'
        ? Math.max(
            0,
            Math.min(
              60,
              seg.holdcoDiscountOverridePct !== null &&
                seg.holdcoDiscountOverridePct !== undefined
                ? seg.holdcoDiscountOverridePct
                : activeHoldcoDiscount
            )
          )
        : 0;

    let appliedMultiple: number | null = null;
    let multipleSource: SotpComputedSegment['multipleSource'] = 'MISSING';
    let grossValueCr: number | null = null;
    let netValueCr: number | null = null;

    if (seg.valuationMethod === 'LISTED_STAKE') {
      hasListedStakes = true;
      multipleSource = 'LISTED_MTM';
      if (listedSub && listedSub.marketCapCr > 0 && seg.stakePct !== null && seg.stakePct > 0) {
        grossValueCr = round1(listedSub.marketCapCr * (seg.stakePct / 100));
        netValueCr = round1(grossValueCr * (1 - segDiscount / 100));
        grossListedStakesCr += grossValueCr;
        netListedStakesCr += netValueCr;
        valuedSegmentsCount += 1;
      }
    } else if (seg.valuationMethod === 'NAV_BOOK') {
      appliedMultiple =
        seg.customMultiple !== null && seg.customMultiple > 0 ? seg.customMultiple : 1;
      multipleSource =
        seg.customMultiple !== null && seg.customMultiple > 0 ? 'CUSTOM' : 'BOOK_1X';
      const baseNav = seg.bookValueCr ?? seg.revenueCr;
      if (baseNav !== null && Number.isFinite(baseNav) && baseNav > 0) {
        grossValueCr = round1(baseNav * appliedMultiple);
        netValueCr = grossValueCr;
        totalOperatingEvCr += netValueCr;
        valuedSegmentsCount += 1;
      }
    } else {
      const peerMult = resolvePeerMultipleForMethod(seg.valuationMethod, benchmark);
      if (seg.customMultiple !== null && seg.customMultiple > 0) {
        appliedMultiple = round2(seg.customMultiple);
        multipleSource = 'CUSTOM';
      } else if (peerMult !== null && peerMult > 0) {
        appliedMultiple = round2(peerMult);
        multipleSource = 'LIVE_PEER_MEDIAN';
      }

      const driverMetric =
        seg.valuationMethod === 'EV_EBITDA'
          ? seg.ebitdaCr
          : seg.valuationMethod === 'PE'
          ? seg.patCr
          : seg.valuationMethod === 'PB'
          ? seg.bookValueCr
          : seg.revenueCr;

      if (
        driverMetric !== null &&
        Number.isFinite(driverMetric) &&
        driverMetric > 0 &&
        appliedMultiple !== null &&
        appliedMultiple > 0
      ) {
        grossValueCr = round1(driverMetric * appliedMultiple);
        netValueCr = grossValueCr;
        totalOperatingEvCr += netValueCr;
        valuedSegmentsCount += 1;

        if (seg.valuationMethod === 'EV_EBITDA') {
          ebitdaWeightSum += driverMetric;
          weightedEvEbitdaSum += driverMetric * appliedMultiple;
        } else if (seg.valuationMethod === 'PE') {
          patWeightSum += driverMetric;
          weightedPeSum += driverMetric * appliedMultiple;
        }
      }
    }

    computedSegments.push({
      id: seg.id,
      name: seg.name,
      businessType: seg.businessType || seg.name,
      valuationMethod: seg.valuationMethod,
      listedTicker: listedKey,
      listedSubName: listedSub?.name ?? null,
      listedSubCmp: listedSub?.cmp ?? null,
      listedSubMarketCapCr: listedSub?.marketCapCr ?? null,
      stakePct: seg.stakePct,
      revenueCr: seg.revenueCr,
      ebitdaCr: seg.ebitdaCr,
      patCr: seg.patCr,
      bookValueCr: seg.bookValueCr,
      peerBenchmark: benchmark,
      appliedMultiple,
      multipleSource,
      appliedDiscountPct: segDiscount,
      grossValueCr,
      netValueCr,
      valuePerShare:
        netValueCr !== null && dilutedSharesCr > 0
          ? round1(netValueCr / dilutedSharesCr)
          : null,
      pctOfGrossValue: null,
      metricUsedLabel: getMetricLabel(seg.valuationMethod),
      notes: seg.notes,
    });
  }

  const grossEnterpriseAndStakesCr = round1(totalOperatingEvCr + netListedStakesCr);

  for (const seg of computedSegments) {
    if (seg.netValueCr !== null && grossEnterpriseAndStakesCr > 0) {
      seg.pctOfGrossValue = round1((seg.netValueCr / grossEnterpriseAndStakesCr) * 100);
    }
  }

  const consolidatedNetDebtCr = model.consolidatedNetDebtCr ?? 0;
  const minorityInterestCr = model.minorityInterestCr ?? 0;
  const unallocatedCorporateCr = model.unallocatedCorporateCr ?? 0;

  const hasAnyValuedSegment = valuedSegmentsCount > 0;
  const hasCompleteSegmentData =
    model.segments.length > 0 && valuedSegmentsCount === model.segments.length;

  const impliedEquityValueCr =
    hasAnyValuedSegment && grossEnterpriseAndStakesCr > 0
      ? round1(
          grossEnterpriseAndStakesCr -
            consolidatedNetDebtCr -
            minorityInterestCr -
            unallocatedCorporateCr
        )
      : null;

  const sotpFairValuePerShare =
    impliedEquityValueCr !== null && impliedEquityValueCr > 0 && dilutedSharesCr > 0
      ? Math.round(impliedEquityValueCr / dilutedSharesCr)
      : null;

  const upsidePct =
    sotpFairValuePerShare !== null && cmp > 0
      ? round1(((sotpFairValuePerShare - cmp) / cmp) * 100)
      : null;

  // Implied Core Stub Value (Live Parent Market Cap minus Post-Discount Listed Stakes)
  const impliedCoreStubCr =
    hasListedStakes && netListedStakesCr > 0 && marketCapCr > 0
      ? round1(marketCapCr - netListedStakesCr)
      : null;
  const impliedCoreStubPerShare =
    impliedCoreStubCr !== null && dilutedSharesCr > 0
      ? Math.round(impliedCoreStubCr / dilutedSharesCr)
      : null;
  const impliedCoreStubPctOfMcap =
    impliedCoreStubCr !== null && marketCapCr > 0
      ? round1((impliedCoreStubCr / marketCapCr) * 100)
      : null;

  // Blended Pure-Play Multiple Benchmark vs Actual Consolidated Trading Multiple
  const operatingPeerEvs = computedSegments
    .filter((s) => s.valuationMethod !== 'LISTED_STAKE' && s.peerBenchmark.medianEvEbitda)
    .map((s) => s.peerBenchmark.medianEvEbitda as number);
  const operatingPeerPes = computedSegments
    .filter((s) => s.valuationMethod !== 'LISTED_STAKE' && s.peerBenchmark.medianFwdPe)
    .map((s) => s.peerBenchmark.medianFwdPe as number);

  const blendedPeerEvEbitda =
    ebitdaWeightSum > 0
      ? round1(weightedEvEbitdaSum / ebitdaWeightSum)
      : operatingPeerEvs.length > 0
      ? round1(operatingPeerEvs.reduce((a, b) => a + b, 0) / operatingPeerEvs.length)
      : null;

  const blendedPeerPe =
    patWeightSum > 0
      ? round1(weightedPeSum / patWeightSum)
      : operatingPeerPes.length > 0
      ? round1(operatingPeerPes.reduce((a, b) => a + b, 0) / operatingPeerPes.length)
      : null;

  const actualEvEbitda = stock.evEbitda > 0 ? round1(stock.evEbitda) : null;
  const actualFwdPe = stock.fwdPe > 0 ? round1(stock.fwdPe) : null;

  // Conglomerate Discount / Premium (%): negative = trading at a discount to sum-of-parts / blended peers
  let conglomerateDiscountPct: number | null = null;
  if (sotpFairValuePerShare !== null && sotpFairValuePerShare > 0) {
    conglomerateDiscountPct = round1(((cmp - sotpFairValuePerShare) / sotpFairValuePerShare) * 100);
  } else if (actualEvEbitda !== null && blendedPeerEvEbitda !== null && blendedPeerEvEbitda > 0) {
    conglomerateDiscountPct = round1(
      ((actualEvEbitda - blendedPeerEvEbitda) / blendedPeerEvEbitda) * 100
    );
  } else if (actualFwdPe !== null && blendedPeerPe !== null && blendedPeerPe > 0) {
    conglomerateDiscountPct = round1(((actualFwdPe - blendedPeerPe) / blendedPeerPe) * 100);
  }

  // Sensitivity Matrix: HoldCo Discount % × Operating Multiple Shift %
  const sensitivityDiscounts = hasListedStakes ? [0, 15, 20, 25, 35] : [0];
  const sensitivityShifts = [-15, -7.5, 0, 7.5, 15];
  const sensitivityGrid: SotpSensitivityCell[][] = [];

  if (hasAnyValuedSegment && dilutedSharesCr > 0) {
    for (const disc of sensitivityDiscounts) {
      const row: SotpSensitivityCell[] = [];
      for (const shift of sensitivityShifts) {
        const adjOperatingEv = totalOperatingEvCr * (1 + shift / 100);
        const adjListedStakes = grossListedStakesCr * (1 - disc / 100);
        const eq =
          adjOperatingEv +
          adjListedStakes -
          consolidatedNetDebtCr -
          minorityInterestCr -
          unallocatedCorporateCr;
        const fv = Math.max(1, Math.round(eq / dilutedSharesCr));
        row.push({
          holdcoDiscountPct: disc,
          multipleShiftPct: shift,
          fairValuePerShare: fv,
          upsidePct: round1(((fv - cmp) / cmp) * 100),
        });
      }
      sensitivityGrid.push(row);
    }
  }

  return {
    ticker: stock.ticker,
    cmp,
    marketCapCr,
    dilutedSharesCr: round2(dilutedSharesCr),
    holdcoDiscountPct: activeHoldcoDiscount,
    segments: computedSegments,
    valuedSegmentsCount,
    totalSegmentsCount: computedSegments.length,
    hasListedStakes,
    hasAnyValuedSegment,
    hasCompleteSegmentData,
    totalOperatingEvCr: round1(totalOperatingEvCr),
    grossListedStakesCr: round1(grossListedStakesCr),
    netListedStakesCr: round1(netListedStakesCr),
    grossEnterpriseAndStakesCr,
    consolidatedNetDebtCr: round1(consolidatedNetDebtCr),
    minorityInterestCr: round1(minorityInterestCr),
    unallocatedCorporateCr: round1(unallocatedCorporateCr),
    impliedEquityValueCr,
    sotpFairValuePerShare,
    upsidePct,
    impliedCoreStubCr,
    impliedCoreStubPerShare,
    impliedCoreStubPctOfMcap,
    blendedPeerEvEbitda,
    blendedPeerPe,
    actualEvEbitda,
    actualFwdPe,
    conglomerateDiscountPct,
    sensitivityDiscounts,
    sensitivityShifts,
    sensitivityGrid,
  };
}
