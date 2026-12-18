import assert from 'node:assert/strict';
import test from 'node:test';
import type { MarketDataset } from '../../src/types/market.ts';
import {
  resolveAltronAtmOptionTrade,
  resolveManagedTradePrice,
  setCachedLiveOptionLtp,
  signalSideToOptionType,
} from './altronOptionExecutor.ts';

function makeMinimalDataset(stocks: Array<{ ticker: string; cmp: number }>): MarketDataset {
  return {
    stocks: stocks.map((s) => ({
      ticker: s.ticker,
      name: s.ticker,
      sector: 'Energy',
      cmp: s.cmp,
      dayChangePct: 1.2,
      beta: 1.0,
    })),
    tape: [],
    mutualFunds: [],
  } as unknown as MarketDataset;
}

test('resolveAltronAtmOptionTrade refuses BSM hallucination when live broker option chain is unavailable', async () => {
  const dataset = makeMinimalDataset([{ ticker: 'RELIANCE', cmp: 1300 }]);

  const longRes = await resolveAltronAtmOptionTrade({
    underlying: 'RELIANCE',
    signalSide: 'LONG',
    spotPrice: 1300,
    underlyingSl: 1280,
    dataset,
    maxCapitalPerTradeInr: 100_000,
    maxRiskPerTradeInr: 5_000,
  });

  assert.equal(longRes.status, 'LIVE_UNAVAILABLE');
});

test('resolveAltronAtmOptionTrade returns NON_FNO for non-F&O stocks', async () => {
  const dataset = makeMinimalDataset([{ ticker: 'UNKNOWN_SMALLCAP', cmp: 250 }]);
  const res = await resolveAltronAtmOptionTrade({
    underlying: 'UNKNOWN_SMALLCAP',
    signalSide: 'LONG',
    spotPrice: 250,
    underlyingSl: 242,
    dataset,
    maxCapitalPerTradeInr: 100_000,
    maxRiskPerTradeInr: 5_000,
  });
  assert.equal(res.status, 'NON_FNO');
});

test('resolveManagedTradePrice returns null without live cache and returns cached live LTP when present', () => {
  const dataset = makeMinimalDataset([{ ticker: 'RELIANCE', cmp: 1325 }]);
  const byTicker = new Map([['RELIANCE', 1325]]);
  const optSym = 'OPT:RELIANCE:2026-12-31:1300:CE';

  assert.equal(resolveManagedTradePrice('RELIANCE', dataset, byTicker), 1325);
  assert.equal(resolveManagedTradePrice(optSym, dataset, byTicker), null);

  setCachedLiveOptionLtp(optSym, 48.5);
  assert.equal(resolveManagedTradePrice(optSym, dataset, byTicker), 48.5);
});

test('signalSideToOptionType maps LONG/BTST -> CE and SHORT/STBT -> PE', () => {
  assert.equal(signalSideToOptionType('LONG'), 'CE');
  assert.equal(signalSideToOptionType('BTST'), 'CE');
  assert.equal(signalSideToOptionType('SHORT'), 'PE');
  assert.equal(signalSideToOptionType('STBT'), 'PE');
});
