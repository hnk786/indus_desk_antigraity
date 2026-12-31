/**
 * Event-Driven Autonomous Algo Orchestrator (VectorEdge)
 *
 * Bridges Edge Desk (Momentum Flow + ORB Strike confluence), Theta Desk (VRP >= +12%),
 * shared/sessionWindow.ts (< 13:30 IST cutoff & BTST Watch), initialStopLossEngine.ts
 * (-12%/-18% SL + BE-after-T1 auto-trail), and algoRiskGuard.ts (kill switch,
 * max positions, max daily loss, idempotency).
 *
 * Modes:
 * - OFF:       Scheduler idle (zero CPU / zero API).
 * - PAPER:     Automatically executes qualifying signals into the in-memory paper ledger
 *              with realistic -0.5% round-trip cost drag & live SL/trail monitoring.
 * - SEMI_AUTO: Queues qualifying signals as pending approval cards (Telegram-ready)
 *              for 1-tap human Approve / Skip.
 *
 * Strictly safe: never routes unattended real-money broker orders.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  QUANT_EXIT_MODE_WEIGHTS,
  buildDailyMetricsSeries,
  computeDailyCapitalMetrics,
  computeDiscreteLotTranches,
  computeQuantExitSnapshot,
  computeTradeMarginAndPnl,
  evaluateQuantTrancheOutcome,
  formatIstParts,
  getTodayIstDateKey,
  isQuantExitMode,
  parseContractKey,
  type CapitalMetricRow,
  type QuantExitMode,
  type TrancheLegRecord,
} from '../../shared/paperTradeMetrics.ts';
import {
  DEFAULT_TARGETS_BY_TF,
  clampSlPct,
  normalizeJournalTimeframe,
  parseAndValidateTargetLadder,
} from '../../shared/quantTargetPresets.ts';
import { resolveCachedFnoLotSize } from './fnoInstrumentResolver.ts';
import { isBeforeCutoff, isBtstWatchCandidate, type SessionCutoff } from '../../shared/sessionWindow.ts';
import { getOptionTargetLadder } from '../engines/initialStopLossEngine.ts';
import {
  computeFixedRiskRupeePlan,
  evaluateEarningsBlackout,
  evaluateOptionSpreadLiquidity,
} from '../engines/executionGuards.ts';
import { getAlgoRiskConfig } from './algoRiskGuard.ts';
import { getApexDeskSnapshot, type ApexDeskSetup, type SizingRecommendation } from './apexDeskService.ts';
import {
  enrichLifecycleTradesWithLocalIntel,
  replayHmLifecycleSignals,
  startClosedOptionBackfill,
} from './hilegaLifecycleService.ts';
import { runOrb15mSleeveTick } from './orb15m5StarSleeveService.ts';
import { runOfflineMaterialization } from './setupMaterializerService.ts';
import { emitAlert } from './alertHubService.ts';
import { getDynamicFnoTickers, isNiftyFnoTicker } from '../../src/data/nseUniverses.ts';
import { fetchOfficialFnoBanList } from './fnoBanService.ts';
import { scanIvAndVrp, type IvScannerRow } from './ivScannerService.ts';
import { getCachedMemoryDataset } from './liveMarketService.ts';
import { getIstClockNow } from './nseMarketClock.ts';
import { telegramBotService, type InlineKeyboardMarkup } from './telegramBotService.ts';
import { upstoxWebSocketManager } from './upstoxWebSocketService.ts';
import { fyersWebSocketManager } from './fyersWebSocketService.ts';
import { ohlcvWarmupService } from './ohlcvWarmupService.ts';
import { wsCandleRecorder } from './wsCandleRecorder.ts';

export type OrchestratorMode = 'OFF' | 'PAPER' | 'SEMI_AUTO';
export type FnoExecutionMode = 'OPTION_BUY' | 'OPTION_SELL_SPREAD' | 'BOTH';
export type OrchestratorTimeframe = '15m' | '1h' | '1d' | '1w';
export type ExitSplitPreset = QuantExitMode;
export type SideFilter = 'BOTH' | 'LONG' | 'SHORT';
export type OrchestratorPresetId = 'CROWN_JEWEL' | 'INTRADAY_AP_PLUS' | 'APEX_PP' | 'SNIPER' | 'BALANCED' | 'THETA' | 'DUAL' | 'CUSTOM';

export interface GateFunnelSummary {
  dateIst: string;
  totalEvaluated: number;
  sameDayCount: number;
  orbCount: number;
  regimeAlignedCount: number;
  sizeMatchedCount: number;
  vrpReadyCount: number;
  crownJewelCount: number;
  passedCount: number;
  topBlockReasons: Array<{ reason: string; count: number }>;
  nearMissCandidates: Array<{
    ticker: string;
    side: string;
    timeIst: string;
    grade: string;
    sizing: string;
    vrpPct: number | null;
    rvol: number | null;
    reason: string;
  }>;
}

export const VALID_TIMEFRAMES: OrchestratorTimeframe[] = ['15m', '1h', '1d', '1w'];
export const VALID_SIZES: SizingRecommendation[] = ['1.5x', '1.0x', '0.5x'];
export const VALID_CUTOFFS: SessionCutoff[] = ['ALL', '10:30', '12:00', '13:00', '13:30', '14:00'];

export const EXIT_SPLIT_WEIGHTS: Record<ExitSplitPreset, [number, number, number]> = QUANT_EXIT_MODE_WEIGHTS;

export interface OrchestratorConfig {
  activePreset: OrchestratorPresetId;
  mode: OrchestratorMode;
  fnoMode: FnoExecutionMode;
  universe: 'FNO_ALL';
  cutoff: SessionCutoff;
  maxOpenPositions: number;
  maxDailyLossPct: number;
  allowedSizes: SizingRecommendation[];
  allowedTimeframes: OrchestratorTimeframe[];
  minStars: number;
  sideFilter: SideFilter;
  requireOrbConfluence: boolean;
  requireRegimeAligned: boolean;
  requireSameDayEntry?: boolean;
  minBuyerDte?: number;
  requireCrownJewel?: boolean;
  crownJewelMode?: 'BALANCED' | 'ULTRA_STRICT';
  minRvol: number;
  maxBuyerVrpPct: number;
  exitSplitPreset: ExitSplitPreset;
  beAfterT1: boolean;
  lockT1AfterT2: boolean;
  beBufferPct?: number;
  sizingMode?: 'LOT_MULTIPLE' | 'FIXED_RISK';
  lotMultiplier?: number;
  slOverridePct: Record<OrchestratorTimeframe, number>;
  targetsOverrideByTf?: Record<OrchestratorTimeframe, [number, number, number]>;
  minVrpPct: number;
  minIvpPct: number;
  minDte: number;
  shortSlPct: number;
  roundTripCostPct: number;
  accountCapitalInr: number;
  riskPerTradePct: number;
  blockEarningsWindow: boolean;
  maxSpreadPct: number;
  maxPositionsPerSector?: number;
  stickyDailyEntryCap?: number;
  webhookToken?: string;
  telegramAlertsEnabled: boolean;
}

export interface PendingApprovalCard {
  idempotencyKey: string;
  shortId?: string;
  ticker: string;
  sector?: string;
  timeframe: string;
  strategyType: 'OPTION_BUY' | 'OPTION_SELL_SPREAD';
  side: 'LONG' | 'SHORT';
  stars: number;
  sizingMultiplier: SizingRecommendation;
  intelScore: number;
  entryDateIst: string;
  entryTimeIst: string;
  initialSlPct: number;
  targetsPct: [number, number, number];
  entryOptionPrice?: number;
  entryIvPct?: number | null;
  isCrownJewel?: boolean;
  isCrownJewelUltra?: boolean;
  stage?: string | null;
  prior3dOiChgPct?: number | null;
  contractKey?: string | null;
  expiryDateIst?: string | null;
  regimeTag?: 'BULLISH' | 'BEARISH' | 'NEUTRAL' | 'UNKNOWN';
  maxRiskInr?: number;
  suggestedUnits?: number;
  reason: string;
  telegramText: string;
  createdAtIso: string;
}

export interface PaperAlgoPosition {
  id: string;
  idempotencyKey: string;
  ticker: string;
  sector?: string;
  timeframe: string;
  strategyType: 'OPTION_BUY' | 'OPTION_SELL_SPREAD';
  side: 'LONG' | 'SHORT';
  sizingMultiplier: SizingRecommendation;
  entryDateIst: string;
  entryTimeIst: string;
  entryOptionPrice: number;
  currentOptionPrice: number;
  peakGainPct: number;
  currentGainPct: number;
  initialSlPct: number;
  activeSlPct: number; // negative for buyer (-12%), positive cap for seller (+25%)
  targetsPct: [number, number, number];
  t1Hit: boolean;
  t2Hit: boolean;
  t3Hit: boolean;
  qtyRemainingPct: number;
  lockedBankedPct: number;
  trailStage: 'INITIAL' | 'BE_LOCKED' | 'T1_LOCKED' | 'T3_COMPLETE';
  status: 'OPEN' | 'CLOSED';
  exitReason: string | null;
  contractKey?: string | null;
  optionType?: 'CE' | 'PE' | null;
  strike?: number | null;
  contractLabel?: string | null;
  expiryDateIst?: string | null;
  exitOptionPrice?: number | null;
  exitDateIst?: string | null;
  exitTimeIst?: string | null;
  marginRequiredInr?: number | null;
  pnlInr?: number | null;
  realizedPnlInr?: number | null;
  lotSize?: number | null;
  lots?: number | null;
  trancheLegs?: TrancheLegRecord[];
  entryIvPct?: number | null;
  regimeTag?: 'BULLISH' | 'BEARISH' | 'NEUTRAL' | 'UNKNOWN';
  maxRiskInr?: number;
  suggestedUnits?: number;
  openedAtIso: string;
  closedAtIso: string | null;
}

export interface RegimeTrackStats {
  trades: number;
  winRatePct: number;
  profitFactor: number;
  avgNetPct: number;
}

export interface TrackRecordSummary {
  tradingDaysLogged: number;
  closedTrades: number;
  winRatePct: number;
  profitFactor: number;
  maxDrawdownPct: number;
  longestLosingStreak: number;
  netTotalPnlPct: number;
  regimesProven: number;
  graduationStatus: 'COLLECTING_DATA' | 'READY_FOR_SMALL_LIVE';
  byRegime: Record<'BULLISH' | 'BEARISH' | 'NEUTRAL', RegimeTrackStats>;
}

export interface OrchestratorAuditEntry {
  tsIso: string;
  ticker: string;
  timeframe: string;
  strategyType: 'OPTION_BUY' | 'OPTION_SELL_SPREAD';
  action:
    | 'EXECUTED_PAPER'
    | 'QUEUED_SEMI_AUTO'
    | 'BLOCKED'
    | 'APPROVED'
    | 'SKIPPED'
    | 'SQUARED_OFF'
    | 'TRAILED'
    | 'PRESET_APPLIED';
  reason: string;
}

export interface OrchestratorState {
  config: OrchestratorConfig;
  lastTickAtIso: string | null;
  lastBarKey: string | null;
  lastEodDigestDateIst: string | null;
  ticksExecuted: number;
  dailyRealizedPnlPct: number;
  dailyPnlDateIst: string | null;
  dailyEntriesCount?: number;
  dailyEntriesDateIst?: string | null;
  pendingCards: PendingApprovalCard[];
  positions: PaperAlgoPosition[];
  seenIdempotencyKeys: string[];
  auditLog: OrchestratorAuditEntry[];
  lastGateFunnel?: GateFunnelSummary | null;
}

const CONFIG_FILE_PATH = path.resolve(process.cwd(), 'server', '.cache', 'autopilot_config.json');
const LEDGER_FILE_PATH = path.resolve(process.cwd(), 'server', '.cache', 'autopilot_ledger.json');

export const DEFAULT_SL_OVERRIDES: Record<OrchestratorTimeframe, number> = {
  '15m': 20,
  '1h': 18,
  '1d': 25,
  '1w': 30,
};

export const DEFAULT_TARGET_OVERRIDES: Record<OrchestratorTimeframe, [number, number, number]> = {
  '15m': [...DEFAULT_TARGETS_BY_TF['15m']] as [number, number, number],
  '1h': [...DEFAULT_TARGETS_BY_TF['1h']] as [number, number, number],
  '1d': [...DEFAULT_TARGETS_BY_TF['1d']] as [number, number, number],
  '1w': [...DEFAULT_TARGETS_BY_TF['1d']] as [number, number, number],
};

export const DEFAULT_ORCHESTRATOR_CONFIG: OrchestratorConfig = {
  activePreset: 'BALANCED',
  mode: 'OFF',
  fnoMode: 'OPTION_BUY',
  universe: 'FNO_ALL',
  cutoff: '13:30',
  maxOpenPositions: 4,
  maxDailyLossPct: 2,
  allowedSizes: ['1.5x', '1.0x'],
  allowedTimeframes: ['15m', '1h'],
  minStars: 5,
  sideFilter: 'BOTH',
  requireOrbConfluence: false,
  requireRegimeAligned: false,
  requireSameDayEntry: true,
  minBuyerDte: 0,
  requireCrownJewel: false,
  crownJewelMode: 'BALANCED',
  minRvol: 0,
  maxBuyerVrpPct: 50,
  exitSplitPreset: 'EVEN_THIRDS',
  beAfterT1: true,
  lockT1AfterT2: true,
  slOverridePct: { ...DEFAULT_SL_OVERRIDES },
  minVrpPct: 12,
  minIvpPct: 0,
  minDte: 8,
  shortSlPct: 40,
  roundTripCostPct: 1.2,
  accountCapitalInr: 500_000,
  riskPerTradePct: 1.0,
  blockEarningsWindow: true,
  maxSpreadPct: 1.5,
  maxPositionsPerSector: 2,
  stickyDailyEntryCap: 6,
  telegramAlertsEnabled: true,
};

export const ORCHESTRATOR_PRESETS: Record<
  Exclude<OrchestratorPresetId, 'CUSTOM'>,
  { label: string; summary: string; patch: Partial<OrchestratorConfig> }
> = {
  CROWN_JEWEL: {
    label: 'A+++ Crown Jewel',
    summary: 'Ultra-selective (0–2/day) · 1h+15m · 6★+ · ORB ✓ · VRP<0% · <2 ATR · No Opp OI',
    patch: {
      activePreset: 'CROWN_JEWEL',
      fnoMode: 'OPTION_BUY',
      allowedTimeframes: ['1h', '15m'],
      allowedSizes: ['1.5x', '1.0x', '0.5x'],
      minStars: 6,
      sideFilter: 'BOTH',
      requireOrbConfluence: true,
      requireRegimeAligned: true,
      requireCrownJewel: true,
      crownJewelMode: 'BALANCED',
      minRvol: 0,
      maxBuyerVrpPct: 0,
      cutoff: 'ALL',
      maxOpenPositions: 3,
      maxDailyLossPct: 2,
      exitSplitPreset: 'WHOLE_LOT_TRAIL',
      beAfterT1: true,
      lockT1AfterT2: true,
      slOverridePct: { '15m': 20, '1h': 18, '1d': 25, '1w': 30 },
    },
  },
  INTRADAY_AP_PLUS: {
    label: 'A++ Intraday ORB✓',
    summary: 'Active Paper · 15m · 6★+ · ORB ✓ · Regime Aligned · 1.5x/1.0x · No RVOL/CJ block · SL -20%',
    patch: {
      activePreset: 'INTRADAY_AP_PLUS',
      fnoMode: 'OPTION_BUY',
      allowedTimeframes: ['15m'],
      allowedSizes: ['1.5x', '1.0x'],
      minStars: 6,
      sideFilter: 'BOTH',
      requireOrbConfluence: true,
      requireRegimeAligned: true,
      requireCrownJewel: false,
      minRvol: 0,
      maxBuyerVrpPct: 20,
      cutoff: '13:30',
      maxOpenPositions: 6,
      maxDailyLossPct: 4,
      exitSplitPreset: 'EVEN_THIRDS',
      beAfterT1: true,
      lockT1AfterT2: true,
      slOverridePct: { '15m': 20, '1h': 18, '1d': 25, '1w': 30 },
    },
  },
  APEX_PP: {
    label: 'Apex A++ (80%+)',
    summary: '15m · <12:00 · ORB ✓ · Regime Aligned · RVOL≥1.5× · VRP<+12% · SL -20%',
    patch: {
      activePreset: 'APEX_PP',
      fnoMode: 'OPTION_BUY',
      allowedTimeframes: ['15m'],
      allowedSizes: ['1.5x', '1.0x'],
      minStars: 6,
      sideFilter: 'BOTH',
      requireOrbConfluence: true,
      requireRegimeAligned: true,
      requireCrownJewel: false,
      minRvol: 1.5,
      maxBuyerVrpPct: 12,
      cutoff: '12:00',
      maxOpenPositions: 3,
      maxDailyLossPct: 2,
      exitSplitPreset: 'EVEN_THIRDS',
      beAfterT1: true,
      lockT1AfterT2: true,
      slOverridePct: { '15m': 20, '1h': 18, '1d': 25, '1w': 30 },
    },
  },
  SNIPER: {
    label: 'Sniper Edge',
    summary: 'OPTION_BUY · 15m+1h · 1.5x only · 6★+ · ORB ✓ · <12:00 · Max 3',
    patch: {
      activePreset: 'SNIPER',
      fnoMode: 'OPTION_BUY',
      allowedTimeframes: ['15m', '1h'],
      allowedSizes: ['1.5x'],
      minStars: 6,
      sideFilter: 'BOTH',
      requireOrbConfluence: true,
      requireCrownJewel: false,
      cutoff: '12:00',
      maxOpenPositions: 3,
      maxDailyLossPct: 1.5,
      exitSplitPreset: 'FRONT_LOADED',
      beAfterT1: true,
      lockT1AfterT2: true,
      slOverridePct: { '15m': 12, '1h': 18, '1d': 25, '1w': 30 },
    },
  },
  BALANCED: {
    label: 'Balanced Daily',
    summary: 'OPTION_BUY · 15m+1h · 1.5x+1.0x · 5★+ · <13:30 · 1/3-1/3-1/3 · Max 4',
    patch: {
      activePreset: 'BALANCED',
      fnoMode: 'OPTION_BUY',
      allowedTimeframes: ['15m', '1h'],
      allowedSizes: ['1.5x', '1.0x'],
      minStars: 5,
      sideFilter: 'BOTH',
      requireOrbConfluence: false,
      cutoff: '13:30',
      maxOpenPositions: 4,
      maxDailyLossPct: 2,
      exitSplitPreset: 'EVEN_THIRDS',
      beAfterT1: true,
      lockT1AfterT2: true,
      slOverridePct: { '15m': 12, '1h': 18, '1d': 25, '1w': 30 },
    },
  },
  THETA: {
    label: 'Theta Harvester',
    summary: 'CREDIT SPREAD · VRP ≥ +12% · IVP ≥ 70% · DTE > 10 · SL +40%',
    patch: {
      activePreset: 'THETA',
      fnoMode: 'OPTION_SELL_SPREAD',
      minVrpPct: 12,
      minIvpPct: 70,
      minDte: 11,
      shortSlPct: 40,
      maxOpenPositions: 4,
      maxDailyLossPct: 2,
    },
  },
  DUAL: {
    label: 'All-Weather Dual',
    summary: 'BOTH · 15m+1h buyer + VRP credit spreads · Max 6 · Loss -2.5%',
    patch: {
      activePreset: 'DUAL',
      fnoMode: 'BOTH',
      allowedTimeframes: ['15m', '1h'],
      allowedSizes: ['1.5x', '1.0x'],
      minStars: 5,
      sideFilter: 'BOTH',
      requireOrbConfluence: false,
      cutoff: '13:30',
      exitSplitPreset: 'EVEN_THIRDS',
      beAfterT1: true,
      lockT1AfterT2: true,
      minVrpPct: 12,
      minIvpPct: 50,
      minDte: 8,
      shortSlPct: 40,
      maxOpenPositions: 6,
      maxDailyLossPct: 2.5,
    },
  },
};

function sanitizeConfigPatch(target: OrchestratorConfig, patch: Partial<OrchestratorConfig>): OrchestratorConfig {
  const next: OrchestratorConfig = {
    ...target,
    allowedSizes: [...target.allowedSizes],
    allowedTimeframes: [...target.allowedTimeframes],
    slOverridePct: { ...target.slOverridePct },
    targetsOverrideByTf: {
      '15m': [...(target.targetsOverrideByTf?.['15m'] ?? DEFAULT_TARGET_OVERRIDES['15m'])] as [number, number, number],
      '1h': [...(target.targetsOverrideByTf?.['1h'] ?? DEFAULT_TARGET_OVERRIDES['1h'])] as [number, number, number],
      '1d': [...(target.targetsOverrideByTf?.['1d'] ?? DEFAULT_TARGET_OVERRIDES['1d'])] as [number, number, number],
      '1w': [...(target.targetsOverrideByTf?.['1w'] ?? DEFAULT_TARGET_OVERRIDES['1w'])] as [number, number, number],
    },
  };
  if (
    patch.activePreset &&
    (patch.activePreset === 'CUSTOM' ||
      Object.prototype.hasOwnProperty.call(ORCHESTRATOR_PRESETS, patch.activePreset))
  ) {
    next.activePreset = patch.activePreset;
  }
  if (patch.mode && ['OFF', 'PAPER', 'SEMI_AUTO'].includes(patch.mode)) {
    next.mode = patch.mode;
  }
  if (patch.fnoMode && ['OPTION_BUY', 'OPTION_SELL_SPREAD', 'BOTH'].includes(patch.fnoMode)) {
    next.fnoMode = patch.fnoMode;
  }
  if (patch.cutoff && VALID_CUTOFFS.includes(patch.cutoff)) {
    next.cutoff = patch.cutoff;
  }
  if (typeof patch.maxOpenPositions === 'number' && Number.isFinite(patch.maxOpenPositions)) {
    next.maxOpenPositions = Math.max(1, Math.min(20, Math.round(patch.maxOpenPositions)));
  }
  if (typeof patch.maxDailyLossPct === 'number' && Number.isFinite(patch.maxDailyLossPct)) {
    next.maxDailyLossPct = Math.max(0.5, Math.min(15, Number(patch.maxDailyLossPct.toFixed(2))));
  }
  if (Array.isArray(patch.allowedSizes)) {
    const clean = patch.allowedSizes.filter((s): s is SizingRecommendation => VALID_SIZES.includes(s));
    if (clean.length > 0) next.allowedSizes = Array.from(new Set(clean));
  }
  if (Array.isArray(patch.allowedTimeframes)) {
    const clean = patch.allowedTimeframes.filter((tf): tf is OrchestratorTimeframe =>
      VALID_TIMEFRAMES.includes(tf)
    );
    if (clean.length > 0) next.allowedTimeframes = Array.from(new Set(clean));
  }
  if (typeof patch.minStars === 'number' && Number.isFinite(patch.minStars)) {
    next.minStars = Math.max(4, Math.min(7, Math.round(patch.minStars)));
  }
  if (patch.sideFilter && ['BOTH', 'LONG', 'SHORT'].includes(patch.sideFilter)) {
    next.sideFilter = patch.sideFilter;
  }
  if (typeof patch.requireOrbConfluence === 'boolean') {
    next.requireOrbConfluence = patch.requireOrbConfluence;
  }
  if (typeof patch.requireRegimeAligned === 'boolean') {
    next.requireRegimeAligned = patch.requireRegimeAligned;
  }
  if (typeof patch.requireCrownJewel === 'boolean') {
    next.requireCrownJewel = patch.requireCrownJewel;
  }
  if (patch.crownJewelMode === 'BALANCED' || patch.crownJewelMode === 'ULTRA_STRICT') {
    next.crownJewelMode = patch.crownJewelMode;
  }
  if (typeof patch.minRvol === 'number' && Number.isFinite(patch.minRvol)) {
    next.minRvol = Math.max(0, Math.min(10, Number(patch.minRvol.toFixed(1))));
  }
  if (typeof patch.maxBuyerVrpPct === 'number' && Number.isFinite(patch.maxBuyerVrpPct)) {
    next.maxBuyerVrpPct = Math.max(0, Math.min(100, Number(patch.maxBuyerVrpPct.toFixed(1))));
  }
  if (patch.exitSplitPreset && isQuantExitMode(patch.exitSplitPreset)) {
    next.exitSplitPreset = patch.exitSplitPreset;
  }
  if (typeof patch.beAfterT1 === 'boolean') {
    next.beAfterT1 = patch.beAfterT1;
  }
  if (typeof patch.lockT1AfterT2 === 'boolean') {
    next.lockT1AfterT2 = patch.lockT1AfterT2;
  }
  if (typeof patch.beBufferPct === 'number' && Number.isFinite(patch.beBufferPct)) {
    next.beBufferPct = Math.max(0, Math.min(20, Number(patch.beBufferPct.toFixed(2))));
  }
  if (patch.sizingMode === 'LOT_MULTIPLE' || patch.sizingMode === 'FIXED_RISK') {
    next.sizingMode = patch.sizingMode;
  }
  if (typeof patch.lotMultiplier === 'number' && Number.isFinite(patch.lotMultiplier)) {
    next.lotMultiplier = Math.max(1, Math.min(50, Math.round(patch.lotMultiplier)));
  }
  if (patch.slOverridePct && typeof patch.slOverridePct === 'object') {
    for (const tf of VALID_TIMEFRAMES) {
      const val = patch.slOverridePct[tf];
      if (typeof val === 'number' && Number.isFinite(val)) {
        next.slOverridePct[tf] = clampSlPct(val, normalizeJournalTimeframe(tf));
      }
    }
  }
  if (patch.targetsOverrideByTf && typeof patch.targetsOverrideByTf === 'object') {
    for (const tf of VALID_TIMEFRAMES) {
      const raw = patch.targetsOverrideByTf[tf];
      if (raw) {
        next.targetsOverrideByTf![tf] = parseAndValidateTargetLadder(raw, normalizeJournalTimeframe(tf));
      }
    }
  }
  if (typeof patch.minVrpPct === 'number' && Number.isFinite(patch.minVrpPct)) {
    next.minVrpPct = Math.max(0, Math.min(50, Number(patch.minVrpPct.toFixed(1))));
  }
  if (typeof patch.minIvpPct === 'number' && Number.isFinite(patch.minIvpPct)) {
    next.minIvpPct = Math.max(0, Math.min(100, Math.round(patch.minIvpPct)));
  }
  if (typeof patch.minDte === 'number' && Number.isFinite(patch.minDte)) {
    next.minDte = Math.max(1, Math.min(60, Math.round(patch.minDte)));
  }
  if (typeof patch.minBuyerDte === 'number' && Number.isFinite(patch.minBuyerDte)) {
    next.minBuyerDte = Math.max(0, Math.min(30, Math.round(patch.minBuyerDte)));
  }
  if (typeof patch.requireSameDayEntry === 'boolean') {
    next.requireSameDayEntry = patch.requireSameDayEntry;
  }
  if (typeof patch.shortSlPct === 'number' && Number.isFinite(patch.shortSlPct)) {
    next.shortSlPct = Math.max(10, Math.min(150, Math.round(patch.shortSlPct)));
  }
  if (typeof patch.roundTripCostPct === 'number' && Number.isFinite(patch.roundTripCostPct)) {
    next.roundTripCostPct = Math.max(0, Math.min(3, Number(patch.roundTripCostPct.toFixed(2))));
  }
  if (typeof patch.accountCapitalInr === 'number' && Number.isFinite(patch.accountCapitalInr)) {
    next.accountCapitalInr = Math.max(10_000, Math.min(100_000_000, Math.round(patch.accountCapitalInr)));
  }
  if (typeof patch.riskPerTradePct === 'number' && Number.isFinite(patch.riskPerTradePct)) {
    next.riskPerTradePct = Math.max(0.1, Math.min(5, Number(patch.riskPerTradePct.toFixed(2))));
  }
  if (typeof patch.blockEarningsWindow === 'boolean') {
    next.blockEarningsWindow = patch.blockEarningsWindow;
  }
  if (typeof patch.maxSpreadPct === 'number' && Number.isFinite(patch.maxSpreadPct)) {
    next.maxSpreadPct = Math.max(0.2, Math.min(10, Number(patch.maxSpreadPct.toFixed(1))));
  }
  if (typeof patch.maxPositionsPerSector === 'number' && Number.isFinite(patch.maxPositionsPerSector)) {
    next.maxPositionsPerSector = Math.max(1, Math.min(10, Math.round(patch.maxPositionsPerSector)));
  }
  if (typeof patch.stickyDailyEntryCap === 'number' && Number.isFinite(patch.stickyDailyEntryCap)) {
    next.stickyDailyEntryCap = Math.max(1, Math.min(50, Math.round(patch.stickyDailyEntryCap)));
  }
  if (typeof patch.telegramAlertsEnabled === 'boolean') {
    next.telegramAlertsEnabled = patch.telegramAlertsEnabled;
  }
  return next;
}

function loadPersistedConfig(): OrchestratorConfig {
  try {
    if (!fs.existsSync(CONFIG_FILE_PATH)) {
      return {
        ...DEFAULT_ORCHESTRATOR_CONFIG,
        allowedSizes: [...DEFAULT_ORCHESTRATOR_CONFIG.allowedSizes],
        allowedTimeframes: [...DEFAULT_ORCHESTRATOR_CONFIG.allowedTimeframes],
        slOverridePct: { ...DEFAULT_SL_OVERRIDES },
      };
    }
    const raw = JSON.parse(fs.readFileSync(CONFIG_FILE_PATH, 'utf-8')) as Partial<OrchestratorConfig>;
    return sanitizeConfigPatch(DEFAULT_ORCHESTRATOR_CONFIG, raw);
  } catch {
    return {
      ...DEFAULT_ORCHESTRATOR_CONFIG,
      allowedSizes: [...DEFAULT_ORCHESTRATOR_CONFIG.allowedSizes],
      allowedTimeframes: [...DEFAULT_ORCHESTRATOR_CONFIG.allowedTimeframes],
      slOverridePct: { ...DEFAULT_SL_OVERRIDES },
    };
  }
}

function persistConfig(cfg: OrchestratorConfig): void {
  if (process.env.NODE_TEST_CONTEXT) return;
  try {
    fs.mkdirSync(path.dirname(CONFIG_FILE_PATH), { recursive: true });
    fs.writeFileSync(CONFIG_FILE_PATH, JSON.stringify(cfg, null, 2), 'utf-8');
  } catch {
    // Non-fatal in read-only environments; live config remains active in memory.
  }
}

interface PersistedLedgerSnapshot {
  lastTickAtIso: string | null;
  lastBarKey: string | null;
  lastEodDigestDateIst: string | null;
  ticksExecuted: number;
  dailyRealizedPnlPct: number;
  dailyPnlDateIst: string | null;
  dailyEntriesCount?: number;
  dailyEntriesDateIst?: string | null;
  pendingCards: PendingApprovalCard[];
  positions: PaperAlgoPosition[];
  seenIdempotencyKeys: string[];
  auditLog: OrchestratorAuditEntry[];
  lastGateFunnel?: GateFunnelSummary | null;
}

function loadPersistedLedger(): Partial<PersistedLedgerSnapshot> {
  if (process.env.NODE_TEST_CONTEXT) return {};
  try {
    if (!fs.existsSync(LEDGER_FILE_PATH)) return {};
    return JSON.parse(fs.readFileSync(LEDGER_FILE_PATH, 'utf-8')) as Partial<PersistedLedgerSnapshot>;
  } catch {
    return {};
  }
}

function persistLedger(): void {
  if (process.env.NODE_TEST_CONTEXT) return;
  try {
    fs.mkdirSync(path.dirname(LEDGER_FILE_PATH), { recursive: true });
    const snap: PersistedLedgerSnapshot = {
      lastTickAtIso: state.lastTickAtIso,
      lastBarKey: state.lastBarKey,
      lastEodDigestDateIst: state.lastEodDigestDateIst,
      ticksExecuted: state.ticksExecuted,
      dailyRealizedPnlPct: state.dailyRealizedPnlPct,
      dailyPnlDateIst: state.dailyPnlDateIst,
      dailyEntriesCount: state.dailyEntriesCount ?? 0,
      dailyEntriesDateIst: state.dailyEntriesDateIst ?? null,
      pendingCards: state.pendingCards.slice(0, 50),
      positions: state.positions.slice(0, 500),
      seenIdempotencyKeys: state.seenIdempotencyKeys.slice(-2000),
      auditLog: state.auditLog.slice(0, 100),
    };
    fs.writeFileSync(LEDGER_FILE_PATH, JSON.stringify(snap, null, 2), 'utf-8');
  } catch {
    // Non-fatal
  }
}

type TelegramAlertSender = (text: string) => void;
let customTelegramSenderForTests: TelegramAlertSender | null = null;
let cachedFnoBanSymbols = new Set<string>();
let cachedFnoBanAsOf: string | null = null;
let cachedFnoBanReady = false;
const lastLiveTickCheckByPosId = new Map<string, number>();

function escapeTgHtml(input: string): string {
  return String(input)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function markdownToTgHtml(text: string): string {
  return escapeTgHtml(text).replace(/\*([^*]+)\*/g, '<b>$1</b>');
}

