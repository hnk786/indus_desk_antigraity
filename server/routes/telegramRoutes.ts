import express from 'express';
import { computeFixedRiskPositionSize } from '../engines/risk/positionSizingEngine.ts';
import { requireOwner, type OwnerAuthenticatedRequest } from '../middleware/requireOwner.ts';
import { telegramBotService } from '../services/telegramBotService.ts';
import { verifySyncSecret } from '../../src/server/syncValidation.ts';
import type { TelegramBotConfig, TelegramBriefKind } from '../../src/types/telegram.ts';

export function createTelegramRouter(): express.Router {
  const router = express.Router();

  router.post('/alerts/telegram-send', requireOwner, async (req: OwnerAuthenticatedRequest, res) => {
    try {
      const body = (req.body ?? {}) as { botToken?: string; chatId?: string; message?: string };
      const token = (body.botToken || process.env.TELEGRAM_BOT_TOKEN || '').trim();
      const chatId = (body.chatId || process.env.TELEGRAM_CHAT_ID || '').trim();
      const message = (body.message || '').trim();
      if (!token) {
        res.status(400).json({
          ok: false,
          error: 'Telegram Bot Token is required (enter in UI or set TELEGRAM_BOT_TOKEN).',
        });
        return;
      }
      if (!chatId || !message) {
        res.status(400).json({ ok: false, error: 'chatId and message are required.' });
        return;
      }
      const tgRes = await fetch(
        `https://api.telegram.org/bot${encodeURIComponent(token)}/sendMessage`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ chat_id: chatId, text: message }),
        }
      );
      const tgJson = (await tgRes.json()) as { ok?: boolean; description?: string };
      if (!tgRes.ok || !tgJson.ok) {
        res.status(502).json({ ok: false, error: tgJson.description || `Telegram HTTP ${tgRes.status}` });
        return;
      }
      res.status(200).json({ ok: true });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Telegram request failed.',
      });
    }
  });

  router.get('/telegram/status', requireOwner, (_req: OwnerAuthenticatedRequest, res) => {
    res.status(200).json(telegramBotService.getStatusSnapshot());
  });

  router.put('/telegram/config', requireOwner, (req: OwnerAuthenticatedRequest, res) => {
    try {
      const body = (req.body ?? {}) as Partial<TelegramBotConfig>;
      const updated = telegramBotService.updateConfig(body);
      res.status(200).json({
        ok: true,
        config: updated,
        status: telegramBotService.getStatusSnapshot(),
      });
    } catch (err) {
      res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Invalid Telegram bot configuration.',
      });
    }
  });

  router.post('/telegram/toggle', requireOwner, (req: OwnerAuthenticatedRequest, res) => {
    const body = (req.body ?? {}) as { enabled?: boolean; paused?: boolean };
    const status = telegramBotService.toggleState({
      enabled: typeof body.enabled === 'boolean' ? body.enabled : undefined,
      paused: typeof body.paused === 'boolean' ? body.paused : undefined,
    });
    res.status(200).json({ ok: true, status });
  });

  router.post('/telegram/test', requireOwner, async (req: OwnerAuthenticatedRequest, res) => {
    try {
      const audienceRaw =
        typeof req.body?.audience === 'string' ? req.body.audience.toUpperCase() : 'BOTH';
      const audience =
        audienceRaw === 'OWNER' || audienceRaw === 'CLIENT' ? audienceRaw : 'BOTH';
      const result = await telegramBotService.sendTestSignal(audience);
      if (result.sentCount === 0) {
        res.status(400).json({
          ok: false,
          error:
            result.errors[0] ||
            'No Owner Chat IDs or Client Channels configured (or TELEGRAM_BOT_TOKEN missing).',
          ...result,
        });
        return;
      }
      res.status(200).json({ ok: true, ...result });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to send test Telegram signal.',
      });
    }
  });

  router.post('/telegram/brief/send', requireOwner, async (req: OwnerAuthenticatedRequest, res) => {
    try {
      const kindRaw =
        typeof req.body?.kind === 'string' ? req.body.kind.toUpperCase() : 'PRE_MARKET';
      const kind: TelegramBriefKind =
        kindRaw === 'MID_DAY' || kindRaw === 'POST_MARKET' ? kindRaw : 'PRE_MARKET';
      const targetRaw =
        typeof req.body?.target === 'string' ? req.body.target.toUpperCase() : 'BOTH';
      const target = targetRaw === 'OWNER' || targetRaw === 'CLIENTS' ? targetRaw : 'BOTH';
      const result = await telegramBotService.sendMarketBrief(kind, target);
      if (result.sentCount === 0) {
        res.status(400).json({
          ok: false,
          error: result.errors[0] || 'No targets configured or TELEGRAM_BOT_TOKEN missing.',
          ...result,
        });
        return;
      }
      res.status(200).json({ ok: true, ...result });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to send scheduled brief.',
      });
    }
  });

  router.post('/telegram/broadcast', requireOwner, async (req: OwnerAuthenticatedRequest, res) => {
    try {
      const message = typeof req.body?.message === 'string' ? req.body.message.trim() : '';
      if (!message || message.length > 3500) {
        res.status(400).json({ ok: false, error: 'Broadcast message (1–3500 chars) is required.' });
        return;
      }
      const escaped = message.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
      const sentCount = await telegramBotService.broadcastToClients(
        `📣 <b>Desk Announcement</b>\n\n${escaped}`
      );
      res.status(200).json({ ok: true, sentCount });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Broadcast failed.',
      });
    }
  });

  router.post('/telegram/preview-size', requireOwner, (req: OwnerAuthenticatedRequest, res) => {
    const body = (req.body ?? {}) as {
      entryPrice?: number;
      stopLossPrice?: number;
      targetPrice?: number;
      segment?: 'EQUITY' | 'FNO';
      lotSize?: number;
      symbol?: string;
    };
    const entry = Number(body.entryPrice);
    const sl = Number(body.stopLossPrice);
    if (!Number.isFinite(entry) || !Number.isFinite(sl) || entry <= 0 || sl <= 0) {
      res.status(400).json({
        ok: false,
        error: 'Valid positive entryPrice and stopLossPrice are required.',
      });
      return;
    }
    const target =
      typeof body.targetPrice === 'number' &&
      Number.isFinite(body.targetPrice) &&
      body.targetPrice > 0
        ? body.targetPrice
        : entry + Math.abs(entry - sl) * 2;
    const snap = telegramBotService.getStatusSnapshot();
    const result = computeFixedRiskPositionSize({
      entryPrice: entry,
      stopLossPrice: sl,
      targetPrice: target,
      segment: body.segment === 'FNO' ? 'FNO' : 'EQUITY',
      lotSize: typeof body.lotSize === 'number' ? body.lotSize : 1,
      riskProfile: snap.config.riskProfile,
      portfolioState: {
        openPositionsCount: snap.openPositionsCount,
        openSymbols: [],
        currentOpenRiskInr: snap.currentOpenRiskInr,
        dailyAccountPnlPct: snap.dailyPnlPct,
        symbol: typeof body.symbol === 'string' ? body.symbol : 'PREVIEW',
      },
    });
    res.status(200).json({ ok: true, result });
  });

  router.post('/telegram/invites', requireOwner, (req: OwnerAuthenticatedRequest, res) => {
    const body = (req.body ?? {}) as {
      label?: string;
      tier?: 'STANDARD' | 'PRO';
      maxUses?: number;
      expiresInDays?: number;
    };
    const invite = telegramBotService.createInviteCode({
      label: body.label || 'Client Access',
      tier: body.tier,
      maxUses: body.maxUses,
      expiresInDays: body.expiresInDays,
    });
    res.status(201).json({ ok: true, invite, config: telegramBotService.getConfig() });
  });

  router.delete('/telegram/invites/:code', requireOwner, (req: OwnerAuthenticatedRequest, res) => {
    const code = decodeURIComponent(String(req.params.code || ''));
    const removed = telegramBotService.revokeInviteCode(code);
    res.status(removed ? 200 : 404).json({ ok: removed, config: telegramBotService.getConfig() });
  });

  router.patch('/telegram/clients/:chatId', requireOwner, (req: OwnerAuthenticatedRequest, res) => {
    const chatId = decodeURIComponent(String(req.params.chatId || ''));
    const updated = telegramBotService.updateClientSubscription(chatId, req.body ?? {});
    if (!updated) {
      res.status(404).json({ ok: false, error: 'Client chat ID not found.' });
      return;
    }
    res.status(200).json({ ok: true, client: updated, config: telegramBotService.getConfig() });
  });

  router.get('/telegram/logs', requireOwner, (req: OwnerAuthenticatedRequest, res) => {
    const limit = Number(req.query.limit) || 100;
    res.status(200).json({ ok: true, logs: telegramBotService.getLogs(limit) });
  });

  router.post(
    '/telegram/automation/run',
    requireOwner,
    async (req: OwnerAuthenticatedRequest, res) => {
      try {
        const job = String(req.body?.job || '').toUpperCase();
        const allowed = new Set([
          'ALTRON_SCAN',
          'GFS_SCAN',
          'FII_DII_EVENING',
          'WEEKLY_DIGEST',
          'WATCHLIST_MORNING',
          'OWNER_WEEKLY_ANALYTICS',
        ]);
        if (!allowed.has(job)) {
          res.status(400).json({ ok: false, error: 'Unsupported automation job.' });
          return;
        }
        const result = await telegramBotService.runAutomationJobNow(
          job as
            | 'ALTRON_SCAN'
            | 'GFS_SCAN'
            | 'FII_DII_EVENING'
            | 'WEEKLY_DIGEST'
            | 'WATCHLIST_MORNING'
            | 'OWNER_WEEKLY_ANALYTICS'
        );
        res.status(200).json({ ok: true, ...result });
      } catch (err) {
        res.status(500).json({
          ok: false,
          error: err instanceof Error ? err.message : 'Automation job failed.',
        });
      }
    }
  );

  router.post('/telegram/cron/tick', async (req, res) => {
    const expected = (
      process.env.TELEGRAM_CRON_SECRET ||
      process.env.INGESTION_SYNC_SECRET ||
      ''
    ).trim();
    if (!expected || expected.length < 8) {
      res.status(503).json({
        ok: false,
        error: 'TELEGRAM_CRON_SECRET (or INGESTION_SYNC_SECRET) is not configured on the server.',
      });
      return;
    }
    const supplied =
      (req.headers['x-cron-secret'] as string | undefined) ??
      (req.headers.authorization?.startsWith('Bearer ')
        ? req.headers.authorization.slice(7)
        : undefined);
    if (!verifySyncSecret(supplied, expected)) {
      res.status(401).json({ ok: false, error: 'Unauthorized cron token.' });
      return;
    }
    try {
      const outcome = await telegramBotService.runAutomationTick('CRON_API');
      res.status(200).json({ ok: true, ...outcome });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Cron tick failed.',
      });
    }
  });

  return router;
}
