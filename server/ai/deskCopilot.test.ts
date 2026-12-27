import test from 'node:test';
import assert from 'node:assert/strict';
import type { MarketDataset, StockRecord } from '../../src/types/market.ts';
import {
  DESK_COPILOT_FALLBACK_MODEL,
  DESK_COPILOT_MODEL,
  DESK_COPILOT_QUICK_MODEL,
  deriveActionsAndFollowUps,
  executeCopilotTool,
  extractDetectedTickers,
  findStockByQuery,
  formatCopilotApiError,
  isQuotaOrRateLimitError,
  normalizeAudioMimeType,
  prepareSpeechText,
  resetCopilotModelCooldownForTests,
  runDeskCopilotChat,
  validateCopilotRequest,
  type ToolExecutionAccumulator,
} from './deskCopilot.ts';

function makeStock(overrides: Partial<StockRecord> & { ticker: string; name: string }): StockRecord {
  const base = {
    ticker: overrides.ticker,
    docId: overrides.ticker,
    name: overrides.name,
    macroSector: overrides.macroSector ?? overrides.sector ?? 'IT',
    sector: overrides.sector ?? 'IT',
    industry: overrides.industry ?? 'IT Services',
    basicIndustry: overrides.basicIndustry ?? 'Computers - Software',
    cmp: overrides.cmp ?? 1500,
    change1dPct: overrides.change1dPct ?? 1.2,
    change5dPct: overrides.change5dPct ?? 2.5,
    change1mPct: overrides.change1mPct ?? 5.0,
    change3mPct: overrides.change3mPct ?? 9.0,
    change6mPct: overrides.change6mPct ?? 14.0,
    change1yPct: overrides.change1yPct ?? 18.0,
    marketCapCr: overrides.marketCapCr ?? 250000,
    fwdPe: overrides.fwdPe ?? 24,
    trailingPe: overrides.trailingPe ?? 26,
    pbRatio: overrides.pbRatio ?? 6.5,
    evEbitda: overrides.evEbitda ?? 16,
    earningsYieldPct: 4.1,
    roePct: overrides.roePct ?? 24,
    rocePct: overrides.rocePct ?? 28,
    opmPct: overrides.opmPct ?? 21,
    revGrowthPct: 12,
    revenueCagr3yPct: overrides.revenueCagr3yPct ?? 12,
    revenueCagr5yPct: 11,
    patCagr3yPct: overrides.patCagr3yPct ?? 14,
    epsGrowthPct: overrides.epsGrowthPct ?? 13,
    epsRevisionTrendPct: 2,
    dividendYieldPct: overrides.dividendYieldPct ?? 1.8,
    promoterHoldingPct: 50,
    promoterPledgePct: overrides.promoterPledgePct ?? 0,
    fiiHoldingPct: 20,
    diiHoldingPct: 15,
    mfHoldingPct: 10,
    deliveryPct: overrides.deliveryPct ?? 56,
    beta: overrides.beta ?? 0.9,
    dma50: overrides.dma50 ?? 1450,
    dma200: overrides.dma200 ?? 1380,
    above50Dma: overrides.above50Dma ?? true,
    above200Dma: overrides.above200Dma ?? true,
    high52w: overrides.high52w ?? 1650,
    low52w: overrides.low52w ?? 1200,
    swingRsi14: overrides.swingRsi14 ?? 58,
    weeklyRsi14: overrides.weeklyRsi14 ?? 55,
    monthlyRsi14: overrides.monthlyRsi14 ?? 56,
    vGrade: 'B' as const,
    gGrade: 'A' as const,
    mGrade: 'B' as const,
    vgmScore: overrides.vgmScore ?? 82,
    vgmGrade: overrides.vgmGrade ?? 'A',
    vgmBreakdown: overrides.vgmBreakdown ?? {
      valuePercentile: 74,
      growthPercentile: 80,
      momentumPercentile: 78,
      momentumHorizons: {
        longTerm: { score: 78, grade: 'A' },
        mediumTerm: { score: 72, grade: 'B' },
        swing: { score: 66, grade: 'B' },
        intraday: { score: 62, grade: 'B' },
        alignmentTag: 'ALL_HORIZON_LEADER',
      },
    },
    beneishRiskFlag: overrides.beneishRiskFlag ?? 'CLEAN',
    piotroskiFScore: overrides.piotroskiFScore ?? 8,
    forensicFlags: [],
    thesisSummary: '',
    priceHistory: [],
    priceHistory12m: [],
    forensics: {},
  };
  return base as unknown as StockRecord;
}

