import express from 'express';
import { getDynamicFnoTickers, NIFTY_50_TICKERS } from '../../src/data/nseUniverses.ts';
import type { ChartOhlcvBar } from '../../src/types/market.ts';
import { runSuite5Analysis } from '../../src/indicators/suite5/engine.ts';
import {
  DEFAULT_SUITE5_CONFIG,
  type Suite5AnalysisResult,
  type Suite5Bar,
  type Suite5Config,
  type Suite5ScanRow,
  type Suite5TimeframeKey,
} from '../../src/indicators/suite5/types.ts';
import { getOhlcvWarehouseDb } from '../db/ohlcvWarehouseDb.ts';
import { createRequireOwnerMiddleware } from '../middleware/requireOwner.ts';
import { getChartOhlcvDataset } from '../services/chartDataService.ts';
import { getGlobalPulseSnapshot } from '../services/globalPulseService.ts';
import { telegramBotService } from '../services/telegramBotService.ts';

const suite5Cache = new Map<string, { expiresAt: number; payload: { ok: true; data: Suite5AnalysisResult; cached: boolean } }>();
const scanCache = new Map<string, { expiresAt: number; payload: { ok: true; universe: string; scanned: number; elapsedMs: number; rows: Suite5ScanRow[]; cached: boolean } }>();

function toSuite5Bars(bars: ChartOhlcvBar[] | undefined): Suite5Bar[] {
  if (!bars || bars.length === 0) return [];
  return bars.map((b) => ({
    timestamp: b.timestamp,
    open: b.open,
    high: b.high,
    low: b.low,
    close: b.close,
    volume: b.volume ?? 0,
  }));
}

function resampleTo4h(h1Bars: Suite5Bar[]): Suite5Bar[] {
  const sorted = [...h1Bars].sort((a, b) => a.timestamp - b.timestamp);
  const out: Suite5Bar[] = [];
  for (let i = 0; i < sorted.length; i += 4) {
    const chunk = sorted.slice(i, i + 4);
    if (chunk.length === 0) continue;
    out.push({
      timestamp: chunk[0].timestamp,
      open: chunk[0].open,
      high: Math.max(...chunk.map((c) => c.high)),
      low: Math.min(...chunk.map((c) => c.low)),
      close: chunk[chunk.length - 1].close,
      volume: chunk.reduce((s, c) => s + (c.volume ?? 0), 0),
    });
  }
  return out;
}

function resampleDaily(dailyBars: Suite5Bar[], mode: 'W' | 'M'): Suite5Bar[] {
  const sorted = [...dailyBars].sort((a, b) => a.timestamp - b.timestamp);
  const buckets = new Map<string, Suite5Bar[]>();
  for (const b of sorted) {
    const d = new Date(b.timestamp + 5.5 * 60 * 60 * 1000);
    let key: string;
    if (mode === 'M') {
      key = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
    } else {
      const jan1 = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
      const weekNum = Math.ceil((((d.getTime() - jan1.getTime()) / 86_400_000) + jan1.getUTCDay() + 1) / 7);
      key = `${d.getUTCFullYear()}-W${String(weekNum).padStart(2, '0')}`;
    }
    const list = buckets.get(key) ?? [];
    list.push(b);
    buckets.set(key, list);
  }
  const out: Suite5Bar[] = [];
  for (const chunk of buckets.values()) {
    out.push({
      timestamp: chunk[0].timestamp,
      open: chunk[0].open,
      high: Math.max(...chunk.map((c) => c.high)),
      low: Math.min(...chunk.map((c) => c.low)),
      close: chunk[chunk.length - 1].close,
      volume: chunk.reduce((s, c) => s + (c.volume ?? 0), 0),
    });
  }
  return out.sort((a, b) => a.timestamp - b.timestamp);
}

function loadWarehouseBars(symbol: string, interval: string, limit: number): Suite5Bar[] {
  const db = getOhlcvWarehouseDb();
  const rows = db
    .prepare(
      `SELECT ts_ms as timestamp, open, high, low, close, volume FROM ohlcv_bars WHERE symbol = ? AND interval = ? ORDER BY ts_ms DESC LIMIT ?`,
    )
    .all(symbol, interval, limit) as unknown as Suite5Bar[];
  return rows.reverse();
}

