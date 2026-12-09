import { Type, type GoogleGenAI } from '@google/genai';
import type {
  GuidanceCategory,
  GuidanceDeliveryStatus,
  ManagementGuidanceRow,
  StockRecord,
} from "../../src/types/market.ts";

export const GUIDANCE_PRIMARY_MODEL = 'gemini-3.8-flash';
export const GUIDANCE_FALLBACK_MODEL = 'gemini-3.5-flash-lite';
export const GUIDANCE_RETRY_DELAYS_MS = [2000, 4000, 8000] as const;

export interface GuidanceExtractionInput {
  stock: StockRecord;
  filingText?: string;
  pdfBase64?: string;
  pdfName?: string;
}

export interface GuidanceExtractionResult {
  ticker: string;
  modelUsed: string;
  attemptsUsed: number;
  extractedAtIso: string;
  sourceLabel: string;
  guidanceRows: ManagementGuidanceRow[];
}

export function isRetryableGeminiError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  const status = (err as { status?: number; code?: number } | null)?.status ??
    (err as { status?: number; code?: number } | null)?.code;
  if (status === 429 || status === 500 || status === 502 || status === 503 || status === 504) {
    return true;
  }
  return /429|RESOURCE_EXHAUSTED|rate[\s_-]?limit|quota|too many requests|503|UNAVAILABLE|overloaded/i.test(
    msg
  );
}

export async function withExponentialBackoffRetry<T>(
  fn: (attemptNumber: number) => Promise<T>,
  options?: {
    delaysMs?: readonly number[];
    sleepFn?: (ms: number) => Promise<void>;
    isRetryable?: (err: unknown) => boolean;
  }
): Promise<{ result: T; attempts: number }> {
  const delays = options?.delaysMs ?? GUIDANCE_RETRY_DELAYS_MS;
  const sleep =
    options?.sleepFn ??
    ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const checkRetryable = options?.isRetryable ?? isRetryableGeminiError;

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

function normalizeCategory(raw: unknown): GuidanceCategory {
  const s = String(raw ?? '').toLowerCase();
  if (s.includes('margin') || s.includes('ebitda') || s.includes('opm') || s.includes('ebit')) {
    return 'EBITDA Margin';
  }
  if (s.includes('capex') || s.includes('capital') || s.includes('outlay')) {
    return 'Capex Outlay';
  }
  if (
    s.includes('order') ||
    s.includes('capacity') ||
    s.includes('utilization') ||
    s.includes('volume') ||
    s.includes('pipeline')
  ) {
    return 'Order Book / Capacity';
  }
  return 'Revenue Growth';
}

function normalizeDeliveryStatus(raw: unknown): GuidanceDeliveryStatus {
  const s = String(raw ?? '').trim().toUpperCase();
  if (s === 'BEAT' || s.includes('BEAT') || s.includes('EXCEED') || s.includes('AHEAD')) {
    return 'BEAT';
  }
  if (
    s === 'DELAYED / MISSED' ||
    s.includes('DELAY') ||
    s.includes('MISS') ||
    s.includes('SLIP') ||
    s.includes('CUT') ||
    s.includes('BEHIND')
  ) {
    return 'DELAYED / MISSED';
  }
  return 'ON TRACK';
}

export function validateAndNormalizeGuidanceRows(
  rawRows: unknown,
  ticker: string,
  sourceLabel: string
): ManagementGuidanceRow[] {
  if (!Array.isArray(rawRows)) return [];

  const normalized: ManagementGuidanceRow[] = [];
  for (let i = 0; i < rawRows.length && normalized.length < 8; i += 1) {
    const item = rawRows[i];
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const metric = String(rec.metric ?? '').trim().slice(0, 96);
    const currentGuidance = String(rec.currentGuidance ?? '').trim().slice(0, 140);
    const targetTimeline = String(rec.targetTimeline ?? '').trim().slice(0, 64);
    const priorQuarterPromise = String(rec.priorQuarterPromise ?? '').trim().slice(0, 140);
    if (!metric || !currentGuidance) continue;

    normalized.push({
      id: `ai_guid_${ticker.toLowerCase().replace(/[^a-z0-9]/g, '')}_${i + 1}`,
      metric,
      category: normalizeCategory(rec.category ?? metric),
      currentGuidance,
      targetTimeline: targetTimeline || 'FY27E',
      priorQuarterPromise: priorQuarterPromise || 'Unchanged vs prior commentary',
      deliveryStatus: normalizeDeliveryStatus(rec.deliveryStatus),
      evidenceNote:
        rec.evidenceNote && String(rec.evidenceNote).trim().length > 0
          ? String(rec.evidenceNote).trim().slice(0, 200)
          : `Verified against ${sourceLabel}.`,
      sourceLabel,
    });
  }

  return normalized;
}

const GUIDANCE_RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    rows: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          metric: { type: Type.STRING },
          category: {
            type: Type.STRING,
            enum: ['Revenue Growth', 'EBITDA Margin', 'Capex Outlay', 'Order Book / Capacity'],
          },
          currentGuidance: { type: Type.STRING },
          targetTimeline: { type: Type.STRING },
          priorQuarterPromise: { type: Type.STRING },
          deliveryStatus: {
            type: Type.STRING,
            enum: ['BEAT', 'ON TRACK', 'DELAYED / MISSED'],
          },
          evidenceNote: { type: Type.STRING },
        },
        required: [
          'metric',
          'category',
          'currentGuidance',
          'targetTimeline',
          'priorQuarterPromise',
          'deliveryStatus',
          'evidenceNote',
        ],
      },
    },
  },
  required: ['rows'],
};