function makeDataset(): MarketDataset {
  const stocks: StockRecord[] = [
    makeStock({
      ticker: 'RELIANCE',
      name: 'Reliance Industries Limited',
      sector: 'Energy',
      macroSector: 'Oil & Gas',
      cmp: 1380,
      change1dPct: 1.8,
      vgmScore: 76,
      vgmGrade: 'B',
      roePct: 11.2,
      above200Dma: true,
    }),
    makeStock({
      ticker: 'TCS',
      name: 'Tata Consultancy Services Limited',
      sector: 'IT',
      cmp: 3920,
      change1dPct: 2.1,
      vgmScore: 86,
      vgmGrade: 'A',
      roePct: 48,
      above200Dma: true,
    }),
    makeStock({
      ticker: 'INFY',
      name: 'Infosys Limited',
      sector: 'IT',
      cmp: 1410,
      change1dPct: -1.6,
      vgmScore: 41,
      vgmGrade: 'D',
      swingRsi14: 38.8,
      weeklyRsi14: 34.5,
      monthlyRsi14: 37.2,
      above200Dma: false,
      beneishRiskFlag: 'HIGH RISK',
      promoterPledgePct: 14,
      vgmBreakdown: {
        valuePercentile: 48,
        growthPercentile: 44,
        momentumPercentile: 30,
        momentumHorizons: {
          longTerm: { score: 25, grade: 'F' },
          mediumTerm: { score: 29, grade: 'F' },
          swing: { score: 31, grade: 'D' },
          intraday: { score: 35, grade: 'D' },
          alignmentTag: 'DOWNTREND_WEAKNESS',
        },
      } as unknown as StockRecord['vgmBreakdown'],
    }),
  ];

  return {
    asOfDate: '2026-12-06',
    syncedAtIso: '2026-12-06T09:30:00Z',
    syncedAtIst: '06 Dec 15:00 IST',
    source: 'LIVE_NSE_YAHOO_AMFI',
    feedTimestamps: [],
    tape: [
      {
        id: 'nifty50',
        symbol: 'NIFTY 50',
        label: 'Nifty 50',
        lastValue: 24510,
        change1dPct: 0.72,
        change1mPct: 2.4,
        unit: 'pts',
        format: 'index',
        sparkline: [],
      },
    ],
    commoditiesExtended: [],
    stocks,
    fiiDiiFlows: [
      { date: '2026-12-05', fiiNetCr: -1240, diiNetCr: 1890, niftyClose: 24510 },
    ],
    deals: [
      {
        id: 'd1',
        date: '2026-12-05',
        ticker: 'RELIANCE',
        companyName: 'Reliance Industries Limited',
        dealType: 'BLOCK',
        side: 'BUY',
        entity: 'Sovereign Institutional Fund',
        dealSizeCr: 34.45,
        avgPrice: 1378,
        pctEquity: 0.12,
      },
    ],
    calendars: [],
    news: [
      {
        id: 'n1',
        headline: 'TCS signs multi-year European banking cloud deal',
        source: 'Desk RSS',
        publishedAt: '2026-12-06',
        sentiment: 'POSITIVE',
        confidencePct: 86,
        impactHorizon: 'MEDIUM_TERM',
        plLineItem: 'REVENUE',
        plTransmissionNote: 'Order book expansion',
        impactSummary: 'Strengthens FY27 revenue visibility.',
        affectedSectors: ['IT'],
        affectedTickers: ['TCS'],
      },
    ],
    mutualFunds: [
      {
        schemeCode: '122639',
        schemeName: 'Parag Parikh Flexi Cap Fund Direct Growth',
        amc: 'PPFAS Mutual Fund',
        assetClass: 'Equity',
        category: 'Flexi Cap',
        plan: 'Direct Growth',
        aumCr: 84000,
        trackRecordYears: 11,
        latestNav: 82.4,
        change1dPct: 0.4,
        return1mPct: 2.1,
        return3mPct: 5.4,
        return6mPct: 11.2,
        return1yPct: 23.4,
        return3yPct: 21.8,
        return5yPct: 22.9,
        return10yPct: 19.6,
        portfolioPe: 21,
        portfolioPb: 4.1,
        largeCapPct: 72,
        midCapPct: 12,
        smallCapPct: 8,
        turnoverPct: 18,
        ytmPct: null,
        modifiedDurationYrs: null,
        expenseRatio: 0.62,
        alpha: 5.2,
        beta: 0.74,
        sharpe: 1.48,
        sortino: 2.1,
        stdDevPct: 11.2,
        infoRatio: 0.9,
      },
    ],
    stockMfOwnership: {
      TCS: {
        ticker: 'TCS',
        companyName: 'Tata Consultancy Services Limited',
        sector: 'IT',
        totalMfHoldingPct: 4.6,
        freeFloatPctOwnedByMfs: 16.2,
        totalMfShares: 165000000,
        totalMfValueCr: 64680,
        net1mShareDelta: 1200000,
        net1mShareDeltaPct: 0.7,
        net1mValueCr: 470,
        momChangeBps: 14,
        amcCount: 38,
        schemeCount: 240,
        newEntriesCount: 6,
        increasedCount: 44,
        reducedCount: 19,
        exitsCount: 2,
        trend4m: [],
        holders: [],
      },
    },
    companyDocuments: [],
    reg30Disclosures: [],
    alerts: [
      {
        id: 'a1',
        ticker: 'INFY',
        companyName: 'Infosys Limited',
        sector: 'IT',
        severity: 'CRITICAL',
        category: 'FORENSIC',
        trigger: 'Beneish flag elevated',
        detail: 'Monitor receivables trend',
        detectedAt: '06 Dec',
      },
    ],
    reports: [],
    defaultPortfolio: {
      id: 'p1',
      name: 'Desk Portfolio',
      benchmark: 'NIFTY 500',
      holdings: [],
      watchlist: [],
      savedScreens: [],
      updatedAtIso: '2026-12-06T09:30:00Z',
    },
    brandPresets: [],
    generatedPosts: [],
    customPdfTemplates: [],
    scheduledCarousels: [],
    autopilotQueue: [],
  } as unknown as MarketDataset;
}