function resolveAutoPilotOwnerChatIds(): string[] {
  const fromEnv = (process.env.TELEGRAM_OWNER_CHAT_ID || '').trim();
  const fromBot = telegramBotService.getConfig().ownerChatIds ?? [];
  return Array.from(new Set([fromEnv, ...fromBot].map((s) => String(s || '').trim()).filter(Boolean)));
}

function makeShortCardId(): string {
  return Math.random().toString(36).slice(2, 10);
}

/** Test-only hook to capture outgoing Auto-Pilot Telegram alerts without network calls. */
export function setTelegramAlertSenderForTests(sender: TelegramAlertSender | null): void {
  customTelegramSenderForTests = sender;
}

/**
 * Routes Auto-Pilot alerts through telegramBotService (ownerChatIds from env/Firestore/Drive)
 * with optional inline keyboard buttons. Safe no-op when unconfigured or under unit tests.
 */
function sendAutoPilotTelegramAlert(text: string, replyMarkup?: InlineKeyboardMarkup): void {
  if (!state.config.telegramAlertsEnabled) return;
  if (customTelegramSenderForTests) {
    customTelegramSenderForTests(text);
    return;
  }
  if (process.env.NODE_TEST_CONTEXT) return;
  // Mirror into Unified In-App Alert Hub with skipTelegram: true so Telegram only sends once (with inline buttons below)
  const firstLine = text.split('\n')[0]?.replace(/[*_`]/g, '').trim() || 'Auto-Pilot Alert';
  emitAlert({
    section: 'AUTOPILOT_PRIMARY',
    severity: 'TRADE',
    title: firstLine,
    body: text.replace(/[*_`]/g, ''),
    cooldownMs: 0,
    skipTelegram: true,
  });
  const chatIds = resolveAutoPilotOwnerChatIds();
  if (chatIds.length === 0) return;
  const html = markdownToTgHtml(text);
  for (const chatId of chatIds) {
    void telegramBotService.sendHtmlMessage(chatId, html, replyMarkup).catch(() => {
      // Alert delivery failure must never disrupt trading state
    });
  }
}

