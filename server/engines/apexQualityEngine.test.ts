import test from 'node:test';
import assert from 'node:assert/strict';
import { computeApexQualityScore, evaluateCrownJewel } from './apexQualityEngine.ts';
import { computePriorDailyFeatures } from '../services/apexDeskService.ts';

test('15m INTRADAY keeps ORB confluence as a hard A++ gate', () => {
  const withoutOrb = computeApexQualityScore({
    timeframe: '15m',
    side: 'LONG',
    stars: 6,
    convictionTier: 'DOUBLE_ALIGNED_PLUS',
    altronConfluence: false,
    rrgQuadrant: 'LEADING',
    entryTimeIst: '09:45',
    liveBreadthPct: 68,
    rvol: 2.2,
    vrpPct: 2,
  });
  assert.equal(withoutOrb.track, 'INTRADAY');
  assert.equal(withoutOrb.orbRequired, true);
  assert.notEqual(withoutOrb.grade, 'A++');

  const withOrb = computeApexQualityScore({
    timeframe: '15m',
    side: 'LONG',
    stars: 6,
    convictionTier: 'DOUBLE_ALIGNED_PLUS',
    altronConfluence: true,
    rrgQuadrant: 'LEADING',
    entryTimeIst: '09:45',
    liveBreadthPct: 68,
    rvol: 2.2,
    vrpPct: 2,
  });
  assert.equal(withOrb.grade, 'A++');
  assert.equal(withOrb.track, 'INTRADAY');
});

test('1h SWING reaches A++ without intraday ORB or morning entry time', () => {
  const res = computeApexQualityScore({
    timeframe: '1h',
    side: 'LONG',
    stars: 6,
    convictionTier: 'DOUBLE_ALIGNED_PLUS',
    altronConfluence: false,
    rrgQuadrant: 'LEADING',
    entryTimeIst: '14:15',
    dailyBreadthPct: 62,
    tfRvol: 1.9,
    dte: 12,
    vrpPct: 3,
  });
  assert.equal(res.track, 'SWING');
  assert.equal(res.orbRequired, false);
  assert.equal(res.grade, 'A++');
  assert.ok(res.score >= 75);

  const withOrbBonus = computeApexQualityScore({
    timeframe: '1h',
    side: 'LONG',
    stars: 6,
    convictionTier: 'DOUBLE_ALIGNED_PLUS',
    altronConfluence: true,
    rrgQuadrant: 'LEADING',
    entryTimeIst: '14:15',
    dailyBreadthPct: 62,
    tfRvol: 1.9,
    dte: 12,
    vrpPct: 3,
  });
  assert.ok(withOrbBonus.score >= res.score);
  assert.equal(withOrbBonus.grade, 'A++');
});

test('1d POSITIONAL reaches A++ without ORB, and blocks A++ on short DTE or bloated VRP', () => {
  const goodPos = computeApexQualityScore({
    timeframe: '1d',
    side: 'SHORT',
    stars: 6,
    convictionTier: 'ALIGNED',
    altronConfluence: false,
    rrgQuadrant: 'LAGGING',
    entryTimeIst: '15:15',
    dailyBreadthPct: 36,
    tfRvol: 1.5,
    dte: 18,
    vrpPct: 2,
  });
  assert.equal(goodPos.track, 'POSITIONAL');
  assert.equal(goodPos.orbRequired, false);
  assert.equal(goodPos.grade, 'A++');

  const shortDte = computeApexQualityScore({
    timeframe: '1d',
    side: 'SHORT',
    stars: 6,
    convictionTier: 'DOUBLE_ALIGNED_PLUS',
    altronConfluence: true,
    rrgQuadrant: 'LAGGING',
    dailyBreadthPct: 36,
    tfRvol: 2.0,
    dte: 5,
    vrpPct: 2,
  });
  assert.notEqual(shortDte.grade, 'A++');

  const bloatedVrp = computeApexQualityScore({
    timeframe: '1d',
    side: 'SHORT',
    stars: 6,
    convictionTier: 'DOUBLE_ALIGNED_PLUS',
    altronConfluence: true,
    rrgQuadrant: 'LAGGING',
    dailyBreadthPct: 36,
    tfRvol: 2.0,
    dte: 20,
    vrpPct: 16,
  });
  assert.notEqual(bloatedVrp.grade, 'A++');

  // Futures Mode (isFutures=true) stays neutral to short DTE & missing VRP so 1d A++ isn't falsely downgraded
  const futPos = computeApexQualityScore({
    timeframe: '1d',
    side: 'SHORT',
    stars: 6,
    convictionTier: 'ALIGNED',
    altronConfluence: false,
    rrgQuadrant: 'LAGGING',
    entryTimeIst: '15:15',
    dailyBreadthPct: 36,
    tfRvol: 1.5,
    dte: 4,
    vrpPct: null,
    isFutures: true,
  });
  assert.equal(futPos.grade, 'A++');
});

