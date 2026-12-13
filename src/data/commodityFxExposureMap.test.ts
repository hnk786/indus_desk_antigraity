import test from 'node:test';
import assert from 'node:assert/strict';
import { getStockCommodityFxExposure } from './commodityFxExposureMap.ts';
import type { StockRecord } from '../types/market.ts';

function stubStock(overrides: Partial<StockRecord>): StockRecord {
  return {
    ticker: 'TESTCO',
    sector: 'Industrials',
    industry: '',
    basicIndustry: '',
    macroSector: 'Industrials',
    ...overrides,
  } as StockRecord;
}

test('maps bellwether NSE tickers with exact commodity and FX exposure', () => {
  const tcs = getStockCommodityFxExposure(stubStock({ ticker: 'TCS', sector: 'IT' }));
  assert.equal(tcs.basis, 'TICKER_EXACT');
  assert.equal(tcs.fxDirection, 'WEAK_INR_HELPS');

  const ioc = getStockCommodityFxExposure(stubStock({ ticker: 'IOC', sector: 'Oil & Gas' }));
  assert.equal(ioc.primaryCommodity, 'Brent Crude');
  assert.equal(ioc.commodityDirection, 'COST_HEADWIND');
  assert.equal(ioc.fxDirection, 'STRONG_INR_HELPS');

  const ongc = getStockCommodityFxExposure(stubStock({ ticker: 'ONGC', sector: 'Oil & Gas' }));
  assert.equal(ongc.commodityDirection, 'BENEFICIARY');

  const hindalco = getStockCommodityFxExposure(stubStock({ ticker: 'HINDALCO', sector: 'Metals' }));
  assert.equal(hindalco.commodityGroup, 'METALS_LME');
  assert.equal(hindalco.fxDirection, 'WEAK_INR_HELPS');

  const asianpaint = getStockCommodityFxExposure(stubStock({ ticker: 'ASIANPAINT', sector: 'Consumer' }));
  assert.equal(asianpaint.commodityDirection, 'COST_HEADWIND');
});

test('maps arbitrary Nifty 500 stocks via industry/sector fallback with zero gaps', () => {
  const pharma = getStockCommodityFxExposure(
    stubStock({ ticker: 'MIDPHARMA', sector: 'Healthcare', industry: 'Pharmaceuticals' })
  );
  assert.equal(pharma.basis, 'INDUSTRY_MAP');
  assert.equal(pharma.fxDirection, 'WEAK_INR_HELPS');

  const bank = getStockCommodityFxExposure(
    stubStock({ ticker: 'MIDBANK', sector: 'Financial Services', industry: '' })
  );
  assert.equal(bank.basis, 'SECTOR_MAP');
  assert.equal(bank.commodityGroup, 'RATES_DOMESTIC');

  // Regression tests for tiered matching (macroSector must not hijack specific industry)
  const oberoi = getStockCommodityFxExposure(
    stubStock({
      ticker: 'OBEROIRLTY',
      macroSector: 'Consumer Discretionary',
      sector: 'Realty',
      industry: 'Realty',
      basicIndustry: 'Residential, Commercial Projects',
    })
  );
  assert.equal(oberoi.primaryCommodity, 'Steel / Cement / Copper');

  const forcemot = getStockCommodityFxExposure(
    stubStock({
      ticker: 'FORCEMOT',
      macroSector: 'Consumer Discretionary',
      sector: 'Automobile and Auto Components',
      industry: 'Automobiles',
      basicIndustry: 'Passenger Cars & Utility Vehicles',
    })
  );
  assert.equal(forcemot.primaryCommodity, 'Steel / Aluminium');
});
