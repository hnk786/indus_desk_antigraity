import { Type, type GoogleGenAI } from '@google/genai';
import type {
  AnalystQaItem,
  CompanyDocument,
  FilingQaResponse,
  FilingToneShift,
  QaAuditPresetId,
} from "../../src/types/market.ts";

export const FILING_QA_PRIMARY_MODEL = 'gemini-3.8-flash';
export const FILING_QA_FALLBACK_MODEL = 'gemini-3.5-flash-lite';
export const FILING_QA_TIMEOUT_MS = 15000;

export const QA_AUDIT_PRESETS: Array<{
  id: QaAuditPresetId;
  label: string;
  shortLabel: string;
  question: string;
}> = [
  {
    id: 'ANALYST_QA_BREAKDOWN',
    label: 'Full Analyst Q&A Breakdown',
    shortLabel: 'Analyst Q&A Breakdown',
    question:
      'Extract every analyst question from the concall Q&A session, naming the asking analyst and brokerage, management’s exact numerical response, and classify whether management gave a DIRECT ANSWER or PARTIAL / DEFLECTED response.',
  },
  {
    id: 'CAPEX_GUIDANCE',
    label: 'Capex & Guidance Commitments',
    shortLabel: 'Capex & Guidance',
    question:
      'Summarize all forward revenue growth, EBITDA/EBIT margin, volume, and capex outlay commitments explicitly stated by management in the stored filings, citing exact numbers and timelines.',
  },
  {
    id: 'RISKS_HEADWINDS',
    label: 'Disclosed Risks & Headwinds',
    shortLabel: 'Risks & Headwinds',
    question:
      'List all margin pressures, regulatory hurdles, litigation/USFDA overhangs, and demand slowdowns explicitly disclosed across the company’s filings.',
  },
  {
    id: 'QOQ_TONE_SHIFT',
    label: 'QoQ Tone & Red-Flag Shift',
    shortLabel: 'QoQ Tone Shift',
    question:
      'Compare management’s tone, cost/demand visibility, and guidance trajectory in the latest quarter filing versus the prior quarter’s filing, highlighting any upward revisions or emerging red flags.',
  },
];

export interface FilingQaInput {
  ticker: string;
  question: string;
  presetId?: QaAuditPresetId;
  documents: CompanyDocument[];
  timeoutMs?: number;
}

function buildCitationTag(doc: CompanyDocument, sectionHint?: string): string {
  const shortType =
    doc.docType === 'Concall Transcript'
      ? 'Concall'
      : doc.docType === 'Investor Presentation'
      ? 'Investor Pres'
      : doc.docType === 'Credit Rating'
      ? 'Credit Note'
      : doc.docType;
  return sectionHint
    ? `[${doc.fiscalQuarter} ${shortType} | ${sectionHint}]`
    : `[${doc.fiscalQuarter} ${shortType}]`;
}

function isDeflectedResponse(responseText: string): boolean {
  return /(cannot\s+comment|prefer\s+not\s+to|cannot\s+disclose|do\s+not\s+provide|hazard\s+a\s+specific|subject\s+to\s+the\s+appellate|case-by-case|resting\s+entirely|rests\s+entirely|not\s+provide\s+a\s+specific|still\s+being\s+finalized)/i.test(
    responseText
  );
}

/**
 * Deterministically parses structured Q1 / Q2 / Q3 analyst exchanges from stored concall text.
 */