function emptyAcc(): ToolExecutionAccumulator {
  return {
    traces: [],
    cards: [],
    inspectedTickers: [],
    altronTickers: [],
    comparedTickers: [],
    touchedSectors: false,
    touchedFlows: false,
    touchedPortfolio: false,
    touchedScreener: false,
    touchedMarketPulse: false,
    touchedMfNews: false,
    touchedOptions: false,
  };
}

test('validateCopilotRequest enforces user message, sanitizes context, and parses depth and webSearch mode', () => {
  const bad = validateCopilotRequest({ messages: [] });
  assert.equal(bad.ok, false);

  const good = validateCopilotRequest({
    messages: [{ role: 'user', content: '  Check RELIANCE  ' }],
    depth: 'deep',
    webSearch: true,
    context: { activeSection: 'charts', activeTicker: 'reliance' },
  });
  assert.equal(good.ok, true);
  if (good.ok) {
    assert.equal(good.messages[0].content, 'Check RELIANCE');
    assert.equal(good.context.activeTicker, 'RELIANCE');
    assert.equal(good.depth, 'deep');
    assert.equal(good.webSearch, true);
  }

  const defaultFlags = validateCopilotRequest({
    messages: [{ role: 'user', content: 'Pulse' }],
  });
  assert.equal(defaultFlags.ok, true);
  if (defaultFlags.ok) {
    assert.equal(defaultFlags.depth, 'quick');
    assert.equal(defaultFlags.webSearch, false);
  }
});

test('findStockByQuery resolves exact tickers, NSE prefixes, and company names', () => {
  const ds = makeDataset();
  assert.equal(findStockByQuery(ds.stocks, 'NSE:RELIANCE.NS')?.ticker, 'RELIANCE');
  assert.equal(findStockByQuery(ds.stocks, 'Tata Consultancy')?.ticker, 'TCS');
  assert.equal(findStockByQuery(ds.stocks, 'UNKNOWN_XYZ'), null);
});

