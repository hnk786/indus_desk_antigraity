import fs from 'node:fs';
import path from 'node:path';
import {
  buildDailyMetricsSeries,
  computeDailyCapitalMetrics,
  computeDiscreteLotTranches,
  computeTradeMarginAndPnl,
  evaluateQuantTrancheOutcome,
  formatIstParts,
  getTodayIstDateKey,
  isQuantExitMode,
  parseContractKey,
  QUANT_EXIT_MODE_LOTS,
  type CapitalMetricRow,
  type QuantExitMode,
  type TrancheLegRecord,
} from '../../shared/paperTradeMetrics.ts';
import { clampSlPct, parseAndValidateTargetLadder } from '../../shared/quantTargetPresets.ts';
import { resolveCachedFnoLotSize } from './fnoInstrumentResolver.ts';
import type { ApexDeskSetup } from './apexDeskService.ts';
import { getIstClockNow } from './nseMarketClock.ts';
import { emitAlert } from './alertHubService.ts';

export type OrbTargetPreset = '5_15_25' | '10_20_30' | '15_30_50';

export const ORB_TARGET_LADDERS: Record<OrbTargetPreset, [number, number, number]> = {
  '5_15_25': [5, 15, 25],
  '10_20_30': [10, 20, 30],
  '15_30_50': [15, 30, 50],
};

export interface Orb15mSleeveConfig {
  enabled: boolean;
  minStars: number;
  cutoffIst: string; // HH:MM, default '13:30'
  slPct: number; // variable option SL% (0 = disabled / no SL)
  targetPreset: OrbTargetPreset;
  customTargetsPct?: [number, number, number] | null;
  sizingMode?: 'LOT_MULTIPLE' | 'FIXED_RISK';
  exitMode?: QuantExitMode;
  lotMultiplier?: number;
  beBufferPct?: number;
  roundTripCostPct?: number;
  beAfterT1: boolean;
  lockT1AfterT2: boolean;
  maxOpenPositions: number;
  capitalInr: number;
  riskPctPerTrade: number; // variable sizing (% of capital)
  fixedRiskInr: number | null; // optional explicit ₹ risk override
  telegramAlertsEnabled: boolean;
}

export const DEFAULT_ORB_SLEEVE_CONFIG: Orb15mSleeveConfig = {
  enabled: true,
  minStars: 5,
  cutoffIst: '13:30',
  slPct: 20,
  targetPreset: '10_20_30',
  customTargetsPct: null,
  sizingMode: 'LOT_MULTIPLE',
  exitMode: 'WHOLE_LOT_TRAIL',
  lotMultiplier: 1,
  beBufferPct: 0,
  roundTripCostPct: 1.5,
  beAfterT1: true,
  lockT1AfterT2: true,
  maxOpenPositions: 5,
  capitalInr: 500000,
  riskPctPerTrade: 1.0,
  fixedRiskInr: null,
  telegramAlertsEnabled: true,
};

export function getEffectiveSleeveTargets(cfg: Orb15mSleeveConfig): [number, number, number] {
  const custom = cfg.customTargetsPct;
  if (
    Array.isArray(custom) &&
    custom.length === 3 &&
    custom.every((v) => typeof v === 'number' && Number.isFinite(v)) &&
    custom[0] >= 1 &&
    custom[1] > custom[0] &&
    custom[2] > custom[1] &&
    custom[2] <= 500
  ) {
    return [Number(custom[0]), Number(custom[1]), Number(custom[2])];
  }
  return [...ORB_TARGET_LADDERS[cfg.targetPreset]] as [number, number, number];
}

export interface Orb15mSleevePosition {
  id: string;
  idempotencyKey: string;
  ticker: string;
  side: 'LONG' | 'SHORT';
  stars: number;
  sector: string;
  entryDateIst: string;
  entryTimeIst: string;
  entryOptionPrice: number;
  currentOptionPrice: number;
  exitOptionPrice?: number | null;
  priceKind?: 'OPTION' | 'SPOT';
  contractKey?: string | null;
  optionType?: 'CE' | 'PE' | null;
  strike?: number | null;
  expiryDateIst?: string | null;
  contractLabel?: string | null;
  signalTimeIst?: string | null;
  exitDateIst?: string | null;
  marginRequiredInr?: number | null;
  pnlInr?: number | null;
  lotSize?: number | null;
  lots?: number | null;
  exitMode?: QuantExitMode;
  costPct?: number;
  trancheLegs?: TrancheLegRecord[];
  currentGainPct: number;
  peakGainPct: number;
  slPct: number;
  activeSlPct: number; // negative for SL, 0 for BE, positive for locked T1
  targetsPct: [number, number, number];
  t1Hit: boolean;
  t2Hit: boolean;
  t3Hit: boolean;
  riskBudgetInr: number;
  suggestedUnits: number;
  status: 'OPEN' | 'CLOSED';
  exitReason: string | null;
  exitTimeIst: string | null;
  realizedPnlPct: number | null;
  openedAtIso: string;
  closedAtIso: string | null;
}

