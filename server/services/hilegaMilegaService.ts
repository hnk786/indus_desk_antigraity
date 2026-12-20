import type { ChartInterval, StockRecord } from '../../src/types/market.ts';
import {
  evaluateHilegaMilega,
  normalizeHilegaMode,
  type HilegaMilegaSnapshot,
  type HilegaSensitivityMode,
  type OhlcvBar,
} from '../engines/hilegaMilegaEngine.ts';
import {
  evaluateHm7StarSetup,
  type Hm7StarResult,
  type HmGateMode,
  type HmTradingStyle,
} from '../engines/hilegaStarEngine.ts';
import { computeBeerRatio, type MacroCycleSnapshot } from './macroCycleService.ts';
import { getOrBackfillValuationPercentiles, recordLiveValuationSnapshots } from './valuationHistoryService.ts';
import { getMarketAwareExpiryMs } from './altronService.ts';
import { getChartOhlcvDataset } from './chartDataService.ts';
import type { FnoBrokerMeta } from './fnoInstrumentResolver.ts';

export type HilegaTimeframe = '5m' | '15m' | '1h' | '1d' | '1w' | '1M';

export interface HilegaMilegaScanRow extends HilegaMilegaSnapshot {
  ticker: string;
  name: string;
  sector: string;
  cmp: number;
  change1dPct: number;
  vgmScore: number;
  vgmGrade: string;
  timeframe: HilegaTimeframe;
  dataSource?: string;
  sevenStar?: Hm7StarResult;
}

export interface HilegaMilegaScanResponse {
  ok: true;
  timeframe: HilegaTimeframe;
  htfTimeframe: HilegaTimeframe | null;
  mode: HilegaSensitivityMode;
  style?: HmTradingStyle;
  gateMode?: HmGateMode;
  scannedCount: number;
  rows: HilegaMilegaScanRow[];
  generatedAtIso: string;
  cached: boolean;
}

const HTF_FOR_TF: Record<HilegaTimeframe, HilegaTimeframe> = {
  '5m': '15m',
  '15m': '1h',
  '1h': '1d',
  '1d': '1w',
  '1w': '1M',
  '1M': '1w',
};

export function resolveHilegaTimeframePair(
  requestedTf: HilegaTimeframe
): { mainTf: HilegaTimeframe; htfTf: HilegaTimeframe } {
  const safeTf: HilegaTimeframe = (
    ['5m', '15m', '1h', '1d', '1w', '1M'].includes(requestedTf) ? requestedTf : '1d'
  ) as HilegaTimeframe;
  return {
    mainTf: safeTf,
    htfTf: HTF_FOR_TF[safeTf],
  };
}

function toHmBars(bars: Array<{ timestamp: number; open: number; high: number; low: number; close: number; volume: number }>): OhlcvBar[] {
  return bars.map((b) => ({
    time: Math.floor(b.timestamp / 1000),
    timestamp: b.timestamp,
    open: b.open,
    high: b.high,
    low: b.low,
    close: b.close,
    volume: b.volume,
  }));
}

const scanCache = new Map<
  string,
  { expiresAtMs: number; payload: HilegaMilegaScanResponse }
>();

