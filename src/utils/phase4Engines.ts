import type {
  Reg30Disclosure,
  StockMfOwnership,
  StockRecord,
} from "../types/market.ts";
import { isNiftyFnoTicker } from "../data/nseUniverses.ts";
import { computeSectorRankings } from "./analytics.ts";
import { getDisplaySector } from "./stockDisplay.ts";
import {
  computeUniverseStageAnalyses,
  type BreakoutStatus,
  type MarketStageCode,
  type Stage2Maturity,
  type StockStageAnalysis,
} from "./stageAnalysisEngine.ts";
import {
  computeFnoScannerUniverse,
  type FnoBuildupQuadrant,
} from "./fnoScannerEngine.ts";
import {
  computeThematicStageBreadth,
  type ThemeRegimeTag,
} from "./phase3Engines.ts";

/* ============================================================================
 * A. Unified Institutional Conviction Leaderboard (Fuses Phases 1, 2 & 3)
 * ============================================================================ */

export type ConvictionTier =
  | 'TIER_1_CONVICTION'
  | 'ACTIONABLE_SETUP'
  | 'WATCHLIST_COIL'
  | 'AVOID_WEAK';

export interface ConvictionRow {
  ticker: string;
  name: string;
  sector: string;
  primaryTheme: string;
  themeRegime: ThemeRegimeTag | null;
  cmp: number;
  change1dPct: number;
  change1mPct: number;
  change3mPct: number;
  marketCapCr: number;
  fwdPe: number;
  roePct: number;
  rvol20d: number;
  vgmGrade: StockRecord['vgmGrade'];
  vgmScore: number;
  stage: MarketStageCode;
  stageShort: string;
  stage2Maturity: Stage2Maturity;
  rsRating: number;
  rsBlueDot: boolean;
  vcpTightnessScore: number;
  breakoutStatus: BreakoutStatus;
  distFromPivot55dPct: number;
  institutionalScore: number;
  isInstitutionalClean: boolean;
  isFno: boolean;
  fnoSignal: FnoBuildupQuadrant | null;
  fnoTrapRisk: 'LOW' | 'MODERATE' | 'HIGH' | null;
  // Sub-scores (transparent breakdown)
  stageTrendPts: number; // /30
  rsBreakoutPts: number; // /25
  instVgmPts: number; // /25
  themeFnoPts: number; // /20
  convictionScore: number; // 0-100
  convictionTier: ConvictionTier;
  // Actionable execution sizing
  entryTrigger: number;
  stopLoss: number;
  target2R: number;
  riskPctFromEntry: number;
  rrRatio: number;
  suggestedQty: number;
  capitalRequiredInr: number;
  rupeeRiskInr: number;
  signalTags: string[];
}

