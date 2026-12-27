import type { FunctionDeclaration } from '@google/genai';
import type { CopilotContext, CopilotDepthMode, CopilotMessage, CopilotResponse } from './deskCopilot.ts';

export interface CopilotQuotaModelStatus {
  model: string;
  cooledDown: boolean;
  retryInSec: number;
  lastError: string | null;
}

export interface CopilotQuotaStatusSnapshot {
  configured: boolean;
  quickPrimaryModel: string;
  fallbackModel: string;
  deepPrimaryModel: string;
  models: CopilotQuotaModelStatus[];
  cacheEntries: number;
  stats: {
    geminiCalls: number;
    cacheHits: number;
    fastPathHits: number;
    localOnlyHits: number;
    quotaRescues: number;
    rateLimitEvents: number;
    estimatedTokensSaved: number;
  };
  updatedAtIso: string;
}

interface CacheEntry {
  key: string;
  expiresAtMs: number;
  response: CopilotResponse;
}

interface CooldownEntry {
  untilMs: number;
  lastError: string;
}

const MAX_CACHE_ENTRIES = 120;
const LIVE_CACHE_TTL_MS = 5 * 60_000; // 5 min for live market/desk questions
const CONCEPT_CACHE_TTL_MS = 30 * 60_000; // 30 min for conceptual/how-to questions
const DEFAULT_RPM_COOLDOWN_MS = 90_000; // 90s for per-minute RPM bursts
const DEFAULT_RPD_COOLDOWN_MS = 30 * 60_000; // 30m for daily quota exhaustion

const modelCooldowns = new Map<string, CooldownEntry>();
const responseCache = new Map<string, CacheEntry>();

const quotaStats = {
  geminiCalls: 0,
  cacheHits: 0,
  fastPathHits: 0,
  localOnlyHits: 0,
  quotaRescues: 0,
  rateLimitEvents: 0,
  estimatedTokensSaved: 0,
};

export function resetCopilotQuotaStateForTests(): void {
  modelCooldowns.clear();
  responseCache.clear();
  quotaStats.geminiCalls = 0;
  quotaStats.cacheHits = 0;
  quotaStats.fastPathHits = 0;
  quotaStats.localOnlyHits = 0;
  quotaStats.quotaRescues = 0;
  quotaStats.rateLimitEvents = 0;
  quotaStats.estimatedTokensSaved = 0;
}

/**
 * Parses Google's "Please retry in 1h2m3.4s" hint from 429 payloads.
 * Falls back to 30m for daily quota errors or 90s for per-minute RPM bursts.
 */
export function parseRetryDelayMs(rawError: unknown): number {
  const msg = rawError instanceof Error ? rawError.message : String(rawError ?? '');
  const match = msg.match(/retry in\s+((?:\d+(?:\.\d+)?[hms])+)/i);
  if (match) {
    let totalMs = 0;
    const h = match[1].match(/(\d+(?:\.\d+)?)h/i);
    const m = match[1].match(/(\d+(?:\.\d+)?)m/i);
    const s = match[1].match(/(\d+(?:\.\d+)?)s/i);
    if (h) totalMs += Number(h[1]) * 3_600_000;
    if (m) totalMs += Number(m[1]) * 60_000;
    if (s) totalMs += Number(s[1]) * 1_000;
    if (Number.isFinite(totalMs) && totalMs > 0) {
      // Clamp between 15s and 2h so transient glitches never lock out indefinitely
      return Math.min(2 * 3_600_000, Math.max(15_000, Math.round(totalMs)));
    }
  }
  if (/per\s*day|daily|rpd|free_tier_requests.*day/i.test(msg)) {
    return DEFAULT_RPD_COOLDOWN_MS;
  }
  return DEFAULT_RPM_COOLDOWN_MS;
}

