import type { ChartOhlcvBar, MarketDataset } from '../../src/types/market.ts';
import {
  evaluateMarketRegimeGovernor,
  type MarketRegimeGovernorSnapshot,
  type OiWallAssessment,
} from '../engines/algoIntelligenceEngine.ts';
import { computeAltronOverlay, type AltronHudSnapshot } from '../engines/altronEngine.ts';
import {
  computeDerivativesPositioningPulse,
  computeMarketBreadthInternals,
  fetchNseIndexOptionChainPulse,
  fetchSensexPublicOptionChainPulse,
  type DerivativesPositioningPulse,
  type MarketBreadthInternals,
} from '../engines/breadthAndDerivativesEngine.ts';
import { evaluateGfsOnDailyBars, type GfsSnapshot } from '../engines/gfsEngine.ts';
import {
  evaluateHilegaMilega,
  type HilegaMilegaSnapshot,
  type HilegaSensitivityMode,
  type OhlcvBar,
} from '../engines/hilegaMilegaEngine.ts';
import {
  assertAllowedIndexOiSymbol,
  evaluateIndexOiIntelligence,
  type AllowedIndexOiSymbol,
  type IndexOiAssessment,
  type IndexOiSourceMode,
  type IndexOiStrikeInput,
} from '../engines/indexOiEngine.ts';
import {
  runNiftyIndexBacktest,
  type NiftyBacktestMode,
  type NiftyBacktestResult,
  type NiftyBacktestVehicle,
} from '../engines/niftyIndexBacktester.ts';
import {
  computeIndexHeavyweightBreadth,
  evaluateNiftyIndexDecision,
  type NiftyChainRowLite,
  type NiftyHeavyweightBreadth,
  type NiftyIndexDecision,
  type NiftyTradingHorizon,
} from '../engines/niftyIndexEngine.ts';
import {
  inferStrikeStep,
  resolveExpiryDate,
  resolveLotSize,
} from '../engines/strategy/strikeExpiryResolver.ts';
import { getAltronMtfBundleWithBars, getMarketAwareExpiryMs } from './altronService.ts';
import { getChartOhlcvDataset } from './chartDataService.ts';
import { fetchLiveOptionChainAndExpiries, type ServerBrokerConfig } from './fnoBrokerService.ts';

export interface NiftyDeskSnapshotResponse {
  ok: true;
  symbol: AllowedIndexOiSymbol;
  decision: NiftyIndexDecision;
  telemetry: {
    hm15m: HilegaMilegaSnapshot | null;
    hm1h: HilegaMilegaSnapshot | null;
    hm1d: HilegaMilegaSnapshot | null;
    altronHud: AltronHudSnapshot | null;
    gfsSnapshot: GfsSnapshot | null;
    heavyweightBreadth: NiftyHeavyweightBreadth;
    regime: MarketRegimeGovernorSnapshot;
    breadthInternals: MarketBreadthInternals;
    fiiPulse: DerivativesPositioningPulse | null;
    oiWall: OiWallAssessment | null;
    indexOi: IndexOiAssessment | null;
    maxPainStrike: number | null;
    atmIvPct: number | null;
    ivRank: number | null;
    vixLevel: number | null;
    vixChangePct: number | null;
    expiryIso: string;
    dteDays: number;
    lotSize: number;
    strikeStep: number;
    chainSourceMode: string;
  };
  cached: boolean;
}

const snapshotCache = new Map<string, { expiresAtMs: number; payload: NiftyDeskSnapshotResponse }>();

function toHmBars(bars: ChartOhlcvBar[]): OhlcvBar[] {
  return bars.map((b) => ({
    time: b.timestamp,
    open: b.open,
    high: b.high,
    low: b.low,
    close: b.close,
    volume: b.volume ?? 0,
  }));
}

function daysUntilExpiryIso(expiryIso: string): number {
  const expMs = Date.parse(`${expiryIso.slice(0, 10)}T15:30:00+05:30`);
  if (!Number.isFinite(expMs)) return 3;
  return Math.max(0.2, Number(((expMs - Date.now()) / 86_400_000).toFixed(2)));
}

