import {
  computeWeightedVgmScore,
  createDefaultVgmFilterState,
  extractStockVgmFactors,
  matchesVgmFilters,
} from '../../server/engines/vgmEngine';
import type {
  InstitutionalDeal,
  MomentumHorizonId,
  Reg30Disclosure,
  SavedCustomScreen,
  StockMfOwnership,
  StockRecord,
  StockStreakInfo,
  WatchlistDailySnapshot,
  WatchlistDiffEvent,
  WatchlistListSnapshot,
  WatchlistSnapshotMember,
} from '../types/market';
import { isNifty50Ticker, isNiftyFnoTicker } from '../data/nseUniverses';
import { computeSectorRankings } from './analytics';
import { applyClientNlPills } from './nlScreenerClient';
import { getDisplaySector } from './stockDisplay';
import {
  buildPlaybookContext,
  evaluateStrategyPlaybook,
  PLAYBOOK_BY_ID,
  STRATEGY_PLAYBOOKS,
} from './strategyPlaybooks';

export interface BackfillDatePointClient {
  cmp: number;
  change1dPct: number;
  change1mPct: number;
  change3mPct: number;
  above200Dma: boolean;
  above50Dma: boolean;
  pctFrom52wHigh: number;
}

export function getIstDateKey(date: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

function toSnapshotMember(
  s: StockRecord,
  horizon: MomentumHorizonId = 'canonical'
): WatchlistSnapshotMember {
  const f = extractStockVgmFactors(s, horizon);
  return {
    ticker: s.ticker.toUpperCase(),
    cmp: Number((s.cmp || 0).toFixed(2)),
    v: f.vScore !== null ? Number(f.vScore.toFixed(1)) : null,
    g: f.gScore !== null ? Number(f.gScore.toFixed(1)) : null,
    m: f.mScore !== null ? Number(f.mScore.toFixed(1)) : null,
    compVgm: f.compositeVgm !== null ? Number(f.compositeVgm.toFixed(1)) : null,
    delivPct: Number((s.deliveryPct || 0).toFixed(1)),
    above200: Boolean(s.above200Dma),
  };
}

export function evaluateSavedScreenStocks(
  screen: SavedCustomScreen,
  stocks: StockRecord[]
): StockRecord[] {
  const vgmState = screen.vgmFilterState ?? createDefaultVgmFilterState();
  let list = applyClientNlPills(stocks, screen.pills ?? []);
  list = list.filter((s) => {
    if (screen.universeFilter === 'NIFTY50' && !isNifty50Ticker(s.ticker)) return false;
    if (screen.universeFilter === 'FNO' && !isNiftyFnoTicker(s.ticker)) return false;
    const scores = extractStockVgmFactors(s);
    const weighted = computeWeightedVgmScore(scores, vgmState.weights);
    if (!matchesVgmFilters(scores, weighted, vgmState)) return false;
    if (screen.vMinusMMin !== null && screen.vMinusMMin !== undefined) {
      if (scores.vScore === null || scores.mScore === null || scores.vScore - scores.mScore < screen.vMinusMMin) {
        return false;
      }
    }
    return true;
  });
  list.sort((a, b) => {
    const wa = computeWeightedVgmScore(extractStockVgmFactors(a), vgmState.weights) ?? a.vgmScore;
    const wb = computeWeightedVgmScore(extractStockVgmFactors(b), vgmState.weights) ?? b.vgmScore;
    return wb - wa;
  });
  return list.slice(0, 45);
}

export function buildLiveWatchlistSnapshot(params: {
  stocks: StockRecord[];
  stockMfOwnership: Record<string, StockMfOwnership>;
  deals: InstitutionalDeal[];
  disclosures: Reg30Disclosure[];
  savedScreens: SavedCustomScreen[];
  dateKey?: string;
  source?: 'LIVE_VGM' | 'PRICE_TECH_BACKFILL';
}): WatchlistDailySnapshot {
  const {
    stocks,
    stockMfOwnership,
    deals,
    disclosures,
    savedScreens,
    dateKey = getIstDateKey(),
    source = 'LIVE_VGM',
  } = params;

  const sectorQuadrantMap = new Map(
    computeSectorRankings(stocks).map((r) => [r.sector, r.quadrant])
  );
  const ctx = buildPlaybookContext({
    stockMfOwnership,
    sectorQuadrantMap,
    deals,
    disclosures,
  });

  const lists: Record<string, WatchlistListSnapshot> = {};

  for (const pb of STRATEGY_PLAYBOOKS) {
    const pbHorizon = pb.momentumHorizon ?? 'canonical';
    const allMatched = evaluateStrategyPlaybook(pb, stocks, ctx, { fnoOnly: false, limit: 40 });
    lists[pb.id] = {
      listId: pb.id,
      listName: pb.shortName,
      kind: 'PLAYBOOK_ALL',
      fnoOnly: false,
      members: allMatched.map((s) => toSnapshotMember(s, pbHorizon)),
    };

    const fnoId = `${pb.id}__fno`;
    const fnoMatched = evaluateStrategyPlaybook(pb, stocks, ctx, { fnoOnly: true, limit: 40 });
    lists[fnoId] = {
      listId: fnoId,
      listName: `${pb.shortName} (F&O)`,
      kind: 'PLAYBOOK_FNO',
      fnoOnly: true,
      members: fnoMatched.map((s) => toSnapshotMember(s, pbHorizon)),
    };
  }

  for (const scr of savedScreens.slice(0, 20)) {
    const listId = `screen:${scr.id}`;
    const scrHorizon = scr.vgmFilterState?.momentumHorizon ?? 'canonical';
    const matched = evaluateSavedScreenStocks(scr, stocks);
    lists[listId] = {
      listId,
      listName: scr.name,
      kind: 'SAVED_SCREEN',
      fnoOnly: scr.universeFilter === 'FNO',
      members: matched.map((s) => toSnapshotMember(s, scrHorizon)),
    };
  }

  return {
    date: dateKey,
    capturedAtIso: new Date().toISOString(),
    source,
    lists,
  };
}

/**
 * Reconstructs historical daily snapshots (T-5 .. T-1) from live daily OHLCV closes & DMAs
 * by recomputing cross-sectional Momentum score percentile per trading date while holding
 * quarterly Valuation (V) and Growth (G) fundamentals constant.
 */
export function buildBackfillSnapshots(params: {
  stocks: StockRecord[];
  stockMfOwnership: Record<string, StockMfOwnership>;
  deals: InstitutionalDeal[];
  disclosures: Reg30Disclosure[];
  savedScreens: SavedCustomScreen[];
  dates: string[];
  byTicker: Record<string, Record<string, BackfillDatePointClient>>;
}): WatchlistDailySnapshot[] {
  const { stocks, stockMfOwnership, deals, disclosures, savedScreens, dates, byTicker } = params;
  const snapshots: WatchlistDailySnapshot[] = [];

  for (const dateKey of dates) {
    // 1. Score raw momentum composite for every stock with historical bar data on `dateKey`
    const momRawList: Array<{ ticker: string; rawMom: number }> = [];
    for (const s of stocks) {
      const pt = byTicker[s.ticker.toUpperCase()]?.[dateKey];
      const ret1m = pt ? pt.change1mPct : s.change1mPct;
      const ret3m = pt ? pt.change3mPct : s.change3mPct;
      const above200 = pt ? pt.above200Dma : s.above200Dma;
      const proxScore = pt ? Math.max(-20, 15 - pt.pctFrom52wHigh) : 0;
      const rawMom = ret3m * 0.45 + ret1m * 0.35 + (above200 ? 12 : -8) + proxScore * 0.4;
      momRawList.push({ ticker: s.ticker.toUpperCase(), rawMom });
    }
    momRawList.sort((a, b) => a.rawMom - b.rawMom);
    const mPctByTicker = new Map<string, number>();
    const total = Math.max(1, momRawList.length - 1);
    momRawList.forEach((item, idx) => {
      mPctByTicker.set(item.ticker, Number(((idx / total) * 100).toFixed(1)));
    });

    const datedStocks: StockRecord[] = stocks.map((s) => {
      const u = s.ticker.toUpperCase();
      const pt = byTicker[u]?.[dateKey];
      const mScore = mPctByTicker.get(u) ?? s.vgmBreakdown?.momentumPercentile ?? 50;
      const f = extractStockVgmFactors(s);
      const vScore = f.vScore ?? s.vgmBreakdown?.valuePercentile ?? 50;
      const gScore = f.gScore ?? s.vgmBreakdown?.growthPercentile ?? 50;
      const comp = Number(((vScore + gScore + mScore) / 3).toFixed(1));
      const mGrade: StockRecord['mGrade'] =
        mScore >= 80 ? 'A' : mScore >= 65 ? 'B' : mScore >= 45 ? 'C' : mScore >= 25 ? 'D' : 'F';
      const vgmGrade: StockRecord['vgmGrade'] =
        comp >= 80 ? 'A' : comp >= 65 ? 'B' : comp >= 45 ? 'C' : comp >= 25 ? 'D' : 'F';

      return {
        ...s,
        cmp: pt ? pt.cmp : s.cmp,
        change1dPct: pt ? pt.change1dPct : s.change1dPct,
        change1mPct: pt ? pt.change1mPct : s.change1mPct,
        change3mPct: pt ? pt.change3mPct : s.change3mPct,
        above200Dma: pt ? pt.above200Dma : s.above200Dma,
        above50Dma: pt ? pt.above50Dma : s.above50Dma,
        vgmScore: comp,
        vgmGrade,
        mGrade,
        vgmBreakdown: s.vgmBreakdown
          ? {
              ...s.vgmBreakdown,
              momentumPercentile: mScore,
              rawWeightedScore: comp,
              compositeScore: comp,
              mGrade,
              vgmGrade,
            }
          : {
              valuePercentile: vScore,
              growthPercentile: gScore,
              momentumPercentile: mScore,
              rawWeightedScore: comp,
              compositeScore: comp,
              vGrade: s.vGrade,
              gGrade: s.gGrade,
              mGrade,
              vgmGrade,
              sectorPeerCount: 0,
              valueMetrics: [],
              growthMetrics: [],
              momentumMetrics: [],
            },
      };
    });

    snapshots.push(
      buildLiveWatchlistSnapshot({
        stocks: datedStocks,
        stockMfOwnership,
        deals,
        disclosures,
        savedScreens,
        dateKey,
        source: 'PRICE_TECH_BACKFILL',
      })
    );
  }

  return snapshots;
}

const UPPER_CAP_GRADUATION_CHECK: Record<
  string,
  (curr: WatchlistSnapshotMember) => string | null
> = {
  __smart_vgm_early_ignition: (c) =>
    c.m !== null && c.m >= 90 ? `Graduated! M surged to ${c.m.toFixed(1)} (≥90 cap)` : null,
  __smart_vgm_coiled_spring: (c) =>
    c.m !== null && c.m >= 60 ? `Ignited! M crossed ${c.m.toFixed(1)} (≥60 cap)` : null,
  __smart_stealth_amfi: (c) =>
    c.m !== null && c.m > 78 ? `Graduated! M broke out to ${c.m.toFixed(1)} (>78 cap)` : null,
  __smart_rrg_laggard_catchup: (c) =>
    c.m !== null && c.m >= 80 ? `Graduated! M surged to ${c.m.toFixed(1)} (≥80 cap)` : null,
  __smart_quality_pullback: (c) =>
    c.m !== null && c.m > 80 ? `Recovered! M rallied past ${c.m.toFixed(1)} (>80)` : null,
  __smart_vcp_hi_deliv: (c) =>
    c.m !== null && c.m >= 90 ? `Graduated! M surged to ${c.m.toFixed(1)} (≥90 cap)` : null,
  __smart_pead_catalyst: (c) =>
    c.m !== null && c.m >= 88 ? `Graduated! M surged to ${c.m.toFixed(1)} (≥88 cap)` : null,
};

const PIPELINE_LADDER: Array<{ from: string; to: string; label: string }> = [
  {
    from: '__smart_vgm_coiled_spring',
    to: '__smart_vgm_early_ignition',
    label: 'Coiled Spring → Early VGM Ignition',
  },
  {
    from: '__smart_vgm_early_ignition',
    to: '__smart_grade_a',
    label: 'Early VGM Ignition → VGM Grade A Leaders',
  },
  {
    from: '__smart_vgm_early_ignition',
    to: '__smart_hi_deliv_breakout',
    label: 'Early VGM Ignition → High-Delivery Breakouts',
  },
  {
    from: '__smart_deep_value_turnaround',
    to: '__smart_vgm_coiled_spring',
    label: 'Deep Value Turnaround → Coiled Spring',
  },
  {
    from: '__smart_stealth_amfi',
    to: '__smart_vgm_early_ignition',
    label: 'Stealth Inst. Buying → Early VGM Ignition',
  },
  // Bearish / Short breakdown escalation pipelines
  {
    from: '__smart_crowded_exhaustion',
    to: '__smart_bear_swing_rvol_breakdown',
    label: 'Crowded Exhaustion → Swing High-RVol Breakdown',
  },
  {
    from: '__smart_bear_dead_cat_bounce',
    to: '__smart_bear_swing_rvol_breakdown',
    label: 'Dead-Cat Fade → Swing High-RVol Breakdown',
  },
  {
    from: '__smart_bear_rrg_lagging_fade',
    to: '__smart_bear_stage4_breakdown',
    label: 'RRG Lagging Fade → Stage-4 Structural Breakdown',
  },
  {
    from: '__smart_bear_inst_distribution',
    to: '__smart_bear_stage4_breakdown',
    label: 'Inst. Distribution → Stage-4 Structural Breakdown',
  },
];

function diagnoseDropReason(
  baseListId: string,
  prev: WatchlistSnapshotMember,
  curr: WatchlistSnapshotMember | undefined
): string {
  if (!curr) return 'Filter condition no longer met';
  const pb = PLAYBOOK_BY_ID.get(baseListId);
  const isBearish = pb?.direction === 'BEARISH';
  const reasons: string[] = [];

  if (isBearish) {
    if (prev.m !== null && curr.m !== null && curr.m > prev.m + 1) {
      reasons.push(`M recovered ${prev.m.toFixed(1)} → ${curr.m.toFixed(1)} (short faded)`);
    }
    if (!prev.above200 && curr.above200) {
      reasons.push('Reclaimed 200-DMA');
    }
    if (reasons.length === 0) {
      if (curr.m !== null && prev.m !== null && curr.m !== prev.m) {
        reasons.push(`M shifted ${prev.m.toFixed(1)} → ${curr.m.toFixed(1)}`);
      } else {
        reasons.push('Short criteria no longer met');
      }
    }
    return reasons.slice(0, 2).join(' · ');
  }

  if (prev.m !== null && curr.m !== null && Math.abs(curr.m - prev.m) >= 1) {
    if (curr.m < prev.m) {
      reasons.push(`M fell ${prev.m.toFixed(1)} → ${curr.m.toFixed(1)}`);
    } else if (pb?.vgmRangePatch?.mRange?.max && curr.m > pb.vgmRangePatch.mRange.max) {
      reasons.push(`M crossed ${curr.m.toFixed(1)}`);
    }
  }
  if (prev.v !== null && curr.v !== null && curr.v < 60 && prev.v >= 60) {
    reasons.push(`V fell ${prev.v.toFixed(1)} → ${curr.v.toFixed(1)} (<60)`);
  }
  if (prev.g !== null && curr.g !== null && curr.g < 60 && prev.g >= 60) {
    reasons.push(`G fell ${prev.g.toFixed(1)} → ${curr.g.toFixed(1)} (<60)`);
  }
  if (prev.above200 && !curr.above200) {
    reasons.push('Closed < 200-DMA');
  }
  if (prev.delivPct >= 48 && curr.delivPct < 48) {
    reasons.push(`Deliv fell ${curr.delivPct.toFixed(1)}%`);
  }
  if (reasons.length === 0) {
    if (curr.m !== null && prev.m !== null && curr.m !== prev.m) {
      reasons.push(`M shifted ${prev.m.toFixed(1)} → ${curr.m.toFixed(1)}`);
    } else {
      reasons.push('Ranked outside list rules');
    }
  }
  return reasons.slice(0, 2).join(' · ');
}

function diagnoseEntryReason(curr: WatchlistSnapshotMember, prev?: WatchlistSnapshotMember): string {
  const parts: string[] = [];
  if (curr.m !== null) {
    if (prev?.m !== null && prev?.m !== undefined) {
      parts.push(`M ${prev.m.toFixed(1)} → ${curr.m.toFixed(1)}`);
    } else {
      parts.push(`M ${curr.m.toFixed(1)}`);
    }
  }
  if (curr.v !== null && curr.g !== null) {
    parts.push(`V ${curr.v.toFixed(0)} · G ${curr.g.toFixed(0)}`);
  }
  if (curr.delivPct >= 50) parts.push(`Del ${curr.delivPct.toFixed(0)}%`);
  return parts.join(' · ') || 'Qualified today';
}

export function computeWatchlistDiffs(params: {
  snapshots: WatchlistDailySnapshot[];
  currentStocks: StockRecord[];
  fromDate?: string;
  toDate?: string;
}): WatchlistDiffEvent[] {
  const { snapshots, currentStocks, fromDate, toDate } = params;
  const sorted = [...snapshots].sort((a, b) => a.date.localeCompare(b.date));
  if (sorted.length < 2) return [];

  const stockByTicker = new Map<string, StockRecord>();
  const liveByTicker = new Map<string, WatchlistSnapshotMember>();
  const sectorByTicker = new Map<string, string>();
  for (const s of currentStocks) {
    const u = s.ticker.toUpperCase();
    stockByTicker.set(u, s);
    liveByTicker.set(u, toSnapshotMember(s));
    sectorByTicker.set(u, getDisplaySector(s));
  }

  // Build snapshot pairs: either explicit (fromDate -> toDate) or all consecutive adjacent pairs
  const pairs: Array<{ prev: WatchlistDailySnapshot; curr: WatchlistDailySnapshot; idx: number }> = [];
  if (fromDate && toDate && fromDate < toDate) {
    const prev = sorted.find((s) => s.date === fromDate);
    const curr = sorted.find((s) => s.date === toDate);
    if (prev && curr) pairs.push({ prev, curr, idx: sorted.indexOf(curr) });
  } else {
    for (let i = 1; i < sorted.length; i++) {
      pairs.push({ prev: sorted[i - 1], curr: sorted[i], idx: i });
    }
  }

  const events: WatchlistDiffEvent[] = [];

  for (const { prev, curr, idx } of pairs) {
    const allListIds = new Set([...Object.keys(prev.lists), ...Object.keys(curr.lists)]);

    // Build quick lookup of what tickers entered/exited each list in this transition for PROMOTED detection
    const exitedFromList = new Map<string, Set<string>>();
    const enteredIntoList = new Map<string, Set<string>>();

    for (const listId of allListIds) {
      const pList = prev.lists[listId];
      const cList = curr.lists[listId];
      const pSet = new Set((pList?.members ?? []).map((m) => m.ticker));
      const cSet = new Set((cList?.members ?? []).map((m) => m.ticker));
      const exits = new Set<string>();
      const entries = new Set<string>();
      for (const t of pSet) if (!cSet.has(t)) exits.add(t);
      for (const t of cSet) if (!pSet.has(t)) entries.add(t);
      exitedFromList.set(listId, exits);
      enteredIntoList.set(listId, entries);
    }

    // Track cross-playbook promotions on this day
    const promoMatchByTargetKey = new Map<string, { fromListId: string; fromListName: string; label: string }>();
    for (const step of PIPELINE_LADDER) {
      for (const suffix of ['', '__fno'] as const) {
        const fromId = `${step.from}${suffix}`;
        const toId = `${step.to}${suffix}`;
        const exits = exitedFromList.get(fromId);
        const entries = enteredIntoList.get(toId);
        if (!exits || !entries) continue;
        for (const sym of entries) {
          if (exits.has(sym)) {
            promoMatchByTargetKey.set(`${toId}:${sym}`, {
              fromListId: fromId,
              fromListName: prev.lists[fromId]?.listName ?? step.from,
              label: step.label,
            });
          }
        }
      }
    }

    for (const listId of allListIds) {
      const pList = prev.lists[listId];
      const cList = curr.lists[listId];
      const refMeta = cList ?? pList;
      if (!refMeta) continue;

      const baseId = listId.replace(/__fno$/, '');
      const pMembers = new Map((pList?.members ?? []).map((m) => [m.ticker, m]));
      const cMembers = new Map((cList?.members ?? []).map((m) => [m.ticker, m]));

      // Entries (NEW_IN or PROMOTED)
      for (const [sym, cMem] of cMembers.entries()) {
        if (pMembers.has(sym)) continue;
        const liveMem = liveByTicker.get(sym);
        const currentCmp = liveMem?.cmp ?? cMem.cmp;
        const postRet = cMem.cmp > 0 ? ((currentCmp - cMem.cmp) / cMem.cmp) * 100 : 0;

        // Check prior snapshots before `prev` to detect Re-entry vs 1st Time
        let lastSeenIdx = -1;
        for (let k = idx - 2; k >= 0; k--) {
          const histMembers = sorted[k]?.lists?.[listId]?.members ?? [];
          if (histMembers.some((hm) => hm.ticker === sym)) {
            lastSeenIdx = k;
            break;
          }
        }
        const isReentry = lastSeenIdx >= 0;
        const reentryGapDays = isReentry ? idx - 1 - lastSeenIdx : undefined;
        const promo = promoMatchByTargetKey.get(`${listId}:${sym}`);

        events.push({
          id: `${curr.date}__${listId}__${sym}__${promo ? 'PROMOTED' : 'NEW_IN'}`,
          date: curr.date,
          prevDate: prev.date,
          source: curr.source,
          listId,
          listName: refMeta.listName,
          kind: refMeta.kind,
          fnoOnly: refMeta.fnoOnly,
          ticker: sym,
          sector: sectorByTicker.get(sym) ?? 'NSE',
          eventType: promo ? 'PROMOTED' : 'NEW_IN',
          fromListId: promo?.fromListId,
          fromListName: promo?.fromListName,
          entryCmp: cMem.cmp,
          currentCmp,
          postEventReturnPct: Number(postRet.toFixed(2)),
          currMember: cMem,
          reason: promo
            ? `Promoted (${promo.label}) · ${diagnoseEntryReason(cMem)}`
            : diagnoseEntryReason(cMem),
          isReentry,
          reentryGapDays,
        });
      }

      // Exits (GRADUATED or DROPPED)
      for (const [sym, pMem] of pMembers.entries()) {
        if (cMembers.has(sym)) continue;
        const liveStock = stockByTicker.get(sym);
        const pbHorizon = PLAYBOOK_BY_ID.get(baseId)?.momentumHorizon ?? 'canonical';
        const liveMem = liveStock ? toSnapshotMember(liveStock, pbHorizon) : liveByTicker.get(sym);
        // Find metrics of `sym` in another snapshot list on `curr.date` (prefer matching horizon) or liveMem
        let currMetric: WatchlistSnapshotMember | undefined = liveMem;
        if (!liveMem) {
          for (const someList of Object.values(curr.lists)) {
            const found = someList.members.find((m) => m.ticker === sym);
            if (found) {
              currMetric = found;
              break;
            }
          }
        }
        const gradChecker = UPPER_CAP_GRADUATION_CHECK[baseId];
        const gradReason = currMetric && gradChecker ? gradChecker(currMetric) : null;
        const eventType = gradReason ? 'GRADUATED' : 'DROPPED';
        const exitCmp = currMetric?.cmp ?? pMem.cmp;
        const currentCmp = liveMem?.cmp ?? exitCmp;
        const postRet = exitCmp > 0 ? ((currentCmp - exitCmp) / exitCmp) * 100 : 0;

        events.push({
          id: `${curr.date}__${listId}__${sym}__${eventType}`,
          date: curr.date,
          prevDate: prev.date,
          source: curr.source,
          listId,
          listName: refMeta.listName,
          kind: refMeta.kind,
          fnoOnly: refMeta.fnoOnly,
          ticker: sym,
          sector: sectorByTicker.get(sym) ?? 'NSE',
          eventType,
          entryCmp: exitCmp,
          currentCmp,
          postEventReturnPct: Number(postRet.toFixed(2)),
          prevMember: pMem,
          currMember: currMetric,
          reason: gradReason ?? diagnoseDropReason(baseId, pMem, currMetric),
        });
      }
    }
  }

  return events.sort((a, b) => {
    const dCmp = b.date.localeCompare(a.date);
    if (dCmp !== 0) return dCmp;
    const rank = { PROMOTED: 0, GRADUATED: 1, NEW_IN: 2, DROPPED: 3 };
    return rank[a.eventType] - rank[b.eventType];
  });
}

export function computeListStreaks(
  snapshots: WatchlistDailySnapshot[],
  listId: string,
  currentStocks: StockRecord[]
): Map<string, StockStreakInfo> {
  const out = new Map<string, StockStreakInfo>();
  const sorted = [...snapshots].sort((a, b) => a.date.localeCompare(b.date));
  if (sorted.length === 0) return out;

  const latest = sorted[sorted.length - 1];
  const latestMembers = latest.lists[listId]?.members ?? [];
  if (latestMembers.length === 0) return out;

  const liveCmpByTicker = new Map<string, number>();
  for (const s of currentStocks) liveCmpByTicker.set(s.ticker.toUpperCase(), s.cmp);

  for (const mem of latestMembers) {
    const sym = mem.ticker.toUpperCase();
    let streak = 1;
    let entryDate = latest.date;
    let entryCmp = mem.cmp;

    for (let i = sorted.length - 2; i >= 0; i--) {
      const found = sorted[i].lists[listId]?.members.find((m) => m.ticker === sym);
      if (found) {
        streak += 1;
        entryDate = sorted[i].date;
        entryCmp = found.cmp;
      } else {
        break;
      }
    }

    // Check if seen even earlier (re-entry)
    let isReentry = false;
    const firstNonStreakIdx = sorted.length - 1 - streak;
    if (streak === 1 && firstNonStreakIdx > 0) {
      for (let i = firstNonStreakIdx - 1; i >= 0; i--) {
        if (sorted[i].lists[listId]?.members.some((m) => m.ticker === sym)) {
          isReentry = true;
          break;
        }
      }
    }

    const currCmp = liveCmpByTicker.get(sym) ?? mem.cmp;
    const ret = entryCmp > 0 ? ((currCmp - entryCmp) / entryCmp) * 100 : 0;

    out.set(sym, {
      ticker: sym,
      streakDays: streak,
      entryDate,
      entryCmp,
      returnSinceEntryPct: Number(ret.toFixed(2)),
      isNewToday: sorted.length >= 2 && streak === 1,
      isReentry,
    });
  }

  return out;
}
