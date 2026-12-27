import assert from 'node:assert/strict';
import test from 'node:test';
import { evaluateStockEthicalCompliance } from './ethicalScreening.ts';

test('ethical screening excludes banks, alcohol, tobacco, defense & high debt', () => {
  assert.equal(
    evaluateStockEthicalCompliance({ ticker: 'HDFCBANK', sector: 'Financial Services', debtToEquity: 0.1 }).status,
    'NON_COMPLIANT'
  );
  assert.equal(
    evaluateStockEthicalCompliance({ ticker: 'UNITDSPR', sector: 'FMCG', industry: 'Breweries & Distilleries', debtToEquity: 0.1 }).status,
    'NON_COMPLIANT'
  );
  assert.equal(
    evaluateStockEthicalCompliance({ ticker: 'MYCO', sector: 'IT', debtToEquity: 0.85 }).status,
    'NON_COMPLIANT'
  );
  assert.equal(
    evaluateStockEthicalCompliance({ ticker: 'TCS', sector: 'Information Technology', debtToEquity: 0.08 }).status,
    'COMPLIANT'
  );
  assert.equal(
    evaluateStockEthicalCompliance({ ticker: 'INFY', sector: 'Information Technology', totalDebtCr: 8000, marketCapCr: 750000 }).status,
    'COMPLIANT'
  );
  // Missing debt data must return REVIEW, never fake COMPLIANT
  assert.equal(
    evaluateStockEthicalCompliance({ ticker: 'UNKNOWNCO', sector: 'Information Technology' }).status,
    'REVIEW'
  );
});
