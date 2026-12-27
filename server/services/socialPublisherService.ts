import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { GoogleGenAI } from '@google/genai';
import type { MarketDataset } from '../../src/types/market.ts';
import { buildEarningsBoardSnapshot } from './earningsBoardService.ts';
import { buildMacroPolicyCalendarEvents } from './macroCalendarData.ts';
import { getApexDeskSnapshot } from './apexDeskService.ts';
import { escapeTgHtml } from './telegramIntelligenceService.ts';
import {
  DEFAULT_VOICESTUDIO_MODEL,
  DEFAULT_VOICESTUDIO_URL,
  DEFAULT_VOICESTUDIO_VOICE_ID,
  getVoiceStudioStatus,
  saveStudioMediaBuffer,
  synthesizeWithVoiceStudio,
} from './voiceStudioTtsService.ts';
import { synthesizeWithElevenLabs } from './elevenLabsTtsService.ts';
import { renderVerticalReelMp4 } from './reelRendererService.ts';
import {
  pickVoicePresetForCatalyst,
  REEL_THEME_CONFIG,
  SMART_VOICE_OPTIONS,
  type ReelVisualTheme,
} from './reelVoiceRouter.ts';

export type CatalystKind =
  | 'Q3_EARNINGS'
  | 'MACRO_POLICY'
  | 'EDGE_APLUS'
  | 'FII_DII_FLOW'
  | 'SECTOR_RRG'
  | 'MF_FLOW';

export interface StudioCatalyst {
  id: string;
  kind: CatalystKind;
  badge: string;
  title: string;
  summary: string;
  ticker?: string;
  dateLabel?: string;
  facts: string[];
  recommendedVoiceId?: string;
  recommendedVoiceLabel?: string;
  recommendedTheme?: ReelVisualTheme;
  recommendedThemeLabel?: string;
  recommendedIcon?: string;
}

export type PackStatus = 'DRAFT' | 'APPROVED' | 'PUBLISHED' | 'PARTIAL' | 'FAILED';

export interface SocialPackContent {
  linkedinHook: string;
  linkedinBody: string;
  linkedinPoll?: { question: string; options: string[] };
  xThread: string[];
  instagramCaption: string;
  instagramSlides: string[];
  telegramHtml: string;
  reelScript: string;
  hashtags: string[];
}

export interface ChannelDeliveryReceipt {
  ok: boolean;
  sentAtIso: string;
  detail?: string;
  error?: string;
}

export interface ReelAudioMeta {
  filename: string;
  url: string;
  engine: 'voicestudio' | 'elevenlabs';
  voiceId: string;
  voiceName: string;
  generatedAtIso: string;
  sizeBytes: number;
}

export interface ReelVideoMeta {
  filename: string;
  url: string;
  durationSec: number;
  generatedAtIso: string;
  sizeBytes: number;
  theme?: ReelVisualTheme;
  musicEnabled?: boolean;
}

export interface SocialAutopilotPack {
  id: string;
  catalystId: string;
  catalystKind: CatalystKind;
  topic: string;
  ticker?: string;
  brandName: string;
  status: PackStatus;
  createdAtIso: string;
  updatedAtIso: string;
  usedAi: boolean;
  content: SocialPackContent;
  selectedVoiceId?: string;
  selectedVoiceLabel?: string;
  selectedTheme?: ReelVisualTheme;
  musicEnabled?: boolean;
  reelAudio?: ReelAudioMeta;
  reelVideo?: ReelVideoMeta;
  deliveries: {
    telegram?: ChannelDeliveryReceipt;
    webhook?: ChannelDeliveryReceipt;
  };
}

export interface SocialPublisherConfig {
  telegramEnabled: boolean;
  telegramTarget: 'OWNER_GROUP' | 'CLIENT_CHANNELS' | 'BOTH';
  webhookEnabled: boolean;
  webhookUrl: string;
  webhookSecret: string;
  autoDraftEnabled: boolean;
  autoDraftTimesIst: string[];
  requireApproval: boolean;
  defaultBrandName: string;
  disclaimerText: string;
  voiceEngine: 'VOICESTUDIO' | 'ELEVENLABS' | 'NONE';
  voiceStudioUrl: string;
  voiceStudioVoiceId: string;
  voiceStudioModel: string;
  voiceStudioSpeed: number;
  voiceStudioNumStep: 16 | 32;
  autoSynthesizeReelAudio: boolean;
  autoRenderReelMp4: boolean;
  reelMusicEnabled: boolean;
  fallbackToElevenLabs: boolean;
  updatedAtIso: string;
}