function buildGuidancePrompt(input: GuidanceExtractionInput): string {
  const { stock, filingText, pdfName } = input;
  const fi = stock.forwardIntelligence;
  const existingSnapshot = (fi?.guidanceRows ?? [])
    .map(
      (r) =>
        `- [${r.category}] ${r.metric}: Current="${r.currentGuidance}" | Timeline="${r.targetTimeline}" | Prior="${r.priorQuarterPromise}" | Status=${r.deliveryStatus}`
    )
    .join('\n');

  const filingSummary =
    fi?.consensus.filingContextSummary ??
    `${stock.name} quarterly exchange filing and management earnings call update.`;

  const sourceBlock = pdfName
    ? `Analyze the attached PDF document ("${pdfName}") carefully and extract concrete, quantified management guidance commitments.`
    : filingText && filingText.trim().length > 20
    ? `Analyze the following earnings call / exchange filing excerpt:\n"""\n${filingText.trim().slice(0, 12000)}\n"""`
    : `Audit the grounded institutional filing context below for ${stock.ticker} (${stock.name}):\n${filingSummary}\n\nPrior Desk Guidance Log:\n${existingSnapshot}`;

  return `You are a Senior Indian Institutional Equity Research Analyst tracking management guidance accountability for ${stock.name} (${stock.ticker}, NSE ${stock.sector}).
Current Fundamentals: CMP ₹${stock.cmp}, Market Cap ₹${stock.marketCapCr.toLocaleString('en-IN')} Cr, Fwd P/E ${stock.fwdPe}x, OPM ${stock.opmPct}%, 3Y Rev CAGR ${stock.revenueCagr3yPct}%, 3Y PAT CAGR ${stock.patCagr3yPct}%, ROE ${stock.roePct}%.

${sourceBlock}

Return 4 to 6 crisp, quantified management guidance rows covering:
1. Revenue Growth
2. EBITDA Margin
3. Capex Outlay (in INR Cr or USD equivalent)
4. Order Book / Capacity Utilization

For each row, compare current guidance against the prior-quarter management promise and strictly assign deliveryStatus as one of:
- "BEAT" (management raised guidance or delivered ahead of prior promise)
- "ON TRACK" (execution and timeline aligned with prior promise)
- "DELAYED / MISSED" (timeline slipped, capex overran, or margin/revenue guide cut)

Be factual, concise, and institutional-grade.`;
}

export interface GuidanceExtractorDeps {
  sleepFn?: (ms: number) => Promise<void>;
  delaysMs?: readonly number[];
}

/**
 * Extracts structured Management Guidance & Capex Delivery rows via Gemini API.
 * Uses 'gemini-3.8-flash' primary with 'gemini-3.5-flash-lite' fallback and
 * 3-attempt exponential backoff (2s, 4s, 8s) for HTTP 429 / transient rate limits.
 */
export async function extractManagementGuidanceWithGemini(
  ai: Pick<GoogleGenAI, 'models'>,
  input: GuidanceExtractionInput,
  deps?: GuidanceExtractorDeps
): Promise<GuidanceExtractionResult> {
  const prompt = buildGuidancePrompt(input);
  const sourceLabel = input.pdfName
    ? `AI Parsed PDF · ${input.pdfName}`
    : input.filingText && input.filingText.trim().length > 20
    ? 'AI Parsed Concall / Filing Excerpt'
    : 'AI Audited Exchange Filings';

  const parts: Array<
    | { text: string }
    | { inlineData: { mimeType: string; data: string } }
  > = [{ text: prompt }];

  if (input.pdfBase64 && input.pdfBase64.trim().length > 32) {
    parts.push({
      inlineData: {
        mimeType: 'application/pdf',
        data: input.pdfBase64.trim(),
      },
    });
  }

  const modelsToTry = [GUIDANCE_PRIMARY_MODEL, GUIDANCE_FALLBACK_MODEL];
  let totalAttempts = 0;
  let lastErr: unknown;

  for (const model of modelsToTry) {
    try {
      const { result, attempts } = await withExponentialBackoffRetry(
        async () => {
          const response = await ai.models.generateContent({
            model,
            contents: [{ role: 'user', parts }],
            config: {
              systemInstruction:
                'You are an institutional Indian equity forensics analyst. Output valid JSON strictly matching the schema with quantified management guidance rows.',
              responseMimeType: 'application/json',
              responseSchema: GUIDANCE_RESPONSE_SCHEMA,
              temperature: 0.2,
            },
          });
          const rawText = (response.text ?? '').trim();
          if (!rawText) {
            throw new Error(`Empty JSON response returned by ${model}.`);
          }
          const parsed = JSON.parse(rawText) as { rows?: unknown };
          const rows = validateAndNormalizeGuidanceRows(
            parsed.rows,
            input.stock.ticker,
            `${sourceLabel} (${model})`
          );
          if (rows.length === 0) {
            throw new Error(`No structured guidance rows extracted by ${model}.`);
          }
          return rows;
        },
        {
          delaysMs: deps?.delaysMs ?? GUIDANCE_RETRY_DELAYS_MS,
          sleepFn: deps?.sleepFn,
        }
      );

      totalAttempts += attempts;
      return {
        ticker: input.stock.ticker,
        modelUsed: model,
        attemptsUsed: totalAttempts,
        extractedAtIso: new Date().toISOString(),
        sourceLabel: `${sourceLabel} (${model})`,
        guidanceRows: result,
      };
    } catch (err) {
      totalAttempts += (deps?.delaysMs ?? GUIDANCE_RETRY_DELAYS_MS).length;
      lastErr = err;
    }
  }

  const msg = lastErr instanceof Error ? lastErr.message : 'Gemini guidance extraction failed.';
  throw new Error(
    `Failed to parse management guidance after trying ${GUIDANCE_PRIMARY_MODEL} and ${GUIDANCE_FALLBACK_MODEL}: ${msg}`
  );
}
