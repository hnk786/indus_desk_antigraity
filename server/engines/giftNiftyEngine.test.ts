import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyGapPlaybook,
  classifyGiftSession,
  computeGapFillAnalytics,
  computeGiftIntel,
  computeSessionHandover,
  detectAdrPairDivergences,
  detectTvFeedFreshness,
  estimateImpliedOpenFromGlobalPulse,
} from './giftNiftyEngine.ts';
import { computeAdrInrParity, computeTrue1dReturn, GLOBAL_WATCHLIST } from '../services/globalPulseService.ts';

function istMs(dateStr: string, hhmm: string): number {
  return Date.parse(`${dateStr}T${hhmm}:00+05:30`);
}

test('computeTrue1dReturn fixes range=5d chartPreviousClose distortion', () => {
  // 5-day chartPreviousClose is 100, yesterday close is 108, today is 106 (-1.85% 1D, NOT +6%!)
  const res = computeTrue1dReturn({
    regularMarketPrice: 106,
    chartPreviousClose: 100,
    regularMarketTime: Date.parse('2026-12-30T21:00:00Z') / 1000,
    timestamps: [
      Date.parse('2026-12-23T21:00:00Z') / 1000,
      Date.parse('2026-12-24T21:00:00Z') / 1000,
      Date.parse('2026-12-28T21:00:00Z') / 1000,
      Date.parse('2026-12-29T21:00:00Z') / 1000,
      Date.parse('2026-12-30T21:00:00Z') / 1000,
    ],
    closes: [100, 102, 105, 108, 106],
  });
  assert.equal(res.prevClose, 108);
  assert.equal(res.changePct, -1.85);
});

test('classifyGiftSession maps IST boundaries and weekends accurately', () => {
  // Thursday 2026-12-31
  assert.equal(classifyGiftSession(istMs('2026-12-31', '06:29')).session, 'SESSION_BREAK');
  assert.equal(classifyGiftSession(istMs('2026-12-31', '06:30')).session, 'SESSION_1');
  assert.equal(classifyGiftSession(istMs('2026-12-31', '15:39')).session, 'SESSION_1');
  assert.equal(classifyGiftSession(istMs('2026-12-31', '15:40')).session, 'SESSION_BREAK');
  assert.equal(classifyGiftSession(istMs('2026-12-31', '16:35')).session, 'SESSION_2');
  assert.equal(classifyGiftSession(istMs('2026-12-31', '02:44')).session, 'SESSION_2');
  assert.equal(classifyGiftSession(istMs('2026-12-31', '02:46')).session, 'SESSION_BREAK');
  // Saturday 2027-01-02 02:30 (still Friday S2) vs 03:00 (weekend)
  assert.equal(classifyGiftSession(istMs('2027-01-02', '02:30')).session, 'SESSION_2');
  assert.equal(classifyGiftSession(istMs('2027-01-02', '03:00')).session, 'WEEKEND');
  // Sunday 2027-01-03
  assert.equal(classifyGiftSession(istMs('2027-01-03', '14:00')).session, 'WEEKEND');
});

test('detectTvFeedFreshness honestly labels delayed vs live TradingView ticks', () => {
  const now = Date.parse('2026-12-31T03:00:00Z');
  const live = detectTvFeedFreshness({
    barTimeRaw: '2026-12-31T02:59:00Z',
    timeNowRaw: '2026-12-31T03:00:00Z',
    receivedAtMs: now,
  });
  assert.equal(live.source, 'TV_LIVE');
  assert.equal(live.isDelayed, false);

  const delayed = detectTvFeedFreshness({
    barTimeRaw: '2026-12-31T02:45:00Z',
    timeNowRaw: '2026-12-31T03:00:00Z',
    receivedAtMs: now,
  });
  assert.equal(delayed.source, 'TV_DELAYED');
  assert.equal(delayed.isDelayed, true);
  assert.equal(delayed.feedLagSec, 900);
});

test('basis-adjusted true gap and Global-vs-GIFT divergence work cleanly', () => {
  const snap = computeGiftIntel({
    nowMs: istMs('2026-12-31', '08:30'),
    livePrice: 25140,
    source: 'MANUAL',
    niftyPrevClose: 25000,
    nearBasisPts: 110,
    basisSource: 'futures_warehouse.db',
    globalPulse: {
      ok: true,
      asOfIso: '2026-12-31T03:00:00Z',
      cached: false,
      riskScore: -40, // macro implies -0.72% (-180 pts)
      riskLabel: 'STRESS',
      quotes: [],
      indiaEtfs: [],
      indiaAdrs: [],
      etfSpreads: { sminMinusIndaPct: -0.7, glinMinusIndaPct: -1.1, incoMinusIndaPct: 0.2, niftyProxyAvgPct: -0.2 },
      smallVsLargeSpreadPct: -0.7,
      adrInrParity: [],
      transmission: { sectorImpacts: [], tailwindSectors: ['IT'], headwindSectors: ['OMCs'], openImpactBullets: [] },
      indiaVix: 14.5,
      usVix: 22.0,
      us10y: 4.5,
      dxy: 105.0,
      usdInr: 85.4,
      usdInrChangePct: 0.3,
      brent: 76.2,
    },
  });
  assert.equal(snap.rawGapPts, 140);
  assert.equal(snap.trueGapPts, 30); // 140 - 110 carry basis stripped!
  assert.equal(snap.divergenceLabel, 'RESILIENT');
  assert.equal(snap.playbook.gapClass, 'FLAT');
  assert.equal(snap.etfBreadth.label, 'SMALL_CAP_LAGGING');
});