export interface PublicSocialPublisherConfig extends Omit<SocialPublisherConfig, 'webhookSecret'> {
  webhookSecretConfigured: boolean;
}

const CONFIG_PATH = path.resolve(process.cwd(), 'server/data/social-publisher-config.json');
const QUEUE_PATH = path.resolve(process.cwd(), 'server/data/social-autopilot-queue.json');
const DEFAULT_DISCLAIMER =
  'Educational & research purpose only. Not SEBI-registered investment advice.';

export function createDefaultPublisherConfig(): SocialPublisherConfig {
  return {
    telegramEnabled: true,
    telegramTarget: 'OWNER_GROUP',
    webhookEnabled: false,
    webhookUrl: '',
    webhookSecret: '',
    autoDraftEnabled: false,
    autoDraftTimesIst: ['08:30', '16:00'],
    requireApproval: true,
    defaultBrandName: 'VectorEdge',
    disclaimerText: DEFAULT_DISCLAIMER,
    voiceEngine: 'VOICESTUDIO',
    voiceStudioUrl: DEFAULT_VOICESTUDIO_URL,
    voiceStudioVoiceId: DEFAULT_VOICESTUDIO_VOICE_ID,
    voiceStudioModel: DEFAULT_VOICESTUDIO_MODEL,
    voiceStudioSpeed: 1.0,
    voiceStudioNumStep: 16,
    autoSynthesizeReelAudio: true,
    autoRenderReelMp4: true,
    reelMusicEnabled: true,
    fallbackToElevenLabs: false,
    updatedAtIso: new Date().toISOString(),
  };
}

export function maskPublisherConfig(cfg: SocialPublisherConfig): PublicSocialPublisherConfig {
  const { webhookSecret, ...rest } = cfg;
  return {
    ...rest,
    webhookSecretConfigured: Boolean(webhookSecret && webhookSecret.trim().length > 0),
  };
}

export function signWebhookPayload(rawBody: string, secret: string): string {
  const digest = crypto.createHmac('sha256', secret).update(rawBody, 'utf8').digest('hex');
  return `sha256=${digest}`;
}

function ensureDataDir(): void {
  const dir = path.dirname(CONFIG_PATH);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}

export function loadPublisherConfig(): SocialPublisherConfig {
  const def = createDefaultPublisherConfig();
  try {
    if (!fs.existsSync(CONFIG_PATH)) return def;
    const raw = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8')) as Partial<SocialPublisherConfig>;
    return { ...def, ...raw };
  } catch {
    return def;
  }
}

export function savePublisherConfig(
  patch: Partial<SocialPublisherConfig>
): SocialPublisherConfig {
  const current = loadPublisherConfig();
  const next: SocialPublisherConfig = {
    ...current,
    ...patch,
    // Keep existing secret if client submits blank or omits it
    webhookSecret:
      typeof patch.webhookSecret === 'string' && patch.webhookSecret.trim().length > 0
        ? patch.webhookSecret.trim()
        : patch.webhookSecret === '__CLEAR__'
        ? ''
        : current.webhookSecret,
    webhookUrl:
      typeof patch.webhookUrl === 'string' ? patch.webhookUrl.trim() : current.webhookUrl,
    autoDraftTimesIst: Array.isArray(patch.autoDraftTimesIst)
      ? patch.autoDraftTimesIst.filter((t) => /^\d{2}:\d{2}$/.test(t)).slice(0, 4)
      : current.autoDraftTimesIst,
    updatedAtIso: new Date().toISOString(),
  };
  ensureDataDir();
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(next, null, 2), 'utf8');
  return next;
}

export function loadSocialQueue(): SocialAutopilotPack[] {
  try {
    if (!fs.existsSync(QUEUE_PATH)) return [];
    const parsed = JSON.parse(fs.readFileSync(QUEUE_PATH, 'utf8'));
    return Array.isArray(parsed) ? (parsed as SocialAutopilotPack[]) : [];
  } catch {
    return [];
  }
}

export function saveSocialQueue(queue: SocialAutopilotPack[]): void {
  ensureDataDir();
  fs.writeFileSync(QUEUE_PATH, JSON.stringify(queue.slice(0, 60), null, 2), 'utf8');
}

export function upsertQueuePack(pack: SocialAutopilotPack): SocialAutopilotPack[] {
  const current = loadSocialQueue();
  const idx = current.findIndex((p) => p.id === pack.id);
  const next =
    idx >= 0
      ? current.map((p, i) => (i === idx ? pack : p))
      : [pack, ...current].slice(0, 60);
  saveSocialQueue(next);
  return next;
}