export function extractDeterministicAnalystQa(documents: CompanyDocument[]): AnalystQaItem[] {
  const results: AnalystQaItem[] = [];
  const concalls = documents.filter((d) => d.docType === 'Concall Transcript');
  const pool = concalls.length > 0 ? concalls : documents;

  for (const doc of pool) {
    const qaSectionIdx = doc.extractedText.search(/ANALYST\s+Q&A\s+SESSION/i);
    if (qaSectionIdx === -1) continue;
    const afterQa = doc.extractedText.slice(qaSectionIdx);
    const risksIdx = afterQa.search(/KEY\s+DISCLOSED\s+RISKS/i);
    const qaBody = risksIdx !== -1 ? afterQa.slice(0, risksIdx) : afterQa;

    const blocks = qaBody
      .split(/\n(?=Q\d+\s*[—–-])/g)
      .map((b) => b.trim())
      .filter((b) => /^Q\d+\s*[—–-]/.test(b));

    for (const block of blocks) {
      const lines = block
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean);
      if (lines.length === 0) continue;

      const headerLine = lines[0];
      const headerMatch = headerLine.match(/^Q\d+\s*[—–-]\s*([^(:\n]+?)(?:\s*\(([^)]+)\))?\s*:\s*(.*)$/);
      const analyst = headerMatch?.[1]?.trim() || 'Institutional Analyst';
      const brokerage = headerMatch?.[2]?.trim() || 'Sell-Side Coverage';
      const question = headerMatch?.[3]?.trim() || headerLine;
      const managementResponse =
        lines.slice(1).join(' ').trim() ||
        'Management addressed the question during the earnings call Q&A session.';

      results.push({
        analyst,
        brokerage,
        question,
        managementResponse,
        clarity: isDeflectedResponse(managementResponse)
          ? 'PARTIAL / DEFLECTED'
          : 'DIRECT ANSWER',
        citation: buildCitationTag(doc, 'Analyst Q&A'),
      });
    }
  }

  return results;
}

function extractMatchingLines(text: string, pattern: RegExp, maxLines = 5): string[] {
  const sentences = text
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.replace(/^[•\-\d.)\s]+/, '').trim())
    .filter((s) => s.length >= 24);

  const matched: string[] = [];
  for (const s of sentences) {
    if (pattern.test(s)) {
      matched.push(s);
      if (matched.length >= maxLines) break;
    }
  }
  return matched;
}

/**
 * Fast, deterministic citation-grounded fallback engine so 'Ask the Filings' never hangs
 * or fails when Gemini rate-limits or times out.
 */