test('estimateImpliedOpenFromGlobalPulse anchors on ETF USD moves + FX', () => {
  const est = estimateImpliedOpenFromGlobalPulse({
    niftyPrevClose: 25000,
    nearBasisPts: 100,
    globalPulse: {
      riskScore: 0,
      etfSpreads: { sminMinusIndaPct: 0, glinMinusIndaPct: 0, incoMinusIndaPct: 0, niftyProxyAvgPct: -2.0 },
      usdInrChangePct: 0.5,
    },
  });
  assert.equal(est.anchorUsed, 'ETF_INR_BLEND');
  // (-2.0% USD) * (+0.5% INR) ≈ -1.51% INR; 70% blend with 0% macro ≈ -1.06%
  assert.ok(est.etfImpliedInrPct !== null && est.etfImpliedInrPct < -1.4 && est.etfImpliedInrPct > -1.6);
  assert.ok(est.estTrueGapPts < -200);
  assert.ok(est.estPrice < 25000);
});

test('computeAdrInrParity & detectAdrPairDivergences compute FX-adjusted bank divergence', () => {
  const parity = computeAdrInrParity(
    [
      { id: 'ADR_HDB', symbol: 'HDB', label: 'HDFC Bank ADR', group: 'INDIA_ADR', indiaTicker: 'HDFCBANK', price: 60, changePct: -3.0, asOfIso: null, ok: true },
      { id: 'ADR_IBN', symbol: 'IBN', label: 'ICICI Bank ADR', group: 'INDIA_ADR', indiaTicker: 'ICICIBANK', price: 30, changePct: 0.5, asOfIso: null, ok: true },
    ],
    0.4,
  );
  const divs = detectAdrPairDivergences(parity);
  assert.equal(divs.length, 1);
  assert.equal(divs[0].flagged, true);
  assert.equal(divs[0].leaderSymbol, 'ICICIBANK');
  assert.equal(divs[0].laggardSymbol, 'HDFCBANK');
});

test('computeSessionHandover flags strong S2 to S1 reversals and gap playbooks', () => {
  const rev = computeSessionHandover({
    livePrice: 25010,
    niftyPrevClose: 25000,
    nearBasisPts: 100,
    session2Close: 24910, // S2 move = 24910 - 25000 - 100 = -190; S1 move = +100
  });
  assert.equal(rev.label, 'S2_TO_S1_REVERSAL');
  assert.equal(rev.reversalAlert, true);
  assert.equal(classifyGapPlaybook(165).extremeGapWarning, true);
  assert.equal(classifyGapPlaybook(90).gapClass, 'MODERATE');
  assert.equal(classifyGapPlaybook(-30).gapClass, 'FLAT');
});

test('computeGapFillAnalytics computes fill rate, fade/continuation, and basis error', () => {
  const stats = computeGapFillAnalytics([
    { tradeDateIst: '2026-12-28', slot: '08:30', source: 'TV_LIVE', giftPrice: 25200, niftyPrevClose: 25000, nearBasisPts: 50, trueGapPts: 150, niftyOpen: 25160, nifty0930Close: 25120, niftyDayHigh: 25175, niftyDayLow: 24990, niftyClose: 25050 },
    { tradeDateIst: '2026-12-29', slot: '08:30', source: 'MANUAL', giftPrice: 25030, niftyPrevClose: 25000, nearBasisPts: 20, trueGapPts: 10, niftyOpen: 25020, nifty0930Close: 25040, niftyDayHigh: 25090, niftyDayLow: 25005, niftyClose: 25080 },
    { tradeDateIst: '2026-12-30', slot: '08:30', source: 'MODEL_EST', giftPrice: 24900, niftyPrevClose: 25000, nearBasisPts: 0, trueGapPts: -100, niftyOpen: 24910, nifty0930Close: 24880, niftyDayHigh: 24950, niftyDayLow: 24820, niftyClose: 24840 },
  ]);
  assert.equal(stats.sampleCount, 3);
  assert.equal(stats.byBucket.EXTREME.filledCount, 1);
  assert.equal(stats.byBucket.MODERATE.continuationCount, 1);
  assert.equal(stats.fadeRatePct, 33.3);
  assert.equal(stats.continuationRatePct, 66.7);
});

test('GLOBAL_WATCHLIST includes all 15 active US-listed Indian ADRs, direct equities & IT peers', () => {
  const adrs = GLOBAL_WATCHLIST.filter((w) => w.group === 'INDIA_ADR');
  assert.equal(adrs.filter((w) => w.listingType === 'ADR').length, 6);
  assert.equal(adrs.filter((w) => w.listingType === 'INDIA_DIRECT').length, 5);
  assert.equal(adrs.filter((w) => w.listingType === 'INDIA_PEER').length, 4);
  assert.equal(adrs.length, 15);
  for (const sym of ['HDB', 'IBN', 'INFY', 'WIT', 'RDY', 'SIFY', 'MMYT', 'RNW', 'YTRA', 'SSII', 'RDZN', 'CTSH', 'G', 'EXLS', 'FRSH']) {
    assert.ok(adrs.some((w) => w.symbol === sym), `Missing ${sym}`);
  }
  const parity = computeAdrInrParity(
    [
      { id: 'ADR_INFY', symbol: 'INFY', label: 'Infosys ADR', group: 'INDIA_ADR', indiaTicker: 'INFY', price: 11.84, changePct: -0.08, asOfIso: null, ok: true },
      { id: 'ADR_CTSH', symbol: 'CTSH', label: 'Cognizant Tech', group: 'INDIA_ADR', price: 61.02, changePct: -1.5, asOfIso: null, ok: true },
    ],
    0.2,
  );
  const divs = detectAdrPairDivergences(parity);
  assert.ok(divs.some((d) => d.pair === 'INFY vs CTSH' && d.flagged));
});
