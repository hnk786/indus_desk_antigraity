import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { SECTION_TUTORIALS, TUTORIAL_LIST, TUTORIAL_VIDEO_COURSES } from './sectionTutorials.ts';
import { WORKSPACES } from '../utils/workspaceNavigation.ts';

test('every workspace sub-tab has a complete tutorial entry', () => {
  const allSubTabs = WORKSPACES.flatMap((ws) => ws.subTabs);
  assert.ok(TUTORIAL_LIST.length >= allSubTabs.length, `Expected tutorials >= sub-tabs (${allSubTabs.length}), got ${TUTORIAL_LIST.length}`);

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
  assert.ok(seen.size > 0);
});

test('all video courses have unique IDs, valid chapters, target sections, and zero stale branding', () => {
  assert.ok(TUTORIAL_VIDEO_COURSES.length >= 10, `Expected >= 10 courses, got ${TUTORIAL_VIDEO_COURSES.length}`);
  const seenIds = new Set<string>();
  const staleBrandRe = /\baltron\b|\bhilega\b|indus equity desk/i;

  for (const c of TUTORIAL_VIDEO_COURSES) {
    assert.equal(seenIds.has(c.id), false, `Duplicate course ID "${c.id}"`);
    seenIds.add(c.id);
    assert.ok(SECTION_TUTORIALS[c.targetSection], `Invalid targetSection "${c.targetSection}" on "${c.id}"`);
    assert.ok(c.chapters.length >= 3, `Expected >= 3 chapters on "${c.id}"`);
    let prevTime = -1;
    for (const ch of c.chapters) {
      assert.ok(ch.timeSec > prevTime, `Chapter timeSec must strictly increase on "${c.id}"`);
      assert.ok(ch.timeSec < c.durationSec, `Chapter timeSec >= durationSec on "${c.id}"`);
      prevTime = ch.timeSec;
      assert.equal(
        staleBrandRe.test(`${ch.title} ${ch.caption} ${ch.narration ?? ''}`),
        false,
        `Stale branding in "${c.id}" chapter "${ch.title}"`
      );
      if (ch.audioUrl) {
        const diskPath = path.resolve(process.cwd(), 'public', ch.audioUrl.replace(/^\//, ''));
        assert.ok(fs.existsSync(diskPath) && fs.statSync(diskPath).size > 5000, `Missing/empty MP3 "${ch.audioUrl}"`);
      }
    }
    assert.equal(staleBrandRe.test(`${c.title} ${c.subtitle}`), false, `Stale branding in course "${c.id}"`);
  }

  for (const tut of TUTORIAL_LIST) {
    const blob = [
      tut.title,
      tut.tagline,
      tut.summary,
      ...tut.steps.map((s) => `${s.title} ${s.instruction} ${s.targetArea}`),
      ...tut.keyMetrics.map((m) => `${m.term} ${m.meaning}`),
      ...tut.proTips,
      ...tut.commonMistakes,
      tut.copilotPrompt,
    ].join(' ');
    assert.equal(staleBrandRe.test(blob), false, `Stale branding found in tutorial "${tut.id}"`);
  }
});
