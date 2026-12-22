import type { ChartInterval, ChartOhlcvBar } from '../../src/types/market.ts';
import { listWarehouseSymbols } from '../db/ohlcvWarehouseDb.ts';
import {
  upsertMaterializationJob,
  upsertSetupSignals,
  type SetupEngineId,
  type UnifiedSetupSignalRow,
} from '../db/setupAnalyticsDb.ts';
import { computeAltronMacdSeries, computeAltronTrendSeries } from '../engines/altronEngine.ts';
import { evaluateHilegaMilegaSeries, type HilegaSensitivityMode } from '../engines/hilegaMilegaEngine.ts';
import { classifyHmOptionSignalFamily } from '../db/hilegaOptionStatsDb.ts';
import { isAnyFnoEligibleSymbol } from './fnoInstrumentResolver.ts';
import { getLocalOrDerivedBars } from './ohlcvResampler.ts';
import { IST_OFFSET_MS } from './nseMarketClock.ts';

export interface MaterializationStatus {
  running: boolean;
  engines: SetupEngineId[];
  timeframes: ChartInterval[];
  symbolsTotal: number;
  symbolsDone: number;
  signalsWritten: number;
  currentSymbol: string | null;
  startedAtIso: string | null;
  finishedAtIso: string | null;
  lastError: string | null;
}

const matState: MaterializationStatus = {
  running: false,
  engines: ['ALTRON', 'HILEGA'],
  timeframes: ['15m', '1h', '4h', '1d', '1w'],
  symbolsTotal: 0,
  symbolsDone: 0,
  signalsWritten: 0,
  currentSymbol: null,
  startedAtIso: null,
  finishedAtIso: null,
  lastError: null,
};

export function getMaterializationStatus(): MaterializationStatus {
  return { ...matState };
}

function toIstDateTime(tsMs: number): { dateIst: string; timeIst: string } {
  const ist = new Date(tsMs + IST_OFFSET_MS);
  const iso = ist.toISOString();
  return { dateIst: iso.slice(0, 10), timeIst: iso.slice(11, 16) };
}

function round2(n: number): number {
  return Number(n.toFixed(2));
}

function computeForwardOutcomes(
  bars: ChartOhlcvBar[],
  entryIdx: number,
  side: 'LONG' | 'SHORT',
  entryPrice: number,
  stopLoss: number | null
): Pick<
  UnifiedSetupSignalRow,
  | 'fwd1bPct'
  | 'fwd3bPct'
  | 'fwd5bPct'
  | 'fwd10bPct'
  | 'fwd20bPct'
  | 'mfePct'
  | 'maePct'
  | 'rMultiple'
  | 'hit1r'
  | 'hit2r'
  | 'hit3r'
  | 'isWin'
