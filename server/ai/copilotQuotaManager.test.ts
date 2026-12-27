import test from 'node:test';
import assert from 'node:assert/strict';
import type { FunctionDeclaration } from '@google/genai';
import type { MarketDataset } from '../../src/types/market.ts';
import { isLikelyZeroQuotaPrompt } from '../../shared/copilotFastPathMatcher.ts';
import {
  buildCopilotCacheKey,
  compactCopilotHistory,
  getCachedCopilotResponse,
  getCandidateModelsForDepth,
  markModelCooldown,
  parseRetryDelayMs,
  resetCopilotQuotaStateForTests,
  selectRelevantTools,
  setCachedCopilotResponse,
  shouldAutoEnableWebSearch,
} from './copilotQuotaManager.ts';
import {
  DESK_COPILOT_FALLBACK_MODEL,
  DESK_COPILOT_MODEL,
  DESK_COPILOT_QUICK_MODEL,
  resetCopilotModelCooldownForTests,
  runDeskCopilotChat,
} from './deskCopilot.ts';

const MODELS = {
  quick: DESK_COPILOT_QUICK_MODEL,
  fallback: DESK_COPILOT_FALLBACK_MODEL,
  deep: DESK_COPILOT_MODEL,
};

test('parseRetryDelayMs parses retry hints and distinguishes RPM vs RPD fallbacks', () => {
  assert.equal(parseRetryDelayMs(new Error('Please retry in 2m30s')), 150_000);
  assert.equal(parseRetryDelayMs(new Error('Please retry in 1h5m')), 3_900_000);
  assert.equal(parseRetryDelayMs(new Error('Quota exceeded per day limit')), 30 * 60_000);
  assert.equal(parseRetryDelayMs(new Error('Too Many Requests')), 90_000);
});

test('getCandidateModelsForDepth routes Lite-first in Quick and hydrogen-first in Deep, skipping cooled-down models', () => {
  resetCopilotQuotaStateForTests();
  assert.deepEqual(getCandidateModelsForDepth('quick', MODELS), [
    DESK_COPILOT_QUICK_MODEL,
    DESK_COPILOT_FALLBACK_MODEL,
    DESK_COPILOT_MODEL,
  ]);
  assert.deepEqual(getCandidateModelsForDepth('deep', MODELS), [
    DESK_COPILOT_MODEL,
    DESK_COPILOT_QUICK_MODEL,
    DESK_COPILOT_FALLBACK_MODEL,
  ]);

  markModelCooldown(DESK_COPILOT_QUICK_MODEL, new Error('Please retry in 60s'));
  assert.deepEqual(getCandidateModelsForDepth('quick', MODELS), [
    DESK_COPILOT_FALLBACK_MODEL,
    DESK_COPILOT_MODEL,
  ]);
});

test('selectRelevantTools prunes Quick-mode declarations and keeps all in Deep mode', () => {
  const names = [
    'get_stock_profile',
    'execute_workspace_command',
    'get_market_pulse',
    'get_sector_heatmap_and_rrg',
    'get_market_readiness_and_themes',
    'get_altron_snapshot',
    'scan_altron_watchlist',
    'calculate_position_size',
    'get_technical_signals',
    'screen_stocks_or_playbook',
    'scan_stage_and_conviction',
    'compare_peers',
    'get_edge_desk_and_journal',
    'get_theta_iv_and_vrp',
    'get_autopilot_and_warehouse_status',
    'scan_fno_and_intraday_scorecard',
    'get_valuation_and_forensics',
    'search_company_filings',
    'get_flows_deals_disclosures',
    'get_mutual_fund_and_news_intel',
    'get_commodities_and_calendar',
    'get_options_and_strategy_intel',
    'get_portfolio_diagnostics',
    'run_factor_backtest',
    'analyze_mutual_fund_analytics',
  ];
  const allTools: FunctionDeclaration[] = names.map((name) => ({ name, description: name }));

  const edgeTools = selectRelevantTools('how is apex edge desk and theta vrp?', {}, 'quick', allTools);
  assert.ok(edgeTools.length <= 10);
  assert.ok(edgeTools.some((t) => t.name === 'get_edge_desk_and_journal'));
  assert.ok(edgeTools.some((t) => t.name === 'get_theta_iv_and_vrp'));

  const deepTools = selectRelevantTools('full analysis', {}, 'deep', allTools);
  assert.equal(deepTools.length, allTools.length);
});

test('compactCopilotHistory trims older assistant tables and caps turns', () => {
  const msgs = Array.from({ length: 12 }, (_, idx) => ({
    role: idx % 2 === 0 ? ('user' as const) : ('assistant' as const),
    content: idx % 2 === 0 ? `question ${idx}` : `| A | B |\n| --- | --- |\n| 1 | 2 |\n${'x'.repeat(1200)}`,
  }));
  const quick = compactCopilotHistory(msgs, 'quick');
  assert.equal(quick.length, 6);
  assert.equal(quick[0].content.includes('| --- |'), false);
  assert.ok(quick[0].content.length <= 605);
});

