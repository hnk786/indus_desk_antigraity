import express from 'express';
import type { ChartOhlcvBar } from '../../src/types/market.ts';
import { runSuite5Analysis } from '../../src/indicators/suite5/engine.ts';
import {
  DEFAULT_SUITE5_CONFIG,
  type Suite5AnalysisResult,
  type Suite5Bar,
  type Suite5TimeframeKey,
} from '../../src/indicators/suite5/types.ts';
import { getChartOhlcvDataset } from '../services/chartDataService.ts';
import { getGlobalPulseSnapshot } from '../services/globalPulseService.ts';

const suite5Cache = new Map<string, { expiresAt: number; payload: { ok: true; data: Suite5AnalysisResult; cached: boolean } }>();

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

/** Resamples 1h bars into 4h bars cleanly (4 consecutive bars grouped chronologically) */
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

/** Resamples daily bars into Weekly or Monthly OHLCV bars (zero extra API calls) */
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

export function createSuite5Router(): express.Router {
  const router = express.Router();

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

      const cacheKey = `${symbol}|${chartInterval}|${rtMtf}|${pnUsePct}|${acctSize}|${riskPct}|${lotSize}|${sessFilter}|${eodExit}`;
      const hit = suite5Cache.get(cacheKey);
      if (!forceRefresh && hit && hit.expiresAt > Date.now()) {
        return res.json({ ...hit.payload, cached: true });
      }

      const [dRes, h1Res, m15Res, pulse] = await Promise.all([
        getChartOhlcvDataset({ symbol, interval: '1d', range: '2y', forceRefresh }).catch(() => null),
        getChartOhlcvDataset({ symbol, interval: '1h', range: '60d', forceRefresh }).catch(() => null),
        getChartOhlcvDataset({ symbol, interval: '15m', range: '15d', forceRefresh }).catch(() => null),
        getGlobalPulseSnapshot(forceRefresh).catch(() => null),
      ]);

      const dBars = toSuite5Bars(dRes?.bars);
      const wBars = resampleDaily(dBars, 'W');
      const mBars = resampleDaily(dBars, 'M');
      const h1Bars = toSuite5Bars(h1Res?.bars);
      const h4Bars = resampleTo4h(h1Bars);
      const m15Bars = toSuite5Bars(m15Res?.bars);

      const mtfBars: Partial<Record<Suite5TimeframeKey, Suite5Bar[]>> = {
        M: mBars,
        W: wBars,
        D: dBars,
        '240': h4Bars,
        '60': h1Bars,
        '15': m15Bars,
      };

      const chartBars =
        chartInterval === '15m'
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

      const sentimentProxies = [
        { id: 'INDIA_VIX', label: 'VIX', price: vixQ?.price ?? null, chgPct: vixQ?.changePct ?? null, invertRiskOff: true, weight: 1 },
        { id: 'NIFTY', label: 'NIFTY', price: niftyQ?.price ?? null, chgPct: niftyQ?.changePct ?? null, invertRiskOff: false, weight: 1 },
        { id: 'USDINR', label: 'USDINR', price: usdQ?.price ?? null, chgPct: usdQ?.changePct ?? null, invertRiskOff: true, weight: 1 },
        { id: 'BANKNIFTY', label: 'BNF', price: bnfQ?.price ?? null, chgPct: bnfQ?.changePct ?? null, invertRiskOff: false, weight: 1 },
      ];

      const data = runSuite5Analysis({
        symbol,
        chartInterval,
        chartBars: chartBars.length > 0 ? chartBars : dBars,
        mtfBars,
        sentimentProxies,
        config: {
          ...DEFAULT_SUITE5_CONFIG,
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

  return router;
}