test('Quality Rubric v2 enforces climax RVOL guard, tighter VRP<8%, and Futures basis/OI scoring without changing v1', () => {
  // v1 still gives VRP=10% A++ on 15m; v2 blocks VRP=10% from A++
  const optV1 = computeApexQualityScore({
    timeframe: '15m',
    side: 'SHORT',
    stars: 6,
    convictionTier: 'DOUBLE_ALIGNED_PLUS',
    altronConfluence: true,
    rrgQuadrant: 'LAGGING',
    entryTimeIst: '09:45',
    liveBreadthPct: 35,
    rvol: 2.0,
    vrpPct: 10,
  });
  const optV2 = computeApexQualityScore({
    timeframe: '15m',
    side: 'SHORT',
    stars: 6,
    convictionTier: 'DOUBLE_ALIGNED_PLUS',
    altronConfluence: true,
    rrgQuadrant: 'LAGGING',
    entryTimeIst: '09:45',
    liveBreadthPct: 35,
    rvol: 2.0,
    vrpPct: 10,
    rubricVersion: 'v2',
  });
  assert.equal(optV1.grade, 'A++');
  assert.notEqual(optV2.grade, 'A++');

  // v2 penalizes climax RVOL >= 3.5x instead of rewarding +20
  const calmVol = computeApexQualityScore({
    timeframe: '1h',
    side: 'SHORT',
    stars: 6,
    convictionTier: 'ALIGNED',
    altronConfluence: false,
    rrgQuadrant: 'LAGGING',
    entryTimeIst: '11:15',
    dailyBreadthPct: 38,
    tfRvol: 2.0,
    vrpPct: -2,
    rubricVersion: 'v2',
  });
  const climaxVol = computeApexQualityScore({
    timeframe: '1h',
    side: 'SHORT',
    stars: 6,
    convictionTier: 'ALIGNED',
    altronConfluence: false,
    rrgQuadrant: 'LAGGING',
    entryTimeIst: '11:15',
    dailyBreadthPct: 38,
    tfRvol: 4.5,
    vrpPct: -2,
    rubricVersion: 'v2',
  });
  assert.ok(climaxVol.score < calmVol.score);
  assert.ok(climaxVol.failedGates.some((g) => g.includes('Climax')));

  // v2 rewards tight Futures carry + aligned OI, penalizes stretched basis + opposing OI
  const futGood = computeApexQualityScore({
    timeframe: '1h',
    side: 'SHORT',
    stars: 6,
    convictionTier: 'ALIGNED',
    altronConfluence: false,
    rrgQuadrant: 'LAGGING',
    dailyBreadthPct: 38,
    tfRvol: 1.5,
    isFutures: true,
    rubricVersion: 'v2',
    basisPct: 0.12,
    oiBuildup: 'LONG_UNWINDING',
  });
  const futBad = computeApexQualityScore({
    timeframe: '1h',
    side: 'SHORT',
    stars: 6,
    convictionTier: 'ALIGNED',
    altronConfluence: false,
    rrgQuadrant: 'LAGGING',
    dailyBreadthPct: 38,
    tfRvol: 1.5,
    isFutures: true,
    rubricVersion: 'v2',
    basisPct: 0.95,
    oiBuildup: 'LONG_BUILDUP',
  });
  assert.ok(futGood.score > futBad.score + 20);
  assert.equal(futGood.grade, 'A++');
  assert.notEqual(futBad.grade, 'A++');
});

