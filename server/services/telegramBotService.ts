import crypto from 'node:crypto';
import { BRAND } from '../../shared/brand.ts';
import { buildGiftNiftyTelegramBlock, getGiftNiftyIntelSnapshot } from './giftNiftyService.ts';
import fs from 'node:fs';
import path from 'node:path';
import type { GoogleGenAI } from '@google/genai';
import type { MarketDataset } from '../../src/types/market.ts';
import type { ForwardTickResponse, StrategyTradeRecord } from '../../src/types/strategy.ts';
import type {
  ComputedPositionSize,
  TelegramActorRole,
  TelegramBotConfig,
  TelegramBotStatusSnapshot,
  TelegramBriefKind,
  TelegramClientPrefs,
  TelegramClientSubscription,
  TelegramDispatchLogEntry,
  TelegramInviteCode,
  TelegramPriceAlert,
  TelegramRiskProfile,
} from '../../src/types/telegram.ts';
import {
  buildAplusReply,
  buildBuiltUpCycleReply,
  buildCalmZoneReply,
  buildIndexContribReply,
  buildMcxReply,
  buildMfReply,
  buildVerdictReply,
  DEFAULT_CLIENT_PREFS,
  formatClientSafeAutoPilotAlert,
  mergeTelegramConfigAdditive,
} from './telegramRedesignHelpers.ts';
import {
  computeFixedRiskPositionSize,
  computePortfolioRiskSummary,
  DEFAULT_TELEGRAM_RISK_PROFILE,
} from '../engines/risk/positionSizingEngine.ts';
import { ALL_STRATEGIES } from '../engines/strategy/index.ts';
import {
  buildAiCopilotReply,
  buildAiReportReply,
  buildCompareReply,
  buildDcfValuationReply,
  buildFiiDiiEveningDrop,
  buildFiiDiiReply,
  buildForensicsReply,
  buildMacroAndActionsReply,
  buildMarketBriefMessage,
  buildNewsAndReg30Reply,
  buildNlScreenReply,
  buildOwnerWeeklyAnalytics,
  buildRrgSectorReply,
  buildScanReply,
  buildSignalDeskIntel,
  buildStock360Reply,
  buildVgmLeaderboardReply,
  buildVolatilitySpikeAlert,
  buildWatchlistMorningDigest,
  buildWatchlistReply,
  buildWeeklyInstitutionalDigest,
  detectNewLargeDeals,
  detectNewReg30HighImpact,
  detectNewRrgFlips,
  escapeTgHtml,
  formatInrCompact,
  formatPriceInr,
  formatSignedPctStr,
  summarizeModelSignalDay,
  type SignalDeskIntel,
} from './telegramIntelligenceService.ts';

export interface InlineKeyboardButton {
  text: string;
  callback_data: string;
}

export interface InlineKeyboardMarkup {
  inline_keyboard: InlineKeyboardButton[][];
}

export function buildMenuKeyboard(role: TelegramActorRole, paused = false): InlineKeyboardMarkup {
  const rows: InlineKeyboardButton[][] = [
    [
      { text: '👑 A+++ & Edge', callback_data: 'act:aplus' },
      { text: '🔄 Built-Up Cycle', callback_data: 'act:cycle' },
    ],
    [
      { text: '🛡️ Calm Zone', callback_data: 'act:calm' },
      { text: '📊 Index Contrib & A/D', callback_data: 'act:contrib' },
    ],
    [
      { text: '🛢️ MCX F&O', callback_data: 'act:mcx' },
      { text: '💼 MF Flows', callback_data: 'act:mf:FLOWS' },
    ],
    [
      { text: '⚡ ORB Strike', callback_data: 'act:scan:altron' },
      { text: '📐 Momentum Flow', callback_data: 'act:scan:gfs' },
    ],
    [
      { text: '🏆 VGM Leaders', callback_data: 'act:vgm:A' },
      { text: '🧭 Sector RRG', callback_data: 'act:rrg' },
    ],
    [
      { text: '🏦 FII / DII', callback_data: 'act:fiidii' },
      { text: '⚙️ My Prefs', callback_data: 'act:prefs' },
    ],
  ];
  if (role === 'OWNER') {
    rows.push([
      { text: '📡 Status', callback_data: 'act:status' },
      { text: '📈 Positions', callback_data: 'act:positions' },
      { text: paused ? '▶️ Resume' : '⏸️ Pause', callback_data: paused ? 'act:resume' : 'act:pause' },
    ]);
  }
  return { inline_keyboard: rows };
}

export function buildPrefsKeyboard(prefs: TelegramClientPrefs): InlineKeyboardMarkup {
  const mark = (on: boolean) => (on ? '✅' : '⬜');
  return {
    inline_keyboard: [
      [
        { text: `${mark(prefs.briefs)} Daily Briefs`, callback_data: 'act:ptog:briefs' },
        { text: `${mark(prefs.fnoSignals)} F&O Signals`, callback_data: 'act:ptog:fnoSignals' },
      ],
      [
        { text: `${mark(prefs.aplusAlerts)} A+++ Alerts`, callback_data: 'act:ptog:aplusAlerts' },
        { text: `${mark(prefs.marketPulse)} Market Pulse`, callback_data: 'act:ptog:marketPulse' },
      ],
      [
        { text: `${mark(prefs.digestOnly)} Digest Only Mode`, callback_data: 'act:ptog:digestOnly' },
        { text: '🏠 Menu', callback_data: 'act:menu' },
      ],
    ],
  };
}

export function buildStockInlineKeyboard(ticker: string, isWatched: boolean): InlineKeyboardMarkup {
  const t = ticker.trim().toUpperCase().slice(0, 20);
  return {
    inline_keyboard: [
      [
        { text: '🚦 Verdict', callback_data: `act:verdict:${t}` },
        { text: '💼 MF Held', callback_data: `act:mf:${t}` },
      ],
      [
        { text: '⚡ ORB Strike', callback_data: `act:scan1:altron:${t}` },
        { text: '🔍 Forensics', callback_data: `act:forensics:${t}` },
      ],
      [
        { text: '💎 DCF Value', callback_data: `act:dcf:${t}` },
        { text: '📑 AI Memo', callback_data: `act:report:${t}` },
      ],
      [
        { text: isWatched ? '★ Unwatch' : '☆ Watch', callback_data: `act:wtoggle:${t}` },
        { text: '🏠 Menu', callback_data: 'act:menu' },
      ],
    ],
  };
}

export function buildVgmFilterKeyboard(): InlineKeyboardMarkup {
  return {
    inline_keyboard: [
      [
        { text: 'Grade A', callback_data: 'act:vgm:A' },
        { text: 'Grade B', callback_data: 'act:vgm:B' },
        { text: 'IT', callback_data: 'act:vgm:IT' },
        { text: 'BFSI', callback_data: 'act:vgm:BFSI' },
      ],
      [
        { text: 'Auto', callback_data: 'act:vgm:AUTO' },
        { text: 'Pharma', callback_data: 'act:vgm:PHARMA' },
        { text: '🏠 Menu', callback_data: 'act:menu' },
      ],
    ],
  };
}

export function buildSignalKeyboard(
  ticker: string,
  audience: 'OWNER' | 'CLIENT'
): InlineKeyboardMarkup {
  const t = ticker.trim().toUpperCase().slice(0, 20);
  const row1: InlineKeyboardButton[] = [
    { text: '📊 Stock 360', callback_data: `act:stock:${t}` },
    { text: '🔍 Forensics', callback_data: `act:forensics:${t}` },
    { text: '💎 Valuation', callback_data: `act:dcf:${t}` },
  ];
  const rows: InlineKeyboardButton[][] = [row1];
  if (audience === 'OWNER') {
    rows.push([
      { text: '⚡ Altron MTF', callback_data: `act:scan1:altron:${t}` },
      { text: '⏸️ Pause Signals', callback_data: 'act:pause' },
    ]);
  }
  return { inline_keyboard: rows };
}

export type PlainTextIntent =
  | { type: 'TICKER'; ticker: string }
  | { type: 'COMPARE'; tickerA: string; tickerB: string }
  | { type: 'QUESTION'; text: string }
  | { type: 'NONE' };

export function classifyPlainTextIntent(
  text: string,
  knownTickers: Set<string>
): PlainTextIntent {
  const clean = text.trim();
  if (!clean || clean.startsWith('/')) return { type: 'NONE' };

  const vsMatch = clean.match(/^(?:compare\s+)?([A-Za-z0-9&-]{2,18})\s+(?:vs\.?|and|v\/s)\s+([A-Za-z0-9&-]{2,18})$/i);
  if (vsMatch) {
    const a = vsMatch[1].toUpperCase();
    const b = vsMatch[2].toUpperCase();
    if (knownTickers.has(a) && knownTickers.has(b)) {
      return { type: 'COMPARE', tickerA: a, tickerB: b };
    }
  }

  const singleUpper = clean.toUpperCase();
  if (/^[A-Z0-9&-]{2,18}$/.test(singleUpper) && knownTickers.has(singleUpper)) {
    return { type: 'TICKER', ticker: singleUpper };
  }

  if (clean.split(/\s+/).length >= 3) {
    return { type: 'QUESTION', text: clean };
  }

  return { type: 'NONE' };
}

export function evaluatePriceAlertsForList(
  alerts: TelegramPriceAlert[] | undefined,
  priceByTicker: Map<string, number>
): TelegramPriceAlert[] {
  if (!alerts || alerts.length === 0) return [];
  const fired: TelegramPriceAlert[] = [];
  const nowIso = new Date().toISOString();
  for (const a of alerts) {
    if (a.triggered) continue;
    const cmp = priceByTicker.get(a.ticker.toUpperCase());
    if (typeof cmp !== 'number' || !Number.isFinite(cmp)) continue;
    if ((a.op === 'ABOVE' && cmp >= a.price) || (a.op === 'BELOW' && cmp <= a.price)) {
      a.triggered = true;
      a.triggeredAtIso = nowIso;
      fired.push(a);
    }
  }
  return fired;
}

const CONFIG_PATH = path.resolve(process.cwd(), 'server/data/telegram-bot-config.json');
const LOGS_PATH = path.resolve(process.cwd(), 'server/data/telegram-audit-log.json');
const MAX_LOG_ENTRIES = 250;

export function getIstDateKey(now = new Date()): string {
  const ist = new Date(now.getTime() + 330 * 60_000);
  return ist.toISOString().slice(0, 10);
}

export function getIstClockParts(now = new Date()): {
  dateKey: string;
  weekday: number; // 0=Sun..6=Sat
  minutesOfDay: number;
} {
  const ist = new Date(now.getTime() + 330 * 60_000);
  return {
    dateKey: ist.toISOString().slice(0, 10),
    weekday: ist.getUTCDay(),
    minutesOfDay: ist.getUTCHours() * 60 + ist.getUTCMinutes(),
  };
}

function parseHhMmMinutes(hhmm: string, fallbackMins: number): number {
  const [h, m] = hhmm.split(':').map((n) => Number(n));
  if (!Number.isFinite(h) || !Number.isFinite(m) || h < 0 || h > 23 || m < 0 || m > 59) {
    return fallbackMins;
  }
  return h * 60 + m;
}

export function createDefaultTelegramBotConfig(): TelegramBotConfig {
  const envOwner = (process.env.TELEGRAM_OWNER_CHAT_ID || '').trim();
  const envChannel = (process.env.TELEGRAM_CHANNEL_ID || '').trim();
  const envLegacy = (process.env.TELEGRAM_CHAT_ID || '').trim();
  const isLegacyChannel = envLegacy.startsWith('-100') || envLegacy.startsWith('@');

  const ownerChatIds = Array.from(
    new Set([envOwner, !isLegacyChannel ? envLegacy : ''].filter(Boolean))
  );
  const clientChannelIds = Array.from(
    new Set([envChannel, isLegacyChannel ? envLegacy : ''].filter(Boolean))
  );

  return {
    enabled: true,
    paused: false,
    ownerChatIds,
    clientChannelIds,
    notifyOnEntry: true,
    notifyOnExit: true,
    notifyOnRiskBreach: true,
    defaultCooldownMinutes: 15,
    ownerStrategyMode: 'ALL_ACTIVE',
    ownerEnabledStrategyIds: [],
    strategyOverrides: {},
    riskProfile: { ...DEFAULT_TELEGRAM_RISK_PROFILE },
    clientFeatures: {
      enabled: true,
      broadcastSignalsToClients: true,
      clientSignalDelaySec: 0,
      broadcastAutoPilotToClients: false,
      autoPilotClientDelaySec: 0,
      modelBenchmarkEquityInr: 1_000_000,
      modelRiskPct: 1.0,
      clientStrategyMode: 'ALL_ACTIVE',
      clientEnabledStrategyIds: [],
      enrichSignalsWithDeskIntel: true,
      disclaimerText:
        'Educational & research purpose only. Not SEBI-registered investment advice. Manage your own risk.',
      maxAiCallsPerClientPerDay: 15,
      maxAiCallsGlobalPerDay: 120,
      allowedCommands: {
        stock360: true,
        vgm: true,
        rrg: true,
        fiidii: true,
        forensics: true,
        dcf: true,
        news: true,
        macro: true,
        scan: true,
        nlScreen: true,
        aiReport: true,
        aiAsk: true,
        sizeCalc: true,
        aplus: true,
        verdict: true,
        calm: true,
        cycle: true,
        contrib: true,
        mcx: true,
        mf: true,
      },
    },
    schedule: {
      preMarketEnabled: true,
      preMarketTimeIst: '08:45',
      midDayEnabled: true,
      midDayTimeIst: '12:30',
      postMarketEnabled: true,
      postMarketTimeIst: '15:45',
      autoAltronScanEnabled: false,
      autoAltronMinStars: 6,
      autoAltronScanTimesIst: ['09:45', '11:30', '14:00'],
      autoGfsScanEnabled: false,
      autoGfsScanTimeIst: '15:00',
      fiiDiiEveningEnabled: true,
      fiiDiiEveningTimeIst: '18:30',
      weeklyDigestEnabled: true,
      weeklyDigestTimeIst: '18:00',
      watchlistMorningEnabled: true,
      watchlistMorningTimeIst: '09:05',
      ownerWeeklyAnalyticsEnabled: true,
      volatilityAlertEnabled: true,
      vixSpikePctThreshold: 10,
      niftyMovePctThreshold: 1.5,
      minBlockDealCr: 50,
      eventAlerts: {
        reg30HighImpact: false,
        fiiDiiBlockDeals: false,
        rrgQuadrantFlips: false,
        altronHighStarScans: false,
      },
    },
    clients: [],
    inviteCodes: [],
    updatedAtIso: new Date().toISOString(),
  };
}

export function splitTelegramHtmlMessage(text: string, maxLen = 3950): string[] {
  const trimmed = text.trim();
  if (!trimmed) return [];
  if (trimmed.length <= maxLen) return [trimmed];

  const chunks: string[] = [];
  const lines = trimmed.split('\n');
  let current = '';

  for (const line of lines) {
    const candidate = current ? `${current}\n${line}` : line;
    if (candidate.length <= maxLen) {
      current = candidate;
      continue;
    }
    if (current) {
      chunks.push(current);
      current = '';
    }
    if (line.length <= maxLen) {
      current = line;
    } else {
      for (let i = 0; i < line.length; i += maxLen) {
        chunks.push(line.slice(i, i + maxLen));
      }
    }
  }
  if (current) chunks.push(current);
  return chunks;
}

export function parseBotCommand(text: string): {
  command: string;
  args: string[];
  rawArgs: string;
} | null {
  const trimmed = text.trim();
  if (!trimmed.startsWith('/')) return null;
  const firstSpace = trimmed.search(/\s/);
  const head = firstSpace === -1 ? trimmed : trimmed.slice(0, firstSpace);
  const rawArgs = firstSpace === -1 ? '' : trimmed.slice(firstSpace).trim();
  const cmdPart = head.split('@')[0].toLowerCase();
  const args = rawArgs ? rawArgs.split(/\s+/) : [];
  return { command: cmdPart, args, rawArgs };
}

export function resolveActorRole(
  chatId: string | number,
  config: TelegramBotConfig
): TelegramActorRole {
  const id = String(chatId).trim();
  if (!id) return 'UNREGISTERED';
  if (config.ownerChatIds.includes(id)) return 'OWNER';
  if (config.clientChannelIds.includes(id)) return 'CLIENT_CHANNEL';
  const client = config.clients.find((c) => c.chatId === id && c.active);
  if (client) return 'CLIENT_USER';
  return 'UNREGISTERED';
}

export function isStrategyAllowedForAudience(
  strategyId: string,
  config: TelegramBotConfig,
  audience: 'OWNER' | 'CLIENT'
): boolean {
  const override = config.strategyOverrides[strategyId];
  if (audience === 'OWNER') {
    if (override?.enabledOwner === false) return false;
    if (override?.enabledOwner === true) return true;
    if (config.ownerStrategyMode === 'ALL_ACTIVE') return true;
    return config.ownerEnabledStrategyIds.includes(strategyId);
  }
  if (!config.clientFeatures.enabled || !config.clientFeatures.broadcastSignalsToClients) {
    return false;
  }
  if (override?.enabledClient === false) return false;
  if (override?.enabledClient === true) return true;
  if (config.clientFeatures.clientStrategyMode === 'ALL_ACTIVE') return true;
  return config.clientFeatures.clientEnabledStrategyIds.includes(strategyId);
}

export function formatOwnerEntryCard(
  trade: StrategyTradeRecord,
  sizing: ComputedPositionSize,
  intel: SignalDeskIntel | null,
  currentHeatPct: number
): string {
  const dirEmoji = trade.direction === 'LONG' ? '🟢' : trade.direction === 'SHORT' ? '🔴' : '🟣';
  const qtyText =
    trade.segment === 'FNO'
      ? `${sizing.recommendedLots} lot(s) (${sizing.recommendedQty} qty · lot ${sizing.lotSize})`
      : `${sizing.recommendedQty} shares`;

  const legsLines =
    trade.resolvedLegs?.length > 0
      ? trade.resolvedLegs.slice(0, 4).map(
          (l) =>
            `  • ${l.side} ${l.instrument} ${escapeTgHtml(l.contractLabel || '')} @ ${formatPriceInr(l.entryPrice)}`
        )
      : [];

  const gateSummary = sizing.gateChecks
    .map((g) => `${g.passed ? '✅' : '❌'} ${escapeTgHtml(g.detail)}`)
    .join('\n');

  return [
    `${dirEmoji} <b>NEW SIGNAL — ${escapeTgHtml(trade.symbol)}</b> (${trade.direction} · ${trade.segment})`,
    `<b>Strategy:</b> ${escapeTgHtml(trade.strategyName)} (<code>${escapeTgHtml(trade.strategyId)}</code>)`,
    ``,
    `<b>Levels & Payoff</b>`,
    `• Entry: <b>${formatPriceInr(trade.entryPrice)}</b> | SL: <b>${formatPriceInr(trade.stopLossPrice)}</b> | Target: <b>${formatPriceInr(trade.targetPrice)}</b>`,
    `• Planned R:R: <b>1 : ${sizing.plannedRiskReward.toFixed(2)}</b>${typeof trade.confidenceScore === 'number' ? ` · Confidence: ${Math.round(trade.confidenceScore)}%` : ''}`,
    ...(legsLines.length > 0 ? [`<b>F&O Legs</b>`, ...legsLines] : []),
    ``,
    `<b>Position Sizing & Risk (Fixed-% Equity)</b>`,
    `• Recommended Size: <b>${qtyText}</b>${sizing.cappedByMaxCapital ? ' <i>(Capped by Max Capital %)</i>' : ''}`,
    `• Capital Required: <b>${formatInrCompact(sizing.capitalRequiredInr)}</b> (${sizing.capitalAllocationPct.toFixed(1)}% of equity)`,
    `• Max Risk: <b>${formatInrCompact(sizing.plannedRiskInr)}</b> (${sizing.plannedRiskPct.toFixed(2)}% of equity) · Target +${formatInrCompact(sizing.projectedTargetProfitInr)}`,
    `• Portfolio Heat (before trade): ${currentHeatPct.toFixed(2)}%`,
    ...(intel ? [``, `<b>Desk Intelligence</b>`, `• ${escapeTgHtml(intel.inlineLine)}`] : []),
    ...(trade.matchedReasons?.length
      ? [``, `<b>Triggers:</b> ${escapeTgHtml(trade.matchedReasons.slice(0, 4).join(' | '))}`]
      : []),
    ``,
    `<b>Risk Gates</b>`,
    gateSummary,
  ].join('\n');
}