test('executeCopilotTool runs market pulse, stock profile, GFS Bearish DWM, MF/news, compare, and portfolio audit', async () => {
  const ds = makeDataset();
  const acc = emptyAcc();

  const pulse = await executeCopilotTool('get_market_pulse', {}, ds, {}, acc);
  assert.equal(pulse.universeCount, 3);
  assert.equal((pulse.breadth as { advancers: number }).advancers, 2);
  assert.equal((pulse.breadth as { decliners: number }).decliners, 1);

  const profile = await executeCopilotTool(
    'get_stock_profile',
    { ticker: 'RELIANCE' },
    ds,
    {},
    acc
  );
  assert.equal(profile.found, true);
  assert.equal(profile.cmp, 1380);

  const gfs = await executeCopilotTool(
    'screen_stocks_or_playbook',
    { playbookQuery: 'gfs bearish dwm', fnoOnly: true },
    ds,
    {},
    acc
  );
  assert.equal(gfs.mode, 'PLAYBOOK');
  assert.equal(gfs.totalMatches, 1);

  const customScreen = await executeCopilotTool(
    'screen_stocks_or_playbook',
    { above200Dma: true },
    ds,
    {},
    acc
  );
  assert.equal(customScreen.totalMatches, 2);
  assert.ok(acc.watchlistPush && acc.watchlistPush.tickers.length === 2);

  const mfNews = await executeCopilotTool(
    'get_mutual_fund_and_news_intel',
    { ticker: 'TCS', category: 'Flexi Cap' },
    ds,
    {},
    acc
  );
  assert.equal((mfNews.stockMfOwnership as { schemeCount: number }).schemeCount, 240);
  assert.equal((mfNews.topSchemes as unknown[]).length, 1);
  assert.equal((mfNews.newsHeadlines as unknown[]).length, 1);

  const cmp = await executeCopilotTool(
    'compare_peers',
    { tickers: ['TCS', 'INFY'] },
    ds,
    {},
    acc
  );
  assert.equal(cmp.comparedCount, 2);

  const diag = await executeCopilotTool(
    'get_portfolio_diagnostics',
    {},
    ds,
    {
      portfolioSummary: {
        name: 'Core Book',
        holdingsCount: 2,
        totalValueInr: 1000000,
        topHoldings: [
          { ticker: 'TCS', quantity: 100, avgCost: 3500, weightPct: 65, pnlPct: 12 },
          { ticker: 'INFY', quantity: 200, avgCost: 1600, weightPct: 35, pnlPct: -11.9 },
        ],
      },
    },
    acc
  );
  assert.equal(diag.hasHoldings, true);
  assert.deepEqual(diag.below200Dma, ['INFY']);

  const { actions, followUps } = deriveActionsAndFollowUps(acc, { activeSection: 'charts' });
  assert.equal(actions.some((a) => a.type === 'PUSH_WATCHLIST_TO_CHARTS'), true);
  assert.equal(actions.some((a) => a.type === 'COMPARE_PEERS'), true);
  assert.equal(followUps.length, 3);

  const detected = extractDetectedTickers('Compare TCS vs RELIANCE and monitor INFY.', acc, ds.stocks);
  assert.equal(detected.includes('TCS'), true);
  assert.equal(detected.includes('RELIANCE'), true);
  assert.equal(detected.includes('INFY'), true);
});

test('normalizeAudioMimeType and prepareSpeechText sanitize voice payloads for transcription and TTS', () => {
  assert.equal(normalizeAudioMimeType('audio/webm;codecs=opus'), 'audio/webm');
  assert.equal(normalizeAudioMimeType('audio/x-wav'), 'audio/wav');
  assert.equal(normalizeAudioMimeType('AUDIO/MP4'), 'audio/mp4');
  assert.equal(normalizeAudioMimeType('text/plain'), null);
  assert.equal(normalizeAudioMimeType(''), null);

  const spoken = prepareSpeechText(
    '### **RELIANCE** Altron Check\n| Metric | Value |\n| --- | --- |\n| CMP | ₹1,380 |\n- Check `ORB` breakout & **Sniper SL**',
    160
  );
  assert.equal(spoken.includes('**'), false);
  assert.equal(spoken.includes('###'), false);
  assert.equal(spoken.includes('---'), false);
  assert.equal(spoken.includes('Rupees 1,380'), true);
  assert.equal(spoken.length <= 160, true);
});

test('Desk Copilot detects 429 quota errors, formats clean guidance, and falls back to gemini-3.1-flash-lite', async () => {
  resetCopilotModelCooldownForTests();

  const nested429 = new Error(
    JSON.stringify({
      error: {
        code: 429,
        status: 'RESOURCE_EXHAUSTED',
        message: JSON.stringify({
          error: {
            code: 429,
            status: 'RESOURCE_EXHAUSTED',
            message: 'You exceeded your current quota. Please retry in 11h42m26.79s.',
          },
        }),
      },
    })
  );

  assert.equal(isQuotaOrRateLimitError(nested429), true);
  const friendly = formatCopilotApiError(nested429);
  assert.equal(friendly.includes('Settings > Secrets'), true);
  assert.equal(friendly.includes('11h42m26s'), true);
  assert.equal(friendly.startsWith('{'), false);

  const calledModels: string[] = [];
  const fakeAi = {
    models: {
      generateContent: async (req: { model: string }) => {
        calledModels.push(req.model);
        if (req.model === DESK_COPILOT_MODEL) {
          throw nested429;
        }
        return {
          text: 'RELIANCE CMP is ₹1,380 (+1.8%).',
          candidates: [{ content: { role: 'model', parts: [{ text: 'RELIANCE CMP is ₹1,380 (+1.8%).' }] } }],
          functionCalls: undefined,
        };
      },
    },
  };

  const res = await runDeskCopilotChat({
    ai: fakeAi as never,
    messages: [{ role: 'user', content: 'Check RELIANCE deep thesis' }],
    context: { activeSection: 'charts', activeTicker: 'RELIANCE' },
    dataset: makeDataset(),
    depth: 'deep',
  });

  assert.deepEqual(calledModels, [DESK_COPILOT_MODEL, DESK_COPILOT_QUICK_MODEL]);
  assert.equal(res.modelUsed, DESK_COPILOT_QUICK_MODEL);
  assert.equal(res.reply.includes('RELIANCE'), true);
  resetCopilotModelCooldownForTests();
});

