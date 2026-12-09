import assert from 'node:assert/strict';
import test from 'node:test';
import {
  computeInsiderSentimentRatio,
  countWords,
  detectFilingMetadataFromText,
  detectKmpClusterBuys,
  extractKmpTradesFromDisclosures,
} from './filingsUtils';
import {
  buildSeedCompanyDocuments,
  buildSeedReg30Disclosures,
} from '../data/filingsAndReg30Seed';
import type { KmpInsiderTrade } from '../types/market';

test('countWords returns accurate word count', () => {
  assert.equal(countWords(''), 0);
  assert.equal(countWords('   '), 0);
  assert.equal(countWords('Hindustan Zinc Q2 FY27 concall transcript'), 6);
});

test('detectFilingMetadataFromText auto-detects ticker, quarter, and docType', () => {
  const concallMeta = detectFilingMetadataFromText(
    'HINDUSTAN ZINC LIMITED — Q2 FY27 EARNINGS CONFERENCE CALL TRANSCRIPT\nAnalyst Q&A Session: Management highlighted silver production.'
  );
  assert.equal(concallMeta.ticker, 'HINDZINC');
  assert.equal(concallMeta.fiscalQuarter, 'Q2 FY27');
  assert.equal(concallMeta.docType, 'Concall Transcript');
  assert.ok(concallMeta.wordCount >= 12);

  const creditMeta = detectFilingMetadataFromText(
    'CRISIL Ratings reaffirms AAA / Stable rating on Tata Consultancy Services Q1FY27 debt instruments.'
  );
  assert.equal(creditMeta.ticker, 'TCS');
  assert.equal(creditMeta.fiscalQuarter, 'Q1 FY27');
  assert.equal(creditMeta.docType, 'Credit Rating');

  const presMeta = detectFilingMetadataFromText(
    'Reliance Industries Ltd Investor Presentation — 2QFY27 earnings deck slide 12 retail footprint'
  );
  assert.equal(presMeta.ticker, 'RELIANCE');
  assert.equal(presMeta.fiscalQuarter, 'Q2 FY27');
  assert.equal(presMeta.docType, 'Investor Presentation');
});

test('detectKmpClusterBuys flags 2+ distinct KMP open-market buys within 30 days and excludes ESOPs / stale buys', () => {
  const trades: KmpInsiderTrade[] = [
    {
      id: 't1',
      disclosureDate: '20 Nov 2026',
      disclosureDateIso: '2026-11-20',
      ticker: 'HDFCBANK',
      companyName: 'HDFC Bank Ltd',
      insiderName: 'Sashidhar Jagdishan',
      role: 'MD & CEO',
      isKmpOrDirector: true,
      action: 'OPEN MARKET BUY',
      quantity: 35000,
      avgPriceInr: 1740,
      dealValueCr: 6.09,
      preHoldingPct: 0.012,
      postHoldingPct: 0.013,
      exchange: 'NSE',
      formRef: 'FORM-C-1',
    },
    {
      id: 't2',
      disclosureDate: '08 Nov 2026',
      disclosureDateIso: '2026-11-08',
      ticker: 'HDFCBANK',
      companyName: 'HDFC Bank Ltd',
      insiderName: 'Srinivasan Vaidyanathan',
      role: 'CFO',
      isKmpOrDirector: true,
      action: 'OPEN MARKET BUY',
      quantity: 18000,
      avgPriceInr: 1720,
      dealValueCr: 3.1,
      preHoldingPct: 0.005,
      postHoldingPct: 0.006,
      exchange: 'NSE',
      formRef: 'FORM-C-2',
    },
    // Routine ESOP allotments on PERSISTENT must NOT trigger a cluster buy
    {
      id: 't3',
      disclosureDate: '19 Nov 2026',
      disclosureDateIso: '2026-11-19',
      ticker: 'PERSISTENT',
      companyName: 'Persistent Systems Ltd',
      insiderName: 'Exec A',
      role: 'MD & CEO',
      isKmpOrDirector: true,
      action: 'ESOP ALLOTMENT',
      quantity: 10000,
      avgPriceInr: 10,
      dealValueCr: 5.5,
      preHoldingPct: 0.05,
      postHoldingPct: 0.06,
      exchange: 'NSE',
      formRef: 'FORM-C-3',
    },
    {
      id: 't4',
      disclosureDate: '18 Nov 2026',
      disclosureDateIso: '2026-11-18',
      ticker: 'PERSISTENT',
      companyName: 'Persistent Systems Ltd',
      insiderName: 'Exec B',
      role: 'CFO',
      isKmpOrDirector: true,
      action: 'ESOP ALLOTMENT',
      quantity: 8000,
      avgPriceInr: 10,
      dealValueCr: 4.4,
      preHoldingPct: 0.02,
      postHoldingPct: 0.03,
      exchange: 'NSE',
      formRef: 'FORM-C-4',
    },
    // Two buys > 30 days apart on TCS must NOT trigger a 30-day cluster buy
    {
      id: 't5',
      disclosureDate: '22 Nov 2026',
      disclosureDateIso: '2026-11-22',
      ticker: 'TCS',
      companyName: 'Tata Consultancy Services',
      insiderName: 'Leader A',
      role: 'MD & CEO',
      isKmpOrDirector: true,
      action: 'OPEN MARKET BUY',
      quantity: 5000,
      avgPriceInr: 4100,
      dealValueCr: 2.05,
      preHoldingPct: 0.001,
      postHoldingPct: 0.002,
      exchange: 'NSE',
      formRef: 'FORM-C-5',
    },
    {
      id: 't6',
      disclosureDate: '01 Oct 2026',
      disclosureDateIso: '2026-10-01',
      ticker: 'TCS',
      companyName: 'Tata Consultancy Services',
      insiderName: 'Leader B',
      role: 'CFO',
      isKmpOrDirector: true,
      action: 'OPEN MARKET BUY',
      quantity: 4000,
      avgPriceInr: 4050,
      dealValueCr: 1.62,
      preHoldingPct: 0.001,
      postHoldingPct: 0.002,
      exchange: 'NSE',
      formRef: 'FORM-C-6',
    },
  ];

  const clusters = detectKmpClusterBuys(trades, 30);
  assert.ok(clusters.HDFCBANK, 'HDFCBANK should be flagged as a KMP cluster buy');
  assert.equal(clusters.HDFCBANK.distinctKmpCount, 2);
  assert.equal(clusters.HDFCBANK.totalValueCr, 9.19);
  assert.equal(clusters.PERSISTENT, undefined, 'ESOP allotments must not trigger cluster buys');
  assert.equal(clusters.TCS, undefined, 'Buys >30 days apart must not trigger cluster buys');
});