export function formatClientEntryCard(params: {
  trade: StrategyTradeRecord;
  modelSizing: ComputedPositionSize;
  personalSizing?: ComputedPositionSize | null;
  intel: SignalDeskIntel | null;
  disclaimerText: string;
}): string {
  const { trade, modelSizing, personalSizing, intel, disclaimerText } = params;
  const dirEmoji = trade.direction === 'LONG' ? '🟢' : trade.direction === 'SHORT' ? '🔴' : '🟣';
  const activeSizing = personalSizing ?? modelSizing;
  const sizingTitle = personalSizing ? 'Your Personal Sizing (/myrisk)' : 'Model Risk Sizing (Benchmark)';
  const qtyText =
    trade.segment === 'FNO'
      ? `${activeSizing.recommendedLots} lot(s) (${activeSizing.recommendedQty} qty · lot ${activeSizing.lotSize})`
      : `${activeSizing.recommendedQty} shares`;

  const legsLines =
    trade.resolvedLegs?.length > 0
      ? trade.resolvedLegs.slice(0, 4).map(
          (l) =>
            `  • ${l.side} ${l.instrument} ${escapeTgHtml(l.contractLabel || '')} @ ${formatPriceInr(l.entryPrice)}`
        )
      : [];

  return [
    `${dirEmoji} <b>SIGNAL ALERT — ${escapeTgHtml(trade.symbol)}</b> (${trade.direction} · ${trade.segment})`,
    `<b>Strategy:</b> ${escapeTgHtml(trade.strategyName)}`,
    ``,
    `<b>Trade Levels</b>`,
    `• Entry: <b>${formatPriceInr(trade.entryPrice)}</b> | SL: <b>${formatPriceInr(trade.stopLossPrice)}</b> | Target: <b>${formatPriceInr(trade.targetPrice)}</b>`,
    `• Planned R:R: <b>1 : ${modelSizing.plannedRiskReward.toFixed(2)}</b>${typeof trade.confidenceScore === 'number' ? ` · Conviction: ${Math.round(trade.confidenceScore)}%` : ''}`,
    ...(legsLines.length > 0 ? [`<b>Contract Structure</b>`, ...legsLines] : []),
    ``,
    `<b>${sizingTitle}</b>`,
    `• Suggested Size: <b>${qtyText}</b> (Risk ${activeSizing.plannedRiskPct.toFixed(2)}% · Alloc ${activeSizing.capitalAllocationPct.toFixed(1)}%)`,
    ...(intel ? [``, `<b>Desk Confluence Intelligence</b>`, `• ${escapeTgHtml(intel.inlineLine)}`] : []),
    ...(trade.matchedReasons?.length
      ? [``, `<b>Setup Rationale:</b> ${escapeTgHtml(trade.matchedReasons.slice(0, 3).join(' | '))}`]
      : []),
    ...(disclaimerText ? [``, `<i>${escapeTgHtml(disclaimerText)}</i>`] : []),
  ].join('\n');
}

export function formatExitCard(
  trade: StrategyTradeRecord,
  audience: 'OWNER' | 'CLIENT',
  disclaimerText = ''
): string {
  const isWin = trade.netPnlInr > 0;
  const badge = isWin ? '✅' : '🛑';
  const rText = `${trade.realizedRMultiple >= 0 ? '+' : ''}${trade.realizedRMultiple.toFixed(2)}R`;

  return [
    `${badge} <b>POSITION CLOSED — ${escapeTgHtml(trade.symbol)}</b> (${trade.direction})`,
    `<b>Strategy:</b> ${escapeTgHtml(trade.strategyName)}`,
    `• Reason: <b>${escapeTgHtml(trade.exitReason)}</b>${trade.exitDetail ? ` — <i>${escapeTgHtml(trade.exitDetail)}</i>` : ''}`,
    `• Entry ${formatPriceInr(trade.entryPrice)} → Exit <b>${formatPriceInr(trade.exitPrice ?? trade.currentPrice)}</b>`,
    audience === 'OWNER'
      ? `• Net P&L: <b>${formatInrCompact(trade.netPnlInr)}</b> (${formatSignedPctStr(trade.netPnlPct)}) · Realized: <b>${rText}</b> · Held ${trade.holdingDays.toFixed(1)}d`
      : `• Return: <b>${formatSignedPctStr(trade.netPnlPct)}</b> · Realized: <b>${rText}</b> · Held ${trade.holdingDays.toFixed(1)}d`,
    ...(audience === 'CLIENT' && disclaimerText ? [``, `<i>${escapeTgHtml(disclaimerText)}</i>`] : []),
  ].join('\n');
}

export interface TelegramServiceDeps {
  getDataset: () => MarketDataset;
  getLiveMarketDataset: () => Promise<MarketDataset>;
  getGenAiClient: () => GoogleGenAI | null;
}

class TelegramBotService {
  private deps: TelegramServiceDeps | null = null;
  private config: TelegramBotConfig;
  private logs: TelegramDispatchLogEntry[] = [];
  private pollingActive = false;
  private pollLoopRunning = false;
  private pollAbort: AbortController | null = null;
  private callbackPrefixHandlers = new Map<
    string,
    (params: {
      chatId: string;
      messageId?: number;
      data: string;
      isOwner: boolean;
    }) => Promise<{ ok: boolean; toast?: string; replyHtml?: string }>
  >();
  private schedulerTimer: ReturnType<typeof setInterval> | null = null;
  private pendingTimers = new Set<ReturnType<typeof setTimeout>>();
  private botUsername: string | null = null;
  private alertHubMirror: ((payload: {
    section: 'MARKET_INTEL' | 'ADMIN_BILLING' | 'PORTFOLIO_RISK' | 'EDGE_DESK_ORB';
    severity: 'INFO' | 'SIGNAL' | 'CRITICAL';
    title: string;
    body: string;
    ticker?: string | null;
    dedupeKey?: string;
    cooldownMs?: number;
  }) => void) | null = null;

  public setAlertHubMirror(fn: typeof this.alertHubMirror): void {
    this.alertHubMirror = fn;
  }

  private mirrorToAlertHub(payload: {
    section: 'MARKET_INTEL' | 'ADMIN_BILLING' | 'PORTFOLIO_RISK' | 'EDGE_DESK_ORB';
    severity: 'INFO' | 'SIGNAL' | 'CRITICAL';
    title: string;
    body: string;
    ticker?: string | null;
    dedupeKey?: string;
    cooldownMs?: number;
  }): void {
    try {
      this.alertHubMirror?.(payload);
    } catch {
      // Never let mirror failures disrupt Telegram delivery
    }
  }
  private lastPollAtIso: string | null = null;
  private lastError: string | null = null;
  private conflictDetected = false;
  private lastUpdateOffset = 0;

  private dispatchedTradeEvents = new Set<string>();
  private lastStrategyDispatchMs = new Map<string, number>();
  private lastRiskBreachDateIst: string | null = null;
  private lastBriefSentDates: Partial<Record<TelegramBriefKind, string>> = {};

  private openTradesSnapshot: StrategyTradeRecord[] = [];
  private closedTradesSnapshot: StrategyTradeRecord[] = [];
  private dailyPnlPctSnapshot = 0;
  private lastEvaluatedAtIso: string | null = null;

  private globalAiDateIst = getIstDateKey();
  private globalAiCallsToday = 0;
  private driveFileId: string | null = null;
  private driveSaveTimer: ReturnType<typeof setTimeout> | null = null;
  private firestoreSaveTimer: ReturnType<typeof setTimeout> | null = null;
  private firestoreTokenCache: { token: string; expiresAtMs: number } | null = null;
  private lastSyncAtIso: string | null = null;
  private lastSyncError: string | null = null;
  private automationTickInFlight = false;
  private configHydrated = false;
  private outboundAlertWindowStartMs = Date.now();
  private outboundAlertCountInWindow = 0;

  constructor() {
    this.config = this.loadConfigFromDisk();
    this.logs = this.loadLogsFromDisk();
    this.hydrateTransientDedupeFromConfig();
  }

  private hydrateTransientDedupeFromConfig(): void {
    for (const k of this.config.dispatchedTradeKeys ?? []) {
      this.dispatchedTradeEvents.add(k);
    }
    if (this.config.lastBriefSentDates) {
      this.lastBriefSentDates = { ...this.config.lastBriefSentDates };
    }
  }

  private getPersistenceMode(): 'FIRESTORE' | 'GOOGLE_DRIVE' | 'LOCAL_ONLY' {
    if (this.getFirebaseServiceAccount()) return 'FIRESTORE';
    if (this.isDriveConfigured()) return 'GOOGLE_DRIVE';
    return 'LOCAL_ONLY';
  }

  private getToken(): string {
    return (process.env.TELEGRAM_BOT_TOKEN || '').trim();
  }

  private ensureDataDir(): void {
    const dir = path.dirname(CONFIG_PATH);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  }

  private loadConfigFromDisk(): TelegramBotConfig {
    const def = createDefaultTelegramBotConfig();
    try {
      if (!fs.existsSync(CONFIG_PATH)) return def;
      const raw = fs.readFileSync(CONFIG_PATH, 'utf8');
      const parsed = JSON.parse(raw) as Partial<TelegramBotConfig>;
      return mergeTelegramConfigAdditive(def, parsed);
    } catch {
      return def;
    }
  }

  private saveConfigToDisk(): void {
    try {
      this.ensureDataDir();
      this.config.dispatchedTradeKeys = Array.from(this.dispatchedTradeEvents).slice(-300);
      this.config.lastBriefSentDates = { ...this.lastBriefSentDates };
      this.config.updatedAtIso = new Date().toISOString();
      fs.writeFileSync(CONFIG_PATH, JSON.stringify(this.config, null, 2), 'utf8');
    } catch (err) {
      console.error('[TelegramBot] Failed to persist config:', err);
    }
    this.scheduleDriveSync();
    this.scheduleFirestoreSync();
  }

  private getFirebaseServiceAccount(): {
    project_id: string;
    client_email: string;
    private_key: string;
  } | null {
    const raw = (process.env.FIREBASE_SERVICE_ACCOUNT || '').trim();
    if (!raw) return null;
    try {
      const parsed = JSON.parse(raw) as {
        project_id?: string;
        client_email?: string;
        private_key?: string;
      };
      if (!parsed.project_id || !parsed.client_email || !parsed.private_key) return null;
      return {
        project_id: parsed.project_id,
        client_email: parsed.client_email,
        private_key: parsed.private_key.replace(/\\n/g, '\n'),
      };
    } catch {
      return null;
    }
  }