test('Zero-quota deterministic fast path resolves quotes, morning brief, position sizing, and workspace commands with 0 Gemini calls', async () => {
  const ds = makeDataset();
  const neverCallAi = {
    models: {
      generateContent: async () => {
        throw new Error('Gemini API MUST NOT be called on zero-quota deterministic fast path');
      },
    },
  };

  const quoteRes = await runDeskCopilotChat({
    ai: neverCallAi as never,
    messages: [{ role: 'user', content: 'CMP of RELIANCE' }],
    context: { activeSection: 'briefing' },
    dataset: ds,
  });
  assert.equal(quoteRes.fastPath, true);
  assert.equal(quoteRes.modelUsed, 'desk-fast-path');
  assert.equal(quoteRes.cards?.some((c) => c.type === 'stock_snapshot'), true);

  const morningRes = await runDeskCopilotChat({
    ai: neverCallAi as never,
    messages: [{ role: 'user', content: '/morning' }],
    context: { activeSection: 'briefing' },
    dataset: ds,
  });
  assert.equal(morningRes.fastPath, true);
  assert.equal(morningRes.cards?.some((c) => c.type === 'morning_brief'), true);

  const sizeRes = await runDeskCopilotChat({
    ai: neverCallAi as never,
    messages: [{ role: 'user', content: 'size RELIANCE for 5L at 1% risk' }],
    context: { activeSection: 'charts', activeTicker: 'RELIANCE' },
    dataset: ds,
  });
  assert.equal(sizeRes.fastPath, true);
  assert.equal(sizeRes.cards?.some((c) => c.type === 'trade_ticket'), true);

  const navRes = await runDeskCopilotChat({
    ai: neverCallAi as never,
    messages: [{ role: 'user', content: 'open TCS chart' }],
    context: { activeSection: 'briefing' },
    dataset: ds,
  });
  assert.equal(navRes.fastPath, true);
  assert.equal(navRes.immediateAction?.type, 'OPEN_CHART');

  const addWlRes = await runDeskCopilotChat({
    ai: neverCallAi as never,
    messages: [{ role: 'user', content: 'add RELIANCE, TCS to watchlist' }],
    context: { activeSection: 'briefing' },
    dataset: ds,
  });
  assert.equal(addWlRes.fastPath, true);
  assert.equal(addWlRes.immediateAction?.type, 'ADD_TO_WATCHLIST');
});

test('Extension copilot tools execute valuation/forensics, factor backtester, MF analytics, position sizer, and workspace commands', async () => {
  const ds = makeDataset();
  const acc = emptyAcc();

  const valRes = await executeCopilotTool(
    'get_valuation_and_forensics',
    { ticker: 'RELIANCE' },
    ds,
    {},
    acc
  );
  assert.equal(valRes.found, true);
  assert.equal(valRes.ticker, 'RELIANCE');

  const btRes = await executeCopilotTool(
    'run_factor_backtest',
    { rankingFactor: 'COMPOSITE_VGM', topN: 10, horizon: '3Y' },
    ds,
    {},
    acc
  );
  assert.equal((btRes.config as { rankingFactor: string }).rankingFactor, 'COMPOSITE_VGM');
  assert.equal(acc.cards.some((c) => c.type === 'backtest_summary'), true);

  const mfRes = await executeCopilotTool(
    'analyze_mutual_fund_analytics',
    { mode: 'sip', schemeQueries: ['Parag Parikh'], monthlySipInr: 10000, tenureYears: 3 },
    ds,
    {},
    acc
  );
  assert.equal(mfRes.mode, 'sip');
  assert.equal(Number(mfRes.totalInvestedInr) > 0, true);

  const sizeToolRes = await executeCopilotTool(
    'calculate_position_size',
    { ticker: 'TCS', capitalInr: 500000, riskPct: 1, side: 'LONG' },
    ds,
    {},
    acc
  );
  assert.equal(sizeToolRes.found, true);
  assert.equal(Number(sizeToolRes.quantity) > 0, true);
  assert.equal(acc.cards.some((c) => c.type === 'trade_ticket'), true);

  const cmdRes = await executeCopilotTool(
    'execute_workspace_command',
    { command: 'open_altron', ticker: 'RELIANCE' },
    ds,
    {},
    acc
  );
  assert.equal(cmdRes.executed, true);
  assert.equal(acc.immediateAction?.type, 'OPEN_CHART_ALTRON');
});

