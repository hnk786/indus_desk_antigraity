import type { ChartInterval, StockRecord } from '../../src/types/market.ts';
import {
  runHilegaMultiTierBacktest,
  type HmBacktestStockInput,
  type HmMultiTierBacktestResult,
  type HmStarTier,
} from '../engines/hilegaBacktester.ts';
import {
  normalizeHilegaMode,
  type HilegaSensitivityMode,
} from '../engines/hilegaMilegaEngine.ts';
import {
  buildHilegaQuantJournal,
  type HmQuantJournalReport,
} from '../engines/hilegaQuantJournalEngine.ts';
import type { HmGateMode, HmTradingStyle } from '../engines/hilegaStarEngine.ts';
import { getMarketAwareExpiryMs } from './altronService.ts';
import { getChartOhlcvDataset } from './chartDataService.ts';
import type { FnoBrokerMeta } from './fnoInstrumentResolver.ts';

function getStyleIntervals(style: HmTradingStyle): {
  mainTf: ChartInterval;
  htfTf: ChartInterval | null;
} {
  switch (style) {
    case 'INTRADAY':
      return { mainTf: '15m', htfTf: '1h' };
    case 'SWING':
      return { mainTf: '1d', htfTf: '1w' };
    case 'POSITIONAL':
      return { mainTf: '1w', htfTf: '1M' };
    case 'INVESTMENT':
      return { mainTf: '1M', htfTf: '1w' };
    default:
      return { mainTf: '1d', htfTf: '1w' };
  }
}

const backtestCache = new Map<
  string,
  { expiresAtMs: number; result: HmMultiTierBacktestResult }
>();

const journalCache = new Map<
  string,
  { expiresAtMs: number; result: HmQuantJournalReport }
>();

async function loadStockInputs(params: {
  stocks: StockRecord[];
  style: HmTradingStyle;
  maxSymbols: number;
  brokerMeta?: FnoBrokerMeta;
}): Promise<HmBacktestStockInput[]> {
  const { mainTf, htfTf } = getStyleIntervals(params.style);
  const targets = params.stocks.slice(0, Math.max(1, Math.min(500, params.maxSymbols)));
  const out: HmBacktestStockInput[] = [];
  const hasLiveBroker = Boolean(
    params.brokerMeta?.accessToken || params.brokerMeta?.dataAccessToken
  );
  const BATCH = hasLiveBroker ? 6 : 16;

  for (let i = 0; i < targets.length; i += BATCH) {
    const chunk = targets.slice(i, i + BATCH);
    const loaded = await Promise.all(
      chunk.map(async (s): Promise<HmBacktestStockInput | null> => {
        try {
          const [mainDs, htfDs] = await Promise.all([
            getChartOhlcvDataset({
              symbol: s.ticker,
              interval: mainTf,
              brokerMeta: params.brokerMeta,
            }),
            htfTf
              ? getChartOhlcvDataset({
                  symbol: s.ticker,
                  interval: htfTf,
                  brokerMeta: params.brokerMeta,
                }).catch(() => null)
              : Promise.resolve(null),
          ]);
          if (!mainDs?.bars || mainDs.bars.length < 35) return null;
          return {
            ticker: s.ticker.toUpperCase(),
            sector: s.sector || 'Diversified',
            mainBars: mainDs.bars,
            htfBars: htfDs?.bars ?? undefined,
            deliveryPct: Number.isFinite(s.deliveryPct) ? s.deliveryPct : null,
            high52w: Number.isFinite(s.high52w) ? s.high52w : null,
            low52w: Number.isFinite(s.low52w) ? s.low52w : null,
            epsGrowthPct: Number.isFinite(s.epsGrowthPct) ? s.epsGrowthPct : null,
            change1mPct: Number.isFinite(s.change1mPct) ? s.change1mPct : null,
          };
        } catch {
          return null;
        }
      })
    );
    for (const item of loaded) {
      if (item) out.push(item);
    }
  }

  return out;
}

