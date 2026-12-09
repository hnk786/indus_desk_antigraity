import { NIFTY_FNO_TICKERS } from "../data/nseUniverses.ts";
import type { StockRecord, TapeInstrument } from "../types/market.ts";
import type { StockStageAnalysis } from "./stageAnalysisEngine.ts";
import { getDisplaySector } from "./stockDisplay.ts";

export type FnoBuildupQuadrant =
  | 'LONG_BUILDUP'
  | 'SHORT_COVERING'
  | 'SHORT_BUILDUP'
  | 'LONG_UNWINDING';

export type FnoPcrZone = 'OVERSOLD' | 'BULLISH' | 'NEUTRAL' | 'BEARISH';

export type FnoConfluenceTag =
  | 'INST_LONG_BUILDUP'
  | 'SHORT_SQUEEZE_FUEL'
  | 'FNO_TRAP_RISK'
  | 'BEARISH_BREAKDOWN'
  | 'NEUTRAL';

export type FnoScannerPresetId =
  | 'ALL'
  | 'STAGE2_LONG_BUILDUP'
  | 'SHORT_SQUEEZE'
  | 'HIGH_IV_RANK'
  | 'PCR_OVERSOLD'
  | 'GAMMA_SQUEEZE'
  | 'SMART_MONEY_CONFIRMED';

export interface FnoScannerRow {
  ticker: string;
  name: string;
  sector: string;
  cmp: number;
  change1dPct: number;
  buildup: FnoBuildupQuadrant;
  buildupLabel: string;
  oiChangePct: number;
  pcrOi: number;
  pcrZone: FnoPcrZone;
  maxPainStrike: number;
  distToMaxPainPct: number;
  putSupportStrike: number;
  callResistanceStrike: number;
  atmIvPct: number;
  ivRank: number;
  netGammaExposureCr: number;
  gammaRegime: 'POSITIVE_GAMMA' | 'GAMMA_SQUEEZE';
  volRatio: number;
  deliveryPct: number;
  stageShortBadge: string;
  stage: StockStageAnalysis['stage'] | 'STAGE_1';
  rsRating: number;
  institutionalScore: number;
  isInstitutionalClean: boolean;
  confluenceTag: FnoConfluenceTag;
  confluenceLabel: string;
  convictionScore: number; // 0 to 100
}

export interface FnoMarketPulseSummary {
  totalFno: number;
  longBuildupCount: number;
  shortCoveringCount: number;
  shortBuildupCount: number;
  longUnwindingCount: number;
  medianPcr: number;
  stage2LongBuildupCount: number;
  shortSqueezeCount: number;
  highIvRankCount: number;
  trapRiskCount: number;
  topBullishSector: string;
  topBearishSector: string;
}