function buildSentimentProxies(pulse: Awaited<ReturnType<typeof getGlobalPulseSnapshot>> | null) {
  const qById = new Map((pulse?.quotes ?? []).map((q) => [q.id, q]));
  const findQuote = (ids: string[]) => {
    for (const id of ids) {
      const q = qById.get(id);
      if (q) return q;
    }
    return null;
  };
  const vixQ = findQuote(['INDIA_VIX']);
  const niftyQ = findQuote(['NIFTY', 'NIFTY50']);
  const usdQ = findQuote(['USDINR']);
  const bnfQ = findQuote(['BANKNIFTY']);
  return [
    { id: 'INDIA_VIX', label: 'VIX', price: vixQ?.price ?? null, chgPct: vixQ?.changePct ?? null, invertRiskOff: true, weight: 1 },
    { id: 'NIFTY', label: 'NIFTY', price: niftyQ?.price ?? null, chgPct: niftyQ?.changePct ?? null, invertRiskOff: false, weight: 1 },
    { id: 'USDINR', label: 'USDINR', price: usdQ?.price ?? null, chgPct: usdQ?.changePct ?? null, invertRiskOff: true, weight: 1 },
    { id: 'BANKNIFTY', label: 'BNF', price: bnfQ?.price ?? null, chgPct: bnfQ?.changePct ?? null, invertRiskOff: false, weight: 1 },
  ];
}

export interface Suite5BatchScanPayload {
  ok: true;
  universe: 'NIFTY50' | 'FNO_ALL';
  scanned: number;
  elapsedMs: number;
  rows: Suite5ScanRow[];
  cached: boolean;
}

export async function runSuite5BatchScan(
  universe: 'NIFTY50' | 'FNO_ALL' = 'NIFTY50',
  forceRefresh = false,
): Promise<Suite5BatchScanPayload> {
  const cacheKey = `${universe}`;
  const hit = scanCache.get(cacheKey);
  if (!forceRefresh && hit && hit.expiresAt > Date.now()) {
    return { ...hit.payload, universe, cached: true };
  }

  const t0 = Date.now();
  const pulse = await getGlobalPulseSnapshot().catch(() => null);
  const sentimentProxies = buildSentimentProxies(pulse);
  const tickers = universe === 'FNO_ALL' ? getDynamicFnoTickers() : NIFTY_50_TICKERS;
  const rows: Suite5ScanRow[] = [];

  for (const sym of tickers) {
    const dBars = loadWarehouseBars(sym, '1d', 260);
    if (dBars.length < 30) continue;
    const h1Bars = loadWarehouseBars(sym, '1h', 160);
    const m15Bars = loadWarehouseBars(sym, '15m', 180);
    const m5Bars = loadWarehouseBars(sym, '5m', 180);
    const mtfBars: Partial<Record<Suite5TimeframeKey, Suite5Bar[]>> = {
      M: resampleDaily(dBars, 'M'),
      W: resampleDaily(dBars, 'W'),
      D: dBars,
      '240': resampleTo4h(h1Bars),
      '60': h1Bars,
      '15': m15Bars,
      '5': m5Bars,
    };
    const out = runSuite5Analysis({
      symbol: sym,
      chartInterval: '1d',
      chartBars: dBars,
      mtfBars,
      sentimentProxies,
      config: DEFAULT_SUITE5_CONFIG,
    });

    const byTf = new Map(out.rows.map((r) => [r.tf, r]));
    const rD = byTf.get('D');
    const rH1 = byTf.get('60');
    const rM15 = byTf.get('15');
    const rM5 = byTf.get('5');
    const sigPriority = [rM5?.signal, rM15?.signal, rH1?.signal, rD?.signal].find(
      (s) => s && s !== '-',
    ) ?? '-';

    rows.push({
      symbol: sym,
      spotPrice: out.spotPrice,
      score: out.score,
      maxScore: out.maxScore,
      bias: out.bias,
      bullCount: out.bullCount,
      bearCount: out.bearCount,
      cascade: Math.max(out.bullCascade, out.bearCascade),
      avgSQ: out.avgSQ,
      emaAlign: rD?.emaAlign ?? 'Mix',
      signal1d: rD?.signal ?? '-',
      signal1h: rH1?.signal ?? '-',
      signal15m: rM15?.signal ?? '-',
      signal5m: rM5?.signal ?? '-',
      fibZoneLabel: out.chartFibZoneLabel,
      fibDir: out.chartFibDir,
      gradeBull: out.gradeBull,
      gradeBear: out.gradeBear,
      regime: out.position.regimeTxt,
      activeSignal: sigPriority,
    });
  }

  rows.sort((a, b) => Math.abs(b.score) - Math.abs(a.score) || b.avgSQ - a.avgSQ);
  const payload: Suite5BatchScanPayload = {
    ok: true,
    universe,
    scanned: rows.length,
    elapsedMs: Date.now() - t0,
    rows,
    cached: false,
  };
  scanCache.set(cacheKey, { expiresAt: Date.now() + 60_000, payload });
  return payload;
}

