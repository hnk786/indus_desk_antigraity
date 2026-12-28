import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEFAULT_EXPIRY_ALPHA_CONFIG,
  calcShortRiskParityQty,
  computeExpiryAlphaThresholds,
  evaluateOptionExecGuard,
  evaluateVixStructureGate,
  resolveExpiryCalendar,
  simulateExpiryAlphaBars,
  type ExpiryAlphaBar,
} from './niftyExpiryAlphaEngine.ts';

function istMs(dateStr: string, hh: number, mm: number): number {
  return Date.parse(`${dateStr}T${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:00+05:30`);
}

test('resolveExpiryCalendar handles Sep 2025 shift, holiday overrides, and monthly boost', () => {
  // Pre-Sep 2025 NIFTY Thursday (2025-08-28) -> Monthly expiry
  const preThu = resolveExpiryCalendar(istMs('2025-08-28', 10, 0), 'NIFTY');
  assert.equal(preThu.isPreSep25, true);
  assert.equal(preThu.isExpiryDay, true);
  assert.equal(preThu.isMonthlyExpiry, true);

  // Post-Sep 2025 NIFTY Tuesday (2025-09-09) -> Weekly expiry
  const postTue = resolveExpiryCalendar(istMs('2025-09-09', 10, 0), 'NIFTY');
  assert.equal(postTue.isPreSep25, false);
  assert.equal(postTue.isExpiryDay, true);
  assert.equal(postTue.isMonthlyExpiry, false);

  // Post-Sep 2025 NIFTY Thursday (2025-09-11) -> NOT expiry anymore
  const postThu = resolveExpiryCalendar(istMs('2025-09-11', 10, 0), 'NIFTY');
  assert.equal(postThu.isExpiryDay, false);

  // Post-Sep 2025 SENSEX Thursday (2025-09-11) -> IS expiry
  const sensexThu = resolveExpiryCalendar(istMs('2025-09-11', 10, 0), 'SENSEX');
  assert.equal(sensexThu.isExpiryDay, true);

  // Explicit holiday shift (2026-03-30 Monday)
  const holMon = resolveExpiryCalendar(istMs('2026-03-30', 10, 0), 'NIFTY');
  assert.equal(holMon.isHolidayShift, true);
  assert.equal(holMon.isExpiryDay, true);
});

test('evaluateVixStructureGate maps VIX thresholds cleanly', () => {
  assert.equal(evaluateVixStructureGate(13.4).code, 1);
  assert.equal(evaluateVixStructureGate(15.2).code, 2);
  assert.equal(evaluateVixStructureGate(17.8).code, 3);
  assert.equal(evaluateVixStructureGate(null).code, 1);
});

test('calcShortRiskParityQty caps multiplier at maxRpMult=3.0', () => {
  const th = computeExpiryAlphaThresholds('NIFTY', 'AUTO', 24000, false);
  const tight = calcShortRiskParityQty({
    slDist: 10, // clamped to 15 minEffDist
    sleeveMult: 2.0,
    cfg: DEFAULT_EXPIRY_ALPHA_CONFIG,
    thresholds: th,
  });
  assert.equal(tight.qty, 30); // baseQty(10) * maxRpMult(3.0)
  assert.equal(tight.rpMultiplier, 3.0);

  const wide = calcShortRiskParityQty({
    slDist: 50,
    sleeveMult: 1.0,
    cfg: DEFAULT_EXPIRY_ALPHA_CONFIG,
    thresholds: th,
  });
  assert.equal(wide.qty, 10);
  assert.equal(wide.rpMultiplier, 1.0);
});

test('evaluateOptionExecGuard enforces -35% hard SL and mandatory Option-BE', () => {
  const bars: ExpiryAlphaBar[] = [
    { timestamp: istMs('2026-03-10', 9, 30), open: 100, high: 110, low: 90, close: 100, volume: 1000 },
    { timestamp: istMs('2026-03-10', 9, 35), open: 100, high: 130, low: 100, close: 120, volume: 3000 },
  ];
  const preBe = evaluateOptionExecGuard({
    optionType: 'PE',
    optionEntryPx: 100,
    optionBars: bars,
    spotBeActive: false,
  });
  assert.equal(preBe.hardSlPx, 65);
  assert.equal(preBe.activeSlPx, 65);
  assert.equal(preBe.optionBeActive, false);
  assert.ok(preBe.optionVwap !== null && preBe.optionVwap > 100);

  const postBe = evaluateOptionExecGuard({
    optionType: 'PE',
    optionEntryPx: 100,
    optionBars: bars,
    spotBeActive: true,
  });
  assert.equal(postBe.hardSlPx, 65);
  assert.equal(postBe.activeSlPx, 100);
  assert.equal(postBe.optionBeActive, true);
});

test('simulateExpiryAlphaBars enforces ORB exhaustion cap & 3-bar ORB down-lock', () => {
  // Huge 09:15-09:30 ORB (> 0.65%) disables morning A & B
  const wideOrbBars: ExpiryAlphaBar[] = [
    { timestamp: istMs('2026-03-10', 9, 15), open: 24000, high: 24250, low: 23980, close: 24100 },
    { timestamp: istMs('2026-03-10', 9, 20), open: 24100, high: 24150, low: 24050, close: 24080 },
    { timestamp: istMs('2026-03-10', 9, 25), open: 24080, high: 24120, low: 24000, close: 24020 },
    { timestamp: istMs('2026-03-10', 9, 30), open: 24020, high: 24040, low: 23950, close: 23960 },
    { timestamp: istMs('2026-03-10', 9, 35), open: 23960, high: 23970, low: 23920, close: 23930 },
    { timestamp: istMs('2026-03-10', 9, 40), open: 23930, high: 23940, low: 23900, close: 23910 },
    { timestamp: istMs('2026-03-10', 9, 45), open: 23910, high: 23920, low: 23880, close: 23890 },
  ];

  const res = simulateExpiryAlphaBars({ bars: wideOrbBars, config: { symbol: 'NIFTY' } });
  assert.equal(res.snapshot.orbLocked, true);
  assert.equal(res.snapshot.orbNotExhausted, false);
  assert.equal(res.snapshot.orbTrendDnLock, true);
  assert.equal(res.snapshot.sleeves.find((s) => s.sleeve === 'A')?.status, 'BLOCKED');
  assert.equal(res.snapshot.sleeves.find((s) => s.sleeve === 'B')?.status, 'BLOCKED');
});
