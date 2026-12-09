import test from 'node:test';
import assert from 'node:assert/strict';
import type { HierarchyBucketRanking } from '../types/market';
import {
  buildIntradayRrgFramesFromAlignedSeries,
  classifyRrgQuadrant,
  formatRrgFrameDateLong,
  formatRrgFrameDateTick,
  formatRrgTrailPointLabel,
  isIntradayRrgTimeframe,
  validateRrgPlaybackTimeframe,
} from './rrgPlaybackUtils';

function makeMockBucket(name: string, idx: number): HierarchyBucketRanking {
  return {
    id: `sector:${name}`,
    level: 'sector',
    name,
    parentLabel: 'Macro',
    rank: idx + 1,
    compositeScore: 60,
    relativeStrengthScore: 60,
    breadthScore: 60,
    earningsGrowthScore: 60,
    change1dPct: 0.5,
    change1mPct: 2.0,
    change3mPct: 4.0,
    relativeReturn1mPct: 1.0,
    breadth50Pct: 60,
    breadth200Pct: 65,
    breadthPct: 62,
    avgPe: 22,
    avgEpsGrowthPct: 14,
    rsRatio: 100,
    rsMomentum: 100,
    quadrant: 'LEADING',
    stockCount: 10,
    leaderTicker: `${name.slice(0, 4).toUpperCase()}`,
    constituentTickers: [],
    vgm: {
      vScore: 60,
      gScore: 60,
      mScore: 60,
      compositeVgm: 60,
      vGrade: 'B',
      gGrade: 'B',
      mGrade: 'B',
      vgmGrade: 'B',
      validVCount: 1,
      validGCount: 1,
      validMCount: 1,
    },
  };
}

test('validateRrgPlaybackTimeframe and isIntradayRrgTimeframe handle intraday & daily modes', () => {
  assert.equal(validateRrgPlaybackTimeframe('INTRA_5M'), 'INTRA_5M');
  assert.equal(validateRrgPlaybackTimeframe('INTRA_15M'), 'INTRA_15M');
  assert.equal(validateRrgPlaybackTimeframe('INTRA_1H'), 'INTRA_1H');
  assert.equal(validateRrgPlaybackTimeframe('1M'), '1M');
  assert.equal(validateRrgPlaybackTimeframe('1Q'), '1Q');
  assert.equal(validateRrgPlaybackTimeframe('1Y'), '1Y');
  assert.equal(validateRrgPlaybackTimeframe('UNKNOWN'), '1M');

  assert.equal(isIntradayRrgTimeframe('INTRA_5M'), true);
  assert.equal(isIntradayRrgTimeframe('INTRA_15M'), true);
  assert.equal(isIntradayRrgTimeframe('INTRA_1H'), true);
  assert.equal(isIntradayRrgTimeframe('1M'), false);
  assert.equal(isIntradayRrgTimeframe('LIVE'), false);
});

test('date & timestamp formatting renders clean IST intraday and daily labels', () => {
  assert.equal(formatRrgFrameDateLong('2026-12-08 10:15'), '08 Dec · 10:15 IST');
  assert.equal(formatRrgFrameDateTick('2026-12-08 10:15', 'INTRA_5M'), '10:15');
  assert.equal(formatRrgFrameDateTick('2026-12-08 10:15', 'INTRA_15M'), '08 Dec 10:15');
  assert.equal(formatRrgTrailPointLabel('2026-12-08 10:15'), '10:15');

  const dailyLong = formatRrgFrameDateLong('2026-12-08');
  assert.ok(dailyLong.includes('08') && dailyLong.includes('Dec') && dailyLong.includes('2026'));
  assert.equal(formatRrgFrameDateTick('2026-12-08', '1Y').includes('26'), true);
});

test('classifyRrgQuadrant maps all 4 JdK quadrants accurately', () => {
  assert.equal(classifyRrgQuadrant(101.2, 100.8), 'LEADING');
  assert.equal(classifyRrgQuadrant(101.2, 99.4), 'WEAKENING');
  assert.equal(classifyRrgQuadrant(98.5, 99.1), 'LAGGING');
  assert.equal(classifyRrgQuadrant(98.5, 100.7), 'IMPROVING');
});

test('buildIntradayRrgFramesFromAlignedSeries separates rising vs lagging sectors and keeps valid trails', () => {
  const timestamps: string[] = [];
  const benchCloses: number[] = [];
  const leaderCloses: number[] = [];
  const laggardCloses: number[] = [];

  // Build 2 IST sessions: 20 bars on Dec 07, 20 bars on Dec 08
  for (let i = 0; i < 40; i++) {
    const day = i < 20 ? '2026-12-07' : '2026-12-08';
    const barInDay = i % 20;
    const totalMins = 9 * 60 + 15 + barInDay * 15;
    const hh = String(Math.floor(totalMins / 60)).padStart(2, '0');
    const mm = String(totalMins % 60).padStart(2, '0');
    timestamps.push(`${day} ${hh}:${mm}`);

    benchCloses.push(24000 + i * 2);
    leaderCloses.push(1000 + i * 4.5); // Steadily outperforming ^NSEI
    laggardCloses.push(1000 - i * 3.5); // Steadily underperforming ^NSEI
  }

  const frames = buildIntradayRrgFramesFromAlignedSeries({
    timestamps,
    benchCloses,
    alignedSymbolCloses: new Map([
      ['LEAD.NS', leaderCloses],
      ['LAG.NS', laggardCloses],
    ]),
    liveBuckets: [makeMockBucket('Information Technology', 0), makeMockBucket('Metals & Mining', 1)],
    sectorSymbolsMap: new Map([
      ['Information Technology', ['LEAD.NS']],
      ['Metals & Mining', ['LAG.NS']],
    ]),
    config: {
      shortLookbackBars: 6,
      longLookbackBars: 18,
      ratioScale: 2.0,
      momScale: 1.6,
      slopeWeight: 6.5,
      trailPoints: 5,
      maxOutputFrames: 30,
      preferLatestSessionIfAtLeast: 18,
    },
  });

  // Latest session had 20 bars (>= 18), so only Dec 08 session bars should be returned as playable frames
  assert.equal(frames.length, 20);
  assert.equal(frames[0].date, '2026-12-08 09:15');
  assert.equal(frames[frames.length - 1].date, '2026-12-08 14:00');
  assert.equal(frames[0].source, 'INTRADAY_YAHOO_NSE');

  const finalFrame = frames[frames.length - 1];
  const itSec = finalFrame.sectors.find((s) => s.name === 'Information Technology')!;
  const metalSec = finalFrame.sectors.find((s) => s.name === 'Metals & Mining')!;

  assert.ok(itSec.rsRatio > 100, `Expected leader RS-Ratio > 100, got ${itSec.rsRatio}`);
  assert.ok(itSec.rsMomentum >= 100, `Expected leader RS-Momentum >= 100, got ${itSec.rsMomentum}`);
  assert.equal(itSec.quadrant, 'LEADING');

  assert.ok(metalSec.rsRatio < 100, `Expected laggard RS-Ratio < 100, got ${metalSec.rsRatio}`);
  assert.equal(metalSec.quadrant, 'LAGGING');

  assert.equal(itSec.trail.length, 5);
  assert.equal(metalSec.trail.length, 5);
  assert.equal(itSec.trail[4].date, '2026-12-08 14:00');
  assert.equal(finalFrame.sectors[0].rank, 1);
  assert.equal(finalFrame.sectors[1].rank, 2);
});