function resolveIndexChartSymbol(sym: AllowedIndexOiSymbol): string {
  return sym === 'SENSEX' ? 'SENSEX' : 'NIFTY 50';
}

export async function getNiftyIndexDeskSnapshot(params: {
  dataset: MarketDataset;
  symbol?: string;
  horizon?: NiftyTradingHorizon;
  lots?: number;
  hilegaMode?: HilegaSensitivityMode;
  brokerConfig?: ServerBrokerConfig | null;
  forceRefresh?: boolean;
}): Promise<NiftyDeskSnapshotResponse> {
  const symbol = assertAllowedIndexOiSymbol(params.symbol ?? 'NIFTY');
  if (!symbol) {
    throw new Error('Index OI Trading System is strictly restricted to NIFTY and SENSEX only.');
  }

  const horizon: NiftyTradingHorizon = params.horizon === 'SWING' ? 'SWING' : 'INTRADAY';
  const lots = Math.max(1, Math.round(params.lots ?? 1));
  const hilegaMode: HilegaSensitivityMode = params.hilegaMode ?? 'BALANCED_EARLY';
  const hasBroker = Boolean(params.brokerConfig?.accessToken);

  const cacheKey = `${symbol}::${horizon}::${lots}::${hilegaMode}::${hasBroker ? 'LIVE' : 'FB'}`;
  const cached = snapshotCache.get(cacheKey);
  if (!params.forceRefresh && cached && Date.now() < cached.expiresAtMs) {
    return { ...cached.payload, cached: true };
  }

  const chartSym = resolveIndexChartSymbol(symbol);
  const brokerMeta = params.brokerConfig
    ? {
        brokerId: params.brokerConfig.brokerId,
        apiKey: params.brokerConfig.apiKey,
        accessToken: params.brokerConfig.accessToken,
      }
    : undefined;

  const [altronBundleRes, ds1h, ds1d, chainRes, publicPulse] = await Promise.all([
    getAltronMtfBundleWithBars({
      symbol: chartSym,
      autoSector: false,
      brokerMeta,
    }).catch(() => null),
    getChartOhlcvDataset({
      symbol: chartSym,
      interval: '1h',
      range: '3mo',
      brokerMeta,
    }).catch(() => null),
    getChartOhlcvDataset({
      symbol: chartSym,
      interval: '1d',
      range: '2y',
      brokerMeta,
    }).catch(() => null),
    fetchLiveOptionChainAndExpiries({
      dataset: params.dataset,
      symbol,
      brokerConfig: params.brokerConfig,
    }).catch(() => null),
    (symbol === 'SENSEX'
      ? fetchSensexPublicOptionChainPulse()
      : fetchNseIndexOptionChainPulse('NIFTY')
    ).catch(() => null),
  ]);

  const bars15m = altronBundleRes?.bars15m ?? [];
  const bars1h = ds1h?.bars ?? [];
  const bars1d = ds1d?.bars ?? [];

  const altronOut =
    altronBundleRes && bars15m.length > 0
      ? computeAltronOverlay(bars15m, altronBundleRes.bundle, { autoSector: false }, { symbol: chartSym })
      : null;

  const hm15m = bars15m.length >= 35 ? evaluateHilegaMilega(toHmBars(bars15m), { mode: hilegaMode }) : null;
  const hm1h = bars1h.length >= 35 ? evaluateHilegaMilega(toHmBars(bars1h), { mode: hilegaMode }) : null;
  const hm1d = bars1d.length >= 35 ? evaluateHilegaMilega(toHmBars(bars1d), { mode: hilegaMode }) : null;
  const gfsEval = bars1d.length >= 40 ? evaluateGfsOnDailyBars(bars1d, null, { symbol: chartSym }) : null;

  const tapePattern =
    symbol === 'SENSEX'
      ? /^(SENSEX|BSE SENSEX|\^BSESN)$/i
      : /^(NIFTY|NIFTY 50|\^NSEI)$/i;
  const idxTape = params.dataset.tape.find((t) => tapePattern.test(t.symbol.trim()));

  const fallbackSpot = symbol === 'SENSEX' ? 78500 : 24500;
  const spotPrice =
    (chainRes?.spotPrice && chainRes.spotPrice > 0 ? chainRes.spotPrice : 0) ||
    (publicPulse?.spotPrice && publicPulse.spotPrice > 0 ? publicPulse.spotPrice : 0) ||
    (idxTape?.lastValue && idxTape.lastValue > 0 ? idxTape.lastValue : 0) ||
    (bars15m.length > 0 ? bars15m[bars15m.length - 1].close : 0) ||
    (bars1d.length > 0 ? bars1d[bars1d.length - 1].close : fallbackSpot);

  const stocksPool = params.dataset.stocks.slice(0, 510);
  const regime = evaluateMarketRegimeGovernor({
    stocks: stocksPool,
    tape: params.dataset.tape ?? [],
  });
  const breadthInternals = computeMarketBreadthInternals(stocksPool);
  const fiiPulse = computeDerivativesPositioningPulse(params.dataset.fiiDiiFlows ?? []);
  const heavyweightBreadth = computeIndexHeavyweightBreadth(
    symbol,
    params.dataset.stocks,
    params.dataset.tape ?? []
  );

  const expiryIso =
    (horizon === 'INTRADAY' && chainRes?.selectedExpiry) ||
    resolveExpiryDate(
      new Date().toISOString(),
      horizon === 'INTRADAY' ? 'CURRENT_WEEK' : 'CURRENT_MONTH',
      symbol
    );
  const dteDays = daysUntilExpiryIso(expiryIso);
  const lotSize = resolveLotSize(symbol, spotPrice);
  const strikeStep = inferStrikeStep(symbol, spotPrice);

  // Determine genuine OI source (strictly BROKER_LIVE or NSE/BSE_PUBLIC; never trust BSM_THEORETICAL OI)
  let effectiveOiSource: IndexOiSourceMode = 'UNAVAILABLE';
  let oiInputRows: IndexOiStrikeInput[] = [];
  let chainRows: NiftyChainRowLite[] | undefined;
  let maxPainStrike = publicPulse?.maxPainStrike ?? null;
  let atmIvPct = chainRes?.atmIvPct ?? regime.vixLevel ?? null;
  const ivRank = chainRes?.ivRank ?? null;

  if (chainRes && chainRes.rows.length > 0) {
    chainRows = chainRes.rows.map((r) => ({
      strike: r.strike,
      ce: { ltp: r.ce.ltp, iv: r.ce.iv, oi: r.ce.oi, chgOi: r.ce.chgOi },
      pe: { ltp: r.pe.ltp, iv: r.pe.iv, oi: r.pe.oi, chgOi: r.pe.chgOi },
    }));
    if (chainRes.atmIvPct > 0) atmIvPct = chainRes.atmIvPct;

    if (chainRes.sourceMode === 'BROKER_LIVE') {
      effectiveOiSource = 'BROKER_LIVE';
      oiInputRows = chainRes.rows.map((r) => ({
        strike: r.strike,
        ce: { oi: r.ce.oi, chgOi: r.ce.chgOi, ltp: r.ce.ltp, iv: r.ce.iv, gamma: r.ce.gamma, volume: r.ce.volume },
        pe: { oi: r.pe.oi, chgOi: r.pe.chgOi, ltp: r.pe.ltp, iv: r.pe.iv, gamma: r.pe.gamma, volume: r.pe.volume },
      }));
      if (chainRes.maxPainStrike > 0) maxPainStrike = chainRes.maxPainStrike;
    }
  }

  if (effectiveOiSource === 'UNAVAILABLE' && publicPulse?.rows && publicPulse.rows.length > 0) {
    effectiveOiSource = symbol === 'SENSEX' ? 'BSE_PUBLIC' : 'NSE_PUBLIC';
    oiInputRows = publicPulse.rows.map((r) => ({
      strike: r.strike,
      ce: { oi: r.ce.oi, chgOi: r.ce.chgOi, ltp: r.ce.ltp, iv: r.ce.iv },
      pe: { oi: r.pe.oi, chgOi: r.pe.chgOi, ltp: r.pe.ltp, iv: r.pe.iv },
    }));
    if (publicPulse.maxPainStrike) maxPainStrike = publicPulse.maxPainStrike;
  } else if (effectiveOiSource === 'UNAVAILABLE' && chainRes?.sourceMode === 'BSM_THEORETICAL') {
    effectiveOiSource = 'BSM_THEORETICAL';
  }

  const prelimSide: 'LONG' | 'SHORT' =
    hm15m?.side === 'SHORT' || regime.regime === 'RISK_OFF_SELL' ? 'SHORT' : 'LONG';

  const indexOi = evaluateIndexOiIntelligence({
    symbol,
    spotPrice,
    strikeStep,
    expiryIso,
    sourceMode: effectiveOiSource,
    sideHint: prelimSide,
    rows: oiInputRows,
  });

  const oiWall = indexOi?.oiWallCompat ?? null;
  const chainSourceMode = indexOi?.oiAvailable
    ? indexOi.sourceMode
    : chainRes?.sourceMode ?? effectiveOiSource;

  const decision = evaluateNiftyIndexDecision({
    symbol,
    spotPrice,
    vixLevel: regime.vixLevel ?? chainRes?.indiaVix ?? null,
    vixChangePct: regime.vixChangePct,
    dteDays,
    expiryIso,
    lotSize,
    strikeStep,
    lots,
    horizon,
    regime,
    breadthInternals,
    fiiPulse,
    heavyweightBreadth,
    altronHud: altronOut?.hud ?? null,
    gfsSnapshot: gfsEval?.snapshot ?? null,
    hm15m,
    hm1h,
    hm1d,
    oiWall,
    indexOi,
    maxPainStrike,
    atmIvPct,
    ivRank,
    chainRows,
  });

  const payload: NiftyDeskSnapshotResponse = {
    ok: true,
    symbol,
    decision,
    telemetry: {
      hm15m,
      hm1h,
      hm1d,
      altronHud: altronOut?.hud ?? null,
      gfsSnapshot: gfsEval?.snapshot ?? null,
      heavyweightBreadth,
      regime,
      breadthInternals,
      fiiPulse,
      oiWall,
      indexOi,
      maxPainStrike,
      atmIvPct,
      ivRank,
      vixLevel: regime.vixLevel ?? chainRes?.indiaVix ?? null,
      vixChangePct: regime.vixChangePct,
      expiryIso,
      dteDays,
      lotSize,
      strikeStep,
      chainSourceMode,
    },
    cached: false,
  };

  snapshotCache.set(cacheKey, {
    expiresAtMs: getMarketAwareExpiryMs(45_000),
    payload,
  });

  return payload;
}

