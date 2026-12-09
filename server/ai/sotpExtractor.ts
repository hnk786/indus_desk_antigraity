import type { GoogleGenAI } from '@google/genai';
import type { StockRecord } from '../../src/types/market.ts';
import type {
  SotpModelRecord,
  SotpSegmentInput,
  SotpSourceCitation,
  SotpValuationMethod,
} from '../../src/types/sotp.ts';
import {
  buildInitialSotpModel,
  getConglomerateProfile,
} from '../../src/data/conglomerateRegistry.ts';

export interface SotpExtractionRequest {
  stock: StockRecord;
  allStocks: StockRecord[];
  existingModel?: SotpModelRecord | null;
  pdfBase64?: string;
  pdfFileName?: string;
}

export interface SotpExtractionResult {
  model: SotpModelRecord;
  usedGemini: boolean;
  modelUsed: string;
  warning?: string;
}

interface RawExtractedSegment {
  id?: string;
  name?: string;
  businessType?: string;
  valuationMethod?: string;
  listedTicker?: string | null;
  stakePct?: number | null;
  revenueCr?: number | null;
  ebitdaCr?: number | null;
  patCr?: number | null;
  bookValueCr?: number | null;
  notes?: string;
}

interface RawExtractedPayload {
  fiscalPeriod?: string | null;
  asOfNote?: string;
  consolidatedNetDebtCr?: number | null;
  minorityInterestCr?: number | null;
  unallocatedCorporateCr?: number | null;
  segments?: RawExtractedSegment[];
}

const VALID_METHODS = new Set<SotpValuationMethod>([
  'EV_EBITDA',
  'PE',
  'PB',
  'EV_SALES',
  'LISTED_STAKE',
  'NAV_BOOK',
]);

function cleanNum(val: unknown): number | null {
  if (typeof val === 'number' && Number.isFinite(val)) {
    return Math.round(val * 100) / 100;
  }
  if (typeof val === 'string') {
    const cleaned = val.replace(/[₹,\s%]/g, '');
    const parsed = Number(cleaned);
    if (Number.isFinite(parsed)) return Math.round(parsed * 100) / 100;
  }
  return null;
}

function cleanPositiveNum(val: unknown): number | null {
  const n = cleanNum(val);
  if (n === null || n <= 0) return null;
  return n;
}

function cleanStakePct(val: unknown): number | null {
  const n = cleanNum(val);
  if (n === null || n <= 0 || n > 100) return null;
  return n;
}

function extractJsonFromModelText(text: string): RawExtractedPayload | null {
  const trimmed = text.trim();
  if (!trimmed) return null;

  // Strip optional markdown code fences
  const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenceMatch ? fenceMatch[1].trim() : trimmed;

  try {
    return JSON.parse(candidate) as RawExtractedPayload;
  } catch {
    const start = candidate.indexOf('{');
    const end = candidate.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(candidate.slice(start, end + 1)) as RawExtractedPayload;
      } catch {
        return null;
      }
    }
    return null;
  }
}