export function markModelCooldown(model: string, err: unknown): number {
  const delayMs = parseRetryDelayMs(err);
  const rawMsg = err instanceof Error ? err.message : String(err ?? 'Rate limit');
  modelCooldowns.set(model, {
    untilMs: Date.now() + delayMs,
    lastError: rawMsg.slice(0, 180),
  });
  quotaStats.rateLimitEvents++;
  return delayMs;
}

export function isModelCooledDown(model: string, nowMs = Date.now()): boolean {
  const entry = modelCooldowns.get(model);
  if (!entry) return false;
  if (nowMs >= entry.untilMs) {
    modelCooldowns.delete(model);
    return false;
  }
  return true;
}

export function getCandidateModelsForDepth(
  depth: CopilotDepthMode,
  models: { quick: string; fallback: string; deep: string }
): string[] {
  const ordered =
    depth === 'deep'
      ? [models.deep, models.quick, models.fallback]
      : [models.quick, models.fallback, models.deep];
  const unique = Array.from(new Set(ordered));
  const ready = unique.filter((m) => !isModelCooledDown(m));
  return ready;
}

export function recordGeminiCall(): void {
  quotaStats.geminiCalls++;
}

export function recordFastPathHit(savedTokens = 4500): void {
  quotaStats.fastPathHits++;
  quotaStats.estimatedTokensSaved += savedTokens;
}

export function recordLocalOnlyHit(savedTokens = 4500): void {
  quotaStats.localOnlyHits++;
  quotaStats.estimatedTokensSaved += savedTokens;
}

export function recordQuotaRescue(savedTokens = 4500): void {
  quotaStats.quotaRescues++;
  quotaStats.estimatedTokensSaved += savedTokens;
}

export function recordCacheHit(savedTokens = 5500): void {
  quotaStats.cacheHits++;
  quotaStats.estimatedTokensSaved += savedTokens;
}

function normalizePromptKey(text: string): string {
  return text.toLowerCase().replace(/\s+/g, ' ').replace(/[?.!]+$/g, '').trim();
}

export function isConceptualPrompt(prompt: string): boolean {
  return /^(?:what is|what are|how does|how do|explain|define|difference between)\b/i.test(
    prompt.trim()
  );
}

export function buildCopilotCacheKey(params: {
  prompt: string;
  context: CopilotContext;
  depth: CopilotDepthMode;
  webSearch: boolean;
  syncedAtIst?: string;
}): string {
  return [
    normalizePromptKey(params.prompt),
    params.depth,
    params.webSearch ? 'web1' : 'web0',
    params.context.activeSection ?? '',
    params.context.activeTicker ?? '',
    params.syncedAtIst ?? '',
  ].join('|');
}

export function getCachedCopilotResponse(key: string, nowMs = Date.now()): CopilotResponse | null {
  const entry = responseCache.get(key);
  if (!entry) return null;
  if (nowMs >= entry.expiresAtMs) {
    responseCache.delete(key);
    return null;
  }
  // Refresh LRU order
  responseCache.delete(key);
  responseCache.set(key, entry);
  return {
    ...entry.response,
    cached: true,
    latencyMs: 1,
  };
}

export function setCachedCopilotResponse(
  key: string,
  response: CopilotResponse,
  prompt: string,
  nowMs = Date.now()
): void {
  if (!response.reply || response.quotaRescue) return;
  const ttl = isConceptualPrompt(prompt) ? CONCEPT_CACHE_TTL_MS : LIVE_CACHE_TTL_MS;
  if (responseCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = responseCache.keys().next().value;
    if (oldestKey) responseCache.delete(oldestKey);
  }
  responseCache.set(key, {
    key,
    expiresAtMs: nowMs + ttl,
    response: { ...response },
  });
}

export function shouldAutoEnableWebSearch(prompt: string): boolean {
  return /\b(rbi|sebi|fed|fomc|budget|circular|latest news|breaking news|headline|today'?s news|tariff|geopolit|election|gdp|cpi|inflation|why did .+ (?:fall|drop|rally|jump|crash))\b/i.test(
    prompt
  );
}