test('evaluateCrownJewel enforces Options BALANCED and ULTRA_STRICT zero-lookahead gates', () => {
  const basePass = evaluateCrownJewel({
    grade: 'A+',
    side: 'LONG',
    orbConfluence: true,
    isFutures: false,
    vrpPct: -2.5,
    rvol: 1.8,
    extFromEma20Atr: 0.9,
    stage: 'STAGE_2',
    intraOiBuildup: 'LONG_BUILDUP',
    prior3dOiChgPct: 0.5,
  });
  assert.equal(basePass.isCrownJewel, true);
  assert.equal(basePass.isCrownJewelUltra, true);

  // Opposing fresh intra Futures OI buildup blocks both BALANCED and ULTRA
  const oppOi = evaluateCrownJewel({
    grade: 'A++',
    side: 'LONG',
    orbConfluence: true,
    isFutures: false,
    vrpPct: -3,
    rvol: 1.5,
    extFromEma20Atr: 0.4,
    stage: 'STAGE_2',
    intraOiBuildup: 'SHORT_BUILDUP',
    prior3dOiChgPct: 0,
  });
  assert.equal(oppOi.isCrownJewel, false);
  assert.equal(oppOi.isCrownJewelUltra, false);

  // Opposing Weinstein Stage (SHORT in STAGE_2) blocks ULTRA while passing BALANCED if <2 ATR
  const oppStageShort = evaluateCrownJewel({
    grade: 'A+',
    side: 'SHORT',
    orbConfluence: true,
    isFutures: false,
    vrpPct: -1,
    rvol: 1.4,
    extFromEma20Atr: 1.1,
    stage: 'STAGE_2',
    intraOiBuildup: 'LONG_UNWINDING',
    prior3dOiChgPct: 0.2,
  });
  assert.equal(oppStageShort.isCrownJewel, true);
  assert.equal(oppStageShort.isCrownJewelUltra, false);

  // Overcrowded prior-3d OI (> +2%) blocks ULTRA
  const crowded = evaluateCrownJewel({
    grade: 'A+',
    side: 'SHORT',
    orbConfluence: true,
    isFutures: false,
    vrpPct: -2,
    rvol: 1.6,
    extFromEma20Atr: 0.5,
    stage: 'STAGE_4',
    intraOiBuildup: 'SHORT_BUILDUP',
    prior3dOiChgPct: 4.5,
  });
  assert.equal(crowded.isCrownJewel, true);
  assert.equal(crowded.isCrownJewelUltra, false);
});

test('evaluateCrownJewel enforces Futures BALANCED (Stage OK + 3d OI<=2%) and ULTRA (Stage-Aligned + 3b squeeze)', () => {
  const futBalOnly = evaluateCrownJewel({
    grade: 'A+',
    side: 'SHORT',
    orbConfluence: true,
    isFutures: true,
    rvol: 1.6,
    stage: 'STAGE_1',
    prior3dOiChgPct: 0.5,
    intraOiChg3bPct: -0.2,
  });
  assert.equal(futBalOnly.isCrownJewel, true);
  assert.equal(futBalOnly.isCrownJewelUltra, false);

  const futSqueeze = evaluateCrownJewel({
    grade: 'A+',
    side: 'SHORT',
    orbConfluence: true,
    isFutures: true,
    rvol: 1.6,
    stage: 'STAGE_4',
    prior3dOiChgPct: 3.1,
    intraOiChg3bPct: -1.6,
  });
  assert.equal(futSqueeze.isCrownJewel, false);
  assert.equal(futSqueeze.isCrownJewelUltra, true);
});

test('computePriorDailyFeatures has strictly zero lookahead for day i', () => {
  const makeBars = (lastDayHigh: number, lastDayLow: number, lastDayClose: number) => {
    const out = [];
    for (let i = 0; i < 185; i++) {
      const c = 100 + i * 0.5;
      const d = new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10);
      out.push(
        i === 184
          ? { date: d, high: lastDayHigh, low: lastDayLow, close: lastDayClose }
          : { date: d, high: c + 2, low: c - 2, close: c }
      );
    }
    return out;
  };
  const a = computePriorDailyFeatures(makeBars(200, 190, 192));
  const b = computePriorDailyFeatures(makeBars(500, 50, 480));
  const lastDate = new Date(Date.UTC(2026, 0, 1 + 184)).toISOString().slice(0, 10);
  assert.deepEqual(a.get(lastDate), b.get(lastDate));
  assert.equal(a.get(lastDate)?.stage, 'STAGE_2');
});