export interface Orb15mSleeveState {
  config: Orb15mSleeveConfig;
  lastTickAtIso: string | null;
  lastBarKey: string | null;
  ticksExecuted: number;
  seenKeys: string[];
  positions: Orb15mSleevePosition[];
}

const DATA_FILE = path.join(process.cwd(), 'server', 'data', 'orb-15m-5star-sleeve.json');

let state: Orb15mSleeveState = loadState();

function loadState(): Orb15mSleeveState {
  if (process.env.NODE_TEST_CONTEXT) {
    return {
      config: { ...DEFAULT_ORB_SLEEVE_CONFIG },
      lastTickAtIso: null,
      lastBarKey: null,
      ticksExecuted: 0,
      seenKeys: [],
      positions: [],
    };
  }
  try {
    if (fs.existsSync(DATA_FILE)) {
      const raw = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')) as Partial<Orb15mSleeveState>;
      return {
        config: { ...DEFAULT_ORB_SLEEVE_CONFIG, ...(raw.config ?? {}) },
        lastTickAtIso: raw.lastTickAtIso ?? null,
        lastBarKey: raw.lastBarKey ?? null,
        ticksExecuted: Number(raw.ticksExecuted ?? 0),
        seenKeys: Array.isArray(raw.seenKeys) ? raw.seenKeys.slice(-5000) : [],
        positions: Array.isArray(raw.positions) ? raw.positions : [],
      };
    }
  } catch {
    // start clean if corrupted
  }
  return {
    config: { ...DEFAULT_ORB_SLEEVE_CONFIG },
    lastTickAtIso: null,
    lastBarKey: null,
    ticksExecuted: 0,
    seenKeys: [],
    positions: [],
  };
}

function persistState(): void {
  if (process.env.NODE_TEST_CONTEXT) return;
  try {
    fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true });
    fs.writeFileSync(
      DATA_FILE,
      JSON.stringify({ ...state, seenKeys: state.seenKeys.slice(-5000) }, null, 2),
      'utf8',
    );
  } catch {
    // ignore disk errors safely
  }
}

function parseHhmm(hhmm: string): number {
  const m = String(hhmm).match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return 1330;
  return Number(m[1]) * 100 + Number(m[2]);
}

function computeRiskBudget(cfg: Orb15mSleeveConfig): number {
  if (cfg.fixedRiskInr !== null && Number.isFinite(cfg.fixedRiskInr) && cfg.fixedRiskInr > 0) {
    return Math.round(cfg.fixedRiskInr);
  }
  return Math.max(500, Math.round((cfg.capitalInr * cfg.riskPctPerTrade) / 100));
}

function computeSuggestedUnits(entryPx: number, slPct: number, riskBudgetInr: number): number {
  const effSlPct = slPct > 0 ? slPct : 25; // fallback divisor when No-SL enabled
  const riskPerUnit = Math.max(0.5, (entryPx * effSlPct) / 100);
  return Math.max(1, Math.floor(riskBudgetInr / riskPerUnit));
}

function resolveSleeveSizing(params: {
  ticker: string;
  entryPx: number;
  slPct: number;
  riskBudgetInr: number;
  cfg: Orb15mSleeveConfig;
}): { units: number; lotSize: number | null; lots: number; exitMode: QuantExitMode } {
  const exitMode: QuantExitMode = isQuantExitMode(params.cfg.exitMode) ? params.cfg.exitMode : 'WHOLE_LOT_TRAIL';
  const sizingMode = params.cfg.sizingMode ?? 'LOT_MULTIPLE';
  const lotMult = Math.max(1, Math.min(50, Math.round(Number(params.cfg.lotMultiplier ?? 1) || 1)));
  const cachedLot = resolveCachedFnoLotSize(params.ticker);
  if (sizingMode === 'LOT_MULTIPLE' && cachedLot && cachedLot > 0) {
    const { totalLots } = computeDiscreteLotTranches(exitMode, lotMult);
    return {
      units: totalLots * cachedLot,
      lotSize: cachedLot,
      lots: totalLots,
      exitMode,
    };
  }
  const rawUnits = computeSuggestedUnits(params.entryPx, params.slPct, params.riskBudgetInr);
  if (cachedLot && cachedLot > 0) {
    const lots = Math.max(1, Math.floor(rawUnits / cachedLot));
    return { units: lots * cachedLot, lotSize: cachedLot, lots, exitMode };
  }
  const { totalLots } = computeDiscreteLotTranches(exitMode, lotMult);
  return { units: rawUnits, lotSize: null, lots: totalLots, exitMode };
}

function sendSleeveTelegram(html: string): void {
  if (!state.config.telegramAlertsEnabled || process.env.NODE_TEST_CONTEXT) return;
  const plain = html.replace(/<[^>]+>/g, '').trim();
  const title = plain.split('\n')[0] || '15m ORB 5★+ Alert';
  emitAlert({
    section: 'AUTOPILOT_ORB_SLEEVE',
    severity: 'TRADE',
    title,
    body: plain,
    htmlBody: html,
    cooldownMs: 0,
  });
}