export async function sendTestTelegramPing(): Promise<{
  ok: boolean;
  sentTo: number;
  ownerConfigured: boolean;
  error?: string;
}> {
  const chatIds = resolveAutoPilotOwnerChatIds();
  if (chatIds.length === 0) {
    return {
      ok: false,
      sentTo: 0,
      ownerConfigured: false,
      error: 'No owner chat ID configured. Set TELEGRAM_OWNER_CHAT_ID in .env or add an owner in Telegram Bot settings.',
    };
  }
  const clock = getIstClockNow();
  const html = [
    `✅ <b>VectorEdge Auto-Pilot Telegram Connected</b>`,
    `Mode: <b>${escapeTgHtml(state.config.mode)}</b> · Preset: <b>${escapeTgHtml(state.config.activePreset)}</b>`,
    `Time: ${escapeTgHtml(clock.dateKey)} IST · Capital: ₹${state.config.accountCapitalInr.toLocaleString('en-IN')}`,
    `<i>Entry, T1/T2/T3, Stop-Loss &amp; 15:35 IST EOD summaries will arrive here.</i>`,
  ].join('\n');
  let sentTo = 0;
  let lastErr: string | undefined;
  for (const cid of chatIds) {
    const res = await telegramBotService.sendHtmlMessage(cid, html);
    if (res.ok) sentTo++;
    else lastErr = res.error;
  }
  return sentTo > 0
    ? { ok: true, sentTo, ownerConfigured: true }
    : { ok: false, sentTo: 0, ownerConfigured: true, error: lastErr || 'Telegram send failed.' };
}

/**
 * Extracts upcoming/recent YYYY-MM-DD earnings dates by ticker from cached MarketDataset.calendars.
 */
export function extractEarningsDatesByTicker(
  calendars?: Array<{ id?: string; category?: string; ticker?: string; date?: string }>
): Map<string, string[]> {
  const map = new Map<string, string[]>();
  if (!Array.isArray(calendars)) return map;
  for (const ev of calendars) {
    if (ev.category !== 'EARNINGS') continue;
    const sym = String(ev.ticker ?? '').trim().toUpperCase();
    if (!sym) continue;
    let isoDate: string | null = null;
    const idMatch = String(ev.id ?? '').match(/(\d{4}-\d{2}-\d{2})$/);
    if (idMatch) {
      isoDate = idMatch[1];
    } else if (ev.date) {
      const parsed = Date.parse(`${ev.date} 00:00:00 UTC`);
      if (Number.isFinite(parsed)) {
        isoDate = new Date(parsed).toISOString().slice(0, 10);
      }
    }
    if (!isoDate) continue;
    const arr = map.get(sym) ?? [];
    if (!arr.includes(isoDate)) arr.push(isoDate);
    map.set(sym, arr);
  }
  return map;
}

export async function refreshFnoBanCache(forceRefresh = false): Promise<number> {
  if (process.env.NODE_TEST_CONTEXT && !forceRefresh) return cachedFnoBanSymbols.size;
  try {
    const ban = await fetchOfficialFnoBanList(forceRefresh);
    if (ban && ban.ok) {
      cachedFnoBanSymbols = new Set(ban.inBan.map((b) => String(b.symbol).trim().toUpperCase()));
      cachedFnoBanAsOf = ban.asOfDateIst ?? null;
      cachedFnoBanReady = true;
    }
  } catch {
    // Non-fatal: keep last known cache
  }
  return cachedFnoBanSymbols.size;
}

export function formatTelegramExitAlert(params: {
  event: 'T1_HIT' | 'T2_HIT' | 'T3_COMPLETE' | 'HARD_SL' | 'BE_STOP' | 'T1_LOCK' | 'MANUAL_SQUARE_OFF' | 'EXPIRY_CLOSE';
  ticker: string;
  timeframe: string;
  side: 'LONG' | 'SHORT';
  gainPct: number;
  peakGainPct: number;
  lockedBankedPct: number;
  detail: string;
}): string {
  const iconMap: Record<typeof params.event, string> = {
    T1_HIT: '🎯',
    T2_HIT: '🎯🎯',
    T3_COMPLETE: '🏆',
    HARD_SL: '🛑',
    BE_STOP: '🛡️',
    T1_LOCK: '🔒',
    MANUAL_SQUARE_OFF: '⏹️',
    EXPIRY_CLOSE: '📅',
  };
  const labelMap: Record<typeof params.event, string> = {
    T1_HIT: 'T1 HIT (PARTIAL BANKED)',
    T2_HIT: 'T2 HIT (SCALED EXIT)',
    T3_COMPLETE: 'EXIT SPLIT COMPLETE',
    HARD_SL: 'STOP-LOSS CLOSED',
    BE_STOP: 'BREAKEVEN STOP CLOSED',
    T1_LOCK: 'TRAILED T1 LOCK CLOSED',
    MANUAL_SQUARE_OFF: 'MANUAL SQUARE-OFF',
    EXPIRY_CLOSE: 'EXPIRY DAY CLOSED',
  };
  const fmt = (n: number) => `${n >= 0 ? '+' : ''}${n.toFixed(2)}%`;
  return [
    `${iconMap[params.event]} *VectorEdge ${labelMap[params.event]}*`,
    `*${params.ticker}* · ${params.timeframe.toUpperCase()} ${params.side}`,
    `P&L: ${fmt(params.gainPct)} · Peak: ${fmt(params.peakGainPct)} · Banked: ${fmt(params.lockedBankedPct)}`,
    params.detail,
  ].join('\n');
}

function getEffectiveSlPct(timeframe: string, cfg: OrchestratorConfig): number {
  const tf = timeframe.toLowerCase() as OrchestratorTimeframe;
  const val = cfg.slOverridePct[tf];
  return typeof val === 'number' && Number.isFinite(val) ? Math.max(0, val) : DEFAULT_SL_OVERRIDES['15m'];
}

function getEffectiveTargetsForTf(timeframe: string, cfg: OrchestratorConfig): [number, number, number] {
  const tf = timeframe.toLowerCase() as OrchestratorTimeframe;
  const custom = cfg.targetsOverrideByTf?.[tf];
  if (custom && custom.length === 3 && custom[0] >= 1 && custom[0] < custom[1] && custom[1] < custom[2]) {
    return [...custom] as [number, number, number];
  }
  return [...(DEFAULT_TARGET_OVERRIDES[tf] ?? getOptionTargetLadder(tf))] as [number, number, number];
}

const initialLedger = loadPersistedLedger();

const state: OrchestratorState = {
  config: loadPersistedConfig(),
  lastTickAtIso: initialLedger.lastTickAtIso ?? null,
  lastBarKey: initialLedger.lastBarKey ?? null,
  lastEodDigestDateIst: initialLedger.lastEodDigestDateIst ?? null,
  ticksExecuted: typeof initialLedger.ticksExecuted === 'number' ? initialLedger.ticksExecuted : 0,
  dailyRealizedPnlPct:
    typeof initialLedger.dailyRealizedPnlPct === 'number' ? initialLedger.dailyRealizedPnlPct : 0,
  dailyPnlDateIst: initialLedger.dailyPnlDateIst ?? null,
  pendingCards: Array.isArray(initialLedger.pendingCards) ? initialLedger.pendingCards : [],
  positions: Array.isArray(initialLedger.positions) ? initialLedger.positions : [],
  seenIdempotencyKeys: Array.isArray(initialLedger.seenIdempotencyKeys)
    ? initialLedger.seenIdempotencyKeys
    : [],
  auditLog: Array.isArray(initialLedger.auditLog) ? initialLedger.auditLog : [],
};

let seenSet = new Set<string>(state.seenIdempotencyKeys);
let barCloseTimer: ReturnType<typeof setInterval> | null = null;
let upstreamRefreshInFlight = false;
let eodMaintenanceInFlight = false;
let lastEodMaintenanceDateIst: string | null = null;

function resolveFnoUniversePool() {
  const dataset = getCachedMemoryDataset();
  const allStocks = dataset?.stocks ?? [];
  const pool =
    allStocks.length > 0
      ? allStocks.filter((s) => isNiftyFnoTicker(s.ticker))
      : getDynamicFnoTickers().map((ticker) => ({
          ticker,
          name: ticker,
          sector: 'Unknown',
          industry: 'Unknown',
          price: 0,
          changePct: 0,
          marketCapCr: 0,
        }));
  const refAll = allStocks.length > 0 ? allStocks : pool;
  return { pool, refAll };
}

async function runEodAutoMaintenance(dateKey: string): Promise<void> {
  if (eodMaintenanceInFlight) return;
  eodMaintenanceInFlight = true;
  const startedAt = Date.now();
  try {
    const { pool, refAll } = resolveFnoUniversePool();
    const tfs = ['1d', '1h', '15m'];
    const summaryLines: string[] = [];
    const activeBrokerMeta = ohlcvWarmupService.getSavedBrokerMeta();
    for (const tf of tfs) {
      const res = await replayHmLifecycleSignals({
        stocks: pool as Parameters<typeof replayHmLifecycleSignals>[0]['stocks'],
        allStocks: refAll as Parameters<typeof replayHmLifecycleSignals>[0]['allStocks'],
        universe: 'FNO_ALL',
        timeframe: tf,
        lookbackDays: tf === '1d' ? 30 : 5,
        mode: 'STATE_MACHINE',
        minStars: Math.min(state.config.minStars ?? 6, 4),
        optionSyncMode: 'OPEN_ONLY',
        forceRefreshBars: true,
        brokerMeta: activeBrokerMeta,
      });
      summaryLines.push(`${tf}: ${res.tickersScanned} syms · ${res.openCount} open / ${res.closedCount} closed`);
      console.log(`[AutoMaintenance] EOD ${tf} sync: ${res.tickersScanned} syms, ${res.openCount} open, ${res.closedCount} closed`);
    }

    // Step 2: Materialize fresh Altron ORB signals into setup_analytics.db (0 API calls)
    try {
      await runOfflineMaterialization({
        engines: ['ALTRON'],
        timeframes: ['15m', '1h', '1d'],
        symbols: pool.map((s) => s.ticker),
        sync: true,
      });
      console.log(`[AutoMaintenance] EOD Altron ORB materialized (${dateKey})`);
    } catch (matErr) {
      const msg = matErr instanceof Error ? matErr.message : String(matErr);
      console.warn('[AutoMaintenance] Altron ORB materialization warning:', msg);
      emitAlert({
        section: 'SYSTEM_HEALTH',
        severity: 'CRITICAL',
        title: `⚠️ EOD Altron ORB Materialization Failed (${dateKey})`,
        body: msg,
        dedupeKey: `eod-mat-fail:${dateKey}`,
        cooldownMs: 3600_000,
      });
    }

    const backfill = startClosedOptionBackfill({
      timeframe: 'ALL',
      maxTrades: 150,
      paceMs: 4000,
    });
    const enrich = enrichLifecycleTradesWithLocalIntel({
      stocks: refAll as Parameters<typeof enrichLifecycleTradesWithLocalIntel>[0]['stocks'],
      overwrite: false,
    });
    const elapsedSec = ((Date.now() - startedAt) / 1000).toFixed(1);
    console.log(
      `[AutoMaintenance] EOD complete in ${elapsedSec}s — backfill=${backfill.started}, enriched=${enrich.enrichedCount}`,
    );
    emitAlert({
      section: 'SYSTEM_HEALTH',
      severity: 'INFO',
      title: `🗄 EOD Auto-Maintenance Complete (${dateKey})`,
      body: `Finished in ${elapsedSec}s · ${summaryLines.join(' · ')} · Backfill: ${backfill.started ? 'Started' : 'Skipped'} · Enriched: ${enrich.enrichedCount}`,
      dedupeKey: `eod-maint:${dateKey}`,
      cooldownMs: 3600_000,
    });
  } catch (err) {
    console.warn(
      `[AutoMaintenance] EOD pipeline error (${dateKey}):`,
      err instanceof Error ? err.message : String(err),
    );
  } finally {
    eodMaintenanceInFlight = false;
  }
}