/**
 * Strips heavy markdown tables and trims older turns to cut redundant input tokens
 * by ~50-70% on follow-up turns while preserving full context on the latest user turn.
 */
export function compactCopilotHistory(
  messages: CopilotMessage[],
  depth: CopilotDepthMode
): CopilotMessage[] {
  const maxTurns = depth === 'deep' ? 10 : 6;
  const maxOlderAssistantChars = depth === 'deep' ? 1200 : 600;
  const sliced = messages.slice(-maxTurns);
  return sliced.map((m, idx) => {
    const isLast = idx === sliced.length - 1;
    if (isLast || m.role === 'user') return m;
    // Strip verbose markdown table separator rows from older assistant turns
    const compact = m.content
      .split('\n')
      .filter((line) => !/^\s*\|?(\s*:?-+:?\s*\|)+\s*:?-+:?\s*\|?\s*$/.test(line))
      .join('\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
    if (compact.length <= maxOlderAssistantChars) {
      return { ...m, content: compact };
    }
    return {
      ...m,
      content: `${compact.slice(0, maxOlderAssistantChars).trim()}…`,
    };
  });
}

const TOOL_GROUPS: Record<string, string[]> = {
  always: ['get_stock_profile', 'execute_workspace_command'],
  market: ['get_market_pulse', 'get_sector_heatmap_and_rrg', 'get_market_readiness_and_themes'],
  altron_orb: ['get_altron_snapshot', 'scan_altron_watchlist', 'calculate_position_size', 'get_technical_signals'],
  screener: ['screen_stocks_or_playbook', 'scan_stage_and_conviction', 'compare_peers'],
  edge_theta_algo: [
    'get_edge_desk_and_journal',
    'get_theta_iv_and_vrp',
    'get_autopilot_and_warehouse_status',
    'scan_fno_and_intraday_scorecard',
  ],
  valuation_filings: ['get_valuation_and_forensics', 'search_company_filings'],
  flows_mf_news: [
    'get_flows_deals_disclosures',
    'get_mutual_fund_and_news_intel',
    'get_commodities_and_calendar',
  ],
  options: ['get_options_and_strategy_intel', 'get_theta_iv_and_vrp', 'scan_fno_and_intraday_scorecard'],
  portfolio: ['get_portfolio_diagnostics', 'run_factor_backtest', 'analyze_mutual_fund_analytics'],
};

/**
 * Dynamic intent-based tool pruning: sends only 4-10 relevant tool schemas in Quick mode
 * instead of all 25+ declarations on every round (~60-75% input token reduction).
 */
export function selectRelevantTools(
  prompt: string,
  context: CopilotContext,
  depth: CopilotDepthMode,
  allTools: FunctionDeclaration[]
): FunctionDeclaration[] {
  if (depth === 'deep') {
    return allTools;
  }

  const p = prompt.toLowerCase();
  const sec = (context.activeSection ?? '').toLowerCase();
  const chosen = new Set<string>(TOOL_GROUPS.always);

  if (/\b(pulse|nifty|vix|breadth|market|morning|readiness|theme|sector|rrg|heatmap|beer)\b/.test(p) || sec === 'briefing' || sec === 'sectors') {
    TOOL_GROUPS.market.forEach((t) => chosen.add(t));
  }
  if (/\b(altron|orb|sniper|mtf|5-?star|4-?star|setup|intraday|breakout|entry|stop|size|sizing|risk|tech|rsi|ema|macd|ichimoku|adx|squeeze|pattern)\b/.test(p) || sec === 'charts') {
    TOOL_GROUPS.altron_orb.forEach((t) => chosen.add(t));
  }
  if (/\b(screen|playbook|gfs|dwm|vgm|stage|rs\s*rating|conviction|guru|minervini|canslim|vcp|compare|vs|peer|crossover)\b/.test(p) || sec === 'screener' || sec === 'compare') {
    TOOL_GROUPS.screener.forEach((t) => chosen.add(t));
  }
  if (/\b(apex|edge\s*desk|journal|profit\s*factor|win\s*rate|drawdown|btst|theta|iv\b|ivp|vrp|seller|strangle|iron\s*condor|broker\s*iv|autopilot|auto-pilot|algo|orchestrator|telegram|kill\s*switch|warehouse|ws\b|websocket|missing\s+option|awaiting)\b/.test(p)) {
    TOOL_GROUPS.edge_theta_algo.forEach((t) => chosen.add(t));
  }
  if (/\b(dcf|fair\s*value|sotp|beneish|piotroski|altman|forensic|pledge|valuation|filing|concall|transcript|annual\s*report|reg-?30|guidance|capex|margin)\b/.test(p) || sec === 'studio' || sec === 'doc-vault' || sec === 'reg30-disclosures') {
    TOOL_GROUPS.valuation_filings.forEach((t) => chosen.add(t));
  }
  if (/\b(fii|dii|nsdl|flow|bulk|block|deal|news|rss|headline|mf\b|mutual\s*fund|amfi|commodity|crude|gold|copper|steel|earnings|dividend|calendar|event)\b/.test(p) || sec === 'flows' || sec === 'news-ai' || sec === 'commodities' || sec === 'calendars') {
    TOOL_GROUPS.flows_mf_news.forEach((t) => chosen.add(t));
  }
  if (/\b(option|chain|pcr|max\s*pain|straddle|greek|oi\b|buildup|short\s*covering|expiry|strategy\s*lab)\b/.test(p) || sec === 'options-opstra') {
    TOOL_GROUPS.options.forEach((t) => chosen.add(t));
  }
  if (/\b(portfolio|holding|beta|stress|backtest|cagr|sharpe|overlap|sip|xirr|rolling)\b/.test(p) || sec === 'portfolio' || sec === 'mutual-funds') {
    TOOL_GROUPS.portfolio.forEach((t) => chosen.add(t));
  }

  // Fallback default if query is broad/ambiguous: keep the compact core triad
  if (chosen.size <= TOOL_GROUPS.always.length) {
    chosen.add('get_market_pulse');
    chosen.add('screen_stocks_or_playbook');
    chosen.add('get_edge_desk_and_journal');
    chosen.add('get_altron_snapshot');
  }

  // Cap Quick tool list at 10 to preserve tight prompt size
  const filtered = allTools.filter((t) => t.name && chosen.has(t.name));
  return filtered.length > 0 ? filtered.slice(0, 10) : allTools.slice(0, 8);
}

export function getCopilotQuotaStatus(models: {
  quick: string;
  fallback: string;
  deep: string;
}): CopilotQuotaStatusSnapshot {
  const now = Date.now();
  const list = Array.from(new Set([models.quick, models.fallback, models.deep])).map((m) => {
    const entry = modelCooldowns.get(m);
    const active = entry && entry.untilMs > now;
    return {
      model: m,
      cooledDown: Boolean(active),
      retryInSec: active ? Math.max(1, Math.ceil((entry!.untilMs - now) / 1000)) : 0,
      lastError: active ? entry!.lastError : null,
    };
  });

  // Prune expired cache entries cheaply for accurate count
  for (const [k, v] of responseCache.entries()) {
    if (now >= v.expiresAtMs) responseCache.delete(k);
  }

  const key = process.env.GEMINI_API_KEY?.trim() ?? '';
  return {
    configured: Boolean(key && key !== 'MY_GEMINI_API_KEY'),
    quickPrimaryModel: models.quick,
    fallbackModel: models.fallback,
    deepPrimaryModel: models.deep,
    models: list,
    cacheEntries: responseCache.size,
    stats: { ...quotaStats },
    updatedAtIso: new Date().toISOString(),
  };
}