export function getOrb15mSleeveStats() {
  const closed = state.positions.filter((p) => p.status === 'CLOSED');
  const open = state.positions.filter((p) => p.status === 'OPEN');
  let wins = 0;
  let losses = 0;
  let grossWin = 0;
  let grossLoss = 0;
  for (const t of closed) {
    const pnl = t.realizedPnlPct ?? 0;
    if (pnl > 0) {
      wins += 1;
      grossWin += pnl;
    } else if (pnl < 0) {
      losses += 1;
      grossLoss += Math.abs(pnl);
    }
  }
  const total = closed.length;
  return {
    openCount: open.length,
    closedCount: total,
    wins,
    losses,
    winRatePct: total > 0 ? Number(((wins / total) * 100).toFixed(1)) : 0,
    profitFactor: grossLoss > 0 ? Number((grossWin / grossLoss).toFixed(2)) : grossWin > 0 ? 99 : null,
    netPnlPct: Number((grossWin - grossLoss).toFixed(2)),
    avgPnlPct: total > 0 ? Number(((grossWin - grossLoss) / total).toFixed(2)) : 0,
  };
}

function isLegacySpotMismatch(p: Orb15mSleevePosition): boolean {
  if (p.priceKind === 'SPOT') return true;
  if (!p.priceKind && p.currentOptionPrice > 0 && p.entryOptionPrice > p.currentOptionPrice * 5) return true;
  if (!p.priceKind && p.entryOptionPrice >= 200 && p.currentOptionPrice === p.entryOptionPrice && !p.contractKey) return true;
  return false;
}

function enrichSleevePosition(p: Orb15mSleevePosition): Orb15mSleevePosition {
  const parsed = parseContractKey(p.contractKey);
  const optionType = p.optionType ?? parsed.optionType;
  const strike = p.strike ?? parsed.strike;
  const expiryDateIst = p.expiryDateIst ?? parsed.expiryDateIst;
  const contractLabel =
    p.contractLabel ??
    (strike !== null && optionType ? `${p.ticker} ${strike} ${optionType}` : null);
  const isSpot = isLegacySpotMismatch(p);
  const effectiveGain = p.status === 'CLOSED' ? (p.realizedPnlPct ?? p.currentGainPct) : p.currentGainPct;
  const calc = computeTradeMarginAndPnl({
    strategyType: 'OPTION_BUY',
    entryOptionPrice: p.entryOptionPrice,
    qty: p.suggestedUnits,
    gainPct: effectiveGain,
    strike,
    priceKind: isSpot ? 'SPOT' : 'OPTION',
  });
  const closedParts = p.status === 'CLOSED' && p.closedAtIso ? formatIstParts(p.closedAtIso) : null;
  return {
    ...p,
    optionType,
    strike,
    expiryDateIst,
    contractLabel,
    signalTimeIst: p.signalTimeIst ?? p.entryTimeIst,
    exitDateIst: p.exitDateIst ?? closedParts?.dateIst ?? null,
    exitTimeIst: p.exitTimeIst ?? closedParts?.timeIst ?? null,
    exitOptionPrice:
      p.status === 'CLOSED'
        ? (p.exitOptionPrice ?? (isSpot ? null : p.currentOptionPrice))
        : null,
    priceKind: isSpot ? 'SPOT' : 'OPTION',
    marginRequiredInr: calc.marginRequiredInr,
    pnlInr: calc.pnlInr,
  };
}

function stampSleeveClose(p: Orb15mSleevePosition, exitReason: string): void {
  const nowIso = new Date().toISOString();
  const ist = formatIstParts(nowIso);
  p.status = 'CLOSED';
  p.exitReason = exitReason;
  p.exitDateIst = ist?.dateIst ?? p.entryDateIst;
  p.exitTimeIst = ist?.timeIst ?? state.lastBarKey;
  p.realizedPnlPct = Number(p.currentGainPct.toFixed(2));
  p.exitOptionPrice = isLegacySpotMismatch(p) ? null : Number(p.currentOptionPrice.toFixed(2));
  p.closedAtIso = nowIso;
  const calc = computeTradeMarginAndPnl({
    strategyType: 'OPTION_BUY',
    entryOptionPrice: p.entryOptionPrice,
    qty: p.suggestedUnits,
    gainPct: p.realizedPnlPct,
    strike: p.strike ?? parseContractKey(p.contractKey).strike,
    priceKind: isLegacySpotMismatch(p) ? 'SPOT' : 'OPTION',
  });
  p.marginRequiredInr = calc.marginRequiredInr;
  p.pnlInr = calc.pnlInr;
}