export interface ConvictionSummary {
  totalEvaluated: number;
  tier1Count: number;
  actionableCount: number;
  watchlistCoilCount: number;
  avgConvictionTop20: number;
  leadingThemeAlignedCount: number;
  fnoAlignedCount: number;
  topPick: ConvictionRow | null;
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function buildStageShort(a: StockStageAnalysis): string {
  if (a.stage === 'STAGE_2') return `${a.stage2Maturity ?? 'S2'}-${a.techGrade}`;
  if (a.stage === 'STAGE_1B') return 'S1B';
  if (a.stage === 'STAGE_1') return 'S1';
  if (a.stage === 'STAGE_3') return 'S3';
  return 'S4';
}

export function computeConvictionLeaderboard(params: {
  stocks: StockRecord[];
  analyses?: Map<string, StockStageAnalysis>;
  stockMfOwnership?: Record<string, StockMfOwnership>;
  disclosures?: Reg30Disclosure[];
  capitalInr?: number;
  riskPerTradePct?: number;
}): { rows: ConvictionRow[]; summary: ConvictionSummary } {
  const {
    stocks,
    stockMfOwnership,
    disclosures,
    capitalInr = 1000000,
    riskPerTradePct = 1.0,
  } = params;

  if (stocks.length === 0) {
    return {
      rows: [],
      summary: {
        totalEvaluated: 0,
        tier1Count: 0,
        actionableCount: 0,
        watchlistCoilCount: 0,
        avgConvictionTop20: 0,
        leadingThemeAlignedCount: 0,
        fnoAlignedCount: 0,
        topPick: null,
      },
    };
  }

  const analyses =
    params.analyses ??
    (() => {
      const sectorRankings = computeSectorRankings(stocks);
      const sectorQuadMap = new Map(sectorRankings.map((s) => [s.sector, s.quadrant]));
      return computeUniverseStageAnalyses(stocks, {
        sectorQuadrantBySector: sectorQuadMap,
        stockMfOwnership,
        disclosures,
      });
    })();

  // Map ticker -> strongest matching theme (Phase 3)
  const { themes } = computeThematicStageBreadth(stocks, analyses);
  const tickerThemeMap = new Map<string, { name: string; shortName: string; regime: ThemeRegimeTag; score: number }>();
  for (const theme of themes) {
    for (const member of theme.leaders) {
      const prev = tickerThemeMap.get(member.ticker);
      if (!prev || theme.momentumRankScore > prev.score) {
        tickerThemeMap.set(member.ticker, {
          name: theme.name,
          shortName: theme.shortName,
          regime: theme.regimeTag,
          score: theme.momentumRankScore,
        });
      }
    }
  }

  // Map F&O OI Buildup & Trap Risk (Phase 2)
  const fnoUniverse = computeFnoScannerUniverse(stocks, analyses);
  const fnoByTicker = new Map(fnoUniverse.rows.map((r) => [r.ticker.toUpperCase(), r]));

  const safeCapital = Math.max(25000, capitalInr);
  const safeRiskPct = Math.max(0.25, Math.min(5, riskPerTradePct));
  const targetRupeeRisk = (safeCapital * safeRiskPct) / 100;

  const rows: ConvictionRow[] = [];

  for (const s of stocks) {
    const a = analyses.get(s.ticker);
    if (!a) continue;

    const themeInfo = tickerThemeMap.get(s.ticker);
    const fnoRec = fnoByTicker.get(s.ticker.toUpperCase());
    const isFno = isNiftyFnoTicker(s.ticker);
    const rvol20d = round2(
      typeof s.swingVolRatio20d === 'number' && Number.isFinite(s.swingVolRatio20d)
        ? s.swingVolRatio20d
        : 1.0
    );

    // 1. Stage & Trend Sub-Score (/30)
    let stageTrendPts = 0;
    if (a.stage === 'STAGE_2') {
      stageTrendPts = a.stage2Maturity === 'ES2' ? 24 : a.stage2Maturity === 'MS2' ? 21 : 16;
      stageTrendPts += Math.round((a.checklistPassed / 8) * 6);
    } else if (a.stage === 'STAGE_1B') {
      stageTrendPts = 15 + Math.round((a.checklistPassed / 8) * 4);
    } else if (a.stage === 'STAGE_1') {
      stageTrendPts = 8 + Math.round((a.checklistPassed / 8) * 3);
    } else if (a.stage === 'STAGE_3') {
      stageTrendPts = 5;
    } else {
      stageTrendPts = 1;
    }
    if (a.setup.isExtendedRisk) stageTrendPts = Math.max(6, stageTrendPts - 4);
    stageTrendPts = Math.min(30, Math.max(0, stageTrendPts));

    // 2. RS & Breakout Sub-Score (/25)
    let rsBreakoutPts = Math.round((a.rsRating / 99) * 14);
    if (a.breakoutStatus === 'CONFIRMED') rsBreakoutPts += 7;
    else if (a.breakoutStatus === 'PENDING') rsBreakoutPts += 6;
    else if (a.breakoutStatus === 'COILING') rsBreakoutPts += 5;
    else if (a.breakoutStatus === 'WEAK_RS' && a.rsRating >= 70) rsBreakoutPts += 4;
    if (a.rsBlueDot) rsBreakoutPts += 3;
    if (a.vcpTightnessScore >= 68) rsBreakoutPts += 2;
    rsBreakoutPts = Math.min(25, Math.max(0, rsBreakoutPts));

    // 3. Institutional Clean & VGM Sub-Score (/25)
    const vgmNorm = Math.max(0, Math.min(100, s.vgmScore || 50));
    let instVgmPts = Math.round((vgmNorm / 100) * 11) + a.institutional.score * 3;
    if (a.institutional.isInstitutionalClean) instVgmPts += 2;
    const hasCriticalFlag = (s.forensicProfile?.activeRedFlags ?? []).some(
      (f) => f.severity === 'CRITICAL'
    );
    if (hasCriticalFlag || s.beneishRiskFlag === 'HIGH RISK') {
      instVgmPts = Math.max(0, instVgmPts - 10);
    }
    instVgmPts = Math.min(25, Math.max(0, instVgmPts));

    // 4. Thematic & F&O Tailwind Sub-Score (/20)
    let themeFnoPts = 8; // neutral baseline
    if (themeInfo?.regime === 'LEADING') themeFnoPts += 6;
    else if (themeInfo?.regime === 'ACCUMULATING') themeFnoPts += 3;
    else if (themeInfo?.regime === 'LAGGING') themeFnoPts -= 4;

    const fnoTrapRisk: 'LOW' | 'MODERATE' | 'HIGH' | null = fnoRec
      ? fnoRec.confluenceTag === 'FNO_TRAP_RISK'
        ? 'HIGH'
        : fnoRec.confluenceTag === 'INST_LONG_BUILDUP' || fnoRec.confluenceTag === 'SHORT_SQUEEZE_FUEL'
        ? 'LOW'
        : 'MODERATE'
      : null;

    if (fnoRec) {
      if (fnoRec.buildup === 'LONG_BUILDUP') themeFnoPts += 5;
      else if (fnoRec.buildup === 'SHORT_COVERING') themeFnoPts += 3;
      else if (fnoRec.buildup === 'SHORT_BUILDUP') themeFnoPts -= 5;
      else if (fnoRec.buildup === 'LONG_UNWINDING') themeFnoPts -= 3;
      if (fnoTrapRisk === 'HIGH') themeFnoPts -= 3;
      else if (fnoTrapRisk === 'LOW') themeFnoPts += 1;
    } else if (rvol20d >= 1.5 && s.change1dPct > 0) {
      themeFnoPts += 3;
    }
    themeFnoPts = Math.min(20, Math.max(0, themeFnoPts));

    const convictionScore = Math.min(
      99,
      Math.max(1, stageTrendPts + rsBreakoutPts + instVgmPts + themeFnoPts)
    );

    let convictionTier: ConvictionTier = 'WATCHLIST_COIL';
    if (
      a.stage === 'STAGE_4' ||
      hasCriticalFlag ||
      convictionScore < 45 ||
      (a.stage === 'STAGE_3' && a.rsRating < 55)
    ) {
      convictionTier = 'AVOID_WEAK';
    } else if (
      convictionScore >= 75 &&
      a.stage === 'STAGE_2' &&
      a.rsRating >= 70 &&
      !a.setup.isExtendedRisk
    ) {
      convictionTier = 'TIER_1_CONVICTION';
    } else if (
      convictionScore >= 62 &&
      (a.stage === 'STAGE_2' || a.stage === 'STAGE_1B')
    ) {
      convictionTier = 'ACTIONABLE_SETUP';
    }

    // Execution plan & risk-based sizing
    const entryTrigger = round2(
      a.setup.triggerPrice > 0 ? a.setup.triggerPrice : s.cmp * 1.005
    );
    const rawStop =
      a.setup.stopLoss > 0 && a.setup.stopLoss < entryTrigger
        ? a.setup.stopLoss
        : entryTrigger * 0.94;
    const stopLoss = round2(Math.max(entryTrigger * 0.88, Math.min(entryTrigger * 0.975, rawStop)));
    const perShareRisk = Math.max(0.5, entryTrigger - stopLoss);
    const riskPctFromEntry = round2((perShareRisk / Math.max(1, entryTrigger)) * 100);
    const target2R = round2(entryTrigger + perShareRisk * 2.2);
    const rrRatio = round1((target2R - entryTrigger) / perShareRisk);

    const qtyByRisk = Math.floor(targetRupeeRisk / perShareRisk);
    const maxCapQty = Math.floor((safeCapital * 0.2) / Math.max(1, entryTrigger));
    const suggestedQty = Math.max(1, Math.min(qtyByRisk, Math.max(1, maxCapQty)));
    const capitalRequiredInr = Math.round(suggestedQty * entryTrigger);
    const rupeeRiskInr = Math.round(suggestedQty * perShareRisk);

    const signalTags: string[] = [];
    if (a.stage === 'STAGE_2' && a.stage2Maturity === 'ES2') signalTags.push('Fresh ES2');
    else if (a.stage === 'STAGE_1B') signalTags.push('S1B Coil');
    if (a.breakoutStatus === 'CONFIRMED') signalTags.push('55D BO');
    else if (a.breakoutStatus === 'PENDING') signalTags.push('Pending Pivot');
    if (a.rsBlueDot) signalTags.push('RS Blue Dot');
    if (a.institutional.isInstitutionalClean) signalTags.push('Inst. Clean');
    if (themeInfo?.regime === 'LEADING') signalTags.push(`${themeInfo.shortName} Leader`);
    if (fnoRec?.buildup === 'LONG_BUILDUP') signalTags.push('F&O Long OI');
    if (a.setup.isExtendedRisk) signalTags.push('Extended');

    rows.push({
      ticker: s.ticker,
      name: s.name,
      sector: getDisplaySector(s),
      primaryTheme: themeInfo?.shortName ?? getDisplaySector(s),
      themeRegime: themeInfo?.regime ?? null,
      cmp: s.cmp,
      change1dPct: s.change1dPct,
      change1mPct: s.change1mPct,
      change3mPct: s.change3mPct,
      marketCapCr: s.marketCapCr,
      fwdPe: s.fwdPe,
      roePct: s.roePct,
      rvol20d,
      vgmGrade: s.vgmGrade,
      vgmScore: s.vgmScore,
      stage: a.stage,
      stageShort: buildStageShort(a),
      stage2Maturity: a.stage2Maturity,
      rsRating: a.rsRating,
      rsBlueDot: a.rsBlueDot,
      vcpTightnessScore: a.vcpTightnessScore,
      breakoutStatus: a.breakoutStatus,
      distFromPivot55dPct: a.distFromPivot55dPct,
      institutionalScore: a.institutional.score,
      isInstitutionalClean: a.institutional.isInstitutionalClean,
      isFno,
      fnoSignal: fnoRec?.buildup ?? null,
      fnoTrapRisk,
      stageTrendPts,
      rsBreakoutPts,
      instVgmPts,
      themeFnoPts,
      convictionScore,
      convictionTier,
      entryTrigger,
      stopLoss,
      target2R,
      riskPctFromEntry,
      rrRatio,
      suggestedQty,
      capitalRequiredInr,
      rupeeRiskInr,
      signalTags: signalTags.slice(0, 4),
    });
  }

  rows.sort((a, b) => {
    if (b.convictionScore !== a.convictionScore) return b.convictionScore - a.convictionScore;
    return b.rsRating - a.rsRating;
  });

  const tier1Count = rows.filter((r) => r.convictionTier === 'TIER_1_CONVICTION').length;
  const actionableCount = rows.filter((r) => r.convictionTier === 'ACTIONABLE_SETUP').length;
  const watchlistCoilCount = rows.filter((r) => r.convictionTier === 'WATCHLIST_COIL').length;
  const top20 = rows.slice(0, 20);
  const avgConvictionTop20 =
    top20.length > 0
      ? round1(top20.reduce((sum, r) => sum + r.convictionScore, 0) / top20.length)
      : 0;
  const leadingThemeAlignedCount = rows.filter(
    (r) =>
      (r.convictionTier === 'TIER_1_CONVICTION' || r.convictionTier === 'ACTIONABLE_SETUP') &&
      r.themeRegime === 'LEADING'
  ).length;
  const fnoAlignedCount = rows.filter(
    (r) =>
      (r.convictionTier === 'TIER_1_CONVICTION' || r.convictionTier === 'ACTIONABLE_SETUP') &&
      r.isFno
  ).length;

  return {
    rows,
    summary: {
      totalEvaluated: rows.length,
      tier1Count,
      actionableCount,
      watchlistCoilCount,
      avgConvictionTop20,
      leadingThemeAlignedCount,
      fnoAlignedCount,
      topPick: rows[0] ?? null,
    },
  };
}

/* ============================================================================
 * B. Multi-Condition Custom Formula Studio (14 Phase 1–4 Institutional Fields)
 * ============================================================================ */

export type FormulaFieldKey =
  | 'convictionScore'
  | 'rsRating'
  | 'stage'
  | 'stage2Maturity'
  | 'vcpTightnessScore'
  | 'distFromPivot55dPct'
  | 'change1dPct'
  | 'change1mPct'
  | 'change3mPct'
  | 'rvol20d'
  | 'institutionalScore'
  | 'vgmScore'
  | 'fwdPe'
  | 'roePct'
  | 'marketCapCr';

export type FormulaOperator = 'gte' | 'lte' | 'eq' | 'neq';

export interface CustomFormulaRule {
  id: string;
  field: FormulaFieldKey;
  operator: FormulaOperator;
  value: string | number;
}

export interface SavedFormulaSpec {
  id: string;
  name: string;
  tagline: string;
  combinator: 'AND' | 'OR';
  rules: CustomFormulaRule[];
  isPreset?: boolean;
}

export interface FormulaFieldMeta {
  key: FormulaFieldKey;
  label: string;
  kind: 'number' | 'enum';
  unit?: string;
  defaultOp: FormulaOperator;
  defaultValue: string | number;
  enumOptions?: { value: string; label: string }[];
}

export const FORMULA_FIELD_META: FormulaFieldMeta[] = [
  { key: 'convictionScore', label: 'Conviction Score', kind: 'number', unit: '/100', defaultOp: 'gte', defaultValue: 75 },
  { key: 'rsRating', label: 'RS Rating', kind: 'number', unit: 'RS', defaultOp: 'gte', defaultValue: 80 },
  {
    key: 'stage',
    label: 'Weinstein Stage',
    kind: 'enum',
    defaultOp: 'eq',
    defaultValue: 'STAGE_2',
    enumOptions: [
      { value: 'STAGE_2', label: 'Stage 2 (Advancing)' },
      { value: 'STAGE_1B', label: 'Stage 1B (Coiling)' },
      { value: 'STAGE_1', label: 'Stage 1 (Basing)' },
      { value: 'STAGE_3', label: 'Stage 3 (Topping)' },
      { value: 'STAGE_4', label: 'Stage 4 (Declining)' },
    ],
  },
  {
    key: 'stage2Maturity',
    label: 'Stage 2 Maturity',
    kind: 'enum',
    defaultOp: 'eq',
    defaultValue: 'ES2',
    enumOptions: [
      { value: 'ES2', label: 'ES2 (Early Stage 2)' },
      { value: 'MS2', label: 'MS2 (Mid Stage 2)' },
      { value: 'LS2', label: 'LS2 (Late Stage 2)' },
    ],
  },
  { key: 'vcpTightnessScore', label: 'VCP Tightness', kind: 'number', unit: '/100', defaultOp: 'gte', defaultValue: 65 },
  { key: 'distFromPivot55dPct', label: '55D Pivot Dist %', kind: 'number', unit: '%', defaultOp: 'gte', defaultValue: -3 },
  { key: 'change1dPct', label: '1D Return %', kind: 'number', unit: '%', defaultOp: 'gte', defaultValue: 1 },
  { key: 'change1mPct', label: '1M Return %', kind: 'number', unit: '%', defaultOp: 'gte', defaultValue: 5 },
  { key: 'change3mPct', label: '3M Return %', kind: 'number', unit: '%', defaultOp: 'gte', defaultValue: 15 },
  { key: 'rvol20d', label: 'Volume Surge (RVOL)', kind: 'number', unit: 'x', defaultOp: 'gte', defaultValue: 1.4 },
  { key: 'institutionalScore', label: 'Inst. Clean Score', kind: 'number', unit: '/4', defaultOp: 'gte', defaultValue: 3 },
  { key: 'vgmScore', label: 'VGM Score', kind: 'number', unit: '/100', defaultOp: 'gte', defaultValue: 70 },
  { key: 'fwdPe', label: 'Forward P/E', kind: 'number', unit: 'x', defaultOp: 'lte', defaultValue: 35 },
  { key: 'roePct', label: 'ROE %', kind: 'number', unit: '%', defaultOp: 'gte', defaultValue: 15 },
  { key: 'marketCapCr', label: 'Market Cap (₹ Cr)', kind: 'number', unit: 'Cr', defaultOp: 'gte', defaultValue: 5000 },
];

export const INSTITUTIONAL_FORMULA_PRESETS: SavedFormulaSpec[] = [
  {
    id: 'preset-fresh-es2-leaders',
    name: 'Fresh ES2 + High RS Leaders',
    tagline: 'Early Stage 2 uptrends with RS ≥ 75 and Institutional Score ≥ 2/4',
    combinator: 'AND',
    isPreset: true,
    rules: [
      { id: 'r1', field: 'stage', operator: 'eq', value: 'STAGE_2' },
      { id: 'r2', field: 'stage2Maturity', operator: 'eq', value: 'ES2' },
      { id: 'r3', field: 'rsRating', operator: 'gte', value: 75 },
      { id: 'r4', field: 'institutionalScore', operator: 'gte', value: 2 },
    ],
  },
  {
    id: 'preset-vcp-pivot-coil',
    name: 'VCP Tight Coil Near 55D Pivot',
    tagline: 'Tight volatility contraction within 4% of 55-session breakout pivot',
    combinator: 'AND',
    isPreset: true,
    rules: [
      { id: 'r1', field: 'vcpTightnessScore', operator: 'gte', value: 65 },
      { id: 'r2', field: 'distFromPivot55dPct', operator: 'gte', value: -4 },
      { id: 'r3', field: 'rsRating', operator: 'gte', value: 70 },
    ],
  },
  {
    id: 'preset-tier1-power-trend',
    name: 'Tier-1 High-Conviction Power',
    tagline: 'Unified Conviction ≥ 75 across Stage 2, RS, VGM & Theme tailwinds',
    combinator: 'AND',
    isPreset: true,
    rules: [
      { id: 'r1', field: 'convictionScore', operator: 'gte', value: 75 },
      { id: 'r2', field: 'stage', operator: 'eq', value: 'STAGE_2' },
      { id: 'r3', field: 'change1mPct', operator: 'gte', value: 3 },
    ],
  },
  {
    id: 'preset-institutional-garp',
    name: 'Stage 2 Institutional GARP',
    tagline: 'Stage 2 compounders with ROE ≥ 15%, VGM ≥ 65 & Forward P/E ≤ 35x',
    combinator: 'AND',
    isPreset: true,
    rules: [
      { id: 'r1', field: 'stage', operator: 'eq', value: 'STAGE_2' },
      { id: 'r2', field: 'roePct', operator: 'gte', value: 15 },
      { id: 'r3', field: 'fwdPe', operator: 'lte', value: 35 },
      { id: 'r4', field: 'vgmScore', operator: 'gte', value: 65 },
    ],
  },
  {
    id: 'preset-rvol-ignition',
    name: 'Volume Ignition + 1D Strength',
    tagline: 'RVOL ≥ 1.4x with positive 1D momentum and RS ≥ 68',
    combinator: 'AND',
    isPreset: true,
    rules: [
      { id: 'r1', field: 'rvol20d', operator: 'gte', value: 1.4 },
      { id: 'r2', field: 'change1dPct', operator: 'gte', value: 1.0 },
      { id: 'r3', field: 'rsRating', operator: 'gte', value: 68 },
    ],
  },
  {
    id: 'preset-stage4-risk-avoid',
    name: 'Stage 4 Breakdown Risk Filter',
    tagline: 'Identify Stage 4 laggards with RS ≤ 35 to avoid or hedge',
    combinator: 'AND',
    isPreset: true,
    rules: [
      { id: 'r1', field: 'stage', operator: 'eq', value: 'STAGE_4' },
      { id: 'r2', field: 'rsRating', operator: 'lte', value: 35 },
    ],
  },
];

function evaluateSingleRule(row: ConvictionRow, rule: CustomFormulaRule): boolean {
  const rawVal = row[rule.field];
  if (rawVal === null || rawVal === undefined) return false;

  if (typeof rawVal === 'string') {
    const target = String(rule.value);
    if (rule.operator === 'eq') return rawVal === target;
    if (rule.operator === 'neq') return rawVal !== target;
    return rawVal === target;
  }

  const numActual = Number(rawVal);
  const numTarget = Number(rule.value);
  if (!Number.isFinite(numActual) || !Number.isFinite(numTarget)) return false;

  switch (rule.operator) {
    case 'gte':
      return numActual >= numTarget;
    case 'lte':
      return numActual <= numTarget;
    case 'eq':
      return Math.abs(numActual - numTarget) < 1e-6;
    case 'neq':
      return Math.abs(numActual - numTarget) >= 1e-6;
    default:
      return true;
  }
}

export function evaluateCustomFormulaScreen(
  rows: ConvictionRow[],
  rules: CustomFormulaRule[],
  combinator: 'AND' | 'OR' = 'AND'
): ConvictionRow[] {
  if (rules.length === 0) return rows;
  return rows.filter((row) =>
    combinator === 'AND'
      ? rules.every((rule) => evaluateSingleRule(row, rule))
      : rules.some((rule) => evaluateSingleRule(row, rule))
  );
}

function escapeCsvCell(val: string | number | null | undefined): string {
  const s = String(val ?? '');
  if (/[",\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

export function exportConvictionRowsToCsv(rows: ConvictionRow[]): string {
  const headers = [
    'Ticker',
    'Company',
    'Sector',
    'Theme',
    'CMP',
    '1D_%',
    '1M_%',
    '3M_%',
    'Stage',
    'RS_Rating',
    'VCP_Score',
    '55D_Pivot',
    'Inst_Score',
    'Conviction_Score',
    'Tier',
    'Entry_Trigger',
    'Stop_Loss',
    'Target_2R',
    'RR',
    'Suggested_Qty',
  ];

  const lines = [headers.join(',')];
  for (const r of rows) {
    lines.push(
      [
        r.ticker,
        r.name,
        r.sector,
        r.primaryTheme,
        r.cmp.toFixed(2),
        r.change1dPct.toFixed(2),
        r.change1mPct.toFixed(2),
        r.change3mPct.toFixed(2),
        r.stageShort,
        r.rsRating,
        r.vcpTightnessScore,
        r.breakoutStatus,
        `${r.institutionalScore}/4`,
        r.convictionScore,
        r.convictionTier,
        r.entryTrigger.toFixed(2),
        r.stopLoss.toFixed(2),
        r.target2R.toFixed(2),
        r.rrRatio.toFixed(1),
        r.suggestedQty,
      ]
        .map(escapeCsvCell)
        .join(',')
    );
  }
  return lines.join('\n');
}

/* ============================================================================
 * C. Trade Idea Execution Journal Engine (Live CMP, Return %, P&L & R-Multiple)
 * ============================================================================ */

export type TradeJournalStatus = 'PLANNED' | 'OPEN' | 'CLOSED';

export interface TradeJournalEntry {
  id: string;
  ticker: string;
  companyName: string;
  sector: string;
  theme: string;
  stageAtEntry: string;
  rsAtEntry: number;
  convictionAtEntry: number;
  entryPrice: number;
  stopLoss: number;
  targetPrice: number;
  quantity: number;
  status: TradeJournalStatus;
  exitPrice?: number;
  thesisNote: string;
  loggedAtIso: string;
}

export interface EvaluatedTradeJournalEntry extends TradeJournalEntry {
  liveCmp: number;
  effectiveMarkPrice: number;
  investedInr: number;
  currentValueInr: number;
  liveReturnPct: number;
  livePnlInr: number;
  rMultiple: number;
  stopDistancePct: number;
}

export interface TradeJournalSummary {
  totalIdeas: number;
  openCount: number;
  plannedCount: number;
  closedCount: number;
  totalInvestedInr: number;
  totalLivePnlInr: number;
  cumulativeReturnPct: number;
  winRatePct: number;
  avgRMultiple: number;
}

export function computeTradeJournalMetrics(
  entries: TradeJournalEntry[],
  stocks: StockRecord[]
): { rows: EvaluatedTradeJournalEntry[]; summary: TradeJournalSummary } {
  const stockMap = new Map(stocks.map((s) => [s.ticker.toUpperCase(), s]));

  const rows: EvaluatedTradeJournalEntry[] = entries.map((e) => {
    const liveStock = stockMap.get(e.ticker.toUpperCase());
    const liveCmp = liveStock?.cmp ?? e.entryPrice;
    const effectiveMarkPrice =
      e.status === 'CLOSED' && typeof e.exitPrice === 'number' && e.exitPrice > 0
        ? e.exitPrice
        : liveCmp;
    const qty = Math.max(1, Math.round(e.quantity || 1));
    const entry = Math.max(0.01, e.entryPrice);
    const investedInr = Math.round(entry * qty);
    const currentValueInr = Math.round(effectiveMarkPrice * qty);
    const livePnlInr = currentValueInr - investedInr;
    const liveReturnPct = round2(((effectiveMarkPrice - entry) / entry) * 100);
    const riskPerShare = Math.max(0.5, entry - e.stopLoss);
    const rMultiple = round2((effectiveMarkPrice - entry) / riskPerShare);
    const stopDistancePct = round2(((liveCmp - e.stopLoss) / Math.max(1, liveCmp)) * 100);

    return {
      ...e,
      liveCmp,
      effectiveMarkPrice,
      investedInr,
      currentValueInr,
      liveReturnPct,
      livePnlInr,
      rMultiple,
      stopDistancePct,
    };
  });

  const activeOrClosed = rows.filter((r) => r.status === 'OPEN' || r.status === 'CLOSED');
  const metricPool = activeOrClosed.length > 0 ? activeOrClosed : rows;

  const totalInvestedInr = metricPool.reduce((s, r) => s + r.investedInr, 0);
  const totalLivePnlInr = metricPool.reduce((s, r) => s + r.livePnlInr, 0);
  const cumulativeReturnPct =
    totalInvestedInr > 0 ? round2((totalLivePnlInr / totalInvestedInr) * 100) : 0;
  const winners = metricPool.filter((r) => r.livePnlInr > 0).length;
  const winRatePct =
    metricPool.length > 0 ? round1((winners / metricPool.length) * 100) : 0;
  const avgRMultiple =
    metricPool.length > 0
      ? round2(metricPool.reduce((s, r) => s + r.rMultiple, 0) / metricPool.length)
      : 0;

  return {
    rows,
    summary: {
      totalIdeas: rows.length,
      openCount: rows.filter((r) => r.status === 'OPEN').length,
      plannedCount: rows.filter((r) => r.status === 'PLANNED').length,
      closedCount: rows.filter((r) => r.status === 'CLOSED').length,
      totalInvestedInr,
      totalLivePnlInr,
      cumulativeReturnPct,
      winRatePct,
      avgRMultiple,
    },
  };
}