  private getFirestoreDatabaseId(): string {
    const envDb = (process.env.FIREBASE_DATABASE_ID || '').trim();
    if (envDb) return envDb;
    try {
      const cfgPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
      if (fs.existsSync(cfgPath)) {
        const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8')) as {
          firestoreDatabaseId?: string;
        };
        if (parsed.firestoreDatabaseId) return parsed.firestoreDatabaseId.trim();
      }
    } catch {
      // fallback
    }
    return '(default)';
  }

  private async getFirestoreAccessToken(): Promise<{ token: string; projectId: string } | null> {
    const sa = this.getFirebaseServiceAccount();
    if (!sa) return null;
    const nowMs = Date.now();
    if (this.firestoreTokenCache && this.firestoreTokenCache.expiresAtMs > nowMs + 60_000) {
      return { token: this.firestoreTokenCache.token, projectId: sa.project_id };
    }
    try {
      const iat = Math.floor(nowMs / 1000);
      const exp = iat + 3600;
      const b64url = (obj: unknown) =>
        Buffer.from(JSON.stringify(obj))
          .toString('base64')
          .replace(/=/g, '')
          .replace(/\+/g, '-')
          .replace(/\//g, '_');
      const header = b64url({ alg: 'RS256', typ: 'JWT' });
      const claim = b64url({
        iss: sa.client_email,
        scope: 'https://www.googleapis.com/auth/datastore',
        aud: 'https://oauth2.googleapis.com/token',
        iat,
        exp,
      });
      const unsigned = `${header}.${claim}`;
      const signer = crypto.createSign('RSA-SHA256');
      signer.update(unsigned);
      const sig = signer
        .sign(sa.private_key, 'base64')
        .replace(/=/g, '')
        .replace(/\+/g, '-')
        .replace(/\//g, '_');
      const jwt = `${unsigned}.${sig}`;

      const res = await fetch('https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
          assertion: jwt,
        }),
      });
      if (!res.ok) return null;
      const json = (await res.json()) as { access_token?: string; expires_in?: number };
      if (!json.access_token) return null;
      this.firestoreTokenCache = {
        token: json.access_token,
        expiresAtMs: nowMs + (json.expires_in ?? 3600) * 1000,
      };
      return { token: json.access_token, projectId: sa.project_id };
    } catch {
      return null;
    }
  }

  private async restoreConfigFromFirestore(): Promise<boolean> {
    const auth = await this.getFirestoreAccessToken();
    if (!auth) return false;
    try {
      const dbId = this.getFirestoreDatabaseId();
      const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(auth.projectId)}/databases/${encodeURIComponent(dbId)}/documents/telegram_bot/config`;
      const res = await fetch(url, {
        headers: { Authorization: `Bearer ${auth.token}` },
      });
      if (!res.ok) return false;
      const doc = (await res.json()) as {
        fields?: { configJson?: { stringValue?: string } };
      };
      const rawJson = doc.fields?.configJson?.stringValue;
      if (!rawJson) return false;
      const remote = JSON.parse(rawJson) as Partial<TelegramBotConfig>;
      const def = createDefaultTelegramBotConfig();
      this.config = {
        ...def,
        ...remote,
        riskProfile: { ...def.riskProfile, ...(remote.riskProfile ?? {}) },
        clientFeatures: {
          ...def.clientFeatures,
          ...(remote.clientFeatures ?? {}),
          allowedCommands: {
            ...def.clientFeatures.allowedCommands,
            ...(remote.clientFeatures?.allowedCommands ?? {}),
          },
        },
        schedule: {
          ...def.schedule,
          ...(remote.schedule ?? {}),
          eventAlerts: {
            ...def.schedule.eventAlerts,
            ...(remote.schedule?.eventAlerts ?? {}),
          },
        },
        ownerChatIds: Array.from(
          new Set([
            ...def.ownerChatIds,
            ...(Array.isArray(remote.ownerChatIds) ? remote.ownerChatIds.map(String) : []),
          ])
        ),
        clientChannelIds: Array.from(
          new Set([
            ...def.clientChannelIds,
            ...(Array.isArray(remote.clientChannelIds) ? remote.clientChannelIds.map(String) : []),
          ])
        ),
        clients: Array.isArray(remote.clients) ? remote.clients : def.clients,
        inviteCodes: Array.isArray(remote.inviteCodes) ? remote.inviteCodes : def.inviteCodes,
        strategyOverrides: remote.strategyOverrides ?? def.strategyOverrides,
      };
      this.ensureDataDir();
      fs.writeFileSync(CONFIG_PATH, JSON.stringify(this.config, null, 2), 'utf8');
      this.hydrateTransientDedupeFromConfig();
      this.lastSyncAtIso = new Date().toISOString();
      this.lastSyncError = null;
      console.log(
        `[TelegramBot] Restored config from Firestore (${this.config.clients.length} clients, ${this.config.inviteCodes.length} invites)`
      );
      return true;
    } catch (err) {
      this.lastSyncError = err instanceof Error ? err.message : String(err);
      console.error('[TelegramBot] Firestore restore warning:', this.lastSyncError);
      return false;
    }
  }

  private scheduleFirestoreSync(): void {
    if (!this.getFirebaseServiceAccount()) return;
    if (this.firestoreSaveTimer) clearTimeout(this.firestoreSaveTimer);
    this.firestoreSaveTimer = setTimeout(() => {
      this.firestoreSaveTimer = null;
      void this.syncConfigToFirestore();
    }, 1500);
  }

  private async syncConfigToFirestore(): Promise<void> {
    const auth = await this.getFirestoreAccessToken();
    if (!auth) return;
    try {
      const dbId = this.getFirestoreDatabaseId();
      const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(auth.projectId)}/databases/${encodeURIComponent(dbId)}/documents/telegram_bot/config`;
      const res = await fetch(url, {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${auth.token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          fields: {
            configJson: { stringValue: JSON.stringify(this.config) },
            updatedAtIso: { stringValue: this.config.updatedAtIso },
          },
        }),
      });
      if (res.ok) {
        this.lastSyncAtIso = new Date().toISOString();
        this.lastSyncError = null;
      } else {
        this.lastSyncError = `Firestore HTTP ${res.status}`;
      }
    } catch (err) {
      this.lastSyncError = err instanceof Error ? err.message : String(err);
      console.error('[TelegramBot] Firestore sync warning:', this.lastSyncError);
    }
  }

  private isDriveConfigured(): boolean {
    return Boolean(
      (process.env.GOOGLE_DRIVE_CLIENT_ID || '').trim() &&
        (process.env.GOOGLE_DRIVE_CLIENT_SECRET || '').trim() &&
        (process.env.GOOGLE_DRIVE_REFRESH_TOKEN || '').trim()
    );
  }

  private async getDriveAccessToken(): Promise<string | null> {
    const clientId = (process.env.GOOGLE_DRIVE_CLIENT_ID || '').trim();
    const clientSecret = (process.env.GOOGLE_DRIVE_CLIENT_SECRET || '').trim();
    const refreshToken = (process.env.GOOGLE_DRIVE_REFRESH_TOKEN || '').trim();
    if (!clientId || !clientSecret || !refreshToken) return null;
    try {
      const res = await fetch('https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          client_id: clientId,
          client_secret: clientSecret,
          refresh_token: refreshToken,
          grant_type: 'refresh_token',
        }),
      });
      if (!res.ok) return null;
      const json = (await res.json()) as { access_token?: string };
      return json.access_token || null;
    } catch {
      return null;
    }
  }

  private async restoreConfigFromDrive(): Promise<void> {
    if (!this.isDriveConfigured()) return;
    const token = await this.getDriveAccessToken();
    if (!token) return;
    try {
      const folderId = (process.env.GOOGLE_DRIVE_FOLDER_ID || '').trim();
      const q = folderId
        ? `name = 'telegram-bot-config.json' and '${folderId}' in parents and trashed = false`
        : `name = 'telegram-bot-config.json' and trashed = false`;
      const searchRes = await fetch(
        `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(q)}&fields=files(id,name)&pageSize=1`,
        { headers: { Authorization: `Bearer ${token}` } }
      );
      if (!searchRes.ok) return;
      const searchJson = (await searchRes.json()) as { files?: Array<{ id: string }> };
      const fileId = searchJson.files?.[0]?.id;
      if (!fileId) return;
      this.driveFileId = fileId;

      const dlRes = await fetch(
        `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media`,
        { headers: { Authorization: `Bearer ${token}` } }
      );
      if (!dlRes.ok) return;
      const remote = (await dlRes.json()) as Partial<TelegramBotConfig>;
      const def = createDefaultTelegramBotConfig();
      this.config = {
        ...def,
        ...remote,
        riskProfile: { ...def.riskProfile, ...(remote.riskProfile ?? {}) },
        clientFeatures: {
          ...def.clientFeatures,
          ...(remote.clientFeatures ?? {}),
          allowedCommands: {
            ...def.clientFeatures.allowedCommands,
            ...(remote.clientFeatures?.allowedCommands ?? {}),
          },
        },
        schedule: {
          ...def.schedule,
          ...(remote.schedule ?? {}),
          eventAlerts: {
            ...def.schedule.eventAlerts,
            ...(remote.schedule?.eventAlerts ?? {}),
          },
        },
        ownerChatIds: Array.from(
          new Set([
            ...def.ownerChatIds,
            ...(Array.isArray(remote.ownerChatIds) ? remote.ownerChatIds.map(String) : []),
          ])
        ),
        clientChannelIds: Array.from(
          new Set([
            ...def.clientChannelIds,
            ...(Array.isArray(remote.clientChannelIds) ? remote.clientChannelIds.map(String) : []),
          ])
        ),
        clients: Array.isArray(remote.clients) ? remote.clients : def.clients,
        inviteCodes: Array.isArray(remote.inviteCodes) ? remote.inviteCodes : def.inviteCodes,
        strategyOverrides: remote.strategyOverrides ?? def.strategyOverrides,
      };
      this.ensureDataDir();
      fs.writeFileSync(CONFIG_PATH, JSON.stringify(this.config, null, 2), 'utf8');
      console.log(
        `[TelegramBot] Restored config from Google Drive (${this.config.clients.length} clients, ${this.config.inviteCodes.length} invites)`
      );
    } catch (err) {
      console.error('[TelegramBot] Drive restore warning:', err instanceof Error ? err.message : err);
    }
  }

  private scheduleDriveSync(): void {
    if (!this.isDriveConfigured()) return;
    if (this.driveSaveTimer) clearTimeout(this.driveSaveTimer);
    this.driveSaveTimer = setTimeout(() => {
      this.driveSaveTimer = null;
      void this.syncConfigToDrive();
    }, 1500);
  }

  private async syncConfigToDrive(): Promise<void> {
    const token = await this.getDriveAccessToken();
    if (!token) return;
    try {
      const payload = JSON.stringify(this.config, null, 2);
      if (this.driveFileId) {
        const res = await fetch(
          `https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(this.driveFileId)}?uploadType=media`,
          {
            method: 'PATCH',
            headers: {
              Authorization: `Bearer ${token}`,
              'Content-Type': 'application/json',
            },
            body: payload,
          }
        );
        if (res.ok) return;
      }
      const folderId = (process.env.GOOGLE_DRIVE_FOLDER_ID || '').trim();
      const metadata: Record<string, unknown> = {
        name: 'telegram-bot-config.json',
        mimeType: 'application/json',
        ...(folderId ? { parents: [folderId] } : {}),
      };
      const boundary = `indus_tg_${Date.now()}`;
      const body = [
        `--${boundary}`,
        'Content-Type: application/json; charset=UTF-8',
        '',
        JSON.stringify(metadata),
        `--${boundary}`,
        'Content-Type: application/json; charset=UTF-8',
        '',
        payload,
        `--${boundary}--`,
      ].join('\r\n');

      const createRes = await fetch(
        'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': `multipart/related; boundary=${boundary}`,
          },
          body,
        }
      );
      if (createRes.ok) {
        const created = (await createRes.json()) as { id?: string };
        if (created.id) this.driveFileId = created.id;
      }
    } catch (err) {
      console.error('[TelegramBot] Drive sync warning:', err instanceof Error ? err.message : err);
    }
  }

  private loadLogsFromDisk(): TelegramDispatchLogEntry[] {
    try {
      if (!fs.existsSync(LOGS_PATH)) return [];
      const raw = fs.readFileSync(LOGS_PATH, 'utf8');
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? (parsed as TelegramDispatchLogEntry[]).slice(0, MAX_LOG_ENTRIES) : [];
    } catch {
      return [];
    }
  }

  private appendLog(entry: Omit<TelegramDispatchLogEntry, 'id' | 'timestampIso'>): void {
    const full: TelegramDispatchLogEntry = {
      ...entry,
      id: `tg_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
      timestampIso: new Date().toISOString(),
    };
    this.logs = [full, ...this.logs].slice(0, MAX_LOG_ENTRIES);
    try {
      this.ensureDataDir();
      fs.writeFileSync(LOGS_PATH, JSON.stringify(this.logs, null, 2), 'utf8');
    } catch {
      // non-fatal
    }
  }

  public init(deps: TelegramServiceDeps): void {
    this.deps = deps;
    const pollDisabledByEnv = process.env.TELEGRAM_POLLING_ENABLED === 'false';
    void this.restoreConfigFromFirestore()
      .then((restored) => (restored ? undefined : this.restoreConfigFromDrive()))
      .finally(() => {
        this.configHydrated = true;
        this.startScheduler();
        if (this.getToken() && this.config.enabled && !pollDisabledByEnv) {
          void this.startPolling();
        }
      });
  }

  public stop(): void {
    this.stopPolling();
    if (this.schedulerTimer) {
      clearInterval(this.schedulerTimer);
      this.schedulerTimer = null;
    }
    for (const timer of this.pendingTimers) {
      clearTimeout(timer);
    }
    this.pendingTimers.clear();
  }

  public getConfig(): TelegramBotConfig {
    return this.config;
  }

  public updateConfig(nextPartial: Partial<TelegramBotConfig>): TelegramBotConfig {
    const current = this.config;
    const next: TelegramBotConfig = {
      ...current,
      ...nextPartial,
      riskProfile: nextPartial.riskProfile
        ? { ...current.riskProfile, ...nextPartial.riskProfile }
        : current.riskProfile,
      clientFeatures: nextPartial.clientFeatures
        ? {
            ...current.clientFeatures,
            ...nextPartial.clientFeatures,
            allowedCommands: nextPartial.clientFeatures.allowedCommands
              ? {
                  ...current.clientFeatures.allowedCommands,
                  ...nextPartial.clientFeatures.allowedCommands,
                }
              : current.clientFeatures.allowedCommands,
          }
        : current.clientFeatures,
      schedule: nextPartial.schedule
        ? {
            ...current.schedule,
            ...nextPartial.schedule,
            eventAlerts: nextPartial.schedule.eventAlerts
              ? {
                  ...current.schedule.eventAlerts,
                  ...nextPartial.schedule.eventAlerts,
                }
              : current.schedule.eventAlerts,
          }
        : current.schedule,
      ownerChatIds: Array.isArray(nextPartial.ownerChatIds)
        ? Array.from(new Set(nextPartial.ownerChatIds.map((s) => s.trim()).filter(Boolean)))
        : current.ownerChatIds,
      clientChannelIds: Array.isArray(nextPartial.clientChannelIds)
        ? Array.from(new Set(nextPartial.clientChannelIds.map((s) => s.trim()).filter(Boolean)))
        : current.clientChannelIds,
    };

    const wasEnabled = current.enabled;
    this.config = next;
    this.saveConfigToDisk();

    if (next.enabled && !wasEnabled && this.getToken()) {
      void this.startPolling();
    } else if (!next.enabled && wasEnabled) {
      this.stopPolling();
    }
    return this.config;
  }

  public toggleState(opts: { enabled?: boolean; paused?: boolean }): TelegramBotStatusSnapshot {
    const patch: Partial<TelegramBotConfig> = {};
    if (typeof opts.enabled === 'boolean') patch.enabled = opts.enabled;
    if (typeof opts.paused === 'boolean') patch.paused = opts.paused;
    this.updateConfig(patch);
    if (opts.enabled === true && this.getToken() && !this.pollingActive) {
      void this.startPolling();
    } else if (opts.enabled === false) {
      this.stopPolling();
    }
    return this.getStatusSnapshot();
  }

  public createInviteCode(params: {
    label: string;
    tier?: 'STANDARD' | 'PRO';
    maxUses?: number;
    expiresInDays?: number;
  }): TelegramInviteCode {
    const code = `INDUS-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    const invite: TelegramInviteCode = {
      code,
      label: params.label.trim() || 'Client Invite',
      tier: params.tier === 'PRO' ? 'PRO' : 'STANDARD',
      maxUses: Math.max(1, Math.min(500, Math.round(params.maxUses ?? 10))),
      uses: 0,
      active: true,
      createdAtIso: new Date().toISOString(),
      expiresAtIso:
        typeof params.expiresInDays === 'number' && params.expiresInDays > 0
          ? new Date(Date.now() + params.expiresInDays * 86_400_000).toISOString()
          : undefined,
    };
    this.config.inviteCodes = [invite, ...this.config.inviteCodes].slice(0, 100);
    this.saveConfigToDisk();
    return invite;
  }

  public revokeInviteCode(code: string): boolean {
    const target = code.trim().toUpperCase();
    const prevLen = this.config.inviteCodes.length;
    this.config.inviteCodes = this.config.inviteCodes.filter((i) => i.code.toUpperCase() !== target);
    if (this.config.inviteCodes.length !== prevLen) {
      this.saveConfigToDisk();
      return true;
    }
    return false;
  }

  public updateClientSubscription(
    chatId: string,
    patch: Partial<Pick<TelegramClientSubscription, 'active' | 'tier' | 'subscribedBriefs' | 'subscribedSignals' | 'label'>>
  ): TelegramClientSubscription | null {
    const idx = this.config.clients.findIndex((c) => c.chatId === chatId);
    if (idx === -1) return null;
    const updated = { ...this.config.clients[idx], ...patch };
    this.config.clients[idx] = updated;
    this.saveConfigToDisk();
    return updated;
  }

  public async sendOwnerHtmlAlert(htmlText: string): Promise<number> {
    if (!this.getToken()) return 0;
    const ownerIds = this.config.ownerChatIds ?? [];
    let sent = 0;
    for (const cid of ownerIds) {
      const r = await this.sendHtmlMessage(cid, htmlText);
      if (r.ok) sent += 1;
    }
    return sent;
  }

  public getStatusSnapshot(): TelegramBotStatusSnapshot {
    const riskSummary = computePortfolioRiskSummary(
      this.openTradesSnapshot,
      this.config.riskProfile.accountEquityInr
    );
    return {
      tokenConfigured: Boolean(this.getToken()),
      pollingActive: this.pollingActive,
      paused: this.config.paused,
      botUsername: this.botUsername,
      lastPollAtIso: this.lastPollAtIso,
      lastError: this.lastError,
      conflictDetected: this.conflictDetected,
      activeClientsCount: this.config.clients.filter((c) => c.active).length,
      globalAiCallsToday:
        this.globalAiDateIst === getIstDateKey() ? this.globalAiCallsToday : 0,
      openPositionsCount: riskSummary.openPositionsCount,
      currentOpenRiskInr: riskSummary.currentOpenRiskInr,
      currentPortfolioHeatPct: riskSummary.currentPortfolioHeatPct,
      dailyPnlPct: this.dailyPnlPctSnapshot,
      lastEvaluatedAtIso: this.lastEvaluatedAtIso,
      persistenceMode: this.getPersistenceMode(),
      lastSyncAtIso: this.lastSyncAtIso,
      lastSyncError: this.lastSyncError,
      config: this.config,
      recentLogs: this.logs.slice(0, 80),
    };
  }

  public getLogs(limit = 100): TelegramDispatchLogEntry[] {
    return this.logs.slice(0, Math.max(1, Math.min(250, limit)));
  }

  private async telegramApiCall<T>(
    method: string,
    body?: Record<string, unknown>,
    signal?: AbortSignal
  ): Promise<{ ok: boolean; result?: T; errorCode?: number; description?: string }> {
    const token = this.getToken();
    if (!token) {
      return { ok: false, description: 'TELEGRAM_BOT_TOKEN is not configured.' };
    }
    const res = await fetch(`https://api.telegram.org/bot${encodeURIComponent(token)}/${method}`, {
      method: body ? 'POST' : 'GET',
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
      signal,
    });
    const json = (await res.json()) as {
      ok?: boolean;
      result?: T;
      error_code?: number;
      description?: string;
    };
    return {
      ok: Boolean(res.ok && json.ok),
      result: json.result,
      errorCode: json.error_code ?? res.status,
      description: json.description,
    };
  }

  public registerCallbackPrefixHandler(
    prefix: string,
    handler: (params: {
      chatId: string;
      messageId?: number;
      data: string;
      isOwner: boolean;
    }) => Promise<{ ok: boolean; toast?: string; replyHtml?: string }>
  ): void {
    this.callbackPrefixHandlers.set(prefix, handler);
  }

  public async sendHtmlMessage(
    chatId: string,
    htmlText: string,
    replyMarkup?: InlineKeyboardMarkup,
    replyToMessageId?: number
  ): Promise<{ ok: boolean; messageId?: number; error?: string }> {
    const chunks = splitTelegramHtmlMessage(htmlText);
    let lastMsgId: number | undefined;
    for (let i = 0; i < chunks.length; i++) {
      const isLast = i === chunks.length - 1;
      const isFirst = i === 0;
      const resp = await this.telegramApiCall<{ message_id?: number }>('sendMessage', {
        chat_id: chatId,
        text: chunks[i],
        parse_mode: 'HTML',
        disable_web_page_preview: true,
        ...(isFirst && typeof replyToMessageId === 'number' && replyToMessageId > 0
          ? { reply_to_message_id: replyToMessageId, allow_sending_without_reply: true }
          : {}),
        ...(isLast && replyMarkup ? { reply_markup: replyMarkup } : {}),
      });
      if (!resp.ok) {
        return { ok: false, error: resp.description || `Telegram HTTP ${resp.errorCode}` };
      }
      lastMsgId = resp.result?.message_id;
    }
    return { ok: true, messageId: lastMsgId };
  }

  public recordTradeMessageId(tradeKey: string, chatId: string, messageId: number): void {
    if (!tradeKey || !chatId || !Number.isFinite(messageId) || messageId <= 0) return;
    const map = { ...(this.config.tradeMessageIds ?? {}) };
    map[`${tradeKey}:${chatId}`] = Math.round(messageId);
    const keys = Object.keys(map);
    if (keys.length > 500) {
      for (const oldKey of keys.slice(0, keys.length - 500)) {
        delete map[oldKey];
      }
    }
    this.config.tradeMessageIds = map;
    this.saveConfigToDisk();
  }

  public getTradeMessageId(tradeKey: string, chatId: string): number | undefined {
    const v = this.config.tradeMessageIds?.[`${tradeKey}:${chatId}`];
    return typeof v === 'number' && v > 0 ? v : undefined;
  }

  /**
   * Sends a trade update threaded as a reply to the original entry message when available,
   * falling back cleanly to a standalone message if the parent message is missing or deleted.
   */
  public async sendTradeUpdateThreaded(
    tradeKey: string,
    chatId: string,
    htmlText: string,
    replyMarkup?: InlineKeyboardMarkup
  ): Promise<{ ok: boolean; messageId?: number; error?: string }> {
    const parentId = this.getTradeMessageId(tradeKey, chatId);
    if (parentId) {
      const threaded = await this.sendHtmlMessage(chatId, htmlText, replyMarkup, parentId);
      if (threaded.ok) return threaded;
    }
    return this.sendHtmlMessage(chatId, htmlText, replyMarkup);
  }

  /**
   * Opt-in Auto-Pilot alert broadcast to client channels & subscribed PRO/STANDARD users.
   * Disabled by default (`broadcastAutoPilotToClients: false`). Strips INR account risk/Qty.
   */
  public async sendAutoPilotToClientsIfEnabled(rawText: string): Promise<number> {
    if (!this.config.clientFeatures.enabled || !this.config.clientFeatures.broadcastAutoPilotToClients) {
      return 0;
    }
    const safeHtml = formatClientSafeAutoPilotAlert(rawText, this.config.clientFeatures.disclaimerText);
    const delayMs = Math.max(0, Number(this.config.clientFeatures.autoPilotClientDelaySec ?? 0)) * 1000;
    const run = async (): Promise<number> => {
      let sent = 0;
      for (const chId of this.config.clientChannelIds) {
        const r = await this.sendHtmlMessage(chId, safeHtml);
        if (r.ok) sent++;
      }
      for (const c of this.config.clients) {
        if (!c.active || !c.subscribedSignals) continue;
        const prefs = c.prefs ?? DEFAULT_CLIENT_PREFS;
        if (prefs.digestOnly || !prefs.fnoSignals) continue;
        const r = await this.sendHtmlMessage(c.chatId, safeHtml);
        if (r.ok) sent++;
      }
      return sent;
    };
    if (delayMs > 0) {
      const t = setTimeout(() => {
        this.pendingTimers.delete(t);
        void run().catch(() => {});
      }, delayMs);
      this.pendingTimers.add(t);
      return 0;
    }
    return run();
  }

  public async editHtmlMessage(
    chatId: string,
    messageId: number,
    htmlText: string,
    replyMarkup?: InlineKeyboardMarkup
  ): Promise<{ ok: boolean; error?: string }> {
    const text = htmlText.length > 3950 ? htmlText.slice(0, 3947) + '...' : htmlText;
    const resp = await this.telegramApiCall('editMessageText', {
      chat_id: chatId,
      message_id: messageId,
      text,
      parse_mode: 'HTML',
      disable_web_page_preview: true,
      ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
    });
    if (!resp.ok) {
      return { ok: false, error: resp.description || `Telegram HTTP ${resp.errorCode}` };
    }
    return { ok: true };
  }

  private async sendTyping(chatId: string): Promise<void> {
    await this.telegramApiCall('sendChatAction', {
      chat_id: chatId,
      action: 'typing',
    }).catch(() => {});
  }

  private async answerCallbackQuery(callbackQueryId: string, text?: string): Promise<void> {
    await this.telegramApiCall('answerCallbackQuery', {
      callback_query_id: callbackQueryId,
      ...(text ? { text: text.slice(0, 180) } : {}),
    }).catch(() => {});
  }

  private async registerBotCommands(): Promise<void> {
    const shared = [
      { command: 'menu', description: 'Open redesigned interactive hub' },
      { command: 'aplus', description: 'A+++ Crown Jewel & Edge setups' },
      { command: 'verdict', description: '7-row traffic-light verdict (/verdict TCS)' },
      { command: 'calm', description: 'Option-seller Calm Zone top names' },
      { command: 'cycle', description: '10D Futures Built-Up Cycle' },
      { command: 'contrib', description: 'NIFTY index contribution & A/D' },
      { command: 'mcx', description: 'MCX F&O desk parity (/mcx GOLD)' },
      { command: 'mf', description: 'MF manager flows / stock ownership' },
      { command: 'prefs', description: 'Manage your alert preferences' },
      { command: 'stock', description: '360° stock snapshot (/stock TCS)' },
      { command: 'compare', description: 'Compare two peers (/compare TCS INFY)' },
      { command: 'vgm', description: 'VGM matrix leaders (/vgm A)' },
      { command: 'rrg', description: 'NSE sector rotation quadrants' },
      { command: 'fiidii', description: 'FII/DII flows & bulk deals' },
      { command: 'forensics', description: 'Forensic audit (/forensics HDFCBANK)' },
      { command: 'dcf', description: 'DCF / BFSI fair value (/dcf INFY)' },
      { command: 'news', description: 'Reg 30 & scored news' },
      { command: 'macro', description: 'Macro calendar & corp actions' },
      { command: 'scan', description: 'ORB Strike / Momentum Flow MTF scan' },
      { command: 'screen', description: 'AI natural-language screener' },
      { command: 'report', description: 'Gemini AI research memo' },
      { command: 'ask', description: 'AI Desk Copilot' },
      { command: 'watch', description: 'Personal watchlist' },
      { command: 'alert', description: 'Price alerts (/alert TCS > 4200)' },
      { command: 'size', description: 'Risk position size calculator' },
      { command: 'myrisk', description: 'Set personal capital & risk %' },
      { command: 'guide', description: 'Complete bot usage guide' },
    ];
    await this.telegramApiCall('setMyCommands', { commands: shared }).catch(() => {});

    const ownerOnly = [
      { command: 'status', description: 'Bot health, equity & portfolio heat' },
      { command: 'positions', description: 'Open forward positions & P&L' },
      { command: 'risk', description: 'View/set owner risk % per trade' },
      { command: 'pause', description: 'Pause outbound signal alerts' },
      { command: 'resume', description: 'Resume outbound signal alerts' },
      { command: 'clients', description: 'List subscribed clients' },
      { command: 'broadcast', description: 'Announce to client channels' },
      ...shared.slice(0, 12),
    ];
    for (const cid of this.config.ownerChatIds) {
      await this.telegramApiCall('setMyCommands', {
        commands: ownerOnly,
        scope: { type: 'chat', chat_id: cid },
      }).catch(() => {});
    }
  }

  public async startPolling(): Promise<void> {
    if (this.pollLoopRunning || !this.getToken()) return;
    this.pollingActive = true;
    this.pollLoopRunning = true;
    this.conflictDetected = false;
    this.lastError = null;

    try {
      const me = await this.telegramApiCall<{ username?: string }>('getMe');
      if (me.ok && me.result?.username) {
        this.botUsername = me.result.username;
      }
      await this.registerBotCommands();
    } catch {
      // ignore transient startup getMe failure
    }

    while (this.pollingActive && this.config.enabled && this.getToken()) {
      this.pollAbort = new AbortController();
      const timeoutTimer = setTimeout(() => this.pollAbort?.abort(), 35_000);
      try {
        const res = await this.telegramApiCall<
          Array<{
            update_id: number;
            message?: {
              message_id: number;
              text?: string;
              chat: { id: number; type: string; username?: string; first_name?: string; title?: string };
              from?: { id: number; username?: string; first_name?: string };
            };
            callback_query?: {
              id: string;
              data?: string;
              from: { id: number; username?: string; first_name?: string };
              message?: {
                message_id: number;
                chat: { id: number; type: string };
              };
            };
          }>
        >(
          'getUpdates',
          {
            offset: this.lastUpdateOffset,
            timeout: 25,
            allowed_updates: ['message', 'callback_query'],
          },
          this.pollAbort.signal
        );
        clearTimeout(timeoutTimer);
        this.lastPollAtIso = new Date().toISOString();

        if (!res.ok) {
          if (res.errorCode === 409) {
            this.conflictDetected = true;
            this.lastError = '409 Conflict: Another poller is active with this TELEGRAM_BOT_TOKEN.';
            await new Promise((r) => setTimeout(r, 30_000));
          } else {
            this.lastError = res.description || `Telegram error ${res.errorCode}`;
            await new Promise((r) => setTimeout(r, 5_000));
          }
          continue;
        }

        this.conflictDetected = false;
        this.lastError = null;
        const updates = res.result ?? [];
        for (const u of updates) {
          if (u.update_id >= this.lastUpdateOffset) {
            this.lastUpdateOffset = u.update_id + 1;
          }
          if (u.callback_query) {
            void this.handleCallbackQuery(u.callback_query).catch((err) => {
              console.error('[TelegramBot] Callback handler error:', err);
            });
          } else if (u.message?.text) {
            void this.handleIncomingCommand(u.message).catch((err) => {
              console.error('[TelegramBot] Command handler error:', err);
            });
          }
        }
      } catch (err) {
        clearTimeout(timeoutTimer);
        if (!this.pollingActive) break;
        const msg = err instanceof Error ? err.message : String(err);
        if (!msg.toLowerCase().includes('abort')) {
          this.lastError = msg;
          await new Promise((r) => setTimeout(r, 5_000));
        }
      }
    }

    this.pollLoopRunning = false;
    this.pollingActive = false;
  }

  public stopPolling(): void {
    this.pollingActive = false;
    this.pollAbort?.abort();
    this.pollAbort = null;
  }

  private async ensureLiveDataset(): Promise<MarketDataset> {
    if (!this.deps) {
      throw new Error('Telegram service dependencies not initialized.');
    }
    const current = this.deps.getDataset();
    if (current.stocks && current.stocks.length > 0) return current;
    return this.deps.getLiveMarketDataset();
  }

  private checkAndConsumeAiQuota(client: TelegramClientSubscription | null): {
    allowed: boolean;
    reason?: string;
  } {
    const todayIst = getIstDateKey();
    if (this.globalAiDateIst !== todayIst) {
      this.globalAiDateIst = todayIst;
      this.globalAiCallsToday = 0;
    }

    const globalCap = Math.max(1, this.config.clientFeatures.maxAiCallsGlobalPerDay);
    if (client && this.globalAiCallsToday >= globalCap) {
      return { allowed: false, reason: 'Daily global AI query quota reached. Please try again tomorrow.' };
    }

    if (client) {
      if (client.aiCallsDateIst !== todayIst) {
        client.aiCallsDateIst = todayIst;
        client.aiCallsToday = 0;
      }
      const clientCap = Math.max(1, this.config.clientFeatures.maxAiCallsPerClientPerDay);
      if (client.aiCallsToday >= clientCap) {
        return {
          allowed: false,
          reason: `You have reached your daily limit of ${clientCap} AI intelligence queries.`,
        };
      }
      client.aiCallsToday += 1;
      client.lastSeenAtIso = new Date().toISOString();
      this.saveConfigToDisk();
    }

    this.globalAiCallsToday += 1;
    return { allowed: true };
  }

  private getWatchlistForActor(chatId: string, isOwner: boolean): string[] {
    if (isOwner) return this.config.ownerWatchlist ?? [];
    return this.config.clients.find((c) => c.chatId === chatId)?.watchlistTickers ?? [];
  }

  private setWatchlistForActor(chatId: string, isOwner: boolean, list: string[]): void {
    const clean = Array.from(new Set(list.map((t) => t.trim().toUpperCase()).filter(Boolean))).slice(0, 30);
    if (isOwner) {
      this.config.ownerWatchlist = clean;
    } else {
      const c = this.config.clients.find((cl) => cl.chatId === chatId);
      if (c) c.watchlistTickers = clean;
    }
    this.saveConfigToDisk();
  }

  private getPriceAlertsForActor(chatId: string, isOwner: boolean): TelegramPriceAlert[] {
    if (isOwner) return this.config.ownerPriceAlerts ?? [];
    return this.config.clients.find((c) => c.chatId === chatId)?.priceAlerts ?? [];
  }

  private setPriceAlertsForActor(
    chatId: string,
    isOwner: boolean,
    alerts: TelegramPriceAlert[]
  ): void {
    const clean = alerts.slice(0, 30);
    if (isOwner) {
      this.config.ownerPriceAlerts = clean;
    } else {
      const c = this.config.clients.find((cl) => cl.chatId === chatId);
      if (c) c.priceAlerts = clean;
    }
    this.saveConfigToDisk();
  }

  private async redeemInviteCode(
    chatId: string,
    codeRaw: string,
    message: {
      chat: { id: number; type: string; username?: string; first_name?: string; title?: string };
      from?: { id: number; username?: string; first_name?: string };
    }
  ): Promise<void> {
    const code = codeRaw.trim().toUpperCase();
    const invite = this.config.inviteCodes.find((i) => i.code.toUpperCase() === code && i.active);
    if (!invite) {
      await this.sendHtmlMessage(chatId, '❌ Invalid or inactive invite code.');
      return;
    }
    if (invite.expiresAtIso && Date.parse(invite.expiresAtIso) < Date.now()) {
      await this.sendHtmlMessage(chatId, '❌ This invite code has expired.');
      return;
    }
    if (invite.uses >= invite.maxUses) {
      await this.sendHtmlMessage(chatId, '❌ This invite code has reached its maximum uses.');
      return;
    }

    const existing = this.config.clients.find((c) => c.chatId === chatId);
    const label =
      message.from?.first_name ||
      message.chat.first_name ||
      message.chat.title ||
      message.from?.username ||
      `Client ${chatId.slice(-4)}`;
    if (existing) {
      existing.active = true;
      existing.tier = invite.tier;
      existing.lastSeenAtIso = new Date().toISOString();
    } else {
      this.config.clients.push({
        chatId,
        label,
        username: message.from?.username || message.chat.username,
        tier: invite.tier,
        active: true,
        joinedAtIso: new Date().toISOString(),
        subscribedBriefs: true,
        subscribedSignals: true,
        aiCallsToday: 0,
        aiCallsDateIst: getIstDateKey(),
        lastSeenAtIso: new Date().toISOString(),
        watchlistTickers: [],
        priceAlerts: [],
      });
    }
    invite.uses += 1;
    this.saveConfigToDisk();
    this.appendLog({
      kind: 'COMMAND',
      audience: 'CLIENT_USER',
      chatId,
      status: 'SENT',
      summary: `Subscribed client via invite ${code} (${label})`,
    });
    await this.sendHtmlMessage(
      chatId,
      `✅ <b>Welcome to ${BRAND.name} Intelligence!</b>\nTier: <b>${invite.tier}</b>\n\nTap any button below or send <code>/myrisk 500000 1</code> to set your personal sizing profile.\n\n<i>${escapeTgHtml(this.config.clientFeatures.disclaimerText)}</i>`,
      buildMenuKeyboard('CLIENT_USER', this.config.paused)
    );
  }

  public async handleCallbackQuery(cb: {
    id: string;
    data?: string;
    from: { id: number; username?: string; first_name?: string };
    message?: { message_id: number; chat: { id: number; type: string } };
  }): Promise<void> {
    const chatId = String(cb.message?.chat.id ?? cb.from.id);
    const role = resolveActorRole(chatId, this.config);
    const data = (cb.data || '').trim();
    if (role === 'UNREGISTERED') {
      await this.answerCallbackQuery(cb.id, 'Access restricted. Please subscribe first.');
      return;
    }
    const isOwner = role === 'OWNER';
    const disclaimer = !isOwner
      ? `\n\n<i>${escapeTgHtml(this.config.clientFeatures.disclaimerText)}</i>`
      : '';

    for (const [prefix, handler] of this.callbackPrefixHandlers.entries()) {
      if (data.startsWith(prefix)) {
        const result = await handler({
          chatId,
          messageId: cb.message?.message_id,
          data,
          isOwner,
        });
        await this.answerCallbackQuery(cb.id, result.toast || (result.ok ? 'Done' : 'Action failed'));
        if (result.replyHtml && cb.message?.message_id) {
          await this.editHtmlMessage(chatId, cb.message.message_id, result.replyHtml);
        } else if (result.replyHtml) {
          await this.sendHtmlMessage(chatId, result.replyHtml);
        }
        return;
      }
    }

    await this.answerCallbackQuery(cb.id);

    if (data === 'act:menu') {
      await this.sendHtmlMessage(
        chatId,
        `🏠 <b>${BRAND.name} — Interactive Menu</b>\n<i>Tap any button below or just type a ticker (e.g. <code>TCS</code>) or question.</i>`,
        buildMenuKeyboard(role, this.config.paused)
      );
      return;
    }

    if (data === 'act:status' || data === 'act:positions' || data === 'act:pause' || data === 'act:resume') {
      if (!isOwner) {
        await this.sendHtmlMessage(chatId, '⛔ Owner privileges required.');
        return;
      }
      const mapped = `/${data.slice(4)}`;
      await this.handleIncomingCommand({
        text: mapped,
        chat: { id: Number(chatId), type: cb.message?.chat.type || 'private' },
        from: cb.from,
      });
      return;
    }

    if (data.startsWith('act:wtoggle:')) {
      const ticker = data.slice('act:wtoggle:'.length).toUpperCase();
      const current = this.getWatchlistForActor(chatId, isOwner);
      const exists = current.includes(ticker);
      const next = exists ? current.filter((t) => t !== ticker) : [...current, ticker];
      this.setWatchlistForActor(chatId, isOwner, next);
      if (cb.message?.message_id) {
        const ds = await this.ensureLiveDataset();
        await this.editHtmlMessage(
          chatId,
          cb.message.message_id,
          buildStock360Reply(ticker, ds) + disclaimer,
          buildStockInlineKeyboard(ticker, !exists)
        );
      }
      return;
    }

    if (data === 'act:watch') {
      const ds = await this.ensureLiveDataset();
      await this.sendHtmlMessage(
        chatId,
        buildWatchlistReply(this.getWatchlistForActor(chatId, isOwner), ds) + disclaimer,
        buildMenuKeyboard(role, this.config.paused)
      );
      return;
    }

    if (data === 'act:prefs') {
      const sub = this.config.clients.find((c) => c.chatId === chatId);
      const prefs = sub?.prefs ?? { ...DEFAULT_CLIENT_PREFS };
      await this.sendHtmlMessage(
        chatId,
        `⚙️ <b>Alert Preferences</b>\n<i>Toggle which automated alerts you want to receive.</i>`,
        buildPrefsKeyboard(prefs)
      );
      return;
    }

    if (data.startsWith('act:ptog:')) {
      const key = data.slice('act:ptog:'.length) as keyof TelegramClientPrefs;
      const validKeys: Array<keyof TelegramClientPrefs> = [
        'briefs',
        'fnoSignals',
        'aplusAlerts',
        'marketPulse',
        'digestOnly',
      ];
      if (!validKeys.includes(key)) return;
      const sub = this.config.clients.find((c) => c.chatId === chatId);
      if (sub) {
        const next: TelegramClientPrefs = { ...(sub.prefs ?? DEFAULT_CLIENT_PREFS) };
        next[key] = !next[key];
        sub.prefs = next;
        sub.subscribedBriefs = next.briefs;
        sub.subscribedSignals = next.fnoSignals && !next.digestOnly;
        sub.lastSeenAtIso = new Date().toISOString();
        this.saveConfigToDisk();
        if (cb.message?.message_id) {
          await this.editHtmlMessage(
            chatId,
            cb.message.message_id,
            `⚙️ <b>Alert Preferences</b>\n<i>Updated <b>${escapeTgHtml(key)}</b> → <b>${next[key] ? 'ON' : 'OFF'}</b>.</i>`,
            buildPrefsKeyboard(next)
          );
        }
      } else {
        await this.sendHtmlMessage(
          chatId,
          `⚙️ <b>Owner Chat:</b> Preferences are managed in <b>Portfolio &amp; Quant → Telegram Bot</b>.`,
          buildMenuKeyboard(role, this.config.paused)
        );
      }
      return;
    }

    const parts = data.split(':');
    const action = parts[1];
    const arg1 = parts[2] || '';
    const arg2 = parts[3] || '';

    const cmdMap: Record<string, string> = {
      aplus: arg1 ? `/aplus ${arg1}` : '/aplus',
      verdict: `/verdict ${arg1}`,
      calm: '/calm',
      cycle: '/cycle',
      contrib: '/contrib',
      mcx: arg1 ? `/mcx ${arg1}` : '/mcx',
      mf: arg1 ? `/mf ${arg1}` : '/mf flows',
      stock: `/stock ${arg1}`,
      forensics: `/forensics ${arg1}`,
      dcf: `/dcf ${arg1}`,
      news: arg1 ? `/news ${arg1}` : '/news',
      macro: '/macro',
      vgm: arg1 ? `/vgm ${arg1}` : '/vgm A',
      rrg: '/rrg',
      fiidii: '/fiidii',
      scan: `/scan ${arg1 || 'altron'}`,
      scan1: `/scan ${arg1 || 'altron'} ${arg2}`,
      report: `/report ${arg1}`,
      signals: '/signals',
    };

    const syntheticText = cmdMap[action];
    if (syntheticText) {
      await this.handleIncomingCommand({
        text: syntheticText,
        chat: { id: Number(chatId), type: cb.message?.chat.type || 'private' },
        from: cb.from,
      });
    }
  }

  public async handleIncomingCommand(message: {
    text?: string;
    chat: { id: number; type: string; username?: string; first_name?: string; title?: string };
    from?: { id: number; username?: string; first_name?: string };
  }): Promise<void> {
    const chatId = String(message.chat.id);
    const rawText = (message.text || '').trim();
    if (!rawText) return;

    const role = resolveActorRole(chatId, this.config);
    let parsed = parseBotCommand(rawText);

    // Smart plain-text routing for authorized users (e.g. "TCS", "TCS vs INFY", or questions)
    if (!parsed) {
      if (role === 'UNREGISTERED') {
        await this.sendHtmlMessage(
          chatId,
          `🔒 Access restricted.\nYour Chat ID is <code>${escapeTgHtml(chatId)}</code>.\nSend <code>/subscribe INVITE_CODE</code> to join.`
        );
        return;
      }
      try {
        const ds = await this.ensureLiveDataset();
        const known = new Set(ds.stocks.map((s) => s.ticker.toUpperCase()));
        const intent = classifyPlainTextIntent(rawText, known);
        if (intent.type === 'TICKER') {
          parsed = { command: '/stock', args: [intent.ticker], rawArgs: intent.ticker };
        } else if (intent.type === 'COMPARE') {
          parsed = {
            command: '/compare',
            args: [intent.tickerA, intent.tickerB],
            rawArgs: `${intent.tickerA} ${intent.tickerB}`,
          };
        } else if (intent.type === 'QUESTION') {
          parsed = { command: '/ask', args: rawText.split(/\s+/), rawArgs: rawText };
        } else {
          await this.sendHtmlMessage(
            chatId,
            `Tap a button below or type any NSE ticker (e.g. <code>TCS</code>) or <code>/guide</code>.`,
            buildMenuKeyboard(role, this.config.paused)
          );
          return;
        }
      } catch {
        return;
      }
    }

    const { command, args, rawArgs } = parsed;

    // Deep-link onboarding: /start INDUS-XXXXXX
    if (command === '/start' && args[0] && /^INDUS-/i.test(args[0])) {
      await this.redeemInviteCode(chatId, args[0], message);
      return;
    }

    // 1. Always allow /start, /help, /menu, and /guide
    if (command === '/start' || command === '/help' || command === '/menu') {
      const reply =
        command === '/menu' && role !== 'UNREGISTERED'
          ? `🏠 <b>${BRAND.name} — Interactive Menu</b>\n<i>Tap a button below, or type any ticker (e.g. <code>RELIANCE</code>) or question directly.</i>`
          : this.buildHelpText(chatId, role);
      await this.sendHtmlMessage(
        chatId,
        reply,
        role !== 'UNREGISTERED' ? buildMenuKeyboard(role, this.config.paused) : undefined
      );
      return;
    }

    if (command === '/guide') {
      const reply = this.buildGuideText(role);
      await this.sendHtmlMessage(
        chatId,
        reply,
        role !== 'UNREGISTERED' ? buildMenuKeyboard(role, this.config.paused) : undefined
      );
      return;
    }

    if (command === '/subscribe') {
      if (!args[0]) {
        await this.sendHtmlMessage(chatId, 'Usage: <code>/subscribe INVITE_CODE</code>');
        return;
      }
      await this.redeemInviteCode(chatId, args[0], message);
      return;
    }

    if (role === 'UNREGISTERED') {
      await this.sendHtmlMessage(
        chatId,
        `🔒 Access restricted.\nYour Chat ID is <code>${escapeTgHtml(chatId)}</code>.\nAsk the desk owner to whitelist your ID or send <code>/subscribe INVITE_CODE</code>.`
      );
      return;
    }

    const isOwner = role === 'OWNER';
    const clientSub = !isOwner ? this.config.clients.find((c) => c.chatId === chatId) ?? null : null;

    // 2. Owner-only commands
    const ownerOnlyCmds = new Set([
      '/status',
      '/positions',
      '/risk',
      '/pause',
      '/resume',
      '/clients',
      '/broadcast',
    ]);

    if (ownerOnlyCmds.has(command) && !isOwner) {
      await this.sendHtmlMessage(chatId, '⛔ Owner privileges required for this command.');
      return;
    }

    if (command === '/status') {
      const snap = this.getStatusSnapshot();
      const text = [
        `📡 <b>${BRAND.name} — Bot Status</b>`,
        `• Polling: <b>${snap.pollingActive ? 'ACTIVE' : 'STOPPED'}</b> · Signals: <b>${snap.paused ? 'PAUSED' : 'LIVE'}</b>`,
        `• Account Equity: <b>${formatInrCompact(this.config.riskProfile.accountEquityInr)}</b> (${this.config.riskProfile.riskPerTradePct}% risk/trade)`,
        `• Open Positions: <b>${snap.openPositionsCount}/${this.config.riskProfile.maxOpenPositions}</b> · Portfolio Heat: <b>${snap.currentPortfolioHeatPct.toFixed(2)}%/${this.config.riskProfile.maxPortfolioHeatPct}%</b>`,
        `• Daily P&L: <b>${formatSignedPctStr(snap.dailyPnlPct)}</b> (CB -${this.config.riskProfile.dailyLossCircuitBreakerPct}%)`,
        `• Active Clients: <b>${snap.activeClientsCount}</b> · Broadcast Channels: <b>${this.config.clientChannelIds.length}</b>`,
        `• Last Forward Tick: ${snap.lastEvaluatedAtIso || 'Waiting for UI/forward tick'}`,
      ].join('\n');
      await this.sendHtmlMessage(chatId, text);
      return;
    }

    if (command === '/positions') {
      if (this.openTradesSnapshot.length === 0) {
        await this.sendHtmlMessage(chatId, '📭 No open forward strategy positions tracked right now.');
        return;
      }
      const lines = this.openTradesSnapshot.slice(0, 15).map(
        (t) =>
          `• <b>${escapeTgHtml(t.symbol)}</b> (${t.direction}) — ${escapeTgHtml(t.strategyName)}\n  Entry ${formatPriceInr(t.entryPrice)} · CMP ${formatPriceInr(t.currentPrice)} · SL ${formatPriceInr(t.stopLossPrice)} · P&L <b>${formatInrCompact(t.netPnlInr)}</b> (${formatSignedPctStr(t.netPnlPct)})`
      );
      await this.sendHtmlMessage(chatId, [`📈 <b>Open Forward Positions (${this.openTradesSnapshot.length})</b>`, ``, ...lines].join('\n'));
      return;
    }

    if (command === '/risk') {
      if (args[0]) {
        const nextPct = Number(args[0]);
        if (!Number.isFinite(nextPct) || nextPct < 0.1 || nextPct > 5.0) {
          await this.sendHtmlMessage(chatId, '❌ Enter risk % between <code>0.1</code> and <code>5.0</code>. Example: <code>/risk 1.25</code>');
          return;
        }
        this.updateConfig({
          riskProfile: { ...this.config.riskProfile, riskPerTradePct: Math.round(nextPct * 100) / 100 },
        });
        await this.sendHtmlMessage(chatId, `✅ Updated Risk per Trade to <b>${this.config.riskProfile.riskPerTradePct}%</b>.`);
        return;
      }
      const rp = this.config.riskProfile;
      await this.sendHtmlMessage(
        chatId,
        [
          `🛡️ <b>Owner Risk Profile</b>`,
          `• Equity: <b>${formatInrCompact(rp.accountEquityInr)}</b>`,
          `• Risk / Trade: <b>${rp.riskPerTradePct}%</b> (${formatInrCompact(rp.accountEquityInr * (rp.riskPerTradePct / 100))})`,
          `• Max Capital / Trade: <b>${rp.maxCapitalPerTradePct}%</b>`,
          `• Max Open Positions: <b>${rp.maxOpenPositions}</b> · Max / Symbol: <b>${rp.maxPerSymbolPositions}</b>`,
          `• Max Portfolio Heat: <b>${rp.maxPortfolioHeatPct}%</b>`,
          `• Daily Loss CB: <b>-${rp.dailyLossCircuitBreakerPct}%</b> · Min R:R: <b>1:${rp.minRiskReward}</b>`,
          ``,
          `<i>Tip: Update risk % anytime with <code>/risk 1.5</code></i>`,
        ].join('\n')
      );
      return;
    }

    if (command === '/pause') {
      this.toggleState({ paused: true });
      await this.sendHtmlMessage(chatId, '⏸️ Outbound trading signal alerts are now <b>PAUSED</b>. Commands remain active.');
      return;
    }

    if (command === '/resume') {
      this.toggleState({ paused: false });
      await this.sendHtmlMessage(chatId, '▶️ Outbound trading signal alerts are now <b>RESUMED</b>.');
      return;
    }

    if (command === '/clients') {
      const list = this.config.clients.slice(0, 20).map(
        (c) =>
          `• ${c.active ? '🟢' : '⚪'} <b>${escapeTgHtml(c.label)}</b> [${c.tier}] (<code>${escapeTgHtml(c.chatId)}</code>) · AI ${c.aiCallsToday} today`
      );
      await this.sendHtmlMessage(
        chatId,
        [`👥 <b>Subscribed Clients (${this.config.clients.length})</b>`, ``, ...(list.length ? list : ['None registered yet.'])].join('\n')
      );
      return;
    }

    if (command === '/broadcast') {
      if (!rawArgs) {
        await this.sendHtmlMessage(chatId, 'Usage: <code>/broadcast Your message to all client channels & subscribers</code>');
        return;
      }
      const count = await this.broadcastToClients(`📣 <b>Desk Announcement</b>\n\n${escapeTgHtml(rawArgs)}`);
      await this.sendHtmlMessage(chatId, `✅ Broadcast delivered to ${count} client target(s).`);
      return;
    }

    // 3. Shared / Client-accessible commands
    if (!isOwner && !this.config.clientFeatures.enabled) {
      await this.sendHtmlMessage(chatId, '⚠️ Client bot access is currently disabled by the desk.');
      return;
    }

    if (command === '/myrisk') {
      if (!clientSub) {
        await this.sendHtmlMessage(chatId, 'Use <code>/risk</code> as owner, or configure personal risk as a subscribed client.');
        return;
      }
      const eq = Number(args[0]);
      const rPct = args[1] !== undefined ? Number(args[1]) : clientSub.customRiskPct ?? 1.0;
      if (!Number.isFinite(eq) || eq < 10_000 || !Number.isFinite(rPct) || rPct < 0.1 || rPct > 5.0) {
        await this.sendHtmlMessage(
          chatId,
          'Usage: <code>/myrisk EQUITY_INR [RISK_PCT]</code>\nExample: <code>/myrisk 500000 1.0</code>'
        );
        return;
      }
      clientSub.customEquityInr = Math.round(eq);
      clientSub.customRiskPct = Math.round(rPct * 100) / 100;
      clientSub.lastSeenAtIso = new Date().toISOString();
      this.saveConfigToDisk();
      await this.sendHtmlMessage(
        chatId,
        `✅ Saved your personal sizing profile: Equity <b>${formatInrCompact(clientSub.customEquityInr)}</b> · Risk <b>${clientSub.customRiskPct}%</b>.`
      );
      return;
    }

    const perms = this.config.clientFeatures.allowedCommands;
    const ensureClientPerm = async (allowed: boolean | undefined, label: string): Promise<boolean> => {
      if (isOwner || allowed !== false) return true;
      await this.sendHtmlMessage(chatId, `⛔ <b>${label}</b> is currently disabled for client access.`);
      return false;
    };

    if (command === '/prefs') {
      const prefs = clientSub?.prefs ?? { ...DEFAULT_CLIENT_PREFS };
      await this.sendHtmlMessage(
        chatId,
        `⚙️ <b>Alert Preferences</b>\n<i>Toggle which automated alerts you want to receive.</i>`,
        buildPrefsKeyboard(prefs)
      );
      return;
    }

    if (command === '/aplus') {
      if (!(await ensureClientPerm(perms.aplus, '/aplus'))) return;
      const html = buildAplusReply(args[0] || '');
      const disclaimer = !isOwner ? `\n\n<i>${escapeTgHtml(this.config.clientFeatures.disclaimerText)}</i>` : '';
      await this.sendHtmlMessage(chatId, html + disclaimer, buildMenuKeyboard(role, this.config.paused));
      return;
    }

    if (command === '/verdict') {
      if (!(await ensureClientPerm(perms.verdict, '/verdict'))) return;
      const html = buildVerdictReply(rawArgs);
      const ticker = rawArgs.trim().toUpperCase();
      const watched = ticker ? this.getWatchlistForActor(chatId, isOwner).includes(ticker) : false;
      const disclaimer = !isOwner ? `\n\n<i>${escapeTgHtml(this.config.clientFeatures.disclaimerText)}</i>` : '';
      await this.sendHtmlMessage(
        chatId,
        html + disclaimer,
        ticker && !html.startsWith('⚠️') && !html.startsWith('Usage:')
          ? buildStockInlineKeyboard(ticker, watched)
          : undefined
      );
      return;
    }

    if (command === '/calm') {
      if (!(await ensureClientPerm(perms.calm, '/calm'))) return;
      const disclaimer = !isOwner ? `\n\n<i>${escapeTgHtml(this.config.clientFeatures.disclaimerText)}</i>` : '';
      await this.sendHtmlMessage(chatId, buildCalmZoneReply() + disclaimer, buildMenuKeyboard(role, this.config.paused));
      return;
    }

    if (command === '/cycle') {
      if (!(await ensureClientPerm(perms.cycle, '/cycle'))) return;
      const disclaimer = !isOwner ? `\n\n<i>${escapeTgHtml(this.config.clientFeatures.disclaimerText)}</i>` : '';
      await this.sendHtmlMessage(chatId, buildBuiltUpCycleReply() + disclaimer, buildMenuKeyboard(role, this.config.paused));
      return;
    }

    if (command === '/contrib') {
      if (!(await ensureClientPerm(perms.contrib, '/contrib'))) return;
      const disclaimer = !isOwner ? `\n\n<i>${escapeTgHtml(this.config.clientFeatures.disclaimerText)}</i>` : '';
      await this.sendHtmlMessage(chatId, buildIndexContribReply() + disclaimer, buildMenuKeyboard(role, this.config.paused));
      return;
    }

    if (command === '/mcx') {
      if (!(await ensureClientPerm(perms.mcx, '/mcx'))) return;
      const disclaimer = !isOwner ? `\n\n<i>${escapeTgHtml(this.config.clientFeatures.disclaimerText)}</i>` : '';
      await this.sendHtmlMessage(chatId, buildMcxReply(rawArgs) + disclaimer, buildMenuKeyboard(role, this.config.paused));
      return;
    }

    if (command === '/mf') {
      if (!(await ensureClientPerm(perms.mf, '/mf'))) return;
      const ds = await this.ensureLiveDataset();
      const disclaimer = !isOwner ? `\n\n<i>${escapeTgHtml(this.config.clientFeatures.disclaimerText)}</i>` : '';
      const html = await buildMfReply(rawArgs, ds);
      await this.sendHtmlMessage(chatId, html + disclaimer, buildMenuKeyboard(role, this.config.paused));
      return;
    }

    if (command === '/size') {
      if (!(await ensureClientPerm(perms.sizeCalc, '/size'))) return;
      const [symRaw, entryRaw, slRaw, targetRaw, lotRaw] = args;
      const entry = Number(entryRaw);
      const sl = Number(slRaw);
      if (!symRaw || !Number.isFinite(entry) || !Number.isFinite(sl) || entry <= 0 || sl <= 0) {
        await this.sendHtmlMessage(
          chatId,
          'Usage: <code>/size SYMBOL ENTRY SL [TARGET] [LOTSIZE]</code>\nExample: <code>/size RELIANCE 2850 2800 2950</code>\nF&O Example: <code>/size NIFTY 24200 24100 24450 50</code>'
        );
        return;
      }
      const target =
        targetRaw && Number.isFinite(Number(targetRaw))
          ? Number(targetRaw)
          : entry + (entry - sl) * 2;
      const lotSize = lotRaw && Number.isFinite(Number(lotRaw)) && Number(lotRaw) > 1 ? Math.round(Number(lotRaw)) : 1;
      const segment = lotSize > 1 ? 'FNO' : 'EQUITY';
      const rp: TelegramRiskProfile = isOwner
        ? this.config.riskProfile
        : {
            ...DEFAULT_TELEGRAM_RISK_PROFILE,
            accountEquityInr:
              clientSub?.customEquityInr ?? this.config.clientFeatures.modelBenchmarkEquityInr,
            riskPerTradePct: clientSub?.customRiskPct ?? this.config.clientFeatures.modelRiskPct,
          };

      const res = computeFixedRiskPositionSize({
        entryPrice: entry,
        stopLossPrice: sl,
        targetPrice: target,
        segment,
        lotSize,
        riskProfile: rp,
        portfolioState: isOwner
          ? {
              ...computePortfolioRiskSummary(this.openTradesSnapshot, rp.accountEquityInr),
              dailyAccountPnlPct: this.dailyPnlPctSnapshot,
              symbol: symRaw.toUpperCase(),
            }
          : undefined,
      });

      const sizeLine =
        segment === 'FNO'
          ? `${res.recommendedLots} lot(s) (${res.recommendedQty} qty · lot ${res.lotSize})`
          : `${res.recommendedQty} shares`;

      await this.sendHtmlMessage(
        chatId,
        [
          `🧮 <b>Position Size — ${escapeTgHtml(symRaw.toUpperCase())}</b> (${segment})`,
          `• Status: <b>${res.approved ? 'APPROVED ✅' : 'BLOCKED ❌'}</b>`,
          `• Size: <b>${sizeLine}</b> · Capital: <b>${formatInrCompact(res.capitalRequiredInr)}</b> (${res.capitalAllocationPct.toFixed(1)}%)`,
          `• Risk: <b>${formatInrCompact(res.plannedRiskInr)}</b> (${res.plannedRiskPct.toFixed(2)}%) · R:R <b>1:${res.plannedRiskReward.toFixed(2)}</b>`,
          ...res.gateChecks.map((g) => `${g.passed ? '✅' : '❌'} ${escapeTgHtml(g.detail)}`),
        ].join('\n')
      );
      return;
    }

    if (command === '/strategies') {
      const audience = isOwner ? 'OWNER' : 'CLIENT';
      const enabled = ALL_STRATEGIES.filter((s) =>
        isStrategyAllowedForAudience(s.id, this.config, audience)
      );
      const grouped = new Map<string, string[]>();
      for (const s of enabled) {
        const key = `${s.segment} · ${s.regime}`;
        const list = grouped.get(key) ?? [];
        list.push(`${s.shortName} (${s.timeframe})`);
        grouped.set(key, list);
      }
      const lines: string[] = [`⚙️ <b>Active Strategies (${enabled.length}/${ALL_STRATEGIES.length})</b>`];
      for (const [k, vals] of grouped.entries()) {
        lines.push(``, `<b>${escapeTgHtml(k)}</b>`, `• ${escapeTgHtml(vals.join(', '))}`);
      }
      await this.sendHtmlMessage(chatId, lines.join('\n'));
      return;
    }

    if (command === '/signals') {
      const relevant = this.logs
        .filter((l) => (l.kind === 'ENTRY' || l.kind === 'EXIT') && l.status === 'SENT')
        .filter((l) => (isOwner ? true : l.audience !== 'OWNER'))
        .slice(0, 10);
      await this.sendHtmlMessage(
        chatId,
        relevant.length === 0
          ? '📭 No recent signal alerts dispatched yet.'
          : [
              `🔔 <b>Recent Signals (${relevant.length})</b>`,
              ``,
              ...relevant.map(
                (l) => `• [${l.kind}] <b>${escapeTgHtml(l.symbol ?? '--')}</b> — ${escapeTgHtml(l.summary)}`
              ),
            ].join('\n')
      );
      return;
    }

    // Intelligence commands needing live dataset
    const dataset = await this.ensureLiveDataset();
    const disclaimer = !isOwner ? `\n\n<i>${escapeTgHtml(this.config.clientFeatures.disclaimerText)}</i>` : '';

    if (command === '/stock') {
      if (!(await ensureClientPerm(perms.stock360, '/stock'))) return;
      const ticker = rawArgs.trim().toUpperCase();
      const reply = buildStock360Reply(rawArgs, dataset);
      const watched = ticker ? this.getWatchlistForActor(chatId, isOwner).includes(ticker) : false;
      this.appendLog({
        kind: 'COMMAND',
        audience: isOwner ? 'OWNER' : 'CLIENT_USER',
        chatId,
        symbol: ticker || undefined,
        status: 'SENT',
        summary: `/stock ${ticker}`,
      });
      await this.sendHtmlMessage(
        chatId,
        reply + disclaimer,
        ticker && !reply.startsWith('⚠️') ? buildStockInlineKeyboard(ticker, watched) : undefined
      );
      return;
    }

    if (command === '/compare') {
      if (!(await ensureClientPerm(perms.stock360, '/compare'))) return;
      const reply = buildCompareReply(args[0] || '', args[1] || '', dataset);
      this.appendLog({
        kind: 'COMMAND',
        audience: isOwner ? 'OWNER' : 'CLIENT_USER',
        chatId,
        status: 'SENT',
        summary: `/compare ${args[0] || ''} ${args[1] || ''}`,
      });
      await this.sendHtmlMessage(chatId, reply + disclaimer);
      return;
    }

    if (command === '/watch') {
      const sub = (args[0] || '').toLowerCase();
      const sym = (args[1] || '').trim().toUpperCase();
      const list = this.getWatchlistForActor(chatId, isOwner);
      if (sub === 'add' && sym) {
        this.setWatchlistForActor(chatId, isOwner, [...list, sym]);
        await this.sendHtmlMessage(chatId, `⭐ Added <b>${escapeTgHtml(sym)}</b> to your watchlist.`);
        return;
      }
      if ((sub === 'remove' || sub === 'rm' || sub === 'del') && sym) {
        this.setWatchlistForActor(
          chatId,
          isOwner,
          list.filter((t) => t !== sym)
        );
        await this.sendHtmlMessage(chatId, `Removed <b>${escapeTgHtml(sym)}</b> from your watchlist.`);
        return;
      }
      await this.sendHtmlMessage(
        chatId,
        buildWatchlistReply(list, dataset) + disclaimer,
        buildMenuKeyboard(role, this.config.paused)
      );
      return;
    }

    if (command === '/alert') {
      const existing = this.getPriceAlertsForActor(chatId, isOwner);
      if ((args[0] || '').toLowerCase() === 'clear') {
        this.setPriceAlertsForActor(chatId, isOwner, []);
        await this.sendHtmlMessage(chatId, '🗑️ Cleared all your price alerts.');
        return;
      }
      if (args.length >= 3) {
        const ticker = args[0].toUpperCase();
        const opRaw = args[1];
        const price = Number(args[2]);
        const op: 'ABOVE' | 'BELOW' | null =
          opRaw === '>' || opRaw === '>=' || opRaw.toLowerCase() === 'above'
            ? 'ABOVE'
            : opRaw === '<' || opRaw === '<=' || opRaw.toLowerCase() === 'below'
            ? 'BELOW'
            : null;
        if (op && Number.isFinite(price) && price > 0) {
          const alert: TelegramPriceAlert = {
            id: `al_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
            ticker,
            op,
            price,
            createdAtIso: new Date().toISOString(),
          };
          this.setPriceAlertsForActor(chatId, isOwner, [alert, ...existing]);
          await this.sendHtmlMessage(
            chatId,
            `🔔 Price alert set: <b>${escapeTgHtml(ticker)}</b> ${op} <b>${formatPriceInr(price)}</b>.`
          );
          return;
        }
      }
      const lines = existing
        .filter((a) => !a.triggered)
        .map((a) => `• <b>${escapeTgHtml(a.ticker)}</b> ${a.op} ${formatPriceInr(a.price)}`);
      await this.sendHtmlMessage(
        chatId,
        [
          `🔔 <b>Active Price Alerts (${lines.length})</b>`,
          ...(lines.length ? lines : ['• None set.']),
          ``,
          `<i>Usage: <code>/alert TCS &gt; 4200</code> · <code>/alert INFY &lt; 1600</code> · <code>/alert clear</code></i>`,
        ].join('\n')
      );
      return;
    }

    if (command === '/vgm') {
      if (!(await ensureClientPerm(perms.vgm, '/vgm'))) return;
      await this.sendHtmlMessage(
        chatId,
        buildVgmLeaderboardReply(rawArgs, dataset) + disclaimer,
        buildVgmFilterKeyboard()
      );
      return;
    }

    if (command === '/rrg') {
      if (!(await ensureClientPerm(perms.rrg, '/rrg'))) return;
      await this.sendHtmlMessage(chatId, buildRrgSectorReply(dataset) + disclaimer);
      return;
    }

    if (command === '/fiidii') {
      if (!(await ensureClientPerm(perms.fiidii, '/fiidii'))) return;
      await this.sendTyping(chatId);
      await this.sendHtmlMessage(chatId, (await buildFiiDiiReply(dataset)) + disclaimer);
      return;
    }

    if (command === '/forensics') {
      if (!(await ensureClientPerm(perms.forensics, '/forensics'))) return;
      const ticker = rawArgs.trim().toUpperCase();
      await this.sendHtmlMessage(
        chatId,
        buildForensicsReply(rawArgs, dataset) + disclaimer,
        ticker ? buildStockInlineKeyboard(ticker, this.getWatchlistForActor(chatId, isOwner).includes(ticker)) : undefined
      );
      return;
    }

    if (command === '/dcf') {
      if (!(await ensureClientPerm(perms.dcf, '/dcf'))) return;
      const ticker = rawArgs.trim().toUpperCase();
      await this.sendHtmlMessage(
        chatId,
        buildDcfValuationReply(rawArgs, dataset) + disclaimer,
        ticker ? buildStockInlineKeyboard(ticker, this.getWatchlistForActor(chatId, isOwner).includes(ticker)) : undefined
      );
      return;
    }

    if (command === '/news') {
      if (!(await ensureClientPerm(perms.news, '/news'))) return;
      await this.sendHtmlMessage(chatId, buildNewsAndReg30Reply(rawArgs, dataset) + disclaimer);
      return;
    }

    if (command === '/macro') {
      if (!(await ensureClientPerm(perms.macro, '/macro'))) return;
      await this.sendHtmlMessage(chatId, buildMacroAndActionsReply(dataset) + disclaimer);
      return;
    }

    if (command === '/scan') {
      if (!(await ensureClientPerm(perms.scan, '/scan'))) return;
      const modeArg = args[0] === 'gfs' || args[0] === 'altron' ? args[0] : 'altron';
      const tickerArg = args[0] === 'gfs' || args[0] === 'altron' ? args[1] || '' : args[0] || '';
      await this.sendTyping(chatId);
      const pending = await this.sendHtmlMessage(chatId, '⏳ Running live multi-timeframe scan...');
      const reply = await buildScanReply(modeArg, tickerArg, dataset);
      const kb = tickerArg
        ? buildStockInlineKeyboard(tickerArg, this.getWatchlistForActor(chatId, isOwner).includes(tickerArg.toUpperCase()))
        : undefined;
      if (pending.messageId && (reply + disclaimer).length <= 3950) {
        const edited = await this.editHtmlMessage(chatId, pending.messageId, reply + disclaimer, kb);
        if (!edited.ok) {
          await this.sendHtmlMessage(chatId, reply + disclaimer, kb);
        }
      } else {
        await this.sendHtmlMessage(chatId, reply + disclaimer, kb);
      }
      return;
    }

    // AI-backed commands (quota checked)
    if (command === '/screen' || command === '/report' || command === '/ask') {
      const allowedFlag =
        command === '/screen'
          ? perms.nlScreen
          : command === '/report'
          ? perms.aiReport
          : perms.aiAsk;
      if (!(await ensureClientPerm(allowedFlag, command))) return;
      if (!rawArgs) {
        await this.sendHtmlMessage(chatId, `Usage: <code>${command} your query or ticker</code>`);
        return;
      }
      const quota = this.checkAndConsumeAiQuota(clientSub);
      if (!quota.allowed) {
        await this.sendHtmlMessage(chatId, `⏳ ${quota.reason}`);
        return;
      }
      const ai = this.deps?.getGenAiClient() ?? null;
      await this.sendTyping(chatId);
      let reply = '';
      if (command === '/screen') {
        reply = await buildNlScreenReply(rawArgs, dataset, ai);
      } else if (command === '/report') {
        reply = await buildAiReportReply(rawArgs, dataset, ai);
      } else {
        reply = await buildAiCopilotReply(rawArgs, dataset, ai, !isOwner);
      }
      this.appendLog({
        kind: 'COMMAND',
        audience: isOwner ? 'OWNER' : 'CLIENT_USER',
        chatId,
        status: 'SENT',
        summary: `${command} ${rawArgs.slice(0, 60)}`,
      });
      await this.sendHtmlMessage(chatId, reply + disclaimer);
      return;
    }

    await this.sendHtmlMessage(
      chatId,
      `Unknown command <code>${escapeTgHtml(command)}</code>. Send <code>/help</code> to see available commands.`
    );
  }

  private buildHelpText(chatId: string, role: TelegramActorRole): string {
    const baseHeader = [
      `🏦 <b>${BRAND.name} — Telegram Intelligence Bot</b>`,
      `Your Chat ID: <code>${escapeTgHtml(chatId)}</code> · Role: <b>${role}</b>`,
      ``,
    ];

    if (role === 'UNREGISTERED') {
      return [
        ...baseHeader,
        `To link this chat:`,
        `• Owner: paste Chat ID <code>${escapeTgHtml(chatId)}</code> into <b>Portfolio & Quant → Telegram Bot</b>.`,
        `• Client: send <code>/subscribe INVITE_CODE</code>.`,
      ].join('\n');
    }

    const intelLines = [
      `<b>Desk Intelligence & Research</b>`,
      `• <code>/stock TICKER</code> — 360° Equity Snapshot (VGM, RRG, Forensics, Flows)`,
      `• <code>/vgm [GRADE|SECTOR]</code> — Top VGM Matrix Leaders`,
      `• <code>/rrg</code> — NSE Sector Rotation Quadrants`,
      `• <code>/fiidii</code> — FII/DII Cash, F&O & Bulk Deals`,
      `• <code>/forensics TICKER</code> — Beneish, Piotroski, Altman & Red Flags`,
      `• <code>/dcf TICKER</code> — Intrinsic DCF / BFSI Fair Value`,
      `• <code>/news [TICKER]</code> — Reg 30 Filings & News Impact`,
      `• <code>/macro</code> — Macro Calendar & Corporate Actions`,
      `• <code>/scan [altron|gfs] [TICKER]</code> — Live MTF Confluence Scan`,
      `• <code>/screen &lt;query&gt;</code> — AI Natural-Language Screener`,
      `• <code>/report TICKER</code> — Gemini AI Research Memo`,
      `• <code>/ask &lt;question&gt;</code> — AI Desk Copilot`,
      `• <code>/size SYMBOL ENTRY SL [TARGET] [LOT]</code> — Risk Position Calculator`,
      `• <code>/strategies</code> · <code>/signals</code> · <code>/guide</code>`,
    ];

    if (role === 'OWNER') {
      return [
        ...baseHeader,
        `<b>Owner Trading & Risk Controls</b>`,
        `• <code>/status</code> · <code>/positions</code> · <code>/risk [pct]</code>`,
        `• <code>/pause</code> · <code>/resume</code> · <code>/clients</code> · <code>/broadcast &lt;msg&gt;</code>`,
        ``,
        ...intelLines,
      ].join('\n');
    }

    return [
      ...baseHeader,
      `<b>Your Sizing Profile</b>`,
      `• <code>/myrisk EQUITY_INR [RISK_PCT]</code> — Save personal sizing budget`,
      ``,
      ...intelLines,
    ].join('\n');
  }

  private buildGuideText(role: TelegramActorRole): string {
    if (role === 'UNREGISTERED') {
      return [
        `📘 <b>${BRAND.name} — Quick Start Guide</b>`,
        ``,
        `1️⃣ Ask the desk owner for an invite code and send:`,
        `<code>/subscribe YOUR_CODE</code>`,
        ``,
        `2️⃣ Once subscribed, send <code>/guide</code> again to see all research, screening, and sizing workflows.`,
      ].join('\n');
    }

    const common = [
      `📘 <b>${BRAND.name} — Bot User Guide</b>`,
      ``,
      `<b>1. Research &amp; Stock Intelligence</b>`,
      `• <code>/stock TCS</code> — Full 360° snapshot (CMP, VGM, RRG, Forensics, Flows)`,
      `• <code>/vgm A</code> or <code>/vgm IT</code> — Top VGM Matrix leaders by grade or sector`,
      `• <code>/rrg</code> — NSE Sector Rotation quadrants (Leading / Improving / Weakening / Lagging)`,
      `• <code>/fiidii</code> — FII/DII cash, F&amp;O positioning &amp; bulk/block deals`,
      `• <code>/forensics HDFCBANK</code> — Beneish M, Piotroski F, Altman Z &amp; red flags`,
      `• <code>/dcf INFY</code> — Intrinsic DCF / BFSI fair value &amp; reverse DCF`,
      `• <code>/news RELIANCE</code> · <code>/macro</code> — Reg 30 filings, news impact &amp; calendar`,
      ``,
      `<b>2. Live Technical Scans &amp; AI Copilot</b>`,
      `• <code>/scan altron RELIANCE</code> or <code>/scan gfs TCS</code> — Multi-timeframe setups`,
      `• <code>/screen Stage 2 IT with ROE &gt; 20</code> — AI Natural-Language Screener`,
      `• <code>/report RELIANCE</code> — Gemini AI institutional research memo`,
      `• <code>/ask Compare TCS vs INFY valuation</code> — AI Desk Copilot`,
      ``,
      `<b>3. Fixed-% Risk Position Sizing</b>`,
      `• Equity: <code>/size RELIANCE 2850 2800 2950</code>`,
      `• F&amp;O (with lot size): <code>/size NIFTY 24200 24100 24450 50</code>`,
    ];

    if (role === 'OWNER') {
      return [
        ...common,
        ``,
        `<b>4. Owner Controls &amp; Live Signals</b>`,
        `• <code>/status</code> — Polling, equity, portfolio heat &amp; active clients`,
        `• <code>/positions</code> — Live open forward trades &amp; MTM P&amp;L`,
        `• <code>/risk 1.5</code> — Update risk % per trade on the fly`,
        `• <code>/pause</code> / <code>/resume</code> — Pause or resume outbound signal alerts`,
        `• <code>/clients</code> · <code>/broadcast Note</code> — Manage &amp; message clients`,
      ].join('\n');
    }

    return [
      ...common,
      ``,
      `<b>4. Your Personal Sizing Setup</b>`,
      `• <code>/myrisk 500000 1</code> — Set ₹5L capital &amp; 1% risk per trade`,
      `• <code>/strategies</code> · <code>/signals</code> — View active strategies &amp; recent alerts`,
    ].join('\n');
  }

  public async dispatchForwardTick(
    tick: ForwardTickResponse,
    meta: { openTradesBefore: StrategyTradeRecord[]; dailyAccountPnlPct: number }
  ): Promise<void> {
    this.openTradesSnapshot = tick.updatedOpenTrades.filter((t) => t.status === 'OPEN');
    const newlyClosed = tick.updatedOpenTrades.filter((t) => t.status === 'CLOSED');
    if (newlyClosed.length > 0) {
      this.closedTradesSnapshot = [...newlyClosed, ...this.closedTradesSnapshot].slice(0, 120);
    }
    this.dailyPnlPctSnapshot = meta.dailyAccountPnlPct;
    this.lastEvaluatedAtIso = tick.evaluatedAtIso;

    if (!this.getToken() || !this.config.enabled || this.config.paused) {
      return;
    }

    const dataset = this.deps ? this.deps.getDataset() : null;

    // 1. Account-level daily circuit breaker ping
    if (
      this.config.notifyOnRiskBreach &&
      meta.dailyAccountPnlPct <= -Math.abs(this.config.riskProfile.dailyLossCircuitBreakerPct)
    ) {
      const todayIst = getIstDateKey();
      if (this.lastRiskBreachDateIst !== todayIst) {
        this.lastRiskBreachDateIst = todayIst;
        const msg = `🚨 <b>DAILY LOSS CIRCUIT BREAKER BREACHED</b>\n• Daily Account P&L: <b>${formatSignedPctStr(meta.dailyAccountPnlPct)}</b> (Limit: -${this.config.riskProfile.dailyLossCircuitBreakerPct}%)\n• New entries blocked until reset.`;
        for (const cid of this.config.ownerChatIds) {
          const res = await this.sendHtmlMessage(cid, msg);
          this.appendLog({
            kind: 'RISK_BREACH',
            audience: 'OWNER',
            chatId: cid,
            status: res.ok ? 'SENT' : 'FAILED',
            summary: `Daily CB triggered (${meta.dailyAccountPnlPct.toFixed(2)}%)`,
            error: res.error,
          });
        }
      }
    }

    // 2. Newly Opened Signals
    if (this.config.notifyOnEntry) {
      for (const trade of tick.newlyOpenedTrades) {
        await this.dispatchEntrySignal(trade, dataset, meta.dailyAccountPnlPct);
      }
    }

    // 3. Closed / Exited Signals
    if (this.config.notifyOnExit) {
      for (const trade of newlyClosed) {
        await this.dispatchExitSignal(trade);
      }
    }
  }

  private async dispatchEntrySignal(
    trade: StrategyTradeRecord,
    dataset: MarketDataset | null,
    dailyPnlPct: number
  ): Promise<void> {
    const eventKey = `${trade.tradeId}:ENTRY`;
    if (this.dispatchedTradeEvents.has(eventKey)) return;
    this.dispatchedTradeEvents.add(eventKey);
    this.saveConfigToDisk();

    const override = this.config.strategyOverrides[trade.strategyId];
    const cooldownMs =
      Math.max(0, override?.cooldownMinutes ?? this.config.defaultCooldownMinutes) * 60_000;
    const stratSymbolKey = `${trade.strategyId}:${trade.symbol}`;
    const lastSent = this.lastStrategyDispatchMs.get(stratSymbolKey) ?? 0;
    if (cooldownMs > 0 && Date.now() - lastSent < cooldownMs) {
      this.appendLog({
        kind: 'ENTRY',
        audience: 'SYSTEM',
        strategyId: trade.strategyId,
        symbol: trade.symbol,
        tradeId: trade.tradeId,
        status: 'SKIPPED',
        summary: `Cooldown active for ${trade.strategyId} on ${trade.symbol}`,
      });
      return;
    }
    this.lastStrategyDispatchMs.set(stratSymbolKey, Date.now());

    const intel =
      dataset && this.config.clientFeatures.enrichSignalsWithDeskIntel
        ? buildSignalDeskIntel(trade.symbol, dataset)
        : null;

    // Owner dispatch
    if (isStrategyAllowedForAudience(trade.strategyId, this.config, 'OWNER')) {
      const portfolioSummary = computePortfolioRiskSummary(
        this.openTradesSnapshot,
        this.config.riskProfile.accountEquityInr
      );
      const sizing = computeFixedRiskPositionSize({
        entryPrice: trade.entryPrice,
        stopLossPrice: trade.stopLossPrice,
        targetPrice: trade.targetPrice,
        direction: trade.direction,
        segment: trade.segment,
        lotSize: trade.lotSize,
        plannedRiskRewardOverride: trade.plannedRiskReward,
        riskProfile: this.config.riskProfile,
        strategyRiskOverridePct: override?.riskPerTradePct,
        strategyMinRrOverride: override?.minRiskReward,
        portfolioState: {
          ...portfolioSummary,
          dailyAccountPnlPct: dailyPnlPct,
          symbol: trade.symbol,
        },
      });

      if (!sizing.approved) {
        this.appendLog({
          kind: 'BLOCKED',
          audience: 'OWNER',
          strategyId: trade.strategyId,
          symbol: trade.symbol,
          tradeId: trade.tradeId,
          status: 'BLOCKED',
          summary: sizing.blockedReasons.join(' | '),
        });
        if (this.config.riskProfile.allowBlockedSignalAlerts) {
          const blockedText = `⚠️ <b>SIGNAL BLOCKED BY RISK GUARD — ${escapeTgHtml(trade.symbol)}</b> (${escapeTgHtml(trade.strategyName)})\n• ${escapeTgHtml(sizing.blockedReasons.join('\n• '))}`;
          for (const cid of this.config.ownerChatIds) {
            await this.sendHtmlMessage(cid, blockedText);
          }
        }
      } else {
        const html = formatOwnerEntryCard(
          trade,
          sizing,
          intel,
          portfolioSummary.currentPortfolioHeatPct
        );
        for (const cid of this.config.ownerChatIds) {
          const res = await this.sendHtmlMessage(cid, html, buildSignalKeyboard(trade.symbol, 'OWNER'));
          if (res.ok && res.messageId) {
            this.recordTradeMessageId(trade.tradeId, cid, res.messageId);
          }
          this.appendLog({
            kind: 'ENTRY',
            audience: 'OWNER',
            strategyId: trade.strategyId,
            symbol: trade.symbol,
            tradeId: trade.tradeId,
            chatId: cid,
            status: res.ok ? 'SENT' : 'FAILED',
            summary: `${trade.strategyName}: ${sizing.recommendedQty} qty @ ${formatPriceInr(trade.entryPrice)}`,
            error: res.error,
          });
        }
      }
    }

    // Client dispatch (with optional delay)
    if (isStrategyAllowedForAudience(trade.strategyId, this.config, 'CLIENT')) {
      const sendClientSignals = async () => {
        const modelSizing = computeFixedRiskPositionSize({
          entryPrice: trade.entryPrice,
          stopLossPrice: trade.stopLossPrice,
          targetPrice: trade.targetPrice,
          direction: trade.direction,
          segment: trade.segment,
          lotSize: trade.lotSize,
          plannedRiskRewardOverride: trade.plannedRiskReward,
          riskProfile: {
            ...DEFAULT_TELEGRAM_RISK_PROFILE,
            accountEquityInr: this.config.clientFeatures.modelBenchmarkEquityInr,
            riskPerTradePct: this.config.clientFeatures.modelRiskPct,
          },
          strategyMinRrOverride: override?.minRiskReward,
        });
        if (!modelSizing.approved) return;

        const channelHtml = formatClientEntryCard({
          trade,
          modelSizing,
          intel,
          disclaimerText: this.config.clientFeatures.disclaimerText,
        });

        for (const chId of this.config.clientChannelIds) {
          const res = await this.sendHtmlMessage(chId, channelHtml);
          if (res.ok && res.messageId) {
            this.recordTradeMessageId(trade.tradeId, chId, res.messageId);
          }
          this.appendLog({
            kind: 'ENTRY',
            audience: 'CLIENT_CHANNEL',
            strategyId: trade.strategyId,
            symbol: trade.symbol,
            tradeId: trade.tradeId,
            chatId: chId,
            status: res.ok ? 'SENT' : 'FAILED',
            summary: `Client channel ${trade.strategyName} (${trade.symbol})`,
            error: res.error,
          });
        }

        for (const client of this.config.clients) {
          if (!client.active || !client.subscribedSignals) continue;
          const prefs = client.prefs ?? DEFAULT_CLIENT_PREFS;
          if (prefs.digestOnly || !prefs.fnoSignals) continue;
          const personalSizing =
            client.customEquityInr && client.customRiskPct
              ? computeFixedRiskPositionSize({
                  entryPrice: trade.entryPrice,
                  stopLossPrice: trade.stopLossPrice,
                  targetPrice: trade.targetPrice,
                  direction: trade.direction,
                  segment: trade.segment,
                  lotSize: trade.lotSize,
                  plannedRiskRewardOverride: trade.plannedRiskReward,
                  riskProfile: {
                    ...DEFAULT_TELEGRAM_RISK_PROFILE,
                    accountEquityInr: client.customEquityInr,
                    riskPerTradePct: client.customRiskPct,
                  },
                })
              : null;
          const userHtml = formatClientEntryCard({
            trade,
            modelSizing,
            personalSizing,
            intel,
            disclaimerText: this.config.clientFeatures.disclaimerText,
          });
          const res = await this.sendHtmlMessage(client.chatId, userHtml, buildSignalKeyboard(trade.symbol, 'CLIENT'));
          if (res.ok && res.messageId) {
            this.recordTradeMessageId(trade.tradeId, client.chatId, res.messageId);
          }
          this.appendLog({
            kind: 'ENTRY',
            audience: 'CLIENT_USER',
            strategyId: trade.strategyId,
            symbol: trade.symbol,
            tradeId: trade.tradeId,
            chatId: client.chatId,
            status: res.ok ? 'SENT' : 'FAILED',
            summary: `Client DM ${trade.symbol}`,
            error: res.error,
          });
        }
      };

      const delayMs = Math.max(0, this.config.clientFeatures.clientSignalDelaySec) * 1000;
      if (delayMs > 0) {
        const timer = setTimeout(() => {
          this.pendingTimers.delete(timer);
          void sendClientSignals();
        }, delayMs);
        this.pendingTimers.add(timer);
      } else {
        await sendClientSignals();
      }
    }
  }

  private async dispatchExitSignal(trade: StrategyTradeRecord): Promise<void> {
    const eventKey = `${trade.tradeId}:EXIT`;
    if (this.dispatchedTradeEvents.has(eventKey)) return;
    this.dispatchedTradeEvents.add(eventKey);

    if (isStrategyAllowedForAudience(trade.strategyId, this.config, 'OWNER')) {
      const ownerHtml = formatExitCard(trade, 'OWNER');
      for (const cid of this.config.ownerChatIds) {
        const res = await this.sendTradeUpdateThreaded(trade.tradeId, cid, ownerHtml);
        this.appendLog({
          kind: 'EXIT',
          audience: 'OWNER',
          strategyId: trade.strategyId,
          symbol: trade.symbol,
          tradeId: trade.tradeId,
          chatId: cid,
          status: res.ok ? 'SENT' : 'FAILED',
          summary: `${trade.exitReason} (${trade.realizedRMultiple.toFixed(2)}R)`,
          error: res.error,
        });
      }
    }

    if (isStrategyAllowedForAudience(trade.strategyId, this.config, 'CLIENT')) {
      const clientHtml = formatExitCard(
        trade,
        'CLIENT',
        this.config.clientFeatures.disclaimerText
      );
      for (const chId of this.config.clientChannelIds) {
        await this.sendTradeUpdateThreaded(trade.tradeId, chId, clientHtml);
      }
      for (const client of this.config.clients) {
        if (client.active && client.subscribedSignals) {
          await this.sendTradeUpdateThreaded(trade.tradeId, client.chatId, clientHtml);
        }
      }
    }
  }

  public async sendTestSignal(audience: 'OWNER' | 'CLIENT' | 'BOTH' = 'BOTH'): Promise<{
    sentCount: number;
    errors: string[];
  }> {
    if (!this.getToken()) {
      return {
        sentCount: 0,
        errors: ['TELEGRAM_BOT_TOKEN is missing on the server (set it in .env or Render Environment Variables).'],
      };
    }

    const needOwner = audience === 'OWNER' || audience === 'BOTH';
    const needClient = audience === 'CLIENT' || audience === 'BOTH';
    if (needOwner && this.config.ownerChatIds.length === 0 && (!needClient || this.config.clientChannelIds.length === 0)) {
      const msg =
        audience === 'OWNER'
          ? 'No Owner Chat IDs configured. Enter your numeric Telegram Chat ID and click Save Config.'
          : 'No Owner Chat IDs or Client Channels configured. Enter at least one Chat ID / Channel ID and click Save Config.';
      return { sentCount: 0, errors: [msg] };
    }
    if (needClient && !needOwner && this.config.clientChannelIds.length === 0) {
      return {
        sentCount: 0,
        errors: ['No Client Channel IDs configured. Enter a Channel ID (-100...) and click Save Config.'],
      };
    }

    const dataset = this.deps ? this.deps.getDataset() : null;
    const sampleTicker = dataset?.stocks?.[0]?.ticker || 'RELIANCE';
    const sampleCmp = dataset?.stocks?.[0]?.cmp || 2850;
    const mockTrade: StrategyTradeRecord = {
      tradeId: `test_${Date.now()}`,
      deploymentId: 'test_dep',
      mode: 'FORWARD',
      strategyId: 'FNO_ALTRON_7STAR_ORB',
      strategyName: 'Altron 7-Star ORB Full Confluence (15m)',
      segment: 'EQUITY',
      regime: 'BULLISH',
      instrumentType: 'CASH',
      direction: 'LONG',
      symbol: sampleTicker,
      lots: 0,
      lotSize: 1,
      quantity: 100,
      allocatedCapitalInr: sampleCmp * 100,
      isCreditStrategy: false,
      entryTimeIso: new Date().toISOString(),
      entryTimestampMs: Date.now(),
      entryPrice: sampleCmp,
      stopLossPrice: Number((sampleCmp * 0.985).toFixed(2)),
      targetPrice: Number((sampleCmp * 1.035).toFixed(2)),
      initialRiskInr: Number((sampleCmp * 0.015 * 100).toFixed(2)),
      plannedRiskReward: 2.33,
      exitReason: 'OPEN',
      status: 'OPEN',
      currentPrice: sampleCmp,
      highWaterMarkPnlPct: 0,
      mfePct: 0,
      maePct: 0,
      holdingBars: 1,
      holdingDays: 0,
      grossPnlInr: 0,
      estimatedChargesInr: 0,
      netPnlInr: 0,
      netPnlPct: 0,
      realizedRMultiple: 0,
      resolvedLegs: [],
      matchedReasons: ['Test Signal Connectivity Check', 'MTF SuperTrend Aligned'],
      confidenceScore: 92,
    };

    const intel = dataset ? buildSignalDeskIntel(sampleTicker, dataset) : null;
    let sentCount = 0;
    const errors: string[] = [];

    if (audience === 'OWNER' || audience === 'BOTH') {
      const sizing = computeFixedRiskPositionSize({
        entryPrice: mockTrade.entryPrice,
        stopLossPrice: mockTrade.stopLossPrice,
        targetPrice: mockTrade.targetPrice,
        segment: 'EQUITY',
        plannedRiskRewardOverride: mockTrade.plannedRiskReward,
        riskProfile: this.config.riskProfile,
      });
      const html = `🧪 <b>[TEST SIGNAL]</b>\n` + formatOwnerEntryCard(mockTrade, sizing, intel, 0);
      for (const cid of this.config.ownerChatIds) {
        const res = await this.sendHtmlMessage(cid, html);
        if (res.ok) sentCount++;
        else if (res.error) errors.push(`Owner ${cid}: ${res.error}`);
      }
    }

    if (audience === 'CLIENT' || audience === 'BOTH') {
      const modelSizing = computeFixedRiskPositionSize({
        entryPrice: mockTrade.entryPrice,
        stopLossPrice: mockTrade.stopLossPrice,
        targetPrice: mockTrade.targetPrice,
        segment: 'EQUITY',
        plannedRiskRewardOverride: mockTrade.plannedRiskReward,
        riskProfile: {
          ...DEFAULT_TELEGRAM_RISK_PROFILE,
          accountEquityInr: this.config.clientFeatures.modelBenchmarkEquityInr,
          riskPerTradePct: this.config.clientFeatures.modelRiskPct,
        },
      });
      const html =
        `🧪 <b>[TEST CLIENT SIGNAL]</b>\n` +
        formatClientEntryCard({
          trade: mockTrade,
          modelSizing,
          intel,
          disclaimerText: this.config.clientFeatures.disclaimerText,
        });
      for (const chId of this.config.clientChannelIds) {
        const res = await this.sendHtmlMessage(chId, html);
        if (res.ok) sentCount++;
        else if (res.error) errors.push(`Channel ${chId}: ${res.error}`);
      }
    }

    this.appendLog({
      kind: 'TEST',
      audience: 'SYSTEM',
      symbol: sampleTicker,
      status: errors.length === 0 && sentCount > 0 ? 'SENT' : 'FAILED',
      summary: `Test signal sent to ${sentCount} target(s)`,
      error: errors.join('; ') || undefined,
    });

    return { sentCount, errors };
  }

  public async sendMarketBrief(
    kind: TelegramBriefKind,
    target: 'OWNER' | 'CLIENTS' | 'BOTH' = 'BOTH'
  ): Promise<{ sentCount: number; errors: string[] }> {
    if (!this.getToken()) {
      return {
        sentCount: 0,
        errors: ['TELEGRAM_BOT_TOKEN is missing on the server (set it in .env or Render Environment Variables).'],
      };
    }
    const dataset = await this.ensureLiveDataset();
    const todayIst = getIstDateKey();
    const closedToday = this.closedTradesSnapshot.filter(
      (t) => (t.exitTimeIso || '').slice(0, 10) === todayIst
    );
    const modelStats =
      kind === 'POST_MARKET'
        ? summarizeModelSignalDay(this.openTradesSnapshot, closedToday)
        : undefined;
    let baseMsg = buildMarketBriefMessage(kind, dataset, modelStats);
    if (kind === 'PRE_MARKET') {
      try {
        const giftSnap = await getGiftNiftyIntelSnapshot(() => dataset, false);
        const giftBlock = buildGiftNiftyTelegramBlock(giftSnap);
        baseMsg = `${giftBlock}\n\n${baseMsg}`;
      } catch {
        // non-fatal: keep standard pre-market brief
      }
    }

    let sentCount = 0;
    const errors: string[] = [];

    if (target === 'OWNER' || target === 'BOTH') {
      for (const cid of this.config.ownerChatIds) {
        const res = await this.sendHtmlMessage(cid, baseMsg);
        if (res.ok) sentCount++;
        else if (res.error) errors.push(res.error);
      }
    }

    if ((target === 'CLIENTS' || target === 'BOTH') && this.config.clientFeatures.enabled) {
      const clientMsg = `${baseMsg}\n\n<i>${escapeTgHtml(this.config.clientFeatures.disclaimerText)}</i>`;
      for (const chId of this.config.clientChannelIds) {
        const res = await this.sendHtmlMessage(chId, clientMsg);
        if (res.ok) sentCount++;
        else if (res.error) errors.push(res.error);
      }
      for (const client of this.config.clients) {
        if (client.active && client.subscribedBriefs) {
          const res = await this.sendHtmlMessage(client.chatId, clientMsg);
          if (res.ok) sentCount++;
          else if (res.error) errors.push(res.error);
        }
      }
    }

    this.appendLog({
      kind: 'BRIEF',
      audience: 'SYSTEM',
      status: errors.length === 0 && sentCount > 0 ? 'SENT' : 'FAILED',
      summary: `${kind} brief sent to ${sentCount} target(s)`,
      error: errors.join('; ') || undefined,
    });
    if (sentCount > 0) {
      this.mirrorToAlertHub({
        section: 'MARKET_INTEL',
        severity: 'INFO',
        title: `📰 ${kind.replace(/_/g, ' ')} Market Brief`,
        body: baseMsg,
        dedupeKey: `tg-brief:${kind}:${todayIst}`,
        cooldownMs: 3600_000,
      });
    }

    return { sentCount, errors };
  }

  public async broadcastToClients(htmlMessage: string): Promise<number> {
    let sent = 0;
    const withDisclaimer = `${htmlMessage}\n\n<i>${escapeTgHtml(this.config.clientFeatures.disclaimerText)}</i>`;
    for (const chId of this.config.clientChannelIds) {
      const res = await this.sendHtmlMessage(chId, withDisclaimer);
      if (res.ok) sent++;
    }
    for (const client of this.config.clients) {
      if (client.active) {
        const res = await this.sendHtmlMessage(client.chatId, withDisclaimer);
        if (res.ok) sent++;
      }
    }
    this.appendLog({
      kind: 'BROADCAST',
      audience: 'CLIENT_CHANNEL',
      status: sent > 0 ? 'SENT' : 'SKIPPED',
      summary: `Broadcast sent to ${sent} client target(s)`,
    });
    return sent;
  }

  private startScheduler(): void {
    if (this.schedulerTimer) return;
    this.schedulerTimer = setInterval(() => {
      void this.runAutomationTick('SCHEDULER');
    }, 30_000);
  }

  public async runAutomationTick(source: 'SCHEDULER' | 'CRON_API' = 'SCHEDULER'): Promise<{
    executed: string[];
    skippedReason?: string;
  }> {
    if (!this.configHydrated && source === 'SCHEDULER') {
      return { executed: [], skippedReason: 'Waiting for config hydration.' };
    }
    if (this.automationTickInFlight) {
      return { executed: [], skippedReason: 'Automation tick already in progress.' };
    }
    if (!this.getToken() || !this.config.enabled || this.config.paused) {
      return { executed: [], skippedReason: 'Bot disabled, paused, or missing token.' };
    }

    this.automationTickInFlight = true;
    try {
      return await this.runAutomationTickInner(source);
    } finally {
      this.automationTickInFlight = false;
    }
  }

  private allowAutomatedAlertSend(): boolean {
    const now = Date.now();
    if (now - this.outboundAlertWindowStartMs > 60_000) {
      this.outboundAlertWindowStartMs = now;
      this.outboundAlertCountInWindow = 0;
    }
    if (this.outboundAlertCountInWindow >= 25) {
      return false;
    }
    this.outboundAlertCountInWindow += 1;
    return true;
  }

  private async runAutomationTickInner(source: 'SCHEDULER' | 'CRON_API'): Promise<{
    executed: string[];
    skippedReason?: string;
  }> {

    const executed: string[] = [];
    const ist = getIstClockParts();
    const isWeekday = ist.weekday >= 1 && ist.weekday <= 5;
    const isFriday = ist.weekday === 5;
    const isSunday = ist.weekday === 0;
    const sch = this.config.schedule;
    const slotMap = { ...(this.config.lastAutomationSlotKeys ?? {}) };
    let slotsDirty = false;

    const withinWindow = (timeIst: string | undefined, defaultMins: number, windowMins = 20) => {
      const target = parseHhMmMinutes(timeIst || '', defaultMins);
      return ist.minutesOfDay >= target && ist.minutesOfDay <= target + windowMins;
    };

    const runOncePerKey = async (
      key: string,
      slotValue: string,
      fn: () => Promise<void>
    ) => {
      if (slotMap[key] === slotValue) return;
      slotMap[key] = slotValue;
      slotsDirty = true;
      await fn().catch((err) => {
        console.error(`[TelegramBot] Automation ${key} error:`, err);
      });
      executed.push(key);
    };

    if (source === 'CRON_API' && this.deps) {
      await this.deps.getLiveMarketDataset().catch(() => null);
    }

    if (isWeekday) {
      const checkBrief = async (
        kind: TelegramBriefKind,
        enabled: boolean,
        timeIst: string,
        defaultMins: number,
        windowMins = 45
      ) => {
        if (!enabled) return;
        if (this.lastBriefSentDates[kind] === ist.dateKey) return;
        if (withinWindow(timeIst, defaultMins, windowMins)) {
          this.lastBriefSentDates[kind] = ist.dateKey;
          slotsDirty = true;
          await this.sendMarketBrief(kind, 'BOTH').catch((err) => {
            console.error(`[TelegramBot] Scheduled ${kind} brief error:`, err);
          });
          executed.push(`BRIEF_${kind}`);
        }
      };

      // Widen PRE_MARKET catch-up window to 45 min (08:45–09:30 IST) so booting right before market open still sends it
      await checkBrief('PRE_MARKET', sch.preMarketEnabled, sch.preMarketTimeIst, 8 * 60 + 45, 45);
      await checkBrief('MID_DAY', sch.midDayEnabled, sch.midDayTimeIst, 12 * 60 + 30, 30);
      await checkBrief('POST_MARKET', sch.postMarketEnabled, sch.postMarketTimeIst, 15 * 60 + 45, 45);

      if (sch.watchlistMorningEnabled && withinWindow(sch.watchlistMorningTimeIst, 9 * 60 + 5, 20)) {
        await runOncePerKey('WATCHLIST_MORNING', ist.dateKey, () => this.runAutomationJobNow('WATCHLIST_MORNING').then(() => {}));
      }

      if (sch.autoAltronScanEnabled) {
        const times = sch.autoAltronScanTimesIst?.length ? sch.autoAltronScanTimesIst : ['09:45', '11:30', '14:00'];
        for (const t of times) {
          if (withinWindow(t, 9 * 60 + 45, 12)) {
            await runOncePerKey(`ALTRON_SCAN_${t}`, ist.dateKey, () => this.runAutomationJobNow('ALTRON_SCAN').then(() => {}));
          }
        }
      }

      if (sch.autoGfsScanEnabled && withinWindow(sch.autoGfsScanTimeIst, 15 * 60, 15)) {
        await runOncePerKey('GFS_SCAN', ist.dateKey, () => this.runAutomationJobNow('GFS_SCAN').then(() => {}));
      }

      if (sch.fiiDiiEveningEnabled && withinWindow(sch.fiiDiiEveningTimeIst, 18 * 60 + 30, 30)) {
        await runOncePerKey('FII_DII_EVENING', ist.dateKey, () => this.runAutomationJobNow('FII_DII_EVENING').then(() => {}));
      }

      if (isFriday && sch.ownerWeeklyAnalyticsEnabled && withinWindow('16:30', 16 * 60 + 30, 30)) {
        await runOncePerKey('OWNER_WEEKLY_ANALYTICS', ist.dateKey, () =>
          this.runAutomationJobNow('OWNER_WEEKLY_ANALYTICS').then(() => {})
        );
      }
    }

    if (isSunday && sch.weeklyDigestEnabled && withinWindow(sch.weeklyDigestTimeIst, 18 * 60, 45)) {
      await runOncePerKey('WEEKLY_DIGEST', ist.dateKey, () => this.runAutomationJobNow('WEEKLY_DIGEST').then(() => {}));
    }

    if (slotsDirty) {
      this.config.lastAutomationSlotKeys = slotMap;
      this.saveConfigToDisk();
    }

    await this.evaluatePriceAlerts();
    await this.evaluateEventAlerts();
    await this.evaluateVolatilityAlert();
    return { executed };
  }

  public async runAutomationJobNow(
    job:
      | 'ALTRON_SCAN'
      | 'GFS_SCAN'
      | 'FII_DII_EVENING'
      | 'WEEKLY_DIGEST'
      | 'WATCHLIST_MORNING'
      | 'OWNER_WEEKLY_ANALYTICS'
  ): Promise<{ sentCount: number; summary: string }> {
    const dataset = await this.ensureLiveDataset();
    let sentCount = 0;

    if (job === 'FII_DII_EVENING') {
      const html = await buildFiiDiiEveningDrop(dataset);
      for (const cid of this.config.ownerChatIds) {
        const res = await this.sendHtmlMessage(cid, html);
        if (res.ok) sentCount++;
      }
      if (this.config.clientFeatures.enabled) {
        sentCount += await this.broadcastToClients(html);
      }
      const summary = `FII/DII evening drop sent to ${sentCount} target(s)`;
      this.appendLog({ kind: 'BRIEF', audience: 'SYSTEM', status: sentCount > 0 ? 'SENT' : 'SKIPPED', summary });
      this.mirrorToAlertHub({
        section: 'MARKET_INTEL',
        severity: 'INFO',
        title: '🏦 FII / DII Evening Institutional Flow Drop',
        body: html,
        dedupeKey: `tg-fiidii:${getIstDateKey()}`,
        cooldownMs: 3600_000,
      });
      return { sentCount, summary };
    }

    if (job === 'WEEKLY_DIGEST') {
      const openCount = this.openTradesSnapshot.length;
      const closedCount = this.closedTradesSnapshot.length;
      const winCount = this.closedTradesSnapshot.filter((t) => t.netPnlInr > 0).length;
      const avgR =
        closedCount > 0
          ? this.closedTradesSnapshot.reduce((s, t) => s + (t.realizedRMultiple || 0), 0) / closedCount
          : 0;
      const html = buildWeeklyInstitutionalDigest(dataset, { openCount, closedCount, winCount, avgR });
      for (const cid of this.config.ownerChatIds) {
        const res = await this.sendHtmlMessage(cid, html);
        if (res.ok) sentCount++;
      }
      if (this.config.clientFeatures.enabled) {
        sentCount += await this.broadcastToClients(html);
      }
      const summary = `Weekly digest sent to ${sentCount} target(s)`;
      this.appendLog({ kind: 'BRIEF', audience: 'SYSTEM', status: sentCount > 0 ? 'SENT' : 'SKIPPED', summary });
      this.mirrorToAlertHub({
        section: 'MARKET_INTEL',
        severity: 'INFO',
        title: '📅 Weekly Institutional Market Digest',
        body: html,
        dedupeKey: `tg-weekly:${getIstDateKey()}`,
        cooldownMs: 3600_000,
      });
      return { sentCount, summary };
    }

    if (job === 'WATCHLIST_MORNING') {
      const ownerMsg = buildWatchlistMorningDigest(this.config.ownerWatchlist ?? [], dataset);
      if (ownerMsg) {
        for (const cid of this.config.ownerChatIds) {
          const res = await this.sendHtmlMessage(cid, ownerMsg);
          if (res.ok) sentCount++;
        }
      }
      for (const c of this.config.clients) {
        if (!c.active) continue;
        const cMsg = buildWatchlistMorningDigest(c.watchlistTickers ?? [], dataset);
        if (cMsg) {
          const res = await this.sendHtmlMessage(
            c.chatId,
            `${cMsg}\n\n<i>${escapeTgHtml(this.config.clientFeatures.disclaimerText)}</i>`
          );
          if (res.ok) sentCount++;
        }
      }
      const summary = `Watchlist morning digest sent to ${sentCount} recipient(s)`;
      this.appendLog({ kind: 'EVENT', audience: 'SYSTEM', status: sentCount > 0 ? 'SENT' : 'SKIPPED', summary });
      if (ownerMsg) {
        this.mirrorToAlertHub({
          section: 'MARKET_INTEL',
          severity: 'INFO',
          title: '⭐ Morning Watchlist Digest',
          body: ownerMsg,
          dedupeKey: `tg-wl:${getIstDateKey()}`,
          cooldownMs: 3600_000,
        });
      }
      return { sentCount, summary };
    }

    if (job === 'OWNER_WEEKLY_ANALYTICS') {
      const html = buildOwnerWeeklyAnalytics({
        activeClients: this.config.clients.filter((c) => c.active).length,
        totalClients: this.config.clients.length,
        activeInvites: this.config.inviteCodes.filter((i) => i.active).length,
        globalAiCallsToday: this.globalAiCallsToday,
        logs: this.logs,
      });
      for (const cid of this.config.ownerChatIds) {
        const res = await this.sendHtmlMessage(cid, html);
        if (res.ok) sentCount++;
      }
      const summary = `Owner weekly analytics sent to ${sentCount} owner chat(s)`;
      this.appendLog({ kind: 'BRIEF', audience: 'OWNER', status: sentCount > 0 ? 'SENT' : 'SKIPPED', summary });
      this.mirrorToAlertHub({
        section: 'ADMIN_BILLING',
        severity: 'INFO',
        title: '📊 Owner Weekly Telegram Analytics',
        body: html,
        dedupeKey: `tg-owner-wk:${getIstDateKey()}`,
        cooldownMs: 3600_000,
      });
      return { sentCount, summary };
    }

    // ALTRON_SCAN or GFS_SCAN
    const mode = job === 'GFS_SCAN' ? 'gfs' : 'altron';
    const html = await buildScanReply(mode, '', dataset);
    for (const cid of this.config.ownerChatIds) {
      const res = await this.sendHtmlMessage(cid, html);
      if (res.ok) sentCount++;
    }
    if (this.config.clientFeatures.enabled) {
      sentCount += await this.broadcastToClients(html);
    }
    const summary = `Auto ${mode.toUpperCase()} scan sent to ${sentCount} target(s)`;
    this.appendLog({ kind: 'EVENT', audience: 'SYSTEM', status: sentCount > 0 ? 'SENT' : 'SKIPPED', summary });
    return { sentCount, summary };
  }

  private async evaluateVolatilityAlert(): Promise<void> {
    if (!this.deps || !this.config.schedule.volatilityAlertEnabled) return;
    const dataset = this.deps.getDataset();
    const nifty = dataset.tape?.find((t) => t.symbol.toUpperCase().includes('NIFTY 50'));
    const vix = dataset.tape?.find((t) => t.symbol.toUpperCase().includes('VIX'));
    const niftyThreshold = Math.max(0.5, this.config.schedule.niftyMovePctThreshold ?? 1.5);
    const vixThreshold = Math.max(3, this.config.schedule.vixSpikePctThreshold ?? 10);

    const reasons: string[] = [];
    if (nifty && Math.abs(nifty.change1dPct) >= niftyThreshold) {
      reasons.push(`NIFTY 50 moved ${formatSignedPctStr(nifty.change1dPct)} (threshold ±${niftyThreshold}%)`);
    }
    if (vix && vix.change1dPct >= vixThreshold) {
      reasons.push(`India VIX spiked ${formatSignedPctStr(vix.change1dPct)} (threshold +${vixThreshold}%)`);
    }
    if (reasons.length === 0) return;

    const todayIst = getIstDateKey();
    const slotKey = 'VOLATILITY_SPIKE';
    const slotMap = this.config.lastAutomationSlotKeys ?? {};
    if (slotMap[slotKey] === todayIst) return;
    this.config.lastAutomationSlotKeys = { ...slotMap, [slotKey]: todayIst };
    this.saveConfigToDisk();

    const html = buildVolatilitySpikeAlert({
      niftyChangePct: nifty?.change1dPct,
      vixLevel: vix?.lastValue,
      vixChangePct: vix?.change1dPct,
      reasons,
    });
    for (const cid of this.config.ownerChatIds) {
      await this.sendHtmlMessage(cid, html);
    }
    if (this.config.clientFeatures.enabled) {
      await this.broadcastToClients(html);
    }
    this.appendLog({ kind: 'RISK_BREACH', audience: 'SYSTEM', status: 'SENT', summary: reasons.join(' | ') });
    this.mirrorToAlertHub({
      section: 'MARKET_INTEL',
      severity: 'CRITICAL',
      title: '⚡ Market Volatility / VIX Spike Alert',
      body: reasons.join('\n'),
      dedupeKey: `tg-vol:${todayIst}`,
      cooldownMs: 3600_000,
    });
  }

  private async evaluatePriceAlerts(): Promise<void> {
    if (!this.deps) return;
    const dataset = this.deps.getDataset();
    if (!dataset.stocks || dataset.stocks.length === 0) return;
    const priceByTicker = new Map<string, number>();
    for (const s of dataset.stocks) {
      priceByTicker.set(s.ticker.toUpperCase(), s.cmp);
    }

    let dirty = false;
    const ownerFired = evaluatePriceAlertsForList(this.config.ownerPriceAlerts, priceByTicker);
    if (ownerFired.length > 0) {
      dirty = true;
      for (const a of ownerFired) {
        const cmp = priceByTicker.get(a.ticker.toUpperCase()) ?? a.price;
        const msg = `🔔 <b>PRICE ALERT TRIGGERED — ${escapeTgHtml(a.ticker)}</b>\n• Condition: ${a.op} ${formatPriceInr(a.price)}\n• Live CMP: <b>${formatPriceInr(cmp)}</b>`;
        for (const cid of this.config.ownerChatIds) {
          await this.sendHtmlMessage(cid, msg, buildStockInlineKeyboard(a.ticker, (this.config.ownerWatchlist ?? []).includes(a.ticker)));
        }
      }
    }

    for (const client of this.config.clients) {
      if (!client.active) continue;
      const clientFired = evaluatePriceAlertsForList(client.priceAlerts, priceByTicker);
      if (clientFired.length > 0) {
        dirty = true;
        for (const a of clientFired) {
          const cmp = priceByTicker.get(a.ticker.toUpperCase()) ?? a.price;
          const msg = `🔔 <b>PRICE ALERT — ${escapeTgHtml(a.ticker)}</b>\n• Condition: ${a.op} ${formatPriceInr(a.price)}\n• Live CMP: <b>${formatPriceInr(cmp)}</b>`;
          await this.sendHtmlMessage(client.chatId, msg, buildStockInlineKeyboard(a.ticker, (client.watchlistTickers ?? []).includes(a.ticker)));
        }
      }
    }
    if (dirty) this.saveConfigToDisk();
  }

  private async evaluateEventAlerts(): Promise<void> {
    if (!this.deps) return;
    const dataset = this.deps.getDataset();
    if (!dataset.stocks || dataset.stocks.length === 0) return;
    const ea = this.config.schedule.eventAlerts;
    let dirty = false;

    if (ea.reg30HighImpact) {
      const existing = this.config.seenReg30Ids ?? [];
      if (existing.length === 0) {
        // Seed baseline on first boot so historical filings do not flood Telegram
        this.config.seenReg30Ids = (dataset.reg30Disclosures ?? [])
          .map((r) => r.id)
          .filter(Boolean)
          .slice(-300);
        dirty = true;
      } else {
        const seen = new Set(existing);
        const fresh = detectNewReg30HighImpact(dataset, seen);
        if (fresh.length > 0) {
          for (const item of fresh) seen.add(item.id);
          this.config.seenReg30Ids = Array.from(seen).slice(-300);
          this.saveConfigToDisk();
          dirty = false;
          for (const item of fresh.slice(0, 3)) {
            if (!this.allowAutomatedAlertSend()) break;
            for (const cid of this.config.ownerChatIds) await this.sendHtmlMessage(cid, item.html);
            if (this.config.clientFeatures.enabled) {
              await this.broadcastToClients(item.html);
            }
            this.appendLog({ kind: 'EVENT', audience: 'SYSTEM', status: 'SENT', summary: item.summary });
            this.mirrorToAlertHub({
              section: 'MARKET_INTEL',
              severity: 'SIGNAL',
              title: `📋 Reg.30 High-Impact: ${item.summary.slice(0, 90)}`,
              body: item.html,
              dedupeKey: `tg-reg30:${item.id}`,
              cooldownMs: 3600_000,
            });
          }
        }
      }
    }

    if (ea.fiiDiiBlockDeals) {
      const existing = this.config.seenDealIds ?? [];
      if (existing.length === 0) {
        // Seed baseline on first boot so historical deals do not flood Telegram
        this.config.seenDealIds = (dataset.deals ?? [])
          .map((d) => d.id)
          .filter(Boolean)
          .slice(-300);
        dirty = true;
      } else {
        const seen = new Set(existing);
        const fresh = detectNewLargeDeals(dataset, seen, Math.max(10, this.config.schedule.minBlockDealCr ?? 50));
        if (fresh.length > 0) {
          for (const item of fresh) seen.add(item.id);
          this.config.seenDealIds = Array.from(seen).slice(-300);
          this.saveConfigToDisk();
          dirty = false;
          for (const item of fresh.slice(0, 3)) {
            if (!this.allowAutomatedAlertSend()) break;
            for (const cid of this.config.ownerChatIds) await this.sendHtmlMessage(cid, item.html);
            if (this.config.clientFeatures.enabled) {
              await this.broadcastToClients(item.html);
            }
            this.appendLog({ kind: 'EVENT', audience: 'SYSTEM', status: 'SENT', summary: item.summary });
            this.mirrorToAlertHub({
              section: 'MARKET_INTEL',
              severity: 'SIGNAL',
              title: `🐋 Institutional Block Deal: ${item.summary.slice(0, 90)}`,
              body: item.html,
              dedupeKey: `tg-deal:${item.id}`,
              cooldownMs: 3600_000,
            });
          }
        }
      }
    }

    if (ea.rrgQuadrantFlips) {
      const prev = this.config.lastRrgQuadrants ?? {};
      const { flips, nextQuadrants } = detectNewRrgFlips(dataset, prev);
      if (Object.keys(prev).length === 0) {
        // Seed baseline quadrants silently on first run
        this.config.lastRrgQuadrants = nextQuadrants;
        dirty = true;
      } else {
        if (JSON.stringify(nextQuadrants) !== JSON.stringify(prev)) {
          this.config.lastRrgQuadrants = nextQuadrants;
          this.saveConfigToDisk();
          dirty = false;
        }
        for (const flip of flips.slice(0, 3)) {
          if (!this.allowAutomatedAlertSend()) break;
          for (const cid of this.config.ownerChatIds) await this.sendHtmlMessage(cid, flip.html);
          if (this.config.clientFeatures.enabled) {
            await this.broadcastToClients(flip.html);
          }
          this.appendLog({
            kind: 'EVENT',
            audience: 'SYSTEM',
            status: 'SENT',
            summary: `RRG ${flip.sector}: ${flip.from} -> ${flip.to}`,
          });
          this.mirrorToAlertHub({
            section: 'MARKET_INTEL',
            severity: 'SIGNAL',
            title: `🧭 RRG Flip — ${flip.sector}: ${flip.from} → ${flip.to}`,
            body: flip.html,
            dedupeKey: `tg-rrg:${flip.sector}:${flip.to}:${getIstDateKey()}`,
            cooldownMs: 3600_000,
          });
        }
      }
    }

    if (dirty) this.saveConfigToDisk();
  }
}

export const telegramBotService = new TelegramBotService();
