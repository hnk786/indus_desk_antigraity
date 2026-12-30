import express from 'express';
import { createRequireOwnerMiddleware } from '../middleware/requireOwner.ts';
import {
  clearAlertHistory,
  createAlertRule,
  deleteAlertRule,
  emitAlert,
  getAlertFeed,
  listAlertRules,
  markAlertsRead,
  updateAlertConfig,
  updateAlertRule,
  type AlertRuleCondition,
  type AlertSectionId,
} from '../services/alertHubService.ts';
import { getAlertSystemSnapshot, runAlertScanNow } from '../services/alertMonitorService.ts';

export function createAlertHubRouter(): express.Router {
  const router = express.Router();
  const requireOwner = createRequireOwnerMiddleware();

  // NOTE: Reads and mark-read remain accessible in localhost single-user mode (matching algo status routes).
  // Gate GET /feed, GET /health, GET /rules, and POST /mark-read behind requireOwner before public multi-tenant deploy.
  router.get('/feed', (req, res) => {
    const section = typeof req.query.section === 'string' ? req.query.section : 'ALL';
    const severity = typeof req.query.severity === 'string' ? req.query.severity : 'ALL';
    const search = typeof req.query.search === 'string' ? req.query.search : '';
    const unreadOnly = String(req.query.unreadOnly ?? 'false') === 'true';
    const sinceRaw = req.query.sinceTsMs;
    const sinceTsMs =
      sinceRaw !== undefined && sinceRaw !== '' && Number.isFinite(Number(sinceRaw))
        ? Number(sinceRaw)
        : undefined;
    const limit = Number(req.query.limit ?? 80);
    res.json({
      ok: true,
      ...getAlertFeed({ section, severity, search, unreadOnly, sinceTsMs, limit }),
    });
  });

  router.get('/health', (_req, res) => {
    res.json({ ok: true, ...getAlertSystemSnapshot() });
  });

  router.post('/mark-read', (req, res) => {
    const ids = req.body?.ids === 'ALL' ? 'ALL' : Array.isArray(req.body?.ids) ? req.body.ids : 'ALL';
    res.json({ ok: true, ...markAlertsRead(ids) });
  });

  router.post('/config', requireOwner, (req, res) => {
    const sectionPatch = req.body?.config ?? (req.body?.quietHours ? {} : req.body ?? {});
    const quietHoursPatch = req.body?.quietHours;
    const updated = updateAlertConfig(sectionPatch, quietHoursPatch);
    res.json({ ok: true, ...updated });
  });

  router.post('/test', requireOwner, (req, res) => {
    const section = (req.body?.section ?? 'SYSTEM_HEALTH') as AlertSectionId;
    const severity = (req.body?.severity ?? 'INFO') as 'INFO' | 'SIGNAL' | 'TRADE' | 'CRITICAL';
    const out = emitAlert({
      section,
      severity,
      title: `🔔 Test Alert — ${section}`,
      body: 'Unified Alerts Hub (In-App Bell + Live Toast + Owner Telegram) is LIVE and working.',
      forceTelegram: true,
    });
    res.json({ ok: true, ...out });
  });

  router.post('/scan-now', requireOwner, async (_req, res) => {
    try {
      const result = await runAlertScanNow();
      res.json(result);
    } catch (err) {
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'Scan failed' });
    }
  });

  router.get('/rules', (_req, res) => {
    res.json({ ok: true, rules: listAlertRules() });
  });

  router.post('/rules', requireOwner, (req, res) => {
    try {
      const rule = createAlertRule({
        ticker: req.body?.ticker,
        condition: req.body?.condition as AlertRuleCondition,
        threshold: Number(req.body?.threshold),
        cooldownMinutes: req.body?.cooldownMinutes,
        sendTelegram: req.body?.sendTelegram,
        note: req.body?.note,
      });
      res.status(201).json({ ok: true, rule, rules: listAlertRules() });
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'Invalid rule' });
    }
  });

  router.patch('/rules/:id', requireOwner, (req, res) => {
    const updated = updateAlertRule(String(req.params.id), req.body ?? {});
    if (!updated) return res.status(404).json({ ok: false, error: 'Rule not found' });
    res.json({ ok: true, rule: updated, rules: listAlertRules() });
  });

  router.delete('/rules/:id', requireOwner, (req, res) => {
    const deleted = deleteAlertRule(String(req.params.id));
    if (!deleted) return res.status(404).json({ ok: false, error: 'Rule not found' });
    res.json({ ok: true, rules: listAlertRules() });
  });

  router.delete('/clear', requireOwner, (_req, res) => {
    res.json({ ok: true, ...clearAlertHistory() });
  });

  return router;
}
