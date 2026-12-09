import test from 'node:test';
import assert from 'node:assert/strict';
import {
  extractManagementGuidanceWithGemini,
  GUIDANCE_FALLBACK_MODEL,
  GUIDANCE_PRIMARY_MODEL,
  GUIDANCE_RETRY_DELAYS_MS,
  validateAndNormalizeGuidanceRows,
  withExponentialBackoffRetry,
} from './guidanceExtractor.ts';
import { buildSeedDataset } from '../../src/data/seedDataset.ts';

test('Guidance extractor uses gemini-3.8-flash primary, gemini-3.5-flash-lite fallback, and 2s/4s/8s backoff', () => {
  assert.equal(GUIDANCE_PRIMARY_MODEL, 'gemini-3.8-flash');
  assert.equal(GUIDANCE_FALLBACK_MODEL, 'gemini-3.5-flash-lite');
  assert.deepEqual([...GUIDANCE_RETRY_DELAYS_MS], [2000, 4000, 8000]);
});

test('withExponentialBackoffRetry retries 429 errors with 2s and 4s delays before succeeding on 3rd attempt', async () => {
  const recordedDelays: number[] = [];
  let calls = 0;

  const { result, attempts } = await withExponentialBackoffRetry(
    async () => {
      calls += 1;
      if (calls < 3) {
        const err = new Error('HTTP 429 RESOURCE_EXHAUSTED');
        throw err;
      }
      return 'ok';
    },
    {
      sleepFn: async (ms) => {
        recordedDelays.push(ms);
      },
    }
  );

  assert.equal(result, 'ok');
  assert.equal(attempts, 3);
  assert.deepEqual(recordedDelays, [2000, 4000]);
});

test('extractManagementGuidanceWithGemini falls back to gemini-3.5-flash-lite when primary hits 429', async () => {
  const dataset = buildSeedDataset();
  const hindalco = dataset.stocks.find((s) => s.ticker === 'HINDALCO');
  assert.ok(hindalco);

  const modelsCalled: string[] = [];
  const fakeAi = {
    models: {
      generateContent: async (args: { model: string }) => {
        modelsCalled.push(args.model);
        if (args.model === GUIDANCE_PRIMARY_MODEL) {
          throw new Error('429 RESOURCE_EXHAUSTED: rate limit exceeded');
        }
        return {
          text: JSON.stringify({
            rows: [
              {
                metric: 'India Upstream Aluminium EBITDA/t',
                category: 'EBITDA Margin',
                currentGuidance: '$1,400/t',
                targetTimeline: 'FY27E',
                priorQuarterPromise: '$1,280/t',
                deliveryStatus: 'BEAT',
                evidenceNote: 'Captive coal savings lifted margin.',
              },
              {
                metric: 'Bay Minette Capex',
                category: 'Capex Outlay',
                currentGuidance: '₹34,400 Cr ($4.1B)',
                targetTimeline: 'H2 CY27',
                priorQuarterPromise: '$3.6B (H2 CY26)',
                deliveryStatus: 'DELAYED / MISSED',
                evidenceNote: 'Schedule shifted by 9 months.',
              },
            ],
          }),
        };
      },
    },
  };

  const out = await extractManagementGuidanceWithGemini(
    fakeAi as unknown as Parameters<typeof extractManagementGuidanceWithGemini>[0],
    {
      stock: hindalco,
      filingText: 'Q3 concall transcript excerpt confirming $1,400/t upstream EBITDA and $4.1B Bay Minette capex.',
    },
    {
      sleepFn: async () => {},
    }
  );

  assert.equal(out.modelUsed, GUIDANCE_FALLBACK_MODEL);
  assert.equal(out.guidanceRows.length, 2);
  assert.equal(out.guidanceRows[0].deliveryStatus, 'BEAT');
  assert.equal(out.guidanceRows[1].deliveryStatus, 'DELAYED / MISSED');
  assert.ok(modelsCalled.includes(GUIDANCE_PRIMARY_MODEL));
  assert.ok(modelsCalled.includes(GUIDANCE_FALLBACK_MODEL));
});

test('validateAndNormalizeGuidanceRows normalizes delivery statuses and categories safely', () => {
  const rows = validateAndNormalizeGuidanceRows(
    [
      {
        metric: 'Revenue CC Growth',
        category: 'Revenue Growth',
        currentGuidance: '9% YoY',
        targetTimeline: 'FY27E',
        priorQuarterPromise: '7% YoY',
        deliveryStatus: 'Exceeded',
      },
      {
        metric: 'Plant Commissioning',
        category: 'Capex',
        currentGuidance: 'Q3 FY27',
        targetTimeline: 'Q3 FY27',
        priorQuarterPromise: 'Q1 FY27',
        deliveryStatus: 'Delayed',
      },
    ],
    'TCS',
    'Test Filing'
  );

  assert.equal(rows.length, 2);
  assert.equal(rows[0].deliveryStatus, 'BEAT');
  assert.equal(rows[0].category, 'Revenue Growth');
  assert.equal(rows[1].deliveryStatus, 'DELAYED / MISSED');
  assert.equal(rows[1].category, 'Capex Outlay');
  assert.ok(rows[1].evidenceNote.length > 0);
});
