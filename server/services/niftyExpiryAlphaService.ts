import type { ChartOhlcvBar, MarketDataset } from '../../src/types/market.ts';
import {
  DEFAULT_EXPIRY_ALPHA_CONFIG,
  simulateExpiryAlphaBars,
  type ExpiryAlphaBar,
  type ExpiryAlphaConfig,
  type ExpiryAlphaIndexSymbol,
  type ExpiryAlphaSnapshot,
} from '../engines/niftyExpiryAlphaEngine.ts';
import {
  runExpiryAlphaBacktest,
  type ExpiryAlphaBacktestResult,
} from '../engines/niftyExpiryAlphaBacktester.ts';
import { getChartOhlcvDataset } from './chartDataService.ts';
import { getGlobalPulseSnapshot } from './globalPulseService.ts';
import { telegramBotService } from './telegramBotService.ts';

const liveCache = new Map<string, { expiresAt: number; payload: ExpiryAlphaLiveResponse }>();
const btCache = new Map<string, { expiresAt: number; payload: ExpiryAlphaBacktestResponse }>();

export interface ExpiryAlphaLiveResponse {
  ok: true;
  symbol: ExpiryAlphaIndexSymbol;
  barsUsed: number;
  vixSource: 'GLOBAL_PULSE' | 'DATASET' | 'DEFAULT_LOW_IV';
  snapshot: ExpiryAlphaSnapshot;
  cached: boolean;
}

export interface ExpiryAlphaBacktestResponse {
  ok: true;
  symbol: ExpiryAlphaIndexSymbol;
  result: ExpiryAlphaBacktestResult;
  cached: boolean;
}

function toAlphaBars(bars: ChartOhlcvBar[]): ExpiryAlphaBar[] {
  return bars.map((b) => ({
    timestamp: b.timestamp,
    open: b.open,
    high: b.high,
    low: b.low,
    close: b.close,
    volume: b.volume ?? 0,
  }));
}

function resolveChartSymbol(symbol: ExpiryAlphaIndexSymbol): string {
  return symbol === 'SENSEX' ? 'SENSEX' : 'NIFTY 50';
}

async function resolveIndiaVix(
  dataset: MarketDataset | null,
): Promise<{ vix: number | null; source: 'GLOBAL_PULSE' | 'DATASET' | 'DEFAULT_LOW_IV' }> {
  try {
    const pulse = await getGlobalPulseSnapshot();
    if (typeof pulse.indiaVix === 'number' && pulse.indiaVix > 0) {
      return { vix: Number(pulse.indiaVix.toFixed(2)), source: 'GLOBAL_PULSE' };
    }
  } catch {
    // Fallback below
  }
  const maybeDatasetVix = (dataset as unknown as { marketBreadth?: { indiaVix?: number } } | null)
    ?.marketBreadth?.indiaVix;
  if (typeof maybeDatasetVix === 'number' && maybeDatasetVix > 0) {
    return { vix: Number(maybeDatasetVix.toFixed(2)), source: 'DATASET' };
  }
  return { vix: null, source: 'DEFAULT_LOW_IV' };
}

export async function getExpiryAlphaLiveSnapshot(params: {
  dataset: MarketDataset | null;
  symbol?: ExpiryAlphaIndexSymbol;
  baseLots?: number;
  gammaOnlyMode?: boolean;
  holidayMonMode?: boolean;
  onlyExpiryDays?: boolean;
  optionEntryPx?: number | null;
  forceRefresh?: boolean;
}): Promise<ExpiryAlphaLiveResponse> {
  const symbol: ExpiryAlphaIndexSymbol = params.symbol === 'SENSEX' ? 'SENSEX' : 'NIFTY';
  const baseLots = Math.max(1, Math.min(100, Math.round(params.baseLots ?? 1)));
  const gammaOnlyMode = Boolean(params.gammaOnlyMode);
  const holidayMonMode = Boolean(params.holidayMonMode);
  const onlyExpiryDays = params.onlyExpiryDays !== undefined ? Boolean(params.onlyExpiryDays) : true;
  const optPx =
    typeof params.optionEntryPx === 'number' && Number.isFinite(params.optionEntryPx) && params.optionEntryPx > 0
      ? params.optionEntryPx
      : null;

  const cacheKey = `${symbol}|${baseLots}|${gammaOnlyMode}|${holidayMonMode}|${onlyExpiryDays}|${optPx ?? 'none'}`;
  const hit = liveCache.get(cacheKey);
  if (!params.forceRefresh && hit && hit.expiresAt > Date.now()) {
    return { ...hit.payload, cached: true };
  }

  const chartSymbol = resolveChartSymbol(symbol);
  const [intradayRes, dailyRes, vixRes] = await Promise.all([
    getChartOhlcvDataset({ symbol: chartSymbol, interval: '5m', range: '5d', forceRefresh: params.forceRefresh }),
    getChartOhlcvDataset({ symbol: chartSymbol, interval: '1d', range: '1mo' }),
    resolveIndiaVix(params.dataset),
  ]);

  const bars = toAlphaBars(intradayRes.bars ?? []);
  const dailyBars = toAlphaBars(dailyRes.bars ?? []);

  const cfg: Partial<ExpiryAlphaConfig> = {
    ...DEFAULT_EXPIRY_ALPHA_CONFIG,
    symbol,
    gammaOnlyMode,
    holidayMonMode,
    onlyExpiryDays,
  };

  const sim = simulateExpiryAlphaBars({
    bars,
    dailyBars,
    config: cfg,
    vixLevel: vixRes.vix,
    baseLots,
    optionEntryPx: optPx,
  });

  const payload: ExpiryAlphaLiveResponse = {
    ok: true,
    symbol,
    barsUsed: bars.length,
    vixSource: vixRes.source,
    snapshot: sim.snapshot,
    cached: false,
  };

  liveCache.set(cacheKey, { expiresAt: Date.now() + 30_000, payload });
  return payload;
}