export function deleteQueuePack(id: string): SocialAutopilotPack[] {
  const next = loadSocialQueue().filter((p) => p.id !== id);
  saveSocialQueue(next);
  return next;
}

function clampText(text: string, maxLen: number): string {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  if (clean.length <= maxLen) return clean;
  const sliced = clean.slice(0, maxLen - 1);
  const lastSpace = sliced.lastIndexOf(' ');
  return `${(lastSpace > maxLen * 0.6 ? sliced.slice(0, lastSpace) : sliced).trim()}…`;
}

/**
 * Pulls up to 6 high-signal, zero-API content catalysts from live local VectorEdge data.
 */
export function buildLiveCatalystSuggestions(dataset: MarketDataset): StudioCatalyst[] {
  const catalysts: StudioCatalyst[] = [];

  // 1. Next upcoming Q3 FY27 Earnings print (preferring F&O high-impact)
  try {
    const board = buildEarningsBoardSnapshot(dataset);
    const pick =
      board.rows.find((r) => (r.daysUntil ?? -1) >= 0 && r.isFno) ??
      board.rows.find((r) => (r.daysUntil ?? -1) >= 0);
    if (pick) {
      const rv = typeof pick.janAvgRvPct === 'number' ? `${pick.janAvgRvPct.toFixed(0)}%` : 'N/A';
      const calm = typeof pick.calmScore === 'number' ? `${pick.calmScore}/100` : 'Cash';
      catalysts.push({
        id: `cat_earn_${pick.ticker}`,
        kind: 'Q3_EARNINGS',
        badge: 'Q3 Earnings',
        title: `${pick.ticker} Q3 FY27 Earnings Preview (${pick.dateLabel})`,
        summary: `Countdown T-${pick.daysUntil ?? '--'}d · Jan avg RV ${rv} · Calm Score ${calm}.`,
        ticker: pick.ticker,
        dateLabel: pick.dateLabel,
        facts: [
          `Result Date: ${pick.dateLabel} (${pick.timeIst})`,
          `CMP: ${pick.cmp !== null ? `₹${pick.cmp.toLocaleString('en-IN')}` : '--'} | VGM Grade: ${pick.vgmGrade ?? '--'}`,
          `Historical Jan Avg Return: ${pick.janAvgRetPct !== null ? `${pick.janAvgRetPct >= 0 ? '+' : ''}${pick.janAvgRetPct.toFixed(1)}%` : '--'} (Win Rate: ${pick.janWinRatePct ?? '--'}%)`,
          `January Avg Realized Vol: ${rv} | Calm Score: ${calm}`,
        ],
      });
    }
  } catch {
    // non-fatal
  }

  // 2. Next high-impact Macro / Policy print
  try {
    const macro = buildMacroPolicyCalendarEvents().filter(
      (e) => e.releaseStatus === 'UPCOMING' && e.impact === 'HIGH'
    );
    const topMacro = macro[0];
    if (topMacro) {
      const note =
        (topMacro.transmission as unknown as { watchNote?: string } | undefined)?.watchNote ??
        'Elevated volatility expected around the release window.';
      catalysts.push({
        id: `cat_macro_${topMacro.id}`,
        kind: 'MACRO_POLICY',
        badge: 'Macro & Policy',
        title: `${topMacro.title} (${topMacro.date})`,
        summary: `Forecast: ${topMacro.consensus} · Previous: ${topMacro.prior}.`,
        dateLabel: topMacro.date,
        facts: [
          `Schedule: ${topMacro.date} at ${topMacro.timeIst} IST (${topMacro.sourceAgency ?? 'Official'})`,
          `Forecast: ${topMacro.consensus} vs Previous: ${topMacro.prior}`,
          `Market Transmission: ${note}`,
        ],
      });
    }
  } catch {
    // non-fatal
  }

  // 3. Edge Desk A+++ / A++ setup
  try {
    const apex = getApexDeskSnapshot({ limit: 10 });
    const top = apex.setups.find((s) => s.isCrownJewel) ?? apex.setups[0];
    if (top) {
      catalysts.push({
        id: `cat_edge_${top.ticker}_${top.timeframe}`,
        kind: 'EDGE_APLUS',
        badge: top.isCrownJewel ? 'A+++ Crown' : 'Edge Setup',
        title: `${top.ticker} (${top.side} · ${top.timeframe}) — Zero-Lookahead Setup Study`,
        summary: `Grade ${top.apexGrade ?? '--'} · Sizing ${top.sizingMultiplier} · Regime ${apex.summary.latestRegime?.label ?? '--'}.`,
        ticker: top.ticker,
        facts: [
          `Setup: ${top.ticker} ${top.side} (${top.timeframe}) | Grade: ${top.apexGrade ?? '--'}`,
          `Sizing Tier: ${top.sizingMultiplier} | Sector: ${top.sector}`,
          `Market Regime: ${apex.summary.latestRegime?.label ?? '--'}`,
          `Desk Total Tracked: ${apex.summary.totalSetups} setups (${apex.summary.crownJewelCount ?? 0} Crown Jewel)`,
        ],
      });
    }
  } catch {
    // non-fatal
  }

  // 4. FII / DII Flow Snapshot
  const latestFlow = dataset.fiiDiiFlows?.[0];
  if (latestFlow) {
    catalysts.push({
      id: `cat_flow_${latestFlow.date}`,
      kind: 'FII_DII_FLOW',
      badge: 'Smart Money',
      title: `FII vs DII Flow Breakdown (${latestFlow.date})`,
      summary: `FII ${latestFlow.fiiNetCr >= 0 ? '+' : ''}₹${Math.round(latestFlow.fiiNetCr)} Cr · DII ${latestFlow.diiNetCr >= 0 ? '+' : ''}₹${Math.round(latestFlow.diiNetCr)} Cr.`,
      dateLabel: latestFlow.date,
      facts: [
        `FII Cash Net: ₹${Math.round(latestFlow.fiiNetCr).toLocaleString('en-IN')} Cr`,
        `DII Cash Net: ₹${Math.round(latestFlow.diiNetCr).toLocaleString('en-IN')} Cr`,
        `Combined Net Institutional Flow: ₹${Math.round(latestFlow.fiiNetCr + latestFlow.diiNetCr).toLocaleString('en-IN')} Cr`,
      ],
    });
  }

  // 5. Sector Rotation Highlight (from loaded stocks)
  if ((dataset.stocks?.length ?? 0) > 0) {
    const secCounts = new Map<string, { sum: number; n: number }>();
    for (const s of dataset.stocks) {
      const sec = String(s.sector || '').trim();
      if (!sec) continue;
      const prev = secCounts.get(sec) ?? { sum: 0, n: 0 };
      prev.sum += Number.isFinite(s.change1mPct) ? s.change1mPct : 0;
      prev.n += 1;
      secCounts.set(sec, prev);
    }
    const ranked = Array.from(secCounts.entries())
      .filter(([, v]) => v.n >= 3)
      .map(([sector, v]) => ({ sector, avg1m: v.sum / v.n, count: v.n }))
      .sort((a, b) => b.avg1m - a.avg1m);
    const leader = ranked[0];
    const laggard = ranked[ranked.length - 1];
    if (leader && laggard) {
      catalysts.push({
        id: `cat_rrg_${leader.sector}`,
        kind: 'SECTOR_RRG',
        badge: 'Sector Rotation',
        title: `Where Smart Money Is Rotating: ${leader.sector} vs ${laggard.sector}`,
        summary: `1M avg: ${leader.sector} ${leader.avg1m >= 0 ? '+' : ''}${leader.avg1m.toFixed(1)}% vs ${laggard.sector} ${laggard.avg1m >= 0 ? '+' : ''}${laggard.avg1m.toFixed(1)}%.`,
        facts: [
          `Leading Sector: ${leader.sector} (${leader.avg1m >= 0 ? '+' : ''}${leader.avg1m.toFixed(1)}% avg 1M across ${leader.count} stocks)`,
          `Lagging Sector: ${laggard.sector} (${laggard.avg1m >= 0 ? '+' : ''}${laggard.avg1m.toFixed(1)}% avg 1M across ${laggard.count} stocks)`,
          `Universe Scanned: ${dataset.stocks.length} NSE equities`,
        ],
      });
    }
  }

  // 6. Evergreen High-Value Education / System Catalyst
  catalysts.push({
    id: 'cat_system_discipline',
    kind: 'MF_FLOW',
    badge: 'Playbook',
    title: 'Why Most Retail Traders Lose in Earnings Season (3 Data-Backed Rules)',
    summary: 'Avoiding IV crush, sizing before entry, and tracking historical Jan realized vol.',
    facts: [
      'Rule 1: Never ignore whether earnings fall BEFORE active F&O expiry.',
      'Rule 2: Size every trade off stop-loss distance (1–2% max account risk).',
      'Rule 3: Check 12-month realized volatility seasonality before writing options.',
    ],
  });

  return catalysts.slice(0, 6).map((c) => {
    const preset = pickVoicePresetForCatalyst(c.kind);
    return {
      ...c,
      recommendedVoiceId: preset.id,
      recommendedVoiceLabel: preset.label,
      recommendedTheme: preset.theme,
      recommendedThemeLabel: preset.themeLabel,
      recommendedIcon: preset.icon,
    };
  });
}

