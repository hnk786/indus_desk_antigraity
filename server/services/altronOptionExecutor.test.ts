import assert from 'node:assert/strict';
import test from 'node:test';
import type { MarketDataset } from '../../src/types/market.ts';
import {
  resolveAltronAtmOptionTrade,
  resolveManagedTradePrice,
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
    indiaVix: 15,
  } as unknown as MarketDataset;
}

test('resolveAltronAtmOptionTrade maps LONG -> ATM CE and SHORT -> ATM PE for F&O stocks', async () => {
  const dataset = makeMinimalDataset([{ ticker: 'RELIANCE', cmp: 1300 }]);

  const longOpt = await resolveAltronAtmOptionTrade({
    underlying: 'RELIANCE',
    signalSide: 'LONG',
    spotPrice: 1300,
    underlyingSl: 1280,
    dataset,
    maxCapitalPerTradeInr: 100_000,
    maxRiskPerTradeInr: 5_000,
  });

  assert.ok(longOpt, 'expected ATM CE option trade for RELIANCE');
  assert.equal(longOpt.optionType, 'CE');
  assert.equal(longOpt.signalSide, 'LONG');
  assert.match(longOpt.optionSymbol, /^OPT:RELIANCE:\d{4}-\d{2}-\d{2}:\d+(?:\.\d+)?:CE$/);
  assert.equal(longOpt.qty % longOpt.lotSize, 0);
  assert.ok(longOpt.entryPrice > 0);
  assert.ok(longOpt.initialSl < longOpt.entryPrice);
  assert.equal(longOpt.tp1.price, Number((longOpt.entryPrice * 1.1).toFixed(2)));
  assert.equal(longOpt.tp2.price, Number((longOpt.entryPrice * 1.2).toFixed(2)));
  assert.equal(longOpt.tp3.price, Number((longOpt.entryPrice * 1.3).toFixed(2)));

  const shortOpt = await resolveAltronAtmOptionTrade({
    underlying: 'RELIANCE',
    signalSide: 'SHORT',
    spotPrice: 1300,
    underlyingSl: 1320,
    dataset,
    maxCapitalPerTradeInr: 100_000,
    maxRiskPerTradeInr: 5_000,
  });

  assert.ok(shortOpt, 'expected ATM PE option trade for RELIANCE');
  assert.equal(shortOpt.optionType, 'PE');
  assert.equal(shortOpt.signalSide, 'SHORT');
  assert.match(shortOpt.optionSymbol, /^OPT:RELIANCE:\d{4}-\d{2}-\d{2}:\d+(?:\.\d+)?:PE$/);
  assert.equal(shortOpt.qty % shortOpt.lotSize, 0);
});

test('resolveAltronAtmOptionTrade returns null for non-F&O stocks', async () => {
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
  assert.equal(res, null);
});

test('resolveManagedTradePrice prices both equity and OPT:... contracts', () => {
  const dataset = makeMinimalDataset([{ ticker: 'RELIANCE', cmp: 1325 }]);
  const byTicker = new Map([['RELIANCE', 1325]]);

  assert.equal(resolveManagedTradePrice('RELIANCE', dataset, byTicker), 1325);
  const optPx = resolveManagedTradePrice('OPT:RELIANCE:2026-12-31:1300:CE', dataset, byTicker);
  assert.ok(optPx !== null && optPx > 20, `expected ITM CE price > 20, got ${optPx}`);
});
