import fs from 'node:fs';
import path from 'node:path';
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
  beAfterT1: true,
  lockT1AfterT2: true,
  maxOpenPositions: 5,
  capitalInr: 500000,
  riskPctPerTrade: 1.0,
  fixedRiskInr: null,
  telegramAlertsEnabled: true,
};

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
  priceKind?: 'OPTION' | 'SPOT';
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

export function getOrb15mSleeveStatus() {
  return {
    config: { ...state.config },
    lastTickAtIso: state.lastTickAtIso,
    lastBarKey: state.lastBarKey,
    ticksExecuted: state.ticksExecuted,
    stats: getOrb15mSleeveStats(),
    openPositions: state.positions.filter((p) => p.status === 'OPEN'),
    closedPositions: state.positions.filter((p) => p.status === 'CLOSED').slice(0, 150),
  };
}

export function updateOrb15mSleeveConfig(patch: Partial<Orb15mSleeveConfig>) {
  const next: Orb15mSleeveConfig = {
    ...state.config,
    ...patch,
  };
  next.enabled = Boolean(next.enabled);
  next.minStars = Math.max(1, Math.min(7, Math.round(Number(next.minStars ?? 5))));
  next.slPct = Math.max(0, Math.min(90, Number(next.slPct ?? 20)));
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
  if (!/^\d{2}:\d{2}$/.test(next.cutoffIst)) {
    next.cutoffIst = '13:30';
  }
  state.config = next;
  persistState();
  return getOrb15mSleeveStatus();
}

export function squareOffOrb15mSleeve(reason = 'MANUAL_SQUARE_OFF') {
  const nowIso = new Date().toISOString();
  const clock = getIstClockNow();
  const istTime = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(11, 16);
  let closedCount = 0;
  for (const p of state.positions) {
    if (p.status !== 'OPEN') continue;
    p.status = 'CLOSED';
    p.exitReason = reason;
    p.exitTimeIst = `${clock.dateKey} ${istTime}`;
    p.realizedPnlPct = Number(p.currentGainPct.toFixed(2));
    p.closedAtIso = nowIso;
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
      if (hasRealOptEntry && looksLikeSpotMismatch) {
        p.entryOptionPrice = match.entryOptionPrice!;
        p.priceKind = 'OPTION';
        p.suggestedUnits = computeSuggestedUnits(p.entryOptionPrice, p.slPct, p.riskBudgetInr);
      } else if (!p.priceKind && hasRealOptEntry) {
        p.priceKind = 'OPTION';
      }

      const optGain =
        typeof match.optionCurrentGainPct === 'number' && Number.isFinite(match.optionCurrentGainPct)
          ? match.optionCurrentGainPct
          : typeof match.peakOptionGainPct === 'number' && Number.isFinite(match.peakOptionGainPct)
            ? match.peakOptionGainPct
            : p.currentGainPct;
      p.currentGainPct = Number(optGain.toFixed(2));
      p.peakGainPct = Math.max(p.peakGainPct, p.currentGainPct);
      if (typeof match.currentOptionPrice === 'number' && match.currentOptionPrice > 0) {
        p.currentOptionPrice = match.currentOptionPrice;
      }

      const [t1, t2, t3] = p.targetsPct;
      if (!p.t1Hit && p.currentGainPct >= t1) {
        p.t1Hit = true;
        if (state.config.beAfterT1) p.activeSlPct = Math.max(p.activeSlPct, 0);
        sendSleeveTelegram(
          `🎯 <b>[ORB-15M-5★] T1 HIT — ${p.ticker} (${p.side})</b>\nGain: <b>+${p.currentGainPct}%</b> (Target +${t1}%)\nSL moved to: <b>${p.activeSlPct === 0 ? 'BREAKEVEN (0%)' : `${p.activeSlPct}%`}</b>`,
        );
      }
      if (!p.t2Hit && p.currentGainPct >= t2) {
        p.t2Hit = true;
        if (state.config.lockT1AfterT2) p.activeSlPct = Math.max(p.activeSlPct, t1);
        sendSleeveTelegram(
          `🚀 <b>[ORB-15M-5★] T2 HIT — ${p.ticker} (${p.side})</b>\nGain: <b>+${p.currentGainPct}%</b> (Target +${t2}%)\nSL locked at: <b>+${p.activeSlPct}%</b>`,
        );
      }
      if (!p.t3Hit && p.currentGainPct >= t3) {
        p.t3Hit = true;
        p.status = 'CLOSED';
        p.exitReason = `T3_HIT (+${t3}%)`;
        p.exitTimeIst = state.lastBarKey;
        p.realizedPnlPct = p.currentGainPct;
        p.closedAtIso = nowIso;
        closed += 1;
        sendSleeveTelegram(
          `🏆 <b>[ORB-15M-5★] T3 TARGET EXIT — ${p.ticker} (${p.side})</b>\nRealized: <b>+${p.realizedPnlPct}%</b>`,
        );
        continue;
      }

      // Check SL / BE / Locked T1 stop
      const stopEnabled = p.slPct > 0 || p.t1Hit || p.t2Hit;
      if (stopEnabled && p.currentGainPct <= p.activeSlPct) {
        p.status = 'CLOSED';
        p.exitReason = p.t2Hit ? 'TRAIL_T1_LOCK' : p.t1Hit ? 'BE_STOP' : `SL_HIT (${p.activeSlPct}%)`;
        p.exitTimeIst = state.lastBarKey;
        p.realizedPnlPct = p.currentGainPct;
        p.closedAtIso = nowIso;
        closed += 1;
        sendSleeveTelegram(
          `🛑 <b>[ORB-15M-5★] ${p.exitReason} — ${p.ticker} (${p.side})</b>\nRealized: <b>${p.realizedPnlPct >= 0 ? '+' : ''}${p.realizedPnlPct}%</b>`,
        );
        continue;
      }

      // Sync underlying CLOSED status
      if (match.status === 'CLOSED') {
        p.status = 'CLOSED';
        p.exitReason = 'UNDERLYING_CLOSED';
        p.exitTimeIst = state.lastBarKey;
        p.realizedPnlPct = p.currentGainPct;
        p.closedAtIso = nowIso;
        closed += 1;
      }
    }
  }

  // 2) Open fresh pure 15m ORB 5★+ trades
  if (!state.config.enabled) {
    persistState();
    return { opened, closed, skipped };
  }

  const seenSet = new Set(state.seenKeys);
  const targets = ORB_TARGET_LADDERS[state.config.targetPreset];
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
    const units = computeSuggestedUnits(entryPx, state.config.slPct, riskBudgetInr);

    const pos: Orb15mSleevePosition = {
      id: `orb5_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      idempotencyKey: idemKey,
      ticker: s.ticker.toUpperCase(),
      side: s.side === 'SHORT' ? 'SHORT' : 'LONG',
      stars: s.stars ?? 0,
      sector: s.sector ?? 'Unknown',
      entryDateIst: s.entryDateIst,
      entryTimeIst: s.entryTimeIst,
      entryOptionPrice: entryPx,
      currentOptionPrice: entryPx,
      priceKind,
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