export async function runHilegaServerBacktest(params: {
  stocks: StockRecord[];
  style?: HmTradingStyle;
  mode?: HilegaSensitivityMode;
  gateMode?: HmGateMode;
  directionMode?: 'BOTH' | 'LONG_ONLY';
  capitalPerTradeInr?: number;
  maxHoldBars?: number;
  targetRMultiple?: number;
  maxSymbols?: number;
  brokerMeta?: FnoBrokerMeta;
  forceRefresh?: boolean;
}): Promise<{ ok: true; cached: boolean; result: HmMultiTierBacktestResult }> {
  const style: HmTradingStyle = params.style ?? 'SWING';
  const mode = normalizeHilegaMode(params.mode ?? 'STATE_MACHINE');
  const gateMode: HmGateMode =
    params.gateMode === 'ALLOW_EARLY_TURN' ? 'ALLOW_EARLY_TURN' : 'STRICT_50';
  const directionMode = params.directionMode === 'LONG_ONLY' ? 'LONG_ONLY' : 'BOTH';
  const capitalPerTradeInr = Math.max(10_000, params.capitalPerTradeInr ?? 100_000);
  const maxSymbols = Math.max(5, Math.min(500, params.maxSymbols ?? 25));
  const tickersKey = params.stocks
    .slice(0, maxSymbols)
    .map((s) => s.ticker.toUpperCase())
    .join(',');
  const cacheKey = `${style}|${mode}|${gateMode}|${directionMode}|${capitalPerTradeInr}|${params.maxHoldBars ?? 'd'}|${params.targetRMultiple ?? 2}|${tickersKey}`;

  const hit = backtestCache.get(cacheKey);
  if (!params.forceRefresh && hit && Date.now() < hit.expiresAtMs) {
    return { ok: true, cached: true, result: hit.result };
  }

  const inputs = await loadStockInputs({
    stocks: params.stocks,
    style,
    maxSymbols,
    brokerMeta: params.brokerMeta,
  });

  const result = runHilegaMultiTierBacktest({
    stocks: inputs,
    style,
    mode,
    gateMode,
    directionMode,
    capitalPerTradeInr,
    maxHoldBars: params.maxHoldBars,
    targetRMultiple: params.targetRMultiple,
    includeModeComparison: true,
  });

  const ttlMs = style === 'INTRADAY' ? 5 * 60_000 : 25 * 60_000;
  backtestCache.set(cacheKey, {
    expiresAtMs: getMarketAwareExpiryMs(ttlMs),
    result,
  });

  return { ok: true, cached: false, result };
}

export async function buildOrRefreshHilegaQuantJournal(params: {
  stocks: StockRecord[];
  style?: HmTradingStyle;
  mode?: HilegaSensitivityMode;
  gateMode?: HmGateMode;
  minStars?: HmStarTier;
  directionMode?: 'BOTH' | 'LONG_ONLY';
  maxSymbols?: number;
  brokerMeta?: FnoBrokerMeta;
  forceRefresh?: boolean;
}): Promise<{ ok: true; cached: boolean; report: HmQuantJournalReport }> {
  const style: HmTradingStyle = params.style ?? 'SWING';
  const mode = normalizeHilegaMode(params.mode ?? 'STATE_MACHINE');
  const gateMode: HmGateMode =
    params.gateMode === 'ALLOW_EARLY_TURN' ? 'ALLOW_EARLY_TURN' : 'STRICT_50';
  const minStars: HmStarTier = ([7, 6, 5, 4].includes(params.minStars ?? 4)
    ? params.minStars
    : 4) as HmStarTier;
  const directionMode = params.directionMode === 'LONG_ONLY' ? 'LONG_ONLY' : 'BOTH';
  const maxSymbols = Math.max(5, Math.min(500, params.maxSymbols ?? 25));

  const cacheKey = `J|${style}|${mode}|${gateMode}|${minStars}|${directionMode}|${maxSymbols}|${params.stocks.length}`;
  const hit = journalCache.get(cacheKey);
  if (!params.forceRefresh && hit && Date.now() < hit.expiresAtMs) {
    return { ok: true, cached: true, report: hit.result };
  }

  const bt = await runHilegaServerBacktest({
    stocks: params.stocks,
    style,
    mode,
    gateMode,
    directionMode,
    maxSymbols,
    brokerMeta: params.brokerMeta,
    forceRefresh: params.forceRefresh,
  });

  const tier = bt.result.tiers[minStars];
  const report = buildHilegaQuantJournal({
    trades: tier.trades,
    starAttribution: tier.starAttribution,
    style,
    mode,
    minStars,
    symbolsEvaluated: bt.result.symbolsTested,
  });

  const ttlMs = style === 'INTRADAY' ? 5 * 60_000 : 25 * 60_000;
  journalCache.set(cacheKey, {
    expiresAtMs: getMarketAwareExpiryMs(ttlMs),
    result: report,
  });

  return { ok: true, cached: false, report };
}