test('TTL response cache returns cached=true and invalidates when syncedAtIst changes', () => {
  resetCopilotQuotaStateForTests();
  const k1 = buildCopilotCacheKey({
    prompt: 'Analyze RELIANCE outlook?',
    context: { activeSection: 'screener', activeTicker: 'RELIANCE' },
    depth: 'quick',
    webSearch: false,
    syncedAtIst: '25 Dec 17:00 IST',
  });
  const k2 = buildCopilotCacheKey({
    prompt: 'Analyze RELIANCE outlook?',
    context: { activeSection: 'screener', activeTicker: 'RELIANCE' },
    depth: 'quick',
    webSearch: false,
    syncedAtIst: '25 Dec 17:15 IST',
  });
  setCachedCopilotResponse(
    k1,
    {
      reply: 'Sample reply',
      actions: [],
      followUps: [],
      toolsUsed: [],
      detectedTickers: ['RELIANCE'],
      modelUsed: DESK_COPILOT_QUICK_MODEL,
      depth: 'quick',
      latencyMs: 320,
    },
    'Analyze RELIANCE outlook?'
  );
  const hit = getCachedCopilotResponse(k1);
  assert.ok(hit !== null);
  assert.equal(hit!.cached, true);
  assert.equal(getCachedCopilotResponse(k2), null);
});

test('shouldAutoEnableWebSearch only triggers for explicit external macro/news prompts', () => {
  assert.equal(shouldAutoEnableWebSearch('Latest RBI policy circular today'), true);
  assert.equal(shouldAutoEnableWebSearch('Compare TCS and INFY VGM'), false);
  assert.equal(shouldAutoEnableWebSearch('Check RELIANCE Altron ORB'), false);
});

test('isLikelyZeroQuotaPrompt covers all new VectorEdge desks', () => {
  for (const p of ['/apex', '/journal', '/theta', '/vrp', '/autopilot', '/warehouse', '/conviction', '/readiness', '/fno', '/crossovers', 'what is vrp', 'missing option data']) {
    assert.equal(isLikelyZeroQuotaPrompt(p), true, `expected true for ${p}`);
  }
  assert.equal(isLikelyZeroQuotaPrompt('write a 5-point thesis on Tata Motors EV margins'), false);
});

test('runDeskCopilotChat falls back to deterministic quota rescue when all models 429 and serves localOnly with 0 calls', async () => {
  resetCopilotModelCooldownForTests();
  const ds = {
    asOfDate: '2026-12-25',
    syncedAtIst: '25 Dec 17:00 IST',
    stocks: [
      {
        ticker: 'RELIANCE',
        name: 'Reliance Industries Limited',
        sector: 'Energy',
        macroSector: 'Oil & Gas',
        cmp: 1380,
        change1dPct: 1.5,
        vgmScore: 78,
        vgmGrade: 'B',
        roePct: 12,
        fwdPe: 22,
        above200Dma: true,
        swingRsi14: 58,
      },
    ],
    tape: [],
    fiiDiiFlows: [],
    alerts: [],
    deals: [],
    reg30Disclosures: [],
    calendars: [],
    mutualFunds: [],
    news: [],
  } as unknown as MarketDataset;

  let calls = 0;
  const mockAi = {
    models: {
      generateContent: async () => {
        calls++;
        throw Object.assign(new Error('RESOURCE_EXHAUSTED: Please retry in 2m'), { status: 429 });
      },
    },
  } as unknown as Parameters<typeof runDeskCopilotChat>[0]['ai'];

  const localRes = await runDeskCopilotChat({
    ai: mockAi,
    messages: [{ role: 'user', content: 'tell me about RELIANCE' }],
    context: { activeSection: 'screener' },
    dataset: ds,
    localOnly: true,
  });
  assert.equal(calls, 0);
  assert.equal(localRes.modelUsed, 'desk-local-only');
  assert.match(localRes.reply, /RELIANCE/);

  const rescueRes = await runDeskCopilotChat({
    ai: mockAi,
    messages: [{ role: 'user', content: 'give me a thesis on RELIANCE valuation and risks' }],
    context: { activeSection: 'screener' },
    dataset: ds,
    depth: 'quick',
  });
  assert.equal(calls, 3); // tried quick -> fallback -> deep
  assert.equal(rescueRes.quotaRescue, true);
  assert.equal(rescueRes.modelUsed, 'desk-quota-rescue');
  assert.match(rescueRes.reply, /RELIANCE/);
});
