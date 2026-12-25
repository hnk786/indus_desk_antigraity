import test from 'node:test';
import assert from 'node:assert/strict';
import type { GoogleGenAI } from '@google/genai';
import {
  analyzeNewsHeadlineWithGemini,
  NEWS_FALLBACK_MODEL,
  NEWS_PRIMARY_MODEL,
  NEWS_RETRY_DELAYS_MS,
  normalizeAnalyzedNewsPayload,
  withNewsBackoffRetry,
} from './newsAnalyzer.ts';
import { buildSeedDataset } from '../../src/data/seedDataset.ts';

test('newsAnalyzer uses gemini-3.8-flash primary, gemini-3.5-flash-lite fallback, and [2000, 4000, 8000] backoff', () => {
  assert.equal(NEWS_PRIMARY_MODEL, 'gemini-3.8-flash');
  assert.equal(NEWS_FALLBACK_MODEL, 'gemini-3.5-flash-lite');
  assert.deepEqual([...NEWS_RETRY_DELAYS_MS], [2000, 4000, 8000]);
});

test('withNewsBackoffRetry retries 3 times on HTTP 429 using configured delays', async () => {
  const sleepCalls: number[] = [];
  let attemptCount = 0;

  const { result, attempts } = await withNewsBackoffRetry(
    async () => {
      attemptCount += 1;
      if (attemptCount < 3) {
        const err = new Error('429 RESOURCE_EXHAUSTED: rate limit');
        (err as { status?: number }).status = 429;
        throw err;
      }
      return 'SCORED_OK';
    },
    {
      delaysMs: [2000, 4000, 8000],
      sleepFn: async (ms) => {
        sleepCalls.push(ms);
      },
    }
  );

  assert.equal(result, 'SCORED_OK');
  assert.equal(attempts, 3);
  assert.deepEqual(sleepCalls, [2000, 4000]);
});

test('analyzeNewsHeadlineWithGemini falls back to gemini-3.5-flash-lite when primary hits 429', async () => {
  const dataset = buildSeedDataset();
  const calledModels: string[] = [];

  const mockAi = {
    models: {
      generateContent: async (req: { model: string }) => {
        calledModels.push(req.model);
        if (req.model === NEWS_PRIMARY_MODEL) {
          const err = new Error('429 RESOURCE_EXHAUSTED');
          (err as { status?: number }).status = 429;
          throw err;
        }
        return {
          text: JSON.stringify({
            sentiment: 'POSITIVE',
            confidencePct: 91,
            impactHorizon: 'Structural (1–4Q)',
            affectedSectors: ['BFSI'],
            affectedTickers: ['HDFCBANK', 'ICICIBANK'],
            plLineItem: 'Cost of Funds',
            plTransmissionNote: 'CRR cut lowers wholesale funding cost by 15 bps and supports FY27 NIM.',
            impactSummary: 'Durable liquidity injection strengthens private bank deposit momentum and eases LDR.',
          }),
        };
      },
    },
  } as unknown as GoogleGenAI;

  const analyzed = await analyzeNewsHeadlineWithGemini(
    mockAi,
    {
      headline: 'RBI reduces CRR by 50 bps releasing ₹1.16 lakh Cr durable banking liquidity.',
      source: 'RBI Press Release',
      targetTickers: ['SBIN'],
      universeStocks: dataset.stocks,
      publishedAtIst: '25 Nov · 16:00 IST',
    },
    {
      delaysMs: [1, 2, 3],
      sleepFn: async () => {},
    }
  );

  assert.equal(analyzed.modelUsed, NEWS_FALLBACK_MODEL);
  assert.equal(calledModels.filter((m) => m === NEWS_PRIMARY_MODEL).length, 3);
  assert.equal(calledModels.filter((m) => m === NEWS_FALLBACK_MODEL).length, 1);
  assert.equal(analyzed.item.sentiment, 'POSITIVE');
  assert.equal(analyzed.item.confidencePct, 91);
  assert.equal(analyzed.item.impactHorizon, 'Structural (1–4Q)');
  assert.equal(analyzed.item.plLineItem, 'Cost of Funds');
  assert.ok(analyzed.item.affectedTickers.includes('SBIN'));
  assert.ok(analyzed.item.affectedTickers.includes('HDFCBANK'));
});

