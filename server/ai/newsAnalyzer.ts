import { Type, type GoogleGenAI } from '@google/genai';
import type {
  NewsImpactHorizon,
  NewsImpactItem,
  NewsPlLineItem,
  SectorName,
  StockRecord,
} from "../../src/types/market.ts";

export const NEWS_PRIMARY_MODEL = 'gemini-3.8-flash';
export const NEWS_FALLBACK_MODEL = 'gemini-3.5-flash-lite';
export const NEWS_RETRY_DELAYS_MS = [2000, 4000, 8000] as const;

export const VALID_NIFTY_SECTORS: readonly SectorName[] = [
  'IT',
  'Metals',
  'BFSI',
  'Auto',
  'Pharma',
  'FMCG',
];

export const VALID_PL_LINE_ITEMS: readonly NewsPlLineItem[] = [
  'Revenue',
  'EBITDA Margin',
  'Order Book',
  'Cost of Funds',
];

export interface NewsAnalysisInput {
  headline: string;
  source?: string;
  targetTickers?: string[];
  universeStocks: Pick<StockRecord, 'ticker' | 'name' | 'sector'>[];
  publishedAtIst?: string;
}

export interface NewsAnalysisResult {
  item: NewsImpactItem;
  modelUsed: string;
  attemptsUsed: number;
}

export function isRetryableNewsError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  const status =
    (err as { status?: number; code?: number } | null)?.status ??
    (err as { status?: number; code?: number } | null)?.code;
  if (status === 429 || status === 500 || status === 502 || status === 503 || status === 504) {
    return true;
  }
  return /429|RESOURCE_EXHAUSTED|rate[\s_-]?limit|quota|too many requests|503|UNAVAILABLE|overloaded/i.test(
    msg
  );
}

export async function withNewsBackoffRetry<T>(
  fn: (attemptNumber: number) => Promise<T>,
  options?: {
    delaysMs?: readonly number[];
    sleepFn?: (ms: number) => Promise<void>;
    isRetryable?: (err: unknown) => boolean;
  }
): Promise<{ result: T; attempts: number }> {
  const delays = options?.delaysMs ?? NEWS_RETRY_DELAYS_MS;
  const sleep =
    options?.sleepFn ??
    ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const checkRetryable = options?.isRetryable ?? isRetryableNewsError;

  let lastError: unknown;
  for (let attempt = 1; attempt <= delays.length; attempt += 1) {
    try {
      const result = await fn(attempt);
      return { result, attempts: attempt };
    } catch (err) {
      lastError = err;
      const shouldRetry = attempt < delays.length && checkRetryable(err);
      if (!shouldRetry) {
        throw err;
      }
      await sleep(delays[attempt - 1]);
    }
  }
  throw lastError;
}

function normalizeSentiment(raw: unknown): 'POSITIVE' | 'NEUTRAL' | 'NEGATIVE' {
  const s = String(raw ?? '').trim().toUpperCase();
  if (s === 'POSITIVE' || s === 'BULLISH') return 'POSITIVE';
  if (s === 'NEGATIVE' || s === 'BEARISH') return 'NEGATIVE';
  return 'NEUTRAL';
}

function normalizeHorizon(raw: unknown): NewsImpactHorizon {
  const s = String(raw ?? '').trim().toLowerCase();
  if (s.includes('structural') || s.includes('1–4q') || s.includes('1-4q') || s.includes('long')) {
    return 'Structural (1–4Q)';
  }
  return 'Tactical (1–5D)';
}

function normalizePlLineItem(raw: unknown): NewsPlLineItem {
  const s = String(raw ?? '').trim().toLowerCase();
  if (s.includes('cost of funds') || s.includes('funding') || s.includes('nim') || s.includes('interest')) {
    return 'Cost of Funds';
  }
  if (s.includes('order') || s.includes('tcv') || s.includes('backlog') || s.includes('pipeline')) {
    return 'Order Book';
  }
  if (s.includes('margin') || s.includes('ebitda') || s.includes('opm') || s.includes('gross')) {
    return 'EBITDA Margin';
  }
  return 'Revenue';
}

