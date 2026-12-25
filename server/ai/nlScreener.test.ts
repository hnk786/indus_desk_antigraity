import assert from 'node:assert/strict';
import test from 'node:test';
import {
  applyNlScreenerPills,
  NL_SCREENER_MODEL,
  NL_SCREENER_PRESETS,
  parseNaturalLanguageQueryDeterministic,
  parseNaturalLanguageScreen,
} from './nlScreener';
import { buildSeedDataset } from '../../src/data/seedDataset';

const dataset = buildSeedDataset();

test('deterministic NL parser translates full institutional query into 5 accurate pills', () => {
  const query =
    'VGM Grade A or B stocks with ROCE > 20%, Fwd P/E < 25, Clean Beneish M-Score, and price above 200 DMA';
  const pills = parseNaturalLanguageQueryDeterministic(query);

  const byField = new Map(pills.map((p) => [p.field, p]));
  assert.deepEqual(byField.get('vgmGrade')?.value, ['A', 'B']);
  assert.equal(byField.get('rocePct')?.operator, 'gte');
  assert.equal(byField.get('rocePct')?.value, 20);
  assert.equal(byField.get('fwdPe')?.operator, 'lte');
  assert.equal(byField.get('fwdPe')?.value, 25);
  assert.equal(byField.get('beneishZone')?.value, 'CLEAN');
  assert.equal(byField.get('above200Dma')?.value, true);

  const matched = applyNlScreenerPills(dataset.stocks, pills);
  assert.ok(matched.length > 0, 'Expected matching Nifty 500 stocks for canonical query');
  for (const s of matched) {
    assert.ok(['A', 'B'].includes(s.vgmGrade));
    assert.ok(s.rocePct >= 20);
    assert.ok(s.fwdPe <= 25);
    assert.equal(s.above200Dma, true);
  }
});

test('all 9 one-click presets are valid and core presets return seed matches', () => {
  assert.equal(NL_SCREENER_PRESETS.length, 9);
  for (const [idx, preset] of NL_SCREENER_PRESETS.entries()) {
    const minRules = idx < 4 ? 3 : 2;
    assert.ok(preset.pills.length >= minRules, `Preset ${preset.name} should have >= ${minRules} rules`);
    const matches = applyNlScreenerPills(dataset.stocks, preset.pills);
    if (idx < 4) {
      assert.ok(
        matches.length > 0,
        `Core preset "${preset.name}" should match at least 1 stock in seed dataset`
      );
    } else {
      assert.ok(Array.isArray(matches));
    }
  }
});

test('parseNaturalLanguageScreen uses Gemini Flash-Lite with thinkingBudget 0 when client succeeds', async () => {
  let capturedModel = '';
  let capturedThinkingBudget: number | undefined;

  const mockAi = {
    models: {
      generateContent: async (args: {
        model: string;
        config?: { thinkingConfig?: { thinkingBudget?: number } };
      }) => {
        capturedModel = args.model;
        capturedThinkingBudget = args.config?.thinkingConfig?.thinkingBudget;
        return {
          text: JSON.stringify({
            explanation: 'Parsed Piotroski >= 7 and Fwd P/E <= 22x.',
            filters: [
              { field: 'piotroskiScore', operator: 'gte', numberValue: 7 },
              { field: 'fwdPe', operator: 'lte', numberValue: 22 },
            ],
          }),
        };
      },
    },
  };

  const result = await parseNaturalLanguageScreen(
    mockAi as never,
    'Deep value with Piotroski >= 7 and Fwd P/E < 22'
  );

  assert.equal(capturedModel, NL_SCREENER_MODEL);
  assert.equal(capturedThinkingBudget, 0);
  assert.equal(result.parserSource, 'GEMINI_FLASH_LITE');
  assert.equal(result.pills.length, 2);
});

test('parseNaturalLanguageScreen falls back deterministically on Gemini error or timeout', async () => {
  const failingAi = {
    models: {
      generateContent: async () => {
        throw new Error('429 RESOURCE_EXHAUSTED');
      },
    },
  };

  const result = await parseNaturalLanguageScreen(
    failingAi as never,
    'IT and Metals stocks with ROE > 18% and delivery > 55%'
  );

  assert.equal(result.parserSource, 'DETERMINISTIC_FALLBACK');
  const fields = result.pills.map((p) => p.field);
  assert.ok(fields.includes('sector'));
  assert.ok(fields.includes('roePct'));
  assert.ok(fields.includes('deliveryPct'));
});