export function createSuite5Router(): express.Router {
  const router = express.Router();
  const requireOwner = createRequireOwnerMiddleware();

  router.get('/analyze', async (req, res) => {
    try {
      const symbol = String(req.query.symbol ?? 'NIFTY 50').trim().toUpperCase();
      const chartInterval = String(req.query.interval ?? '1d').toLowerCase();
      const rtMtf = String(req.query.rtMtf ?? 'false') === 'true';
      const pnUsePct = String(req.query.pnUsePct ?? 'true') !== 'false';
      const acctSize = Math.max(1000, Number(req.query.acctSize ?? 100000) || 100000);
      const riskPct = Math.max(0.05, Math.min(25, Number(req.query.riskPct ?? 1) || 1));
      const lotSize = Math.max(1, Math.round(Number(req.query.lotSize ?? 1) || 1));
      const sessFilter = String(req.query.sessFilter ?? 'false') === 'true';
      const eodExit = String(req.query.eodExit ?? 'false') === 'true';
      const forceRefresh = String(req.query.refresh ?? 'false') === 'true';

      const fastLen = Math.max(2, Math.min(50, Number(req.query.fastLen ?? 12) || 12));
      const slowLen = Math.max(5, Math.min(100, Number(req.query.slowLen ?? 26) || 26));
      const signalLen = Math.max(2, Math.min(50, Number(req.query.signalLen ?? 9) || 9));
      const rawOv = String(req.query.pnOvSel ?? 'None');
      const pnOvSel = (['None', 'M', 'W', 'D', '240', '60', '15', '5'].includes(rawOv)
        ? rawOv
        : 'None') as Suite5Config['pnOvSel'];
      const rawGrade = String(req.query.minGrade ?? 'Off');
      const minGrade = (['Off', 'B', 'A'].includes(rawGrade) ? rawGrade : 'Off') as Suite5Config['minGrade'];
      const rawReg = String(req.query.regimeMode ?? 'Off');
      const regimeMode = (['Off', 'Block RANGE', 'Block RANGE + VOLATILE'].includes(rawReg)
        ? rawReg
        : 'Off') as Suite5Config['regimeMode'];
      const rawFib = String(req.query.fibGate ?? 'Off');
      const fibGate = (['Off', 'Golden (38.2-61.8)', 'Wide (23.6-78.6)'].includes(rawFib)
        ? rawFib
        : 'Off') as Suite5Config['fibGate'];
      const rawSn = String(req.query.snGate ?? 'Off');
      const snGate = (['Off', 'Block counter-sentiment', 'Only with sentiment'].includes(rawSn)
        ? rawSn
        : 'Off') as Suite5Config['snGate'];
      const beAfterT1 = String(req.query.beAfterT1 ?? 'true') !== 'false';
      const trailStop = String(req.query.trailStop ?? 'true') !== 'false';
      const partialPct = Math.max(5, Math.min(95, Number(req.query.partialPct ?? 50) || 50));
      const macdFilterMode =
        String(req.query.macdFilterMode ?? 'Strict (3/3)') === 'Relaxed (2/3)'
          ? 'Relaxed (2/3)'
          : 'Strict (3/3)';

      const cacheKey = `${symbol}|${chartInterval}|${rtMtf}|${pnUsePct}|${acctSize}|${riskPct}|${lotSize}|${sessFilter}|${eodExit}|${fastLen}|${slowLen}|${signalLen}|${pnOvSel}|${minGrade}|${regimeMode}|${fibGate}|${snGate}|${beAfterT1}|${trailStop}|${partialPct}|${macdFilterMode}`;
      const hit = suite5Cache.get(cacheKey);
      if (!forceRefresh && hit && hit.expiresAt > Date.now()) {
        return res.json({ ...hit.payload, cached: true });
      }

      const [dRes, h1Res, m15Res, m5Res, pulse] = await Promise.all([
        getChartOhlcvDataset({ symbol, interval: '1d', range: '2y', forceRefresh }).catch(() => null),
        getChartOhlcvDataset({ symbol, interval: '1h', range: '60d', forceRefresh }).catch(() => null),
        getChartOhlcvDataset({ symbol, interval: '15m', range: '15d', forceRefresh }).catch(() => null),
        getChartOhlcvDataset({ symbol, interval: '5m', range: '10d', forceRefresh }).catch(() => null),
        getGlobalPulseSnapshot(forceRefresh).catch(() => null),
      ]);

      const dBars = toSuite5Bars(dRes?.bars);
      const wBars = resampleDaily(dBars, 'W');
      const mBars = resampleDaily(dBars, 'M');
      const h1Bars = toSuite5Bars(h1Res?.bars);
      const h4Bars = resampleTo4h(h1Bars);
      const m15Bars = toSuite5Bars(m15Res?.bars);
      const m5Bars = toSuite5Bars(m5Res?.bars);

      const mtfBars: Partial<Record<Suite5TimeframeKey, Suite5Bar[]>> = {
        M: mBars,
        W: wBars,
        D: dBars,
        '240': h4Bars,
        '60': h1Bars,
        '15': m15Bars,
        '5': m5Bars,
      };

      const chartBars =
        chartInterval === '5m'
          ? m5Bars
          : chartInterval === '15m'
            ? m15Bars
            : chartInterval === '1h' || chartInterval === '60'
              ? h1Bars
              : chartInterval === '4h' || chartInterval === '240'
                ? h4Bars
                : chartInterval === '1wk' || chartInterval === 'w'
                  ? wBars
                  : chartInterval === '1mo' || chartInterval === 'm'
                    ? mBars
                    : dBars;

      const data = runSuite5Analysis({
        symbol,
        chartInterval,
        chartBars: chartBars.length > 0 ? chartBars : dBars,
        mtfBars,
        sentimentProxies: buildSentimentProxies(pulse),
        config: {
          ...DEFAULT_SUITE5_CONFIG,
          fastLen,
          slowLen,
          signalLen,
          pnOvSel,
          minGrade,
          regimeMode,
          fibGate,
          snGate,
          beAfterT1,
          trailStop,
          partialPct,
          macdFilterMode,
          rtMtf,
          pnUsePct,
          acctSize,
          riskPct,
          lotSize,
          sessFilter,
          eodExit,
        },
      });

      const payload = { ok: true as const, data, cached: false };
      suite5Cache.set(cacheKey, { expiresAt: Date.now() + 60_000, payload });
      res.json(payload);
    } catch (err) {
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'Suite 5 analysis failed' });
    }
  });

  /** Zero-API local SQLite batch scanner across NIFTY 50 or F&O stocks (incl. 5m TF) */
  router.get('/scan', async (req, res) => {
    try {
      const universe = String(req.query.universe ?? 'NIFTY50').toUpperCase() === 'FNO_ALL' ? 'FNO_ALL' : 'NIFTY50';
      const forceRefresh = String(req.query.refresh ?? 'false') === 'true';
      const payload = await runSuite5BatchScan(universe, forceRefresh);
      res.json(payload);
    } catch (err) {
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'Suite 5 batch scan failed' });
    }
  });

  router.post('/alert-telegram', requireOwner, async (req, res) => {
    try {
      const d = req.body?.snapshot as Suite5AnalysisResult | undefined;
      if (!d || !d.symbol) {
        return res.status(400).json({ ok: false, error: 'Missing snapshot payload' });
      }
      const lines = [
        `<b>📊 MACD SUITE 5 — ${d.symbol} (${d.chartInterval.toUpperCase()})</b>`,
        `<b>Spot:</b> ₹${d.spotPrice} | <b>Score:</b> <code>${d.score >= 0 ? '+' : ''}${d.score}/${d.maxScore}</code> | <b>Bias:</b> ${d.bias}`,
        `<b>Confluence:</b> ${d.bullCount}/${d.tfCount} Bull · <b>Cascade:</b> ${Math.max(d.bullCascade, d.bearCascade)}/${d.tfCount} · <b>Avg SQ:</b> ${d.avgSQ}/10`,
        `<b>XO Align:</b> ${d.xoAlign} | <b>Regime:</b> ${d.position.regimeTxt} | <b>Fib:</b> ${d.chartFibZoneLabel}`,
        `<b>Grade:</b> Bull ${d.gradeBull.toFixed(0)} / Bear ${d.gradeBear.toFixed(0)} | <b>Sentiment:</b> ${d.sentiment.label} (${d.sentiment.score ?? 'N/A'})`,
      ];
      if (d.position.direction) {
        lines.push(
          `<b>Active Position:</b> ${d.position.direction} · T1: ${d.position.activeT1 ?? '—'} · T2: ${d.position.activeT2 ?? '—'} · SL: ${d.position.activeSL ?? '—'}`,
        );
      }
      const sent = await telegramBotService.sendOwnerHtmlAlert(lines.join('\n'));
      res.json({ ok: true, sent });
    } catch (err) {
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'Telegram send failed' });
    }
  });

  return router;
}