test('Copilot supports live F&O Option Chain, Strategy Lab directory, Daily Technicals, Sector News Sentiment, and Portfolio Beta Audit', async () => {
  const ds = makeDataset();
  const acc = emptyAcc();

  const mockChain = {
    canonicalSymbol: 'NIFTY',
    spotPrice: 24510,
    indiaVix: 13.8,
    hv20Pct: 12.1,
    atmStrike: 24500,
    atmIvPct: 14.2,
    ivRank: 34,
    lotSize: 75,
    selectedExpiry: '2026-12-10',
    dteDays: 4,
    pcrOi: 1.18,
    maxPainStrike: 24500,
    expectedMove1Sigma: { lower: 24180, upper: 24840, movePct: 1.35 },
    expiries: ['2026-12-10'],
    rows: [
      {
        strike: 24500,
        isAtm: true,
        ce: { oi: 9200000, chgOi: 150000, iv: 14.1, ltp: 182.5, delta: 0.51, gamma: 0.001, theta: -18, vega: 11, volume: 500000 },
        pe: { oi: 10850000, chgOi: 240000, iv: 14.3, ltp: 164.0, delta: -0.49, gamma: 0.001, theta: -17, vega: 11, volume: 480000 },
      },
      {
        strike: 24700,
        isAtm: false,
        ce: { oi: 12400000, chgOi: 300000, iv: 13.9, ltp: 88.0, delta: 0.31, gamma: 0.001, theta: -14, vega: 9, volume: 320000 },
        pe: { oi: 4100000, chgOi: -50000, iv: 14.5, ltp: 274.0, delta: -0.69, gamma: 0.001, theta: -13, vega: 9, volume: 120000 },
      },
    ],
    sourceMode: 'NSE_PUBLIC' as const,
    sourceLabel: 'NSE Public Option Chain',
  };

  const mockTechScan = {
    scannedCount: 1,
    records: {
      RELIANCE: {
        ticker: 'RELIANCE',
        lastClose: 1380,
        techRating: 'STRONG_BUY',
        techScore: 84,
        trendRegime: 'STAGE 2 UPTREND',
        emaStack: 'BULL_STACK',
        ichimokuCloud: 'ABOVE_CLOUD',
        macdState: 'BULL_CROSS',
        rsi14: 61.4,
        adx14: 28.5,
        bbSqueezePct: 18.2,
        volRatio20d: 1.65,
        donchian20Breakout: 'HIGH_BREAK',
        alpha1mVsNifty: 3.4,
        alpha3mVsNifty: 6.1,
        patterns: ['BULLISH_ENGULFING'],
      },
    },
  };

  const stratList = await executeCopilotTool(
    'get_options_and_strategy_intel',
    { mode: 'strategy_list' },
    ds,
    {},
    acc
  );
  assert.equal(stratList.mode, 'strategy_list');
  assert.equal(Number(stratList.totalStrategies) >= 24, true);

  const ocRes = await executeCopilotTool(
    'get_options_and_strategy_intel',
    { mode: 'option_chain', symbol: 'NIFTY' },
    ds,
    {},
    acc,
    undefined,
    { fetchOptionChain: async () => mockChain as never }
  );
  assert.equal(ocRes.mode, 'option_chain');
  assert.equal(ocRes.pcrOi, 1.18);
  assert.equal(ocRes.atmStraddleInr, 346.5);
  assert.equal(acc.touchedOptions, true);
  assert.equal(acc.cards.some((c) => c.type === 'option_chain' && c.symbol === 'NIFTY'), true);

  const techRes = await executeCopilotTool(
    'get_technical_signals',
    { ticker: 'RELIANCE' },
    ds,
    {},
    acc,
    undefined,
    { runTechnicalScan: async () => mockTechScan as never }
  );
  assert.equal(techRes.ok, true);
  assert.equal((techRes.signals as Array<{ rating: string }>)[0].rating, 'STRONG_BUY');

  const newsRes = await executeCopilotTool(
    'get_mutual_fund_and_news_intel',
    { sector: 'IT' },
    ds,
    {},
    acc
  );
  assert.equal((newsRes.newsSentimentSummary as { positive: number }).positive, 1);

  const portDiag = await executeCopilotTool(
    'get_portfolio_diagnostics',
    {},
    ds,
    {
      portfolioSummary: {
        name: 'Alpha Book',
        holdingsCount: 2,
        totalValueInr: 1000000,
        topHoldings: [
          { ticker: 'TCS', quantity: 100, avgCost: 3500, weightPct: 70, pnlPct: 12 },
          { ticker: 'INFY', quantity: 200, avgCost: 1600, weightPct: 30, pnlPct: -11.9 },
        ],
      },
    },
    acc
  );
  assert.equal(typeof portDiag.weightedBeta, 'number');
  assert.equal(Number(portDiag.stressTestNiftyMinus5PctInr) < 0, true);
  assert.equal(acc.cards.some((c) => c.type === 'portfolio_audit'), true);

  const ocOnlyAcc = emptyAcc();
  ocOnlyAcc.touchedOptions = true;
  const { actions } = deriveActionsAndFollowUps(ocOnlyAcc, { activeSection: 'briefing' });
  assert.equal(actions.some((a) => a.type === 'NAVIGATE_SECTION' && a.section === 'options-opstra'), true);
});