test('computeInsiderSentimentRatio excludes ESOP allotments and inter-se transfers from open-market ratio', () => {
  const trades: KmpInsiderTrade[] = [
    {
      id: 'b1',
      disclosureDate: '20 Nov 2026',
      disclosureDateIso: '2026-11-20',
      ticker: 'HDFCBANK',
      companyName: 'HDFC Bank Ltd',
      insiderName: 'CEO',
      role: 'MD & CEO',
      isKmpOrDirector: true,
      action: 'OPEN MARKET BUY',
      quantity: 10000,
      avgPriceInr: 1700,
      dealValueCr: 10,
      preHoldingPct: 0.01,
      postHoldingPct: 0.02,
      exchange: 'NSE',
      formRef: 'F1',
    },
    {
      id: 's1',
      disclosureDate: '19 Nov 2026',
      disclosureDateIso: '2026-11-19',
      ticker: 'HINDZINC',
      companyName: 'Hindustan Zinc Ltd',
      insiderName: 'Director',
      role: 'Whole-Time Director',
      isKmpOrDirector: true,
      action: 'OPEN MARKET SELL',
      quantity: 100000,
      avgPriceInr: 500,
      dealValueCr: 5,
      preHoldingPct: 0.02,
      postHoldingPct: 0.01,
      exchange: 'NSE',
      formRef: 'F2',
    },
    {
      id: 'e1',
      disclosureDate: '18 Nov 2026',
      disclosureDateIso: '2026-11-18',
      ticker: 'PERSISTENT',
      companyName: 'Persistent Systems Ltd',
      insiderName: 'CFO',
      role: 'CFO',
      isKmpOrDirector: true,
      action: 'ESOP ALLOTMENT',
      quantity: 50000,
      avgPriceInr: 5000,
      dealValueCr: 25,
      preHoldingPct: 0.01,
      postHoldingPct: 0.05,
      exchange: 'NSE',
      formRef: 'F3',
    },
    {
      id: 'tr1',
      disclosureDate: '17 Nov 2026',
      disclosureDateIso: '2026-11-17',
      ticker: 'M&M',
      companyName: 'Mahindra & Mahindra Ltd',
      insiderName: 'Promoter Trust',
      role: 'Promoter Group',
      isKmpOrDirector: false,
      action: 'INTER-SE TRANSFER',
      quantity: 1000000,
      avgPriceInr: 3000,
      dealValueCr: 300,
      preHoldingPct: 18.0,
      postHoldingPct: 18.0,
      exchange: 'BSE',
      formRef: 'F4',
    },
  ];

  const metrics = computeInsiderSentimentRatio(trades);
  assert.equal(metrics.openMarketBuyCount, 1);
  assert.equal(metrics.openMarketSellCount, 1);
  assert.equal(metrics.openMarketBuyValueCr, 10);
  assert.equal(metrics.openMarketSellValueCr, 5);
  assert.equal(metrics.buyToSellValueRatio, 2);
  assert.equal(metrics.excludedEsopCount, 1);
  assert.equal(metrics.excludedTransferCount, 1);
  assert.equal(metrics.sentimentLabel, 'NET ACCUMULATION');
});

test('Seeded filings and Reg. 30 disclosures meet institutional volume and cluster-buy expectations', () => {
  const docs = buildSeedCompanyDocuments('2026-11-26T09:15:00.000Z');
  const disclosures = buildSeedReg30Disclosures();
  assert.equal(docs.length, 10);
  assert.equal(disclosures.length, 28);

  const kmpTrades = extractKmpTradesFromDisclosures(disclosures);
  assert.equal(kmpTrades.length, 12);

  const clusters = detectKmpClusterBuys(kmpTrades, 30);
  assert.ok(clusters.HDFCBANK, 'Seeded HDFCBANK 3-KMP open-market buy cluster must be detected');
  assert.ok(clusters.HDFCBANK.distinctKmpCount >= 2);
  assert.ok(clusters.SUNPHARMA, 'Seeded SUNPHARMA 2-KMP open-market buy cluster must be detected');
});
