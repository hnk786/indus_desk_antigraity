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
import { isBeforeCutoff, isBtstWatchCandidate, type SessionCutoff } from '../../shared/sessionWindow.ts';
import { getDefaultOptionSlPct, getOptionTargetLadder } from '../engines/initialStopLossEngine.ts';
import { getAlgoRiskConfig } from './algoRiskGuard.ts';
import { getApexDeskSnapshot, type ApexDeskSetup, type SizingRecommendation } from './apexDeskService.ts';
import { scanIvAndVrp } from './ivScannerService.ts';
import { getIstClockNow } from './nseMarketClock.ts';

export type OrchestratorMode = 'OFF' | 'PAPER' | 'SEMI_AUTO';
export type FnoExecutionMode = 'OPTION_BUY' | 'OPTION_SELL_SPREAD' | 'BOTH';

export interface OrchestratorConfig {
  mode: OrchestratorConfigMode;
  fnoMode: FnoExecutionMode;
  universe: 'FNO_ALL';
  cutoff: SessionCutoff;
  maxOpenPositions: number;
  maxDailyLossPct: number;
  allowedSizes: SizingRecommendation[];
  roundTripCostPct: number;
  telegramAlertsEnabled: boolean;
}
type OrchestratorConfigMode = OrchestratorMode;

export interface PendingApprovalCard {
  idempotencyKey: string;
  ticker: string;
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
  reason: string;
  telegramText: string;
  createdAtIso: string;
}

export interface PaperAlgoPosition {
  id: string;
  idempotencyKey: string;
  ticker: string;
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
  openedAtIso: string;
  closedAtIso: string | null;
}

export interface OrchestratorAuditEntry {
  tsIso: string;
  ticker: string;
  timeframe: string;
  strategyType: 'OPTION_BUY' | 'OPTION_SELL_SPREAD';
  action: 'EXECUTED_PAPER' | 'QUEUED_SEMI_AUTO' | 'BLOCKED' | 'APPROVED' | 'SKIPPED' | 'SQUARED_OFF' | 'TRAILED';
  reason: string;
}

export interface OrchestratorState {
  config: OrchestratorConfig;
  lastTickAtIso: string | null;
  lastBarKey: string | null;
  ticksExecuted: number;
  dailyRealizedPnlPct: number;
  pendingCards: PendingApprovalCard[];
  positions: PaperAlgoPosition[];
  seenIdempotencyKeys: string[];
  auditLog: OrchestratorAuditEntry[];
}

export const DEFAULT_ORCHESTRATOR_CONFIG: OrchestratorConfig = {
  mode: 'OFF',
  fnoMode: 'OPTION_BUY',
  universe: 'FNO_ALL',
  cutoff: '13:30',
  maxOpenPositions: 4,
  maxDailyLossPct: 2,
  allowedSizes: ['1.5x', '1.0x'],
  roundTripCostPct: 0.5,
  telegramAlertsEnabled: true,
};

const state: OrchestratorState = {
  config: { ...DEFAULT_ORCHESTRATOR_CONFIG },
  lastTickAtIso: null,
  lastBarKey: null,
  ticksExecuted: 0,
  dailyRealizedPnlPct: 0,
  pendingCards: [],
  positions: [],
  seenIdempotencyKeys: [],
  auditLog: [],
};