export function buildDeterministicFilingQaFallback(
  input: FilingQaInput,
  startedAt: number
): FilingQaResponse {
  const ticker = input.ticker.toUpperCase();
  const docs = input.documents;

  if (docs.length === 0) {
    return {
      ticker,
      question: input.question,
      presetId: input.presetId,
      answer: `No filings are currently archived in the Document Vault for ${ticker}. Upload a PDF or paste a concall transcript to unlock grounded filing Q&A.`,
      citations: [],
      keyPoints: [],
      modelUsed: 'deterministic-filing-excerpt',
      sourceMode: 'DETERMINISTIC_EXCERPT',
      latencyMs: Date.now() - startedAt,
      documentsSearched: 0,
    };
  }

  const citations = Array.from(new Set(docs.map((d) => buildCitationTag(d))));

  // Preset 1: Full Analyst Q&A Breakdown
  if (input.presetId === 'ANALYST_QA_BREAKDOWN') {
    const qaBreakdown = extractDeterministicAnalystQa(docs);
    const directCount = qaBreakdown.filter((q) => q.clarity === 'DIRECT ANSWER').length;
    const partialCount = qaBreakdown.length - directCount;
    const qaCitations = Array.from(new Set(qaBreakdown.map((q) => q.citation)));

    const answer =
      qaBreakdown.length > 0
        ? `Audited ${qaBreakdown.length} analyst Q&A exchanges across ${docs.length} stored filing(s) for ${ticker}: ${directCount} DIRECT ANSWER and ${partialCount} PARTIAL / DEFLECTED response(s). Management provided concrete numerical guidance on operating targets while deferring on unannounced corporate actions, litigation dates, or quarterly point forecasts ${qaCitations[0] ?? citations[0]}.`
        : `No verbatim Analyst Q&A block was detected in the archived ${ticker} documents (${citations.join(', ')}). Management prepared remarks and presentation highlights are indexed below.`;

    return {
      ticker,
      question: input.question,
      presetId: input.presetId,
      answer,
      citations: qaCitations.length > 0 ? qaCitations : citations,
      qaBreakdown,
      keyPoints: qaBreakdown.map(
        (q) =>
          `${q.analyst} (${q.brokerage}) [${q.clarity}]: ${q.managementResponse.slice(0, 165)}${
            q.managementResponse.length > 165 ? '…' : ''
          } ${q.citation}`
      ),
      modelUsed: 'deterministic-filing-excerpt',
      sourceMode: 'DETERMINISTIC_EXCERPT',
      latencyMs: Date.now() - startedAt,
      documentsSearched: docs.length,
    };
  }

  // Preset 2: Capex & Guidance Commitments
  if (input.presetId === 'CAPEX_GUIDANCE') {
    const points: string[] = [];
    const citeSet = new Set<string>();
    for (const doc of docs) {
      const hits = extractMatchingLines(
        doc.extractedText,
        /(guidance|guided|capex|target|reaffirm|reiterate|margin|commission|crore|₹[\d,]+|exit\s+run-rate|arPu|growth\s+of|volume|capacity)/i,
        4
      );
      const cite = buildCitationTag(doc, 'Prepared Remarks');
      for (const h of hits) {
        points.push(`${h} ${cite}`);
        citeSet.add(cite);
      }
    }

    const selectedPoints = points.slice(0, 6);
    return {
      ticker,
      question: input.question,
      presetId: input.presetId,
      answer:
        selectedPoints.length > 0
          ? `Extracted ${selectedPoints.length} quantified management commitments across revenue, margins, volumes, and capex from ${ticker}'s archived filings: ${selectedPoints[0]}`
          : `Reviewed ${docs.length} filing(s) for ${ticker}; see extracted operational highlights ${citations.join(' ')}.`,
      citations: citeSet.size > 0 ? Array.from(citeSet) : citations,
      keyPoints: selectedPoints,
      modelUsed: 'deterministic-filing-excerpt',
      sourceMode: 'DETERMINISTIC_EXCERPT',
      latencyMs: Date.now() - startedAt,
      documentsSearched: docs.length,
    };
  }

  // Preset 3: Disclosed Risks & Headwinds
  if (input.presetId === 'RISKS_HEADWINDS') {
    const riskPoints: string[] = [];
    const citeSet = new Set<string>();
    for (const doc of docs) {
      const riskIdx = doc.extractedText.search(/KEY\s+DISCLOSED\s+RISKS|Monitorable\s+Risk/i);
      const cite = buildCitationTag(doc, 'Risks & Disclosures');
      if (riskIdx !== -1) {
        const tail = doc.extractedText.slice(riskIdx);
        const lines = tail
          .split('\n')
          .slice(1)
          .map((l) => l.replace(/^\d+\.\s*/, '').trim())
          .filter((l) => l.length >= 16);
        for (const l of lines) {
          riskPoints.push(`${l} ${cite}`);
          citeSet.add(cite);
        }
      } else {
        const hits = extractMatchingLines(
          doc.extractedText,
          /(risk|headwind|delay|litigation|pressure|volatility|cautious|pledge|overhang|slowdown|inflation)/i,
          3
        );
        for (const h of hits) {
          riskPoints.push(`${h} ${cite}`);
          citeSet.add(cite);
        }
      }
    }

    return {
      ticker,
      question: input.question,
      presetId: input.presetId,
      answer:
        riskPoints.length > 0
          ? `Identified ${riskPoints.length} explicit management-disclosed risks and regulatory/margin headwinds across ${ticker}'s stored filings.`
          : `No material risk disclosures matched in the archived ${ticker} text ${citations.join(' ')}.`,
      citations: citeSet.size > 0 ? Array.from(citeSet) : citations,
      keyPoints: riskPoints.slice(0, 6),
      modelUsed: 'deterministic-filing-excerpt',
      sourceMode: 'DETERMINISTIC_EXCERPT',
      latencyMs: Date.now() - startedAt,
      documentsSearched: docs.length,
    };
  }

  // Preset 4: QoQ Tone & Red-Flag Shift
  if (input.presetId === 'QOQ_TONE_SHIFT') {
    const sorted = [...docs].sort((a, b) => b.fiscalQuarter.localeCompare(a.fiscalQuarter));
    const latest = sorted[0];
    const prior = sorted.find((d) => d.fiscalQuarter !== latest.fiscalQuarter) ?? sorted[1];

    const countSignals = (text: string) => {
      const pos = (text.match(/(reaffirm|expanded|strong|record|green\s+shoots|lowest|ahead|improving|surging|inflection)/gi) ?? []).length;
      const neg = (text.match(/(cautious|delay|muted|elongated|tight|headwind|pressure|softness|overhang|sluggish)/gi) ?? []).length;
      return { pos, neg };
    };

    const latestSig = countSignals(latest.extractedText);
    const priorSig = prior ? countSignals(prior.extractedText) : { pos: 2, neg: 2 };
    const latestNet = latestSig.pos - latestSig.neg;
    const priorNet = priorSig.pos - priorSig.neg;

    const shiftVerdict: FilingToneShift['shiftVerdict'] =
      latestNet > priorNet + 1
        ? 'MORE CONSTRUCTIVE'
        : latestNet < priorNet - 1
        ? 'MORE CAUTIOUS'
        : 'CONSISTENT';

    const latestCite = buildCitationTag(latest, 'Prepared Remarks');
    const priorCite = prior ? buildCitationTag(prior, 'Prior Quarter') : latestCite;

    const latestLine =
      extractMatchingLines(latest.extractedText, /(expanded|guidance|reaffirm|grew|improved|strong)/i, 2)[0] ??
      latest.extractedText.slice(0, 180);
    const priorLine = prior
      ? extractMatchingLines(prior.extractedText, /(cautious|muted|delay|tight|guided|stood)/i, 2)[0] ??
        prior.extractedText.slice(0, 180)
      : 'Single-quarter filing currently archived — upload prior quarter transcript for deeper multi-period delta tracking.';

    const highlights = [
      `Latest (${latest.fiscalQuarter}): ${latestLine} ${latestCite}`,
      prior
        ? `Prior (${prior.fiscalQuarter}): ${priorLine} ${priorCite}`
        : `Baseline Check: ${priorLine}`,
      `Signal Balance: ${latest.fiscalQuarter} constructive-to-cautious ratio (${latestSig.pos}:${latestSig.neg}) vs ${
        prior ? `${prior.fiscalQuarter} (${priorSig.pos}:${priorSig.neg})` : 'single-period baseline'
      } -> Verdict: ${shiftVerdict}.`,
    ];

    return {
      ticker,
      question: input.question,
      presetId: input.presetId,
      answer: prior
        ? `Quarter-over-quarter management tone shifted ${shiftVerdict} from ${prior.fiscalQuarter} to ${latest.fiscalQuarter} ${latestCite} ${priorCite}.`
        : `Evaluated ${latest.fiscalQuarter} management commentary (${shiftVerdict} tone); archive ${ticker}'s prior-quarter filing for full multi-quarter comparison ${latestCite}.`,
      citations: prior ? [latestCite, priorCite] : [latestCite],
      keyPoints: highlights,
      toneComparison: {
        currentQuarter: latest.fiscalQuarter,
        priorQuarter: prior ? prior.fiscalQuarter : 'N/A (Upload Prior Qtr)',
        shiftVerdict,
        highlights,
      },
      modelUsed: 'deterministic-filing-excerpt',
      sourceMode: 'DETERMINISTIC_EXCERPT',
      latencyMs: Date.now() - startedAt,
      documentsSearched: docs.length,
    };
  }

  // Free-form custom analyst question: score sentences by keyword overlap
  const stopWords = new Set([
    'what', 'when', 'where', 'which', 'about', 'their', 'there', 'these', 'those',
    'would', 'could', 'should', 'management', 'company', 'quarter', 'filing', 'filings',
    'does', 'have', 'with', 'from', 'into', 'this', 'that', 'will', 'were',
  ]);
  const keywords = input.question
    .toLowerCase()
    .replace(/[^a-z0-9%\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !stopWords.has(w));

  const scoredExcerpts: Array<{ score: number; text: string; citation: string }> = [];
  for (const doc of docs) {
    const sentences = doc.extractedText
      .split(/(?<=[.!?])\s+|\n+/)
      .map((s) => s.trim())
      .filter((s) => s.length >= 28);
    for (const s of sentences) {
      const lower = s.toLowerCase();
      let score = 0;
      for (const kw of keywords) {
        if (lower.includes(kw)) score += 2;
      }
      if (/\d+%|\$|₹|Cr|bps|FY2[6-9]/i.test(s)) score += 1;
      if (score > 0) {
        const section = /Q\d+\s*[—–-]|Analyst/i.test(s) ? 'Analyst Q&A' : 'Filing Excerpt';
        scoredExcerpts.push({ score, text: s, citation: buildCitationTag(doc, section) });
      }
    }
  }

  scoredExcerpts.sort((a, b) => b.score - a.score);
  const top = scoredExcerpts.slice(0, 4);
  const usedCitations = Array.from(new Set(top.map((t) => t.citation)));

  const answer =
    top.length > 0
      ? top.map((t) => `${t.text} ${t.citation}`).join(' ')
      : `Based on the archived filings for ${ticker} (${citations.join(', ')}), no exact mention matched every term in your query. Review the extracted remarks or upload additional transcripts.`;

  return {
    ticker,
    question: input.question,
    presetId: input.presetId,
    answer,
    citations: usedCitations.length > 0 ? usedCitations : citations,
    keyPoints: top.map((t) => `${t.text} ${t.citation}`),
    modelUsed: 'deterministic-filing-excerpt',
    sourceMode: 'DETERMINISTIC_EXCERPT',
    latencyMs: Date.now() - startedAt,
    documentsSearched: docs.length,
  };
}

function buildFilingContextBlock(documents: CompanyDocument[]): string {
  return documents
    .slice(0, 5)
    .map((doc) => {
      const snippet = doc.extractedText.slice(0, 5200);
      return `=== DOCUMENT: ${buildCitationTag(doc)} | Title: ${doc.title} | Date: ${doc.filingDate} ===\n${snippet}`;
    })
    .join('\n\n');
}

async function callGeminiFilingQa(
  ai: GoogleGenAI,
  model: string,
  input: FilingQaInput,
  timeoutMs: number
): Promise<Omit<FilingQaResponse, 'latencyMs' | 'documentsSearched' | 'modelUsed' | 'sourceMode'>> {
  const contextText = buildFilingContextBlock(input.documents);
  const prompt = `Company Ticker: ${input.ticker}
Audit Preset: ${input.presetId ?? 'CUSTOM_ANALYST_QUESTION'}
Analyst Question: ${input.question}

STRICT GROUNDING RULES:
1. Answer STRICTLY from the stored corporate filings provided below. Do NOT invent numbers or use external knowledge.
2. Append inline source citations matching the document headers, e.g. [Q2 FY27 Concall | Analyst Q&A] or [Q2 FY27 Investor Pres].
3. If Audit Preset is ANALYST_QA_BREAKDOWN, populate qaBreakdown with every analyst Q&A exchange found, marking clarity as "DIRECT ANSWER" or "PARTIAL / DEFLECTED" (if management hedged, refused to comment, or deferred).
4. If Audit Preset is QOQ_TONE_SHIFT, populate toneComparison comparing the newest quarter vs prior quarter filing.
5. Keep all bullet points crisp, quantitative (INR Cr, %, bps, $/t), and institutional.

STORED FILINGS:
${contextText}`;

  const apiPromise = ai.models.generateContent({
    model,
    contents: prompt,
    config: {
      systemInstruction:
        'You are a Senior Buy-Side Institutional Research Analyst in Mumbai auditing Indian corporate concall transcripts, investor presentations, and credit notes. Cite every claim inline strictly from the supplied documents.',
      temperature: 0.1,
      thinkingConfig: { thinkingBudget: 0 },
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          answer: { type: Type.STRING },
          citations: { type: Type.ARRAY, items: { type: Type.STRING } },
          keyPoints: { type: Type.ARRAY, items: { type: Type.STRING } },
          qaBreakdown: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                analyst: { type: Type.STRING },
                brokerage: { type: Type.STRING },
                question: { type: Type.STRING },
                managementResponse: { type: Type.STRING },
                clarity: { type: Type.STRING, enum: ['DIRECT ANSWER', 'PARTIAL / DEFLECTED'] },
                citation: { type: Type.STRING },
              },
              required: ['analyst', 'brokerage', 'question', 'managementResponse', 'clarity', 'citation'],
            },
          },
          toneComparison: {
            type: Type.OBJECT,
            properties: {
              currentQuarter: { type: Type.STRING },
              priorQuarter: { type: Type.STRING },
              shiftVerdict: {
                type: Type.STRING,
                enum: ['MORE CONSTRUCTIVE', 'CONSISTENT', 'MORE CAUTIOUS'],
              },
              highlights: { type: Type.ARRAY, items: { type: Type.STRING } },
            },
            required: ['currentQuarter', 'priorQuarter', 'shiftVerdict', 'highlights'],
          },
        },
        required: ['answer', 'citations', 'keyPoints'],
      },
    },
  });

  const timeoutPromise = new Promise<never>((_, reject) => {
    const timer = setTimeout(() => {
      clearTimeout(timer);
      reject(new Error(`Filing Q&A timed out after ${timeoutMs}ms`));
    }, timeoutMs);
  });

  const response = await Promise.race([apiPromise, timeoutPromise]);
  const raw = (response.text ?? '').trim();
  const parsed = JSON.parse(raw) as Partial<FilingQaResponse>;

  const citations = Array.isArray(parsed.citations)
    ? parsed.citations.map((c) => String(c)).filter(Boolean).slice(0, 8)
    : input.documents.map((d) => buildCitationTag(d));

  const qaBreakdown = Array.isArray(parsed.qaBreakdown)
    ? parsed.qaBreakdown
        .filter((row) => row && typeof row.question === 'string' && typeof row.managementResponse === 'string')
        .map((row) => ({
          analyst: String(row.analyst || 'Institutional Analyst'),
          brokerage: String(row.brokerage || 'Sell-Side'),
          question: String(row.question),
          managementResponse: String(row.managementResponse),
          clarity:
            row.clarity === 'PARTIAL / DEFLECTED'
              ? ('PARTIAL / DEFLECTED' as const)
              : ('DIRECT ANSWER' as const),
          citation: String(row.citation || citations[0] || '[Concall | Analyst Q&A]'),
        }))
    : undefined;

  return {
    ticker: input.ticker.toUpperCase(),
    question: input.question,
    presetId: input.presetId,
    answer: String(parsed.answer || '').trim(),
    citations,
    keyPoints: Array.isArray(parsed.keyPoints)
      ? parsed.keyPoints.map((k) => String(k)).filter(Boolean).slice(0, 8)
      : [],
    qaBreakdown: qaBreakdown && qaBreakdown.length > 0 ? qaBreakdown : undefined,
    toneComparison: parsed.toneComparison,
  };
}