export function getOrb15mSleeveStatus() {
  const enrichedAll = state.positions.map(enrichSleevePosition);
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
    gainPct: p.status === 'CLOSED' ? (p.realizedPnlPct ?? p.currentGainPct) : p.currentGainPct,
    isSpotFallback: p.priceKind === 'SPOT',
  }));
  const todayIst = getTodayIstDateKey();
  return {
    config: { ...state.config },
    lastTickAtIso: state.lastTickAtIso,
    lastBarKey: state.lastBarKey,
    ticksExecuted: state.ticksExecuted,
    stats: getOrb15mSleeveStats(),
    dailyMetrics: {
      today: computeDailyCapitalMetrics(metricRows, todayIst),
      byDay: buildDailyMetricsSeries(metricRows).slice(0, 30),
    },
    openPositions: enrichedAll.filter((p) => p.status === 'OPEN'),
    closedPositions: enrichedAll.filter((p) => p.status === 'CLOSED').slice(0, 150),
  };
}

export function updateOrb15mSleeveConfig(patch: Partial<Orb15mSleeveConfig>) {
  const next: Orb15mSleeveConfig = {
    ...state.config,
    ...patch,
  };
  next.enabled = Boolean(next.enabled);
  next.minStars = Math.max(1, Math.min(7, Math.round(Number(next.minStars ?? 5))));
  next.slPct = Number.isFinite(Number(next.slPct)) ? Math.max(0, Math.min(90, Number(next.slPct))) : 20;
  next.maxOpenPositions = Math.max(1, Math.min(25, Math.round(Number(next.maxOpenPositions ?? 5))));
  next.capitalInr = Math.max(10000, Number(next.capitalInr ?? 500000));
  next.riskPctPerTrade = Math.max(0.1, Math.min(25, Number(next.riskPctPerTrade ?? 1)));
  next.fixedRiskInr =
    patch.fixedRiskInr === null
      ? null
      : patch.fixedRiskInr !== undefined && Number(patch.fixedRiskInr) > 0
        ? Math.round(Number(patch.fixedRiskInr))
        : state.config.fixedRiskInr;
  if (!['5_15_25', '10_20_30', '15_30_50'].includes(next.targetPreset)) {
    next.targetPreset = '10_20_30';
  }
  next.sizingMode = next.sizingMode === 'FIXED_RISK' ? 'FIXED_RISK' : 'LOT_MULTIPLE';
  next.exitMode = isQuantExitMode(next.exitMode) ? next.exitMode : 'WHOLE_LOT_TRAIL';
  next.lotMultiplier = Math.max(1, Math.min(50, Math.round(Number(next.lotMultiplier ?? 1) || 1)));
  next.beBufferPct = Math.max(0, Math.min(20, Number(Number(next.beBufferPct ?? 0).toFixed(2)) || 0));
  next.roundTripCostPct = Math.max(0, Math.min(5, Number(Number(next.roundTripCostPct ?? 1.5).toFixed(2))));
  if (!Number.isFinite(next.roundTripCostPct)) next.roundTripCostPct = 1.5;
  if (patch.customTargetsPct === null) {
    next.customTargetsPct = null;
  } else if (Array.isArray(patch.customTargetsPct) && patch.customTargetsPct.length === 3) {
    const parsed = patch.customTargetsPct.map((v) => Number(v));
    if (
      parsed.every((v) => Number.isFinite(v)) &&
      parsed[0] >= 1 &&
      parsed[1] > parsed[0] &&
      parsed[2] > parsed[1] &&
      parsed[2] <= 500
    ) {
      next.customTargetsPct = [parsed[0], parsed[1], parsed[2]];
    } else {
      next.customTargetsPct = parseAndValidateTargetLadder(parsed, '15m');
    }
  }
  if (!/^\d{2}:\d{2}$/.test(next.cutoffIst)) {
    next.cutoffIst = '13:30';
  }
  state.config = next;
  persistState();
  return getOrb15mSleeveStatus();
}

