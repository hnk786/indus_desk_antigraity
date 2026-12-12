import crypto from 'node:crypto';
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
  TelegramClientSubscription,
  TelegramDispatchLogEntry,
  TelegramInviteCode,
  TelegramRiskProfile,
} from '../../src/types/telegram.ts';
import {
  computeFixedRiskPositionSize,
  computePortfolioRiskSummary,
  DEFAULT_TELEGRAM_RISK_PROFILE,
} from '../engines/risk/positionSizingEngine.ts';
import { ALL_STRATEGIES } from '../engines/strategy/index.ts';
import {
  buildAiCopilotReply,
  buildAiReportReply,
  buildDcfValuationReply,
  buildFiiDiiReply,
  buildForensicsReply,
  buildMacroAndActionsReply,
  buildMarketBriefMessage,
  buildNewsAndReg30Reply,
  buildNlScreenReply,
  buildRrgSectorReply,
  buildScanReply,
  buildSignalDeskIntel,
  buildStock360Reply,
  buildVgmLeaderboardReply,
  escapeTgHtml,
  formatInrCompact,
  formatPriceInr,
  formatSignedPctStr,
  summarizeModelSignalDay,
  type SignalDeskIntel,
} from './telegramIntelligenceService.ts';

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
  const envChat = (process.env.TELEGRAM_CHAT_ID || '').trim();
  return {
    enabled: true,
    paused: false,
    ownerChatIds: envChat ? [envChat] : [],
    clientChannelIds: [],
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
      },
    },
    schedule: {
      preMarketEnabled: true,
      preMarketTimeIst: '08:45',
      midDayEnabled: true,
      midDayTimeIst: '12:30',
      postMarketEnabled: true,
      postMarketTimeIst: '15:45',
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
  private schedulerTimer: ReturnType<typeof setInterval> | null = null;
  private pendingTimers = new Set<ReturnType<typeof setTimeout>>();
  private botUsername: string | null = null;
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

  constructor() {
    this.config = this.loadConfigFromDisk();
    this.logs = this.loadLogsFromDisk();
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
      return {
        ...def,
        ...parsed,
        riskProfile: { ...def.riskProfile, ...(parsed.riskProfile ?? {}) },
        clientFeatures: {
          ...def.clientFeatures,
          ...(parsed.clientFeatures ?? {}),
          allowedCommands: {
            ...def.clientFeatures.allowedCommands,
            ...(parsed.clientFeatures?.allowedCommands ?? {}),
          },
        },
        schedule: {
          ...def.schedule,
          ...(parsed.schedule ?? {}),
          eventAlerts: {
            ...def.schedule.eventAlerts,
            ...(parsed.schedule?.eventAlerts ?? {}),
          },
        },
        ownerChatIds: Array.isArray(parsed.ownerChatIds)
          ? parsed.ownerChatIds.map(String)
          : def.ownerChatIds,
        clientChannelIds: Array.isArray(parsed.clientChannelIds)
          ? parsed.clientChannelIds.map(String)
          : def.clientChannelIds,
        ownerEnabledStrategyIds: Array.isArray(parsed.ownerEnabledStrategyIds)
          ? parsed.ownerEnabledStrategyIds
          : def.ownerEnabledStrategyIds,
        clients: Array.isArray(parsed.clients) ? parsed.clients : def.clients,
        inviteCodes: Array.isArray(parsed.inviteCodes) ? parsed.inviteCodes : def.inviteCodes,
        strategyOverrides: parsed.strategyOverrides ?? def.strategyOverrides,
      };
    } catch {
      return def;
    }
  }

  private saveConfigToDisk(): void {
    try {
      this.ensureDataDir();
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
        clientChannelIds: Array.isArray(remote.clientChannelIds)
          ? remote.clientChannelIds.map(String)
          : def.clientChannelIds,
        clients: Array.isArray(remote.clients) ? remote.clients : def.clients,
        inviteCodes: Array.isArray(remote.inviteCodes) ? remote.inviteCodes : def.inviteCodes,
        strategyOverrides: remote.strategyOverrides ?? def.strategyOverrides,
      };
      this.ensureDataDir();
      fs.writeFileSync(CONFIG_PATH, JSON.stringify(this.config, null, 2), 'utf8');
      console.log(
        `[TelegramBot] Restored config from Firestore (${this.config.clients.length} clients, ${this.config.inviteCodes.length} invites)`
      );
      return true;
    } catch (err) {
      console.error('[TelegramBot] Firestore restore warning:', err instanceof Error ? err.message : err);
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
      await fetch(url, {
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
    } catch (err) {
      console.error('[TelegramBot] Firestore sync warning:', err instanceof Error ? err.message : err);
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
        clientChannelIds: Array.isArray(remote.clientChannelIds)
          ? remote.clientChannelIds.map(String)
          : def.clientChannelIds,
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
        if (this.getToken() && this.config.enabled && !pollDisabledByEnv) {
          void this.startPolling();
        }
      });
    this.startScheduler();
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

  public async sendHtmlMessage(chatId: string, htmlText: string): Promise<{ ok: boolean; error?: string }> {
    const chunks = splitTelegramHtmlMessage(htmlText);
    for (const chunk of chunks) {
      const resp = await this.telegramApiCall('sendMessage', {
        chat_id: chatId,
        text: chunk,
        parse_mode: 'HTML',
        disable_web_page_preview: true,
      });
      if (!resp.ok) {
        return { ok: false, error: resp.description || `Telegram HTTP ${resp.errorCode}` };
      }
    }
    return { ok: true };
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
          }>
        >(
          'getUpdates',
          {
            offset: this.lastUpdateOffset,
            timeout: 25,
            allowed_updates: ['message'],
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
          if (u.message?.text) {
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

  public async handleIncomingCommand(message: {
    text?: string;
    chat: { id: number; type: string; username?: string; first_name?: string; title?: string };
    from?: { id: number; username?: string; first_name?: string };
  }): Promise<void> {
    const chatId = String(message.chat.id);
    const parsed = parseBotCommand(message.text || '');
    if (!parsed) return;

    const role = resolveActorRole(chatId, this.config);
    const { command, args, rawArgs } = parsed;

    // 1. Always allow /start, /help, and /guide for onboarding & usage
    if (command === '/start' || command === '/help') {
      const reply = this.buildHelpText(chatId, role);
      await this.sendHtmlMessage(chatId, reply);
      return;
    }

    if (command === '/guide') {
      const reply = this.buildGuideText(role);
      await this.sendHtmlMessage(chatId, reply);
      return;
    }

    if (command === '/subscribe') {
      const code = (args[0] || '').trim().toUpperCase();
      if (!code) {
        await this.sendHtmlMessage(chatId, 'Usage: <code>/subscribe INVITE_CODE</code>');
        return;
      }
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
        `✅ <b>Welcome to Indus Equity Desk Intelligence!</b>\nTier: <b>${invite.tier}</b>\n\nSend <code>/help</code> to explore commands, or <code>/myrisk 500000 1</code> to set your personal position-sizing profile.\n\n<i>${escapeTgHtml(this.config.clientFeatures.disclaimerText)}</i>`
      );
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
        `📡 <b>Indus Equity Desk — Bot Status</b>`,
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
    const ensureClientPerm = async (allowed: boolean, label: string): Promise<boolean> => {
      if (isOwner || allowed) return true;
      await this.sendHtmlMessage(chatId, `⛔ <b>${label}</b> is currently disabled for client access.`);
      return false;
    };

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
      const reply = buildStock360Reply(rawArgs, dataset);
      await this.sendHtmlMessage(chatId, reply + disclaimer);
      return;
    }

    if (command === '/vgm') {
      if (!(await ensureClientPerm(perms.vgm, '/vgm'))) return;
      await this.sendHtmlMessage(chatId, buildVgmLeaderboardReply(rawArgs, dataset) + disclaimer);
      return;
    }

    if (command === '/rrg') {
      if (!(await ensureClientPerm(perms.rrg, '/rrg'))) return;
      await this.sendHtmlMessage(chatId, buildRrgSectorReply(dataset) + disclaimer);
      return;
    }

    if (command === '/fiidii') {
      if (!(await ensureClientPerm(perms.fiidii, '/fiidii'))) return;
      await this.sendHtmlMessage(chatId, (await buildFiiDiiReply(dataset)) + disclaimer);
      return;
    }

    if (command === '/forensics') {
      if (!(await ensureClientPerm(perms.forensics, '/forensics'))) return;
      await this.sendHtmlMessage(chatId, buildForensicsReply(rawArgs, dataset) + disclaimer);
      return;
    }

    if (command === '/dcf') {
      if (!(await ensureClientPerm(perms.dcf, '/dcf'))) return;
      await this.sendHtmlMessage(chatId, buildDcfValuationReply(rawArgs, dataset) + disclaimer);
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
      await this.sendHtmlMessage(chatId, '⏳ Running live multi-timeframe scan...');
      const reply = await buildScanReply(modeArg, tickerArg, dataset);
      await this.sendHtmlMessage(chatId, reply + disclaimer);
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
      `🏦 <b>Indus Equity Desk — Telegram Intelligence Bot</b>`,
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
        `📘 <b>Indus Equity Desk — Quick Start Guide</b>`,
        ``,
        `1️⃣ Ask the desk owner for an invite code and send:`,
        `<code>/subscribe YOUR_CODE</code>`,
        ``,
        `2️⃣ Once subscribed, send <code>/guide</code> again to see all research, screening, and sizing workflows.`,
      ].join('\n');
    }

    const common = [
      `📘 <b>Indus Equity Desk — Bot User Guide</b>`,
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
          const res = await this.sendHtmlMessage(cid, html);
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
          const res = await this.sendHtmlMessage(client.chatId, userHtml);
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
        const res = await this.sendHtmlMessage(cid, ownerHtml);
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
        await this.sendHtmlMessage(chId, clientHtml);
      }
      for (const client of this.config.clients) {
        if (client.active && client.subscribedSignals) {
          await this.sendHtmlMessage(client.chatId, clientHtml);
        }
      }
    }
  }

  public async sendTestSignal(audience: 'OWNER' | 'CLIENT' | 'BOTH' = 'BOTH'): Promise<{
    sentCount: number;
    errors: string[];
  }> {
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
    const dataset = await this.ensureLiveDataset();
    const todayIst = getIstDateKey();
    const closedToday = this.closedTradesSnapshot.filter(
      (t) => (t.exitTimeIso || '').slice(0, 10) === todayIst
    );
    const modelStats =
      kind === 'POST_MARKET'
        ? summarizeModelSignalDay(this.openTradesSnapshot, closedToday)
        : undefined;
    const baseMsg = buildMarketBriefMessage(kind, dataset, modelStats);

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
      void this.evaluateScheduledBriefs();
    }, 30_000);
  }

  private async evaluateScheduledBriefs(): Promise<void> {
    if (!this.getToken() || !this.config.enabled || this.config.paused) return;
    const ist = getIstClockParts();
    if (ist.weekday === 0 || ist.weekday === 6) return; // Mon-Fri only

    const checkAndFire = async (
      kind: TelegramBriefKind,
      enabled: boolean,
      timeIst: string,
      defaultMins: number
    ) => {
      if (!enabled) return;
      if (this.lastBriefSentDates[kind] === ist.dateKey) return;
      const targetMins = parseHhMmMinutes(timeIst, defaultMins);
      if (ist.minutesOfDay >= targetMins && ist.minutesOfDay <= targetMins + 15) {
        this.lastBriefSentDates[kind] = ist.dateKey;
        await this.sendMarketBrief(kind, 'BOTH').catch((err) => {
          console.error(`[TelegramBot] Scheduled ${kind} brief error:`, err);
        });
      }
    };

    await checkAndFire(
      'PRE_MARKET',
      this.config.schedule.preMarketEnabled,
      this.config.schedule.preMarketTimeIst,
      8 * 60 + 45
    );
    await checkAndFire(
      'MID_DAY',
      this.config.schedule.midDayEnabled,
      this.config.schedule.midDayTimeIst,
      12 * 60 + 30
    );
    await checkAndFire(
      'POST_MARKET',
      this.config.schedule.postMarketEnabled,
      this.config.schedule.postMarketTimeIst,
      15 * 60 + 45
    );
  }
}

export const telegramBotService = new TelegramBotService();