/**
 * Pure deterministic 0-quota 5-platform pack generator.
 * Also serves as guaranteed fallback if Gemini returns 429/timeout.
 */
export function buildDeterministicSocialPack(
  catalyst: StudioCatalyst,
  brandName = 'VectorEdge',
  disclaimerText = DEFAULT_DISCLAIMER
): SocialPackContent {
  const hook = clampText(`${catalyst.title}: the numbers most desks miss.`, 136);
  const bulletLines = catalyst.facts.map((f, i) => `${i + 1}. ${f}`);
  const hashtags = [
    '#IndianStockMarket',
    '#Nifty50',
    catalyst.ticker ? `#${catalyst.ticker.replace(/[^A-Za-z0-9]/g, '')}` : '#NSE',
    '#OptionsTrading',
    '#VectorEdge',
  ];

  const linkedinBody = [
    hook,
    '',
    `Here is the local data breakdown from ${brandName}:`,
    '',
    ...bulletLines.map((b) => `→ ${b}`),
    '',
    'Key takeaway: separate binary event risk from trend conviction before committing capital.',
    '',
    'Save this checklist before the next session. What is your base case here?',
    '',
    `${disclaimerText}`,
  ].join('\n');

  const xThread: string[] = [
    clampText(`${hook}\n\nA quick data thread by ${brandName}: 🧵`, 275),
    ...catalyst.facts.slice(0, 4).map((f, i) => clampText(`${i + 1}/ ${f}`, 275)),
    clampText(
      `Bottom line: define risk before entering & respect event volatility.\n\n${disclaimerText}\n#Nifty50 #NSE`,
      275
    ),
  ];

  const instagramSlides = [
    clampText(catalyst.title, 72),
    ...catalyst.facts.slice(0, 3).map((f) => clampText(f, 88)),
    `Follow @${brandName.replace(/\s+/g, '')} for zero-hype Indian market research.`,
  ];

  const instagramCaption = [
    hook,
    '',
    ...bulletLines,
    '',
    `Save for later · ${disclaimerText}`,
    '',
    hashtags.join(' '),
  ].join('\n');

  const telegramHtml = [
    `📢 <b>${escapeTgHtml(catalyst.badge)} — ${escapeTgHtml(catalyst.title)}</b>`,
    ``,
    ...catalyst.facts.map((f) => `• ${escapeTgHtml(f)}`),
    ``,
    `<i>${escapeTgHtml(disclaimerText)}</i>`,
  ].join('\n');

  const reelScript = [
    `${catalyst.title}.`,
    `Here are the exact numbers from ${brandName}.`,
    ...catalyst.facts.slice(0, 3),
    `Remember: manage risk before chasing returns. Save this for the next trading session.`,
  ].join(' ');

  return {
    linkedinHook: hook,
    linkedinBody,
    linkedinPoll: {
      question: clampText(`Your stance on ${catalyst.ticker || catalyst.badge}?`, 100),
      options: ['Bullish breakout', 'Range / Seller edge', 'Wait for confirmation', 'Bearish risk'],
    },
    xThread,
    instagramCaption,
    instagramSlides,
    telegramHtml,
    reelScript,
    hashtags,
  };
}