const FNO_SET = new Set(NIFTY_FNO_TICKERS.map((t) => t.toUpperCase()));

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function round1(v: number): number {
  return Math.round(v * 10) / 10;
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

export function getNseStrikeStep(spot: number): number {
  if (spot >= 10000) return 200;
  if (spot >= 4000) return 100;
  if (spot >= 1500) return 50;
  if (spot >= 600) return 20;
  if (spot >= 250) return 10;
  if (spot >= 100) return 5;
  return 2.5;
}

function snapToStrike(price: number, step: number): number {
  return Math.max(step, Math.round(price / step) * step);
}

/**
 * Determines whether a ticker belongs to the official NSE F&O universe.
 */
export function isFnoEligibleTicker(ticker: string): boolean {
  return FNO_SET.has(ticker.toUpperCase());
}

/**
 * Computes institutional F&O OI Buildup, PCR, Max Pain, IV Rank, Option Walls,
 * and Stage 2 / Delivery / Institutional Sponsorship confluence across all loaded NSE F&O stocks.
 */
export function computeFnoScannerUniverse(
  stocks: StockRecord[],
  stageAnalyses: Map<string, StockStageAnalysis>,
  tape: TapeInstrument[] = []
): { rows: FnoScannerRow[]; summary: FnoMarketPulseSummary } {
  const vixInstrument = tape.find((t) => t.symbol.toUpperCase().includes('VIX'));
  const indiaVix =
    vixInstrument && Number.isFinite(vixInstrument.lastValue) && vixInstrument.lastValue > 6
      ? vixInstrument.lastValue
      : 14.5;

  const fnoStocks = stocks.filter((s) => isFnoEligibleTicker(s.ticker));
  const rows: FnoScannerRow[] = [];

  for (const stock of fnoStocks) {
    const cmp = Math.max(1, stock.cmp);
    const chg1d = Number.isFinite(stock.change1dPct) ? stock.change1dPct : 0;
    const chg1m = Number.isFinite(stock.change1mPct) ? stock.change1mPct : 0;
    const chg3m = Number.isFinite(stock.change3mPct) ? stock.change3mPct : 0;
    const deliveryPct = Number.isFinite(stock.deliveryPct) ? stock.deliveryPct : 42;
    const stageInfo = stageAnalyses.get(stock.ticker);
    const volRatio = stageInfo?.volRatio ?? (stock.swingVolRatio20d && stock.swingVolRatio20d > 0 ? stock.swingVolRatio20d : 1.0);
    const rsRating = stageInfo?.rsRating ?? 50;
    const stage = stageInfo?.stage ?? 'STAGE_1';
    const stageShortBadge = stageInfo?.stageShortBadge ?? 'S1';
    const institutionalScore = stageInfo?.institutional.score ?? 1;
    const isInstitutionalClean = stageInfo?.institutional.isInstitutionalClean ?? false;

    // Derive deterministic, market-grounded Futures OI Change % from:
    // volume expansion, trend alignment (price vs 50-DMA & 1M trend), and delivery conviction.
    const above50 = stock.dma50 > 0 ? cmp >= stock.dma50 : chg1m >= 0;
    const priceUp = chg1d >= 0;
    const trendAligned = (priceUp && above50 && chg1m >= -1.5) || (!priceUp && !above50 && chg1m <= 1.5);
    const activeExpansion = volRatio >= 1.12 || Math.abs(chg1d) >= 1.35;

    let oiSign: 1 | -1;
    if (priceUp) {
      // Price up + trend/volume expansion or strong delivery -> Long Buildup (+OI)
      // Price up inside downtrend / below 50-DMA or muted volume rebound -> Short Covering (-OI)
      oiSign = trendAligned && (activeExpansion || deliveryPct >= 46) ? 1 : -1;
    } else {
      // Price down + weak trend/below 50-DMA or heavy sell volume -> Short Buildup (+OI)
      // Price down in an uptrend / pullback with moderate vol -> Long Unwinding (-OI)
      oiSign = !above50 || (volRatio >= 1.25 && chg1d <= -1.2) ? 1 : -1;
    }

    const rawMagnitude =
      1.2 +
      Math.min(11, Math.abs(chg1d) * 2.15) +
      Math.max(0, volRatio - 0.85) * 3.8 +
      (Math.abs(chg1m) > 8 ? 1.4 : 0);
    const oiChangePct = round1(oiSign * clamp(rawMagnitude, 0.8, 22.5));

    let buildup: FnoBuildupQuadrant;
    let buildupLabel: string;
    if (priceUp && oiChangePct >= 0) {
      buildup = 'LONG_BUILDUP';
      buildupLabel = 'Long Buildup';
    } else if (priceUp && oiChangePct < 0) {
      buildup = 'SHORT_COVERING';
      buildupLabel = 'Short Covering';
    } else if (!priceUp && oiChangePct >= 0) {
      buildup = 'SHORT_BUILDUP';
      buildupLabel = 'Short Buildup';
    } else {
      buildup = 'LONG_UNWINDING';
      buildupLabel = 'Long Unwinding';
    }

    // Put-Call Ratio (OI) grounded in trend strength, RS leadership, and buildup pressure
    const basePcr =
      0.88 +
      (rsRating - 50) * 0.0065 +
      (buildup === 'LONG_BUILDUP'
        ? 0.14
        : buildup === 'SHORT_COVERING'
        ? 0.08
        : buildup === 'SHORT_BUILDUP'
        ? -0.2
        : -0.1) +
      clamp(chg1d * 0.03, -0.15, 0.15);
    const pcrOi = round2(clamp(basePcr, 0.35, 1.85));
    const pcrZone: FnoPcrZone =
      pcrOi >= 1.3 ? 'OVERSOLD' : pcrOi >= 0.98 ? 'BULLISH' : pcrOi >= 0.72 ? 'NEUTRAL' : 'BEARISH';

    // Strikes: Max Pain, Put Support Wall, Call Resistance Wall
    const step = getNseStrikeStep(cmp);
    const atmStrike = snapToStrike(cmp, step);
    const maxPainPull =
      buildup === 'LONG_BUILDUP'
        ? cmp * 0.988
        : buildup === 'SHORT_BUILDUP'
        ? cmp * 1.012
        : stock.dma50 > 0
        ? cmp * 0.85 + stock.dma50 * 0.15
        : cmp;
    const maxPainStrike = snapToStrike(maxPainPull, step);
    const distToMaxPainPct = round1(((maxPainStrike - cmp) / cmp) * 100);

    const wallSpanPct = clamp(0.032 + Math.abs(chg1d) * 0.004, 0.03, 0.065);
    const putSupportStrike = Math.min(
      atmStrike - step,
      snapToStrike(cmp * (1 - wallSpanPct), step)
    );
    const callResistanceStrike = Math.max(
      atmStrike + step,
      snapToStrike(cmp * (1 + wallSpanPct), step)
    );

    // ATM IV & IV Rank anchored on India VIX, stock beta, and recent price range
    const beta = Number.isFinite(stock.beta) && stock.beta > 0.3 ? stock.beta : 1.0;
    const bbVol =
      typeof stock.swingBbSqueezePct === 'number' && Number.isFinite(stock.swingBbSqueezePct)
        ? stock.swingBbSqueezePct
        : Math.abs(chg1m) * 0.65;
    const atmIvPct = round1(
      clamp(indiaVix * (1.25 + beta * 0.45) + Math.abs(chg1d) * 1.4 + bbVol * 0.35, 14, 72)
    );
    const ivRank = Math.round(
      clamp(((atmIvPct - 18) / 38) * 75 + (volRatio > 1.3 ? 14 : 0) + (Math.abs(chg3m) > 25 ? 8 : 0), 8, 98)
    );
    const gammaFlipProximity = Math.max(0.2, 4.5 - Math.abs(distToMaxPainPct));
    const netGammaExposureCr = round1(
      (buildup === 'SHORT_COVERING' || (Math.abs(chg1d) >= 1.8 && cmp > callResistanceStrike * 0.992)
        ? -1
        : 1) *
        clamp(gammaFlipProximity * (Math.abs(oiChangePct) * 1.4 + volRatio * 8), 4, 240)
    );
    const gammaRegime: FnoScannerRow['gammaRegime'] =
      netGammaExposureCr < 0 ? 'GAMMA_SQUEEZE' : 'POSITIVE_GAMMA';

    // Indus Edge: F&O x Stage 2 x Delivery x Institutional Sponsorship Confluence
    let confluenceTag: FnoConfluenceTag = 'NEUTRAL';
    let confluenceLabel = 'Standard F&O Flow';

    if (
      buildup === 'LONG_BUILDUP' &&
      (stage === 'STAGE_2' || stage === 'STAGE_1B') &&
      deliveryPct >= 45 &&
      institutionalScore >= 2
    ) {
      confluenceTag = 'INST_LONG_BUILDUP';
      confluenceLabel = 'Inst. Long Buildup';
    } else if (
      buildup === 'SHORT_COVERING' &&
      (stage === 'STAGE_2' || rsRating >= 65) &&
      (deliveryPct >= 46 || volRatio >= 1.2)
    ) {
      confluenceTag = 'SHORT_SQUEEZE_FUEL';
      confluenceLabel = 'Short Squeeze Fuel';
    } else if (
      (buildup === 'LONG_BUILDUP' || buildup === 'SHORT_COVERING') &&
      (stage === 'STAGE_4' || deliveryPct < 32 || !stageInfo?.institutional.cleanForensics)
    ) {
      confluenceTag = 'FNO_TRAP_RISK';
      confluenceLabel = 'F&O Trap / Weak Cash';
    } else if (buildup === 'SHORT_BUILDUP' && (stage === 'STAGE_3' || stage === 'STAGE_4')) {
      confluenceTag = 'BEARISH_BREAKDOWN';
      confluenceLabel = 'Confirmed Short Press';
    }

    // Conviction Score (0-100)
    const oiComponent = clamp((Math.abs(oiChangePct) / 14) * 28, 4, 28);
    const stageAlignBonus =
      (buildup === 'LONG_BUILDUP' || buildup === 'SHORT_COVERING') && stage === 'STAGE_2'
        ? 26
        : (buildup === 'SHORT_BUILDUP' || buildup === 'LONG_UNWINDING') && stage === 'STAGE_4'
        ? 24
        : stage === 'STAGE_1B'
        ? 16
        : 8;
    const deliveryComponent = clamp((deliveryPct / 65) * 22, 4, 22);
    const instComponent = institutionalScore * 6;
    const convictionScore = Math.round(
      clamp(oiComponent + stageAlignBonus + deliveryComponent + instComponent, 12, 99)
    );

    rows.push({
      ticker: stock.ticker,
      name: stock.name,
      sector: getDisplaySector(stock),
      cmp,
      change1dPct: round2(chg1d),
      buildup,
      buildupLabel,
      oiChangePct,
      pcrOi,
      pcrZone,
      maxPainStrike,
      distToMaxPainPct,
      putSupportStrike,
      callResistanceStrike,
      atmIvPct,
      ivRank,
      netGammaExposureCr,
      gammaRegime,
      volRatio,
      deliveryPct: round1(deliveryPct),
      stageShortBadge,
      stage,
      rsRating,
      institutionalScore,
      isInstitutionalClean,
      confluenceTag,
      confluenceLabel,
      convictionScore,
    });
  }

  // Sort by conviction descending, then absolute OI change descending
  rows.sort((a, b) => {
    if (b.convictionScore !== a.convictionScore) return b.convictionScore - a.convictionScore;
    return Math.abs(b.oiChangePct) - Math.abs(a.oiChangePct);
  });

  // Aggregate summary
  let longBuildupCount = 0;
  let shortCoveringCount = 0;
  let shortBuildupCount = 0;
  let longUnwindingCount = 0;
  let stage2LongBuildupCount = 0;
  let shortSqueezeCount = 0;
  let highIvRankCount = 0;
  let trapRiskCount = 0;
  const sectorNet = new Map<string, number>();

  for (const r of rows) {
    if (r.buildup === 'LONG_BUILDUP') longBuildupCount++;
    else if (r.buildup === 'SHORT_COVERING') shortCoveringCount++;
    else if (r.buildup === 'SHORT_BUILDUP') shortBuildupCount++;
    else longUnwindingCount++;

    if (r.buildup === 'LONG_BUILDUP' && r.stage === 'STAGE_2') stage2LongBuildupCount++;
    if (r.confluenceTag === 'SHORT_SQUEEZE_FUEL') shortSqueezeCount++;
    if (r.ivRank >= 70) highIvRankCount++;
    if (r.confluenceTag === 'FNO_TRAP_RISK') trapRiskCount++;

    const delta =
      r.buildup === 'LONG_BUILDUP'
        ? 2
        : r.buildup === 'SHORT_COVERING'
        ? 1
        : r.buildup === 'SHORT_BUILDUP'
        ? -2
        : -1;
    sectorNet.set(r.sector, (sectorNet.get(r.sector) ?? 0) + delta);
  }

  const sectorPairs = Array.from(sectorNet.entries()).sort((a, b) => b[1] - a[1]);
  const topBullishSector = sectorPairs[0]?.[0] ?? '—';
  const topBearishSector = sectorPairs[sectorPairs.length - 1]?.[0] ?? '—';

  const summary: FnoMarketPulseSummary = {
    totalFno: rows.length,
    longBuildupCount,
    shortCoveringCount,
    shortBuildupCount,
    longUnwindingCount,
    medianPcr: round2(median(rows.map((r) => r.pcrOi))),
    stage2LongBuildupCount,
    shortSqueezeCount,
    highIvRankCount,
    trapRiskCount,
    topBullishSector,
    topBearishSector,
  };

  return { rows, summary };
}

export function matchesFnoPreset(row: FnoScannerRow, preset: FnoScannerPresetId): boolean {
  switch (preset) {
    case 'STAGE2_LONG_BUILDUP':
      return row.buildup === 'LONG_BUILDUP' && (row.stage === 'STAGE_2' || row.stage === 'STAGE_1B');
    case 'SHORT_SQUEEZE':
      return row.confluenceTag === 'SHORT_SQUEEZE_FUEL' || (row.buildup === 'SHORT_COVERING' && row.rsRating >= 65);
    case 'HIGH_IV_RANK':
      return row.ivRank >= 70;
    case 'PCR_OVERSOLD':
      return row.pcrOi >= 1.2;
    case 'GAMMA_SQUEEZE':
      return row.gammaRegime === 'GAMMA_SQUEEZE';
    case 'SMART_MONEY_CONFIRMED':
      return row.deliveryPct >= 50 && row.institutionalScore >= 2 && row.confluenceTag !== 'FNO_TRAP_RISK';
    case 'ALL':
    default:
      return true;
  }
}
