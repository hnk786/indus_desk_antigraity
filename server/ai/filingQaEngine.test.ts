import assert from 'node:assert/strict';
import test from 'node:test';
import type { GoogleGenAI } from '@google/genai';
import {
  askCompanyFilings,
  extractDeterministicAnalystQa,
  FILING_QA_FALLBACK_MODEL,
  FILING_QA_PRIMARY_MODEL,
  QA_AUDIT_PRESETS,
} from './filingQaEngine';
import { buildSeedCompanyDocuments } from '../../src/data/filingsAndReg30Seed';

const ALL_SEED_DOCS = buildSeedCompanyDocuments('2026-11-26T09:15:00.000Z');
const HINDZINC_DOCS = ALL_SEED_DOCS.filter((d) => d.ticker === 'HINDZINC');
const TCS_DOCS = ALL_SEED_DOCS.filter((d) => d.ticker === 'TCS');

test('extractDeterministicAnalystQa classifies both DIRECT ANSWER and PARTIAL / DEFLECTED exchanges', () => {
  const qa = extractDeterministicAnalystQa(HINDZINC_DOCS);
  assert.ok(qa.length >= 4, `Expected >=4 HINDZINC analyst Q&A items, got ${qa.length}`);
  assert.ok(
    qa.some((item) => item.clarity === 'DIRECT ANSWER'),
    'Expected at least one DIRECT ANSWER'
  );
  assert.ok(
    qa.some((item) => item.clarity === 'PARTIAL / DEFLECTED'),
    'Expected at least one PARTIAL / DEFLECTED response'
  );
  assert.ok(qa.every((item) => item.citation.includes('[') && item.citation.includes(']')));
});

test('askCompanyFilings handles all 4 institutional audit presets deterministically when AI client is null', async () => {
  for (const preset of QA_AUDIT_PRESETS) {
    const res = await askCompanyFilings(null, {
      ticker: 'HINDZINC',
      question: preset.question,
      presetId: preset.id,
      documents: HINDZINC_DOCS,
    });
    assert.equal(res.sourceMode, 'DETERMINISTIC_EXCERPT');
    assert.equal(res.ticker, 'HINDZINC');
    assert.ok(res.answer.length > 30);
    assert.ok(res.citations.length >= 1);
    assert.equal(res.documentsSearched, HINDZINC_DOCS.length);

    if (preset.id === 'ANALYST_QA_BREAKDOWN') {
      assert.ok(res.qaBreakdown && res.qaBreakdown.length >= 3);
    }
    if (preset.id === 'QOQ_TONE_SHIFT') {
      assert.ok(res.toneComparison, 'QOQ_TONE_SHIFT must include toneComparison');
      assert.ok(res.toneComparison.highlights.length >= 1);
    }
  }
});

test('askCompanyFilings answers custom analyst questions with inline source citations', async () => {
  const res = await askCompanyFilings(null, {
    ticker: 'TCS',
    question: 'What was BFSI recovery and GenAI pipeline TCV in Q2 FY27?',
    documents: TCS_DOCS,
  });
  assert.equal(res.sourceMode, 'DETERMINISTIC_EXCERPT');
  assert.ok(res.citations.some((c) => c.includes('Q2 FY27')));
  assert.ok(res.answer.includes('['));
});

test('askCompanyFilings uses gemini-3.8-flash with thinkingBudget: 0 and no googleSearch tool', async () => {
  let capturedModel = '';
  let capturedThinkingBudget: number | undefined;
  let capturedTools: unknown;

  const mockAi = {
    models: {
      generateContent: async (args: {
        model: string;
        config?: { thinkingConfig?: { thinkingBudget?: number }; tools?: unknown };
      }) => {
        capturedModel = args.model;
        capturedThinkingBudget = args.config?.thinkingConfig?.thinkingBudget;
        capturedTools = args.config?.tools;
        return {
          text: JSON.stringify({
            answer:
              'Management reiterated FY27 zinc CoP guidance below $1,050/t and silver output of 750–775 MT [Q2 FY27 Concall | Prepared Remarks].',
            citations: ['[Q2 FY27 Concall | Prepared Remarks]'],
            keyPoints: ['Zinc CoP guided <$1,050/t [Q2 FY27 Concall]'],
          }),
        };
      },
    },
  } as unknown as GoogleGenAI;

  const res = await askCompanyFilings(mockAi, {
    ticker: 'HINDZINC',
    question: 'What is FY27 zinc CoP and silver volume guidance?',
    documents: HINDZINC_DOCS,
  });

  assert.equal(capturedModel, FILING_QA_PRIMARY_MODEL);
  assert.equal(capturedThinkingBudget, 0);
  assert.equal(capturedTools, undefined, 'Filing Q&A must NOT attach Search grounding tools');
  assert.equal(res.sourceMode, 'GEMINI_FILINGS');
  assert.equal(res.modelUsed, FILING_QA_PRIMARY_MODEL);
  assert.ok(res.answer.includes('$1,050/t'));
});

test('askCompanyFilings falls back from gemini-3.8-flash to gemini-3.5-flash-lite and then deterministic fallback on timeout', async () => {
  const attemptedModels: string[] = [];

  const fallbackAi = {
    models: {
      generateContent: async (args: { model: string }) => {
        attemptedModels.push(args.model);
        if (args.model === FILING_QA_PRIMARY_MODEL) {
          throw new Error('429 RESOURCE_EXHAUSTED');
        }
        return {
          text: JSON.stringify({
            answer: 'Recovered via fallback model: Q2 TCV reached $9.6B [Q2 FY27 Concall].',
            citations: ['[Q2 FY27 Concall]'],
            keyPoints: ['Order book $9.6B'],
          }),
        };
      },
    },
  } as unknown as GoogleGenAI;

  const res1 = await askCompanyFilings(fallbackAi, {
    ticker: 'TCS',
    question: 'What was Q2 deal TCV?',
    documents: TCS_DOCS,
  });
  assert.deepEqual(attemptedModels, [FILING_QA_PRIMARY_MODEL, FILING_QA_FALLBACK_MODEL]);
  assert.equal(res1.sourceMode, 'GEMINI_FILINGS');
  assert.equal(res1.modelUsed, FILING_QA_FALLBACK_MODEL);

  // Verify timeout gracefully resolves via deterministic fallback
  const slowAi = {
    models: {
      generateContent: async () =>
        new Promise(() => {
          // Intentionally never resolves
        }),
    },
  } as unknown as GoogleGenAI;

  const res2 = await askCompanyFilings(slowAi, {
    ticker: 'TCS',
    question: 'Summarize Q2 margins and capex',
    documents: TCS_DOCS,
    timeoutMs: 1200,
  });
  assert.equal(res2.sourceMode, 'DETERMINISTIC_EXCERPT');
  assert.ok(res2.answer.length > 20);
});