let seenSet = new Set<string>();
let barCloseTimer: ReturnType<typeof setInterval> | null = null;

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
  vrpPct?: number | null;
  latestDte?: number | null;
}): GateResult {
  if (params.killSwitchActive) {
    return { allowed: false, reason: 'Blocked by Emergency Kill Switch.' };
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
  if (params.dailyPnlPct <= -Math.abs(params.config.maxDailyLossPct)) {
    return {
      allowed: false,
      reason: `Max daily loss limit hit (${params.dailyPnlPct.toFixed(2)}% <= -${params.config.maxDailyLossPct}%).`,
    };
  }

  if (params.strategyType === 'OPTION_BUY') {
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
    if (params.latestDte !== null && params.latestDte !== undefined && params.latestDte <= 7) {
      return { allowed: false, reason: `Expiry-week gamma trap (${params.latestDte} DTE <= 7).` };
    }
    if (params.vrpPct === null || params.vrpPct === undefined || params.vrpPct < 12) {
      return {
        allowed: false,
        reason: `VRP ${params.vrpPct != null ? `${params.vrpPct.toFixed(1)}%` : 'N/A'} < +12% threshold.`,
      };
    }
  }

  return { allowed: true, reason: 'Passed all 4 alpha & risk gates.' };
}

function buildTelegramCardText(card: Omit<PendingApprovalCard, 'telegramText'>): string {
  const header =
    card.strategyType === 'OPTION_BUY'
      ? `⚡ *VectorEdge AUTO-BUY (${card.sizingMultiplier})*`
      : `🛡️ *VectorEdge CREDIT SPREAD (VRP)*`;
  return [
    header,
    `*${card.ticker}* · ${card.timeframe.toUpperCase()} ${card.side} · ${card.stars}★`,
    `Score: ${card.intelScore} · Time: ${card.entryDateIst} ${card.entryTimeIst} IST`,
    `Initial SL: ${card.strategyType === 'OPTION_BUY' ? `-${card.initialSlPct}%` : `+${card.initialSlPct}% (spread wing hedged)`}`,
    `Targets: +${card.targetsPct.join('% / +')}%`,
    `Reason: ${card.reason}`,
  ].join('\n');
}

function openPaperPosition(card: PendingApprovalCard, entryPriceOverride?: number): PaperAlgoPosition {
  const entryPx = entryPriceOverride && entryPriceOverride > 0 ? entryPriceOverride : 100;
  const pos: PaperAlgoPosition = {
    id: `pa_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    idempotencyKey: card.idempotencyKey,
    ticker: card.ticker,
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
    activeSlPct: card.strategyType === 'OPTION_BUY' ? -card.initialSlPct : card.initialSlPct,
    targetsPct: card.targetsPct,
    t1Hit: false,
    t2Hit: false,
    t3Hit: false,
    qtyRemainingPct: 100,
    lockedBankedPct: 0,
    trailStage: 'INITIAL',
    status: 'OPEN',
    exitReason: null,
    openedAtIso: new Date().toISOString(),
    closedAtIso: null,
  };
  state.positions.unshift(pos);
  return pos;
}

/**
 * Updates live gains & enforces T1 -> BE / T2 -> T1 Lock trailing on open paper positions.
 */
function monitorOpenPositionsFromDesk(deskSetups: ApexDeskSetup[]): void {
  const byTickerTf = new Map<string, ApexDeskSetup>();
  for (const s of deskSetups) {
    byTickerTf.set(`${s.ticker.toUpperCase()}|${s.timeframe}`, s);
  }

  for (const p of state.positions) {
    if (p.status !== 'OPEN' || p.strategyType !== 'OPTION_BUY') continue;
    const match = byTickerTf.get(`${p.ticker.toUpperCase()}|${p.timeframe}`);
    if (!match || match.optionCurrentGainPct === null) continue;

    p.currentGainPct = Number((match.optionCurrentGainPct - state.config.roundTripCostPct).toFixed(2));
    if (match.peakOptionGainPct !== null && match.peakOptionGainPct > p.peakGainPct) {
      p.peakGainPct = Number(match.peakOptionGainPct.toFixed(2));
    }

    const [t1, t2, t3] = p.targetsPct;
    // 1/3-1/3-1/3 scaled exits + timeframe-calibrated auto-trail rules
    if (!p.t1Hit && p.peakGainPct >= t1) {
      p.t1Hit = true;
      p.qtyRemainingPct = 66.7;
      p.lockedBankedPct = Number((t1 / 3).toFixed(2));
      p.activeSlPct = 0;
      p.trailStage = 'BE_LOCKED';
      pushAudit({
        ticker: p.ticker,
        timeframe: p.timeframe,
        strategyType: p.strategyType,
        action: 'TRAILED',
        reason: `T1 (+${t1}%) hit — booked 1/3 (+${(t1 / 3).toFixed(1)}%), SL moved to BE (0%).`,
      });
    }
    if (!p.t2Hit && p.peakGainPct >= t2) {
      p.t2Hit = true;
      p.qtyRemainingPct = 33.3;
      p.lockedBankedPct = Number(((t1 + t2) / 3).toFixed(2));
      p.activeSlPct = t1;
      p.trailStage = 'T1_LOCKED';
      pushAudit({
        ticker: p.ticker,
        timeframe: p.timeframe,
        strategyType: p.strategyType,
        action: 'TRAILED',
        reason: `T2 (+${t2}%) hit — booked 2/3 (+${((t1 + t2) / 3).toFixed(1)}%), SL locked at T1 (+${t1}%).`,
      });
    }
    if (!p.t3Hit && p.peakGainPct >= t3) {
      p.t3Hit = true;
      p.qtyRemainingPct = 0;
      p.lockedBankedPct = Number(((t1 + t2 + t3) / 3).toFixed(2));
      p.currentGainPct = Number((p.lockedBankedPct - state.config.roundTripCostPct).toFixed(2));
      p.trailStage = 'T3_COMPLETE';
      p.status = 'CLOSED';
      p.exitReason = 'T3_COMPLETE';
      p.closedAtIso = new Date().toISOString();
      state.dailyRealizedPnlPct = Number((state.dailyRealizedPnlPct + p.currentGainPct).toFixed(2));
      pushAudit({
        ticker: p.ticker,
        timeframe: p.timeframe,
        strategyType: p.strategyType,
        action: 'TRAILED',
        reason: `T3 (+${t3}%) hit — closed 3/3 (blended ${p.currentGainPct > 0 ? '+' : ''}${p.currentGainPct.toFixed(2)}%).`,
      });
      continue;
    }

    // Trigger stop-loss exit on remaining fraction only
    if (p.currentGainPct <= p.activeSlPct) {
      const remFrac = p.qtyRemainingPct / 100;
      const blendedNet = Number(
        (p.lockedBankedPct + p.activeSlPct * remFrac - state.config.roundTripCostPct).toFixed(2)
      );
      p.currentGainPct = blendedNet;
      p.qtyRemainingPct = 0;
      p.status = 'CLOSED';
      p.exitReason = p.trailStage === 'INITIAL' ? 'HARD_SL' : p.trailStage === 'BE_LOCKED' ? 'BE_STOP' : 'T1_LOCK';
      p.closedAtIso = new Date().toISOString();
      state.dailyRealizedPnlPct = Number((state.dailyRealizedPnlPct + blendedNet).toFixed(2));
    }
  }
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
  const istNow = new Date(Date.now() + 5.5 * 3600_000);
  state.lastTickAtIso = new Date().toISOString();
  state.lastBarKey = `${clock.dateKey} ${istNow.toISOString().slice(11, 16)} IST`;
  state.ticksExecuted++;

  const riskCfg = getAlgoRiskConfig();
  const desk = getApexDeskSnapshot({ status: 'OPEN', limit: 300 });
  monitorOpenPositionsFromDesk(desk.setups);

  let evaluated = 0;
  let executedPaper = 0;
  let queuedSemiAuto = 0;
  let blocked = 0;
  const openCount = () => state.positions.filter((p) => p.status === 'OPEN').length;

  // 1) OPTION_BUY candidates from Edge Desk (Momentum Flow + ORB Strike confluence)
  if (state.config.fnoMode === 'OPTION_BUY' || state.config.fnoMode === 'BOTH') {
    for (const s of desk.setups.slice(0, 40)) {
      evaluated++;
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
        dailyPnlPct: state.dailyRealizedPnlPct,
        seenKeys: seenSet,
        config: state.config,
        ignoreMarketCutoff: opts?.ignoreMarketCutoff,
      });

      if (!gate.allowed) {
        blocked++;
        if (blocked <= 15) {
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

      seenSet.add(idemKey);
      state.seenIdempotencyKeys.push(idemKey);
      const slPct = getDefaultOptionSlPct(s.timeframe);
      const targetsPct = getOptionTargetLadder(s.timeframe);
      const cardBase = {
        idempotencyKey: idemKey,
        ticker: s.ticker,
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
        reason: s.sizingReason,
        createdAtIso: new Date().toISOString(),
      };
      const card: PendingApprovalCard = {
        ...cardBase,
        telegramText: buildTelegramCardText(cardBase),
      };

      if (state.config.mode === 'PAPER' || opts?.manualDryRun) {
        openPaperPosition(card, s.entryOptionPrice ?? 100);
        executedPaper++;
        pushAudit({
          ticker: s.ticker,
          timeframe: s.timeframe,
          strategyType: 'OPTION_BUY',
          action: 'EXECUTED_PAPER',
          reason: `Auto-entered ${s.sizingMultiplier} (SL -${slPct}% · T1/T2/T3: +${targetsPct.join('/+')}%)`,
        });
      } else if (state.config.mode === 'SEMI_AUTO') {
        state.pendingCards.unshift(card);
        queuedSemiAuto++;
        pushAudit({
          ticker: s.ticker,
          timeframe: s.timeframe,
          strategyType: 'OPTION_BUY',
          action: 'QUEUED_SEMI_AUTO',
          reason: 'Queued for 1-tap human approval.',
        });
      }
    }
  }

  // 2) OPTION_SELL_SPREAD candidates from Theta Desk (Unbiased VRP >= +12% & DTE > 7)
  if (state.config.fnoMode === 'OPTION_SELL_SPREAD' || state.config.fnoMode === 'BOTH') {
    const ivScan = scanIvAndVrp({ verdict: 'SELL_CANDIDATE', minObs: 5 });
    for (const row of ivScan.rows.slice(0, 10)) {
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
        dailyPnlPct: state.dailyRealizedPnlPct,
        seenKeys: seenSet,
        config: state.config,
        vrpPct: row.vrpPct,
        latestDte: row.latestDte,
      });

      if (!gate.allowed) {
        blocked++;
        continue;
      }

      seenSet.add(idemKey);
      state.seenIdempotencyKeys.push(idemKey);
      const cardBase = {
        idempotencyKey: idemKey,
        ticker: row.ticker,
        timeframe: '1d',
        strategyType: 'OPTION_SELL_SPREAD' as const,
        side: (row.latestOptType === 'CE' ? 'SHORT' : 'LONG') as 'LONG' | 'SHORT',
        stars: 6,
        sizingMultiplier: '1.0x' as SizingRecommendation,
        intelScore: Math.min(99, Math.round(50 + row.vrpPct)),
        entryDateIst: row.latestDateIst,
        entryTimeIst: '12:00',
        initialSlPct: 40,
        targetsPct: [25, 40, 50] as [number, number, number],
        reason: `VRP +${row.vrpPct.toFixed(1)}% · IVP ${row.ivpPct.toFixed(0)}% · ${row.latestDte} DTE (defined-risk wing).`,
        createdAtIso: new Date().toISOString(),
      };
      const card: PendingApprovalCard = {
        ...cardBase,
        telegramText: buildTelegramCardText(cardBase),
      };

      if (state.config.mode === 'PAPER' || opts?.manualDryRun) {
        openPaperPosition(card, 100);
        executedPaper++;
        pushAudit({
          ticker: row.ticker,
          timeframe: '1d',
          strategyType: 'OPTION_SELL_SPREAD',
          action: 'EXECUTED_PAPER',
          reason: `VRP +${row.vrpPct.toFixed(1)}% credit spread (SL +40%, wing hedged).`,
        });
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
      }
    }
  }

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
  return {
    config: { ...state.config },
    killSwitchActive: riskCfg.killSwitchActive,
    lastTickAtIso: state.lastTickAtIso,
    lastBarKey: state.lastBarKey,
    ticksExecuted: state.ticksExecuted,
    dailyRealizedPnlPct: state.dailyRealizedPnlPct,
    openPositionsCount: state.positions.filter((p) => p.status === 'OPEN').length,
    pendingCards: state.pendingCards.slice(0, 30),
    positions: state.positions.slice(0, 50),
    auditLog: state.auditLog.slice(0, 40),
  };
}

export function updateOrchestratorConfig(patch: Partial<OrchestratorConfig>) {
  if (patch.mode && ['OFF', 'PAPER', 'SEMI_AUTO'].includes(patch.mode)) {
    state.config.mode = patch.mode;
  }
  if (patch.fnoMode && ['OPTION_BUY', 'OPTION_SELL_SPREAD', 'BOTH'].includes(patch.fnoMode)) {
    state.config.fnoMode = patch.fnoMode;
  }
  if (typeof patch.maxOpenPositions === 'number' && Number.isFinite(patch.maxOpenPositions)) {
    state.config.maxOpenPositions = Math.max(1, Math.min(20, Math.round(patch.maxOpenPositions)));
  }
  if (typeof patch.maxDailyLossPct === 'number' && Number.isFinite(patch.maxDailyLossPct)) {
    state.config.maxDailyLossPct = Math.max(0.5, Math.min(15, patch.maxDailyLossPct));
  }
  if (patch.cutoff && ['ALL', '10:30', '12:00', '13:00', '13:30', '14:00'].includes(patch.cutoff)) {
    state.config.cutoff = patch.cutoff;
  }
  return getOrchestratorStatus();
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
  return { ok: true, status: getOrchestratorStatus() };
}

export function squareOffAllPaperPositions() {
  let closed = 0;
  for (const p of state.positions) {
    if (p.status === 'OPEN') {
      p.status = 'CLOSED';
      p.exitReason = 'MANUAL_SQUARE_OFF';
      p.closedAtIso = new Date().toISOString();
      state.dailyRealizedPnlPct = Number((state.dailyRealizedPnlPct + p.currentGainPct).toFixed(2));
      closed++;
      pushAudit({
        ticker: p.ticker,
        timeframe: p.timeframe,
        strategyType: p.strategyType,
        action: 'SQUARED_OFF',
        reason: 'Manual square-off.',
      });
    }
  }
  return { ok: true, closed, status: getOrchestratorStatus() };
}

/**
 * Starts the 15-minute candle-close boundary clock (09:30:02..15:15:02 IST, Mon-Fri).
 * Zero overhead when mode === 'OFF' or outside NSE market hours.
 */
export function startAlgoOrchestratorScheduler(): void {
  if (barCloseTimer) return;
  barCloseTimer = setInterval(() => {
    if (state.config.mode === 'OFF') return;
    const ist = new Date(Date.now() + 5.5 * 3600_000);
    const day = ist.getUTCDay();
    if (day === 0 || day === 6) return;
    const mins = ist.getUTCHours() * 60 + ist.getUTCMinutes();
    if (mins < 9 * 60 + 30 || mins > 15 * 60 + 16) return;
    const sec = ist.getUTCSeconds();
    if (mins % 15 === 0 && sec >= 2 && sec <= 12) {
      const barKey = `${ist.toISOString().slice(0, 10)} ${String(ist.getUTCHours()).padStart(2, '0')}:${String(ist.getUTCMinutes()).padStart(2, '0')} IST`;
      if (state.lastBarKey !== barKey) {
        runOrchestratorBarCloseTick();
      }
    }
  }, 5_000);
  if (typeof barCloseTimer.unref === 'function') {
    barCloseTimer.unref();
  }
}
