import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateHmIntel, hmSignalToIntelSide } from './hilegaIntelEngine.ts';

test('hmSignalToIntelSide maps HM signals to LONG/SHORT/NONE', () => {
  assert.equal(hmSignalToIntelSide('BUY'), 'LONG');
  assert.equal(hmSignalToIntelSide('STRONG_BUY'), 'LONG');
  assert.equal(hmSignalToIntelSide('BOTTOM_CONFIRM'), 'LONG');
  assert.equal(hmSignalToIntelSide('SELL'), 'SHORT');
  assert.equal(hmSignalToIntelSide('TOP_CONFIRM'), 'SHORT');
  assert.equal(hmSignalToIntelSide('TOP_ALERT'), 'SHORT');
  assert.equal(hmSignalToIntelSide('NONE'), 'NONE');
  assert.equal(hmSignalToIntelSide(null), 'NONE');
});

test('LONG tailwind: strong VGM + LEADING RRG is ALIGNED with high score', () => {
  const res = evaluateHmIntel({
    side: 'LONG',
    vgmScore: 80,
    vgmGrade: 'A',
    rrgQuadrant: 'LEADING',
    sector: 'IT',
  });
  assert.equal(res.alignment, 'ALIGNED');
  assert.equal(res.tag, 'Aligned');
  assert.equal(res.vgmAligned, true);
  assert.equal(res.rrgAligned, true);
  assert.equal(res.vgmPoints, 40);
  assert.equal(res.rrgPoints, 50);
  assert.equal(res.intelScore, 90);
  assert.equal(res.warnings.length, 0);
});

test('LONG conflict: weak VGM + LAGGING RRG is CONFLICT with warnings', () => {
  const res = evaluateHmIntel({
    side: 'LONG',
    vgmScore: 25,
    vgmGrade: 'F',
    rrgQuadrant: 'LAGGING',
    sector: 'Metal',
  });
  assert.equal(res.alignment, 'CONFLICT');
  assert.equal(res.tag, 'Conflict');
  assert.equal(res.vgmAligned, false);
  assert.equal(res.rrgAligned, false);
  assert.equal(res.warnings.length, 2);
  assert.ok(res.intelScore < 30);
});

test('SHORT mirrored headwind: weak VGM + LAGGING RRG is ALIGNED with high score', () => {
  const res = evaluateHmIntel({
    side: 'SHORT',
    vgmScore: 20,
    vgmGrade: 'F',
    rrgQuadrant: 'LAGGING',
    sector: 'FMCG',
  });
  assert.equal(res.alignment, 'ALIGNED');
  assert.equal(res.tag, 'Aligned');
  assert.equal(res.vgmAligned, true);
  assert.equal(res.rrgAligned, true);
  assert.equal(res.vgmPoints, 40);
  assert.equal(res.rrgPoints, 50);
  assert.equal(res.intelScore, 90);
  assert.equal(res.warnings.length, 0);
});

test('SHORT mirrored conflict: strong VGM + LEADING RRG is CONFLICT with warnings', () => {
  const res = evaluateHmIntel({
    side: 'SHORT',
    vgmScore: 84,
    vgmGrade: 'A',
    rrgQuadrant: 'LEADING',
    sector: 'Auto',
  });
  assert.equal(res.alignment, 'CONFLICT');
  assert.equal(res.tag, 'Conflict');
  assert.equal(res.vgmAligned, false);
  assert.equal(res.rrgAligned, false);
  assert.equal(res.warnings.length, 2);
  assert.ok(res.intelScore < 25);
});

test('Split signal (one true, one false) yields NEUTRAL and still surfaces warning', () => {
  const res = evaluateHmIntel({
    side: 'LONG',
    vgmScore: 76,
    vgmGrade: 'A',
    rrgQuadrant: 'LAGGING',
    sector: 'Bank',
  });
  assert.equal(res.alignment, 'NEUTRAL');
  assert.equal(res.tag, 'Neutral');
  assert.equal(res.vgmAligned, true);
  assert.equal(res.rrgAligned, false);
  assert.equal(res.warnings.length, 1);
  assert.match(res.warnings[0], /LAGGING/);
});

