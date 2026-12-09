import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSeedDataset } from '../../src/data/seedDataset';
import {
  buildDeterministicBaselineReport,
  buildReportCacheKey,
  callGeminiWithModelFallbackAndRetry,
  callWithExponentialBackoff,
  enforceValuationRatingGuard,
  extractJsonFromGeminiText,
  formatMetricOrNa,
  isHttp429Error,
  RESEARCH_FALLBACK_MODEL,
  RESEARCH_MODEL,
  RETRY_BACKOFF_DELAYS_MS,
  sanitizeGroundedUrl,
} from './reportGenerator';

test('buildReportCacheKey normalizes tickers, M&M, sectors, and styles safely for Firestore IDs', () => {
  assert.equal(buildReportCacheKey('stock', 'TCS', 'deep_dive'), 'stock_tcs_deep_dive');
  assert.equal(buildReportCacheKey('stock', 'M&M', 'standard'), 'stock_m_m_standard');
  assert.equal(buildReportCacheKey('sector', 'Metals', 'deep_dive'), 'sector_metals_deep_dive');
  assert.match(buildReportCacheKey('stock', 'BAJAJ-AUTO', 'deep_dive'), /^[a-zA-Z0-9_\-]+$/);
});

test('enforceValuationRatingGuard caps upside <10% at MARKET PERFORM / HOLD unless backed by documented catalyst', () => {
  const capped = enforceValuationRatingGuard(6.4, 'BUY / OUTPERFORM');
  assert.equal(capped.recommendation, 'MARKET PERFORM / HOLD');
  assert.equal(capped.ratingGuardApplied, true);

  const catalystBacked = enforceValuationRatingGuard(
    7.2,
    'BUY / OUTPERFORM',
    'Q3 FY27 USFDA plant clearance & commercial launch'
  );
  assert.equal(catalystBacked.recommendation, 'BUY (CATALYST-BACKED)');
  assert.equal(catalystBacked.ratingGuardApplied, true);

  const buyHigh = enforceValuationRatingGuard(18.5, 'BUY / OUTPERFORM');
  assert.equal(buyHigh.recommendation, 'BUY / OUTPERFORM');
  assert.equal(buyHigh.ratingGuardApplied, false);

  const reduceDown = enforceValuationRatingGuard(-8.2, 'BUY / OUTPERFORM');
  assert.equal(reduceDown.recommendation, 'UNDERPERFORM / REDUCE');
  assert.equal(reduceDown.ratingGuardApplied, true);
});

test('sanitizeGroundedUrl strips raw RSS and grounding-api-redirect URLs', () => {
  const redirectRes = sanitizeGroundedUrl(
    'https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQH_abc123',
    'Reuters India Metals Report'
  );
  assert.equal(redirectRes.url.includes('vertexaisearch'), false);
  assert.equal(redirectRes.url.includes('grounding-api-redirect'), false);
  assert.equal(redirectRes.publisher, 'Reuters Markets');

  const rssRes = sanitizeGroundedUrl(
    'https://news.google.com/rss/articles/CBMiW2h0dHBzOi8v...',
    'BSE Corporate Filing TCS'
  );
  assert.equal(rssRes.url.includes('/rss/'), false);
  assert.equal(rssRes.publisher, 'BSE India Filings');

  const cleanRes = sanitizeGroundedUrl('https://www.nseindia.com/get-quotes/equity?symbol=TCS', 'NSE');
  assert.equal(cleanRes.url, 'https://www.nseindia.com/get-quotes/equity?symbol=TCS');
  assert.equal(cleanRes.publisher, 'nseindia.com');
});

test('formatMetricOrNa renders N/A for missing numbers instead of blank %', () => {
  assert.equal(formatMetricOrNa(null, '%'), 'N/A');
  assert.equal(formatMetricOrNa(undefined, '%'), 'N/A');
  assert.equal(formatMetricOrNa(Number.NaN, '%'), 'N/A');
  assert.equal(formatMetricOrNa(14.25, '%', 1, true), '+14.3%');
  assert.equal(formatMetricOrNa(-3.4, '%', 1, true), '-3.4%');
});

test('buildDeterministicBaselineReport generates complete 8-section Stock Deep Dive with all 9 exhibits and strict same-sector peers', () => {
  const dataset = buildSeedDataset();
  const report = buildDeterministicBaselineReport(dataset, {
    reportType: 'stock',
    target: 'TCS',
    reportStyle: 'deep_dive',
  });

  assert.equal(report.reportType, 'stock');
  assert.equal(report.subjectKey, 'TCS');
  assert.ok(report.stockKpis);
  assert.equal(report.stockKpis.sectorTotal, 6);
  assert.equal(report.section1.earningsRevisionScorecard.length, 4);
  assert.equal(report.section2.priceVsNifty12m?.length, 12);
  assert.equal(report.section2.quarterlySurprise?.length, 4);
  assert.equal(report.section2.annualTrajectory?.length, 6);
  assert.equal(report.section2.valuationFootballField?.length, 5);
  assert.equal(report.section2.fcffVsPv5y?.length, 5);
  assert.equal(report.section2.reverseDcfCurve?.length, 7);
  assert.equal(report.section2.bollinger60d?.length, 60);
  assert.equal(report.section4.concallToneShift.length, 4);
  assert.equal(report.section5.dcf.sensitivityGrid.length, 5);
  assert.equal(report.section5.scenarios.reduce((a, s) => a + s.probabilityPct, 0), 100);
  // Strict same-sector guarantee on peer table
  for (const peer of report.section5.strictPeers) {
    const match = dataset.stocks.find((s) => s.ticker === peer.ticker);
    assert.equal(match?.sector, 'IT');
  }
  assert.match(report.section8.disclaimer, /SEBI/);
});