export function recalcOrbSleevePreview(override?: Partial<Orb15mSleeveConfig> & { dateIst?: string }) {
  const baseCfg: Orb15mSleeveConfig = {
    ...DEFAULT_ORB_SLEEVE_CONFIG,
    ...state.config,
  };
  const effCfg: Orb15mSleeveConfig = {
    ...baseCfg,
    ...(override ?? {}),
  };
  effCfg.slPct = Number.isFinite(Number(effCfg.slPct))
    ? (Number(effCfg.slPct) <= 0 ? 0 : clampSlPct(Number(effCfg.slPct), '15m'))
    : baseCfg.slPct;
  effCfg.sizingMode = effCfg.sizingMode === 'FIXED_RISK' ? 'FIXED_RISK' : 'LOT_MULTIPLE';
  effCfg.exitMode = isQuantExitMode(effCfg.exitMode) ? effCfg.exitMode : 'WHOLE_LOT_TRAIL';
  effCfg.lotMultiplier = Math.max(1, Math.min(50, Math.round(Number(effCfg.lotMultiplier ?? 1) || 1)));
  effCfg.beBufferPct = Math.max(0, Math.min(20, Number(effCfg.beBufferPct ?? 0) || 0));
  effCfg.roundTripCostPct = Math.max(0, Math.min(5, Number(effCfg.roundTripCostPct ?? 1.5)));
  if (!Number.isFinite(effCfg.roundTripCostPct)) effCfg.roundTripCostPct = 1.5;

  const effTargets = getEffectiveSleeveTargets(effCfg);
  const enrichedAll = state.positions.map(enrichSleevePosition);
  const allDates = Array.from(new Set(enrichedAll.map((p) => p.entryDateIst).filter(Boolean))).sort().reverse();
  const todayIst = getTodayIstDateKey();
  const targetDate =
    override?.dateIst ||
    (allDates.includes(todayIst) ? todayIst : allDates[0] ?? todayIst);
  const dayTrades = enrichedAll.filter((p) => p.entryDateIst === targetDate);

  const baselineRows: CapitalMetricRow[] = dayTrades.map((p) => ({
    id: p.id,
    dateIst: p.entryDateIst,
    status: p.status,
    openedAtIso: p.openedAtIso,
    closedAtIso: p.closedAtIso,
    entryTimeIst: p.entryTimeIst,
    exitTimeIst: p.exitTimeIst,
    marginRequiredInr: p.marginRequiredInr ?? null,
    pnlInr: p.pnlInr ?? null,
    gainPct: p.status === 'CLOSED' ? (p.realizedPnlPct ?? p.currentGainPct) : p.currentGainPct,
    isSpotFallback: p.priceKind === 'SPOT',
  }));

  const recalcTrades = dayTrades.map((p) => {
    const isSpot = p.priceKind === 'SPOT';
    const rawGrossCurrent =
      p.entryOptionPrice > 0 && p.currentOptionPrice > 0 && !isSpot
        ? ((p.currentOptionPrice - p.entryOptionPrice) / p.entryOptionPrice) * 100
        : p.status === 'CLOSED'
          ? (p.realizedPnlPct ?? p.currentGainPct)
          : p.currentGainPct;
    const peakGross = Math.max(p.peakGainPct, rawGrossCurrent);
    const resolvedLot = p.lotSize ?? resolveCachedFnoLotSize(p.ticker) ?? Math.max(1, p.suggestedUnits);
    const sizing = resolveSleeveSizing({
      ticker: p.ticker,
      entryPx: p.entryOptionPrice,
      slPct: effCfg.slPct,
      riskBudgetInr: computeRiskBudget(effCfg),
      cfg: effCfg,
    });
    const effLotSize = effCfg.sizingMode === 'LOT_MULTIPLE' ? resolvedLot : (sizing.lotSize ?? resolvedLot);
    const outcome = evaluateQuantTrancheOutcome({
      entryOptionPrice: p.entryOptionPrice,
      currentGrossGainPct: rawGrossCurrent,
      peakGrossGainPct: peakGross,
      targetsPct: effTargets,
      initialSlPct: effCfg.slPct,
      exitMode: effCfg.exitMode!,
      lotMultiplier:
        effCfg.sizingMode === 'LOT_MULTIPLE'
          ? effCfg.lotMultiplier!
          : Math.max(1, Math.round(sizing.lots / QUANT_EXIT_MODE_LOTS[effCfg.exitMode!])),
      lotSize: effLotSize,
      beAfterT1: effCfg.beAfterT1,
      lockT1AfterT2: effCfg.lockT1AfterT2,
      beBufferPct: effCfg.beBufferPct!,
      roundTripCostPct: effCfg.roundTripCostPct!,
      isUnderlyingClosed: p.status === 'CLOSED',
    });
    return {
      id: p.id,
      ticker: p.ticker,
      contractLabel: p.contractLabel ?? `${p.ticker} ${p.side}`,
      isSpotFallback: isSpot,
      lots: outcome.totalLots,
      lotSize: effLotSize,
      qty: outcome.qty,
      marginRequiredInr: isSpot ? null : outcome.marginRequiredInr,
      pnlInr: isSpot ? null : outcome.pnlInr,
      netGainPct: outcome.netGainPct,
      status: outcome.status,
      exitReason: outcome.exitReason,
      trancheLegs: outcome.trancheLegs,
      row: {
        id: p.id,
        dateIst: p.entryDateIst,
        status: outcome.status,
        openedAtIso: p.openedAtIso,
        closedAtIso: p.closedAtIso,
        entryTimeIst: p.entryTimeIst,
        exitTimeIst: p.exitTimeIst,
        marginRequiredInr: isSpot ? null : outcome.marginRequiredInr,
        pnlInr: isSpot ? null : outcome.pnlInr,
        gainPct: outcome.netGainPct,
        isSpotFallback: isSpot,
      } as CapitalMetricRow,
    };
  });

  const whatIf = computeDailyCapitalMetrics(recalcTrades.map((t) => t.row), targetDate);
  return {
    ok: true as const,
    dateIst: targetDate,
    availableDates: allDates.slice(0, 30),
    exitMode: effCfg.exitMode!,
    sizingMode: effCfg.sizingMode!,
    lotMultiplier: effCfg.lotMultiplier!,
    slPct: effCfg.slPct,
    targetsPct: effTargets,
    beBufferPct: effCfg.beBufferPct!,
    roundTripCostPct: effCfg.roundTripCostPct!,
    current: computeDailyCapitalMetrics(baselineRows, targetDate),
    whatIf,
    preview: whatIf,
    trades: recalcTrades.map(({ row: _r, ...rest }) => rest),
  };
}