async function runUpstreamRefreshAndTick(barKey: string): Promise<void> {
  if (upstreamRefreshInFlight) return;
  upstreamRefreshInFlight = true;
  try {
    const { pool, refAll } = resolveFnoUniversePool();
    if (state.config.fnoMode === 'OPTION_BUY' || state.config.fnoMode === 'BOTH') {
      const allowedTfs = state.config.allowedTimeframes ?? ['15m'];
      const scanTfs = allowedTfs.filter((tf) => tf === '15m' || tf === '1h');
      const targetTfs = scanTfs.length > 0 ? scanTfs : ['15m'];
      const activeBrokerMeta = ohlcvWarmupService.getSavedBrokerMeta();
      for (const tf of targetTfs) {
        const res = await replayHmLifecycleSignals({
          stocks: pool as Parameters<typeof replayHmLifecycleSignals>[0]['stocks'],
          allStocks: refAll as Parameters<typeof replayHmLifecycleSignals>[0]['allStocks'],
          universe: 'FNO_ALL',
          timeframe: tf,
          lookbackDays: 3,
          mode: 'STATE_MACHINE',
          minStars: Math.min(state.config.minStars ?? 6, 4),
          optionSyncMode: 'OPEN_ONLY',
          forceRefreshBars: true,
          brokerMeta: activeBrokerMeta,
        });
        console.log(
          `[AutoPilot] Upstream ${tf} refresh (${barKey}): ${res.tickersScanned} tickers, ${res.openCount} open, ${res.closedCount} closed (rateLimited=${res.rateLimited})`,
        );
        if (res.rateLimited) {
          emitAlert({
            section: 'SYSTEM_HEALTH',
            severity: 'CRITICAL',
            title: `⚠️ Broker Rate Limit Hit (429) on ${tf} Sync`,
            body: `Upstream refresh (${barKey}) hit HTTP 429 rate limiting after ${res.tickersScanned} tickers.`,
            dedupeKey: `ratelimit:${tf}`,
            cooldownMs: 15 * 60_000,
          });
        }
      }
      // Step 2: Refresh Altron ORB setup_signals locally (0 API calls) so ORB ✓ stays fresh every 15m
      try {
        await runOfflineMaterialization({
          engines: ['ALTRON'],
          timeframes: targetTfs as NonNullable<Parameters<typeof runOfflineMaterialization>[0]>['timeframes'],
          symbols: pool.map((s) => s.ticker),
          sync: true,
        });
      } catch (matErr) {
        const msg = matErr instanceof Error ? matErr.message : String(matErr);
        console.warn('[AutoPilot] Altron ORB materialization warning:', msg);
        emitAlert({
          section: 'SYSTEM_HEALTH',
          severity: 'CRITICAL',
          title: `⚠️ Altron ORB Materialization Failed (${barKey})`,
          body: msg,
          dedupeKey: 'orb-mat-fail',
          cooldownMs: 15 * 60_000,
        });
      }

      // Step 3: Always run 0-API local enrichment so VGM, RRG, ORB confluence & conviction stay fresh
      try {
        const enriched = enrichLifecycleTradesWithLocalIntel({
          stocks: refAll as Parameters<typeof enrichLifecycleTradesWithLocalIntel>[0]['stocks'],
          overwrite: false,
        });
        if (enriched.enrichedCount > 0) {
          console.log(`[AutoPilot] Enriched ${enriched.enrichedCount} lifecycle trade(s) locally (${barKey})`);
        }
      } catch (enrichErr) {
        console.warn('[AutoPilot] Local enrich warning:', enrichErr instanceof Error ? enrichErr.message : String(enrichErr));
      }
    }
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err);
    console.warn(`[AutoPilot] Upstream bar refresh failed (${barKey}):`, errMsg);
    emitAlert({
      section: 'SYSTEM_HEALTH',
      severity: 'CRITICAL',
      title: `⚠️ Upstream 15m Sync Failed (${barKey})`,
      body: errMsg,
      dedupeKey: `sync-fail:${barKey}`,
      cooldownMs: 10 * 60_000,
    });
  } finally {
    try {
      runOrchestratorBarCloseTick();
    } finally {
      upstreamRefreshInFlight = false;
    }
  }
}

function pushAudit(entry: Omit<OrchestratorAuditEntry, 'tsIso'>): void {
  state.auditLog.unshift({ tsIso: new Date().toISOString(), ...entry });
  if (state.auditLog.length > 100) state.auditLog.length = 100;
}

export function makeSignalIdempotencyKey(params: {
  ticker: string;
  timeframe: string;
  side: string;
  strategyType: 'OPTION_BUY' | 'OPTION_SELL_SPREAD';
  entryDateIst: string;
  entryTimeIst: string;
}): string {
  return `${params.strategyType}|${params.ticker.toUpperCase()}|${params.timeframe}|${params.side}|${params.entryDateIst}|${params.entryTimeIst}`;
}

export interface GateResult {
  allowed: boolean;
  reason: string;
  btstWatch?: boolean;
}

/**
 * Pure 4-layer gate shared by unit tests and live autonomous ticks.
 */
export function evaluateCandidateGate(params: {
  ticker: string;
  timeframe: string;
  side: 'LONG' | 'SHORT';
  strategyType: 'OPTION_BUY' | 'OPTION_SELL_SPREAD';
  stars: number;
  sizingMultiplier: SizingRecommendation;
  convictionTier: string;
  entryTimeIst: string;
  idempotencyKey: string;
  killSwitchActive: boolean;
  openCount: number;
  dailyPnlPct: number;
  seenKeys: Set<string>;
  config: OrchestratorConfig;
  ignoreMarketCutoff?: boolean;
  altronConfluence?: boolean;
  regimeAligned?: boolean | null;
  isCrownJewel?: boolean;
  isCrownJewelUltra?: boolean;
  rvol?: number | null;
  vrpPct?: number | null;
  ivpPct?: number | null;
  latestDte?: number | null;
  entryDateIst?: string;
  earningsDatesIst?: string[];
  isFnoBanned?: boolean;
  optionBid?: number | null;
  optionAsk?: number | null;
  optionLtp?: number | null;
  sector?: string | null;
  openBySector?: Record<string, number>;
  dailyEntriesCount?: number;
  currentDateIst?: string;
}): GateResult {
  if (params.killSwitchActive) {
    return { allowed: false, reason: 'Blocked by Emergency Kill Switch.' };
  }
  if (params.isFnoBanned) {
    return { allowed: false, reason: `Blocked: ${params.ticker.toUpperCase()} is in NSE F&O ban (MWPL).` };
  }
  if (params.seenKeys.has(params.idempotencyKey)) {
    return { allowed: false, reason: 'Duplicate signal already processed (idempotency guard).' };
  }
  if (params.openCount >= params.config.maxOpenPositions) {
    return {
      allowed: false,
      reason: `Max open positions reached (${params.openCount}/${params.config.maxOpenPositions}).`,
    };
  }
  const stickyCap = params.config.stickyDailyEntryCap ?? 0;
  if (stickyCap > 0 && (params.dailyEntriesCount ?? 0) >= stickyCap) {
    return {
      allowed: false,
      reason: `Sticky daily entry cap reached (${params.dailyEntriesCount}/${stickyCap} — resets next IST day, survives ledger reset).`,
    };
  }
  const secCap = params.config.maxPositionsPerSector ?? 0;
  const secKey = params.sector ? params.sector.trim().toUpperCase() : '';
  if (secCap > 0 && secKey && (params.openBySector?.[secKey] ?? 0) >= secCap) {
    return {
      allowed: false,
      reason: `Sector concentration cap hit (${params.sector}: ${params.openBySector?.[secKey]}/${secCap}).`,
    };
  }
  if (params.dailyPnlPct <= -Math.abs(params.config.maxDailyLossPct)) {
    return {
      allowed: false,
      reason: `Max daily loss limit hit (${params.dailyPnlPct.toFixed(2)}% <= -${params.config.maxDailyLossPct}%).`,
    };
  }
  if (params.config.blockEarningsWindow && params.entryDateIst && params.earningsDatesIst?.length) {
    const eb = evaluateEarningsBlackout({
      ticker: params.ticker,
      dateIst: params.entryDateIst,
      earningsDatesIst: params.earningsDatesIst,
      windowDays: 2,
    });
    if (eb.blocked) {
      return { allowed: false, reason: eb.reason };
    }
  }
  if (params.optionBid != null && params.optionAsk != null) {
    const liq = evaluateOptionSpreadLiquidity({
      bid: params.optionBid,
      ask: params.optionAsk,
      ltp: params.optionLtp,
      maxSpreadPct: params.config.maxSpreadPct,
    });
    if (!liq.allowed) {
      return { allowed: false, reason: liq.reason };
    }
  }

  if (params.strategyType === 'OPTION_BUY') {
    if (
      params.config.requireSameDayEntry &&
      params.currentDateIst &&
      params.entryDateIst &&
      params.entryDateIst !== params.currentDateIst
    ) {
      return {
        allowed: false,
        reason: `Stale signal date (${params.entryDateIst} != ${params.currentDateIst} IST).`,
      };
    }
    const minBuyerDte = params.config.minBuyerDte ?? 0;
    if (
      minBuyerDte > 0 &&
      params.latestDte !== null &&
      params.latestDte !== undefined &&
      params.latestDte < minBuyerDte
    ) {
      return {
        allowed: false,
        reason: `Buyer DTE too low (${params.latestDte} DTE < ${minBuyerDte} minBuyerDte).`,
      };
    }
    const tf = params.timeframe.toLowerCase() as OrchestratorTimeframe;
    if (!params.config.allowedTimeframes.includes(tf)) {
      return {
        allowed: false,
        reason: `Timeframe ${tf.toUpperCase()} not in allowed list (${params.config.allowedTimeframes.join(', ').toUpperCase()}).`,
      };
    }
    if (params.config.sideFilter !== 'BOTH' && params.side !== params.config.sideFilter) {
      return {
        allowed: false,
        reason: `Side ${params.side} filtered out (sideFilter: ${params.config.sideFilter}).`,
      };
    }
    if (params.stars < params.config.minStars) {
      return {
        allowed: false,
        reason: `Rating ${params.stars}★ below minimum ${params.config.minStars}★.`,
      };
    }
    if (params.config.requireOrbConfluence && !params.altronConfluence) {
      return {
        allowed: false,
        reason: 'ORB ✓ confluence required by active rules.',
      };
    }
    if (params.config.requireRegimeAligned && params.regimeAligned === false) {
      return {
        allowed: false,
        reason: 'Counter-regime setup blocked (requireRegimeAligned).',
      };
    }
    if (params.config.requireCrownJewel) {
      const cjOk =
        params.config.crownJewelMode === 'ULTRA_STRICT'
          ? params.isCrownJewelUltra === true
          : params.isCrownJewel === true;
      if (!cjOk) {
        return {
          allowed: false,
          reason: `Did not qualify for A+++ Crown Jewel (${params.config.crownJewelMode ?? 'BALANCED'}).`,
        };
      }
    }
    if (
      params.config.minRvol > 0 &&
      params.rvol !== null &&
      params.rvol !== undefined &&
      params.rvol < params.config.minRvol
    ) {
      return {
        allowed: false,
        reason: `RVOL ${params.rvol.toFixed(1)}× < ${params.config.minRvol.toFixed(1)}× minimum.`,
      };
    }
    if (
      params.config.maxBuyerVrpPct < 50 &&
      params.vrpPct !== null &&
      params.vrpPct !== undefined &&
      params.vrpPct > params.config.maxBuyerVrpPct
    ) {
      return {
        allowed: false,
        reason: `Option IV overpriced (VRP +${params.vrpPct.toFixed(1)}% > +${params.config.maxBuyerVrpPct}% max).`,
      };
    }
    if (params.convictionTier === 'CONFLICT' || params.sizingMultiplier === 'SKIP') {
      return { allowed: false, reason: 'Counter-trend CONFLICT setup — auto-skipped.' };
    }
    if (!params.config.allowedSizes.includes(params.sizingMultiplier)) {
      return {
        allowed: false,
        reason: `Sizing ${params.sizingMultiplier} not in allowed list (${params.config.allowedSizes.join(', ')}).`,
      };
    }
    if (!params.ignoreMarketCutoff && !isBeforeCutoff(params.entryTimeIst, params.config.cutoff)) {
      const btst = isBtstWatchCandidate({ timeIst: params.entryTimeIst, stars: params.stars, minStars: 6 });
      return {
        allowed: false,
        btstWatch: btst,
        reason: btst
          ? `After ${params.config.cutoff} IST cutoff — promoted to BTST Watch (no intraday auto-entry).`
          : `After ${params.config.cutoff} IST cutoff — low intraday runway.`,
      };
    }
  } else {
    // OPTION_SELL_SPREAD (Theta Desk unbiased VRP rules)
    if (
      params.latestDte !== null &&
      params.latestDte !== undefined &&
      params.latestDte < params.config.minDte
    ) {
      return {
        allowed: false,
        reason: `DTE too low (${params.latestDte} DTE < ${params.config.minDte} min).`,
      };
    }
    if (
      params.vrpPct === null ||
      params.vrpPct === undefined ||
      params.vrpPct < params.config.minVrpPct
    ) {
      return {
        allowed: false,
        reason: `VRP ${params.vrpPct != null ? `${params.vrpPct.toFixed(1)}%` : 'N/A'} < +${params.config.minVrpPct}% threshold.`,
      };
    }
    if (
      params.config.minIvpPct > 0 &&
      (params.ivpPct === null || params.ivpPct === undefined || params.ivpPct < params.config.minIvpPct)
    ) {
      return {
        allowed: false,
        reason: `IVP ${params.ivpPct != null ? `${params.ivpPct.toFixed(0)}%` : 'N/A'} < ${params.config.minIvpPct}% threshold.`,
      };
    }
  }

  return { allowed: true, reason: 'Passed all 4 alpha & risk gates.' };
}

function buildTelegramCardText(card: Omit<PendingApprovalCard, 'telegramText'>): string {
  const crownTag = card.isCrownJewelUltra ? 'A+++ ULTRA' : card.isCrownJewel ? 'A+++' : null;
  const header =
    card.strategyType === 'OPTION_BUY'
      ? crownTag
        ? `👑 *VectorEdge ${crownTag} CROWN JEWEL (${card.sizingMultiplier})*`
        : `⚡ *VectorEdge AUTO-BUY (${card.sizingMultiplier})*`
      : `🛡️ *VectorEdge CREDIT SPREAD (VRP)*`;
  const lines = [
    header,
    `*${card.ticker}* · ${card.timeframe.toUpperCase()} ${card.side} · ${card.stars}★`,
    `Score: ${card.intelScore} · Time: ${card.entryDateIst} ${card.entryTimeIst} IST`,
  ];
  if (card.stage || card.prior3dOiChgPct != null) {
    lines.push(
      `Stage: ${card.stage ?? '—'} · 3d OI: ${card.prior3dOiChgPct != null ? `${card.prior3dOiChgPct > 0 ? '+' : ''}${card.prior3dOiChgPct.toFixed(1)}%` : '—'}`
    );
  }
  lines.push(
    `Initial SL: ${card.strategyType === 'OPTION_BUY' ? `-${card.initialSlPct}%` : `+${card.initialSlPct}% (spread wing hedged)`}`,
    `Targets: +${card.targetsPct.join('% / +')}%`,
    `Reason: ${card.reason}`
  );
  return lines.join('\n');
}

function enrichOrchestratorPosition(p: PaperAlgoPosition): PaperAlgoPosition {
  const parsed = parseContractKey(p.contractKey);
  const optionType = p.optionType ?? parsed.optionType;
  const strike = p.strike ?? parsed.strike;
  const expiryDateIst = p.expiryDateIst ?? parsed.expiryDateIst;
  const contractLabel =
    p.contractLabel ??
    (strike !== null && optionType ? `${p.ticker} ${strike} ${optionType}` : parsed.shortLabel ? `${p.ticker} ${parsed.shortLabel}` : null);
  const closedParts = p.status === 'CLOSED' && p.closedAtIso ? formatIstParts(p.closedAtIso) : null;
  const exitDateIst = p.exitDateIst ?? closedParts?.dateIst ?? null;
  const exitTimeIst = p.exitTimeIst ?? closedParts?.timeIst ?? null;
  const calc = computeTradeMarginAndPnl({
    strategyType: p.strategyType,
    entryOptionPrice: p.entryOptionPrice,
    qty: p.suggestedUnits ?? 0,
    gainPct: p.currentGainPct,
    strike,
    priceKind: 'OPTION',
  });
  const marginRequiredInr = p.marginRequiredInr ?? calc.marginRequiredInr;
  const pnlInr = p.status === 'CLOSED' ? (p.realizedPnlInr ?? p.pnlInr ?? calc.pnlInr) : (calc.pnlInr ?? p.pnlInr ?? null);
  return {
    ...p,
    optionType,
    strike,
    expiryDateIst,
    contractLabel,
    exitDateIst,
    exitTimeIst,
    marginRequiredInr,
    pnlInr,
    realizedPnlInr: p.status === 'CLOSED' ? (p.realizedPnlInr ?? pnlInr) : null,
  };
}

function stampOrchestratorClose(p: PaperAlgoPosition, exitReason: string, exitPriceOverride?: number | null): void {
  const nowIso = new Date().toISOString();
  const ist = formatIstParts(nowIso);
  p.status = 'CLOSED';
  p.exitReason = exitReason;
  p.closedAtIso = nowIso;
  p.exitDateIst = ist?.dateIst ?? p.entryDateIst;
  p.exitTimeIst = ist?.timeIst ?? null;
  const finalExitPx =
    exitPriceOverride !== null && exitPriceOverride !== undefined && exitPriceOverride > 0
      ? Number(exitPriceOverride.toFixed(2))
      : p.currentOptionPrice > 0
        ? Number(p.currentOptionPrice.toFixed(2))
        : Number(p.entryOptionPrice.toFixed(2));
  p.exitOptionPrice = finalExitPx;
  p.currentOptionPrice = finalExitPx;
  const parsed = parseContractKey(p.contractKey);
  const calc = computeTradeMarginAndPnl({
    strategyType: p.strategyType,
    entryOptionPrice: p.entryOptionPrice,
    qty: p.suggestedUnits ?? 0,
    gainPct: p.currentGainPct,
    strike: p.strike ?? parsed.strike,
    priceKind: 'OPTION',
  });
  p.marginRequiredInr = calc.marginRequiredInr;
  p.pnlInr = calc.pnlInr;
  p.realizedPnlInr = calc.pnlInr;
}

