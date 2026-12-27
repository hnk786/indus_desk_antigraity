import express from 'express';
import type { MarketDataset } from '../../src/types/market.ts';
import { getOhlcvWarehouseDb } from '../db/ohlcvWarehouseDb.ts';
import { classifyMarketRegime } from '../engines/marketRegimeEngine.ts';
import {
  classifyWeinsteinStage,
  computeVolumeAtPrice,
  scoreMtfConfluence,
} from '../engines/mtfStageEngine.ts';
import { evaluateFundamentalAlpha } from '../engines/fundamentalAlphaEngine.ts';
import { synthesizeFourPillars } from '../engines/crossPillarSynthesisEngine.ts';
import { getGlobalPulseSnapshot } from '../services/globalPulseService.ts';

export function createIntelligenceRouter(getDataset: () => MarketDataset): express.Router {
  const router = express.Router();

  router.get('/global-pulse', async (req, res) => {
    const force = req.query.refresh === 'true';
    const snap = await getGlobalPulseSnapshot(force);
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.status(200).json(snap);
  });

  router.get('/regime', async (_req, res) => {
    const ds = getDataset();
    const stocks = ds.stocks ?? [];
    const total = Math.max(1, stocks.length);
    const pctAbove50Dma = (stocks.filter((s) => s.above50Dma).length / total) * 100;
    const pctAbove200Dma = (stocks.filter((s) => s.above200Dma).length / total) * 100;
    const advancesPct = (stocks.filter((s) => (s.change1dPct ?? 0) > 0).length / total) * 100;
    const global = await getGlobalPulseSnapshot(false);
    const regime = classifyMarketRegime({
      pctAbove50Dma,
      pctAbove200Dma,
      indiaVix: global.indiaVix,
      advancesPct,
    });
    res.setHeader('Cache-Control', 'public, max-age=120');
    res.status(200).json({ ok: true, asOfIso: new Date().toISOString(), regime, globalRiskScore: global.riskScore });
  });

  router.get('/macro-transmission', async (_req, res) => {
    const global = await getGlobalPulseSnapshot(false);
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.status(200).json({ ok: true, asOfIso: global.asOfIso, ...global.transmission });
  });

  router.get('/stock/:ticker', async (req, res) => {
    const ticker = String(req.params.ticker || '').trim().toUpperCase();
    const ds = getDataset();
    const stock = ds.stocks.find((s) => s.ticker.toUpperCase() === ticker);
    if (!stock) {
      res.status(404).json({ ok: false, error: `Ticker ${ticker} not found in loaded dataset.` });
      return;
    }

    // Local SQLite bars for Stage-2, MTF & VAP (0 API calls)
    let dailyCloses: number[] = [];
    let barsForVap: Array<{ close: number; high?: number; low?: number; volume?: number }> = [];
    try {
      const db = getOhlcvWarehouseDb();
      const rows = db
        .prepare(
          `SELECT close, high, low, volume FROM ohlcv_bars
           WHERE symbol = ? AND interval = '1d'
           ORDER BY ts_ms ASC LIMIT 260`
        )
        .all(ticker) as Array<{ close: number; high: number; low: number; volume: number }>;
      dailyCloses = rows.map((r) => Number(r.close));
      barsForVap = rows.slice(-90).map((r) => ({
        close: Number(r.close),
        high: Number(r.high),
        low: Number(r.low),
        volume: Number(r.volume),
      }));
    } catch {
      // gracefully fallback to StockRecord flags
    }

    const stage = classifyWeinsteinStage(dailyCloses);
    const vap = computeVolumeAtPrice(barsForVap, 16);
    const mtfTrends: Array<'BULL' | 'BEAR' | 'NEUTRAL'> = [
      stock.change1dPct > 0.4 ? 'BULL' : stock.change1dPct < -0.4 ? 'BEAR' : 'NEUTRAL',
      stock.change1mPct > 1.5 ? 'BULL' : stock.change1mPct < -1.5 ? 'BEAR' : 'NEUTRAL',
      stock.above50Dma ? 'BULL' : 'BEAR',
      stock.above200Dma ? 'BULL' : 'BEAR',
      stage.stage === 2 ? 'BULL' : stage.stage === 4 ? 'BEAR' : 'NEUTRAL',
    ];
    const mtf = scoreMtfConfluence(mtfTrends);

    const sf = stock.statementFundamentals;
    const fundamental = evaluateFundamentalAlpha({
      quarterlyRevYoYPct: sf?.quarterlyRevYoYPct,
      quarterlyPatYoYPct: sf?.quarterlyPatYoYPct,
      revCagr3yPct: stock.revenueCagr3yPct,
      patCagr3yPct: stock.patCagr3yPct,
      rocePct: stock.rocePct,
      roePct: stock.roePct,
      opmPct: stock.opmPct,
      quarterlyOpmLatestPct: sf?.quarterlyOpmLatestPct,
      fwdPe: stock.fwdPe,
      deliveryPct: stock.deliveryPct,
      receivableDaysCurrent: sf?.receivableDaysCurrent,
      receivableDaysPrior: sf?.receivableDaysPrior,
      fcfPositive: typeof sf?.ttmFcfCr === 'number' ? sf.ttmFcfCr > 0 : null,
    });

    const global = await getGlobalPulseSnapshot(false);
    const sectorMatch = global.transmission.sectorImpacts.find((si) =>
      (stock.sector || '').toLowerCase().includes(si.sector.split(' ')[0].toLowerCase())
    );
    const macroScore = sectorMatch ? Math.round(50 + sectorMatch.netScore * 0.5) : 50;
    const globalNormalized = Math.round((global.riskScore + 100) / 2);

    const synthesis = synthesizeFourPillars({
      technicalScore: mtf.score,
      fundamentalScore: fundamental.score,
      macroScore,
      globalScore: globalNormalized,
      technicalNote: `${stage.label} · MTF ${mtf.bias}`,
      fundamentalNote: `${fundamental.compounderTag} · AQ ${fundamental.accountingQualityScore}/100`,
      macroNote: sectorMatch ? `${sectorMatch.sector} ${sectorMatch.bias}` : 'Neutral sector macro transmission',
      globalNote: `Global ${global.riskLabel} (${global.riskScore >= 0 ? '+' : ''}${global.riskScore})`,
    });

    res.status(200).json({
      ok: true,
      ticker,
      stage,
      mtf,
      vap,
      fundamental,
      macroSectorImpact: sectorMatch ?? null,
      globalRiskScore: global.riskScore,
      synthesis,
    });
  });

  return router;
}