test('Zero-quota deterministic fast paths resolve /options, /tech, /audit, and /compare with 0 Gemini calls', async () => {
  const ds = makeDataset();
  const neverCallAi = {
    models: {
      generateContent: async () => {
        throw new Error('Gemini API MUST NOT be called on zero-quota deterministic fast path');
      },
    },
  };

  const ocRes = await runDeskCopilotChat({
    ai: neverCallAi as never,
    messages: [{ role: 'user', content: '/options NIFTY' }],
    context: { activeSection: 'briefing' },
    dataset: ds,
    deps: {
      fetchOptionChain: async () =>
        ({
          canonicalSymbol: 'NIFTY',
          spotPrice: 24510,
          indiaVix: 13.8,
          hv20Pct: 12.1,
          atmStrike: 24500,
          atmIvPct: 14.2,
          ivRank: 34,
          lotSize: 75,
          selectedExpiry: '2026-12-10',
          dteDays: 4,
          pcrOi: 1.15,
          maxPainStrike: 24500,
          expectedMove1Sigma: { lower: 24200, upper: 24820, movePct: 1.3 },
          expiries: ['2026-12-10'],
          rows: [
            {
              strike: 24500,
              isAtm: true,
              ce: { oi: 5000000, chgOi: 100000, iv: 14.1, ltp: 180, delta: 0.5, gamma: 0.001, theta: -15, vega: 10, volume: 10000 },
              pe: { oi: 5750000, chgOi: 120000, iv: 14.3, ltp: 160, delta: -0.5, gamma: 0.001, theta: -15, vega: 10, volume: 10000 },
            },
          ],
          sourceMode: 'NSE_PUBLIC',
          sourceLabel: 'NSE Public Option Chain',
        }) as never,
    },
  });
  assert.equal(ocRes.fastPath, true);
  assert.equal(ocRes.cards?.some((c) => c.type === 'option_chain'), true);

  const techRes = await runDeskCopilotChat({
    ai: neverCallAi as never,
    messages: [{ role: 'user', content: '/tech RELIANCE' }],
    context: { activeSection: 'charts' },
    dataset: ds,
    deps: {
      runTechnicalScan: async () =>
        ({
          scannedCount: 1,
          records: {
            RELIANCE: {
              ticker: 'RELIANCE',
              lastClose: 1380,
              techRating: 'BUY',
              techScore: 76,
              trendRegime: 'STAGE 2 UPTREND',
              emaStack: 'BULL_STACK',
              ichimokuCloud: 'ABOVE_CLOUD',
              macdState: 'BULL_CROSS',
              rsi14: 59,
              adx14: 26,
              bbSqueezePct: 22,
              volRatio20d: 1.4,
              donchian20Breakout: 'NONE',
              alpha1mVsNifty: 2.1,
              alpha3mVsNifty: 4.3,
              patterns: [],
            },
          },
        }) as never,
    },
  });
  assert.equal(techRes.fastPath, true);
  assert.equal(techRes.reply.includes('RELIANCE'), true);

  const auditRes = await runDeskCopilotChat({
    ai: neverCallAi as never,
    messages: [{ role: 'user', content: '/audit' }],
    context: {
      activeSection: 'portfolio',
      portfolioSummary: {
        name: 'Core Book',
        holdingsCount: 2,
        totalValueInr: 1000000,
        topHoldings: [
          { ticker: 'TCS', quantity: 100, avgCost: 3500, weightPct: 60, pnlPct: 12 },
          { ticker: 'INFY', quantity: 200, avgCost: 1600, weightPct: 40, pnlPct: -11.9 },
        ],
      },
    },
    dataset: ds,
  });
  assert.equal(auditRes.fastPath, true);
  assert.equal(auditRes.cards?.some((c) => c.type === 'portfolio_audit'), true);

  const cmpRes = await runDeskCopilotChat({
    ai: neverCallAi as never,
    messages: [{ role: 'user', content: '/compare RELIANCE TCS' }],
    context: { activeSection: 'briefing' },
    dataset: ds,
  });
  assert.equal(cmpRes.fastPath, true);
  assert.equal(cmpRes.actions.some((a) => a.type === 'COMPARE_PEERS'), true);
  assert.equal(cmpRes.reply.includes('RELIANCE'), true);
  assert.equal(cmpRes.reply.includes('TCS'), true);
});