export async function runExpiryAlphaBacktestService(params: {
  symbol?: ExpiryAlphaIndexSymbol;
  frictionPts?: number;
  onlyExpiryDays?: boolean;
  gammaOnlyMode?: boolean;
  holidayMonMode?: boolean;
  forceRefresh?: boolean;
}): Promise<ExpiryAlphaBacktestResponse> {
  const symbol: ExpiryAlphaIndexSymbol = params.symbol === 'SENSEX' ? 'SENSEX' : 'NIFTY';
  const frictionPts = Number.isFinite(params.frictionPts) ? Math.max(0, Number(params.frictionPts)) : 2;
  const onlyExpiryDays = params.onlyExpiryDays !== undefined ? Boolean(params.onlyExpiryDays) : true;
  const gammaOnlyMode = Boolean(params.gammaOnlyMode);
  const holidayMonMode = Boolean(params.holidayMonMode);

  const cacheKey = `${symbol}|${frictionPts}|${onlyExpiryDays}|${gammaOnlyMode}|${holidayMonMode}`;
  const hit = btCache.get(cacheKey);
  if (!params.forceRefresh && hit && hit.expiresAt > Date.now()) {
    return { ...hit.payload, cached: true };
  }

  const chartSymbol = resolveChartSymbol(symbol);
  const [intradayRes, dailyRes] = await Promise.all([
    getChartOhlcvDataset({ symbol: chartSymbol, interval: '5m', range: '60d', forceRefresh: params.forceRefresh }),
    getChartOhlcvDataset({ symbol: chartSymbol, interval: '1d', range: '6mo' }),
  ]);

  const bars = toAlphaBars(intradayRes.bars ?? []);
  const dailyBars = toAlphaBars(dailyRes.bars ?? []);

  const result = runExpiryAlphaBacktest({
    bars,
    dailyBars,
    frictionPts,
    config: {
      symbol,
      onlyExpiryDays,
      gammaOnlyMode,
      holidayMonMode,
    },
  });

  const payload: ExpiryAlphaBacktestResponse = {
    ok: true,
    symbol,
    result,
    cached: false,
  };

  btCache.set(cacheKey, { expiresAt: Date.now() + 5 * 60_000, payload });
  return payload;
}

export async function sendExpiryAlphaTelegramAlert(snapshot: ExpiryAlphaSnapshot): Promise<{ sent: number }> {
  const active = snapshot.activeC ?? snapshot.activeMorning;
  const lines = [
    `<b>⚡ EXPIRY ALPHA v6.0 — ${snapshot.symbol}</b>`,
    `<i>${snapshot.calendar.label}</i>`,
    ``,
    `<b>Spot:</b> ${snapshot.spotPrice.toFixed(1)} | <b>TWAP:</b> ${snapshot.twap.toFixed(1)} | <b>EMA9:</b> ${snapshot.ema9.toFixed(1)}`,
    `<b>Regime:</b> ${snapshot.regimeLabel} (Gap ${snapshot.gapPct >= 0 ? '+' : ''}${snapshot.gapPct.toFixed(2)}%)`,
    `<b>ORB (09:15–09:30):</b> ${snapshot.orbRangePct.toFixed(2)}% ${snapshot.orbNotExhausted ? '✅ OK' : '⛔ EXHAUSTED'}`,
    `<b>VIX Gate:</b> ${snapshot.vixStructure.vixLevel ?? 'N/A'} → ${snapshot.vixStructure.morningVehicle}`,
    ``,
    `<b>AG_SignalCode:</b> <code>${snapshot.agSignalCode}</code> (${snapshot.agSignalLabel})`,
    `<b>RP Multiplier:</b> <code>${snapshot.agRpMultiplier}x</code>`,
  ];

  if (active) {
    lines.push(
      ``,
      `<b>ACTIVE SLEEVE:</b> Setup ${active.sleeve} (${active.side})`,
      `<b>Entry:</b> ${active.entryPx.toFixed(1)} | <b>Spot SL:</b> ${active.slPx.toFixed(1)} | <b>T1:</b> ${active.t1Px.toFixed(1)}${active.t2Px ? ` | <b>T2:</b> ${active.t2Px.toFixed(1)}` : ''}`,
      `<b>Option Guard:</b> ${active.beMoved ? '🔒 OPTION-BE LOCKED (Move SL to Option Entry)' : '-35% Hard Option SL'}`,
    );
  }

  const sent = await telegramBotService.sendOwnerHtmlAlert(lines.join('\n'));
  return { sent };
}