export function squareOffOrb15mSleeve(reason = 'MANUAL_SQUARE_OFF') {
  let closedCount = 0;
  for (const p of state.positions) {
    if (p.status !== 'OPEN') continue;
    stampSleeveClose(p, reason);
    closedCount += 1;
  }
  persistState();
  return { closedCount, status: getOrb15mSleeveStatus() };
}

export function resetOrb15mSleeveForTest(cfgPatch?: Partial<Orb15mSleeveConfig>) {
  state = {
    config: { ...DEFAULT_ORB_SLEEVE_CONFIG, ...(cfgPatch ?? {}) },
    lastTickAtIso: null,
    lastBarKey: null,
    ticksExecuted: 0,
    seenKeys: [],
    positions: [],
  };
}

/**
 * Evaluates all open positions (SL, BE, T1/T2/T3) and opens new pure 15m ORB 5★+ paper trades.
 */
export function runOrb15mSleeveTick(
  deskSetups: ApexDeskSetup[],
  opts?: { currentDateIst?: string; currentHhmm?: number; ignoreCutoff?: boolean },
): { opened: number; closed: number; skipped: number } {
  const clock = getIstClockNow();
  const todayIst = opts?.currentDateIst ?? clock.dateKey;
  const nowHhmm = opts?.currentHhmm ?? clock.hhmm;
  const cutoffHhmm = parseHhmm(state.config.cutoffIst);

  state.lastTickAtIso = new Date().toISOString();
  state.lastBarKey = `${todayIst} ${String(Math.floor(nowHhmm / 100)).padStart(2, '0')}:${String(nowHhmm % 100).padStart(2, '0')} IST`;
  state.ticksExecuted += 1;

  const byKey = new Map<string, ApexDeskSetup>();
  for (const s of deskSetups) {
    byKey.set(`${s.ticker.toUpperCase()}|${s.timeframe}|${s.side}|${s.entryDateIst}|${s.entryTimeIst}`, s);
  }

  let closed = 0;
  let opened = 0;
  let skipped = 0;
  const nowIso = new Date().toISOString();

  // 1) Monitor open positions
  for (const p of state.positions) {
    if (p.status !== 'OPEN') continue;
    const match = byKey.get(`${p.ticker.toUpperCase()}|15m|${p.side}|${p.entryDateIst}|${p.entryTimeIst}`);
    if (match) {
      // Auto-repair positions that opened on SPOT fallback once a real broker option quote arrives
      const hasRealOptEntry = typeof match.entryOptionPrice === 'number' && match.entryOptionPrice > 0;
      const hasRealOptCurr = typeof match.currentOptionPrice === 'number' && match.currentOptionPrice > 0;
      const looksLikeSpotMismatch =
        p.priceKind === 'SPOT' ||
        (hasRealOptCurr && p.entryOptionPrice > match.currentOptionPrice! * 5) ||
        (hasRealOptEntry && p.entryOptionPrice > match.entryOptionPrice! * 5);
      if (match.contractKey && !p.contractKey) {
        const parsed = parseContractKey(match.contractKey);
        p.contractKey = match.contractKey;
        p.optionType = parsed.optionType;
        p.strike = parsed.strike;
        p.expiryDateIst = match.expiryDateIst ?? parsed.expiryDateIst;
        p.contractLabel =
          parsed.strike !== null && parsed.optionType ? `${p.ticker} ${parsed.strike} ${parsed.optionType}` : null;
      }
      if (hasRealOptEntry && looksLikeSpotMismatch) {
        p.entryOptionPrice = match.entryOptionPrice!;
        p.priceKind = 'OPTION';
        const resized = resolveSleeveSizing({
          ticker: p.ticker,
          entryPx: p.entryOptionPrice,
          slPct: p.slPct,
          riskBudgetInr: p.riskBudgetInr,
          cfg: state.config,
        });
        p.suggestedUnits = resized.units;
        p.lotSize = resized.lotSize;
        p.lots = resized.lots;
      } else if (!p.priceKind && hasRealOptEntry) {
        p.priceKind = 'OPTION';
      }

      const grossGain =
        typeof match.optionCurrentGainPct === 'number' && Number.isFinite(match.optionCurrentGainPct)
          ? match.optionCurrentGainPct
          : typeof match.peakOptionGainPct === 'number' && Number.isFinite(match.peakOptionGainPct)
            ? match.peakOptionGainPct
            : p.currentGainPct;
      if (typeof match.currentOptionPrice === 'number' && match.currentOptionPrice > 0) {
        p.currentOptionPrice = match.currentOptionPrice;
      }
      const prevT1 = p.t1Hit;
      const prevT2 = p.t2Hit;
      p.peakGainPct = Math.max(p.peakGainPct, Number(grossGain.toFixed(2)));

      const posMode: QuantExitMode = isQuantExitMode(p.exitMode)
        ? p.exitMode
        : isQuantExitMode(state.config.exitMode)
          ? state.config.exitMode
          : 'WHOLE_LOT_TRAIL';
      const posLotSize = p.lotSize ?? resolveCachedFnoLotSize(p.ticker) ?? Math.max(1, p.suggestedUnits);
      const posBaseLots = QUANT_EXIT_MODE_LOTS[posMode];
      const posLots = p.lots ?? posBaseLots;
      const posMult = Math.max(1, Math.round(posLots / posBaseLots));
      const posCostPct = typeof p.costPct === 'number' ? p.costPct : (state.config.roundTripCostPct ?? 1.5);
      const posBeBuffer = state.config.beBufferPct ?? 0;

      const outcome = evaluateQuantTrancheOutcome({
        entryOptionPrice: p.entryOptionPrice,
        currentGrossGainPct: grossGain,
        peakGrossGainPct: p.peakGainPct,
        targetsPct: p.targetsPct,
        initialSlPct: p.slPct,
        exitMode: posMode,
        lotMultiplier: posMult,
        lotSize: posLotSize,
        beAfterT1: state.config.beAfterT1,
        lockT1AfterT2: state.config.lockT1AfterT2,
        beBufferPct: posBeBuffer,
        roundTripCostPct: posCostPct,
        isUnderlyingClosed: match.status === 'CLOSED',
      });

      const [t1, t2, t3] = p.targetsPct;
      p.t1Hit = p.t1Hit || p.peakGainPct >= t1;
      p.t2Hit = p.t2Hit || p.peakGainPct >= t2;
      p.t3Hit = p.t3Hit || p.peakGainPct >= t3;
      p.activeSlPct = outcome.activeSlPct !== null ? outcome.activeSlPct : -999;
      p.currentGainPct = outcome.netGainPct;
      p.marginRequiredInr = isLegacySpotMismatch(p) ? null : outcome.marginRequiredInr;
      p.pnlInr = isLegacySpotMismatch(p) ? null : outcome.pnlInr;
      p.trancheLegs = outcome.trancheLegs;

      if (!prevT1 && p.t1Hit) {
        sendSleeveTelegram(
          `🎯 <b>[ORB-15M-5★] T1 HIT — ${p.ticker} (${p.side})</b>\nGross Peak: <b>+${p.peakGainPct}%</b> (Target +${t1}%)\nSL moved to: <b>${p.activeSlPct === -999 ? 'NO SL' : p.activeSlPct === 0 ? 'BREAKEVEN (0%)' : `${p.activeSlPct}%`}</b>`,
        );
      }
      if (!prevT2 && p.t2Hit) {
        sendSleeveTelegram(
          `🚀 <b>[ORB-15M-5★] T2 HIT — ${p.ticker} (${p.side})</b>\nGross Peak: <b>+${p.peakGainPct}%</b> (Target +${t2}%)\nSL locked at: <b>${p.activeSlPct === -999 ? 'NO SL' : `+${p.activeSlPct}%`}</b>`,
        );
      }

      if (outcome.status === 'CLOSED') {
        const reason =
          outcome.exitReason === 'T3_COMPLETE'
            ? `T3_HIT (+${t3}%)`
            : outcome.exitReason === 'T1_LOCK'
              ? 'TRAIL_T1_LOCK'
              : outcome.exitReason === 'BE_STOP'
                ? 'BE_STOP'
                : outcome.exitReason === 'HARD_SL'
                  ? `SL_HIT (${p.activeSlPct}%)`
                  : 'UNDERLYING_CLOSED';
        const nowCloseIso = new Date().toISOString();
        const closeIst = formatIstParts(nowCloseIso);
        p.status = 'CLOSED';
        p.exitReason = reason;
        p.exitDateIst = closeIst?.dateIst ?? p.entryDateIst;
        p.exitTimeIst = closeIst?.timeIst ?? state.lastBarKey;
        p.realizedPnlPct = outcome.netGainPct;
        p.exitOptionPrice = isLegacySpotMismatch(p)
          ? null
          : Number((outcome.trancheLegs.filter((l) => l.leg !== 'OPEN').slice(-1)[0]?.exitPx ?? p.currentOptionPrice).toFixed(2));
        p.closedAtIso = nowCloseIso;
        closed += 1;
        sendSleeveTelegram(
          `🏁 <b>[ORB-15M-5★] ${reason} — ${p.ticker} (${p.side})</b>\nRealized (net of ${posCostPct}% cost): <b>${(p.realizedPnlPct ?? 0) >= 0 ? '+' : ''}${p.realizedPnlPct}%</b>`,
        );
        continue;
      }
    }
  }

  // 2) Open fresh pure 15m ORB 5★+ trades
  if (!state.config.enabled) {
    persistState();
    return { opened, closed, skipped };
  }

  const seenSet = new Set(state.seenKeys);
  const targets = getEffectiveSleeveTargets(state.config);
  const riskBudgetInr = computeRiskBudget(state.config);

  const openCount = () => state.positions.filter((p) => p.status === 'OPEN').length;

  for (const s of deskSetups) {
    if (s.status !== 'OPEN') continue;
    if (s.timeframe !== '15m') {
      skipped += 1;
      continue;
    }
    if (!s.altronConfluence) {
      skipped += 1;
      continue;
    }
    if ((s.stars ?? 0) < state.config.minStars) {
      skipped += 1;
      continue;
    }
    if (s.entryDateIst !== todayIst) {
      skipped += 1;
      continue;
    }
    const entryHhmm = parseHhmm(s.entryTimeIst);
    if (!opts?.ignoreCutoff && entryHhmm > cutoffHhmm) {
      skipped += 1;
      continue;
    }
    if (openCount() >= state.config.maxOpenPositions) {
      skipped += 1;
      continue;
    }

    const idemKey = `ORB15M5S|${s.ticker.toUpperCase()}|${s.side}|${s.entryDateIst}|${s.entryTimeIst}`;
    if (seenSet.has(idemKey)) {
      skipped += 1;
      continue;
    }

    const hasOptPx = typeof s.entryOptionPrice === 'number' && s.entryOptionPrice > 0;
    const entryPx = hasOptPx
      ? s.entryOptionPrice!
      : typeof s.entrySpotPrice === 'number' && s.entrySpotPrice > 0
        ? s.entrySpotPrice
        : 100;
    const priceKind: 'OPTION' | 'SPOT' = hasOptPx ? 'OPTION' : 'SPOT';
    const sizing = resolveSleeveSizing({
      ticker: s.ticker.toUpperCase(),
      entryPx,
      slPct: state.config.slPct,
      riskBudgetInr,
      cfg: state.config,
    });
    const units = sizing.units;

    const parsed = parseContractKey(s.contractKey);
    const calc = computeTradeMarginAndPnl({
      strategyType: 'OPTION_BUY',
      entryOptionPrice: entryPx,
      qty: units,
      gainPct: 0,
      strike: parsed.strike,
      priceKind,
    });
    const pos: Orb15mSleevePosition = {
      id: `orb5_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      idempotencyKey: idemKey,
      ticker: s.ticker.toUpperCase(),
      side: s.side === 'SHORT' ? 'SHORT' : 'LONG',
      stars: s.stars ?? 0,
      sector: s.sector ?? 'Unknown',
      entryDateIst: s.entryDateIst,
      entryTimeIst: s.entryTimeIst,
      signalTimeIst: s.entryTimeIst,
      entryOptionPrice: entryPx,
      currentOptionPrice: entryPx,
      exitOptionPrice: null,
      priceKind,
      contractKey: s.contractKey ?? null,
      optionType: parsed.optionType,
      strike: parsed.strike,
      expiryDateIst: s.expiryDateIst ?? parsed.expiryDateIst ?? null,
      contractLabel:
        parsed.strike !== null && parsed.optionType
          ? `${s.ticker.toUpperCase()} ${parsed.strike} ${parsed.optionType}`
          : null,
      exitDateIst: null,
      marginRequiredInr: calc.marginRequiredInr,
      pnlInr: calc.pnlInr,
      lotSize: sizing.lotSize,
      lots: sizing.lots,
      exitMode: sizing.exitMode,
      costPct: state.config.roundTripCostPct ?? 1.5,
      trancheLegs: [],
      currentGainPct: 0,
      peakGainPct: 0,
      slPct: state.config.slPct,
      activeSlPct: state.config.slPct > 0 ? -state.config.slPct : -999,
      targetsPct: [...targets] as [number, number, number],
      t1Hit: false,
      t2Hit: false,
      t3Hit: false,
      riskBudgetInr,
      suggestedUnits: units,
      status: 'OPEN',
      exitReason: null,
      exitTimeIst: null,
      realizedPnlPct: null,
      openedAtIso: nowIso,
      closedAtIso: null,
    };

    state.positions.unshift(pos);
    state.seenKeys.push(idemKey);
    seenSet.add(idemKey);
    opened += 1;

    sendSleeveTelegram(
      [
        `⚡ <b>[ORB-15M-5★] NEW PAPER ENTRY — ${pos.ticker} (${pos.side})</b>`,
        `Stars: <b>${pos.stars}★</b> | ORB ✓ | Time: <code>${pos.entryTimeIst} IST</code>`,
        `Entry: <b>₹${pos.entryOptionPrice.toFixed(2)}</b> | Units: <code>${pos.suggestedUnits}</code> (Risk ₹${pos.riskBudgetInr.toLocaleString('en-IN')})`,
        `SL: <b>${pos.slPct > 0 ? `-${pos.slPct}%` : 'NO SL'}</b> | Targets: <b>+${targets[0]}% / +${targets[1]}% / +${targets[2]}%</b>`,
      ].join('\n'),
    );
  }

  persistState();
  return { opened, closed, skipped };
}