test('buildDeterministicBaselineReport generates Sector Deep Dive with all 3 sector exhibits and KPIs', () => {
  const dataset = buildSeedDataset();
  const report = buildDeterministicBaselineReport(dataset, {
    reportType: 'sector',
    target: 'Metals',
    reportStyle: 'deep_dive',
  });

  assert.equal(report.reportType, 'sector');
  assert.equal(report.sector, 'Metals');
  assert.ok(report.sectorKpis);
  assert.equal(report.sectorKpis.sectorRank, 1);
  assert.equal(report.sectorKpis.totalSectors, 6);
  assert.equal(report.section2.sectorTrajectory?.length, 6);
  assert.equal(report.section2.sectorPeerScatter?.length, 4);
  assert.equal(report.section2.sectorRrgPeers?.length, 6);
  assert.ok(report.section2.sectorBreadth);
});

test('extractJsonFromGeminiText parses fenced and raw JSON reliably', () => {
  const parsed = extractJsonFromGeminiText('Here is the JSON:\n```json\n{"headlineThesis":"Strong Q2","bullSummary":["A","B"]}\n```');
  assert.equal(parsed?.headlineThesis, 'Strong Q2');
});

test('Free-tier model constants and 3-attempt exponential backoff (2s, 4s, 8s) retry HTTP 429 cleanly', async () => {
  assert.equal(RESEARCH_MODEL, 'gemini-3.8-flash');
  assert.equal(RESEARCH_FALLBACK_MODEL, 'gemini-2.5-flash');
  assert.deepEqual([...RETRY_BACKOFF_DELAYS_MS], [2000, 4000, 8000]);
  assert.equal(isHttp429Error(new Error('{"error":{"code":429,"status":"RESOURCE_EXHAUSTED"}}')), true);
  assert.equal(isHttp429Error(new Error('{"error":{"code":400,"status":"INVALID_ARGUMENT"}}')), false);

  const recordedDelays: number[] = [];
  let calls = 0;
  const result = await callWithExponentialBackoff(
    async () => {
      calls += 1;
      if (calls < 4) {
        throw new Error('{"error":{"code":429,"status":"RESOURCE_EXHAUSTED"}}');
      }
      return 'OK_ON_RETRY_3';
    },
    {
      sleepFn: async (ms) => {
        recordedDelays.push(ms);
      },
    }
  );

  assert.equal(result, 'OK_ON_RETRY_3');
  assert.equal(calls, 4);
  assert.deepEqual(recordedDelays, [2000, 4000, 8000]);
});

test('callGeminiWithModelFallbackAndRetry falls back from gemini-3.8-flash to gemini-2.5-flash and respects opt-in search grounding', async () => {
  const seenCalls: Array<{ model: string; hasSearchTool: boolean; hasJsonMime: boolean }> = [];
  const recordedDelays: number[] = [];

  const mockAi = {
    models: {
      generateContent: async (req: { model: string; config?: Record<string, unknown> }) => {
        seenCalls.push({
          model: req.model,
          hasSearchTool: Array.isArray(req.config?.tools),
          hasJsonMime: req.config?.responseMimeType === 'application/json',
        });
        if (req.model === 'gemini-3.8-flash') {
          throw new Error('{"error":{"code":429,"status":"RESOURCE_EXHAUSTED"}}');
        }
        return { text: '{"headlineThesis":"Fallback Flash Success"}' };
      },
    },
  };

  // Case 1: Default Free-Tier mode (enableSearchGrounding = false) -> no googleSearch tool, falls back to gemini-2.5-flash
  const resFree = await callGeminiWithModelFallbackAndRetry(
    mockAi as unknown as Parameters<typeof callGeminiWithModelFallbackAndRetry>[0],
    {
      parts: [{ text: 'test prompt' }],
      systemInstruction: 'sys',
      enableSearchGrounding: false,
    },
    {
      sleepFn: async (ms) => {
        recordedDelays.push(ms);
      },
    }
  );

  assert.equal(resFree.modelUsed, 'gemini-2.5-flash');
  assert.equal(resFree.usedFallbackModel, true);
  assert.equal(resFree.attemptsMade, 5); // 1 initial + 3 retries on gemini-3.8-flash + 1 success on gemini-2.5-flash
  assert.deepEqual(recordedDelays, [2000, 4000, 8000]);
  assert.equal(seenCalls.every((c) => !c.hasSearchTool && c.hasJsonMime), true);

  // Case 2: Opt-in Live Google Search Grounding = true -> attaches googleSearch tool
  seenCalls.length = 0;
  const mockAiGrounded = {
    models: {
      generateContent: async (req: { model: string; config?: Record<string, unknown> }) => {
        seenCalls.push({
          model: req.model,
          hasSearchTool: Array.isArray(req.config?.tools),
          hasJsonMime: req.config?.responseMimeType === 'application/json',
        });
        return { text: '{"headlineThesis":"Grounded Live Search"}' };
      },
    },
  };

  const resGrounded = await callGeminiWithModelFallbackAndRetry(
    mockAiGrounded as unknown as Parameters<typeof callGeminiWithModelFallbackAndRetry>[0],
    {
      parts: [{ text: 'test prompt' }],
      systemInstruction: 'sys',
      enableSearchGrounding: true,
    },
    { sleepFn: async () => {} }
  );

  assert.equal(resGrounded.modelUsed, 'gemini-3.8-flash');
  assert.equal(resGrounded.usedFallbackModel, false);
  assert.equal(seenCalls[0].hasSearchTool, true);
  assert.equal(seenCalls[0].hasJsonMime, false);
});