function extractGroundingCitations(response: unknown): SotpSourceCitation[] {
  const sources: SotpSourceCitation[] = [];
  const seen = new Set<string>();
  const resp = response as {
    candidates?: Array<{
      groundingMetadata?: {
        groundingChunks?: Array<{
          web?: { uri?: string; title?: string };
        }>;
      };
    }>;
  };

  const chunks = resp?.candidates?.[0]?.groundingMetadata?.groundingChunks ?? [];
  for (const chunk of chunks) {
    const url = chunk?.web?.uri?.trim();
    const title = chunk?.web?.title?.trim();
    if (!url || !/^https?:\/\//i.test(url) || seen.has(url)) continue;
    seen.add(url);
    let publisher: string | undefined;
    try {
      publisher = new URL(url).hostname.replace(/^www\./, '');
    } catch {
      publisher = undefined;
    }
    sources.push({
      title: (title || publisher || 'Verified Filing Source').slice(0, 140),
      url: url.slice(0, 320),
      publisher: publisher?.slice(0, 80),
    });
    if (sources.length >= 8) break;
  }
  return sources;
}

function buildExtractionPrompt(
  stock: StockRecord,
  baseModel: SotpModelRecord,
  isPdfMode: boolean
): string {
  const segmentHints = baseModel.segments.map((seg) => ({
    id: seg.id,
    name: seg.name,
    valuationMethod: seg.valuationMethod,
    listedTicker: seg.listedTicker ?? null,
    purePlayPeers: seg.purePlayPeers,
  }));

  const modeInstruction = isPdfMode
    ? 'Extract the exact segment-wise financials and shareholding data ONLY from the attached Annual Report / Financial Results PDF.'
    : 'Use Google Search to retrieve the LATEST reported Ind AS 108 segment disclosures (FY25 / FY26 / latest TTM), latest NSE/BSE shareholding pattern for listed subsidiary stake percentages, and consolidated balance sheet Net Debt & Minority Interest.';

  return [
    `You are an institutional Indian equity research analyst building a Sum-of-the-Parts (SOTP) model for ${stock.name} (NSE: ${stock.ticker}).`,
    modeInstruction,
    '',
    'STRICT ZERO-HALLUCINATION RULES:',
    '1. ALL currency numbers MUST be in INR Crores (₹ Cr). Convert billions/millions/lakhs accurately to INR Crores if needed (1 INR Crore = 10 million INR).',
    '2. NEVER invent, guess, or fabricate numbers. If a segment metric (EBITDA, PAT, Revenue, Book Value, or Stake %) is not disclosed in verified filings, return null for that field.',
    '3. For LISTED_STAKE segments, extract the exact latest parent ownership percentage (`stakePct`, e.g., 57.27 for 57.27%). Do not double-count listed subsidiary EBITDA inside operating divisions—add a brief note if consolidated EBITDA includes listed subs.',
    '4. For consolidatedNetDebtCr: positive means Net Debt (Total Borrowings minus Cash & Liquid Investments), negative means Net Cash. Return null if unavailable.',
    '5. Match the target segment IDs provided below whenever applicable; you may add newly reported segments only if clearly disclosed in Ind AS 108 segment notes.',
    '',
    `Target Company: ${stock.name} (${stock.ticker})`,
    `Screener Classification: ${stock.sector ?? 'Unclassified'} > ${stock.group ?? '—'} > ${stock.industry ?? '—'}`,
    `Current Live Market Cap: ₹${Math.round(stock.marketCapCr).toLocaleString('en-IN')} Cr`,
    `Structural Segments to Populate:`,
    JSON.stringify(segmentHints, null, 2),
    '',
    'Return ONLY a single valid JSON object (no surrounding commentary) with this exact shape:',
    '{',
    '  "fiscalPeriod": "FY25 (or TTM Q3FY26 — exact period from filings)",',
    '  "asOfNote": "Concise 1-sentence summary of filing source and any double-counting / accounting notes",',
    '  "consolidatedNetDebtCr": number | null,',
    '  "minorityInterestCr": number | null,',
    '  "unallocatedCorporateCr": number | null,',
    '  "segments": [',
    '    {',
    '      "id": "matching_segment_id",',
    '      "name": "Segment Name",',
    '      "businessType": "Short vertical label",',
    '      "valuationMethod": "EV_EBITDA | PE | PB | EV_SALES | LISTED_STAKE | NAV_BOOK",',
    '      "listedTicker": "NSE_TICKER_OR_NULL",',
    '      "stakePct": number | null,',
    '      "revenueCr": number | null,',
    '      "ebitdaCr": number | null,',
    '      "patCr": number | null,',
    '      "bookValueCr": number | null,',
    '      "notes": "Short 1-line basis (e.g., FY25 Segment EBITDA / Q3FY26 NSE shareholding)"',
    '    }',
    '  ]',
    '}',
  ].join('\n');
}

function mergeExtractedPayload(
  baseModel: SotpModelRecord,
  raw: RawExtractedPayload,
  sources: SotpSourceCitation[],
  mode: 'GEMINI_FILINGS' | 'PDF_UPLOAD',
  modelUsed: string
): SotpModelRecord {
  const baseById = new Map<string, SotpSegmentInput>(
    baseModel.segments.map((s) => [s.id.toLowerCase(), s])
  );
  const usedIds = new Set<string>();
  const mergedSegments: SotpSegmentInput[] = [];

  const incoming = Array.isArray(raw.segments) ? raw.segments : [];
  for (let idx = 0; idx < incoming.length; idx += 1) {
    const item = incoming[idx];
    if (!item || typeof item !== 'object') continue;
    const rawId = typeof item.id === 'string' && item.id.trim() ? item.id.trim() : `seg_${idx + 1}`;
    const existing =
      baseById.get(rawId.toLowerCase()) ||
      baseModel.segments.find(
        (b) =>
          typeof item.name === 'string' &&
          b.name.toLowerCase() === item.name.trim().toLowerCase()
      );

    const id = existing?.id ?? rawId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48);
    usedIds.add(id.toLowerCase());

    const methodCandidate =
      typeof item.valuationMethod === 'string'
        ? (item.valuationMethod.trim().toUpperCase() as SotpValuationMethod)
        : existing?.valuationMethod ?? 'EV_EBITDA';
    const valuationMethod: SotpValuationMethod = VALID_METHODS.has(methodCandidate)
      ? methodCandidate
      : existing?.valuationMethod ?? 'EV_EBITDA';

    const listedTicker =
      valuationMethod === 'LISTED_STAKE'
        ? (typeof item.listedTicker === 'string' && item.listedTicker.trim()
            ? item.listedTicker.trim().toUpperCase()
            : existing?.listedTicker ?? null)
        : null;

    mergedSegments.push({
      id,
      name: (
        (typeof item.name === 'string' && item.name.trim()) ||
        existing?.name ||
        `Segment ${idx + 1}`
      ).slice(0, 100),
      businessType: (
        (typeof item.businessType === 'string' && item.businessType.trim()) ||
        existing?.businessType ||
        'Operating Segment'
      ).slice(0, 90),
      valuationMethod,
      listedTicker,
      purePlayPeers: existing?.purePlayPeers ?? [],
      stakePct: cleanStakePct(item.stakePct) ?? existing?.stakePct ?? null,
      revenueCr: cleanPositiveNum(item.revenueCr) ?? existing?.revenueCr ?? null,
      ebitdaCr: cleanPositiveNum(item.ebitdaCr) ?? existing?.ebitdaCr ?? null,
      patCr: cleanPositiveNum(item.patCr) ?? existing?.patCr ?? null,
      bookValueCr: cleanPositiveNum(item.bookValueCr) ?? existing?.bookValueCr ?? null,
      customMultiple: existing?.customMultiple ?? null,
      holdcoDiscountOverridePct: existing?.holdcoDiscountOverridePct ?? null,
      notes: (
        (typeof item.notes === 'string' && item.notes.trim()) ||
        existing?.notes ||
        ''
      ).slice(0, 220),
    });
  }

  // Keep any structural segments that weren't returned by extraction so user doesn't lose peers
  for (const baseSeg of baseModel.segments) {
    if (!usedIds.has(baseSeg.id.toLowerCase())) {
      mergedSegments.push(baseSeg);
    }
  }

  const profile = getConglomerateProfile(baseModel.ticker);

  return {
    ticker: baseModel.ticker,
    companyName: baseModel.companyName,
    archetype: profile?.archetype ?? baseModel.archetype,
    fiscalPeriod:
      typeof raw.fiscalPeriod === 'string' && raw.fiscalPeriod.trim()
        ? raw.fiscalPeriod.trim().slice(0, 60)
        : baseModel.fiscalPeriod,
    asOfNote:
      typeof raw.asOfNote === 'string' && raw.asOfNote.trim()
        ? raw.asOfNote.trim().slice(0, 260)
        : mode === 'PDF_UPLOAD'
        ? 'Extracted from uploaded corporate filing PDF.'
        : 'Extracted via grounded Ind AS 108 segment filings search.',
    holdcoDiscountPct: baseModel.holdcoDiscountPct,
    consolidatedNetDebtCr:
      cleanNum(raw.consolidatedNetDebtCr) ?? baseModel.consolidatedNetDebtCr ?? null,
    minorityInterestCr:
      cleanPositiveNum(raw.minorityInterestCr) ?? baseModel.minorityInterestCr ?? null,
    unallocatedCorporateCr:
      cleanNum(raw.unallocatedCorporateCr) ?? baseModel.unallocatedCorporateCr ?? null,
    segments: mergedSegments.slice(0, 15),
    sources: sources.length > 0 ? sources : baseModel.sources,
    extractionMode: mode,
    modelUsed,
    updatedAtIso: new Date().toISOString(),
    visibility: baseModel.visibility ?? 'public_desk',
  };
}