function openPaperPosition(card: PendingApprovalCard, entryPriceOverride?: number): PaperAlgoPosition {
  const entryPx =
    entryPriceOverride && entryPriceOverride > 0
      ? entryPriceOverride
      : card.entryOptionPrice && card.entryOptionPrice > 0
      ? card.entryOptionPrice
      : 100;
  const riskPlan = computeFixedRiskRupeePlan({
    capitalInr: state.config.accountCapitalInr,
    riskPerTradePct: state.config.riskPerTradePct,
    entryOptionPrice: entryPx,
    slPct: card.initialSlPct,
  });
  const parsed = parseContractKey(card.contractKey);
  const sizingMode = state.config.sizingMode ?? 'LOT_MULTIPLE';
  const lotMult = state.config.lotMultiplier ?? 1;
  const lotSize = resolveCachedFnoLotSize(card.ticker);
  const { totalLots } = computeDiscreteLotTranches(state.config.exitSplitPreset, lotMult);
  const qty =
    sizingMode === 'LOT_MULTIPLE' && lotSize && lotSize > 0
      ? totalLots * lotSize
      : (card.suggestedUnits ?? riskPlan.suggestedUnits);
  const lots = lotSize && lotSize > 0 ? Math.max(1, Math.round(qty / lotSize)) : totalLots;
  const calc = computeTradeMarginAndPnl({
    strategyType: card.strategyType,
    entryOptionPrice: entryPx,
    qty,
    gainPct: 0,
    strike: parsed.strike,
    priceKind: 'OPTION',
  });
  const pos: PaperAlgoPosition = {
    id: `pa_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    idempotencyKey: card.idempotencyKey,
    ticker: card.ticker,
    sector: card.sector,
    timeframe: card.timeframe,
    strategyType: card.strategyType,
    side: card.side,
    sizingMultiplier: card.sizingMultiplier,
    entryDateIst: card.entryDateIst,
    entryTimeIst: card.entryTimeIst,
    entryOptionPrice: Number(entryPx.toFixed(2)),
    currentOptionPrice: Number(entryPx.toFixed(2)),
    peakGainPct: 0,
    currentGainPct: 0,
    initialSlPct: card.initialSlPct,
    activeSlPct:
      card.initialSlPct <= 0
        ? -999
        : card.strategyType === 'OPTION_BUY'
          ? -card.initialSlPct
          : card.initialSlPct,
    targetsPct: card.targetsPct,
    t1Hit: false,
    t2Hit: false,
    t3Hit: false,
    qtyRemainingPct: 100,
    lockedBankedPct: 0,
    trailStage: 'INITIAL',
    status: 'OPEN',
    exitReason: null,
    contractKey: card.contractKey ?? null,
    optionType: parsed.optionType,
    strike: parsed.strike,
    contractLabel:
      parsed.strike !== null && parsed.optionType ? `${card.ticker} ${parsed.strike} ${parsed.optionType}` : null,
    expiryDateIst: card.expiryDateIst ?? parsed.expiryDateIst ?? null,
    exitOptionPrice: null,
    exitDateIst: null,
    exitTimeIst: null,
    marginRequiredInr: calc.marginRequiredInr,
    pnlInr: 0,
    realizedPnlInr: null,
    lotSize: lotSize ?? null,
    lots,
    trancheLegs: [],
    entryIvPct: card.entryIvPct ?? null,
    regimeTag: card.regimeTag ?? 'UNKNOWN',
    maxRiskInr: card.maxRiskInr ?? riskPlan.maxRiskInr,
    suggestedUnits: qty,
    openedAtIso: new Date().toISOString(),
    closedAtIso: null,
  };
  state.positions.unshift(pos);
  persistLedger();
  return pos;
}

/**
 * Pure multi-regime track-record calculator used by Graduation Meter & unit tests.
 */
export function computeTrackRecordSummary(positions: PaperAlgoPosition[]): TrackRecordSummary {
  const closed = [...positions]
    .filter((p) => p.status === 'CLOSED')
    .sort((a, b) => String(a.closedAtIso ?? a.openedAtIso).localeCompare(String(b.closedAtIso ?? b.openedAtIso)));
  const daySet = new Set(positions.map((p) => p.entryDateIst).filter(Boolean));
  const wins = closed.filter((p) => p.currentGainPct > 0);
  const gw = wins.reduce((a, p) => a + p.currentGainPct, 0);
  const gl = closed.filter((p) => p.currentGainPct < 0).reduce((a, p) => a + Math.abs(p.currentGainPct), 0);
  const pf = gl > 0 ? Number((gw / gl).toFixed(2)) : gw > 0 ? 99.9 : 0;

  let eq = 0;
  let peakEq = 0;
  let maxDd = 0;
  let curStreak = 0;
  let maxStreak = 0;
  for (const p of closed) {
    eq += p.currentGainPct;
    if (eq > peakEq) peakEq = eq;
    const dd = peakEq - eq;
    if (dd > maxDd) maxDd = dd;
    if (p.currentGainPct < 0) {
      curStreak++;
      if (curStreak > maxStreak) maxStreak = curStreak;
    } else {
      curStreak = 0;
    }
  }

  const regimeKeys: Array<'BULLISH' | 'BEARISH' | 'NEUTRAL'> = ['BULLISH', 'BEARISH', 'NEUTRAL'];
  const byRegime = {} as Record<'BULLISH' | 'BEARISH' | 'NEUTRAL', RegimeTrackStats>;
  let regimesProven = 0;
  for (const rk of regimeKeys) {
    const list = closed.filter((p) => p.regimeTag === rk);
    const n = list.length;
    const rgw = list.filter((p) => p.currentGainPct > 0).reduce((a, p) => a + p.currentGainPct, 0);
    const rgl = list.filter((p) => p.currentGainPct < 0).reduce((a, p) => a + Math.abs(p.currentGainPct), 0);
    const rpf = rgl > 0 ? Number((rgw / rgl).toFixed(2)) : rgw > 0 ? 99.9 : 0;
    if (n >= 5 && rpf > 1.2) regimesProven++;
    byRegime[rk] = {
      trades: n,
      winRatePct: n > 0 ? Number(((list.filter((p) => p.currentGainPct > 0).length / n) * 100).toFixed(1)) : 0,
      profitFactor: rpf,
      avgNetPct: n > 0 ? Number((list.reduce((a, p) => a + p.currentGainPct, 0) / n).toFixed(2)) : 0,
    };
  }

  const tradingDaysLogged = daySet.size;
  const graduationStatus =
    tradingDaysLogged >= 30 && pf > 1.5 && regimesProven >= 2
      ? 'READY_FOR_SMALL_LIVE'
      : 'COLLECTING_DATA';

  return {
    tradingDaysLogged,
    closedTrades: closed.length,
    winRatePct: closed.length > 0 ? Number(((wins.length / closed.length) * 100).toFixed(1)) : 0,
    profitFactor: pf,
    maxDrawdownPct: Number(maxDd.toFixed(2)),
    longestLosingStreak: maxStreak,
    netTotalPnlPct: Number(eq.toFixed(2)),
    regimesProven,
    graduationStatus,
    byRegime,
  };
}

/**
 * Pure helper to compute scaled T1/T2/T3 target exit state for a given split preset.
 * Shared by monitorOpenPositionsFromDesk() and unit tests.
 */
export function computeScaledExitSnapshot(params: {
  targetsPct: [number, number, number];
  peakGainPct: number;
  splitPreset: ExitSplitPreset;
  beAfterT1: boolean;
  lockT1AfterT2: boolean;
  initialSlPct: number;
  beBufferPct?: number;
  roundTripCostPct: number;
}): {
  t1Hit: boolean;
  t2Hit: boolean;
  t3Hit: boolean;
  qtyRemainingPct: number;
  lockedBankedPct: number;
  activeSlPct: number;
  trailStage: 'INITIAL' | 'BE_LOCKED' | 'T1_LOCKED' | 'T3_COMPLETE';
  closedAtTarget: boolean;
  blendedNetPct: number | null;
} {
  const res = computeQuantExitSnapshot({
    targetsPct: params.targetsPct,
    peakGainPct: params.peakGainPct,
    exitMode: params.splitPreset,
    beAfterT1: params.beAfterT1,
    lockT1AfterT2: params.lockT1AfterT2,
    initialSlPct: params.initialSlPct,
    beBufferPct: params.beBufferPct,
    roundTripCostPct: params.roundTripCostPct,
  });
  return {
    t1Hit: res.t1Hit,
    t2Hit: res.t2Hit,
    t3Hit: res.t3Hit,
    qtyRemainingPct: res.qtyRemainingPct,
    lockedBankedPct: res.lockedBankedPct,
    activeSlPct: Number.isFinite(res.activeSlPct) ? res.activeSlPct : -999,
    trailStage: res.trailStage,
    closedAtTarget: res.closedAtTarget,
    blendedNetPct: res.blendedNetPct,
  };
}

function applyScaledPositionMark(
  p: PaperAlgoPosition,
  grossGainPct: number,
  markPrice?: number | null,
  peakOverridePct?: number | null
): { closed: boolean; transitioned: boolean } {
  const cleanGross = Number(grossGainPct.toFixed(2));
  p.currentGainPct = Number((cleanGross - state.config.roundTripCostPct).toFixed(2));
  if (markPrice !== null && markPrice !== undefined && markPrice > 0) {
    p.currentOptionPrice = Number(markPrice.toFixed(2));
  }
  const liveCalc = computeTradeMarginAndPnl({
    strategyType: p.strategyType,
    entryOptionPrice: p.entryOptionPrice,
    qty: p.suggestedUnits ?? 0,
    gainPct: p.currentGainPct,
    strike: p.strike ?? parseContractKey(p.contractKey).strike,
    priceKind: 'OPTION',
  });
  p.marginRequiredInr = liveCalc.marginRequiredInr;
  p.pnlInr = liveCalc.pnlInr;
  const peakCandidate = Math.max(peakOverridePct ?? -Infinity, cleanGross);
  if (Number.isFinite(peakCandidate) && peakCandidate > p.peakGainPct) {
    p.peakGainPct = Number(peakCandidate.toFixed(2));
  }

  const prevT1 = p.t1Hit;
  const prevT2 = p.t2Hit;
  let transitioned = false;
  const snap = computeScaledExitSnapshot({
    targetsPct: p.targetsPct,
    peakGainPct: p.peakGainPct,
    splitPreset: state.config.exitSplitPreset,
    beAfterT1: state.config.beAfterT1,
    lockT1AfterT2: state.config.lockT1AfterT2,
    initialSlPct: p.initialSlPct,
    beBufferPct: state.config.beBufferPct ?? 0,
    roundTripCostPct: state.config.roundTripCostPct,
  });

  p.t1Hit = snap.t1Hit;
  p.t2Hit = snap.t2Hit;
  p.t3Hit = snap.t3Hit;
  p.qtyRemainingPct = snap.qtyRemainingPct;
  p.lockedBankedPct = snap.lockedBankedPct;
  p.activeSlPct = snap.activeSlPct;
  p.trailStage = snap.trailStage;

  const [t1, t2] = p.targetsPct;
  if (snap.closedAtTarget && snap.blendedNetPct !== null) {
    p.currentGainPct = snap.blendedNetPct;
    stampOrchestratorClose(p, 'T3_COMPLETE', p.currentOptionPrice);
    state.dailyRealizedPnlPct = Number((state.dailyRealizedPnlPct + p.currentGainPct).toFixed(2));
    const detail = `Exit split (${state.config.exitSplitPreset}) complete — blended ${p.currentGainPct > 0 ? '+' : ''}${p.currentGainPct.toFixed(2)}%.`;
    pushAudit({
      ticker: p.ticker,
      timeframe: p.timeframe,
      strategyType: p.strategyType,
      action: 'TRAILED',
      reason: detail,
    });
    sendAutoPilotTelegramAlert(
      formatTelegramExitAlert({
        event: 'T3_COMPLETE',
        ticker: p.ticker,
        timeframe: p.timeframe,
        side: p.side,
        gainPct: p.currentGainPct,
        peakGainPct: p.peakGainPct,
        lockedBankedPct: p.lockedBankedPct,
        detail,
      })
    );
    return { closed: true, transitioned: true };
  }

  if (!prevT1 && p.t1Hit) {
    transitioned = true;
    const detail = `T1 (+${t1}%) hit — banked +${p.lockedBankedPct.toFixed(1)}%${state.config.beAfterT1 ? ', SL -> BE (0%)' : ''}.`;
    pushAudit({
      ticker: p.ticker,
      timeframe: p.timeframe,
      strategyType: p.strategyType,
      action: 'TRAILED',
      reason: detail,
    });
    sendAutoPilotTelegramAlert(
      formatTelegramExitAlert({
        event: 'T1_HIT',
        ticker: p.ticker,
        timeframe: p.timeframe,
        side: p.side,
        gainPct: p.currentGainPct,
        peakGainPct: p.peakGainPct,
        lockedBankedPct: p.lockedBankedPct,
        detail,
      })
    );
  }
  if (!prevT2 && p.t2Hit) {
    transitioned = true;
    const detail = `T2 (+${t2}%) hit — banked +${p.lockedBankedPct.toFixed(1)}%${state.config.lockT1AfterT2 ? `, SL -> T1 (+${t1}%)` : ''}.`;
    pushAudit({
      ticker: p.ticker,
      timeframe: p.timeframe,
      strategyType: p.strategyType,
      action: 'TRAILED',
      reason: detail,
    });
    sendAutoPilotTelegramAlert(
      formatTelegramExitAlert({
        event: 'T2_HIT',
        ticker: p.ticker,
        timeframe: p.timeframe,
        side: p.side,
        gainPct: p.currentGainPct,
        peakGainPct: p.peakGainPct,
        lockedBankedPct: p.lockedBankedPct,
        detail,
      })
    );
  }

  if ((p.initialSlPct > 0 || p.t1Hit || p.t2Hit) && cleanGross <= p.activeSlPct) {
    const remFrac = p.qtyRemainingPct / 100;
    const blendedNet = Number(
      (p.lockedBankedPct + p.activeSlPct * remFrac - state.config.roundTripCostPct).toFixed(2)
    );
    const exitEvent =
      p.trailStage === 'INITIAL' ? 'HARD_SL' : p.trailStage === 'BE_LOCKED' ? 'BE_STOP' : 'T1_LOCK';
    p.currentGainPct = blendedNet;
    p.qtyRemainingPct = 0;
    stampOrchestratorClose(p, exitEvent, p.currentOptionPrice);
    state.dailyRealizedPnlPct = Number((state.dailyRealizedPnlPct + blendedNet).toFixed(2));
    const detail = `${exitEvent} hit (gross ${cleanGross >= 0 ? '+' : ''}${cleanGross.toFixed(2)}% <= ${p.activeSlPct >= 0 ? '+' : ''}${p.activeSlPct}%) — blended net ${blendedNet >= 0 ? '+' : ''}${blendedNet.toFixed(2)}%.`;
    pushAudit({
      ticker: p.ticker,
      timeframe: p.timeframe,
      strategyType: p.strategyType,
      action: 'SQUARED_OFF',
      reason: detail,
    });
    sendAutoPilotTelegramAlert(
      formatTelegramExitAlert({
        event: exitEvent,
        ticker: p.ticker,
        timeframe: p.timeframe,
        side: p.side,
        gainPct: blendedNet,
        peakGainPct: p.peakGainPct,
        lockedBankedPct: p.lockedBankedPct,
        detail,
      })
    );
    return { closed: true, transitioned: true };
  }
  return { closed: false, transitioned };
}

/**
 * Updates live gains & enforces configured T1/T2/T3 exit split and SL trailing rules.
 * Also dispatches Telegram alerts on T1, T2, T3_COMPLETE, HARD_SL, BE_STOP, and T1_LOCK transitions.
 */
export function monitorOpenPositionsFromDesk(deskSetups: ApexDeskSetup[]): void {
  const byTickerTf = new Map<string, ApexDeskSetup>();
  for (const s of deskSetups) {
    byTickerTf.set(`${s.ticker.toUpperCase()}|${s.timeframe}`, s);
  }

  for (const p of state.positions) {
    if (p.status !== 'OPEN' || p.strategyType !== 'OPTION_BUY') continue;
    const match = byTickerTf.get(`${p.ticker.toUpperCase()}|${p.timeframe}`);
    if (!match || match.optionCurrentGainPct === null) continue;
    if (!p.contractKey && match.contractKey) p.contractKey = match.contractKey;
    if (!p.expiryDateIst && match.expiryDateIst) p.expiryDateIst = match.expiryDateIst;
    applyScaledPositionMark(p, match.optionCurrentGainPct, match.currentOptionPrice, match.peakOptionGainPct);
  }
}

/**
 * Marks open OPTION_SELL_SPREAD paper positions using IV decay vs entryIvPct and closes on
 * EXPIRY_CLOSE, T1/T2/T3 profit targets, or +shortSlPct IV spike stop-loss.
 */
export function monitorOpenShortSpreads(ivRows: IvScannerRow[], todayIst: string): number {
  const byTicker = new Map<string, IvScannerRow>();
  for (const r of ivRows) byTicker.set(r.ticker.toUpperCase(), r);
  let closedCount = 0;

  for (const p of state.positions) {
    if (p.status !== 'OPEN' || p.strategyType !== 'OPTION_SELL_SPREAD') continue;
    const row = byTicker.get(p.ticker.toUpperCase());

    if (p.expiryDateIst && todayIst >= p.expiryDateIst) {
      p.qtyRemainingPct = 0;
      stampOrchestratorClose(p, 'EXPIRY_CLOSE', p.currentOptionPrice);
      state.dailyRealizedPnlPct = Number((state.dailyRealizedPnlPct + p.currentGainPct).toFixed(2));
      closedCount++;
      const detail = `Expiry ${p.expiryDateIst} reached — closed credit spread at ${p.currentGainPct >= 0 ? '+' : ''}${p.currentGainPct.toFixed(2)}%.`;
      pushAudit({
        ticker: p.ticker,
        timeframe: p.timeframe,
        strategyType: 'OPTION_SELL_SPREAD',
        action: 'SQUARED_OFF',
        reason: detail,
      });
      sendAutoPilotTelegramAlert(
        formatTelegramExitAlert({
          event: 'EXPIRY_CLOSE',
          ticker: p.ticker,
          timeframe: p.timeframe,
          side: p.side,
          gainPct: p.currentGainPct,
          peakGainPct: p.peakGainPct,
          lockedBankedPct: p.lockedBankedPct,
          detail,
        })
      );
      continue;
    }

    if (!row || !p.entryIvPct || p.entryIvPct <= 0 || row.currentIvPct <= 0) continue;
    // Credit spread gain proxy: % drop in ATM IV since entry (IV spike -> negative gain)
    const decayGrossPct = ((p.entryIvPct - row.currentIvPct) / p.entryIvPct) * 100;
    const outcome = applyScaledPositionMark(p, decayGrossPct, null, null);
    if (outcome.closed) closedCount++;
  }
  return closedCount;
}

/**
 * Priority 2: Intra-bar real-time WS option-tick trigger (throttled 2s per position, 0 REST calls).
 * Matches open OPTION_BUY positions by canonical contractKey (TICKER|TYPE|STRIKE|EXPIRY).
 */
export function handleLiveOptionTick(
  contractKey: string,
  ltp: number,
  opts?: { bypassMarketHours?: boolean; nowMs?: number }
): { matched: number; updated: number; closed: number } {
  const cleanKey = String(contractKey ?? '').trim().toUpperCase();
  if (!cleanKey || !Number.isFinite(ltp) || ltp <= 0) {
    return { matched: 0, updated: 0, closed: 0 };
  }
  const nowMs = opts?.nowMs ?? Date.now();
  if (!opts?.bypassMarketHours && !getIstClockNow(nowMs).isTradingWindowOpen) {
    return { matched: 0, updated: 0, closed: 0 };
  }

  let matched = 0;
  let updated = 0;
  let closed = 0;
  for (const p of state.positions) {
    if (p.status !== 'OPEN' || p.strategyType !== 'OPTION_BUY') continue;
    if (!p.contractKey || p.contractKey.toUpperCase() !== cleanKey) continue;
    if (!p.entryOptionPrice || p.entryOptionPrice <= 0) continue;
    matched++;

    const lastMs = lastLiveTickCheckByPosId.get(p.id) ?? 0;
    if (nowMs - lastMs < 2_000) continue;
    lastLiveTickCheckByPosId.set(p.id, nowMs);

    const grossGainPct = ((ltp - p.entryOptionPrice) / p.entryOptionPrice) * 100;
    const outcome = applyScaledPositionMark(p, grossGainPct, ltp, null);
    updated++;
    if (outcome.closed) closed++;
    if (outcome.closed || outcome.transitioned) {
      persistLedger();
    }
  }
  return { matched, updated, closed };
}

/** Test-only helper to seed or clear in-memory paper positions deterministically. */
export function seedPaperPositionForTests(card: PendingApprovalCard, entryPriceOverride?: number): PaperAlgoPosition {
  return openPaperPosition(card, entryPriceOverride);
}

/**
 * Resets daily realized P&L automatically when the IST trading date rolls over.
 */
export function ensureDailyPnlIstDate(currentDateIst: string): boolean {
  let reset = false;
  if (state.dailyPnlDateIst !== currentDateIst) {
    state.dailyPnlDateIst = currentDateIst;
    state.dailyRealizedPnlPct = 0;
    reset = true;
  }
  if (state.dailyEntriesDateIst !== currentDateIst) {
    state.dailyEntriesDateIst = currentDateIst;
    state.dailyEntriesCount = 0;
    reset = true;
  }
  return reset;
}

export function runOrchestratorBarCloseTick(opts?: {
  manualDryRun?: boolean;
  ignoreMarketCutoff?: boolean;
}): {
  ok: true;
  mode: OrchestratorMode;
  fnoMode: FnoExecutionMode;
  evaluated: number;
  executedPaper: number;
  queuedSemiAuto: number;
  blocked: number;
  status: ReturnType<typeof getOrchestratorStatus>;
} {
  const clock = getIstClockNow();
  ensureDailyPnlIstDate(clock.dateKey);
  const istNow = new Date(Date.now() + 5.5 * 3600_000);
  state.lastTickAtIso = new Date().toISOString();
  state.lastBarKey = `${clock.dateKey} ${istNow.toISOString().slice(11, 16)} IST`;
  state.ticksExecuted++;

  const riskCfg = getAlgoRiskConfig();
  const earningsByTicker = extractEarningsDatesByTicker(getCachedMemoryDataset()?.calendars);
  if (!cachedFnoBanReady && !process.env.NODE_TEST_CONTEXT) {
    void refreshFnoBanCache();
  }
  // Monitor open paper positions against ALL trades (OPEN + CLOSED) so closed underlying setups don't freeze OPEN forever
  const allDesk = getApexDeskSnapshot({ status: 'ALL', limit: 1000 });
  // Always fetch fresh open 15m setups explicitly so historical rankScore rows never starve today's intraday entries
  const open15mDesk = getApexDeskSnapshot({ status: 'OPEN', timeframe: '15m', limit: 400 });
  const mergedForSleeve = new Map<string, ApexDeskSetup>();
  for (const s of open15mDesk.setups) mergedForSleeve.set(s.id, s);
  for (const s of allDesk.setups) {
    if (!mergedForSleeve.has(s.id)) mergedForSleeve.set(s.id, s);
  }
  const sleeveSetups = Array.from(mergedForSleeve.values());
  monitorOpenPositionsFromDesk(sleeveSetups);
  // Independent parallel sleeve: pure 15m ORB 5★+ (0 extra API calls)
  try {
    runOrb15mSleeveTick(sleeveSetups);
  } catch (err) {
    console.warn('[ORB-15M-5★] Sleeve tick warning:', err instanceof Error ? err.message : String(err));
  }
  const allIvScan = scanIvAndVrp({ minObs: 5 });
  monitorOpenShortSpreads(allIvScan.rows, clock.dateKey);
  // Build candidate slice per allowed timeframe so stale 1d/1h rows never crowd out fresh 15m setups
  const allowedTfsForDesk = state.config.allowedTimeframes ?? ['15m'];
  const deskById = new Map<string, ApexDeskSetup>();
  let deskSummary = allDesk.summary;
  for (let i = 0; i < allowedTfsForDesk.length; i += 1) {
    const snap = getApexDeskSnapshot({ status: 'OPEN', timeframe: allowedTfsForDesk[i], limit: 400 });
    if (i === 0) deskSummary = snap.summary;
    for (const s of snap.setups) deskById.set(s.id, s);
  }
  if (deskById.size === 0) {
    const fallbackDesk = getApexDeskSnapshot({ status: 'OPEN', limit: 300 });
    deskSummary = fallbackDesk.summary;
    for (const s of fallbackDesk.setups) deskById.set(s.id, s);
  }
  const desk = { summary: deskSummary, setups: Array.from(deskById.values()) };

  let evaluated = 0;
  let executedPaper = 0;
  let queuedSemiAuto = 0;
  let blocked = 0;
  let sameDayBlockedLogged = 0;
  let staleBlockedLogged = 0;
  const blockCounts = new Map<string, number>();
  const funnel: GateFunnelSummary = {
    dateIst: clock.dateKey,
    totalEvaluated: 0,
    sameDayCount: 0,
    orbCount: 0,
    regimeAlignedCount: 0,
    sizeMatchedCount: 0,
    vrpReadyCount: 0,
    crownJewelCount: 0,
    passedCount: 0,
    topBlockReasons: [],
    nearMissCandidates: [],
  };
  const openCount = () => state.positions.filter((p) => p.status === 'OPEN').length;
  const openBySector = (): Record<string, number> => {
    const map: Record<string, number> = {};
    for (const p of state.positions) {
      if (p.status !== 'OPEN' || !p.sector) continue;
      const k = p.sector.trim().toUpperCase();
      map[k] = (map[k] ?? 0) + 1;
    }
    return map;
  };

  // 1) OPTION_BUY candidates from Edge Desk (Momentum Flow + ORB Strike confluence)
  if (state.config.fnoMode === 'OPTION_BUY' || state.config.fnoMode === 'BOTH') {
    for (const s of desk.setups) {
      evaluated++;
      funnel.totalEvaluated += 1;
      const isSameDay = s.entryDateIst === clock.dateKey;
      if (isSameDay) {
        funnel.sameDayCount += 1;
        if (s.altronConfluence) funnel.orbCount += 1;
        if (s.altronConfluence && s.regimeAligned !== false) funnel.regimeAlignedCount += 1;
        if (s.altronConfluence && s.regimeAligned !== false && state.config.allowedSizes.includes(s.sizingMultiplier)) {
          funnel.sizeMatchedCount += 1;
        }
        if (s.vrpPct !== null && s.vrpPct !== undefined) funnel.vrpReadyCount += 1;
        if (s.isCrownJewel) funnel.crownJewelCount += 1;
      }
      const idemKey = makeSignalIdempotencyKey({
        ticker: s.ticker,
        timeframe: s.timeframe,
        side: s.side,
        strategyType: 'OPTION_BUY',
        entryDateIst: s.entryDateIst,
        entryTimeIst: s.entryTimeIst,
      });
      const gate = evaluateCandidateGate({
        ticker: s.ticker,
        timeframe: s.timeframe,
        side: s.side,
        strategyType: 'OPTION_BUY',
        stars: s.stars,
        sizingMultiplier: s.sizingMultiplier,
        convictionTier: s.convictionTier,
        entryTimeIst: s.entryTimeIst,
        idempotencyKey: idemKey,
        killSwitchActive: riskCfg.killSwitchActive,
        openCount: openCount(),
        sector: s.sector,
        openBySector: openBySector(),
        dailyEntriesCount: state.dailyEntriesCount ?? 0,
        dailyPnlPct: state.dailyRealizedPnlPct,
        seenKeys: seenSet,
        config: state.config,
        altronConfluence: s.altronConfluence,
        regimeAligned: s.regimeAligned,
        isCrownJewel: s.isCrownJewel,
        isCrownJewelUltra: s.isCrownJewelUltra,
        rvol: s.rvol,
        vrpPct: s.vrpPct,
        entryDateIst: s.entryDateIst,
        currentDateIst: clock.dateKey,
        latestDte:
          s.expiryDateIst && clock.dateKey
            ? Math.max(
                0,
                Math.round(
                  (Date.parse(`${s.expiryDateIst}T00:00:00Z`) -
                    Date.parse(`${clock.dateKey}T00:00:00Z`)) /
                    86_400_000
                )
              )
            : null,
        earningsDatesIst: earningsByTicker.get(s.ticker.toUpperCase()),
        isFnoBanned: cachedFnoBanSymbols.has(s.ticker.toUpperCase()),
        ignoreMarketCutoff: opts?.ignoreMarketCutoff,
      });

      if (!gate.allowed) {
        blocked++;
        if (isSameDay) {
          const normalizedReason = gate.reason.includes('is in NSE F&O ban')
            ? 'NSE F&O Ban (MWPL)'
            : gate.reason;
          blockCounts.set(normalizedReason, (blockCounts.get(normalizedReason) ?? 0) + 1);
          if (s.altronConfluence && funnel.nearMissCandidates.length < 5) {
            funnel.nearMissCandidates.push({
              ticker: s.ticker,
              side: s.side,
              timeIst: s.entryTimeIst,
              grade: s.apexGrade,
              sizing: s.sizingMultiplier,
              vrpPct: s.vrpPct ?? null,
              rvol: s.rvol ?? null,
              reason: gate.reason,
            });
          }
        }
        if (gate.reason.includes('Max daily loss limit') || gate.reason.includes('Emergency Kill Switch')) {
          emitAlert({
            section: 'PORTFOLIO_RISK',
            severity: 'CRITICAL',
            title: gate.reason.includes('Kill Switch')
              ? '🛑 Auto-Pilot Blocked — Emergency Kill Switch ACTIVE'
              : '🚨 Auto-Pilot Daily Loss Cap Hit',
            body: `${s.ticker} (${s.timeframe}) blocked: ${gate.reason}`,
            ticker: s.ticker,
            dedupeKey: gate.reason.includes('Kill Switch') ? 'risk:kill-switch' : `risk:daily-loss:${clock.dateKey}`,
            cooldownMs: 30 * 60_000,
          });
        }
        // Prioritize same-day blocked rows in auditLog so stale prior-day dates never crowd them out
        if (isSameDay && sameDayBlockedLogged < 15) {
          sameDayBlockedLogged += 1;
          pushAudit({
            ticker: s.ticker,
            timeframe: s.timeframe,
            strategyType: 'OPTION_BUY',
            action: 'BLOCKED',
            reason: gate.reason,
          });
        } else if (!isSameDay && sameDayBlockedLogged === 0 && staleBlockedLogged < 10) {
          staleBlockedLogged += 1;
          pushAudit({
            ticker: s.ticker,
            timeframe: s.timeframe,
            strategyType: 'OPTION_BUY',
            action: 'BLOCKED',
            reason: gate.reason,
          });
        }
        continue;
      }

      funnel.passedCount += 1;
      seenSet.add(idemKey);
      state.seenIdempotencyKeys.push(idemKey);
      const slPct = getEffectiveSlPct(s.timeframe, state.config);
      const targetsPct = getEffectiveTargetsForTf(s.timeframe, state.config);
      const entryPx = s.entryOptionPrice ?? 100;
      const riskPlan = computeFixedRiskRupeePlan({
        capitalInr: state.config.accountCapitalInr,
        riskPerTradePct: state.config.riskPerTradePct,
        entryOptionPrice: entryPx,
        slPct,
      });
      const cardBase = {
        idempotencyKey: idemKey,
        shortId: makeShortCardId(),
        ticker: s.ticker,
        sector: s.sector,
        timeframe: s.timeframe,
        strategyType: 'OPTION_BUY' as const,
        side: s.side,
        stars: s.stars,
        sizingMultiplier: s.sizingMultiplier,
        intelScore: s.intelScore,
        entryDateIst: s.entryDateIst,
        entryTimeIst: s.entryTimeIst,
        initialSlPct: slPct,
        targetsPct,
        entryOptionPrice: entryPx,
        isCrownJewel: s.isCrownJewel,
        isCrownJewelUltra: s.isCrownJewelUltra,
        stage: s.stage ?? null,
        prior3dOiChgPct: s.prior3dOiChgPct ?? null,
        contractKey: s.contractKey ?? null,
        expiryDateIst: s.expiryDateIst ?? null,
        regimeTag: desk.summary.latestRegime?.label ?? 'UNKNOWN',
        maxRiskInr: riskPlan.maxRiskInr,
        suggestedUnits: riskPlan.suggestedUnits,
        reason: s.sizingReason,
        createdAtIso: new Date().toISOString(),
      };
      const card: PendingApprovalCard = {
        ...cardBase,
        telegramText: buildTelegramCardText(cardBase),
      };

      if (state.config.mode === 'PAPER' || opts?.manualDryRun) {
        openPaperPosition(card, entryPx);
        state.dailyEntriesCount = (state.dailyEntriesCount ?? 0) + 1;
        executedPaper++;
        pushAudit({
          ticker: s.ticker,
          timeframe: s.timeframe,
          strategyType: 'OPTION_BUY',
          action: 'EXECUTED_PAPER',
          reason: `Auto-entered ${s.sizingMultiplier} (SL -${slPct}% · Risk ₹${riskPlan.maxRiskInr} · ${riskPlan.suggestedUnits} qty)`,
        });
        sendAutoPilotTelegramAlert(card.telegramText);
      } else if (state.config.mode === 'SEMI_AUTO') {
        state.pendingCards.unshift(card);
        queuedSemiAuto++;
        pushAudit({
          ticker: s.ticker,
          timeframe: s.timeframe,
          strategyType: 'OPTION_BUY',
          action: 'QUEUED_SEMI_AUTO',
          reason: `Queued for 1-tap approval (Risk ₹${riskPlan.maxRiskInr} · ${riskPlan.suggestedUnits} qty).`,
        });
        sendAutoPilotTelegramAlert(card.telegramText, {
          inline_keyboard: [
            [
              { text: '✅ Approve', callback_data: `ap_ok:${card.shortId}` },
              { text: '⏭️ Skip', callback_data: `ap_sk:${card.shortId}` },
            ],
          ],
        });
      }
    }
  }

  // 2) OPTION_SELL_SPREAD candidates from Theta Desk (strictly Broker-IV-verified VRP >= +12% & DTE > 7)
  if (state.config.fnoMode === 'OPTION_SELL_SPREAD' || state.config.fnoMode === 'BOTH') {
    const ivScan = scanIvAndVrp({
      verdict: 'SELL_CANDIDATE',
      sourceMode: 'BROKER_ONLY',
      minObs: 5,
    });
    for (const row of ivScan.rows.slice(0, 10)) {
      if (row.ivSource !== 'BROKER' || !row.brokerIvFresh || row.brokerVrpPct == null) {
        blocked++;
        continue;
      }
      evaluated++;
      const idemKey = makeSignalIdempotencyKey({
        ticker: row.ticker,
        timeframe: '1d',
        side: row.latestOptType === 'CE' ? 'SHORT' : 'LONG',
        strategyType: 'OPTION_SELL_SPREAD',
        entryDateIst: row.latestDateIst,
        entryTimeIst: '12:00',
      });
      const gate = evaluateCandidateGate({
        ticker: row.ticker,
        timeframe: '1d',
        side: row.latestOptType === 'CE' ? 'SHORT' : 'LONG',
        strategyType: 'OPTION_SELL_SPREAD',
        stars: 6,
        sizingMultiplier: '1.0x',
        convictionTier: 'ALIGNED',
        entryTimeIst: '12:00',
        idempotencyKey: idemKey,
        killSwitchActive: riskCfg.killSwitchActive,
        openCount: openCount(),
        openBySector: openBySector(),
        dailyEntriesCount: state.dailyEntriesCount ?? 0,
        dailyPnlPct: state.dailyRealizedPnlPct,
        seenKeys: seenSet,
        config: state.config,
        vrpPct: row.brokerVrpPct,
        ivpPct: row.brokerIvpReady && row.brokerIvpPct != null ? row.brokerIvpPct : row.ivpPct,
        latestDte: row.latestDte,
        entryDateIst: clock.dateKey,
        earningsDatesIst: earningsByTicker.get(row.ticker.toUpperCase()),
        isFnoBanned: cachedFnoBanSymbols.has(row.ticker.toUpperCase()),
      });

      if (!gate.allowed) {
        blocked++;
        continue;
      }

      seenSet.add(idemKey);
      state.seenIdempotencyKeys.push(idemKey);
      const shortSl = state.config.shortSlPct;
      const cardBase = {
        idempotencyKey: idemKey,
        shortId: makeShortCardId(),
        ticker: row.ticker,
        timeframe: '1d',
        strategyType: 'OPTION_SELL_SPREAD' as const,
        side: (row.latestOptType === 'CE' ? 'SHORT' : 'LONG') as 'LONG' | 'SHORT',
        stars: 6,
        sizingMultiplier: '1.0x' as SizingRecommendation,
        intelScore: Math.min(99, Math.round(50 + row.vrpPct)),
        entryDateIst: row.latestDateIst,
        entryTimeIst: '12:00',
        initialSlPct: shortSl,
        targetsPct: [25, 40, 50] as [number, number, number],
        entryIvPct: row.brokerIvPct ?? row.currentIvPct,
        expiryDateIst: row.latestExpiry,
        contractKey: `${row.ticker.toUpperCase()}|${row.latestOptType}|${row.latestStrike}|${row.latestExpiry}`,
        reason: `Broker IV ${row.brokerIvPct?.toFixed(1) ?? '--'}% (${row.brokerIvSourceBadge ?? 'BRK'}) · VRP +${row.brokerVrpPct.toFixed(1)}% · ${row.brokerIvpReady && row.brokerIvpPct != null ? `IVP ${row.brokerIvpPct.toFixed(0)}%` : `IVP building (${row.brokerIvObsCount ?? 1}d)`} · ${row.latestDte} DTE.`,
        createdAtIso: new Date().toISOString(),
      };
      const card: PendingApprovalCard = {
        ...cardBase,
        telegramText: buildTelegramCardText(cardBase),
      };

      if (state.config.mode === 'PAPER' || opts?.manualDryRun) {
        openPaperPosition(card, 100);
        state.dailyEntriesCount = (state.dailyEntriesCount ?? 0) + 1;
        executedPaper++;
        pushAudit({
          ticker: row.ticker,
          timeframe: '1d',
          strategyType: 'OPTION_SELL_SPREAD',
          action: 'EXECUTED_PAPER',
          reason: `VRP +${row.vrpPct.toFixed(1)}% credit spread (SL +${shortSl}%, wing hedged).`,
        });
        sendAutoPilotTelegramAlert(card.telegramText);
      } else if (state.config.mode === 'SEMI_AUTO') {
        state.pendingCards.unshift(card);
        queuedSemiAuto++;
        pushAudit({
          ticker: row.ticker,
          timeframe: '1d',
          strategyType: 'OPTION_SELL_SPREAD',
          action: 'QUEUED_SEMI_AUTO',
          reason: 'Queued credit spread for 1-tap approval.',
        });
        sendAutoPilotTelegramAlert(card.telegramText, {
          inline_keyboard: [
            [
              { text: '✅ Approve', callback_data: `ap_ok:${card.shortId}` },
              { text: '⏭️ Skip', callback_data: `ap_sk:${card.shortId}` },
            ],
          ],
        });
      }
    }
  }

  funnel.topBlockReasons = Array.from(blockCounts.entries())
    .map(([reason, count]) => ({ reason, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 5);
  state.lastGateFunnel = funnel;
  persistLedger();
  return {
    ok: true,
    mode: state.config.mode,
    fnoMode: state.config.fnoMode,
    evaluated,
    executedPaper,
    queuedSemiAuto,
    blocked,
    status: getOrchestratorStatus(),
  };
}

export function getOrchestratorStatus() {
  const riskCfg = getAlgoRiskConfig();
  const enrichedAll = state.positions.map(enrichOrchestratorPosition);
  const metricRows: CapitalMetricRow[] = enrichedAll.map((p) => ({
    id: p.id,
    dateIst: p.entryDateIst,
    status: p.status,
    openedAtIso: p.openedAtIso,
    closedAtIso: p.closedAtIso,
    entryTimeIst: p.entryTimeIst,
    exitTimeIst: p.exitTimeIst,
    marginRequiredInr: p.marginRequiredInr ?? null,
    pnlInr: p.pnlInr ?? null,
    gainPct: p.currentGainPct,
    isSpotFallback: false,
  }));
  const todayIst = getTodayIstDateKey();
  const dailyMetrics = {
    today: computeDailyCapitalMetrics(metricRows, todayIst),
    byDay: buildDailyMetricsSeries(metricRows).slice(0, 30),
  };
  return {
    config: {
      ...state.config,
      allowedSizes: [...state.config.allowedSizes],
      allowedTimeframes: [...state.config.allowedTimeframes],
      slOverridePct: { ...state.config.slOverridePct },
      targetsOverrideByTf: {
        '15m': [...(state.config.targetsOverrideByTf?.['15m'] ?? DEFAULT_TARGET_OVERRIDES['15m'])] as [number, number, number],
        '1h': [...(state.config.targetsOverrideByTf?.['1h'] ?? DEFAULT_TARGET_OVERRIDES['1h'])] as [number, number, number],
        '1d': [...(state.config.targetsOverrideByTf?.['1d'] ?? DEFAULT_TARGET_OVERRIDES['1d'])] as [number, number, number],
        '1w': [...(state.config.targetsOverrideByTf?.['1w'] ?? DEFAULT_TARGET_OVERRIDES['1w'])] as [number, number, number],
      },
      sizingMode: state.config.sizingMode ?? 'LOT_MULTIPLE',
      lotMultiplier: state.config.lotMultiplier ?? 1,
      beBufferPct: state.config.beBufferPct ?? 0,
    },
    killSwitchActive: riskCfg.killSwitchActive,
    lastTickAtIso: state.lastTickAtIso,
    lastBarKey: state.lastBarKey,
    ticksExecuted: state.ticksExecuted,
    dailyRealizedPnlPct: state.dailyRealizedPnlPct,
    dailyEntriesCount: state.dailyEntriesCount ?? 0,
    openPositionsCount: enrichedAll.filter((p) => p.status === 'OPEN').length,
    trackRecord: computeTrackRecordSummary(enrichedAll),
    dailyMetrics,
    pendingCards: state.pendingCards.slice(0, 30),
    positions: enrichedAll.slice(0, 80),
    auditLog: state.auditLog.slice(0, 40),
    lastGateFunnel: state.lastGateFunnel ?? null,
  };
}

/**
 * Non-destructive What-If recalculation of logged positions using Quant Journal
 * discrete lot-tranche exits, custom SL% per TF (0 = No SL), custom targets per TF,
 * lot multiplier, BE buffer %, and round-trip cost %.
 */
export function recalcOrchestratorPreview(override?: Partial<OrchestratorConfig> & { dateIst?: string }) {
  const effCfg = sanitizeConfigPatch(state.config, override ?? {});
  const exitMode = effCfg.exitSplitPreset;
  const lotMult = effCfg.lotMultiplier ?? 1;
  const beBufferPct = effCfg.beBufferPct ?? 0;
  const costPct = effCfg.roundTripCostPct;
  const todayIst = getTodayIstDateKey();
  const targetDate =
    override?.dateIst && /^\d{4}-\d{2}-\d{2}$/.test(override.dateIst)
      ? override.dateIst
      : state.positions.some((p) => p.entryDateIst === todayIst)
        ? todayIst
        : state.positions[0]?.entryDateIst ?? todayIst;

  const dayPositions = state.positions.filter((p) => p.entryDateIst === targetDate);
  const currentMetrics = computeDailyCapitalMetrics(
    dayPositions.map(enrichOrchestratorPosition).map((p) => ({
      id: p.id,
      dateIst: p.entryDateIst,
      status: p.status,
      openedAtIso: p.openedAtIso,
      closedAtIso: p.closedAtIso,
      entryTimeIst: p.entryTimeIst,
      exitTimeIst: p.exitTimeIst,
      marginRequiredInr: p.marginRequiredInr ?? null,
      pnlInr: p.pnlInr ?? null,
      gainPct: p.currentGainPct,
      isSpotFallback: false,
    })),
    targetDate,
  );

  const previewRows = dayPositions.map((p) => {
    const lotSize = p.lotSize ?? resolveCachedFnoLotSize(p.ticker) ?? Math.max(1, p.suggestedUnits ?? 1);
    const targets = getEffectiveTargetsForTf(p.timeframe, effCfg);
    const slPct = getEffectiveSlPct(p.timeframe, effCfg);
    const currGross =
      p.entryOptionPrice > 0 && p.currentOptionPrice > 0
        ? Number((((p.currentOptionPrice - p.entryOptionPrice) / p.entryOptionPrice) * 100).toFixed(2))
        : p.currentGainPct + state.config.roundTripCostPct;
    const outcome = evaluateQuantTrancheOutcome({
      entryOptionPrice: p.entryOptionPrice,
      currentGrossGainPct: currGross,
      peakGrossGainPct: Math.max(p.peakGainPct, currGross),
      targetsPct: targets,
      initialSlPct: slPct,
      exitMode,
      lotMultiplier: lotMult,
      lotSize,
      beAfterT1: effCfg.beAfterT1,
      lockT1AfterT2: effCfg.lockT1AfterT2,
      beBufferPct,
      roundTripCostPct: costPct,
      isUnderlyingClosed: p.status === 'CLOSED',
    });
    return {
      id: p.id,
      ticker: p.ticker,
      timeframe: p.timeframe,
      lotSize,
      lots: outcome.totalLots,
      qty: outcome.qty,
      targets,
      slPct,
      marginRequiredInr: outcome.marginRequiredInr,
      pnlInr: outcome.pnlInr,
      netGainPct: outcome.netGainPct,
      exitReason: outcome.exitReason,
      status: outcome.status,
      trancheLegs: outcome.trancheLegs,
      metricRow: {
        id: p.id,
        dateIst: p.entryDateIst,
        status: outcome.status,
        openedAtIso: p.openedAtIso,
        closedAtIso: p.closedAtIso,
        entryTimeIst: p.entryTimeIst,
        exitTimeIst: p.exitTimeIst,
        marginRequiredInr: outcome.marginRequiredInr,
        pnlInr: outcome.pnlInr,
        gainPct: outcome.netGainPct,
        isSpotFallback: false,
      } satisfies CapitalMetricRow,
    };
  });

  const previewMetrics = computeDailyCapitalMetrics(
    previewRows.map((r) => r.metricRow),
    targetDate,
  );
  return {
    ok: true as const,
    dateIst: targetDate,
    exitMode,
    lotMultiplier: lotMult,
    beBufferPct,
    roundTripCostPct: costPct,
    current: currentMetrics,
    preview: previewMetrics,
    rows: previewRows.map(({ metricRow: _m, ...rest }) => rest),
  };
}

export function updateOrchestratorConfig(patch: Partial<OrchestratorConfig>) {
  const hasRuleChange = Object.keys(patch).some(
    (k) => !['mode', 'telegramAlertsEnabled', 'activePreset'].includes(k)
  );
  const next = sanitizeConfigPatch(state.config, patch);
  if (hasRuleChange && !patch.activePreset) {
    next.activePreset = 'CUSTOM';
  }
  state.config = next;
  persistConfig(state.config);
  return getOrchestratorStatus();
}

export function applyOrchestratorPreset(presetId: Exclude<OrchestratorPresetId, 'CUSTOM'>) {
  const def = ORCHESTRATOR_PRESETS[presetId];
  if (!def) {
    return { ok: false as const, error: `Unknown preset: ${presetId}` };
  }
  state.config = sanitizeConfigPatch(state.config, {
    ...def.patch,
    activePreset: presetId,
  });
  persistConfig(state.config);
  pushAudit({
    ticker: 'SYSTEM',
    timeframe: 'ALL',
    strategyType: state.config.fnoMode === 'OPTION_SELL_SPREAD' ? 'OPTION_SELL_SPREAD' : 'OPTION_BUY',
    action: 'PRESET_APPLIED',
    reason: `Applied preset "${def.label}": ${def.summary}`,
  });
  return { ok: true as const, preset: presetId, status: getOrchestratorStatus() };
}

export function ensureOrchestratorWebhookToken(): { ok: true; webhookToken: string; webhookPath: string } {
  if (!state.config.webhookToken) {
    state.config = { ...state.config, webhookToken: crypto.randomBytes(16).toString('hex') };
    persistConfig(state.config);
  }
  return {
    ok: true,
    webhookToken: state.config.webhookToken!,
    webhookPath: `/api/algo/orchestrator/webhook/${state.config.webhookToken}`,
  };
}

/**
 * Handles TradingView webhook alerts ("buy", "sell", "exit") through all Auto-Pilot safety gates.
 * Always obeys Emergency Kill Switch, idempotency, sticky daily entry cap, and sector cap.
 */
export function handleTradingViewWebhook(params: {
  token: string;
  ticker: string;
  action: string;
  timeframe?: string;
  price?: number;
}) {
  if (!state.config.webhookToken || params.token !== state.config.webhookToken) {
    return { ok: false as const, status: 401, error: 'Invalid webhook token.' };
  }
  const act = String(params.action ?? '').trim().toLowerCase();
  const ticker = String(params.ticker ?? '').trim().toUpperCase();
  if (!ticker) return { ok: false as const, status: 400, error: 'Missing ticker.' };
  const clock = getIstClockNow();
  if (state.dailyEntriesDateIst !== clock.dateKey) {
    state.dailyEntriesDateIst = clock.dateKey;
    state.dailyEntriesCount = 0;
  }

  if (act === 'exit' || act === 'close' || act === 'flat') {
    let closed = 0;
    for (const p of state.positions) {
      if (p.status === 'OPEN' && p.ticker.toUpperCase() === ticker) {
        stampOrchestratorClose(p, 'MANUAL_SQUARE_OFF', p.currentOptionPrice);
        closed++;
      }
    }
    pushAudit({
      ticker,
      timeframe: params.timeframe ?? '15m',
      strategyType: 'OPTION_BUY',
      action: 'SQUARED_OFF',
      reason: `TradingView webhook EXIT closed ${closed} paper position(s).`,
    });
    persistLedger();
    return { ok: true as const, status: 200, action: 'exit', closed };
  }

  const side: 'LONG' | 'SHORT' = act === 'sell' || act === 'short' ? 'SHORT' : 'LONG';
  const tf = String(params.timeframe ?? '15m').toLowerCase();
  const idemKey = `TV_${ticker}_${tf}_${side}_${clock.dateKey}_${Math.floor(Date.now() / 60_000)}`;
  const gate = evaluateCandidateGate({
    ticker,
    timeframe: tf,
    side,
    strategyType: 'OPTION_BUY',
    stars: 6,
    sizingMultiplier: '1.0x',
    convictionTier: 'ALIGNED',
    entryTimeIst: `${String(Math.floor(clock.hhmm / 100)).padStart(2, '0')}:${String(clock.hhmm % 100).padStart(2, '0')}`,
    idempotencyKey: idemKey,
    killSwitchActive: getAlgoRiskConfig().killSwitchActive,
    openCount: state.positions.filter((p) => p.status === 'OPEN').length,
    dailyPnlPct: state.dailyRealizedPnlPct,
    dailyEntriesCount: state.dailyEntriesCount ?? 0,
    seenKeys: seenSet,
    config: { ...state.config, requireCrownJewel: false, requireOrbConfluence: false, requireRegimeAligned: false },
    ignoreMarketCutoff: false,
  });
  if (!gate.allowed) {
    pushAudit({ ticker, timeframe: tf, strategyType: 'OPTION_BUY', action: 'BLOCKED', reason: `TV Webhook: ${gate.reason}` });
    return { ok: false as const, status: 403, error: gate.reason };
  }
  seenSet.add(idemKey);
  state.seenIdempotencyKeys.push(idemKey);
  state.dailyEntriesCount = (state.dailyEntriesCount ?? 0) + 1;
  const slPct = getEffectiveSlPct(tf, state.config);
  const cardBase = {
    idempotencyKey: idemKey,
    shortId: makeShortCardId(),
    ticker,
    timeframe: tf,
    strategyType: 'OPTION_BUY' as const,
    side,
    stars: 6,
    sizingMultiplier: '1.0x' as SizingRecommendation,
    intelScore: 70,
    entryDateIst: clock.dateKey,
    entryTimeIst: `${String(Math.floor(clock.hhmm / 100)).padStart(2, '0')}:${String(clock.hhmm % 100).padStart(2, '0')}`,
    initialSlPct: slPct,
    targetsPct: getEffectiveTargetsForTf(tf, state.config),
    entryOptionPrice: params.price && params.price > 0 ? params.price : 100,
    reason: `TradingView webhook ${act.toUpperCase()} signal`,
    createdAtIso: new Date().toISOString(),
  };
  const card: PendingApprovalCard = { ...cardBase, telegramText: buildTelegramCardText(cardBase) };
  if (state.config.mode === 'SEMI_AUTO') {
    state.pendingCards.unshift(card);
    sendAutoPilotTelegramAlert(card.telegramText);
  } else {
    openPaperPosition(card, cardBase.entryOptionPrice);
    sendAutoPilotTelegramAlert(card.telegramText);
  }
  persistLedger();
  return { ok: true as const, status: 200, action: act, mode: state.config.mode, card };
}

export function resetPaperLedger() {
  const clearedClosed = state.positions.filter((p) => p.status === 'CLOSED').length;
  state.positions = state.positions.filter((p) => p.status === 'OPEN');
  state.dailyRealizedPnlPct = 0;
  state.pendingCards = [];
  // Sticky Discipline Guard: dailyEntriesCount is intentionally NOT reset here!
  seenSet = new Set(state.positions.map((p) => p.idempotencyKey));
  state.seenIdempotencyKeys = Array.from(seenSet);
  pushAudit({
    ticker: 'SYSTEM',
    timeframe: 'ALL',
    strategyType: state.config.fnoMode === 'OPTION_SELL_SPREAD' ? 'OPTION_SELL_SPREAD' : 'OPTION_BUY',
    action: 'SQUARED_OFF',
    reason: `Ledger reset: cleared ${clearedClosed} closed paper trade(s). Daily entry count (${state.dailyEntriesCount ?? 0}) preserved by sticky discipline guard.`,
  });
  persistLedger();
  return { ok: true as const, clearedClosed, dailyEntriesCount: state.dailyEntriesCount ?? 0, status: getOrchestratorStatus() };
}

export function decidePendingCard(idempotencyKey: string, decision: 'APPROVE' | 'SKIP') {
  const idx = state.pendingCards.findIndex((c) => c.idempotencyKey === idempotencyKey);
  if (idx === -1) return { ok: false, error: 'Pending card not found.' };
  const [card] = state.pendingCards.splice(idx, 1);
  if (decision === 'APPROVE') {
    openPaperPosition(card);
    pushAudit({
      ticker: card.ticker,
      timeframe: card.timeframe,
      strategyType: card.strategyType,
      action: 'APPROVED',
      reason: 'Approved by trader — entered paper ledger.',
    });
  } else {
    pushAudit({
      ticker: card.ticker,
      timeframe: card.timeframe,
      strategyType: card.strategyType,
      action: 'SKIPPED',
      reason: 'Skipped by trader.',
    });
  }
  persistLedger();
  return { ok: true, status: getOrchestratorStatus() };
}

export function squareOffAllPaperPositions() {
  let closed = 0;
  for (const p of state.positions) {
    if (p.status === 'OPEN') {
      stampOrchestratorClose(p, 'MANUAL_SQUARE_OFF', p.currentOptionPrice);
      state.dailyRealizedPnlPct = Number((state.dailyRealizedPnlPct + p.currentGainPct).toFixed(2));
      closed++;
      pushAudit({
        ticker: p.ticker,
        timeframe: p.timeframe,
        strategyType: p.strategyType,
        action: 'SQUARED_OFF',
        reason: 'Manual square-off.',
      });
      sendAutoPilotTelegramAlert(
        formatTelegramExitAlert({
          event: 'MANUAL_SQUARE_OFF',
          ticker: p.ticker,
          timeframe: p.timeframe,
          side: p.side,
          gainPct: p.currentGainPct,
          peakGainPct: p.peakGainPct,
          lockedBankedPct: p.lockedBankedPct,
          detail: 'Closed via manual square-off.',
        })
      );
    }
  }
  persistLedger();
  return { ok: true, closed, status: getOrchestratorStatus() };
}

export function decidePendingCardByShortId(shortId: string, decision: 'APPROVE' | 'SKIP') {
  const clean = String(shortId ?? '').trim();
  const card = state.pendingCards.find((c) => c.shortId === clean);
  if (!card) return { ok: false as const, error: 'Card already handled or expired.' };
  return {
    ...decidePendingCard(card.idempotencyKey, decision),
    ticker: card.ticker,
    timeframe: card.timeframe,
    side: card.side,
  };
}

export function getOrchestratorReadiness() {
  const upstox = upstoxWebSocketManager.getStatus();
  const fyers = fyersWebSocketManager.getStatus();
  const wsRec = wsCandleRecorder.getStatus();
  const owners = resolveAutoPilotOwnerChatIds();
  const earningsCount = extractEarningsDatesByTicker(getCachedMemoryDataset()?.calendars).size;
  const tr = computeTrackRecordSummary(state.positions);
  return {
    mode: state.config.mode,
    activePreset: state.config.activePreset,
    upstoxWsConnected: upstox.connected,
    fyersWsConnected: fyers.connected,
    brokerWsLive: upstox.connected || fyers.connected,
    optionContractsSynced: wsRec.registeredOptionContracts,
    optionBarsFlushed: wsRec.optionBarsFlushed,
    wsBarsFlushed: wsRec.barsFlushed,
    wsStallWarning: wsRec.stallWarning,
    telegramOwnerConfigured: owners.length > 0,
    telegramOwnerCount: owners.length,
    fnoBanListReady: cachedFnoBanReady,
    fnoBanCount: cachedFnoBanSymbols.size,
    fnoBanAsOf: cachedFnoBanAsOf,
    earningsCalendarTickers: earningsCount,
    graduationDaysLogged: tr.tradingDaysLogged,
    graduationStatus: tr.graduationStatus,
    requireSameDayEntry: Boolean(state.config.requireSameDayEntry ?? true),
    minBuyerDte: state.config.minBuyerDte ?? 0,
    dailyEntriesPersisted: true,
    optionSpreadGuardActive: false,
    executionScope: 'PAPER_OR_SEMI_AUTO' as const,
  };
}

export function buildDailyEodSummaryText(todayIst: string): string {
  const tr = computeTrackRecordSummary(state.positions);
  const closedToday = state.positions.filter(
    (p) => p.status === 'CLOSED' && (p.closedAtIso ?? '').startsWith(todayIst)
  );
  const openCount = state.positions.filter((p) => p.status === 'OPEN').length;
  const ws = wsCandleRecorder.getStatus();
  const pnlSign = state.dailyRealizedPnlPct >= 0 ? '+' : '';
  return [
    `📊 *VectorEdge EOD Summary (${todayIst})*`,
    `Mode: ${state.config.mode} · Preset: ${state.config.activePreset}`,
    `Realized P&L: *${pnlSign}${state.dailyRealizedPnlPct.toFixed(2)}%* · Closed Today: ${closedToday.length} · Open: ${openCount}`,
    `WS Recorded: ${ws.barsFlushed} equity bars · ${ws.optionBarsFlushed} option bars (${ws.registeredOptionContracts} legs)`,
    `Graduation: ${tr.tradingDaysLogged}/30 days · PF ${tr.profitFactor.toFixed(2)} · Regimes ${tr.regimesProven}/2 (${tr.graduationStatus})`,
  ].join('\n');
}

/**
 * Starts the 15-minute candle-close boundary clock (09:30:02..15:15:02 IST, Mon-Fri),
 * registers Telegram 1-tap Approve/Skip inline callbacks, attaches live WS OPT:* tick SL/T1
 * listener (Priority 2), warms NSE F&O ban list, and sends 15:35 IST EOD Summary Digest.
 */
export function startAlgoOrchestratorScheduler(): void {
  if (barCloseTimer) return;
  if (!process.env.NODE_TEST_CONTEXT) {
    void refreshFnoBanCache();
    telegramBotService.registerCallbackPrefixHandler('ap_ok:', async ({ data, isOwner }) => {
      if (!isOwner) return { ok: false, toast: 'Owner only.' };
      const shortId = data.slice('ap_ok:'.length);
      const res = decidePendingCardByShortId(shortId, 'APPROVE');
      if (!res.ok) return { ok: false, toast: res.error || 'Card expired.' };
      return {
        ok: true,
        toast: `Approved ${res.ticker}!`,
        replyHtml: `✅ <b>Approved ${escapeTgHtml(res.ticker)}</b> (${escapeTgHtml(res.timeframe.toUpperCase())} ${escapeTgHtml(res.side)}) — entered paper ledger.`,
      };
    });
    telegramBotService.registerCallbackPrefixHandler('ap_sk:', async ({ data, isOwner }) => {
      if (!isOwner) return { ok: false, toast: 'Owner only.' };
      const shortId = data.slice('ap_sk:'.length);
      const res = decidePendingCardByShortId(shortId, 'SKIP');
      if (!res.ok) return { ok: false, toast: res.error || 'Card expired.' };
      return {
        ok: true,
        toast: `Skipped ${res.ticker}.`,
        replyHtml: `⏭️ <b>Skipped ${escapeTgHtml(res.ticker)}</b> (${escapeTgHtml(res.timeframe.toUpperCase())} ${escapeTgHtml(res.side)}).`,
      };
    });
    const onLiveWsTick = (tick: { symbol?: string; ltp?: number }) => {
      if (state.config.mode === 'OFF') return;
      const sym = String(tick.symbol ?? '');
      const ltp = Number(tick.ltp ?? 0);
      if (sym.startsWith('OPT:') && ltp > 0) {
        handleLiveOptionTick(sym.slice(4), ltp);
      }
    };
    // Subscribe to BOTH Upstox and Fyers WS so whichever broker is connected drives live option monitoring
    upstoxWebSocketManager.addListener(onLiveWsTick);
    fyersWebSocketManager.addListener(onLiveWsTick);
  }

  barCloseTimer = setInterval(() => {
    const clock = getIstClockNow();
    if (!clock.isWeekday || clock.isHoliday) return;

    // Daily 15:35 IST EOD Summary Digest (fires once per trading date when alerts enabled)
    if (
      clock.hhmm >= 1535 &&
      clock.hhmm <= 1600 &&
      state.lastEodDigestDateIst !== clock.dateKey &&
      state.config.mode !== 'OFF'
    ) {
      state.lastEodDigestDateIst = clock.dateKey;
      persistLedger();
      sendAutoPilotTelegramAlert(buildDailyEodSummaryText(clock.dateKey));
    }

    // Daily 15:40 IST Automated Sync → Backfill → Enrich Pipeline (once per weekday)
    if (clock.hhmm >= 1540 && clock.hhmm <= 1630 && lastEodMaintenanceDateIst !== clock.dateKey) {
      lastEodMaintenanceDateIst = clock.dateKey;
      void runEodAutoMaintenance(clock.dateKey);
    }

    if (state.config.mode === 'OFF') return;
    if (clock.hhmm < 930 || clock.hhmm > 1516) return;
    const ist = new Date(Date.now() + 5.5 * 3600_000);
    const mins = ist.getUTCHours() * 60 + ist.getUTCMinutes();
    const sec = ist.getUTCSeconds();
    if (mins % 15 === 0 && sec >= 2 && sec <= 12) {
      const barKey = `${clock.dateKey} ${String(ist.getUTCHours()).padStart(2, '0')}:${String(ist.getUTCMinutes()).padStart(2, '0')} IST`;
      if (state.lastBarKey !== barKey) {
        void runUpstreamRefreshAndTick(barKey);
      }
    }
  }, 5_000);
  if (typeof barCloseTimer.unref === 'function') {
    barCloseTimer.unref();
  }
}