> {
  const dir = side === 'LONG' ? 1 : -1;
  const pctAt = (offset: number): number | null => {
    const idx = entryIdx + offset;
    if (idx >= bars.length || entryPrice <= 0) return null;
    return round2(((bars[idx].close - entryPrice) / entryPrice) * 100 * dir);
  };

  const horizonEnd = Math.min(bars.length - 1, entryIdx + 20);
  if (horizonEnd <= entryIdx || entryPrice <= 0) {
    return {
      fwd1bPct: null,
      fwd3bPct: null,
      fwd5bPct: null,
      fwd10bPct: null,
      fwd20bPct: null,
      mfePct: null,
      maePct: null,
      rMultiple: null,
      hit1r: false,
      hit2r: false,
      hit3r: false,
      isWin: null,
    };
  }

  let bestFav = 0;
  let worstAdv = 0;
  for (let i = entryIdx + 1; i <= horizonEnd; i++) {
    const b = bars[i];
    const fav =
      side === 'LONG'
        ? ((b.high - entryPrice) / entryPrice) * 100
        : ((entryPrice - b.low) / entryPrice) * 100;
    const adv =
      side === 'LONG'
        ? ((b.low - entryPrice) / entryPrice) * 100
        : ((entryPrice - b.high) / entryPrice) * 100;
    if (fav > bestFav) bestFav = fav;
    if (adv < worstAdv) worstAdv = adv;
  }

  const riskPct =
    stopLoss != null && stopLoss > 0
      ? Math.max(0.25, Math.abs(((entryPrice - stopLoss) / entryPrice) * 100))
      : 1.5;
  const favR = bestFav / riskPct;
  const fwd5 = pctAt(5);
  const fwd10 = pctAt(10);
  const evalRet = fwd5 ?? fwd10 ?? pctAt(1);
  const rMultiple = evalRet != null ? round2(evalRet / riskPct) : null;

  return {
    fwd1bPct: pctAt(1),
    fwd3bPct: pctAt(3),
    fwd5bPct: fwd5,
    fwd10bPct: fwd10,
    fwd20bPct: pctAt(20),
    mfePct: round2(bestFav),
    maePct: round2(worstAdv),
    rMultiple,
    hit1r: favR >= 1,
    hit2r: favR >= 2,
    hit3r: favR >= 3,
    isWin: evalRet != null ? evalRet > 0 : null,
  };
}

export function materializeAltronSignalsOnBars(params: {
  symbol: string;
  timeframe: string;
  bars: ChartOhlcvBar[];
  sourceData: string;
  sector?: string | null;
}): UnifiedSetupSignalRow[] {
  const { symbol, timeframe, bars, sourceData, sector } = params;
  if (bars.length < 60) return [];

  const trend = computeAltronTrendSeries(bars, 3, 10);
  const macd = computeAltronMacdSeries(bars);
  const isFno = isAnyFnoEligibleSymbol(symbol);
  const nowIso = new Date().toISOString();
  const out: UnifiedSetupSignalRow[] = [];

  for (let i = 51; i < bars.length; i++) {
    const cur = trend[i]?.val ?? 0;
    const prev = trend[i - 1]?.val ?? 0;
    const m = macd[i]?.val ?? 0;
    if (cur === 0 || cur === prev) continue;

    const side: 'LONG' | 'SHORT' = cur > 0 ? 'LONG' : 'SHORT';
    const macdAligned = (side === 'LONG' && m > 0) || (side === 'SHORT' && m < 0);
    const stars = macdAligned ? 6 : 5;
    const entryPrice = bars[i].close;
    const stopLoss =
      side === 'LONG'
        ? round2(Math.min(bars[i].low, bars[i - 1].low))
        : round2(Math.max(bars[i].high, bars[i - 1].high));
    const risk = Math.max(entryPrice * 0.005, Math.abs(entryPrice - stopLoss));
    const targetPrice =
      side === 'LONG' ? round2(entryPrice + risk * 2) : round2(entryPrice - risk * 2);

    const tsMs = bars[i].timestamp > 1e12 ? bars[i].timestamp : bars[i].timestamp * 1000;
    const { dateIst, timeIst } = toIstDateTime(tsMs);
    const outcomes = computeForwardOutcomes(bars, i, side, entryPrice, stopLoss);

    out.push({
      engine: 'ALTRON',
      symbol: symbol.toUpperCase(),
      timeframe,
      mode: 'TREND_ST_EMA50',
      barTsMs: tsMs,
      tradeDateIst: dateIst,
      entryTimeIst: timeIst,
      side,
      signalName:
        side === 'LONG'
          ? macdAligned
            ? 'ALTRON_LONG_CONFIRMED'
            : 'ALTRON_LONG_FLIP'
          : macdAligned
            ? 'ALTRON_SHORT_CONFIRMED'
            : 'ALTRON_SHORT_FLIP',
      signalFamily: macdAligned ? 'TREND_CONFIRMED' : 'TREND_FLIP',
      stars,
      entryPrice: round2(entryPrice),
      stopLoss,
      targetPrice,
      sector: sector ?? null,
      isFno,
      vgmScore: null,
      vgmGrade: null,
      rrgQuadrant: null,
      intelAlignment: null,
      intelScore: null,
      sourceData,
      ...outcomes,
      updatedAtIso: nowIso,
    });
  }

  return out;
}