function normalizeSectors(
  rawSectors: unknown,
  matchedTickers: string[],
  stockSectorMap: Map<string, string>
): string[] {
  const allowedExtra = new Set<string>();
  for (const val of stockSectorMap.values()) {
    if (val && val !== 'Unclassified') allowedExtra.add(val.toLowerCase());
  }
  const out = new Set<string>();
  if (Array.isArray(rawSectors)) {
    for (const s of rawSectors) {
      const candidate = String(s ?? '').trim();
      if (!candidate) continue;
      const found = VALID_NIFTY_SECTORS.find((v) => v.toLowerCase() === candidate.toLowerCase());
      if (found) {
        out.add(found);
      } else if (allowedExtra.has(candidate.toLowerCase())) {
        const canonical = Array.from(stockSectorMap.values()).find(
          (v) => v.toLowerCase() === candidate.toLowerCase()
        );
        if (canonical) out.add(canonical);
      }
    }
  }
  for (const t of matchedTickers) {
    const sec = stockSectorMap.get(t);
    if (sec && sec !== 'Unclassified') out.add(sec);
  }
  if (out.size === 0) {
    out.add('Unclassified');
  }
  return Array.from(out).slice(0, 4);
}

export function normalizeAnalyzedNewsPayload(
  parsed: Record<string, unknown>,
  input: NewsAnalysisInput,
  modelUsed: string
): NewsImpactItem {
  const stockSectorMap = new Map<string, string>();
  const validTickers = new Set<string>();
  for (const s of input.universeStocks) {
    const upper = s.ticker.toUpperCase();
    validTickers.add(upper);
    stockSectorMap.set(upper, s.sector ?? 'Unclassified');
  }

  const tickerSet = new Set<string>();
  for (const explicit of input.targetTickers ?? []) {
    const clean = explicit.trim().toUpperCase();
    if (validTickers.has(clean)) {
      tickerSet.add(clean);
    }
  }
  if (Array.isArray(parsed.affectedTickers)) {
    for (const rawT of parsed.affectedTickers) {
      const clean = String(rawT ?? '').trim().toUpperCase();
      if (validTickers.has(clean)) {
        tickerSet.add(clean);
      }
    }
  }

  // Fallback: match ticker symbols directly mentioned in the headline text
  const upperHeadline = input.headline.toUpperCase();
  for (const t of validTickers) {
    if (t.length >= 3 && upperHeadline.includes(t)) {
      tickerSet.add(t);
    }
  }

  const affectedTickers = Array.from(tickerSet).slice(0, 6);
  const affectedSectors = normalizeSectors(parsed.affectedSectors, affectedTickers, stockSectorMap);
  const rawConf = Number(parsed.confidencePct);
  const confidencePct = Number.isFinite(rawConf)
    ? Math.max(0, Math.min(100, Math.round(rawConf)))
    : 82;
  const plLineItem = normalizePlLineItem(parsed.plLineItem);
  const plTransmissionNote = String(parsed.plTransmissionNote ?? '').trim().slice(0, 300) ||
    `Primary financial transmission channels through ${plLineItem} over the next reporting cycle.`;
  const impactSummary = String(parsed.impactSummary ?? '').trim().slice(0, 480) ||
    `Institutional read-through impacts ${affectedSectors.join(', ')} via ${plLineItem.toLowerCase()} trajectory.`;

  return {
    id: `news_ai_${Date.now()}`,
    headline: input.headline.trim().slice(0, 240),
    source: (input.source?.trim() || 'NSE / BSE Institutional Filing').slice(0, 80),
    publishedAt: input.publishedAtIst || 'Just now · IST',
    sentiment: normalizeSentiment(parsed.sentiment),
    confidencePct,
    impactHorizon: normalizeHorizon(parsed.impactHorizon),
    plLineItem,
    plTransmissionNote,
    impactSummary,
    affectedSectors,
    affectedTickers,
    modelUsed,
    isCustomAnalyzed: true,
  };
}

const NEWS_IMPACT_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    sentiment: {
      type: Type.STRING,
      enum: ['POSITIVE', 'NEUTRAL', 'NEGATIVE'],
    },
    confidencePct: {
      type: Type.INTEGER,
      description: 'Conviction score from 0 to 100.',
    },
    impactHorizon: {
      type: Type.STRING,
      enum: ['Tactical (1–5D)', 'Structural (1–4Q)'],
    },
    affectedSectors: {
      type: Type.ARRAY,
      items: {
        type: Type.STRING,
        enum: ['IT', 'Metals', 'BFSI', 'Auto', 'Pharma', 'FMCG'],
      },
    },
    affectedTickers: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description: 'Up to 6 impacted NSE tickers from the provided Nifty 500 universe.',
    },
    plLineItem: {
      type: Type.STRING,
      enum: ['Revenue', 'EBITDA Margin', 'Order Book', 'Cost of Funds'],
    },
    plTransmissionNote: {
      type: Type.STRING,
      description: 'Concise 1-line P&L transmission note explaining how the chosen line item shifts.',
    },
    impactSummary: {
      type: Type.STRING,
      description: 'Crisp 1-2 sentence institutional equity desk read-through.',
    },
  },
  required: [
    'sentiment',
    'confidencePct',
    'impactHorizon',
    'affectedSectors',
    'affectedTickers',
    'plLineItem',
    'plTransmissionNote',
    'impactSummary',
  ],
};

