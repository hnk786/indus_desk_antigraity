import express from 'express';
import type { MarketDataset } from '../../src/types/market.ts';
import type { ExpiryAlphaIndexSymbol } from '../engines/niftyExpiryAlphaEngine.ts';
import { createRequireOwnerMiddleware } from '../middleware/requireOwner.ts';
import { requireTier } from '../middleware/requireTier.ts';
import {
  getExpiryAlphaLiveSnapshot,
  getExpiryAlphaPaperLedger,
  runExpiryAlphaBacktestService,
  sendExpiryAlphaTelegramAlert,
} from '../services/niftyExpiryAlphaService.ts';

export function createNiftyExpiryRouter(getDataset: () => MarketDataset | null): express.Router {
  const router = express.Router();
  const requireOwner = createRequireOwnerMiddleware();

  router.get('/live', requireTier('PRO'), async (req, res) => {
    try {
      const symbol: ExpiryAlphaIndexSymbol =
        String(req.query.symbol ?? 'NIFTY').toUpperCase() === 'SENSEX' ? 'SENSEX' : 'NIFTY';
      const baseLots = Number(req.query.baseLots ?? 1);
      const gammaOnlyMode = String(req.query.gammaOnly ?? 'false') === 'true';
      const holidayMonMode = String(req.query.holidayMode ?? 'false') === 'true';
      const onlyExpiryDays = String(req.query.onlyExpiryDays ?? 'true') !== 'false';
      const optionEntryPx = req.query.optionEntryPx ? Number(req.query.optionEntryPx) : null;
      const forceRefresh = String(req.query.refresh ?? 'false') === 'true';

      const payload = await getExpiryAlphaLiveSnapshot({
        dataset: getDataset(),
        symbol,
        baseLots: Number.isFinite(baseLots) ? baseLots : 1,
        gammaOnlyMode,
        holidayMonMode,
        onlyExpiryDays,
        optionEntryPx,
        forceRefresh,
      });
      res.json(payload);
    } catch (err) {
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'Failed to load Expiry Alpha live snapshot' });
    }
  });

  router.get('/backtest', requireTier('PRO'), async (req, res) => {
    try {
      const symbol: ExpiryAlphaIndexSymbol =
        String(req.query.symbol ?? 'NIFTY').toUpperCase() === 'SENSEX' ? 'SENSEX' : 'NIFTY';
      const frictionPts = Number(req.query.frictionPts ?? 2);
      const onlyExpiryDays = String(req.query.onlyExpiryDays ?? 'true') !== 'false';
      const gammaOnlyMode = String(req.query.gammaOnly ?? 'false') === 'true';
      const holidayMonMode = String(req.query.holidayMode ?? 'false') === 'true';
      const forceRefresh = String(req.query.refresh ?? 'false') === 'true';

      const payload = await runExpiryAlphaBacktestService({
        symbol,
        frictionPts,
        onlyExpiryDays,
        gammaOnlyMode,
        holidayMonMode,
        forceRefresh,
      });
      res.json(payload);
    } catch (err) {
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'Failed to run Expiry Alpha backtest' });
    }
  });

  router.get('/paper-ledger', (_req, res) => {
    res.json({ ok: true, ledger: getExpiryAlphaPaperLedger() });
  });

  router.post('/alert-telegram', requireOwner, async (req, res) => {
    try {
      const symbol: ExpiryAlphaIndexSymbol =
        String(req.body?.symbol ?? 'NIFTY').toUpperCase() === 'SENSEX' ? 'SENSEX' : 'NIFTY';
      const live = await getExpiryAlphaLiveSnapshot({
        dataset: getDataset(),
        symbol,
        baseLots: Number(req.body?.baseLots ?? 1),
        gammaOnlyMode: Boolean(req.body?.gammaOnly),
        holidayMonMode: Boolean(req.body?.holidayMode),
        onlyExpiryDays: req.body?.onlyExpiryDays !== false,
      });
      const out = await sendExpiryAlphaTelegramAlert(live.snapshot);
      res.json({ ok: true, sent: out.sent, signalCode: live.snapshot.agSignalCode });
    } catch (err) {
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'Failed to send Telegram alert' });
    }
  });

  return router;
}