export async function extractSotpSegmentsWithGemini(
  ai: GoogleGenAI | null,
  req: SotpExtractionRequest
): Promise<SotpExtractionResult> {
  const baseModel = req.existingModel ?? buildInitialSotpModel(req.stock, req.allStocks);
  const modelId = 'gemini-4-hydrogen';

  if (!ai) {
    return {
      model: baseModel,
      usedGemini: false,
      modelUsed: 'structural-only',
      warning:
        'GEMINI_API_KEY is not configured on the server. Enter segment metrics manually or configure GEMINI_API_KEY for automatic filings extraction.',
    };
  }

  const isPdfMode = Boolean(req.pdfBase64 && req.pdfBase64.trim().length > 20);
  const prompt = buildExtractionPrompt(req.stock, baseModel, isPdfMode);

  try {
    const response = isPdfMode
      ? await ai.models.generateContent({
          model: modelId,
          contents: [
            {
              role: 'user',
              parts: [
                {
                  inlineData: {
                    mimeType: 'application/pdf',
                    data: req.pdfBase64!.trim(),
                  },
                },
                { text: prompt },
              ],
            },
          ],
          config: {
            responseMimeType: 'application/json',
          },
        })
      : await ai.models.generateContent({
          model: modelId,
          contents: prompt,
          config: {
            tools: [{ googleSearch: {} }],
          },
        });

    const text = response.text ?? '';
    const parsed = extractJsonFromModelText(text);
    if (!parsed) {
      return {
        model: baseModel,
        usedGemini: true,
        modelUsed: modelId,
        warning:
          'Filings extraction returned unstructured output. You can retry or enter segment metrics directly in the SOTP table.',
      };
    }

    const sources: SotpSourceCitation[] = isPdfMode
      ? [
          {
            title: req.pdfFileName ? `Uploaded PDF: ${req.pdfFileName}` : 'Uploaded Filing PDF',
            url: 'https://www.nseindia.com',
            publisher: 'Analyst PDF Upload',
          },
        ]
      : extractGroundingCitations(response);

    const merged = mergeExtractedPayload(
      baseModel,
      parsed,
      sources,
      isPdfMode ? 'PDF_UPLOAD' : 'GEMINI_FILINGS',
      modelId
    );

    return {
      model: merged,
      usedGemini: true,
      modelUsed: modelId,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Segment extraction failed.';
    return {
      model: baseModel,
      usedGemini: false,
      modelUsed: modelId,
      warning: `Extraction unavailable (${message.slice(0, 140)}). You can edit segment values manually below.`,
    };
  }
}