function parseJsonResponse(rawText: string | undefined): Record<string, unknown> {
  const cleaned = (rawText ?? '')
    .trim()
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  if (!cleaned) {
    throw new Error('Gemini returned an empty response while scoring headline.');
  }
  const parsed = JSON.parse(cleaned);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Gemini returned non-object JSON payload for news impact.');
  }
  return parsed as Record<string, unknown>;
}

/**
 * Classifies a breaking Indian market headline, BSE/NSE corporate filing, or macro alert
 * using Gemini 3.8 Flash with automatic fallback to Gemini 3.5 Flash-Lite and
 * 3-attempt exponential backoff retry (2s, 4s, 8s) for HTTP 429 rate limits.
 */
export async function analyzeNewsHeadlineWithGemini(
  ai: GoogleGenAI,
  input: NewsAnalysisInput,
  options?: {
    delaysMs?: readonly number[];
    sleepFn?: (ms: number) => Promise<void>;
  }
): Promise<NewsAnalysisResult> {
  const universePrompt = input.universeStocks
    .map((s) => `${s.ticker} (${s.name} — ${s.sector})`)
    .join(', ');
  const targetNote =
    input.targetTickers && input.targetTickers.length > 0
      ? `Explicitly tagged target tickers by analyst: ${input.targetTickers.join(', ')}. Include these in affectedTickers alongside any direct sector peers.`
      : 'Identify the most directly impacted tickers from the Nifty 500 desk universe below.';

  const prompt = `Analyze this Indian institutional equity market headline / BSE-NSE filing / macro alert:

HEADLINE: "${input.headline.trim()}"
WIRE SOURCE: ${input.source?.trim() || 'Institutional Wire'}
${targetNote}

NIFTY 500 DESK UNIVERSE (choose affectedTickers strictly from these NSE symbols):
${universePrompt}

INSTRUCTIONS:
1. Classify sentiment strictly as POSITIVE, NEUTRAL, or NEGATIVE for Indian equities / the primary affected companies.
2. Assign a calibrated conviction score (confidencePct, integer 0-100).
3. Classify impactHorizon as "Tactical (1–5D)" (short-term trading catalyst/print) or "Structural (1–4Q)" (multi-quarter earnings/margin/capex shift).
4. Map affectedSectors strictly from [IT, Metals, BFSI, Auto, Pharma, FMCG] and affectedTickers strictly from the universe above.
5. Identify the single primary financial statement transmission channel (plLineItem): "Revenue", "EBITDA Margin", "Order Book", or "Cost of Funds".
6. Write a crisp, quantitative 1-line plTransmissionNote (max 220 chars) showing how that exact financial line item moves (e.g., bps margin impact, TCV pipeline lift, CoF compression, or top-line volume delta).
7. Write a 1-2 sentence institutional impactSummary with zero fluff.`;

  const modelsToTry = [NEWS_PRIMARY_MODEL, NEWS_FALLBACK_MODEL] as const;
  let totalAttempts = 0;
  let lastError: unknown;

  for (const model of modelsToTry) {
    try {
      const { result, attempts } = await withNewsBackoffRetry(
        async () => {
          const response = await ai.models.generateContent({
            model,
            contents: prompt,
            config: {
              systemInstruction:
                'You are a Senior Managing Director of Institutional Equity Strategy in Mumbai. Produce precise, quantitative P&L-linked impact classifications for Nifty 500 stocks. Never pad with filler.',
              responseMimeType: 'application/json',
              responseSchema: NEWS_IMPACT_SCHEMA,
            },
          });
          return parseJsonResponse(response.text);
        },
        {
          delaysMs: options?.delaysMs ?? NEWS_RETRY_DELAYS_MS,
          sleepFn: options?.sleepFn,
        }
      );

      totalAttempts += attempts;
      const item = normalizeAnalyzedNewsPayload(result, input, model);
      return {
        item,
        modelUsed: model,
        attemptsUsed: totalAttempts,
      };
    } catch (err) {
      lastError = err;
      totalAttempts += (options?.delaysMs ?? NEWS_RETRY_DELAYS_MS).length;
      if (!isRetryableNewsError(err) && model === NEWS_FALLBACK_MODEL) {
        throw err;
      }
      // Continue to fallback model if primary exhausted retries or returned transient/unsupported error
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error('Unable to score headline across Gemini models.');
}