test('normalizeAnalyzedNewsPayload clamps confidencePct, filters invalid tickers, and maps enums cleanly', () => {
  const dataset = buildSeedDataset();
  const normalized = normalizeAnalyzedNewsPayload(
    {
      sentiment: 'bearish',
      confidencePct: 145,
      impactHorizon: 'short-term tactical',
      affectedSectors: ['InvalidSector', 'FMCG'],
      affectedTickers: ['FAKE_TICKER', 'HINDUNILVR'],
      plLineItem: 'Gross EBITDA Margin squeeze',
      plTransmissionNote: 'Higher palm oil compresses soap margins by 90 bps.',
      impactSummary: 'Near-term input cost drag across staples.',
    },
    {
      headline: 'Palm oil spikes 9% MoM pressuring consumer staples margins',
      source: 'Mint Wire',
      targetTickers: ['NESTLEIND'],
      universeStocks: dataset.stocks,
      publishedAtIst: '25 Nov · 15:00 IST',
    },
    NEWS_PRIMARY_MODEL
  );

  assert.equal(normalized.sentiment, 'NEGATIVE');
  assert.equal(normalized.confidencePct, 100);
  assert.equal(normalized.impactHorizon, 'Tactical (1–5D)');
  assert.equal(normalized.plLineItem, 'EBITDA Margin');
  assert.deepEqual(normalized.affectedTickers, ['NESTLEIND', 'HINDUNILVR']);
  assert.deepEqual(normalized.affectedSectors, ['FMCG']);
});

test('seed dataset contains 16 macro events with transmission channels and 20 pre-scored Nifty 500 news items', () => {
  const dataset = buildSeedDataset();
  const validTickers = new Set(dataset.stocks.map((s) => s.ticker));
  const macroEvents = dataset.calendars.filter((e) => e.category === 'MACRO');

  assert.equal(macroEvents.length, 16);

  const countryCodes = new Set(macroEvents.map((e) => e.countryCode));
  assert.ok(countryCodes.has('IN'));
  assert.ok(countryCodes.has('US'));
  assert.ok(countryCodes.has('CN'));
  assert.ok(countryCodes.has('EU'));

  const categories = new Set(macroEvents.map((e) => e.macroCategory));
  assert.ok(categories.has('Rates & Policy'));
  assert.ok(categories.has('Inflation'));
  assert.ok(categories.has('Growth & Output'));
  assert.ok(categories.has('Labor & Trade'));

  for (const ev of macroEvents) {
    assert.ok(ev.transmission, `Missing transmission channel for ${ev.id}`);
    assert.ok(ev.transmission.nifty50Impact.length > 5);
    assert.ok(ev.transmission.bankNiftyImpact.length > 5);
    assert.ok(ev.transmission.india10yGsecImpact.length > 3);
    assert.ok(ev.transmission.usdInrImpact.length > 3);
    for (const t of [
      ...ev.transmission.beneficiaryTickers,
      ...ev.transmission.vulnerableTickers,
    ]) {
      assert.ok(validTickers.has(t), `Invalid macro transmission ticker ${t} in ${ev.id}`);
    }
  }

  assert.equal(dataset.news.length, 20);
  for (const item of dataset.news) {
    assert.ok(item.confidencePct >= 0 && item.confidencePct <= 100);
    assert.ok(
      item.impactHorizon === 'Tactical (1–5D)' || item.impactHorizon === 'Structural (1–4Q)'
    );
    assert.ok(
      ['Revenue', 'EBITDA Margin', 'Order Book', 'Cost of Funds'].includes(item.plLineItem)
    );
    assert.ok(item.plTransmissionNote.length > 10);
    assert.ok(item.affectedTickers.length >= 1);
    const isCoreSeedItem = Number(item.id.replace('news_', '')) <= 14;
    for (const t of item.affectedTickers) {
      if (isCoreSeedItem) {
        assert.ok(validTickers.has(t), `Invalid core seed news ticker ${t} in ${item.id}`);
      } else {
        assert.ok(/^[A-Z0-9&-]{2,20}$/.test(t), `Malformed Nifty 500 ticker ${t} in ${item.id}`);
      }
    }
  }
});