test('NONE side returns INFO without warnings', () => {
  const res = evaluateHmIntel({
    side: 'NONE',
    vgmScore: 65,
    vgmGrade: 'B',
    rrgQuadrant: 'IMPROVING',
    sector: 'Pharma',
  });
  assert.equal(res.alignment, 'INFO');
  assert.equal(res.tag, 'Info');
  assert.equal(res.warnings.length, 0);
});

test('Missing VGM and RRG fall back to neutral midpoint', () => {
  const res = evaluateHmIntel({
    side: 'LONG',
    vgmScore: null,
    vgmGrade: null,
    rrgQuadrant: null,
  });
  assert.equal(res.alignment, 'NEUTRAL');
  assert.equal(res.vgmPoints, 25);
  assert.equal(res.rrgPoints, 25);
  assert.equal(res.intelScore, 50);
  assert.equal(res.warnings.length, 0);
});

test('Lifecycle engine mirrors VGM + RRG snapshot on open and opposite flip, and groups Signal Edge', async () => {
  const { applySignalToOpenPosition, computeSignalEdgeMetrics } = await import(
    './hilegaLifecycleEngine.ts'
  );
  const openOutcome = applySignalToOpenPosition(null, {
    id: 't1',
    flippedId: 't2',
    ticker: 'TCS',
    sector: 'IT',
    universe: 'NIFTY50',
    timeframe: '1d',
    style: 'SWING',
    mode: 'STATE_MACHINE',
    gateMode: 'STRICT_50',
    signal: 'BOTTOM_REVERSAL_BUY',
    stars: 5,
    dateIst: '2026-12-01',
    timeIst: '15:30',
    timestampMs: 1_700_000_000_000,
    spotPrice: 4000,
    isFno: true,
    vgmScoreAtEntry: 82,
    vgmGradeAtEntry: 'A',
    rrgQuadrantAtEntry: 'LEADING',
  });
  assert.equal(openOutcome.kind, 'OPEN');
  if (openOutcome.kind !== 'OPEN') return;
  assert.equal(openOutcome.opened.side, 'LONG');
  assert.equal(openOutcome.opened.intelAlignmentAtEntry, 'ALIGNED');
  assert.equal(openOutcome.opened.vgmGradeAtEntry, 'A');
  assert.equal(openOutcome.opened.rrgQuadrantAtEntry, 'LEADING');

  const flipOutcome = applySignalToOpenPosition(openOutcome.opened, {
    id: 't2_sig',
    flippedId: 't2',
    ticker: 'TCS',
    sector: 'IT',
    universe: 'NIFTY50',
    timeframe: '1d',
    style: 'SWING',
    mode: 'STATE_MACHINE',
    gateMode: 'STRICT_50',
    signal: 'TOP_REVERSAL_SHORT',
    stars: 5,
    dateIst: '2026-12-05',
    timeIst: '15:30',
    timestampMs: 1_700_400_000_000,
    spotPrice: 4100,
    isFno: true,
    vgmScoreAtEntry: 82,
    vgmGradeAtEntry: 'A',
    rrgQuadrantAtEntry: 'LEADING',
  });
  assert.equal(flipOutcome.kind, 'CLOSE_AND_FLIP');
  if (flipOutcome.kind !== 'CLOSE_AND_FLIP') return;
  assert.equal(flipOutcome.opened.side, 'SHORT');
  assert.equal(flipOutcome.opened.intelAlignmentAtEntry, 'CONFLICT');

  const legacyTrade = {
    ...flipOutcome.closed,
    id: 'legacy_1',
    vgmScoreAtEntry: null,
    vgmGradeAtEntry: null,
    rrgQuadrantAtEntry: null,
    intelAlignmentAtEntry: null,
    intelScoreAtEntry: null,
  };
  const edge = computeSignalEdgeMetrics([
    flipOutcome.closed,
    flipOutcome.opened,
    legacyTrade,
  ]);
  assert.deepEqual(
    edge.byVgmGrade.map((r) => r.key),
    ['A', 'UNKNOWN']
  );
  assert.deepEqual(
    edge.byRrgQuadrant.map((r) => r.key),
    ['LEADING', 'UNKNOWN']
  );
  assert.deepEqual(
    edge.byIntelAlignment.map((r) => r.key),
    ['ALIGNED', 'CONFLICT', 'UNKNOWN']
  );
});
