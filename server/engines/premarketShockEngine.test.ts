import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildSympathyPlaybook,
  classifyShockWindow,
  computeAssetVelocity,
  detectClusterIgnitions,
  resolveAssetIdFromTradingViewSymbol,
  SHOCK_ASSET_WATCHLIST,
  type ShockAssetTick,
} from './premarketShockEngine.ts';

const baseMs = Date.parse('2026-12-31T08:30:00+05:30');

function series(assetId: string, prices: number[], stepMin = 5, volRatio: number | null = null): ShockAssetTick[] {
  const start = baseMs - (prices.length - 1) * stepMin * 60_000;
  return prices.map((price, idx) => ({
    assetId,
    tsMs: start + idx * stepMin * 60_000,
    price,
    volume: 1000,
    volRatio: idx === prices.length - 1 ? volRatio : 1.0,
    source: 'TV_LIVE',
    feedLagSec: 0,
  }));
}

test('resolveAssetIdFromTradingViewSymbol maps Pepperstone and TVC symbols cleanly', () => {
  assert.equal(resolveAssetIdFromTradingViewSymbol('PEPPERSTONE:COPPER')?.id, 'COPPER');
  assert.equal(resolveAssetIdFromTradingViewSymbol('TVC:GOLD')?.id, 'GOLD');
  assert.equal(resolveAssetIdFromTradingViewSymbol('TVC:SILVER')?.id, 'SILVER');
  assert.equal(resolveAssetIdFromTradingViewSymbol('PEPPERSTONE:ALUMINIUM')?.id, 'ALUMINIUM');
  assert.equal(resolveAssetIdFromTradingViewSymbol('TVC:UKOIL')?.id, 'BRENT');
  assert.equal(resolveAssetIdFromTradingViewSymbol('TVC:DXY')?.id, 'DXY');
});

test('detects broad 4-metal Cluster Ignition (Copper+Gold+Silver+Aluminium) + sympathy playbook', () => {
  const def = (id: string) => SHOCK_ASSET_WATCHLIST.find((a) => a.id === id)!;
  const copper = computeAssetVelocity({ def: def('COPPER'), ticks: series('COPPER', [5.52, 5.53, 5.54, 5.55, 5.65, 5.9, 6.18], 5, 3.8), nowMs: baseMs });
  const gold = computeAssetVelocity({ def: def('GOLD'), ticks: series('GOLD', [3522, 3525, 3530, 3538, 3548, 3560, 3570], 5, 2.9), nowMs: baseMs });
  const silver = computeAssetVelocity({ def: def('SILVER'), ticks: series('SILVER', [40.5, 40.52, 40.55, 40.7, 41.0, 41.4, 41.66], 5, 3.2), nowMs: baseMs });
  const alum = computeAssetVelocity({ def: def('ALUMINIUM'), ticks: series('ALUMINIUM', [2500, 2502, 2504, 2510, 2522, 2540, 2550], 5, 2.6), nowMs: baseMs });
  const bhp = computeAssetVelocity({ def: def('BHP_AX'), ticks: series('BHP_AX', [58.3, 58.5, 58.6, 58.8, 59.0, 59.1, 59.3], 5), nowMs: baseMs });
  const rio = computeAssetVelocity({ def: def('RIO_AX'), ticks: series('RIO_AX', [147.5, 147.8, 148.0, 148.3, 148.6, 149.0, 149.2], 5), nowMs: baseMs });

  assert.equal(copper.isActiveShock, true);
  assert.equal(copper.isVolumeSpike, true);
  assert.equal(gold.isActiveShock, true);
  assert.equal(silver.isActiveShock, true);
  assert.equal(alum.isActiveShock, true);

  const clusters = detectClusterIgnitions([copper, gold, silver, alum, bhp, rio], baseMs);
  assert.ok(clusters.some((c) => c.clusterId === 'METALS_BROAD_UP' && c.severity === 'HIGH_CONVICTION'));
  assert.equal(clusters[0].asiaConfirmation, 'CONFIRMED');

  const pb = buildSympathyPlaybook([copper, gold, silver, alum], clusters);
  assert.ok(pb.beneficiaries.some((b) => b.ticker === 'HINDCOPPER'));
  assert.ok(pb.beneficiaries.some((b) => b.ticker === 'HINDALCO'));
  assert.ok(pb.beneficiaries.some((b) => b.ticker === 'NATIONALUM'));
  assert.ok(pb.beneficiaries.some((b) => b.ticker === 'TITAN'));
  assert.ok(pb.headwinds.some((h) => h.ticker === 'POLYCAB'));
  assert.ok(pb.mcxContracts.some((m) => m.symbol === 'COPPER' && m.direction === 'LONG_BIAS'));
  assert.ok(pb.mcxContracts.some((m) => m.symbol === 'ALUMINIUM' && m.direction === 'LONG_BIAS'));
});

test('detects Macro Risk-Off cluster on DXY spike + USDJPY carry unwind', () => {
  const def = (id: string) => SHOCK_ASSET_WATCHLIST.find((a) => a.id === id)!;
  const dxy = computeAssetVelocity({ def: def('DXY'), ticks: series('DXY', [106.5, 106.55, 106.6, 106.7, 106.8, 106.95, 107.05], 5), nowMs: baseMs });
  const jpy = computeAssetVelocity({ def: def('USDJPY'), ticks: series('USDJPY', [163.0, 162.9, 162.7, 162.5, 162.2, 162.0, 161.8], 5), nowMs: baseMs });
  const clusters = detectClusterIgnitions([dxy, jpy], baseMs);
  assert.ok(clusters.some((c) => c.clusterId === 'MACRO_RISK_OFF'));
});

test('classifyShockWindow enables alerts in pre-market and evening MCX/US windows only', () => {
  assert.equal(classifyShockWindow(Date.parse('2026-12-31T08:15:00+05:30')).alertsActive, true);
  assert.equal(classifyShockWindow(Date.parse('2026-12-31T19:30:00+05:30')).alertsActive, true);
  assert.equal(classifyShockWindow(Date.parse('2026-12-31T12:00:00+05:30')).alertsActive, false);
  assert.equal(classifyShockWindow(Date.parse('2027-01-03T08:15:00+05:30')).alertsActive, false); // Sunday
});
