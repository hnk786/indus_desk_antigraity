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
import { requireOwner } from '../middleware/requireOwner.ts';
import {
  clearManualGiftOverride,
  getGiftNiftyHistory,
  getGiftNiftyIntelSnapshot,
  ingestTradingViewGiftTick,
  rotateGiftWebhookToken,
  setManualGiftOverride,
  verifyGiftWebhookToken,
} from '../services/giftNiftyService.ts';
import {
  getAlphaDecayReport,
  getExpectancyMatrix,
  getFourLayerTickerConviction,
  getSmartMoneyConvergenceReport,
} from '../services/advancedIntelService.ts';
import {
  getPremarketShockHistory,
  getPremarketShockSnapshot,
  ingestTradingViewShockTick,
} from '../services/premarketShockService.ts';

export function createIntelligenceRouter(getDataset: () => MarketDataset): express.Router {
  const router = express.Router();

  router.get('/global-pulse', async (req, res) => {
    const force = req.query.refresh === 'true';
    const snap = await getGlobalPulseSnapshot(force);
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.status(200).json(snap);
  });

  // GIFT Nifty + US India ETFs + Indian ADRs Intelligence
  router.get('/gift-nifty', async (req, res) => {
    const force = req.query.refresh === 'true';
    const snap = await getGiftNiftyIntelSnapshot(getDataset, force);
    res.setHeader('Cache-Control', 'no-store');
    res.status(200).json({ ok: true, ...snap });
  });

  router.get('/gift-nifty/history', (req, res) => {
    const limit = Number(req.query.limit ?? 60);
    const data = getGiftNiftyHistory(Number.isFinite(limit) ? limit : 60);
    res.setHeader('Cache-Control', 'no-store');
    res.status(200).json(data);
  });

  // TradingView Pro NSEIX:NIFTY1! webhook receiver (strictly token-authenticated)
  router.post('/gift-nifty/ingest', async (req, res) => {
    const headerTok = req.header('x-gift-token') || '';
    const queryTok = typeof req.query.token === 'string' ? req.query.token : '';
    const bodyTok = typeof req.body?.token === 'string' ? req.body.token : '';
    const provided = headerTok || queryTok || bodyTok;

    if (!verifyGiftWebhookToken(provided)) {
      res.status(401).json({
        ok: false,
        error: 'Unauthorized: invalid or missing GIFT Nifty webhook token.',
      });
      return;
    }

    try {
      const snap = await ingestTradingViewGiftTick({
        payload: (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>,
        getDataset,
      });
      res.status(200).json({ ok: true, source: snap.source, price: snap.price, trueGapPts: snap.trueGapPts, isDelayed: snap.isDelayed, feedLagSec: snap.feedLagSec });
    } catch (err) {
      res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Invalid webhook payload',
      });
    }
  });

  // Manual 2-second price override (matches local broker/alerts write access)
  router.post('/gift-nifty/override', async (req, res) => {
    try {
      const price = Number(req.body?.price);
      const session2Close =
        req.body?.session2Close !== undefined && req.body?.session2Close !== null && req.body?.session2Close !== ''
          ? Number(req.body.session2Close)
          : null;
      const snap = await setManualGiftOverride({
        price,
        session2Close,
        note: typeof req.body?.note === 'string' ? req.body.note : undefined,
        getDataset,
      });
      res.status(200).json({ ok: true, ...snap });
    } catch (err) {
      res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Invalid override payload',
      });
    }
  });

  router.delete('/gift-nifty/override', async (_req, res) => {
    const snap = await clearManualGiftOverride(getDataset);
    res.status(200).json({ ok: true, ...snap });
  });

  // Generate or rotate the TradingView webhook secret (owner-authenticated)
  router.post('/gift-nifty/webhook-token', requireOwner, (req, res) => {
    const publicBaseUrl =
      typeof req.body?.publicBaseUrl === 'string' ? req.body.publicBaseUrl : undefined;
    const result = rotateGiftWebhookToken(publicBaseUrl);
    res.status(200).json(result);
  });

  // Phase C: Regime-Conditioned Empirical Expectancy Matrix (read worker pool)
  router.get('/expectancy-matrix', async (req, res) => {
    try {
      const data = await getExpectancyMatrix({
        engine: typeof req.query.engine === 'string' ? req.query.engine.toUpperCase() : undefined,
        timeframe: typeof req.query.timeframe === 'string' ? req.query.timeframe : undefined,
      });
      res.setHeader('Cache-Control', 'public, max-age=180');
      res.status(200).json(data);
    } catch (err) {
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'Expectancy matrix failed.' });
    }
  });

  // Phase C: Live Signal Drift & Alpha-Decay Monitor
  router.get('/alpha-decay', async (req, res) => {
    try {
      const days = Number(req.query.days ?? 30);
      const data = await getAlphaDecayReport(Number.isFinite(days) ? days : 30);
      res.setHeader('Cache-Control', 'public, max-age=180');
      res.status(200).json(data);
    } catch (err) {
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'Alpha decay report failed.' });
    }
  });

  // Phase C: 4-Layer Cross-DB Conviction Score
  router.get('/conviction/:ticker', async (req, res) => {
    try {
      const data = await getFourLayerTickerConviction(String(req.params.ticker), getDataset());
      if (!data) {
        res.status(404).json({ ok: false, error: `Ticker ${req.params.ticker} not found.` });
        return;
      }
      res.status(200).json({ ok: true, conviction: data });
    } catch (err) {
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'Conviction check failed.' });
    }
  });

  // Phase C: Smart-Money Convergence Index
  router.get('/smart-money-convergence', async (req, res) => {
    try {
      const limit = Number(req.query.limit ?? 35);
      const data = await getSmartMoneyConvergenceReport(getDataset(), Number.isFinite(limit) ? limit : 35);
      res.setHeader('Cache-Control', 'public, max-age=120');
      res.status(200).json(data);
    } catch (err) {
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'Smart money report failed.' });
    }
  });

  // Pre-Market Commodity, Metal & Macro Shock Radar
  router.get('/premarket-shocks', async (req, res) => {
    try {
      const force = req.query.refresh === 'true';
      const data = await getPremarketShockSnapshot(force);
      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json({ ok: true, ...data });
    } catch (err) {
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'Shock radar failed.' });
    }
  });

  router.get('/premarket-shocks/history', (req, res) => {
    const limit = Number(req.query.limit ?? 50);
    res.setHeader('Cache-Control', 'no-store');
    res.status(200).json(getPremarketShockHistory(Number.isFinite(limit) ? limit : 50));
  });

  // TradingView Pro Multi-Asset 5m Shock Webhook (reuses constant-time token auth)
  router.post('/premarket-shocks/ingest', (req, res) => {
    const headerTok = req.header('x-gift-token') || req.header('x-shock-token') || '';
    const queryTok = typeof req.query.token === 'string' ? req.query.token : '';
    const bodyTok = typeof req.body?.token === 'string' ? req.body.token : '';
    if (!verifyGiftWebhookToken(headerTok || queryTok || bodyTok)) {
      res.status(401).json({
        ok: false,
        error: 'Unauthorized: invalid or missing webhook token.',
      });
      return;
    }
    try {
      const result = ingestTradingViewShockTick(
        (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>,
      );
      res.status(200).json(result);
    } catch (err) {
      res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Invalid shock webhook payload.',
      });
    }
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
