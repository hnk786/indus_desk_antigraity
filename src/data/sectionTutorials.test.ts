import test from 'node:test';
import assert from 'node:assert/strict';
import { SECTION_TUTORIALS, TUTORIAL_LIST } from './sectionTutorials.ts';
import { WORKSPACES } from '../utils/workspaceNavigation.ts';

test('every workspace sub-tab has a complete tutorial entry', () => {
  const allSubTabs = WORKSPACES.flatMap((ws) => ws.subTabs);
  assert.equal(TUTORIAL_LIST.length, allSubTabs.length);

  for (const tab of allSubTabs) {
    const tut = SECTION_TUTORIALS[tab.id];
    assert.ok(tut, `Missing tutorial for section "${tab.id}"`);
    assert.ok(tut.title.trim().length > 0, `Empty title for "${tab.id}"`);
    assert.ok(tut.summary.trim().length > 20, `Summary too short for "${tab.id}"`);
    assert.ok(tut.steps.length >= 3, `Expected at least 3 steps for "${tab.id}", got ${tut.steps.length}`);
    assert.ok(tut.keyMetrics.length >= 1, `Expected keyMetrics for "${tab.id}"`);
    assert.ok(tut.proTips.length >= 1, `Expected proTips for "${tab.id}"`);
    assert.ok(tut.commonMistakes.length >= 1, `Expected commonMistakes for "${tab.id}"`);
    assert.ok(tut.copilotPrompt.trim().length > 10, `Expected copilotPrompt for "${tab.id}"`);
  }
});

test('all tutorial step IDs are unique across sections', () => {
  const seen = new Set<string>();
  for (const tut of TUTORIAL_LIST) {
    for (const step of tut.steps) {
      assert.equal(seen.has(step.id), false, `Duplicate step ID "${step.id}"`);
      seen.add(step.id);
    }
  }
});
