import assert from 'node:assert/strict';
import test from 'node:test';
import type { GoogleGenAI } from '@google/genai';
import {
  ANNOUNCEMENT_PARSER_MODEL,
  parseExchangeAnnouncement,
  parseExchangeAnnouncementDeterministic,
} from './announcementParser';

test('parseExchangeAnnouncementDeterministic classifies Order Wins, Auto Sales, USFDA, M&A, and PIT Form C', () => {
  const orderWin = parseExchangeAnnouncementDeterministic(
    'NSE Regulation 30 Intimation: Larsen & Toubro Ltd (LT) bags mega ₹8,450 Cr contract from National High Speed Rail Corp for 112 km elevated viaduct works.'
  );
  assert.equal(orderWin.ticker, 'LT');
  assert.equal(orderWin.category, 'Order Wins & Capex');
  assert.equal(orderWin.impact, 'BEAT / POSITIVE');
  assert.ok(orderWin.keyMetricValue.includes('8,450') || orderWin.keyMetricValue.includes('8450'));

  const autoSales = parseExchangeAnnouncementDeterministic(
    'BSE Filing: Maruti Suzuki India Ltd monthly wholesale auto sales reach 2,06,434 units in Oct 2026 (+9.4% YoY) with SUV wholesales jumping 21% YoY.'
  );
  assert.equal(autoSales.ticker, 'MARUTI');
  assert.equal(autoSales.category, 'Monthly Auto Sales');
  assert.equal(autoSales.exchange, 'BSE');

  const usfda = parseExchangeAnnouncementDeterministic(
    'NSE Reg. 30: Sun Pharmaceutical receives USFDA Establishment Inspection Report (EIR) with VAI status for its Dadra formulation facility.'
  );
  assert.equal(usfda.ticker, 'SUNPHARMA');
  assert.equal(usfda.category, 'USFDA & Regulatory');
  assert.equal(usfda.impact, 'BEAT / POSITIVE');

  const maDeal = parseExchangeAnnouncementDeterministic(
    'NSE Regulation 30 Annexure-A: Sun Pharma announces 100% buyout acquisition of US specialty dermatology company Checkpoint Therapeutics for ₹3,120 Cr all-cash deal subject to FTC approval.'
  );
  assert.equal(maDeal.ticker, 'SUNPHARMA');
  assert.equal(maDeal.category, 'M&A & Restructuring');
  assert.ok(maDeal.maDetails, 'M&A disclosure must populate maDetails');
  assert.equal(maDeal.maDetails.acquirerTicker, 'SUNPHARMA');

  const pitFormC = parseExchangeAnnouncementDeterministic(
    'SEBI (PIT) Regulations 2015 Form C: HDFC Bank MD & CEO Sashidhar Jagdishan executes open market buy of 35,000 equity shares at ₹1,740 per share on NSE.'
  );
  assert.equal(pitFormC.ticker, 'HDFCBANK');
  assert.equal(pitFormC.category, 'KMP & Promoter Trades');
  assert.ok(pitFormC.insiderTrade, 'PIT Form C disclosure must populate insiderTrade');
  assert.equal(pitFormC.insiderTrade.action, 'OPEN MARKET BUY');
  assert.equal(pitFormC.insiderTrade.role, 'MD & CEO');
  assert.equal(pitFormC.insiderTrade.quantity, 35000);
});

test('parseExchangeAnnouncement calls gemini-3.5-flash-lite with thinkingBudget: 0 and temperature 0.1', async () => {
  let capturedModel = '';
  let capturedBudget: number | undefined;
  let capturedTemp: number | undefined;

  const mockAi = {
    models: {
      generateContent: async (args: {
        model: string;
        config?: { temperature?: number; thinkingConfig?: { thinkingBudget?: number } };
      }) => {
        capturedModel = args.model;
        capturedTemp = args.config?.temperature;
        capturedBudget = args.config?.thinkingConfig?.thinkingBudget;
        return {
          text: JSON.stringify({
            ticker: 'TRENT',
            companyName: 'Trent Ltd',
            exchange: 'NSE',
            category: 'Store Additions & Retail',
            headline: 'Trent adds 34 net Zudio stores in Q2 FY27 taking total store count to 608',
            keyMetricLabel: 'Net Store Adds',
            keyMetricValue: '+34 Zudio (608 Total)',
            impact: 'BEAT / POSITIVE',
            filingSummary: 'Accelerated Zudio rollout across Tier-2/3 cities with LFL growth >12%.',
            earningsReadThrough: 'Supports >35% FY27E standalone revenue growth trajectory.',
          }),
        };
      },
    },
  } as unknown as GoogleGenAI;

  const res = await parseExchangeAnnouncement(
    mockAi,
    'NSE Reg. 30: Trent Ltd adds 34 net Zudio stores in Q2 FY27 taking total Zudio footprint to 608 stores.',
    'NSE',
    3000
  );

  assert.equal(capturedModel, ANNOUNCEMENT_PARSER_MODEL);
  assert.equal(capturedBudget, 0);
  assert.equal(capturedTemp, 0.1);
  assert.equal(res.parserSource, 'GEMINI_FLASH_LITE');
  assert.equal(res.disclosure.ticker, 'TRENT');
  assert.equal(res.disclosure.category, 'Store Additions & Retail');
  assert.equal(res.disclosure.isCustomParsed, true);
});

test('parseExchangeAnnouncement falls back cleanly to deterministic parser on timeout', async () => {
  const hangingAi = {
    models: {
      generateContent: async () =>
        new Promise(() => {
          // Never resolves
        }),
    },
  } as unknown as GoogleGenAI;

  const res = await parseExchangeAnnouncement(
    hangingAi,
    'NSE Reg. 30: Bharat Electronics (BEL) bags ₹2,340 Cr defense radar order from Ministry of Defence.',
    'NSE',
    150
  );

  assert.equal(res.parserSource, 'DETERMINISTIC_FALLBACK');
  assert.equal(res.disclosure.ticker, 'BEL');
  assert.equal(res.disclosure.category, 'Order Wins & Capex');
});