export function materializeHilegaSignalsOnBars(params: {
  symbol: string;
  timeframe: string;
  bars: ChartOhlcvBar[];
  sourceData: string;
  mode?: HilegaSensitivityMode;
  sector?: string | null;
}): UnifiedSetupSignalRow[] {
  const { symbol, timeframe, bars, sourceData, sector } = params;
  const mode: HilegaSensitivityMode = params.mode ?? 'STATE_MACHINE';
  if (bars.length < 40) return [];

  const points = evaluateHilegaMilegaSeries(
    bars.map((b) => ({
      time: b.timestamp > 1e12 ? Math.floor(b.timestamp / 1000) : b.timestamp,
      open: b.open,
      high: b.high,
      low: b.low,
      close: b.close,
      volume: b.volume,
    })),
    { mode }
  );

  const isFno = isAnyFnoEligibleSymbol(symbol);
  const nowIso = new Date().toISOString();
  const out: UnifiedSetupSignalRow[] = [];

  for (let i = 25; i < points.length; i++) {
    const p = points[i];
    if (!p.signal || p.signal === 'NEUTRAL' || p.signal === 'SQUEEZE_SKIP') continue;
    if (p.side !== 'LONG' && p.side !== 'SHORT') continue;
    if (
      p.signal === 'EXIT_LONG' ||
      p.signal === 'EXIT_SHORT' ||
      p.signal === 'EARLY_FULL_EXIT' ||
      p.signal === 'FULL_EXIT'
    ) {
      continue;
    }

    const entryPrice = bars[i].close;
    const atr = p.atr14 && p.atr14 > 0 ? p.atr14 : entryPrice * 0.015;
    const stopLoss =
      p.side === 'LONG' ? round2(entryPrice - atr * 1.5) : round2(entryPrice + atr * 1.5);
    const targetPrice =
      p.side === 'LONG' ? round2(entryPrice + atr * 3) : round2(entryPrice - atr * 3);
    const tsMs = bars[i].timestamp > 1e12 ? bars[i].timestamp : bars[i].timestamp * 1000;
    const { dateIst, timeIst } = toIstDateTime(tsMs);
    const outcomes = computeForwardOutcomes(bars, i, p.side, entryPrice, stopLoss);
    const family = classifyHmOptionSignalFamily(p.signal);
    const stars = family === 'REVERSAL' || family === 'BREAKOUT' ? 5 : 4;

    out.push({
      engine: 'HILEGA',
      symbol: symbol.toUpperCase(),
      timeframe,
      mode,
      barTsMs: tsMs,
      tradeDateIst: dateIst,
      entryTimeIst: timeIst,
      side: p.side,
      signalName: p.signal,
      signalFamily: family,
      stars,
      entryPrice: round2(entryPrice),
      stopLoss,
      targetPrice,
      sector: sector ?? null,
      isFno,
      vgmScore: null,
      vgmGrade: null,
      rrgQuadrant: null,
      intelAlignment: null,
      intelScore: null,
      sourceData,
      ...outcomes,
      updatedAtIso: nowIso,
    });
  }

  return out;
}

/**
 * Pure offline materializer: reads ONLY from ohlcv_warehouse.db + ohlcvResampler.ts.
 * Makes ZERO broker or network API calls.
 */
