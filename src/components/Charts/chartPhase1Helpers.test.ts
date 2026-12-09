import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDrawingOverlayStyles,
  clampContextMenuPosition,
  formatAlertOverlayLabel,
  hexToRgba,
  inferAlertConditionForCursor,
  isAlertTriggered,
  pushSymbolDrawingSnapshot,
  redoSymbolDrawingHistory,
  undoSymbolDrawingHistory,
} from './chartPhase1Helpers';
import type { SavedChartDrawing } from '../../types/market';

const sampleLine = (id: string, value: number): SavedChartDrawing => ({
  id,
  name: 'horizontalStraightLine',
  paneId: 'candle_pane',
  points: [{ timestamp: 1700000000000, value }],
});

test('drawing undo/redo restores and replays snapshots accurately', () => {
  const empty: SavedChartDrawing[] = [];
  const one = [sampleLine('d1', 1500)];
  const two = [sampleLine('d1', 1500), sampleLine('d2', 1620)];

  let hist = pushSymbolDrawingSnapshot(undefined, empty, one);
  hist = pushSymbolDrawingSnapshot(hist, one, two);
  assert.equal(hist.past.length, 2);
  assert.equal(hist.future.length, 0);

  // Pushing identical snapshot should be a no-op
  const unchanged = pushSymbolDrawingSnapshot(hist, two, two);
  assert.equal(unchanged.past.length, 2);

  // Undo step 1 -> back to `one`
  const u1 = undoSymbolDrawingHistory(hist, two);
  assert.equal(u1.restoredDrawings?.length, 1);
  assert.equal(u1.restoredDrawings?.[0].id, 'd1');

  // Redo step -> forward to `two`
  const r1 = redoSymbolDrawingHistory(u1.nextHistory, one);
  assert.equal(r1.restoredDrawings?.length, 2);
  assert.equal(r1.restoredDrawings?.[1].points[0].value, 1620);
});

test('alert condition inference and trigger evaluation work for up/down crossings', () => {
  assert.equal(inferAlertConditionForCursor(1550, 1500), 'CROSSING_UP');
  assert.equal(inferAlertConditionForCursor(1450, 1500), 'CROSSING_DOWN');

  assert.equal(
    isAlertTriggered({ active: true, condition: 'CROSSING_UP', targetPrice: 1550 }, 1555),
    true
  );
  assert.equal(
    isAlertTriggered({ active: true, condition: 'CROSSING_UP', targetPrice: 1550 }, 1545),
    false
  );
  assert.equal(
    isAlertTriggered({ active: true, condition: 'CROSSING_DOWN', targetPrice: 1450 }, 1448),
    true
  );

  assert.equal(
    formatAlertOverlayLabel(
      { condition: 'CROSSING_UP', targetPrice: 1550, note: 'Breakout level' },
      false
    ),
    'ALERT ≥ ₹1550.0 · Breakout level'
  );
  assert.equal(
    formatAlertOverlayLabel(
      { condition: 'CROSSING_DOWN', targetPrice: 1450, note: 'Quick Chart Alert' },
      true
    ),
    'HIT ≤ ₹1450.0'
  );
});

test('drawing style builder converts hex colors, dash modes, and fill opacity', () => {
  assert.equal(hexToRgba('#10B981', 0.2), 'rgba(16, 185, 129, 0.2)');
  const styles = buildDrawingOverlayStyles(
    { color: '#EF4444', lineWidth: 2, lineStyle: 'dashed', fillOpacity: 0.25 },
    true
  );
  assert.equal(styles?.line?.color, '#EF4444');
  assert.equal(styles?.line?.size, 2);
  assert.equal(styles?.line?.style, 'dashed');
  assert.deepEqual(styles?.line?.dashedValue, [6, 4]);
  assert.equal(styles?.rect?.color, 'rgba(239, 68, 68, 0.25)');
});

test('context menu coordinates clamp cleanly within viewport bounds', () => {
  const pos = clampContextMenuPosition(1410, 880, 240, 280, 1440, 900);
  assert.equal(pos.left, 1188);
  assert.equal(pos.top, 608);

  const topLeft = clampContextMenuPosition(2, 4, 240, 280, 1440, 900);
  assert.equal(topLeft.left, 12);
  assert.equal(topLeft.top, 12);
});
