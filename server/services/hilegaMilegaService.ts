import type { ChartInterval, StockRecord } from '../../src/types/market.ts';
import {
  evaluateHilegaMilega,
  type HilegaMilegaSnapshot,
} from '../engines/hilegaMilegaEngine.ts';
import { getMarketAwareExpiryMs } from './altronService.ts';
import { getChartOhlcvDataset } from './chartDataService.ts';
import type { FnoBrokerMeta } from './fnoInstrumentResolver.ts';

export type HilegaTimeframe = '15m' | '1h' | '1d' | '1w';

const HTF_MAP: Record<HilegaTimeframe, ChartInterval> = {
  '15m': '1h',
  '1h': '1d',
  '1d': '1w',
  '1w': '1M',
};

export interface HilegaMilegaScanRow extends HilegaMilegaSnapshot {
  ticker: string;
  name: string;
  sector: string;
  cmp: number;
  change1dPct: number;
  vgmScore: number;
  vgmGrade: string;
  timeframe: HilegaTimeframe;
  htfTimeframe: ChartInterval;
  htfRsi9: number | null;
  mtfAligned: boolean;
  dataSource?: string;
}

export interface HilegaMilegaScanResponse {
  ok: true;
  timeframe: HilegaTimeframe;
  htfTimeframe: ChartInterval;
  useMtfFilter: boolean;
  scannedCount: number;
  rows: HilegaMilegaScanRow[];
  generatedAtIso: string;
  cached: boolean;
}

const scanCache = new Map<
  string,
  { expiresAtMs: number; payload: HilegaMilegaScanResponse }
>();

export async function scanHilegaMilegaUniverse(params: {
  stocks: StockRecord[];
  timeframe: HilegaTimeframe;
  useMtfFilter?: boolean;
  brokerMeta?: FnoBrokerMeta;
  forceRefresh?: boolean;
}): Promise<HilegaMilegaScanResponse> {
  const tf: HilegaTimeframe = (['15m', '1h', '1d', '1w'].includes(params.timeframe)
    ? params.timeframe
    : '1d') as HilegaTimeframe;
  const htf = HTF_MAP[tf];
  const useMtfFilter = params.useMtfFilter !== false;

  const cacheKey = `${tf}::${useMtfFilter ? 'MTF' : 'RAW'}::${params.stocks.length}`;
  const cached = scanCache.get(cacheKey);
  if (!params.forceRefresh && cached && Date.now() < cached.expiresAtMs) {
    return { ...cached.payload, cached: true };
  }

  const rows: HilegaMilegaScanRow[] = [];
  const batchSize = 8;
  const targets = params.stocks.slice(0, 120);

  for (let i = 0; i < targets.length; i += batchSize) {
    const chunk = targets.slice(i, i + batchSize);
    const results = await Promise.all(
      chunk.map(async (s) => {
        try {
          const [chart, htfChart] = await Promise.all([
            getChartOhlcvDataset({
              symbol: s.ticker,
              interval: tf as ChartInterval,
              brokerMeta: params.brokerMeta,
            }),
            useMtfFilter
              ? getChartOhlcvDataset({
                  symbol: s.ticker,
                  interval: htf,
                  brokerMeta: params.brokerMeta,
                }).catch(() => null)
              : Promise.resolve(null),
          ]);
          const snap = evaluateHilegaMilega(chart.bars);
          if (!snap) return null;

          const htfSnap = htfChart ? evaluateHilegaMilega(htfChart.bars) : null;
          const htfRsi9 = htfSnap ? htfSnap.rsi9 : null;
          const mtfAligned =
            !useMtfFilter ||
            htfRsi9 === null ||
            snap.side === 'NEUTRAL' ||
            (snap.side === 'LONG' && htfRsi9 > 50) ||
            (snap.side === 'SHORT' && htfRsi9 < 50);

          return {
            ...snap,
            ticker: s.ticker,
            name: s.name,
            sector: s.sector || 'Diversified',
            cmp: Number.isFinite(s.cmp) && s.cmp > 0 ? s.cmp : snap.entryPrice,
            change1dPct: Number.isFinite(s.change1dPct) ? s.change1dPct : 0,
            vgmScore: Number.isFinite(s.vgmScore) ? s.vgmScore : 50,
            vgmGrade: s.vgmGrade || 'C',
            timeframe: tf,
            htfTimeframe: htf,
            htfRsi9,
            mtfAligned,
            dataSource: chart.dataSource,
          } satisfies HilegaMilegaScanRow;
        } catch {
          return null;
        }
      })
    );
    for (const r of results) {
      if (r) rows.push(r);
    }
  }

  // Sort by MTF-aligned actionable signal priority & score
  rows.sort((a, b) => {
    const aAct = a.signal !== 'NEUTRAL' && a.signal !== 'SQUEEZE_SKIP' ? (a.mtfAligned ? 2 : 1) : 0;
    const bAct = b.signal !== 'NEUTRAL' && b.signal !== 'SQUEEZE_SKIP' ? (b.mtfAligned ? 2 : 1) : 0;
    if (aAct !== bAct) return bAct - aAct;
    return b.score - a.score;
  });

  const payload: HilegaMilegaScanResponse = {
    ok: true,
    timeframe: tf,
    htfTimeframe: htf,
    useMtfFilter,
    scannedCount: targets.length,
    rows,
    generatedAtIso: new Date().toISOString(),
    cached: false,
  };

  const ttlMs = tf === '15m' ? 3 * 60_000 : tf === '1h' ? 10 * 60_000 : 30 * 60_000;
  scanCache.set(cacheKey, {
    expiresAtMs: getMarketAwareExpiryMs(ttlMs),
    payload,
  });

  return payload;
}
