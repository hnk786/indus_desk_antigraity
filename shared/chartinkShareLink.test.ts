import assert from 'node:assert/strict';
import test from 'node:test';
import { CHARTINK_TEMPLATES } from './chartinkRuleTypes.ts';
import {
  buildChartinkShareUrl,
  decodeChartinkShareParam,
  encodeChartinkShareParam,
} from './chartinkShareLink.ts';

test('chartink share link round-trips rules safely & rejects malformed input', () => {
  const tpl = CHARTINK_TEMPLATES[0];
  const enc = encodeChartinkShareParam({
    name: 'Vishal GFS Test 🚀',
    universe: 'FNO',
    group: tpl.group,
  });
  const dec = decodeChartinkShareParam(enc);
  assert.ok(dec);
  assert.equal(dec!.name, 'Vishal GFS Test 🚀');
  assert.equal(dec!.universe, 'FNO');
  assert.equal(dec!.group.type, 'group');
  assert.equal(dec!.group.children.length, tpl.group.children.length);

  const url = buildChartinkShareUrl('https://vectoredge.in', {
    name: 'Scan A',
    universe: 'ALL',
    group: tpl.group,
  });
  assert.equal(url.includes('section=no-code-lab'), true);
  assert.equal(url.includes('scan='), true);

  assert.equal(decodeChartinkShareParam('not-valid-b64!!!'), null);
  assert.equal(decodeChartinkShareParam(''), null);
});
