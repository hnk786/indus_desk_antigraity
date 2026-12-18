import fs from 'node:fs';
import path from 'node:path';
import type { ChartOhlcvBar } from '../../src/types/market.ts';
import {
  runAltronMultiStarBacktestOnBars,
  type AltronBacktestStockInput,
  type AltronStarTier,
} from '../engines/altronBacktester.ts';
import {
  computeAltronBtstSnapshot,
  computeAltronOverlay,
  type AltronMtfBundle,
} from '../engines/altronEngine.ts';
import {
  computeDailyJournalRecords,
  computeEdgeDiagnostics,
  computeModeQuantSummary,
  computeTimeOfDayBuckets,
  normalizeSlot15mIst,
  type DailyJournalRecord,
  type EdgeDiagnosticsReport,
  type ModeQuantSummary,
  type QuantJournalTrade,
  type TimeOfDayBucket,
} from '../engines/altronQuantJournalEngine.ts';
import { CANONICAL_SECTOR_INDICES } from '../engines/nseSectorIndexMap.ts';
import {
  evaluateBtstAlertOutcome,
  type StoredBtstAlert,
} from './altronBtstReviewService.ts';
import {
  getAltronMtfBundleWithBars,
  getMarketAwareExpiryMs,
  type BrokerHeaderMeta,
} from './altronService.ts';
import { getChartOhlcvDataset } from './chartDataService.ts';

const IST_OFFSET_MS = 330 * 60_000;
const CACHE_PATH = path.resolve(
  process.cwd(),
  'server',
  '.cache',
  'altron_daily_journal_v1.json'
);

export interface AltronQuantJournalPayload {
  ok: true;
  generatedAtIso: string;
  lookbackDays: number;
  symbolsTested: number;
  cached: boolean;
  summary: {
    orb: ModeQuantSummary;
    btst: ModeQuantSummary;
    combined: ModeQuantSummary;
  };
  timeOfDay: TimeOfDayBucket[];
  days: DailyJournalRecord[];
  diagnostics: EdgeDiagnosticsReport;
}

const memCache = new Map<
  string,
  { expiresAt: number; payload: AltronQuantJournalPayload }
>();

function getIstDateKey(ts: number): string {
  const tsMs = ts > 1e12 ? ts : ts * 1000;
  const ist = new Date(tsMs + IST_OFFSET_MS);
  return `${ist.getUTCFullYear()}-${String(ist.getUTCMonth() + 1).padStart(2, '0')}-${String(
    ist.getUTCDate()
  ).padStart(2, '0')}`;
}

function sliceBundleToDate(
  bundle: AltronMtfBundle,
  bars15m: ChartOhlcvBar[],
  dateKey: string
): { bars15mCut: ChartOhlcvBar[]; bundleCut: AltronMtfBundle } {
  const cut15m = bars15m.filter((b) => getIstDateKey(b.timestamp) <= dateKey);
  return {
    bars15mCut: cut15m,
    bundleCut: {
      ...bundle,
      dailyBars: (bundle.dailyBars ?? []).filter((b) => getIstDateKey(b.timestamp) <= dateKey),
      indexBars15m: (bundle.indexBars15m ?? []).filter((b) => getIstDateKey(b.timestamp) <= dateKey),
      indexBars1d: (bundle.indexBars1d ?? []).filter((b) => getIstDateKey(b.timestamp) <= dateKey),
      sectorBars15m: (bundle.sectorBars15m ?? []).filter((b) => getIstDateKey(b.timestamp) <= dateKey),
    },
  };
}

