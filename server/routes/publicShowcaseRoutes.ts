import express from 'express';
import { getEdgeDeskQuantJournal } from '../services/apexDeskService.ts';

interface CachedTrackRecord {
  expiresAtMs: number;
  payload: unknown;
}

let cache: CachedTrackRecord | null = null;
const CACHE_TTL_MS = 5 * 60_000;

export function createPublicShowcaseRouter(): express.Router {
  const router = express.Router();

  /**
   * Public, read-only, zero-PII net-of-cost paper scorecard derived strictly
   * from real local warehouse bars (Edge Desk Quant Journal).
   */
  router.get('/track-record', (_req, res) => {
    const now = Date.now();
    if (cache && cache.expiresAtMs > now) {
      res.setHeader('Cache-Control', 'public, max-age=300');
      res.status(200).json(cache.payload);
      return;
    }

    try {
      const opt15 = getEdgeDeskQuantJournal({
        mode: 'OPTIONS',
        timeframe: '15m',
        targets: [30, 60, 120],
        slPct: 20,
        costPct: 0.5,
        exitSplit: 'WHOLE_LOT_TRAIL',
        gradeFilter: 'APP',
        orbOnly: true,
        closedOnly: true,
        rubricVersion: 'v2',
      });
      const fut1h = getEdgeDeskQuantJournal({
        mode: 'FUTURES',
        timeframe: '1h',
        targets: [2, 4, 6],
        slPct: 2,
        costPct: 0.05,
        exitSplit: 'WHOLE_LOT_TRAIL',
        gradeFilter: 'APP',
        regimeOnly: true,
        closedOnly: true,
        rubricVersion: 'v2',
      });

      const payload = {
        ok: true,
        asOfIso: new Date(now).toISOString(),
        disclaimer:
          'Historical & paper analytical results net of estimated costs from local warehouse bars (Edge Desk A++ rubric v2). Not SEBI-registered investment advice; past performance does not guarantee future returns.',
        tracks: [
          {
            id: 'options-15m',
            label: 'Edge Desk A++ · Options 15m (30/60/120, -20% SL)',
            totalTrades: opt15.summary.totalTrades,
            tradingDays: opt15.summary.tradingDays,
            winRatePct: opt15.summary.winRatePct,
            profitFactor: opt15.summary.profitFactor,
            totalCompoundedPct: opt15.summary.totalCompoundedPct,
            maxDrawdownPct: opt15.summary.maxDrawdownPct,
            touchT1Pct: opt15.summary.touchT1Pct,
          },
          {
            id: 'futures-1h',
            label: 'Edge Desk A++ · Futures 1H (2/4/6%, -2% SL)',
            totalTrades: fut1h.summary.totalTrades,
            tradingDays: fut1h.summary.tradingDays,
            winRatePct: fut1h.summary.winRatePct,
            profitFactor: fut1h.summary.profitFactor,
            totalCompoundedPct: fut1h.summary.totalCompoundedPct,
            maxDrawdownPct: fut1h.summary.maxDrawdownPct,
            touchT1Pct: fut1h.summary.touchT1Pct,
          },
        ],
      };

      cache = { expiresAtMs: now + CACHE_TTL_MS, payload };
      res.setHeader('Cache-Control', 'public, max-age=300');
      res.status(200).json(payload);
    } catch {
      res.status(200).json({
        ok: true,
        asOfIso: new Date(now).toISOString(),
        tracks: [],
        disclaimer: 'Historical paper analytics will display once warehouse bars are synced.',
      });
    }
  });

  return router;
}