export async function runOfflineMaterialization(params?: {
  engines?: SetupEngineId[];
  timeframes?: ChartInterval[];
  symbols?: string[];
  limitSymbols?: number;
  warehouseDbPath?: string;
  analyticsDbPath?: string;
  sync?: boolean;
}): Promise<{ ok: boolean; started: boolean; status: MaterializationStatus; message: string }> {
  if (matState.running && !params?.sync) {
    return {
      ok: true,
      started: false,
      status: getMaterializationStatus(),
      message: 'Materialization is already running.',
    };
  }

  const engines: SetupEngineId[] =
    params?.engines && params.engines.length > 0 ? params.engines : ['ALTRON', 'HILEGA'];
  const timeframes: ChartInterval[] =
    params?.timeframes && params.timeframes.length > 0
      ? params.timeframes
      : ['15m', '1h', '4h', '1d', '1w'];

  const symbols =
    params?.symbols && params.symbols.length > 0
      ? params.symbols.map((s) => s.trim().toUpperCase())
      : listWarehouseSymbols({
          limit: params?.limitSymbols ?? 500,
          customPath: params?.warehouseDbPath,
        });

  matState.running = true;
  matState.engines = engines;
  matState.timeframes = timeframes;
  matState.symbolsTotal = symbols.length;
  matState.symbolsDone = 0;
  matState.signalsWritten = 0;
  matState.currentSymbol = null;
  matState.startedAtIso = new Date().toISOString();
  matState.finishedAtIso = null;
  matState.lastError = null;

  const runLoop = () => {
    try {
      for (const symbol of symbols) {
        matState.currentSymbol = symbol;
        for (const tf of timeframes) {
          const { bars, source } = getLocalOrDerivedBars({
            symbol,
            interval: tf,
            minBars: 40,
            customPath: params?.warehouseDbPath,
          });
          if (bars.length < 40) continue;

          if (engines.includes('ALTRON')) {
            const rows = materializeAltronSignalsOnBars({
              symbol,
              timeframe: tf,
              bars,
              sourceData: source,
            });
            if (rows.length > 0) {
              matState.signalsWritten += upsertSetupSignals(rows, params?.analyticsDbPath);
            }
            const lastTs = bars[bars.length - 1].timestamp;
            upsertMaterializationJob(
              {
                engine: 'ALTRON',
                symbol,
                timeframe: tf,
                mode: 'TREND_ST_EMA50',
                lastBarTsMs: lastTs > 1e12 ? lastTs : lastTs * 1000,
                signalsCount: rows.length,
                updatedAtIso: new Date().toISOString(),
              },
              params?.analyticsDbPath
            );
          }

          if (engines.includes('HILEGA')) {
            const rows = materializeHilegaSignalsOnBars({
              symbol,
              timeframe: tf,
              bars,
              sourceData: source,
            });
            if (rows.length > 0) {
              matState.signalsWritten += upsertSetupSignals(rows, params?.analyticsDbPath);
            }
            const lastTs = bars[bars.length - 1].timestamp;
            upsertMaterializationJob(
              {
                engine: 'HILEGA',
                symbol,
                timeframe: tf,
                mode: 'STATE_MACHINE',
                lastBarTsMs: lastTs > 1e12 ? lastTs : lastTs * 1000,
                signalsCount: rows.length,
                updatedAtIso: new Date().toISOString(),
              },
              params?.analyticsDbPath
            );
          }
        }
        matState.symbolsDone += 1;
      }
    } catch (err) {
      matState.lastError = err instanceof Error ? err.message : 'Materialization failed';
    } finally {
      matState.running = false;
      matState.currentSymbol = null;
      matState.finishedAtIso = new Date().toISOString();
    }
  };

  if (params?.sync) {
    runLoop();
    return {
      ok: true,
      started: true,
      status: getMaterializationStatus(),
      message: `Materialized ${matState.signalsWritten} signals across ${symbols.length} symbols (0 broker API calls).`,
    };
  }

  setImmediate(runLoop);
  return {
    ok: true,
    started: true,
    status: getMaterializationStatus(),
    message: `Started offline materialization for ${symbols.length} symbols × ${timeframes.length} TFs (0 broker API calls).`,
  };
}