export async function buildOrRefreshAltronQuantJournal(params: {
  stocks: Array<{ ticker: string; sector?: string }>;
  lookbackDays?: number;
  minOrbStars?: AltronStarTier;
  minBtstStars?: number;
  costPct?: number;
  forceRefresh?: boolean;
  brokerMeta?: BrokerHeaderMeta;
}): Promise<AltronQuantJournalPayload> {
  const lookbackDays = Math.max(5, Math.min(35, params.lookbackDays ?? 15));
  const minOrbStars: AltronStarTier =
    params.minOrbStars === 7 || params.minOrbStars === 6 ? params.minOrbStars : 5;
  const minBtstStars = Math.max(6, Math.min(9, params.minBtstStars ?? 6));
  const costPct = params.costPct ?? 0.1;

  const cacheKey = `${lookbackDays}::${minOrbStars}::${minBtstStars}::${costPct}::${params.stocks.length}`;
  const hit = memCache.get(cacheKey);
  if (!params.forceRefresh && hit && Date.now() < hit.expiresAt) {
    return { ...hit.payload, cached: true };
  }

  // 1. Fetch benchmark + sector 15m/1D bars once
  const [idx15, idx1d, ...sectorRes] = await Promise.all([
    getChartOhlcvDataset({ symbol: 'NIFTY 50', interval: '15m', range: '59d', includeNifty: false, brokerMeta: params.brokerMeta }),
    getChartOhlcvDataset({ symbol: 'NIFTY 50', interval: '1d', range: '1y', includeNifty: false, brokerMeta: params.brokerMeta }),
    ...CANONICAL_SECTOR_INDICES.map((s) =>
      getChartOhlcvDataset({ symbol: s.indexSymbol, interval: '15m', range: '59d', includeNifty: false, brokerMeta: params.brokerMeta })
        .then((r) => ({ sym: s.indexSymbol, bars: r.bars ?? [] }))
        .catch(() => ({ sym: s.indexSymbol, bars: [] as ChartOhlcvBar[] }))
    ),
  ]);

  const sectorBarsBySymbol = new Map<string, ChartOhlcvBar[]>();
  for (const s of sectorRes) {
    if (s.bars.length > 0) sectorBarsBySymbol.set(s.sym, s.bars);
  }

  const indexBars15m = idx15.bars ?? [];
  const tradingDatesAll = Array.from(
    new Set(indexBars15m.map((b) => getIstDateKey(b.timestamp)))
  ).sort();
  const targetDates = tradingDatesAll.slice(-lookbackDays);
  const minDateKey = targetDates[0] ?? '2000-01-01';

  // 2. Fetch stock MTF bundles in controlled batches (up to 45 liquid stocks for responsive UX)
  const pool = params.stocks.slice(0, 45);
  const loaded: Array<{
    ticker: string;
    sector?: string;
    bundle: AltronMtfBundle;
    bars15m: ChartOhlcvBar[];
  }> = [];

  const batchSize = 8;
  for (let i = 0; i < pool.length; i += batchSize) {
    const chunk = pool.slice(i, i + batchSize);
    const settled = await Promise.allSettled(
      chunk.map(async (item) => {
        const { bundle, bars15m } = await getAltronMtfBundleWithBars({
          symbol: item.ticker,
          sector: item.sector,
          brokerMeta: params.brokerMeta,
        });
        return { ticker: item.ticker.toUpperCase(), sector: item.sector, bundle, bars15m };
      })
    );
    for (const s of settled) {
      if (s.status === 'fulfilled' && s.value.bars15m.length >= 40) {
        loaded.push(s.value);
      }
    }
  }

  // 3. ORB Multi-Day Backtest across loaded stocks
  const backtestInputs: AltronBacktestStockInput[] = loaded.map((l) => ({
    ticker: l.ticker,
    sector: l.sector,
    bars15m: l.bars15m,
    bars1h: [],
    bars1d: l.bundle.dailyBars ?? [],
  }));

  const orbBt = runAltronMultiStarBacktestOnBars({
    stocks: backtestInputs,
    indexBars15m,
    indexBars1d: idx1d.bars ?? [],
    sectorBarsBySymbol,
    starTiers: [minOrbStars],
  });

  const journalTrades: QuantJournalTrade[] = [];

  for (const t of orbBt.tiers[minOrbStars]?.trades ?? []) {
    if (t.entryDayKey < minDateKey) continue;
    const netPct = Number((t.netPnlPct - 0).toFixed(2));
    journalTrades.push({
      id: `ORB::${t.tradeId}`,
      dateIst: t.entryDayKey,
      mode: 'ORB',
      ticker: t.symbol,
      sector: t.sectorName || '',
      side: t.direction,
      stars: t.stars,
      maxStars: 7,
      missingChecks: t.failedStars,
      entryTimeIst: t.entryTimeIst,
      slot15mIst: normalizeSlot15mIst(t.entryTimeIst),
      entryPrice: Number(t.entryPrice.toFixed(2)),
      exitPrice: Number(t.weightedExitPrice.toFixed(2)),
      exitTimeIst: t.exitTimeIst,
      exitReason: t.exitReason,
      netPct,
      rMultiple: Number(t.realizedRMultiple.toFixed(2)),
      mfePct: Number(t.mfePct.toFixed(2)),
      maePct: Number(t.maePct.toFixed(2)),
      isWin: netPct > 0,
    });
  }

  // 4. BTST / STBT Multi-Day Replay across each trading day T-1 -> T
  const btstAlertDates = targetDates.slice(0, -1); // need next trading day T for outcome
  for (let dIdx = 0; dIdx < btstAlertDates.length; dIdx++) {
    const alertDate = btstAlertDates[dIdx];
    const outcomeDate = targetDates[dIdx + 1] ?? null;
    if (!outcomeDate) continue;

    for (const st of loaded) {
      const { bars15mCut, bundleCut } = sliceBundleToDate(st.bundle, st.bars15m, alertDate);
      if (bars15mCut.length < 30 || (bundleCut.dailyBars?.length ?? 0) < 25) continue;

      const orbOverlay = computeAltronOverlay(bars15mCut, bundleCut);
      const btst = computeAltronBtstSnapshot({
        bars15m: bars15mCut,
        bars1d: bundleCut.dailyBars ?? [],
        orbOverlay,
        mtfBundle: bundleCut,
        minScore: minBtstStars,
      });
      if (!btst || btst.best.score < minBtstStars || btst.best.verdict === 'BLOCKED') continue;

      const dayBars = bars15mCut.filter((b) => getIstDateKey(b.timestamp) === alertDate);
      if (dayBars.length === 0) continue;
      const alertClose = dayBars[dayBars.length - 1].close;
      const dayHigh = Math.max(...dayBars.map((b) => b.high));
      const dayLow = Math.min(...dayBars.map((b) => b.low));

      const alert: StoredBtstAlert = {
        dateKey: alertDate,
        ticker: st.ticker,
        sector: st.sector ?? '',
        side: btst.best.side,
        score: btst.best.score,
        stage: btst.best.stage,
        verdict: btst.best.verdict,
        alertPrice: Number(alertClose.toFixed(2)),
        invalidationPrice: Number((btst.best.side === 'BTST' ? dayLow : dayHigh).toFixed(2)),
        clvPct: btst.clvPct,
        failedStars: btst.best.stars.filter((s) => !s.passed).map((s) => s.key),
        recordedAtIso: new Date().toISOString(),
      };

      const nextBars = st.bars15m.filter((b) => getIstDateKey(b.timestamp) === outcomeDate);
      const outcome = evaluateBtstAlertOutcome({
        alert,
        nextDayBars15m: nextBars,
        outcomeDate,
        costPct,
      });
      if (outcome.exit0945NetPct === null) continue;

      const trigTime = btst.best.provisionalTimeIst || '15:15';
      journalTrades.push({
        id: `BTST::${alertDate}::${st.ticker}::${btst.best.side}`,
        dateIst: alertDate,
        mode: 'BTST',
        ticker: st.ticker,
        sector: st.sector ?? '',
        side: btst.best.side,
        stars: btst.best.score,
        maxStars: 9,
        stage: btst.best.stage,
        missingChecks: alert.failedStars,
        entryTimeIst: trigTime,
        slot15mIst: normalizeSlot15mIst(trigTime, '15:15'),
        entryPrice: outcome.alertPrice,
        exitPrice: outcome.exit0945Price,
        exitTimeIst: `${outcomeDate} 09:45`,
        exitReason: outcome.outcomeStatus,
        netPct: outcome.exit0945NetPct,
        rMultiple: null,
        mfePct: outcome.mfePct,
        maePct: outcome.maePct,
        isWin: outcome.exit0945NetPct > 0,
      });
    }
  }

  const days = computeDailyJournalRecords(journalTrades);
  const payload: AltronQuantJournalPayload = {
    ok: true,
    generatedAtIso: new Date().toISOString(),
    lookbackDays: targetDates.length,
    symbolsTested: loaded.length,
    cached: false,
    summary: {
      orb: computeModeQuantSummary('ORB', journalTrades),
      btst: computeModeQuantSummary('BTST', journalTrades),
      combined: computeModeQuantSummary('COMBINED', journalTrades),
    },
    timeOfDay: computeTimeOfDayBuckets(journalTrades),
    days,
    diagnostics: computeEdgeDiagnostics(journalTrades),
  };

  memCache.set(cacheKey, {
    expiresAt: getMarketAwareExpiryMs(5 * 60_000),
    payload,
  });

  try {
    fs.mkdirSync(path.dirname(CACHE_PATH), { recursive: true });
    fs.writeFileSync(CACHE_PATH, JSON.stringify(payload), 'utf-8');
  } catch {
    // non-fatal
  }

  return payload;
}