export async function scanHilegaMilegaUniverse(params: {
  stocks: StockRecord[];
  timeframe: HilegaTimeframe;
  mode?: HilegaSensitivityMode;
  style?: HmTradingStyle;
  gateMode?: HmGateMode;
  brokerMeta?: FnoBrokerMeta;
  forceRefresh?: boolean;
  above200DmaPct?: number | null;
  indiaVix?: number | null;
  fiiStance?: 'RISK_ON_BULLISH' | 'DEFENSIVE_BEARISH' | 'HEDGED_NEUTRAL' | null;
  niftyAbove200Dma?: boolean | null;
  macroCycle?: MacroCycleSnapshot | null;
}): Promise<HilegaMilegaScanResponse> {
  const rawTf: HilegaTimeframe = (['5m', '15m', '1h', '1d', '1w', '1M'].includes(params.timeframe)
    ? params.timeframe
    : '1d') as HilegaTimeframe;
  const { mainTf, htfTf } = resolveHilegaTimeframePair(rawTf);
  const tf = mainTf;
  const mode = normalizeHilegaMode(params.mode);
  const style = params.style;
  const gateMode: HmGateMode = params.gateMode === 'ALLOW_EARLY_TURN' ? 'ALLOW_EARLY_TURN' : 'STRICT_50';

  const brokerTag =
    (params.brokerMeta?.brokerId && params.brokerMeta.accessToken
      ? params.brokerMeta.brokerId
      : params.brokerMeta?.dataBrokerId && params.brokerMeta.dataAccessToken
        ? params.brokerMeta.dataBrokerId
        : 'YAHOO');
  const cacheKey = `${tf}::${htfTf}::${mode}::${style ?? 'NONE'}::${gateMode}::${brokerTag}::${params.stocks.length}`;
  const cached = scanCache.get(cacheKey);
  if (!params.forceRefresh && cached && Date.now() < cached.expiresAtMs) {
    return { ...cached.payload, cached: true };
  }

  const rows: HilegaMilegaScanRow[] = [];
  const batchSize = 8;
  const targets = params.stocks.slice(0, style === 'INVESTMENT' ? 40 : 120);

  let valPercentiles: Record<string, Awaited<ReturnType<typeof getOrBackfillValuationPercentiles>>[string]> = {};
  if (style === 'INVESTMENT') {
    recordLiveValuationSnapshots(targets);
    const byTicker = new Map(targets.map((s) => [s.ticker.toUpperCase(), s]));
    valPercentiles = await getOrBackfillValuationPercentiles({
      tickers: targets.map((s) => s.ticker),
      stocksByTicker: byTicker,
    });
  }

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
            htfTf
              ? getChartOhlcvDataset({
                  symbol: s.ticker,
                  interval: htfTf as ChartInterval,
                  brokerMeta: params.brokerMeta,
                }).catch(() => null)
              : Promise.resolve(null),
          ]);
          const snap = evaluateHilegaMilega(chart.bars, { mode });
          if (!snap) return null;

          let sevenStar: Hm7StarResult | undefined;
          if (style) {
            const tickerUp = s.ticker.toUpperCase();
            const ey =
              s.earningsYieldPct > 0
                ? s.earningsYieldPct
                : s.trailingPe > 0
                  ? (1 / s.trailingPe) * 100
                  : null;
            sevenStar = evaluateHm7StarSetup({
              style,
              gateMode,
              mainBars: toHmBars(chart.bars),
              htfBars: htfChart ? toHmBars(htfChart.bars) : undefined,
              mainTimeframeLabel: tf,
              htfTimeframeLabel: htfTf,
              deliveryPct: Number.isFinite(s.deliveryPct) ? s.deliveryPct : null,
              high52w: Number.isFinite(s.high52w) ? s.high52w : null,
              low52w: Number.isFinite(s.low52w) ? s.low52w : null,
              rsOutperforming: Number.isFinite(s.change1mPct) ? s.change1mPct >= 2 : null,
              earningsGrowthPct: Number.isFinite(s.epsGrowthPct) ? s.epsGrowthPct : null,
              above200DmaPct: params.above200DmaPct ?? null,
              indiaVix: params.indiaVix ?? null,
              fiiStance: params.fiiStance ?? null,
              niftyAbove200Dma: params.niftyAbove200Dma ?? null,
              realValuation: valPercentiles[tickerUp] ?? null,
              beerRatio: style === 'INVESTMENT' ? computeBeerRatio(params.macroCycle?.india10yYieldPct ?? null, ey) : null,
              macroCycle: params.macroCycle ?? null,
            });
          }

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
            dataSource: chart.dataSource,
            sevenStar,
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

  // Sort by 7-star qualified / finalStars when style is active, else actionable signal priority & score
  rows.sort((a, b) => {
    if (style) {
      const aQ = a.sevenStar?.qualified ? 1 : 0;
      const bQ = b.sevenStar?.qualified ? 1 : 0;
      if (aQ !== bQ) return bQ - aQ;
      const aS = a.sevenStar?.finalStars ?? 0;
      const bS = b.sevenStar?.finalStars ?? 0;
      if (aS !== bS) return bS - aS;
    }
    const aAct = a.signal !== 'NEUTRAL' && a.signal !== 'SQUEEZE_SKIP' ? 1 : 0;
    const bAct = b.signal !== 'NEUTRAL' && b.signal !== 'SQUEEZE_SKIP' ? 1 : 0;
    if (aAct !== bAct) return bAct - aAct;
    return b.score - a.score;
  });

  const payload: HilegaMilegaScanResponse = {
    ok: true,
    timeframe: tf,
    htfTimeframe: htfTf,
    mode,
    style,
    gateMode,
    scannedCount: targets.length,
    rows,
    generatedAtIso: new Date().toISOString(),
    cached: false,
  };

  const ttlMs = tf === '5m' || tf === '15m' ? 3 * 60_000 : tf === '1h' ? 10 * 60_000 : 30 * 60_000;
  scanCache.set(cacheKey, {
    expiresAtMs: getMarketAwareExpiryMs(ttlMs),
    payload,
  });

  return payload;
}
