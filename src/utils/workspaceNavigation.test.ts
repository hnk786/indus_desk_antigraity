import test from 'node:test';
import assert from 'node:assert/strict';
import type { NavSectionId } from '../types/market.ts';
import {
  WORKSPACES,
  getVisibleWorkspaces,
  getWorkspaceForSection,
  getWorkspaceHeaderMeta,
} from './workspaceNavigation.ts';

const ALL_SECTIONS: NavSectionId[] = [
  'briefing',
  'charts',
  'technicals',
  'screener',
  'sectors',
  'compare',
  'studio',
  'doc-vault',
  'mutual-funds',
  'flows',
  'reg30-disclosures',
  'options-opstra',
  'calendars',
  'news-ai',
  'commodities',
  'portfolio',
  'social-studio',
  'archive-vault',
];

test('non-owner users see exactly 6 primary workspaces', () => {
  const visible = getVisibleWorkspaces(false);
  assert.equal(visible.length, 6);
  assert.deepEqual(
    visible.map((w) => w.id),
    ['today', 'discover', 'charts', 'fno', 'flows', 'portfolio']
  );
});

test('owner users also see the Admin Studio workspace', () => {
  const visible = getVisibleWorkspaces(true);
  assert.equal(visible.length, 7);
  assert.equal(visible[6].id, 'owner-studio');
});

test('every NavSectionId maps uniquely to a workspace sub-tab with zero orphaned pages', () => {
  const seen = new Set<NavSectionId>();
  for (const ws of WORKSPACES) {
    for (const tab of ws.subTabs) {
      assert.equal(seen.has(tab.id), false, `Duplicate section mapping for ${tab.id}`);
      seen.add(tab.id);
    }
  }
  for (const sec of ALL_SECTIONS) {
    assert.ok(seen.has(sec), `Section ${sec} is missing from WORKSPACES`);
    const ws = getWorkspaceForSection(sec);
    assert.ok(
      ws.subTabs.some((t) => t.id === sec),
      `getWorkspaceForSection(${sec}) returned workspace without that section`
    );
  }
});

test('getWorkspaceHeaderMeta returns concise titles and accurate sub-tab flags', () => {
  const disc = getWorkspaceHeaderMeta('technicals');
  assert.equal(disc.workspaceLabel, 'Discover');
  assert.equal(disc.sectionLabel, 'Intraday & Technicals');
  assert.equal(disc.hasSubTabs, true);

  const fno = getWorkspaceHeaderMeta('options-opstra');
  assert.equal(fno.workspaceLabel, 'F&O & Strategies');
  assert.equal(fno.hasSubTabs, false);
});