test('Hybrid Google Search grounding passes includeServerSideToolInvocations and collects web citations', async () => {
  resetCopilotModelCooldownForTests();
  let capturedConfig: Record<string, unknown> | undefined;

  const mockAi = {
    models: {
      generateContent: async (req: { model: string; config?: Record<string, unknown> }) => {
        capturedConfig = req.config;
        return {
          text: 'RBI maintained repo rate unchanged while RELIANCE stayed strong above 200-DMA.',
          candidates: [
            {
              content: {
                role: 'model',
                parts: [{ text: 'RBI maintained repo rate unchanged while RELIANCE stayed strong above 200-DMA.' }],
              },
              groundingMetadata: {
                groundingChunks: [
                  { web: { uri: 'https://www.rbi.org.in/press-release', title: 'Reserve Bank of India' } },
                ],
              },
            },
          ],
          functionCalls: undefined,
        };
      },
    },
  };

  const res = await runDeskCopilotChat({
    ai: mockAi as never,
    messages: [{ role: 'user', content: 'What did RBI announce today and how does RELIANCE look?' }],
    context: { activeSection: 'briefing' },
    dataset: makeDataset(),
    depth: 'quick',
    webSearch: true,
  });

  const tools = (capturedConfig?.tools as Array<Record<string, unknown>>) ?? [];
  assert.equal(tools.some((t) => 'googleSearch' in t), true);
  assert.equal(tools.some((t) => 'functionDeclarations' in t), true);
  assert.equal(
    (capturedConfig?.toolConfig as { includeServerSideToolInvocations?: boolean })?.includeServerSideToolInvocations,
    true
  );
  assert.equal(res.citations?.length, 1);
  assert.equal(res.citations?.[0].title, 'Reserve Bank of India');
  assert.equal(res.toolsUsed.some((t) => t.name === 'google_search'), true);
});

test('Phase 1-4 Copilot tools and zero-quota fast paths (/conviction, /readiness, /fno) run deterministically with 0 Gemini calls', async () => {
  const ds = makeDataset();
  const acc = emptyAcc();

  const convTool = await executeCopilotTool(
    'scan_stage_and_conviction',
    { limit: 5 },
    ds,
    {},
    acc
  );
  assert.equal(Number(convTool.totalEvaluated), 3);
  assert.equal(Array.isArray(convTool.matches), true);
  assert.equal((convTool.matches as unknown[]).length > 0, true);

  const readinessTool = await executeCopilotTool(
    'get_market_readiness_and_themes',
    { topThemesLimit: 5 },
    ds,
    {},
    acc
  );
  assert.equal(typeof (readinessTool.readiness as { readinessScore: number }).readinessScore, 'number');
  assert.equal(Array.isArray(readinessTool.themes), true);

  const fnoTool = await executeCopilotTool(
    'scan_fno_and_intraday_scorecard',
    { limit: 5 },
    ds,
    {},
    acc
  );
  assert.equal(typeof (fnoTool.fnoSummary as { totalFno: number }).totalFno, 'number');
  assert.equal(typeof (fnoTool.intradayScorecardSummary as { totalSignals: number }).totalSignals, 'number');

  const neverCallAi = {
    models: {
      generateContent: async () => {
        throw new Error('Gemini API MUST NOT be called on Phase 1-4 zero-quota fast path');
      },
    },
  };

  const convFast = await runDeskCopilotChat({
    ai: neverCallAi as never,
    messages: [{ role: 'user', content: '/conviction' }],
    context: { activeSection: 'screener' },
    dataset: ds,
  });
  assert.equal(convFast.fastPath, true);
  assert.equal(convFast.modelUsed, 'desk-fast-path');
  assert.equal(convFast.reply.includes('Institutional Stage 2 & Conviction Leaderboard'), true);

  const readyFast = await runDeskCopilotChat({
    ai: neverCallAi as never,
    messages: [{ role: 'user', content: '/readiness' }],
    context: { activeSection: 'sectors' },
    dataset: ds,
  });
  assert.equal(readyFast.fastPath, true);
  assert.equal(readyFast.reply.includes('Daily Market Readiness'), true);

  const fnoFast = await runDeskCopilotChat({
    ai: neverCallAi as never,
    messages: [{ role: 'user', content: '/fno' }],
    context: { activeSection: 'options-opstra' },
    dataset: ds,
  });
  assert.equal(fnoFast.fastPath, true);
  assert.equal(fnoFast.reply.includes('F&O OI Buildup & Live Intraday Signal Scorecard'), true);

  const crossFast = await runDeskCopilotChat({
    ai: neverCallAi as never,
    messages: [{ role: 'user', content: '/crossovers' }],
    context: { activeSection: 'technicals' },
    dataset: ds,
  });
  assert.equal(crossFast.fastPath, true);
  assert.equal(crossFast.modelUsed, 'desk-fast-path');
  assert.equal(crossFast.reply.includes('Fresh Technical Crossover Scanner'), true);
});