export async function generateMultiPlatformPack(params: {
  catalyst: StudioCatalyst;
  brandName: string;
  disclaimerText: string;
  ai: GoogleGenAI | null;
}): Promise<SocialAutopilotPack> {
  const base = buildDeterministicSocialPack(params.catalyst, params.brandName, params.disclaimerText);
  let usedAi = false;
  let content: SocialPackContent = base;

  if (params.ai) {
    try {
      const prompt = [
        `You are an institutional Indian equity research editor writing for "${params.brandName}".`,
        `Convert the following verified market facts into a crisp 5-platform social pack JSON.`,
        `STRICT RULES: Do NOT invent numbers beyond the facts given. Keep LinkedIn hook <= 136 chars. Keep every X tweet <= 275 chars. Tone: calm, crisp, editorial (zero rocket emojis or hype).`,
        `Topic: ${params.catalyst.title}`,
        `Facts:\n${params.catalyst.facts.map((f) => `- ${f}`).join('\n')}`,
        `Return ONLY valid JSON with keys: linkedinHook, linkedinBody, xThread (string[] of 4-5 tweets), instagramCaption, instagramSlides (string[] of 5 short slide headlines), telegramHtml (Telegram HTML using <b> and <i> only), reelScript (~75 words spoken for 30s video), hashtags (string[] of 5).`,
      ].join('\n\n');

      const resp = await params.ai.models.generateContent({
        model: 'gemini-3.5-flash-lite',
        contents: prompt,
        config: { responseMimeType: 'application/json' },
      });
      const text = (resp.text || '').trim();
      const parsed = JSON.parse(text) as Partial<SocialPackContent>;
      if (parsed.linkedinHook && parsed.linkedinBody && Array.isArray(parsed.xThread) && parsed.xThread.length >= 2) {
        usedAi = true;
        content = {
          linkedinHook: clampText(parsed.linkedinHook, 138),
          linkedinBody: String(parsed.linkedinBody).trim(),
          linkedinPoll: base.linkedinPoll,
          xThread: parsed.xThread.slice(0, 6).map((t) => clampText(String(t), 275)),
          instagramCaption: String(parsed.instagramCaption || base.instagramCaption).trim(),
          instagramSlides: Array.isArray(parsed.instagramSlides) && parsed.instagramSlides.length > 0
            ? parsed.instagramSlides.slice(0, 7).map((s) => clampText(String(s), 95))
            : base.instagramSlides,
          telegramHtml: String(parsed.telegramHtml || base.telegramHtml).trim(),
          reelScript: String(parsed.reelScript || base.reelScript).trim(),
          hashtags: Array.isArray(parsed.hashtags) && parsed.hashtags.length > 0
            ? parsed.hashtags.slice(0, 7).map(String)
            : base.hashtags,
        };
      }
    } catch {
      // Fall back cleanly to deterministic zero-quota pack
      usedAi = false;
    }
  }

  const nowIso = new Date().toISOString();
  const pack: SocialAutopilotPack = {
    id: `pack_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    catalystId: params.catalyst.id,
    catalystKind: params.catalyst.kind,
    topic: params.catalyst.title,
    ticker: params.catalyst.ticker,
    brandName: params.brandName,
    status: 'DRAFT',
    createdAtIso: nowIso,
    updatedAtIso: nowIso,
    usedAi,
    content,
    deliveries: {},
  };
  upsertQueuePack(pack);
  return pack;
}

export async function postSignedWebhook(params: {
  url: string;
  secret: string;
  payload: unknown;
}): Promise<{ ok: boolean; status?: number; error?: string }> {
  const url = params.url.trim();
  if (!/^https?:\/\//i.test(url)) {
    return { ok: false, error: 'Webhook URL must start with http:// or https://' };
  }
  const body = JSON.stringify(params.payload);
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'User-Agent': 'VectorEdge-AdminStudio/1.0',
  };
  if (params.secret) {
    headers['X-VectorEdge-Signature'] = signWebhookPayload(body, params.secret);
  }
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10_000);
    const resp = await fetch(url, {
      method: 'POST',
      headers,
      body,
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!resp.ok) {
      const txt = await resp.text().catch(() => '');
      return { ok: false, status: resp.status, error: `HTTP ${resp.status}: ${txt.slice(0, 140)}` };
    }
    return { ok: true, status: resp.status };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Webhook request failed.' };
  }
}

export async function publishSocialPack(params: {
  pack: SocialAutopilotPack;
  cfg: SocialPublisherConfig;
  sendTelegramHtml: (chatId: string, html: string) => Promise<{ ok: boolean; error?: string }>;
  ownerChatIds: string[];
  clientChannelIds: string[];
}): Promise<SocialAutopilotPack> {
  const nowIso = new Date().toISOString();
  const next: SocialAutopilotPack = {
    ...params.pack,
    deliveries: { ...params.pack.deliveries },
    updatedAtIso: nowIso,
  };

  let attempted = 0;
  let succeeded = 0;

  if (params.cfg.telegramEnabled) {
    const targets: string[] = [];
    if (params.cfg.telegramTarget === 'OWNER_GROUP' || params.cfg.telegramTarget === 'BOTH') {
      targets.push(...params.ownerChatIds);
    }
    if (params.cfg.telegramTarget === 'CLIENT_CHANNELS' || params.cfg.telegramTarget === 'BOTH') {
      targets.push(...params.clientChannelIds);
    }
    const uniqueTargets = Array.from(new Set(targets.filter(Boolean)));
    if (uniqueTargets.length > 0) {
      attempted++;
      let sent = 0;
      let lastErr: string | undefined;
      for (const cid of uniqueTargets) {
        const r = await params.sendTelegramHtml(cid, params.pack.content.telegramHtml);
        if (r.ok) sent++;
        else lastErr = r.error;
      }
      if (sent > 0) succeeded++;
      next.deliveries.telegram = {
        ok: sent > 0,
        sentAtIso: nowIso,
        detail: `Sent to ${sent}/${uniqueTargets.length} chat(s)`,
        error: sent > 0 ? undefined : lastErr,
      };
    }
  }

  if (params.cfg.webhookEnabled && params.cfg.webhookUrl) {
    attempted++;
    const whRes = await postSignedWebhook({
      url: params.cfg.webhookUrl,
      secret: params.cfg.webhookSecret,
      payload: {
        event: 'vectoredge.social_pack.publish',
        sentAtIso: nowIso,
        packId: params.pack.id,
        brandName: params.pack.brandName,
        topic: params.pack.topic,
        ticker: params.pack.ticker ?? null,
        platforms: ['linkedin', 'x', 'instagram', 'shorts'],
        content: params.pack.content,
        reelAudio: params.pack.reelAudio ?? null,
        reelVideo: params.pack.reelVideo ?? null,
      },
    });
    if (whRes.ok) succeeded++;
    next.deliveries.webhook = {
      ok: whRes.ok,
      sentAtIso: nowIso,
      detail: whRes.ok ? `HTTP ${whRes.status}` : undefined,
      error: whRes.error,
    };
  }

  if (attempted === 0) {
    next.status = 'FAILED';
  } else if (succeeded === attempted) {
    next.status = 'PUBLISHED';
  } else if (succeeded > 0) {
    next.status = 'PARTIAL';
  } else {
    next.status = 'FAILED';
  }

  upsertQueuePack(next);
  return next;
}

/**
 * Synthesizes Reel voiceover MP3 (defaulting to local VoiceStudio cloned voice `Haroon`)
 * and automatically stitches a native 1080x1920 H.264 + AAC .mp4 Reel via ffmpeg.
 */
export async function synthesizeAndRenderPackReel(params: {
  pack: SocialAutopilotPack;
  cfg: SocialPublisherConfig;
  forceEngine?: 'VOICESTUDIO' | 'ELEVENLABS';
  voiceOptionId?: string;
  theme?: ReelVisualTheme;
  musicEnabled?: boolean;
  renderVideo?: boolean;
}): Promise<{
  ok: boolean;
  pack: SocialAutopilotPack;
  audioError?: string;
  videoError?: string;
}> {
  const { pack, cfg } = params;
  const preferred = params.forceEngine ?? cfg.voiceEngine;
  if (preferred === 'NONE') {
    return { ok: false, pack, audioError: 'Voice engine disabled in Channels settings.' };
  }

  // Auto-match voice & theme to the catalyst kind unless the user overrides inline
  const autoPreset = pickVoicePresetForCatalyst(pack.catalystKind);
  const overrideOpt = params.voiceOptionId
    ? SMART_VOICE_OPTIONS.find((v) => v.id === params.voiceOptionId)
    : undefined;
  const activeOpt = overrideOpt ?? (
    pack.selectedVoiceId
      ? SMART_VOICE_OPTIONS.find((v) => v.id === pack.selectedVoiceId)
      : undefined
  );
  const resolvedTheme: ReelVisualTheme =
    (params.theme && REEL_THEME_CONFIG[params.theme] ? params.theme : undefined) ??
    (pack.selectedTheme && REEL_THEME_CONFIG[pack.selectedTheme] ? pack.selectedTheme : undefined) ??
    autoPreset.theme;
  const resolvedMusicEnabled =
    params.musicEnabled ?? pack.musicEnabled ?? cfg.reelMusicEnabled ?? true;

  let audioBuffer: Buffer | undefined;
  let usedEngine: 'voicestudio' | 'elevenlabs' = 'voicestudio';
  let usedVoiceOptionId = activeOpt?.id ?? autoPreset.id;
  let usedVoiceId = activeOpt?.voiceId ?? autoPreset.voiceId ?? cfg.voiceStudioVoiceId ?? DEFAULT_VOICESTUDIO_VOICE_ID;
  let usedVoiceName = activeOpt?.label ?? autoPreset.label ?? 'Haroon';
  const usedInstruct = activeOpt?.instruct ?? autoPreset.instruct;
  const usedSpeed = activeOpt?.speed ?? autoPreset.speed ?? cfg.voiceStudioSpeed ?? 1.0;
  let audioError: string | undefined;

  if (preferred === 'VOICESTUDIO') {
    const vsStatus = await getVoiceStudioStatus(cfg.voiceStudioUrl);
    if (vsStatus.online) {
      if ((activeOpt?.voiceMode ?? autoPreset.voiceMode) === 'PROFILE') {
        const matched = vsStatus.profiles.find((p) => p.id === usedVoiceId);
        if (matched) usedVoiceName = matched.name;
      }
      const vsRes = await synthesizeWithVoiceStudio({
        text: pack.content.reelScript,
        baseUrl: cfg.voiceStudioUrl,
        voiceId: usedVoiceId,
        instruct: usedInstruct,
        model: cfg.voiceStudioModel || DEFAULT_VOICESTUDIO_MODEL,
        speed: usedSpeed,
        numStep: cfg.voiceStudioNumStep === 32 ? 32 : 16,
        responseFormat: 'wav',
      });
      if (vsRes.ok && vsRes.audioBuffer) {
        audioBuffer = vsRes.audioBuffer;
        usedEngine = 'voicestudio';
      } else {
        audioError = vsRes.error || 'VoiceStudio synthesis failed.';
      }
    } else {
      audioError = `VoiceStudio offline at ${cfg.voiceStudioUrl}`;
    }

    if (!audioBuffer && cfg.fallbackToElevenLabs) {
      const elRes = await synthesizeWithElevenLabs({ text: pack.content.reelScript });
      if (elRes.ok && elRes.audioBuffer) {
        audioBuffer = elRes.audioBuffer;
        usedEngine = 'elevenlabs';
        usedVoiceId = elRes.voiceId;
        usedVoiceName = 'Chris (ElevenLabs)';
        audioError = undefined;
      } else {
        audioError = `${audioError}; ElevenLabs fallback: ${elRes.error || 'failed'}`;
      }
    }
  } else if (preferred === 'ELEVENLABS') {
    const elRes = await synthesizeWithElevenLabs({ text: pack.content.reelScript });
    if (elRes.ok && elRes.audioBuffer) {
      audioBuffer = elRes.audioBuffer;
      usedEngine = 'elevenlabs';
      usedVoiceId = elRes.voiceId;
      usedVoiceName = 'Chris (ElevenLabs)';
    } else {
      audioError = elRes.error || 'ElevenLabs synthesis failed.';
    }
  }

  if (!audioBuffer) {
    return { ok: false, pack, audioError: audioError || 'No audio synthesized.' };
  }

  const nowIso = new Date().toISOString();
  const safeId = pack.id.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48);
  const audioExt = usedEngine === 'voicestudio' ? 'wav' : 'mp3';
  const audioFilename = `${safeId}.${audioExt}`;
  const savedAudio = saveStudioMediaBuffer(audioFilename, audioBuffer);

  const nextPack: SocialAutopilotPack = {
    ...pack,
    selectedVoiceId: usedVoiceOptionId,
    selectedVoiceLabel: usedVoiceName,
    selectedTheme: resolvedTheme,
    musicEnabled: resolvedMusicEnabled,
    reelAudio: {
      filename: audioFilename,
      url: `/api/studio/media/${audioFilename}`,
      engine: usedEngine,
      voiceId: usedVoiceId,
      voiceName: usedVoiceName,
      generatedAtIso: nowIso,
      sizeBytes: savedAudio.sizeBytes,
    },
    updatedAtIso: nowIso,
  };

  let videoError: string | undefined;
  const shouldRenderVideo = params.renderVideo ?? cfg.autoRenderReelMp4;
  if (shouldRenderVideo) {
    const renderRes = await renderVerticalReelMp4({
      id: safeId,
      audioPath: savedAudio.filePath,
      slides: pack.content.instagramSlides?.length ? pack.content.instagramSlides : [pack.topic],
      brandName: pack.brandName || cfg.defaultBrandName || 'VectorEdge',
      topic: pack.topic,
      script: pack.content.reelScript,
      theme: resolvedTheme,
      musicEnabled: resolvedMusicEnabled,
      disclaimer: cfg.disclaimerText,
    });
    if (renderRes.ok && renderRes.filename && renderRes.sizeBytes) {
      nextPack.reelVideo = {
        filename: renderRes.filename,
        url: `/api/studio/media/${renderRes.filename}`,
        durationSec: renderRes.durationSec ?? 0,
        generatedAtIso: new Date().toISOString(),
        sizeBytes: renderRes.sizeBytes,
        theme: renderRes.theme ?? resolvedTheme,
        musicEnabled: renderRes.musicEnabled ?? resolvedMusicEnabled,
      };
    } else {
      videoError = renderRes.error || 'ffmpeg MP4 render failed.';
    }
  }

  upsertQueuePack(nextPack);
  return { ok: true, pack: nextPack, videoError };
}