export async function runNiftyIndexBacktestService(params: {
  symbol?: string;
  timeframe?: '15m' | '1h' | '1d';
  mode?: NiftyBacktestMode;
  vehicle?: NiftyBacktestVehicle;
  hilegaMode?: HilegaSensitivityMode;
  lots?: number;
  brokerConfig?: ServerBrokerConfig | null;
}): Promise<NiftyBacktestResult> {
  const symbol = assertAllowedIndexOiSymbol(params.symbol ?? 'NIFTY');
  if (!symbol) {
    throw new Error('Index OI backtester is strictly restricted to NIFTY and SENSEX only.');
  }

  const timeframe: '15m' | '1h' | '1d' =
    params.timeframe === '1h' || params.timeframe === '1d' ? params.timeframe : '15m';
  const range = timeframe === '15m' ? '59d' : timeframe === '1h' ? '6mo' : '2y';

  const brokerMeta = params.brokerConfig
    ? {
        brokerId: params.brokerConfig.brokerId,
        apiKey: params.brokerConfig.apiKey,
        accessToken: params.brokerConfig.accessToken,
      }
    : undefined;

  const chart = await getChartOhlcvDataset({
    symbol: resolveIndexChartSymbol(symbol),
    interval: timeframe,
    range,
    brokerMeta,
  });

  return runNiftyIndexBacktest({
    symbol,
    bars: chart.bars,
    timeframe,
    mode: params.mode ?? 'REGIME_ADAPTIVE',
    vehicle: params.vehicle ?? 'ATM_OPTION_PROXY',
    hilegaMode: params.hilegaMode ?? 'BALANCED_EARLY',
    lots: params.lots ?? 1,
  });
}