/**
 * 'Ask the Filings' Concall & Filing Q&A Engine.
 * Calls gemini-3.8-flash (fallback gemini-3.5-flash-lite) with thinkingBudget: 0,
 * zero search grounding, strict 15-second Promise.race timeout, and deterministic
 * keyword-excerpt fallback so the analyst always receives a citation-grounded response.
 */
export async function askCompanyFilings(
  ai: GoogleGenAI | null,
  input: FilingQaInput
): Promise<FilingQaResponse> {
  const startedAt = Date.now();
  const timeoutMs = input.timeoutMs ?? FILING_QA_TIMEOUT_MS;

  if (!ai || input.documents.length === 0) {
    return buildDeterministicFilingQaFallback(input, startedAt);
  }

  const models = [FILING_QA_PRIMARY_MODEL, FILING_QA_FALLBACK_MODEL];
  const perModelTimeout = Math.max(2000, Math.min(timeoutMs, 11000));

  for (const model of models) {
    const elapsed = Date.now() - startedAt;
    const remaining = timeoutMs - elapsed;
    if (remaining <= 800) break;

    try {
      const result = await callGeminiFilingQa(ai, model, input, Math.min(perModelTimeout, remaining));
      if (result.answer.length >= 16) {
        // Ensure ANALYST_QA_BREAKDOWN always includes deterministic Q&A rows if Gemini returned empty array
        const fallbackQa =
          input.presetId === 'ANALYST_QA_BREAKDOWN' && (!result.qaBreakdown || result.qaBreakdown.length === 0)
            ? extractDeterministicAnalystQa(input.documents)
            : result.qaBreakdown;
        return {
          ...result,
          qaBreakdown: fallbackQa,
          modelUsed: model,
          sourceMode: 'GEMINI_FILINGS',
          latencyMs: Date.now() - startedAt,
          documentsSearched: input.documents.length,
        };
      }
    } catch {
      // Try next fallback model or deterministic extractor
    }
  }

  return buildDeterministicFilingQaFallback(input, startedAt);
}
